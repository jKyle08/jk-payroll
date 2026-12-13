// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P3: BACKEND CUTOVER, RUNTIME AUTH_VERSION,
// OUTBOX CONSUMER & P1-REV-04 MULTI-ORG SELECTION SECURITY SUITE
// File: tests/module3-phase-p3-backend-cutover.test.ts
// ==============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import { db } from '../src/server/db/repository.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import { authMiddleware, generateTestToken } from '../src/server/middleware/auth.middleware.js';
import {
  deactivateOrganizationMemberSchema,
  reactivateOrganizationMemberSchema,
} from '../src/features/organization-members/organization-member.schema.js';
import { organizationMemberController } from '../src/features/organization-members/organization-member.controller.js';
import { requireExplicitOrganizationLifecyclePermission } from '../src/features/organization-members/organization-member.routes.js';
import {
  AuthInvalidationOutboxService,
  authInvalidationOutboxService,
  type AuthInvalidationOutboxRow,
} from '../src/features/organizations/auth-invalidation-outbox.service.js';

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

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('Module 3 Phase P3 — Backend Cutover, Outbox Consumer, auth_version & P1-REV-04', () => {
  const ORG_A = '31000000-0000-4000-8000-000000000001';
  const ORG_B = '31000000-0000-4000-8000-000000000002';
  const U_ACTOR = '32000000-0000-4000-8000-000000000001';
  const U_TARGET = '32000000-0000-4000-8000-000000000002';
  const U_MULTI = '32000000-0000-4000-8000-000000000003';
  const M_TARGET_A = '33000000-0000-4000-8000-000000000001';
  const M_MULTI_A = '33000000-0000-4000-8000-000000000002';
  const M_MULTI_B = '33000000-0000-4000-8000-000000000003';

  beforeEach(() => {
    authInvalidationOutboxService.resetForTests();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    authInvalidationOutboxService.resetForTests();
    vi.restoreAllMocks();
  });

  it('PO-DEC-08 static CI guard: lifecycle RPCs have a single centralized invocation site and zero prohibited permissions or physical DELETE routes', () => {
    const srcFiles = walkFiles(path.resolve('src'));
    const deactCallers: string[] = [];
    const reactCallers: string[] = [];

    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes('rpc_deactivate_organization_member')) {
        deactCallers.push(path.relative(process.cwd(), file).replace(/\\/g, '/'));
      }
      if (content.includes('rpc_reactivate_organization_member')) {
        reactCallers.push(path.relative(process.cwd(), file).replace(/\\/g, '/'));
      }
    }

    expect(deactCallers).toEqual(['src/features/organization-members/organization-member.service.ts']);
    expect(reactCallers).toEqual(['src/features/organization-members/organization-member.service.ts']);

    const routesSrc = fs.readFileSync(
      path.resolve('src/features/organization-members/organization-member.routes.ts'),
      'utf8'
    );
    expect(routesSrc).not.toMatch(/\.delete\s*\(/i);
    expect(routesSrc).not.toMatch(/OrganizationMember\.(View|Add|Edit)/);
  });

  it('strict Zod schemas reject caller-supplied actorId, organizationId, isOwner, roleId, and oversized reason', () => {
    expect(deactivateOrganizationMemberSchema.safeParse({ reason: 'Offboarding' }).success).toBe(true);
    expect(deactivateOrganizationMemberSchema.safeParse({ actorId: U_ACTOR }).success).toBe(false);
    expect(deactivateOrganizationMemberSchema.safeParse({ organizationId: ORG_A }).success).toBe(false);
    expect(deactivateOrganizationMemberSchema.safeParse({ isOwner: true }).success).toBe(false);
    expect(deactivateOrganizationMemberSchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);

    expect(reactivateOrganizationMemberSchema.safeParse({}).success).toBe(true);
    expect(reactivateOrganizationMemberSchema.safeParse({ organizationId: ORG_A }).success).toBe(false);
  });

  it('requireExplicitOrganizationLifecyclePermission enforces explicit grants with ZERO owner bypass and ZERO SuperAdmin bypass', () => {
    const deactGuard = requireExplicitOrganizationLifecyclePermission('OrganizationMember.Deactivate');
    const reactGuard = requireExplicitOrganizationLifecyclePermission('OrganizationMember.Reactivate');

    // 1. Organization Owner WITHOUT OrganizationMember.Deactivate is DENIED (403)
    const nextOwner = vi.fn();
    const resOwner = createMockResponse();
    deactGuard(
      {
        user: {
          userId: U_ACTOR,
          organizationId: ORG_A,
          tenantId: ORG_A,
          departmentId: null,
          fullName: 'Owner No Perm',
          isOrganizationOwner: true,
          isOrganizationAdmin: true,
          isTenantAdmin: true,
          isSuperAdmin: false,
          isActive: true,
        },
        effectivePermissions: ['Department.Edit'],
      } as unknown as Request,
      resOwner,
      nextOwner
    );
    expect(resOwner.statusCode).toBe(403);
    expect(nextOwner).not.toHaveBeenCalled();

    // 2. Platform SuperAdmin is DENIED (403)
    const nextSuper = vi.fn();
    const resSuper = createMockResponse();
    deactGuard(
      {
        user: {
          userId: U_ACTOR,
          organizationId: ORG_A,
          tenantId: ORG_A,
          departmentId: null,
          fullName: 'Super Admin',
          isOrganizationOwner: false,
          isOrganizationAdmin: false,
          isTenantAdmin: false,
          isSuperAdmin: true,
          isActive: true,
        },
        effectivePermissions: ['OrganizationMember.Deactivate'],
      } as unknown as Request,
      resSuper,
      nextSuper
    );
    expect(resSuper.statusCode).toBe(403);
    expect(nextSuper).not.toHaveBeenCalled();

    // 3. Deactivate-only actor cannot pass Reactivate guard (403)
    const nextSplit = vi.fn();
    const resSplit = createMockResponse();
    reactGuard(
      {
        user: {
          userId: U_ACTOR,
          organizationId: ORG_A,
          tenantId: ORG_A,
          departmentId: null,
          fullName: 'Deact Only',
          isOrganizationOwner: false,
          isOrganizationAdmin: false,
          isTenantAdmin: false,
          isSuperAdmin: false,
          isActive: true,
        },
        effectivePermissions: ['OrganizationMember.Deactivate'],
      } as unknown as Request,
      resSplit,
      nextSplit
    );
    expect(resSplit.statusCode).toBe(403);
    expect(nextSplit).not.toHaveBeenCalled();

    // 4. Actor WITH explicit OrganizationMember.Deactivate passes
    const nextOk = vi.fn();
    const resOk = createMockResponse();
    deactGuard(
      {
        user: {
          userId: U_ACTOR,
          organizationId: ORG_A,
          tenantId: ORG_A,
          departmentId: null,
          fullName: 'Permitted Actor',
          isOrganizationOwner: false,
          isOrganizationAdmin: false,
          isTenantAdmin: false,
          isSuperAdmin: false,
          isActive: true,
        },
        effectivePermissions: ['OrganizationMember.Deactivate'],
      } as unknown as Request,
      resOk,
      nextOk
    );
    expect(nextOk).toHaveBeenCalledTimes(1);
  });

  it('controller invokes lifecycle RPCs with server-derived mandatory p_organization_id & p_actor_id, updates watermark, and maps PG errors cleanly', async () => {
    const rpcSpy = vi.fn().mockResolvedValueOnce({
      data: {
        success: true,
        changed: true,
        outcome: 'DEACTIVATED',
        membershipId: M_TARGET_A,
        organizationId: ORG_A,
        userId: U_TARGET,
        isActive: false,
        authVersion: 2,
        auditId: '34000000-0000-4000-8000-000000000001',
      },
      error: null,
    });

    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ rpc: rpcSpy } as any);

    const resDeact = createMockResponse();
    await organizationMemberController.deactivateMember(
      {
        user: { userId: U_ACTOR, organizationId: ORG_A, tenantId: ORG_A },
        organization: { id: ORG_A },
        params: { membershipId: M_TARGET_A },
        body: { reason: 'End of contract' },
        headers: { 'user-agent': 'PayPulse-P3-Test/1.0' },
        ip: '10.0.0.5',
      } as unknown as Request,
      resDeact
    );

    expect(resDeact.statusCode).toBe(200);
    expect(resDeact.body).toMatchObject({
      success: true,
      data: { outcome: 'DEACTIVATED', authVersion: 2, isActive: false },
    });
    expect(rpcSpy).toHaveBeenCalledWith('rpc_deactivate_organization_member', {
      p_membership_id: M_TARGET_A,
      p_actor_id: U_ACTOR,
      p_organization_id: ORG_A,
      p_reason: 'End of contract',
      p_client_ip: '10.0.0.5',
      p_user_agent: 'PayPulse-P3-Test/1.0',
    });

    // Synchronous watermark recorded strictly for ORG_A (not ORG_B!)
    expect(authInvalidationOutboxService.getWatermark(ORG_A, U_TARGET)?.authVersion).toBe(2);
    expect(authInvalidationOutboxService.getWatermark(ORG_B, U_TARGET)).toBeUndefined();

    // Uniform 404 mapping for PG P0002 (cross-org / nonexistent)
    rpcSpy.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0002', message: 'Organization membership not found' },
    });
    const resNotFound = createMockResponse();
    await organizationMemberController.reactivateMember(
      {
        user: { userId: U_ACTOR, organizationId: ORG_A, tenantId: ORG_A },
        organization: { id: ORG_A },
        params: { membershipId: M_TARGET_A },
        body: {},
        headers: {},
      } as unknown as Request,
      resNotFound
    );
    expect(resNotFound.statusCode).toBe(404);
    expect(resNotFound.body.code).toBe('ORGANIZATION_MEMBER_NOT_FOUND');

    // 403 mapping for PG 42501
    rpcSpy.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'Forbidden: only the organization owner may deactivate an Organization Admin membership' },
    });
    const resForbidden = createMockResponse();
    await organizationMemberController.deactivateMember(
      {
        user: { userId: U_ACTOR, organizationId: ORG_A, tenantId: ORG_A },
        organization: { id: ORG_A },
        params: { membershipId: M_TARGET_A },
        body: {},
        headers: {},
      } as unknown as Request,
      resForbidden
    );
    expect(resForbidden.statusCode).toBe(403);
    expect(resForbidden.body.code).toBe('ORGANIZATION_MEMBER_FORBIDDEN');
  });

  it('AuthInvalidationOutboxService enforces P2.1-F ordering, deduplication, org-scoped watermarks, retry & DEAD_LETTER transitions', async () => {
    const consumer = new AuthInvalidationOutboxService({ maxRetries: 2, workerId: 'test-worker-1' });
    const appliedVersions: number[] = [];
    consumer.registerListener((w) => {
      if (w.organizationId === ORG_A && w.userId === U_TARGET) {
        appliedVersions.push(w.authVersion);
      }
    });

    const mockRows: AuthInvalidationOutboxRow[] = [
      // Out-of-order auth_version (3 before 2) for same (ORG_A, U_TARGET) + duplicate version 2
      {
        id: 102,
        organization_id: ORG_A,
        event_type: 'ORGANIZATION_MEMBER_REACTIVATED',
        aggregate_type: 'USER',
        aggregate_id: U_TARGET,
        payload: { membership_id: M_TARGET_A, organization_id: ORG_A, user_id: U_TARGET, is_active: true, auth_version: 3 },
        delivery_status: 'PROCESSING',
        claim_token: '55000000-0000-4000-8000-000000000102',
        retry_count: 0,
        created_at: '2026-12-02T10:00:02Z',
      },
      {
        id: 101,
        organization_id: ORG_A,
        event_type: 'ORGANIZATION_MEMBER_DEACTIVATED',
        aggregate_type: 'USER',
        aggregate_id: U_TARGET,
        payload: { membership_id: M_TARGET_A, organization_id: ORG_A, user_id: U_TARGET, is_active: false, auth_version: 2 },
        delivery_status: 'PROCESSING',
        claim_token: '55000000-0000-4000-8000-000000000101',
        retry_count: 0,
        created_at: '2026-12-02T10:00:01Z',
      },
      {
        id: 103,
        organization_id: ORG_A,
        event_type: 'ORGANIZATION_MEMBER_DEACTIVATED',
        aggregate_type: 'USER',
        aggregate_id: U_TARGET,
        payload: { membership_id: M_TARGET_A, organization_id: ORG_A, user_id: U_TARGET, is_active: false, auth_version: 2 },
        delivery_status: 'PROCESSING',
        claim_token: '55000000-0000-4000-8000-000000000103',
        retry_count: 0,
        created_at: '2026-12-02T10:00:03Z',
      },
    ];

    const seenDedup = new Set<string>();
    const completedIds: number[] = [];
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
      rpc: async (fn: string, params: any) => {
        if (fn === 'rpc_claim_auth_invalidation_outbox') {
          return { data: mockRows, error: null };
        }
        if (fn === 'rpc_verify_auth_invalidation_outbox_claim') {
          return {
            data: { valid: true, already_processed: seenDedup.has(params.p_dedup_key), skipped_stale: false },
            error: null,
          };
        }
        if (fn === 'rpc_complete_auth_invalidation_outbox_event') {
          completedIds.push(params.p_event_id);
          const isDup = seenDedup.has(params.p_dedup_key);
          seenDedup.add(params.p_dedup_key);
          return {
            data: { completed: true, skipped_stale: isDup, watermark_version: params.p_auth_version },
            error: null,
          };
        }
        return { data: null, error: null };
      },
    } as any);

    const res = await consumer.pollPendingEvents(50);
    expect(res).toEqual({
      fetched: 3,
      delivered: 2,
      skippedStale: 1,
      failed: 0,
      deadLettered: 0,
      deferredByPartitionHalt: 0,
    });
    // Strictly ordered 2 -> 3, duplicate 2 skipped
    expect(appliedVersions).toEqual([2, 3]);
    expect(consumer.getWatermark(ORG_A, U_TARGET)?.authVersion).toBe(3);
    expect(consumer.getWatermark(ORG_B, U_TARGET)).toBeUndefined();
    expect(completedIds).toEqual([101, 103, 102]);

    // Retry exhaustion -> DEAD_LETTER
    const failingConsumer = new AuthInvalidationOutboxService({ maxRetries: 2, workerId: 'test-worker-2' });
    failingConsumer.registerListener(() => {
      throw new Error('Downstream cache unavailable');
    });
    const failCalls: any[] = [];
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
      rpc: async (fn: string, params: any) => {
        if (fn === 'rpc_claim_auth_invalidation_outbox') {
          return {
            data: [
              {
                ...mockRows[0],
                id: 200,
                retry_count: 1,
                delivery_status: 'PROCESSING',
                claim_token: '55000000-0000-4000-8000-000000000200',
              },
            ],
            error: null,
          };
        }
        if (fn === 'rpc_verify_auth_invalidation_outbox_claim') {
          return {
            data: { valid: true, already_processed: false, skipped_stale: false },
            error: null,
          };
        }
        if (fn === 'rpc_fail_auth_invalidation_outbox_event') {
          failCalls.push(params);
          return {
            data: { updated: true, delivery_status: 'DEAD_LETTER', retry_count: 2, next_retry_at: null },
            error: null,
          };
        }
        return { data: null, error: null };
      },
    } as any);

    const failRes = await failingConsumer.pollPendingEvents(10);
    expect(failRes.deadLettered).toBe(1);
    expect(failCalls[0]).toMatchObject({ p_event_id: 200, p_worker_id: 'test-worker-2', p_max_retries: 2 });
  });

  it('OM-HIGH-05 & P1-REV-04: authMiddleware rejects stale auth_version (401) and enforces multi-org selection (409) without cross-org bleed', async () => {
    const now = new Date();
    // Seed 2 active organizations and a multi-org user in offline test repository
    db.tenants.set(ORG_A, {
      id: ORG_A,
      name: 'P3 Org Alpha',
      code: 'P3A',
      isActive: true,
      status: 'Active',
      createdAt: now,
      updatedAt: now,
    });
    db.tenants.set(ORG_B, {
      id: ORG_B,
      name: 'P3 Org Beta',
      code: 'P3B',
      isActive: true,
      status: 'Active',
      createdAt: now,
      updatedAt: now,
    });
    db.profiles.set(U_MULTI, {
      id: U_MULTI,
      tenantId: ORG_A,
      departmentId: null,
      fullName: 'Multi Org User',
      email: 'multi@p3.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    db.organizationMembers.set(`${ORG_A}:${U_MULTI}`, {
      id: M_MULTI_A,
      organizationId: ORG_A,
      userId: U_MULTI,
      isOwner: false,
      isActive: true,
      authVersion: 3,
      createdAt: now,
      updatedAt: now,
    });
    db.organizationMembers.set(`${ORG_B}:${U_MULTI}`, {
      id: M_MULTI_B,
      organizationId: ORG_B,
      userId: U_MULTI,
      isOwner: false,
      isActive: true,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    });

    // 1. P1-REV-04: Multi-org user WITHOUT x-organization-id header and WITHOUT token tenantId -> 409 ORGANIZATION_SELECTION_REQUIRED
    const noOrgToken = generateTestToken({ userId: U_MULTI, email: 'multi@p3.test' });
    const res409 = createMockResponse();
    const next409 = vi.fn();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${noOrgToken}` },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      res409,
      next409
    );
    expect(res409.statusCode).toBe(409);
    expect(res409.body.code).toBe('ORGANIZATION_SELECTION_REQUIRED');
    expect(next409).not.toHaveBeenCalled();

    // 2. Same multi-org user WITH explicit x-organization-id: ORG_B and matching authVersion: 1 -> ALLOWED
    const orgBToken = generateTestToken({ userId: U_MULTI, email: 'multi@p3.test', authVersion: 1 });
    const resB = createMockResponse();
    const nextB = vi.fn();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${orgBToken}`, 'x-organization-id': ORG_B },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      resB,
      nextB
    );
    expect(nextB).toHaveBeenCalledTimes(1);

    // 3. OM-HIGH-05: Stale auth_version (token has 2, ORG_A live membership has 3) -> 401 AUTH_VERSION_STALE
    const staleTokenA = generateTestToken({
      userId: U_MULTI,
      email: 'multi@p3.test',
      tenantId: ORG_A,
      authVersion: 2,
    });
    const resStale = createMockResponse();
    const nextStale = vi.fn();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${staleTokenA}`, 'x-organization-id': ORG_A },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      resStale,
      nextStale
    );
    expect(resStale.statusCode).toBe(401);
    expect(resStale.body.code).toBe('AUTH_VERSION_STALE');
    expect(nextStale).not.toHaveBeenCalled();

    // 4. Fresh auth_version (3 === 3) for ORG_A -> ALLOWED
    const freshTokenA = generateTestToken({
      userId: U_MULTI,
      email: 'multi@p3.test',
      tenantId: ORG_A,
      authVersion: 3,
    });
    const resFresh = createMockResponse();
    const nextFresh = vi.fn();
    await authMiddleware(
      {
        headers: { authorization: `Bearer ${freshTokenA}`, 'x-organization-id': ORG_A },
        originalUrl: '/api/departments',
        url: '/api/departments',
        path: '/departments',
      } as unknown as Request,
      resFresh,
      nextFresh
    );
    expect(nextFresh).toHaveBeenCalledTimes(1);
  });
});
