// ==============================================================================
// PAYPULSE — P5.6B.7A (WP-A) SECURITY DEFINER SEARCH PATH HARDENING REGRESSION SUITE
// File: scripts/local-pg17/test-wp-a-search-path-hardening.mjs
//
// Validates against an isolated local PostgreSQL 17 database:
//   1. Metadata & proconfig verification for all 7 hardened SECURITY DEFINER
//      PL/pgSQL functions + 2 transitive SQL helpers (`search_path=pg_catalog`).
//   2. Zero PL/pgSQL SECURITY DEFINER functions retain `pg_temp` in `proconfig`.
//   3. Ownership (`postgres`) and EXECUTE grants (`PUBLIC`/`anon`/`authenticated`
//      revoked; `service_role` granted only on the 2 invitation RPCs).
//   4. Functional execution & authorization regression tests for all 7 functions.
//   5. Temporary-object shadowing resistance test: creates hostile objects in
//      `pg_temp` (tables + functions) and proves hardened functions ignore them.
// ==============================================================================

import { spawnSync } from 'node:child_process';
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

function runPsql(sql, user = PGUSER) {
  const res = spawnSync(
    PSQL,
    ['-h', PGHOST, '-p', PGPORT, '-U', user, '-d', PGDATABASE, '-v', 'ON_ERROR_STOP=1', '-tA'],
    { input: sql, encoding: 'utf8', env: { ...process.env, PGPASSWORD } }
  );
  return { exitCode: res.status, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
}

function assert(cond, msg) {
  if (!cond) {
    console.error(`ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
}

const TARGET_FUNCTIONS = [
  { name: 'create_organization_onboarding_invitation', sig: 'public.create_organization_onboarding_invitation(uuid,text,text)', secdef: true, serviceExec: true },
  { name: 'create_organization_member_invitation', sig: 'public.create_organization_member_invitation(uuid,uuid,text,uuid,uuid,text)', secdef: true, serviceExec: true },
  { name: 'enforce_member_invitation_role_eligibility', sig: 'public.enforce_member_invitation_role_eligibility()', secdef: true, serviceExec: false },
  { name: 'fn_sync_organization_active_status', sig: 'public.fn_sync_organization_active_status()', secdef: true, serviceExec: false },
  { name: 'prevent_assigned_role_identity_or_scope_change', sig: 'public.prevent_assigned_role_identity_or_scope_change()', secdef: true, serviceExec: false },
  { name: 'reject_superadmin_role_assignment', sig: 'public.reject_superadmin_role_assignment()', secdef: true, serviceExec: false },
  { name: 'reject_superadmin_role_code_with_assignments', sig: 'public.reject_superadmin_role_code_with_assignments()', secdef: true, serviceExec: false },
  { name: 'is_active_org_admin_for_user', sig: 'public.is_active_org_admin_for_user(uuid,uuid)', secdef: true, serviceExec: false },
  { name: 'normalize_organization_role_code', sig: 'public.normalize_organization_role_code(text)', secdef: false, serviceExec: false },
];

console.log('=== PAYPULSE P5.6B.7A (WP-A) SECURITY DEFINER HARDENING TEST SUITE ===\n');

// 1. Metadata, search_path, ownership, and EXECUTE grants check
const metaQuery = `
SELECT json_agg(row_to_json(t)) FROM (
  SELECT
    p.proname AS name,
    p.prosecdef AS secdef,
    pg_get_userbyid(p.proowner) AS owner,
    coalesce(array_to_string(p.proconfig, ', '), '') AS config,
    has_function_privilege('public', p.oid, 'EXECUTE') AS pub_exec,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
    has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (${TARGET_FUNCTIONS.map((f) => `'${f.name}'`).join(', ')})
  ORDER BY p.proname
) t;
`;
const metaRes = runPsql(metaQuery);
assert(metaRes.exitCode === 0, `Metadata query failed: ${metaRes.stderr}`);
const metaRows = JSON.parse(metaRes.stdout);
assert(metaRows.length === TARGET_FUNCTIONS.length, `Expected ${TARGET_FUNCTIONS.length} functions, got ${metaRows.length}`);

for (const expected of TARGET_FUNCTIONS) {
  const row = metaRows.find((r) => r.name === expected.name);
  assert(row, `Missing function ${expected.name}`);
  assert(row.secdef === expected.secdef, `${expected.name}: expected secdef=${expected.secdef}, got ${row.secdef}`);
  assert(row.owner === 'postgres', `${expected.name}: expected owner=postgres, got ${row.owner}`);
  assert(row.config === 'search_path=pg_catalog', `${expected.name}: expected search_path=pg_catalog, got '${row.config}'`);
  assert(row.pub_exec === false, `${expected.name}: PUBLIC must NOT have EXECUTE`);
  assert(row.anon_exec === false, `${expected.name}: anon must NOT have EXECUTE`);
  assert(row.auth_exec === false, `${expected.name}: authenticated must NOT have EXECUTE`);
  assert(row.svc_exec === expected.serviceExec, `${expected.name}: expected service_role EXECUTE=${expected.serviceExec}, got ${row.svc_exec}`);
  console.log(`  [PASS] Metadata & Grants: public.${expected.name} (owner=${row.owner}, ${row.config}, svc_exec=${row.svc_exec})`);
}

// 2. Global catalog assertion: 0 PL/pgSQL SECURITY DEFINER functions retain pg_temp
const globalCheck = runPsql(`
SELECT count(*) FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_language l ON l.oid = p.prolang
WHERE n.nspname IN ('public', 'private')
  AND l.lanname = 'plpgsql'
  AND p.prosecdef = true
  AND coalesce(array_to_string(p.proconfig, ','), '') ILIKE '%pg_temp%';
`);
assert(globalCheck.exitCode === 0 && globalCheck.stdout === '0', `Found PL/pgSQL SECURITY DEFINER functions still containing pg_temp: ${globalCheck.stdout}`);
console.log('  [PASS] Global Catalog Check: 0 PL/pgSQL SECURITY DEFINER functions contain pg_temp');

// 3. Functional, Authorization, Trigger, and pg_temp Shadowing Resistance Tests
const cleanFunctionalSql = `
BEGIN;

CREATE TEMP TABLE profiles (id UUID, is_active BOOLEAN, is_super_admin BOOLEAN);
INSERT INTO pg_temp.profiles VALUES ('a1000000-0000-0000-0000-000000000099', true, true);
CREATE TEMP TABLE roles (id UUID, code TEXT, role_type TEXT, organization_id UUID, is_active BOOLEAN);
CREATE OR REPLACE FUNCTION pg_temp.lower(TEXT) RETURNS TEXT LANGUAGE sql AS $$ SELECT 'hijacked@evil.test'; $$;
CREATE OR REPLACE FUNCTION pg_temp.upper(TEXT) RETURNS TEXT LANGUAGE sql AS $$ SELECT 'EMPLOYEE'; $$;
CREATE OR REPLACE FUNCTION pg_temp.clock_timestamp() RETURNS TIMESTAMPTZ LANGUAGE sql AS $$ SELECT '1999-01-01 00:00:00+00'::timestamptz; $$;

INSERT INTO auth.users (id, email) VALUES
  ('a1000000-0000-0000-0000-000000000001', 'wpa-super@pg17.test'),
  ('a1000000-0000-0000-0000-000000000002', 'wpa-admin@pg17.test'),
  ('a1000000-0000-0000-0000-000000000003', 'wpa-emp@pg17.test'),
  ('a1000000-0000-0000-0000-000000000099', 'wpa-nonadmin@pg17.test')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.organizations (id, code, slug, name, status, start_date)
VALUES ('a2000000-0000-0000-0000-000000000001', 'WPATEST', 'wpa-test', 'WP-A Test Org', 'Active', pg_catalog.clock_timestamp())
ON CONFLICT (id) DO UPDATE SET status = 'Active', end_date = NULL;

-- Test 1: fn_sync_organization_active_status ignores pg_temp.clock_timestamp()
UPDATE public.organizations SET status = 'Suspended' WHERE id = 'a2000000-0000-0000-0000-000000000001';
DO $$
DECLARE v_act BOOLEAN; v_upd TIMESTAMPTZ;
BEGIN
  SELECT is_active, updated_at INTO v_act, v_upd FROM public.organizations WHERE id = 'a2000000-0000-0000-0000-000000000001';
  IF v_act IS DISTINCT FROM false OR v_upd < '2020-01-01'::timestamptz THEN
    RAISE EXCEPTION 'fn_sync_organization_active_status failed or shadowed';
  END IF;
END $$;
UPDATE public.organizations SET status = 'Active' WHERE id = 'a2000000-0000-0000-0000-000000000001';

INSERT INTO public.departments (id, organization_id, code, name, is_active)
VALUES ('a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'ENG', 'Engineering', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
  ('a1000000-0000-0000-0000-000000000001', NULL, NULL, 'WP-A SuperAdmin', 'wpa-super@pg17.test', true, false, true),
  ('a1000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001', 'WP-A Admin', 'wpa-admin@pg17.test', false, true, true),
  ('a1000000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001', 'WP-A Emp', 'wpa-emp@pg17.test', false, false, true),
  ('a1000000-0000-0000-0000-000000000099', 'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001', 'WP-A NonAdmin', 'wpa-nonadmin@pg17.test', false, false, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
  ('a4000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'ORG_ADMIN', 'Org Admin', 'CUSTOM', true),
  ('a4000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000001', 'EMPLOYEE', 'Employee', 'CUSTOM', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
  ('a2000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001', false, true),
  ('a2000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000003', 'a4000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001', false, true)
ON CONFLICT (organization_id, user_id) DO NOTHING;

INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by) VALUES
  ('a2000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000001'),
  ('a2000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000003', 'a4000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000002')
ON CONFLICT (organization_id, user_id) DO NOTHING;

-- Test 2: create_organization_onboarding_invitation ignores pg_temp.profiles & pg_temp.lower/clock_timestamp
DO $$
DECLARE v_exp TIMESTAMPTZ; v_saved_email TEXT;
BEGIN
  -- Non-SuperAdmin user who exists in pg_temp.profiles as is_super_admin=true MUST be rejected
  BEGIN
    PERFORM public.create_organization_onboarding_invitation(
      'a1000000-0000-0000-0000-000000000099',
      'NewOwner@PG17.Test',
      repeat('a', 64)
    );
    RAISE EXCEPTION 'SECURITY FAILURE: pg_temp.profiles shadowed public.profiles!';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- Expected 42501
  END;

  -- Real SuperAdmin succeeds and stores real lower(btrim(email)) + real clock_timestamp()
  v_exp := public.create_organization_onboarding_invitation(
    'a1000000-0000-0000-0000-000000000001',
    '  NewOwner@PG17.Test  ',
    repeat('b', 64)
  );
  SELECT invited_email INTO v_saved_email
  FROM public.organization_onboarding_invitations WHERE token_hash = repeat('b', 64);
  IF v_saved_email <> 'newowner@pg17.test' OR v_exp < '2020-01-01'::timestamptz THEN
    RAISE EXCEPTION 'create_organization_onboarding_invitation shadowed: email=%, exp=%', v_saved_email, v_exp;
  END IF;
END $$;

-- Test 3: create_organization_member_invitation + enforce_member_invitation_role_eligibility + is_active_org_admin_for_user
DO $$
DECLARE v_exp TIMESTAMPTZ; v_saved_email TEXT;
BEGIN
  -- Non-admin user in pg_temp.profiles MUST be rejected
  BEGIN
    PERFORM public.create_organization_member_invitation(
      'a1000000-0000-0000-0000-000000000099',
      'a2000000-0000-0000-0000-000000000001',
      'invitee@pg17.test',
      'a3000000-0000-0000-0000-000000000001',
      'a4000000-0000-0000-0000-000000000002',
      repeat('c', 64)
    );
    RAISE EXCEPTION 'SECURITY FAILURE: non-admin allowed to invite!';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- Expected 42501
  END;

  -- Inviting privileged ORG_ADMIN role MUST be rejected even with pg_temp.upper() returning EMPLOYEE
  BEGIN
    PERFORM public.create_organization_member_invitation(
      'a1000000-0000-0000-0000-000000000002',
      'a2000000-0000-0000-0000-000000000001',
      'invitee@pg17.test',
      'a3000000-0000-0000-0000-000000000001',
      'a4000000-0000-0000-0000-000000000001',
      repeat('d', 64)
    );
    RAISE EXCEPTION 'SECURITY FAILURE: ORG_ADMIN invitation allowed!';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- Expected 42501
  END;

  -- Valid EMPLOYEE invitation succeeds and triggers enforce_member_invitation_role_eligibility
  v_exp := public.create_organization_member_invitation(
    'a1000000-0000-0000-0000-000000000002',
    'a2000000-0000-0000-0000-000000000001',
    '  ValidEmp@PG17.Test ',
    'a3000000-0000-0000-0000-000000000001',
    'a4000000-0000-0000-0000-000000000002',
    repeat('e', 64)
  );
  SELECT invited_email INTO v_saved_email
  FROM public.organization_member_invitations WHERE token_hash = repeat('e', 64);
  IF v_saved_email <> 'validemp@pg17.test' OR v_exp < '2020-01-01'::timestamptz THEN
    RAISE EXCEPTION 'create_organization_member_invitation shadowed: email=%, exp=%', v_saved_email, v_exp;
  END IF;
END $$;

-- Test 4: reject_superadmin_role_assignment trigger (ignores pg_temp.upper)
DO $$
DECLARE v_sa_role_id UUID;
BEGIN
  SELECT id INTO v_sa_role_id FROM public.roles WHERE pg_catalog.upper(code) = 'SUPER_ADMIN' LIMIT 1;
  IF v_sa_role_id IS NULL THEN
    RAISE EXCEPTION 'Seeded SUPER_ADMIN role not found';
  END IF;
  BEGIN
    INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
    VALUES ('a2000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000099', v_sa_role_id, 'a1000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'SECURITY FAILURE: SUPER_ADMIN role assignment allowed!';
  EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN
    NULL; -- Expected 42501 from reject_superadmin_role_assignment
  END;
END $$;

-- Test 5: reject_superadmin_role_code_with_assignments + prevent_assigned_role_identity_or_scope_change + normalize_organization_role_code
DO $$
BEGIN
  -- Attempt to rename assigned EMPLOYEE role to SUPER_ADMIN -> MUST fail with 42501
  BEGIN
    UPDATE public.roles SET code = 'SUPER_ADMIN' WHERE id = 'a4000000-0000-0000-0000-000000000002';
    RAISE EXCEPTION 'SECURITY FAILURE: assigned role renamed to SUPER_ADMIN!';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- Expected 42501
  END;

  -- Attempt to rename assigned EMPLOYEE role to ORG_ADMIN -> MUST fail with 42501 (prevent_assigned_role_identity_or_scope_change)
  BEGIN
    UPDATE public.roles SET code = 'ORG_ADMIN' WHERE id = 'a4000000-0000-0000-0000-000000000002';
    RAISE EXCEPTION 'SECURITY FAILURE: assigned role renamed to ORG_ADMIN!';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- Expected 42501
  END;

  -- Non-protected rename on assigned EMPLOYEE role -> MUST succeed
  UPDATE public.roles SET code = 'STAFF_MEMBER' WHERE id = 'a4000000-0000-0000-0000-000000000002';
END $$;

-- Test 6: Verify authenticated role cannot directly invoke invitation RPCs
SET LOCAL ROLE paypulse_app_auth;
DO $$
BEGIN
  BEGIN
    PERFORM public.create_organization_onboarding_invitation(
      'a1000000-0000-0000-0000-000000000001',
      'blocked@pg17.test',
      repeat('f', 64)
    );
    RAISE EXCEPTION 'SECURITY FAILURE: authenticated role executed create_organization_onboarding_invitation!';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- Expected 42501
  END;
END $$;
RESET ROLE;

ROLLBACK;
SELECT 'ALL_WP_A_FUNCTIONAL_AND_SHADOWING_TESTS_PASSED';
`;

const funcRes = runPsql(cleanFunctionalSql);
assert(funcRes.exitCode === 0 && funcRes.stdout.includes('ALL_WP_A_FUNCTIONAL_AND_SHADOWING_TESTS_PASSED'), `Functional/shadowing suite failed:\nSTDOUT: ${funcRes.stdout}\nSTDERR: ${funcRes.stderr}`);
console.log('  [PASS] Functional, Authorization, Trigger & pg_temp Shadowing Resistance Suite');
console.log('\nALL WP-A SECURITY DEFINER HARDENING TESTS PASSED.');
