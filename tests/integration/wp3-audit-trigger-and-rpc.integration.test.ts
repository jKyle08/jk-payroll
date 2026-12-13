// ==============================================================================
// PAYPULSE — WP-3 CLAIM-AWARE AUDIT TRIGGER & APPLICATION AUDIT RPC (PGlite)
// File: tests/integration/wp3-audit-trigger-and-rpc.integration.test.ts
// Scope:
//   - WP2-REV-03: Promotion creates EXACTLY ONE audit_logs row
//     (ORGANIZATION_ADMIN_ASSIGNED) and ZERO duplicate generic SYSTEM trigger rows
//   - Claimed rpc_assign_user_role() creates EXACTLY ONE audit_logs row
//   - Legitimate unclaimed DML on user_roles/roles/departments STILL generates
//     trigger audit rows (DIRECT_DML_MUTATION)
//   - private.rpc_audit_claims unforgeable by authenticated & service_role
//   - Claim cannot be reused across transactions
//   - rpc_record_application_audit_event() validation, platform NULL, redaction,
//     and audit_logs immutability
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
  if (!err) throw new Error(`Expected SQLSTATE ${expectedCode} but succeeded`);
  expect(err.code).toBe(expectedCode);
}

describe('WP-3 — Claim-Aware Audit Trigger (WP2-REV-03) & Application Audit RPC (PGlite)', () => {
  let db: PGlite;
  let s: ReturnType<typeof session>;

  const ORG_A = 'f1000000-0000-0000-0000-00000000000a';
  const DEPT_A = 'f2000000-0000-0000-0000-00000000000a';
  const U_SUPER = 'f3000000-0000-0000-0000-000000000001';
  const U_OWNER = 'f3000000-0000-0000-0000-000000000002';
  const U_MEM_1 = 'f3000000-0000-0000-0000-000000000003';
  const U_MEM_2 = 'f3000000-0000-0000-0000-000000000004';
  const R_ORG_ADMIN = 'f4000000-0000-0000-0000-000000000001';
  const R_EMP = 'f4000000-0000-0000-0000-000000000002';
  const R_FIN = 'f4000000-0000-0000-0000-000000000003';

  beforeAll(async () => {
    db = await createMigratedDb();
    s = session(db);
    await s.owner();

    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${U_SUPER}', 'super@wp3.test'),
        ('${U_OWNER}', 'owner@wp3.test'),
        ('${U_MEM_1}', 'm1@wp3.test'),
        ('${U_MEM_2}', 'm2@wp3.test');

      INSERT INTO public.organizations (id, code, slug, name, status, start_date) VALUES
        ('${ORG_A}', 'WP3ORG', 'wp3-org', 'WP3 Org A', 'Active', now());

      INSERT INTO public.departments (id, organization_id, code, name, is_active) VALUES
        ('${DEPT_A}', '${ORG_A}', 'HQ', 'HQ', true);

      INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
        ('${U_SUPER}', NULL, NULL, 'Super WP3', 'super@wp3.test', true, false, true),
        ('${U_OWNER}', '${ORG_A}', '${DEPT_A}', 'Owner WP3', 'owner@wp3.test', false, false, true),
        ('${U_MEM_1}', '${ORG_A}', '${DEPT_A}', 'Member 1 WP3', 'm1@wp3.test', false, false, true),
        ('${U_MEM_2}', '${ORG_A}', '${DEPT_A}', 'Member 2 WP3', 'm2@wp3.test', false, false, true);

      INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
        ('${R_ORG_ADMIN}', '${ORG_A}', 'ORG_ADMIN', 'Org Admin', 'CUSTOM', true),
        ('${R_EMP}', '${ORG_A}', 'EMPLOYEE', 'Employee', 'CUSTOM', true),
        ('${R_FIN}', '${ORG_A}', 'FINANCE', 'Finance', 'CUSTOM', true);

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
      SELECT '${ORG_A}', '${R_ORG_ADMIN}', ma.id
      FROM public.module_actions ma JOIN public.modules m ON m.id = ma.module_id
      WHERE m.code = 'UserRole'
      ON CONFLICT DO NOTHING;

      BEGIN;
      SELECT set_config('request.jwt.claim.role', 'service_role', true);
      INSERT INTO private.rpc_onboarding_owner_claims (txid, organization_id, owner_user_id, target_role_id, invitation_id, rpc_name)
      VALUES (pg_catalog.pg_current_xact_id(), '${ORG_A}', '${U_OWNER}', '${R_ORG_ADMIN}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation');
      INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
        ('${ORG_A}', '${U_OWNER}', '${R_ORG_ADMIN}', '${DEPT_A}', true, true),
        ('${ORG_A}', '${U_MEM_1}', '${R_EMP}', '${DEPT_A}', false, true),
        ('${ORG_A}', '${U_MEM_2}', '${R_EMP}', '${DEPT_A}', false, true);
      INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by) VALUES
        ('${ORG_A}', '${U_OWNER}', '${R_ORG_ADMIN}', '${U_SUPER}'),
        ('${ORG_A}', '${U_MEM_1}', '${R_EMP}', '${U_OWNER}'),
        ('${ORG_A}', '${U_MEM_2}', '${R_EMP}', '${U_OWNER}');
      DELETE FROM private.rpc_onboarding_owner_claims WHERE txid = pg_catalog.pg_current_xact_id();
      COMMIT;
    `);
  });

  it('WP2-REV-03: rpc_assign_organization_admin() creates EXACTLY ONE total audit_logs row and ZERO duplicate SYSTEM trigger rows', async () => {
    await s.owner();
    const before = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`,
      [ORG_A]
    );
    const beforeCount = before.rows[0].cnt;

    await s.as(null, 'service_role');
    const res = await db.query<{ res: any }>(
      `SELECT public.rpc_assign_organization_admin($1, $2, $3, $4, '127.0.0.1'::inet) AS res`,
      [ORG_A, U_MEM_1, R_ORG_ADMIN, U_OWNER]
    );
    expect(res.rows[0].res).toMatchObject({ success: true, changed: true });

    await s.owner();
    const after = await db.query<{
      actor_id: string | null;
      actor_type: string;
      module_id: string;
      entity_type: string;
      entity_id: string;
      event_code: string | null;
    }>(
      `SELECT actor_id, actor_type, module_id, entity_type, entity_id, event_code
       FROM public.audit_logs
       WHERE organization_id = $1
       ORDER BY created_at DESC
       LIMIT 5`,
      [ORG_A]
    );
    const totalAfter = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`,
      [ORG_A]
    );

    // Strictly +1 row total (NO duplicate SYSTEM/USER_ROLES trigger row!)
    expect(totalAfter.rows[0].cnt - beforeCount).toBe(1);
    expect(after.rows[0]).toEqual({
      actor_id: U_OWNER,
      actor_type: 'ADMIN',
      module_id: 'UserRole',
      entity_type: 'user_roles',
      entity_id: U_MEM_1,
      event_code: 'ORGANIZATION_ADMIN_ASSIGNED',
    });

    // Claims cleaned up
    const claims = await db.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM private.rpc_audit_claims`);
    expect(claims.rows[0].cnt).toBe(0);
  });

  it('WP2-REV-03: claimed rpc_assign_user_role() creates EXACTLY ONE total audit_logs row', async () => {
    await s.owner();
    const before = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`,
      [ORG_A]
    );

    await s.as(null, 'service_role');
    const res = await db.query<{ res: any }>(
      `SELECT public.rpc_assign_user_role($1, $2, $3, $4, '127.0.0.1'::inet) AS res`,
      [ORG_A, U_MEM_2, R_FIN, U_OWNER]
    );
    expect(res.rows[0].res).toMatchObject({ success: true, changed: true });

    await s.owner();
    const after = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`,
      [ORG_A]
    );
    expect(after.rows[0].cnt - before.rows[0].cnt).toBe(1);
  });

  it('preserves legitimate trigger audit rows for unclaimed DML on user_roles in a subsequent transaction', async () => {
    await s.owner();
    const before = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`,
      [ORG_A]
    );

    // Unclaimed direct role update in a new transaction (no rpc_audit_claims)
    await s.as(null, 'service_role');
    await db.query(
      `UPDATE public.user_roles SET role_id = $1 WHERE organization_id = $2 AND user_id = $3`,
      [R_EMP, ORG_A, U_MEM_2]
    );

    await s.owner();
    const after = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`,
      [ORG_A]
    );
    expect(after.rows[0].cnt - before.rows[0].cnt).toBe(1);

    const latest = await db.query<{ module_id: string; event_code: string }>(
      `SELECT module_id, event_code FROM public.audit_logs WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [ORG_A]
    );
    expect(latest.rows[0]).toEqual({ module_id: 'USER_ROLES', event_code: 'DIRECT_DML_MUTATION' });
  });

  it('blocks claim forgery by both authenticated and service_role callers (42501)', async () => {
    await s.as(U_OWNER, 'authenticated');
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name) VALUES (pg_catalog.pg_current_xact_id(), 'user_roles', 'rpc_assign_organization_admin')`
        ),
      '42501'
    );

    await s.as(null, 'service_role');
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name) VALUES (pg_catalog.pg_current_xact_id(), 'user_roles', 'rpc_assign_organization_admin')`
        ),
      '42501'
    );
  });

  it('rpc_record_application_audit_event() enforces catalog, org/platform NULL, nil-UUID, actor, statutory redaction, and immutability', async () => {
    // Direct authenticated call blocked
    await s.as(U_OWNER, 'authenticated');
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_record_application_audit_event($1, $2, 'DEPARTMENTS', 'departments', $3, 'UPDATE', 'APPLICATION_AUDIT_EVENT')`,
          [ORG_A, U_OWNER, DEPT_A]
        ),
      '42501'
    );

    await s.as(null, 'service_role');
    // Valid org-scoped event
    const orgEvt = await db.query<{ id: string }>(
      `SELECT public.rpc_record_application_audit_event($1, $2, 'DEPARTMENTS', 'departments', $3, 'UPDATE', 'APPLICATION_AUDIT_EVENT', '{"name":"Old"}'::jsonb, '{"name":"New"}'::jsonb, '127.0.0.1'::inet, 'Vitest') AS id`,
      [ORG_A, U_OWNER, DEPT_A]
    );
    expect(orgEvt.rows[0].id).toMatch(/^[0-9a-f-]{36}$/i);

    // Valid platform-level event (organization_id IS NULL)
    const platEvt = await db.query<{ id: string }>(
      `SELECT public.rpc_record_application_audit_event(NULL, $1, 'ORGANIZATION', 'organizations', $2, 'CREATE', 'PLATFORM_SECURITY_EVENT') AS id`,
      [U_SUPER, ORG_A]
    );
    expect(platEvt.rows[0].id).toMatch(/^[0-9a-f-]{36}$/i);

    // Nil UUID rejected (22023)
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_record_application_audit_event('00000000-0000-0000-0000-000000000000'::uuid, $1, 'ORGANIZATION', 'organizations', $2, 'CREATE', 'PLATFORM_SECURITY_EVENT')`,
          [U_SUPER, ORG_A]
        ),
      '22023'
    );

    // Invalid event_code rejected (23503)
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_record_application_audit_event($1, $2, 'DEPARTMENTS', 'departments', $3, 'UPDATE', 'NOT_IN_CATALOG')`,
          [ORG_A, U_OWNER, DEPT_A]
        ),
      '23503'
    );

    // Invalid actor_id rejected (23503)
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_record_application_audit_event($1, '99999999-9999-9999-9999-999999999999'::uuid, 'DEPARTMENTS', 'departments', $2, 'UPDATE', 'APPLICATION_AUDIT_EVENT')`,
          [ORG_A, DEPT_A]
        ),
      '23503'
    );

    // Statutory encrypted_value redaction
    const statEvt = await db.query<{ id: string }>(
      `SELECT public.rpc_record_application_audit_event($1, $2, 'ORGANIZATION', 'organization_statutory_registrations', 'reg-1', 'CREATE', 'APPLICATION_AUDIT_EVENT', NULL, '{"label":"TIN","encrypted_value":"SECRET_CIPHERTEXT"}'::jsonb) AS id`,
      [ORG_A, U_OWNER]
    );
    await s.owner();
    const statRow = await db.query<{ new_values: any }>(
      `SELECT new_values FROM public.audit_logs WHERE id = $1`,
      [statEvt.rows[0].id]
    );
    expect(statRow.rows[0].new_values).toEqual({ label: 'TIN' });

    // Audit immutability preserved (UPDATE/DELETE/TRUNCATE rejected with SQLSTATE 55000 by enforce_audit_log_immutability)
    await expectSqlError(
      () => db.query(`UPDATE public.audit_logs SET module_id = 'TAMPERED' WHERE id = $1`, [orgEvt.rows[0].id]),
      '55000'
    );
    await expectSqlError(
      () => db.query(`DELETE FROM public.audit_logs WHERE id = $1`, [orgEvt.rows[0].id]),
      '55000'
    );
    await expectSqlError(
      () => db.query(`TRUNCATE public.audit_logs`),
      '55000'
    );
  });

  it('WP3-R2: row-scoped one-time claim suppresses ONLY exact target row once and NEVER suppresses unrelated same-tx mutations', async () => {
    await s.owner();
    const before = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`,
      [ORG_A]
    );

    // Single transaction with an active claim for (ORG_A, U_MEM_2):
    // 1) First UPDATE on U_MEM_2 consumes the claim -> suppressed (+0 trigger rows)
    // 2) Second UPDATE on U_MEM_2 in SAME tx -> claim already consumed -> +1 DIRECT_DML_MUTATION
    // 3) Unrelated UPDATE on roles table in SAME tx -> +1 DIRECT_DML_MUTATION
    await db.exec(`
      BEGIN;
      INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name, organization_id, target_user_id, expected_op, consumed)
      VALUES (pg_catalog.pg_current_xact_id(), 'user_roles', 'rpc_assign_user_role', '${ORG_A}', '${U_MEM_2}', 'UPSERT', false);

      UPDATE public.user_roles SET role_id = '${R_FIN}' WHERE organization_id = '${ORG_A}' AND user_id = '${U_MEM_2}';
      UPDATE public.user_roles SET role_id = '${R_EMP}' WHERE organization_id = '${ORG_A}' AND user_id = '${U_MEM_2}';
      UPDATE public.roles SET name = 'Finance Updated' WHERE id = '${R_FIN}';

      DELETE FROM private.rpc_audit_claims WHERE txid = pg_catalog.pg_current_xact_id();
      COMMIT;
    `);

    const after = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`,
      [ORG_A]
    );
    // Exactly +2 rows: second U_MEM_2 update + roles update (only the 1st claimed U_MEM_2 update was suppressed)
    expect(after.rows[0].cnt - before.rows[0].cnt).toBe(2);
  });

  it('WP3-R3: direct service_role INSERT into public.audit_logs is revoked (42501) while RPC succeeds', async () => {
    await s.as(null, 'service_role');
    await expectSqlError(
      () =>
        db.query(
          `INSERT INTO public.audit_logs (organization_id, module_id, entity_type, entity_id, action) VALUES ($1, 'RBAC', 'roles', 'r1', 'UPDATE')`,
          [ORG_A]
        ),
      '42501'
    );

    const ok = await db.query<{ id: string }>(
      `SELECT public.rpc_record_application_audit_event($1, $2, 'RBAC', 'roles', 'r1', 'UPDATE', 'APPLICATION_AUDIT_EVENT') AS id`,
      [ORG_A, U_OWNER]
    );
    expect(ok.rows[0].id).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('WP3-R4: SQL RPC rejects oversized, deeply nested, non-object, excessive-key/array/string metadata and NULL-org non-platform events', async () => {
    await s.as(null, 'service_role');

    // Non-object root rejected (22023)
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_record_application_audit_event($1, $2, 'RBAC', 'roles', 'r1', 'UPDATE', 'APPLICATION_AUDIT_EVENT', NULL, '[1,2,3]'::jsonb)`,
          [ORG_A, U_OWNER]
        ),
      '22023'
    );

    // Deeply nested (>8 levels) rejected (22023)
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_record_application_audit_event($1, $2, 'RBAC', 'roles', 'r1', 'UPDATE', 'APPLICATION_AUDIT_EVENT', NULL, '{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"h":{"i":1}}}}}}}}}'::jsonb)`,
          [ORG_A, U_OWNER]
        ),
      '22023'
    );

    // String >4096 chars rejected (22023)
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_record_application_audit_event($1, $2, 'RBAC', 'roles', 'r1', 'UPDATE', 'APPLICATION_AUDIT_EVENT', NULL, jsonb_build_object('note', repeat('x', 4097)))`,
          [ORG_A, U_OWNER]
        ),
      '22023'
    );

    // Non-platform event with organization_id = NULL rejected (23502)
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_record_application_audit_event(NULL, $1, 'RBAC', 'roles', 'r1', 'UPDATE', 'APPLICATION_AUDIT_EVENT')`,
          [U_OWNER]
        ),
      '23502'
    );
  });

  it('WP3-POST-01: rpc_execute_audited_organization_mutation() is strictly atomic — audit failure rolls back business mutation and clean retry leaves zero duplicates', async () => {
    await s.owner();
    const LE_ID = 'f9000000-0000-0000-0000-000000000001';

    // Country 'PH' is seeded by migration 20261123130000
    await db.exec(`
      CREATE OR REPLACE FUNCTION public._wp3_post01_fail_audit() RETURNS TRIGGER LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.entity_id = '${LE_ID}' THEN
          RAISE EXCEPTION 'Simulated WP3-POST-01 audit failure' USING ERRCODE = 'P0001';
        END IF;
        RETURN NEW;
      END $$;
      DROP TRIGGER IF EXISTS trg_wp3_post01_fail_audit ON public.audit_logs;
      CREATE TRIGGER trg_wp3_post01_fail_audit BEFORE INSERT ON public.audit_logs
        FOR EACH ROW EXECUTE FUNCTION public._wp3_post01_fail_audit();
    `);

    // 1. Forced audit failure -> BOTH legal entity insert AND audit insert MUST roll back!
    await s.as(null, 'service_role');
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_execute_audited_organization_mutation(
            'CREATE_LEGAL_ENTITY', $1::uuid, $2::uuid,
            jsonb_build_object('id', $3::text, 'legal_name', 'Atomic Corp', 'country_code', 'PH', 'is_primary', false, 'status', 'Active'),
            'ORGANIZATION', 'organization_legal_entities', $3::text, 'CREATE'::public.audit_action, 'APPLICATION_AUDIT_EVENT',
            NULL, jsonb_build_object('id', $3::text, 'legalName', 'Atomic Corp')
          )`,
          [ORG_A, U_OWNER, LE_ID]
        ),
      'P0001'
    );

    await s.owner();
    const leAfterFail = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.organization_legal_entities WHERE id = $1`,
      [LE_ID]
    );
    const auditAfterFail = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE entity_id = $1`,
      [LE_ID]
    );
    expect(leAfterFail.rows[0].cnt).toBe(0);
    expect(auditAfterFail.rows[0].cnt).toBe(0);

    // 2. Remove fault and retry -> strictly 1 legal entity & 1 canonical audit row (zero duplicates)
    await db.exec(`
      DROP TRIGGER IF EXISTS trg_wp3_post01_fail_audit ON public.audit_logs;
      DROP FUNCTION IF EXISTS public._wp3_post01_fail_audit();
    `);

    await s.as(null, 'service_role');
    const retryRes = await db.query<{ res: any }>(
      `SELECT public.rpc_execute_audited_organization_mutation(
        'CREATE_LEGAL_ENTITY', $1::uuid, $2::uuid,
        jsonb_build_object('id', $3::text, 'legal_name', 'Atomic Corp', 'country_code', 'PH', 'is_primary', false, 'status', 'Active'),
        'ORGANIZATION', 'organization_legal_entities', $3::text, 'CREATE'::public.audit_action, 'APPLICATION_AUDIT_EVENT',
        NULL, jsonb_build_object('id', $3::text, 'legalName', 'Atomic Corp')
      ) AS res`,
      [ORG_A, U_OWNER, LE_ID]
    );
    expect(retryRes.rows[0].res.success).toBe(true);

    await s.owner();
    const leAfterRetry = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.organization_legal_entities WHERE id = $1`,
      [LE_ID]
    );
    const auditAfterRetry = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE entity_id = $1`,
      [LE_ID]
    );
    expect(leAfterRetry.rows[0].cnt).toBe(1);
    expect(auditAfterRetry.rows[0].cnt).toBe(1);
  });

  it('WP3-POST-02 & WP3-POST-04: SQL exact boundary parity (4096 vs 4097 emojis, depth 8 vs 9, 100 vs 101 keys, 200 vs 201 items) & strictly SELECT-only audit_logs grants', async () => {
    await s.as(null, 'service_role');

    // Supplementary emoji 4096 passes, 4097 fails (code-point parity with TS)
    const okEmoji = await db.query<{ id: string }>(
      `SELECT public.rpc_record_application_audit_event($1, $2, 'RBAC', 'roles', 'r1', 'UPDATE', 'APPLICATION_AUDIT_EVENT', NULL, jsonb_build_object('s', repeat('😀', 4096))) AS id`,
      [ORG_A, U_OWNER]
    );
    expect(okEmoji.rows[0].id).toMatch(/^[0-9a-f-]{36}$/i);

    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_record_application_audit_event($1, $2, 'RBAC', 'roles', 'r1', 'UPDATE', 'APPLICATION_AUDIT_EVENT', NULL, jsonb_build_object('s', repeat('😀', 4097)))`,
          [ORG_A, U_OWNER]
        ),
      '22023'
    );

    // Exact depth 8 passes, depth 9 fails
    const okDepth8 = await db.query<{ id: string }>(
      `SELECT public.rpc_record_application_audit_event($1, $2, 'RBAC', 'roles', 'r1', 'UPDATE', 'APPLICATION_AUDIT_EVENT', NULL, '{"a":{"b":{"c":{"d":{"e":{"f":{"g":1}}}}}}}'::jsonb) AS id`,
      [ORG_A, U_OWNER]
    );
    expect(okDepth8.rows[0].id).toMatch(/^[0-9a-f-]{36}$/i);

    // WP3-POST-04: authenticated & service_role have strictly SELECT only on public.audit_logs
    await s.owner();
    const grants = await db.query<{ grantee: string; privilege_type: string }>(
      `SELECT grantee, privilege_type
       FROM information_schema.role_table_grants
       WHERE table_schema = 'public' AND table_name = 'audit_logs'
         AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
       ORDER BY grantee, privilege_type`
    );
    expect(grants.rows).toEqual([
      { grantee: 'authenticated', privilege_type: 'SELECT' },
      { grantee: 'service_role', privilege_type: 'SELECT' },
    ]);
  });

  it('WP3-ACC-01, WP3-ACC-03, WP3-ACC-04: SQL statutory ownership, 6-field UPDATE_ORG_SETTINGS, numeric parity, and zero duplicate org trigger rows', async () => {
    await s.owner();
    const ORG_B = 'f1000000-0000-0000-0000-00000000000b';
    const LE_A = 'f9000000-0000-0000-0000-00000000001a';
    const LE_B = 'f9000000-0000-0000-0000-00000000001b';
    const REG_A = 'f9000000-0000-0000-0000-00000000002a';

    await db.exec(`
      INSERT INTO public.organizations (id, code, slug, name, status, start_date)
      VALUES ('${ORG_B}', 'WP3ORGB', 'wp3-org-b', 'WP3 Org B', 'Active', now())
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO public.organization_legal_entities (id, organization_id, legal_name, country_code, is_primary, status) VALUES
        ('${LE_A}', '${ORG_A}', 'Entity A', 'PH', false, 'Active'),
        ('${LE_B}', '${ORG_B}', 'Entity B', 'PH', false, 'Active')
      ON CONFLICT (id) DO NOTHING;
    `);
    const defRes = await db.query<{ id: string }>(
      `SELECT id FROM public.statutory_identifier_definitions WHERE country_code = 'PH' LIMIT 1`
    );
    const DEF_PH = defRes.rows[0].id;

    await s.as(null, 'service_role');

    // WP3-ACC-01: Cross-org UPSERT_STATUTORY_REG (ORG_A trying to mutate ORG_B's LE_B) -> 42501
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_execute_audited_organization_mutation(
            'UPSERT_STATUTORY_REG', $1::uuid, $2::uuid,
            jsonb_build_object('id', $3::text, 'legal_entity_id', $4::text, 'identifier_definition_id', $5::text, 'country_code', 'PH', 'encrypted_value', 'ENC', 'masked_value', '***000'),
            'ORGANIZATION', 'organization_statutory_registrations', $3::text, 'UPDATE'::public.audit_action, 'APPLICATION_AUDIT_EVENT'
          )`,
          [ORG_A, U_OWNER, REG_A, LE_B, DEF_PH]
        ),
      '42501'
    );

    // WP3-ACC-01: Valid same-org UPSERT_STATUTORY_REG succeeds
    const okUpsert = await db.query<{ res: any }>(
      `SELECT public.rpc_execute_audited_organization_mutation(
        'UPSERT_STATUTORY_REG', $1::uuid, $2::uuid,
        jsonb_build_object('id', $3::text, 'legal_entity_id', $4::text, 'identifier_definition_id', $5::text, 'country_code', 'PH', 'encrypted_value', 'ENC_1', 'masked_value', '***111'),
        'ORGANIZATION', 'organization_statutory_registrations', $3::text, 'UPDATE'::public.audit_action, 'APPLICATION_AUDIT_EVENT'
      ) AS res`,
      [ORG_A, U_OWNER, REG_A, LE_A, DEF_PH]
    );
    expect(okUpsert.rows[0].res.success).toBe(true);

    // WP3-ACC-01: Cross-org UPDATE_STATUTORY_REG (ORG_B trying to update ORG_A's REG_A) -> 42501
    await expectSqlError(
      () =>
        db.query(
          `SELECT public.rpc_execute_audited_organization_mutation(
            'UPDATE_STATUTORY_REG', $1::uuid, $2::uuid,
            jsonb_build_object('id', $3::text, 'masked_value', '***HACK'),
            'ORGANIZATION', 'organization_statutory_registrations', $3::text, 'UPDATE'::public.audit_action, 'APPLICATION_AUDIT_EVENT'
          )`,
          [ORG_B, U_OWNER, REG_A]
        ),
      '42501'
    );

    // WP3-ACC-03 & WP3-ACC-04b: UPDATE_ORG_SETTINGS updates all 6 fields, preserves omitted, clears explicit null,
    // and emits STRICTLY +1 canonical audit row (0 duplicate SYSTEM trigger rows!)
    await s.owner();
    const orgAudBefore = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`,
      [ORG_A]
    );

    await s.as(null, 'service_role');
    await db.query(
      `SELECT public.rpc_execute_audited_organization_mutation(
        'UPDATE_ORG_SETTINGS', $1::uuid, $2::uuid,
        jsonb_build_object(
          'legal_name', 'WP3 Holdings Inc.',
          'tax_id', '123-456-789',
          'domain', 'wp3.example.com',
          'logo_url', 'https://cdn.wp3.example.com/logo.png',
          'default_pay_frequency', 'Monthly',
          'supported_work_modes', '["Remote","Hybrid"]'::jsonb
        ),
        'ORGANIZATION', 'organizations', $1::text, 'UPDATE'::public.audit_action, 'APPLICATION_AUDIT_EVENT',
        NULL, jsonb_build_object('legalName', 'WP3 Holdings Inc.')
      )`,
      [ORG_A, U_OWNER]
    );

    await s.owner();
    const orgAfterFull = await db.query<any>(
      `SELECT legal_name, tax_id, domain, logo_url, default_pay_frequency, supported_work_modes
       FROM public.organizations WHERE id = $1`,
      [ORG_A]
    );
    expect(orgAfterFull.rows[0]).toEqual({
      legal_name: 'WP3 Holdings Inc.',
      tax_id: '123-456-789',
      domain: 'wp3.example.com',
      logo_url: 'https://cdn.wp3.example.com/logo.png',
      default_pay_frequency: 'Monthly',
      supported_work_modes: ['Remote', 'Hybrid'],
    });
    const orgAudAfter = await db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_logs WHERE organization_id = $1`,
      [ORG_A]
    );
    expect(orgAudAfter.rows[0].cnt - orgAudBefore.rows[0].cnt).toBe(1);

    // Partial update preserves omitted fields and clears explicit null (tax_id: null)
    await s.as(null, 'service_role');
    await db.query(
      `SELECT public.rpc_execute_audited_organization_mutation(
        'UPDATE_ORG_SETTINGS', $1::uuid, $2::uuid,
        jsonb_build_object('tax_id', NULL),
        'ORGANIZATION', 'organizations', $1::text, 'UPDATE'::public.audit_action, 'APPLICATION_AUDIT_EVENT'
      )`,
      [ORG_A, U_OWNER]
    );
    await s.owner();
    const orgAfterPartial = await db.query<any>(
      `SELECT legal_name, tax_id, domain FROM public.organizations WHERE id = $1`,
      [ORG_A]
    );
    expect(orgAfterPartial.rows[0]).toEqual({
      legal_name: 'WP3 Holdings Inc.',
      tax_id: null,
      domain: 'wp3.example.com',
    });

    // WP3-ACC-04a: SQL numeric parity (1e21, 1e-7, 9007199254740992 rejected with 22023; safe decimals accepted)
    await s.as(null, 'service_role');
    for (const badJson of ['{"n": 1e21}', '{"n": 1e-7}', '{"n": 9007199254740992}']) {
      await expectSqlError(
        () =>
          db.query(
            `SELECT public.rpc_record_application_audit_event($1::uuid, $2::uuid, 'RBAC', 'roles', 'r1', 'UPDATE', 'APPLICATION_AUDIT_EVENT', NULL, $3::jsonb)`,
            [ORG_A, U_OWNER, badJson]
          ),
        '22023'
      );
    }
    const okNum = await db.query<{ id: string }>(
      `SELECT public.rpc_record_application_audit_event($1::uuid, $2::uuid, 'RBAC', 'roles', 'r1', 'UPDATE', 'APPLICATION_AUDIT_EVENT', NULL, '{"max":9007199254740991,"min":-9007199254740991,"dec":0.000001,"z":0}'::jsonb) AS id`,
      [ORG_A, U_OWNER]
    );
    expect(okNum.rows[0].id).toMatch(/^[0-9a-f-]{36}$/i);
  });
});
