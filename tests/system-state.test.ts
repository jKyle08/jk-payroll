// ==============================================================================
// PAYPULSE — SYSTEM STATE & MODULE AVAILABILITY TEST SUITE
// File: tests/system-state.test.ts
// Covers all 12 acceptance scenarios:
//   1. Org with no allocated modules -> NO_MODULES
//   2. Org with allocated modules -> not NO_MODULES
//   3. User lacking module permission -> UNAUTHORIZED (not NO_MODULES or UNDER_DEVELOPMENT)
//   4. Module under maintenance -> MAINTENANCE (module scope)
//   5. Global maintenance -> MAINTENANCE (platform scope, blocks protected content)
//   6. Unreleased module -> UNDER_DEVELOPMENT (after auth/RBAC)
//   7. Loading request -> LOADING (skeleton, never premature NO_MODULES)
//   8. API failure -> ERROR (never confused with NO_MODULES)
//   9. Direct URL/API access does not bypass authorization or maintenance
//  10. Module-specific maintenance does not block other available modules
//  11. SuperAdminDashboard remains restricted to Platform Super Admin
//  12. AdminDashboard respects org allocation and department permissions
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { PERMISSIONS } from '../src/shared/constants/permissions.js';
import { systemStateService } from '../src/features/system-state/system-state.service.js';
import {
  resolveSystemState,
  NoModulesAvailablePage,
  MaintenancePage,
  UnderDevelopmentPage,
  SystemStateSkeleton,
  SystemStateErrorView,
  SystemAvailabilityGuard,
  type SystemAvailabilityResponse,
} from '../src/features/system-state/index.js';
import { FLATTENED_NAV_SECTIONS, filterNavSections } from '../src/client/components/layout/sidebar.js';
import { evaluatePermission } from '../src/features/access-control/hooks/use-permission.js';
import * as supabaseModule from '../src/server/db/supabase.js';

const MOD_ADMIN_DASHBOARD = 'a0000000-0000-0000-0000-000000000022';
const MOD_DEPARTMENT = 'a0000000-0000-0000-0000-000000000012';
const MOD_PAYROLL = '10000000-0000-0000-0000-000000000003';

