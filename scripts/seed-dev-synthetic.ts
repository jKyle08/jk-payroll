// ==============================================================================
// PAYPULSE: HARDENED DETERMINISTIC DEVELOPMENT SYNTHETIC SEED SCRIPT
// File: scripts/seed-dev-synthetic.ts
// Scope: Two isolated synthetic test organizations (TEST_ORG_A, TEST_ORG_B),
//        departments (A1, A2, B1), tenant-owned roles (ORG_ADMIN, EMPLOYEE),
//        authoritative module/permission reconciliation, and two synthetic
//        minimum-privilege test accounts.
// Security (P5.6B.15B.3 / WP-M):
//   - Enforces assertSafeSeedTarget(ENV) before any read or write.
//   - Full preflight ownership verification across orgs, departments, roles,
//     Auth users, profiles, memberships, and user_roles before first write.
//   - Ordinary reruns NEVER rotate passwords or overwrite Auth user metadata.
//   - Authoritative reconciliation removes stale grants/modules ONLY for
//     verified fixture-owned roles/orgs/departments.
//   - Never creates SuperAdmin; never assigns platform-only modules; never
//     hardcodes or logs credentials.
// ==============================================================================

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ENV, type EnvironmentConfig } from '../src/server/config/env.js';
import { assertSafeSeedTarget } from '../src/server/config/seed-guard.js';
import { getSupabaseClient } from '../src/server/db/supabase.js';

export const FIXTURE_TAG = 'P56B15B2A-R';
export const MIN_SYNTHETIC_PASSWORD_LENGTH = 24;

export const FIXTURE_IDS = {
  ORG_A: 'a15b2000-0000-4000-8000-000000000001',
  DEPT_A1: 'a15b2000-0000-4000-8000-000000000101',
  DEPT_A2: 'a15b2000-0000-4000-8000-000000000102',
  ROLE_A_ORG_ADMIN: 'a15b2000-0000-4000-8000-000000000201',
  ROLE_A_EMPLOYEE: 'a15b2000-0000-4000-8000-000000000202',

  ORG_B: 'b15b2000-0000-4000-8000-000000000001',
  DEPT_B1: 'b15b2000-0000-4000-8000-000000000101',
  ROLE_B_ORG_ADMIN: 'b15b2000-0000-4000-8000-000000000201',
  ROLE_B_EMPLOYEE: 'b15b2000-0000-4000-8000-000000000202',
} as const;

export const REQUIRED_EMPLOYEE_ACTION_KEYS = [
  'Profile.View',
  'Department.View',
  'TypeOfLeave.View',
  'RequestForLeave.View',
  'RequestForLeave.Add',
] as const;

export const PLATFORM_ONLY_MODULES = new Set<string>(['SuperAdminDashboard']);

export const FIXTURE_ACCOUNTS = [
  {
    label: 'User A',
    email: 'paypulse.test.user.a@example.com',
    passwordEnvVar: 'DEV_TEST_USER_A_PASSWORD',
    fullName: 'PayPulse Test User A',
    username: 'paypulse_test_user_a',
    title: 'Test Employee A',
    orgId: FIXTURE_IDS.ORG_A,
    deptId: FIXTURE_IDS.DEPT_A1,
    roleId: FIXTURE_IDS.ROLE_A_EMPLOYEE,
  },
  {
    label: 'User B',
    email: 'paypulse.test.user.b@example.com',
    passwordEnvVar: 'DEV_TEST_USER_B_PASSWORD',
    fullName: 'PayPulse Test User B',
    username: 'paypulse_test_user_b',
    title: 'Test Employee B',
    orgId: FIXTURE_IDS.ORG_B,
    deptId: FIXTURE_IDS.DEPT_B1,
    roleId: FIXTURE_IDS.ROLE_B_EMPLOYEE,
  },
] as const;

export function defaultOrgSettings(tag: string) {
  return {
    testFixture: tag,
    payroll: {
      standardDailyHours: 8,
      standardWorkingDaysPerYear: 261,
      prorationMethod: 'WorkingDays',
      statutoryDeductionSplit: 'SplitEqually',
    },
    timeAndAttendance: {
      gracePeriodMinutes: 15,
      overtimeMinimumMinutes: 60,
      allowWebClockIn: true,
      requireGeofence: false,
      geofenceRadiusMeters: 100,
    },
    leaves: {
      allowNegativeBalance: false,
      requireApprovalLevels: 1,
      carryOverLimitDays: 5,
    },
    security: {
      enforce2FA: false,
      protectPayslipWithPassword: true,
      payslipPasswordFormat: 'BIRTHDATE_YYYYMMDD',
    },
  };
}

