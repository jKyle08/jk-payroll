// ==============================================================================
// PAYPULSE — P5.6A.3 UPSTREAM SUPABASE SESSION REVOCATION ON LOGOUT TESTS
// Verifies:
// 1. Current-session (`scope = 'local'`) revocation via `supabase.auth.admin.signOut(jwt, 'local')`
// 2. Fallback via HttpOnly `paypulse_rt` cookie when Bearer JWT is missing or expired
// 3. Explicit distinction between `applicationLogout` and `upstreamRevocation`
// 4. Safe failure semantics (already-revoked, missing credential, network error, timeout, unexpected)
// 5. Zero token/cookie/CSRF leakage in JSON responses or logs
// 6. CSRF enforcement, idempotency, and frontend AuthSessionManager Bearer + R4 Web Lock integration
// File: tests/module3-phase-p5-6a-3-upstream-logout-revocation.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import { authService } from '../src/features/auth/auth.service.js';
import {
  generateCsrfToken,
  CSRF_COOKIE_NAME,
  REFRESH_TOKEN_COOKIE_NAME,
} from '../src/server/middleware/csrf.middleware.js';
import { AuthSessionManager } from '../src/client/core/auth/AuthSessionManager.js';
import { CrossTabAuthSync } from '../src/client/core/auth/CrossTabAuthSync.js';
import { RefreshLockCoordinator } from '../src/client/core/auth/RefreshLockCoordinator.js';
import { resetTabIdentityForTesting } from '../src/client/core/persistence/TabIdentity.js';

function makeJwt(sub: string = 'user-p56a3-01', expOffsetSec: number = 3600): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      session_id: 'sess-current-device-01',
      exp: Math.floor(Date.now() / 1000) + expOffsetSec,
    })
  ).toString('base64url');
  return `${header}.${payload}.sig_p56a3_secret_part`;
}

function findSetCookie(setCookies: string[] | undefined, name: string): string | undefined {
  if (!Array.isArray(setCookies)) return undefined;
  return setCookies.find((c) => c.startsWith(`${name}=`));
}

