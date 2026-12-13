// ==============================================================================
// PAYPULSE — SUPER ADMIN & ADMIN DASHBOARD SECURITY, MODULE & DATA TEST SUITE
// File: tests/dashboard.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import {
  MODULE_KEYS,
  PERMISSIONS,
  isPlatformOnlyModule,
} from '../src/shared/constants/permissions.js';
import { auditLogsService } from '../src/features/audit-logs/audit-logs.service.js';
import { payrollService } from '../src/features/payroll/payroll.service.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import {
  FLATTENED_NAV_SECTIONS,
  filterNavSections,
} from '../src/client/components/layout/sidebar.js';
import { evaluatePermission } from '../src/features/access-control/hooks/use-permission.js';
import {
  SuperAdminDashboard,
  AdminDashboard,
  DashboardKpiSkeleton,
  DashboardChartSkeleton,
  DashboardTableRowsSkeleton,
  DashboardActivitySkeleton,
} from '../src/features/dashboard/index.js';

const MOD_ADMIN_DASHBOARD = 'a0000000-0000-0000-0000-000000000022';
const MOD_SUPER_ADMIN_DASHBOARD = 'a0000000-0000-0000-0000-000000000023';
const ACT_ADMIN_DASHBOARD_VIEW = 'b0000000-0000-0000-0000-000000000221';
const MOD_DEPARTMENT = 'a0000000-0000-0000-0000-000000000012';
const ACT_DEPARTMENT_VIEW = 'b0000000-0000-0000-0000-000000000121';
const MOD_PROFILE = 'a0000000-0000-0000-0000-000000000013';
const ACT_PROFILE_VIEW = 'b0000000-0000-0000-0000-000000000131';
const MOD_PAYROLL = '10000000-0000-0000-0000-000000000003';
const ACT_PAYROLL_VIEW = '20000000-0000-0000-0000-000000000021';
const MOD_AUDIT = 'a0000000-0000-0000-0000-000000000020';

