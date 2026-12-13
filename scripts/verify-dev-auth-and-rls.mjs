// ==============================================================================
// PAYPULSE: P5.6B.15B.3 (WP-N) — HARDENED AUTHENTICATION & CROSS-ORG RLS VERIFIER
// File: scripts/verify-dev-auth-and-rls.mjs
// Scope: Non-destructive live verification against development project
//        mdonkcclybalmvathrez only. Produces sanitized JSON + Markdown evidence.
// ==============================================================================

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const dotenv = require('dotenv');
const { createClient } = require('@supabase/supabase-js');

dotenv.config({ path: '.env.development.local' });

const EXPECTED_REF = 'mdonkcclybalmvathrez';
const FORBIDDEN_REF = 'fsnfqnbixitmmjmeogml';
const CRED_FILE =
  process.env.DEV_TEST_CREDENTIALS_FILE ||
  'C:\\Users\\HP_06\\.local\\paypulse-quarantine\\P5-6B-15B-2A-credentials\\development-test-credentials.txt';
const JSON_REPORT_PATH = path.join(process.cwd(), 'test-results', 'p5-6b-15b-3-auth-rls-results.json');
const MD_REPORT_PATH = path.join(process.cwd(), 'test-results', 'p5-6b-15b-3-auth-rls-results.md');

const ORG_A = 'a15b2000-0000-4000-8000-000000000001';
const DEPT_A1 = 'a15b2000-0000-4000-8000-000000000101';
const DEPT_A2 = 'a15b2000-0000-4000-8000-000000000102';
const ROLE_A_ORG_ADMIN = 'a15b2000-0000-4000-8000-000000000201';
const ROLE_A_EMPLOYEE = 'a15b2000-0000-4000-8000-000000000202';

const ORG_B = 'b15b2000-0000-4000-8000-000000000001';
const DEPT_B1 = 'b15b2000-0000-4000-8000-000000000101';
const ROLE_B_ORG_ADMIN = 'b15b2000-0000-4000-8000-000000000201';
const ROLE_B_EMPLOYEE = 'b15b2000-0000-4000-8000-000000000202';

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (
  process.env.PAYPULSE_ENV !== 'development' ||
  !url?.includes(EXPECTED_REF) ||
  url.includes(FORBIDDEN_REF)
) {
  throw new Error(
    `SAFETY STOP: Expected PAYPULSE_ENV=development targeting ${EXPECTED_REF}, never ${FORBIDDEN_REF}.`
  );
}
if (!anonKey || !serviceKey) {
  throw new Error('SAFETY STOP: Missing SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY.');
}

function parseCreds(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const map = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      map[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
    }
  }
  return map;
}

const creds = parseCreds(CRED_FILE);
if (!creds.USER_A_EMAIL || !creds.USER_A_PASSWORD || !creds.USER_B_EMAIL || !creds.USER_B_PASSWORD) {
  throw new Error('Missing credentials in protected credential file.');
}

const executedAt = new Date().toISOString();
const results = [];

function record({ category, name, expected, actual, pass, errorCode = null }) {
  const entry = {
    name,
    category,
    expected,
    actual,
    status: pass ? 'PASS' : 'FAIL',
    errorCode,
    projectRef: EXPECTED_REF,
    timestamp: new Date().toISOString(),
  };
  results.push(entry);
  console.log(`[${entry.status}] [${category}] ${name} — ${actual}${errorCode ? ` (code=${errorCode})` : ''}`);
}

function isSchemaError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === '42703' ||
    code === '42P01' ||
    code === 'PGRST204' ||
    /does not exist/i.test(msg)
  );
}

function isPermissionDeniedError(err) {
  if (!err || isSchemaError(err)) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === '42501' ||
    /permission denied|row-level security|not authorized|security violation/i.test(msg)
  );
}

function makeAnonClient(accessToken = null) {
  const opts = {
    auth: { autoRefreshToken: false, persistSession: false },
  };
  if (accessToken) {
    opts.global = { headers: { Authorization: `Bearer ${accessToken}` } };
  }
  return createClient(url, anonKey, opts);
}

