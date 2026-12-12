// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P5.0: STRICTLY OFFLINE E2E DIAGNOSTIC SERVER
// Launches the real Express application (`createApp`) under strict offline test
// guards with zero hosted Supabase, staging, or production connectivity.
// File: tests/e2e/offline-test-server.ts
// ==============================================================================

// 1. Hard Offline Safety Assertions (must pass before importing application code)
process.env.PAYPULSE_ENV = 'test';
process.env.NODE_ENV = 'test';
process.env.RUN_HOSTED_SUPABASE_TESTS = 'false';
process.env.ALLOW_LOCAL_JWT = 'true';
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'p5-0-ephemeral-offline-jwt-secret-minimum-32-bytes';
process.env.STATUTORY_ENCRYPTION_KEY =
  process.env.STATUTORY_ENCRYPTION_KEY ||
  'p5-0-ephemeral-statutory-encryption-key-32bytes';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_ANON_KEY = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';

function assertStrictlyOffline(): void {
  const checks: Array<[string, boolean]> = [
    ['PAYPULSE_ENV === "test"', process.env.PAYPULSE_ENV === 'test'],
    ['NODE_ENV === "test"', process.env.NODE_ENV === 'test'],
    ['RUN_HOSTED_SUPABASE_TESTS === "false"', process.env.RUN_HOSTED_SUPABASE_TESTS === 'false'],
    ['ALLOW_LOCAL_JWT === "true"', process.env.ALLOW_LOCAL_JWT === 'true'],
    ['SUPABASE_URL is empty', !process.env.SUPABASE_URL],
    ['SUPABASE_ANON_KEY is empty', !process.env.SUPABASE_ANON_KEY],
    ['SUPABASE_SERVICE_ROLE_KEY is empty', !process.env.SUPABASE_SERVICE_ROLE_KEY],
  ];

  const failed = checks.filter(([, ok]) => !ok).map(([label]) => label);
  if (failed.length > 0) {
    console.error('[P5.0 Offline Safety Guard] Refusing to start:', failed.join('; '));
    process.exit(1);
  }
}

assertStrictlyOffline();

import { createApp } from '../../src/server/app.js';
import { db } from '../../src/server/db/repository.js';
import { generateTestToken } from '../../src/server/middleware/auth.middleware.js';
import { systemStateService } from '../../src/features/system-state/system-state.service.js';
import { isOfflineUnitTestMode } from '../../src/features/organizations/organization-context.service.js';

if (!isOfflineUnitTestMode()) {
  console.error('[P5.0 Offline Safety Guard] isOfflineUnitTestMode() returned false. Aborting.');
  process.exit(1);
}

// Seed deterministic, non-overlapping Organization A and Organization B fixtures
const ORG_A_ID = '55000000-0000-4000-8000-000000000001';
const ORG_B_ID = '55000000-0000-4000-8000-000000000002';

const DEPT_A_ID = '55000000-0000-4000-8000-000000000101';
const DEPT_A2_ID = '55000000-0000-4000-8000-000000000103';
const DEPT_B_ID = '55000000-0000-4000-8000-000000000102';

const ADMIN_A_ID = '55000000-0000-4000-8000-000000000201';
const SUPER_MULTI_ID = '55000000-0000-4000-8000-000000000202';
const ADMIN_A_READONLY_ID = '55000000-0000-4000-8000-000000000203';
const OWNER_A_READONLY_ID = '55000000-0000-4000-8000-000000000204';
const EMPLOYEE_A_ORGVIEW_ID = '55000000-0000-4000-8000-000000000205';
const SUPER_NO_ORG_ID = '55000000-0000-4000-8000-000000000206';
const ADMIN_A_DEACT_ONLY_ID = '55000000-0000-4000-8000-000000000207';
const ADMIN_A_REACT_ONLY_ID = '55000000-0000-4000-8000-000000000208';

const MEMBER_A1_USER_ID = '55000000-0000-4000-8000-000000000301';
const MEMBER_A2_USER_ID = '55000000-0000-4000-8000-000000000302';
const MEMBER_B1_USER_ID = '55000000-0000-4000-8000-000000000303';
const MEMBER_B2_USER_ID = '55000000-0000-4000-8000-000000000304';

