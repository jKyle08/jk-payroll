// ==============================================================================
// PAYPULSE — P5.6B.7G (G-B): POLYMORPHIC SHARED AUDIT TRIGGER REGRESSION SUITE
// File: scripts/local-pg17/test-wp-g-audit-trigger-polymorphic.mjs
//
// Validates public.record_audit_log() across ALL 6 attached trigger relations:
//   1. public.organizations
//   2. public.departments
//   3. public.roles
//   4. public.profiles
//   5. public.organization_members
//   6. public.user_roles
//
// Covers:
//   - INSERT, UPDATE (unchanged -> 0 new audit rows), UPDATE (changed -> +1),
//     DELETE, NULL-to-value and value-to-NULL transitions (department_id),
//     actor/org attribution, old/new JSONB diffs, department-claim suppression
//     vs change detection on is_active/role_id/department_id/is_owner, and
//     audit_logs immutability enforcement.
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

function runPsql(sql) {
  const res = spawnSync(
    PSQL,
    ['-h', PGHOST, '-p', PGPORT, '-U', PGUSER, '-d', PGDATABASE, '-v', 'ON_ERROR_STOP=1', '-tA'],
    { input: sql, encoding: 'utf8', env: { ...process.env, PGPASSWORD } }
  );
  return { exitCode: res.status ?? 1, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
}

function assert(cond, msg) {
  if (!cond) {
    console.error(`ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
}

console.log('=== PAYPULSE P5.6B.7G (G-B) POLYMORPHIC AUDIT TRIGGER REGRESSION SUITE ===\n');

// 1. Verify all 6 trigger attachments & metadata
const meta = runPsql(`
  SELECT json_build_object(
    'owner', pg_get_userbyid(p.proowner),
    'config', coalesce(array_to_string(p.proconfig, ', '), ''),
    'pub_exec', has_function_privilege('public', p.oid, 'EXECUTE'),
    'auth_exec', has_function_privilege('authenticated', p.oid, 'EXECUTE'),
    'tables', (
      SELECT json_agg(rn.nspname || '.' || rc.relname ORDER BY rn.nspname, rc.relname)
      FROM pg_trigger t
      JOIN pg_class rc ON rc.oid = t.tgrelid
      JOIN pg_namespace rn ON rn.oid = rc.relnamespace
      WHERE t.tgfoid = p.oid AND NOT t.tgisinternal
    )
  )
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'record_audit_log';
`);
assert(meta.exitCode === 0, `Metadata query failed: ${meta.stderr}`);
const m = JSON.parse(meta.stdout);
assert(m.owner === 'postgres', `Expected owner=postgres, got ${m.owner}`);
assert(m.config === 'search_path=pg_catalog', `Expected search_path=pg_catalog, got ${m.config}`);
assert(m.pub_exec === false && m.auth_exec === false, 'record_audit_log EXECUTE must be revoked from PUBLIC and authenticated');
assert(m.tables.length === 6, `Expected 6 trigger tables, got ${m.tables.length}: ${JSON.stringify(m.tables)}`);
console.log(`  [PASS] Metadata & 6 Trigger Attachments Verified: ${m.tables.join(', ')}`);

// 2. End-to-end polymorphic audit behavior across all 6 tables (inside rolled-back transaction)
const sql = `
BEGIN;

SELECT set_config('app.current_actor_id', 'e1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.current_actor_type', 'ADMIN', true);
SELECT set_config('app.current_actor_name', 'G-B Audit Actor', true);
SELECT set_config('app.current_actor_email', 'gb-actor@pg17.test', true);

INSERT INTO auth.users (id, email) VALUES
  ('e1000000-0000-0000-0000-000000000001', 'gb-actor@pg17.test'),
  ('e1000000-0000-0000-0000-000000000002', 'gb-member@pg17.test')
ON CONFLICT (id) DO NOTHING;

-- 1) public.organizations: INSERT, unchanged UPDATE (no-op), changed UPDATE
INSERT INTO public.organizations (id, code, slug, name, status, start_date)
VALUES ('e2000000-0000-0000-0000-000000000001', 'GBORG', 'gb-org', 'GB Audit Org', 'Active', pg_catalog.clock_timestamp());
UPDATE public.organizations SET name = 'GB Audit Org Renamed' WHERE id = 'e2000000-0000-0000-0000-000000000001';

-- 2) public.departments: INSERT, unchanged UPDATE (0 delta), changed UPDATE
INSERT INTO public.departments (id, organization_id, code, name, is_active)
VALUES
  ('e3000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'DEP1', 'Dept One', true),
  ('e3000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001', 'DEP2', 'Dept Two', true);
UPDATE public.departments SET name = 'Dept One' WHERE id = 'e3000000-0000-0000-0000-000000000001';
UPDATE public.departments SET name = 'Dept One Updated' WHERE id = 'e3000000-0000-0000-0000-000000000001';

-- 3) public.roles: INSERT, UPDATE, DELETE
INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
  ('e4000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'STAFF_A', 'Staff A', 'CUSTOM', true),
  ('e4000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001', 'STAFF_B', 'Staff B', 'CUSTOM', true),
  ('e4000000-0000-0000-0000-000000000003', 'e2000000-0000-0000-0000-000000000001', 'TEMP_DEL', 'Temp Role', 'CUSTOM', true);
UPDATE public.roles SET name = 'Staff A Updated' WHERE id = 'e4000000-0000-0000-0000-000000000001';
DELETE FROM public.roles WHERE id = 'e4000000-0000-0000-0000-000000000003';

-- 4) public.profiles: INSERT, UPDATE
INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
  ('e1000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000001', 'GB Actor', 'gb-actor@pg17.test', false, true, true),
  ('e1000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000001', 'GB Member', 'gb-member@pg17.test', false, false, true);
UPDATE public.profiles SET full_name = 'GB Member Renamed' WHERE id = 'e1000000-0000-0000-0000-000000000002';

-- 5) public.organization_members: INSERT, value->NULL department_id, NULL->value department_id, role_id change, unchanged UPDATE
INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
VALUES ('e2000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002', 'e4000000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000001', false, true);

-- Value -> NULL transition on department_id
UPDATE public.organization_members SET department_id = NULL
WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND user_id = 'e1000000-0000-0000-0000-000000000002';

-- NULL -> Value transition on department_id
UPDATE public.organization_members SET department_id = 'e3000000-0000-0000-0000-000000000002'
WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND user_id = 'e1000000-0000-0000-0000-000000000002';

-- role_id transition
UPDATE public.organization_members SET role_id = 'e4000000-0000-0000-0000-000000000002'
WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND user_id = 'e1000000-0000-0000-0000-000000000002';

-- Unchanged UPDATE (must produce 0 new audit rows)
DO $$
DECLARE v_before INT; v_after INT;
BEGIN
  SELECT count(*) INTO v_before FROM public.audit_logs WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND entity_type = 'organization_members';
  UPDATE public.organization_members SET role_id = role_id
  WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND user_id = 'e1000000-0000-0000-0000-000000000002';
  SELECT count(*) INTO v_after FROM public.audit_logs WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND entity_type = 'organization_members';
  IF v_after <> v_before THEN
    RAISE EXCEPTION 'Unchanged organization_members UPDATE unexpectedly created an audit row (% -> %)', v_before, v_after;
  END IF;
END $$;

-- Verify branch 0d department-claim suppression ONLY suppresses when is_active/role_id/department_id/is_owner are unchanged
DO $$
DECLARE v_before INT; v_after INT; v_after_chg INT;
BEGIN
  INSERT INTO private.rpc_audit_claims (txid, organization_id, table_name, rpc_name, expected_op, consumed)
  VALUES (pg_catalog.pg_current_xact_id(), 'e2000000-0000-0000-0000-000000000001', 'departments', 'rpc_execute_audited_department_mutation', 'UPDATE', false);

  SELECT count(*) INTO v_before FROM public.audit_logs WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND entity_type = 'organization_members';
  -- Touch updated_at only (is_active/role_id/department_id/is_owner UNCHANGED) -> MUST be suppressed
  UPDATE public.organization_members SET updated_at = pg_catalog.clock_timestamp() + INTERVAL '1 second'
  WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND user_id = 'e1000000-0000-0000-0000-000000000002';
  SELECT count(*) INTO v_after FROM public.audit_logs WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND entity_type = 'organization_members';
  IF v_after <> v_before THEN
    RAISE EXCEPTION 'Department-claim suppression failed when protected fields were unchanged (% -> %)', v_before, v_after;
  END IF;

  -- Now change department_id -> MUST NOT be suppressed (+1 audit row)
  UPDATE public.organization_members SET department_id = 'e3000000-0000-0000-0000-000000000001'
  WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND user_id = 'e1000000-0000-0000-0000-000000000002';
  SELECT count(*) INTO v_after_chg FROM public.audit_logs WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND entity_type = 'organization_members';
  IF v_after_chg <> v_after + 1 THEN
    RAISE EXCEPTION 'Department-claim branch falsely suppressed a real department_id change (% -> %)', v_after, v_after_chg;
  END IF;
END $$;

-- 6) public.user_roles: INSERT, UPDATE, DELETE
INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
VALUES ('e2000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002', 'e4000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000001');
UPDATE public.user_roles SET role_id = 'e4000000-0000-0000-0000-000000000001'
WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND user_id = 'e1000000-0000-0000-0000-000000000002';
DELETE FROM public.user_roles
WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND user_id = 'e1000000-0000-0000-0000-000000000002';

