// ==============================================================================
// PAYPULSE (JK PAYROLL) — MODULE 3, PHASE P5.6A.4-R1 REMEDIATION SUITE
// Covers A4-REV-01 (Multi-Org Refresh Continuity & 401 Retry Header Recomputation),
// A4-REV-02 (Expired/Stale Token Switch Recovery inside Shared Web Lock),
// and A4-REV-04 (Cross-Tab Implausible Broadcast Guard).
// File: tests/module3-phase-p5-6a-4-r1-remediation.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import * as supabaseModule from '../src/server/db/supabase.js';
import { db } from '../src/server/db/repository.js';
import { authController } from '../src/features/auth/auth.controller.js';
import {
  CSRF_COOKIE_NAME,
  REFRESH_TOKEN_COOKIE_NAME,
  generateCsrfToken,
} from '../src/server/middleware/csrf.middleware.js';
import {
  AuthSessionManager,
  authSessionManager,
} from '../src/client/core/auth/AuthSessionManager.js';
import { CrossTabAuthSync } from '../src/client/core/auth/CrossTabAuthSync.js';
import { RefreshLockCoordinator } from '../src/client/core/auth/RefreshLockCoordinator.js';
import { authFetch } from '../src/client/lib/auth-session.js';
import type { Request, Response } from 'express';

const ORG_A = '91000000-0000-4000-8000-000000000001';
const ORG_B = '91000000-0000-4000-8000-000000000002';
const ORG_C = '91000000-0000-4000-8000-000000000003';
const ORG_FORGED = '91000000-0000-4000-8000-000000000099';
const USER_MULTI = '92000000-0000-4000-8000-000000000001';

function makeSupabaseJwt(payload: Record<string, any>, expOffsetSec = 900): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({
      iss: 'https://testref.supabase.co/auth/v1',
      aud: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + expOffsetSec,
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
    cookies: Array<{ name: string; value: string; options: any }>;
    clearedCookies: Array<{ name: string; options: any }>;
  };
}

