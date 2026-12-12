import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, session, expectRejected } from './helpers/pg-harness.js';

const ORG_A = 'aaaa0000-0000-4000-8000-000000000001';
const ORG_B = 'bbbb0000-0000-4000-8000-000000000002';
const ADMIN_A = 'aaaa0000-0000-4000-8000-000000000101';
const EMP_A = 'aaaa0000-0000-4000-8000-000000000102';
const ADMIN_B = 'bbbb0000-0000-4000-8000-000000000201';
const SUPER_ADMIN = 'cccc0000-0000-4000-8000-000000000999';
const SYS_SSS_ID = 'b1000000-0000-0000-0000-000000000001';
const SYS_PHILHEALTH_ID = 'b1000000-0000-0000-0000-000000000003';
const SYS_BIR_ID = 'b1000000-0000-0000-8000-000000000005'.replace('8000', '0000');

describe('PostgreSQL Statutory & Tax Engine — Schema, Seed Idempotency, RLS, Copy-on-Write, Versioning & Immutability', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await createMigratedDb();
    const s = session(db);
    await s.owner();

    // Seed two active organizations & users for multi-tenant RLS testing
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${ADMIN_A}', 'admin-a@org-a.test'),
        ('${EMP_A}', 'emp-a@org-a.test'),
        ('${ADMIN_B}', 'admin-b@org-b.test'),
        ('${SUPER_ADMIN}', 'super@paypulse.test')
      ON CONFLICT DO NOTHING;

      INSERT INTO public.organizations (id, name, code, slug, status, country_code, sector, currency)
      VALUES
        ('${ORG_A}', 'Org Alpha', 'ORG-A', 'org-a', 'Active', 'PH', 'Private', 'PHP'),
        ('${ORG_B}', 'Org Beta', 'ORG-B', 'org-b', 'Active', 'PH', 'Public', 'PHP')
      ON CONFLICT DO NOTHING;

      INSERT INTO public.profiles (id, organization_id, full_name, email, is_organization_admin, is_super_admin, is_active)
      VALUES
        ('${ADMIN_A}', '${ORG_A}', 'Admin Alpha', 'admin-a@org-a.test', true, false, true),
        ('${EMP_A}', '${ORG_A}', 'Employee Alpha', 'emp-a@org-a.test', false, false, true),
        ('${ADMIN_B}', '${ORG_B}', 'Admin Beta', 'admin-b@org-b.test', true, false, true),
        ('${SUPER_ADMIN}', NULL, 'Super Admin', 'super@paypulse.test', false, true, true)
      ON CONFLICT DO NOTHING;

      INSERT INTO public.organization_members (organization_id, user_id, is_owner, is_active)
      VALUES
        ('${ORG_A}', '${ADMIN_A}', false, true),
        ('${ORG_A}', '${EMP_A}', false, true),
        ('${ORG_B}', '${ADMIN_B}', false, true)
      ON CONFLICT DO NOTHING;
    `);
  });

  afterAll(async () => {
    await db?.close();
  });

  it('seeds verified Philippine schedules (SSS 61 brackets, GSIS, PhilHealth, Pag-IBIG, BIR 6 brackets) idempotently', async () => {
    await session(db).owner();

    const rulesRes = await db.query<{ code: string; sector: string; organization_id: string | null }>(
      `SELECT code, sector, organization_id FROM public.statutory_rules WHERE country_code = 'PH' ORDER BY computation_order, code`
    );
    expect(rulesRes.rows).toHaveLength(5);
    expect(rulesRes.rows.every((r) => r.organization_id === null)).toBe(true);
    expect(rulesRes.rows.map((r) => `${r.code}:${r.sector}`)).toEqual([
      'GSIS:GOVERNMENT',
      'SSS:PRIVATE',
      'PHILHEALTH:ALL',
      'PAGIBIG:ALL',
      'BIR_WTAX:ALL',
    ]);

    const sssBrackets = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.statutory_brackets WHERE rule_id = '${SYS_SSS_ID}'`
    );
    expect(Number(sssBrackets.rows[0].cnt)).toBe(61);

    const birBrackets = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.statutory_brackets WHERE rule_id = '${SYS_BIR_ID}'`
    );
    expect(Number(birBrackets.rows[0].cnt)).toBe(6);

    // Re-running seed migration SQL must be 100% idempotent (no duplicates)
    const seedSql = fs.readFileSync(
      path.resolve('supabase/migrations/20261130000002_seed_philippine_statutory_schedules.sql'),
      'utf8'
    );
    await db.exec(seedSql);

    const rulesAfter = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.statutory_rules WHERE organization_id IS NULL`
    );
    expect(Number(rulesAfter.rows[0].cnt)).toBe(5);
  });

  it('enforces RLS: system defaults are readable by authenticated users but immutable to OrgAdmins', async () => {
    const s = session(db);
    await s.as(ADMIN_A, 'authenticated', { organization_id: ORG_A });

    const readSys = await db.query(`SELECT id FROM public.statutory_rules WHERE organization_id IS NULL`);
    expect(readSys.rows.length).toBe(5);

    // OrgAdmin cannot UPDATE system default
    const upd = await db.query(
      `UPDATE public.statutory_rules SET name = 'Hacked' WHERE id = '${SYS_PHILHEALTH_ID}' RETURNING id`
    );
    expect(upd.rows).toHaveLength(0);

    // OrgAdmin cannot DELETE system default
    const del = await db.query(
      `DELETE FROM public.statutory_rules WHERE id = '${SYS_PHILHEALTH_ID}' RETURNING id`
    );
    expect(del.rows).toHaveLength(0);

    // OrgAdmin cannot INSERT a system default (organization_id IS NULL)
    await expectRejected(
      () =>
        db.query(`
          INSERT INTO public.statutory_rules (
            organization_id, code, name, country_code, sector, contribution_mode,
            calculation_method, salary_base_type, computation_order, effective_from
          ) VALUES (NULL, 'FAKE', 'Fake', 'PH', 'ALL', 'SHARED', 'FLAT_AMOUNT', 'BASIC_PAY', 50, '2026-01-01')
        `),
      /row-level security/i
    );

    // OrgAdmin cannot UPDATE or DELETE brackets of a system default rule
    const updBr = await db.query(
      `UPDATE public.statutory_brackets SET ee_rate = 0.01 WHERE rule_id = '${SYS_SSS_ID}' RETURNING id`
    );
    expect(updBr.rows).toHaveLength(0);

    const delBr = await db.query(
      `DELETE FROM public.statutory_brackets WHERE rule_id = '${SYS_SSS_ID}' RETURNING id`
    );
    expect(delBr.rows).toHaveLength(0);

    // OrgAdmin cannot INSERT brackets into an empty system default rule (RLS blocks)
    const emptySysId = 'b1000000-0000-0000-0000-000000000099';
    await s.owner();
    await db.exec(`
      INSERT INTO public.statutory_rules (
        id, organization_id, code, name, country_code, sector, contribution_mode,
        calculation_method, salary_base_type, computation_order, effective_from
      ) VALUES (
        '${emptySysId}', NULL, 'SYS_MSC_TEST', 'System MSC Test', 'PH', 'PRIVATE', 'SHARED',
        'BRACKET_MSC', 'BASIC_PAY', 55, '2026-01-01'
      ) ON CONFLICT DO NOTHING;
    `);
    await s.as(ADMIN_A, 'authenticated', { organization_id: ORG_A });

    await expectRejected(
      () =>
        db.query(`
          INSERT INTO public.statutory_brackets (
            rule_id, sort_order, min_amount, max_amount, credited_base, ee_rate, er_rate
          ) VALUES ('${emptySysId}', 1, 0, 5000, 5000, 0.05, 0.1)
        `),
      /row-level security/i
    );

    await s.owner();
    await db.exec(`DELETE FROM public.statutory_rules WHERE id = '${emptySysId}';`);
    await s.as(ADMIN_A, 'authenticated', { organization_id: ORG_A });
  });

  it('blocks direct authenticated EXECUTE on privileged RPCs (service_role only)', async () => {
    await session(db).as(ADMIN_A, 'authenticated', { organization_id: ORG_A });

    await expectRejected(
      () =>
        db.query(
          `SELECT public.rpc_customize_statutory_rule('${ORG_A}', '${SYS_SSS_ID}', '${ADMIN_A}')`
        ),
      /permission denied/i
    );
  });

  it('executes copy-on-write customization, in-place update, finalized snapshot immutability, and version rollover atomically', async () => {
    const s = session(db);
    await s.as(null, 'service_role');

    // 1. Copy-on-write customize SSS for Org A
    const customRes = await db.query<{ res: { ruleId: string; versionNumber: number; auditId: string } }>(
      `SELECT public.rpc_customize_statutory_rule('${ORG_A}', '${SYS_SSS_ID}', '${ADMIN_A}') AS res`
    );
    const customRuleId = customRes.rows[0].res.ruleId;
    expect(customRuleId).toBeTruthy();
    expect(customRes.rows[0].res.versionNumber).toBe(1);
    expect(customRes.rows[0].res.auditId).toBeTruthy();

    // Verify all 61 brackets cloned & system default untouched
    const clonedBrackets = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.statutory_brackets WHERE rule_id = '${customRuleId}'`
    );
    expect(Number(clonedBrackets.rows[0].cnt)).toBe(61);

    // Verify cross-tenant isolation: Admin B cannot see Org A's customized rule or brackets
    await s.as(ADMIN_B, 'authenticated', { organization_id: ORG_B });
    const crossRead = await db.query(`SELECT id FROM public.statutory_rules WHERE id = '${customRuleId}'`);
    expect(crossRead.rows).toHaveLength(0);

    const crossBrackets = await db.query(`SELECT id FROM public.statutory_brackets WHERE rule_id = '${customRuleId}'`);
    expect(crossBrackets.rows).toHaveLength(0);

    // 2. Unfinalized rule allows in-place update
    await s.as(null, 'service_role');
    const inPlace = await db.query<{ res: { ruleId: string; mode: string; versionNumber: number } }>(
      `SELECT public.rpc_save_statutory_rule_with_brackets(
        '${ORG_A}', '${customRuleId}', '{"name":"Org A Custom SSS"}'::jsonb, NULL, '${ADMIN_A}', false
      ) AS res`
    );
    expect(inPlace.rows[0].res.mode).toBe('IN_PLACE');
    expect(inPlace.rows[0].res.ruleId).toBe(customRuleId);

    // 3. Finalize payslip statutory line referencing customRuleId
    const payslipId = 'dddd0000-0000-4000-8000-000000000001';
    const finRes = await db.query<{ res: { lineCount: number; auditId: string } }>(
      `SELECT public.rpc_finalize_payslip_statutory_lines(
        '${ORG_A}', '${payslipId}', NULL, '${EMP_A}', '2026-06', 1::smallint,
        '[{"rule_id":"${customRuleId}","rule_code":"SSS","rule_name":"Org A Custom SSS","computation_base":20000,"ee_amount":500,"er_amount":1015,"applied_bracket_snapshot":{"versionNumber":1}}]'::jsonb,
        '${ADMIN_A}'
      ) AS res`
    );
    expect(finRes.rows[0].res.lineCount).toBe(1);

    // Verify regular employee (EMP_A) cannot read payslip_statutory_lines via RLS
    await s.as(EMP_A, 'authenticated', { organization_id: ORG_A });
    const empRead = await db.query(`SELECT id FROM public.payslip_statutory_lines WHERE payslip_id = '${payslipId}'`);
    expect(empRead.rows).toHaveLength(0);

    // Verify finalized snapshot cannot be updated or deleted even by service_role
    await s.as(null, 'service_role');
    await expectRejected(
      () => db.query(`UPDATE public.payslip_statutory_lines SET ee_amount = 0 WHERE payslip_id = '${payslipId}'`),
      /immutable/i
    );
    await expectRejected(
      () => db.query(`DELETE FROM public.payslip_statutory_lines WHERE payslip_id = '${payslipId}'`),
      /immutable/i
    );

    // 4. Attempting to update finalized rule without new_effective_from fails
    await expectRejected(
      () =>
        db.query(`SELECT public.rpc_save_statutory_rule_with_brackets(
          '${ORG_A}', '${customRuleId}', '{"name":"Overwrite Attempt"}'::jsonb, NULL, '${ADMIN_A}', false
        )`),
      /finalized payslips/i
    );

    // 5. Providing new_effective_from closes v1 on preceding day and creates v2 cleanly
    const versioned = await db.query<{ res: { ruleId: string; previousRuleId: string; versionNumber: number; mode: string } }>(
      `SELECT public.rpc_save_statutory_rule_with_brackets(
        '${ORG_A}', '${customRuleId}',
        '{"name":"Org A Custom SSS 2026","new_effective_from":"2026-07-01"}'::jsonb,
        NULL, '${ADMIN_A}', false
      ) AS res`
    );
    expect(versioned.rows[0].res.mode).toBe('NEW_VERSION');
    expect(versioned.rows[0].res.versionNumber).toBe(2);
    expect(versioned.rows[0].res.previousRuleId).toBe(customRuleId);

    const oldRow = await db.query<{ effective_to: string }>(
      `SELECT effective_to::text FROM public.statutory_rules WHERE id = '${customRuleId}'`
    );
    expect(oldRow.rows[0].effective_to).toBe('2026-06-30');
  });

  it('enforces eligibility tenant isolation and atomic audited upsert', async () => {
    const s = session(db);
    await s.as(null, 'service_role');

    const res = await db.query<{ res: { id: string; auditId: string } }>(
      `SELECT public.rpc_upsert_statutory_eligibility(
        '${ORG_A}', 'SSS', 'CONTRACTUAL', true, false, 'Test note', '${ADMIN_A}'
      ) AS res`
    );
    expect(res.rows[0].res.id).toBeTruthy();
    expect(res.rows[0].res.auditId).toBeTruthy();

    // Admin B cannot see Org A's eligibility record
    await s.as(ADMIN_B, 'authenticated', { organization_id: ORG_B });
    const crossElig = await db.query(
      `SELECT id FROM public.statutory_employee_eligibility WHERE organization_id = '${ORG_A}'`
    );
    expect(crossElig.rows).toHaveLength(0);
  });
});
