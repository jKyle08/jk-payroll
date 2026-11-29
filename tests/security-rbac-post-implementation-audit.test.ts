// ==============================================================================
// PAYPULSE — POST-IMPLEMENTATION RBAC SECURITY AUDIT SUITE
// File: tests/security-rbac-post-implementation-audit.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { roleService } from '../src/features/roles/role.service.js';

describe('PayPulse — Post-Implementation RBAC Security Audit Suite', () => {
  const app = createApp();

  let tenantA: any;
  let tenantB: any;
  let superAdminUser: any;
  let tenantAdminAUser: any;
  let tenantAdminBUser: any;
  let regularUserA: any;
  let regularUserB: any;

  let superAdminToken: string;
  let tenantAdminAToken: string;
  let tenantAdminBToken: string;
  let regularUserAToken: string;

  let globalSystemRole: any;
  let customRoleA: any;
  let customRoleB: any;

  beforeEach(() => {
    db.resetTestData();

    tenantA = db.createTenant({ name: 'Acme Health Systems', code: 'ACME-HLTH' });
    tenantB = db.createTenant({ name: 'Nexus Dynamics', code: 'NEXUS-DYN' });

    superAdminUser = db.createProfile({
      id: '00000000-0000-0000-0000-000000000001',
      tenantId: '00000000-0000-0000-0000-000000000000',
      fullName: 'Platform SuperAdmin',
      email: 'superadmin@paypulse.internal',
      isSuperAdmin: true,
      isTenantAdmin: false,
    });

    tenantAdminAUser = db.createProfile({
      id: '00000000-0000-0000-0000-000000000010',
      tenantId: tenantA.id,
      fullName: 'Alice Tenant Admin',
      email: 'alice@acme.invalid',
      isSuperAdmin: false,
      isTenantAdmin: true,
    });

    regularUserA = db.createProfile({
      id: '00000000-0000-0000-0000-000000000011',
      tenantId: tenantA.id,
      fullName: 'Arthur Employee',
      email: 'arthur@acme.invalid',
      isSuperAdmin: false,
      isTenantAdmin: false,
    });

    tenantAdminBUser = db.createProfile({
      id: '00000000-0000-0000-0000-000000000020',
      tenantId: tenantB.id,
      fullName: 'Bob Tenant Admin',
      email: 'bob@nexus.invalid',
      isSuperAdmin: false,
      isTenantAdmin: true,
    });

    regularUserB = db.createProfile({
      id: '00000000-0000-0000-0000-000000000021',
      tenantId: tenantB.id,
      fullName: 'Bella Employee',
      email: 'bella@nexus.invalid',
      isSuperAdmin: false,
      isTenantAdmin: false,
    });

    // Active memberships
    db.organizationMembers.set(`${tenantA.id}:${tenantAdminAUser.id}`, {
      id: 'mem-ta-a',
      organizationId: tenantA.id,
      userId: tenantAdminAUser.id,
      roleId: 'c0000000-0000-0000-0000-000000000002',
      isOwner: true,
      isActive: true,
      joinedAt: new Date(),
    });

    db.organizationMembers.set(`${tenantA.id}:${regularUserA.id}`, {
      id: 'mem-reg-a',
      organizationId: tenantA.id,
      userId: regularUserA.id,
      roleId: 'c0000000-0000-0000-0000-000000000004',
      isOwner: false,
      isActive: true,
      joinedAt: new Date(),
    });

    db.organizationMembers.set(`${tenantB.id}:${tenantAdminBUser.id}`, {
      id: 'mem-ta-b',
      organizationId: tenantB.id,
      userId: tenantAdminBUser.id,
      roleId: 'c0000000-0000-0000-0000-000000000002',
      isOwner: true,
      isActive: true,
      joinedAt: new Date(),
    });

    db.organizationMembers.set(`${tenantB.id}:${regularUserB.id}`, {
      id: 'mem-reg-b',
      organizationId: tenantB.id,
      userId: regularUserB.id,
      roleId: 'c0000000-0000-0000-0000-000000000004',
      isOwner: false,
      isActive: true,
      joinedAt: new Date(),
    });

    // Create custom roles
    customRoleA = roleService.createRole({
      organizationId: tenantA.id,
      code: 'ACME_HR_DIRECTOR',
      name: 'Acme HR Director',
      description: 'Custom HR Director role in Acme',
      roleType: 'CUSTOM',
    });

    customRoleB = roleService.createRole({
      organizationId: tenantB.id,
      code: 'NEXUS_SECURITY_DIRECTOR',
      name: 'Nexus Security Director',
      description: 'Custom Security Director role in Nexus',
      roleType: 'CUSTOM',
    });

    globalSystemRole = Array.from(db.roles.values()).find((r) => r.roleType === 'SYSTEM');

    superAdminToken = generateTestToken({
      userId: superAdminUser.id,
      email: superAdminUser.email,
      fullName: superAdminUser.fullName,
      tenantId: superAdminUser.tenantId,
      isSuperAdmin: true,
      isTenantAdmin: false,
    });

    tenantAdminAToken = generateTestToken({
      userId: tenantAdminAUser.id,
      email: tenantAdminAUser.email,
      fullName: tenantAdminAUser.fullName,
      tenantId: tenantA.id,
      isSuperAdmin: false,
      isTenantAdmin: true,
    });

    tenantAdminBToken = generateTestToken({
      userId: tenantAdminBUser.id,
      email: tenantAdminBUser.email,
      fullName: tenantAdminBUser.fullName,
      tenantId: tenantB.id,
      isSuperAdmin: false,
      isTenantAdmin: true,
    });

    regularUserAToken = generateTestToken({
      userId: regularUserA.id,
      email: regularUserA.email,
      fullName: regularUserA.fullName,
      tenantId: tenantA.id,
      isSuperAdmin: false,
      isTenantAdmin: false,
    });
  });

  // ============================================================================
  // 1. AUDIT ROLE PERMISSION SECURITY
  // ============================================================================
  describe('1. Audit Role Permission Security', () => {
    it('Organization Admin cannot modify global SYSTEM role permissions (403 Forbidden)', async () => {
      expect(globalSystemRole).toBeDefined();

      const res = await request(app)
        .put(`/api/roles/${globalSystemRole.id}/permissions`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          actionIds: ['20000000-0000-0000-0000-000000000011'], // RequestForLeave.View
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.code).toBe('SYSTEM_ROLE_MODIFICATION_FORBIDDEN');
      expect(res.body.error).toContain('Global SYSTEM roles can only be edited by Super Admin');
    });

    it('Organization Admin cannot attach unauthorized platform-level permissions (unallocated module) to CUSTOM roles (403 Forbidden)', async () => {
      // OrganizationModule.Add is a platform-only module action not allocated to tenantA
      const platformActionId = 'b0000000-0000-0000-0000-000000000152'; // OrganizationModule.Add
      expect(db.isModuleActiveForTenant(tenantA.id, 'a0000000-0000-0000-0000-000000000015')).toBe(false);

      const res = await request(app)
        .put(`/api/roles/${customRoleA.id}/permissions`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          actionIds: [platformActionId],
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.code).toBe('MODULE_NOT_ALLOCATED');
      expect(res.body.error).toMatch(/module is not allocated to organization/i);
    });

    it('Organization Admin cannot modify another organization role permissions (403 Forbidden)', async () => {
      // Tenant Admin A attempts to modify permissions of customRoleB belonging to Tenant B
      const res = await request(app)
        .put(`/api/roles/${customRoleB.id}/permissions`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          actionIds: ['20000000-0000-0000-0000-000000000011'],
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.code).toBe('ORGANIZATION_ACCESS_DENIED');
      expect(res.body.error).toContain('You can only modify permissions of roles in your own organization');
    });

    it('Organization Admin cannot access (read) role permissions belonging to another tenant (404 Not Found)', async () => {
      // Conceals the existence of Tenant B custom role
      const res = await request(app)
        .get(`/api/roles/${customRoleB.id}/permissions`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`);

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.code).toBe('ROLE_NOT_FOUND');
    });

    it('Platform SuperAdmin can manage permissions on both global SYSTEM roles and tenant CUSTOM roles', async () => {
      // SuperAdmin modifying global SYSTEM role permissions
      const sysPermRes = await request(app)
        .put(`/api/roles/${globalSystemRole.id}/permissions`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          actionIds: ['20000000-0000-0000-0000-000000000011'],
        });

      expect(sysPermRes.status).toBe(200);
      expect(sysPermRes.body.success).toBe(true);

      // SuperAdmin modifying tenant CUSTOM role permissions
      const custPermRes = await request(app)
        .put(`/api/roles/${customRoleA.id}/permissions`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          actionIds: ['20000000-0000-0000-0000-000000000011', '20000000-0000-0000-0000-000000000012'],
        });

      expect(custPermRes.status).toBe(200);
      expect(custPermRes.body.success).toBe(true);
    });
  });

  // ============================================================================
  // 2. AUDIT AUTHORIZATION BOUNDARIES
  // ============================================================================
  describe('2. Audit Authorization Boundaries Independence', () => {
    it('Distinct authorization for Role Visibility vs Role Creation vs Role Modification vs Role Deletion', async () => {
      // 1. Visibility: Non-SuperAdmin CAN see global SYSTEM role
      const listRes = await request(app)
        .get('/api/roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`);
      expect(listRes.status).toBe(200);
      const visibleCodes = listRes.body.data.map((r: any) => r.code);
      expect(visibleCodes).toContain(globalSystemRole.code);

      // 2. Role Creation: Non-SuperAdmin CANNOT create global SYSTEM role
      const createSysRes = await request(app)
        .post('/api/roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          code: 'ILLEGAL_GLOBAL_SYS',
          name: 'Illegal Global System Role',
          roleType: 'SYSTEM',
        });
      expect(createSysRes.status).toBe(403);
      expect(createSysRes.body.code).toBe('SYSTEM_ROLE_CREATION_FORBIDDEN');

      // 3. Role Modification: Non-SuperAdmin CANNOT edit global SYSTEM role
      const editSysRes = await request(app)
        .put(`/api/roles/${globalSystemRole.id}`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({ name: 'Tampered System Name' });
      expect(editSysRes.status).toBe(403);
      expect(editSysRes.body.code).toBe('SYSTEM_ROLE_MODIFICATION_FORBIDDEN');

      // 4. Role Deletion: Non-SuperAdmin CANNOT delete global SYSTEM role
      const delSysRes = await request(app)
        .delete(`/api/roles/${globalSystemRole.id}`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`);
      expect(delSysRes.status).toBe(403);
      expect(delSysRes.body.code).toBe('SYSTEM_ROLE_MODIFICATION_FORBIDDEN');
    });

    it('Regular employee cannot perform any role definition or assignment mutation (403 Forbidden)', async () => {
      // Regular employee attempting to create a role
      const createRes = await request(app)
        .post('/api/roles')
        .set('Authorization', `Bearer ${regularUserAToken}`)
        .send({
          code: 'UNAUTH_ROLE',
          name: 'Unauthorized Role',
          roleType: 'CUSTOM',
        });
      expect(createRes.status).toBe(403);

      // Regular employee attempting to assign a role
      const assignRes = await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${regularUserAToken}`)
        .send({
          tenantId: tenantA.id,
          userId: regularUserA.id,
          roleId: customRoleA.id,
        });
      expect(assignRes.status).toBe(403);

      // Regular employee attempting to modify permissions
      const permRes = await request(app)
        .put(`/api/roles/${customRoleA.id}/permissions`)
        .set('Authorization', `Bearer ${regularUserAToken}`)
        .send({ actionIds: [] });
      expect(permRes.status).toBe(403);
    });
  });

  // ============================================================================
  // 3. AUDIT DATABASE & REPOSITORY LEVEL PROTECTION
  // ============================================================================
  describe('3. Audit Database & Repository Level Protection', () => {
    it('Direct database repository write rejects cross-tenant role assignment', () => {
      expect(() => {
        db.assignUserRole({
          tenantId: tenantA.id,
          userId: regularUserA.id,
          roleId: customRoleB.id, // belongs to Tenant B
        });
      }).toThrow(/belongs to another organization/i);
    });

    it('Direct database repository write rejects platform-privileged roles', () => {
      expect(() => {
        db.assignUserRole({
          tenantId: tenantA.id,
          userId: regularUserA.id,
          roleId: 'c0000000-0000-0000-0000-000000000001', // SUPER_ADMIN
        });
      }).toThrow(/Platform-privileged roles cannot be assigned/i);
    });

    it('Direct database repository write rejects users not in organization', () => {
      expect(() => {
        db.assignUserRole({
          tenantId: tenantA.id,
          userId: regularUserB.id, // User in Tenant B
          roleId: customRoleA.id,
        });
      }).toThrow(/does not have an active membership in the organization/i);
    });

    it('Database uniqueness constraint simulation rejects duplicate assignments with 23505', () => {
      db.assignUserRole({
        tenantId: tenantA.id,
        userId: regularUserA.id,
        roleId: customRoleA.id,
      });

      // Second write must violate unique constraint simulation
      try {
        db.assignUserRole({
          tenantId: tenantA.id,
          userId: regularUserA.id,
          roleId: customRoleA.id,
        });
        expect.unreachable('Should have thrown unique constraint violation');
      } catch (err: any) {
        expect(err.code).toBe('23505');
        expect(err.statusCode).toBe(409);
        expect(err.message).toContain('user_roles_pkey');
      }
    });
  });

  // ============================================================================
  // 4. AUDIT ASSIGNMENT CONCURRENCY & ELEVATION PREVENTION
  // ============================================================================
  describe('4. Audit Assignment Concurrency & Elevation Prevention', () => {
    it('Simultaneous concurrent assignment requests cannot create duplicate user-role records (exactly one 201, other 409)', async () => {
      const payload = {
        tenantId: tenantA.id,
        userId: regularUserA.id,
        roleId: customRoleA.id,
        isActive: true,
      };

      // Execute two simultaneous requests concurrently
      const [res1, res2] = await Promise.all([
        request(app)
          .post('/api/user-roles')
          .set('Authorization', `Bearer ${tenantAdminAToken}`)
          .send(payload),
        request(app)
          .post('/api/user-roles')
          .set('Authorization', `Bearer ${tenantAdminAToken}`)
          .send(payload),
      ]);

      const statuses = [res1.status, res2.status].sort();
      // Exactly one must succeed (201) and the duplicate must fail gracefully with Conflict (409)
      expect(statuses).toEqual([201, 409]);

      // Verify repository contains exactly ONE record
      const assignments = db.getUserRoles().filter(
        (ur) => ur.tenantId === tenantA.id && ur.userId === regularUserA.id && ur.roleId === customRoleA.id
      );
      expect(assignments.length).toBe(1);
    });

    it('Organization Admin cannot assign roles to themselves to escalate privileges (400 Bad Request)', async () => {
      const res = await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          tenantId: tenantA.id,
          userId: tenantAdminAUser.id,
          roleId: customRoleA.id,
          isActive: true,
        });

      expect([400, 403]).toContain(res.status);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('cannot assign a role to themselves');
    });
  });
});
