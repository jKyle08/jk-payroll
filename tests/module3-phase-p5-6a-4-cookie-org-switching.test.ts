// ==============================================================================
// PAYPULSE (JK PAYROLL) — MODULE 3, PHASE P5.6A.4
// Cookie-Backed Organization Switching: Security, Rotation, Concurrency & Cross-Tab Suite
// File: tests/module3-phase-p5-6a-4-cookie-org-switching.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import createApp from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import { authController } from '../src/features/auth/auth.controller.js';
import { authService } from '../src/features/auth/auth.service.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import {
  CSRF_COOKIE_NAME,
  REFRESH_TOKEN_COOKIE_NAME,
  generateCsrfToken,
} from '../src/server/middleware/csrf.middleware.js';
import { AuthSessionManager } from '../src/client/core/auth/AuthSessionManager.js';
import {
  CrossTabAuthSync,
  validateIncomingAuthSyncMessage,
} from '../src/client/core/auth/CrossTabAuthSync.js';
import { RefreshLockCoordinator } from '../src/client/core/auth/RefreshLockCoordinator.js';
import type { Request, Response } from 'express';

const ORG_A = '81000000-0000-4000-8000-000000000001';
const ORG_B = '81000000-0000-4000-8000-000000000002';
const ORG_C = '81000000-0000-4000-8000-000000000003';
const ORG_INACTIVE = '81000000-0000-4000-8000-000000000004';
const ORG_OTHER_USER = '81000000-0000-4000-8000-000000000005';
const ORG_NONEXISTENT = '81000000-0000-4000-8000-000000000099';
const USER_MULTI = '82000000-0000-4000-8000-000000000001';
const USER_OTHER = '82000000-0000-4000-8000-000000000002';
const DEPT_B = '83000000-0000-4000-8000-000000000002';

function makeUnsignedSupabaseLikeJwt(payload: Record<string, any>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({
      iss: 'https://testref.supabase.co/auth/v1',
      aud: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 900,
      ...payload,
    })
  ).toString('base64url');
  return `${header}.${body}.sig`;
}

function createMockExpressResponse() {
  const headers: Record<string, string | string[]> = {};
  const cookies: Array<{ name: string; value: string; options: any }> = [];
  const clearedCookies: Array<{ name: string; options: any }> = [];
  const res: any = {
    statusCode: 200,
    body: undefined as any,
    headers,
    cookies,
    clearedCookies,
    setHeader(k: string, v: string | string[]) {
      headers[k.toLowerCase()] = v;
      return res;
    },
    getHeader(k: string) {
      return headers[k.toLowerCase()];
    },
    cookie(name: string, value: string, options: any) {
      cookies.push({ name, value, options });
      return res;
    },
    clearCookie(name: string, options: any) {
      clearedCookies.push({ name, options });
      return res;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: any) {
      res.body = payload;
      return res;
    },
  };
  return res as Response & {
    statusCode: number;
    body: any;
    headers: Record<string, string | string[]>;
    cookies: Array<{ name: string; value: string; options: any }>;
    clearedCookies: Array<{ name: string; options: any }>;
  };
}

class InMemoryBroadcastChannel {
  static channels = new Map<string, Set<InMemoryBroadcastChannel>>();
  public onmessage: ((ev: MessageEvent) => void) | null = null;
  public onmessageerror: ((ev: MessageEvent) => void) | null = null;
  private closed = false;

  constructor(public readonly name: string) {
    let set = InMemoryBroadcastChannel.channels.get(name);
    if (!set) {
      set = new Set();
      InMemoryBroadcastChannel.channels.set(name, set);
    }
    set.add(this);
  }

  postMessage(data: any): void {
    if (this.closed) return;
    const peers = InMemoryBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of peers) {
      if (peer !== this && !peer.closed && peer.onmessage) {
        peer.onmessage({ data } as MessageEvent);
      }
    }
  }

  close(): void {
    this.closed = true;
    InMemoryBroadcastChannel.channels.get(this.name)?.delete(this);
  }

  static reset(): void {
    InMemoryBroadcastChannel.channels.clear();
  }
}