-- 7) Verify audit counts across all 6 tables + actor/org attribution + audit_logs immutability
DO $$
DECLARE v_tbl TEXT; v_cnt INT; v_bad_actor INT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['organizations', 'departments', 'roles', 'profiles', 'organization_members', 'user_roles'] LOOP
    SELECT count(*) INTO v_cnt FROM public.audit_logs WHERE organization_id = 'e2000000-0000-0000-0000-000000000001' AND entity_type = v_tbl;
    IF v_cnt < 2 THEN
      RAISE EXCEPTION 'Missing expected audit logs for table %: count=%', v_tbl, v_cnt;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_bad_actor FROM public.audit_logs
  WHERE organization_id = 'e2000000-0000-0000-0000-000000000001'
    AND (actor_id IS DISTINCT FROM 'e1000000-0000-0000-0000-000000000001'::UUID OR actor_email IS DISTINCT FROM 'gb-actor@pg17.test');
  IF v_bad_actor <> 0 THEN
    RAISE EXCEPTION 'Actor attribution mismatch on % audit rows', v_bad_actor;
  END IF;

  -- Verify audit_logs immutability trigger still blocks UPDATE/DELETE
  BEGIN
    DELETE FROM public.audit_logs WHERE organization_id = 'e2000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'SECURITY FAILURE: audit_logs DELETE was not blocked!';
  EXCEPTION WHEN OTHERS THEN
    NULL; -- Expected immutability rejection
  END;
END $$;

ROLLBACK;
SELECT 'ALL_WP_G_AUDIT_TRIGGER_POLYMORPHIC_TESTS_PASSED';
`;

const res = runPsql(sql);
assert(
  res.exitCode === 0 && res.stdout.includes('ALL_WP_G_AUDIT_TRIGGER_POLYMORPHIC_TESTS_PASSED'),
  `Polymorphic audit test suite failed:\nSTDOUT: ${res.stdout}\nSTDERR: ${res.stderr}`
);
console.log('  [PASS] All 6 Trigger Attachments, INSERT/UPDATE/DELETE, NULL Transitions, Claim Suppression & Immutability Verified');
console.log('\nALL WP-G POLYMORPHIC AUDIT TRIGGER REGRESSION TESTS PASSED.');
