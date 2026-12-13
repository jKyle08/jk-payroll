// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P5.6A.1: SERVER-MANAGED SESSION, COOKIES & CSRF SUITE
// File: tests/module3-phase-p5-6a-1-auth-cookie-csrf.test.ts
// ==============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { ENV } from '../src/server/config/env.js';
import { db } from '../src/server/db/repository.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import {
  constantTimeCompareCsrfTokens,
  CSRF_COOKIE_NAME,
  generateCsrfToken,
  getCsrfCookieOptions,
  getRefreshCookieOptions,
  isDeployedSecureCookieMode,
  isValidCsrfTokenFormat,
  REFRESH_TOKEN_COOKIE_NAME,
} from '../src/server/middleware/csrf.middleware.js';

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

describe('Module 3, Phase P5.6A.1 — Server-Managed Session, HttpOnly Cookies & Layered CSRF', () => {
  const app = createApp();
  let testOrgId: string;
  let testUserId: string;
  let originalNodeEnv: string | undefined;
  let originalEnvNodeEnv: typeof ENV.NODE_ENV;
  let originalAllowLocalJwt: boolean;

  beforeEach(() => {
    originalNodeEnv = process.env.NODE_ENV;
    originalEnvNodeEnv = ENV.NODE_ENV;
    originalAllowLocalJwt = ENV.ALLOW_LOCAL_JWT;

    const org = db.createTenant({
      name: 'P56A1 Corp',
      code: `P56A1-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      isActive: true,
      status: 'Active',
    });
    testOrgId = org.id;

    const profile = db.createProfile({
      id: `user-p56a1-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tenantId: testOrgId,
      departmentId: null,
      fullName: 'P56A1 Member',
      email: 'member@p56a1.test',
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
    (ENV as any).ALLOW_LOCAL_JWT = originalAllowLocalJwt;
  });

  // ---------------------------------------------------------------------------
  // 1. Stateless Supabase Anon Client & Cookie Attributes
  // ---------------------------------------------------------------------------
  describe('1. Stateless Supabase Anon Client & Deployed Cookie Attributes', () => {
    it('isolates concurrent login and refresh operations with distinct per-operation stateless clients', async () => {
      const clientInstances: Array<{ id: number; op: string }> = [];
      let counter = 0;

      const spy = vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockImplementation(() => {
        const instanceId = ++counter;
        return {
          auth: {
            signInWithPassword: vi.fn().mockImplementation(async () => {
              clientInstances.push({ id: instanceId, op: 'login' });
              return {
                data: {
                  user: { id: testUserId, email: 'member@p56a1.test' },
                  session: {
                    access_token: `access-token-login-${instanceId}`,
                    refresh_token: `refresh-token-login-${instanceId}`,
                  },
                },
                error: null,
              };
            }),
            refreshSession: vi.fn().mockImplementation(async ({ refresh_token }: { refresh_token: string }) => {
              clientInstances.push({ id: instanceId, op: 'refresh' });
              return {
                data: {
                  user: { id: testUserId, email: 'member@p56a1.test' },
                  session: {
                    access_token: `access-token-rotated-${instanceId}`,
                    refresh_token: `rotated-${refresh_token}-${instanceId}`,
                  },
                },
                error: null,
              };
            }),
          },
        } as any;
      });

      const csrf = generateCsrfToken();
      const [loginRes, refreshRes] = await Promise.all([
        request(app).post('/api/auth/login').send({ email: 'member@p56a1.test', password: 'ValidPassword123!' }),
        request(app)
          .post('/api/auth/refresh')
          .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-123456; ${CSRF_COOKIE_NAME}=${csrf}`)
          .set('X-CSRF-Token', csrf)
          .send({}),
      ]);

      expect(loginRes.status).toBe(200);
      expect(refreshRes.status).toBe(200);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(new Set(clientInstances.map((i) => i.id)).size).toBe(2);
    });

    it('enforces deployed Secure=true, HttpOnly, SameSite=Lax, Path=/api/auth, and no Domain attribute', () => {
      process.env.NODE_ENV = 'production';
      (ENV as any).NODE_ENV = 'production';

      expect(isDeployedSecureCookieMode()).toBe(true);
      const rtOpts = getRefreshCookieOptions();
      expect(rtOpts.httpOnly).toBe(true);
      expect(rtOpts.secure).toBe(true);
      expect(rtOpts.sameSite).toBe('lax');
      expect(rtOpts.path).toBe('/api/auth');
      expect(rtOpts.domain).toBeUndefined();

      const csrfOpts = getCsrfCookieOptions();
      expect(csrfOpts.httpOnly).toBe(false);
      expect(csrfOpts.secure).toBe(true);
      expect(csrfOpts.sameSite).toBe('lax');
      expect(csrfOpts.path).toBe('/');
      expect(csrfOpts.domain).toBeUndefined();
    });

    it('allows Secure=false only under explicit non-production localhost dev/test', () => {
      process.env.NODE_ENV = 'development';
      (ENV as any).NODE_ENV = 'development';

      expect(isDeployedSecureCookieMode()).toBe(false);
      expect(getRefreshCookieOptions().secure).toBe(false);
      expect(getCsrfCookieOptions().secure).toBe(false);
    });

    it('never disables Secure in deployed mode even when an untrusted X-Forwarded-Proto: http header is sent', async () => {
      process.env.NODE_ENV = 'production';
      (ENV as any).NODE_ENV = 'production';

      const res = await request(app)
        .get('/api/auth/csrf')
        .set('X-Forwarded-Proto', 'http');

      expect(res.status).toBe(200);
      const csrfCookie = findSetCookie(res.headers['set-cookie'], CSRF_COOKIE_NAME);
      expect(csrfCookie).toBeDefined();
      expect(csrfCookie).toContain('Secure');
      expect(csrfCookie).toContain('SameSite=Lax');
      expect(csrfCookie).toContain('Path=/');
      expect(csrfCookie).not.toContain('Domain=');
    });

    it('generates 32-byte (64-hex) random CSRF tokens and validates constant-time equality safely across length mismatches', () => {
      const t1 = generateCsrfToken();
      const t2 = generateCsrfToken();
      expect(isValidCsrfTokenFormat(t1)).toBe(true);
      expect(t1).not.toBe(t2);
      expect(constantTimeCompareCsrfTokens(t1, t1)).toBe(true);
      expect(constantTimeCompareCsrfTokens(t1, t2)).toBe(false);
      expect(constantTimeCompareCsrfTokens(t1, 'short')).toBe(false);
      expect(constantTimeCompareCsrfTokens(t1, `${t1}ff`)).toBe(false);
      expect(constantTimeCompareCsrfTokens(undefined, t1)).toBe(false);
      expect(constantTimeCompareCsrfTokens('not-hex-!@#$', 'not-hex-!@#$')).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // 2. CSRF Bootstrap & Layered CSRF / Origin Validation
  // ---------------------------------------------------------------------------
  describe('2. CSRF Bootstrap & Layered CSRF / Origin Validation', () => {
    it('GET /api/auth/csrf issues paypulse_csrf without issuing any auth credential or refresh cookie', async () => {
      const res = await request(app).get('/api/auth/csrf');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ csrfTokenIssued: true });
      expect(res.body.token).toBeUndefined();
      expect(res.body.refreshToken).toBeUndefined();

      const setCookies = res.headers['set-cookie'] as unknown as string[];
      const csrfCookie = findSetCookie(setCookies, CSRF_COOKIE_NAME);
      const rtCookie = findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME);
      expect(csrfCookie).toBeDefined();
      expect(rtCookie).toBeUndefined();
      expect(csrfCookie).not.toContain('HttpOnly');
      expect(csrfCookie).toContain('Path=/');
      expect(csrfCookie).toContain('SameSite=Lax');
      expect(isValidCsrfTokenFormat(extractCookieValue(csrfCookie, CSRF_COOKIE_NAME))).toBe(true);
    });

    it('rejects missing CSRF cookie, missing X-CSRF-Token header, mismatched, malformed, and duplicate CSRF cookies', async () => {
      const validCsrf = generateCsrfToken();
      const otherCsrf = generateCsrfToken();

      // Missing CSRF cookie
      const r1 = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-123456`)
        .set('X-CSRF-Token', validCsrf)
        .send({});
      expect(r1.status).toBe(403);
      expect(r1.body.code).toBe('CSRF_VALIDATION_FAILED');

      // Missing X-CSRF-Token header
      const r2 = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-123456; ${CSRF_COOKIE_NAME}=${validCsrf}`)
        .send({});
      expect(r2.status).toBe(403);
      expect(r2.body.code).toBe('CSRF_VALIDATION_FAILED');

      // Mismatched token
      const r3 = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-123456; ${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', otherCsrf)
        .send({});
      expect(r3.status).toBe(403);
      expect(r3.body.code).toBe('CSRF_VALIDATION_FAILED');

      // Malformed / different-length token
      const r4 = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-123456; ${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', 'short-invalid')
        .send({});
      expect(r4.status).toBe(403);
      expect(r4.body.code).toBe('CSRF_VALIDATION_FAILED');

      // Duplicate paypulse_csrf cookies
      const r5 = await request(app)
        .post('/api/auth/refresh')
        .set(
          'Cookie',
          `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-123456; ${CSRF_COOKIE_NAME}=${validCsrf}; ${CSRF_COOKIE_NAME}=${otherCsrf}`
        )
        .set('X-CSRF-Token', validCsrf)
        .send({});
      expect(r5.status).toBe(403);
      expect(r5.body.code).toBe('CSRF_VALIDATION_FAILED');
    });

    it('rejects untrusted Origin, null Origin, and invalid Referer on login, registration, and refresh', async () => {
      const csrf = generateCsrfToken();

      const evilLogin = await request(app)
        .post('/api/auth/login')
        .set('Origin', 'https://evil-attacker.example')
        .send({ email: 'member@p56a1.test', password: 'ValidPassword123!' });
      expect(evilLogin.status).toBe(403);

      const nullOriginReg = await request(app)
        .post('/api/auth/register')
        .set('Origin', 'null')
        .send({
          email: 'member@p56a1.test',
          password: 'ValidPassword123!',
          fullName: 'Test User',
          invitationToken: 'a'.repeat(48),
        });
      expect(nullOriginReg.status).toBe(403);

      const evilRefererRefresh = await request(app)
        .post('/api/auth/refresh')
        .set('Referer', 'https://evil-attacker.example/phish')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-123456; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});
      expect(evilRefererRefresh.status).toBe(403);
      expect(evilRefererRefresh.body.code).toBe('CSRF_VALIDATION_FAILED');
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Login & Registration Contracts
  // ---------------------------------------------------------------------------
  describe('3. Login & Registration Contracts', () => {
    it('POST /api/auth/login sets HttpOnly paypulse_rt + paypulse_csrf and NEVER returns refreshToken in JSON', async () => {
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          signInWithPassword: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId, email: 'member@p56a1.test' },
              session: {
                access_token: 'supa-access-token-001',
                refresh_token: 'supa-secret-refresh-token-001',
              },
            },
            error: null,
          }),
        },
      } as any);

      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'member@p56a1.test', password: 'ValidPassword123!' });

      expect(res.status).toBe(200);
      expect(res.body.token).toBe('supa-access-token-001');
      expect(res.body.refreshToken).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('supa-secret-refresh-token-001');

      const setCookies = res.headers['set-cookie'] as unknown as string[];
      const rtCookie = findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME);
      const csrfCookie = findSetCookie(setCookies, CSRF_COOKIE_NAME);
      expect(rtCookie).toBeDefined();
      expect(rtCookie).toContain('HttpOnly');
      expect(rtCookie).toContain('Path=/api/auth');
      expect(rtCookie).toContain('SameSite=Lax');
      expect(rtCookie).not.toContain('Domain=');
      expect(extractCookieValue(rtCookie, REFRESH_TOKEN_COOKIE_NAME)).toBe('supa-secret-refresh-token-001');
      expect(csrfCookie).toBeDefined();
    });

    it('POST /api/auth/login distinguishes confirmed 401 INVALID_CREDENTIALS from 503 upstream network failure', async () => {
      // Confirmed invalid credentials -> 401 + clears paypulse_rt
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          signInWithPassword: vi.fn().mockResolvedValue({
            data: { user: null, session: null },
            error: { message: 'Invalid login credentials', status: 400 },
          }),
        },
      } as any);

      const invalidRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'member@p56a1.test', password: 'WrongPassword!' });

      expect(invalidRes.status).toBe(401);
      expect(invalidRes.body).toEqual({
        error: 'Invalid email or password',
        code: 'INVALID_CREDENTIALS',
      });
      const rtCookie = findSetCookie(invalidRes.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME);
      expect(rtCookie).toContain('Path=/api/auth');
      expect(rtCookie).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);

      // Upstream network error -> 503 AUTH_SERVICE_UNAVAILABLE without leaking internals or clearing cookie
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          signInWithPassword: vi.fn().mockRejectedValue(new Error('Upstream GoTrue ECONNREFUSED internal-host:54321')),
        },
      } as any);

      const netRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'member@p56a1.test', password: 'WrongPassword!' });

      expect(netRes.status).toBe(503);
      expect(netRes.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
      expect(JSON.stringify(netRes.body)).not.toContain('ECONNREFUSED');
      expect(findSetCookie(netRes.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();
    });

    it('POST /api/auth/register sets paypulse_rt when session is issued and handles pending email confirmation without manufacturing a session', async () => {
      const inviteToken = 'i'.repeat(48);
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  invited_email: 'member@p56a1.test',
                  expires_at: new Date(Date.now() + 3600_000).toISOString(),
                  redeemed_at: null,
                  redeemed_by: null,
                },
                error: null,
              }),
            }),
          }),
        }),
        rpc: vi.fn().mockResolvedValue({ error: null }),
        auth: {
          admin: {
            createUser: vi.fn().mockResolvedValue({ data: { user: { id: testUserId } }, error: null }),
            deleteUser: vi.fn().mockResolvedValue({ error: null }),
          },
        },
      } as any);

      // Case A: Pending email confirmation (no session returned by Supabase)
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          signInWithPassword: vi.fn().mockResolvedValue({
            data: { user: null, session: null },
            error: { message: 'Email not confirmed' },
          }),
        },
      } as any);

      const pendingRes = await request(app).post('/api/auth/register').send({
        email: 'member@p56a1.test',
        password: 'StrongPassword123!',
        fullName: 'P56A1 Member',
        invitationToken: inviteToken,
      });

      expect(pendingRes.status).toBe(201);
      expect(pendingRes.body.requiresEmailConfirmation).toBe(true);
      expect(pendingRes.body.token).toBeUndefined();
      expect(pendingRes.body.refreshToken).toBeUndefined();
      const pendingRt = findSetCookie(pendingRes.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME);
      expect(pendingRt).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);

      // Case B: Session issued -> sets HttpOnly paypulse_rt, omits refreshToken from JSON
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          signInWithPassword: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId, email: 'member@p56a1.test' },
              session: {
                access_token: 'reg-access-token-001',
                refresh_token: 'reg-refresh-token-001',
              },
            },
            error: null,
          }),
        },
      } as any);

      const activeRes = await request(app).post('/api/auth/register').send({
        email: 'member@p56a1.test',
        password: 'StrongPassword123!',
        fullName: 'P56A1 Member',
        invitationToken: inviteToken,
      });

      expect(activeRes.status).toBe(201);
      expect(activeRes.body.token).toBe('reg-access-token-001');
      expect(activeRes.body.refreshToken).toBeUndefined();
      expect(JSON.stringify(activeRes.body)).not.toContain('reg-refresh-token-001');
      const activeRt = findSetCookie(activeRes.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME);
      expect(activeRt).toContain('HttpOnly');
      expect(extractCookieValue(activeRt, REFRESH_TOKEN_COOKIE_NAME)).toBe('reg-refresh-token-001');
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Refresh & Rotation Fail-Closed Contracts
  // ---------------------------------------------------------------------------
  describe('4. Refresh & Rotation Fail-Closed Contracts', () => {
    it('POST /api/auth/refresh rotates paypulse_rt and paypulse_csrf and omits refreshToken from JSON', async () => {
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId, email: 'member@p56a1.test' },
              session: {
                access_token: 'rotated-access-token-002',
                refresh_token: 'rotated-refresh-token-002',
              },
            },
            error: null,
          }),
        },
      } as any);

      const csrf = generateCsrfToken();
      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=initial-refresh-token-001; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.token).toBe('rotated-access-token-002');
      expect(res.body.refreshToken).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('rotated-refresh-token-002');

      const setCookies = res.headers['set-cookie'] as unknown as string[];
      const rtCookie = findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME);
      const csrfCookie = findSetCookie(setCookies, CSRF_COOKIE_NAME);
      expect(extractCookieValue(rtCookie, REFRESH_TOKEN_COOKIE_NAME)).toBe('rotated-refresh-token-002');
      expect(extractCookieValue(csrfCookie, CSRF_COOKIE_NAME)).not.toBe(csrf);
    });

    it('fails closed (503 AUTH_SERVICE_UNAVAILABLE, preserves paypulse_rt, issues no session) when upstream rotation omits new refresh_token or access_token', async () => {
      const csrf = generateCsrfToken();

      // Missing new refresh_token
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId },
              session: { access_token: 'access-only-no-rt', refresh_token: '' },
            },
            error: null,
          }),
        },
      } as any);

      const missingRtRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=stale-refresh-token-001; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(missingRtRes.status).toBe(503);
      expect(missingRtRes.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
      expect(missingRtRes.body.token).toBeUndefined();
      expect(findSetCookie(missingRtRes.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();

      // Missing access_token
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId },
              session: { access_token: '', refresh_token: 'new-rt-only' },
            },
            error: null,
          }),
        },
      } as any);

      const missingAtRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=stale-refresh-token-001; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(missingAtRes.status).toBe(503);
      expect(missingAtRes.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
      expect(missingAtRes.body.token).toBeUndefined();
      expect(findSetCookie(missingAtRes.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();
    });

    it('fails closed on revoked/expired refresh token (401 + clear), network failure (503 + preserve), and production access-token-only refresh (401)', async () => {
      const csrf = generateCsrfToken();

      // Revoked refresh token -> 401 + clears paypulse_rt
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: { user: null, session: null },
            error: { message: 'Invalid Refresh Token: Already Used', status: 400 },
          }),
        },
      } as any);

      const revokedRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=revoked-rt-token-999; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});
      expect(revokedRes.status).toBe(401);
      expect(revokedRes.body.code).toBe('REFRESH_FAILED');
      expect(JSON.stringify(revokedRes.body)).not.toContain('Already Used');
      const clearedCookie = findSetCookie(revokedRes.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME);
      expect(clearedCookie).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);

      // Network failure -> 503 + preserves paypulse_rt (does NOT clear cookie)
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockRejectedValue(new Error('ETIMEDOUT supabase.co')),
        },
      } as any);

      const netRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-999; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});
      expect(netRes.status).toBe(503);
      expect(netRes.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
      expect(JSON.stringify(netRes.body)).not.toContain('ETIMEDOUT');
      expect(findSetCookie(netRes.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();

      // Production rejects access-token-only refresh without paypulse_rt cookie
      const prevAllowedOrigins = process.env.ALLOWED_ORIGINS;
      process.env.NODE_ENV = 'production';
      process.env.ALLOWED_ORIGINS = 'https://app.example.com';
      (ENV as any).NODE_ENV = 'production';
      (ENV as any).ALLOW_LOCAL_JWT = false;

      const prodApp = createApp();
      const prodRes = await request(prodApp)
        .post('/api/auth/refresh')
        .set('Host', 'app.example.com')
        .set('Origin', 'https://app.example.com')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .set('Authorization', 'Bearer some-access-token')
        .send({});
      process.env.ALLOWED_ORIGINS = prevAllowedOrigins;
      expect(prodRes.status).toBe(401);
      expect(prodRes.body.code).toBe('REFRESH_FAILED');
    });
  });
});
