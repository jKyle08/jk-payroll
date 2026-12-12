// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P2: ORGANIZATION MEMBERS DATABASE FOUNDATION &
// WP3 ATOMIC AUDIT INTEGRATION SUITE (Embedded PostgreSQL / PGlite)
// File: tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts
// ==============================================================================

import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import crypto from 'node:crypto';
import { createMigratedDb, session, expectRejected } from './helpers/pg-harness.js';

async function expectSqlError(fn: () => Promise<unknown>, expectedCode: string): Promise<string> {
  let err: any = null;
  try {
    await fn();
  } catch (e: any) {
    err = e;
  }
  if (!err) throw new Error(`Expected SQLSTATE ${expectedCode} but succeeded`);
  expect(err.code).toBe(expectedCode);
  return String(err.message ?? '');
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

describe('Module 3 Phase P2 — Organization Members Database Foundation & WP3 Atomic Audit (PGlite)', () => {
  let db: PGlite;
  let s: ReturnType<typeof session>;

  // Organizations
  const ORG_A = 'e1000000-0000-4000-8000-000000000001';
  const ORG_B = 'e1000000-0000-4000-8000-000000000002';
  const ORG_SUSPENDED = 'e1000000-0000-4000-8000-000000000003';

  // Departments
  const DEPT_A_ROOT = 'e2000000-0000-4000-8000-000000000001';
  const DEPT_A_CHILD = 'e2000000-0000-4000-8000-000000000002';
  const DEPT_A_NO_MOD = 'e2000000-0000-4000-8000-000000000003';
  const DEPT_B_ROOT = 'e2000000-0000-4000-8000-000000000004';
  const DEPT_SUSP_ROOT = 'e2000000-0000-4000-8000-000000000005';

  // Users
  const U_SUPER = 'e3000000-0000-4000-8000-000000000001';
  const U_OWNER_A = 'e3000000-0000-4000-8000-000000000002';
  const U_ADMIN_A1 = 'e3000000-0000-4000-8000-000000000003';
  const U_ADMIN_A2 = 'e3000000-0000-4000-8000-000000000004';
  const U_MEMBER_A1 = 'e3000000-0000-4000-8000-000000000005';
  const U_MEMBER_A2 = 'e3000000-0000-4000-8000-000000000006';
  const U_INACTIVE_PROF = 'e3000000-0000-4000-8000-000000000007';
  const U_DENIED_ACTOR = 'e3000000-0000-4000-8000-000000000008';
  const U_DEPT_SCOPED = 'e3000000-0000-4000-8000-000000000009';
  const U_INACTIVE_ACTOR = 'e3000000-0000-4000-8000-00000000000a';
  const U_OWNER_B = 'e3000000-0000-4000-8000-00000000000b';
  const U_MEMBER_B1 = 'e3000000-0000-4000-8000-00000000000c';
  const U_OWNER_SUSP = 'e3000000-0000-4000-8000-00000000000d';
  const U_MEMBER_SUSP = 'e3000000-0000-4000-8000-00000000000e';
  const U_INVITEE_CHILD = 'e3000000-0000-4000-8000-00000000000f';

  // Roles
  const R_ORG_ADMIN_A = 'e4000000-0000-4000-8000-000000000001';
  const R_MEMBER_MGR_A = 'e4000000-0000-4000-8000-000000000002';
  const R_EMP_A = 'e4000000-0000-4000-8000-000000000003';
  const R_ORG_ADMIN_B = 'e4000000-0000-4000-8000-000000000004';
  const R_EMP_B = 'e4000000-0000-4000-8000-000000000005';
  const R_ORG_ADMIN_SUSP = 'e4000000-0000-4000-8000-000000000006';
  const R_EMP_SUSP = 'e4000000-0000-4000-8000-000000000007';

  // Deterministic Membership IDs
  const M_OWNER_A = 'e5000000-0000-4000-8000-000000000001';
  const M_ADMIN_A1 = 'e5000000-0000-4000-8000-000000000002';
  const M_ADMIN_A2 = 'e5000000-0000-4000-8000-000000000003';
  const M_MEMBER_A1_ORG_A = 'e5000000-0000-4000-8000-000000000004';
  const M_MEMBER_A1_ORG_B = 'e5000000-0000-4000-8000-000000000005';
  const M_MEMBER_A2 = 'e5000000-0000-4000-8000-000000000006';
  const M_INACTIVE_PROF = 'e5000000-0000-4000-8000-000000000007';
  const M_DENIED_ACTOR = 'e5000000-0000-4000-8000-000000000008';
  const M_DEPT_SCOPED = 'e5000000-0000-4000-8000-000000000009';
  const M_INACTIVE_ACTOR = 'e5000000-0000-4000-8000-00000000000a';
  const M_OWNER_B = 'e5000000-0000-4000-8000-00000000000b';
  const M_MEMBER_B1 = 'e5000000-0000-4000-8000-00000000000c';
  const M_OWNER_SUSP = 'e5000000-0000-4000-8000-00000000000d';
  const M_MEMBER_SUSP = 'e5000000-0000-4000-8000-00000000000e';

  beforeAll(async () => {
    db = await createMigratedDb();
    s = session(db);
    await s.owner();
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  // ===========================================================================
  // 1. CATALOG INTEGRITY & ZERO DEFAULT GRANTS (Pre-fixture clean DB check)
  // ===========================================================================
  describe('1. Permission Catalog, Audit Event Catalog & Zero Default Grants', () => {
    it('seeds ONLY OrganizationMember.Deactivate and OrganizationMember.Reactivate with zero prohibited keys and zero default grants', async () => {
      await s.owner();

      const mod = await db.query<{ code: string; category: string; is_active: boolean }>(
        `SELECT code, category, is_active FROM public.modules WHERE code = 'OrganizationMember'`
      );
      expect(mod.rows).toEqual([{ code: 'OrganizationMember', category: 'Administration', is_active: true }]);

      const actions = await db.query<{ full_key: string; action: string }>(
        `SELECT ma.full_key, ma.action
         FROM public.module_actions ma
         JOIN public.modules m ON m.id = ma.module_id
         WHERE m.code = 'OrganizationMember'
         ORDER BY ma.full_key ASC`
      );
      expect(actions.rows).toEqual([
        { full_key: 'OrganizationMember.Deactivate', action: 'Deactivate' },
        { full_key: 'OrganizationMember.Reactivate', action: 'Reactivate' },
      ]);

      // Prohibited keys must NOT exist anywhere in module_actions
      const prohibited = await db.query<{ full_key: string }>(
        `SELECT full_key FROM public.module_actions
         WHERE full_key IN ('OrganizationMember.View', 'OrganizationMember.Add', 'OrganizationMember.Edit')`
      );
      expect(prohibited.rows).toEqual([]);

      // Audit event catalog entries exist
      const events = await db.query<{ event_code: string; category: string }>(
        `SELECT event_code, category FROM public.audit_event_catalog
         WHERE event_code IN ('ORGANIZATION_MEMBER_DEACTIVATED', 'ORGANIZATION_MEMBER_REACTIVATED')
         ORDER BY event_code ASC`
      );
      expect(events.rows).toEqual([
        { event_code: 'ORGANIZATION_MEMBER_DEACTIVATED', category: 'ORGANIZATION' },
        { event_code: 'ORGANIZATION_MEMBER_REACTIVATED', category: 'ORGANIZATION' },
      ]);

      // Zero automatic default grants on freshly migrated database
      const grants = await db.query<{ om_cnt: number; op_cnt: number; dm_cnt: number; rp_cnt: number; up_cnt: number }>(`
        SELECT
          (SELECT count(*)::int FROM public.organization_modules om JOIN public.modules m ON m.id = om.module_id WHERE m.code = 'OrganizationMember') AS om_cnt,
          (SELECT count(*)::int FROM public.organization_permissions op JOIN public.modules m ON m.id = op.module_id WHERE m.code = 'OrganizationMember') AS op_cnt,
          (SELECT count(*)::int FROM public.department_modules dm JOIN public.modules m ON m.id = dm.module_id WHERE m.code = 'OrganizationMember') AS dm_cnt,
          (SELECT count(*)::int FROM public.role_permissions rp JOIN public.module_actions ma ON ma.id = rp.module_action_id JOIN public.modules m ON m.id = ma.module_id WHERE m.code = 'OrganizationMember') AS rp_cnt,
          (SELECT count(*)::int FROM public.user_permissions up JOIN public.module_actions ma ON ma.id = up.module_action_id JOIN public.modules m ON m.id = ma.module_id WHERE m.code = 'OrganizationMember') AS up_cnt
      `);
      expect(grants.rows[0]).toEqual({ om_cnt: 0, op_cnt: 0, dm_cnt: 0, rp_cnt: 0, up_cnt: 0 });
    });
  });

  // ===========================================================================
  // SEED FIXTURES FOR LIFECYCLE, AUTHORIZATION, AUDIT & SECURITY TESTS
  // ===========================================================================
  describe('2. Lifecycle, Authorization, WP3 Atomic Audit, Outbox & Security', () => {
    beforeAll(async () => {
      await s.owner();
      await db.exec(`
        INSERT INTO auth.users (id, email) VALUES
          ('${U_SUPER}', 'super@p2.test'),
          ('${U_OWNER_A}', 'owner-a@p2.test'),
          ('${U_ADMIN_A1}', 'admin-a1@p2.test'),
          ('${U_ADMIN_A2}', 'admin-a2@p2.test'),
          ('${U_MEMBER_A1}', 'member-a1@p2.test'),
          ('${U_MEMBER_A2}', 'member-a2@p2.test'),
          ('${U_INACTIVE_PROF}', 'inactive-prof@p2.test'),
          ('${U_DENIED_ACTOR}', 'denied-actor@p2.test'),
          ('${U_DEPT_SCOPED}', 'dept-scoped@p2.test'),
          ('${U_INACTIVE_ACTOR}', 'inactive-actor@p2.test'),
          ('${U_OWNER_B}', 'owner-b@p2.test'),
          ('${U_MEMBER_B1}', 'member-b1@p2.test'),
          ('${U_OWNER_SUSP}', 'owner-susp@p2.test'),
          ('${U_MEMBER_SUSP}', 'member-susp@p2.test'),
          ('${U_INVITEE_CHILD}', 'invitee-child@p2.test')
        ON CONFLICT DO NOTHING;

        INSERT INTO public.organizations (id, code, slug, name, status, start_date) VALUES
          ('${ORG_A}', 'P2ORGA', 'p2-org-a', 'P2 Org Alpha', 'Active', now()),
          ('${ORG_B}', 'P2ORGB', 'p2-org-b', 'P2 Org Beta', 'Active', now()),
          ('${ORG_SUSPENDED}', 'P2ORGS', 'p2-org-susp', 'P2 Org Suspended', 'Suspended', now())
        ON CONFLICT DO NOTHING;

        INSERT INTO public.departments (id, organization_id, parent_department_id, code, name, is_active) VALUES
          ('${DEPT_A_ROOT}', '${ORG_A}', NULL, 'HQA', 'HQ Alpha', true),
          ('${DEPT_A_CHILD}', '${ORG_A}', '${DEPT_A_ROOT}', 'ENGA', 'Engineering Alpha', true),
          ('${DEPT_A_NO_MOD}', '${ORG_A}', NULL, 'OPSA', 'Ops Alpha NoMod', true),
          ('${DEPT_B_ROOT}', '${ORG_B}', NULL, 'HQB', 'HQ Beta', true),
          ('${DEPT_SUSP_ROOT}', '${ORG_SUSPENDED}', NULL, 'HQS', 'HQ Susp', true)
        ON CONFLICT DO NOTHING;

        INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
          ('${U_SUPER}', NULL, NULL, 'Super P2', 'super@p2.test', true, false, true),
          ('${U_OWNER_A}', '${ORG_A}', '${DEPT_A_ROOT}', 'Owner A', 'owner-a@p2.test', false, true, true),
          ('${U_ADMIN_A1}', '${ORG_A}', '${DEPT_A_ROOT}', 'Admin A1', 'admin-a1@p2.test', false, true, true),
          ('${U_ADMIN_A2}', '${ORG_A}', '${DEPT_A_ROOT}', 'Admin A2', 'admin-a2@p2.test', false, true, true),
          ('${U_MEMBER_A1}', '${ORG_A}', '${DEPT_A_CHILD}', 'Member A1 MultiOrg', 'member-a1@p2.test', false, false, true),
          ('${U_MEMBER_A2}', '${ORG_A}', '${DEPT_A_CHILD}', 'Member A2', 'member-a2@p2.test', false, false, true),
          ('${U_INACTIVE_PROF}', '${ORG_A}', '${DEPT_A_ROOT}', 'Inactive Global Profile', 'inactive-prof@p2.test', false, false, false),
          ('${U_DENIED_ACTOR}', '${ORG_A}', '${DEPT_A_ROOT}', 'Denied Actor', 'denied-actor@p2.test', false, false, true),
          ('${U_DEPT_SCOPED}', '${ORG_A}', '${DEPT_A_NO_MOD}', 'Dept Scoped Actor', 'dept-scoped@p2.test', false, false, true),
          ('${U_INACTIVE_ACTOR}', '${ORG_A}', '${DEPT_A_ROOT}', 'Inactive Actor', 'inactive-actor@p2.test', false, false, true),
          ('${U_OWNER_B}', '${ORG_B}', '${DEPT_B_ROOT}', 'Owner B', 'owner-b@p2.test', false, true, true),
          ('${U_MEMBER_B1}', '${ORG_B}', '${DEPT_B_ROOT}', 'Member B1', 'member-b1@p2.test', false, false, true),
          ('${U_OWNER_SUSP}', '${ORG_SUSPENDED}', '${DEPT_SUSP_ROOT}', 'Owner Susp', 'owner-susp@p2.test', false, true, true),
          ('${U_MEMBER_SUSP}', '${ORG_SUSPENDED}', '${DEPT_SUSP_ROOT}', 'Member Susp', 'member-susp@p2.test', false, false, true)
        ON CONFLICT DO NOTHING;

        INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
          ('${R_ORG_ADMIN_A}', '${ORG_A}', 'ORG_ADMIN', 'Org Admin A', 'CUSTOM', true),
          ('${R_MEMBER_MGR_A}', '${ORG_A}', 'MEMBER_MGR', 'Member Lifecycle Manager', 'CUSTOM', true),
          ('${R_EMP_A}', '${ORG_A}', 'EMPLOYEE', 'Employee A', 'CUSTOM', true),
          ('${R_ORG_ADMIN_B}', '${ORG_B}', 'ORG_ADMIN', 'Org Admin B', 'CUSTOM', true),
          ('${R_EMP_B}', '${ORG_B}', 'EMPLOYEE', 'Employee B', 'CUSTOM', true),
          ('${R_ORG_ADMIN_SUSP}', '${ORG_SUSPENDED}', 'ORG_ADMIN', 'Org Admin Susp', 'CUSTOM', true),
          ('${R_EMP_SUSP}', '${ORG_SUSPENDED}', 'EMPLOYEE', 'Employee Susp', 'CUSTOM', true)
        ON CONFLICT DO NOTHING;

        -- License OrganizationMember module & actions for ORG_A, ORG_B, ORG_SUSPENDED
        INSERT INTO public.organization_modules (organization_id, module_id, is_active)
        SELECT org_id, m.id, true
        FROM (VALUES ('${ORG_A}'::uuid), ('${ORG_B}'::uuid), ('${ORG_SUSPENDED}'::uuid)) AS o(org_id)
        CROSS JOIN public.modules m
        WHERE m.code = 'OrganizationMember'
        ON CONFLICT DO NOTHING;

        INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active)
        SELECT org_id, ma.module_id, ma.id, true
        FROM (VALUES ('${ORG_A}'::uuid), ('${ORG_B}'::uuid), ('${ORG_SUSPENDED}'::uuid)) AS o(org_id)
        CROSS JOIN public.module_actions ma
        JOIN public.modules m ON m.id = ma.module_id
        WHERE m.code = 'OrganizationMember'
        ON CONFLICT DO NOTHING;

        -- Allocate OrganizationMember ONLY to DEPT_A_ROOT, DEPT_B_ROOT, DEPT_SUSP_ROOT (NOT DEPT_A_NO_MOD!)
        INSERT INTO public.department_modules (organization_id, department_id, module_id)
        SELECT '${ORG_A}', '${DEPT_A_ROOT}', m.id FROM public.modules m WHERE m.code = 'OrganizationMember'
        ON CONFLICT DO NOTHING;
        INSERT INTO public.department_modules (organization_id, department_id, module_id)
        SELECT '${ORG_B}', '${DEPT_B_ROOT}', m.id FROM public.modules m WHERE m.code = 'OrganizationMember'
        ON CONFLICT DO NOTHING;
        INSERT INTO public.department_modules (organization_id, department_id, module_id)
        SELECT '${ORG_SUSPENDED}', '${DEPT_SUSP_ROOT}', m.id FROM public.modules m WHERE m.code = 'OrganizationMember'
        ON CONFLICT DO NOTHING;

        -- Grant OrganizationMember.{Deactivate,Reactivate} to R_MEMBER_MGR_A, R_ORG_ADMIN_B, R_ORG_ADMIN_SUSP
        -- NOTE: R_ORG_ADMIN_A intentionally starts WITHOUT OrganizationMember.* to test owner-without-permission denial!
        INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
        SELECT '${ORG_A}', '${R_MEMBER_MGR_A}', ma.id
        FROM public.module_actions ma WHERE ma.full_key IN ('OrganizationMember.Deactivate', 'OrganizationMember.Reactivate')
        ON CONFLICT DO NOTHING;

        INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
        SELECT '${ORG_B}', '${R_ORG_ADMIN_B}', ma.id
        FROM public.module_actions ma WHERE ma.full_key IN ('OrganizationMember.Deactivate', 'OrganizationMember.Reactivate')
        ON CONFLICT DO NOTHING;

        INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
        SELECT '${ORG_SUSPENDED}', '${R_ORG_ADMIN_SUSP}', ma.id
        FROM public.module_actions ma WHERE ma.full_key IN ('OrganizationMember.Deactivate', 'OrganizationMember.Reactivate')
        ON CONFLICT DO NOTHING;

        -- Seed owners via valid transaction-bound onboarding claims
        BEGIN;
        SELECT set_config('request.jwt.claim.role', 'service_role', true);
        INSERT INTO private.rpc_onboarding_owner_claims (txid, organization_id, owner_user_id, target_role_id, invitation_id, rpc_name) VALUES
          (pg_catalog.pg_current_xact_id(), '${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation'),
          (pg_catalog.pg_current_xact_id(), '${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation'),
          (pg_catalog.pg_current_xact_id(), '${ORG_SUSPENDED}', '${U_OWNER_SUSP}', '${R_ORG_ADMIN_SUSP}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation');

        INSERT INTO public.organization_members (id, organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
          ('${M_OWNER_A}', '${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}', '${DEPT_A_ROOT}', true, true),
          ('${M_OWNER_B}', '${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}', '${DEPT_B_ROOT}', true, true),
          ('${M_OWNER_SUSP}', '${ORG_SUSPENDED}', '${U_OWNER_SUSP}', '${R_ORG_ADMIN_SUSP}', '${DEPT_SUSP_ROOT}', true, true);

        INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by) VALUES
          ('${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}', '${U_SUPER}'),
          ('${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}', '${U_SUPER}'),
          ('${ORG_SUSPENDED}', '${U_OWNER_SUSP}', '${R_ORG_ADMIN_SUSP}', '${U_SUPER}');

        DELETE FROM private.rpc_onboarding_owner_claims WHERE txid = pg_catalog.pg_current_xact_id();
        COMMIT;

        -- Seed non-owner memberships (initially active so user_roles assignment satisfies DB trigger, then deactivate inactive fixtures)
        INSERT INTO public.organization_members (id, organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
          ('${M_ADMIN_A1}', '${ORG_A}', '${U_ADMIN_A1}', '${R_EMP_A}', '${DEPT_A_ROOT}', false, true),
          ('${M_ADMIN_A2}', '${ORG_A}', '${U_ADMIN_A2}', '${R_EMP_A}', '${DEPT_A_ROOT}', false, true),
          ('${M_MEMBER_A1_ORG_A}', '${ORG_A}', '${U_MEMBER_A1}', '${R_EMP_A}', '${DEPT_A_CHILD}', false, true),
          ('${M_MEMBER_A1_ORG_B}', '${ORG_B}', '${U_MEMBER_A1}', '${R_EMP_B}', '${DEPT_B_ROOT}', false, true),
          ('${M_MEMBER_A2}', '${ORG_A}', '${U_MEMBER_A2}', '${R_EMP_A}', '${DEPT_A_CHILD}', false, true),
          ('${M_INACTIVE_PROF}', '${ORG_A}', '${U_INACTIVE_PROF}', '${R_EMP_A}', '${DEPT_A_ROOT}', false, true),
          ('${M_DENIED_ACTOR}', '${ORG_A}', '${U_DENIED_ACTOR}', '${R_MEMBER_MGR_A}', '${DEPT_A_ROOT}', false, true),
          ('${M_DEPT_SCOPED}', '${ORG_A}', '${U_DEPT_SCOPED}', '${R_MEMBER_MGR_A}', '${DEPT_A_NO_MOD}', false, true),
          ('${M_INACTIVE_ACTOR}', '${ORG_A}', '${U_INACTIVE_ACTOR}', '${R_MEMBER_MGR_A}', '${DEPT_A_ROOT}', false, true),
          ('${M_MEMBER_B1}', '${ORG_B}', '${U_MEMBER_B1}', '${R_EMP_B}', '${DEPT_B_ROOT}', false, true),
          ('${M_MEMBER_SUSP}', '${ORG_SUSPENDED}', '${U_MEMBER_SUSP}', '${R_EMP_SUSP}', '${DEPT_SUSP_ROOT}', false, true);

        INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by) VALUES
          ('${ORG_A}', '${U_ADMIN_A1}', '${R_EMP_A}', '${U_OWNER_A}'),
          ('${ORG_A}', '${U_ADMIN_A2}', '${R_EMP_A}', '${U_OWNER_A}'),
          ('${ORG_A}', '${U_MEMBER_A1}', '${R_EMP_A}', '${U_OWNER_A}'),
          ('${ORG_B}', '${U_MEMBER_A1}', '${R_EMP_B}', '${U_OWNER_B}'),
          ('${ORG_A}', '${U_MEMBER_A2}', '${R_EMP_A}', '${U_OWNER_A}'),
          ('${ORG_A}', '${U_INACTIVE_PROF}', '${R_EMP_A}', '${U_OWNER_A}'),
          ('${ORG_A}', '${U_DENIED_ACTOR}', '${R_MEMBER_MGR_A}', '${U_OWNER_A}'),
          ('${ORG_A}', '${U_DEPT_SCOPED}', '${R_MEMBER_MGR_A}', '${U_OWNER_A}'),
          ('${ORG_A}', '${U_INACTIVE_ACTOR}', '${R_MEMBER_MGR_A}', '${U_OWNER_A}'),
          ('${ORG_B}', '${U_MEMBER_B1}', '${R_EMP_B}', '${U_OWNER_B}'),
          ('${ORG_SUSPENDED}', '${U_MEMBER_SUSP}', '${R_EMP_SUSP}', '${U_OWNER_SUSP}');

        UPDATE public.organization_members
        SET is_active = false
        WHERE id IN ('${M_INACTIVE_PROF}', '${M_INACTIVE_ACTOR}', '${M_MEMBER_SUSP}');

        -- Explicit DENY on U_DENIED_ACTOR for OrganizationMember.Deactivate
        INSERT INTO public.user_permissions (organization_id, user_id, module_action_id, effect, reason)
        SELECT '${ORG_A}', '${U_DENIED_ACTOR}', ma.id, 'DENY', 'Explicit security deny'
        FROM public.module_actions ma WHERE ma.full_key = 'OrganizationMember.Deactivate';
      `);

      // Promote U_ADMIN_A1 and U_ADMIN_A2 to ORG_ADMIN via canonical WP2 RPC!
      await s.as(null, 'service_role');
      await db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, '127.0.0.1'::inet)`, [
        ORG_A,
        U_ADMIN_A1,
        R_ORG_ADMIN_A,
        U_OWNER_A,
      ]);
      await db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, '127.0.0.1'::inet)`, [
        ORG_A,
        U_ADMIN_A2,
        R_ORG_ADMIN_A,
        U_OWNER_A,
      ]);
    });

    it('enforces explicit permission requirement even for Organization Owner (no blanket bypass)', async () => {
      await s.as(null, 'service_role');

      // U_OWNER_A does NOT have OrganizationMember.Deactivate yet -> MUST be denied (42501)
      await expectSqlError(
        () =>
          db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'No perm yet')`, [
            M_MEMBER_A1_ORG_A,
            U_OWNER_A,
            ORG_A,
          ]),
        '42501'
      );

      // Now explicitly grant OrganizationMember.{Deactivate,Reactivate} to R_ORG_ADMIN_A
      await s.owner();
      await db.exec(`
        INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
        SELECT '${ORG_A}', '${R_ORG_ADMIN_A}', ma.id
        FROM public.module_actions ma
        WHERE ma.full_key IN ('OrganizationMember.Deactivate', 'OrganizationMember.Reactivate')
        ON CONFLICT DO NOTHING;
      `);
    });

    it('deactivates & reactivates membership atomically, preserves identity, multi-org independence, global profile, idempotency, WP3 audit & outbox', async () => {
      await s.owner();
      const auditBefore = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );
      const outboxBefore = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.auth_invalidation_outbox WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );

      // 1. Deactivate M_MEMBER_A1_ORG_A
      await s.as(null, 'service_role');
      const deact = await db.query<{ res: any }>(
        `SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Contract ended', '10.0.0.1'::inet, 'PayPulse-Test/1.0') AS res`,
        [M_MEMBER_A1_ORG_A, U_OWNER_A, ORG_A]
      );
      expect(deact.rows[0].res).toMatchObject({
        success: true,
        changed: true,
        outcome: 'DEACTIVATED',
        membershipId: M_MEMBER_A1_ORG_A,
        organizationId: ORG_A,
        userId: U_MEMBER_A1,
        isActive: false,
        authVersion: 2,
      });
      expect(deact.rows[0].res.auditId).toBeTruthy();

      await s.owner();
      // Global profile stays active!
      const prof = await db.query<{ is_active: boolean }>(`SELECT is_active FROM public.profiles WHERE id = $1`, [U_MEMBER_A1]);
      expect(prof.rows[0].is_active).toBe(true);

      // Membership in ORG_B stays active & auth_version untouched!
      const orgBMem = await db.query<{ id: string; is_active: boolean; auth_version: number }>(
        `SELECT id, is_active, auth_version FROM public.organization_members WHERE id = $1`,
        [M_MEMBER_A1_ORG_B]
      );
      expect(orgBMem.rows[0]).toEqual({ id: M_MEMBER_A1_ORG_B, is_active: true, auth_version: 1 });

      // Strictly +1 canonical audit row (zero duplicate DIRECT_DML_MUTATION trigger row)
      const auditAfterDeact = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );
      expect(auditAfterDeact - auditBefore).toBe(1);

      const latestAudit = await db.query<{ event_code: string; module_id: string; entity_type: string; entity_id: string }>(
        `SELECT event_code, module_id, entity_type, entity_id FROM public.audit_logs WHERE id = $1`,
        [deact.rows[0].res.auditId]
      );
      expect(latestAudit.rows[0]).toEqual({
        event_code: 'ORGANIZATION_MEMBER_DEACTIVATED',
        module_id: 'OrganizationMember',
        entity_type: 'organization_members',
        entity_id: M_MEMBER_A1_ORG_A,
      });

      // Strictly +1 outbox row with org-specific payload
      const outboxAfterDeact = await db.query<{ event_type: string; aggregate_type: string; aggregate_id: string; payload: any }>(
        `SELECT event_type, aggregate_type, aggregate_id, payload FROM public.auth_invalidation_outbox WHERE organization_id = $1 ORDER BY id DESC LIMIT 1`,
        [ORG_A]
      );
      expect(outboxAfterDeact.rows[0]).toMatchObject({
        event_type: 'ORGANIZATION_MEMBER_DEACTIVATED',
        aggregate_type: 'USER',
        aggregate_id: U_MEMBER_A1,
        payload: {
          membership_id: M_MEMBER_A1_ORG_A,
          organization_id: ORG_A,
          user_id: U_MEMBER_A1,
          is_active: false,
          auth_version: 2,
        },
      });

      // Zero leftover claims
      const claims = await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM private.rpc_audit_claims`);
      expect(claims.rows[0].cnt).toBe(0);

      // 2. Repeated deactivation -> idempotent ALREADY_INACTIVE, zero duplicate audit or outbox rows
      await s.as(null, 'service_role');
      const deactAgain = await db.query<{ res: any }>(
        `SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Duplicate call') AS res`,
        [M_MEMBER_A1_ORG_A, U_OWNER_A, ORG_A]
      );
      expect(deactAgain.rows[0].res).toMatchObject({
        success: true,
        changed: false,
        outcome: 'ALREADY_INACTIVE',
        membershipId: M_MEMBER_A1_ORG_A,
        isActive: false,
        authVersion: 2,
        auditId: null,
      });

      await s.owner();
      const auditAfterDupDeact = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );
      const outboxCountAfterDupDeact = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.auth_invalidation_outbox WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );
      expect(auditAfterDupDeact - auditBefore).toBe(1);
      expect(outboxCountAfterDupDeact - outboxBefore).toBe(1);

      // 3. Reactivate M_MEMBER_A1_ORG_A (preserves exact membership ID!)
      await s.as(null, 'service_role');
      const react = await db.query<{ res: any }>(
        `SELECT public.rpc_reactivate_organization_member($1, $2, $3, '10.0.0.1'::inet, 'PayPulse-Test/1.0') AS res`,
        [M_MEMBER_A1_ORG_A, U_OWNER_A, ORG_A]
      );
      expect(react.rows[0].res).toMatchObject({
        success: true,
        changed: true,
        outcome: 'REACTIVATED',
        membershipId: M_MEMBER_A1_ORG_A,
        organizationId: ORG_A,
        userId: U_MEMBER_A1,
        isActive: true,
        authVersion: 3,
      });

      await s.owner();
      const auditAfterReact = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );
      expect(auditAfterReact - auditBefore).toBe(2);

      // 4. Repeated reactivation -> idempotent ALREADY_ACTIVE, zero duplicate audit/outbox rows
      await s.as(null, 'service_role');
      const reactAgain = await db.query<{ res: any }>(
        `SELECT public.rpc_reactivate_organization_member($1, $2, $3) AS res`,
        [M_MEMBER_A1_ORG_A, U_OWNER_A, ORG_A]
      );
      expect(reactAgain.rows[0].res).toMatchObject({
        success: true,
        changed: false,
        outcome: 'ALREADY_ACTIVE',
        isActive: true,
        authVersion: 3,
        auditId: null,
      });

      await s.owner();
      const auditAfterDupReact = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );
      expect(auditAfterDupReact - auditBefore).toBe(2);
    });

    it('rejects reactivation for inactive global profile, inactive organization, and inactive department ancestor lineage', async () => {
      await s.as(null, 'service_role');

      // 1. Inactive global profile cannot be reactivated (23514) and profile stays inactive
      await expectSqlError(
        () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_INACTIVE_PROF, U_OWNER_A, ORG_A]),
        '23514'
      );
      await s.owner();
      const prof = await db.query<{ is_active: boolean }>(`SELECT is_active FROM public.profiles WHERE id = $1`, [U_INACTIVE_PROF]);
      expect(prof.rows[0].is_active).toBe(false);

      // 2. Suspended/inactive organization cannot accept reactivation (42501)
      await s.as(null, 'service_role');
      await expectSqlError(
        () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_MEMBER_SUSP, U_OWNER_SUSP, ORG_SUSPENDED]),
        '42501'
      );

      // 3. Deactivate M_MEMBER_A2, then deactivate its parent department DEPT_A_CHILD -> reactivation MUST fail (23514)
      await db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Temp pause')`, [M_MEMBER_A2, U_OWNER_A, ORG_A]);

      await s.owner();
      await db.exec(`UPDATE public.departments SET is_active = false WHERE id = '${DEPT_A_CHILD}'`);

      await s.as(null, 'service_role');
      await expectSqlError(
        () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_MEMBER_A2, U_OWNER_A, ORG_A]),
        '23514'
      );

      // Restore department -> reactivation succeeds
      await s.owner();
      await db.exec(`UPDATE public.departments SET is_active = true WHERE id = '${DEPT_A_CHILD}'`);

      await s.as(null, 'service_role');
      const ok = await db.query<{ res: any }>(
        `SELECT public.rpc_reactivate_organization_member($1, $2, $3) AS res`,
        [M_MEMBER_A2, U_OWNER_A, ORG_A]
      );
      expect(ok.rows[0].res).toMatchObject({ success: true, changed: true, outcome: 'REACTIVATED' });
    });

    it('enforces owner protection, owner-only ORG_ADMIN boundary, explicit DENY, dept boundary, cross-org anti-enumeration, inactive actor & SuperAdmin denial', async () => {
      await s.owner();
      const auditBefore = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );

      await s.as(null, 'service_role');

      // 1. Owner membership cannot be deactivated even by an ORG_ADMIN with permission
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_OWNER_A, U_ADMIN_A1, ORG_A]),
        '42501'
      );

      // 2. Non-owner ORG_ADMIN CANNOT deactivate another ORG_ADMIN (42501)
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_ADMIN_A2, U_ADMIN_A1, ORG_A]),
        '42501'
      );

      // 3. Actor cannot deactivate themselves (42501)
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_ADMIN_A1, U_ADMIN_A1, ORG_A]),
        '42501'
      );

      // 4. Ordinary member without lifecycle permission is denied (42501)
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_MEMBER_A2, U_MEMBER_A1, ORG_A]),
        '42501'
      );

      // 5. Explicit DENY overrides role grant (42501)
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_MEMBER_A2, U_DENIED_ACTOR, ORG_A]),
        '42501'
      );

      // 6. Department-scoped actor whose department lacks OrganizationMember module is denied (42501)
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_MEMBER_A2, U_DEPT_SCOPED, ORG_A]),
        '42501'
      );

      // 7. Inactive actor membership is denied (42501)
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_MEMBER_A2, U_INACTIVE_ACTOR, ORG_A]),
        '42501'
      );

      // 8. Platform SuperAdmin does NOT gain org lifecycle authority (42501)
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_MEMBER_A2, U_SUPER, ORG_A]),
        '42501'
      );

      // 9. Cross-org actor (ORG_B owner) is denied on ORG_A membership (42501)
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_MEMBER_A2, U_OWNER_B, ORG_A]),
        '42501'
      );

      // 10. Cross-org membership ID with actor's ORG_A context returns indistinguishable P0002 (no existence leak!)
      const crossMsg = await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_MEMBER_B1, U_OWNER_A, ORG_A]),
        'P0002'
      );
      const missingMsg = await expectSqlError(
        () =>
          db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [
            'e5000000-0000-4000-8000-000000009999',
            U_OWNER_A,
            ORG_A,
          ]),
        'P0002'
      );
      expect(crossMsg).toBe(missingMsg);

      // Zero audit rows created by all 10 failed authorization attempts!
      await s.owner();
      const auditAfterFails = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );
      expect(auditAfterFails).toBe(auditBefore);

      // 11. Owner WITH permission CAN deactivate & reactivate non-owner ORG_ADMIN; non-owner ORG_ADMIN cannot reactivate them
      await s.as(null, 'service_role');
      const ownerDeactAdmin = await db.query<{ res: any }>(
        `SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Admin offboarding') AS res`,
        [M_ADMIN_A2, U_OWNER_A, ORG_A]
      );
      expect(ownerDeactAdmin.rows[0].res).toMatchObject({ success: true, changed: true, outcome: 'DEACTIVATED' });

      await expectSqlError(
        () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_ADMIN_A2, U_ADMIN_A1, ORG_A]),
        '42501'
      );

      const ownerReactAdmin = await db.query<{ res: any }>(
        `SELECT public.rpc_reactivate_organization_member($1, $2, $3) AS res`,
        [M_ADMIN_A2, U_OWNER_A, ORG_A]
      );
      expect(ownerReactAdmin.rows[0].res).toMatchObject({ success: true, changed: true, outcome: 'REACTIVATED' });
    });

    it('rolls back membership & outbox atomically on audit failure, and rolls back membership & audit atomically on outbox failure', async () => {
      await s.owner();
      const memBefore = (
        await db.query<{ is_active: boolean; auth_version: number }>(
          `SELECT is_active, auth_version FROM public.organization_members WHERE id = $1`,
          [M_MEMBER_A2]
        )
      ).rows[0];
      const outboxBefore = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.auth_invalidation_outbox WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );
      const auditBefore = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );

      // A. Inject audit_logs INSERT failure -> deactivation rolls back completely
      await db.exec(`
        CREATE OR REPLACE FUNCTION pg_temp.fail_audit_p2() RETURNS TRIGGER LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Simulated P2 audit failure' USING ERRCODE = 'P0001'; END;
        $$;
        CREATE TRIGGER trg_temp_fail_audit_p2 BEFORE INSERT ON public.audit_logs
          FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_audit_p2();
      `);

      await s.as(null, 'service_role');
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Should rollback')`, [M_MEMBER_A2, U_OWNER_A, ORG_A]),
        'P0001'
      );

      await s.owner();
      await db.exec(`DROP TRIGGER IF EXISTS trg_temp_fail_audit_p2 ON public.audit_logs;`);

      const memAfterAuditFail = (
        await db.query<{ is_active: boolean; auth_version: number }>(
          `SELECT is_active, auth_version FROM public.organization_members WHERE id = $1`,
          [M_MEMBER_A2]
        )
      ).rows[0];
      const outboxAfterAuditFail = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.auth_invalidation_outbox WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );
      expect(memAfterAuditFail).toEqual(memBefore);
      expect(outboxAfterAuditFail).toBe(outboxBefore);

      // B. Inject outbox INSERT failure -> deactivation rolls back membership & audit completely
      await db.exec(`
        CREATE OR REPLACE FUNCTION pg_temp.fail_outbox_p2() RETURNS TRIGGER LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Simulated P2 outbox failure' USING ERRCODE = 'P0001'; END;
        $$;
        CREATE TRIGGER trg_temp_fail_outbox_p2 BEFORE INSERT ON public.auth_invalidation_outbox
          FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_outbox_p2();
      `);

      await s.as(null, 'service_role');
      await expectSqlError(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Outbox rollback')`, [M_MEMBER_A2, U_OWNER_A, ORG_A]),
        'P0001'
      );

      await s.owner();
      await db.exec(`DROP TRIGGER IF EXISTS trg_temp_fail_outbox_p2 ON public.auth_invalidation_outbox;`);

      const memAfterOutboxFail = (
        await db.query<{ is_active: boolean; auth_version: number }>(
          `SELECT is_active, auth_version FROM public.organization_members WHERE id = $1`,
          [M_MEMBER_A2]
        )
      ).rows[0];
      const auditAfterOutboxFail = Number(
        (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
      );
      expect(memAfterOutboxFail).toEqual(memBefore);
      expect(auditAfterOutboxFail).toBe(auditBefore);

      // C. Clean deactivation succeeds, then inject audit failure on reactivation -> reactivation rolls back cleanly
      await s.as(null, 'service_role');
      await db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Clean deact')`, [M_MEMBER_A2, U_OWNER_A, ORG_A]);

      await s.owner();
      await db.exec(`
        CREATE TRIGGER trg_temp_fail_audit_p2 BEFORE INSERT ON public.audit_logs
          FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_audit_p2();
      `);

      await s.as(null, 'service_role');
      await expectSqlError(
        () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_MEMBER_A2, U_OWNER_A, ORG_A]),
        'P0001'
      );

      await s.owner();
      await db.exec(`DROP TRIGGER IF EXISTS trg_temp_fail_audit_p2 ON public.audit_logs;`);

      const stillInactive = (
        await db.query<{ is_active: boolean }>(`SELECT is_active FROM public.organization_members WHERE id = $1`, [M_MEMBER_A2])
      ).rows[0];
      expect(stillInactive.is_active).toBe(false);
    });

    it('enforces RLS isolation, least-privilege grants, SECURITY DEFINER hardening, no DELETE/TRUNCATE, and direct-DML lifecycle protection', async () => {
      await s.owner();

      // 1. SECURITY DEFINER, OWNER postgres, search_path = pg_catalog, service_role-only EXECUTE
      const fnMeta = await db.query<{
        proname: string;
        prosecdef: boolean;
        owner_name: string;
        proconfig: string[];
        anon_exec: boolean;
        auth_exec: boolean;
        svc_exec: boolean;
      }>(`
        SELECT
          p.proname,
          p.prosecdef,
          pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
          p.proconfig,
          has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
          has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN ('rpc_deactivate_organization_member', 'rpc_reactivate_organization_member')
        ORDER BY p.proname ASC
      `);
      expect(fnMeta.rows.length).toBe(2);
      for (const row of fnMeta.rows) {
        expect(row.prosecdef).toBe(true);
        expect(row.owner_name).toBe('postgres');
        expect(row.proconfig).toContain('search_path=pg_catalog');
        expect(row.anon_exec).toBe(false);
        expect(row.auth_exec).toBe(false);
        expect(row.svc_exec).toBe(true);
      }

      // 2. Direct table DELETE & TRUNCATE revoked and trigger-blocked
      const privs = await db.query<{
        auth_del: boolean;
        svc_del: boolean;
        auth_trunc: boolean;
        svc_trunc: boolean;
        anon_sel: boolean;
      }>(`
        SELECT
          has_table_privilege('authenticated', 'public.organization_members', 'DELETE') AS auth_del,
          has_table_privilege('service_role', 'public.organization_members', 'DELETE') AS svc_del,
          has_table_privilege('authenticated', 'public.organization_members', 'TRUNCATE') AS auth_trunc,
          has_table_privilege('service_role', 'public.organization_members', 'TRUNCATE') AS svc_trunc,
          has_table_privilege('anon', 'public.organization_members', 'SELECT') AS anon_sel
      `);
      expect(privs.rows[0]).toEqual({
        auth_del: false,
        svc_del: false,
        auth_trunc: false,
        svc_trunc: false,
        anon_sel: false,
      });

      await expectSqlError(
        () => db.query(`DELETE FROM public.organization_members WHERE id = $1`, [M_MEMBER_A2]),
        '42501'
      );
      await expectSqlError(() => db.query(`TRUNCATE TABLE public.organization_members`), '42501');

      // 3. Direct service_role DML cannot mutate is_active or auth_version (42501)
      await s.as(null, 'service_role');
      await expectSqlError(
        () => db.query(`UPDATE public.organization_members SET is_active = true WHERE id = $1`, [M_MEMBER_A2]),
        '42501'
      );
      await expectSqlError(
        () => db.query(`UPDATE public.organization_members SET auth_version = 999 WHERE id = $1`, [M_MEMBER_A2]),
        '42501'
      );

      // 4. Direct authenticated DML cannot mutate is_active (42501) and cannot call RPCs
      await s.as(U_OWNER_A, 'authenticated', { organization_id: ORG_A });
      await expectRejected(
        () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_MEMBER_A1_ORG_A, U_OWNER_A, ORG_A]),
        /permission denied/i
      );
      await expectSqlError(
        () => db.query(`UPDATE public.organization_members SET is_active = false WHERE id = $1`, [M_MEMBER_A1_ORG_A]),
        '42501'
      );

      // 5. RLS isolation: Org B member cannot read Org A memberships
      await s.as(U_MEMBER_B1, 'authenticated', { organization_id: ORG_B });
      const crossOrgRows = await db.query<{ id: string }>(
        `SELECT id FROM public.organization_members WHERE organization_id = $1`,
        [ORG_A]
      );
      expect(crossOrgRows.rows).toEqual([]);

      // 6. Unclaimed direct table DML (non-lifecycle owner update) still emits DIRECT_DML_MUTATION via trg_audit_organization_members
      await s.owner();
      const dmlAuditBefore = Number(
        (
          await db.query<{ cnt: number }>(
            `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1 AND entity_type = 'organization_members' AND event_code = 'DIRECT_DML_MUTATION'`,
            [ORG_A]
          )
        ).rows[0].cnt
      );
      await db.query(
        `UPDATE public.organization_members SET updated_at = pg_catalog.clock_timestamp() + INTERVAL '1 second' WHERE id = $1`,
        [M_MEMBER_A1_ORG_A]
      );
      const dmlAuditAfter = Number(
        (
          await db.query<{ cnt: number }>(
            `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1 AND entity_type = 'organization_members' AND event_code = 'DIRECT_DML_MUTATION'`,
            [ORG_A]
          )
        ).rows[0].cnt
      );
      expect(dmlAuditAfter - dmlAuditBefore).toBe(1);

      // 7. Verify both lifecycle RPC bodies enforce post-lock revalidation & WP3 record_audit_log() parity
      const defs = await db.query<{ proname: string; def: string }>(`
        SELECT p.proname, pg_catalog.pg_get_functiondef(p.oid) AS def
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN ('rpc_deactivate_organization_member', 'rpc_reactivate_organization_member', 'record_audit_log')
      `);
      const byName = new Map(defs.rows.map((r) => [r.proname, r.def]));
      expect(byName.get('rpc_deactivate_organization_member')).toMatch(/actor authorization stale or revoked after lock acquisition/i);
      expect(byName.get('rpc_reactivate_organization_member')).toMatch(/actor authorization stale or revoked after lock acquisition/i);
      expect(byName.get('record_audit_log')).toMatch(/AND om\.is_active = true/i);
      expect(byName.get('record_audit_log')).toMatch(/pg_catalog\.timezone\('utc', pg_catalog\.clock_timestamp\(\)\)/i);
    });

    it('hardens invitation acceptance: rejects inactive ancestor department lineage & SuperAdmin profile while preserving multi-org acceptance', async () => {
      await s.owner();
      const DEPT_A_GRANDCHILD = 'e2000000-0000-4000-8000-000000000099';
      await db.exec(`
        INSERT INTO public.departments (id, organization_id, parent_department_id, code, name, is_active)
        VALUES ('${DEPT_A_GRANDCHILD}', '${ORG_A}', '${DEPT_A_CHILD}', 'FE', 'Frontend', true);
      `);

      // Create valid member invitation targeting grandchild department
      await s.as(null, 'service_role');
      const tokenAnc = sha256('p2-inactive-ancestor-token');
      await db.query(
        `SELECT public.create_organization_member_invitation($1, $2, 'invitee-child@p2.test', $3, $4, $5)`,
        [U_OWNER_A, ORG_A, DEPT_A_GRANDCHILD, R_EMP_A, tokenAnc]
      );

      // Deactivate parent DEPT_A_CHILD while grandchild remains is_active = true
      await s.owner();
      await db.exec(`UPDATE public.departments SET is_active = false WHERE id = '${DEPT_A_CHILD}'`);

      // Accepting invitation MUST fail (23514) because ancestor lineage is inactive!
      await s.as(null, 'service_role');
      await expectSqlError(
        () => db.query(`SELECT * FROM public.provision_organization_member_from_invitation($1, $2, 'Invitee Child')`, [
          tokenAnc,
          U_INVITEE_CHILD,
        ]),
        '23514'
      );

      // Restore ancestor -> acceptance succeeds!
      await s.owner();
      await db.exec(`UPDATE public.departments SET is_active = true WHERE id = '${DEPT_A_CHILD}'`);

      await s.as(null, 'service_role');
      const accepted = await db.query<{ organization_id: string; department_id: string; user_id: string }>(
        `SELECT * FROM public.provision_organization_member_from_invitation($1, $2, 'Invitee Child')`,
        [tokenAnc, U_INVITEE_CHILD]
      );
      expect(accepted.rows[0]).toMatchObject({
        organization_id: ORG_A,
        department_id: DEPT_A_GRANDCHILD,
        user_id: U_INVITEE_CHILD,
      });

      // Multi-org acceptance: invite U_INVITEE_CHILD into ORG_B -> succeeds without altering ORG_A membership!
      const tokenOrgB = sha256('p2-multi-org-token');
      await db.query(
        `SELECT public.create_organization_member_invitation($1, $2, 'invitee-child@p2.test', $3, $4, $5)`,
        [U_OWNER_B, ORG_B, DEPT_B_ROOT, R_EMP_B, tokenOrgB]
      );
      const acceptedB = await db.query<{ organization_id: string; user_id: string }>(
        `SELECT * FROM public.provision_organization_member_from_invitation($1, $2, 'Invitee Child')`,
        [tokenOrgB, U_INVITEE_CHILD]
      );
      expect(acceptedB.rows[0]).toMatchObject({ organization_id: ORG_B, user_id: U_INVITEE_CHILD });

      await s.owner();
      const memberships = await db.query<{ organization_id: string; is_active: boolean }>(
        `SELECT organization_id, is_active FROM public.organization_members WHERE user_id = $1 ORDER BY organization_id ASC`,
        [U_INVITEE_CHILD]
      );
      expect(memberships.rows).toEqual([
        { organization_id: ORG_A, is_active: true },
        { organization_id: ORG_B, is_active: true },
      ]);
    });
  });
});
