// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P3.2: TARGETED P3.1 ACCEPTANCE REMEDIATION SUITE
// File: tests/module3-phase-p3-2-remediation.test.ts
// Covers:
//   - P3.2-A (P3.1-REV-01): Production JWT & organization-switch consistency
//   - P3.2-B (P3.1-REV-02): Consumer pre-listener fencing & dedup ordering
//   - P3.2-D (P3.1-REV-04): Search sanitization, wildcard escaping, deterministic pagination
// ==============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import jwt from 'jsonwebtoken';
import type { Request, Response } from 'express';
import { db } from '../src/server/db/repository.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import {
  authMiddleware,
  generateTestToken,
} from '../src/server/middleware/auth.middleware.js';
import { authController } from '../src/features/auth/auth.controller.js';
import { authService } from '../src/features/auth/auth.service.js';
import {
  AuthInvalidationOutboxService,
  type AuthInvalidationOutboxRow,
} from '../src/features/organizations/auth-invalidation-outbox.service.js';
import {
  organizationMemberService,
  sanitizePostgrestIlikeTerm,
} from '../src/features/organization-members/organization-member.service.js';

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

function makeSupabaseLikeJwt(claims: Record<string, any>): string {
  return jwt.sign(
    {
      iss: 'https://mdonkcclybalmvathrez.supabase.co/auth/v1',
      aud: 'authenticated',
      ...claims,
    },
    'mock-supabase-signing-secret',
    { algorithm: 'HS256', expiresIn: '1h' }
  );
}

