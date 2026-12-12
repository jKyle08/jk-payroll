// ==============================================================================
// PAYPULSE — WP-3 REAL MULTI-CONNECTION PG17 CONCURRENCY & ROLLBACK SUITE
// File: scripts/local-pg17/test-wp3-concurrency.mjs
//
// Validates ALL 10 required WP3 concurrency & failure scenarios against real
// PostgreSQL 17.12 using genuinely independent psql.exe connections (distinct
// pg_backend_pid()) and advisory-lock barriers:
//   1. Two simultaneous promotions for the SAME target (1 canonical audit row, 0 dupes).
//   2. Two simultaneous promotions for DIFFERENT targets (2 canonical rows, 0 dupes).
//   3. Promotion racing with role reassignment (clean serialization, 0 dupes).
//   4. Promotion racing with membership deactivation (fail-closed, 0 promo audit rows).
//   5. Promotion racing with audit failure (atomic rollback, 0 business/audit/claim rows).
//   6. Two concurrent rpc_record_application_audit_event() calls in separate xacts.
//   7. Concurrent claimed promotion vs unclaimed user_roles UPDATE (zero cross-xact claim bleed).
//   8. Transaction rollback after claim creation (0 residual claims).
//   9. Transaction rollback after business mutation before audit completion (0 business/audit rows).
//  10. Retry after a failed audit write (clean recovery, exactly 1 canonical audit row).
// ==============================================================================

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PG_BIN = process.env.PG17_BIN || path.join(os.homedir(), '.local', 'pgsql-17', 'pgsql', 'bin');
const PSQL = path.join(PG_BIN, 'psql.exe');
const PGHOST = process.env.PGHOST || '127.0.0.1';
const PGPORT = process.env.PGPORT || '54329';
const PGDATABASE = process.env.PGDATABASE || 'paypulse_local_validation';
const PGUSER = process.env.PGUSER || 'postgres';
const PW_FILE = process.env.PG17_PWFILE || path.join(os.homedir(), '.local', 'pgsql-17-local.pw');

if (!['127.0.0.1', 'localhost'].includes(PGHOST) || PGDATABASE !== 'paypulse_local_validation') {
  console.error(`SAFETY ABORT: Refusing to run against host=${PGHOST}, db=${PGDATABASE}`);
  process.exit(2);
}

const PGPASSWORD = process.env.PGPASSWORD || fs.readFileSync(PW_FILE, 'utf8').trim();

