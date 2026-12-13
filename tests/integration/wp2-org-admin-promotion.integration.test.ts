// ==============================================================================
// PAYPULSE — WP-2 DEDICATED ORG_ADMIN PROMOTION RPC VALIDATION (PGlite)
// File: tests/integration/wp2-org-admin-promotion.integration.test.ts
// Scope (PO-DEC-05 Option A & PO-DEC-05b / S5-DEC-T01..T05):
//   - Authorization: owner promotes eligible member; ORG_ADMIN, regular member,
//     self, nonmember, cross-org, inactive, existing owner, SuperAdmin rejected;
//     direct authenticated/anon invocation rejected (42501).
//   - Integrity: idempotent duplicate promotion, rpc_assign_user_role() still
//     blocks ORG_ADMIN (Option B rejected), direct DML without claim blocked,
//     audit failure triggers atomic rollback, owner invariants preserved.
// ==============================================================================

import { beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, session } from './helpers/pg-harness.js';

async function expectSqlError(fn: () => Promise<unknown>, expectedCode: string): Promise<void> {
  let err: any = null;
  try {
    await fn();
  } catch (e: any) {
    err = e;
  }
  if (!err) {
    throw new Error(`Expected SQLSTATE ${expectedCode} but query succeeded`);
  }
  expect(err.code).toBe(expectedCode);
}

