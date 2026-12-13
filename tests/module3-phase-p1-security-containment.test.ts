import { describe, it, expect, beforeEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from '../src/server/db/repository.js';
import { ENV } from '../src/server/config/env.js';
import { authService } from '../src/features/auth/auth.service.js';
import { authMiddleware, generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { requireOrganizationOwner } from '../src/server/middleware/rbac.guard.js';
import { accessControlController } from '../src/features/access-control/access-control.controller.js';
import { permissionService } from '../src/features/access-control/services/permission.service.js';
import { dataScopingService } from '../src/server/middleware/data-scoping.middleware.js';
import * as supabaseModule from '../src/server/db/supabase.js';

function createMockRes() {
  const res: any = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res as Response & { statusCode: number; body: any };
}

function runMiddleware(
  mw: (req: Request, res: Response, next: NextFunction) => any,
  req: Partial<Request>
): Promise<{ nextCalled: boolean; statusCode: number; body: any }> {
  return new Promise((resolve) => {
    const res = createMockRes();
    let nextCalled = false;
    const next: NextFunction = () => {
      nextCalled = true;
      resolve({ nextCalled, statusCode: res.statusCode, body: res.body });
    };
    Promise.resolve(mw(req as Request, res, next)).then(() => {
      if (!nextCalled) {
        resolve({ nextCalled, statusCode: res.statusCode, body: res.body });
      }
    });
  });
}

describe('Module 3 Phase P1 — Organization Members Security Containment', () => {
  let orgAId: string;
  let orgBId: string;
  let deptAId: string;
  let deptAChildId: string;
  let deptBId: string;
  let ownerAId: string;
  let memberAId: string;
  let memberBId: string;
  let orgAdminRoleAId: string;
  let employeeRoleAId: string;

  beforeEach(() => {
    vi.restoreAllMocks();

    orgAId = randomUUID();
    orgBId = randomUUID();
    deptAId = randomUUID();
    deptAChildId = randomUUID();
    deptBId = randomUUID();
    ownerAId = randomUUID();
    memberAId = randomUUID();
    memberBId = randomUUID();
    orgAdminRoleAId = randomUUID();
    employeeRoleAId = randomUUID();

    // Seed two isolated active organizations
    db.tenants.set(orgAId, {
      id: orgAId,
      name: 'Org Alpha',
      code: `ALPHA-${orgAId.slice(0, 6)}`,
      isActive: true,
      status: 'Active',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.tenants.set(orgBId, {
      id: orgBId,
      name: 'Org Beta',
      code: `BETA-${orgBId.slice(0, 6)}`,
      isActive: true,
      status: 'Active',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Enable Profile and Department modules for Org A and Org B
    const profileMod = Array.from(db.modules.values()).find((m) => m.code === 'Profile')!;
    const deptMod = Array.from(db.modules.values()).find((m) => m.code === 'Department')!;
    db.setTenantModules(orgAId, [profileMod.id, deptMod.id]);
    db.setTenantModules(orgBId, [profileMod.id, deptMod.id]);

    // Seed departments in Org A and Org B
    db.departments.set(deptAId, {
      id: deptAId,
      tenantId: orgAId,
      organizationId: orgAId,
      parentDepartmentId: null,
      code: 'DEPT-A',
      name: 'Alpha Operations',
      isActive: true,
      depth: 0,
      treePath: deptAId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.departments.set(deptAChildId, {
      id: deptAChildId,
      tenantId: orgAId,
      organizationId: orgAId,
      parentDepartmentId: deptAId,
      code: 'DEPT-A-CHILD',
      name: 'Alpha Subteam',
      isActive: true,
      depth: 1,
      treePath: `${deptAId}.${deptAChildId}`,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.departments.set(deptBId, {
      id: deptBId,
      tenantId: orgBId,
      organizationId: orgBId,
      parentDepartmentId: null,
      code: 'DEPT-B',
      name: 'Beta Finance',
      isActive: true,
      depth: 0,
      treePath: deptBId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    db.allocateDepartmentModules(orgAId, deptAId, [profileMod.id, deptMod.id]);
    db.allocateDepartmentModules(orgBId, deptBId, [profileMod.id]);

    // Seed roles for Org A
    db.roles.set(orgAdminRoleAId, {
      id: orgAdminRoleAId,
      tenantId: orgAId,
      organizationId: orgAId,
      name: 'Organization Admin',
      code: 'ORG_ADMIN',
      roleType: 'CUSTOM',
      isSystem: false,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.roles.set(employeeRoleAId, {
      id: employeeRoleAId,
      tenantId: orgAId,
      organizationId: orgAId,
      name: 'Employee',
      code: 'EMPLOYEE',
      roleType: 'CUSTOM',
      isSystem: false,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Seed Owner A, Member A, Member B
    db.createProfile({
      id: ownerAId,
      tenantId: orgAId,
      departmentId: deptAId,
      fullName: 'Owner Alpha',
      email: 'owner.a@example.com',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
      syncMembership: false,
    });
    db.createOrganizationMember({
      organizationId: orgAId,
      userId: ownerAId,
      roleId: orgAdminRoleAId,
      departmentId: deptAId,
      isOwner: true,
      isActive: true,
    });

    db.createProfile({
      id: memberAId,
      tenantId: orgAId,
      departmentId: deptAId,
      fullName: 'Member Alpha',
      email: 'member.a@example.com',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
      syncMembership: false,
    });
    db.createOrganizationMember({
      organizationId: orgAId,
      userId: memberAId,
      roleId: employeeRoleAId,
      departmentId: deptAId,
      isOwner: false,
      isActive: true,
    });

    db.createProfile({
      id: memberBId,
      tenantId: orgBId,
      departmentId: deptBId,
      fullName: 'Member Beta',
      email: 'member.b@example.com',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
      syncMembership: false,
    });
    db.createOrganizationMember({
      organizationId: orgBId,
      userId: memberBId,
      roleId: null,
      departmentId: deptBId,
      isOwner: false,
      isActive: true,
    });
  });

  // ==========================================================================
  // P1-01 (OM-CRIT-01): Remove unverified JWT refresh/session issuance
  // ==========================================================================
  describe('P1-01 (OM-CRIT-01): JWT refresh verification', () => {
    it('rejects arbitrary base64-encoded JWT payload with forged sub', async () => {
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ sub: ownerAId })).toString('base64url');
      const forged = `${header}.${payload}.forgedsig`;

      await expect(authService.refreshToken(forged)).rejects.toThrow(/Invalid or expired/i);
    });

    it('rejects forged userId claim when sub is missing', async () => {
      const tokenWithoutSub = jwt.sign(
        { userId: ownerAId },
        ENV.JWT_SECRET,
        { algorithm: 'HS256', issuer: ENV.JWT_ISSUER, audience: ENV.JWT_AUDIENCE, expiresIn: '1h' }
      );
      await expect(authService.refreshToken(tokenWithoutSub)).rejects.toThrow(/missing verified subject/i);
    });

    it('rejects missing signature, invalid signature, expired, wrong issuer, wrong audience, and malformed tokens', async () => {
      const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ sub: ownerAId })).toString('base64url');

      const missingSig = `${header}.${payload}.`;
      const invalidSig = jwt.sign({ sub: ownerAId }, 'wrong-secret-key-at-least-32-bytes-long', {
        algorithm: 'HS256',
        issuer: ENV.JWT_ISSUER,
        audience: ENV.JWT_AUDIENCE,
        expiresIn: '1h',
      });
      const expired = jwt.sign({ sub: ownerAId }, ENV.JWT_SECRET, {
        algorithm: 'HS256',
        issuer: ENV.JWT_ISSUER,
        audience: ENV.JWT_AUDIENCE,
        expiresIn: '-10s',
      });
      const wrongIssuer = jwt.sign({ sub: ownerAId }, ENV.JWT_SECRET, {
        algorithm: 'HS256',
        issuer: 'evil-issuer',
        audience: ENV.JWT_AUDIENCE,
        expiresIn: '1h',
      });
      const wrongAudience = jwt.sign({ sub: ownerAId }, ENV.JWT_SECRET, {
        algorithm: 'HS256',
        issuer: ENV.JWT_ISSUER,
        audience: 'evil-audience',
        expiresIn: '1h',
      });

      await expect(authService.refreshToken(missingSig)).rejects.toThrow();
      await expect(authService.refreshToken(invalidSig)).rejects.toThrow();
      await expect(authService.refreshToken(expired)).rejects.toThrow();
      await expect(authService.refreshToken(wrongIssuer)).rejects.toThrow();
      await expect(authService.refreshToken(wrongAudience)).rejects.toThrow();
      await expect(authService.refreshToken('not.a.jwt')).rejects.toThrow();
      await expect(authService.refreshToken('')).rejects.toThrow();
    });

    it('rejects bare access token in production mode when refreshToken is omitted', async () => {
      const validLocalToken = generateTestToken({ userId: ownerAId, tenantId: orgAId });
      const origNodeEnv = ENV.NODE_ENV;
      (ENV as any).NODE_ENV = 'production';
      try {
        await expect(authService.refreshToken(validLocalToken)).rejects.toThrow(/Valid refresh token is required/i);
      } finally {
        (ENV as any).NODE_ENV = origNodeEnv;
      }
    });

    it('allows cryptographically verified local token refresh in non-production and valid Supabase refreshToken flow', async () => {
      const validLocalToken = generateTestToken({ userId: ownerAId, tenantId: orgAId });
      const localResult = await authService.refreshToken(validLocalToken);
      expect(localResult.user.userId).toBe(ownerAId);
      expect(localResult.user.tenantId).toBe(orgAId);
      expect(localResult.user.isOrganizationOwner).toBe(true);

      // Valid Supabase refreshToken flow (P5.6A.1: isolated stateless anon client + rotated refresh_token)
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: {
              user: { id: ownerAId },
              session: {
                access_token: 'rotated-supabase-access-token',
                refresh_token: 'rotated-supabase-refresh-token',
              },
            },
            error: null,
          }),
        },
      } as any);

      const supaResult = await authService.refreshToken(undefined, 'valid-supabase-refresh-token');
      expect(supaResult.token).toBe('rotated-supabase-access-token');
      expect(supaResult.user.userId).toBe(ownerAId);
      expect(supaResult.user.tenantId).toBe(orgAId);
    });
  });

  // ==========================================================================
  // P1-02 (OM-CRIT-02): Fix /api/access-control/evaluate IDOR
  // ==========================================================================
  describe('P1-02 (OM-CRIT-02): Access-control evaluate IDOR protection', () => {
    it('blocks ordinary member from evaluating another member in the same organization', async () => {
      const res = createMockRes();
      await accessControlController.evaluatePermission(
        {
          user: {
            userId: memberAId,
            organizationId: orgAId,
            tenantId: orgAId,
            departmentId: deptAId,
            fullName: 'Member Alpha',
            isOrganizationOwner: false,
            isOrganizationAdmin: false,
            isTenantAdmin: false,
            isSuperAdmin: false,
            isActive: true,
          },
          organization: db.getTenantById(orgAId),
          body: { userId: ownerAId, permissionKey: 'Department.View' },
        } as any,
        res
      );
      expect(res.statusCode).toBe(403);
      expect(res.body.code).toBe('PERMISSION_EVALUATION_FORBIDDEN');
    });

    it('blocks cross-tenant user evaluation even by an Organization Owner without leaking existence', async () => {
      const res = createMockRes();
      await accessControlController.evaluatePermission(
        {
          user: {
            userId: ownerAId,
            organizationId: orgAId,
            tenantId: orgAId,
            departmentId: deptAId,
            fullName: 'Owner Alpha',
            isOrganizationOwner: true,
            isOrganizationAdmin: true,
            isTenantAdmin: true,
            isSuperAdmin: false,
            isActive: true,
          },
          organization: db.getTenantById(orgAId),
          body: { userId: memberBId, permissionKey: 'Profile.View' },
        } as any,
        res
      );
      expect(res.statusCode).toBe(404);
      expect(res.body.code).toBe('ORGANIZATION_MEMBER_NOT_FOUND');
    });

    it('fails closed when organization context is missing', async () => {
      const res = createMockRes();
      await accessControlController.evaluatePermission(
        {
          user: { userId: memberAId } as any,
          body: { permissionKey: 'Profile.View' },
        } as any,
        res
      );
      expect(res.statusCode).toBe(403);
      expect(res.body.code).toBe('ORGANIZATION_CONTEXT_REQUIRED');
    });

    it('permits self-evaluation and authorized same-organization admin evaluation', async () => {
      // Self-evaluation
      const selfRes = createMockRes();
      await accessControlController.evaluatePermission(
        {
          user: {
            userId: memberAId,
            organizationId: orgAId,
            tenantId: orgAId,
            departmentId: deptAId,
            fullName: 'Member Alpha',
            isOrganizationOwner: false,
            isOrganizationAdmin: false,
            isTenantAdmin: false,
            isSuperAdmin: false,
            isActive: true,
          },
          organization: db.getTenantById(orgAId),
          effectivePermissions: ['Profile.View'],
          body: { permissionKey: 'Profile.View' },
        } as any,
        selfRes
      );
      expect(selfRes.statusCode).toBe(200);
      expect(selfRes.body.data.userId).toBe(memberAId);
      expect(selfRes.body.data.hasPermission).toBe(true);

      // Same-org Owner evaluating Member A
      const adminRes = createMockRes();
      await accessControlController.evaluatePermission(
        {
          user: {
            userId: ownerAId,
            organizationId: orgAId,
            tenantId: orgAId,
            departmentId: deptAId,
            fullName: 'Owner Alpha',
            isOrganizationOwner: true,
            isOrganizationAdmin: true,
            isTenantAdmin: true,
            isSuperAdmin: false,
            isActive: true,
          },
          organization: db.getTenantById(orgAId),
          body: { userId: memberAId, permissionKey: 'Department.View' },
        } as any,
        adminRes
      );
      expect(adminRes.statusCode).toBe(200);
      expect(adminRes.body.data.userId).toBe(memberAId);
      expect(adminRes.body.data.organizationId).toBe(orgAId);
    });
  });

  // ==========================================================================
  // P1-03 (OM-HIGH-03): Correct Organization Admin recognition
  // ==========================================================================
  describe('P1-03 (OM-HIGH-03): Organization Admin recognition', () => {
    it('recognizes active promoted ORG_ADMIN without treating them as owner, and blocks owner-only promotion', async () => {
      // Promote memberAId to ORG_ADMIN via canonical promotion helper (profile.isTenantAdmin remains false)
      const promo = db.promoteOrganizationAdmin({
        organizationId: orgAId,
        actorId: ownerAId,
        targetUserId: memberAId,
        roleId: orgAdminRoleAId,
      });
      expect(promo.success).toBe(true);
      expect(db.getProfileById(memberAId)?.isTenantAdmin).toBe(false);

      // Verify authMiddleware recognizes promoted ORG_ADMIN as isOrganizationAdmin=true, isOrganizationOwner=false
      const token = generateTestToken({ userId: memberAId, tenantId: orgAId });
      const req: any = { headers: { authorization: `Bearer ${token}` }, query: {}, body: {} };
      const mwResult = await runMiddleware(authMiddleware, req);
      expect(mwResult.nextCalled).toBe(true);
      expect(req.user.isOrganizationAdmin).toBe(true);
      expect(req.user.isTenantAdmin).toBe(true);
      expect(req.user.isOrganizationOwner).toBe(false);

      // Verify promoted ORG_ADMIN is STILL blocked from owner-only guard (cannot promote/demote ORG_ADMIN)
      const ownerGuardResult = await runMiddleware(requireOrganizationOwner(), req);
      expect(ownerGuardResult.nextCalled).toBe(false);
      expect(ownerGuardResult.statusCode).toBe(403);

      // Verify resolveUserSession recognizes promoted ORG_ADMIN
      const session = await authService.resolveUserSession(memberAId, undefined, orgAId);
      expect(session.isOrganizationAdmin).toBe(true);
      expect(session.isTenantAdmin).toBe(true);
      expect(session.isOrganizationOwner).toBe(false);
      expect(session.effectivePermissions).toContain('Department.View');
    });

    it('rejects stale profile.isTenantAdmin when member has no active ORG_ADMIN role and revokes admin on deactivation/role removal', async () => {
      // Set stale profile.isTenantAdmin = true on ordinary non-owner memberAId
      const p = db.getProfileById(memberAId)!;
      p.isTenantAdmin = true;

      const token = generateTestToken({ userId: memberAId, tenantId: orgAId });
      const req: any = { headers: { authorization: `Bearer ${token}` }, query: {}, body: {} };
      const mwResult = await runMiddleware(authMiddleware, req);
      expect(mwResult.nextCalled).toBe(true);
      expect(req.user.isOrganizationAdmin).toBe(false);
      expect(req.user.isTenantAdmin).toBe(false);
      expect(db.getUserEffectivePermissions(orgAId, memberAId)).toEqual([]);

      // Promote, then deactivate role assignment -> loses ORG_ADMIN immediately
      db.promoteOrganizationAdmin({
        organizationId: orgAId,
        actorId: ownerAId,
        targetUserId: memberAId,
        roleId: orgAdminRoleAId,
      });
      expect(db.hasActiveOrganizationAdminRole(orgAId, memberAId)).toBe(true);
      for (const ur of db.userRoles.values()) {
        if (ur.tenantId === orgAId && ur.userId === memberAId) {
          ur.isActive = false;
        }
      }
      expect(db.hasActiveOrganizationAdminRole(orgAId, memberAId)).toBe(false);

      // Re-activate role, then deactivate membership -> loses ORG_ADMIN immediately
      for (const ur of db.userRoles.values()) {
        if (ur.tenantId === orgAId && ur.userId === memberAId) {
          ur.isActive = true;
        }
      }
      db.updateOrganizationMember(orgAId, memberAId, { isActive: false });
      expect(db.hasActiveOrganizationAdminRole(orgAId, memberAId)).toBe(false);
    });
  });

  // ==========================================================================
  // P1-04 (OM-HIGH-04): Prevent inactive account/membership session issuance & multi-org
  // ==========================================================================
  describe('P1-04 (OM-HIGH-04): Inactive account/membership & multi-org session lifecycle', () => {
    it('blocks inactive profile from establishing a session', async () => {
      db.getProfileById(memberAId)!.isActive = false;
      await expect(authService.resolveUserSession(memberAId)).rejects.toThrow(/inactive/i);
      await expect(authService.switchOrganization(memberAId, orgAId)).rejects.toThrow(/inactive/i);
    });

    it('blocks inactive membership for that organization while keeping active membership in another org usable', async () => {
      // Give memberAId a second active membership in Org B
      db.createOrganizationMember({
        organizationId: orgBId,
        userId: memberAId,
        roleId: null,
        departmentId: deptBId,
        isOwner: false,
        isActive: true,
      });

      // Deactivate membership in Org A ONLY (global profile remains active!)
      db.updateOrganizationMember(orgAId, memberAId, { isActive: false });
      expect(db.getProfileById(memberAId)!.isActive).toBe(true);

      // Cannot select Org A (anti-enumeration generic denial on switchOrganization)
      await expect(authService.resolveUserSession(memberAId, undefined, orgAId)).rejects.toThrow(/inactive/i);
      await expect(authService.switchOrganization(memberAId, orgAId)).rejects.toThrow(/access denied|inactive/i);

      // Org B remains usable!
      const sessionB = await authService.resolveUserSession(memberAId);
      expect(sessionB.tenantId).toBe(orgBId);
      expect(sessionB.departmentId).toBe(deptBId);
    });

    it('blocks inactive/expired/unknown organization selection and never fabricates Default Organization', async () => {
      // Inactive org
      db.tenants.get(orgAId)!.isActive = false;
      db.tenants.get(orgAId)!.status = 'Suspended';
      await expect(authService.resolveUserSession(memberAId, undefined, orgAId)).rejects.toThrow(/inactive|suspended/i);
      await expect(authService.resolveUserSession(memberAId)).rejects.toThrow(/inactive|suspended/i);

      // Unknown / forged org ID
      await expect(authService.resolveUserSession(memberAId, undefined, randomUUID())).rejects.toThrow(/not found/i);

      // User with zero memberships receives no fabricated Default Organization
      const orphanId = randomUUID();
      db.createProfile({
        id: orphanId,
        tenantId: '',
        departmentId: null,
        fullName: 'Orphan User',
        email: 'orphan@example.com',
        isTenantAdmin: false,
        isSuperAdmin: false,
        isActive: true,
        syncMembership: false,
      });
      const orphanSession = await authService.resolveUserSession(orphanId);
      expect(orphanSession.tenantId).toBe('');
      expect(orphanSession.tenantName).toBe('');
      expect(orphanSession.tenantCode).toBe('');
      expect(orphanSession.effectivePermissions).toEqual([]);
      expect(orphanSession.organizations).toEqual([]);
    });

    it('requires explicit organization selection when user has multiple active memberships and allows selecting either', async () => {
      db.createOrganizationMember({
        organizationId: orgBId,
        userId: memberAId,
        roleId: null,
        departmentId: deptBId,
        isOwner: false,
        isActive: true,
      });

      const initialSession = await authService.resolveUserSession(memberAId);
      expect(initialSession.requiresOrganizationSelection).toBe(true);
      expect(initialSession.tenantId).toBe('');
      expect(initialSession.organizations?.map((o) => o.id).sort()).toEqual([orgAId, orgBId].sort());

      const selectedA = await authService.switchOrganization(memberAId, orgAId);
      expect(selectedA.organization.id).toBe(orgAId);

      const selectedB = await authService.switchOrganization(memberAId, orgBId);
      expect(selectedB.organization.id).toBe(orgBId);
    });
  });

  // ==========================================================================
  // P1-05 (OM-HIGH-07): Remove profiles.department_id as authorization fallback
  // ==========================================================================
  describe('P1-05 (OM-HIGH-07): Authoritative organization_members.department_id', () => {
    it('never falls back to profiles.department_id when membership departmentId is null or from another org', async () => {
      // Profile has deptBId (from Org B), while Org A membership has departmentId = null
      db.getProfileById(memberAId)!.departmentId = deptBId;
      db.updateOrganizationMember(orgAId, memberAId, { departmentId: null });

      // authMiddleware must yield departmentId = null
      const token = generateTestToken({ userId: memberAId, tenantId: orgAId });
      const req: any = { headers: { authorization: `Bearer ${token}` }, query: {}, body: {} };
      const mwResult = await runMiddleware(authMiddleware, req);
      expect(mwResult.nextCalled).toBe(true);
      expect(req.user.departmentId).toBeNull();

      // resolveUserSession must yield departmentId = null
      const session = await authService.resolveUserSession(memberAId, undefined, orgAId);
      expect(session.departmentId).toBeNull();

      // permissionService.getEligibleModulesForUser must return [] (not Org B's dept modules!)
      expect(permissionService.getEligibleModulesForUser(orgAId, memberAId)).toEqual([]);

      // db.assignUserPermissions must reject unassigned membership department
      const viewAction = Array.from(db.moduleActions.values()).find((a) => a.fullKey === 'Profile.View')!;
      expect(() => db.assignUserPermissions(orgAId, memberAId, [viewAction.id])).toThrow(/no assigned department/i);
    });

    it('rejects inactive department lineage and does not reuse previous org department on switch', async () => {
      // Assign memberAId to child department under Org A, then deactivate parent deptAId
      db.updateOrganizationMember(orgAId, memberAId, { departmentId: deptAChildId });
      db.departments.get(deptAId)!.isActive = false;

      // Eligible modules & assignUserPermissions must reject inactive ancestor lineage
      expect(permissionService.getEligibleModulesForUser(orgAId, memberAId)).toEqual([]);
      const viewAction = Array.from(db.moduleActions.values()).find((a) => a.fullKey === 'Profile.View')!;
      expect(() => db.assignUserPermissions(orgAId, memberAId, [viewAction.id])).toThrow(/inactive/i);

      // Data scoping restricts to Self when department lineage is inactive
      const otherUserId = randomUUID();
      const filtered = dataScopingService.filterLeaveRequests(
        [
          { id: '1', tenantId: orgAId, userId: memberAId, departmentId: deptAChildId } as any,
          { id: '2', tenantId: orgAId, userId: otherUserId, departmentId: deptAChildId } as any,
        ],
        {
          userId: memberAId,
          organizationId: orgAId,
          tenantId: orgAId,
          departmentId: deptAChildId,
          fullName: 'Member Alpha',
          isOrganizationAdmin: false,
          isTenantAdmin: false,
          isSuperAdmin: false,
          isActive: true,
        },
        'EntireDepartment'
      );
      expect(filtered.map((r) => r.id)).toEqual(['1']);

      // Multi-org switch uses target org's membership departmentId (never previous org's dept)
      db.createOrganizationMember({
        organizationId: orgBId,
        userId: memberAId,
        roleId: null,
        departmentId: deptBId,
        isOwner: false,
        isActive: true,
      });
      const switchedB = await authService.switchOrganization(memberAId, orgBId);
      const decodedB = jwt.verify(switchedB.token, ENV.JWT_SECRET, {
        algorithms: ['HS256'],
        issuer: ENV.JWT_ISSUER,
        audience: ENV.JWT_AUDIENCE,
      }) as jwt.JwtPayload;
      expect(decodedB.department_id).toBe(deptBId);
    });
  });
});