describe('Module 3, Phase P5.6A.4-R1 — Multi-Org Refresh Continuity & Expired-Token Switch Recovery', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalWindow = (globalThis as any).window;
  const originalDocument = (globalThis as any).document;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    (globalThis as any).window = originalWindow;
    (globalThis as any).document = originalDocument;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  // ============================================================================
  // 1. A4-REV-01 Server-Side POST /api/auth/refresh Organization Preservation
  // ============================================================================
  describe('A4-REV-01 — Server-Side Refresh Active Organization Preservation', () => {
    function setupProdRefreshMocks(opts: {
      orgs: Record<string, any>;
      memberships: Record<string, any>;
      refreshedJwt: string;
      isSuperAdmin?: boolean;
    }) {
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        rpc: async (_fn: string, args: any) => ({
          data: args.p_organization_id === ORG_B ? ['Department.View', 'Payroll.View'] : ['Organization.View'],
          error: null,
        }),
        from: (table: string) => {
          if (table === 'profiles') {
            return {
              select: () => ({
                eq: () => ({
                  single: async () => ({
                    data: {
                      id: USER_MULTI,
                      full_name: 'Multi Org User',
                      email: 'multi@paypulse.test',
                      organization_id: ORG_A,
                      is_active: true,
                      is_super_admin: Boolean(opts.isSuperAdmin),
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
                eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          };
        },
      } as any);

      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: async () => ({
            data: {
              user: { id: USER_MULTI, email: 'multi@paypulse.test' },
              session: { access_token: opts.refreshedJwt, refresh_token: 'rt-rotated-r1-next' },
            },
            error: null,
          }),
        },
      } as any);
    }

    const activeOrgs = () => ({
      [ORG_A]: { id: ORG_A, name: 'Org Alpha', code: 'ALPHA', slug: 'alpha', status: 'Active', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      [ORG_B]: { id: ORG_B, name: 'Org Beta', code: 'BETA', slug: 'beta', status: 'Active', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      [ORG_C]: { id: ORG_C, name: 'Org Gamma', code: 'GAMMA', slug: 'gamma', status: 'Active', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    });

    const threeMemberships = () => ({
      [ORG_A]: { id: 'm-a', organization_id: ORG_A, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 2, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      [ORG_B]: { id: 'm-b', organization_id: ORG_B, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 4, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      [ORG_C]: { id: 'm-c', organization_id: ORG_C, user_id: USER_MULTI, role_id: null, department_id: null, is_owner: false, is_active: true, auth_version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    });

    it('R1-T1: preserves authorized Org B on routine POST /api/auth/refresh when valid organizationId hint is supplied', async () => {
      process.env.NODE_ENV = 'production';
      const refreshedJwt = makeSupabaseJwt({
        sub: USER_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_B]: 4, [ORG_C]: 1 } },
      });
      vi.spyOn(db, 'getUserEffectivePermissions').mockImplementation((tenantId: string) =>
        tenantId === ORG_B ? ['Department.View', 'Payroll.View'] : ['Organization.View']
      );
      setupProdRefreshMocks({ orgs: activeOrgs(), memberships: threeMemberships(), refreshedJwt });

      const res = createMockExpressResponse();
      await authController.refresh(
        {
          headers: { cookie: `${REFRESH_TOKEN_COOKIE_NAME}=rt-current-valid-1234` },
          body: { organizationId: ORG_B },
        } as unknown as Request,
        res
      );

      expect(res.statusCode).toBe(200);
      expect(res.body.user.tenantId).toBe(ORG_B);
      expect(res.body.user.organizationId).toBe(ORG_B);
      expect(res.body.user.requiresOrganizationSelection).toBe(false);
      expect(res.body.user.effectivePermissions).toEqual(['Department.View', 'Payroll.View']);
      expect(res.cookies.find((c) => c.name === REFRESH_TOKEN_COOKIE_NAME)?.value).toBe('rt-rotated-r1-next');
    });

    it('R1-T2: does NOT preserve Org B if membership was deactivated or org became suspended; falls back safely to organization selection without clearing valid RT', async () => {
      process.env.NODE_ENV = 'production';
      const refreshedJwt = makeSupabaseJwt({
        sub: USER_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_C]: 1 } },
      });
      const memberships = threeMemberships();
      memberships[ORG_B].is_active = false; // Deactivated!
      setupProdRefreshMocks({ orgs: activeOrgs(), memberships, refreshedJwt });

      const res = createMockExpressResponse();
      await authController.refresh(
        {
          headers: { cookie: `${REFRESH_TOKEN_COOKIE_NAME}=rt-current-valid-1234` },
          body: { organizationId: ORG_B },
        } as unknown as Request,
        res
      );

      expect(res.statusCode).toBe(200);
      expect(res.body.user.tenantId).toBe('');
      expect(res.body.user.requiresOrganizationSelection).toBe(true);
      expect(res.body.user.effectivePermissions).toEqual([]);
      expect(res.clearedCookies.length).toBe(0);
      expect(res.cookies.find((c) => c.name === REFRESH_TOKEN_COOKIE_NAME)?.value).toBe('rt-rotated-r1-next');

      // Also test suspended organization with active membership
      const orgsSuspended = activeOrgs();
      orgsSuspended[ORG_B].status = 'Suspended';
      orgsSuspended[ORG_B].is_active = false;
      setupProdRefreshMocks({ orgs: orgsSuspended, memberships: threeMemberships(), refreshedJwt });

      const resSusp = createMockExpressResponse();
      await authController.refresh(
        {
          headers: { cookie: `${REFRESH_TOKEN_COOKIE_NAME}=rt-current-valid-1234` },
          body: { organizationId: ORG_B },
        } as unknown as Request,
        resSusp
      );

      expect(resSusp.statusCode).toBe(200);
      expect(resSusp.body.user.tenantId).toBe('');
      expect(resSusp.body.user.requiresOrganizationSelection).toBe(true);
    });

    it('R1-T3: forged organizationId hint is ignored safely and cold reload (no hint) still requires explicit selection', async () => {
      process.env.NODE_ENV = 'production';
      const refreshedJwt = makeSupabaseJwt({
        sub: USER_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_B]: 4, [ORG_C]: 1 } },
      });
      vi.spyOn(db, 'getUserEffectivePermissions').mockImplementation((tenantId: string) =>
        tenantId === ORG_B ? ['Department.View', 'Payroll.View'] : ['Organization.View']
      );
      setupProdRefreshMocks({ orgs: activeOrgs(), memberships: threeMemberships(), refreshedJwt });

      const resForged = createMockExpressResponse();
      await authController.refresh(
        {
          headers: { cookie: `${REFRESH_TOKEN_COOKIE_NAME}=rt-current-valid-1234` },
          body: { organizationId: ORG_FORGED },
        } as unknown as Request,
        resForged
      );
      expect(resForged.statusCode).toBe(200);
      expect(resForged.body.user.tenantId).toBe('');
      expect(resForged.body.user.requiresOrganizationSelection).toBe(true);

      const resCold = createMockExpressResponse();
      await authController.refresh(
        {
          headers: { cookie: `${REFRESH_TOKEN_COOKIE_NAME}=rt-current-valid-1234` },
          body: {},
        } as unknown as Request,
        resCold
      );
      expect(resCold.statusCode).toBe(200);
      expect(resCold.body.user.tenantId).toBe('');
      expect(resCold.body.user.requiresOrganizationSelection).toBe(true);
    });
  });

  // ============================================================================
  // 2. A4-REV-01 Client Refresh Hint & authFetch 401 Retry Header Recomputation
  // ============================================================================
  describe('A4-REV-01 — Client Refresh Hint & authFetch 401 Retry Recomputation', () => {
    let csrfToken: string;

    beforeEach(() => {
      csrfToken = generateCsrfToken();
      (globalThis as any).document = {
        cookie: `${CSRF_COOKIE_NAME}=${csrfToken}`,
        visibilityState: 'visible',
      };
      (globalThis as any).window = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
        atob: (str: string) => Buffer.from(str, 'base64').toString('binary'),
        location: { pathname: '/organizations', search: '', href: 'http://localhost:5173/organizations' },
      };
    });

    it('R1-T4: authFetch 401 retry recomputes x-organization-id from updated post-refresh context (never reuses stale Org A)', async () => {
      const tokenA = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_A }, 'secret', { expiresIn: 900 });
      const tokenB = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_B }, 'secret', { expiresIn: 900 });

      authSessionManager.setSession(
        tokenA,
        { userId: USER_MULTI, tenantId: ORG_A, organizationId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' },
        { broadcast: false }
      );

      const capturedHeaders: Array<{ url: string; orgHeader: string | null }> = [];
      let deptCalls = 0;

      globalThis.fetch = vi.fn(async (url: any, init: any) => {
        const urlStr = String(url);
        const h = new Headers(init?.headers || {});
        capturedHeaders.push({ url: urlStr, orgHeader: h.get('x-organization-id') });

        if (urlStr.includes('/api/auth/refresh')) {
          // Verify refresh sent active org hint
          expect(JSON.parse(init.body)).toEqual({ organizationId: ORG_A });
          return {
            ok: true,
            status: 200,
            json: async () => ({
              token: tokenB,
              user: { userId: USER_MULTI, tenantId: ORG_B, organizationId: ORG_B, tenantName: 'Beta', tenantCode: 'BETA' },
            }),
          } as any;
        }

        deptCalls += 1;
        if (deptCalls === 1) {
          return { ok: false, status: 401, clone: () => ({ json: async () => ({ error: 'Expired' }) }), json: async () => ({ error: 'Expired' }) } as any;
        }
        return { ok: true, status: 200, json: async () => ({ success: true, items: [] }) } as any;
      }) as any;

      const resp = await authFetch('/api/departments');
      expect(resp.status).toBe(200);
      expect(capturedHeaders).toEqual([
        { url: '/api/departments', orgHeader: ORG_A },
        { url: '/api/auth/refresh', orgHeader: null },
        { url: '/api/departments', orgHeader: ORG_B },
      ]);

      authSessionManager.clearSession();
    });
  });

  // ============================================================================
  // 3. A4-REV-02 Expired / Stale Access Token Recovery inside switchOrganization
  // ============================================================================
  describe('A4-REV-02 — Expired/Stale Token Recovery in AuthSessionManager.switchOrganization()', () => {
    let csrfToken: string;
    let fakeHref: string;

    beforeEach(() => {
      csrfToken = generateCsrfToken();
      fakeHref = 'http://localhost:5173/organizations';
      (globalThis as any).document = {
        cookie: `${CSRF_COOKIE_NAME}=${csrfToken}`,
        visibilityState: 'visible',
      };
      (globalThis as any).window = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
        atob: (str: string) => Buffer.from(str, 'base64').toString('binary'),
        location: {
          pathname: '/organizations',
          search: '',
          get href() { return fakeHref; },
          set href(v: string) { fakeHref = v; },
        },
      };
    });

    function createSerializedLockCoordinator() {
      const coordinator = new RefreshLockCoordinator();
      const lockSpy = vi.spyOn(coordinator, 'withRefreshLock');
      return { coordinator, getAcquisitions: () => lockSpy.mock.calls.length };
    }

    it('R1-T5: expired in-memory access token + valid refresh cookie recovers in-lock (single lock acquisition, honors rotated CSRF) and switches to Org B', async () => {
      const { coordinator, getAcquisitions } = createSerializedLockCoordinator();
      const bus = new CrossTabAuthSync('tab-r1-exp', 'p56a4-r1-exp-chan');
      const manager = new AuthSessionManager({ crossTabSync: bus, lockCoordinator: coordinator, autoInit: false });

      const soonExpiredTokenA = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_A }, 'secret', { expiresIn: 900 });
      const freshTokenA = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_A }, 'secret', { expiresIn: 900 });
      const tokenB = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_B }, 'secret', { expiresIn: 900 });
      const rotatedCsrf = generateCsrfToken();

      manager.setSession(
        soonExpiredTokenA,
        { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA', organizations: [{ id: ORG_A, name: 'Alpha', code: 'ALPHA' }, { id: ORG_B, name: 'Beta', code: 'BETA' }] },
        { broadcast: false }
      );
      // Simulate token expiring right before switchOrganization() is invoked
      vi.spyOn(manager, 'isTokenExpired').mockReturnValueOnce(true);

      const callLog: Array<{ url: string; csrf: string | null; auth: string | null }> = [];
      globalThis.fetch = vi.fn(async (url: any, init: any) => {
        const urlStr = String(url);
        callLog.push({
          url: urlStr,
          csrf: init?.headers?.['X-CSRF-Token'] ?? null,
          auth: init?.headers?.Authorization ?? null,
        });

        if (urlStr.includes('/api/auth/refresh')) {
          // Simulate browser updating paypulse_csrf cookie from Set-Cookie
          (globalThis as any).document.cookie = `${CSRF_COOKIE_NAME}=${rotatedCsrf}`;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              token: freshTokenA,
              user: { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' },
            }),
          } as any;
        }

        if (urlStr.includes('/api/auth/switch-organization')) {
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
        }
        throw new Error(`Unexpected URL: ${urlStr}`);
      }) as any;

      const result = await manager.switchOrganization(ORG_B);
      expect(result.organization.id).toBe(ORG_B);
      expect(manager.getActiveOrganizationId()).toBe(ORG_B);
      expect(manager.getAccessToken()).toBe(tokenB);
      // Must acquire shared Web Lock ONLY ONCE (zero recursive lock acquisition / zero deadlock)
      expect(getAcquisitions()).toBe(1);
      expect(callLog).toEqual([
        { url: '/api/auth/refresh', csrf: csrfToken, auth: null },
        { url: '/api/auth/switch-organization', csrf: rotatedCsrf, auth: `Bearer ${freshTokenA}` },
      ]);

      manager.destroy();
      bus.destroy();
    });

    it('R1-T6: 401 AUTH_VERSION_STALE on switch performs single bounded in-lock refresh-and-retry and succeeds', async () => {
      const { coordinator, getAcquisitions } = createSerializedLockCoordinator();
      const bus = new CrossTabAuthSync('tab-r1-stale', 'p56a4-r1-stale-chan');
      const manager = new AuthSessionManager({ crossTabSync: bus, lockCoordinator: coordinator, autoInit: false });

      const staleToken = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_A }, 'secret', { expiresIn: 900 });
      const freshToken = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_A }, 'secret', { expiresIn: 900 });
      const tokenB = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_B }, 'secret', { expiresIn: 900 });

      manager.setSession(staleToken, { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' }, { broadcast: false });

      let switchAttempts = 0;
      globalThis.fetch = vi.fn(async (url: any) => {
        if (String(url).includes('/api/auth/refresh')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ token: freshToken, user: { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' } }),
          } as any;
        }
        switchAttempts += 1;
        if (switchAttempts === 1) {
          return { ok: false, status: 401, json: async () => ({ error: 'Stale auth_version', code: 'AUTH_VERSION_STALE' }) } as any;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            token: tokenB,
            organization: { id: ORG_B, name: 'Beta', code: 'BETA', status: 'Active', isActive: true },
            user: { userId: USER_MULTI, tenantId: ORG_B, tenantName: 'Beta', tenantCode: 'BETA', isOrganizationOwner: false, isTenantAdmin: false, effectivePermissions: [] },
          }),
        } as any;
      }) as any;

      const result = await manager.switchOrganization(ORG_B);
      expect(result.organization.id).toBe(ORG_B);
      expect(switchAttempts).toBe(2);
      expect(getAcquisitions()).toBe(1);

      manager.destroy();
      bus.destroy();
    });

    it('R1-T7: 403 CSRF/membership denial and 503 provider outage never trigger refresh-retry bypass or false logout', async () => {
      const bus = new CrossTabAuthSync('tab-r1-noretry', 'p56a4-r1-noretry-chan');
      const manager = new AuthSessionManager({ crossTabSync: bus, lockCoordinator: new RefreshLockCoordinator(), autoInit: false });

      const validToken = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_A }, 'secret', { expiresIn: 900 });
      manager.setSession(validToken, { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' }, { broadcast: false });

      const fetchSpy = vi.fn(async () => ({
        ok: false,
        status: 403,
        json: async () => ({ error: 'Forbidden', code: 'CSRF_VALIDATION_FAILED' }),
      })) as any;
      globalThis.fetch = fetchSpy;

      await expect(manager.switchOrganization(ORG_B)).rejects.toMatchObject({
        status: 403,
        code: 'CSRF_VALIDATION_FAILED',
      });
      // Must NOT have called /api/auth/refresh on 403 CSRF
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(manager.getActiveOrganizationId()).toBe(ORG_A);
      expect(manager.getAuthState()).toBe('authenticated');

      // Expired token + 503 provider outage -> preserves Org A without forcing logout
      const expiredToken = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_A }, 'secret', { expiresIn: -60 });
      manager.setSession(expiredToken, { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' }, { broadcast: false });
      globalThis.fetch = vi.fn(async () => ({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Auth service unavailable', code: 'AUTH_SERVICE_UNAVAILABLE' }),
      })) as any;

      await expect(manager.switchOrganization(ORG_B)).rejects.toMatchObject({
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
      expect(manager.getActiveOrganizationId()).toBe(ORG_A);
      expect(manager.getAccessToken()).toBe(expiredToken);

      manager.destroy();
      bus.destroy();
    });

    it('R1-T8: logout overlapping expired-token switch recovery wins and never restores authentication', async () => {
      const { coordinator } = createSerializedLockCoordinator();
      const bus = new CrossTabAuthSync('tab-r1-logout', 'p56a4-r1-logout-chan');
      const manager = new AuthSessionManager({ crossTabSync: bus, lockCoordinator: coordinator, autoInit: false });

      const expiredToken = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_A }, 'secret', { expiresIn: -60 });
      const freshToken = jwt.sign({ sub: USER_MULTI, tenant_id: ORG_A }, 'secret', { expiresIn: 900 });
      manager.setSession(expiredToken, { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' }, { broadcast: false });

      let resolveRefresh!: (v: any) => void;
      globalThis.fetch = vi.fn((url: any) => {
        if (String(url).includes('/api/auth/refresh')) {
          return new Promise((r) => { resolveRefresh = r; });
        }
        if (String(url).includes('/api/auth/logout')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ localSessionCleared: true, applicationLogout: { cleared: true, cookiesCleared: true }, upstreamRevocation: { attempted: true, confirmed: true, scope: 'local', status: 'revoked' } }),
          } as any);
        }
        throw new Error(`Should not call ${url} after logout!`);
      }) as any;

      const switchPromise = manager.switchOrganization(ORG_B).catch((e) => e);
      await new Promise((r) => setTimeout(r, 10));

      const logoutPromise = manager.logout({ intentional: true });
      resolveRefresh({
        ok: true,
        status: 200,
        json: async () => ({ token: freshToken, user: { userId: USER_MULTI, tenantId: ORG_A, tenantName: 'Alpha', tenantCode: 'ALPHA' } }),
      });

      const [switchErr, logoutRes] = await Promise.all([switchPromise, logoutPromise]);
      expect(switchErr).toBeInstanceOf(Error);
      expect((switchErr as any).code).toBe('STALE_SWITCH_DISCARDED');
      expect(logoutRes.backendCookieCleared).toBe(true);
      expect(manager.getAccessToken()).toBeNull();
      expect(manager.getAuthState()).toBe('unauthenticated');

      manager.destroy();
      bus.destroy();
    });
  });
});
