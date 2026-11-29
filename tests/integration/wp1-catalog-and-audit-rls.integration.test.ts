// ==============================================================================
// PAYPULSE — WP-1 PERMISSION CATALOG & PO-DEC-06 AUDIT RLS VALIDATION (PGlite)
// File: tests/integration/wp1-catalog-and-audit-rls.integration.test.ts
// Scope:
//   - PO-DEC-06: AuditLogs module & AuditLogs.View action, PayrollProcessing.Approve
//     action (separate from PayrollProcessing.Edit), audit_logs_select_policy RLS
//   - PO-DEC-07: Delegation module & Delegation.{View,Create,Edit,Revoke} catalog
//     entries ONLY (zero delegation runtime, zero implicit .View for Create/Revoke)
//   - Migration idempotency & zero unintended default grants
//   - Preservation of audit immutability & READ-02 support-access lockdown
// ==============================================================================

import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, expectRejected, session } from './helpers/pg-harness.js';

describe('WP-1 — Permission Catalog Alignment & PO-DEC-06 Audit RLS (PGlite)', () => {
  let db: PGlite;
  let s: ReturnType<typeof session>;

  const ORG_A = '91000000-0000-0000-0000-00000000000a';
  const ORG_B = '91000000-0000-0000-0000-00000000000b';
  const DEPT_A = '92000000-0000-0000-0000-00000000000a';
  const DEPT_A_INACTIVE = '92000000-0000-0000-0000-00000000000c';
  const DEPT_B = '92000000-0000-0000-0000-00000000000b';

  const U_SUPER = '93000000-0000-0000-0000-000000000001';
  const U_SUPER_INACTIVE = '93000000-0000-0000-0000-000000000002';
  const U_OWNER_A = '93000000-0000-0000-0000-000000000003';
  const U_ADMIN_NO_AUDIT = '93000000-0000-0000-0000-000000000004';
  const U_ADMIN_WITH_AUDIT = '93000000-0000-0000-0000-000000000005';
  const U_MEMBER_NO_AUDIT = '93000000-0000-0000-0000-000000000006';
  const U_MEMBER_WITH_AUDIT = '93000000-0000-0000-0000-000000000007';
  const U_MEMBER_DENIED_AUDIT = '93000000-0000-0000-0000-000000000008';
  const U_PAYROLL_EDIT = '93000000-0000-0000-0000-000000000009';
  const U_PAYROLL_APPROVE = '93000000-0000-0000-0000-000000000010';
  const U_DELEG_CREATE = '93000000-0000-0000-0000-000000000011';
  const U_OWNER_B = '93000000-0000-0000-0000-000000000012';

  const R_ORG_ADMIN_A = '94000000-0000-0000-0000-000000000001';
  const R_STAFF_A = '94000000-0000-0000-0000-000000000002';
  const R_PAY_EDITOR = '94000000-0000-0000-0000-000000000003';
  const R_PAY_APPROVER = '94000000-0000-0000-0000-000000000004';
  const R_DELEG_CREATOR = '94000000-0000-0000-0000-000000000005';
  const R_ORG_ADMIN_B = '94000000-0000-0000-0000-000000000006';

  const LOG_A = '95000000-0000-0000-0000-00000000000a';
  const LOG_B = '95000000-0000-0000-0000-00000000000b';
  const LOG_PLAT = '95000000-0000-0000-0000-00000000000c';

  beforeAll(async () => {
    db = await createMigratedDb();
    s = session(db);
    await s.owner();

    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${U_SUPER}', 'super@wp1.test'),
        ('${U_SUPER_INACTIVE}', 'super-off@wp1.test'),
        ('${U_OWNER_A}', 'owner-a@wp1.test'),
        ('${U_ADMIN_NO_AUDIT}', 'admin-no-audit@wp1.test'),
        ('${U_ADMIN_WITH_AUDIT}', 'admin-audit@wp1.test'),
        ('${U_MEMBER_NO_AUDIT}', 'member-no-audit@wp1.test'),
        ('${U_MEMBER_WITH_AUDIT}', 'member-audit@wp1.test'),
        ('${U_MEMBER_DENIED_AUDIT}', 'member-denied@wp1.test'),
        ('${U_PAYROLL_EDIT}', 'pay-edit@wp1.test'),
        ('${U_PAYROLL_APPROVE}', 'pay-approve@wp1.test'),
        ('${U_DELEG_CREATE}', 'deleg-create@wp1.test'),
        ('${U_OWNER_B}', 'owner-b@wp1.test');

      INSERT INTO public.organizations (id, code, slug, name, status, start_date) VALUES
        ('${ORG_A}', 'WP1A', 'wp1-a', 'WP1 Org A', 'Active', now()),
        ('${ORG_B}', 'WP1B', 'wp1-b', 'WP1 Org B', 'Active', now());

      INSERT INTO public.departments (id, organization_id, parent_department_id, code, name, is_active) VALUES
        ('${DEPT_A}', '${ORG_A}', NULL, 'HQ-A', 'Org A HQ', true),
        ('${DEPT_A_INACTIVE}', '${ORG_A}', '${DEPT_A}', 'INACT', 'Inactive Dept', false),
        ('${DEPT_B}', '${ORG_B}', NULL, 'HQ-B', 'Org B HQ', true);

      INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
        ('${U_SUPER}', NULL, NULL, 'Active SuperAdmin', 'super@wp1.test', true, false, true),
        ('${U_SUPER_INACTIVE}', NULL, NULL, 'Inactive SuperAdmin', 'super-off@wp1.test', true, false, false),
        ('${U_OWNER_A}', '${ORG_A}', '${DEPT_A}', 'Org A Owner', 'owner-a@wp1.test', false, true, true),
        ('${U_ADMIN_NO_AUDIT}', '${ORG_A}', '${DEPT_A}', 'Org A Admin (No Audit)', 'admin-no-audit@wp1.test', false, true, true),
        ('${U_ADMIN_WITH_AUDIT}', '${ORG_A}', '${DEPT_A}', 'Org A Admin (With Audit)', 'admin-audit@wp1.test', false, true, true),
        ('${U_MEMBER_NO_AUDIT}', '${ORG_A}', '${DEPT_A}', 'Org A Member', 'member-no-audit@wp1.test', false, false, true),
        ('${U_MEMBER_WITH_AUDIT}', '${ORG_A}', '${DEPT_A}', 'Org A Auditor', 'member-audit@wp1.test', false, false, true),
        ('${U_MEMBER_DENIED_AUDIT}', '${ORG_A}', '${DEPT_A}', 'Org A Denied Auditor', 'member-denied@wp1.test', false, false, true),
        ('${U_PAYROLL_EDIT}', '${ORG_A}', '${DEPT_A}', 'Payroll Editor', 'pay-edit@wp1.test', false, false, true),
        ('${U_PAYROLL_APPROVE}', '${ORG_A}', '${DEPT_A}', 'Payroll Approver', 'pay-approve@wp1.test', false, false, true),
        ('${U_DELEG_CREATE}', '${ORG_A}', '${DEPT_A}', 'Delegation Creator', 'deleg-create@wp1.test', false, false, true),
        ('${U_OWNER_B}', '${ORG_B}', '${DEPT_B}', 'Org B Owner', 'owner-b@wp1.test', false, true, true);

      -- License AuditLogs, PayrollProcessing, and Delegation for ORG_A and DEPT_A
      INSERT INTO public.organization_modules (organization_id, module_id, is_active)
      SELECT '${ORG_A}', m.id, true
      FROM public.modules m
      WHERE m.code IN ('AuditLogs', 'PayrollProcessing', 'Delegation');

      INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active)
      SELECT '${ORG_A}', ma.module_id, ma.id, true
      FROM public.module_actions ma
      JOIN public.modules m ON m.id = ma.module_id
      WHERE m.code IN ('AuditLogs', 'PayrollProcessing', 'Delegation');

      INSERT INTO public.department_modules (organization_id, department_id, module_id)
      SELECT '${ORG_A}', '${DEPT_A}', m.id
      FROM public.modules m
      WHERE m.code IN ('AuditLogs', 'PayrollProcessing', 'Delegation');

      INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
        ('${R_ORG_ADMIN_A}', '${ORG_A}', 'ORG_ADMIN', 'Org Admin A', 'CUSTOM', true),
        ('${R_STAFF_A}', '${ORG_A}', 'STAFF', 'Staff A', 'CUSTOM', true),
        ('${R_PAY_EDITOR}', '${ORG_A}', 'PAY_EDITOR', 'Payroll Editor', 'CUSTOM', true),
        ('${R_PAY_APPROVER}', '${ORG_A}', 'PAY_APPROVER', 'Payroll Approver', 'CUSTOM', true),
        ('${R_DELEG_CREATOR}', '${ORG_A}', 'DELEG_CREATOR', 'Delegation Creator', 'CUSTOM', true),
        ('${R_ORG_ADMIN_B}', '${ORG_B}', 'ORG_ADMIN', 'Org Admin B', 'CUSTOM', true);

      INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
      SELECT '${ORG_A}', '${R_PAY_EDITOR}', ma.id
      FROM public.module_actions ma WHERE ma.full_key = 'PayrollProcessing.Edit';

      INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
      SELECT '${ORG_A}', '${R_PAY_APPROVER}', ma.id
      FROM public.module_actions ma WHERE ma.full_key = 'PayrollProcessing.Approve';

      INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
      SELECT '${ORG_A}', '${R_DELEG_CREATOR}', ma.id
      FROM public.module_actions ma WHERE ma.full_key IN ('Delegation.Create', 'Delegation.Revoke');

      -- Seed non-owner members directly; use onboarding/role triggers safely by disabling user trigger only for test fixture owner bootstrap
      INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
        ('${ORG_A}', '${U_MEMBER_NO_AUDIT}', '${R_STAFF_A}', '${DEPT_A}', false, true),
        ('${ORG_A}', '${U_MEMBER_WITH_AUDIT}', '${R_STAFF_A}', '${DEPT_A}', false, true),
        ('${ORG_A}', '${U_MEMBER_DENIED_AUDIT}', '${R_STAFF_A}', '${DEPT_A}', false, true),
        ('${ORG_A}', '${U_PAYROLL_EDIT}', '${R_PAY_EDITOR}', '${DEPT_A}', false, true),
        ('${ORG_A}', '${U_PAYROLL_APPROVE}', '${R_PAY_APPROVER}', '${DEPT_A}', false, true),
        ('${ORG_A}', '${U_DELEG_CREATE}', '${R_DELEG_CREATOR}', '${DEPT_A}', false, true);

      INSERT INTO public.user_roles (organization_id, user_id, role_id) VALUES
        ('${ORG_A}', '${U_MEMBER_NO_AUDIT}', '${R_STAFF_A}'),
        ('${ORG_A}', '${U_MEMBER_WITH_AUDIT}', '${R_STAFF_A}'),
        ('${ORG_A}', '${U_MEMBER_DENIED_AUDIT}', '${R_STAFF_A}'),
        ('${ORG_A}', '${U_PAYROLL_EDIT}', '${R_PAY_EDITOR}'),
        ('${ORG_A}', '${U_PAYROLL_APPROVE}', '${R_PAY_APPROVER}'),
        ('${ORG_A}', '${U_DELEG_CREATE}', '${R_DELEG_CREATOR}');

      -- Fixture-only: seed ORG_ADMIN non-owners and owners under postgres test harness
      ALTER TABLE public.organization_members DISABLE TRIGGER trg_phase31b_organization_member_role_assignment;
      ALTER TABLE public.user_roles DISABLE TRIGGER trg_phase31b_user_role_assignment;

      INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
        ('${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}', '${DEPT_A}', true, true),
        ('${ORG_A}', '${U_ADMIN_NO_AUDIT}', '${R_ORG_ADMIN_A}', '${DEPT_A}', false, true),
        ('${ORG_A}', '${U_ADMIN_WITH_AUDIT}', '${R_ORG_ADMIN_A}', '${DEPT_A}', false, true),
        ('${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}', '${DEPT_B}', true, true);

      INSERT INTO public.user_roles (organization_id, user_id, role_id) VALUES
        ('${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}'),
        ('${ORG_A}', '${U_ADMIN_NO_AUDIT}', '${R_ORG_ADMIN_A}'),
        ('${ORG_A}', '${U_ADMIN_WITH_AUDIT}', '${R_ORG_ADMIN_A}'),
        ('${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}');

      ALTER TABLE public.organization_members ENABLE TRIGGER trg_phase31b_organization_member_role_assignment;
      ALTER TABLE public.user_roles ENABLE TRIGGER trg_phase31b_user_role_assignment;

      -- Explicit AuditLogs.View grants (and DENY)
      INSERT INTO public.user_permissions (organization_id, user_id, module_action_id, effect)
      SELECT '${ORG_A}', '${U_ADMIN_WITH_AUDIT}', ma.id, 'GRANT'
      FROM public.module_actions ma WHERE ma.full_key = 'AuditLogs.View';

      INSERT INTO public.user_permissions (organization_id, user_id, module_action_id, effect)
      SELECT '${ORG_A}', '${U_MEMBER_WITH_AUDIT}', ma.id, 'GRANT'
      FROM public.module_actions ma WHERE ma.full_key = 'AuditLogs.View';

      INSERT INTO public.user_permissions (organization_id, user_id, module_action_id, effect)
      SELECT '${ORG_A}', '${U_MEMBER_DENIED_AUDIT}', ma.id, 'DENY'
      FROM public.module_actions ma WHERE ma.full_key = 'AuditLogs.View';

      -- Seed audit_logs rows across Org A, Org B, and Platform (NULL org)
      INSERT INTO public.audit_logs (id, organization_id, actor_id, actor_name, actor_type, module_id, entity_type, entity_id, action) VALUES
        ('${LOG_A}', '${ORG_A}', '${U_OWNER_A}', 'Org A Owner', 'ADMIN', 'AuditLogs', 'departments', '${DEPT_A}', 'CREATE'),
        ('${LOG_B}', '${ORG_B}', '${U_OWNER_B}', 'Org B Owner', 'ADMIN', 'AuditLogs', 'departments', '${DEPT_B}', 'CREATE'),
        ('${LOG_PLAT}', NULL, '${U_SUPER}', 'Active SuperAdmin', 'SUPER_ADMIN', 'PLATFORM', 'organizations', '${ORG_A}', 'CREATE');
    `);
  }, 60_000);

  describe('1. Catalog Completeness, Uniqueness & Idempotency', () => {
    it('contains exactly one AuditLogs module and one AuditLogs.View action', async () => {
      await s.owner();
      const mods = await db.query<{ code: string; category: string }>(
        `SELECT code, category FROM public.modules WHERE code = 'AuditLogs'`
      );
      expect(mods.rows).toHaveLength(1);
      expect(mods.rows[0].category).toBe('Administration');

      const acts = await db.query<{ full_key: string; action: string }>(
        `SELECT full_key, action FROM public.module_actions WHERE full_key = 'AuditLogs.View'`
      );
      expect(acts.rows).toHaveLength(1);
      expect(acts.rows[0].action).toBe('View');
    });

    it('preserves PayrollProcessing.Edit and adds exactly one PayrollProcessing.Approve action', async () => {
      await s.owner();
      const acts = await db.query<{ full_key: string }>(
        `SELECT ma.full_key
         FROM public.module_actions ma
         JOIN public.modules m ON m.id = ma.module_id
         WHERE m.code = 'PayrollProcessing'
         ORDER BY ma.full_key`
      );
      expect(acts.rows.map((r) => r.full_key)).toEqual([
        'PayrollProcessing.Add',
        'PayrollProcessing.Approve',
        'PayrollProcessing.Delete',
        'PayrollProcessing.Edit',
        'PayrollProcessing.View',
      ]);
    });

    it('contains exactly one Delegation module and all four Delegation.* actions (no legacy RoleDelegation.*)', async () => {
      await s.owner();
      const mods = await db.query<{ code: string }>(
        `SELECT code FROM public.modules WHERE code = 'Delegation'`
      );
      expect(mods.rows).toHaveLength(1);

      const acts = await db.query<{ full_key: string }>(
        `SELECT ma.full_key
         FROM public.module_actions ma
         JOIN public.modules m ON m.id = ma.module_id
         WHERE m.code = 'Delegation'
         ORDER BY ma.full_key`
      );
      expect(acts.rows.map((r) => r.full_key)).toEqual([
        'Delegation.Create',
        'Delegation.Edit',
        'Delegation.Revoke',
        'Delegation.View',
      ]);

      const legacy = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM public.module_actions WHERE full_key LIKE 'RoleDelegation.%'`
      );
      expect(Number(legacy.rows[0].count)).toBe(0);
    });

    it('is idempotent on reapplication and creates zero duplicates', async () => {
      await s.owner();
      const migrationPath = path.resolve(
        'supabase/migrations/20261127000002_wp1_permission_catalog_and_po_dec_06_authorization.sql'
      );
      const sql = fs.readFileSync(migrationPath, 'utf8');
      await db.exec(sql);

      const counts = await db.query<{ full_key: string; cnt: string }>(
        `SELECT full_key, count(*)::text AS cnt
         FROM public.module_actions
         WHERE full_key IN (
           'AuditLogs.View',
           'PayrollProcessing.Edit',
           'PayrollProcessing.Approve',
           'Delegation.View',
           'Delegation.Create',
           'Delegation.Edit',
           'Delegation.Revoke'
         )
         GROUP BY full_key
         ORDER BY full_key`
      );
      expect(counts.rows).toHaveLength(7);
      for (const row of counts.rows) {
        expect(Number(row.cnt)).toBe(1);
      }
    });

    it('does not implicitly grant Delegation.View from Delegation.Create or Delegation.Revoke', async () => {
      await s.as(null, 'service_role');
      const res = await db.query<{ perms: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}', '${U_DELEG_CREATE}') AS perms`
      );
      expect(res.rows[0].perms).toContain('Delegation.Create');
      expect(res.rows[0].perms).toContain('Delegation.Revoke');
      expect(res.rows[0].perms).not.toContain('Delegation.View');
    });

    it('resolves PayrollProcessing.Edit and PayrollProcessing.Approve independently in SQL resolver', async () => {
      await s.as(null, 'service_role');
      const editRes = await db.query<{ perms: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}', '${U_PAYROLL_EDIT}') AS perms`
      );
      expect(editRes.rows[0].perms).toContain('PayrollProcessing.Edit');
      expect(editRes.rows[0].perms).toContain('PayrollProcessing.View');
      expect(editRes.rows[0].perms).not.toContain('PayrollProcessing.Approve');

      const appRes = await db.query<{ perms: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}', '${U_PAYROLL_APPROVE}') AS perms`
      );
      expect(appRes.rows[0].perms).toContain('PayrollProcessing.Approve');
      expect(appRes.rows[0].perms).toContain('PayrollProcessing.View');
      expect(appRes.rows[0].perms).not.toContain('PayrollProcessing.Edit');
    });
  });

  describe('2. PO-DEC-06 Audit Log RLS Policy Enforcement', () => {
    it('Active Platform SuperAdmin reads platform-wide and NULL-org audit rows', async () => {
      await s.as(U_SUPER, 'authenticated');
      const res = await db.query<{ id: string }>(
        `SELECT id FROM public.audit_logs WHERE id IN ('${LOG_A}', '${LOG_B}', '${LOG_PLAT}') ORDER BY id`
      );
      expect(res.rows.map((r) => r.id)).toEqual([LOG_A, LOG_B, LOG_PLAT]);
    });

    it('Inactive Platform SuperAdmin is denied all audit rows', async () => {
      await s.as(U_SUPER_INACTIVE, 'authenticated');
      const res = await db.query<{ id: string }>(`SELECT id FROM public.audit_logs`);
      expect(res.rows).toHaveLength(0);
    });

    it('Verified Organization Owner reads ONLY own organization audit rows (no Org B, no NULL-org)', async () => {
      await s.as(U_OWNER_A, 'authenticated');
      const all = await db.query<{ id: string; organization_id: string | null }>(
        `SELECT id, organization_id FROM public.audit_logs`
      );
      expect(all.rows.length).toBeGreaterThan(0);
      expect(all.rows.every((r) => r.organization_id === ORG_A)).toBe(true);
      expect(all.rows.filter((r) => [LOG_A, LOG_B, LOG_PLAT].includes(r.id)).map((r) => r.id)).toEqual([LOG_A]);
    });

    it('Non-owner ORG_ADMIN WITHOUT AuditLogs.View is DENIED (0 rows; S5-DEC-T07)', async () => {
      await s.as(U_ADMIN_NO_AUDIT, 'authenticated');
      const res = await db.query<{ id: string }>(`SELECT id FROM public.audit_logs`);
      expect(res.rows).toHaveLength(0);
    });

    it('Non-owner ORG_ADMIN WITH explicit AuditLogs.View reads ONLY own organization rows', async () => {
      await s.as(U_ADMIN_WITH_AUDIT, 'authenticated');
      const all = await db.query<{ id: string; organization_id: string | null }>(
        `SELECT id, organization_id FROM public.audit_logs`
      );
      expect(all.rows.length).toBeGreaterThan(0);
      expect(all.rows.every((r) => r.organization_id === ORG_A)).toBe(true);
      expect(all.rows.filter((r) => [LOG_A, LOG_B, LOG_PLAT].includes(r.id)).map((r) => r.id)).toEqual([LOG_A]);
    });

    it('Ordinary member WITHOUT AuditLogs.View is DENIED (0 rows)', async () => {
      await s.as(U_MEMBER_NO_AUDIT, 'authenticated');
      const res = await db.query<{ id: string }>(`SELECT id FROM public.audit_logs`);
      expect(res.rows).toHaveLength(0);
    });

    it('Ordinary member WITH explicit AuditLogs.View reads ONLY own organization rows', async () => {
      await s.as(U_MEMBER_WITH_AUDIT, 'authenticated');
      const all = await db.query<{ id: string; organization_id: string | null }>(
        `SELECT id, organization_id FROM public.audit_logs`
      );
      expect(all.rows.length).toBeGreaterThan(0);
      expect(all.rows.every((r) => r.organization_id === ORG_A)).toBe(true);
      expect(all.rows.filter((r) => [LOG_A, LOG_B, LOG_PLAT].includes(r.id)).map((r) => r.id)).toEqual([LOG_A]);
    });

    it('Ordinary member with explicit DENY on AuditLogs.View is DENIED (0 rows)', async () => {
      await s.as(U_MEMBER_DENIED_AUDIT, 'authenticated');
      const res = await db.query<{ id: string }>(`SELECT id FROM public.audit_logs`);
      expect(res.rows).toHaveLength(0);
    });
  });

  describe('3. Preserved Security Invariants (Immutability & READ-02)', () => {
    it('preserves audit_logs immutability trigger on UPDATE and DELETE', async () => {
      await s.owner();
      await expectRejected(
        () => db.exec(`UPDATE public.audit_logs SET actor_name = 'Tampered' WHERE id = '${LOG_A}'`),
        /immutable/i
      );
      await expectRejected(
        () => db.exec(`DELETE FROM public.audit_logs WHERE id = '${LOG_A}'`),
        /immutable/i
      );
    });

    it('preserves READ-02 support_access_sessions lockdown and SuperAdmin resolver fail-closed', async () => {
      await s.owner();
      const rls = await db.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        `SELECT c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'support_access_sessions'`
      );
      expect(rls.rows[0].relrowsecurity).toBe(true);
      expect(rls.rows[0].relforcerowsecurity).toBe(true);

      await s.as(null, 'service_role');
      const saPerms = await db.query<{ perms: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}', '${U_SUPER}') AS perms`
      );
      expect(saPerms.rows[0].perms).toEqual([]);
    });
  });
});
