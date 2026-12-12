import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { PGlite } from '@electric-sql/pglite';
import { createApp } from '../src/server/app.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { db as inMemoryDb } from '../src/server/db/repository.js';
import { createMigratedDb, session } from './integration/helpers/pg-harness.js';
import {
  statutoryService,
  type StatutoryRepository,
  mapBracketRow,
  mapRuleRow,
  mapBracketsToDbJson,
  StatutoryDomainError,
} from '../src/features/statutory/index.js';
import { StatutoryTablesMain } from '../src/features/statutory/components/StatutoryTablesMain.js';
import { BracketEditorGrid } from '../src/features/statutory/components/BracketEditorGrid.js';
import { EligibilityMatrixPanel } from '../src/features/statutory/components/EligibilityMatrixPanel.js';
import { RuleVersionHistoryPanel } from '../src/features/statutory/components/RuleVersionHistoryPanel.js';

const ORG_ID = '00000000-0000-0000-0000-000000000001';
const ADMIN_ID = 'aaaa1111-1111-4111-8111-111111111111';
const EMP_ID = 'aaaa1111-1111-4111-8111-111111111112';
const SYS_SSS_ID = 'b1000000-0000-0000-0000-000000000001';

/** Real PostgreSQL (PGlite) repository adapter for Express API integration testing */
function createPGliteStatutoryRepository(pg: PGlite): StatutoryRepository {
  const runRpc = async <T>(sql: string, params: unknown[]): Promise<T> => {
    await session(pg).as(null, 'service_role');
    try {
      const res = await pg.query<{ res: T }>(sql, params);
      return res.rows[0].res;
    } catch (e: any) {
      const code = e?.code ?? '';
      if (code === '42501') throw new StatutoryDomainError('FORBIDDEN', e.message, { statusCode: 403 });
      if (code === 'P0002') throw new StatutoryDomainError('NOT_FOUND', e.message, { statusCode: 404 });
      if (code === '23505' || code === '23P01') throw new StatutoryDomainError('CONFLICT', e.message, { statusCode: 409 });
      throw new StatutoryDomainError('VALIDATION_ERROR', e?.message || 'DB error', { statusCode: 400 });
    }
  };

  return {
    async getOrganizationContext(organizationId) {
      await session(pg).as(null, 'service_role');
      const r = await pg.query<Record<string, unknown>>(
        `SELECT id, country_code, sector, currency FROM public.organizations WHERE id = $1`,
        [organizationId]
      );
      if (!r.rows[0]) return null;
      return {
        organizationId: String(r.rows[0].id),
        countryCode: String(r.rows[0].country_code || 'PH').toUpperCase(),
        orgSector: String(r.rows[0].sector || 'Private'),
        currency: String(r.rows[0].currency || 'PHP').toUpperCase(),
      };
    },
    async listRulesForOrganization(organizationId, filters) {
      await session(pg).as(null, 'service_role');
      const conds = [`(organization_id IS NULL OR organization_id = $1)`];
      const vals: unknown[] = [organizationId];
      if (filters?.countryCode) { vals.push(filters.countryCode.toUpperCase()); conds.push(`country_code = $${vals.length}`); }
      if (filters?.sector) { vals.push(filters.sector); conds.push(`sector = $${vals.length}`); }
      if (filters?.code) { vals.push(filters.code.toUpperCase()); conds.push(`code = $${vals.length}`); }
      if (filters?.calculationMethod) { vals.push(filters.calculationMethod); conds.push(`calculation_method = $${vals.length}`); }

      const rules = await pg.query<Record<string, unknown>>(
        `SELECT * FROM public.statutory_rules WHERE ${conds.join(' AND ')} ORDER BY computation_order, code, effective_from DESC`,
        vals
      );
      const brackets = await pg.query<Record<string, unknown>>(`SELECT * FROM public.statutory_brackets ORDER BY sort_order`);
      const fin = await pg.query<{ rule_id: string }>(`SELECT DISTINCT rule_id FROM public.payslip_statutory_lines WHERE is_finalized = true`);
      const finSet = new Set(fin.rows.map((f) => f.rule_id));
      return rules.rows.map((r) =>
        mapRuleRow(
          r,
          brackets.rows.filter((b) => b.rule_id === r.id).map(mapBracketRow),
          finSet.has(String(r.id))
        )
      );
    },
    async getRuleById(organizationId, ruleId) {
      const list = await this.listRulesForOrganization(organizationId);
      return list.find((r) => r.id === ruleId) ?? null;
    },
    async getRuleVersionHistory(organizationId, ruleCode, countryCode, sector) {
      return this.listRulesForOrganization(organizationId, { code: ruleCode, countryCode, sector });
    },
    async listEligibility(organizationId) {
      await session(pg).as(null, 'service_role');
      const r = await pg.query<Record<string, unknown>>(
        `SELECT * FROM public.statutory_employee_eligibility WHERE organization_id = $1 ORDER BY rule_code, employment_type`,
        [organizationId]
      );
      return r.rows.map((row) => ({
        id: String(row.id),
        organizationId: String(row.organization_id),
        ruleCode: String(row.rule_code),
        employmentType: String(row.employment_type),
        applyEeShare: Boolean(row.apply_ee_share),
        applyErShare: Boolean(row.apply_er_share),
        notes: row.notes ? String(row.notes) : null,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      }));
    },
    async listPriorCutoffLines(organizationId, employeeId, payrollPeriodKey) {
      await session(pg).as(null, 'service_role');
      const r = await pg.query<Record<string, unknown>>(
        `SELECT * FROM public.payslip_statutory_lines WHERE organization_id = $1 AND employee_id = $2 AND payroll_period_key = $3 AND cutoff_number = 1`,
        [organizationId, employeeId, payrollPeriodKey]
      );
      return r.rows.map((row) => ({
        organizationId: String(row.organization_id),
        employeeId: String(row.employee_id),
        payrollPeriodKey: String(row.payroll_period_key),
        cutoffNumber: 1 as const,
        ruleId: String(row.rule_id),
        ruleCode: String(row.rule_code),
        computationBase: Number(row.computation_base),
        eeAmount: Number(row.ee_amount),
        erAmount: Number(row.er_amount),
        isFinalized: Boolean(row.is_finalized),
      }));
    },
    async createOrganizationRule(p) {
      return runRpc(
        `SELECT public.rpc_create_organization_statutory_rule($1,$2::jsonb,$3::jsonb,$4,$5,$6) AS res`,
        [p.organizationId, JSON.stringify(p.payload), JSON.stringify(mapBracketsToDbJson(p.brackets)), p.actorId, p.clientIp ?? null, p.userAgent ?? null]
      );
    },
    async customizeSystemRule(p) {
      return runRpc(
        `SELECT public.rpc_customize_statutory_rule($1,$2,$3,$4,$5) AS res`,
        [p.organizationId, p.systemRuleId, p.actorId, p.clientIp ?? null, p.userAgent ?? null]
      );
    },
    async saveRuleWithBrackets(p) {
      return runRpc(
        `SELECT public.rpc_save_statutory_rule_with_brackets($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8) AS res`,
        [p.organizationId, p.ruleId, JSON.stringify(p.rulePayload), p.brackets === null ? null : JSON.stringify(mapBracketsToDbJson(p.brackets)), p.actorId, Boolean(p.isCsvImport), p.clientIp ?? null, p.userAgent ?? null]
      );
    },
    async setRuleStatus(p) {
      return runRpc(
        `SELECT public.rpc_set_statutory_rule_status($1,$2,$3,$4,$5,$6) AS res`,
        [p.organizationId, p.ruleId, p.isActive, p.actorId, p.clientIp ?? null, p.userAgent ?? null]
      );
    },
    async upsertEligibility(p) {
      return runRpc(
        `SELECT public.rpc_upsert_statutory_eligibility($1,$2,$3,$4,$5,$6,$7,$8,$9) AS res`,
        [p.organizationId, p.ruleCode, p.employmentType, p.applyEeShare, p.applyErShare, p.notes, p.actorId, p.clientIp ?? null, p.userAgent ?? null]
      );
    },
    async finalizePayslipStatutoryLines(p) {
      return runRpc(
        `SELECT public.rpc_finalize_payslip_statutory_lines($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10) AS res`,
        [p.organizationId, p.payslipId, p.payrollRunId, p.employeeId, p.payrollPeriodKey, p.cutoffNumber, JSON.stringify(p.lines), p.actorId, p.clientIp ?? null, p.userAgent ?? null]
      );
    },
  };
}

