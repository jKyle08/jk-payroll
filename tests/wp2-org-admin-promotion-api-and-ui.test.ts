// ==============================================================================
// PAYPULSE — WP-2 DEDICATED ORG_ADMIN PROMOTION API & UI WORKFLOW TESTS
// File: tests/wp2-org-admin-promotion-api-and-ui.test.ts
// Scope:
//   - Express API: POST /api/user-roles/promote-org-admin (owner-only guard,
//     eligibility enforcement, payload strictness, sanitized errors, RPC call path)
//   - Generic endpoint bypass prevention: POST /api/user-roles rejects ORG_ADMIN
//   - Frontend visibility helper: canPromoteMemberToOrgAdmin()
// ==============================================================================

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import { canPromoteMemberToOrgAdmin } from '../src/features/roles/components/UserRoleTableRow.js';
import { UserRoleItem } from '../src/features/roles/types.js';

describe('WP-2 — Dedicated Organization Admin Promotion API & UI', () => {
  const app = createApp();

  const ORG_A = 'b1000000-0000-0000-0000-00000000000a';
  const ORG_B = 'b1000000-0000-0000-0000-00000000000b';
  const DEPT_A = 'b2000000-0000-0000-0000-00000000000a';
  const DEPT_B = 'b2000000-0000-0000-0000-00000000000b';

  const U_SUPER = 'b3000000-0000-0000-0000-000000000001';
  const U_OWNER_A = 'b3000000-0000-0000-0000-000000000002';
  const U_ADMIN_A = 'b3000000-0000-0000-0000-000000000003';
  const U_MEMBER_A = 'b3000000-0000-0000-0000-000000000004';
  const U_INACTIVE_A = 'b3000000-0000-0000-0000-000000000005';
  const U_MEMBER_B = 'b3000000-0000-0000-0000-000000000006';

  const R_ORG_ADMIN_A = 'b4000000-0000-0000-0000-000000000001';
  const R_EMP_A = 'b4000000-0000-0000-0000-000000000002';
  const R_EMP_B = 'b4000000-0000-0000-0000-000000000003';

  let ownerToken: string;
  let orgAdminToken: string;
  let memberToken: string;
  let superAdminToken: string;

  beforeEach(() => {
    vi.restoreAllMocks();
    db.resetTestData();
    db.seedCatalog();

    db.createTenant({ id: ORG_A, name: 'WP2 Org A', code: 'WP2A', status: 'Active', isActive: true });
    db.createTenant({ id: ORG_B, name: 'WP2 Org B', code: 'WP2B', status: 'Active', isActive: true });

    db.createDepartment({ id: DEPT_A, tenantId: ORG_A, code: 'HQA', name: 'HQ A', parentDepartmentId: null });
    db.createDepartment({ id: DEPT_B, tenantId: ORG_B, code: 'HQB', name: 'HQ B', parentDepartmentId: null });

    db.roles.set(R_ORG_ADMIN_A, {
      id: R_ORG_ADMIN_A,
      organizationId: ORG_A,
      code: 'ORG_ADMIN',
      name: 'Organization Administrator',
      roleType: 'CUSTOM',
      isDefault: false,
      isMutable: true,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.roles.set(R_EMP_A, {
      id: R_EMP_A,
      organizationId: ORG_A,
      code: 'EMPLOYEE',
      name: 'Employee',
      roleType: 'CUSTOM',
      isDefault: true,
      isMutable: false,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.roles.set(R_EMP_B, {
      id: R_EMP_B,
      organizationId: ORG_B,
      code: 'EMPLOYEE',
      name: 'Employee B',
      roleType: 'CUSTOM',
      isDefault: true,
      isMutable: false,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    db.createProfile({
      id: U_SUPER,
      tenantId: ORG_A,
      departmentId: null,
      fullName: 'Super Admin',
      email: 'super@wp2.test',
      isSuperAdmin: true,
      isTenantAdmin: false,
      isActive: true,
      syncMembership: false,
    });
    db.createProfile({
      id: U_OWNER_A,
      tenantId: ORG_A,
      departmentId: DEPT_A,
      fullName: 'Owner A',
      email: 'owner@wp2.test',
      isSuperAdmin: false,
      isTenantAdmin: true,
      isActive: true,
      syncMembership: false,
    });
    db.createProfile({
      id: U_ADMIN_A,
      tenantId: ORG_A,
      departmentId: DEPT_A,
      fullName: 'Non-Owner Org Admin',
      email: 'admin@wp2.test',
      isSuperAdmin: false,
      isTenantAdmin: true,
      isActive: true,
      syncMembership: false,
    });
    db.createProfile({
      id: U_MEMBER_A,
      tenantId: ORG_A,
      departmentId: DEPT_A,
      fullName: 'Regular Member A',
      email: 'member@wp2.test',
      isSuperAdmin: false,
      isTenantAdmin: false,
      isActive: true,
      syncMembership: false,
    });
    db.createProfile({
      id: U_INACTIVE_A,
      tenantId: ORG_A,
      departmentId: DEPT_A,
      fullName: 'Inactive Member A',
      email: 'inactive@wp2.test',
      isSuperAdmin: false,
      isTenantAdmin: false,
      isActive: true,
      syncMembership: false,
    });
    db.createProfile({
      id: U_MEMBER_B,
      tenantId: ORG_B,
      departmentId: DEPT_B,
      fullName: 'Foreign Member B',
      email: 'member-b@wp2.test',
      isSuperAdmin: false,
      isTenantAdmin: false,
      isActive: true,
      syncMembership: false,
    });

    db.createOrganizationMember({
      organizationId: ORG_A,
      userId: U_OWNER_A,
      departmentId: DEPT_A,
      roleId: R_ORG_ADMIN_A,
      isOwner: true,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: ORG_A,
      userId: U_ADMIN_A,
      departmentId: DEPT_A,
      roleId: R_ORG_ADMIN_A,
      isOwner: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: ORG_A,
      userId: U_MEMBER_A,
      departmentId: DEPT_A,
      roleId: R_EMP_A,
      isOwner: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: ORG_A,
      userId: U_INACTIVE_A,
      departmentId: DEPT_A,
      roleId: R_EMP_A,
      isOwner: false,
      isActive: false,
    });
    db.createOrganizationMember({
      organizationId: ORG_B,
      userId: U_MEMBER_B,
      departmentId: DEPT_B,
      roleId: R_EMP_B,
      isOwner: false,
      isActive: true,
    });

    db.assignUserRole({ tenantId: ORG_A, userId: U_MEMBER_A, roleId: R_EMP_A });

    ownerToken = generateTestToken({ userId: U_OWNER_A, tenantId: ORG_A, departmentId: DEPT_A, isTenantAdmin: true });
    orgAdminToken = generateTestToken({ userId: U_ADMIN_A, tenantId: ORG_A, departmentId: DEPT_A, isTenantAdmin: true });
    memberToken = generateTestToken({ userId: U_MEMBER_A, tenantId: ORG_A, departmentId: DEPT_A, isTenantAdmin: false });
    superAdminToken = generateTestToken({ userId: U_SUPER, tenantId: ORG_A, isSuperAdmin: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Backend API Authorization & Eligibility', () => {
    it('allows verified organization owner to promote an eligible active member to ORG_ADMIN', async () => {
      const res = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ targetUserId: U_MEMBER_A });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        success: true,
        changed: true,
        userId: U_MEMBER_A,
        roleId: R_ORG_ADMIN_A,
        organizationId: ORG_A,
      });

      const promotedMember = db.getOrganizationMember(ORG_A, U_MEMBER_A);
      expect(promotedMember?.roleId).toBe(R_ORG_ADMIN_A);
      expect(promotedMember?.isOwner).toBe(false);
    });

    it('rejects non-owner ORG_ADMIN with HTTP 403', async () => {
      const res = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${orgAdminToken}`)
        .send({ targetUserId: U_MEMBER_A });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ORGANIZATION_OWNER_REQUIRED');
    });

    it('rejects regular member with HTTP 403', async () => {
      const res = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${memberToken}`)
        .send({ targetUserId: U_ADMIN_A });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ORGANIZATION_OWNER_REQUIRED');
    });

    it('rejects Platform SuperAdmin acting through org-owner workflow with HTTP 403', async () => {
      const res = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ targetUserId: U_MEMBER_A });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ORGANIZATION_OWNER_REQUIRED');
    });

    it('rejects unauthenticated requests with HTTP 401', async () => {
      const res = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .send({ targetUserId: U_MEMBER_A });

      expect(res.status).toBe(401);
    });

    it('rejects self-promotion, inactive target, cross-org target, SuperAdmin target, and extra client fields', async () => {
      // Self-promotion
      const selfRes = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ targetUserId: U_OWNER_A });
      expect(selfRes.status).toBe(403);

      // Inactive target
      const inactiveRes = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ targetUserId: U_INACTIVE_A });
      expect(inactiveRes.status).toBe(404);

      // Cross-org target
      const crossOrgRes = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ targetUserId: U_MEMBER_B });
      expect(crossOrgRes.status).toBe(404);

      // SuperAdmin target
      const superTargetRes = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ targetUserId: U_SUPER });
      expect(superTargetRes.status).toBe(403);

      // Client-supplied privilege fields rejected by strict schema (HTTP 400)
      const spoofedRes = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ targetUserId: U_MEMBER_A, isOwner: true, organizationId: ORG_B });
      expect(spoofedRes.status).toBe(400);
      expect(spoofedRes.body.code).toBe('VALIDATION_ERROR');
    });

    it('generic POST /api/user-roles still blocks ORG_ADMIN assignment even for the owner', async () => {
      const res = await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ tenantId: ORG_A, userId: U_MEMBER_A, roleId: R_ORG_ADMIN_A });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('PROTECTED_ROLE_ASSIGNMENT_FORBIDDEN');
    });

    it('invokes PostgreSQL rpc_assign_organization_admin() directly when Supabase client is active and sanitizes DB errors', async () => {
      const rpcMock = vi.fn().mockResolvedValue({
        data: { success: true, changed: true, userId: U_MEMBER_A, roleId: R_ORG_ADMIN_A },
        error: null,
      });
      const fromMock = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        then: undefined,
      });
      // Resolve roles query chain cleanly
      const eqChain = {
        eq: vi.fn().mockReturnThis(),
        then: (resolve: any) =>
          resolve({
            data: [{ id: R_ORG_ADMIN_A, code: 'ORG_ADMIN', role_type: 'CUSTOM', is_active: true }],
            error: null,
          }),
      };
      fromMock.mockReturnValue({ select: vi.fn().mockReturnValue(eqChain) });

      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        rpc: rpcMock,
        from: fromMock,
      } as any);

      const okRes = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ targetUserId: U_MEMBER_A });

      expect(okRes.status).toBe(200);
      expect(rpcMock).toHaveBeenCalledWith(
        'rpc_assign_organization_admin',
        expect.objectContaining({
          p_organization_id: ORG_A,
          p_target_user_id: U_MEMBER_A,
          p_role_id: R_ORG_ADMIN_A,
          p_actor_id: U_OWNER_A,
        })
      );

      // Verify raw internal PostgreSQL error is sanitized on unexpected 500
      rpcMock.mockResolvedValueOnce({
        data: null,
        error: { code: 'XX000', message: 'internal pg catalog leak: secret_table_xyz' },
      });
      const errRes = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ targetUserId: U_MEMBER_A });

      expect(errRes.status).toBe(500);
      expect(errRes.body.error).not.toContain('secret_table_xyz');
      expect(errRes.body.code).toBe('PROMOTION_FAILED');
    });
  });

  describe('2. Frontend Promotion Visibility Rules', () => {
    const baseItem: UserRoleItem = {
      id: 'ur-1',
      tenantId: ORG_A,
      tenantName: 'WP2 Org A',
      tenantCode: 'WP2A',
      userId: U_MEMBER_A,
      userName: 'Regular Member A',
      userEmail: 'member@wp2.test',
      roleId: R_EMP_A,
      roleName: 'Employee',
      roleCode: 'EMPLOYEE',
      isOwner: false,
      isSuperAdmin: false,
      isActive: true,
      assignedAt: 'Nov 27, 2026',
    };

    it('shows action ONLY to verified non-SuperAdmin organization owner for eligible active same-org non-owner members', () => {
      const ownerActor = { userId: U_OWNER_A, tenantId: ORG_A, isOrganizationOwner: true, isSuperAdmin: false };
      expect(canPromoteMemberToOrgAdmin(baseItem, ownerActor)).toBe(true);

      // Hidden for ORG_ADMIN (non-owner), regular member, and SuperAdmin
      expect(canPromoteMemberToOrgAdmin(baseItem, { userId: U_ADMIN_A, tenantId: ORG_A, isOrganizationOwner: false, isSuperAdmin: false })).toBe(false);
      expect(canPromoteMemberToOrgAdmin(baseItem, { userId: U_SUPER, tenantId: ORG_A, isOrganizationOwner: true, isSuperAdmin: true })).toBe(false);

      // Hidden for self, existing owner, existing ORG_ADMIN, inactive, cross-org, SuperAdmin target
      expect(canPromoteMemberToOrgAdmin({ ...baseItem, userId: U_OWNER_A }, ownerActor)).toBe(false);
      expect(canPromoteMemberToOrgAdmin({ ...baseItem, isOwner: true }, ownerActor)).toBe(false);
      expect(canPromoteMemberToOrgAdmin({ ...baseItem, roleCode: 'ORG_ADMIN' }, ownerActor)).toBe(false);
      expect(canPromoteMemberToOrgAdmin({ ...baseItem, isActive: false }, ownerActor)).toBe(false);
      expect(canPromoteMemberToOrgAdmin({ ...baseItem, tenantId: ORG_B }, ownerActor)).toBe(false);
      expect(canPromoteMemberToOrgAdmin({ ...baseItem, isSuperAdmin: true }, ownerActor)).toBe(false);
    });
  });
});