const EXPECTED_ORGS = [
  {
    id: FIXTURE_IDS.ORG_A,
    code: 'TEST_ORG_A',
    slug: 'test-org-a',
    name: 'PayPulse Test Organization A',
    industry: 'Technology & Software',
    tier: 'Standard',
    sector: 'Private',
    domain: 'test-org-a.example.com',
    status: 'Active',
    is_active: true,
    start_date: '2026-01-01T00:00:00Z',
    end_date: '2029-12-31T23:59:59Z',
    settings: defaultOrgSettings(FIXTURE_TAG),
  },
  {
    id: FIXTURE_IDS.ORG_B,
    code: 'TEST_ORG_B',
    slug: 'test-org-b',
    name: 'PayPulse Test Organization B',
    industry: 'Technology & Software',
    tier: 'Standard',
    sector: 'Private',
    domain: 'test-org-b.example.com',
    status: 'Active',
    is_active: true,
    start_date: '2026-01-01T00:00:00Z',
    end_date: '2029-12-31T23:59:59Z',
    settings: defaultOrgSettings(FIXTURE_TAG),
  },
] as const;

const EXPECTED_DEPTS = [
  {
    id: FIXTURE_IDS.DEPT_A1,
    organization_id: FIXTURE_IDS.ORG_A,
    parent_department_id: null,
    code: 'TEST_DEPARTMENT_A1',
    name: 'TEST_DEPARTMENT_A1',
    description: `Synthetic test department A1 [${FIXTURE_TAG}]`,
    depth: 0,
    tree_path: 'test_department_a1',
    is_active: true,
  },
  {
    id: FIXTURE_IDS.DEPT_A2,
    organization_id: FIXTURE_IDS.ORG_A,
    parent_department_id: null,
    code: 'TEST_DEPARTMENT_A2',
    name: 'TEST_DEPARTMENT_A2',
    description: `Synthetic test department A2 [${FIXTURE_TAG}]`,
    depth: 0,
    tree_path: 'test_department_a2',
    is_active: true,
  },
  {
    id: FIXTURE_IDS.DEPT_B1,
    organization_id: FIXTURE_IDS.ORG_B,
    parent_department_id: null,
    code: 'TEST_DEPARTMENT_B1',
    name: 'TEST_DEPARTMENT_B1',
    description: `Synthetic test department B1 [${FIXTURE_TAG}]`,
    depth: 0,
    tree_path: 'test_department_b1',
    is_active: true,
  },
] as const;

const EXPECTED_ROLES = [
  {
    id: FIXTURE_IDS.ROLE_A_ORG_ADMIN,
    organization_id: FIXTURE_IDS.ORG_A,
    code: 'ORG_ADMIN',
    name: 'Organization Administrator',
    description: `Organization A administrative role [${FIXTURE_TAG}]`,
    role_type: 'CUSTOM',
    is_default: false,
    is_mutable: true,
    is_active: true,
  },
  {
    id: FIXTURE_IDS.ROLE_A_EMPLOYEE,
    organization_id: FIXTURE_IDS.ORG_A,
    code: 'EMPLOYEE',
    name: 'Employee',
    description: `Organization A standard employee role [${FIXTURE_TAG}]`,
    role_type: 'CUSTOM',
    is_default: true,
    is_mutable: true,
    is_active: true,
  },
  {
    id: FIXTURE_IDS.ROLE_B_ORG_ADMIN,
    organization_id: FIXTURE_IDS.ORG_B,
    code: 'ORG_ADMIN',
    name: 'Organization Administrator',
    description: `Organization B administrative role [${FIXTURE_TAG}]`,
    role_type: 'CUSTOM',
    is_default: false,
    is_mutable: true,
    is_active: true,
  },
  {
    id: FIXTURE_IDS.ROLE_B_EMPLOYEE,
    organization_id: FIXTURE_IDS.ORG_B,
    code: 'EMPLOYEE',
    name: 'Employee',
    description: `Organization B standard employee role [${FIXTURE_TAG}]`,
    role_type: 'CUSTOM',
    is_default: true,
    is_mutable: true,
    is_active: true,
  },
] as const;

export interface SeedRunSummary {
  projectRef: string;
  tenantModuleCount: number;
  orgAdminActionCount: number;
  employeeActionCount: number;
  createdAuthUsers: string[];
  preservedAuthUsers: string[];
  staleOrgModulesRemoved: number;
  staleDeptModulesRemoved: number;
  staleRolePermissionsRemoved: number;
}

export interface SeedDependencies {
  client?: any;
  envConfig?: Pick<EnvironmentConfig, 'PAYPULSE_ENV' | 'NODE_ENV' | 'SUPABASE_URL'>;
  rawEnv?: NodeJS.ProcessEnv;
  log?: (msg: string) => void;
}