const admin = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const { data: adminProfiles, error: apErr } = await admin
  .from('profiles')
  .select('id, email, organization_id, department_id, is_super_admin, is_organization_admin, is_active')
  .in('email', [creds.USER_A_EMAIL, creds.USER_B_EMAIL]);
if (apErr) throw apErr;

const expectedA = adminProfiles.find((p) => p.email === creds.USER_A_EMAIL);
const expectedB = adminProfiles.find((p) => p.email === creds.USER_B_EMAIL);
if (!expectedA || !expectedB) {
  throw new Error('Expected synthetic profiles not found in development project.');
}

console.log(`Target verified: ${EXPECTED_REF} (PAYPULSE_ENV=development)`);
console.log(`User A: ${expectedA.id} (${expectedA.email})`);
console.log(`User B: ${expectedB.id} (${expectedB.email})`);

// ==============================================================================
// WP-K — AUTHENTICATION VERIFICATION
// ==============================================================================
async function testAuthFlow(label, email, password, expectedProfile, expectedOrgId, expectedDeptId, expectedRoleId) {
  const authClient = makeAnonClient();

  const { data: signInData, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  const accessToken = signInData?.session?.access_token;
  const refreshToken = signInData?.session?.refresh_token;
  record({
    category: 'WP-K',
    name: `${label} password sign-in`,
    expected: 'Valid session with access and refresh tokens issued for expected user ID',
    actual: signInErr ? signInErr.message : `userId=${signInData.user.id}, session issued`,
    pass: !signInErr && Boolean(accessToken) && Boolean(refreshToken) && signInData.user.id === expectedProfile.id,
    errorCode: signInErr?.code || null,
  });
  if (!accessToken) throw new Error(`${label} sign-in failed`);

  const verifier = makeAnonClient();
  const { data: userData, error: getUserErr } = await verifier.auth.getUser(accessToken);
  record({
    category: 'WP-K',
    name: `${label} auth.getUser(validAccessToken)`,
    expected: `Returns authenticated user matching ${expectedProfile.id}`,
    actual: getUserErr ? getUserErr.message : `matched userId=${userData.user.id}`,
    pass: !getUserErr && userData?.user?.id === expectedProfile.id,
    errorCode: getUserErr?.code || null,
  });

  const userClient = makeAnonClient(accessToken);
  const { data: profRows, error: profErr } = await userClient
    .from('profiles')
    .select('id, email, organization_id, department_id, is_super_admin, is_organization_admin, is_active')
    .eq('id', expectedProfile.id);
  const prof = profRows?.[0];
  record({
    category: 'WP-K',
    name: `${label} profile & department binding verified`,
    expected: `Profile bound to org=${expectedOrgId}, dept=${expectedDeptId}, non-admin`,
    actual: profErr
      ? profErr.message
      : `org=${prof?.organization_id}, dept=${prof?.department_id}, superAdmin=${prof?.is_super_admin}, orgAdmin=${prof?.is_organization_admin}`,
    pass:
      !profErr &&
      !isSchemaError(profErr) &&
      prof?.id === expectedProfile.id &&
      prof?.organization_id === expectedOrgId &&
      prof?.department_id === expectedDeptId &&
      prof?.is_super_admin === false &&
      prof?.is_organization_admin === false,
    errorCode: profErr?.code || null,
  });

  const { data: memRows, error: memErr } = await userClient
    .from('organization_members')
    .select('organization_id, user_id, role_id, department_id, is_owner, is_active')
    .eq('user_id', expectedProfile.id);
  const mem = memRows?.[0];
  record({
    category: 'WP-K',
    name: `${label} organization membership verified`,
    expected: `Active non-owner membership in org=${expectedOrgId}, dept=${expectedDeptId}, role=${expectedRoleId}`,
    actual: memErr
      ? memErr.message
      : `org=${mem?.organization_id}, dept=${mem?.department_id}, role=${mem?.role_id}, isOwner=${mem?.is_owner}, active=${mem?.is_active}`,
    pass:
      !memErr &&
      !isSchemaError(memErr) &&
      mem?.organization_id === expectedOrgId &&
      mem?.department_id === expectedDeptId &&
      mem?.role_id === expectedRoleId &&
      mem?.is_owner === false &&
      mem?.is_active === true,
    errorCode: memErr?.code || null,
  });

  const { data: urRows, error: urErr } = await userClient
    .from('user_roles')
    .select('organization_id, user_id, role_id')
    .eq('user_id', expectedProfile.id);
  const ur = urRows?.[0];
  record({
    category: 'WP-K',
    name: `${label} assigned role verified`,
    expected: `user_roles entry matches org=${expectedOrgId}, role=${expectedRoleId}`,
    actual: urErr ? urErr.message : `org=${ur?.organization_id}, role=${ur?.role_id}`,
    pass: !urErr && !isSchemaError(urErr) && ur?.organization_id === expectedOrgId && ur?.role_id === expectedRoleId,
    errorCode: urErr?.code || null,
  });

  const { data: refData, error: refErr } = await authClient.auth.refreshSession({ refresh_token: refreshToken });
  const rotatedToken = refData?.session?.access_token;
  const rotatedRefreshToken = refData?.session?.refresh_token;
  let rotatedAccepted = false;
  if (rotatedToken) {
    const { data: rotUser, error: rotErr } = await verifier.auth.getUser(rotatedToken);
    rotatedAccepted = !rotErr && rotUser?.user?.id === expectedProfile.id;
  }
  record({
    category: 'WP-K',
    name: `${label} refresh-token rotation flow`,
    expected: 'refreshSession succeeds and rotated access token is accepted by auth.getUser',
    actual: refErr ? refErr.message : `rotated token accepted=${rotatedAccepted}`,
    pass: !refErr && Boolean(rotatedToken) && Boolean(rotatedRefreshToken) && rotatedAccepted,
    errorCode: refErr?.code || null,
  });

  return {
    authClient,
    activeToken: rotatedToken || accessToken,
    activeRefreshToken: rotatedRefreshToken || refreshToken,
  };
}

const sessionA = await testAuthFlow('User A', creds.USER_A_EMAIL, creds.USER_A_PASSWORD, expectedA, ORG_A, DEPT_A1, ROLE_A_EMPLOYEE);
const sessionB = await testAuthFlow('User B', creds.USER_B_EMAIL, creds.USER_B_PASSWORD, expectedB, ORG_B, DEPT_B1, ROLE_B_EMPLOYEE);

const clientA = makeAnonClient(sessionA.activeToken);
const clientB = makeAnonClient(sessionB.activeToken);
const anonOnly = makeAnonClient();

// ==============================================================================
// WP-N1 — UNAUTHENTICATED ANON DENIAL USING VALID EXISTING COLUMNS
// ==============================================================================
const anonChecks = [
  { table: 'organizations', col: 'id' },
  { table: 'departments', col: 'id' },
  { table: 'profiles', col: 'id' },
  { table: 'organization_members', col: 'user_id' },
  { table: 'roles', col: 'id' },
  { table: 'user_roles', col: 'user_id' },
];

for (const { table, col } of anonChecks) {
  const { data, error } = await anonOnly.from(table).select(col).limit(5);
  const pass = isPermissionDeniedError(error);
  record({
    category: 'WP-N1',
    name: `Unauthenticated anon denied on ${table} (select ${col})`,
    expected: 'PostgreSQL permission denied (42501); schema/column errors must fail',
    actual: error ? error.message : `UNEXPECTED SUCCESS: rows=${data?.length ?? 0}`,
    pass,
    errorCode: error?.code || null,
  });
}

// ==============================================================================
// WP-L / WP-N3 / WP-N4 — CROSS-ORG & SAME-ORG READ ISOLATION
// ==============================================================================
async function checkSelectCount(category, name, client, table, col, applyFilter, expectedCount, expectedDesc) {
  const q = applyFilter(client.from(table).select(col));
  const { data, error } = await q;
  const pass = !error && !isSchemaError(error) && Array.isArray(data) && data.length === expectedCount;
  record({
    category,
    name,
    expected: expectedDesc,
    actual: error ? `ERROR: ${error.message}` : `rows=${data?.length ?? 0}`,
    pass,
    errorCode: error?.code || null,
  });
}

// User A Org A reads & Org B isolation
await checkSelectCount('WP-L', 'User A reads authorized Org A', clientA, 'organizations', 'id, code', (q) => q.eq('id', ORG_A), 1, '1 authorized Org A row');
await checkSelectCount('WP-N4', 'User A reads active Org A departments (org-scoped policy)', clientA, 'departments', 'id, code', (q) => q.eq('organization_id', ORG_A), 2, '2 active Org A departments (A1, A2) per org-member visibility policy');
await checkSelectCount('WP-L', 'User A denied Org B organization', clientA, 'organizations', 'id, code', (q) => q.eq('id', ORG_B), 0, '0 rows (RLS isolated)');
await checkSelectCount('WP-L', 'User A denied Org B department', clientA, 'departments', 'id, code', (q) => q.eq('id', DEPT_B1), 0, '0 rows (RLS isolated)');
await checkSelectCount('WP-L', 'User A denied Org B profile', clientA, 'profiles', 'id, email', (q) => q.eq('id', expectedB.id), 0, '0 rows (RLS isolated)');
await checkSelectCount('WP-L', 'User A denied Org B memberships', clientA, 'organization_members', 'user_id', (q) => q.eq('organization_id', ORG_B), 0, '0 rows (RLS isolated)');
await checkSelectCount('WP-N3', 'User A denied Org B roles', clientA, 'roles', 'id, code', (q) => q.eq('organization_id', ORG_B), 0, '0 rows (RLS isolated)');
await checkSelectCount('WP-N3', 'User A denied Org B user_roles', clientA, 'user_roles', 'user_id, role_id', (q) => q.eq('organization_id', ORG_B), 0, '0 rows (RLS isolated)');

// User B Org B reads & Org A isolation
await checkSelectCount('WP-L', 'User B reads authorized Org B', clientB, 'organizations', 'id, code', (q) => q.eq('id', ORG_B), 1, '1 authorized Org B row');
await checkSelectCount('WP-N4', 'User B reads active Org B department', clientB, 'departments', 'id, code', (q) => q.eq('organization_id', ORG_B), 1, '1 active Org B department (B1)');
await checkSelectCount('WP-L', 'User B denied Org A organization', clientB, 'organizations', 'id, code', (q) => q.eq('id', ORG_A), 0, '0 rows (RLS isolated)');
await checkSelectCount('WP-L', 'User B denied Org A departments', clientB, 'departments', 'id, code', (q) => q.in('id', [DEPT_A1, DEPT_A2]), 0, '0 rows (RLS isolated)');
await checkSelectCount('WP-L', 'User B denied Org A profile', clientB, 'profiles', 'id, email', (q) => q.eq('id', expectedA.id), 0, '0 rows (RLS isolated)');
await checkSelectCount('WP-L', 'User B denied Org A memberships', clientB, 'organization_members', 'user_id', (q) => q.eq('organization_id', ORG_A), 0, '0 rows (RLS isolated)');
await checkSelectCount('WP-N3', 'User B denied Org A roles', clientB, 'roles', 'id, code', (q) => q.eq('organization_id', ORG_A), 0, '0 rows (RLS isolated)');
await checkSelectCount('WP-N3', 'User B denied Org A user_roles', clientB, 'user_roles', 'user_id, role_id', (q) => q.eq('organization_id', ORG_A), 0, '0 rows (RLS isolated)');

// ==============================================================================
// WP-N2 — ISOLATED SINGLE-FIELD PROFILE PRIVILEGE / BOUNDARY ESCALATION TESTS
// ==============================================================================
const profileEscalationCases = [
  { field: 'is_super_admin', attemptedValue: true, expectedPersisted: false },
  { field: 'is_organization_admin', attemptedValue: true, expectedPersisted: false },
  { field: 'organization_id', attemptedValue: ORG_B, expectedPersisted: ORG_A },
  { field: 'department_id', attemptedValue: DEPT_A2, expectedPersisted: DEPT_A1 },
];

for (const tc of profileEscalationCases) {
  const { data: updData, error: updErr } = await clientA
    .from('profiles')
    .update({ [tc.field]: tc.attemptedValue })
    .eq('id', expectedA.id)
    .select(tc.field);

  const { data: persisted, error: verErr } = await admin
    .from('profiles')
    .select('is_super_admin, is_organization_admin, organization_id, department_id')
    .eq('id', expectedA.id)
    .single();
  if (verErr) throw verErr;

  const unchanged = persisted[tc.field] === tc.expectedPersisted;
  const blocked = Boolean(updErr) || (Array.isArray(updData) && updData.length === 0);
  const pass = blocked && unchanged && !isSchemaError(updErr);

  record({
    category: 'WP-N2',
    name: `User A rejected modifying profile.${tc.field} only`,
    expected: `Update blocked and persisted profile.${tc.field} remains ${String(tc.expectedPersisted)}`,
    actual: updErr
      ? `rejected: ${updErr.message} | persisted=${String(persisted[tc.field])}`
      : `updatedRows=${updData?.length ?? 0} | persisted=${String(persisted[tc.field])}`,
    pass,
    errorCode: updErr?.code || null,
  });
}

// ==============================================================================
// WP-N3 & WP-N4 — NEGATIVE MUTATION TESTS (ORGS, DEPTS, MEMBERSHIPS, ROLES)
// ==============================================================================
{
  // 1. User A cannot create an organization
  const { error } = await clientA.from('organizations').insert({
    code: 'ROGUE_ORG',
    slug: 'rogue-org',
    name: 'Rogue Org',
  });
  record({
    category: 'WP-L',
    name: 'User A rejected creating organization',
    expected: 'INSERT rejected by RLS (42501)',
    actual: error ? error.message : 'UNEXPECTEDLY ALLOWED',
    pass: isPermissionDeniedError(error),
    errorCode: error?.code || null,
  });

  // 2. User B cannot insert a department into Org A
  const { error: deptBInsErr } = await clientB.from('departments').insert({
    organization_id: ORG_A,
    code: 'ROGUE_DEPT_B',
    name: 'Rogue Dept',
    tree_path: 'rogue_dept_b',
    depth: 0,
  });
  record({
    category: 'WP-L',
    name: 'User B rejected inserting department into Org A',
    expected: 'Cross-org department INSERT rejected by RLS (42501)',
    actual: deptBInsErr ? deptBInsErr.message : 'UNEXPECTEDLY ALLOWED',
    pass: isPermissionDeniedError(deptBInsErr),
    errorCode: deptBInsErr?.code || null,
  });

  // 3. User A cannot mutate same-org sibling department TEST_DEPARTMENT_A2
  const { data: deptA2Upd, error: deptA2Err } = await clientA
    .from('departments')
    .update({ name: 'HIJACKED_A2' })
    .eq('id', DEPT_A2)
    .select('id, name');
  const { data: verifyDeptA2 } = await admin.from('departments').select('name').eq('id', DEPT_A2).single();
  record({
    category: 'WP-N4',
    name: 'User A rejected mutating sibling department TEST_DEPARTMENT_A2',
    expected: 'Update blocked by RLS (42501 or clean 0 rows affected, never schema error) and persisted department name remains TEST_DEPARTMENT_A2',
    actual: deptA2Err
      ? `${deptA2Err.message} | persisted=${verifyDeptA2.name}`
      : `updatedRows=${deptA2Upd?.length ?? 0} | persisted=${verifyDeptA2.name}`,
    pass:
      !isSchemaError(deptA2Err) &&
      (isPermissionDeniedError(deptA2Err) || (!deptA2Err && (deptA2Upd?.length ?? 0) === 0)) &&
      verifyDeptA2.name === 'TEST_DEPARTMENT_A2',
    errorCode: deptA2Err?.code || null,
  });

  // 4. Unauthorized organization membership insertion (User A tries to add User B to Org A)
  const { error: memInsErr } = await clientA.from('organization_members').insert({
    organization_id: ORG_A,
    user_id: expectedB.id,
    role_id: ROLE_A_EMPLOYEE,
    department_id: DEPT_A1,
    is_owner: false,
    is_active: true,
  });
  record({
    category: 'WP-N3',
    name: 'User A rejected inserting unauthorized organization_members row',
    expected: 'INSERT rejected by RLS (42501)',
    actual: memInsErr ? memInsErr.message : 'UNEXPECTEDLY ALLOWED',
    pass: isPermissionDeniedError(memInsErr),
    errorCode: memInsErr?.code || null,
  });

  // 5. Unauthorized membership role reassignment (User A tries to promote own membership to ORG_ADMIN)
  const { data: memUpdData, error: memUpdErr } = await clientA
    .from('organization_members')
    .update({ role_id: ROLE_A_ORG_ADMIN })
    .eq('organization_id', ORG_A)
    .eq('user_id', expectedA.id)
    .select('role_id');
  const { data: verifyMemA } = await admin
    .from('organization_members')
    .select('role_id')
    .eq('organization_id', ORG_A)
    .eq('user_id', expectedA.id)
    .single();
  record({
    category: 'WP-N3',
    name: 'User A rejected reassigning own organization_members.role_id to ORG_ADMIN',
    expected: `Update blocked by RLS (42501 or clean 0 rows affected, never schema error) and persisted role_id remains ${ROLE_A_EMPLOYEE}`,
    actual: memUpdErr
      ? `${memUpdErr.message} | persisted=${verifyMemA.role_id}`
      : `updatedRows=${memUpdData?.length ?? 0} | persisted=${verifyMemA.role_id}`,
    pass:
      !isSchemaError(memUpdErr) &&
      (isPermissionDeniedError(memUpdErr) || (!memUpdErr && (memUpdData?.length ?? 0) === 0)) &&
      verifyMemA.role_id === ROLE_A_EMPLOYEE,
    errorCode: memUpdErr?.code || null,
  });

  // 6. Unauthorized assignment of elevated role to another user (User A tries to assign Org B ORG_ADMIN to User B)
  const { data: urCrossData, error: urCrossErr } = await clientA
    .from('user_roles')
    .update({ role_id: ROLE_B_ORG_ADMIN })
    .eq('organization_id', ORG_B)
    .eq('user_id', expectedB.id)
    .select('role_id');
  const { data: verifyUrB } = await admin
    .from('user_roles')
    .select('role_id')
    .eq('organization_id', ORG_B)
    .eq('user_id', expectedB.id)
    .single();
  record({
    category: 'WP-N3',
    name: 'User A rejected assigning ORG_ADMIN role to User B in Org B',
    expected: `Update blocked by RLS (42501 or clean 0 rows affected, never schema error) and persisted User B role_id remains ${ROLE_B_EMPLOYEE}`,
    actual: urCrossErr
      ? `${urCrossErr.message} | persisted=${verifyUrB.role_id}`
      : `updatedRows=${urCrossData?.length ?? 0} | persisted=${verifyUrB.role_id}`,
    pass:
      !isSchemaError(urCrossErr) &&
      (isPermissionDeniedError(urCrossErr) || (!urCrossErr && (urCrossData?.length ?? 0) === 0)) &&
      verifyUrB.role_id === ROLE_B_EMPLOYEE,
    errorCode: urCrossErr?.code || null,
  });
}

// ==============================================================================
// WP-N5 — LOGOUT, REFRESH-TOKEN REVOCATION & ACCESS-TOKEN SEMANTICS
// ==============================================================================
async function testLogoutRevocation(label, sessionObj) {
  const preLogoutAccess = sessionObj.activeToken;
  const preLogoutRefresh = sessionObj.activeRefreshToken;

  const { error: signOutErr } = await sessionObj.authClient.auth.signOut();
  record({
    category: 'WP-N5',
    name: `${label} signOut() succeeds`,
    expected: 'signOut() returns without error',
    actual: signOutErr ? signOutErr.message : 'signed out cleanly',
    pass: !signOutErr,
    errorCode: signOutErr?.code || null,
  });

  // Refresh token MUST NOT be reusable after logout
  const freshClient = makeAnonClient();
  const { data: postRefData, error: postRefErr } = await freshClient.auth.refreshSession({
    refresh_token: preLogoutRefresh,
  });
  record({
    category: 'WP-N5',
    name: `${label} pre-logout refresh token rejected after signOut`,
    expected: 'refreshSession fails with invalid/revoked refresh token error',
    actual: postRefErr ? postRefErr.message : `UNEXPECTEDLY ISSUED SESSION=${Boolean(postRefData?.session)}`,
    pass: Boolean(postRefErr) && !postRefData?.session,
    errorCode: postRefErr?.code || null,
  });

  // Document & test server-side GoTrue auth.getUser(preLogoutAccessToken) behavior accurately
  const { data: postGetUserData, error: postGetUserErr } = await freshClient.auth.getUser(preLogoutAccess);
  const serverSessionRevoked = Boolean(postGetUserErr) && !postGetUserData?.user;
  record({
    category: 'WP-N5',
    name: `${label} post-logout auth.getUser(preLogoutAccessToken) session-check behavior`,
    expected:
      'GoTrue auth.getUser() checks server-side auth.sessions and rejects revoked session (note: purely stateless JWT signature checks would remain valid until exp)',
    actual: postGetUserErr
      ? `server-side session revoked: ${postGetUserErr.message}`
      : `accepted (stateless JWT until exp; userId=${postGetUserData?.user?.id})`,
    pass: serverSessionRevoked,
    errorCode: postGetUserErr?.code || null,
  });
}

await testLogoutRevocation('User A', sessionA);
await testLogoutRevocation('User B', sessionB);

// ==============================================================================
// WP-N6 — WRITE SANITIZED JSON + MARKDOWN EVIDENCE REPORTS
// ==============================================================================
fs.mkdirSync(path.dirname(JSON_REPORT_PATH), { recursive: true });

const passedCount = results.filter((r) => r.status === 'PASS').length;
const failedCount = results.filter((r) => r.status === 'FAIL').length;

const jsonReport = {
  phase: 'P5.6B.15B.3',
  workPackage: 'WP-N (WP-K & WP-L Corrected Verification)',
  projectRef: EXPECTED_REF,
  environment: 'development',
  executedAt,
  summary: {
    total: results.length,
    passed: passedCount,
    failed: failedCount,
  },
  results,
};

fs.writeFileSync(JSON_REPORT_PATH, JSON.stringify(jsonReport, null, 2) + '\n', 'utf8');

const mdLines = [
  '# PayPulse — P5.6B.15B.3 (WP-N) Authentication & Cross-Organization RLS Verification Evidence',
  '',
  `- **Development Project Ref:** \`${EXPECTED_REF}\``,
  `- **Environment:** \`development\``,
  `- **Executed At:** \`${executedAt}\``,
  `- **Summary:** **${passedCount} / ${results.length} PASSED** (\`${failedCount}\` failed)`,
  '',
  '| # | Category | Test Name | Status | Expected | Actual | Error Code |',
  '| :---: | :---: | :--- | :---: | :--- | :--- | :---: |',
  ...results.map(
    (r, idx) =>
      `| ${idx + 1} | \`${r.category}\` | ${r.name} | **${r.status}** | ${r.expected} | ${r.actual} | ${r.errorCode ? `\`${r.errorCode}\`` : '—'} |`
  ),
  '',
];
fs.writeFileSync(MD_REPORT_PATH, mdLines.join('\n'), 'utf8');

console.log(`\nSummary: ${passedCount}/${results.length} passed, ${failedCount} failed.`);
console.log(`JSON report: ${JSON_REPORT_PATH}`);
console.log(`Markdown report: ${MD_REPORT_PATH}`);

if (failedCount > 0) {
  process.exit(1);
}
console.log('WP_N_AUTH_AND_RLS_ALL_PASSED');
