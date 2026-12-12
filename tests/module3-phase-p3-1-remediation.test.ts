// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P3.1: BACKEND SECURITY REMEDIATION & RELIABILITY
// HARDENING UNIT / MIDDLEWARE / SERVICE TEST SUITE
// File: tests/module3-phase-p3-1-remediation.test.ts
// Covers: P3-REV-01, P3-REV-02, P3-REV-03, P3-REV-04, P3-REV-05, P3-REV-06,
//         P3-REV-07, P3-REV-08
// ==============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import jwt from 'jsonwebtoken';
import type { Request, Response } from 'express';
import { ENV } from '../src/server/config/env.js';
import { db } from '../src/server/db/repository.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import {
  authMiddleware,
  generateTestToken,
  extractOrganizationAuthVersionClaim,
} from '../src/server/middleware/auth.middleware.js';
import {
  isOrganizationSelectionExemptRoute,
  resolveOrganizationContext,
} from '../src/features/organizations/organization-context.service.js';
import {
  AuthInvalidationOutboxService,
  authInvalidationOutboxService,
  type AuthInvalidationOutboxRow,
} from '../src/features/organizations/auth-invalidation-outbox.service.js';
import {
  normalizeClientIp,
  resolveClientIp,
} from '../src/features/organization-members/organization-member.controller.js';
import { organizationMemberService } from '../src/features/organization-members/organization-member.service.js';
import { authService } from '../src/features/auth/auth.service.js';

