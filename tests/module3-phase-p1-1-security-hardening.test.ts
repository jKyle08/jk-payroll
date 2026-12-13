import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from '../src/server/db/repository.js';
import { authService } from '../src/features/auth/auth.service.js';
import { authMiddleware, generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { accessControlController } from '../src/features/access-control/access-control.controller.js';
import {
  dataScopingMiddleware,
  dataScopingService,
} from '../src/server/middleware/data-scoping.middleware.js';
import {
  fetchEligibleActiveMemberships,
  isOfflineUnitTestMode,
  resolveActiveOrganizationAdminStatus,
  validateUserOrganizationMembership,
} from '../src/features/organizations/organization-context.service.js';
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

describe('Module 3 Phase P1.1 — Targeted Security Hardening', () => {
  const origNodeEnv = process.env.NODE_ENV;

  let orgAId: string;
  let orgBId: string;
  let deptParentId: string;
  let deptChildId: string;
  let deptOtherOrgId: string;
  let userId: string;
  let targetUserId: string;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.NODE_ENV = 'test';

    orgAId = randomUUID();
    orgBId = randomUUID();
    deptParentId = randomUUID();
    deptChildId = randomUUID();
    deptOtherOrgId = randomUUID();
    userId = randomUUID();
    targetUserId = randomUUID();

    db.tenants.set(orgAId, {
      id: orgAId,
      name: 'Org Alpha',
      code: `ALP-${orgAId.slice(0, 6)}`,
      isActive: true,
      status: 'Active',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.tenants.set(orgBId, {
      id: orgBId,
      name: 'Org Beta',
      code: `BET-${orgBId.slice(0, 6)}`,
      isActive: true,
      status: 'Active',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    db.departments.set(deptParentId, {
      id: deptParentId,
      tenantId: orgAId,
      organizationId: orgAId,
      parentDepartmentId: null,
      code: 'PARENT',
      name: 'Parent Dept',
      isActive: true,
      depth: 0,
      treePath: deptParentId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.departments.set(deptChildId, {
      id: deptChildId,
      tenantId: orgAId,
      organizationId: orgAId,
      parentDepartmentId: deptParentId,
      code: 'CHILD',
      name: 'Child Dept',
      isActive: true,
      depth: 1,
      treePath: `${deptParentId}.${deptChildId}`,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.departments.set(deptOtherOrgId, {
      id: deptOtherOrgId,
      tenantId: orgBId,
      organizationId: orgBId,
      parentDepartmentId: null,
      code: 'OTHER',
      name: 'Other Org Dept',
      isActive: true,
      depth: 0,
      treePath: deptOtherOrgId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  afterEach(() => {
    process.env.NODE_ENV = origNodeEnv;
    vi.restoreAllMocks();
  });

  // ==========================================================================
  // P1-REV-01: Active department lineage & org ownership in getScopedDepartmentIds
  // ==========================================================================
  describe('P1-REV-01: getScopedDepartmentIds() & dataScopingMiddleware()', () => {
    const makeUser = (overrides: Record<string, any> = {}) =>
      ({
        userId,
        organizationId: orgAId,
        tenantId: orgAId,
        departmentId: deptChildId,
        fullName: 'Scoped User',
        isOrganizationAdmin: false,
        isTenantAdmin: false,
        isSuperAdmin: false,
        isActive: true,
        ...overrides,
      }) as any;

    it('returns active scoped department IDs for active department with active ancestors', async () => {
      const parentUser = makeUser({ departmentId: deptParentId });
      expect(dataScopingService.getScopedDepartmentIds(parentUser, 'SubDepartment')).toEqual([deptParentId]);
      expect(dataScopingService.getScopedDepartmentIds(parentUser, 'EntireDepartment').sort()).toEqual(
        [deptParentId, deptChildId].sort()
      );

      // Middleware integration
      const req: any = { user: parentUser, query: { scope: 'EntireDepartment' } };
      const mwRes = await runMiddleware(dataScopingMiddleware('Self'), req);
      expect(mwRes.nextCalled).toBe(true);
      expect(req.dataScope.allowedDepartmentIds.sort()).toEqual([deptParentId, deptChildId].sort());
    });

    it('returns [] for inactive assigned department, active child under inactive parent, and cross-org department', async () => {
      // Inactive assigned department
      db.departments.get(deptChildId)!.isActive = false;
      expect(dataScopingService.getScopedDepartmentIds(makeUser(), 'SubDepartment')).toEqual([]);
      expect(dataScopingService.getScopedDepartmentIds(makeUser(), 'EntireDepartment')).toEqual([]);

      // Active child under inactive parent
      db.departments.get(deptChildId)!.isActive = true;
      db.departments.get(deptParentId)!.isActive = false;
      expect(dataScopingService.getScopedDepartmentIds(makeUser(), 'SubDepartment')).toEqual([]);
      expect(dataScopingService.getScopedDepartmentIds(makeUser(), 'EntireDepartment')).toEqual([]);

      const req: any = { user: makeUser(), query: { scope: 'SubDepartment' } };
      await runMiddleware(dataScopingMiddleware('Self'), req);
      expect(req.dataScope.allowedDepartmentIds).toEqual([]);

      // Cross-org department
      db.departments.get(deptParentId)!.isActive = true;
      const crossOrgUser = makeUser({ departmentId: deptOtherOrgId });
      expect(dataScopingService.getScopedDepartmentIds(crossOrgUser, 'SubDepartment')).toEqual([]);
      expect(dataScopingService.getScopedDepartmentIds(crossOrgUser, 'EntireDepartment')).toEqual([]);
    });

    it('fails closed to [] on missing org context, missing departmentId, lookup failure, or lineage validation failure', () => {
      expect(dataScopingService.getScopedDepartmentIds(makeUser({ tenantId: '', organizationId: '' }), 'SubDepartment')).toEqual([]);
      expect(dataScopingService.getScopedDepartmentIds(makeUser({ departmentId: null }), 'SubDepartment')).toEqual([]);

      vi.spyOn(db, 'getDepartmentById').mockImplementation(() => {
        throw new Error('dept lookup failure');
      });
      expect(dataScopingService.getScopedDepartmentIds(makeUser(), 'SubDepartment')).toEqual([]);

      vi.restoreAllMocks();
      vi.spyOn(db, 'isDepartmentLineageActive').mockImplementation(() => {
        throw new Error('lineage failure');
      });
      expect(dataScopingService.getScopedDepartmentIds(makeUser(), 'EntireDepartment')).toEqual([]);
    });
  });

  // ==========================================================================
  // P1-REV-02: Strict boolean is_active === true checks
  // ==========================================================================
  describe('P1-REV-02: Strict boolean is_active === true checks', () => {
    it('rejects null, undefined, missing, and false is_active in validateUserOrganizationMembership (live mode)', async () => {
      process.env.NODE_ENV = 'development';

      for (const badVal of [false, null, undefined]) {
        vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
          from: () => ({
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: randomUUID(),
                      organization_id: orgAId,
                      user_id: userId,
                      role_id: null,
                      department_id: deptParentId,
                      is_owner: false,
                      auth_version: 1,
                      ...(badVal !== undefined ? { is_active: badVal } : {}),
                      created_at: new Date().toISOString(),
                      updated_at: new Date().toISOString(),
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        } as any);

        const res = await validateUserOrganizationMembership(orgAId, userId);
        expect(res.valid).toBe(false);
        expect(res.code).toBe('ORGANIZATION_ACCESS_DENIED');
      }

      // Separate negative test (P3.2-E / P3.1-REV-05): invalid/missing auth_version on an active
      // membership fails closed specifically with AUTH_VERSION_INVALID
      for (const badVersion of [undefined, null, 0, -1, '1']) {
        vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
          from: () => ({
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: randomUUID(),
                      organization_id: orgAId,
                      user_id: userId,
                      role_id: null,
                      department_id: deptParentId,
                      is_owner: false,
                      is_active: true,
                      ...(badVersion !== undefined ? { auth_version: badVersion } : {}),
                      created_at: new Date().toISOString(),
                      updated_at: new Date().toISOString(),
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        } as any);

        const badVerRes = await validateUserOrganizationMembership(orgAId, userId);
        expect(badVerRes.valid).toBe(false);
        expect(badVerRes.code).toBe('AUTH_VERSION_INVALID');
      }

      // Explicit true succeeds
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: randomUUID(),
                    organization_id: orgAId,
                    user_id: userId,
                    role_id: null,
                    department_id: deptParentId,
                    is_owner: false,
                    is_active: true,
                    auth_version: 1,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      } as any);

      const okRes = await validateUserOrganizationMembership(orgAId, userId);
      expect(okRes.valid).toBe(true);
    });

    it('rejects null/undefined/false profile.is_active in resolveUserSession and authMiddleware', async () => {
      process.env.NODE_ENV = 'development';

      for (const badVal of [false, null, undefined]) {
        vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
          from: () => ({
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    id: userId,
                    full_name: 'Test User',
                    email: 'u@example.com',
                    organization_id: orgAId,
                    is_super_admin: false,
                    ...(badVal !== undefined ? { is_active: badVal } : {}),
                  },
                  error: null,
                }),
                maybeSingle: async () => ({
                  data: {
                    id: userId,
                    full_name: 'Test User',
                    email: 'u@example.com',
                    organization_id: orgAId,
                    is_super_admin: false,
                    is_organization_admin: false,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                    ...(badVal !== undefined ? { is_active: badVal } : {}),
                  },
                  error: null,
                }),
              }),
            }),
          }),
        } as any);

        await expect(authService.resolveUserSession(userId)).rejects.toThrow(/inactive/i);

        const token = generateTestToken({ userId, tenantId: orgAId });
        const req: any = { headers: { authorization: `Bearer ${token}` }, query: {}, body: {} };
        const mwRes = await runMiddleware(authMiddleware, req);
        expect(mwRes.nextCalled).toBe(false);
        expect(mwRes.statusCode).toBe(403);
      }
    });

    it('skips rows where is_active !== true in fetchEligibleActiveMemberships (live mode)', async () => {
      process.env.NODE_ENV = 'development';
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        from: (table: string) => {
          if (table === 'organization_members') {
            return {
              select: () => ({
                eq: () => ({
                  eq: async () => ({
                    data: [
                      {
                        id: randomUUID(),
                        organization_id: orgAId,
                        user_id: userId,
                        role_id: null,
                        department_id: null,
                        is_owner: false,
                        is_active: null,
                        created_at: new Date().toISOString(),
                        updated_at: new Date().toISOString(),
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: orgAId,
                    name: 'Org Alpha',
                    code: 'ALP',
                    is_active: true,
                    status: 'Active',
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                  },
                  error: null,
                }),
              }),
            }),
          };
        },
      } as any);

      const eligible = await fetchEligibleActiveMemberships(userId);
      expect(eligible).toEqual([]);
    });
  });

  // ==========================================================================
  // P1-REV-03: PostgreSQL permission resolution in ALL live runtimes
  // ==========================================================================
  describe('P1-REV-03: PostgreSQL permission resolution in live runtimes', () => {
    it('returns false from isOfflineUnitTestMode() for production, staging, and development, and true in offline test', () => {
      process.env.NODE_ENV = 'production';
      expect(isOfflineUnitTestMode()).toBe(false);

      process.env.NODE_ENV = 'staging';
      expect(isOfflineUnitTestMode()).toBe(false);

      process.env.NODE_ENV = 'development';
      expect(isOfflineUnitTestMode()).toBe(false);

      process.env.NODE_ENV = 'test';
      expect(isOfflineUnitTestMode()).toBe(true);
    });

    it('uses PostgreSQL RPC (not conflicting in-memory permissions) and fails closed on RPC error in live development', async () => {
      // Seed conflicting in-memory permission (in-memory says Profile.View granted, PG says [])
      process.env.NODE_ENV = 'development';
      const rpcMock = vi.fn().mockResolvedValue({ data: ['Department.View'], error: null });

      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: randomUUID(),
                    organization_id: orgAId,
                    user_id: targetUserId,
                    role_id: null,
                    department_id: deptParentId,
                    is_owner: false,
                    is_active: true,
                    auth_version: 1,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
        rpc: rpcMock,
      } as any);

      const res = createMockRes();
      await accessControlController.evaluatePermission(
        {
          user: {
            userId,
            organizationId: orgAId,
            tenantId: orgAId,
            departmentId: deptParentId,
            fullName: 'Owner',
            isOrganizationOwner: true,
            isOrganizationAdmin: true,
            isTenantAdmin: true,
            isSuperAdmin: false,
            isActive: true,
          },
          organization: db.getTenantById(orgAId),
          body: { userId: targetUserId, permissionKey: 'Department.View' },
        } as any,
        res
      );
      expect(rpcMock).toHaveBeenCalledWith('get_user_effective_permissions', {
        p_organization_id: orgAId,
        p_user_id: targetUserId,
      });
      expect(res.statusCode).toBe(200);
      expect(res.body.data.hasPermission).toBe(true);

      // Now simulate PostgreSQL RPC failure -> MUST fail closed (hasPermission: false)
      rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'connection lost' } });
      const failRes = createMockRes();
      await accessControlController.evaluatePermission(
        {
          user: {
            userId,
            organizationId: orgAId,
            tenantId: orgAId,
            departmentId: deptParentId,
            fullName: 'Owner',
            isOrganizationOwner: true,
            isOrganizationAdmin: true,
            isTenantAdmin: true,
            isSuperAdmin: false,
            isActive: true,
          },
          organization: db.getTenantById(orgAId),
          body: { userId: targetUserId, permissionKey: 'Department.View' },
        } as any,
        failRes
      );
      expect(failRes.statusCode).toBe(200);
      expect(failRes.body.data.hasPermission).toBe(false);
    });
  });

  // ==========================================================================
  // P1-REV-05: Fail closed on user_roles query errors/null/timeout
  // ==========================================================================
  describe('P1-REV-05: resolveActiveOrganizationAdminStatus() fail-closed role resolution', () => {
    const orgAdminRoleId = randomUUID();
    const baseMembership = {
      id: randomUUID(),
      organizationId: '',
      userId: '',
      roleId: orgAdminRoleId,
      departmentId: null,
      isOwner: false,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('grants ORG_ADMIN when user_roles returns active same-org ORG_ADMIN role, and rejects inactive or cross-org roles', async () => {
      process.env.NODE_ENV = 'development';
      const membership = { ...baseMembership, organizationId: orgAId, userId };

      // Active same-org ORG_ADMIN
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    role_id: orgAdminRoleId,
                    roles: { id: orgAdminRoleId, organization_id: orgAId, code: 'ORG_ADMIN', is_active: true },
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      } as any);
      expect(await resolveActiveOrganizationAdminStatus(orgAId, userId, membership)).toBe(true);

      // Inactive role (false or null)
      for (const badActive of [false, null]) {
        vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
          from: () => ({
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      role_id: orgAdminRoleId,
                      roles: { id: orgAdminRoleId, organization_id: orgAId, code: 'ORG_ADMIN', is_active: badActive },
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        } as any);
        expect(await resolveActiveOrganizationAdminStatus(orgAId, userId, membership)).toBe(false);
      }

      // Cross-org role
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    role_id: orgAdminRoleId,
                    roles: { id: orgAdminRoleId, organization_id: orgBId, code: 'ORG_ADMIN', is_active: true },
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      } as any);
      expect(await resolveActiveOrganizationAdminStatus(orgAId, userId, membership)).toBe(false);
    });

    it('fails closed (does NOT fall through to membership.roleId) when user_roles errors, returns null, or rejects', async () => {
      process.env.NODE_ENV = 'development';
      const membership = { ...baseMembership, organizationId: orgAId, userId };
      const rolesTableSpy = vi.fn();

      const mockWithUserRoleResult = (userRolePromise: () => Promise<any>) => {
        vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
          from: (table: string) => {
            if (table === 'roles') {
              rolesTableSpy();
              return {
                select: () => ({
                  eq: () => ({
                    eq: () => ({
                      maybeSingle: async () => ({
                        data: { id: orgAdminRoleId, organization_id: orgAId, code: 'ORG_ADMIN', is_active: true },
                        error: null,
                      }),
                    }),
                  }),
                }),
              };
            }
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    maybeSingle: userRolePromise,
                  }),
                }),
              }),
            };
          },
        } as any);
      };

      // 1. user_roles returns DB error
      mockWithUserRoleResult(async () => ({ data: null, error: { message: 'permission denied' } }));
      expect(await resolveActiveOrganizationAdminStatus(orgAId, userId, membership)).toBe(false);
      expect(rolesTableSpy).not.toHaveBeenCalled();

      // 2. user_roles returns null (timeout / malformed response)
      mockWithUserRoleResult(async () => null);
      expect(await resolveActiveOrganizationAdminStatus(orgAId, userId, membership)).toBe(false);
      expect(rolesTableSpy).not.toHaveBeenCalled();

      // 3. user_roles rejects promise
      mockWithUserRoleResult(async () => {
        throw new Error('network timeout');
      });
      expect(await resolveActiveOrganizationAdminStatus(orgAId, userId, membership)).toBe(false);
      expect(rolesTableSpy).not.toHaveBeenCalled();

      // 4. Owner remains distinct and recognized
      const ownerMembership = { ...membership, isOwner: true };
      expect(await resolveActiveOrganizationAdminStatus(orgAId, userId, ownerMembership)).toBe(true);
    });
  });
});
