// ==============================================================================
// PAYPULSE — ROLE PERMISSION MATRIX & USER PERMISSION OVERRIDES TEST SUITE
// File: tests/permissions-matrix-and-overrides.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { MODULE_RELEASE_REGISTRY } from '../src/features/system-state/types.js';
import { auditLogsService } from '../src/features/audit-logs/audit-logs.service.js';
import {
  RolePermissionMatrixMain,
  UserPermissionOverridesMain,
} from '../src/features/access-control/index.js';
import * as supabaseModule from '../src/server/db/supabase.js';

const MOD_DEPARTMENT = 'a0000000-0000-0000-0000-000000000012';
const ACT_DEPT_VIEW = 'b0000000-0000-0000-0000-000000000121';
const ACT_DEPT_ADD = 'b0000000-0000-0000-0000-000000000122';
const ACT_DEPT_EDIT = 'b0000000-0000-0000-0000-000000000123';

const MOD_ROLE_PERMISSION = 'a0000000-0000-0000-0000-000000000017';
const ACT_ROLE_PERM_VIEW = 'b0000000-0000-0000-0000-000000000171';

const MOD_USER_PERMISSION = 'a0000000-0000-0000-0000-000000000018';
const ACT_USER_PERM_VIEW = 'b0000000-0000-0000-0000-000000000181';

const MOD_PAYROLL = '10000000-0000-0000-0000-000000000003';
const ACT_PAYROLL_VIEW = '20000000-0000-0000-0000-000000000021';

const MOD_LEAVE_TYPE = '10000000-0000-0000-0000-000000000001';
const ACT_LEAVE_TYPE_VIEW = '20000000-0000-0000-0000-000000000001';