describe('PayPulse — Super Admin & Admin Dashboards', () => {
  const app = createApp();

  let orgA: any;
  let orgB: any;
  let deptA1: any;
  let deptA1Child: any;
  let deptA2: any;
  let deptB1: any;

  let superAdminToken: string;
  let ownerA: any;
  let ownerAToken: string;
  let nonOwnerAdminA: any;
  let nonOwnerAdminAToken: string;
  let memberDashOnlyA: any;
  let memberDashOnlyAToken: string;
  let memberScopedA: any;
  let memberScopedAToken: string;
  let memberNoDashA: any;
  let memberNoDashAToken: string;
  let ownerB: any;
  let ownerBToken: string;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(async () => {
    db.resetTestData();
    db.seedCatalog();

    // Stub Supabase client so offline tests rely deterministically on repository state
    const mockSupabase = {
      from: vi.fn().mockImplementation(() => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            order: vi.fn().mockReturnValue({
              range: vi.fn().mockResolvedValue({ data: null, count: 0, error: null }),
            }),
          }),
          order: vi.fn().mockReturnValue({
            range: vi.fn().mockResolvedValue({ data: null, count: 0, error: null }),
          }),
        }),
        insert: vi.fn().mockResolvedValue({ error: null }),
      })),
    };
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(mockSupabase as any);

    orgA = db.createTenant({ name: 'Alpha Corp', code: 'ALPHA', isActive: true, status: 'Active' });
    orgB = db.createTenant({ name: 'Beta Labs', code: 'BETA', isActive: true, status: 'Active' });

    deptA1 = db.createDepartment({ tenantId: orgA.id, code: 'ENG', name: 'Engineering' });
    deptA1Child = db.createDepartment({
      tenantId: orgA.id,
      parentDepartmentId: deptA1.id,
      code: 'ENG-BE',
      name: 'Backend Team',
    });
    deptA2 = db.createDepartment({ tenantId: orgA.id, code: 'FIN', name: 'Finance' });
    deptB1 = db.createDepartment({ tenantId: orgB.id, code: 'OPS', name: 'Beta Operations' });

    // Enable modules for Org A and Org B
    db.setTenantModules(orgA.id, [
      MOD_ADMIN_DASHBOARD,
      MOD_DEPARTMENT,
      MOD_PROFILE,
      MOD_PAYROLL,
      MOD_AUDIT,
    ]);
    db.setTenantModules(orgB.id, [MOD_ADMIN_DASHBOARD, MOD_DEPARTMENT, MOD_PROFILE]);

    // Allocate AdminDashboard to MULTIPLE departments in Org A
    db.allocateDepartmentModules(orgA.id, deptA1.id, [MOD_ADMIN_DASHBOARD, MOD_DEPARTMENT, MOD_PROFILE]);
    db.allocateDepartmentModules(orgA.id, deptA2.id, [MOD_ADMIN_DASHBOARD, MOD_DEPARTMENT]);

    // Super Admin
    const superAdmin = db.createProfile({
      id: 'usr-dash-super',
      tenantId: orgA.id,
      departmentId: null,
      fullName: 'Platform Super Admin',
      email: 'super@paypulse.internal',
      isSuperAdmin: true,
      isTenantAdmin: false,
      isActive: true,
    });
    superAdminToken = generateTestToken({
      userId: superAdmin.id,
      tenantId: orgA.id,
      isSuperAdmin: true,
    });

    // Org A Owner
    ownerA = db.createProfile({
      id: 'usr-dash-owner-a',
      tenantId: orgA.id,
      departmentId: deptA1.id,
      fullName: 'Alice Owner',
      email: 'alice@alpha.com',
      isTenantAdmin: true,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgA.id,
      userId: ownerA.id,
      departmentId: deptA1.id,
      isOwner: true,
      isActive: true,
    });
    ownerAToken = generateTestToken({ userId: ownerA.id, tenantId: orgA.id, isTenantAdmin: true });

    // Org A Non-owner Admin (active ORG_ADMIN role per P1-03/OM-HIGH-03, no explicit AuditLogs.View)
    const orgAdminRoleAId = 'role-dash-org-admin-a';
    db.roles.set(orgAdminRoleAId, {
      id: orgAdminRoleAId,
      tenantId: orgA.id,
      code: 'ORG_ADMIN',
      name: 'Organization Administrator',
      roleType: 'CUSTOM',
      isDefault: false,
      isMutable: true,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    nonOwnerAdminA = db.createProfile({
      id: 'usr-dash-admin-a',
      tenantId: orgA.id,
      departmentId: deptA2.id,
      fullName: 'Bob OrgAdmin',
      email: 'bob@alpha.com',
      isTenantAdmin: true,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgA.id,
      userId: nonOwnerAdminA.id,
      roleId: orgAdminRoleAId,
      departmentId: deptA2.id,
      isOwner: false,
      isActive: true,
    });
    db.assignUserPermissions(orgA.id, nonOwnerAdminA.id, [ACT_ADMIN_DASHBOARD_VIEW]);
    nonOwnerAdminAToken = generateTestToken({
      userId: nonOwnerAdminA.id,
      tenantId: orgA.id,
      isTenantAdmin: true,
    });

    // Org A Regular Member with ONLY AdminDashboard.View (in deptA1)
    memberDashOnlyA = db.createProfile({
      id: 'usr-dash-only-a',
      tenantId: orgA.id,
      departmentId: deptA1.id,
      fullName: 'Carol DashOnly',
      email: 'carol@alpha.com',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgA.id,
      userId: memberDashOnlyA.id,
      departmentId: deptA1.id,
      isOwner: false,
      isActive: true,
    });
    db.assignUserPermissions(orgA.id, memberDashOnlyA.id, [ACT_ADMIN_DASHBOARD_VIEW]);
    memberDashOnlyAToken = generateTestToken({ userId: memberDashOnlyA.id, tenantId: orgA.id });

    // Org A Regular Member in deptA1 with AdminDashboard.View + Department.View + Profile.View
    memberScopedA = db.createProfile({
      id: 'usr-dash-scoped-a',
      tenantId: orgA.id,
      departmentId: deptA1.id,
      fullName: 'Dan Scoped',
      email: 'dan@alpha.com',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgA.id,
      userId: memberScopedA.id,
      departmentId: deptA1.id,
      isOwner: false,
      isActive: true,
    });
    db.assignUserPermissions(orgA.id, memberScopedA.id, [
      ACT_ADMIN_DASHBOARD_VIEW,
      ACT_DEPARTMENT_VIEW,
      ACT_PROFILE_VIEW,
    ]);
    memberScopedAToken = generateTestToken({ userId: memberScopedA.id, tenantId: orgA.id });

    // Org A Regular Member in deptA1Child (so subtree count includes child) with NO dashboard permission
    memberNoDashA = db.createProfile({
      id: 'usr-dash-nodash-a',
      tenantId: orgA.id,
      departmentId: deptA1Child.id,
      fullName: 'Eve NoDash',
      email: 'eve@alpha.com',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgA.id,
      userId: memberNoDashA.id,
      departmentId: deptA1Child.id,
      isOwner: false,
      isActive: true,
    });
    memberNoDashAToken = generateTestToken({ userId: memberNoDashA.id, tenantId: orgA.id });

    // Org B Owner
    ownerB = db.createProfile({
      id: 'usr-dash-owner-b',
      tenantId: orgB.id,
      departmentId: deptB1.id,
      fullName: 'Frank BetaOwner',
      email: 'frank@beta.com',
      isTenantAdmin: true,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgB.id,
      userId: ownerB.id,
      departmentId: deptB1.id,
      isOwner: true,
      isActive: true,
    });
    ownerBToken = generateTestToken({ userId: ownerB.id, tenantId: orgB.id, isTenantAdmin: true });

    // Seed real audit logs in Org A and Org B
    await auditLogsService.recordAuditLog({
      organizationId: orgA.id,
      module: 'DEPARTMENT',
      entityType: 'departments',
      entityId: deptA1.id,
      action: 'CREATE',
      newValues: { name: 'Engineering' },
    });
    await auditLogsService.recordAuditLog({
      organizationId: orgB.id,
      module: 'DEPARTMENT',
      entityType: 'departments',
      entityId: deptB1.id,
      action: 'CREATE',
      newValues: { name: 'Beta Operations' },
    });

    // Seed a payroll run for Org A
    payrollService.computePayroll(
      {
        userId: ownerA.id,
        organizationId: orgA.id,
        tenantId: orgA.id,
        departmentId: deptA1.id,
        fullName: ownerA.fullName,
        isOrganizationOwner: true,
        isOrganizationAdmin: true,
        isTenantAdmin: true,
        isSuperAdmin: false,
        isActive: true,
      },
      { periodStart: '2026-11-01', periodEnd: '2026-11-15' }
    );
  });

  // ============================================================================
  // 1. MODULE REGISTRATION & ALLOCATION BOUNDARIES
  // ============================================================================
  describe('1. Module Registration & Multi-Department Allocation', () => {
    it('registers AdminDashboard and SuperAdminDashboard as distinct catalog modules', () => {
      const adminMod = db.modules.get(MOD_ADMIN_DASHBOARD);
      const superMod = db.modules.get(MOD_SUPER_ADMIN_DASHBOARD);

      expect(adminMod?.code).toBe(MODULE_KEYS.ADMIN_DASHBOARD);
      expect(superMod?.code).toBe(MODULE_KEYS.SUPER_ADMIN_DASHBOARD);
      expect(superMod?.category).toBe('Platform');
      expect(isPlatformOnlyModule(superMod?.code)).toBe(true);
      expect(isPlatformOnlyModule(adminMod?.code)).toBe(false);

      // AdminDashboard has AdminDashboard.View; SuperAdminDashboard has zero actions
      const adminActions = Array.from(db.moduleActions.values()).filter((a) => a.moduleId === MOD_ADMIN_DASHBOARD);
      const superActions = Array.from(db.moduleActions.values()).filter((a) => a.moduleId === MOD_SUPER_ADMIN_DASHBOARD);
      expect(adminActions.map((a) => a.fullKey)).toEqual([PERMISSIONS.ADMIN_DASHBOARD.VIEW]);
      expect(superActions).toHaveLength(0);
    });

    it('allocates AdminDashboard to multiple departments without duplicating module records', () => {
      const modulesBefore = db.modules.size;
      const eff1 = db.getDepartmentEffectiveModules(orgA.id, deptA1.id);
      const eff1Child = db.getDepartmentEffectiveModules(orgA.id, deptA1Child.id);
      const eff2 = db.getDepartmentEffectiveModules(orgA.id, deptA2.id);

      expect(eff1.some((m) => m.code === 'AdminDashboard')).toBe(true);
      expect(eff1Child.some((m) => m.code === 'AdminDashboard')).toBe(true); // inherited
      expect(eff2.some((m) => m.code === 'AdminDashboard')).toBe(true);
      expect(db.modules.size).toBe(modulesBefore);
    });

    it('blocks allocating SuperAdminDashboard to organizations or departments', async () => {
      expect(() => db.setTenantModules(orgA.id, [MOD_SUPER_ADMIN_DASHBOARD])).toThrow(/platform-restricted/i);
      expect(() => db.allocateDepartmentModules(orgA.id, deptA1.id, [MOD_SUPER_ADMIN_DASHBOARD])).toThrow(
        /platform-restricted/i
      );

      const orgRes = await request(app)
        .put(`/api/organizations/${orgA.id}/modules`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ moduleCodes: ['Department', 'SuperAdminDashboard'] });
      expect(orgRes.status).toBe(400);
      expect(orgRes.body.error).toMatch(/platform-restricted/i);

      const deptRes = await request(app)
        .put(`/api/departments/${deptA1.id}/modules`)
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({ moduleIds: [MOD_SUPER_ADMIN_DASHBOARD] });
      expect(deptRes.status).toBe(400);
      expect(deptRes.body.error).toMatch(/platform-restricted/i);
    });

    it('excludes SuperAdminDashboard from role permission matrix', async () => {
      const MOD_ROLE_PERMISSION = 'a0000000-0000-0000-0000-000000000017';
      db.setTenantModules(orgA.id, [
        MOD_ADMIN_DASHBOARD,
        MOD_DEPARTMENT,
        MOD_PROFILE,
        MOD_PAYROLL,
        MOD_AUDIT,
        MOD_ROLE_PERMISSION,
      ]);
      const roleId = 'role-custom-mgr-dash';
      db.roles.set(roleId, {
        id: roleId,
        organizationId: orgA.id,
        tenantId: orgA.id,
        code: 'CUSTOM_MGR',
        name: 'Custom Manager',
        roleType: 'CUSTOM',
        isDefault: false,
        isMutable: true,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any);
      const res = await request(app)
        .get(`/api/access-control/matrix/${roleId}`)
        .set('Authorization', `Bearer ${ownerAToken}`);
      expect(res.status).toBe(200);
      const codes = res.body.data.modules.map((m: any) => m.code);
      expect(codes).toContain('AdminDashboard');
      expect(codes).not.toContain('SuperAdminDashboard');
    });
  });

  // ============================================================================
  // 2. SUPER ADMIN DASHBOARD AUTHORIZATION & DATA
  // ============================================================================
  describe('2. Super Admin Dashboard API (/api/super-admin/dashboard/*)', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const res = await request(app).get('/api/super-admin/dashboard/summary');
      expect(res.status).toBe(401);
    });

    it('rejects Organization Owner, Non-Owner Admin, and Users holding AdminDashboard.View with 403', async () => {
      for (const token of [ownerAToken, nonOwnerAdminAToken, memberDashOnlyAToken, memberScopedAToken, ownerBToken]) {
        for (const path of ['/summary', '/organizations', '/analytics', '/activity']) {
          const res = await request(app)
            .get(`/api/super-admin/dashboard${path}`)
            .set('Authorization', `Bearer ${token}`);
          expect(res.status).toBe(403);
        }
      }
    });

    it('serves real platform-wide summary, organizations, analytics, and activity to Super Admin', async () => {
      const [summaryRes, orgsRes, analyticsRes, activityRes] = await Promise.all([
        request(app).get('/api/super-admin/dashboard/summary?days=30').set('Authorization', `Bearer ${superAdminToken}`),
        request(app).get('/api/super-admin/dashboard/organizations?limit=10&offset=0').set('Authorization', `Bearer ${superAdminToken}`),
        request(app).get('/api/super-admin/dashboard/analytics').set('Authorization', `Bearer ${superAdminToken}`),
        request(app).get('/api/super-admin/dashboard/activity?limit=10&offset=0').set('Authorization', `Bearer ${superAdminToken}`),
      ]);

      expect(summaryRes.status).toBe(200);
      expect(summaryRes.body.data.organizations.total).toBeGreaterThanOrEqual(2);
      expect(summaryRes.body.data.departments.total).toBeGreaterThanOrEqual(4);
      expect(summaryRes.body.data.moduleAllocations.total).toBeGreaterThanOrEqual(8);

      expect(orgsRes.status).toBe(200);
      const codes = orgsRes.body.data.items.map((o: any) => o.code);
      expect(codes).toContain('ALPHA');
      expect(codes).toContain('BETA');

      expect(analyticsRes.status).toBe(200);
      expect(analyticsRes.body.data.organizationsByStatus.length).toBeGreaterThan(0);
      expect(analyticsRes.body.data.organizationGrowth).toHaveLength(6);

      expect(activityRes.status).toBe(200);
      expect(activityRes.body.data.total).toBeGreaterThanOrEqual(2);
    });
  });

  // ============================================================================
  // 3. ADMIN DASHBOARD AUTHORIZATION, SCOPING & SECTION PERMISSIONS
  // ============================================================================
  describe('3. Admin Dashboard API (/api/admin-dashboard/*)', () => {
    it('blocks Platform Super Admin from the organization Admin Dashboard with 403', async () => {
      const res = await request(app)
        .get('/api/admin-dashboard/summary')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ADMIN_DASHBOARD_ORGANIZATION_USER_REQUIRED');
    });

    it('blocks organization users who do not hold AdminDashboard.View with 403', async () => {
      const res = await request(app)
        .get('/api/admin-dashboard/summary')
        .set('Authorization', `Bearer ${memberNoDashAToken}`);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ADMIN_DASHBOARD_FORBIDDEN');
    });

    it('allows AdminDashboard.View-only user to load summary but blocks restricted sections (no RBAC bypass)', async () => {
      const summary = await request(app)
        .get('/api/admin-dashboard/summary')
        .set('Authorization', `Bearer ${memberDashOnlyAToken}`);
      expect(summary.status).toBe(200);
      expect(summary.body.data.capabilities).toEqual({
        workforce: false,
        departments: false,
        payroll: false,
        activity: false,
        organizationWide: false,
      });
      expect(summary.body.data.employees).toBeUndefined();
      expect(summary.body.data.departments).toBeUndefined();
      expect(summary.body.data.payroll).toBeUndefined();

      for (const path of ['/workforce', '/departments', '/payroll', '/activity']) {
        const res = await request(app)
          .get(`/api/admin-dashboard${path}`)
          .set('Authorization', `Bearer ${memberDashOnlyAToken}`);
        expect(res.status).toBe(403);
      }
    });

    it('enforces department subtree boundaries for non-admin users and denies payroll/audit without grants', async () => {
      const [deptRes, wfRes, payRes, actRes] = await Promise.all([
        request(app).get('/api/admin-dashboard/departments').set('Authorization', `Bearer ${memberScopedAToken}`),
        request(app).get('/api/admin-dashboard/workforce').set('Authorization', `Bearer ${memberScopedAToken}`),
        request(app).get('/api/admin-dashboard/payroll').set('Authorization', `Bearer ${memberScopedAToken}`),
        request(app).get('/api/admin-dashboard/activity').set('Authorization', `Bearer ${memberScopedAToken}`),
      ]);

      expect(deptRes.status).toBe(200);
      const deptCodes = deptRes.body.data.rows.map((d: any) => d.code);
      expect(deptCodes).toContain('ENG');
      expect(deptCodes).toContain('ENG-BE'); // descendant included
      expect(deptCodes).not.toContain('FIN'); // sibling department excluded!
      expect(deptCodes).not.toContain('OPS'); // foreign organization excluded!

      expect(wfRes.status).toBe(200);
      const wfDeptLabels = wfRes.body.data.employeesByDepartment.map((d: any) => d.label);
      expect(wfDeptLabels).not.toContain('Finance');
      expect(wfDeptLabels).not.toContain('Beta Operations');

      // No payroll or audit permissions granted
      expect(payRes.status).toBe(403);
      expect(actRes.status).toBe(403);
    });

    it('enforces PO-DEC-06: non-owner Org Admin without AuditLogs.View cannot access /activity', async () => {
      const summaryRes = await request(app)
        .get('/api/admin-dashboard/summary')
        .set('Authorization', `Bearer ${nonOwnerAdminAToken}`);
      expect(summaryRes.status).toBe(200);
      expect(summaryRes.body.data.capabilities.activity).toBe(false);

      const actRes = await request(app)
        .get('/api/admin-dashboard/activity')
        .set('Authorization', `Bearer ${nonOwnerAdminAToken}`);
      expect(actRes.status).toBe(403);
    });

    it('scopes Organization Owner strictly to own org and never leaks salary/amount fields in payroll overview', async () => {
      const [summaryRes, payrollRes, activityRes] = await Promise.all([
        request(app).get('/api/admin-dashboard/summary').set('Authorization', `Bearer ${ownerAToken}`),
        request(app).get('/api/admin-dashboard/payroll').set('Authorization', `Bearer ${ownerAToken}`),
        request(app).get('/api/admin-dashboard/activity').set('Authorization', `Bearer ${ownerAToken}`),
      ]);

      expect(summaryRes.status).toBe(200);
      expect(summaryRes.body.data.organization.code).toBe('ALPHA');
      expect(summaryRes.body.data.departments.total).toBe(3); // ENG, ENG-BE, FIN (not Beta's OPS)

      expect(payrollRes.status).toBe(200);
      expect(payrollRes.body.data.pendingRuns).toBe(1);
      // Ensure no sensitive salary / payout totals are exposed
      const serialized = JSON.stringify(payrollRes.body.data);
      expect(serialized).not.toMatch(/totalGross|totalNet|baseSalary|netPay|items/);

      expect(activityRes.status).toBe(200);
      for (const item of activityRes.body.data.items) {
        expect(item.organizationId).toBe(orgA.id);
      }

      // Cross-organization header spoofing is rejected
      const spoofRes = await request(app)
        .get('/api/admin-dashboard/summary')
        .set('Authorization', `Bearer ${ownerAToken}`)
        .set('x-organization-id', orgB.id);
      expect(spoofRes.status).toBe(403);
    });
  });

  // ============================================================================
  // 4. NAVIGATION SEPARATION & COMPONENT EXPORTS
  // ============================================================================
  describe('4. Navigation Authorization & UI Component Contracts', () => {
    it('shows Platform Overview only to Super Admin and Organization Overview only to authorized org users', () => {
      const superVisible = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: true,
        hasPermission: () => true,
      }).flatMap((s) => s.items.map((i) => i.id));
      expect(superVisible).toContain('super-admin-dashboard');
      expect(superVisible).not.toContain('admin-dashboard');

      const orgAdminVisible = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: false,
        hasPermission: (k) => evaluatePermission([PERMISSIONS.ADMIN_DASHBOARD.VIEW], k),
        allocatedModules: ['Department', 'EmployeeProfile', 'RolePermission', 'AdminDashboard'],
      }).flatMap((s) => s.items.map((i) => i.id));
      expect(orgAdminVisible).toContain('admin-dashboard');
      expect(orgAdminVisible).not.toContain('super-admin-dashboard');

      const unauthUserVisible = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: false,
        hasPermission: (k) => evaluatePermission([PERMISSIONS.DEPARTMENT.VIEW], k),
        allocatedModules: ['Department', 'EmployeeProfile', 'RolePermission', 'AdminDashboard'],
      }).flatMap((s) => s.items.map((i) => i.id));
      expect(unauthUserVisible).not.toContain('admin-dashboard');
      expect(unauthUserVisible).not.toContain('super-admin-dashboard');
    });

    it('exports both distinct dashboard components and reusable skeleton primitives', () => {
      expect(typeof SuperAdminDashboard).toBe('function');
      expect(typeof AdminDashboard).toBe('function');
      expect(SuperAdminDashboard).not.toBe(AdminDashboard);
      expect(typeof DashboardKpiSkeleton).toBe('function');
      expect(typeof DashboardChartSkeleton).toBe('function');
      expect(typeof DashboardTableRowsSkeleton).toBe('function');
      expect(typeof DashboardActivitySkeleton).toBe('function');
    });
  });
});