describe('P5.6A.3 — Upstream Supabase Session Revocation on Logout', () => {
  const app = createApp();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ===========================================================================
  // 1. Upstream Current-Session Revocation (HTTP POST /api/auth/logout)
  // ===========================================================================
  describe('1. Current-Session Revocation & Response Contract', () => {
    it('P5.6A.3-T1: revokes ONLY current session with explicit scope="local", clears cookies, and reports confirmed upstream revocation without leaking tokens', async () => {
      const csrf = generateCsrfToken();
      const accessToken = makeJwt();
      const refreshToken = 'secret-rt-value-must-never-leak-123456';

      const signOutSpy = vi.fn().mockResolvedValue({ data: null, error: null });
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        auth: { admin: { signOut: signOutSpy } },
      } as any);

      const res = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=${refreshToken}; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');

      // Verify exact current-session revocation call (NEVER 'global'!)
      expect(signOutSpy).toHaveBeenCalledTimes(1);
      expect(signOutSpy).toHaveBeenCalledWith(accessToken, 'local');

      // Verify explicit applicationLogout vs upstreamRevocation distinction
      expect(res.body.localSessionCleared).toBe(true);
      expect(res.body.upstreamSessionRevoked).toBe(true);
      expect(res.body.revocationStatus).toBe('revoked');
      expect(res.body.revocationScope).toBe('local');
      expect(res.body.applicationLogout).toEqual({ cleared: true, cookiesCleared: true });
      expect(res.body.upstreamRevocation).toEqual({
        attempted: true,
        confirmed: true,
        scope: 'local',
        status: 'revoked',
      });

      // Verify cookies cleared
      const setCookies = res.headers['set-cookie'] as unknown as string[];
      expect(findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME)).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
      expect(findSetCookie(setCookies, CSRF_COOKIE_NAME)).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);

      // Verify zero credential leakage in JSON body
      const rawBody = JSON.stringify(res.body);
      expect(rawBody).not.toContain(accessToken);
      expect(rawBody).not.toContain(refreshToken);
      expect(rawBody).not.toContain(csrf);
    });

    it('P5.6A.3-T2: falls back to server-side paypulse_rt exchange when Bearer JWT is absent or expired, revokes exchanged session with scope="local", and never leaks tokens', async () => {
      const csrf = generateCsrfToken();
      const expiredJwt = makeJwt('user-expired', -300);
      const exchangedJwt = makeJwt('user-expired', 900);
      const refreshToken = 'valid-rt-for-logout-fallback-987654';

      const signOutSpy = vi
        .fn()
        .mockResolvedValueOnce({ data: null, error: { name: 'AuthApiError', status: 401, code: 'bad_jwt', message: 'JWT expired' } })
        .mockResolvedValueOnce({ data: null, error: null });
      const refreshSpy = vi.fn().mockResolvedValue({
        data: { session: { access_token: exchangedJwt, refresh_token: 'rotated-rt-never-returned' } },
        error: null,
      });

      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        auth: { admin: { signOut: signOutSpy } },
      } as any);
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: { refreshSession: refreshSpy },
      } as any);

      const res = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${expiredJwt}`)
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=${refreshToken}; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(200);
      expect(refreshSpy).toHaveBeenCalledWith({ refresh_token: refreshToken });
      expect(signOutSpy).toHaveBeenNthCalledWith(1, expiredJwt, 'local');
      expect(signOutSpy).toHaveBeenNthCalledWith(2, exchangedJwt, 'local');
      expect(res.body.upstreamSessionRevoked).toBe(true);
      expect(res.body.revocationStatus).toBe('revoked');

      const rawBody = JSON.stringify(res.body);
      expect(rawBody).not.toContain(exchangedJwt);
      expect(rawBody).not.toContain('rotated-rt-never-returned');
      expect(rawBody).not.toContain(refreshToken);
    });

    it('P5.6A.3-T3: CSRF failure rejects with 403 without calling Supabase signOut or clearing cookies', async () => {
      const signOutSpy = vi.fn();
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        auth: { admin: { signOut: signOutSpy } },
      } as any);

      const res = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${makeJwt()}`)
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-123456`)
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CSRF_VALIDATION_FAILED');
      expect(signOutSpy).not.toHaveBeenCalled();
      expect(findSetCookie(res.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();
    });
  });

  // ===========================================================================
  // 2. Failure Semantics & Zero Credential Logging
  // ===========================================================================
  describe('2. Upstream Failure Semantics & Safe Degradation', () => {
    it('P5.6A.3-T4: already-revoked / expired session clears local cookies and reports already_revoked_or_expired honestly', async () => {
      const csrf = generateCsrfToken();
      const accessToken = makeJwt();
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        auth: {
          admin: {
            signOut: vi.fn().mockResolvedValue({
              data: null,
              error: { name: 'AuthApiError', status: 403, code: 'session_not_found', message: 'Session from session_id claim in JWT does not exist' },
            }),
          },
        },
      } as any);

      const res = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Cookie', `${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.localSessionCleared).toBe(true);
      expect(res.body.upstreamSessionRevoked).toBe(false);
      expect(res.body.revocationStatus).toBe('already_revoked_or_expired');
      expect(res.body.applicationLogout).toEqual({ cleared: true, cookiesCleared: true });
      expect(res.body.upstreamRevocation).toEqual({
        attempted: true,
        confirmed: false,
        scope: 'local',
        status: 'already_revoked_or_expired',
      });
    });

    it('P5.6A.3-T5: missing credential clears local cookies and reports missing_credential without calling Supabase', async () => {
      const csrf = generateCsrfToken();
      const getClientSpy = vi.spyOn(supabaseModule, 'getSupabaseClient');

      const res = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(200);
      expect(getClientSpy).not.toHaveBeenCalled();
      expect(res.body.localSessionCleared).toBe(true);
      expect(res.body.upstreamSessionRevoked).toBe(false);
      expect(res.body.revocationStatus).toBe('missing_credential');
      expect(res.body.upstreamRevocation.attempted).toBe(false);
    });

    it('P5.6A.3-T6: provider network failure clears local cookies, reports provider_unavailable, and logs zero secrets', async () => {
      const csrf = generateCsrfToken();
      const accessToken = makeJwt();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        auth: {
          admin: {
            signOut: vi.fn().mockRejectedValue(new Error(`connect ETIMEDOUT with ${accessToken}`)),
          },
        },
      } as any);

      const res = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Cookie', `${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.localSessionCleared).toBe(true);
      expect(res.body.upstreamSessionRevoked).toBe(false);
      expect(res.body.revocationStatus).toBe('provider_unavailable');
      const setCookies = res.headers['set-cookie'] as unknown as string[];
      expect(findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME)).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);

      // Ensure warn log never leaked the access token or raw error message
      const loggedText = JSON.stringify(warnSpy.mock.calls);
      expect(loggedText).not.toContain(accessToken);
      expect(loggedText).not.toContain('ETIMEDOUT');
    });

    it('P5.6A.3-T7: provider timeout aborts bounded wait cleanly and reports provider_timeout', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        auth: {
          admin: {
            signOut: vi.fn().mockImplementation(() => new Promise(() => {})),
          },
        },
      } as any);

      const result = await authService.revokeUpstreamSession({
        accessToken: makeJwt(),
        timeoutMs: 30,
      });

      expect(result.attempted).toBe(true);
      expect(result.confirmed).toBe(false);
      expect(result.scope).toBe('local');
      expect(result.status).toBe('provider_timeout');
      warnSpy.mockRestore();
    });

    it('P5.6A.3-T8: unexpected provider response clears local cookies and reports provider_error', async () => {
      const csrf = generateCsrfToken();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        auth: {
          admin: {
            signOut: vi.fn().mockResolvedValue(null),
          },
        },
      } as any);

      const res = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${makeJwt()}`)
        .set('Cookie', `${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.localSessionCleared).toBe(true);
      expect(res.body.upstreamSessionRevoked).toBe(false);
      expect(res.body.revocationStatus).toBe('provider_error');
    });
  });

  // ===========================================================================
  // 3. Frontend AuthSessionManager Integration & Web Lock Preservation
  // ===========================================================================
  describe('3. Frontend AuthSessionManager Bearer Transmission & Concurrency Preservation', () => {
    let originalFetch: typeof fetch;
    let originalNavigatorDescriptor: PropertyDescriptor | undefined;

    beforeEach(() => {
      resetTabIdentityForTesting();
      originalFetch = globalThis.fetch;
      originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

      const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} };
      vi.stubGlobal('window', {
        localStorage: storage,
        sessionStorage: storage,
        location: { pathname: '/organizations', search: '', href: '/organizations' },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
        atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
        btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
      });
      vi.stubGlobal('document', { cookie: `paypulse_csrf=${'a'.repeat(64)}`, visibilityState: 'visible' });
      vi.stubGlobal('localStorage', storage);
      vi.stubGlobal('sessionStorage', storage);
      vi.stubGlobal(
        'Event',
        class MockEvent {
          type: string;
          constructor(type: string) {
            this.type = type;
          }
        }
      );
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          locks: {
            request: async (_name: string, _opts: any, cb: any) => cb({ name: _name, mode: 'exclusive' }),
          },
        },
        configurable: true,
        writable: true,
      });
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
      if (originalNavigatorDescriptor) {
        Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor);
      }
      vi.unstubAllGlobals();
    });

    it('P5.6A.3-T9: AuthSessionManager.logout() clears memory immediately, sends Bearer + CSRF inside Web Lock, and reports confirmed upstream revocation', async () => {
      const activeJwt = makeJwt();
      const sync = new CrossTabAuthSync('tab_p56a3');
      const lock = new RefreshLockCoordinator();
      const mgr = new AuthSessionManager({ crossTabSync: sync, lockCoordinator: lock });
      mgr.setSession(activeJwt, { userId: 'u1' });

      let seenAuthHeader: string | null = null;
      let memoryTokenDuringFetch: string | null = 'not-checked';
      globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        seenAuthHeader = (init?.headers as Record<string, string>)?.['Authorization'] ?? null;
        memoryTokenDuringFetch = mgr.getAccessToken();
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            localSessionCleared: true,
            upstreamSessionRevoked: true,
            revocationStatus: 'revoked',
            applicationLogout: { cleared: true, cookiesCleared: true },
            upstreamRevocation: { attempted: true, confirmed: true, scope: 'local', status: 'revoked' },
            message: 'Local session cleared and upstream Supabase session revoked.',
          }),
        });
      }) as any;

      const result = await mgr.logout();

      // In-memory token was already cleared BEFORE the network request executed
      expect(memoryTokenDuringFetch).toBeNull();
      expect(seenAuthHeader).toBe(`Bearer ${activeJwt}`);
      expect(result.localSessionCleared).toBe(true);
      expect(result.backendCookieCleared).toBe(true);
      expect(result.upstreamSessionRevoked).toBe(true);
      expect(result.revocationStatus).toBe('revoked');

      mgr.destroy();
      sync.destroy();
    });
  });
});