describe('PayPulse — System State Pages & Module Availability', () => {
  const app = createApp();

  let orgWithModules: any;
  let orgEmpty: any;
  let deptA: any;
  let superAdminToken: string;
  let ownerWithModsToken: string;
  let ownerEmptyOrgToken: string;
  let memberNoPermToken: string;

  afterEach(() => {
    systemStateService.clearMaintenanceOverride();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    db.resetTestData();
    db.seedCatalog();
    systemStateService.clearMaintenanceOverride();

    const mockSupabase = {
      from: vi.fn().mockImplementation(() => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      })),
    };
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(mockSupabase as any);

    orgWithModules = db.createTenant({ name: 'Acme Corp', code: 'ACME', isActive: true, status: 'Active' });
    orgEmpty = db.createTenant({ name: 'Empty Org', code: 'EMPTY', isActive: true, status: 'Active' });
    deptA = db.createDepartment({ tenantId: orgWithModules.id, code: 'OPS', name: 'Operations' });

    // Only orgWithModules has allocated modules; orgEmpty has ZERO modules
    db.setTenantModules(orgWithModules.id, [MOD_ADMIN_DASHBOARD, MOD_DEPARTMENT, MOD_PAYROLL]);
    db.setTenantModules(orgEmpty.id, []);

    const superAdmin = db.createProfile({
      id: 'usr-sys-super',
      tenantId: orgWithModules.id,
      departmentId: null,
      fullName: 'Super Admin',
      email: 'super@paypulse.internal',
      isSuperAdmin: true,
      isTenantAdmin: false,
      isActive: true,
    });
    superAdminToken = generateTestToken({ userId: superAdmin.id, tenantId: orgWithModules.id, isSuperAdmin: true });

    const ownerWithMods = db.createProfile({
      id: 'usr-sys-owner-a',
      tenantId: orgWithModules.id,
      departmentId: deptA.id,
      fullName: 'Alice Acme',
      email: 'alice@acme.com',
      isTenantAdmin: true,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgWithModules.id,
      userId: ownerWithMods.id,
      departmentId: deptA.id,
      isOwner: true,
      isActive: true,
    });
    ownerWithModsToken = generateTestToken({ userId: ownerWithMods.id, tenantId: orgWithModules.id, isTenantAdmin: true });

    const ownerEmpty = db.createProfile({
      id: 'usr-sys-owner-empty',
      tenantId: orgEmpty.id,
      departmentId: null,
      fullName: 'Bob Empty',
      email: 'bob@empty.com',
      isTenantAdmin: true,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgEmpty.id,
      userId: ownerEmpty.id,
      departmentId: null,
      isOwner: true,
      isActive: true,
    });
    ownerEmptyOrgToken = generateTestToken({ userId: ownerEmpty.id, tenantId: orgEmpty.id, isTenantAdmin: true });

    const memberNoPerm = db.createProfile({
      id: 'usr-sys-member-noperm',
      tenantId: orgWithModules.id,
      departmentId: deptA.id,
      fullName: 'Carol Staff',
      email: 'carol@acme.com',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgWithModules.id,
      userId: memberNoPerm.id,
      departmentId: deptA.id,
      isOwner: false,
      isActive: true,
    });
    memberNoPermToken = generateTestToken({ userId: memberNoPerm.id, tenantId: orgWithModules.id });
  });

  // ============================================================================
  // 1. BACKEND AVAILABILITY & MAINTENANCE API
  // ============================================================================
  describe('1. Backend Availability API (/api/system/*) & Enforcement', () => {
    it('reports hasAllocatedModules: false for an organization with no modules and never leaks unallocated modules', async () => {
      const res = await request(app)
        .get('/api/system/availability')
        .set('Authorization', `Bearer ${ownerEmptyOrgToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.organization.hasAllocatedModules).toBe(false);
      expect(res.body.data.organization.allocatedModules).toEqual([]);
      expect(Object.keys(res.body.data.modules)).toEqual([]);
    });

    it('reports only allocated modules (with release statuses) for an organization with modules', async () => {
      const res = await request(app)
        .get('/api/system/availability')
        .set('Authorization', `Bearer ${ownerWithModsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.organization.hasAllocatedModules).toBe(true);
      expect(res.body.data.organization.allocatedModules).toEqual(
        expect.arrayContaining(['AdminDashboard', 'Department', 'PayrollProcessing'])
      );
      expect(res.body.data.organization.allocatedModules).not.toContain('SuperAdminDashboard');
      expect(res.body.data.modules.AdminDashboard.status).toBe('AVAILABLE');
      expect(res.body.data.modules.PayrollProcessing.status).toBe('UNDER_DEVELOPMENT');
    });

    it('enforces module-specific maintenance on backend without blocking other modules', async () => {
      systemStateService.setMaintenanceOverride({
        modules: {
          AdminDashboard: {
            announcement: 'Rebuilding dashboard metrics.',
            expectedRestoration: '2026-11-28 03:00 UTC',
          },
        },
      });

      // AdminDashboard API returns 503 MODULE_MAINTENANCE
      const adminDashRes = await request(app)
        .get('/api/admin-dashboard/summary')
        .set('Authorization', `Bearer ${ownerWithModsToken}`);
      expect(adminDashRes.status).toBe(503);
      expect(adminDashRes.body.code).toBe('MODULE_MAINTENANCE');
      expect(adminDashRes.body.maintenance.expectedRestoration).toBe('2026-11-28 03:00 UTC');

      // SuperAdminDashboard remains unaffected (200)
      const superDashRes = await request(app)
        .get('/api/super-admin/dashboard/summary')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(superDashRes.status).toBe(200);
    });

    it('enforces global platform maintenance across protected endpoints and public status check', async () => {
      systemStateService.setMaintenanceOverride({
        global: true,
        announcement: 'Scheduled platform upgrade.',
      });

      const pubRes = await request(app).get('/api/system/status');
      expect(pubRes.status).toBe(200);
      expect(pubRes.body.data.maintenance.active).toBe(true);
      expect(pubRes.body.data.maintenance.expectedRestoration).toBeNull(); // never invented

      const adminRes = await request(app)
        .get('/api/admin-dashboard/summary')
        .set('Authorization', `Bearer ${ownerWithModsToken}`);
      expect(adminRes.status).toBe(503);
      expect(adminRes.body.code).toBe('SYSTEM_MAINTENANCE');

      const superRes = await request(app)
        .get('/api/super-admin/dashboard/summary')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(superRes.status).toBe(503);
      expect(superRes.body.code).toBe('SYSTEM_MAINTENANCE');
    });

    it('rejects unauthenticated access to /api/system/availability with 401 and blocks SuperAdminDashboard for org users', async () => {
      const unauth = await request(app).get('/api/system/availability');
      expect(unauth.status).toBe(401);

      const nonSuper = await request(app)
        .get('/api/super-admin/dashboard/summary')
        .set('Authorization', `Bearer ${memberNoPermToken}`);
      expect(nonSuper.status).toBe(403);
    });
  });

  // ============================================================================
  // 2. CENTRALIZED STATE RESOLVER PRECEDENCE
  // ============================================================================
  describe('2. Centralized State Resolver Precedence (resolveSystemState)', () => {
    const baseAvailability: SystemAvailabilityResponse = {
      checkedAt: new Date().toISOString(),
      globalMaintenance: { active: false, scope: 'platform' },
      organizationMaintenance: { active: false, scope: 'organization' },
      organization: {
        id: 'org-1',
        name: 'Acme Corp',
        code: 'ACME',
        hasAllocatedModules: true,
        allocatedModules: ['AdminDashboard', 'Department', 'PayrollProcessing'],
      },
      modules: {
        AdminDashboard: { code: 'AdminDashboard', name: 'Organization Overview', status: 'AVAILABLE', releaseStatus: 'RELEASED' },
        Department: { code: 'Department', name: 'Departments', status: 'AVAILABLE', releaseStatus: 'RELEASED' },
        PayrollProcessing: {
          code: 'PayrollProcessing',
          name: 'Payroll Processing',
          status: 'UNDER_DEVELOPMENT',
          releaseStatus: 'UNDER_DEVELOPMENT',
          releaseAnnouncement: 'Payroll workspace coming soon.',
        },
      },
      supportContact: 'support@paypulse.internal',
    };

    it('returns LOADING while fetching and ERROR on API failure (never premature NO_MODULES)', () => {
      expect(
        resolveSystemState({
          isAuthenticated: true,
          isSuperAdmin: false,
          effectivePermissions: [],
          isLoading: true,
          error: null,
          availability: null,
        }).state
      ).toBe('LOADING');

      expect(
        resolveSystemState({
          isAuthenticated: true,
          isSuperAdmin: false,
          effectivePermissions: [],
          isLoading: false,
          error: new Error('Network down'),
          availability: null,
        }).state
      ).toBe('ERROR');
    });

    it('returns NO_MODULES when org has zero allocated modules, but UNAUTHORIZED when org has modules and user lacks permission', () => {
      const noMods = resolveSystemState({
        isAuthenticated: true,
        isSuperAdmin: false,
        effectivePermissions: [],
        isLoading: false,
        error: null,
        availability: {
          ...baseAvailability,
          organization: { id: 'org-2', name: 'Empty Org', code: 'EMPTY', hasAllocatedModules: false, allocatedModules: [] },
          modules: {},
        },
        moduleCode: 'Department',
        requiredPermission: PERMISSIONS.DEPARTMENT.VIEW,
      });
      expect(noMods.state).toBe('NO_MODULES');

      // Org HAS modules, user lacks permission -> UNAUTHORIZED (never NO_MODULES)
      const noPerm = resolveSystemState({
        isAuthenticated: true,
        isSuperAdmin: false,
        effectivePermissions: [],
        isLoading: false,
        error: null,
        availability: baseAvailability,
        moduleCode: 'Department',
        requiredPermission: PERMISSIONS.DEPARTMENT.VIEW,
      });
      expect(noPerm.state).toBe('UNAUTHORIZED');
    });

    it('enforces authorization BEFORE Under Development (unauthorized user never sees Coming Soon)', () => {
      const unauthUnreleased = resolveSystemState({
        isAuthenticated: true,
        isSuperAdmin: false,
        effectivePermissions: [PERMISSIONS.DEPARTMENT.VIEW],
        isLoading: false,
        error: null,
        availability: baseAvailability,
        moduleCode: 'PayrollProcessing',
        requiredPermission: PERMISSIONS.PAYROLL_PROCESSING.VIEW,
      });
      expect(unauthUnreleased.state).toBe('UNAUTHORIZED');

      const authUnreleased = resolveSystemState({
        isAuthenticated: true,
        isSuperAdmin: false,
        effectivePermissions: [PERMISSIONS.PAYROLL_PROCESSING.VIEW],
        isLoading: false,
        error: null,
        availability: baseAvailability,
        moduleCode: 'PayrollProcessing',
        requiredPermission: PERMISSIONS.PAYROLL_PROCESSING.VIEW,
      });
      expect(authUnreleased.state).toBe('UNDER_DEVELOPMENT');
      expect(authUnreleased.featureName).toBe('Payroll Processing');
    });

    it('isolates module maintenance so other modules remain AVAILABLE', () => {
      const withDeptMaint: SystemAvailabilityResponse = {
        ...baseAvailability,
        modules: {
          ...baseAvailability.modules,
          Department: {
            code: 'Department',
            name: 'Departments',
            status: 'MAINTENANCE',
            releaseStatus: 'RELEASED',
            maintenance: { active: true, scope: 'module', affectedService: 'Departments' },
          },
        },
      };

      expect(
        resolveSystemState({
          isAuthenticated: true,
          isSuperAdmin: false,
          effectivePermissions: [PERMISSIONS.DEPARTMENT.VIEW, PERMISSIONS.ADMIN_DASHBOARD.VIEW],
          isLoading: false,
          error: null,
          availability: withDeptMaint,
          moduleCode: 'Department',
          requiredPermission: PERMISSIONS.DEPARTMENT.VIEW,
        }).state
      ).toBe('MAINTENANCE');

      expect(
        resolveSystemState({
          isAuthenticated: true,
          isSuperAdmin: false,
          effectivePermissions: [PERMISSIONS.DEPARTMENT.VIEW, PERMISSIONS.ADMIN_DASHBOARD.VIEW],
          isLoading: false,
          error: null,
          availability: withDeptMaint,
          moduleCode: 'AdminDashboard',
          requiredPermission: PERMISSIONS.ADMIN_DASHBOARD.VIEW,
        }).state
      ).toBe('AVAILABLE');
    });

    it('keeps SuperAdminDashboard strictly restricted to Platform Super Admin', () => {
      expect(
        resolveSystemState({
          isAuthenticated: true,
          isSuperAdmin: false,
          effectivePermissions: [PERMISSIONS.ADMIN_DASHBOARD.VIEW],
          isLoading: false,
          error: null,
          availability: baseAvailability,
          moduleCode: 'SuperAdminDashboard',
          superAdminOnly: true,
        }).state
      ).toBe('UNAUTHORIZED');

      expect(
        resolveSystemState({
          isAuthenticated: true,
          isSuperAdmin: true,
          effectivePermissions: [],
          isLoading: false,
          error: null,
          availability: baseAvailability,
          moduleCode: 'SuperAdminDashboard',
          superAdminOnly: true,
        }).state
      ).toBe('AVAILABLE');
    });
  });

  // ============================================================================
  // 3. NAVIGATION INTEGRATION & COMPONENT EXPORTS
  // ============================================================================
  describe('3. Navigation Availability Badges & Component Contracts', () => {
    it('hides all org modules when hasAllocatedModules is false and badges Coming Soon / Maintenance modules', () => {
      const emptyOrgNav = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: false,
        hasPermission: () => true,
        hasAllocatedModules: false,
        allocatedModules: [],
      });
      expect(emptyOrgNav).toEqual([]);

      const withStatuses = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: false,
        hasPermission: (k) =>
          evaluatePermission([PERMISSIONS.DEPARTMENT.VIEW, PERMISSIONS.PAYROLL_COMPUTATION.VIEW], k),
        hasAllocatedModules: true,
        allocatedModules: ['Department', 'PayrollProcessing'],
        moduleStatuses: {
          Department: {
            code: 'Department',
            name: 'Departments',
            status: 'MAINTENANCE',
            releaseStatus: 'RELEASED',
          },
          PayrollProcessing: {
            code: 'PayrollProcessing',
            name: 'Payroll Processing',
            status: 'UNDER_DEVELOPMENT',
            releaseStatus: 'UNDER_DEVELOPMENT',
          },
        },
      }).flatMap((s) => s.items);

      expect(withStatuses.find((i) => i.id === 'departments')?.badge).toBe('Maintenance');
      expect(withStatuses.find((i) => i.id === 'payroll-computation')?.badge).toBe('Coming Soon');
    });

    it('exports all system-state pages, skeletons, and guard components', () => {
      expect(typeof NoModulesAvailablePage).toBe('function');
      expect(typeof MaintenancePage).toBe('function');
      expect(typeof UnderDevelopmentPage).toBe('function');
      expect(typeof SystemStateSkeleton).toBe('function');
      expect(typeof SystemStateErrorView).toBe('function');
      expect(typeof SystemAvailabilityGuard).toBe('function');
    });
  });
});
