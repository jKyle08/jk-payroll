// ==============================================================================
// PAYPULSE — WP-2 REAL MULTI-CONNECTION POSTGRESQL 17 CONCURRENCY VALIDATION
// File: scripts/local-pg17/test-wp2-concurrency.mjs
//
// Spawns genuinely independent psql.exe sessions (distinct pg_backend_pid())
// synchronized via PostgreSQL advisory lock barriers to validate WP-2 + WP2-REV-02
// public.rpc_assign_organization_admin() across ALL 9 required concurrency races:
//   1. Two concurrent attempts to promote the SAME member.
//   2. Concurrent promotion attempts involving DIFFERENT eligible members.
//   3. Target membership deactivation racing with promotion.
//   4. Conflicting role assignment (rpc_assign_user_role) racing with promotion.
//   5. Target department reassignment racing with promotion.
//   6. Actor profile deactivation (profiles.is_active = false) racing with promotion.
//   7. Actor SuperAdmin status change (profiles.is_super_admin = true) racing with promotion.
//   8. Organization suspension (organizations.status = 'Suspended') racing with promotion.
//   9. Relevant role deactivation (roles.is_active = false) & department deactivation racing with promotion.
// ==============================================================================

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const IS_WIN = process.platform === 'win32';
const PG_BIN = process.env.PG17_BIN || (IS_WIN ? path.join(os.homedir(), '.local', 'pgsql-17', 'pgsql', 'bin') : '');
const PSQL = PG_BIN ? path.join(PG_BIN, IS_WIN ? 'psql.exe' : 'psql') : 'psql';
const PGHOST = process.env.PGHOST || '127.0.0.1';
const PGPORT = process.env.PGPORT || '54329';
const PGDATABASE = process.env.PGDATABASE || 'paypulse_local_validation';
const PGUSER = process.env.PGUSER || 'postgres';
const PW_FILE = process.env.PG17_PWFILE || path.join(os.homedir(), '.local', 'pgsql-17-local.pw');

