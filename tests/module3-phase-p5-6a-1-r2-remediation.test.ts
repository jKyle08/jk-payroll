// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P5.6A.1-R2: FOCUSED SECURITY REMEDIATION SUITE
// File: tests/module3-phase-p5-6a-1-r2-remediation.test.ts
// ==============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import type { Request } from 'express';
import { createApp } from '../src/server/app.js';
import { ENV, validateEnv, validateProductionAllowedOrigins } from '../src/server/config/env.js';
import { db } from '../src/server/db/repository.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import { authService, classifySupabaseAuthFailure } from '../src/features/auth/auth.service.js';
import {
  CSRF_COOKIE_NAME,
  generateCsrfToken,
  isRequestOriginAllowed,
  REFRESH_TOKEN_COOKIE_NAME,
} from '../src/server/middleware/csrf.middleware.js';
import { AuthSessionManager, authSessionManager } from '../src/client/core/auth/AuthSessionManager.js';
import { authFetch } from '../src/client/lib/auth-session.js';

function findSetCookie(setCookies: string[] | undefined, name: string): string | undefined {
  return (setCookies || []).find((c) => c.startsWith(`${name}=`));
}

function extractCookieValue(setCookie: string | undefined, name: string): string | undefined {
  if (!setCookie) return undefined;
  const prefix = `${name}=`;
  if (!setCookie.startsWith(prefix)) return undefined;
  const semi = setCookie.indexOf(';');
  return semi === -1 ? setCookie.slice(prefix.length) : setCookie.slice(prefix.length, semi);
}