function hasFixtureMarkerInText(value: unknown): boolean {
  return typeof value === 'string' && value.includes(`[${FIXTURE_TAG}]`);
}

function validateNewAccountPasswords(
  accountsToCreate: Array<(typeof FIXTURE_ACCOUNTS)[number]>,
  rawEnv: NodeJS.ProcessEnv
): Map<string, string> {
  const passwords = new Map<string, string>();
  const seenValues = new Set<string>();

  for (const acct of accountsToCreate) {
    const val = (rawEnv[acct.passwordEnvVar] || '').trim();
    if (val.length < MIN_SYNTHETIC_PASSWORD_LENGTH) {
      throw new Error(
        `Seed Safety Guard: ${acct.passwordEnvVar} must be provided and at least ${MIN_SYNTHETIC_PASSWORD_LENGTH} characters when creating new account ${acct.email}.`
      );
    }
    if (seenValues.has(val)) {
      throw new Error('Seed Safety Guard: Synthetic account passwords must be distinct.');
    }
    seenValues.add(val);
    passwords.set(acct.email.toLowerCase(), val);
  }

  // If both env vars are supplied even when only one account is new, ensure they are distinct
  const rawA = (rawEnv.DEV_TEST_USER_A_PASSWORD || '').trim();
  const rawB = (rawEnv.DEV_TEST_USER_B_PASSWORD || '').trim();
  if (rawA && rawB && rawA === rawB) {
    throw new Error('Seed Safety Guard: DEV_TEST_USER_A_PASSWORD and DEV_TEST_USER_B_PASSWORD must be distinct.');
  }

  return passwords;
}