const MOD_ADMIN_DASHBOARD = 'a0000000-0000-0000-0000-000000000022';
const MOD_DEPARTMENT = 'a0000000-0000-0000-0000-000000000012';
const MOD_PAYROLL = '10000000-0000-0000-0000-000000000003';

function seedOfflineFixtures(): void {
  db.resetTestData();
  db.seedCatalog();
  systemStateService.clearMaintenanceOverride();

  const now = new Date();

  // Organizations A and B
  db.tenants.set(ORG_A_ID, {
    id: ORG_A_ID,
    code: 'ORG-ALPHA',
    name: 'Alpha Diagnostics Corp',
    slug: 'org-alpha',
    sector: 'Private',
    tier: 'Enterprise',
    isActive: true,
    status: 'Active',
    createdAt: now,
    updatedAt: now,
  } as any);

  db.tenants.set(ORG_B_ID, {
    id: ORG_B_ID,
    code: 'ORG-BETA',
    name: 'Beta Logistics Group',
    slug: 'org-beta',
    sector: 'Private',
    tier: 'Standard',
    isActive: true,
    status: 'Active',
    createdAt: now,
    updatedAt: now,
  } as any);

  db.setTenantModules(ORG_A_ID, [MOD_ADMIN_DASHBOARD, MOD_DEPARTMENT, MOD_PAYROLL]);
  db.setTenantModules(ORG_B_ID, [MOD_ADMIN_DASHBOARD, MOD_DEPARTMENT, MOD_PAYROLL]);

  // Departments
  db.departments.set(DEPT_A_ID, {
    id: DEPT_A_ID,
    tenantId: ORG_A_ID,
    code: 'ALPHA-ENG',
    name: 'Alpha Engineering',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.departments.set(DEPT_A2_ID, {
    id: DEPT_A2_ID,
    tenantId: ORG_A_ID,
    code: 'ALPHA-FIN',
    name: 'Alpha Finance',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.departments.set(DEPT_B_ID, {
    id: DEPT_B_ID,
    tenantId: ORG_B_ID,
    code: 'BETA-OPS',
    name: 'Beta Operations',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  } as any);

  // Profiles
  db.profiles.set(ADMIN_A_ID, {
    id: ADMIN_A_ID,
    tenantId: ORG_A_ID,
    organizationId: ORG_A_ID,
    departmentId: DEPT_A_ID,
    fullName: 'Olivia Alpha Admin',
    email: 'admin.alpha@org-a.test',
    isActive: true,
    isTenantAdmin: true,
    isSuperAdmin: false,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.profiles.set(SUPER_MULTI_ID, {
    id: SUPER_MULTI_ID,
    tenantId: ORG_A_ID,
    organizationId: ORG_A_ID,
    departmentId: null,
    fullName: 'Marcus Multi-Org SuperAdmin',
    email: 'super.multi@paypulse.test',
    isActive: true,
    isTenantAdmin: false,
    isSuperAdmin: true,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.profiles.set(MEMBER_A1_USER_ID, {
    id: MEMBER_A1_USER_ID,
    tenantId: ORG_A_ID,
    organizationId: ORG_A_ID,
    departmentId: DEPT_A_ID,
    fullName: 'Alice Alpha',
    email: 'alice.alpha@org-a.test',
    isActive: true,
    isTenantAdmin: false,
    isSuperAdmin: false,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.profiles.set(MEMBER_A2_USER_ID, {
    id: MEMBER_A2_USER_ID,
    tenantId: ORG_A_ID,
    organizationId: ORG_A_ID,
    departmentId: DEPT_A_ID,
    fullName: 'Aaron Alpha',
    email: 'aaron.alpha@org-a.test',
    isActive: true,
    isTenantAdmin: false,
    isSuperAdmin: false,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.profiles.set(MEMBER_B1_USER_ID, {
    id: MEMBER_B1_USER_ID,
    tenantId: ORG_B_ID,
    organizationId: ORG_B_ID,
    departmentId: DEPT_B_ID,
    fullName: 'Bianca Beta',
    email: 'bianca.beta@org-b.test',
    isActive: true,
    isTenantAdmin: false,
    isSuperAdmin: false,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.profiles.set(MEMBER_B2_USER_ID, {
    id: MEMBER_B2_USER_ID,
    tenantId: ORG_B_ID,
    organizationId: ORG_B_ID,
    departmentId: DEPT_B_ID,
    fullName: 'Bruno Beta',
    email: 'bruno.beta@org-b.test',
    isActive: true,
    isTenantAdmin: false,
    isSuperAdmin: false,
    createdAt: now,
    updatedAt: now,
  } as any);

  // Organization Memberships (Org A)
  db.organizationMembers.set(`${ORG_A_ID}:${ADMIN_A_ID}`, {
    id: '55000000-0000-4000-8000-000000000401',
    organizationId: ORG_A_ID,
    userId: ADMIN_A_ID,
    departmentId: DEPT_A_ID,
    isOwner: true,
    isActive: true,
    authVersion: 1,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.organizationMembers.set(`${ORG_A_ID}:${MEMBER_A1_USER_ID}`, {
    id: '55000000-0000-4000-8000-000000000402',
    organizationId: ORG_A_ID,
    userId: MEMBER_A1_USER_ID,
    departmentId: DEPT_A_ID,
    isOwner: false,
    isActive: true,
    authVersion: 1,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.organizationMembers.set(`${ORG_A_ID}:${MEMBER_A2_USER_ID}`, {
    id: '55000000-0000-4000-8000-000000000403',
    organizationId: ORG_A_ID,
    userId: MEMBER_A2_USER_ID,
    departmentId: DEPT_A2_ID,
    isOwner: false,
    isActive: false,
    deactivatedAt: now,
    deactivationReason: 'Seeded inactive member in Org A',
    authVersion: 2,
    createdAt: now,
    updatedAt: now,
  } as any);

  // Additional P5.2 personas in Org A (strictly offline fixtures)
  const extraActors: Array<{
    id: string;
    membershipId: string;
    fullName: string;
    email: string;
    isTenantAdmin: boolean;
    isOwner: boolean;
    isSuperAdmin?: boolean;
    tenantId?: string;
    deptId: string | null;
  }> = [
    {
      id: ADMIN_A_READONLY_ID,
      membershipId: '55000000-0000-4000-8000-000000000410',
      fullName: 'Rachel Readonly Admin',
      email: 'readonly.admin@org-a.test',
      isTenantAdmin: true,
      isOwner: false,
      deptId: DEPT_A_ID,
    },
    {
      id: OWNER_A_READONLY_ID,
      membershipId: '55000000-0000-4000-8000-000000000411',
      fullName: 'Owen Owner Readonly',
      email: 'owner.readonly@org-a.test',
      isTenantAdmin: true,
      isOwner: true,
      deptId: DEPT_A_ID,
    },
    {
      id: EMPLOYEE_A_ORGVIEW_ID,
      membershipId: '55000000-0000-4000-8000-000000000412',
      fullName: 'Evan Employee OrgView',
      email: 'employee.orgview@org-a.test',
      isTenantAdmin: false,
      isOwner: false,
      deptId: DEPT_A2_ID,
    },
    {
      id: ADMIN_A_DEACT_ONLY_ID,
      membershipId: '55000000-0000-4000-8000-000000000413',
      fullName: 'Diana Deactivate Admin',
      email: 'deact.only@org-a.test',
      isTenantAdmin: true,
      isOwner: true,
      deptId: DEPT_A_ID,
    },
    {
      id: ADMIN_A_REACT_ONLY_ID,
      membershipId: '55000000-0000-4000-8000-000000000414',
      fullName: 'Ryan Reactivate Admin',
      email: 'react.only@org-a.test',
      isTenantAdmin: true,
      isOwner: false,
      deptId: DEPT_A2_ID,
    },
  ];

  for (const actor of extraActors) {
    db.profiles.set(actor.id, {
      id: actor.id,
      tenantId: ORG_A_ID,
      organizationId: ORG_A_ID,
      departmentId: actor.deptId,
      fullName: actor.fullName,
      email: actor.email,
      isActive: true,
      isTenantAdmin: actor.isTenantAdmin,
      isSuperAdmin: false,
      createdAt: now,
      updatedAt: now,
    } as any);
    db.organizationMembers.set(`${ORG_A_ID}:${actor.id}`, {
      id: actor.membershipId,
      organizationId: ORG_A_ID,
      userId: actor.id,
      departmentId: actor.deptId,
      isOwner: actor.isOwner,
      isActive: true,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    } as any);
  }

  // SuperAdmin without active organization context
  db.profiles.set(SUPER_NO_ORG_ID, {
    id: SUPER_NO_ORG_ID,
    tenantId: null,
    organizationId: null,
    departmentId: null,
    fullName: 'Sora SuperAdmin NoOrg',
    email: 'super.noorg@paypulse.test',
    isActive: true,
    isTenantAdmin: false,
    isSuperAdmin: true,
    createdAt: now,
    updatedAt: now,
  } as any);

  // Additional 20 Org A directory members so total Org A count > 25 (2 pages at default pageSize=25)
  for (let i = 1; i <= 20; i++) {
    const pad = String(i).padStart(2, '0');
    const uId = `55000000-0000-4000-8000-0000000005${pad}`;
    const mId = `55000000-0000-4000-8000-0000000006${pad}`;
    const deptId = i % 2 === 0 ? DEPT_A2_ID : DEPT_A_ID;
    db.profiles.set(uId, {
      id: uId,
      tenantId: ORG_A_ID,
      organizationId: ORG_A_ID,
      departmentId: deptId,
      fullName: `Member Alpha ${pad}`,
      email: `member.alpha.${pad}@org-a.test`,
      isActive: true,
      isTenantAdmin: false,
      isSuperAdmin: false,
      createdAt: now,
      updatedAt: now,
    } as any);
    db.organizationMembers.set(`${ORG_A_ID}:${uId}`, {
      id: mId,
      organizationId: ORG_A_ID,
      userId: uId,
      departmentId: deptId,
      isOwner: false,
      isActive: true,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    } as any);
  }

  // Super Admin holds active memberships in BOTH Org A and Org B
  db.organizationMembers.set(`${ORG_A_ID}:${SUPER_MULTI_ID}`, {
    id: '55000000-0000-4000-8000-000000000404',
    organizationId: ORG_A_ID,
    userId: SUPER_MULTI_ID,
    isOwner: false,
    isActive: true,
    authVersion: 1,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.organizationMembers.set(`${ORG_B_ID}:${SUPER_MULTI_ID}`, {
    id: '55000000-0000-4000-8000-000000000405',
    organizationId: ORG_B_ID,
    userId: SUPER_MULTI_ID,
    isOwner: false,
    isActive: true,
    authVersion: 1,
    createdAt: now,
    updatedAt: now,
  } as any);

  // Organization Memberships (Org B)
  db.organizationMembers.set(`${ORG_B_ID}:${MEMBER_B1_USER_ID}`, {
    id: '55000000-0000-4000-8000-000000000406',
    organizationId: ORG_B_ID,
    userId: MEMBER_B1_USER_ID,
    isOwner: false,
    isActive: true,
    authVersion: 1,
    createdAt: now,
    updatedAt: now,
  } as any);

  db.organizationMembers.set(`${ORG_B_ID}:${MEMBER_B2_USER_ID}`, {
    id: '55000000-0000-4000-8000-000000000407',
    organizationId: ORG_B_ID,
    userId: MEMBER_B2_USER_ID,
    isOwner: false,
    isActive: true,
    authVersion: 1,
    createdAt: now,
    updatedAt: now,
  } as any);
}

seedOfflineFixtures();

const app = createApp({
  configureTestRoutes: (testApp) => {
    testApp.get('/__e2e/offline-status', (_req, res) => {
      res.status(200).json({
        paypulseEnv: process.env.PAYPULSE_ENV,
        nodeEnv: process.env.NODE_ENV,
        runHostedSupabaseTests: process.env.RUN_HOSTED_SUPABASE_TESTS,
        allowLocalJwt: process.env.ALLOW_LOCAL_JWT,
        supabaseConfigured: Boolean(
          process.env.SUPABASE_URL ||
            process.env.SUPABASE_ANON_KEY ||
            process.env.SUPABASE_SERVICE_ROLE_KEY
        ),
        offlineUnitTestMode: isOfflineUnitTestMode(),
      });
    });

    testApp.get('/__e2e/session/:persona', (req, res) => {
      const { persona } = req.params;

      if (persona === 'orgA_admin') {
        const effectivePermissions = [
          'OrganizationMember.Deactivate',
          'OrganizationMember.Reactivate',
          'Department.View',
          'Organization.View',
        ];
        const token = generateTestToken({
          userId: ADMIN_A_ID,
          email: 'admin.alpha@org-a.test',
          tenantId: ORG_A_ID,
          isTenantAdmin: true,
          isSuperAdmin: false,
          authVersion: 1,
        });
        res.status(200).json({
          token,
          user: {
            userId: ADMIN_A_ID,
            email: 'admin.alpha@org-a.test',
            fullName: 'Olivia Alpha Admin',
            tenantId: ORG_A_ID,
            organizationId: ORG_A_ID,
            tenantName: 'Alpha Diagnostics Corp',
            tenantCode: 'ORG-ALPHA',
            departmentId: DEPT_A_ID,
            departmentName: 'Alpha Engineering',
            isTenantAdmin: true,
            isOrganizationAdmin: true,
            isOrganizationOwner: true,
            isSuperAdmin: false,
            effectivePermissions,
          },
        });
        return;
      }

      if (persona === 'multi_org_super') {
        const token = generateTestToken({
          userId: SUPER_MULTI_ID,
          email: 'super.multi@paypulse.test',
          tenantId: ORG_A_ID,
          isTenantAdmin: false,
          isSuperAdmin: true,
          authVersion: 1,
        });
        res.status(200).json({
          token,
          user: {
            userId: SUPER_MULTI_ID,
            email: 'super.multi@paypulse.test',
            fullName: 'Marcus Multi-Org SuperAdmin',
            tenantId: ORG_A_ID,
            organizationId: ORG_A_ID,
            tenantName: 'Alpha Diagnostics Corp',
            tenantCode: 'ORG-ALPHA',
            departmentId: null,
            departmentName: null,
            isTenantAdmin: false,
            isOrganizationAdmin: false,
            isOrganizationOwner: false,
            isSuperAdmin: true,
            effectivePermissions: ['*'],
          },
        });
        return;
      }

      if (persona === 'orgA_admin_readonly') {
        const token = generateTestToken({
          userId: ADMIN_A_READONLY_ID,
          email: 'readonly.admin@org-a.test',
          tenantId: ORG_A_ID,
          isTenantAdmin: true,
          isSuperAdmin: false,
          authVersion: 1,
        });
        res.status(200).json({
          token,
          user: {
            userId: ADMIN_A_READONLY_ID,
            email: 'readonly.admin@org-a.test',
            fullName: 'Rachel Readonly Admin',
            tenantId: ORG_A_ID,
            organizationId: ORG_A_ID,
            tenantName: 'Alpha Diagnostics Corp',
            tenantCode: 'ORG-ALPHA',
            departmentId: DEPT_A_ID,
            departmentName: 'Alpha Engineering',
            isTenantAdmin: true,
            isOrganizationAdmin: true,
            isOrganizationOwner: false,
            isSuperAdmin: false,
            effectivePermissions: [],
          },
        });
        return;
      }

      if (persona === 'orgA_owner_readonly') {
        const token = generateTestToken({
          userId: OWNER_A_READONLY_ID,
          email: 'owner.readonly@org-a.test',
          tenantId: ORG_A_ID,
          isTenantAdmin: true,
          isSuperAdmin: false,
          authVersion: 1,
        });
        res.status(200).json({
          token,
          user: {
            userId: OWNER_A_READONLY_ID,
            email: 'owner.readonly@org-a.test',
            fullName: 'Owen Owner Readonly',
            tenantId: ORG_A_ID,
            organizationId: ORG_A_ID,
            tenantName: 'Alpha Diagnostics Corp',
            tenantCode: 'ORG-ALPHA',
            departmentId: DEPT_A_ID,
            departmentName: 'Alpha Engineering',
            isTenantAdmin: true,
            isOrganizationAdmin: true,
            isOrganizationOwner: true,
            isSuperAdmin: false,
            effectivePermissions: ['Department.View', 'Organization.View'],
          },
        });
        return;
      }

      if (persona === 'orgA_employee_orgview') {
        const token = generateTestToken({
          userId: EMPLOYEE_A_ORGVIEW_ID,
          email: 'employee.orgview@org-a.test',
          tenantId: ORG_A_ID,
          isTenantAdmin: false,
          isSuperAdmin: false,
          authVersion: 1,
        });
        res.status(200).json({
          token,
          user: {
            userId: EMPLOYEE_A_ORGVIEW_ID,
            email: 'employee.orgview@org-a.test',
            fullName: 'Evan Employee OrgView',
            tenantId: ORG_A_ID,
            organizationId: ORG_A_ID,
            tenantName: 'Alpha Diagnostics Corp',
            tenantCode: 'ORG-ALPHA',
            departmentId: DEPT_A2_ID,
            departmentName: 'Alpha Finance',
            isTenantAdmin: false,
            isOrganizationAdmin: false,
            isOrganizationOwner: false,
            isSuperAdmin: false,
            effectivePermissions: ['Organization.View'],
          },
        });
        return;
      }

      if (persona === 'superadmin_no_org') {
        const token = generateTestToken({
          userId: SUPER_NO_ORG_ID,
          email: 'super.noorg@paypulse.test',
          tenantId: '',
          isTenantAdmin: false,
          isSuperAdmin: true,
        });
        res.status(200).json({
          token,
          user: {
            userId: SUPER_NO_ORG_ID,
            email: 'super.noorg@paypulse.test',
            fullName: 'Sora SuperAdmin NoOrg',
            tenantId: '',
            organizationId: null,
            tenantName: '',
            tenantCode: '',
            departmentId: null,
            departmentName: null,
            isTenantAdmin: false,
            isOrganizationAdmin: false,
            isOrganizationOwner: false,
            isSuperAdmin: true,
            effectivePermissions: ['*'],
          },
        });
        return;
      }

      if (persona === 'orgA_deactivate_only') {
        const token = generateTestToken({
          userId: ADMIN_A_DEACT_ONLY_ID,
          email: 'deact.only@org-a.test',
          tenantId: ORG_A_ID,
          isTenantAdmin: true,
          isSuperAdmin: false,
          authVersion: 1,
        });
        res.status(200).json({
          token,
          user: {
            userId: ADMIN_A_DEACT_ONLY_ID,
            email: 'deact.only@org-a.test',
            fullName: 'Diana Deactivate Admin',
            tenantId: ORG_A_ID,
            organizationId: ORG_A_ID,
            tenantName: 'Alpha Diagnostics Corp',
            tenantCode: 'ORG-ALPHA',
            departmentId: DEPT_A_ID,
            departmentName: 'Alpha Engineering',
            isTenantAdmin: true,
            isOrganizationAdmin: true,
            isOrganizationOwner: false,
            isSuperAdmin: false,
            effectivePermissions: ['OrganizationMember.Deactivate', 'Department.View'],
          },
        });
        return;
      }

      if (persona === 'orgA_reactivate_only') {
        const token = generateTestToken({
          userId: ADMIN_A_REACT_ONLY_ID,
          email: 'react.only@org-a.test',
          tenantId: ORG_A_ID,
          isTenantAdmin: true,
          isSuperAdmin: false,
          authVersion: 1,
        });
        res.status(200).json({
          token,
          user: {
            userId: ADMIN_A_REACT_ONLY_ID,
            email: 'react.only@org-a.test',
            fullName: 'Ryan Reactivate Admin',
            tenantId: ORG_A_ID,
            organizationId: ORG_A_ID,
            tenantName: 'Alpha Diagnostics Corp',
            tenantCode: 'ORG-ALPHA',
            departmentId: DEPT_A2_ID,
            departmentName: 'Alpha Finance',
            isTenantAdmin: true,
            isOrganizationAdmin: true,
            isOrganizationOwner: false,
            isSuperAdmin: false,
            effectivePermissions: ['OrganizationMember.Reactivate', 'Department.View'],
          },
        });
        return;
      }

      res.status(404).json({ error: `Unknown E2E persona: ${persona}` });
    });
  },
});

const port = Number(process.env.PORT || 3000);
const server = app.listen(port, '127.0.0.1', () => {
  console.log(
    JSON.stringify({
      event: 'p5_0_offline_server_ready',
      url: `http://127.0.0.1:${port}`,
      paypulseEnv: process.env.PAYPULSE_ENV,
      nodeEnv: process.env.NODE_ENV,
      supabaseConfigured: false,
    })
  );
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});
