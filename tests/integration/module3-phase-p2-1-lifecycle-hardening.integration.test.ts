// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P2.1: LIFECYCLE AUTHORIZATION HARDENING &
// ACCEPTANCE REMEDIATION INTEGRATION SUITE (Embedded PostgreSQL / PGlite)
// File: tests/integration/module3-phase-p2-1-lifecycle-hardening.integration.test.ts
// Covers: P2.1-A (P2-REV-01), P2.1-B (P2-REV-02), P2.1-C (P2-REV-03),
//         P2.1-D (P2-REV-05 — all 10 required assertions), P2.1-E (P2-REV-04)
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

describe('Module 3 Phase P2.1 — Lifecycle Authorization Hardening & Acceptance Remediation (PGlite)', () => {
  let db: PGlite;
  let s: ReturnType<typeof session>;

  // Organizations
  const ORG_A = 'd1000000-0000-4000-8000-000000000001';
  const ORG_B = 'd1000000-0000-4000-8000-000000000002';
  const ORG_EXPIRED = 'd1000000-0000-4000-8000-000000000003';

  // Departments
  const DEPT_A = 'd2000000-0000-4000-8000-000000000001';
  const DEPT_B = 'd2000000-0000-4000-8000-000000000002';
  const DEPT_EXP = 'd2000000-0000-4000-8000-000000000003';

  // Users
  const U_SUPER = 'd3000000-0000-4000-8000-000000000001';
  const U_OWNER_A = 'd3000000-0000-4000-8000-000000000002';
  const U_DEACT_ONLY = 'd3000000-0000-4000-8000-000000000003';
  const U_REACT_ONLY = 'd3000000-0000-4000-8000-000000000004';
  const U_INACTIVE_ACTOR_PROF = 'd3000000-0000-4000-8000-000000000005';
  const U_TARGET_1 = 'd3000000-0000-4000-8000-000000000006';
  const U_TARGET_2 = 'd3000000-0000-4000-8000-000000000007';
  const U_OWNER_B = 'd3000000-0000-4000-8000-000000000008';
  const U_MEMBER_B = 'd3000000-0000-4000-8000-000000000009';
  const U_OWNER_EXP = 'd3000000-0000-4000-8000-00000000000a';
  const U_MEMBER_EXP = 'd3000000-0000-4000-8000-00000000000b';

  // Roles
  const R_ORG_ADMIN_A = 'd4000000-0000-4000-8000-000000000001';
  const R_DEACT_ONLY = 'd4000000-0000-4000-8000-000000000002';
  const R_REACT_ONLY = 'd4000000-0000-4000-8000-000000000003';
  const R_BOTH_LIFECYCLE = 'd4000000-0000-4000-8000-000000000004';
  const R_EMP_A = 'd4000000-0000-4000-8000-000000000005';
  const R_ORG_ADMIN_B = 'd4000000-0000-4000-8000-000000000006';
  const R_EMP_B = 'd4000000-0000-4000-8000-000000000007';
  const R_ORG_ADMIN_EXP = 'd4000000-0000-4000-8000-000000000008';
  const R_EMP_EXP = 'd4000000-0000-4000-8000-000000000009';

  // Memberships
  const M_OWNER_A = 'd5000000-0000-4000-8000-000000000001';
  const M_DEACT_ONLY = 'd5000000-0000-4000-8000-000000000002';
  const M_REACT_ONLY = 'd5000000-0000-4000-8000-000000000003';
  const M_INACTIVE_ACTOR_PROF = 'd5000000-0000-4000-8000-000000000004';
  const M_TARGET_1 = 'd5000000-0000-4000-8000-000000000005';
  const M_TARGET_2 = 'd5000000-0000-4000-8000-000000000006';
  const M_OWNER_B = 'd5000000-0000-4000-8000-000000000007';
  const M_MEMBER_B = 'd5000000-0000-4000-8000-000000000008';
  const M_OWNER_EXP = 'd5000000-0000-4000-8000-000000000009';
  const M_MEMBER_EXP = 'd5000000-0000-4000-8000-00000000000a';

  beforeAll(async () => {
    db = await createMigratedDb();
    s = session(db);
    await s.owner();

    // Confirm zero default grants on clean migrated DB BEFORE seeding fixtures
    const preGrants = await db.query<{ cnt: number }>(`
      SELECT (
        (SELECT count(*)::int FROM public.organization_modules om JOIN public.modules m ON m.id = om.module_id WHERE m.code = 'OrganizationMember') +
        (SELECT count(*)::int FROM public.organization_permissions op JOIN public.modules m ON m.id = op.module_id WHERE m.code = 'OrganizationMember') +
        (SELECT count(*)::int FROM public.role_permissions rp JOIN public.module_actions ma ON ma.id = rp.module_action_id JOIN public.modules m ON m.id = ma.module_id WHERE m.code = 'OrganizationMember')
      ) AS cnt
    `);
    expect(preGrants.rows[0].cnt).toBe(0);

    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${U_SUPER}', 'super@p21.test'),
        ('${U_OWNER_A}', 'owner-a@p21.test'),
        ('${U_DEACT_ONLY}', 'deact-only@p21.test'),
        ('${U_REACT_ONLY}', 'react-only@p21.test'),
        ('${U_INACTIVE_ACTOR_PROF}', 'inactive-actor-prof@p21.test'),
        ('${U_TARGET_1}', 'target-1@p21.test'),
        ('${U_TARGET_2}', 'target-2@p21.test'),
        ('${U_OWNER_B}', 'owner-b@p21.test'),
        ('${U_MEMBER_B}', 'member-b@p21.test'),
        ('${U_OWNER_EXP}', 'owner-exp@p21.test'),
        ('${U_MEMBER_EXP}', 'member-exp@p21.test');

      INSERT INTO public.organizations (id, code, slug, name, status, start_date, end_date) VALUES
        ('${ORG_A}', 'P21A', 'p21-org-a', 'P21 Org A', 'Active', now() - INTERVAL '30 days', NULL),
        ('${ORG_B}', 'P21B', 'p21-org-b', 'P21 Org B', 'Active', now() - INTERVAL '30 days', NULL),
        ('${ORG_EXPIRED}', 'P21EXP', 'p21-org-exp', 'P21 Org Expired', 'Active', now() - INTERVAL '60 days', now() - INTERVAL '1 day');

      INSERT INTO public.departments (id, organization_id, code, name, is_active) VALUES
        ('${DEPT_A}', '${ORG_A}', 'HQA', 'HQ A', true),
        ('${DEPT_B}', '${ORG_B}', 'HQB', 'HQ B', true),
        ('${DEPT_EXP}', '${ORG_EXPIRED}', 'HQE', 'HQ Exp', true);

      INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
        ('${U_SUPER}', NULL, NULL, 'Super P21', 'super@p21.test', true, false, true),
        ('${U_OWNER_A}', '${ORG_A}', '${DEPT_A}', 'Owner A', 'owner-a@p21.test', false, true, true),
        ('${U_DEACT_ONLY}', '${ORG_A}', '${DEPT_A}', 'Deact Only', 'deact-only@p21.test', false, false, true),
        ('${U_REACT_ONLY}', '${ORG_A}', '${DEPT_A}', 'React Only', 'react-only@p21.test', false, false, true),
        ('${U_INACTIVE_ACTOR_PROF}', '${ORG_A}', '${DEPT_A}', 'Inactive Global Actor', 'inactive-actor-prof@p21.test', false, false, false),
        ('${U_TARGET_1}', '${ORG_A}', '${DEPT_A}', 'Target 1', 'target-1@p21.test', false, false, true),
        ('${U_TARGET_2}', '${ORG_A}', '${DEPT_A}', 'Target 2', 'target-2@p21.test', false, false, true),
        ('${U_OWNER_B}', '${ORG_B}', '${DEPT_B}', 'Owner B', 'owner-b@p21.test', false, true, true),
        ('${U_MEMBER_B}', '${ORG_B}', '${DEPT_B}', 'Member B', 'member-b@p21.test', false, false, true),
        ('${U_OWNER_EXP}', '${ORG_EXPIRED}', '${DEPT_EXP}', 'Owner Exp', 'owner-exp@p21.test', false, true, true),
        ('${U_MEMBER_EXP}', '${ORG_EXPIRED}', '${DEPT_EXP}', 'Member Exp', 'member-exp@p21.test', false, false, true);

      INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
        ('${R_ORG_ADMIN_A}', '${ORG_A}', 'ORG_ADMIN', 'Org Admin A', 'CUSTOM', true),
        ('${R_DEACT_ONLY}', '${ORG_A}', 'DEACT_MGR', 'Deactivate Only', 'CUSTOM', true),
        ('${R_REACT_ONLY}', '${ORG_A}', 'REACT_MGR', 'Reactivate Only', 'CUSTOM', true),
        ('${R_BOTH_LIFECYCLE}', '${ORG_A}', 'BOTH_MGR', 'Both Lifecycle', 'CUSTOM', true),
        ('${R_EMP_A}', '${ORG_A}', 'EMPLOYEE', 'Employee A', 'CUSTOM', true),
        ('${R_ORG_ADMIN_B}', '${ORG_B}', 'ORG_ADMIN', 'Org Admin B', 'CUSTOM', true),
        ('${R_EMP_B}', '${ORG_B}', 'EMPLOYEE', 'Employee B', 'CUSTOM', true),
        ('${R_ORG_ADMIN_EXP}', '${ORG_EXPIRED}', 'ORG_ADMIN', 'Org Admin Exp', 'CUSTOM', true),
        ('${R_EMP_EXP}', '${ORG_EXPIRED}', 'EMPLOYEE', 'Employee Exp', 'CUSTOM', true);

      -- Explicitly license OrganizationMember for ORG_A, ORG_B, ORG_EXPIRED
      INSERT INTO public.organization_modules (organization_id, module_id, is_active)
      SELECT org_id, m.id, true
      FROM (VALUES ('${ORG_A}'::uuid), ('${ORG_B}'::uuid), ('${ORG_EXPIRED}'::uuid)) AS o(org_id)
      CROSS JOIN public.modules m WHERE m.code = 'OrganizationMember';

      INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active)
      SELECT org_id, ma.module_id, ma.id, true
      FROM (VALUES ('${ORG_A}'::uuid), ('${ORG_B}'::uuid), ('${ORG_EXPIRED}'::uuid)) AS o(org_id)
      CROSS JOIN public.module_actions ma JOIN public.modules m ON m.id = ma.module_id
      WHERE m.code = 'OrganizationMember';

      INSERT INTO public.department_modules (organization_id, department_id, module_id)
      SELECT '${ORG_A}'::uuid, '${DEPT_A}'::uuid, m.id FROM public.modules m WHERE m.code = 'OrganizationMember'
      UNION ALL
      SELECT '${ORG_B}'::uuid, '${DEPT_B}'::uuid, m.id FROM public.modules m WHERE m.code = 'OrganizationMember'
      UNION ALL
      SELECT '${ORG_EXPIRED}'::uuid, '${DEPT_EXP}'::uuid, m.id FROM public.modules m WHERE m.code = 'OrganizationMember';

      -- Split permissions: R_DEACT_ONLY gets Deactivate ONLY; R_REACT_ONLY gets Reactivate ONLY
      INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
      SELECT '${ORG_A}'::uuid, '${R_DEACT_ONLY}'::uuid, ma.id FROM public.module_actions ma WHERE ma.full_key = 'OrganizationMember.Deactivate'
      UNION ALL
      SELECT '${ORG_A}'::uuid, '${R_REACT_ONLY}'::uuid, ma.id FROM public.module_actions ma WHERE ma.full_key = 'OrganizationMember.Reactivate'
      UNION ALL
      SELECT '${ORG_A}'::uuid, '${R_BOTH_LIFECYCLE}'::uuid, ma.id FROM public.module_actions ma WHERE ma.full_key IN ('OrganizationMember.Deactivate', 'OrganizationMember.Reactivate')
      UNION ALL
      SELECT '${ORG_A}'::uuid, '${R_ORG_ADMIN_A}'::uuid, ma.id FROM public.module_actions ma WHERE ma.full_key IN ('OrganizationMember.Deactivate', 'OrganizationMember.Reactivate')
      UNION ALL
      SELECT '${ORG_EXPIRED}'::uuid, '${R_ORG_ADMIN_EXP}'::uuid, ma.id FROM public.module_actions ma WHERE ma.full_key IN ('OrganizationMember.Deactivate', 'OrganizationMember.Reactivate');

      -- Owners via transaction-bound onboarding claims
      BEGIN;
      SELECT set_config('request.jwt.claim.role', 'service_role', true);
      INSERT INTO private.rpc_onboarding_owner_claims (txid, organization_id, owner_user_id, target_role_id, invitation_id, rpc_name) VALUES
        (pg_catalog.pg_current_xact_id(), '${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation'),
        (pg_catalog.pg_current_xact_id(), '${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation'),
        (pg_catalog.pg_current_xact_id(), '${ORG_EXPIRED}', '${U_OWNER_EXP}', '${R_ORG_ADMIN_EXP}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation');

      INSERT INTO public.organization_members (id, organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
        ('${M_OWNER_A}', '${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}', '${DEPT_A}', true, true),
        ('${M_OWNER_B}', '${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}', '${DEPT_B}', true, true),
        ('${M_OWNER_EXP}', '${ORG_EXPIRED}', '${U_OWNER_EXP}', '${R_ORG_ADMIN_EXP}', '${DEPT_EXP}', true, true);

      INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by) VALUES
        ('${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}', '${U_SUPER}'),
        ('${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}', '${U_SUPER}'),
        ('${ORG_EXPIRED}', '${U_OWNER_EXP}', '${R_ORG_ADMIN_EXP}', '${U_SUPER}');
      DELETE FROM private.rpc_onboarding_owner_claims WHERE txid = pg_catalog.pg_current_xact_id();
      COMMIT;

      -- Non-owner memberships
      INSERT INTO public.organization_members (id, organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
        ('${M_DEACT_ONLY}', '${ORG_A}', '${U_DEACT_ONLY}', '${R_DEACT_ONLY}', '${DEPT_A}', false, true),
        ('${M_REACT_ONLY}', '${ORG_A}', '${U_REACT_ONLY}', '${R_REACT_ONLY}', '${DEPT_A}', false, true),
        ('${M_INACTIVE_ACTOR_PROF}', '${ORG_A}', '${U_INACTIVE_ACTOR_PROF}', '${R_BOTH_LIFECYCLE}', '${DEPT_A}', false, true),
        ('${M_TARGET_1}', '${ORG_A}', '${U_TARGET_1}', '${R_EMP_A}', '${DEPT_A}', false, true),
        ('${M_TARGET_2}', '${ORG_A}', '${U_TARGET_2}', '${R_EMP_A}', '${DEPT_A}', false, true),
        ('${M_MEMBER_B}', '${ORG_B}', '${U_MEMBER_B}', '${R_EMP_B}', '${DEPT_B}', false, true),
        ('${M_MEMBER_EXP}', '${ORG_EXPIRED}', '${U_MEMBER_EXP}', '${R_EMP_EXP}', '${DEPT_EXP}', false, true);

      INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by) VALUES
        ('${ORG_A}', '${U_DEACT_ONLY}', '${R_DEACT_ONLY}', '${U_OWNER_A}'),
        ('${ORG_A}', '${U_REACT_ONLY}', '${R_REACT_ONLY}', '${U_OWNER_A}'),
        ('${ORG_A}', '${U_INACTIVE_ACTOR_PROF}', '${R_BOTH_LIFECYCLE}', '${U_OWNER_A}'),
        ('${ORG_A}', '${U_TARGET_1}', '${R_EMP_A}', '${U_OWNER_A}'),
        ('${ORG_A}', '${U_TARGET_2}', '${R_EMP_A}', '${U_OWNER_A}'),
        ('${ORG_B}', '${U_MEMBER_B}', '${R_EMP_B}', '${U_OWNER_B}'),
        ('${ORG_EXPIRED}', '${U_MEMBER_EXP}', '${R_EMP_EXP}', '${U_OWNER_EXP}');

      -- Mark M_MEMBER_EXP inactive for expired-org reactivation testing
      UPDATE public.organization_members SET is_active = false WHERE id = '${M_MEMBER_EXP}';
    `);
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  it('P2.1-D #1 & #2: Deactivate-only permission cannot reactivate, and Reactivate-only permission cannot deactivate', async () => {
    await s.as(null, 'service_role');

    // Reactivate-only actor CANNOT deactivate M_TARGET_1
    await expectSqlError(
      () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Should fail')`, [M_TARGET_1, U_REACT_ONLY, ORG_A]),
      '42501'
    );

    // Deactivate-only actor CAN deactivate M_TARGET_1
    const deact = await db.query<{ res: any }>(
      `SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Authorized deact') AS res`,
      [M_TARGET_1, U_DEACT_ONLY, ORG_A]
    );
    expect(deact.rows[0].res).toMatchObject({ success: true, changed: true, outcome: 'DEACTIVATED', isActive: false });

    // Deactivate-only actor CANNOT reactivate M_TARGET_1 (state stays inactive)
    await expectSqlError(
      () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_TARGET_1, U_DEACT_ONLY, ORG_A]),
      '42501'
    );
    await s.owner();
    expect((await db.query<{ is_active: boolean }>(`SELECT is_active FROM public.organization_members WHERE id = $1`, [M_TARGET_1])).rows[0].is_active).toBe(false);

    // Reactivate-only actor CAN reactivate M_TARGET_1
    await s.as(null, 'service_role');
    const react = await db.query<{ res: any }>(
      `SELECT public.rpc_reactivate_organization_member($1, $2, $3) AS res`,
      [M_TARGET_1, U_REACT_ONLY, ORG_A]
    );
    expect(react.rows[0].res).toMatchObject({ success: true, changed: true, outcome: 'REACTIVATED', isActive: true });
  });

  it('P2.1-D #3: Inactive actor global profile cannot deactivate or reactivate even with active membership and role grants', async () => {
    await s.as(null, 'service_role');

    await expectSqlError(
      () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Inactive actor')`, [M_TARGET_1, U_INACTIVE_ACTOR_PROF, ORG_A]),
      '42501'
    );

    await expectSqlError(
      () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_TARGET_1, U_INACTIVE_ACTOR_PROF, ORG_A]),
      '42501'
    );

    await s.owner();
    expect((await db.query<{ is_active: boolean }>(`SELECT is_active FROM public.organization_members WHERE id = $1`, [M_TARGET_1])).rows[0].is_active).toBe(true);
  });

  it('P2.1-D #4 & #8 (P2.1-B): Mandatory non-null p_organization_id rejected when NULL/omitted; cross-org and nonexistent membership return identical P0002', async () => {
    await s.as(null, 'service_role');

    // Explicit NULL p_organization_id rejected with 22023 on BOTH RPCs
    await expectSqlError(
      () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, NULL)`, [M_TARGET_1, U_OWNER_A]),
      '22023'
    );
    await expectSqlError(
      () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, NULL)`, [M_TARGET_1, U_OWNER_A]),
      '22023'
    );

    // Omitting p_organization_id (2-arg call) rejected because DEFAULT NULL was removed (42883 undefined_function)
    await expectSqlError(
      () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2)`, [M_TARGET_1, U_OWNER_A]),
      '42883'
    );
    await expectSqlError(
      () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2)`, [M_TARGET_1, U_OWNER_A]),
      '42883'
    );

    // Cross-organization membership ID vs nonexistent membership ID return identical P0002 & message on BOTH RPCs
    const missingId = 'd5000000-0000-4000-8000-000000009999';
    const deactCrossMsg = await expectSqlError(
      () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [M_MEMBER_B, U_OWNER_A, ORG_A]),
      'P0002'
    );
    const deactMissingMsg = await expectSqlError(
      () => db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3)`, [missingId, U_OWNER_A, ORG_A]),
      'P0002'
    );
    expect(deactCrossMsg).toBe(deactMissingMsg);

    const reactCrossMsg = await expectSqlError(
      () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_MEMBER_B, U_OWNER_A, ORG_A]),
      'P0002'
    );
    const reactMissingMsg = await expectSqlError(
      () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [missingId, U_OWNER_A, ORG_A]),
      'P0002'
    );
    expect(reactCrossMsg).toBe(reactMissingMsg);
  });

  it('P2.1-D #5: Platform SuperAdmin invitation acceptance is rejected with zero membership created', async () => {
    await s.as(null, 'service_role');
    const tokenSuper = sha256('p21-superadmin-invite');
    await db.query(
      `SELECT public.create_organization_member_invitation($1, $2, 'super@p21.test', $3, $4, $5)`,
      [U_OWNER_A, ORG_A, DEPT_A, R_EMP_A, tokenSuper]
    );

    await expectSqlError(
      () => db.query(`SELECT * FROM public.provision_organization_member_from_invitation($1, $2, 'Super Admin')`, [tokenSuper, U_SUPER]),
      '42501'
    );

    await s.owner();
    const superMemberships = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.organization_members WHERE user_id = $1`,
      [U_SUPER]
    );
    expect(superMemberships.rows[0].cnt).toBe(0);
  });

  it('P2.1-D #6: Reactivation outbox failure rolls back membership state, auth_version, and audit log atomically', async () => {
    await s.as(null, 'service_role');
    await db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Prep for outbox fail')`, [M_TARGET_2, U_OWNER_A, ORG_A]);

    await s.owner();
    const beforeState = (
      await db.query<{ is_active: boolean; auth_version: number }>(
        `SELECT is_active, auth_version FROM public.organization_members WHERE id = $1`,
        [M_TARGET_2]
      )
    ).rows[0];
    const auditBefore = Number(
      (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
    );

    await db.exec(`
      CREATE OR REPLACE FUNCTION pg_temp.fail_react_outbox_p21() RETURNS TRIGGER LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Simulated P2.1 reactivation outbox failure' USING ERRCODE = 'P0001'; END;
      $$;
      CREATE TRIGGER trg_temp_fail_react_outbox_p21 BEFORE INSERT ON public.auth_invalidation_outbox
        FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_react_outbox_p21();
    `);

    await s.as(null, 'service_role');
    await expectSqlError(
      () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_TARGET_2, U_OWNER_A, ORG_A]),
      'P0001'
    );

    await s.owner();
    await db.exec(`DROP TRIGGER IF EXISTS trg_temp_fail_react_outbox_p21 ON public.auth_invalidation_outbox;`);

    const afterState = (
      await db.query<{ is_active: boolean; auth_version: number }>(
        `SELECT is_active, auth_version FROM public.organization_members WHERE id = $1`,
        [M_TARGET_2]
      )
    ).rows[0];
    const auditAfter = Number(
      (await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`, [ORG_A])).rows[0].cnt
    );
    expect(afterState).toEqual(beforeState);
    expect(auditAfter).toBe(auditBefore);

    // Clean retry succeeds after trigger removal
    await s.as(null, 'service_role');
    const ok = await db.query<{ res: any }>(
      `SELECT public.rpc_reactivate_organization_member($1, $2, $3) AS res`,
      [M_TARGET_2, U_OWNER_A, ORG_A]
    );
    expect(ok.rows[0].res).toMatchObject({ success: true, changed: true, outcome: 'REACTIVATED', isActive: true });
  });

  it('P2.1-D #7: Expired organization end_date blocks reactivation; extending end_date allows reactivation', async () => {
    await s.as(null, 'service_role');
    await expectSqlError(
      () => db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_MEMBER_EXP, U_OWNER_EXP, ORG_EXPIRED]),
      '42501'
    );

    await s.owner();
    expect((await db.query<{ is_active: boolean }>(`SELECT is_active FROM public.organization_members WHERE id = $1`, [M_MEMBER_EXP])).rows[0].is_active).toBe(false);

    // Extend end_date into future -> reactivation succeeds
    await db.exec(`UPDATE public.organizations SET end_date = now() + INTERVAL '30 days' WHERE id = '${ORG_EXPIRED}'`);
    await s.as(null, 'service_role');
    const ok = await db.query<{ res: any }>(
      `SELECT public.rpc_reactivate_organization_member($1, $2, $3) AS res`,
      [M_MEMBER_EXP, U_OWNER_EXP, ORG_EXPIRED]
    );
    expect(ok.rows[0].res).toMatchObject({ success: true, changed: true, outcome: 'REACTIVATED', isActive: true });
  });

  it('P2.1-D #9 & #10 (P2.1-A): Lifecycle claims are unforgeable, one-time consumed, row-scoped, and operation-scoped; L3 locks both role sources', async () => {
    // 1. Unforgeability: service_role, authenticated, anon cannot write private.rpc_member_lifecycle_claims
    await s.owner();
    const claimPrivs = await db.query<{ anon_ins: boolean; auth_ins: boolean; svc_ins: boolean }>(`
      SELECT
        has_table_privilege('anon', 'private.rpc_member_lifecycle_claims', 'INSERT') AS anon_ins,
        has_table_privilege('authenticated', 'private.rpc_member_lifecycle_claims', 'INSERT') AS auth_ins,
        has_table_privilege('service_role', 'private.rpc_member_lifecycle_claims', 'INSERT') AS svc_ins
    `);
    expect(claimPrivs.rows[0]).toEqual({ anon_ins: false, auth_ins: false, svc_ins: false });

    await s.as(null, 'service_role');
    await expectRejected(
      () =>
        db.query(`
          INSERT INTO private.rpc_member_lifecycle_claims (txid, organization_id, membership_id, target_user_id, actor_id, operation, rpc_name)
          VALUES (pg_catalog.pg_current_xact_id(), '${ORG_A}', '${M_TARGET_1}', '${U_TARGET_1}', '${U_OWNER_A}', 'DEACTIVATE', 'rpc_deactivate_organization_member')
        `),
      /permission denied/i
    );

    // 2. Claim for M_TARGET_1 CANNOT authorize mutating M_TARGET_2 (cross-row rejection -> 42501)
    await s.owner();
    await expectSqlError(
      () =>
        db.exec(`
          BEGIN;
          INSERT INTO private.rpc_member_lifecycle_claims (txid, organization_id, membership_id, target_user_id, actor_id, operation, rpc_name)
          VALUES (pg_catalog.pg_current_xact_id(), '${ORG_A}', '${M_TARGET_1}', '${U_TARGET_1}', '${U_OWNER_A}', 'DEACTIVATE', 'rpc_deactivate_organization_member');
          UPDATE public.organization_members SET is_active = false WHERE id = '${M_TARGET_2}';
          COMMIT;
        `),
      '42501'
    );
    await db.exec('ROLLBACK;');

    // 3. DEACTIVATE claim CANNOT authorize REACTIVATE (cross-operation rejection -> 42501)
    await s.as(null, 'service_role');
    await db.query(`SELECT public.rpc_deactivate_organization_member($1, $2, $3, 'Prep op mismatch')`, [M_TARGET_1, U_OWNER_A, ORG_A]);

    await s.owner();
    await expectSqlError(
      () =>
        db.exec(`
          BEGIN;
          INSERT INTO private.rpc_member_lifecycle_claims (txid, organization_id, membership_id, target_user_id, actor_id, operation, rpc_name)
          VALUES (pg_catalog.pg_current_xact_id(), '${ORG_A}', '${M_TARGET_1}', '${U_TARGET_1}', '${U_OWNER_A}', 'DEACTIVATE', 'rpc_deactivate_organization_member');
          UPDATE public.organization_members SET is_active = true WHERE id = '${M_TARGET_1}';
          COMMIT;
        `),
      '42501'
    );
    await db.exec('ROLLBACK;');

    // 4. Claim reuse in the same transaction is REJECTED (42501)
    await expectSqlError(
      () =>
        db.exec(`
          BEGIN;
          INSERT INTO private.rpc_member_lifecycle_claims (txid, organization_id, membership_id, target_user_id, actor_id, operation, rpc_name)
          VALUES (pg_catalog.pg_current_xact_id(), '${ORG_A}', '${M_TARGET_1}', '${U_TARGET_1}', '${U_OWNER_A}', 'REACTIVATE', 'rpc_reactivate_organization_member');
          UPDATE public.organization_members SET is_active = true WHERE id = '${M_TARGET_1}';
          UPDATE public.organization_members SET is_active = false WHERE id = '${M_TARGET_1}';
          COMMIT;
        `),
      '42501'
    );
    await db.exec('ROLLBACK;');

    // Restore M_TARGET_1 cleanly via RPC and confirm zero leftover claims
    await s.as(null, 'service_role');
    await db.query(`SELECT public.rpc_reactivate_organization_member($1, $2, $3)`, [M_TARGET_1, U_OWNER_A, ORG_A]);

    await s.owner();
    const leftover = await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM private.rpc_member_lifecycle_claims`);
    expect(leftover.rows[0].cnt).toBe(0);

    // 5. Verify P2.1-C L3 role-lock set includes BOTH organization_members.role_id AND user_roles.role_id
    const defs = await db.query<{ proname: string; def: string }>(`
      SELECT p.proname, pg_catalog.pg_get_functiondef(p.oid) AS def
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname IN ('rpc_deactivate_organization_member', 'rpc_reactivate_organization_member')
    `);
    for (const row of defs.rows) {
      expect(row.def).toMatch(/FROM public\.user_roles ur/i);
      expect(row.def).toMatch(/v_actor_om\.role_id/i);
      expect(row.def).toMatch(/v_target_om\.role_id/i);
      expect(row.def).toMatch(/private\.rpc_member_lifecycle_claims/i);
    }
  });
});