describe('Module 3 Phase P3.2 — Targeted P3.1 Acceptance Remediation', () => {
  const ORG_A = '71000000-0000-4000-8000-000000000001';
  const ORG_B = '71000000-0000-4000-8000-000000000002';
  const ORG_C = '71000000-0000-4000-8000-000000000003';
  const U_MULTI = '72000000-0000-4000-8000-000000000001';
  const origNodeEnv = process.env.NODE_ENV;
  const origHosted = process.env.RUN_HOSTED_SUPABASE_TESTS;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.NODE_ENV = 'test';
    delete process.env.RUN_HOSTED_SUPABASE_TESTS;
  });

  afterEach(() => {
    process.env.NODE_ENV = origNodeEnv;
    if (origHosted === undefined) {
      delete process.env.RUN_HOSTED_SUPABASE_TESTS;
    } else {
      process.env.RUN_HOSTED_SUPABASE_TESTS = origHosted;
    }
    vi.restoreAllMocks();
  });

  // ============================================================================
  // P3.2-A (P3.1-REV-01): Production JWT Issuance & Organization Switch
  // ============================================================================
  describe('P3.2-A (P3.1-REV-01): Production JWT & Organization Switch Consistency', () => {
    function mockProductionSupabase(supabaseJwt: string, refreshedJwt?: string) {
      const organizations: Record<string, any> = {
        [ORG_A]: {
          id: ORG_A,
          name: 'Prod Org A',
          code: 'PA',
          slug: 'prod-org-a',
          is_active: true,
          status: 'Active',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
        [ORG_B]: {
          id: ORG_B,
          name: 'Prod Org B',
          code: 'PB',
          slug: 'prod-org-b',
          is_active: true,
          status: 'Active',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
        [ORG_C]: {
          id: ORG_C,
          name: 'Prod Org C (No Membership)',
          code: 'PC',
          slug: 'prod-org-c',
          is_active: true,
          status: 'Active',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
      };

      const memberships: Record<string, any> = {
        [ORG_A]: {
          id: '73000000-0000-4000-8000-000000000001',
          organization_id: ORG_A,
          user_id: U_MULTI,
          role_id: null,
          department_id: null,
          is_owner: false,
          is_active: true,
          auth_version: 2,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
        [ORG_B]: {
          id: '73000000-0000-4000-8000-000000000002',
          organization_id: ORG_B,
          user_id: U_MULTI,
          role_id: null,
          department_id: null,
          is_owner: false,
          is_active: true,
          auth_version: 4,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
      };

      const profileRow = {
        id: U_MULTI,
        full_name: 'Prod Multi User',
        email: 'multi@prod.test',
        organization_id: ORG_A,
        is_active: true,
        is_organization_admin: false,
        is_super_admin: false,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };

      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        auth: {
          getUser: async (tok: string) => {
            if (tok !== supabaseJwt && tok !== refreshedJwt) {
              return { data: { user: null }, error: { message: 'Invalid token' } };
            }
            return {
              data: { user: { id: U_MULTI, email: 'multi@prod.test', app_metadata: {} } },
              error: null,
            };
          },
        },
        rpc: async (fn: string) => {
          if (fn === 'get_user_effective_permissions') {
            return { data: ['Department.View'], error: null };
          }
          return { data: null, error: null };
        },
        from: (table: string) => {
          if (table === 'profiles') {
            return {
              select: () => ({
                eq: () => ({
                  single: async () => ({ data: profileRow, error: null }),
                  maybeSingle: async () => ({ data: profileRow, error: null }),
                }),
              }),
            };
          }
          if (table === 'organizations') {
            return {
              select: () => ({
                eq: (_col: string, id: string) => ({
                  maybeSingle: async () => ({ data: organizations[id] ?? null, error: null }),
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
                      return Promise.resolve({ data: Object.values(memberships), error: null });
                    }
                    return {
                      maybeSingle: async () => ({
                        data: val2 === U_MULTI ? (memberships[val1] ?? null) : null,
                        error: null,
                      }),
                    };
                  },
                }),
              }),
            };
          }
          if (table === 'user_roles') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({ data: null, error: null }),
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
            }),
          };
        },
      } as any);

      const mockAnonClient = {
        auth: {
          refreshSession: async ({ refresh_token }: { refresh_token: string }) => {
            if (refresh_token === 'valid-prod-refresh' && refreshedJwt) {
              return {
                data: {
                  user: { id: U_MULTI, email: 'multi@prod.test' },
                  session: {
                    access_token: refreshedJwt,
                    refresh_token: 'rotated-prod-refresh',
                  },
                },
                error: null,
              };
            }
            return { data: { user: null, session: null }, error: { message: 'Invalid refresh token' } };
          },
        },
      } as any;
      vi.spyOn(supabaseModule, 'getSupabaseAnonClient').mockReturnValue(mockAnonClient);
      vi.spyOn(supabaseModule, 'createStatelessSupabaseAnonClient').mockReturnValue(mockAnonClient);
    }

    it('prohibits generateTestToken() in production', () => {
      process.env.NODE_ENV = 'production';
      expect(() => generateTestToken({ userId: U_MULTI, tenantId: ORG_A, authVersion: 2 })).toThrow(
        /prohibited in production/i
      );
    });

    it('production switchOrganization and /api/auth/me never invoke generateTestToken and remain accepted by authMiddleware', async () => {
      process.env.NODE_ENV = 'production';
      const prodJwt = makeSupabaseLikeJwt({
        sub: U_MULTI,
        email: 'multi@prod.test',
        app_metadata: {
          org_auth_versions: { [ORG_A]: 2, [ORG_B]: 4 },
        },
      });
      mockProductionSupabase(prodJwt);

      // 1. GET /api/auth/me with verified Supabase Bearer token succeeds without calling generateTestToken()
      const meRes = createMockResponse();
      await authController.me(
        {
          headers: { authorization: `Bearer ${prodJwt}` },
          user: { userId: U_MULTI, organizationId: ORG_A, tenantId: ORG_A },
        } as unknown as Request,
        meRes
      );
      expect(meRes.statusCode).toBe(200);
      expect(meRes.body.user.token).toBe(prodJwt);
      expect(meRes.body.user.organizationId).toBe(ORG_A);

      // 2. POST /api/auth/switch-organization to ORG_B returns the verified Supabase JWT (never local HS256)
      const switchRes = createMockResponse();
      await authController.switchOrganization(
        {
          headers: { authorization: `Bearer ${prodJwt}` },
          user: { userId: U_MULTI, organizationId: '', tenantId: '' },
          body: { organizationId: ORG_B },
        } as unknown as Request,
        switchRes
      );
      expect(switchRes.statusCode).toBe(200);
      expect(switchRes.body.token).toBe(prodJwt);
      expect(switchRes.body.organization.id).toBe(ORG_B);

      // 3. Returned token is accepted by ACTUAL production authMiddleware for ORG_B
      const mwReq: any = {
        headers: {
          authorization: `Bearer ${switchRes.body.token}`,
          'x-organization-id': ORG_B,
        },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      };
      const mwRes = createMockResponse();
      const next = vi.fn();
      await authMiddleware(mwReq, mwRes, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(mwReq.organization.id).toBe(ORG_B);
      expect(mwReq.user.authVersion).toBe(4);
    });

    it('production switchOrganization with refreshToken uses Supabase refreshSession() and validates target org claims', async () => {
      process.env.NODE_ENV = 'production';
      const oldJwt = makeSupabaseLikeJwt({
        sub: U_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_B]: 1 } },
      });
      const refreshedJwt = makeSupabaseLikeJwt({
        sub: U_MULTI,
        app_metadata: { org_auth_versions: { [ORG_A]: 2, [ORG_B]: 4 } },
      });
      mockProductionSupabase(oldJwt, refreshedJwt);

      // Without refreshToken, stale ORG_B claim (1 vs live 4) is rejected fail-closed
      await expect(authService.switchOrganization(U_MULTI, ORG_B, oldJwt)).rejects.toMatchObject({
        statusCode: 401,
        code: 'AUTH_VERSION_STALE',
      });

      // With refreshToken, Supabase refreshSession mints fresh JWT with ORG_B=4
      const switched = await authService.switchOrganization(U_MULTI, ORG_B, oldJwt, 'valid-prod-refresh');
      expect(switched.token).toBe(refreshedJwt);
      expect(switched.organization.id).toBe(ORG_B);
    });

    it('production switchOrganization rejects missing membership, missing session token, and conflicting singular-org token', async () => {
      process.env.NODE_ENV = 'production';
      const singleOrgBoundJwt = makeSupabaseLikeJwt({
        sub: U_MULTI,
        app_metadata: {
          organization_id: ORG_A,
          auth_version: 2,
          org_auth_versions: { [ORG_A]: 2, [ORG_B]: 4 },
        },
      });
      mockProductionSupabase(singleOrgBoundJwt);

      // 1. Target org without membership -> 403
      await expect(authService.switchOrganization(U_MULTI, ORG_C, singleOrgBoundJwt)).rejects.toMatchObject({
        statusCode: 403,
        code: 'ORGANIZATION_ACCESS_DENIED',
      });

      // 2. Missing production session token -> 401 SESSION_TOKEN_REQUIRED (never falls back to generateTestToken)
      await expect(authService.switchOrganization(U_MULTI, ORG_B)).rejects.toMatchObject({
        statusCode: 401,
        code: 'SESSION_TOKEN_REQUIRED',
      });

      // 3. Conflicting singular organization_id claim -> 409 TOKEN_REFRESH_REQUIRED
      await expect(authService.switchOrganization(U_MULTI, ORG_B, singleOrgBoundJwt)).rejects.toMatchObject({
        statusCode: 409,
        code: 'TOKEN_REFRESH_REQUIRED',
      });

      // 4. resolveUserSession without accessToken in production -> 401 SESSION_TOKEN_REQUIRED
      await expect(authService.resolveUserSession(U_MULTI, undefined, ORG_A)).rejects.toMatchObject({
        statusCode: 401,
        code: 'SESSION_TOKEN_REQUIRED',
      });
    });
  });

  // ============================================================================
  // P3.2-B (P3.1-REV-02): Consumer Pre-Listener Ownership & Dedup Verification
  // ============================================================================
  describe('P3.2-B (P3.1-REV-02): Outbox Consumer Pre-Listener Fencing & Deduplication', () => {
    const sampleRow: AuthInvalidationOutboxRow = {
      id: 501,
      organization_id: ORG_A,
      event_type: 'ORGANIZATION_MEMBER_DEACTIVATED',
      aggregate_type: 'USER',
      aggregate_id: U_MULTI,
      payload: {
        membership_id: '73000000-0000-4000-8000-000000000001',
        organization_id: ORG_A,
        user_id: U_MULTI,
        is_active: false,
        auth_version: 2,
      },
      delivery_status: 'PROCESSING',
      claim_token: '88000000-0000-4000-8000-000000000501',
      claim_generation: 1,
      retry_count: 0,
      created_at: '2026-12-04T10:00:00Z',
    };

    it('never executes listeners when durable claim verification reports OWNERSHIP_LOST or LEASE_EXPIRED', async () => {
      for (const reason of ['OWNERSHIP_LOST', 'LEASE_EXPIRED']) {
        const consumer = new AuthInvalidationOutboxService({ workerId: 'worker-stale' });
        const listenerSpy = vi.fn();
        consumer.registerListener(listenerSpy);

        const completeSpy = vi.fn();
        const failSpy = vi.fn();
        vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
          rpc: async (fn: string, params: any) => {
            if (fn === 'rpc_claim_auth_invalidation_outbox') {
              return { data: [sampleRow], error: null };
            }
            if (fn === 'rpc_verify_auth_invalidation_outbox_claim') {
              return { data: { valid: false, reason }, error: null };
            }
            if (fn === 'rpc_complete_auth_invalidation_outbox_event') {
              completeSpy(params);
            }
            if (fn === 'rpc_fail_auth_invalidation_outbox_event') {
              failSpy(params);
            }
            return { data: null, error: null };
          },
        } as any);

        const summary = await consumer.pollPendingEvents(10);
        expect(listenerSpy, reason).not.toHaveBeenCalled();
        expect(completeSpy, reason).not.toHaveBeenCalled();
        expect(failSpy, reason).not.toHaveBeenCalled();
        expect(summary.delivered, reason).toBe(0);
      }
    });

    it('does not execute listener twice when durable deduplication says event is already processed', async () => {
      const consumer = new AuthInvalidationOutboxService({ workerId: 'worker-dedup' });
      const listenerSpy = vi.fn();
      consumer.registerListener(listenerSpy);

      let completedToken = '';
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        rpc: async (fn: string, params: any) => {
          if (fn === 'rpc_claim_auth_invalidation_outbox') {
            return { data: [sampleRow], error: null };
          }
          if (fn === 'rpc_verify_auth_invalidation_outbox_claim') {
            return { data: { valid: true, already_processed: true, skipped_stale: false }, error: null };
          }
          if (fn === 'rpc_complete_auth_invalidation_outbox_event') {
            completedToken = params.p_claim_token;
            return { data: { completed: true, skipped_stale: true, watermark_version: 2 }, error: null };
          }
          return { data: null, error: null };
        },
      } as any);

      const summary = await consumer.pollPendingEvents(10);
      expect(listenerSpy).not.toHaveBeenCalled();
      expect(completedToken).toBe(sampleRow.claim_token);
      expect(summary.skippedStale).toBe(1);
      expect(summary.delivered).toBe(0);
    });

    it('listener failure never marks event delivered and passes claim_token to rpc_fail', async () => {
      const consumer = new AuthInvalidationOutboxService({ workerId: 'worker-fail', maxRetries: 3 });
      consumer.registerListener(() => {
        throw new Error('Downstream cache timeout');
      });

      const completeSpy = vi.fn();
      const failCalls: any[] = [];
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
        rpc: async (fn: string, params: any) => {
          if (fn === 'rpc_claim_auth_invalidation_outbox') {
            return { data: [sampleRow], error: null };
          }
          if (fn === 'rpc_verify_auth_invalidation_outbox_claim') {
            return { data: { valid: true, already_processed: false, skipped_stale: false }, error: null };
          }
          if (fn === 'rpc_complete_auth_invalidation_outbox_event') {
            completeSpy(params);
            return { data: { completed: true }, error: null };
          }
          if (fn === 'rpc_fail_auth_invalidation_outbox_event') {
            failCalls.push(params);
            return {
              data: { updated: true, delivery_status: 'FAILED', retry_count: 1, next_retry_at: '2026-12-04T10:00:10Z' },
              error: null,
            };
          }
          return { data: null, error: null };
        },
      } as any);

      const summary = await consumer.pollPendingEvents(10);
      expect(completeSpy).not.toHaveBeenCalled();
      expect(failCalls).toHaveLength(1);
      expect(failCalls[0].p_claim_token).toBe(sampleRow.claim_token);
      expect(summary.failed).toBe(1);
      expect(summary.delivered).toBe(0);
    });
  });

  // ============================================================================
  // P3.2-D (P3.1-REV-04): Search Sanitization & Deterministic Pagination
  // ============================================================================
  describe('P3.2-D (P3.1-REV-04): Member Search Sanitization & Deterministic Pagination', () => {
    it('escapes LIKE wildcards (% and _), strips filter syntax, and rejects metacharacter-only inputs cleanly', () => {
      expect(sanitizePostgrestIlikeTerm('alice')).toBe('alice');
      expect(sanitizePostgrestIlikeTerm('john_doe')).toBe('john\\_doe');
      expect(sanitizePostgrestIlikeTerm('50% bonus')).toBe('50\\% bonus');
      expect(sanitizePostgrestIlikeTerm('alice(admin)')).toBe('aliceadmin');
      expect(sanitizePostgrestIlikeTerm('%%%')).toBe('');
      expect(sanitizePostgrestIlikeTerm('___')).toBe('');
      expect(sanitizePostgrestIlikeTerm('()')).toBe('');
      expect(sanitizePostgrestIlikeTerm(',,,***')).toBe('');
    });

    it('returns empty result (never unfiltered list) for metacharacter-only search and applies deterministic id tie-breaker in live SQL query', async () => {
      process.env.NODE_ENV = 'production';
      process.env.RUN_HOSTED_SUPABASE_TESTS = 'true';

      const fromSpy = vi.fn();
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ from: fromSpy } as any);

      // 1. Metacharacter-only inputs MUST return { items: [], total: 0 } without issuing an unfiltered query
      for (const badSearch of ['%%%', '()', '___', ',,,']) {
        const res = await organizationMemberService.listOrganizationMembers(ORG_A, {
          search: badSearch,
          limit: 10,
          offset: 0,
        });
        expect(res, badSearch).toEqual({ items: [], total: 0 });
      }
      expect(fromSpy).not.toHaveBeenCalled();

      // 2. Underscore & percent search escapes wildcards before pagination and applies (created_at ASC, id ASC)
      const orderCalls: Array<[string, any]> = [];
      let capturedOr = '';
      let capturedOrgFilter = '';
      const chain: any = {
        select: () => chain,
        eq: (col: string, val: string) => {
          if (col === 'organization_id') capturedOrgFilter = val;
          return chain;
        },
        or: (expr: string) => {
          capturedOr = expr;
          return chain;
        },
        order: (col: string, opts: any) => {
          orderCalls.push([col, opts]);
          return chain;
        },
        range: async () => ({ data: [], error: null, count: 0 }),
      };
      fromSpy.mockReturnValue(chain);

      await organizationMemberService.listOrganizationMembers(ORG_A, {
        search: 'dev_ops%1(test)',
        limit: 10,
        offset: 0,
      });

      expect(capturedOrgFilter).toBe(ORG_A);
      expect(capturedOr).toBe('full_name.ilike.%dev\\_ops\\%1test%,email.ilike.%dev\\_ops\\%1test%');
      expect(orderCalls).toEqual([
        ['created_at', { ascending: true }],
        ['id', { ascending: true }],
      ]);

      // 3. Empty and whitespace-only search omit .or() and return normal paginated list
      orderCalls.length = 0;
      capturedOr = '';
      await organizationMemberService.listOrganizationMembers(ORG_A, {
        search: '   ',
        limit: 10,
        offset: 0,
      });
      expect(capturedOr).toBe('');
      expect(orderCalls).toEqual([
        ['created_at', { ascending: true }],
        ['id', { ascending: true }],
      ]);
    });

    it('produces stable pagination across identical created_at timestamps, literal _/% matching, and strict cross-org isolation', async () => {
      const sameTime = new Date('2026-12-01T00:00:00.000Z');
      const members = [
        { mid: '75000000-0000-4000-8000-000000000003', uid: '76000000-0000-4000-8000-000000000003', org: ORG_A, name: 'john_doe', email: 'john_doe@a.test' },
        { mid: '75000000-0000-4000-8000-000000000001', uid: '76000000-0000-4000-8000-000000000001', org: ORG_A, name: 'johnXdoe', email: 'johnxdoe@a.test' },
        { mid: '75000000-0000-4000-8000-000000000002', uid: '76000000-0000-4000-8000-000000000002', org: ORG_A, name: 'alice 50%', email: 'alice@a.test' },
        { mid: '75000000-0000-4000-8000-000000000004', uid: '76000000-0000-4000-8000-000000000004', org: ORG_B, name: 'john_doe', email: 'john_doe@b.test' },
      ];

      for (const m of members) {
        db.profiles.set(m.uid, {
          id: m.uid,
          tenantId: m.org,
          departmentId: null,
          fullName: m.name,
          email: m.email,
          isTenantAdmin: false,
          isSuperAdmin: false,
          isActive: true,
          createdAt: sameTime,
          updatedAt: sameTime,
        });
        db.organizationMembers.set(`${m.org}:${m.uid}`, {
          id: m.mid,
          organizationId: m.org,
          userId: m.uid,
          isOwner: false,
          isActive: true,
          authVersion: 1,
          createdAt: sameTime,
          updatedAt: sameTime,
        });
      }

      // 1. Literal underscore search matches john_doe ONLY (not johnXdoe) and isolates ORG_A from ORG_B
      const underRes = await organizationMemberService.listOrganizationMembers(ORG_A, { search: 'john_doe' });
      expect(underRes.total).toBe(1);
      expect(underRes.items.map((i) => i.membershipId)).toEqual(['75000000-0000-4000-8000-000000000003']);

      // 2. Literal percent search matches alice 50% ONLY
      const pctRes = await organizationMemberService.listOrganizationMembers(ORG_A, { search: '50%' });
      expect(pctRes.total).toBe(1);
      expect(pctRes.items[0].fullName).toBe('alice 50%');

      // 3. Metacharacter-only search returns 0 items
      const metaRes = await organizationMemberService.listOrganizationMembers(ORG_A, { search: '%%%' });
      expect(metaRes).toEqual({ items: [], total: 0 });

      // 4. Deterministic pagination with identical created_at (ordered by membershipId ASC)
      const page1a = await organizationMemberService.listOrganizationMembers(ORG_A, { limit: 2, offset: 0 });
      const page1b = await organizationMemberService.listOrganizationMembers(ORG_A, { limit: 2, offset: 0 });
      const page2 = await organizationMemberService.listOrganizationMembers(ORG_A, { limit: 2, offset: 2 });

      expect(page1a.total).toBe(3);
      expect(page1a.items.map((i) => i.membershipId)).toEqual([
        '75000000-0000-4000-8000-000000000001',
        '75000000-0000-4000-8000-000000000002',
      ]);
      expect(page1b.items.map((i) => i.membershipId)).toEqual(page1a.items.map((i) => i.membershipId));
      expect(page2.items.map((i) => i.membershipId)).toEqual(['75000000-0000-4000-8000-000000000003']);
    });
  });
});