describe('PayPulse — Role Permission Matrix & User Permission Overrides', () => {
  const app = createApp();

  let orgA: any;
  let orgB: any;
  let deptA: any;
  let deptB: any;

  let ownerAToken: string;
  let viewerOnlyToken: string;
  let plainMemberAId: string;
  let plainMemberAToken: string;
  let memberBId: string;
  let customRoleAId: string;
  let customRoleBId: string;
  let systemRoleId: string;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    db.resetTestData();
    db.seedCatalog();

    const mockSupabase = {
      from: vi.fn().mockImplementation(() => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
        insert: vi.fn().mockResolvedValue({ error: null }),
      })),
    };
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(mockSupabase as any);

    orgA = db.createTenant({ name: 'Org Alpha', code: 'ALPHA', isActive: true, status: 'Active' });
    orgB = db.createTenant({ name: 'Org Beta', code: 'BETA', isActive: true, status: 'Active' });

    deptA = db.createDepartment({ tenantId: orgA.id, code: 'OPS', name: 'Operations' });
    deptB = db.createDepartment({ tenantId: orgB.id, code: 'FIN', name: 'Finance' });

    // Allocate Department, RolePermission, UserPermission, and Payroll to Org A (NOT LeaveType)
    db.setTenantModules(orgA.id, [
      MOD_DEPARTMENT,
      MOD_ROLE_PERMISSION,
      MOD_USER_PERMISSION,
      MOD_PAYROLL,
    ]);
    // Allocate only Department, RolePermission, UserPermission to deptA (NOT Payroll)
    db.allocateDepartmentModules(orgA.id, deptA.id, [
      MOD_DEPARTMENT,
      MOD_ROLE_PERMISSION,
      MOD_USER_PERMISSION,
    ]);

    db.setTenantModules(orgB.id, [MOD_DEPARTMENT, MOD_ROLE_PERMISSION, MOD_USER_PERMISSION]);
    db.allocateDepartmentModules(orgB.id, deptB.id, [MOD_DEPARTMENT, MOD_ROLE_PERMISSION, MOD_USER_PERMISSION]);

    // Owner A
    const ownerA = db.createProfile({
      id: 'usr-perm-owner-a',
      tenantId: orgA.id,
      departmentId: deptA.id,
      fullName: 'Alice Owner',
      email: 'alice@alpha.test',
      isTenantAdmin: true,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgA.id,
      userId: ownerA.id,
      departmentId: deptA.id,
      isOwner: true,
      isActive: true,
    });
    ownerAToken = generateTestToken({ userId: ownerA.id, tenantId: orgA.id, isTenantAdmin: true });

    // Custom role A with Department.View
    customRoleAId = 'role-alpha-analyst';
    db.roles.set(customRoleAId, {
      id: customRoleAId,
      organizationId: orgA.id,
      tenantId: orgA.id,
      code: 'ANALYST',
      name: 'Operations Analyst',
      roleType: 'CUSTOM',
      isDefault: false,
      isMutable: true,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any);
    db.rolePermissions.set(`rp-${customRoleAId}-${ACT_DEPT_VIEW}`, {
      id: `rp-${customRoleAId}-${ACT_DEPT_VIEW}`,
      roleId: customRoleAId,
      actionId: ACT_DEPT_VIEW,
      moduleActionId: ACT_DEPT_VIEW,
    } as any);

    // Custom role B (another tenant)
    customRoleBId = 'role-beta-mgr';
    db.roles.set(customRoleBId, {
      id: customRoleBId,
      organizationId: orgB.id,
      tenantId: orgB.id,
      code: 'BETA_MGR',
      name: 'Beta Manager',
      roleType: 'CUSTOM',
      isDefault: false,
      isMutable: true,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any);

    // Global SYSTEM role
    systemRoleId = 'role-global-sys';
    db.roles.set(systemRoleId, {
      id: systemRoleId,
      organizationId: null,
      tenantId: null,
      code: 'GLOBAL_SYSTEM_TEMPLATE',
      name: 'Global System Template',
      roleType: 'SYSTEM',
      isDefault: false,
      isMutable: false,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any);

    // Plain member in Org A assigned customRoleAId (Department.View only)
    plainMemberAId = 'usr-perm-member-a';
    db.createProfile({
      id: plainMemberAId,
      tenantId: orgA.id,
      departmentId: deptA.id,
      fullName: 'Bob Analyst',
      email: 'bob@alpha.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgA.id,
      userId: plainMemberAId,
      departmentId: deptA.id,
      isOwner: false,
      isActive: true,
    });
    db.userRoles.set(`ur-${plainMemberAId}`, {
      id: `ur-${plainMemberAId}`,
      tenantId: orgA.id,
      userId: plainMemberAId,
      roleId: customRoleAId,
      isActive: true,
      assignedAt: new Date(),
    } as any);
    plainMemberAToken = generateTestToken({ userId: plainMemberAId, tenantId: orgA.id, isTenantAdmin: false });

    // View-only auditor in Org A (RolePermission.View + UserPermission.View only — NO Edit)
    const viewerId = 'usr-perm-viewer-a';
    db.createProfile({
      id: viewerId,
      tenantId: orgA.id,
      departmentId: deptA.id,
      fullName: 'Clara Auditor',
      email: 'clara@alpha.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgA.id,
      userId: viewerId,
      departmentId: deptA.id,
      isOwner: false,
      isActive: true,
    });
    db.userPermissions.push(
      { tenantId: orgA.id, userId: viewerId, moduleActionId: ACT_ROLE_PERM_VIEW, effect: 'GRANT', grantedAt: new Date() },
      { tenantId: orgA.id, userId: viewerId, moduleActionId: ACT_USER_PERM_VIEW, effect: 'GRANT', grantedAt: new Date() }
    );
    viewerOnlyToken = generateTestToken({ userId: viewerId, tenantId: orgA.id, isTenantAdmin: false });

    // Member in Org B
    memberBId = 'usr-perm-member-b';
    db.createProfile({
      id: memberBId,
      tenantId: orgB.id,
      departmentId: deptB.id,
      fullName: 'Dan Beta',
      email: 'dan@beta.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: orgB.id,
      userId: memberBId,
      departmentId: deptB.id,
      isOwner: false,
      isActive: true,
    });
  });

  describe('1. Role Permission Matrix API (/api/access-control/matrix/:roleId)', () => {
    it('enforces RolePermission.View and RolePermission.Edit strictly', async () => {
      // Plain member without RolePermission.View is denied
      const deniedGet = await request(app)
        .get(`/api/access-control/matrix/${customRoleAId}`)
        .set('Authorization', `Bearer ${plainMemberAToken}`);
      expect(deniedGet.status).toBe(403);

      // View-only user can GET but cannot PUT
      const allowedGet = await request(app)
        .get(`/api/access-control/matrix/${customRoleAId}`)
        .set('Authorization', `Bearer ${viewerOnlyToken}`);
      expect(allowedGet.status).toBe(200);
      expect(allowedGet.body.data.grantedActionIds).toContain(ACT_DEPT_VIEW);

      const deniedPut = await request(app)
        .put(`/api/access-control/matrix/${customRoleAId}`)
        .set('Authorization', `Bearer ${viewerOnlyToken}`)
        .send({ grantedActionIds: [ACT_DEPT_VIEW, ACT_DEPT_ADD] });
      expect(deniedPut.status).toBe(403);
    });

    it('expands implicit View when mutating action is granted and records WP3 audit log', async () => {
      const auditSpy = vi.spyOn(auditLogsService, 'recordAuditLog');

      const res = await request(app)
        .put(`/api/access-control/matrix/${customRoleAId}`)
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({ grantedActionIds: [ACT_DEPT_ADD] });

      expect(res.status).toBe(200);
      expect(res.body.data.grantedActionIds).toContain(ACT_DEPT_ADD);
      expect(res.body.data.grantedActionIds).toContain(ACT_DEPT_VIEW);

      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: orgA.id,
          module: 'RBAC',
          entityType: 'role_permissions',
          entityId: customRoleAId,
          action: 'UPDATE',
        })
      );
    });

    it('blocks non-SuperAdmin from editing SYSTEM roles and blocks unallocated modules', async () => {
      const sysRes = await request(app)
        .put(`/api/access-control/matrix/${systemRoleId}`)
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({ grantedActionIds: [ACT_DEPT_VIEW] });
      expect(sysRes.status).toBe(403);
      expect(sysRes.body.code).toBe('SYSTEM_ROLE_MODIFICATION_FORBIDDEN');

      const unallocRes = await request(app)
        .put(`/api/access-control/matrix/${customRoleAId}`)
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({ grantedActionIds: [ACT_LEAVE_TYPE_VIEW] });
      expect(unallocRes.status).toBe(403);
      expect(unallocRes.body.code).toBe('MODULE_NOT_ALLOCATED');

      const crossTenantRes = await request(app)
        .get(`/api/access-control/matrix/${customRoleBId}`)
        .set('Authorization', `Bearer ${ownerAToken}`);
      expect(crossTenantRes.status).toBe(404);
    });
  });

  describe('2. User Permission Overrides API (/api/access-control/user-overrides/*)', () => {
    it('enforces UserPermission.View and UserPermission.Edit strictly', async () => {
      const deniedList = await request(app)
        .get('/api/access-control/user-overrides/members')
        .set('Authorization', `Bearer ${plainMemberAToken}`);
      expect(deniedList.status).toBe(403);

      const allowedList = await request(app)
        .get('/api/access-control/user-overrides/members')
        .set('Authorization', `Bearer ${viewerOnlyToken}`);
      expect(allowedList.status).toBe(200);
      expect(allowedList.body.data.some((m: any) => m.userId === plainMemberAId)).toBe(true);

      const deniedPut = await request(app)
        .put(`/api/access-control/user-overrides/${plainMemberAId}`)
        .set('Authorization', `Bearer ${viewerOnlyToken}`)
        .send({ overrides: [{ moduleActionId: ACT_DEPT_EDIT, effect: 'GRANT' }] });
      expect(deniedPut.status).toBe(403);
    });

    it('supports explicit GRANT and DENY overrides and reflects them in effectivePermissions', async () => {
      // Grant Department.Edit and Deny Department.View? First test Grant Department.Edit
      const grantRes = await request(app)
        .put(`/api/access-control/user-overrides/${plainMemberAId}`)
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({
          overrides: [{ moduleActionId: ACT_DEPT_EDIT, effect: 'GRANT' }],
        });
      expect(grantRes.status).toBe(200);
      expect(grantRes.body.data.grantCount).toBe(1);
      expect(grantRes.body.data.denyCount).toBe(0);
      expect(grantRes.body.data.effectivePermissions).toContain('Department.Edit');
      expect(grantRes.body.data.effectivePermissions).toContain('Department.View');

      // Explicit DENY on Department.View blocks Department module even though role granted it
      const denyRes = await request(app)
        .put(`/api/access-control/user-overrides/${plainMemberAId}`)
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({
          overrides: [{ moduleActionId: ACT_DEPT_VIEW, effect: 'DENY' }],
        });
      expect(denyRes.status).toBe(200);
      expect(denyRes.body.data.denyCount).toBe(1);
      expect(denyRes.body.data.effectivePermissions).not.toContain('Department.View');

      // Reset to role defaults restores Department.View
      const resetRes = await request(app)
        .delete(`/api/access-control/user-overrides/${plainMemberAId}`)
        .set('Authorization', `Bearer ${ownerAToken}`);
      expect(resetRes.status).toBe(200);
      expect(resetRes.body.data.overrides).toEqual([]);
      expect(resetRes.body.data.effectivePermissions).toContain('Department.View');
      expect(resetRes.body.data.effectivePermissions).not.toContain('Department.Edit');
    });

    it('rejects department ceiling violations, duplicate conflicts, and cross-tenant targets', async () => {
      // Payroll is allocated to Org A, but NOT to deptA -> GRANT must fail with 403
      const deptCeilingRes = await request(app)
        .put(`/api/access-control/user-overrides/${plainMemberAId}`)
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({
          overrides: [{ moduleActionId: ACT_PAYROLL_VIEW, effect: 'GRANT' }],
        });
      expect(deptCeilingRes.status).toBe(403);
      expect(deptCeilingRes.body.code).toBe('DEPARTMENT_MODULE_NOT_ALLOCATED');

      // Conflicting GRANT + DENY on same action -> 400
      const conflictRes = await request(app)
        .put(`/api/access-control/user-overrides/${plainMemberAId}`)
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({
          overrides: [
            { moduleActionId: ACT_DEPT_EDIT, effect: 'GRANT' },
            { moduleActionId: ACT_DEPT_EDIT, effect: 'DENY' },
          ],
        });
      expect(conflictRes.status).toBe(400);
      expect(conflictRes.body.code).toBe('DUPLICATE_OVERRIDE_CONFLICT');

      // Cross-tenant member -> 404 (no existence leak)
      const crossTenantRes = await request(app)
        .get(`/api/access-control/user-overrides/${memberBId}`)
        .set('Authorization', `Bearer ${ownerAToken}`);
      expect(crossTenantRes.status).toBe(404);
      expect(crossTenantRes.body.code).toBe('ORGANIZATION_MEMBER_NOT_FOUND');
    });
  });

  describe('3. Release Registry & UI Component Exports', () => {
    it('marks RolePermission and UserPermission as RELEASED and exports both page components', () => {
      expect(MODULE_RELEASE_REGISTRY.RolePermission.status).toBe('RELEASED');
      expect(MODULE_RELEASE_REGISTRY.UserPermission.status).toBe('RELEASED');
      expect(typeof RolePermissionMatrixMain).toBe('function');
      expect(typeof UserPermissionOverridesMain).toBe('function');
    });
  });
});
