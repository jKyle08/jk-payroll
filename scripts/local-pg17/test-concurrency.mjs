// ==============================================================================
// PAYPULSE — REAL MULTI-CONNECTION POSTGRESQL 17 CONCURRENCY VALIDATION
// File: scripts/local-pg17/test-concurrency.mjs
// Spawns genuinely independent psql.exe sessions (distinct pg_backend_pid())
// synchronized via PostgreSQL advisory lock barriers to test Scenarios E & I.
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

// Safety guard: refuse any non-localhost or non-validation DB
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

async function main() {
  console.log('=== PAYPULSE REAL MULTI-CONNECTION PG17 CONCURRENCY SUITE ===\n');

  // ----------------------------------------------------------------------------
  // TEST 1: SCENARIO E — Concurrent second-owner race (two independent sessions)
  // Both sessions hold a valid onboarding claim for the SAME organization and
  // wait on advisory lock 917001 until the coordinator releases it simultaneously.
  // ----------------------------------------------------------------------------
  const ORG_RACE = '11000000-0000-0000-0000-0000000000e1';
  const DEPT_RACE = '22000000-0000-0000-0000-0000000000e1';
  const ROLE_RACE = '44000000-0000-0000-0000-0000000000e1';
  const U_RACE_1 = '33000000-0000-0000-0000-0000000000e1';
  const U_RACE_2 = '33000000-0000-0000-0000-0000000000e2';

  await runSession('setup-e', `
    INSERT INTO auth.users (id, email) VALUES
      ('${U_RACE_1}', 'race1@pg17.test'),
      ('${U_RACE_2}', 'race2@pg17.test')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.organizations (id, code, slug, name, status, start_date)
    VALUES ('${ORG_RACE}', 'RACE1', 'race-1', 'Concurrency Race Org', 'Active', now())
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.departments (id, organization_id, code, name, is_active)
    VALUES ('${DEPT_RACE}', '${ORG_RACE}', 'HQ', 'HQ', true)
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active)
    VALUES ('${ROLE_RACE}', '${ORG_RACE}', 'ORG_ADMIN', 'Org Admin', 'CUSTOM', true)
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
      ('${U_RACE_1}', '${ORG_RACE}', '${DEPT_RACE}', 'Race Owner 1', 'race1@pg17.test', false, true, true),
      ('${U_RACE_2}', '${ORG_RACE}', '${DEPT_RACE}', 'Race Owner 2', 'race2@pg17.test', false, true, true)
    ON CONFLICT (id) DO NOTHING;
  `);

  // Coordinator holds exclusive advisory lock 917001 for 800ms so both workers block on it and start together
  const barrier1 = runSession('barrier-1', `
    SELECT 'BARRIER_PID=' || pg_backend_pid();
    SELECT pg_advisory_lock(917001);
    SELECT pg_sleep(0.8);
    SELECT pg_advisory_unlock(917001);
  `);

  await new Promise((r) => setTimeout(r, 200));

  const ownerAttemptSql = (userId, tag) => `
    DO $$
    DECLARE
      v_pid INT := pg_backend_pid();
      v_code TEXT := '00000';
      v_msg TEXT := 'OK';
    BEGIN
      PERFORM pg_advisory_lock_shared(917001);
      PERFORM pg_advisory_unlock_shared(917001);
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      INSERT INTO private.rpc_onboarding_owner_claims (txid, organization_id, owner_user_id, target_role_id, invitation_id, rpc_name)
      VALUES (pg_catalog.pg_current_xact_id(), '${ORG_RACE}', '${userId}', '${ROLE_RACE}', gen_random_uuid(), 'provision_organization_from_onboarding_invitation');
      INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
      VALUES ('${ORG_RACE}', '${userId}', '${ROLE_RACE}', '${DEPT_RACE}', true, true);
      DELETE FROM private.rpc_onboarding_owner_claims WHERE txid = pg_catalog.pg_current_xact_id();
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=COMMITTED|SQLSTATE=00000', '${tag}', v_pid;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=REJECTED|SQLSTATE=%|MSG=%', '${tag}', v_pid, v_code, v_msg;
    END $$;
  `;

  const [b1, w1, w2] = await Promise.all([
    barrier1,
    runSession('owner-session-1', ownerAttemptSql(U_RACE_1, 'S1')),
    runSession('owner-session-2', ownerAttemptSql(U_RACE_2, 'S2')),
  ]);

  const ownerCountRes = await runSession('verify-e', `
    SELECT count(*) FROM public.organization_members WHERE organization_id = '${ORG_RACE}' AND is_owner = true;
  `);

  console.log('--- TEST 1: Scenario E (Concurrent Single-Owner Race) ---');
  console.log('Barrier:', b1.stdout.replace(/\s+/g, ' '));
  console.log('Session 1:', w1.stderr);
  console.log('Session 2:', w2.stderr);
  console.log('Final owner count for ORG_RACE:', ownerCountRes.stdout);

  // ----------------------------------------------------------------------------
  // TEST 2: SCENARIO E2 — Concurrent onboarding with SAME invitation token
  // ----------------------------------------------------------------------------
  const U_INV_1 = '33000000-0000-0000-0000-0000000000e3';
  const U_INV_2 = '33000000-0000-0000-0000-0000000000e4';
  const U_SUPER = '33000000-0000-0000-0000-000000000001';
  const TOK_RACE = 'c'.repeat(64);

  await runSession('setup-e2', `
    INSERT INTO auth.users (id, email) VALUES
      ('${U_INV_1}', 'invrace@pg17.test'),
      ('${U_INV_2}', 'invrace@pg17.test')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.organization_onboarding_invitations (token_hash, invited_email, expires_at, created_by)
    VALUES ('${TOK_RACE}', 'invrace@pg17.test', now() + interval '24 hours', '${U_SUPER}')
    ON CONFLICT DO NOTHING;
  `);

  const barrier2 = runSession('barrier-2', `
    SELECT pg_advisory_lock(917002);
    SELECT pg_sleep(0.8);
    SELECT pg_advisory_unlock(917002);
  `);
  await new Promise((r) => setTimeout(r, 200));

  const onboardRaceSql = (userId, code, tag) => `
    DO $$
    DECLARE
      v_pid INT := pg_backend_pid();
      v_org UUID;
      v_code TEXT;
      v_msg TEXT;
    BEGIN
      PERFORM pg_advisory_lock_shared(917002);
      PERFORM pg_advisory_unlock_shared(917002);
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      SET LOCAL ROLE service_role;
      SELECT organization_id INTO v_org
      FROM public.provision_organization_from_onboarding_invitation(
        '${TOK_RACE}', '${userId}'::uuid, '{"name":"Race Co ${code}","code":"${code}"}'::jsonb, 'HR', 'HR'
      );
      RESET ROLE;
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=COMMITTED|ORG=%', '${tag}', v_pid, v_org;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      RESET ROLE;
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=REJECTED|SQLSTATE=%|MSG=%', '${tag}', v_pid, v_code, v_msg;
    END $$;
  `;

  const [, inv1, inv2] = await Promise.all([
    barrier2,
    runSession('onb-race-1', onboardRaceSql(U_INV_1, 'RC1', 'INV1')),
    runSession('onb-race-2', onboardRaceSql(U_INV_2, 'RC2', 'INV2')),
  ]);

  console.log('\n--- TEST 2: Scenario E2 (Concurrent Duplicate Onboarding Token Race) ---');
  console.log('Session 1:', inv1.stderr);
  console.log('Session 2:', inv2.stderr);

  // ----------------------------------------------------------------------------
  // TEST 3: SCENARIO I — Concurrent role assignment (2 writers) + permission reader
  // ----------------------------------------------------------------------------
  const ORG_A = '11000000-0000-0000-0000-00000000000a';
  const U_MGR = '33000000-0000-0000-0000-000000000003';
  const U_TARGET = '33000000-0000-0000-0000-000000000004';
  const R_MGR = '44000000-0000-0000-0000-000000000002';
  const R_STAFF = '44000000-0000-0000-0000-000000000003';

  const barrier3 = runSession('barrier-3', `
    SELECT pg_advisory_lock(917003);
    SELECT pg_sleep(0.8);
    SELECT pg_advisory_unlock(917003);
  `);
  await new Promise((r) => setTimeout(r, 200));

  const assignSql = (roleId, tag) => `
    DO $$
    DECLARE
      v_pid INT := pg_backend_pid();
      v_res JSONB;
      v_code TEXT;
      v_msg TEXT;
    BEGIN
      PERFORM pg_advisory_lock_shared(917003);
      PERFORM pg_advisory_unlock_shared(917003);
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      SET LOCAL ROLE service_role;
      v_res := public.rpc_assign_user_role('${ORG_A}'::uuid, '${U_TARGET}'::uuid, '${roleId}'::uuid, '${U_MGR}'::uuid);
      RESET ROLE;
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=COMMITTED|RES=%', '${tag}', v_pid, v_res;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      RESET ROLE;
      RAISE NOTICE 'RESULT|%|PID=%|OUTCOME=REJECTED|SQLSTATE=%|MSG=%', '${tag}', v_pid, v_code, v_msg;
    END $$;
  `;

  const readerSql = `
    DO $$
    DECLARE
      v_pid INT := pg_backend_pid();
      v_perms TEXT[];
    BEGIN
      PERFORM pg_advisory_lock_shared(917003);
      PERFORM pg_advisory_unlock_shared(917003);
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      SET LOCAL ROLE service_role;
      v_perms := public.get_user_effective_permissions('${ORG_A}'::uuid, '${U_TARGET}'::uuid);
      RESET ROLE;
      RAISE NOTICE 'RESULT|READER|PID=%|OUTCOME=OK|PERMS=%', v_pid, v_perms;
    END $$;
  `;

  const [, a1, a2, r1] = await Promise.all([
    barrier3,
    runSession('assign-writer-1', assignSql(R_MGR, 'W1_MGR')),
    runSession('assign-writer-2', assignSql(R_STAFF, 'W2_STAFF')),
    runSession('perm-reader-1', readerSql),
  ]);

  const parityRes = await runSession('verify-i', `
    SELECT om.role_id = ur.role_id AS role_parity, om.role_id, om.auth_version
    FROM public.organization_members om
    JOIN public.user_roles ur ON ur.organization_id = om.organization_id AND ur.user_id = om.user_id
    WHERE om.organization_id = '${ORG_A}' AND om.user_id = '${U_TARGET}';
  `);

  console.log('\n--- TEST 3: Scenario I (Concurrent rpc_assign_user_role + Resolver Reader) ---');
  console.log('Writer 1:', a1.stderr);
  console.log('Writer 2:', a2.stderr);
  console.log('Reader  :', r1.stderr);
  console.log('Post-concurrency parity (om.role_id = ur.role_id | role_id | auth_version):', parityRes.stdout);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
