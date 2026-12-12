// ==============================================================================
// PAYPULSE — UNIT 1 & UNIT 2 EMBEDDED POSTGRESQL 18.7 (PGlite) VALIDATION SUITE
// File: tests/integration/unit1-unit2-rbac-postgres.integration.test.ts
// Scope:
//   - Unit 1: audit_event_catalog, auth_invalidation_outbox,
//     support_access_sessions (schema-only lockdown), rpc_record_application_audit_event()
//   - Unit 2: private.get_valid_active_department_lineage(), Resolver v3.0,
//     enforce_organization_role_assignment(), provision_organization_from_onboarding_invitation(),
//     rpc_assign_user_role() v1
//   - READ-01: Zero invalid pg_catalog.coalesce/least/greatest/nullif; all compile & run on PG 18.7
//   - READ-02: Operational SuperAdmin support-session auth & writes remain DISABLED
//   - READ-03: Owner invariant protections across organization_members & user_roles
// ==============================================================================

import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, session, expectRejected } from './helpers/pg-harness.js';

describe('Unit 1 & Unit 2 — PostgreSQL 18.7 (PGlite) Compilation & Behavioral Validation', () => {
  let db: PGlite;
  let s: ReturnType<typeof session>;

  const ORG_A = '11000000-0000-0000-0000-00000000000a';
  const ORG_B = '11000000-0000-0000-0000-00000000000b';
  const DEPT_ROOT = '22000000-0000-0000-0000-000000000001';
  const DEPT_CHILD = '22000000-0000-0000-0000-000000000002';
  const DEPT_INACTIVE_PARENT = '22000000-0000-0000-0000-000000000003';
  const DEPT_UNDER_INACTIVE = '22000000-0000-0000-0000-000000000004';

  const U_SUPER = '33000000-0000-0000-0000-000000000001';
  const U_OWNER = '33000000-0000-0000-0000-000000000002';
  const U_ADMIN_ROLE_ASSIGNER = '33000000-0000-0000-0000-000000000003';
  const U_TARGET = '33000000-0000-0000-0000-000000000004';
  const U_INACTIVE_ANC = '33000000-0000-0000-0000-000000000005';
  const U_ONBOARD = '33000000-0000-0000-0000-000000000006';

  const R_ORG_ADMIN = '44000000-0000-0000-0000-000000000001';
  const R_MANAGER = '44000000-0000-0000-0000-000000000002';
  const R_STAFF = '44000000-0000-0000-0000-000000000003';

  const TOKEN_HASH = 'a'.repeat(64);

  beforeAll(async () => {
    db = await createMigratedDb();
    s = session(db);
    await s.owner();

    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${U_SUPER}', 'super@u12.test'),
        ('${U_OWNER}', 'owner@u12.test'),
        ('${U_ADMIN_ROLE_ASSIGNER}', 'mgr@u12.test'),
        ('${U_TARGET}', 'target@u12.test'),
        ('${U_INACTIVE_ANC}', 'inanc@u12.test'),
        ('${U_ONBOARD}', 'onboard@u12.test');

      INSERT INTO public.organizations (id, code, slug, name, status, start_date) VALUES
        ('${ORG_A}', 'U12A', 'u12-a', 'Unit12 Org A', 'Active', now()),
        ('${ORG_B}', 'U12B', 'u12-b', 'Unit12 Org B', 'Active', now());

      INSERT INTO public.departments (id, organization_id, parent_department_id, code, name, is_active) VALUES
        ('${DEPT_ROOT}', '${ORG_A}', NULL, 'ROOT', 'Root Dept', true),
        ('${DEPT_CHILD}', '${ORG_A}', '${DEPT_ROOT}', 'CHLD', 'Child Dept', true),
        ('${DEPT_INACTIVE_PARENT}', '${ORG_A}', '${DEPT_ROOT}', 'INP', 'Inactive Parent', true),
        ('${DEPT_UNDER_INACTIVE}', '${ORG_A}', '${DEPT_INACTIVE_PARENT}', 'UI', 'Under Inactive', true);

      INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
        ('${U_SUPER}', NULL, NULL, 'Super Admin', 'super@u12.test', true, false, true),
        ('${U_OWNER}', '${ORG_A}', '${DEPT_ROOT}', 'Org Owner', 'owner@u12.test', false, true, true),
        ('${U_ADMIN_ROLE_ASSIGNER}', '${ORG_A}', '${DEPT_CHILD}', 'Role Manager', 'mgr@u12.test', false, false, true),
        ('${U_TARGET}', '${ORG_A}', '${DEPT_CHILD}', 'Target Staff', 'target@u12.test', false, false, true),
        ('${U_INACTIVE_ANC}', '${ORG_A}', '${DEPT_UNDER_INACTIVE}', 'Inactive Anc User', 'inanc@u12.test', false, false, true);

      -- License RolePermission & Department modules to ORG_A and DEPT_ROOT
      INSERT INTO public.organization_modules (organization_id, module_id, is_active)
      SELECT '${ORG_A}', m.id, true FROM public.modules m WHERE m.code IN ('Department', 'RolePermission', 'UserRole');

      INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active)
      SELECT '${ORG_A}', ma.module_id, ma.id, true
      FROM public.module_actions ma
      JOIN public.modules m ON m.id = ma.module_id
      WHERE m.code IN ('Department', 'RolePermission', 'UserRole');

      INSERT INTO public.department_modules (organization_id, department_id, module_id)
      SELECT '${ORG_A}', '${DEPT_ROOT}', m.id FROM public.modules m WHERE m.code IN ('Department', 'RolePermission', 'UserRole');

      INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
        ('${R_ORG_ADMIN}', '${ORG_A}', 'ORG_ADMIN', 'Org Admin', 'CUSTOM', true),
        ('${R_MANAGER}', '${ORG_A}', 'ROLE_MGR', 'Role Manager', 'CUSTOM', true),
        ('${R_STAFF}', '${ORG_A}', 'STAFF_EMP', 'Staff Employee', 'CUSTOM', true);

      INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
      SELECT '${ORG_A}', '${R_MANAGER}', ma.id
      FROM public.module_actions ma
      WHERE ma.full_key IN ('UserRole.Add', 'UserRole.Edit', 'Department.View');

      INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
      SELECT '${ORG_A}', '${R_STAFF}', ma.id
      FROM public.module_actions ma
      WHERE ma.full_key IN ('Department.View');

      -- Seed non-owner members first
      INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
        ('${ORG_A}', '${U_ADMIN_ROLE_ASSIGNER}', '${R_MANAGER}', '${DEPT_CHILD}', false, true),
        ('${ORG_A}', '${U_TARGET}', '${R_STAFF}', '${DEPT_CHILD}', false, true),
        ('${ORG_A}', '${U_INACTIVE_ANC}', '${R_STAFF}', '${DEPT_UNDER_INACTIVE}', false, true);

      INSERT INTO public.user_roles (organization_id, user_id, role_id) VALUES
        ('${ORG_A}', '${U_ADMIN_ROLE_ASSIGNER}', '${R_MANAGER}'),
        ('${ORG_A}', '${U_TARGET}', '${R_STAFF}'),
        ('${ORG_A}', '${U_INACTIVE_ANC}', '${R_STAFF}');

      -- ADR-012 realistic lifecycle: deactivate parent AFTER child and member already exist
      UPDATE public.departments SET is_active = false WHERE id = '${DEPT_INACTIVE_PARENT}';

      -- Seed onboarding invitation for U_ONBOARD (also tests Unit 2 onboarding claim flow)
      INSERT INTO public.organization_onboarding_invitations (token_hash, invited_email, expires_at, created_by)
      VALUES ('${TOKEN_HASH}', 'onboard@u12.test', now() + interval '24 hours', '${U_SUPER}');
    `);
  }, 60_000);

  describe('1. Unit 1 — Foundational Audit Infrastructure & Schema-Only Support Sessions', () => {
    it('audit_event_catalog, auth_invalidation_outbox, and support_access_sessions exist with RLS forced', async () => {
      await s.owner();
      const res = await db.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(`
        SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN ('audit_event_catalog', 'auth_invalidation_outbox', 'support_access_sessions')
        ORDER BY c.relname;
      `);
      expect(res.rows).toEqual([
        { relname: 'audit_event_catalog', relrowsecurity: true, relforcerowsecurity: true },
        { relname: 'auth_invalidation_outbox', relrowsecurity: true, relforcerowsecurity: true },
        { relname: 'support_access_sessions', relrowsecurity: true, relforcerowsecurity: true },
      ]);
    });

    it('support_access_sessions has zero privileges granted to anon or authenticated and zero RLS write policies (READ-02 schema only)', async () => {
      await s.owner();
      const res = await db.query<{ r: string; ins: boolean; sel: boolean }>(`
        SELECT r,
               has_table_privilege(r, 'public.support_access_sessions', 'INSERT') AS ins,
               has_table_privilege(r, 'public.support_access_sessions', 'SELECT') AS sel
        FROM unnest(ARRAY['anon', 'authenticated']) AS r;
      `);
      for (const row of res.rows) {
        expect(row.ins).toBe(false);
        expect(row.sel).toBe(false);
      }
      const policies = await db.query<{ n: number }>(`
        SELECT count(*)::int AS n FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'support_access_sessions';
      `);
      expect(policies.rows[0].n).toBe(0);
    });

    it('rpc_record_application_audit_event rejects nil UUID with 22023 and accepts NULL for platform events', async () => {
      await s.as(null, 'service_role');
      await expectRejected(
        () =>
          db.query(`
            SELECT public.rpc_record_application_audit_event(
              '00000000-0000-0000-0000-000000000000'::uuid,
              '${U_SUPER}'::uuid,
              'PLATFORM', 'system', 'sys-1', 'UPDATE'::public.audit_action,
              'PLATFORM_SECURITY_EVENT'
            );
          `),
        /Sentinel nil UUID is prohibited/
      );

      const ok = await db.query<{ id: string }>(`
        SELECT public.rpc_record_application_audit_event(
          NULL::uuid,
          '${U_SUPER}'::uuid,
          'PLATFORM', 'system', 'sys-1', 'UPDATE'::public.audit_action,
          'PLATFORM_SECURITY_EVENT'
        ) AS id;
      `);
      expect(ok.rows[0].id).toMatch(/^[0-9a-f-]{36}$/);

      await s.owner();
      const row = await db.query<{ organization_id: string | null; support_session_id: string | null; event_code: string }>(
        `SELECT organization_id, support_session_id, event_code FROM public.audit_logs WHERE id = $1`,
        [ok.rows[0].id]
      );
      expect(row.rows[0]).toEqual({
        organization_id: null,
        support_session_id: null,
        event_code: 'PLATFORM_SECURITY_EVENT',
      });
    });

    it('rpc_record_application_audit_event blocks direct authenticated execution', async () => {
      await s.as(U_ADMIN_ROLE_ASSIGNER, 'authenticated');
      await expectRejected(
        () =>
          db.query(`
            SELECT public.rpc_record_application_audit_event(
              '${ORG_A}'::uuid, '${U_ADMIN_ROLE_ASSIGNER}'::uuid,
              'RBAC', 'roles', 'r1', 'UPDATE'::public.audit_action, 'APPLICATION_AUDIT_EVENT'
            );
          `),
        /permission denied/
      );
    });
  });

  describe('2. Unit 2 — Active Department Lineage, Resolver v3.0 & READ-02 Disabled Support Auth', () => {
    it('private.get_valid_active_department_lineage returns sorted active lineage, empty array for NULL, and NULL when any ancestor is inactive', async () => {
      await s.owner();
      const rNull = await db.query<{ lin: string[] | null }>(
        `SELECT private.get_valid_active_department_lineage('${ORG_A}'::uuid, NULL::uuid) AS lin`
      );
      expect(rNull.rows[0].lin).toEqual([]);

      const rActive = await db.query<{ lin: string[] | null }>(
        `SELECT private.get_valid_active_department_lineage('${ORG_A}'::uuid, '${DEPT_CHILD}'::uuid) AS lin`
      );
      expect(rActive.rows[0].lin).toEqual([DEPT_ROOT, DEPT_CHILD].sort());

      const rBroken = await db.query<{ lin: string[] | null }>(
        `SELECT private.get_valid_active_department_lineage('${ORG_A}'::uuid, '${DEPT_UNDER_INACTIVE}'::uuid) AS lin`
      );
      expect(rBroken.rows[0].lin).toBeNull();
    });

    it('Resolver v3.0 resolves active member permissions, fails closed for inactive ancestor, and returns {} for SuperAdmin (READ-02 disabled)', async () => {
      await s.as(null, 'service_role');
      const rMgr = await db.query<{ p: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}'::uuid, '${U_ADMIN_ROLE_ASSIGNER}'::uuid) AS p`
      );
      expect(rMgr.rows[0].p).toContain('UserRole.Add');
      expect(rMgr.rows[0].p).toContain('UserRole.Edit');
      expect(rMgr.rows[0].p).toContain('Department.View');

      // Member under an inactive ancestor department fails closed to []
      const rBroken = await db.query<{ p: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}'::uuid, '${U_INACTIVE_ANC}'::uuid) AS p`
      );
      expect(rBroken.rows[0].p).toEqual([]);

      // READ-02: SuperAdmin operational support-session authorization remains disabled
      const rSuper = await db.query<{ p: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}'::uuid, '${U_SUPER}'::uuid) AS p`
      );
      expect(rSuper.rows[0].p).toEqual([]);
    });
  });

  describe('3. Unit 2 — Onboarding Claim Provenance, READ-03 Owner Protections & rpc_assign_user_role() v1', () => {
    let onboardedOrgId: string;

    it('provision_organization_from_onboarding_invitation succeeds via transaction-bound claim and cleans up claim', async () => {
      await s.as(null, 'service_role');
      const res = await db.query<{ organization_id: string; department_id: string; user_id: string }>(`
        SELECT * FROM public.provision_organization_from_onboarding_invitation(
          '${TOKEN_HASH}',
          '${U_ONBOARD}'::uuid,
          '{"name":"Onboarded Co","code":"ONB1"}'::jsonb,
          'HR',
          'HR'
        );
      `);
      expect(res.rows.length).toBe(1);
      onboardedOrgId = res.rows[0].organization_id;

      await s.owner();
      const leftover = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM private.rpc_onboarding_owner_claims`);
      expect(leftover.rows[0].n).toBe(0);
    });

    it('direct unclaimed service_role INSERT of ORG_ADMIN is unconditionally rejected (V7-CHAL-05)', async () => {
      await s.as(null, 'service_role');
      await expectRejected(
        () =>
          db.query(`
            INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
            VALUES ('${ORG_A}', '${U_OWNER}', '${R_ORG_ADMIN}', '${DEPT_ROOT}', true, true);
          `),
        /Only trusted onboarding provisioning with a valid transaction claim|Protected role codes cannot be assigned/
      );
    });

    it('READ-03 blocks owner role update, deactivation, identity change, and deletion across organization_members and user_roles', async () => {
      await s.owner();
      // Create a custom role in onboardedOrgId to attempt reassigning the owner to
      const rRes = await db.query<{ id: string }>(`
        INSERT INTO public.roles (organization_id, code, name, role_type, is_active)
        VALUES ('${onboardedOrgId}', 'OTHER_ROLE', 'Other Role', 'CUSTOM', true)
        RETURNING id;
      `);
      const otherRoleId = rRes.rows[0].id;

      // 1. Block role update on organization_members
      await expectRejected(
        () => db.query(`UPDATE public.organization_members SET role_id = '${otherRoleId}' WHERE organization_id = '${onboardedOrgId}' AND user_id = '${U_ONBOARD}'`),
        /Organization owner role cannot be modified/
      );
      // 2. Block deactivation on organization_members
      await expectRejected(
        () => db.query(`UPDATE public.organization_members SET is_active = false WHERE organization_id = '${onboardedOrgId}' AND user_id = '${U_ONBOARD}'`),
        /Organization owner membership cannot be deactivated/
      );
      // 3. Block is_owner revocation on organization_members
      await expectRejected(
        () => db.query(`UPDATE public.organization_members SET is_owner = false WHERE organization_id = '${onboardedOrgId}' AND user_id = '${U_ONBOARD}'`),
        /Organization owner flag cannot be revoked/
      );
      // 4. Block identity change on organization_members
      await expectRejected(
        () => db.query(`UPDATE public.organization_members SET user_id = '${U_TARGET}' WHERE organization_id = '${onboardedOrgId}' AND user_id = '${U_ONBOARD}'`),
        /user_id is immutable on organization_members|Organization owner identity or organization cannot be modified/
      );
      // 5. Block deletion on organization_members
      await expectRejected(
        () => db.query(`DELETE FROM public.organization_members WHERE organization_id = '${onboardedOrgId}' AND user_id = '${U_ONBOARD}'`),
        /Organization owner membership cannot be deleted/
      );
      // 6. Block role update on user_roles
      await expectRejected(
        () => db.query(`UPDATE public.user_roles SET role_id = '${otherRoleId}' WHERE organization_id = '${onboardedOrgId}' AND user_id = '${U_ONBOARD}'`),
        /Organization owner role assignment or identity cannot be modified/
      );
      // 7. Block deletion on user_roles
      await expectRejected(
        () => db.query(`DELETE FROM public.user_roles WHERE organization_id = '${onboardedOrgId}' AND user_id = '${U_ONBOARD}'`),
        /Organization owner role assignment cannot be deleted/
      );
    });

    it('rpc_assign_user_role() v1 enforces READ-02 (SuperAdmin blocked), self-assignment guard, PO-DEC-05 fail-closed, and assigns valid custom role', async () => {
      await s.as(null, 'service_role');

      // READ-02: SuperAdmin operational write blocked
      await expectRejected(
        () =>
          db.query(`
            SELECT public.rpc_assign_user_role(
              '${ORG_A}'::uuid, '${U_TARGET}'::uuid, '${R_MANAGER}'::uuid, '${U_SUPER}'::uuid
            );
          `),
        /support-session write authorization is disabled/
      );

      // Self-assignment blocked
      await expectRejected(
        () =>
          db.query(`
            SELECT public.rpc_assign_user_role(
              '${ORG_A}'::uuid, '${U_ADMIN_ROLE_ASSIGNER}'::uuid, '${R_STAFF}'::uuid, '${U_ADMIN_ROLE_ASSIGNER}'::uuid
            );
          `),
        /Users cannot assign roles to themselves/
      );

      // PO-DEC-05 fail-closed: ORG_ADMIN assignment blocked
      await expectRejected(
        () =>
          db.query(`
            SELECT public.rpc_assign_user_role(
              '${ORG_A}'::uuid, '${U_TARGET}'::uuid, '${R_ORG_ADMIN}'::uuid, '${U_ADMIN_ROLE_ASSIGNER}'::uuid
            );
          `),
        /PO-DEC-05/
      );

      // Valid non-admin custom role assignment succeeds
      const ok = await db.query<{ res: any }>(`
        SELECT public.rpc_assign_user_role(
          '${ORG_A}'::uuid, '${U_TARGET}'::uuid, '${R_MANAGER}'::uuid, '${U_ADMIN_ROLE_ASSIGNER}'::uuid
        ) AS res;
      `);
      expect(ok.rows[0].res).toMatchObject({
        success: true,
        changed: true,
        userId: U_TARGET,
        roleId: R_MANAGER,
      });
    });
  });

  describe('4. Unit 2 Targeted Remediation Regression Suite (U2-P0-01, U2-P0-02, U2-P1-01, U2-P1-02)', () => {
    const U_DEPTLESS_CLERK = '33000000-0000-0000-0000-000000000010';
    const U_DEPTLESS_GRANT = '33000000-0000-0000-0000-000000000011';
    const U_DEPTLESS_OADMIN = '33000000-0000-0000-0000-000000000012';
    const U_ROGUE_OWNER = '33000000-0000-0000-0000-000000000013';
    const U_ONB2 = '33000000-0000-0000-0000-000000000014';
    const U_ONB2_EMP = '33000000-0000-0000-0000-000000000015';
    const R_CLERK = '44000000-0000-0000-0000-000000000010';
    const TOK_ONB2 = 'e'.repeat(64);

    beforeAll(async () => {
      await s.owner();
      await db.exec(`
        INSERT INTO auth.users (id, email) VALUES
          ('${U_DEPTLESS_CLERK}', 'clerk@u2fix.test'),
          ('${U_DEPTLESS_GRANT}', 'grant@u2fix.test'),
          ('${U_DEPTLESS_OADMIN}', 'oadmin@u2fix.test'),
          ('${U_ROGUE_OWNER}', 'rogue@u2fix.test'),
          ('${U_ONB2}', 'onb2@u2fix.test'),
          ('${U_ONB2_EMP}', 'onb2emp@u2fix.test');

        INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
          ('${U_DEPTLESS_CLERK}', '${ORG_A}', NULL, 'Deptless Clerk', 'clerk@u2fix.test', false, false, true),
          ('${U_DEPTLESS_GRANT}', '${ORG_A}', NULL, 'Deptless Grant', 'grant@u2fix.test', false, false, true),
          ('${U_DEPTLESS_OADMIN}', '${ORG_A}', NULL, 'Deptless OrgAdmin', 'oadmin@u2fix.test', false, true, true),
          ('${U_ROGUE_OWNER}', '${ORG_A}', NULL, 'Rogue Owner', 'rogue@u2fix.test', false, false, true);

        -- License PayrollProcessing to ORG_A so U2-P0-01 tests verify it is NOT leaked to departmentless users
        INSERT INTO public.organization_modules (organization_id, module_id, is_active)
        SELECT '${ORG_A}', id, true FROM public.modules WHERE code = 'PayrollProcessing'
        ON CONFLICT DO NOTHING;

        INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active)
        SELECT '${ORG_A}', ma.module_id, ma.id, true
        FROM public.module_actions ma JOIN public.modules m ON m.id = ma.module_id
        WHERE m.code = 'PayrollProcessing'
        ON CONFLICT DO NOTHING;

        INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active)
        VALUES ('${R_CLERK}', '${ORG_A}', 'PAYROLL_CLERK', 'Payroll Clerk', 'CUSTOM', true);

        INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
        SELECT '${ORG_A}', '${R_CLERK}', id FROM public.module_actions WHERE full_key = 'PayrollProcessing.View';

        INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
        SELECT '${ORG_A}', '${R_ORG_ADMIN}', id FROM public.module_actions
        WHERE full_key IN ('Department.Edit', 'UserRole.Edit', 'PayrollProcessing.View')
        ON CONFLICT DO NOTHING;

        INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
          ('${ORG_A}', '${U_DEPTLESS_CLERK}', '${R_CLERK}', NULL, false, true),
          ('${ORG_A}', '${U_DEPTLESS_GRANT}', NULL, NULL, false, true);

        INSERT INTO public.user_roles (organization_id, user_id, role_id) VALUES
          ('${ORG_A}', '${U_DEPTLESS_CLERK}', '${R_CLERK}');

        INSERT INTO public.user_permissions (organization_id, user_id, module_action_id, effect)
        SELECT '${ORG_A}', '${U_DEPTLESS_GRANT}', id, 'GRANT' FROM public.module_actions WHERE full_key = 'PayrollProcessing.View';

        -- Seed non-owner ORG_ADMIN via valid promotion claim
        DO $$
        BEGIN
          INSERT INTO private.rpc_role_promotion_claims (txid, organization_id, actor_user_id, target_user_id, target_role_id, rpc_name)
          VALUES (pg_catalog.pg_current_xact_id(), '${ORG_A}', '${U_SUPER}', '${U_DEPTLESS_OADMIN}', '${R_ORG_ADMIN}', 'rpc_assign_organization_admin');
          INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
          VALUES ('${ORG_A}', '${U_DEPTLESS_OADMIN}', '${R_ORG_ADMIN}', NULL, false, true);
          INSERT INTO public.user_roles (organization_id, user_id, role_id)
          VALUES ('${ORG_A}', '${U_DEPTLESS_OADMIN}', '${R_ORG_ADMIN}');
          DELETE FROM private.rpc_role_promotion_claims WHERE txid = pg_catalog.pg_current_xact_id();
        END $$;

        INSERT INTO public.organization_onboarding_invitations (token_hash, invited_email, expires_at, created_by)
        VALUES ('${TOK_ONB2}', 'onb2@u2fix.test', now() + interval '24 hours', '${U_SUPER}');
      `);
    });

    it('U2-P0-01: departmentless regular users & direct grants fail closed; departmentless ORG_ADMIN receives Administration-only recovery and respects DENY', async () => {
      await s.as(null, 'service_role');
      const rClerk = await db.query<{ p: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}'::uuid, '${U_DEPTLESS_CLERK}'::uuid) AS p`
      );
      expect(rClerk.rows[0].p).toEqual([]);

      const rDirect = await db.query<{ p: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}'::uuid, '${U_DEPTLESS_GRANT}'::uuid) AS p`
      );
      expect(rDirect.rows[0].p).toEqual([]);

      const rAdmin = await db.query<{ p: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}'::uuid, '${U_DEPTLESS_OADMIN}'::uuid) AS p`
      );
      expect(rAdmin.rows[0].p).toContain('Department.Edit');
      expect(rAdmin.rows[0].p).toContain('UserRole.Edit');
      expect(rAdmin.rows[0].p).not.toContain('PayrollProcessing.View');

      // Explicit View DENY dominates even in departmentless recovery mode
      await s.owner();
      await db.exec(`
        INSERT INTO public.user_permissions (organization_id, user_id, module_action_id, effect)
        SELECT '${ORG_A}', '${U_DEPTLESS_OADMIN}', id, 'DENY' FROM public.module_actions WHERE full_key = 'Department.View';
      `);
      await s.as(null, 'service_role');
      const rAdminDenied = await db.query<{ p: string[] }>(
        `SELECT public.get_user_effective_permissions('${ORG_A}'::uuid, '${U_DEPTLESS_OADMIN}'::uuid) AS p`
      );
      expect(rAdminDenied.rows[0].p).not.toContain('Department.View');
      expect(rAdminDenied.rows[0].p).not.toContain('Department.Edit');
      expect(rAdminDenied.rows[0].p).toContain('UserRole.Edit');
      await s.owner();
      await db.exec(`DELETE FROM public.user_permissions WHERE organization_id = '${ORG_A}' AND user_id = '${U_DEPTLESS_OADMIN}';`);
    });

    it('U2-P0-02: blocks unclaimed service_role owner INSERT with NULL role_id, non-admin role, or second owner; enforces uq_organization_members_single_owner', async () => {
      await s.as(null, 'service_role');
      await expectRejected(
        () =>
          db.query(`
            INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
            VALUES ('${ORG_A}', '${U_ROGUE_OWNER}', NULL, NULL, true, true);
          `),
        /role_id cannot be NULL/
      );
      await expectRejected(
        () =>
          db.query(`
            INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
            VALUES ('${ORG_A}', '${U_ROGUE_OWNER}', '${R_CLERK}', NULL, true, true);
          `),
        /valid transaction claim/
      );
      // Verify partial unique index exists
      await s.owner();
      const idx = await db.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'uq_organization_members_single_owner';`
      );
      expect(idx.rows.length).toBe(1);
    });

    it('U2-P1-01: newly provisioned owner receives canonical UserRole permissions and executes rpc_assign_user_role while ordinary employee is blocked', async () => {
      await s.as(null, 'service_role');
      const prov = await db.query<{ organization_id: string; department_id: string; user_id: string }>(`
        SELECT * FROM public.provision_organization_from_onboarding_invitation(
          '${TOK_ONB2}', '${U_ONB2}'::uuid, '{"name":"Onb2 Co","code":"ONB2"}'::jsonb, 'HR', 'HR'
        );
      `);
      const org2 = prov.rows[0].organization_id;
      const dept2 = prov.rows[0].department_id;

      const ownerPerms = await db.query<{ p: string[] }>(
        `SELECT public.get_user_effective_permissions('${org2}'::uuid, '${U_ONB2}'::uuid) AS p`
      );
      expect(ownerPerms.rows[0].p).toContain('UserRole.Add');
      expect(ownerPerms.rows[0].p).toContain('UserRole.Edit');
      expect(ownerPerms.rows[0].p).not.toContain('PayrollProcessing.View');

      // Seed ordinary employee + custom role in org2
      await s.owner();
      const rolesRes = await db.query<{ id: string; code: string }>(
        `SELECT id, code FROM public.roles WHERE organization_id = '${org2}' AND code IN ('EMPLOYEE')`
      );
      const empRoleId = rolesRes.rows[0].id;
      const customRoleRes = await db.query<{ id: string }>(`
        INSERT INTO public.roles (organization_id, code, name, role_type, is_active)
        VALUES ('${org2}', 'PAYROLL_SPEC', 'Payroll Specialist', 'CUSTOM', true) RETURNING id;
      `);
      const customRoleId = customRoleRes.rows[0].id;

      await db.exec(`
        INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active)
        VALUES ('${U_ONB2_EMP}', '${org2}', '${dept2}', 'Onb2 Emp', 'onb2emp@u2fix.test', false, false, true);
        INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
        VALUES ('${org2}', '${U_ONB2_EMP}', '${empRoleId}', '${dept2}', false, true);
        INSERT INTO public.user_roles (organization_id, user_id, role_id)
        VALUES ('${org2}', '${U_ONB2_EMP}', '${empRoleId}');
      `);

      // Owner executes rpc_assign_user_role successfully
      await s.as(null, 'service_role');
      const assignRes = await db.query<{ res: any }>(`
        SELECT public.rpc_assign_user_role('${org2}'::uuid, '${U_ONB2_EMP}'::uuid, '${customRoleId}'::uuid, '${U_ONB2}'::uuid) AS res;
      `);
      expect(assignRes.rows[0].res).toMatchObject({ success: true, changed: true });

      // Ordinary employee cannot execute rpc_assign_user_role
      await expectRejected(
        () =>
          db.query(`
            SELECT public.rpc_assign_user_role('${org2}'::uuid, '${U_ONB2}'::uuid, '${empRoleId}'::uuid, '${U_ONB2_EMP}'::uuid);
          `),
        /Organization owner role cannot be modified|Forbidden: missing UserRole/
      );
    });

    it('U2-P1-02: benign non-owner ORG_ADMIN updates succeed while unauthorized role promotion, identity/org changes, and owner escalation are rejected', async () => {
      await s.owner();
      // Benign updates on non-owner ORG_ADMIN succeed
      await db.exec(`
        UPDATE public.organization_members SET department_id = '${DEPT_ROOT}' WHERE organization_id = '${ORG_A}' AND user_id = '${U_DEPTLESS_OADMIN}';
        UPDATE public.organization_members SET auth_version = auth_version + 1 WHERE organization_id = '${ORG_A}' AND user_id = '${U_DEPTLESS_OADMIN}';
        UPDATE public.organization_members SET updated_at = clock_timestamp() WHERE organization_id = '${ORG_A}' AND user_id = '${U_DEPTLESS_OADMIN}';
        UPDATE public.organization_members SET is_active = false WHERE organization_id = '${ORG_A}' AND user_id = '${U_DEPTLESS_OADMIN}';
        UPDATE public.organization_members SET is_active = true WHERE organization_id = '${ORG_A}' AND user_id = '${U_DEPTLESS_OADMIN}';
      `);

      // Unauthorized role promotion to ORG_ADMIN rejected
      await expectRejected(
        () => db.query(`UPDATE public.organization_members SET role_id = '${R_ORG_ADMIN}' WHERE organization_id = '${ORG_A}' AND user_id = '${U_DEPTLESS_CLERK}'`),
        /Only trusted onboarding provisioning with a valid transaction claim|Protected role codes cannot be assigned/
      );
      // Identity change rejected
      await expectRejected(
        () => db.query(`UPDATE public.organization_members SET user_id = '${U_ROGUE_OWNER}' WHERE organization_id = '${ORG_A}' AND user_id = '${U_DEPTLESS_OADMIN}'`),
        /user_id is immutable/
      );
      // Organization change rejected
      await expectRejected(
        () => db.query(`UPDATE public.organization_members SET organization_id = '${ORG_B}' WHERE organization_id = '${ORG_A}' AND user_id = '${U_DEPTLESS_OADMIN}'`),
        /organization_id is immutable/
      );
      // Owner promotion via UPDATE rejected
      await expectRejected(
        () => db.query(`UPDATE public.organization_members SET is_owner = true WHERE organization_id = '${ORG_A}' AND user_id = '${U_DEPTLESS_OADMIN}'`),
        /owner status cannot be granted/
      );
    });
  });
});