describe('Statutory API & Admin UI Verification', () => {
  let pg: PGlite;
  const app = createApp();
  let adminToken: string;
  let employeeToken: string;

  beforeAll(async () => {
    pg = await createMigratedDb();
    await session(pg).owner();
    await pg.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${ADMIN_ID}', 'stat-admin@apex.test'),
        ('${EMP_ID}', 'stat-emp@apex.test')
      ON CONFLICT DO NOTHING;

      INSERT INTO public.organizations (id, name, code, slug, status, country_code, sector, currency)
      VALUES ('${ORG_ID}', 'Apex Health Systems', 'APEX-HLTH', 'apex-hlth', 'Active', 'PH', 'Private', 'PHP')
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO public.profiles (id, organization_id, full_name, email, is_organization_admin, is_super_admin, is_active)
      VALUES
        ('${ADMIN_ID}', '${ORG_ID}', 'Stat Admin', 'stat-admin@apex.test', true, false, true),
        ('${EMP_ID}', '${ORG_ID}', 'Stat Employee', 'stat-emp@apex.test', false, false, true)
      ON CONFLICT DO NOTHING;

      INSERT INTO public.organization_members (organization_id, user_id, is_owner, is_active)
      VALUES
        ('${ORG_ID}', '${ADMIN_ID}', false, true),
        ('${ORG_ID}', '${EMP_ID}', false, true)
      ON CONFLICT DO NOTHING;
    `);

    // Register matching profiles in authMiddleware's offline dev/test lookup store
    inMemoryDb.profiles.set(ADMIN_ID, {
      id: ADMIN_ID,
      tenantId: ORG_ID,
      departmentId: null,
      fullName: 'Stat Admin',
      email: 'stat-admin@apex.test',
      isTenantAdmin: true,
      isSuperAdmin: false,
      isActive: true,
    });
    inMemoryDb.profiles.set(EMP_ID, {
      id: EMP_ID,
      tenantId: ORG_ID,
      departmentId: null,
      fullName: 'Stat Employee',
      email: 'stat-emp@apex.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
    });
    inMemoryDb.organizationMembers.set(`${ORG_ID}:${ADMIN_ID}`, {
      id: 'mem-stat-admin',
      organizationId: ORG_ID,
      userId: ADMIN_ID,
      roleId: null,
      departmentId: null,
      isOwner: true,
      isActive: true,
      createdAt: new Date().toISOString(),
    });
    inMemoryDb.organizationMembers.set(`${ORG_ID}:${EMP_ID}`, {
      id: 'mem-stat-emp',
      organizationId: ORG_ID,
      userId: EMP_ID,
      roleId: null,
      departmentId: null,
      isOwner: false,
      isActive: true,
      createdAt: new Date().toISOString(),
    });

    statutoryService.setRepository(createPGliteStatutoryRepository(pg));

    adminToken = generateTestToken({ userId: ADMIN_ID, tenantId: ORG_ID });
    employeeToken = generateTestToken({ userId: EMP_ID, tenantId: ORG_ID });
  }, 30000);

  afterAll(async () => {
    await pg?.close();
  });

  it('exports all Statutory & Tax Tables UI components', () => {
    expect(StatutoryTablesMain).toBeDefined();
    expect(BracketEditorGrid).toBeDefined();
    expect(EligibilityMatrixPanel).toBeDefined();
    expect(RuleVersionHistoryPanel).toBeDefined();
  });

  it('lists PH rules, blocks direct edit of system default, customizes via copy-on-write, and imports/exports CSV', async () => {
    // List seeded rules
    const listRes = await request(app)
      .get('/api/statutory/rules?countryCode=PH')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.length).toBeGreaterThanOrEqual(5);

    // Direct edit of system default blocked (403)
    const blockSysEdit = await request(app)
      .put(`/api/statutory/rules/${SYS_SSS_ID}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Direct Edit Attempt' });
    expect(blockSysEdit.status).toBe(403);

    // Non-admin employee blocked from customize & calculate (403)
    const empCustomize = await request(app)
      .post(`/api/statutory/rules/${SYS_SSS_ID}/customize`)
      .set('Authorization', `Bearer ${employeeToken}`);
    expect(empCustomize.status).toBe(403);

    const empCalc = await request(app)
      .post('/api/statutory/calculate')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 30000 },
      });
    expect(empCalc.status).toBe(403);

    // Admin customizes SSS via copy-on-write
    const customRes = await request(app)
      .post(`/api/statutory/rules/${SYS_SSS_ID}/customize`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(customRes.status).toBe(201);
    const customId = customRes.body.data.id;
    expect(customRes.body.data.organizationId).toBe(ORG_ID);
    expect(customRes.body.data.brackets).toHaveLength(61);

    // Export CSV
    const exportRes = await request(app)
      .get(`/api/statutory/rules/${customId}/brackets/export`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(exportRes.status).toBe(200);
    expect(exportRes.text).toContain('sort_order,min_amount,max_amount,credited_base');

    // Invalid CSV import rejected with row errors (400)
    const badCsv = await request(app)
      .post(`/api/statutory/rules/${customId}/brackets/import-csv`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        dryRun: true,
        csv: 'organization_id,sort_order,min_amount,max_amount,credited_base,ee_rate,ee_fixed,er_rate,er_fixed\nbad,1,0,5000,5000,0.05,0,0.1,10',
      });
    expect(badCsv.status).toBe(400);
    expect(badCsv.body.data.valid).toBe(false);

    // Eligibility matrix update
    const eligRes = await request(app)
      .put('/api/statutory/eligibility')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        ruleCode: 'SSS',
        employmentType: 'PROBATIONARY',
        applyEeShare: true,
        applyErShare: true,
      });
    expect(eligRes.status).toBe(200);
    expect(eligRes.body.data.overrides.some((o: any) => o.ruleCode === 'SSS' && o.employmentType === 'PROBATIONARY')).toBe(true);

    // Calculate statutory deductions via API using live PGlite rules (SSS + PhilHealth + Pag-IBIG + BIR)
    const calcRes = await request(app)
      .post('/api/statutory/calculate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 30000 },
      });
    expect(calcRes.status).toBe(200);
    expect(calcRes.body.data.calculationMetadata.executedRuleCodes).toEqual([
      'SSS',
      'PHILHEALTH',
      'PAGIBIG',
      'BIR_WTAX',
    ]);
    expect(calcRes.body.data.totalEmployeeDeductions).toBeGreaterThan(0);
    expect(calcRes.body.data.totalEmployerContributions).toBeGreaterThan(0);
  });
});