if (!['127.0.0.1', 'localhost'].includes(PGHOST) || !['paypulse_local_validation', 'paypulse_ci_validation'].includes(PGDATABASE)) {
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
  console.log('=== PAYPULSE WP-2 + WP2-REV-02 REAL MULTI-CONNECTION PG17 CONCURRENCY SUITE (9 RACES) ===\n');

  const ORG = 'c1000000-0000-0000-0000-000000000001';
  const DEPT_1 = 'c2000000-0000-0000-0000-000000000001';
  const DEPT_2 = 'c2000000-0000-0000-0000-000000000002';
  const DEPT_3 = 'c2000000-0000-0000-0000-000000000003';
  const U_OWNER = 'c3000000-0000-0000-0000-000000000001';
  const U_M1 = 'c3000000-0000-0000-0000-000000000002'; // Race 1
  const U_M2 = 'c3000000-0000-0000-0000-000000000003'; // Race 2a
  const U_M3 = 'c3000000-0000-0000-0000-000000000004'; // Race 2b
  const U_M4 = 'c3000000-0000-0000-0000-000000000005'; // Race 3
  const U_M5 = 'c3000000-0000-0000-0000-000000000006'; // Race 4
  const U_M6 = 'c3000000-0000-0000-0000-000000000007'; // Race 5
  const U_M7 = 'c3000000-0000-0000-0000-000000000008'; // Race 6 (actor profile deactivation)
  const U_M8 = 'c3000000-0000-0000-0000-000000000009'; // Race 7 (actor SuperAdmin change)
  const U_M9 = 'c3000000-0000-0000-0000-00000000000a'; // Race 8 (org suspension)
  const U_M10 = 'c3000000-0000-0000-0000-00000000000b'; // Race 9 (role & dept deactivation)
  const U_M11 = 'c3000000-0000-0000-0000-00000000000c'; // Race 3B (concurrent deactivation x2)

  const R_ORG_ADMIN = 'c4000000-0000-0000-0000-000000000001';
  const R_EMP = 'c4000000-0000-0000-0000-000000000002';
  const R_FINANCE = 'c4000000-0000-0000-0000-000000000003';

  const setup = await runSession('setup', `
    INSERT INTO auth.users (id, email) VALUES
      ('${U_OWNER}', 'wp2-owner@pg17.test'),
      ('${U_M1}', 'wp2-m1@pg17.test'),
      ('${U_M2}', 'wp2-m2@pg17.test'),
      ('${U_M3}', 'wp2-m3@pg17.test'),
      ('${U_M4}', 'wp2-m4@pg17.test'),
      ('${U_M5}', 'wp2-m5@pg17.test'),
      ('${U_M6}', 'wp2-m6@pg17.test'),
      ('${U_M7}', 'wp2-m7@pg17.test'),
      ('${U_M8}', 'wp2-m8@pg17.test'),
      ('${U_M9}', 'wp2-m9@pg17.test'),
      ('${U_M10}', 'wp2-m10@pg17.test'),
      ('${U_M11}', 'wp2-m11@pg17.test')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.organizations (id, code, slug, name, status, start_date)
    VALUES ('${ORG}', 'WP2CONC', 'wp2-conc', 'WP2 Concurrency Org', 'Active', now())
    ON CONFLICT (id) DO UPDATE SET status = 'Active', end_date = NULL;

    INSERT INTO public.departments (id, organization_id, parent_department_id, code, name, is_active) VALUES
      ('${DEPT_1}', '${ORG}', NULL, 'HQ', 'HQ', true),
      ('${DEPT_2}', '${ORG}', '${DEPT_1}', 'OPS', 'Operations', true),
      ('${DEPT_3}', '${ORG}', '${DEPT_1}', 'TMP', 'Temp Unit', true)
    ON CONFLICT (id) DO UPDATE SET is_active = true;

    INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
      ('${U_OWNER}', '${ORG}', '${DEPT_1}', 'WP2 Owner', 'wp2-owner@pg17.test', false, false, true),
      ('${U_M1}', '${ORG}', '${DEPT_1}', 'Member 1', 'wp2-m1@pg17.test', false, false, true),
      ('${U_M2}', '${ORG}', '${DEPT_1}', 'Member 2', 'wp2-m2@pg17.test', false, false, true),
      ('${U_M3}', '${ORG}', '${DEPT_1}', 'Member 3', 'wp2-m3@pg17.test', false, false, true),
      ('${U_M4}', '${ORG}', '${DEPT_1}', 'Member 4', 'wp2-m4@pg17.test', false, false, true),
      ('${U_M5}', '${ORG}', '${DEPT_1}', 'Member 5', 'wp2-m5@pg17.test', false, false, true),
      ('${U_M6}', '${ORG}', '${DEPT_1}', 'Member 6', 'wp2-m6@pg17.test', false, false, true),
      ('${U_M7}', '${ORG}', '${DEPT_1}', 'Member 7', 'wp2-m7@pg17.test', false, false, true),
      ('${U_M8}', '${ORG}', '${DEPT_1}', 'Member 8', 'wp2-m8@pg17.test', false, false, true),
      ('${U_M9}', '${ORG}', '${DEPT_1}', 'Member 9', 'wp2-m9@pg17.test', false, false, true),
      ('${U_M10}', '${ORG}', '${DEPT_3}', 'Member 10', 'wp2-m10@pg17.test', false, false, true),
      ('${U_M11}', '${ORG}', '${DEPT_1}', 'Member 11', 'wp2-m11@pg17.test', false, false, true)
    ON CONFLICT (id) DO UPDATE SET is_active = true, is_super_admin = false;

    INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
      ('${R_ORG_ADMIN}', '${ORG}', 'ORG_ADMIN', 'Organization Admin', 'CUSTOM', true),
      ('${R_EMP}', '${ORG}', 'EMPLOYEE', 'Employee', 'CUSTOM', true),
      ('${R_FINANCE}', '${ORG}', 'FINANCE_CLERK', 'Finance Clerk', 'CUSTOM', true)
    ON CONFLICT (id) DO UPDATE SET is_active = true;

    INSERT INTO public.organization_modules (organization_id, module_id, is_active)
    SELECT '${ORG}', m.id, true FROM public.modules m WHERE m.code IN ('UserRole', 'OrganizationMember')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active)
    SELECT '${ORG}', ma.module_id, ma.id, true
    FROM public.module_actions ma JOIN public.modules m ON m.id = ma.module_id
    WHERE m.code IN ('UserRole', 'OrganizationMember')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.department_modules (organization_id, department_id, module_id)
    SELECT '${ORG}', '${DEPT_1}', m.id FROM public.modules m WHERE m.code IN ('UserRole', 'OrganizationMember')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
    SELECT '${ORG}', '${R_ORG_ADMIN}', ma.id
    FROM public.module_actions ma JOIN public.modules m ON m.id = ma.module_id
    WHERE m.code IN ('UserRole', 'OrganizationMember')
    ON CONFLICT DO NOTHING;

    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = '${ORG}' AND user_id = '${U_OWNER}') THEN
        PERFORM set_config('request.jwt.claim.role', 'service_role', true);
        INSERT INTO private.rpc_onboarding_owner_claims (txid, organization_id, owner_user_id, target_role_id, invitation_id, rpc_name)
        VALUES (pg_catalog.pg_current_xact_id(), '${ORG}', '${U_OWNER}', '${R_ORG_ADMIN}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation');
        INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
        VALUES ('${ORG}', '${U_OWNER}', '${R_ORG_ADMIN}', '${DEPT_1}', true, true);
        INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
        VALUES ('${ORG}', '${U_OWNER}', '${R_ORG_ADMIN}', '${U_OWNER}');
        DELETE FROM private.rpc_onboarding_owner_claims WHERE txid = pg_catalog.pg_current_xact_id();
      END IF;
    END $$;

    INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
      ('${ORG}', '${U_M1}', '${R_EMP}', '${DEPT_1}', false, true),
      ('${ORG}', '${U_M2}', '${R_EMP}', '${DEPT_1}', false, true),
      ('${ORG}', '${U_M3}', '${R_EMP}', '${DEPT_1}', false, true),
      ('${ORG}', '${U_M4}', '${R_EMP}', '${DEPT_1}', false, true),
      ('${ORG}', '${U_M5}', '${R_EMP}', '${DEPT_1}', false, true),
      ('${ORG}', '${U_M6}', '${R_EMP}', '${DEPT_1}', false, true),
      ('${ORG}', '${U_M7}', '${R_EMP}', '${DEPT_1}', false, true),
      ('${ORG}', '${U_M8}', '${R_EMP}', '${DEPT_1}', false, true),
      ('${ORG}', '${U_M9}', '${R_EMP}', '${DEPT_1}', false, true),
      ('${ORG}', '${U_M10}', '${R_EMP}', '${DEPT_3}', false, true),
      ('${ORG}', '${U_M11}', '${R_EMP}', '${DEPT_1}', false, true)
    ON CONFLICT (organization_id, user_id) DO UPDATE
      SET role_id = '${R_EMP}';

    -- Reactivate any previously deactivated fixture members via the authorized Module 3 lifecycle RPC
    DO $$
    DECLARE v_rec RECORD;
    BEGIN
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      FOR v_rec IN
        SELECT id FROM public.organization_members
        WHERE organization_id = '${ORG}'
          AND user_id IN ('${U_M1}','${U_M2}','${U_M3}','${U_M4}','${U_M5}','${U_M6}','${U_M7}','${U_M8}','${U_M9}','${U_M10}','${U_M11}')
          AND is_active = false
      LOOP
        PERFORM public.rpc_reactivate_organization_member(v_rec.id, '${U_OWNER}', '${ORG}', '127.0.0.1'::inet, 'wp2-concurrency-setup');
      END LOOP;
    END $$;

    UPDATE public.organization_members SET department_id = '${DEPT_1}'
    WHERE organization_id = '${ORG}' AND user_id IN ('${U_M1}','${U_M2}','${U_M3}','${U_M4}','${U_M5}','${U_M6}','${U_M7}','${U_M8}','${U_M9}','${U_M11}');
    UPDATE public.organization_members SET department_id = '${DEPT_3}'
    WHERE organization_id = '${ORG}' AND user_id = '${U_M10}';

    INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by) VALUES
      ('${ORG}', '${U_M1}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_M2}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_M3}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_M4}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_M5}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_M6}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_M7}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_M8}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_M9}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_M10}', '${R_EMP}', '${U_OWNER}'),
      ('${ORG}', '${U_M11}', '${R_EMP}', '${U_OWNER}')
    ON CONFLICT (organization_id, user_id) DO UPDATE SET role_id = '${R_EMP}';
  `);
  assert(setup.exitCode === 0, `Setup failed: ${setup.stderr}`);

  const runBarrier = (lockId, sleepSec = 0.6) =>
    runSession(`barrier-${lockId}`, `
      SELECT pg_advisory_lock(${lockId});
      SELECT pg_sleep(${sleepSec});
      SELECT pg_advisory_unlock(${lockId});
    `);

  const promoteSql = (lockId, targetId, tag) => `
    DO $$
    DECLARE v_pid INT := pg_backend_pid(); v_res JSONB; v_code TEXT; v_msg TEXT;
    BEGIN
      PERFORM pg_advisory_lock_shared(${lockId});
      PERFORM pg_advisory_unlock_shared(${lockId});
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      v_res := public.rpc_assign_organization_admin('${ORG}', '${targetId}', '${R_ORG_ADMIN}', '${U_OWNER}', '127.0.0.1'::inet);
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=OK|CHANGED=%', '${tag}', v_pid, v_res->>'changed';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=ERR|SQLSTATE=%|MSG=%', '${tag}', v_pid, v_code, v_msg;
    END $$;
  `;

  // Helper to inspect final om/ur/outbox/audit state for a target
  const verifyTarget = async (userId) => {
    const res = await runSession(`verify-${userId}`, `
      SELECT om.is_active || '|' || om.role_id || '|' || ur.role_id || '|' || om.is_owner || '|' ||
             (SELECT count(*) FROM public.user_roles WHERE organization_id='${ORG}' AND user_id='${userId}')
      FROM public.organization_members om
      JOIN public.user_roles ur ON ur.organization_id = om.organization_id AND ur.user_id = om.user_id
      WHERE om.organization_id='${ORG}' AND om.user_id='${userId}';
    `);
    return res.stdout;
  };

  // RACE 1: Same member x2
  const b1 = runBarrier(928001);
  await new Promise((r) => setTimeout(r, 120));
  const [, r1a, r1b] = await Promise.all([b1, runSession('r1a', promoteSql(928001, U_M1, 'R1A')), runSession('r1b', promoteSql(928001, U_M1, 'R1B'))]);
  const s1 = await verifyTarget(U_M1);
  console.log('RACE 1 (Same Member x2):\n ', r1a.stderr, '\n ', r1b.stderr, '\n  Final:', s1);
  assert(s1 === `true|${R_ORG_ADMIN}|${R_ORG_ADMIN}|false|1`, `Race 1 failed: ${s1}`);

  // RACE 2: Different eligible members
  const b2 = runBarrier(928002);
  await new Promise((r) => setTimeout(r, 120));
  const [, r2a, r2b] = await Promise.all([b2, runSession('r2a', promoteSql(928002, U_M2, 'R2A')), runSession('r2b', promoteSql(928002, U_M3, 'R2B'))]);
  const s2a = await verifyTarget(U_M2);
  const s2b = await verifyTarget(U_M3);
  console.log('\nRACE 2 (Different Members):\n ', r2a.stderr, '\n ', r2b.stderr, '\n  Final:', s2a, '&&', s2b);
  assert(s2a === `true|${R_ORG_ADMIN}|${R_ORG_ADMIN}|false|1` && s2b === `true|${R_ORG_ADMIN}|${R_ORG_ADMIN}|false|1`, 'Race 2 failed');

  const deactivateSql = (lockId, targetUserId, actorId, tag) => `
    DO $$
    DECLARE v_pid INT := pg_backend_pid(); v_mem_id UUID; v_res JSONB; v_code TEXT; v_msg TEXT;
    BEGIN
      SELECT id INTO v_mem_id FROM public.organization_members WHERE organization_id='${ORG}' AND user_id='${targetUserId}';
      PERFORM pg_advisory_lock_shared(${lockId});
      PERFORM pg_advisory_unlock_shared(${lockId});
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      v_res := public.rpc_deactivate_organization_member(v_mem_id, '${actorId}', '${ORG}', 'WP2 concurrent deactivation (${tag})', '127.0.0.1'::inet, 'wp2-concurrency-suite');
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=OK|CHANGED=%', '${tag}', v_pid, coalesce(v_res->>'changed', 'true');
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=ERR|SQLSTATE=%|MSG=%', '${tag}', v_pid, v_code, v_msg;
    END $$;
  `;

  // RACE 3: Target membership deactivation (via Module 3 rpc_deactivate_organization_member) vs promotion
  const b3 = runBarrier(928003);
  await new Promise((r) => setTimeout(r, 120));
  const [, r3p, r3d] = await Promise.all([
    b3,
    runSession('r3p', promoteSql(928003, U_M4, 'R3_PROMO')),
    runSession('r3d', deactivateSql(928003, U_M4, U_OWNER, 'R3_DEACT')),
  ]);
  const s3 = await verifyTarget(U_M4);
  console.log('\nRACE 3 (Target Deactivation via RPC vs Promotion):\n ', r3p.stderr, '\n ', r3d.stderr, '\n  Final:', s3);
  assert(!r3p.stderr.includes('SQLSTATE=40P01') && !r3d.stderr.includes('SQLSTATE=40P01'), 'Race 3 deadlock detected!');
  assert(r3d.stderr.includes('OUTCOME=OK'), `Race 3 authorized deactivation must succeed: ${r3d.stderr}`);
  const [a3, om3, ur3, own3, cnt3] = s3.split('|');
  assert(a3 === 'false' && om3 === ur3 && own3 === 'false' && cnt3 === '1', `Race 3 failed: ${s3}`);
  const r3Audit = await runSession('verify-r3-audit', `
    SELECT count(*) FROM public.audit_logs
    WHERE organization_id='${ORG}'
      AND entity_type='organization_members'
      AND entity_id=(SELECT id::text FROM public.organization_members WHERE organization_id='${ORG}' AND user_id='${U_M4}')
      AND event_code='ORGANIZATION_MEMBER_DEACTIVATED';
  `);
  assert(r3Audit.exitCode === 0 && Number(r3Audit.stdout) >= 1, `Race 3 audit log missing for deactivated member: stdout=${r3Audit.stdout} stderr=${r3Audit.stderr}`);

  // RACE 3B: Two concurrent deactivation attempts on the SAME active member (idempotency / conflict)
  const b3b = runBarrier(928031);
  await new Promise((r) => setTimeout(r, 120));
  const [, r3ba, r3bb] = await Promise.all([
    b3b,
    runSession('r3ba', deactivateSql(928031, U_M11, U_OWNER, 'R3B_DEACT_A')),
    runSession('r3bb', deactivateSql(928031, U_M11, U_OWNER, 'R3B_DEACT_B')),
  ]);
  const s3b = await verifyTarget(U_M11);
  console.log('\nRACE 3B (Concurrent Deactivation x2):\n ', r3ba.stderr, '\n ', r3bb.stderr, '\n  Final:', s3b);
  assert(!r3ba.stderr.includes('SQLSTATE=40P01') && !r3bb.stderr.includes('SQLSTATE=40P01'), 'Race 3B deadlock detected!');
  assert(r3ba.stderr.includes('OUTCOME=OK') || r3bb.stderr.includes('OUTCOME=OK'), 'Race 3B: at least one deactivation must succeed');
  const [a3b, om3b, ur3b, own3b, cnt3b] = s3b.split('|');
  assert(a3b === 'false' && om3b === ur3b && own3b === 'false' && cnt3b === '1', `Race 3B failed: ${s3b}`);

  // RACE 3C: Security boundary assertions (direct DML blocked by trigger + unauthorized actor blocked by RPC)
  const r3cDirect = await runSession('r3c-direct-dml', `
    DO $$
    DECLARE v_code TEXT;
    BEGIN
      PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
      UPDATE public.organization_members SET is_active = false WHERE organization_id='${ORG}' AND user_id='${U_M5}';
      RAISE EXCEPTION 'SECURITY FAILURE: direct DML was not blocked by fn_guard_organization_member_lifecycle!';
    EXCEPTION WHEN insufficient_privilege THEN
      GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE;
      RAISE NOTICE 'RESULT|R3C_DIRECT_DML|BLOCKED|SQLSTATE=%', v_code;
    END $$;
  `);
  assert(r3cDirect.stderr.includes('RESULT|R3C_DIRECT_DML|BLOCKED|SQLSTATE=42501'), `Race 3C direct DML guard failed: ${r3cDirect.stderr}`);

  const r3cUnauth = await runSession('r3c-unauth-actor', deactivateSql(928032, U_M5, U_M5, 'R3C_UNAUTH'));
  assert(r3cUnauth.stderr.includes('OUTCOME=ERR|SQLSTATE=42501'), `Race 3C unauthorized actor guard failed: ${r3cUnauth.stderr}`);
  console.log('\nRACE 3C (Lifecycle Guard & Auth Boundary):\n ', r3cDirect.stderr, '\n ', r3cUnauth.stderr);

  // RACE 4: Conflicting role assignment (rpc_assign_user_role) vs promotion
  const b4 = runBarrier(928004);
  await new Promise((r) => setTimeout(r, 120));
  const [, r4p, r4c] = await Promise.all([
    b4,
    runSession('r4p', promoteSql(928004, U_M5, 'R4_PROMO')),
    runSession('r4c', `DO $$ DECLARE v_pid INT := pg_backend_pid(); v_res JSONB; v_code TEXT; v_msg TEXT; BEGIN PERFORM pg_advisory_lock_shared(928004); PERFORM pg_advisory_unlock_shared(928004); PERFORM set_config('request.jwt.claim.role','service_role',true); v_res := public.rpc_assign_user_role('${ORG}','${U_M5}','${R_FINANCE}','${U_OWNER}','127.0.0.1'::inet); RAISE NOTICE 'RESULT|R4_FIN|PID=%|OUTCOME=OK|CHANGED=%', v_pid, v_res->>'changed'; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_code=RETURNED_SQLSTATE, v_msg=MESSAGE_TEXT; RAISE NOTICE 'RESULT|R4_FIN|PID=%|OUTCOME=ERR|SQLSTATE=%|MSG=%', v_pid, v_code, v_msg; END $$;`),
  ]);
  const s4 = await verifyTarget(U_M5);
  console.log('\nRACE 4 (Conflicting Role Assignment):\n ', r4p.stderr, '\n ', r4c.stderr, '\n  Final:', s4);
  const [, om4, ur4, own4, cnt4] = s4.split('|');
  assert(om4 === ur4 && (om4 === R_ORG_ADMIN || om4 === R_FINANCE) && own4 === 'false' && cnt4 === '1', `Race 4 failed: ${s4}`);

  // RACE 5: Target department reassignment vs promotion
  const b5 = runBarrier(928005);
  await new Promise((r) => setTimeout(r, 120));
  const [, r5p, r5m] = await Promise.all([
    b5,
    runSession('r5p', promoteSql(928005, U_M6, 'R5_PROMO')),
    runSession('r5m', `DO $$ DECLARE v_pid INT := pg_backend_pid(); BEGIN PERFORM pg_advisory_lock_shared(928005); PERFORM pg_advisory_unlock_shared(928005); UPDATE public.organization_members SET department_id='${DEPT_2}' WHERE organization_id='${ORG}' AND user_id='${U_M6}'; RAISE NOTICE 'RESULT|R5_DEPT|PID=%|OUTCOME=OK', v_pid; END $$;`),
  ]);
  const s5 = await verifyTarget(U_M6);
  console.log('\nRACE 5 (Target Department Reassignment):\n ', r5p.stderr, '\n ', r5m.stderr, '\n  Final:', s5);
  const [, om5, ur5, own5] = s5.split('|');
  assert(om5 === ur5 && own5 === 'false', `Race 5 failed: ${s5}`);

  // RACE 6 (WP2-REV-02): Actor profile deactivation racing with promotion
  // Session A holds FOR UPDATE on actor profile, commits deactivation right as promotion races
  const b6 = runBarrier(928006);
  await new Promise((r) => setTimeout(r, 120));
  const [, r6p, r6a] = await Promise.all([
    b6,
    runSession('r6p', promoteSql(928006, U_M7, 'R6_PROMO')),
    runSession('r6a', `DO $$ DECLARE v_pid INT := pg_backend_pid(); BEGIN PERFORM pg_advisory_lock_shared(928006); PERFORM pg_advisory_unlock_shared(928006); UPDATE public.profiles SET is_active=false WHERE id='${U_OWNER}'; RAISE NOTICE 'RESULT|R6_ACTOR_DEACT|PID=%|OUTCOME=OK', v_pid; END $$;`),
  ]);
  const s6 = await verifyTarget(U_M7);
  console.log('\nRACE 6 (WP2-REV-02 Actor Profile Deactivation):\n ', r6p.stderr, '\n ', r6a.stderr, '\n  Final:', s6);
  const [, om6, ur6, own6] = s6.split('|');
  assert(om6 === ur6 && own6 === 'false', `Race 6 failed: ${s6}`);
  await runSession('restore-r6', `UPDATE public.profiles SET is_active=true WHERE id='${U_OWNER}';`);

  // RACE 7 (WP2-REV-02): Actor SuperAdmin status change racing with promotion
  const b7 = runBarrier(928007);
  await new Promise((r) => setTimeout(r, 120));
  const [, r7p, r7a] = await Promise.all([
    b7,
    runSession('r7p', promoteSql(928007, U_M8, 'R7_PROMO')),
    runSession('r7a', `DO $$ DECLARE v_pid INT := pg_backend_pid(); BEGIN PERFORM pg_advisory_lock_shared(928007); PERFORM pg_advisory_unlock_shared(928007); UPDATE public.profiles SET is_super_admin=true WHERE id='${U_OWNER}'; RAISE NOTICE 'RESULT|R7_ACTOR_SUPER|PID=%|OUTCOME=OK', v_pid; END $$;`),
  ]);
  const s7 = await verifyTarget(U_M8);
  console.log('\nRACE 7 (WP2-REV-02 Actor SuperAdmin Change):\n ', r7p.stderr, '\n ', r7a.stderr, '\n  Final:', s7);
  const [, om7, ur7, own7] = s7.split('|');
  assert(om7 === ur7 && own7 === 'false', `Race 7 failed: ${s7}`);
  await runSession('restore-r7', `UPDATE public.profiles SET is_super_admin=false WHERE id='${U_OWNER}';`);

  // RACE 8: Organization suspension racing with promotion
  const b8 = runBarrier(928008);
  await new Promise((r) => setTimeout(r, 120));
  const [, r8p, r8o] = await Promise.all([
    b8,
    runSession('r8p', promoteSql(928008, U_M9, 'R8_PROMO')),
    runSession('r8o', `DO $$ DECLARE v_pid INT := pg_backend_pid(); BEGIN PERFORM pg_advisory_lock_shared(928008); PERFORM pg_advisory_unlock_shared(928008); UPDATE public.organizations SET status='Suspended' WHERE id='${ORG}'; RAISE NOTICE 'RESULT|R8_ORG_SUSP|PID=%|OUTCOME=OK', v_pid; END $$;`),
  ]);
  const s8 = await verifyTarget(U_M9);
  console.log('\nRACE 8 (Organization Suspension):\n ', r8p.stderr, '\n ', r8o.stderr, '\n  Final:', s8);
  const [, om8, ur8, own8] = s8.split('|');
  assert(om8 === ur8 && own8 === 'false', `Race 8 failed: ${s8}`);
  await runSession('restore-r8', `UPDATE public.organizations SET status='Active' WHERE id='${ORG}';`);

  // RACE 9: Relevant role deactivation & department deactivation racing with promotion
  const b9 = runBarrier(928009);
  await new Promise((r) => setTimeout(r, 120));
  const [, r9p, r9r, r9d] = await Promise.all([
    b9,
    runSession('r9p', promoteSql(928009, U_M10, 'R9_PROMO')),
    runSession('r9r', `DO $$ DECLARE v_pid INT := pg_backend_pid(); BEGIN PERFORM pg_advisory_lock_shared(928009); PERFORM pg_advisory_unlock_shared(928009); UPDATE public.roles SET is_active=false WHERE id='${R_ORG_ADMIN}'; RAISE NOTICE 'RESULT|R9_ROLE_DEACT|PID=%|OUTCOME=OK', v_pid; END $$;`),
    runSession('r9d', `DO $$ DECLARE v_pid INT := pg_backend_pid(); BEGIN PERFORM pg_advisory_lock_shared(928009); PERFORM pg_advisory_unlock_shared(928009); UPDATE public.departments SET is_active=false WHERE id='${DEPT_3}'; RAISE NOTICE 'RESULT|R9_DEPT_DEACT|PID=%|OUTCOME=OK', v_pid; END $$;`),
  ]);
  const s9 = await verifyTarget(U_M10);
  console.log('\nRACE 9 (Role & Department Deactivation):\n ', r9p.stderr, '\n ', r9r.stderr, '\n ', r9d.stderr, '\n  Final:', s9);
  const [, om9, ur9, own9] = s9.split('|');
  assert(om9 === ur9 && own9 === 'false', `Race 9 failed: ${s9}`);
  await runSession('restore-r9', `UPDATE public.roles SET is_active=true WHERE id='${R_ORG_ADMIN}'; UPDATE public.departments SET is_active=true WHERE id='${DEPT_3}';`);

  // Final global invariant verification
  const finalCheck = await runSession('verify-final', `
    SELECT
      (SELECT count(*) FROM public.organization_members WHERE organization_id='${ORG}' AND is_owner=true) || '|' ||
      (SELECT user_id FROM public.organization_members WHERE organization_id='${ORG}' AND is_owner=true) || '|' ||
      (SELECT count(*) FROM private.rpc_role_promotion_claims) || '|' ||
      (SELECT count(*) FROM private.rpc_audit_claims) || '|' ||
      (SELECT count(*) FROM private.rpc_member_lifecycle_claims);
  `);
  console.log('\nFINAL GLOBAL INVARIANTS (owner_count|owner_id|promo_claims|audit_claims|lifecycle_claims):', finalCheck.stdout);
  assert(finalCheck.stdout === `1|${U_OWNER}|0|0|0`, `Final global invariants violated: ${finalCheck.stdout}`);

  console.log('\nALL 9 WP-2 + WP2-REV-02 MULTI-CONNECTION PG17 CONCURRENCY RACES PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
