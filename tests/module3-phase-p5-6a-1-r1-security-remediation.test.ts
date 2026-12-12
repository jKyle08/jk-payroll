// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P5.6A.1-R1: FOCUSED SECURITY REMEDIATION SUITE
// File: tests/module3-phase-p5-6a-1-r1-security-remediation.test.ts
// ==============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import type { Request, Response } from 'express';
import { createApp } from '../src/server/app.js';
import { ENV } from '../src/server/config/env.js';
import { db } from '../src/server/db/repository.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import { authService } from '../src/features/auth/auth.service.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  generateCsrfToken,
  isRequestOriginAllowed,
  readSingleCookieStrict,
  REFRESH_TOKEN_COOKIE_NAME,
  requireCsrfProtection,
} from '../src/server/middleware/csrf.middleware.js';
import { extractCsrfCookieFromDocument } from '../src/client/core/auth/AuthSessionManager.js';

function findSetCookie(setCookies: string[] | undefined, name: string): string | undefined {
  return (setCookies || []).find((c) => c.startsWith(`${name}=`));
}

describe('Module 3, Phase P5.6A.1-R1 — Focused Security Remediation', () => {
  const app = createApp();
  let testOrgId: string;
  let testUserId: string;
  let originalNodeEnv: string | undefined;
  let originalEnvNodeEnv: typeof ENV.NODE_ENV;
  let originalAllowLocalJwt: boolean;
  let originalAllowedOriginsEnv: string | undefined;
  let originalEnvAllowedOrigins: string[];

  beforeEach(() => {
    originalNodeEnv = process.env.NODE_ENV;
    originalEnvNodeEnv = ENV.NODE_ENV;
    originalAllowLocalJwt = ENV.ALLOW_LOCAL_JWT;
    originalAllowedOriginsEnv = process.env.ALLOWED_ORIGINS;
    originalEnvAllowedOrigins = [...ENV.ALLOWED_ORIGINS];

    const org = db.createTenant({
      name: 'P56A1-R1 Corp',
      code: `R1-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      isActive: true,
      status: 'Active',
    });
    testOrgId = org.id;

    const profile = db.createProfile({
      id: `user-r1-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tenantId: testOrgId,
      departmentId: null,
      fullName: 'R1 Test Member',
      email: 'member@r1.test',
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
    if (originalAllowedOriginsEnv === undefined) {
      delete process.env.ALLOWED_ORIGINS;
    } else {
      process.env.ALLOWED_ORIGINS = originalAllowedOriginsEnv;
    }
    (ENV as any).ALLOWED_ORIGINS = originalEnvAllowedOrigins;
  });

  // ---------------------------------------------------------------------------
  // R1-01: Remove legacy CSRF middleware bypass
  // ---------------------------------------------------------------------------
  describe('R1-01 — No legacy CSRF middleware bypass on /api/auth/refresh', () => {
    it('R1-01-T1: rejects bearer-only refresh requests without CSRF cookie/header even in non-production ALLOW_LOCAL_JWT mode', async () => {
      const localJwt = generateTestToken({ userId: testUserId, tenantId: testOrgId });
      expect(ENV.ALLOW_LOCAL_JWT).toBe(true);

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${localJwt}`)
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CSRF_VALIDATION_FAILED');
    });

    it('R1-01-T2: rejects body-token-only refresh requests without CSRF cookie/header', async () => {
      const localJwt = generateTestToken({ userId: testUserId, tenantId: testOrgId });

      const res = await request(app)
        .post('/api/auth/refresh')
        .send({ token: localJwt });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CSRF_VALIDATION_FAILED');
    });

    it('R1-01-T3: rejects missing CSRF cookie or missing X-CSRF-Token header', async () => {
      const csrf = generateCsrfToken();

      const missingCookie = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-123456`)
        .set('X-CSRF-Token', csrf)
        .send({});
      expect(missingCookie.status).toBe(403);
      expect(missingCookie.body.code).toBe('CSRF_VALIDATION_FAILED');

      const missingHeader = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-token-123456; ${CSRF_COOKIE_NAME}=${csrf}`)
        .send({});
      expect(missingHeader.status).toBe(403);
      expect(missingHeader.body.code).toBe('CSRF_VALIDATION_FAILED');
    });

    it('R1-01-T4: rejects duplicate paypulse_rt, duplicate paypulse_csrf, and duplicate X-CSRF-Token headers', async () => {
      const csrf1 = generateCsrfToken();
      const csrf2 = generateCsrfToken();

      const dupRt = await request(app)
        .post('/api/auth/refresh')
        .set(
          'Cookie',
          `${REFRESH_TOKEN_COOKIE_NAME}=rt-one-123456; ${REFRESH_TOKEN_COOKIE_NAME}=rt-two-654321; ${CSRF_COOKIE_NAME}=${csrf1}`
        )
        .set('X-CSRF-Token', csrf1)
        .send({});
      expect(dupRt.status).toBe(403);
      expect(dupRt.body.code).toBe('CSRF_VALIDATION_FAILED');

      const dupCsrf = await request(app)
        .post('/api/auth/refresh')
        .set(
          'Cookie',
          `${REFRESH_TOKEN_COOKIE_NAME}=rt-one-123456; ${CSRF_COOKIE_NAME}=${csrf1}; ${CSRF_COOKIE_NAME}=${csrf2}`
        )
        .set('X-CSRF-Token', csrf1)
        .send({});
      expect(dupCsrf.status).toBe(403);
      expect(dupCsrf.body.code).toBe('CSRF_VALIDATION_FAILED');

      const dupHeader = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=rt-one-123456; ${CSRF_COOKIE_NAME}=${csrf1}`)
        .set('X-CSRF-Token', `${csrf1}, ${csrf2}`)
        .send({});
      expect(dupHeader.status).toBe(403);
      expect(dupHeader.body.code).toBe('CSRF_VALIDATION_FAILED');
    });
  });

  // ---------------------------------------------------------------------------
  // R1-02: Trusted canonical origin only (never trust Host / X-Forwarded-*)
  // ---------------------------------------------------------------------------
  describe('R1-02 — Trusted canonical origin validation', () => {
    function makeProdApp() {
      process.env.NODE_ENV = 'production';
      (ENV as any).NODE_ENV = 'production';
      process.env.ALLOWED_ORIGINS = 'https://app.example.com';
      (ENV as any).ALLOWED_ORIGINS = ['https://app.example.com'];
      return createApp();
    }

    it('R1-02-T1: allows legitimate configured same-origin request in production', async () => {
      const prodApp = makeProdApp();
      const csrf = generateCsrfToken();

      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId, email: 'member@r1.test' },
              session: { access_token: 'prod-at-1', refresh_token: 'prod-rt-2' },
            },
            error: null,
          }),
        },
      } as any);
      vi.spyOn(authService, 'resolveUserSession').mockResolvedValue({
        userId: testUserId,
        email: 'member@r1.test',
        fullName: 'R1 Test Member',
        tenantId: testOrgId,
        organizationId: testOrgId,
        tenantName: 'P56A1-R1 Corp',
        tenantCode: 'R1',
        departmentId: null,
        departmentName: '',
        isOrganizationOwner: false,
        isOrganizationAdmin: false,
        isTenantAdmin: false,
        isSuperAdmin: false,
        requiresOrganizationSelection: false,
        organizations: [],
        token: 'prod-at-1',
        effectivePermissions: [],
      });

      const res = await request(prodApp)
        .post('/api/auth/refresh')
        .set('Origin', 'https://app.example.com')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=prod-rt-1-valid; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.token).toBe('prod-at-1');
    });

    it('R1-02-T2: rejects attacker-controlled Host matching attacker Origin', () => {
      makeProdApp();
      const req = {
        headers: {
          host: 'attacker.example',
          origin: 'https://attacker.example',
        },
      } as unknown as Request;

      const result = isRequestOriginAllowed(req, { requirePresentHeader: true });
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('untrusted_origin');
    });

    it('R1-02-T3: rejects attacker-controlled X-Forwarded-Host matching attacker Origin', () => {
      makeProdApp();
      const req = {
        headers: {
          host: 'app.example.com',
          'x-forwarded-host': 'attacker.example',
          origin: 'https://attacker.example',
        },
      } as unknown as Request;

      const result = isRequestOriginAllowed(req, { requirePresentHeader: true });
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('untrusted_origin');
    });

    it('R1-02-T4: rejects attacker-controlled X-Forwarded-Proto: http downgrade in production', () => {
      makeProdApp();
      const req = {
        headers: {
          host: 'app.example.com',
          'x-forwarded-proto': 'http',
          origin: 'http://app.example.com',
        },
      } as unknown as Request;

      const result = isRequestOriginAllowed(req, { requirePresentHeader: true });
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('untrusted_origin');
    });

    it('R1-02-T5: rejects missing Origin and Referer in production', async () => {
      const prodApp = makeProdApp();
      const csrf = generateCsrfToken();

      const res = await request(prodApp)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=prod-rt-1-valid; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CSRF_VALIDATION_FAILED');
    });

    it('R1-02-T6: rejects Origin: null', () => {
      makeProdApp();
      const req = { headers: { origin: 'null' } } as unknown as Request;
      const result = isRequestOriginAllowed(req, { requirePresentHeader: true });
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('null_origin');
    });

    it('R1-02-T7: rejects malformed Origin and malformed Referer', () => {
      makeProdApp();

      const malformedOrigins = [
        'not-a-url',
        'https://app.example.com/with-path',
        'https://user:pass@app.example.com',
        'javascript:alert(1)',
        'https://app.example.com?query=1',
        'https://app.example.com, https://evil.example',
      ];
      for (const origin of malformedOrigins) {
        const res = isRequestOriginAllowed({ headers: { origin } } as unknown as Request, {
          requirePresentHeader: true,
        });
        expect(res.allowed).toBe(false);
      }

      const malformedReferers = ['not-a-url', 'javascript:alert(1)', 'https://user@app.example.com/page'];
      for (const referer of malformedReferers) {
        const res = isRequestOriginAllowed({ headers: { referer } } as unknown as Request, {
          requirePresentHeader: true,
        });
        expect(res.allowed).toBe(false);
      }
    });

    it('R1-02-T8: rejects untrusted cross-origin Origin and Referer', () => {
      makeProdApp();

      const crossOrigin = isRequestOriginAllowed(
        { headers: { origin: 'https://evil.example' } } as unknown as Request,
        { requirePresentHeader: true }
      );
      expect(crossOrigin.allowed).toBe(false);

      const crossReferer = isRequestOriginAllowed(
        { headers: { referer: 'https://evil.example/login' } } as unknown as Request,
        { requirePresentHeader: true }
      );
      expect(crossReferer.allowed).toBe(false);
    });

    it('R1-02-T9: restricts localhost exception strictly to non-production dev/test', () => {
      // Non-production allows localhost loopback
      process.env.NODE_ENV = 'development';
      (ENV as any).NODE_ENV = 'development';
      expect(
        isRequestOriginAllowed({ headers: { origin: 'http://localhost:5173' } } as unknown as Request, {
          requirePresentHeader: false,
        }).allowed
      ).toBe(true);

      // Production rejects localhost loopback
      makeProdApp();
      expect(
        isRequestOriginAllowed({ headers: { origin: 'http://localhost:5173' } } as unknown as Request, {
          requirePresentHeader: true,
        }).allowed
      ).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // R1-03 & R1-05: Distinguish auth rejection vs upstream vs internal & preserve cookies
  // ---------------------------------------------------------------------------
  describe('R1-03 & R1-05 — Authentication error classification and cookie preservation', () => {
    it('R1-03-T1: login distinguishes 401 invalid credentials, 503 upstream failure, and 500 internal failure without leaking internals', async () => {
      // 1. Confirmed invalid credentials -> 401 + clear cookie
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          signInWithPassword: vi.fn().mockResolvedValue({
            data: { user: null, session: null },
            error: { name: 'AuthApiError', status: 400, message: 'Invalid login credentials' },
          }),
        },
      } as any);

      const r401 = await request(app)
        .post('/api/auth/login')
        .send({ email: 'member@r1.test', password: 'WrongPassword!' });
      expect(r401.status).toBe(401);
      expect(r401.body.code).toBe('INVALID_CREDENTIALS');
      expect(findSetCookie(r401.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toMatch(
        /Max-Age=0|Expires=Thu, 01 Jan 1970/
      );

      // 2. Upstream network failure -> 503 + no secret leak + does not clear cookie
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          signInWithPassword: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:54321 secret-key')),
        },
      } as any);

      const r503 = await request(app)
        .post('/api/auth/login')
        .send({ email: 'member@r1.test', password: 'ValidPassword123!' });
      expect(r503.status).toBe(503);
      expect(r503.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
      expect(JSON.stringify(r503.body)).not.toContain('ECONNREFUSED');
      expect(JSON.stringify(r503.body)).not.toContain('secret-key');
      expect(findSetCookie(r503.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();

      // 3. Unexpected internal failure -> 500 + generic message
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockImplementation(() => {
        throw new TypeError('Cannot read properties of undefined (reading internalSecret)');
      });

      const r500 = await request(app)
        .post('/api/auth/login')
        .send({ email: 'member@r1.test', password: 'ValidPassword123!' });
      expect(r500.status).toBe(500);
      expect(r500.body.code).toBe('INTERNAL_AUTH_ERROR');
      expect(JSON.stringify(r500.body)).not.toContain('internalSecret');
    });

    it('R1-03-T2 & R1-05-T1: refresh preserves paypulse_rt and issues no session on 503 upstream failure and 500 internal error', async () => {
      const csrf = generateCsrfToken();

      // Upstream 503 / timeout -> 503, cookie preserved, no token issued
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: { user: null, session: null },
            error: { name: 'AuthRetryableFetchError', status: 503, message: 'upstream gateway timeout' },
          }),
        },
      } as any);

      const r503 = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-preserve-me; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});
      expect(r503.status).toBe(503);
      expect(r503.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
      expect(r503.body.token).toBeUndefined();
      expect(JSON.stringify(r503.body)).not.toContain('gateway timeout');
      expect(findSetCookie(r503.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();

      // Unexpected internal failure -> 500, cookie preserved, no token issued
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockImplementation(() => {
        throw new RangeError('Unexpected internal crash trace');
      });

      const r500 = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-preserve-me; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});
      expect(r500.status).toBe(500);
      expect(r500.body.code).toBe('INTERNAL_AUTH_ERROR');
      expect(r500.body.token).toBeUndefined();
      expect(JSON.stringify(r500.body)).not.toContain('crash trace');
      expect(findSetCookie(r500.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();
    });

    it('R1-05-T2: refresh clears paypulse_rt ONLY on confirmed invalid/revoked token or inactive user', async () => {
      const csrf = generateCsrfToken();

      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          refreshSession: vi.fn().mockResolvedValue({
            data: { user: null, session: null },
            error: { name: 'AuthApiError', status: 400, code: 'refresh_token_already_used', message: 'Already Used' },
          }),
        },
      } as any);

      const r401 = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=revoked-rt-123456; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});
      expect(r401.status).toBe(401);
      expect(r401.body.code).toBe('REFRESH_FAILED');
      expect(findSetCookie(r401.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toMatch(
        /Max-Age=0|Expires=Thu, 01 Jan 1970/
      );
    });

    it('R1-05-T3: CSRF failure does NOT clear paypulse_rt cookie', async () => {
      const csrf = generateCsrfToken();
      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-123456; ${CSRF_COOKIE_NAME}=${csrf}`)
        .send({});
      expect(res.status).toBe(403);
      expect(findSetCookie(res.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  // R1-04: Refresh cookie is the ONLY refresh endpoint credential
  // ---------------------------------------------------------------------------
  describe('R1-04 — Refresh cookie is the only refresh endpoint credential', () => {
    it('R1-04-T1: rejects bearer-only refresh request even with valid CSRF cookie and header', async () => {
      const csrf = generateCsrfToken();
      const localJwt = generateTestToken({ userId: testUserId, tenantId: testOrgId });

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .set('Authorization', `Bearer ${localJwt}`)
        .send({});

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('REFRESH_FAILED');
      expect(res.body.token).toBeUndefined();
    });

    it('R1-04-T2: rejects body-token-only refresh request even with valid CSRF cookie and header', async () => {
      const csrf = generateCsrfToken();
      const localJwt = generateTestToken({ userId: testUserId, tenantId: testOrgId });

      const res = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({ token: localJwt, refreshToken: 'attacker-body-rt-123456' });

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('REFRESH_FAILED');
      expect(res.body.token).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  // R1-06: Interim logout contract
  // ---------------------------------------------------------------------------
  describe('R1-06 — Interim logout contract', () => {
    it('R1-06-T1: rejects POST /api/auth/logout without valid CSRF cookie/header and does not clear cookies', async () => {
      const res = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-123456`)
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CSRF_VALIDATION_FAILED');
      expect(findSetCookie(res.headers['set-cookie'] as unknown as string[], REFRESH_TOKEN_COOKIE_NAME)).toBeUndefined();
    });

    it('R1-06-T2: clears local cookies and honestly reports unconfirmed upstream revocation when provider is unavailable in offline test mode', async () => {
      const csrf = generateCsrfToken();
      const res = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-123456; ${CSRF_COOKIE_NAME}=${csrf}`)
        .set('X-CSRF-Token', csrf)
        .send({});

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.localSessionCleared).toBe(true);
      expect(res.body.upstreamSessionRevoked).toBe(false);
      expect(res.body.applicationLogout).toEqual({ cleared: true, cookiesCleared: true });
      expect(res.body.upstreamRevocation.confirmed).toBe(false);
      expect(res.body.upstreamRevocation.scope).toBe('local');
      expect(['provider_error', 'provider_unavailable']).toContain(res.body.revocationStatus);

      const setCookies = res.headers['set-cookie'] as unknown as string[];
      expect(findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME)).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
      expect(findSetCookie(setCookies, CSRF_COOKIE_NAME)).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
    });
  });

  // ---------------------------------------------------------------------------
  // R1-08: Hardened cookie parsing (server + frontend)
  // ---------------------------------------------------------------------------
  describe('R1-08 — Hardened cookie parsing (server & frontend)', () => {
    it('R1-08-T1: server rejects malformed percent-encoding, empty cookie values, and duplicates for paypulse_rt and paypulse_csrf', async () => {
      const validCsrf = generateCsrfToken();

      // Malformed percent-encoding in paypulse_rt
      const malformedRt = readSingleCookieStrict(
        { headers: { cookie: `${REFRESH_TOKEN_COOKIE_NAME}=%E0%A4%A` } } as unknown as Request,
        REFRESH_TOKEN_COOKIE_NAME
      );
      expect(malformedRt.malformed).toBe(true);
      expect(malformedRt.value).toBeUndefined();

      // Malformed percent-encoding in paypulse_csrf
      const malformedCsrf = readSingleCookieStrict(
        { headers: { cookie: `${CSRF_COOKIE_NAME}=%ZZinvalid` } } as unknown as Request,
        CSRF_COOKIE_NAME
      );
      expect(malformedCsrf.malformed).toBe(true);
      expect(malformedCsrf.value).toBeUndefined();

      // Empty paypulse_rt
      const emptyRt = readSingleCookieStrict(
        { headers: { cookie: `${REFRESH_TOKEN_COOKIE_NAME}=` } } as unknown as Request,
        REFRESH_TOKEN_COOKIE_NAME
      );
      expect(emptyRt.empty).toBe(true);
      expect(emptyRt.value).toBeUndefined();

      // End-to-end rejection on /api/auth/refresh for malformed percent-encoding & empty values
      const rMalformed = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=%E0%A4%A; ${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', validCsrf)
        .send({});
      expect(rMalformed.status).toBe(403);
      expect(rMalformed.body.code).toBe('CSRF_VALIDATION_FAILED');

      const rEmpty = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_TOKEN_COOKIE_NAME}=; ${CSRF_COOKIE_NAME}=${validCsrf}`)
        .set('X-CSRF-Token', validCsrf)
        .send({});
      expect(rEmpty.status).toBe(403);
      expect(rEmpty.body.code).toBe('CSRF_VALIDATION_FAILED');
    });

    it('R1-08-T2: middleware rejects X-CSRF-Token header arrays and invalid token format, accepts valid single cookie & matching header', () => {
      const validCsrf = generateCsrfToken();
      let statusCode = 0;
      let nextCalled = false;

      const runMw = (headers: Record<string, any>) => {
        statusCode = 0;
        nextCalled = false;
        const req = { headers } as unknown as Request;
        const res = {
          status(code: number) {
            statusCode = code;
            return this;
          },
          json() {
            return this;
          },
        } as unknown as Response;
        requireCsrfProtection(req, res, () => {
          nextCalled = true;
        });
      };

      // Array header -> rejected 403
      runMw({
        cookie: `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-123456; ${CSRF_COOKIE_NAME}=${validCsrf}`,
        [CSRF_HEADER_NAME]: [validCsrf, validCsrf],
      });
      expect(statusCode).toBe(403);
      expect(nextCalled).toBe(false);

      // Invalid CSRF token format (non-hex) -> rejected 403
      const nonHex = 'z'.repeat(64);
      runMw({
        cookie: `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-123456; ${CSRF_COOKIE_NAME}=${nonHex}`,
        [CSRF_HEADER_NAME]: nonHex,
      });
      expect(statusCode).toBe(403);
      expect(nextCalled).toBe(false);

      // Valid single cookie + matching header -> allowed
      runMw({
        cookie: `${REFRESH_TOKEN_COOKIE_NAME}=valid-rt-123456; ${CSRF_COOKIE_NAME}=${validCsrf}`,
        [CSRF_HEADER_NAME]: validCsrf,
      });
      expect(nextCalled).toBe(true);
    });

    it('R1-08-T3: frontend extractCsrfCookieFromDocument rejects duplicates, malformed encoding, empty, and invalid format, and accepts valid single cookie', () => {
      const validCsrf = generateCsrfToken();
      const otherCsrf = generateCsrfToken();

      expect(extractCsrfCookieFromDocument(`other=1; paypulse_csrf=${validCsrf}; theme=dark`)).toBe(validCsrf);
      expect(extractCsrfCookieFromDocument(`paypulse_csrf=${validCsrf}; paypulse_csrf=${otherCsrf}`)).toBeNull();
      expect(extractCsrfCookieFromDocument('paypulse_csrf=%E0%A4%A')).toBeNull();
      expect(extractCsrfCookieFromDocument('paypulse_csrf=')).toBeNull();
      expect(extractCsrfCookieFromDocument('paypulse_csrf=short-invalid')).toBeNull();
      expect(extractCsrfCookieFromDocument('')).toBeNull();
      expect(extractCsrfCookieFromDocument(undefined)).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // R1-09 & R1-10: Login/Register Origin enforcement & zero refreshToken exposure
  // ---------------------------------------------------------------------------
  describe('R1-09 & R1-10 — Login/Register Origin enforcement & no refreshToken in JSON', () => {
    it('R1-09-T1 & R1-10-T1: login and register enforce strict canonical Origin in production and never expose refreshToken in JSON', async () => {
      process.env.NODE_ENV = 'production';
      (ENV as any).NODE_ENV = 'production';
      process.env.ALLOWED_ORIGINS = 'https://app.example.com';
      (ENV as any).ALLOWED_ORIGINS = ['https://app.example.com'];
      const prodApp = createApp();

      // Missing Origin on login in production -> 403
      const noOriginLogin = await request(prodApp)
        .post('/api/auth/login')
        .send({ email: 'member@r1.test', password: 'ValidPassword123!' });
      expect(noOriginLogin.status).toBe(403);

      // Missing Origin on register in production -> 403
      const noOriginReg = await request(prodApp)
        .post('/api/auth/register')
        .send({
          email: 'member@r1.test',
          password: 'StrongPassword123!',
          fullName: 'R1 User',
          invitationToken: 'a'.repeat(48),
        });
      expect(noOriginReg.status).toBe(403);

      // Valid canonical Origin on login -> 200 without requiring pre-auth double-submit CSRF cookie,
      // sets HttpOnly paypulse_rt + fresh paypulse_csrf, and never leaks refreshToken in JSON
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue({
        auth: {
          signInWithPassword: vi.fn().mockResolvedValue({
            data: {
              user: { id: testUserId, email: 'member@r1.test' },
              session: {
                access_token: 'prod-login-access-token',
                refresh_token: 'prod-login-secret-refresh-token',
              },
            },
            error: null,
          }),
        },
      } as any);
      vi.spyOn(authService, 'resolveUserSession').mockResolvedValue({
        userId: testUserId,
        email: 'member@r1.test',
        fullName: 'R1 Test Member',
        tenantId: testOrgId,
        organizationId: testOrgId,
        tenantName: 'P56A1-R1 Corp',
        tenantCode: 'R1',
        departmentId: null,
        departmentName: '',
        isOrganizationOwner: false,
        isOrganizationAdmin: false,
        isTenantAdmin: false,
        isSuperAdmin: false,
        requiresOrganizationSelection: false,
        organizations: [],
        token: 'prod-login-access-token',
        effectivePermissions: [],
      });

      const okLogin = await request(prodApp)
        .post('/api/auth/login')
        .set('Origin', 'https://app.example.com')
        .send({ email: 'member@r1.test', password: 'ValidPassword123!' });

      expect(okLogin.status).toBe(200);
      expect(okLogin.body.token).toBe('prod-login-access-token');
      expect(okLogin.body.refreshToken).toBeUndefined();
      expect(JSON.stringify(okLogin.body)).not.toContain('prod-login-secret-refresh-token');
      const setCookies = okLogin.headers['set-cookie'] as unknown as string[];
      expect(findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME)).toContain('HttpOnly');
      expect(findSetCookie(setCookies, REFRESH_TOKEN_COOKIE_NAME)).toContain('Secure');
      expect(findSetCookie(setCookies, CSRF_COOKIE_NAME)).toContain('Secure');
    });
  });
});