function createMockResponse() {
  const res: any = {
    statusCode: 200,
    body: null,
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

function signRawLocalJwt(claims: Record<string, any>): string {
  return jwt.sign(claims, ENV.JWT_SECRET, {
    algorithm: 'HS256',
    issuer: ENV.JWT_ISSUER,
    audience: ENV.JWT_AUDIENCE,
    expiresIn: '1h',
  });
}

describe('Module 3 Phase P3.1 — Backend Security Remediation & Reliability Hardening', () => {
  const ORG_A = '41000000-0000-4000-8000-000000000001';
  const ORG_B = '41000000-0000-4000-8000-000000000002';
  const ORG_INACTIVE = '41000000-0000-4000-8000-000000000003';
  const U_MULTI = '42000000-0000-4000-8000-000000000001';
  const U_SINGLE_STALE = '42000000-0000-4000-8000-000000000002';
  const U_SINGLE_NULL = '42000000-0000-4000-8000-000000000003';
  const U_ZERO = '42000000-0000-4000-8000-000000000004';
  const U_BAD_DB_VER = '42000000-0000-4000-8000-000000000005';

  beforeEach(() => {
    authInvalidationOutboxService.resetForTests();
    vi.restoreAllMocks();
    const now = new Date();

    db.tenants.set(ORG_A, {
      id: ORG_A,
      name: 'P3.1 Org Alpha',
      code: 'P31A',
      isActive: true,
      status: 'Active',
      createdAt: now,
      updatedAt: now,
    });
    db.tenants.set(ORG_B, {
      id: ORG_B,
      name: 'P3.1 Org Beta',
      code: 'P31B',
      isActive: true,
      status: 'Active',
      createdAt: now,
      updatedAt: now,
    });
    db.tenants.set(ORG_INACTIVE, {
      id: ORG_INACTIVE,
      name: 'P3.1 Org Inactive',
      code: 'P31I',
      isActive: false,
      status: 'Suspended',
      createdAt: now,
      updatedAt: now,
    });

    // Multi-org user (ORG_A v=2, ORG_B v=1)
    db.profiles.set(U_MULTI, {
      id: U_MULTI,
      tenantId: ORG_A,
      departmentId: null,
      fullName: 'Multi Org P3.1',
      email: 'multi@p31.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    db.organizationMembers.set(`${ORG_A}:${U_MULTI}`, {
      id: '43000000-0000-4000-8000-000000000001',
      organizationId: ORG_A,
      userId: U_MULTI,
      isOwner: false,
      isActive: true,
      authVersion: 2,
      createdAt: now,
      updatedAt: now,
    });
    db.organizationMembers.set(`${ORG_B}:${U_MULTI}`, {
      id: '43000000-0000-4000-8000-000000000002',
      organizationId: ORG_B,
      userId: U_MULTI,
      isOwner: false,
      isActive: true,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    });

    // Single-org user whose profile.tenantId points to a stale/inactive org (ORG_INACTIVE)
    db.profiles.set(U_SINGLE_STALE, {
      id: U_SINGLE_STALE,
      tenantId: ORG_INACTIVE,
      departmentId: null,
      fullName: 'Single Org Stale Profile',
      email: 'single-stale@p31.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    db.organizationMembers.set(`${ORG_B}:${U_SINGLE_STALE}`, {
      id: '43000000-0000-4000-8000-000000000003',
      organizationId: ORG_B,
      userId: U_SINGLE_STALE,
      isOwner: false,
      isActive: true,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    });

    // Single-org user whose profile.tenantId is empty/null
    db.profiles.set(U_SINGLE_NULL, {
      id: U_SINGLE_NULL,
      tenantId: '',
      departmentId: null,
      fullName: 'Single Org Null Profile',
      email: 'single-null@p31.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    db.organizationMembers.set(`${ORG_A}:${U_SINGLE_NULL}`, {
      id: '43000000-0000-4000-8000-000000000004',
      organizationId: ORG_A,
      userId: U_SINGLE_NULL,
      isOwner: false,
      isActive: true,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    });

    // Zero-membership user
    db.profiles.set(U_ZERO, {
      id: U_ZERO,
      tenantId: '',
      departmentId: null,
      fullName: 'Zero Membership User',
      email: 'zero@p31.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    // User with corrupted/invalid database authVersion
    db.profiles.set(U_BAD_DB_VER, {
      id: U_BAD_DB_VER,
      tenantId: ORG_A,
      departmentId: null,
      fullName: 'Invalid DB Version User',
      email: 'baddb@p31.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    db.organizationMembers.set(`${ORG_A}:${U_BAD_DB_VER}`, {
      id: '43000000-0000-4000-8000-000000000005',
      organizationId: ORG_A,
      userId: U_BAD_DB_VER,
      isOwner: false,
      isActive: true,
      authVersion: 0,
      createdAt: now,
      updatedAt: now,
    });
  });

  afterEach(() => {
    authInvalidationOutboxService.resetForTests();
    vi.restoreAllMocks();
  });

  // ----------------------------------------------------------------------------
  // P3-REV-01: Strict fail-closed auth_version claim enforcement
  // ----------------------------------------------------------------------------
  it('P3-REV-01: rejects missing, null, string, fractional, negative, zero, and stale auth_version fail-closed', async () => {
    const cases: Array<{ label: string; token: string; expectedCode: string }> = [
      {
        label: 'missing auth_version',
        token: generateTestToken({ userId: U_MULTI, tenantId: ORG_A, omitAuthVersion: true }),
        expectedCode: 'AUTH_VERSION_MISSING',
      },
      {
        label: 'null auth_version',
        token: signRawLocalJwt({ sub: U_MULTI, tenant_id: ORG_A, auth_version: null }),
        expectedCode: 'AUTH_VERSION_INVALID',
      },
      {
        label: 'string auth_version',
        token: signRawLocalJwt({ sub: U_MULTI, tenant_id: ORG_A, auth_version: '2' }),
        expectedCode: 'AUTH_VERSION_INVALID',
      },
      {
        label: 'fractional auth_version',
        token: signRawLocalJwt({ sub: U_MULTI, tenant_id: ORG_A, auth_version: 2.5 }),
        expectedCode: 'AUTH_VERSION_INVALID',
      },
      {
        label: 'negative auth_version',
        token: signRawLocalJwt({ sub: U_MULTI, tenant_id: ORG_A, auth_version: -1 }),
        expectedCode: 'AUTH_VERSION_INVALID',
      },
      {
        label: 'zero auth_version',
        token: signRawLocalJwt({ sub: U_MULTI, tenant_id: ORG_A, auth_version: 0 }),
        expectedCode: 'AUTH_VERSION_INVALID',
      },
      {
        label: 'stale auth_version (1 < 2)',
        token: generateTestToken({ userId: U_MULTI, tenantId: ORG_A, authVersion: 1 }),
        expectedCode: 'AUTH_VERSION_STALE',
      },
      {
        label: 'future auth_version (3 > 2)',
        token: generateTestToken({ userId: U_MULTI, tenantId: ORG_A, authVersion: 3 }),
        expectedCode: 'AUTH_VERSION_STALE',
      },
    ];

    for (const c of cases) {
      const res = createMockResponse();
      const next = vi.fn();
      await authMiddleware(
        {
          headers: { authorization: `Bearer ${c.token}` },
          originalUrl: '/api/departments',
          url: '/api/departments',
          path: '/departments',
        } as unknown as Request,
        res,
        next
      );
      expect(res.statusCode, c.label).toBe(401);
      expect(res.body?.code, c.label).toBe(c.expectedCode);
      expect(next, c.label).not.toHaveBeenCalled();
    }
  });

  it('P3-REV-01: enforces per-organization org_auth_versions map, blocks post-reactivation replay, and ignores mutable getUser() app_metadata', async () => {
    // Multi-org JWT carrying org_auth_versions map: ORG_A=2, ORG_B=1
    const multiOrgJwt = generateTestToken({
      userId: U_MULTI,
      orgAuthVersions: { [ORG_A]: 2, [ORG_B]: 1 },
    });

    // Valid for ORG_A (v=2 === live 2)
    const resA = createMockResponse();
    const nextA = vi.fn();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${multiOrgJwt}`, 'x-organization-id': ORG_A },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      resA,
      nextA
    );
    expect(nextA).toHaveBeenCalledTimes(1);

    // Simulate deactivation (v=2 -> 3, inactive) followed by reactivation (v=3 -> 4, active) in ORG_A
    const mA = db.organizationMembers.get(`${ORG_A}:${U_MULTI}`)!;
    db.organizationMembers.set(`${ORG_A}:${U_MULTI}`, { ...mA, isActive: false, authVersion: 3 });
    const resDeact = createMockResponse();
    const nextDeact = vi.fn();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${multiOrgJwt}`, 'x-organization-id': ORG_A },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      resDeact,
      nextDeact
    );
    expect(resDeact.statusCode).toBe(403);
    expect(nextDeact).not.toHaveBeenCalled();

    // Reactivate in ORG_A (isActive=true, authVersion=4) -> old token STILL REJECTED (401 AUTH_VERSION_STALE)
    db.organizationMembers.set(`${ORG_A}:${U_MULTI}`, { ...mA, isActive: true, authVersion: 4 });
    const resReactReplay = createMockResponse();
    const nextReactReplay = vi.fn();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${multiOrgJwt}`, 'x-organization-id': ORG_A },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      resReactReplay,
      nextReactReplay
    );
    expect(resReactReplay.statusCode).toBe(401);
    expect(resReactReplay.body.code).toBe('AUTH_VERSION_STALE');
    expect(nextReactReplay).not.toHaveBeenCalled();

    // Meanwhile, ORG_B (v=1 === live 1) remains unaffected (zero cross-org bleed)
    const resB = createMockResponse();
    const nextB = vi.fn();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${multiOrgJwt}`, 'x-organization-id': ORG_B },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      resB,
      nextB
    );
    expect(nextB).toHaveBeenCalledTimes(1);

    // Supabase Auth path: JWT carries stale v=2 while mutable authData.user.app_metadata has v=4 -> MUST reject!
    const fakeSupabaseJwt = jwt.sign(
      {
        sub: U_MULTI,
        iss: 'https://mdonkcclybalmvathrez.supabase.co/auth/v1',
        app_metadata: { org_auth_versions: { [ORG_A]: 2 } },
      },
      'supabase-sim-secret',
      { algorithm: 'HS256', expiresIn: '1h' }
    );
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
      auth: {
        getUser: async () => ({
          data: {
            user: {
              id: U_MULTI,
              email: 'multi@p31.test',
              // Mutable live app_metadata claims 4, but frozen JWT has 2!
              app_metadata: { auth_version: 4, org_auth_versions: { [ORG_A]: 4 } },
            },
          },
          error: null,
        }),
      },
    } as any);

    const resSupa = createMockResponse();
    const nextSupa = vi.fn();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${fakeSupabaseJwt}`, 'x-organization-id': ORG_A },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      resSupa,
      nextSupa
    );
    expect(resSupa.statusCode).toBe(401);
    expect(resSupa.body.code).toBe('AUTH_VERSION_STALE');
    expect(nextSupa).not.toHaveBeenCalled();
  });

  it('P3-REV-01: switchOrganization and refreshToken bind current auth_version and preserve selected organization', async () => {
    const switched = await authService.switchOrganization(U_MULTI, ORG_B);
    const decodedSwitched = jwt.decode(switched.token) as jwt.JwtPayload;
    expect(decodedSwitched.tenant_id).toBe(ORG_B);
    expect(decodedSwitched.auth_version).toBe(1);
    expect(extractOrganizationAuthVersionClaim(decodedSwitched, ORG_B)).toEqual({ status: 'valid', version: 1 });

    // Bump ORG_B auth_version -> refreshToken re-mints token bound to ORG_B with new version (does not revert to ORG_A)
    const mB = db.organizationMembers.get(`${ORG_B}:${U_MULTI}`)!;
    db.organizationMembers.set(`${ORG_B}:${U_MULTI}`, { ...mB, authVersion: 5 });

    const refreshed = await authService.refreshToken(switched.token);
    const decodedRefreshed = jwt.decode(refreshed.token) as jwt.JwtPayload;
    expect(decodedRefreshed.tenant_id).toBe(ORG_B);
    expect(decodedRefreshed.auth_version).toBe(5);
  });

  // ----------------------------------------------------------------------------
  // P3-REV-03: Organization context conflict rejection
  // ----------------------------------------------------------------------------
  it('P3-REV-03: rejects token-vs-header conflicts, conflicting alias headers, malformed IDs, and duplicate headers', async () => {
    const tokenOrgA = generateTestToken({ userId: U_MULTI, tenantId: ORG_A, authVersion: 2 });

    // 1. Token ORG_A + x-organization-id ORG_B -> 403 ORGANIZATION_CONTEXT_CONFLICT
    const res1 = createMockResponse();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${tokenOrgA}`, 'x-organization-id': ORG_B },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      res1,
      vi.fn()
    );
    expect(res1.statusCode).toBe(403);
    expect(res1.body.code).toBe('ORGANIZATION_CONTEXT_CONFLICT');

    // 2. Token ORG_A + x-tenant-id ORG_B -> 403 ORGANIZATION_CONTEXT_CONFLICT
    const res2 = createMockResponse();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${tokenOrgA}`, 'x-tenant-id': ORG_B },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      res2,
      vi.fn()
    );
    expect(res2.statusCode).toBe(403);
    expect(res2.body.code).toBe('ORGANIZATION_CONTEXT_CONFLICT');

    // 3. Conflicting x-organization-id ORG_A + x-tenant-id ORG_B -> 400 ORGANIZATION_HEADER_CONFLICT
    const res3 = createMockResponse();
    await authMiddleware(
      {
        headers: {
          authorization: `Bearer ${tokenOrgA}`,
          'x-organization-id': ORG_A,
          'x-tenant-id': ORG_B,
        },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      res3,
      vi.fn()
    );
    expect(res3.statusCode).toBe(400);
    expect(res3.body.code).toBe('ORGANIZATION_HEADER_CONFLICT');

    // 4. Matching aliases x-organization-id ORG_A + x-tenant-id ORG_A + token ORG_A -> ALLOWED
    const res4 = createMockResponse();
    const next4 = vi.fn();
    await authMiddleware(
      {
        headers: {
          authorization: `Bearer ${tokenOrgA}`,
          'x-organization-id': ORG_A,
          'x-tenant-id': ORG_A,
        },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      res4,
      next4
    );
    expect(next4).toHaveBeenCalledTimes(1);

    // 5. Malformed organization identifier -> 400 INVALID_ORGANIZATION_ID
    const res5 = createMockResponse();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${tokenOrgA}`, 'x-organization-id': 'org; DROP TABLE' },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      res5,
      vi.fn()
    );
    expect(res5.statusCode).toBe(400);
    expect(res5.body.code).toBe('INVALID_ORGANIZATION_ID');

    // 6. Duplicate header array -> 400 INVALID_ORGANIZATION_ID
    const res6 = createMockResponse();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${tokenOrgA}`, 'x-organization-id': [ORG_A, ORG_B] },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      res6,
      vi.fn()
    );
    expect(res6.statusCode).toBe(400);
    expect(res6.body.code).toBe('INVALID_ORGANIZATION_ID');
  });

  // ----------------------------------------------------------------------------
  // P3-REV-04: Single-org fallback, exempt routes, and zero-membership rejection
  // ----------------------------------------------------------------------------
  it('P3-REV-04: resolves sole active org despite stale/null profile.tenantId, narrows exempt routes, and allows multi-org /api/auth/switch-organization', async () => {
    // 1. Single active membership with stale/inactive profile.tenantId -> resolves ORG_B
    const tokStale = generateTestToken({ userId: U_SINGLE_STALE, authVersion: 1 });
    const reqStale: any = {
      headers: { authorization: `Bearer ${tokStale}` },
      originalUrl: '/api/departments',
      url: '/api/departments',
      path: '/departments',
    };
    const nextStale = vi.fn();
    await authMiddleware(reqStale, createMockResponse(), nextStale);
    expect(nextStale).toHaveBeenCalledTimes(1);
    expect(reqStale.organization.id).toBe(ORG_B);

    // 2. Single active membership with null/empty profile.tenantId -> resolves ORG_A
    const tokNull = generateTestToken({ userId: U_SINGLE_NULL, authVersion: 1 });
    const reqNull: any = {
      headers: { authorization: `Bearer ${tokNull}` },
      originalUrl: '/api/departments',
      url: '/api/departments',
      path: '/departments',
    };
    const nextNull = vi.fn();
    await authMiddleware(reqNull, createMockResponse(), nextNull);
    expect(nextNull).toHaveBeenCalledTimes(1);
    expect(reqNull.organization.id).toBe(ORG_A);

    // 3. Zero memberships -> 403 ORGANIZATION_ACCESS_DENIED
    const tokZero = generateTestToken({ userId: U_ZERO, authVersion: 1 });
    const resZero = createMockResponse();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${tokZero}` },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      resZero,
      vi.fn()
    );
    expect(resZero.statusCode).toBe(403);
    expect(resZero.body.code).toBe('ORGANIZATION_ACCESS_DENIED');

    // 4. Multi-org user calling exempt /api/auth/switch-organization without header -> allowed with selectionPending & empty tenant
    const tokMultiNoOrg = generateTestToken({ userId: U_MULTI, orgAuthVersions: { [ORG_A]: 2, [ORG_B]: 1 } });
    const reqSwitch: any = {
      headers: { authorization: `Bearer ${tokMultiNoOrg}` },
      originalUrl: '/api/auth/switch-organization',
      baseUrl: '/api/auth',
      path: '/switch-organization',
    };
    const nextSwitch = vi.fn();
    await authMiddleware(reqSwitch, createMockResponse(), nextSwitch);
    expect(nextSwitch).toHaveBeenCalledTimes(1);
    expect(reqSwitch.user.organizationId).toBe('');
    expect(reqSwitch.organization).toBeUndefined();

    // 5. Narrow exempt-route matching
    expect(isOrganizationSelectionExemptRoute({ originalUrl: '/api/auth/me' } as Request)).toBe(true);
    expect(isOrganizationSelectionExemptRoute({ originalUrl: '/api/auth/me?foo=1' } as Request)).toBe(true);
    expect(isOrganizationSelectionExemptRoute({ originalUrl: '/api/auth/switch-organization' } as Request)).toBe(true);
    expect(isOrganizationSelectionExemptRoute({ originalUrl: '/api/auth/logout' } as Request)).toBe(true);
    expect(isOrganizationSelectionExemptRoute({ baseUrl: '/api/auth', path: '/me', originalUrl: '' } as Request)).toBe(true);
    // Lookalikes and non-auth /me MUST NOT be exempt
    expect(isOrganizationSelectionExemptRoute({ originalUrl: '/api/auth/me-settings' } as Request)).toBe(false);
    expect(isOrganizationSelectionExemptRoute({ originalUrl: '/api/users/me', baseUrl: '/api/users', path: '/me' } as Request)).toBe(false);
    expect(isOrganizationSelectionExemptRoute({ originalUrl: '/me', baseUrl: '', path: '/me' } as Request)).toBe(false);
  });

  // ----------------------------------------------------------------------------
  // P3-REV-06: Invalid database auth_version fails closed (never defaults to 1)
  // ----------------------------------------------------------------------------
  it('P3-REV-06: invalid database auth_version (0/null/negative) fails closed instead of defaulting to 1', async () => {
    const token = generateTestToken({ userId: U_BAD_DB_VER, tenantId: ORG_A, authVersion: 1 });
    const res = createMockResponse();
    const next = vi.fn();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${token}` },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      res,
      next
    );
    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe('AUTH_VERSION_INVALID');
    expect(next).not.toHaveBeenCalled();
  });

  // ----------------------------------------------------------------------------
  // P3-REV-02: Partition halt on failure, unrelated event isolation, worker lifecycle
  // ----------------------------------------------------------------------------
  it('P3-REV-02: halts partition on v=2 failure so v=3 is deferred, isolates unrelated partitions, ignores non-versioned events for watermarks, and supports start/stop lifecycle', async () => {
    const logs: string[] = [];
    const logger = {
      info: (e: string) => logs.push(`info:${e}`),
      warn: (e: string) => logs.push(`warn:${e}`),
      error: (e: string) => logs.push(`error:${e}`),
    };
    const consumer = new AuthInvalidationOutboxService({
      workerId: 'worker-p31',
      maxRetries: 3,
      pollIntervalMs: 60000,
      logger,
    });

    const deliveredWatermarks: string[] = [];
    consumer.registerListener((w) => {
      if (w.organizationId === ORG_A && w.userId === U_MULTI && w.authVersion === 2) {
        throw new Error('Transient downstream error on v=2');
      }
      deliveredWatermarks.push(`${w.organizationId}:${w.userId}:v${w.authVersion}`);
    });

    const claimedRows: AuthInvalidationOutboxRow[] = [
      {
        id: 1,
        organization_id: ORG_A,
        event_type: 'ORGANIZATION_MEMBER_DEACTIVATED',
        aggregate_type: 'USER',
        aggregate_id: U_MULTI,
        payload: { membership_id: 'm1', organization_id: ORG_A, user_id: U_MULTI, is_active: false, auth_version: 2 },
        delivery_status: 'PROCESSING',
        claim_token: '66000000-0000-4000-8000-000000000001',
        retry_count: 0,
        created_at: '2026-12-02T10:00:01Z',
      },
      {
        id: 2,
        organization_id: ORG_A,
        event_type: 'ORGANIZATION_MEMBER_REACTIVATED',
        aggregate_type: 'USER',
        aggregate_id: U_MULTI,
        payload: { membership_id: 'm1', organization_id: ORG_A, user_id: U_MULTI, is_active: true, auth_version: 3 },
        delivery_status: 'PROCESSING',
        claim_token: '66000000-0000-4000-8000-000000000002',
        retry_count: 0,
        created_at: '2026-12-02T10:00:02Z',
      },
      // Unrelated partition (ORG_B) must still succeed!
      {
        id: 3,
        organization_id: ORG_B,
        event_type: 'ORGANIZATION_MEMBER_DEACTIVATED',
        aggregate_type: 'USER',
        aggregate_id: U_SINGLE_STALE,
        payload: { membership_id: 'm2', organization_id: ORG_B, user_id: U_SINGLE_STALE, is_active: false, auth_version: 2 },
        delivery_status: 'PROCESSING',
        claim_token: '66000000-0000-4000-8000-000000000003',
        retry_count: 0,
        created_at: '2026-12-02T10:00:03Z',
      },
      // Payload-less legacy USER event must NOT fabricate a synthetic watermark
      {
        id: 4,
        organization_id: ORG_B,
        event_type: 'USER_ROLE_ASSIGNED',
        aggregate_type: 'USER',
        aggregate_id: U_SINGLE_NULL,
        payload: {},
        delivery_status: 'PROCESSING',
        claim_token: '66000000-0000-4000-8000-000000000004',
        retry_count: 0,
        created_at: '2026-12-02T10:00:04Z',
      },
    ];

    const releasedIds: number[] = [];
    const completeCalls: any[] = [];
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
      rpc: async (fn: string, params: any) => {
        if (fn === 'rpc_claim_auth_invalidation_outbox') {
          return { data: claimedRows, error: null };
        }
        if (fn === 'rpc_verify_auth_invalidation_outbox_claim') {
          return {
            data: { valid: true, already_processed: false, skipped_stale: false },
            error: null,
          };
        }
        if (fn === 'rpc_fail_auth_invalidation_outbox_event') {
          return {
            data: { updated: true, delivery_status: 'FAILED', retry_count: 1, next_retry_at: '2026-12-02T10:00:10Z' },
            error: null,
          };
        }
        if (fn === 'rpc_release_auth_invalidation_outbox_claim') {
          releasedIds.push(params.p_event_id);
          return { data: { released: true }, error: null };
        }
        if (fn === 'rpc_complete_auth_invalidation_outbox_event') {
          completeCalls.push(params);
          return { data: { completed: true, skipped_stale: false, watermark_version: params.p_auth_version }, error: null };
        }
        if (fn === 'rpc_replay_dead_letter_outbox_event') {
          return { data: { replayed: true, event_id: params.p_event_id, organization_id: params.p_organization_id }, error: null };
        }
        return { data: null, error: null };
      },
    } as any);

    const res = await consumer.pollPendingEvents(50);
    expect(res).toEqual({
      fetched: 4,
      delivered: 2,
      skippedStale: 0,
      failed: 1,
      deadLettered: 0,
      deferredByPartitionHalt: 1,
    });
    // v=3 (id=2) was deferred and released, NEVER delivered past failed v=2!
    expect(releasedIds).toEqual([2]);
    expect(consumer.getWatermark(ORG_A, U_MULTI)).toBeUndefined();
    // Unrelated partition ORG_B succeeded
    expect(consumer.getWatermark(ORG_B, U_SINGLE_STALE)?.authVersion).toBe(2);
    // Payload-less event (id=4) completed with p_apply_watermark = false and did NOT fabricate a watermark
    const nonVersionedCall = completeCalls.find((c) => c.p_event_id === 4);
    expect(nonVersionedCall.p_apply_watermark).toBe(false);
    expect(consumer.getWatermark(ORG_B, U_SINGLE_NULL)).toBeUndefined();

    // Dead-letter replay API
    const replay = await consumer.replayDeadLetterEvent(99, ORG_A);
    expect(replay.replayed).toBe(true);

    // Idempotent start() and graceful stop()
    consumer.start();
    consumer.start(); // second call is a no-op
    expect(consumer.isRunning()).toBe(true);
    await consumer.stop();
    expect(consumer.isRunning()).toBe(false);
    expect(logs.filter((l) => l === 'info:worker_started')).toHaveLength(1);
    expect(logs).toContain('info:worker_stopped');
  });

  // ----------------------------------------------------------------------------
  // P3-REV-05: Client IP normalization & untrusted X-Forwarded-For rejection
  // ----------------------------------------------------------------------------
  it('P3-REV-05: validates/normalizes IPv4 & IPv6 for PostgreSQL INET and ignores raw X-Forwarded-For', () => {
    expect(normalizeClientIp('192.0.2.42')).toBe('192.0.2.42');
    expect(normalizeClientIp('2001:db8::1')).toBe('2001:db8::1');
    expect(normalizeClientIp('::ffff:192.0.2.10')).toBe('192.0.2.10');
    expect(normalizeClientIp('[::1]')).toBe('::1');
    expect(normalizeClientIp('fe80::1%eth0')).toBe('fe80::1');
    expect(normalizeClientIp('not-an-ip')).toBeNull();
    expect(normalizeClientIp('1.2.3.4, 5.6.7.8')).toBeNull();
    expect(normalizeClientIp('')).toBeNull();
    expect(normalizeClientIp(null)).toBeNull();

    // Untrusted spoofed X-Forwarded-For is ignored; uses Express req.ip
    const reqDirect = {
      headers: { 'x-forwarded-for': 'not-an-ip, 203.0.113.9' },
      ip: '10.0.0.5',
    } as unknown as Request;
    expect(resolveClientIp(reqDirect)).toBe('10.0.0.5');

    // Malformed req.ip returns null (never triggers PG 22P02)
    const reqMalformed = {
      headers: { 'x-forwarded-for': 'evil-header' },
      ip: 'invalid-ip',
    } as unknown as Request;
    expect(resolveClientIp(reqMalformed)).toBeNull();
  });

  // ----------------------------------------------------------------------------
  // P3-REV-07: Search filtering executes in SQL before pagination
  // ----------------------------------------------------------------------------
  it('P3-REV-07: applies sanitized search predicate before pagination and preserves filtered total', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevHosted = process.env.RUN_HOSTED_SUPABASE_TESTS;
    process.env.NODE_ENV = 'production';
    process.env.RUN_HOSTED_SUPABASE_TESTS = 'true';

    const callOrder: string[] = [];
    let capturedOrExpr = '';
    let capturedOrOpts: any = null;

    const chain: any = {
      select: () => {
        callOrder.push('select');
        return chain;
      },
      eq: () => {
        callOrder.push('eq');
        return chain;
      },
      or: (expr: string, opts: any) => {
        callOrder.push('or');
        capturedOrExpr = expr;
        capturedOrOpts = opts;
        return chain;
      },
      order: () => {
        callOrder.push('order');
        return chain;
      },
      range: async () => {
        callOrder.push('range');
        return {
          data: [
            {
              id: 'm-55',
              organization_id: ORG_A,
              user_id: 'u-55',
              role_id: null,
              department_id: null,
              is_owner: false,
              is_active: true,
              auth_version: 1,
              deactivated_at: null,
              deactivated_by: null,
              deactivation_reason: null,
              created_at: '2026-12-02T00:00:00Z',
              updated_at: '2026-12-02T00:00:00Z',
              profiles: { id: 'u-55', full_name: 'Zara Beyond Page One', email: 'zara@p31.test', is_active: true },
              roles: null,
              departments: null,
            },
          ],
          error: null,
          count: 1,
        };
      },
    };

    try {
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        from: () => chain,
      } as any);

      const res = await organizationMemberService.listOrganizationMembers(ORG_A, {
        search: 'Zara,id.eq.1',
        limit: 10,
        offset: 0,
      });

      expect(callOrder.indexOf('or')).toBeGreaterThan(-1);
      expect(callOrder.indexOf('or')).toBeLessThan(callOrder.indexOf('range'));
      // Commas stripped so PostgREST OR-filter injection cannot occur
      expect(capturedOrExpr).toBe('full_name.ilike.%zaraid.eq.1%,email.ilike.%zaraid.eq.1%');
      expect(capturedOrOpts).toEqual({ referencedTable: 'profiles' });
      expect(res.total).toBe(1);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].fullName).toBe('Zara Beyond Page One');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      process.env.RUN_HOSTED_SUPABASE_TESTS = prevHosted;
    }
  });
});