describe('WP-2 — Dedicated Organization Admin Promotion RPC (PGlite)', () => {
  let db: PGlite;
  let s: ReturnType<typeof session>;

  const ORG_A = 'a1000000-0000-0000-0000-00000000000a';
  const ORG_B = 'a1000000-0000-0000-0000-00000000000b';
  const DEPT_A = 'a2000000-0000-0000-0000-00000000000a';
  const DEPT_B = 'a2000000-0000-0000-0000-00000000000b';

  const U_SUPER = 'a3000000-0000-0000-0000-000000000001';
  const U_OWNER_A = 'a3000000-0000-0000-0000-000000000002';
  const U_MEMBER_1 = 'a3000000-0000-0000-0000-000000000003';
  const U_MEMBER_2 = 'a3000000-0000-0000-0000-000000000004';
  const U_INACTIVE = 'a3000000-0000-0000-0000-000000000005';
  const U_OWNER_B = 'a3000000-0000-0000-0000-000000000006';
  const U_MEMBER_B = 'a3000000-0000-0000-0000-000000000007';
  const U_NONMEMBER = 'a3000000-0000-0000-0000-000000000008';
  const U_NONEXISTENT = 'a3000000-0000-0000-0000-000000000099';

  const R_ORG_ADMIN_A = 'a4000000-0000-0000-0000-000000000001';
  const R_EMP_A = 'a4000000-0000-0000-0000-000000000002';
  const R_ORG_ADMIN_B = 'a4000000-0000-0000-0000-000000000003';
  const R_EMP_B = 'a4000000-0000-0000-0000-000000000004';

  beforeAll(async () => {
    db = await createMigratedDb();
    s = session(db);
    await s.owner();

    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${U_SUPER}', 'super@wp2.test'),
        ('${U_OWNER_A}', 'owner-a@wp2.test'),
        ('${U_MEMBER_1}', 'member-1@wp2.test'),
        ('${U_MEMBER_2}', 'member-2@wp2.test'),
        ('${U_INACTIVE}', 'inactive@wp2.test'),
        ('${U_OWNER_B}', 'owner-b@wp2.test'),
        ('${U_MEMBER_B}', 'member-b@wp2.test'),
        ('${U_NONMEMBER}', 'nonmember@wp2.test');

      INSERT INTO public.organizations (id, code, slug, name, status, start_date) VALUES
        ('${ORG_A}', 'WP2A', 'wp2-a', 'WP2 Org A', 'Active', now()),
        ('${ORG_B}', 'WP2B', 'wp2-b', 'WP2 Org B', 'Active', now());

      INSERT INTO public.departments (id, organization_id, parent_department_id, code, name, is_active) VALUES
        ('${DEPT_A}', '${ORG_A}', NULL, 'HQ-A', 'Org A HQ', true),
        ('${DEPT_B}', '${ORG_B}', NULL, 'HQ-B', 'Org B HQ', true);

      INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
        ('${U_SUPER}', NULL, NULL, 'Platform SuperAdmin', 'super@wp2.test', true, false, true),
        ('${U_OWNER_A}', '${ORG_A}', '${DEPT_A}', 'Owner A', 'owner-a@wp2.test', false, false, true),
        ('${U_MEMBER_1}', '${ORG_A}', '${DEPT_A}', 'Eligible Member 1', 'member-1@wp2.test', false, false, true),
        ('${U_MEMBER_2}', '${ORG_A}', '${DEPT_A}', 'Eligible Member 2', 'member-2@wp2.test', false, false, true),
        ('${U_INACTIVE}', '${ORG_A}', '${DEPT_A}', 'Inactive Member', 'inactive@wp2.test', false, false, true),
        ('${U_OWNER_B}', '${ORG_B}', '${DEPT_B}', 'Owner B', 'owner-b@wp2.test', false, false, true),
        ('${U_MEMBER_B}', '${ORG_B}', '${DEPT_B}', 'Foreign Member B', 'member-b@wp2.test', false, false, true),
        ('${U_NONMEMBER}', NULL, NULL, 'Non Member', 'nonmember@wp2.test', false, false, true);

      INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
        ('${R_ORG_ADMIN_A}', '${ORG_A}', 'ORG_ADMIN', 'Organization Administrator', 'CUSTOM', true),
        ('${R_EMP_A}', '${ORG_A}', 'EMPLOYEE', 'Employee', 'CUSTOM', true),
        ('${R_ORG_ADMIN_B}', '${ORG_B}', 'ORG_ADMIN', 'Organization Administrator B', 'CUSTOM', true),
        ('${R_EMP_B}', '${ORG_B}', 'EMPLOYEE', 'Employee B', 'CUSTOM', true);

      -- Seed UserRole module permissions for ORG_A so rpc_assign_user_role tests can run
      INSERT INTO public.organization_modules (organization_id, module_id, is_active)
      SELECT '${ORG_A}', m.id, true FROM public.modules m WHERE m.code = 'UserRole'
      ON CONFLICT DO NOTHING;

      INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active)
      SELECT '${ORG_A}', ma.module_id, ma.id, true
      FROM public.module_actions ma JOIN public.modules m ON m.id = ma.module_id
      WHERE m.code = 'UserRole'
      ON CONFLICT DO NOTHING;

      INSERT INTO public.department_modules (organization_id, department_id, module_id)
      SELECT '${ORG_A}', '${DEPT_A}', m.id FROM public.modules m WHERE m.code = 'UserRole'
      ON CONFLICT DO NOTHING;

      INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
      SELECT '${ORG_A}', '${R_ORG_ADMIN_A}', ma.id
      FROM public.module_actions ma JOIN public.modules m ON m.id = ma.module_id
      WHERE m.code = 'UserRole'
      ON CONFLICT DO NOTHING;
    `);

    // Provision Org A owner and Org B owner via valid transaction-bound onboarding claims
    await db.exec(`
      BEGIN;
      SELECT set_config('request.jwt.claim.role', 'service_role', true);
      INSERT INTO private.rpc_onboarding_owner_claims (txid, organization_id, owner_user_id, target_role_id, invitation_id, rpc_name)
      VALUES
        (pg_catalog.pg_current_xact_id(), '${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation'),
        (pg_catalog.pg_current_xact_id(), '${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation');

      INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
        ('${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}', '${DEPT_A}', true, true),
        ('${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}', '${DEPT_B}', true, true);

      INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by) VALUES
        ('${ORG_A}', '${U_OWNER_A}', '${R_ORG_ADMIN_A}', '${U_SUPER}'),
        ('${ORG_B}', '${U_OWNER_B}', '${R_ORG_ADMIN_B}', '${U_SUPER}');

      DELETE FROM private.rpc_onboarding_owner_claims WHERE txid = pg_catalog.pg_current_xact_id();
      COMMIT;
    `);

    // Provision regular members
    await db.exec(`
      INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
        ('${ORG_A}', '${U_MEMBER_1}', '${R_EMP_A}', '${DEPT_A}', false, true),
        ('${ORG_A}', '${U_MEMBER_2}', '${R_EMP_A}', '${DEPT_A}', false, true),
        ('${ORG_A}', '${U_INACTIVE}', '${R_EMP_A}', '${DEPT_A}', false, false),
        ('${ORG_B}', '${U_MEMBER_B}', '${R_EMP_B}', '${DEPT_B}', false, true);

      INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by) VALUES
        ('${ORG_A}', '${U_MEMBER_1}', '${R_EMP_A}', '${U_OWNER_A}'),
        ('${ORG_A}', '${U_MEMBER_2}', '${R_EMP_A}', '${U_OWNER_A}'),
        ('${ORG_B}', '${U_MEMBER_B}', '${R_EMP_B}', '${U_OWNER_B}');
    `);
  });

  it('seeds ORGANIZATION_ADMIN_ASSIGNED in audit_event_catalog and enforces service_role-only EXECUTE grants', async () => {
    await s.owner();
    const cat = await db.query<{ event_code: string; category: string }>(
      `SELECT event_code, category FROM public.audit_event_catalog WHERE event_code = 'ORGANIZATION_ADMIN_ASSIGNED'`
    );
    expect(cat.rows).toEqual([{ event_code: 'ORGANIZATION_ADMIN_ASSIGNED', category: 'RBAC' }]);

    const priv = await db.query<{ anon_exec: boolean; auth_exec: boolean; svc_exec: boolean }>(
      `SELECT
        has_function_privilege('anon', 'public.rpc_assign_organization_admin(uuid,uuid,uuid,uuid,inet)', 'EXECUTE') AS anon_exec,
        has_function_privilege('authenticated', 'public.rpc_assign_organization_admin(uuid,uuid,uuid,uuid,inet)', 'EXECUTE') AS auth_exec,
        has_function_privilege('service_role', 'public.rpc_assign_organization_admin(uuid,uuid,uuid,uuid,inet)', 'EXECUTE') AS svc_exec`
    );
    expect(priv.rows[0]).toEqual({ anon_exec: false, auth_exec: false, svc_exec: true });
  });

  it('blocks direct authenticated client invocation (42501)', async () => {
    await s.as(U_OWNER_A, 'authenticated');
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_1,
          R_ORG_ADMIN_A,
          U_OWNER_A,
        ]),
      '42501'
    );
  });

  it('S5-DEC-T01: verified owner promotes eligible active member to ORG_ADMIN atomically with outbox + audit and is_owner = false', async () => {
    await s.as(null, 'service_role');
    const res = await db.query<{ res: any }>(
      `SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, '127.0.0.1'::inet) AS res`,
      [ORG_A, U_MEMBER_1, R_ORG_ADMIN_A, U_OWNER_A]
    );
    expect(res.rows[0].res).toMatchObject({
      success: true,
      changed: true,
      userId: U_MEMBER_1,
      roleId: R_ORG_ADMIN_A,
    });

    await s.owner();
    const om = await db.query<{ role_id: string; is_owner: boolean; auth_version: number }>(
      `SELECT role_id, is_owner, auth_version FROM public.organization_members WHERE organization_id = $1 AND user_id = $2`,
      [ORG_A, U_MEMBER_1]
    );
    expect(om.rows[0].role_id).toBe(R_ORG_ADMIN_A);
    expect(om.rows[0].is_owner).toBe(false);
    expect(om.rows[0].auth_version).toBeGreaterThanOrEqual(2);

    const ur = await db.query<{ role_id: string; assigned_by: string }>(
      `SELECT role_id, assigned_by FROM public.user_roles WHERE organization_id = $1 AND user_id = $2`,
      [ORG_A, U_MEMBER_1]
    );
    expect(ur.rows).toHaveLength(1);
    expect(ur.rows[0]).toEqual({ role_id: R_ORG_ADMIN_A, assigned_by: U_OWNER_A });

    // Claims must be cleaned up
    const claims = await db.query(`SELECT count(*)::int AS cnt FROM private.rpc_role_promotion_claims`);
    expect((claims.rows[0] as any).cnt).toBe(0);

    // Outbox & audit_logs must be written
    const outbox = await db.query<{ event_type: string; aggregate_id: string }>(
      `SELECT event_type, aggregate_id FROM public.auth_invalidation_outbox WHERE organization_id = $1 AND aggregate_id = $2`,
      [ORG_A, U_MEMBER_1]
    );
    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0].event_type).toBe('ORGANIZATION_ADMIN_ASSIGNED');

    const audit = await db.query<{ actor_id: string; entity_id: string; event_code: string; action: string }>(
      `SELECT actor_id, entity_id, event_code, action::text FROM public.audit_logs WHERE organization_id = $1 AND event_code = 'ORGANIZATION_ADMIN_ASSIGNED' AND entity_id = $2`,
      [ORG_A, U_MEMBER_1]
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toEqual({
      actor_id: U_OWNER_A,
      entity_id: U_MEMBER_1,
      event_code: 'ORGANIZATION_ADMIN_ASSIGNED',
      action: 'UPDATE',
    });

    // Owner remains sole owner
    const owners = await db.query<{ user_id: string }>(
      `SELECT user_id FROM public.organization_members WHERE organization_id = $1 AND is_owner = true`,
      [ORG_A]
    );
    expect(owners.rows).toEqual([{ user_id: U_OWNER_A }]);
  });

  it('duplicate promotion is idempotent and does not create duplicate user_roles or audit rows', async () => {
    await s.as(null, 'service_role');
    const res = await db.query<{ res: any }>(
      `SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL) AS res`,
      [ORG_A, U_MEMBER_1, R_ORG_ADMIN_A, U_OWNER_A]
    );
    expect(res.rows[0].res).toMatchObject({ success: true, changed: false, userId: U_MEMBER_1, roleId: R_ORG_ADMIN_A });

    await s.owner();
    const ur = await db.query(`SELECT count(*)::int AS cnt FROM public.user_roles WHERE organization_id = $1 AND user_id = $2`, [ORG_A, U_MEMBER_1]);
    expect((ur.rows[0] as any).cnt).toBe(1);
  });

  it('S5-DEC-T02: promoted non-owner ORG_ADMIN cannot promote another member (42501)', async () => {
    await s.as(null, 'service_role');
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_2,
          R_ORG_ADMIN_A,
          U_MEMBER_1,
        ]),
      '42501'
    );
  });

  it('rejects regular member, nonmember, and SuperAdmin actors (42501)', async () => {
    await s.as(null, 'service_role');
    // Regular member
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_1,
          R_ORG_ADMIN_A,
          U_MEMBER_2,
        ]),
      '42501'
    );
    // Non-member
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_2,
          R_ORG_ADMIN_A,
          U_NONMEMBER,
        ]),
      '42501'
    );
    // Platform SuperAdmin actor
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_2,
          R_ORG_ADMIN_A,
          U_SUPER,
        ]),
      '42501'
    );
  });

  it('S5-DEC-T03: rejects self-promotion, cross-org target, inactive target, nonexistent user, existing owner, and SuperAdmin target', async () => {
    await s.as(null, 'service_role');
    // Self-promotion
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_OWNER_A,
          R_ORG_ADMIN_A,
          U_OWNER_A,
        ]),
      '42501'
    );
    // Cross-org target
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_B,
          R_ORG_ADMIN_A,
          U_OWNER_A,
        ]),
      'P0002'
    );
    // Inactive target
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_INACTIVE,
          R_ORG_ADMIN_A,
          U_OWNER_A,
        ]),
      'P0002'
    );
    // Nonexistent user
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_NONEXISTENT,
          R_ORG_ADMIN_A,
          U_OWNER_A,
        ]),
      'P0002'
    );
    // Platform SuperAdmin target
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_SUPER,
          R_ORG_ADMIN_A,
          U_OWNER_A,
        ]),
      '42501'
    );
    // Non-ORG_ADMIN role (EMPLOYEE) rejected
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_2,
          R_EMP_A,
          U_OWNER_A,
        ]),
      '23514'
    );
    // Cross-org ORG_ADMIN role rejected
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_2,
          R_ORG_ADMIN_B,
          U_OWNER_A,
        ]),
      '23514'
    );
  });

  it('S5-DEC-T04: generic rpc_assign_user_role() permanently rejects ORG_ADMIN even for the owner', async () => {
    await s.as(null, 'service_role');
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_user_role($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_2,
          R_ORG_ADMIN_A,
          U_OWNER_A,
        ]),
      '23514'
    );
  });

  it('S5-DEC-T05 & direct write protection: direct unclaimed ORG_ADMIN write and owner demotion/deletion remain blocked (42501)', async () => {
    await s.as(null, 'service_role');
    // Direct unclaimed UPDATE to ORG_ADMIN blocked
    await expectSqlError(
      () =>
        db.query(`UPDATE public.organization_members SET role_id = $1 WHERE organization_id = $2 AND user_id = $3`, [
          R_ORG_ADMIN_A,
          ORG_A,
          U_MEMBER_2,
        ]),
      '42501'
    );
    // Promoted ORG_ADMIN cannot demote owner via rpc_assign_user_role
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_user_role($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_OWNER_A,
          R_EMP_A,
          U_MEMBER_1,
        ]),
      '42501'
    );
    // Owner cannot be deleted or have is_owner flipped
    await expectSqlError(
      () =>
        db.query(`DELETE FROM public.organization_members WHERE organization_id = $1 AND user_id = $2`, [
          ORG_A,
          U_OWNER_A,
        ]),
      '42501'
    );
    await expectSqlError(
      () =>
        db.query(`UPDATE public.organization_members SET is_owner = true WHERE organization_id = $1 AND user_id = $2`, [
          ORG_A,
          U_MEMBER_1,
        ]),
      '42501'
    );
  });

  it('atomic rollback: audit_logs insert failure rolls back organization_members, user_roles, and outbox', async () => {
    await s.owner();
    // Temporarily attach a failing trigger on audit_logs to simulate audit failure
    await db.exec(`
      CREATE OR REPLACE FUNCTION pg_temp.fail_audit_insert()
      RETURNS TRIGGER LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.event_code = 'ORGANIZATION_ADMIN_ASSIGNED' THEN
          RAISE EXCEPTION 'Simulated audit storage failure' USING ERRCODE = 'P0001';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER trg_temp_fail_audit
        BEFORE INSERT ON public.audit_logs
        FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_audit_insert();
    `);

    await s.as(null, 'service_role');
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_2,
          R_ORG_ADMIN_A,
          U_OWNER_A,
        ]),
      'P0001'
    );

    await s.owner();
    await db.exec(`DROP TRIGGER trg_temp_fail_audit ON public.audit_logs;`);

    // Verify complete atomic rollback: U_MEMBER_2 still has R_EMP_A and zero outbox rows
    const om = await db.query<{ role_id: string }>(
      `SELECT role_id FROM public.organization_members WHERE organization_id = $1 AND user_id = $2`,
      [ORG_A, U_MEMBER_2]
    );
    expect(om.rows[0].role_id).toBe(R_EMP_A);

    const ur = await db.query<{ role_id: string }>(
      `SELECT role_id FROM public.user_roles WHERE organization_id = $1 AND user_id = $2`,
      [ORG_A, U_MEMBER_2]
    );
    expect(ur.rows[0].role_id).toBe(R_EMP_A);

    const outbox = await db.query(
      `SELECT count(*)::int AS cnt FROM public.auth_invalidation_outbox WHERE organization_id = $1 AND aggregate_id = $2`,
      [ORG_A, U_MEMBER_2]
    );
    expect((outbox.rows[0] as any).cnt).toBe(0);
  });

  it('WP2-REV-02: rejects promotion when actor profile is inactive or escalated to SuperAdmin', async () => {
    await s.owner();
    await db.exec(`UPDATE public.profiles SET is_active = false WHERE id = '${U_OWNER_A}';`);

    await s.as(null, 'service_role');
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_2,
          R_ORG_ADMIN_A,
          U_OWNER_A,
        ]),
      '42501'
    );

    await s.owner();
    await db.exec(`UPDATE public.profiles SET is_active = true, is_super_admin = true WHERE id = '${U_OWNER_A}';`);

    await s.as(null, 'service_role');
    await expectSqlError(
      () =>
        db.query(`SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, NULL)`, [
          ORG_A,
          U_MEMBER_2,
          R_ORG_ADMIN_A,
          U_OWNER_A,
        ]),
      '42501'
    );

    // Restore owner profile
    await s.owner();
    await db.exec(`UPDATE public.profiles SET is_active = true, is_super_admin = false WHERE id = '${U_OWNER_A}';`);
  });
});