describe('Module 3, Phase P5.6A.4 — Cookie-Backed Organization Switching', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    vi.restoreAllMocks();
    InMemoryBroadcastChannel.reset();
  });

  // ============================================================================
  // 1. Express HTTP Route: CSRF, Origin, Schema, Membership & Tenant Isolation
  // ============================================================================
  describe('HTTP Route Security, CSRF, Origin, Schema & Membership Validation', () => {
    const app = createApp();
    let validCsrf: string;
    let multiUserToken: string;

    beforeEach(() => {
      validCsrf = generateCsrfToken();

      db.tenants.set(ORG_A, {
        id: ORG_A,
        name: 'Alpha Payroll Corp',
        code: 'ALPHA',
        slug: 'alpha',
        isActive: true,
        status: 'Active',
        startDate: '2026-01-01',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      db.tenants.set(ORG_B, {
        id: ORG_B,
        name: 'Beta Logistics Inc',
        code: 'BETA',
        slug: 'beta',
        isActive: true,
        status: 'Active',
        startDate: '2026-01-01',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      db.tenants.set(ORG_INACTIVE, {
        id: ORG_INACTIVE,
        name: 'Suspended Co',
        code: 'SUSP',
        slug: 'susp',
        isActive: false,
        status: 'Suspended',
        startDate: '2026-01-01',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      db.tenants.set(ORG_OTHER_USER, {
        id: ORG_OTHER_USER,
        name: 'Other Tenant LLC',
        code: 'OTHER',
        slug: 'other',
        isActive: true,
        status: 'Active',
        startDate: '2026-01-01',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      db.profiles.set(USER_MULTI, {
        id: USER_MULTI,
        tenantId: ORG_A,
        departmentId: null,
        fullName: 'Multi Org Member',
        email: 'multi@paypulse.test',
        isTenantAdmin: false,
        isSuperAdmin: false,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      db.organizationMembers.set(`${ORG_A}:${USER_MULTI}`, {
        id: `mem-${ORG_A}-${USER_MULTI}`,
        organizationId: ORG_A,
        userId: USER_MULTI,
        roleId: null,
        departmentId: null,
        isOwner: false,
        isActive: true,
        authVersion: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      db.organizationMembers.set(`${ORG_B}:${USER_MULTI}`, {
        id: `mem-${ORG_B}-${USER_MULTI}`,
        organizationId: ORG_B,
        userId: USER_MULTI,
        roleId: null,
        departmentId: DEPT_B,
        isOwner: false,
        isActive: true,
        authVersion: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      db.organizationMembers.set(`${ORG_C}:${USER_MULTI}`, {
        id: `mem-${ORG_C}-${USER_MULTI}`,
        organizationId: ORG_C,
        userId: USER_MULTI,
        roleId: null,
        departmentId: null,
        isOwner: false,
        isActive: false, // Inactive membership
        authVersion: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      db.organizationMembers.set(`${ORG_INACTIVE}:${USER_MULTI}`, {
        id: `mem-${ORG_INACTIVE}-${USER_MULTI}`,
        organizationId: ORG_INACTIVE,
        userId: USER_MULTI,
        roleId: null,
        departmentId: null,
        isOwner: false,
        isActive: true,
        authVersion: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      db.organizationMembers.set(`${ORG_OTHER_USER}:${USER_OTHER}`, {
        id: `mem-${ORG_OTHER_USER}-${USER_OTHER}`,
        organizationId: ORG_OTHER_USER,
        userId: USER_OTHER,
        roleId: null,
        departmentId: null,
        isOwner: true,
        isActive: true,
        authVersion: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      db.departments.set(DEPT_B, {
        id: DEPT_B,
        tenantId: ORG_B,
        organizationId: ORG_B,
        name: 'Beta Operations',
        code: 'BETA-OPS',
        parentDepartmentId: null,
        managerId: null,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      multiUserToken = generateTestToken({
        userId: USER_MULTI,
        tenantId: ORG_A,
        authVersion: 1,
      });
    });

    it('P5.6A.4-T1: rejects switch without CSRF cookie/header (403 CSRF_VALIDATION_FAILED)', async () => {
      const res = await request(app)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${multiUserToken}`)
        .set('Origin', 'http://localhost:5173')
        .send({ organizationId: ORG_B });

      expect(res.status).toBe(403);
      expect(res.body.success).not.toBe(true);
      expect(res.body.token).toBeUndefined();
    });

    it('P5.6A.4-T2: rejects switch from untrusted Origin even with valid CSRF double-submit', async () => {
      const res = await request(app)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${multiUserToken}`)
        .set('Origin', 'https://evil.attacker.example')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', validCsrf)
        .send({ organizationId: ORG_B });

      expect(res.status).toBe(403);
      expect(res.body.success).not.toBe(true);
      expect(res.body.token).toBeUndefined();
    });

    it('P5.6A.4-T3: rejects unexpected body fields such as refreshToken via strict schema', async () => {
      const res = await request(app)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${multiUserToken}`)
        .set('Origin', 'http://localhost:5173')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', validCsrf)
        .send({ organizationId: ORG_B, refreshToken: 'leaked-body-rt' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('ORGANIZATION_CONTEXT_REQUIRED');
    });

    it('P5.6A.4-T4: switches successfully for active member with valid CSRF, returns no refreshToken in JSON, and sets Cache-Control: no-store', async () => {
      const res = await request(app)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${multiUserToken}`)
        .set('Origin', 'http://localhost:5173')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', validCsrf)
        .send({ organizationId: ORG_B });

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.success).toBe(true);
      expect(res.body.organization.id).toBe(ORG_B);
      expect(res.body.user.tenantId).toBe(ORG_B);
      expect(res.body.user.departmentId).toBe(DEPT_B);
      expect(res.body.user.departmentName).toBe('Beta Operations');
      expect(res.body.refreshToken).toBeUndefined();
      expect(res.body.rotatedRefreshToken).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('refresh_token');
    });

    it('P5.6A.4-T5: rejects another user org AND nonexistent org with identical 403 ORGANIZATION_ACCESS_DENIED (no existence enumeration)', async () => {
      const resOther = await request(app)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${multiUserToken}`)
        .set('Origin', 'http://localhost:5173')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', validCsrf)
        .send({ organizationId: ORG_OTHER_USER });

      const resNonexistent = await request(app)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${multiUserToken}`)
        .set('Origin', 'http://localhost:5173')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', validCsrf)
        .send({ organizationId: ORG_NONEXISTENT });

      expect(resOther.status).toBe(403);
      expect(resNonexistent.status).toBe(403);
      expect(resOther.body.code).toBe('ORGANIZATION_ACCESS_DENIED');
      expect(resNonexistent.body.code).toBe('ORGANIZATION_ACCESS_DENIED');
      expect(resOther.body.error).toBe(resNonexistent.body.error);
    });

    it('P5.6A.4-T6: rejects inactive membership and deactivated/suspended organization', async () => {
      const resInactiveMem = await request(app)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${multiUserToken}`)
        .set('Origin', 'http://localhost:5173')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', validCsrf)
        .send({ organizationId: ORG_C });

      expect(resInactiveMem.status).toBe(403);
      expect(resInactiveMem.body.code).toBe('ORGANIZATION_ACCESS_DENIED');

      const resSuspendedOrg = await request(app)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${multiUserToken}`)
        .set('Origin', 'http://localhost:5173')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', validCsrf)
        .send({ organizationId: ORG_INACTIVE });

      expect(resSuspendedOrg.status).toBe(403);
      expect(resSuspendedOrg.body.code).toBe('INACTIVE_ORGANIZATION');
    });
  });

  // ============================================================================
  // 2. Cookie-Backed Upstream Refresh Recovery, Rotation & Mid-Switch Revocation
  // ============================================================================
  describe('Production Cookie-Backed Refresh Recovery & Rotation Safety', () => {
    function setupProdSupabaseMocks(opts: {
      memberships: Record<string, any>;
      orgs: Record<string, any>;
      onRefresh?: (rt: string) => Promise<any>;
    }) {
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        rpc: async (fn: string, args: any) => {
          if (fn === 'get_user_effective_permissions') {
            return {
              data: args.p_organization_id === ORG_B ? ['Department.View'] : ['Payroll.View'],
              error: null,
            };
          }
          return { data: [], error: null };
        },
        from: (table: string) => {
          if (table === 'profiles') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: USER_MULTI,
                      full_name: 'Prod Multi User',
                      email: 'multi@prod.test',
                      organization_id: ORG_A,
                      is_active: true,
                      is_organization_admin: false,
                      is_super_admin: false,
                      created_at: new Date().toISOString(),
                      updated_at: new Date().toISOString(),
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'organizations') {
            return {
              select: () => ({
                eq: (_col: string, val: string) => ({
                  maybeSingle: async () => ({ data: opts.orgs[val] ?? null, error: null }),
                }),
              }),
            };
          }
          if (table === 'organization_members') {
            return {
              select: () => ({
                eq: (col1: string, val1: any) => ({
                  eq: (_col2: string, val2: any) => {
                    if (col1 === 'user_id') {
                      return Promise.resolve({
                        data: Object.values(opts.memberships).filter((m) => m?.is_active === true),
                        error: null,
                      });
                    }
                    return {
                      maybeSingle: async () => ({
                        data: val2 === USER_MULTI ? (opts.memberships[val1] ?? null) : null,
                        error: null,
                      }),
                    };
                  },
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          };
        },
      } as any);

      const refreshSpy = vi.fn(async ({ refresh_token }: { refresh_token: string }) => {
        if (opts.onRefresh) {
          return opts.onRefresh(refresh_token);
        }
        return { data: { user: null, session: null }, error: { code: 'invalid_grant', message: 'Invalid refresh token' } };
      });

      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: { refreshSession: refreshSpy },
      } as any);

      return { refreshSpy };
    }

    const baseOrgs = {
      [ORG_A]: {
        id: ORG_A,
        name: 'Prod Alpha',
        code: 'PALPHA',
        slug: 'palpha',
        status: 'Active',
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      [ORG_B]: {
        id: ORG_B,
        name: 'Prod Beta',
        code: 'PBETA',
        slug: 'pbeta',
        status: 'Active',
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    };

    it('P5.6A.4-T7: reuses valid multi-org JWT without rotating paypulse_rt when org_auth_versions matches', async () => {
      process.env.NODE_ENV = 'production';
      const multiJwt = makeUnsignedSupabaseLikeJwt({
        sub: USER_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_B]: 4 } },
      });
      const { refreshSpy } = setupProdSupabaseMocks({
        orgs: baseOrgs,
        memberships: {
          [ORG_A]: { id: 'm-a', organization_id: ORG_A, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 2, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
          [ORG_B]: { id: 'm-b', organization_id: ORG_B, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 4, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        },
      });

      const res = createMockExpressResponse();
      await authController.switchOrganization(
        {
          headers: {
            authorization: `Bearer ${multiJwt}`,
            cookie: `${REFRESH_TOKEN_COOKIE_NAME}=rt-initial-token-1234`,
          },
          user: { userId: USER_MULTI, organizationId: ORG_A, tenantId: ORG_A },
          body: { organizationId: ORG_B },
        } as unknown as Request,
        res
      );

      expect(res.statusCode).toBe(200);
      expect(refreshSpy).not.toHaveBeenCalled();
      expect(res.cookies.length).toBe(0);
      expect(res.body.token).toBe(multiJwt);
      expect(res.body.organization.id).toBe(ORG_B);
      expect(res.body.rotatedRefreshToken).toBeUndefined();
    });

    it('P5.6A.4-T8: recovers from stale auth_version via HttpOnly paypulse_rt cookie, rotates HttpOnly paypulse_rt + paypulse_csrf, and never returns RT in JSON', async () => {
      process.env.NODE_ENV = 'production';
      const staleJwt = makeUnsignedSupabaseLikeJwt({
        sub: USER_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_B]: 1 } },
      });
      const freshJwt = makeUnsignedSupabaseLikeJwt({
        sub: USER_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_B]: 4 } },
      });

      const { refreshSpy } = setupProdSupabaseMocks({
        orgs: baseOrgs,
        memberships: {
          [ORG_A]: { id: 'm-a', organization_id: ORG_A, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 2, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
          [ORG_B]: { id: 'm-b', organization_id: ORG_B, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 4, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        },
        onRefresh: async (rt) => {
          expect(rt).toBe('rt-cookie-v1-secret');
          return {
            data: {
              user: { id: USER_MULTI, email: 'multi@prod.test' },
              session: { access_token: freshJwt, refresh_token: 'rt-cookie-v2-rotated' },
            },
            error: null,
          };
        },
      });

      const res = createMockExpressResponse();
      await authController.switchOrganization(
        {
          headers: {
            authorization: `Bearer ${staleJwt}`,
            cookie: `${REFRESH_TOKEN_COOKIE_NAME}=rt-cookie-v1-secret`,
          },
          user: { userId: USER_MULTI, organizationId: ORG_A, tenantId: ORG_A },
          body: { organizationId: ORG_B },
        } as unknown as Request,
        res
      );

      expect(res.statusCode).toBe(200);
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(res.body.token).toBe(freshJwt);
      expect(res.body.organization.id).toBe(ORG_B);
      expect(JSON.stringify(res.body)).not.toContain('rt-cookie-v2-rotated');
      expect(JSON.stringify(res.body)).not.toContain('rt-cookie-v1-secret');

      const rtCookieSet = res.cookies.find((c) => c.name === REFRESH_TOKEN_COOKIE_NAME);
      const csrfCookieSet = res.cookies.find((c) => c.name === CSRF_COOKIE_NAME);
      expect(rtCookieSet).toBeDefined();
      expect(rtCookieSet!.value).toBe('rt-cookie-v2-rotated');
      expect(rtCookieSet!.options.httpOnly).toBe(true);
      expect(rtCookieSet!.options.secure).toBe(true);
      expect(rtCookieSet!.options.path).toBe('/api/auth');
      expect(rtCookieSet!.options.sameSite).toBe('lax');
      expect(csrfCookieSet).toBeDefined();
      expect(csrfCookieSet!.options.httpOnly).toBe(false);
    });

    it('P5.6A.4-T9 (Scenario 10): rejects switch if membership is revoked mid-refresh, while persisting rotated paypulse_rt cookie', async () => {
      process.env.NODE_ENV = 'production';
      const staleJwt = makeUnsignedSupabaseLikeJwt({
        sub: USER_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_B]: 1 } },
      });
      const freshJwt = makeUnsignedSupabaseLikeJwt({
        sub: USER_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_B]: 4 } },
      });

      const memberships: Record<string, any> = {
        [ORG_A]: { id: 'm-a', organization_id: ORG_A, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 2, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        [ORG_B]: { id: 'm-b', organization_id: ORG_B, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 4, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      };

      setupProdSupabaseMocks({
        orgs: baseOrgs,
        memberships,
        onRefresh: async () => {
          // Simulate membership revoked while upstream refresh was in flight!
          memberships[ORG_B] = { ...memberships[ORG_B], is_active: false };
          return {
            data: {
              user: { id: USER_MULTI, email: 'multi@prod.test' },
              session: { access_token: freshJwt, refresh_token: 'rt-cookie-v2-after-revoke' },
            },
            error: null,
          };
        },
      });

      const res = createMockExpressResponse();
      await authController.switchOrganization(
        {
          headers: {
            authorization: `Bearer ${staleJwt}`,
            cookie: `${REFRESH_TOKEN_COOKIE_NAME}=rt-cookie-v1-secret`,
          },
          user: { userId: USER_MULTI, organizationId: ORG_A, tenantId: ORG_A },
          body: { organizationId: ORG_B },
        } as unknown as Request,
        res
      );

      expect(res.statusCode).toBe(403);
      expect(res.body.code).toBe('ORGANIZATION_ACCESS_DENIED');
      expect(res.body.token).toBeUndefined();
      // Rotated RT must still be persisted via HttpOnly Set-Cookie so the browser's RT family is not broken
      const rtCookieSet = res.cookies.find((c) => c.name === REFRESH_TOKEN_COOKIE_NAME);
      expect(rtCookieSet?.value).toBe('rt-cookie-v2-after-revoke');
      expect(rtCookieSet?.options.httpOnly).toBe(true);
    });

    it('P5.6A.4-T10 (Scenario 7): provider 503 failure during switch refresh preserves paypulse_rt cookie and leaves no partial context', async () => {
      process.env.NODE_ENV = 'production';
      const staleJwt = makeUnsignedSupabaseLikeJwt({
        sub: USER_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_B]: 1 } },
      });

      setupProdSupabaseMocks({
        orgs: baseOrgs,
        memberships: {
          [ORG_A]: { id: 'm-a', organization_id: ORG_A, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 2, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
          [ORG_B]: { id: 'm-b', organization_id: ORG_B, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 4, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        },
        onRefresh: async () => {
          throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
        },
      });

      const res = createMockExpressResponse();
      await authController.switchOrganization(
        {
          headers: {
            authorization: `Bearer ${staleJwt}`,
            cookie: `${REFRESH_TOKEN_COOKIE_NAME}=rt-cookie-v1-secret`,
          },
          user: { userId: USER_MULTI, organizationId: ORG_A, tenantId: ORG_A },
          body: { organizationId: ORG_B },
        } as unknown as Request,
        res
      );

      expect(res.statusCode).toBe(503);
      expect(res.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
      expect(res.clearedCookies.length).toBe(0);
    });
  });

  // ============================================================================
  // 3. Frontend Concurrency, Lock Serialization, Rapid Switch & Cross-Tab Sync
  // ============================================================================
  describe('AuthSessionManager Concurrency, Web Lock Serialization & Cross-Tab Revalidation', () => {
    const originalWindow = (globalThis as any).window;
    const originalDocument = (globalThis as any).document;
    const originalFetch = globalThis.fetch;
    const originalBroadcastChannel = (globalThis as any).BroadcastChannel;

    let csrfValue: string;
    let fakeLocationHref: string;

    beforeEach(() => {
      csrfValue = generateCsrfToken();
      fakeLocationHref = 'http://localhost:5173/admin/organization-members';
      InMemoryBroadcastChannel.reset();
      (globalThis as any).BroadcastChannel = InMemoryBroadcastChannel;
      (globalThis as any).document = {
        cookie: `${CSRF_COOKIE_NAME}=${csrfValue}`,
        visibilityState: 'visible',
      };
      (globalThis as any).window = {
        BroadcastChannel: InMemoryBroadcastChannel,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
        atob: (str: string) => Buffer.from(str, 'base64').toString('binary'),
        location: {
          pathname: '/admin/organization-members',
          search: '',
          get href() {
            return fakeLocationHref;
          },
          set href(val: string) {
            fakeLocationHref = val;
          },
        },
      };
    });

    afterEach(() => {
      (globalThis as any).window = originalWindow;
      (globalThis as any).document = originalDocument;
      globalThis.fetch = originalFetch;
      (globalThis as any).BroadcastChannel = originalBroadcastChannel;
    });

    function makeClientJwt(orgId: string, expOffsetSec = 900): string {
      return jwt.sign(
        { sub: USER_MULTI, tenant_id: orgId },
        'test-secret-key-not-used-for-verify-on-client',
        { expiresIn: expOffsetSec }
      );
    }

    it('P5.6A.4-T11 (Scenario 4 & 5): switch shares Web Lock with refresh & logout; logout wins and discards in-flight switch response', async () => {
      const lockEvents: string[] = [];
      let lockQueue = Promise.resolve();
      const sharedLockCoordinator = new RefreshLockCoordinator({
        requestLock: (async (_name: string, _opts: any, cb: () => Promise<any>) => {
          let release!: () => void;
          const prev = lockQueue;
          lockQueue = new Promise<void>((r) => {
            release = r;
          });
          await prev;
          try {
            return await cb();
          } finally {
            release();
          }
        }) as any,
      });

      const bus = new CrossTabAuthSync('tab-a', 'p56a4-lock-chan');
      const manager = new AuthSessionManager({
        crossTabSync: bus,
        lockCoordinator: sharedLockCoordinator,
        autoInit: false,
      });

      const tokenA = makeClientJwt(ORG_A);
      const tokenB = makeClientJwt(ORG_B);
      manager.setSession(tokenA, { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' }, { broadcast: false });

      let resolveSwitchFetch!: (resp: any) => void;
      globalThis.fetch = vi.fn((url: any, init: any) => {
        if (String(url).includes('/api/auth/switch-organization')) {
          lockEvents.push('switch:start');
          expect(init?.credentials).toBe('include');
          expect(init?.headers?.['X-CSRF-Token']).toBe(csrfValue);
          expect(manager.isHoldingRefreshLock()).toBe(true);
          return new Promise((resolve) => {
            resolveSwitchFetch = resolve;
          });
        }
        if (String(url).includes('/api/auth/logout')) {
          lockEvents.push('logout:start');
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              localSessionCleared: true,
              applicationLogout: { cleared: true, cookiesCleared: true },
              upstreamRevocation: { attempted: true, confirmed: true, scope: 'local', status: 'revoked' },
            }),
          } as any);
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }) as any;

      const switchPromise = manager.switchOrganization(ORG_B).catch((e) => e);
      await new Promise((r) => setTimeout(r, 10));

      // Trigger logout while switch is in-flight holding the Web Lock
      const logoutPromise = manager.logout({ intentional: true });
      // Logout must immediately clear in-memory state
      expect(manager.getAccessToken()).toBeNull();
      expect(manager.getAuthState()).toBe('unauthenticated');
      // Logout must NOT have started its HTTP call while switch still holds the shared lock
      expect(lockEvents).toEqual(['switch:start']);

      // Now switch HTTP response arrives late with 200 OK
      resolveSwitchFetch({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          token: tokenB,
          organization: { id: ORG_B, name: 'Beta', code: 'BETA', status: 'Active', isActive: true },
          user: { userId: USER_MULTI, tenantId: ORG_B, tenantName: 'Beta', tenantCode: 'BETA', isOrganizationOwner: false, isTenantAdmin: false, effectivePermissions: [] },
        }),
      });

      const switchOutcome = await switchPromise;
      const logoutOutcome = await logoutPromise;

      expect(switchOutcome).toBeInstanceOf(Error);
      expect((switchOutcome as any).code).toBe('STALE_SWITCH_DISCARDED');
      expect(logoutOutcome.backendCookieCleared).toBe(true);
      expect(lockEvents).toEqual(['switch:start', 'logout:start']);
      // Stale switch MUST NOT restore authenticated state after logout!
      expect(manager.getAccessToken()).toBeNull();
      expect(manager.getCurrentUser()).toBeNull();
      expect(manager.getAuthState()).toBe('unauthenticated');
      manager.destroy();
      bus.destroy();
    });

    it('P5.6A.4-T12 (Scenario 9): prevents duplicate switch by default AND discards out-of-order responses under rapid switching (A -> B -> C)', async () => {
      const bus = new CrossTabAuthSync('tab-rapid', 'p56a4-rapid-chan');
      const lockCoord = new RefreshLockCoordinator();
      const manager = new AuthSessionManager({
        crossTabSync: bus,
        lockCoordinator: lockCoord,
        autoInit: false,
      });

      const tokenA = makeClientJwt(ORG_A);
      const tokenB = makeClientJwt(ORG_B);
      const tokenC = makeClientJwt(ORG_C);
      manager.setSession(tokenA, { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' }, { broadcast: false });

      let resolveB!: (v: any) => void;
      globalThis.fetch = vi.fn((_url: any, init: any) => {
        const parsed = JSON.parse(init.body);
        if (parsed.organizationId === ORG_B) {
          return new Promise((resolve) => {
            resolveB = resolve;
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            token: tokenC,
            organization: { id: ORG_C, name: 'Gamma', code: 'GAMMA', status: 'Active', isActive: true },
            user: { userId: USER_MULTI, tenantId: ORG_C, tenantName: 'Gamma', tenantCode: 'GAMMA', isOrganizationOwner: false, isTenantAdmin: false, effectivePermissions: [] },
          }),
        } as any);
      }) as any;

      const switchB = manager.switchOrganization(ORG_B).catch((e) => e);
      // Duplicate click without allowSupersede must be rejected immediately with 409 SWITCH_IN_PROGRESS
      await expect(manager.switchOrganization(ORG_C)).rejects.toMatchObject({
        code: 'SWITCH_IN_PROGRESS',
        status: 409,
      });

      // Rapid supersede (A -> B -> C): C supersedes B
      const switchC = manager.switchOrganization(ORG_C, { allowSupersede: true });

      // Resolve B AFTER C was requested (out-of-order)
      resolveB({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          token: tokenB,
          organization: { id: ORG_B, name: 'Beta', code: 'BETA', status: 'Active', isActive: true },
          user: { userId: USER_MULTI, tenantId: ORG_B, tenantName: 'Beta', tenantCode: 'BETA', isOrganizationOwner: false, isTenantAdmin: false, effectivePermissions: [] },
        }),
      });

      const [resB, resC] = await Promise.all([switchB, switchC]);
      expect(resB).toBeInstanceOf(Error);
      expect((resB as any).code).toBe('SWITCH_SUPERSEDED');
      expect(resC.organization.id).toBe(ORG_C);
      expect(manager.getActiveOrganizationId()).toBe(ORG_C);
      expect(manager.getAccessToken()).toBe(tokenC);

      manager.destroy();
      bus.destroy();
    });

    it('P5.6A.4-T13 (Scenario 6): Tab A switch broadcasts non-secret ORGANIZATION_SWITCHED and Tab B revalidates with server (never trusting broadcast as authorization)', async () => {
      const busA = new CrossTabAuthSync('tab-A', 'p56a4-xtab-chan');
      const busB = new CrossTabAuthSync('tab-B', 'p56a4-xtab-chan');
      const observedBroadcasts: any[] = [];
      busB.subscribe((ev) => observedBroadcasts.push(ev));

      const managerA = new AuthSessionManager({
        crossTabSync: busA,
        lockCoordinator: new RefreshLockCoordinator(),
        autoInit: true,
      });
      const managerB = new AuthSessionManager({
        crossTabSync: busB,
        lockCoordinator: new RefreshLockCoordinator(),
        autoInit: true,
      });

      const tokenA = makeClientJwt(ORG_A);
      const tokenB = makeClientJwt(ORG_B);
      managerA.setSession(tokenA, { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' }, { broadcast: false });
      managerB.setSession(tokenA, { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' }, { broadcast: false });

      const switchFetchUrls: string[] = [];
      globalThis.fetch = vi.fn(async (url: any, init: any) => {
        const body = JSON.parse(init.body);
        switchFetchUrls.push(body.organizationId);
        if (body.organizationId === ORG_OTHER_USER) {
          return {
            ok: false,
            status: 403,
            json: async () => ({ error: 'Forbidden', code: 'ORGANIZATION_ACCESS_DENIED' }),
          } as any;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            token: tokenB,
            organization: { id: ORG_B, name: 'Beta', code: 'BETA', status: 'Active', isActive: true },
            user: { userId: USER_MULTI, tenantId: ORG_B, tenantName: 'Beta', tenantCode: 'BETA', isOrganizationOwner: false, isTenantAdmin: true, effectivePermissions: ['Department.View'] },
          }),
        } as any;
      }) as any;

      await managerA.switchOrganization(ORG_B);
      // Allow Tab B async revalidation to settle
      await new Promise((r) => setTimeout(r, 30));

      // Verify broadcast contained ONLY non-secret metadata
      expect(observedBroadcasts.length).toBe(1);
      expect(observedBroadcasts[0].type).toBe('ORGANIZATION_SWITCHED');
      expect(observedBroadcasts[0].tenantId).toBe(ORG_B);
      const serialized = JSON.stringify(observedBroadcasts[0]);
      expect(serialized).not.toContain(tokenB);
      expect(serialized).not.toContain(csrfValue);
      expect(validateIncomingAuthSyncMessage({ ...observedBroadcasts[0], accessToken: tokenB })).toBeNull();

      // Verify Tab B revalidated via server (2nd POST /api/auth/switch-organization) and updated to ORG_B
      expect(switchFetchUrls).toEqual([ORG_B, ORG_B]);
      expect(managerB.getActiveOrganizationId()).toBe(ORG_B);
      expect(managerB.getCurrentUser()?.effectivePermissions).toEqual(['Department.View']);

      // Now simulate a hostile/spoofed BroadcastChannel message claiming switch to unauthorized ORG_OTHER_USER
      busA.broadcast({
        type: 'ORGANIZATION_SWITCHED',
        userId: USER_MULTI,
        tenantId: ORG_OTHER_USER,
        sessionEpoch: 99,
      });
      await new Promise((r) => setTimeout(r, 30));
      // Server rejected ORG_OTHER_USER with 403 -> Tab B MUST still be on ORG_B!
      expect(managerB.getActiveOrganizationId()).toBe(ORG_B);

      managerA.destroy();
      managerB.destroy();
      busA.destroy();
      busB.destroy();
    });

    it('P5.6A.4-T14: failed switch preserves current active organization when session remains valid', async () => {
      const bus = new CrossTabAuthSync('tab-fail', 'p56a4-fail-chan');
      const manager = new AuthSessionManager({
        crossTabSync: bus,
        lockCoordinator: new RefreshLockCoordinator(),
        autoInit: false,
      });

      const tokenA = makeClientJwt(ORG_A);
      manager.setSession(tokenA, { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' }, { broadcast: false });

      globalThis.fetch = vi.fn(async () => ({
        ok: false,
        status: 403,
        json: async () => ({ error: 'Forbidden: Access denied to requested organization', code: 'ORGANIZATION_ACCESS_DENIED' }),
      })) as any;

      await expect(manager.switchOrganization(ORG_OTHER_USER)).rejects.toMatchObject({
        status: 403,
        code: 'ORGANIZATION_ACCESS_DENIED',
      });

      // Org A remains active and intact
      expect(manager.getActiveOrganizationId()).toBe(ORG_A);
      expect(manager.getAccessToken()).toBe(tokenA);
      expect(manager.getAuthState()).toBe('authenticated');

      manager.destroy();
      bus.destroy();
    });
  });
});