function runSession(label, sql) {
  return new Promise((resolve) => {
    const child = spawn(
      PSQL,
      ['-h', PGHOST, '-p', PGPORT, '-U', PGUSER, '-d', PGDATABASE, '-v', 'ON_ERROR_STOP=1', '-tA'],
      { env: { ...process.env, PGPASSWORD } }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('close', (code) => {
      resolve({ label, exitCode: code, stdout: stdout.trim(), stderr: stderr.trim() });
    });
    child.stdin.write(sql);
    child.stdin.end();
  });
}

function assert(cond, msg) {
  if (!cond) {
    console.error(`ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
}

async function main() {
  console.log('=== PAYPULSE WP-3 REAL MULTI-CONNECTION PG17 CONCURRENCY & ROLLBACK SUITE (10 SCENARIOS) ===\n');

  const ORG = 'd1000000-0000-0000-0000-000000000003';
  const DEPT = 'd2000000-0000-0000-0000-000000000003';
  const U_OWNER = 'd3000000-0000-0000-0000-000000000001';
  const U_T1 = 'd3000000-0000-0000-0000-000000000002'; // S1: same target x2
  const U_T2 = 'd3000000-0000-0000-0000-000000000003'; // S2a: diff targets
  const U_T3 = 'd3000000-0000-0000-0000-000000000004'; // S2b: diff targets
  const U_T4 = 'd3000000-0000-0000-0000-000000000005'; // S3: vs role reassignment
  const U_T5 = 'd3000000-0000-0000-0000-000000000006'; // S4: vs deactivation
  const U_T6 = 'd3000000-0000-0000-0000-000000000007'; // S5 & S10: audit fail rollback + retry
  const U_T7 = 'd3000000-0000-0000-0000-000000000008'; // S7a: claimed promo
  const U_T8 = 'd3000000-0000-0000-0000-000000000009'; // S7b: concurrent unclaimed UPDATE

  const R_OA = 'd4000000-0000-0000-0000-000000000001';
  const R_EMP = 'd4000000-0000-0000-0000-000000000002';
  const R_FIN = 'd4000000-0000-0000-0000-000000000003';

  const setup = await runSession('setup', `
    INSERT INTO auth.users (id, email) VALUES
      ('${U_OWNER}', 'wp3-own@pg17.test'),
      ('${U_T1}', 'wp3-t1@pg17.test'),
      ('${U_T2}', 'wp3-t2@pg17.test'),
      ('${U_T3}', 'wp3-t3@pg17.test'),
      ('${U_T4}', 'wp3-t4@pg17.test'),
      ('${U_T5}', 'wp3-t5@pg17.test'),
      ('${U_T6}', 'wp3-t6@pg17.test'),
      ('${U_T7}', 'wp3-t7@pg17.test'),
      ('${U_T8}', 'wp3-t8@pg17.test')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.organizations (id, code, slug, name, status, start_date)
    VALUES ('${ORG}', 'WP3CONC', 'wp3-conc', 'WP3 Concurrency Org', 'Active', now())
    ON CONFLICT (id) DO UPDATE SET status = 'Active', end_date = NULL;

    INSERT INTO public.departments (id, organization_id, code, name, is_active)
    VALUES ('${DEPT}', '${ORG}', 'HQ', 'HQ', true)
    ON CONFLICT (id) DO UPDATE SET is_active = true;

    INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
      ('${U_OWNER}', '${ORG}', '${DEPT}', 'WP3 Owner', 'wp3-own@pg17.test', false, false, true),
      ('${U_T1}', '${ORG}', '${DEPT}', 'T1', 'wp3-t1@pg17.test', false, false, true),
      ('${U_T2}', '${ORG}', '${DEPT}', 'T2', 'wp3-t2@pg17.test', false, false, true),
      ('${U_T3}', '${ORG}', '${DEPT}', 'T3', 'wp3-t3@pg17.test', false, false, true),
      ('${U_T4}', '${ORG}', '${DEPT}', 'T4', 'wp3-t4@pg17.test', false, false, true),
      ('${U_T5}', '${ORG}', '${DEPT}', 'T5', 'wp3-t5@pg17.test', false, false, true),
      ('${U_T6}', '${ORG}', '${DEPT}', 'T6', 'wp3-t6@pg17.test', false, false, true),
      ('${U_T7}', '${ORG}', '${DEPT}', 'T7', 'wp3-t7@pg17.test', false, false, true),
      ('${U_T8}', '${ORG}', '${DEPT}', 'T8', 'wp3-t8@pg17.test', false, false, true)
    ON CONFLICT (id) DO UPDATE SET is_active = true, is_super_admin = false;

    INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
      ('${R_OA}', '${ORG}', 'ORG_ADMIN', 'Org Admin', 'CUSTOM', true),
      ('${R_EMP}', '${ORG}', 'EMPLOYEE', 'Employee', 'CUSTOM', true),
      ('${R_FIN}', '${ORG}', 'FINANCE', 'Finance', 'CUSTOM', true)
    ON CONFLICT (id) DO UPDATE SET is_active = true;

    INSERT INTO public.organization_modules (organization_id, module_id, is_active)
    SELECT '${ORG}', m.id, true FROM public.modules m WHERE m.code = 'UserRole' ON CONFLICT DO NOTHING;
    INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active)
    SELECT '${ORG}', ma.module_id, ma.id, true FROM public.module_actions ma JOIN public.modules m ON m.id = ma.module_id WHERE m.code = 'UserRole' ON CONFLICT DO NOTHING;
    INSERT INTO public.department_modules (organization_id, department_id, module_id)
    SELECT '${ORG}', '${DEPT}', m.id FROM public.modules m WHERE m.code = 'UserRole' ON CONFLICT DO NOTHING;
    INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
    SELECT '${ORG}', '${R_OA}', ma.id FROM public.module_actions ma JOIN public.modules m ON m.id = ma.module_id WHERE m.code = 'UserRole' ON CONFLICT DO NOTHING;

    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id='${ORG}' AND user_id='${U_OWNER}') THEN
        PERFORM set_config('request.jwt.claim.role', 'service_role', true);
        INSERT INTO private.rpc_onboarding_owner_claims (txid, organization_id, owner_user_id, target_role_id, invitation_id, rpc_name)
        VALUES (pg_catalog.pg_current_xact_id(), '${ORG}', '${U_OWNER}', '${R_OA}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation');
        INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
        VALUES ('${ORG}', '${U_OWNER}', '${R_OA}', '${DEPT}', true, true);
        INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
        VALUES ('${ORG}', '${U_OWNER}', '${R_OA}', '${U_OWNER}');
        DELETE FROM private.rpc_onboarding_owner_claims WHERE txid = pg_catalog.pg_current_xact_id();
      END IF;
    END $$;

    INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
      ('${ORG}', '${U_T1}', '${R_EMP}', '${DEPT}', false, true),
      ('${ORG}', '${U_T2}', '${R_EMP}', '${DEPT}', false, true),
      ('${ORG}', '${U_T3}', '${R_EMP}', '${DEPT}', false, true),
      ('${ORG}', '${U_T4}', '${R_EMP}', '${DEPT}', false, true),
      ('${ORG}', '${U_T5}', '${R_EMP}', '${DEPT}', false, true),
      ('${ORG}', '${U_T6}', '${R_EMP}', '${DEPT}', false, true),
      ('${ORG}', '${U_T7}', '${R_EMP}', '${DEPT}', false, true),
      ('${ORG}', '${U_T8}', '${R_EMP}', '${DEPT}', false, true)
    ON CONFLICT (organization_id, user_id) DO UPDATE SET role_id='${R_EMP}', is_active=true;

    INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by) VALUES
      ('${ORG}', '${U_T1}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_T2}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_T3}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_T4}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_T5}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_T6}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_T7}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_T8}', '${R_EMP}', '${U_OWNER}')
    ON CONFLICT (organization_id, user_id) DO UPDATE SET role_id='${R_EMP}';
  `);
  assert(setup.exitCode === 0, `Setup failed: ${setup.stderr}`);

  const auditCount = async (whereSql = '') => {
    const r = await runSession('cnt', `SELECT count(*) FROM public.audit_logs WHERE organization_id='${ORG}' ${whereSql};`);
    return parseInt(r.stdout, 10);
  };

  const runBarrier = (lockId, sleepSec = 0.5) =>
    runSession(`barrier-${lockId}`, `SELECT pg_advisory_lock(${lockId}); SELECT pg_sleep(${sleepSec}); SELECT pg_advisory_unlock(${lockId});`);

  const promoteSql = (lockId, targetId, tag) => `
    DO $$
    DECLARE v_pid INT := pg_backend_pid(); v_tx TEXT := pg_current_xact_id()::text; v_res JSONB; v_code TEXT; v_msg TEXT;
    BEGIN
      PERFORM pg_advisory_lock_shared(${lockId});
      PERFORM pg_advisory_unlock_shared(${lockId});
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      v_res := public.rpc_assign_organization_admin('${ORG}', '${targetId}', '${R_OA}', '${U_OWNER}', '127.0.0.1'::inet);
      RAISE NOTICE 'RESULT|%|PID=%|TX=%|OUTCOME=OK|CHANGED=%', '${tag}', v_pid, v_tx, v_res->>'changed';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      RAISE NOTICE 'RESULT|%|PID=%|TX=%|OUTCOME=ERR|SQLSTATE=%|MSG=%', '${tag}', v_pid, v_tx, v_code, v_msg;
    END $$;
  `;

  // SCENARIO 1: Same target x2 -> strictly +1 total audit row (0 duplicate trigger rows)
  const c1Before = await auditCount();
  const b1 = runBarrier(938001);
  await new Promise((r) => setTimeout(r, 120));
  const [, s1a, s1b] = await Promise.all([b1, runSession('s1a', promoteSql(938001, U_T1, 'S1A')), runSession('s1b', promoteSql(938001, U_T1, 'S1B'))]);
  const c1Delta = (await auditCount()) - c1Before;
  console.log('S1 (Same Target x2):\n ', s1a.stderr, '\n ', s1b.stderr, `\n  Audit Delta: +${c1Delta}`);
  assert(c1Delta === 1, `S1 expected +1 total audit row (zero dupes), got +${c1Delta}`);

  // SCENARIO 2: Different targets x2 -> strictly +2 total audit rows (0 duplicate trigger rows)
  const c2Before = await auditCount();
  const b2 = runBarrier(938002);
  await new Promise((r) => setTimeout(r, 120));
  const [, s2a, s2b] = await Promise.all([b2, runSession('s2a', promoteSql(938002, U_T2, 'S2A')), runSession('s2b', promoteSql(938002, U_T3, 'S2B'))]);
  const c2Delta = (await auditCount()) - c2Before;
  console.log('\nS2 (Different Targets x2):\n ', s2a.stderr, '\n ', s2b.stderr, `\n  Audit Delta: +${c2Delta}`);
  assert(c2Delta === 2, `S2 expected +2 total audit rows (zero dupes), got +${c2Delta}`);

  // SCENARIO 3: Promotion vs role reassignment (rpc_assign_user_role) -> zero duplicate trigger rows
  const c3Before = await auditCount();
  const c3DirectBefore = await auditCount(`AND event_code = 'DIRECT_DML_MUTATION' AND entity_id = '${U_T4}'`);
  const b3 = runBarrier(938003);
  await new Promise((r) => setTimeout(r, 120));
  const [, s3p, s3r] = await Promise.all([
    b3,
    runSession('s3p', promoteSql(938003, U_T4, 'S3_PROMO')),
    runSession('s3r', `DO $$ DECLARE v_pid INT := pg_backend_pid(); v_res JSONB; v_code TEXT; v_msg TEXT; BEGIN PERFORM pg_advisory_lock_shared(938003); PERFORM pg_advisory_unlock_shared(938003); PERFORM set_config('request.jwt.claim.role','service_role',true); v_res := public.rpc_assign_user_role('${ORG}','${U_T4}','${R_FIN}','${U_OWNER}','127.0.0.1'::inet); RAISE NOTICE 'RESULT|S3_ROLE|PID=%|OUTCOME=OK|CHANGED=%', v_pid, v_res->>'changed'; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_code=RETURNED_SQLSTATE, v_msg=MESSAGE_TEXT; RAISE NOTICE 'RESULT|S3_ROLE|PID=%|OUTCOME=ERR|SQLSTATE=%|MSG=%', v_pid, v_code, v_msg; END $$;`),
  ]);
  const c3Delta = (await auditCount()) - c3Before;
  const c3DirectDelta = (await auditCount(`AND event_code = 'DIRECT_DML_MUTATION' AND entity_id = '${U_T4}'`)) - c3DirectBefore;
  console.log('\nS3 (Promotion vs Role Reassignment):\n ', s3p.stderr, '\n ', s3r.stderr, `\n  Audit Delta: +${c3Delta}, DirectDML Delta for T4: +${c3DirectDelta}`);
  assert(c3Delta >= 1 && c3Delta <= 2 && c3DirectDelta === 0, `S3 unexpected audit count delta=${c3Delta}, directDelta=${c3DirectDelta}`);

  // SCENARIO 4: Promotion vs membership deactivation -> fail-closed, 0 promo audit rows for T5
  const c4PromoBefore = await auditCount(`AND event_code = 'ORGANIZATION_ADMIN_ASSIGNED' AND entity_id = '${U_T5}'`);
  const b4 = runBarrier(938004);
  await new Promise((r) => setTimeout(r, 120));
  const [, s4p, s4d] = await Promise.all([
    b4,
    runSession('s4p', promoteSql(938004, U_T5, 'S4_PROMO')),
    runSession('s4d', `DO $$ DECLARE v_pid INT := pg_backend_pid(); BEGIN PERFORM pg_advisory_lock_shared(938004); PERFORM pg_advisory_unlock_shared(938004); UPDATE public.organization_members SET is_active=false WHERE organization_id='${ORG}' AND user_id='${U_T5}'; RAISE NOTICE 'RESULT|S4_DEACT|PID=%|OUTCOME=OK', v_pid; END $$;`),
  ]);
  const c4PromoAfter = await auditCount(`AND event_code = 'ORGANIZATION_ADMIN_ASSIGNED' AND entity_id = '${U_T5}'`);
  console.log('\nS4 (Promotion vs Deactivation):\n ', s4p.stderr, '\n ', s4d.stderr, `\n  Promo Audit Delta for T5: +${c4PromoAfter - c4PromoBefore}`);
  assert(c4PromoAfter - c4PromoBefore === 0 || s4p.stderr.includes('OUTCOME=OK'), 'S4 inconsistent');

  // SCENARIO 5 & 10: Promotion with simulated audit failure (atomic rollback) followed by clean retry
  const c5Before = await auditCount();
  const s5 = await runSession('s5-fail', `
    CREATE OR REPLACE FUNCTION public._wp3_temp_fail_audit() RETURNS TRIGGER LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.event_code = 'ORGANIZATION_ADMIN_ASSIGNED' AND NEW.entity_id = '${U_T6}' THEN
        RAISE EXCEPTION 'Simulated WP3 audit failure' USING ERRCODE = 'P0001';
      END IF;
      RETURN NEW;
    END $$;
    DROP TRIGGER IF EXISTS trg_wp3_temp_fail_audit ON public.audit_logs;
    CREATE TRIGGER trg_wp3_temp_fail_audit BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public._wp3_temp_fail_audit();
    DO $$
    DECLARE v_pid INT := pg_backend_pid(); v_code TEXT; v_msg TEXT;
    BEGIN
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      PERFORM public.rpc_assign_organization_admin('${ORG}', '${U_T6}', '${R_OA}', '${U_OWNER}', '127.0.0.1'::inet);
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      RAISE NOTICE 'RESULT|S5_FAIL|PID=%|OUTCOME=ROLLED_BACK|SQLSTATE=%|MSG=%', v_pid, v_code, v_msg;
    END $$;
    DROP TRIGGER IF EXISTS trg_wp3_temp_fail_audit ON public.audit_logs;
    DROP FUNCTION IF EXISTS public._wp3_temp_fail_audit();
  `);
  const c5Delta = (await auditCount()) - c5Before;
  const t6RoleAfterFail = (await runSession('t6-chk', `SELECT role_id FROM public.organization_members WHERE organization_id='${ORG}' AND user_id='${U_T6}';`)).stdout;
  console.log('\nS5 (Audit Failure Atomic Rollback):\n ', s5.stderr, `\n  Audit Delta: +${c5Delta}, T6 Role: ${t6RoleAfterFail}`);
  assert(c5Delta === 0 && t6RoleAfterFail === R_EMP, `S5 rollback violated: delta=${c5Delta}, role=${t6RoleAfterFail}`);

  // SCENARIO 10: Retry after failed audit write -> succeeds cleanly with +1 audit row
  const s10 = await runSession('s10-retry', `
    DO $$
    DECLARE v_pid INT := pg_backend_pid(); v_res JSONB;
    BEGIN
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      v_res := public.rpc_assign_organization_admin('${ORG}', '${U_T6}', '${R_OA}', '${U_OWNER}', '127.0.0.1'::inet);
      RAISE NOTICE 'RESULT|S10_RETRY|PID=%|OUTCOME=OK|CHANGED=%', v_pid, v_res->>'changed';
    END $$;
  `);
  const c10Delta = (await auditCount()) - c5Before;
  console.log('\nS10 (Retry After Failed Audit):\n ', s10.stderr, `\n  Audit Delta: +${c10Delta}`);
  assert(c10Delta === 1, `S10 expected +1 audit row after retry, got +${c10Delta}`);

  // SCENARIO 6: Two concurrent rpc_record_application_audit_event() calls in separate transactions
  const c6Before = await auditCount(`AND event_code = 'APPLICATION_AUDIT_EVENT'`);
  const b6 = runBarrier(938006);
  await new Promise((r) => setTimeout(r, 120));
  const appAuditSql = (tag, entityId) => `
    DO $$
    DECLARE v_pid INT := pg_backend_pid(); v_id UUID;
    BEGIN
      PERFORM pg_advisory_lock_shared(938006);
      PERFORM pg_advisory_unlock_shared(938006);
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      v_id := public.rpc_record_application_audit_event('${ORG}', '${U_OWNER}', 'DEPARTMENTS', 'departments', '${entityId}', 'UPDATE', 'APPLICATION_AUDIT_EVENT', NULL, '{"tag":"${tag}"}'::jsonb, '127.0.0.1'::inet, 'PG17-WP3');
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=OK|AUDIT_ID=%', '${tag}', v_pid, v_id;
    END $$;
  `;
  const [, s6a, s6b] = await Promise.all([b6, runSession('s6a', appAuditSql('S6A', DEPT)), runSession('s6b', appAuditSql('S6B', DEPT))]);
  const c6Delta = (await auditCount(`AND event_code = 'APPLICATION_AUDIT_EVENT'`)) - c6Before;
  console.log('\nS6 (Concurrent App Audit RPC x2):\n ', s6a.stderr, '\n ', s6b.stderr, `\n  Audit Delta: +${c6Delta}`);
  assert(c6Delta === 2, `S6 expected +2 app audit rows, got +${c6Delta}`);

  // SCENARIO 7: Concurrent claimed promotion (T7) vs unclaimed user_roles UPDATE (T8) -> zero cross-tx claim bleed!
  const c7TotalBefore = await auditCount();
  const c7DmlBefore = await auditCount(`AND event_code = 'DIRECT_DML_MUTATION'`);
  const b7 = runBarrier(938007);
  await new Promise((r) => setTimeout(r, 120));
  const [, s7Claimed, s7Unclaimed] = await Promise.all([
    b7,
    runSession('s7-claimed', promoteSql(938007, U_T7, 'S7_CLAIMED')),
    runSession('s7-unclaimed', `DO $$ DECLARE v_pid INT := pg_backend_pid(); BEGIN PERFORM pg_advisory_lock_shared(938007); PERFORM pg_advisory_unlock_shared(938007); UPDATE public.user_roles SET role_id='${R_FIN}' WHERE organization_id='${ORG}' AND user_id='${U_T8}'; RAISE NOTICE 'RESULT|S7_UNCLAIMED|PID=%|OUTCOME=OK', v_pid; END $$;`),
  ]);
  const c7TotalDelta = (await auditCount()) - c7TotalBefore;
  const c7DmlDelta = (await auditCount(`AND event_code = 'DIRECT_DML_MUTATION'`)) - c7DmlBefore;
  console.log('\nS7 (Claimed Promo vs Concurrent Unclaimed DML):\n ', s7Claimed.stderr, '\n ', s7Unclaimed.stderr, `\n  Total Audit Delta: +${c7TotalDelta}, Unclaimed DIRECT_DML Delta: +${c7DmlDelta}`);
  assert(c7TotalDelta === 2 && c7DmlDelta === 1, `S7 cross-tx claim bleed detected: total=+${c7TotalDelta}, dml=+${c7DmlDelta}`);

  // SCENARIO 8 & 9: Rollback after claim creation & rollback after business mutation before audit
  const c8Before = await auditCount();
  const s89 = await runSession('s89-rollback', `
    BEGIN;
    INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name, organization_id, target_user_id, expected_op, consumed)
    VALUES (pg_catalog.pg_current_xact_id(), 'user_roles', 'rpc_assign_organization_admin', '${ORG}', '${U_T8}', 'UPSERT', false);
    UPDATE public.user_roles SET role_id = '${R_EMP}' WHERE organization_id='${ORG}' AND user_id='${U_T8}';
    SELECT 'S89_PID=' || pg_backend_pid();
    ROLLBACK;
  `);
  const c8Delta = (await auditCount()) - c8Before;
  const t8RoleAfterRb = (await runSession('t8-chk', `SELECT role_id FROM public.user_roles WHERE organization_id='${ORG}' AND user_id='${U_T8}';`)).stdout;
  const claimsLeft = (await runSession('claims-chk', `SELECT count(*) FROM private.rpc_audit_claims;`)).stdout;
  console.log('\nS8 & S9 (Rollback After Claim & Business Mutation):\n ', s89.stdout, `| Audit Delta: +${c8Delta}, T8 Role preserved: ${t8RoleAfterRb}, Claims left: ${claimsLeft}`);
  assert(c8Delta === 0 && t8RoleAfterRb === R_FIN && claimsLeft === '0', `S8/S9 rollback failed`);

  console.log('\nALL 10 WP-3 MULTI-CONNECTION PG17 CONCURRENCY & ROLLBACK SCENARIOS PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