async function listAllAuthUsers(client: any): Promise<any[]> {
  const all: any[] = [];
  let page = 1;
  const perPage = 1000;
  while (true) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to list existing Auth users: ${error.message}`);
    }
    const batch = data?.users ?? [];
    all.push(...batch);
    if (batch.length < perPage) break;
    page += 1;
  }
  return all;
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export async function seedSyntheticDevelopmentDataset(
  deps: SeedDependencies = {}
): Promise<SeedRunSummary> {
  const envConfig = deps.envConfig ?? ENV;
  const rawEnv = deps.rawEnv ?? process.env;
  const log = deps.log ?? ((msg: string) => console.log(msg));

  // ----------------------------------------------------------------------------
  // 0. TARGET ENVIRONMENT & PROJECT REF GUARD (M1)
  // ----------------------------------------------------------------------------
  const verifiedTarget = assertSafeSeedTarget(envConfig, rawEnv);
  log(
    `Verified safe development seed target: PAYPULSE_ENV=${verifiedTarget.paypulseEnv} | SUPABASE_REF=${verifiedTarget.projectRef}`
  );

  const client = deps.client ?? getSupabaseClient();

  // ----------------------------------------------------------------------------
  // 1. CATALOG PREFLIGHT VALIDATION (M4 / M5) — BEFORE ANY WRITE
  // ----------------------------------------------------------------------------
  const { data: activeModules, error: modErr } = await client
    .from('modules')
    .select('id, code')
    .eq('is_active', true);
  if (modErr || !activeModules) {
    throw new Error(`Preflight failed: unable to load modules catalog: ${modErr?.message}`);
  }

  const tenantModules = activeModules.filter((m: any) => !PLATFORM_ONLY_MODULES.has(m.code));
  if (tenantModules.length === 0) {
    throw new Error('Preflight failed: no active tenant-scoped modules found in public.modules.');
  }
  const tenantModuleIds = new Set<string>(tenantModules.map((m: any) => m.id));

  const { data: allActions, error: actErr } = await client
    .from('module_actions')
    .select('id, module_id, full_key');
  if (actErr || !allActions) {
    throw new Error(`Preflight failed: unable to load module_actions catalog: ${actErr?.message}`);
  }

  const tenantActions = allActions.filter((a: any) => tenantModuleIds.has(a.module_id));
  const tenantActionByKey = new Map<string, any>(tenantActions.map((a: any) => [a.full_key, a]));

  const missingEmployeeActions = REQUIRED_EMPLOYEE_ACTION_KEYS.filter(
    (key) => !tenantActionByKey.has(key)
  );
  if (missingEmployeeActions.length > 0) {
    throw new Error(
      `Preflight failed: required employee module_actions missing from active tenant catalog: ${missingEmployeeActions.join(', ')}`
    );
  }
  const employeeActions = REQUIRED_EMPLOYEE_ACTION_KEYS.map((key) => tenantActionByKey.get(key));

  // ----------------------------------------------------------------------------
  // 2. FULL OWNERSHIP PREFLIGHT (M1 / M2 / M3) — ZERO WRITES BEFORE PASS
  // ----------------------------------------------------------------------------

  // 2a. Organizations ownership & unique-key collision check
  const expectedOrgById = new Map<string, (typeof EXPECTED_ORGS)[number]>(
    EXPECTED_ORGS.map((o) => [o.id, o])
  );
  const expectedOrgIds = EXPECTED_ORGS.map((o) => o.id);
  const expectedOrgCodes = EXPECTED_ORGS.map((o) => o.code);
  const expectedOrgSlugs = EXPECTED_ORGS.map((o) => o.slug);

  const { data: existingOrgs, error: orgQueryErr } = await client
    .from('organizations')
    .select('id, code, slug, name, settings')
    .or(
      `id.in.(${expectedOrgIds.join(',')}),code.in.(${expectedOrgCodes.join(',')}),slug.in.(${expectedOrgSlugs.join(',')})`
    );
  if (orgQueryErr) {
    throw new Error(`Preflight failed: unable to inspect organizations: ${orgQueryErr.message}`);
  }
  for (const row of existingOrgs ?? []) {
    const expected = expectedOrgById.get(row.id);
    if (!expected) {
      throw new Error(
        `Ownership Violation: organization code/slug collision with non-fixture organization id=${row.id} (code=${row.code}, slug=${row.slug}). Aborting before any write.`
      );
    }
    if (row.code !== expected.code || row.slug !== expected.slug) {
      throw new Error(
        `Ownership Violation: organization id=${row.id} has unexpected code/slug (${row.code}/${row.slug} vs expected ${expected.code}/${expected.slug}). Aborting.`
      );
    }
    if (row.settings?.testFixture !== FIXTURE_TAG) {
      throw new Error(
        `Ownership Violation: organization id=${row.id} (${row.code}) does not carry fixture marker settings.testFixture="${FIXTURE_TAG}". Aborting.`
      );
    }
  }

  // 2b. Departments ownership & unique-key collision check
  const expectedDeptById = new Map<string, (typeof EXPECTED_DEPTS)[number]>(
    EXPECTED_DEPTS.map((d) => [d.id, d])
  );
  const expectedDeptIds = EXPECTED_DEPTS.map((d) => d.id);
  const expectedDeptCodes = EXPECTED_DEPTS.map((d) => d.code);

  const { data: existingDepts, error: deptQueryErr } = await client
    .from('departments')
    .select('id, organization_id, code, name, description')
    .or(`id.in.(${expectedDeptIds.join(',')}),code.in.(${expectedDeptCodes.join(',')})`);
  if (deptQueryErr) {
    throw new Error(`Preflight failed: unable to inspect departments: ${deptQueryErr.message}`);
  }
  for (const row of existingDepts ?? []) {
    const expected = expectedDeptById.get(row.id);
    if (!expected) {
      throw new Error(
        `Ownership Violation: department code collision with non-fixture department id=${row.id} (code=${row.code}, org=${row.organization_id}). Aborting.`
      );
    }
    if (row.organization_id !== expected.organization_id || row.code !== expected.code) {
      throw new Error(
        `Ownership Violation: department id=${row.id} has unexpected org/code (${row.organization_id}/${row.code}). Aborting.`
      );
    }
    if (!hasFixtureMarkerInText(row.description)) {
      throw new Error(
        `Ownership Violation: department id=${row.id} (${row.code}) does not carry fixture marker [${FIXTURE_TAG}] in description. Aborting.`
      );
    }
  }

  // 2c. Roles ownership & unique-key collision check
  const expectedRoleById = new Map<string, (typeof EXPECTED_ROLES)[number]>(
    EXPECTED_ROLES.map((r) => [r.id, r])
  );
  const expectedRoleIds = EXPECTED_ROLES.map((r) => r.id);

  const { data: existingRoles, error: roleQueryErr } = await client
    .from('roles')
    .select('id, organization_id, code, role_type, description')
    .or(`id.in.(${expectedRoleIds.join(',')}),organization_id.in.(${expectedOrgIds.join(',')})`);
  if (roleQueryErr) {
    throw new Error(`Preflight failed: unable to inspect roles: ${roleQueryErr.message}`);
  }
  for (const row of existingRoles ?? []) {
    const expected = expectedRoleById.get(row.id);
    if (!expected) {
      // Allow unrelated custom roles in fixture orgs ONLY if they don't collide on code ORG_ADMIN/EMPLOYEE
      if (row.code === 'ORG_ADMIN' || row.code === 'EMPLOYEE') {
        throw new Error(
          `Ownership Violation: role code "${row.code}" in org ${row.organization_id} is held by non-fixture role id=${row.id}. Aborting.`
        );
      }
      continue;
    }
    if (
      row.organization_id !== expected.organization_id ||
      row.code !== expected.code ||
      row.role_type !== 'CUSTOM'
    ) {
      throw new Error(
        `Ownership Violation: role id=${row.id} has unexpected org/code/type (${row.organization_id}/${row.code}/${row.role_type}). Aborting.`
      );
    }
    if (!hasFixtureMarkerInText(row.description)) {
      throw new Error(
        `Ownership Violation: role id=${row.id} (${row.code}) does not carry fixture marker [${FIXTURE_TAG}] in description. Aborting.`
      );
    }
  }

  // 2d. Auth user ownership verification (M2)
  const allAuthUsers = await listAllAuthUsers(client);
  const existingAuthByEmail = new Map<string, any>();
  for (const u of allAuthUsers) {
    if (u.email) existingAuthByEmail.set(String(u.email).toLowerCase(), u);
  }

  const accountsToCreate: Array<(typeof FIXTURE_ACCOUNTS)[number]> = [];
  const verifiedExistingAuthIds = new Map<string, string>(); // email -> userId

  for (const acct of FIXTURE_ACCOUNTS) {
    const existing = existingAuthByEmail.get(acct.email.toLowerCase());
    if (!existing) {
      accountsToCreate.push(acct);
      continue;
    }

    const appTag = existing.app_metadata?.fixture_tag;
    const appOrg = existing.app_metadata?.organization_id;
    const userTag = existing.user_metadata?.fixture_tag;

    if (appTag !== FIXTURE_TAG || userTag !== FIXTURE_TAG || appOrg !== acct.orgId) {
      throw new Error(
        `Ownership Violation: existing Auth user ${acct.email} (${existing.id}) does not match expected fixture metadata (fixture_tag=${FIXTURE_TAG}, organization_id=${acct.orgId}). Aborting without modifying Auth user.`
      );
    }
    verifiedExistingAuthIds.set(acct.email.toLowerCase(), existing.id);
  }

  // Validate passwords ONLY for accounts that must be newly created (M2)
  const newAccountPasswords = validateNewAccountPasswords(accountsToCreate, rawEnv);

  // 2e. Profiles, organization_members, and user_roles ownership verification (M3)
  const fixtureEmails = FIXTURE_ACCOUNTS.map((a) => a.email);
  const fixtureUsernames = FIXTURE_ACCOUNTS.map((a) => a.username);
  const existingIdsList = [...verifiedExistingAuthIds.values()];

  const profileFilters = [
    `email.in.(${fixtureEmails.join(',')})`,
    `username.in.(${fixtureUsernames.join(',')})`,
  ];
  if (existingIdsList.length > 0) {
    profileFilters.push(`id.in.(${existingIdsList.join(',')})`);
  }

  const { data: existingProfiles, error: profQueryErr } = await client
    .from('profiles')
    .select('id, email, username, organization_id, department_id, is_super_admin, is_organization_admin')
    .or(profileFilters.join(','));
  if (profQueryErr) {
    throw new Error(`Preflight failed: unable to inspect profiles: ${profQueryErr.message}`);
  }

  for (const prof of existingProfiles ?? []) {
    const acct = FIXTURE_ACCOUNTS.find(
      (a) =>
        a.email.toLowerCase() === String(prof.email || '').toLowerCase() ||
        a.username === prof.username ||
        verifiedExistingAuthIds.get(a.email.toLowerCase()) === prof.id
    );
    if (!acct) {
      throw new Error(`Ownership Violation: unexpected profile id=${prof.id} collided with fixture lookup. Aborting.`);
    }
    const expectedAuthId = verifiedExistingAuthIds.get(acct.email.toLowerCase());
    if (!expectedAuthId || prof.id !== expectedAuthId) {
      throw new Error(
        `Ownership Violation: profile id=${prof.id} (${prof.email}) does not match verified fixture Auth user id=${expectedAuthId ?? 'NONE'}. Aborting.`
      );
    }
    if (
      prof.organization_id !== acct.orgId ||
      prof.is_super_admin === true ||
      prof.is_organization_admin === true
    ) {
      throw new Error(
        `Ownership Violation: profile id=${prof.id} has unexpected org/privilege state (org=${prof.organization_id}, superAdmin=${prof.is_super_admin}, orgAdmin=${prof.is_organization_admin}). Aborting.`
      );
    }
  }

  if (existingIdsList.length > 0) {
    const { data: existingMembers, error: memQueryErr } = await client
      .from('organization_members')
      .select('organization_id, user_id, role_id, department_id, is_owner')
      .in('user_id', existingIdsList);
    if (memQueryErr) {
      throw new Error(`Preflight failed: unable to inspect organization_members: ${memQueryErr.message}`);
    }
    for (const mem of existingMembers ?? []) {
      const acct = FIXTURE_ACCOUNTS.find(
        (a) => verifiedExistingAuthIds.get(a.email.toLowerCase()) === mem.user_id
      );
      if (!acct || mem.organization_id !== acct.orgId || mem.is_owner === true) {
        throw new Error(
          `Ownership Violation: organization_members row for user_id=${mem.user_id} (org=${mem.organization_id}, is_owner=${mem.is_owner}) conflicts with fixture ownership. Aborting.`
        );
      }
    }

    const { data: existingUserRoles, error: urQueryErr } = await client
      .from('user_roles')
      .select('organization_id, user_id, role_id')
      .in('user_id', existingIdsList);
    if (urQueryErr) {
      throw new Error(`Preflight failed: unable to inspect user_roles: ${urQueryErr.message}`);
    }
    for (const ur of existingUserRoles ?? []) {
      const acct = FIXTURE_ACCOUNTS.find(
        (a) => verifiedExistingAuthIds.get(a.email.toLowerCase()) === ur.user_id
      );
      if (!acct || ur.organization_id !== acct.orgId || ur.role_id !== acct.roleId) {
        throw new Error(
          `Ownership Violation: user_roles row for user_id=${ur.user_id} (org=${ur.organization_id}, role=${ur.role_id}) conflicts with fixture ownership. Aborting.`
        );
      }
    }
  }

  log('  [OK] Preflight ownership verification passed for all fixture entities.');

  // ----------------------------------------------------------------------------
  // 3. UPSERT VERIFIED FIXTURE ORGANIZATIONS, DEPARTMENTS & ROLES (M3)
  // ----------------------------------------------------------------------------
  for (const org of EXPECTED_ORGS) {
    const { error } = await client.from('organizations').upsert(org, { onConflict: 'id' });
    if (error) throw new Error(`Failed to upsert organization ${org.code}: ${error.message}`);
    log(`  [OK] Organization ${org.code} (${org.id})`);
  }

  for (const dept of EXPECTED_DEPTS) {
    const { error } = await client.from('departments').upsert(dept, { onConflict: 'id' });
    if (error) throw new Error(`Failed to upsert department ${dept.code}: ${error.message}`);
    log(`  [OK] Department ${dept.code} (${dept.id})`);
  }

  for (const role of EXPECTED_ROLES) {
    const { error } = await client.from('roles').upsert(role, { onConflict: 'id' });
    if (error) throw new Error(`Failed to upsert role ${role.code} for ${role.organization_id}: ${error.message}`);
    log(`  [OK] Role ${role.code} (${role.id}) in org ${role.organization_id}`);
  }

  // ----------------------------------------------------------------------------
  // 4. AUTHORITATIVE MODULE ALLOCATION RECONCILIATION (M5)
  // ----------------------------------------------------------------------------
  let staleOrgModulesRemoved = 0;
  for (const orgId of expectedOrgIds) {
    const orgModuleRows = tenantModules.map((m: any) => ({
      organization_id: orgId,
      module_id: m.id,
    }));
    const { error: upErr } = await client
      .from('organization_modules')
      .upsert(orgModuleRows, { onConflict: 'organization_id,module_id' });
    if (upErr) throw new Error(`Failed to allocate organization_modules for ${orgId}: ${upErr.message}`);

    const { data: currentOrgMods, error: curErr } = await client
      .from('organization_modules')
      .select('module_id')
      .eq('organization_id', orgId);
    if (curErr) throw new Error(`Failed to verify organization_modules for ${orgId}: ${curErr.message}`);

    const staleIds = (currentOrgMods ?? [])
      .map((r: any) => r.module_id)
      .filter((id: string) => !tenantModuleIds.has(id));
    if (staleIds.length > 0) {
      const { error: delErr } = await client
        .from('organization_modules')
        .delete()
        .eq('organization_id', orgId)
        .in('module_id', staleIds);
      if (delErr) throw new Error(`Failed to remove stale organization_modules for ${orgId}: ${delErr.message}`);
      staleOrgModulesRemoved += staleIds.length;
    }

    const { data: finalOrgMods, error: finErr } = await client
      .from('organization_modules')
      .select('module_id')
      .eq('organization_id', orgId);
    if (finErr) throw new Error(`Failed to re-verify organization_modules for ${orgId}: ${finErr.message}`);
    const finalSet = new Set<string>((finalOrgMods ?? []).map((r: any) => r.module_id));
    if (!setsEqual(finalSet, tenantModuleIds)) {
      throw new Error(`Reconciliation mismatch on organization_modules for ${orgId}.`);
    }
  }

  let staleDeptModulesRemoved = 0;
  for (const dept of EXPECTED_DEPTS) {
    const deptModuleRows = tenantModules.map((m: any) => ({
      organization_id: dept.organization_id,
      department_id: dept.id,
      module_id: m.id,
    }));
    const { error: upErr } = await client
      .from('department_modules')
      .upsert(deptModuleRows, { onConflict: 'organization_id,department_id,module_id' });
    if (upErr) throw new Error(`Failed to allocate department_modules for ${dept.id}: ${upErr.message}`);

    const { data: currentDeptMods, error: curErr } = await client
      .from('department_modules')
      .select('module_id')
      .eq('organization_id', dept.organization_id)
      .eq('department_id', dept.id);
    if (curErr) throw new Error(`Failed to verify department_modules for ${dept.id}: ${curErr.message}`);

    const staleIds = (currentDeptMods ?? [])
      .map((r: any) => r.module_id)
      .filter((id: string) => !tenantModuleIds.has(id));
    if (staleIds.length > 0) {
      const { error: delErr } = await client
        .from('department_modules')
        .delete()
        .eq('organization_id', dept.organization_id)
        .eq('department_id', dept.id)
        .in('module_id', staleIds);
      if (delErr) throw new Error(`Failed to remove stale department_modules for ${dept.id}: ${delErr.message}`);
      staleDeptModulesRemoved += staleIds.length;
    }

    const { data: finalDeptMods, error: finErr } = await client
      .from('department_modules')
      .select('module_id')
      .eq('organization_id', dept.organization_id)
      .eq('department_id', dept.id);
    if (finErr) throw new Error(`Failed to re-verify department_modules for ${dept.id}: ${finErr.message}`);
    const finalSet = new Set<string>((finalDeptMods ?? []).map((r: any) => r.module_id));
    if (!setsEqual(finalSet, tenantModuleIds)) {
      throw new Error(`Reconciliation mismatch on department_modules for ${dept.id}.`);
    }
  }
  log(
    `  [OK] Reconciled ${tenantModules.length} tenant modules across 2 orgs (staleRemoved=${staleOrgModulesRemoved}) and 3 depts (staleRemoved=${staleDeptModulesRemoved}).`
  );

  // ----------------------------------------------------------------------------
  // 5. AUTHORITATIVE ROLE PERMISSION RECONCILIATION (M4)
  // ----------------------------------------------------------------------------
  const roleActionBindings = [
    { orgId: FIXTURE_IDS.ORG_A, roleId: FIXTURE_IDS.ROLE_A_ORG_ADMIN, actions: tenantActions },
    { orgId: FIXTURE_IDS.ORG_A, roleId: FIXTURE_IDS.ROLE_A_EMPLOYEE, actions: employeeActions },
    { orgId: FIXTURE_IDS.ORG_B, roleId: FIXTURE_IDS.ROLE_B_ORG_ADMIN, actions: tenantActions },
    { orgId: FIXTURE_IDS.ORG_B, roleId: FIXTURE_IDS.ROLE_B_EMPLOYEE, actions: employeeActions },
  ];

  let staleRolePermissionsRemoved = 0;
  for (const binding of roleActionBindings) {
    const expectedActionIds = new Set<string>(binding.actions.map((a: any) => a.id));
    const rows = binding.actions.map((a: any) => ({
      organization_id: binding.orgId,
      role_id: binding.roleId,
      module_action_id: a.id,
    }));

    const { error: upErr } = await client
      .from('role_permissions')
      .upsert(rows, { onConflict: 'organization_id,role_id,module_action_id' });
    if (upErr) {
      throw new Error(`Failed to upsert role_permissions for role ${binding.roleId}: ${upErr.message}`);
    }

    const { data: currentPerms, error: curErr } = await client
      .from('role_permissions')
      .select('module_action_id')
      .eq('organization_id', binding.orgId)
      .eq('role_id', binding.roleId);
    if (curErr) {
      throw new Error(`Failed to inspect role_permissions for role ${binding.roleId}: ${curErr.message}`);
    }

    const staleActionIds = (currentPerms ?? [])
      .map((r: any) => r.module_action_id)
      .filter((id: string) => !expectedActionIds.has(id));
    if (staleActionIds.length > 0) {
      const { error: delErr } = await client
        .from('role_permissions')
        .delete()
        .eq('organization_id', binding.orgId)
        .eq('role_id', binding.roleId)
        .in('module_action_id', staleActionIds);
      if (delErr) {
        throw new Error(`Failed to delete stale role_permissions for role ${binding.roleId}: ${delErr.message}`);
      }
      staleRolePermissionsRemoved += staleActionIds.length;
    }

    const { data: finalPerms, error: finErr } = await client
      .from('role_permissions')
      .select('module_action_id')
      .eq('organization_id', binding.orgId)
      .eq('role_id', binding.roleId);
    if (finErr) {
      throw new Error(`Failed to verify final role_permissions for role ${binding.roleId}: ${finErr.message}`);
    }
    const finalActionSet = new Set<string>((finalPerms ?? []).map((r: any) => r.module_action_id));
    if (!setsEqual(finalActionSet, expectedActionIds)) {
      throw new Error(`Reconciliation mismatch on role_permissions for role ${binding.roleId}.`);
    }
  }
  log(
    `  [OK] Authoritative role_permissions reconciled (ORG_ADMIN=${tenantActions.length}, EMPLOYEE=${employeeActions.length}, staleRemoved=${staleRolePermissionsRemoved}).`
  );

  // ----------------------------------------------------------------------------
  // 6. SYNTHETIC AUTH ACCOUNTS (CREATE ONLY IF NEW; NEVER ROTATE EXISTING) (M2)
  // ----------------------------------------------------------------------------
  const createdAuthUsers: string[] = [];
  const preservedAuthUsers: string[] = [];

  for (const acct of FIXTURE_ACCOUNTS) {
    let userId = verifiedExistingAuthIds.get(acct.email.toLowerCase());

    if (!userId) {
      const password = newAccountPasswords.get(acct.email.toLowerCase());
      if (!password) {
        throw new Error(`Seed Safety Guard: missing validated password for new account ${acct.email}.`);
      }
      const { data: created, error: createErr } = await client.auth.admin.createUser({
        email: acct.email,
        password,
        email_confirm: true,
        app_metadata: {
          organization_id: acct.orgId,
          fixture_tag: FIXTURE_TAG,
        },
        user_metadata: {
          full_name: acct.fullName,
          fixture_tag: FIXTURE_TAG,
        },
      });
      if (createErr || !created?.user) {
        throw new Error(`Failed to create Auth user ${acct.email}: ${createErr?.message}`);
      }
      userId = created.user.id;
      createdAuthUsers.push(acct.email);
      log(`  [OK] Created Auth user ${acct.label}: ${acct.email} (${userId})`);
    } else {
      // M2: Ordinary reruns preserve existing verified fixture Auth users untouched (no password/metadata overwrite).
      preservedAuthUsers.push(acct.email);
      log(`  [OK] Preserved existing verified Auth user ${acct.label}: ${acct.email} (${userId}) — password untouched`);
    }

    // Profile (never SuperAdmin, never OrgAdmin)
    const { error: profErr } = await client.from('profiles').upsert(
      {
        id: userId,
        organization_id: acct.orgId,
        department_id: acct.deptId,
        full_name: acct.fullName,
        email: acct.email,
        username: acct.username,
        title: acct.title,
        is_organization_admin: false,
        is_super_admin: false,
        is_active: true,
      },
      { onConflict: 'id' }
    );
    if (profErr) throw new Error(`Failed to upsert profile for ${acct.email}: ${profErr.message}`);

    // Organization Membership
    const { error: memErr } = await client.from('organization_members').upsert(
      {
        organization_id: acct.orgId,
        user_id: userId,
        role_id: acct.roleId,
        department_id: acct.deptId,
        is_owner: false,
        is_active: true,
      },
      { onConflict: 'organization_id,user_id' }
    );
    if (memErr) throw new Error(`Failed to upsert organization_member for ${acct.email}: ${memErr.message}`);

    // User Role
    const { error: urErr } = await client.from('user_roles').upsert(
      {
        organization_id: acct.orgId,
        user_id: userId,
        role_id: acct.roleId,
      },
      { onConflict: 'organization_id,user_id' }
    );
    if (urErr) throw new Error(`Failed to upsert user_role for ${acct.email}: ${urErr.message}`);

    log(
      `  [OK] Synchronized profile, membership, and EMPLOYEE role for ${acct.email} (org=${acct.orgId}, dept=${acct.deptId})`
    );
  }

  log('SYNTHETIC_DEV_SEED_COMPLETE');

  return {
    projectRef: verifiedTarget.projectRef,
    tenantModuleCount: tenantModules.length,
    orgAdminActionCount: tenantActions.length,
    employeeActionCount: employeeActions.length,
    createdAuthUsers,
    preservedAuthUsers,
    staleOrgModulesRemoved,
    staleDeptModulesRemoved,
    staleRolePermissionsRemoved,
  };
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  seedSyntheticDevelopmentDataset().catch((err) => {
    console.error('Synthetic dev seed failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