describe('Module 3, Phase P5.6A.1-R2 — Focused Authentication Security Remediation', () => {
  const app = createApp();
  let testOrgId: string;
  let testUserId: string;
  let originalNodeEnv: string | undefined;
  let originalEnvNodeEnv: typeof ENV.NODE_ENV;
  let originalAllowedOriginsEnv: string | undefined;
  let originalEnvAllowedOrigins: string[];

  beforeEach(() => {
    originalNodeEnv = process.env.NODE_ENV;
    originalEnvNodeEnv = ENV.NODE_ENV;
    originalAllowedOriginsEnv = process.env.ALLOWED_ORIGINS;
    originalEnvAllowedOrigins = [...ENV.ALLOWED_ORIGINS];

    const org = db.createTenant({
      name: 'P56A1-R2 Corp',
      code: `R2-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      isActive: true,
      status: 'Active',
    });
    testOrgId = org.id;

    const profile = db.createProfile({
      id: `user-r2-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tenantId: testOrgId,
      departmentId: null,
      fullName: 'R2 Test Member',
      email: 'member@r2.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
    });
    testUserId = profile.id;

    db.createOrganizationMember({
      organizationId: testOrgId,
      userId: testUserId,
      isOwner: false,
      isActive: true,
      authVersion: 1,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env.NODE_ENV = originalNodeEnv;
    (ENV as any).NODE_ENV = originalEnvNodeEnv;
    if (originalAllowedOriginsEnv === undefined) {
      delete process.env.ALLOWED_ORIGINS;
    } else {
      process.env.ALLOWED_ORIGINS = originalAllowedOriginsEnv;
    }
    (ENV as any).ALLOWED_ORIGINS = originalEnvAllowedOrigins;
  });

  // ===========================================================================
  // R2-01 (R1-REV-01): Refresh Rotation Credential Preservation
  // ===========================================================================
  describe('R2-01 — Refresh rotation credential preservation on post-rotation failure', () => {
    it('R2-01-T1: successful rotation + successful session resolution delivers RT_2 via Set-Cookie with zero JSON leakage', async () => {
      const csrf = generateCsrfToken();
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId, email: 'member@r2.test' },
              session: { access_token: 'at-success-2', refresh_token: 'rt-rotated-success-2' },
            },
            error: null,
          }),
        },
      } as any);

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=rt-initial-1; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.token).toBe('at-success-2');
      expect(res.body.refreshToken).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('rt-rotated-success-2');

      const setCookies = res.headers['set-cookie'] as unknown as string[];
      const rtCookie = findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME);
      expect(extractCookieValue(rtCookie, REFRESH_TOKEN_COOKIE_NAME)).toBe('rt-rotated-success-2');
      expect(rtCookie).toContain('HttpOnly');
      expect(rtCookie).toContain('Path=/api/auth');
      expect(rtCookie).toContain('SameSite=Lax');
      expect(rtCookie).not.toContain('Domain=');
    });

    it('R2-01-T2: successful rotation followed by PostgreSQL/network failure delivers RT_2 via Set-Cookie while returning 503 with no session', async () => {
      const csrf = generateCsrfToken();
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId, email: 'member@r2.test' },
              session: { access_token: 'at-rotated-pg-fail', refresh_token: 'rt-rotated-pg-fail-secret' },
            },
            error: null,
          }),
        },
      } as any);
      vi.spyOn(authService, 'resolveUserSession').mockRejectedValue(new Error('connect ETIMEDOUT postgres:5432'));

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=rt-consumed-1; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(503);
      expect(res.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
      expect(res.body.token).toBeUndefined();
      expect(res.body.user).toBeUndefined();
      expect(res.body.refreshToken).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('rt-rotated-pg-fail-secret');
      expect(JSON.stringify(res.body)).not.toContain('ETIMEDOUT');

      // Replacement RT_2 MUST reach the browser via HttpOnly Set-Cookie
      const setCookies = res.headers['set-cookie'] as unknown as string[];
      const rtCookie = findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME);
      const csrfCookie = findSetCookie(setCookies, CSRF_COOKIE_NAME);
      expect(extractCookieValue(rtCookie, REFRESH_TOKEN_COOKIE_NAME)).toBe('rt-rotated-pg-fail-secret');
      expect(rtCookie).toContain('HttpOnly');
      expect(rtCookie).toContain('Path=/api/auth');
      expect(rtCookie).toContain('SameSite=Lax');
      expect(rtCookie).not.toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
      expect(csrfCookie).toBeDefined();

      // Verify zero refresh-token leakage in logs
      const allLogs = [...consoleErrorSpy.mock.calls, ...consoleLogSpy.mock.calls].flat().join(' ');
      expect(allLogs).not.toContain('rt-rotated-pg-fail-secret');
    });

    it('R2-01-T3: successful rotation followed by unexpected internal error delivers RT_2 via Set-Cookie while returning 500 with no session (and Secure in prod)', async () => {
      process.env.NODE_ENV = 'production';
      (ENV as any).NODE_ENV = 'production';
      process.env.ALLOWED_ORIGINS = 'https://app.example.com';
      (ENV as any).ALLOWED_ORIGINS = ['https://app.example.com'];
      const prodApp = createApp();
      const csrf = generateCsrfToken();

      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId, email: 'member@r2.test' },
              session: { access_token: 'at-rotated-500', refresh_token: 'rt-rotated-500-secret' },
            },
            error: null,
          }),
        },
      } as any);
      vi.spyOn(authService, 'resolveUserSession').mockRejectedValue(new TypeError('Unexpected null dereference'));

      const res = await request(prodApp)
        .post('/api/auth/refresh')
        .set('Origin', 'https://app.example.com')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=rt-consumed-prod-1; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(500);
      expect(res.body.code).toBe('INTERNAL_AUTH_ERROR');
      expect(res.body.token).toBeUndefined();
      expect(res.body.user).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('rt-rotated-500-secret');

      const setCookies = res.headers['set-cookie'] as unknown as string[];
      const rtCookie = findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME);
      expect(extractCookieValue(rtCookie, REFRESH_TOKEN_COOKIE_NAME)).toBe('rt-rotated-500-secret');
      expect(rtCookie).toContain('HttpOnly');
      expect(rtCookie).toContain('Secure');
      expect(rtCookie).toContain('Path=/api/auth');
      expect(rtCookie).toContain('SameSite=Lax');
      expect(rtCookie).not.toContain('Domain=');
    });

    it('R2-01-T4: failure before Supabase rotates token preserves original cookie without emitting Set-Cookie', async () => {
      const csrf = generateCsrfToken();
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.1:443')),
        },
      } as any);

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=rt-original-intact; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(503);
      expect(res.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
      expect(findSetCookie(res.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();
    });

    it('R2-01-T5: missing replacement refresh_token in upstream 200 response returns 503 and never overwrites cookie with empty value', async () => {
      const csrf = generateCsrfToken();
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId },
              session: { access_token: 'at-only', refresh_token: '' },
            },
            error: null,
          }),
        },
      } as any);

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=rt-original-intact; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(503);
      expect(res.body.token).toBeUndefined();
      expect(findSetCookie(res.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();
    });
  });

  // ===========================================================================
  // R2-02 (R1-REV-02): Table-Driven Supabase Authentication Failure Classification
  // ===========================================================================
  describe('R2-02 — Precise Supabase authentication failure classification', () => {
    const refreshCases: Array<{
      label: string;
      err: any;
      thrown: boolean;
      expectedStatus: 401 | 503 | 500;
      expectedClearCookie: boolean;
      frontendExpectation: 'invalid_session' | 'temporarily_unavailable';
    }> = [
      {
        label: 'confirmed refresh_token_already_used (400)',
        err: { name: 'AuthApiError', status: 400, code: 'refresh_token_already_used', message: 'Invalid Refresh Token: Already Used' },
        thrown: false,
        expectedStatus: 401,
        expectedClearCookie: true,
        frontendExpectation: 'invalid_session',
      },
      {
        label: 'confirmed refresh_token_not_found (400)',
        err: { name: 'AuthApiError', status: 400, code: 'refresh_token_not_found', message: 'Refresh Token Not Found' },
        thrown: false,
        expectedStatus: 401,
        expectedClearCookie: true,
        frontendExpectation: 'invalid_session',
      },
      {
        label: 'confirmed invalid_grant (400)',
        err: { name: 'AuthApiError', status: 400, code: 'invalid_grant', message: 'Invalid grant' },
        thrown: false,
        expectedStatus: 401,
        expectedClearCookie: true,
        frontendExpectation: 'invalid_session',
      },
      {
        label: 'generic 400 Bad Request without recognized auth code',
        err: { name: 'AuthApiError', status: 400, message: 'Bad Request' },
        thrown: false,
        expectedStatus: 503,
        expectedClearCookie: false,
        frontendExpectation: 'temporarily_unavailable',
      },
      {
        label: '401 with unknown error code',
        err: { name: 'AuthApiError', status: 401, code: 'unknown_upstream_code', message: 'Unauthorized gateway' },
        thrown: false,
        expectedStatus: 503,
        expectedClearCookie: false,
        frontendExpectation: 'temporarily_unavailable',
      },
      {
        label: '403 upstream / hook / config failure',
        err: { name: 'AuthApiError', status: 403, code: 'hook_timeout', message: 'Custom access token hook failed' },
        thrown: false,
        expectedStatus: 503,
        expectedClearCookie: false,
        frontendExpectation: 'temporarily_unavailable',
      },
      {
        label: '404 upstream routing misconfiguration',
        err: { name: 'AuthApiError', status: 404, message: 'Not Found' },
        thrown: false,
        expectedStatus: 503,
        expectedClearCookie: false,
        frontendExpectation: 'temporarily_unavailable',
      },
      {
        label: '408 Request Timeout',
        err: { name: 'AuthApiError', status: 408, message: 'Request Timeout' },
        thrown: false,
        expectedStatus: 503,
        expectedClearCookie: false,
        frontendExpectation: 'temporarily_unavailable',
      },
      {
        label: '429 Too Many Requests',
        err: { name: 'AuthApiError', status: 429, code: 'over_request_rate_limit', message: 'Rate limit exceeded' },
        thrown: false,
        expectedStatus: 503,
        expectedClearCookie: false,
        frontendExpectation: 'temporarily_unavailable',
      },
      {
        label: '502 Bad Gateway',
        err: { name: 'AuthApiError', status: 502, message: 'Bad Gateway' },
        thrown: false,
        expectedStatus: 503,
        expectedClearCookie: false,
        frontendExpectation: 'temporarily_unavailable',
      },
      {
        label: 'network failure (ETIMEDOUT)',
        err: new Error('connect ETIMEDOUT supabase.co:443'),
        thrown: true,
        expectedStatus: 503,
        expectedClearCookie: false,
        frontendExpectation: 'temporarily_unavailable',
      },
      {
        label: 'unknown thrown internal error',
        err: new TypeError('Unexpected parser bug'),
        thrown: true,
        expectedStatus: 500,
        expectedClearCookie: false,
        frontendExpectation: 'temporarily_unavailable',
      },
    ];

    for (const tc of refreshCases) {
      it(`R2-02-T (${tc.label}): maps to HTTP ${tc.expectedStatus}, clearCookie=${tc.expectedClearCookie}, frontend=${tc.frontendExpectation}`, async () => {
        const classified = classifySupabaseAuthFailure(tc.err, 'refresh', tc.thrown);
        expect(classified.statusCode).toBe(tc.expectedStatus);
        expect(classified.clearRefreshCookie).toBe(tc.expectedClearCookie);
        expect(classified.statusCode === 401 ? 'invalid_session' : 'temporarily_unavailable').toBe(
          tc.frontendExpectation
        );

        // End-to-end verification through /api/auth/refresh
        const csrf = generateCsrfToken();
        vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
          auth: {
            refreshSession: tc.thrown
              ? vi.fn().mockRejectedValue(tc.err)
              : vi.fn().mockResolvedValue({ data: { user: null, session: null }, error: tc.err }),
          },
        } as any);

        const res = await request(app)
          .post('/api/auth/refresh')
          .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-123456; ${CSRF_COOKIE_NAME}=${csrf}`)
          .set('X-CSRF-Token', csrf)
          .send({});

        expect(res.status).toBe(tc.expectedStatus);
        const rtSetCookie = findSetCookie(res.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME);
        if (tc.expectedClearCookie) {
          expect(rtSetCookie).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
        } else {
          expect(rtSetCookie).toBeUndefined();
        }
      });
    }
  });

  // ===========================================================================
  // R2-03 (R1-REV-03) & R2-04 (R1-REV-04): Frontend Logout & Recoverable Refresh
  // ===========================================================================
  describe('R2-03 & R2-04 — Frontend logout integration and recoverable refresh handling', () => {
    const makeMockStorage = () => {
      const store = new Map<string, string>();
      return {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
      };
    };

    let originalWindow: any;
    let originalDocument: any;
    let originalLocalStorage: any;
    let originalSessionStorage: any;
    let originalFetch: any;

    beforeEach(() => {
      originalWindow = (globalThis as any).window;
      originalDocument = (globalThis as any).document;
      originalLocalStorage = (globalThis as any).localStorage;
      originalSessionStorage = (globalThis as any).sessionStorage;
      originalFetch = globalThis.fetch;

      const ls = makeMockStorage();
      const ss = makeMockStorage();
      (globalThis as any).localStorage = ls;
      (globalThis as any).sessionStorage = ss;
      (globalThis as any).window = {
        location: { pathname: '/dashboard', search: '', href: '/dashboard' },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
        atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
      };
      (globalThis as any).document = {
        cookie: '',
        visibilityState: 'visible',
      };
    });

    afterEach(() => {
      (globalThis as any).window = originalWindow;
      (globalThis as any).document = originalDocument;
      (globalThis as any).localStorage = originalLocalStorage;
      (globalThis as any).sessionStorage = originalSessionStorage;
      globalThis.fetch = originalFetch;
    });

    it('R2-03-T1: AuthSessionManager.logout() calls POST /api/auth/logout with CSRF header & credentials, deduplicates concurrent calls, and clears local state', async () => {
      const csrf = generateCsrfToken();
      (globalThis as any).document.cookie = `paypulse_csrf=${csrf}`;
      localStorage.setItem('token', 'active-access-token');
      localStorage.setItem('currentUser', JSON.stringify({ userId: 'u1', email: 'a@b.com' }));

      const fetchSpy = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          localSessionCleared: true,
          upstreamSessionRevoked: false,
          revocationStatus: 'deferred_to_p5_6a_3',
          message: 'Local session cookies cleared. Upstream Supabase session revocation is not yet implemented (deferred to P5.6A.3).',
        }),
      });
      globalThis.fetch = fetchSpy as any;

      const mgr = new AuthSessionManager();
      const [res1, res2] = await Promise.all([mgr.logout(), mgr.logout()]);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/auth/logout',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          headers: expect.objectContaining({ 'X-CSRF-Token': csrf }),
        })
      );
      expect(res1.localSessionCleared).toBe(true);
      expect(res1.backendCookieCleared).toBe(true);
      expect(res1.upstreamSessionRevoked).toBe(false);
      expect(res1.revocationStatus).toBe('deferred_to_p5_6a_3');
      expect(res2).toEqual(res1);
      expect(localStorage.getItem('token')).toBeNull();
      expect(localStorage.getItem('currentUser')).toBeNull();
      expect(mgr.getAuthState()).toBe('unauthenticated');
      mgr.destroy();
    });

    it('R2-03-T2: AuthSessionManager.logout() handles network failure honestly without falsely claiming backend cookie was cleared', async () => {
      const csrf = generateCsrfToken();
      (globalThis as any).document.cookie = `paypulse_csrf=${csrf}`;
      localStorage.setItem('token', 'active-access-token');
      localStorage.setItem('currentUser', JSON.stringify({ userId: 'u1' }));

      globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as any;

      const mgr = new AuthSessionManager();
      const result = await mgr.logout();

      expect(result.localSessionCleared).toBe(true);
      expect(result.backendCookieCleared).toBe(false);
      expect(result.upstreamSessionRevoked).toBe(false);
      expect(result.networkError).toBe(true);
      expect(localStorage.getItem('token')).toBeNull();
      expect(localStorage.getItem('currentUser')).toBeNull();
      mgr.destroy();
    });

    it('R2-04-T1: recoverable refresh failures (408, 429, 500, 503, network) preserve in-memory state without forcing logout, and recover cleanly on subsequent 200', async () => {
      const csrf = generateCsrfToken();
      (globalThis as any).document.cookie = `paypulse_csrf=${csrf}`;

      const mgr = new AuthSessionManager();
      mgr.setSession('existing-token', { userId: 'u1' });
      const expireSpy = vi.spyOn(mgr, 'handleSessionExpired');

      for (const status of [408, 429, 500, 503]) {
        globalThis.fetch = vi.fn().mockResolvedValue({
          ok: false,
          status,
          json: async () => ({ error: 'Temporarily unavailable', code: 'AUTH_SERVICE_UNAVAILABLE' }),
        }) as any;

        const outcome = await mgr.refreshSessionDetailed({ forceRefresh: true });
        expect(outcome.status).toBe('temporarily_unavailable');
        expect(mgr.getAuthState()).toBe('temporarily_unavailable');
        expect(expireSpy).not.toHaveBeenCalled();
        expect(mgr.getAccessToken()).toBe('existing-token');
        expect(localStorage.getItem('token')).toBeNull();
      }

      // Network failure
      globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('NetworkError')) as any;
      const netOutcome = await mgr.refreshSessionDetailed({ forceRefresh: true });
      expect(netOutcome.status).toBe('temporarily_unavailable');
      expect(expireSpy).not.toHaveBeenCalled();
      expect(mgr.getAccessToken()).toBe('existing-token');
      expect(localStorage.getItem('token')).toBeNull();

      // Subsequent recovery -> 200
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ token: 'recovered-access-token', user: { userId: 'u1' } }),
      }) as any;
      const recovered = await mgr.refreshSessionDetailed({ forceRefresh: true });
      expect(recovered.status).toBe('refreshed');
      expect(mgr.getAuthState()).toBe('authenticated');
      expect(mgr.getAccessToken()).toBe('recovered-access-token');
      expect(localStorage.getItem('token')).toBeNull();
      expect(localStorage.getItem('refreshToken')).toBeNull();
      mgr.destroy();
    });

    it('R2-04-T2: confirmed 401 refresh returns invalid_session; authFetch fails safely on 503 without logout and logs out only on 401', async () => {
      const csrf = generateCsrfToken();
      (globalThis as any).document.cookie = `paypulse_csrf=${csrf}`;

      // Non-expired dummy JWT (exp far in future)
      const futureExp = Math.floor(Date.now() / 1000) + 3600;
      const dummyJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: 'u1', exp: futureExp })).toString('base64url')}.sig`;
      authSessionManager.setSession(dummyJwt, { userId: 'u1' });

      const expireSpy = vi.spyOn(authSessionManager, 'handleSessionExpired').mockImplementation(() => {});

      // Case A: API returns 401, refresh returns 503 -> authFetch rejects with recoverable error, NO logout
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 401, clone: () => ({ json: async () => ({}) }) })
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          json: async () => ({ error: 'Service unavailable', code: 'AUTH_SERVICE_UNAVAILABLE' }),
        }) as any;

      await expect(authFetch('/api/departments')).rejects.toMatchObject({
        code: 'AUTH_SERVICE_UNAVAILABLE',
        status: 503,
        recoverable: true,
      });
      expect(expireSpy).not.toHaveBeenCalled();
      expect(authSessionManager.getAccessToken()).toBe(dummyJwt);
      expect(localStorage.getItem('token')).toBeNull();

      // Case B: API returns 401, refresh returns 401 -> authFetch triggers handleSessionExpired
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 401, clone: () => ({ json: async () => ({}) }) })
        .mockResolvedValueOnce({
          ok: false,
          status: 401,
          json: async () => ({ error: 'Session expired', code: 'REFRESH_FAILED' }),
        }) as any;

      await expect(authFetch('/api/departments')).rejects.toThrow();
      expect(expireSpy).toHaveBeenCalledTimes(1);
      authSessionManager.clearSession();
    });
  });

  // ===========================================================================
  // R2-05 (R1-REV-05): Production ALLOWED_ORIGINS Fail-Fast Validation
  // ===========================================================================
  describe('R2-05 — Production ALLOWED_ORIGINS fail-fast startup validation', () => {
    const baseProdEnv = {
      NODE_ENV: 'production',
      SUPABASE_URL: 'https://fsnfqnbixitmmjmeogml.supabase.co',
      SUPABASE_ANON_KEY: 'sb_publishable_abcdefghijklmnopqrstuvwxyz1234',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abcdefghijklmnopqrstuvwxyz1234',
      ALLOW_LOCAL_JWT: 'false',
      STATUTORY_ENCRYPTION_KEY: 'synthetic-r2-05-statutory-encryption-key-32-chars',
    };

    const invalidOriginCases: Array<{ label: string; value: string | undefined }> = [
      { label: 'missing (undefined)', value: undefined },
      { label: 'empty string', value: '' },
      { label: 'whitespace only', value: '   ' },
      { label: 'malformed URL', value: 'not-a-valid-origin' },
      { label: 'insecure HTTP origin', value: 'http://app.example.com' },
      { label: 'origin with path', value: 'https://app.example.com/api' },
      { label: 'origin with trailing slash', value: 'https://app.example.com/' },
      { label: 'origin with query string', value: 'https://app.example.com?foo=bar' },
      { label: 'origin with fragment', value: 'https://app.example.com#section' },
      { label: 'origin with credentials', value: 'https://user:pass@app.example.com' },
      { label: 'mixed valid HTTPS + invalid HTTP', value: 'https://app.example.com,http://insecure.example.com' },
    ];

    for (const tc of invalidOriginCases) {
      it(`R2-05-T (${tc.label}): rejects invalid production ALLOWED_ORIGINS at validateEnv() and createApp() startup`, () => {
        expect(() =>
          validateEnv({
            ...baseProdEnv,
            ...(tc.value !== undefined ? { ALLOWED_ORIGINS: tc.value } : {}),
          })
        ).toThrow(/Production Configuration Error: ALLOWED_ORIGINS/i);

        process.env.NODE_ENV = 'production';
        (ENV as any).NODE_ENV = 'production';
        if (tc.value === undefined) {
          delete process.env.ALLOWED_ORIGINS;
          (ENV as any).ALLOWED_ORIGINS = [];
        } else {
          process.env.ALLOWED_ORIGINS = tc.value;
        }
        expect(() => createApp()).toThrow(/Production Configuration Error: ALLOWED_ORIGINS/i);
      });
    }

    it('R2-05-T (valid single & multiple HTTPS origins): accepts and normalizes valid canonical HTTPS origins', () => {
      expect(validateProductionAllowedOrigins('https://App.Example.com')).toEqual(['https://app.example.com']);
      const cfg = validateEnv({
        ...baseProdEnv,
        ALLOWED_ORIGINS: 'https://app.example.com, https://admin.example.com:8443',
      });
      expect(cfg.ALLOWED_ORIGINS).toEqual(['https://app.example.com', 'https://admin.example.com:8443']);
    });
  });

  // ===========================================================================
  // R2-06 (R1-REV-06): Whitespace-Only Origin Rejection (No Referer Fallback)
  // ===========================================================================
  describe('R2-06 — Strict Origin precedence (reject whitespace-only Origin without Referer fallback)', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'production';
      (ENV as any).NODE_ENV = 'production';
      process.env.ALLOWED_ORIGINS = 'https://app.example.com';
      (ENV as any).ALLOWED_ORIGINS = ['https://app.example.com'];
    });

    it('R2-06-T1: allows absent Origin with valid Referer fallback', () => {
      const req = { headers: { referer: 'https://app.example.com/login' } } as unknown as Request;
      expect(isRequestOriginAllowed(req, { requirePresentHeader: true })).toEqual({ allowed: true });
    });

    it('R2-06-T2: allows valid Origin', () => {
      const req = { headers: { origin: 'https://app.example.com' } } as unknown as Request;
      expect(isRequestOriginAllowed(req, { requirePresentHeader: true })).toEqual({ allowed: true });
    });

    it('R2-06-T3: rejects whitespace-only or empty Origin even when valid Referer is present', () => {
      const wsReq = {
        headers: { origin: '   ', referer: 'https://app.example.com/login' },
      } as unknown as Request;
      expect(isRequestOriginAllowed(wsReq, { requirePresentHeader: true })).toEqual({
        allowed: false,
        reason: 'malformed_origin',
      });

      const emptyReq = {
        headers: { origin: '', referer: 'https://app.example.com/login' },
      } as unknown as Request;
      expect(isRequestOriginAllowed(emptyReq, { requirePresentHeader: true })).toEqual({
        allowed: false,
        reason: 'malformed_origin',
      });
    });

    it('R2-06-T4: rejects malformed Origin even when valid Referer is present', () => {
      const req = {
        headers: { origin: 'not-a-url', referer: 'https://app.example.com/login' },
      } as unknown as Request;
      expect(isRequestOriginAllowed(req, { requirePresentHeader: true })).toEqual({
        allowed: false,
        reason: 'malformed_origin',
      });
    });
  });
});
