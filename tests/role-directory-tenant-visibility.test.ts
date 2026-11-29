// ==============================================================================
// PAYPULSE — ROLE DIRECTORY TENANT VISIBILITY & ACCESS CONTROL REGRESSION SUITE
// File: tests/role-directory-tenant-visibility.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { roleService } from '../src/features/roles/role.service.js';

describe('PayPulse — Role Directory Tenant Visibility & Access Control Suite', () => {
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

    // Setup active memberships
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

    // Create custom roles for Tenant A and Tenant B
    customRoleA = roleService.createRole({
      organizationId: tenantA.id,
      code: 'ACME_PAYROLL_LEAD',
      name: 'Acme Payroll Lead',
      description: 'Payroll lead role for Acme Health',
      roleType: 'CUSTOM',
    });

    customRoleB = roleService.createRole({
      organizationId: tenantB.id,
      code: 'NEXUS_INFRA_LEAD',
      name: 'Nexus Infrastructure Lead',
      description: 'Infrastructure lead role for Nexus',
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
  // 1. ROLE DIRECTORY VISIBILITY
  // ============================================================================
  describe('Role Directory Tenant Scoping & Visibility', () => {
    it('SuperAdmin can view SYSTEM roles and CUSTOM roles across multiple organizations', async () => {
      const res = await request(app)
        .get('/api/roles')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const codes = res.body.data.map((r: any) => r.code);
      expect(codes).toContain(customRoleA.code);
      expect(codes).toContain(customRoleB.code);
      expect(res.body.meta.systemCount).toBeGreaterThan(0);
      expect(res.body.meta.customCount).toBeGreaterThanOrEqual(2);
    });

    it('SuperAdmin can filter roles by organization', async () => {
      const res = await request(app)
        .get(`/api/roles?organizationId=${tenantA.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      const codes = res.body.data.map((r: any) => r.code);
      expect(codes).toContain(customRoleA.code);
      expect(codes).not.toContain(customRoleB.code);
      for (const item of res.body.data) {
        expect(item.organizationId).toBe(tenantA.id);
      }
    });

    it('Organization Admin can view SYSTEM roles and own CUSTOM roles, but NEVER another organization roles', async () => {
      const res = await request(app)
        .get('/api/roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const items = res.body.data;
      const codes = items.map((r: any) => r.code);

      // Must see own custom role and global system role
      expect(codes).toContain(customRoleA.code);
      expect(codes).not.toContain(customRoleB.code);

      // Verify every returned role is either global system role or belongs to Tenant A
      for (const item of items) {
        if (item.roleType === 'CUSTOM') {
          expect(item.organizationId).toBe(tenantA.id);
          expect(item.organizationId).not.toBe(tenantB.id);
        } else {
          expect(item.roleType).toBe('SYSTEM');
        }
      }

      // Verify KPI counts are scoped strictly to Tenant A + Global
      expect(res.body.meta.customCount).toBe(
        Array.from(db.roles.values()).filter((r) => r.organizationId === tenantA.id && r.roleType === 'CUSTOM').length
      );
    });

    it('Non-SuperAdmin API requests with manipulated organizationId query parameters are rejected (403 Forbidden)', async () => {
      const res = await request(app)
        .get(`/api/roles?organizationId=${tenantB.id}`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('Cannot access roles of another organization');
    });

    it('Organization Admin can filter by roleType (SYSTEM vs CUSTOM) within authorized scope', async () => {
      // Filter roleType=SYSTEM
      const sysRes = await request(app)
        .get('/api/roles?roleType=SYSTEM')
        .set('Authorization', `Bearer ${tenantAdminAToken}`);

      expect(sysRes.status).toBe(200);
      for (const r of sysRes.body.data) {
        expect(r.roleType).toBe('SYSTEM');
      }

      // Filter roleType=CUSTOM
      const custRes = await request(app)
        .get('/api/roles?roleType=CUSTOM')
        .set('Authorization', `Bearer ${tenantAdminAToken}`);

      expect(custRes.status).toBe(200);
      for (const r of custRes.body.data) {
        expect(r.roleType).toBe('CUSTOM');
        expect(r.organizationId).toBe(tenantA.id);
      }
    });

    it('Cross-tenant role details by ID are concealed (404 Not Found)', async () => {
      // Tenant A tries to read Tenant B's role
      const res = await request(app)
        .get(`/api/roles/${customRoleB.id}`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`);

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
    });
  });

  // ============================================================================
  // 2. ROLE DEFINITION & CREATION SECURITY
  // ============================================================================
  describe('Role Definition Creation & Mutation Boundaries', () => {
    it('Organization Admin cannot create global SYSTEM roles (403 Forbidden)', async () => {
      const res = await request(app)
        .post('/api/roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          code: 'ILLEGAL_GLOBAL_ROLE',
          name: 'Illegal Global Role',
          roleType: 'SYSTEM',
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('cannot create SYSTEM roles');
    });

    it('Organization Admin cannot create roles for another organization (payload manipulation neutralized)', async () => {
      const res = await request(app)
        .post('/api/roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          organizationId: tenantB.id,
          code: 'ILLEGAL_CROSS_TENANT_ROLE',
          name: 'Illegal Cross Tenant Role',
          roleType: 'CUSTOM',
        });

      // Role must be created under Org A's validated context, NOT Org B
      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.role.organizationId).toBe(tenantA.id);
    });

    it('Organization Admin automatically binds created CUSTOM role to authorized organization', async () => {
      const res = await request(app)
        .post('/api/roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          code: 'ACME_HR_GENERALIST',
          name: 'Acme HR Generalist',
          description: 'HR Generalist in Acme',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.role.organizationId).toBe(tenantA.id);
      expect(res.body.role.roleType).toBe('CUSTOM');
    });

    it('Organization Admin cannot modify or delete SYSTEM roles (403 Forbidden)', async () => {
      expect(globalSystemRole).toBeDefined();

      const editRes = await request(app)
        .put(`/api/roles/${globalSystemRole.id}`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({ name: 'Tampered System Role' });

      expect(editRes.status).toBe(403);
      expect(editRes.body.error).toContain('System Global roles can only be edited by Super Admin');

      const delRes = await request(app)
        .delete(`/api/roles/${globalSystemRole.id}`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`);

      expect(delRes.status).toBe(403);
      expect(delRes.body.error).toContain('System Global roles can only be deleted by Super Admin');
    });

    it('Organization Admin cannot modify or delete another organization CUSTOM roles (403 or 404)', async () => {
      const editRes = await request(app)
        .put(`/api/roles/${customRoleB.id}`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({ name: 'Tampered B Role' });

      expect([403, 404]).toContain(editRes.status);

      const delRes = await request(app)
        .delete(`/api/roles/${customRoleB.id}`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`);

      expect([403, 404]).toContain(delRes.status);
    });

    it('SuperAdmin can create global SYSTEM roles and CUSTOM roles for authorized tenants', async () => {
      const sysRes = await request(app)
        .post('/api/roles')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          code: 'PLATFORM_COMPLIANCE_OFFICER',
          name: 'Platform Compliance Officer',
          roleType: 'SYSTEM',
        });

      expect(sysRes.status).toBe(201);
      expect(sysRes.body.role.roleType).toBe('SYSTEM');
      expect(sysRes.body.role.organizationId).toBeNull();

      const custRes = await request(app)
        .post('/api/roles')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          organizationId: tenantB.id,
          code: 'NEXUS_SECURITY_ENGINEER',
          name: 'Nexus Security Engineer',
          roleType: 'CUSTOM',
        });

      expect(custRes.status).toBe(201);
      expect(custRes.body.role.organizationId).toBe(tenantB.id);
    });
  });

  // ============================================================================
  // 3. ROLE ASSIGNMENT & USER ROLE BOUNDARIES
  // ============================================================================
  describe('User Role Assignment Tenant Validation & Guardrails', () => {
    it('Organization Admin can assign their organization CUSTOM role to an employee in their organization', async () => {
      const res = await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          tenantId: tenantA.id,
          userId: regularUserA.id,
          roleId: customRoleA.id,
          isActive: true,
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.tenantId).toBe(tenantA.id);
      expect(res.body.data.userId).toBe(regularUserA.id);
      expect(res.body.data.roleId).toBe(customRoleA.id);
    });

    it('Organization Admin cannot assign another organization CUSTOM role (400 Bad Request)', async () => {
      const res = await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          tenantId: tenantA.id,
          userId: regularUserA.id,
          roleId: customRoleB.id, // Custom role belonging to Tenant B!
          isActive: true,
        });

      expect([400, 403]).toContain(res.status);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('Role belongs to another organization');
    });

    it('Organization Admin cannot assign roles to users belonging to another organization (400 Bad Request)', async () => {
      const res = await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          tenantId: tenantA.id,
          userId: regularUserB.id, // Employee belonging to Tenant B!
          roleId: customRoleA.id,
          isActive: true,
        });

      expect([400, 403]).toContain(res.status);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('does not belong to your organization');
    });

    it('Organization Admin cannot assign roles outside their organization scope (403 Forbidden)', async () => {
      const res = await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          tenantId: tenantB.id, // Manipulated tenantId payload
          userId: regularUserB.id,
          roleId: customRoleB.id,
          isActive: true,
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('Organization administrators cannot assign roles outside their organization');
    });

    it('Duplicate role assignment to the same user in the same organization is prevented (409 Conflict)', async () => {
      // First assignment
      await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          tenantId: tenantA.id,
          userId: regularUserA.id,
          roleId: customRoleA.id,
          isActive: true,
        });

      // Second duplicate assignment attempt
      const dupRes = await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          tenantId: tenantA.id,
          userId: regularUserA.id,
          roleId: customRoleA.id,
          isActive: true,
        });

      expect(dupRes.status).toBe(409);
      expect(dupRes.body.success).toBe(false);
      expect(dupRes.body.error).toContain('already assigned');
    });

    it('User Roles Directory restricts non-SuperAdmin users to their own organization assignments', async () => {
      // Create assignment in Tenant A
      await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`)
        .send({
          tenantId: tenantA.id,
          userId: regularUserA.id,
          roleId: customRoleA.id,
        });

      // Create assignment in Tenant B
      await request(app)
        .post('/api/user-roles')
        .set('Authorization', `Bearer ${tenantAdminBToken}`)
        .send({
          tenantId: tenantB.id,
          userId: regularUserB.id,
          roleId: customRoleB.id,
        });

      // Tenant Admin A lists assignments
      const resA = await request(app)
        .get('/api/user-roles')
        .set('Authorization', `Bearer ${tenantAdminAToken}`);

      expect(resA.status).toBe(200);
      for (const item of resA.body.data) {
        expect(item.tenantId).toBe(tenantA.id);
        expect(item.tenantId).not.toBe(tenantB.id);
      }

      // Tenant Admin A cannot query Tenant B assignments via query parameters
      const crossRes = await request(app)
        .get(`/api/user-roles?tenantId=${tenantB.id}`)
        .set('Authorization', `Bearer ${tenantAdminAToken}`);

      expect(crossRes.status).toBe(403);

      // SuperAdmin can list across all organizations and filter by tenant
      const superRes = await request(app)
        .get('/api/user-roles')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(superRes.status).toBe(200);
      const tenantIds = new Set(superRes.body.data.map((i: any) => i.tenantId));
      expect(tenantIds.has(tenantA.id)).toBe(true);
      expect(tenantIds.has(tenantB.id)).toBe(true);
    });
  });
});
