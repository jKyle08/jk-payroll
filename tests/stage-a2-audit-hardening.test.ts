// ==============================================================================
// PAYPULSE — STAGE A2 & READ-04 TARGETED AUDIT HARDENING REGRESSION SUITE
// File: tests/stage-a2-audit-hardening.test.ts
// Scope:
//   - Platform-level NULL organization attribution (no nil-UUID sentinel)
//   - PLATFORM filter handling (SuperAdmin allowed; non-SuperAdmin 403)
//   - Nil-UUID validation & HTTP 400 behavior
//   - READ-04: getAuditLogById { data: null, error: null } MUST NOT fall back
//   - READ-04: Sanitized unexpected HTTP 500 responses
//   - Non-SuperAdmin blocked from viewing platform-level (NULL org) logs by ID
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import {
  auditLogsService,
  extractTrustedActor,
  AuditValidationError,
  NIL_UUID,
} from '../src/features/audit-logs/audit-logs.service.js';
import * as supabaseModule from '../src/server/db/supabase.js';

describe('Stage A2 & READ-04 — Audit Attribution, PLATFORM Filter, Nil-UUID 400 & Null-Result Hardening', () => {
  const app = createApp();

  let tenantA: any;
  let superAdminUser: any;
  let superAdminToken: string;
  let orgAdminA: any;
  let orgAdminAToken: string;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    db.resetTestData();
    db.seedCatalog();

    const mockSupabase = {
      from: vi.fn().mockImplementation((table: string) => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockImplementation((col: string, val: any) => ({
            maybeSingle: vi.fn().mockResolvedValue(
              table === 'audit_logs' && col === 'id'
                ? { data: db.getAuditLogById(val), error: null }
                : { data: null, error: null }
            ),
            order: vi.fn().mockReturnValue({
              range: vi.fn().mockResolvedValue({ data: null, count: 0, error: null }),
            }),
          })),
          is: vi.fn().mockImplementation(() => ({
            order: vi.fn().mockReturnValue({
              range: vi.fn().mockResolvedValue({ data: null, count: 0, error: null }),
            }),
          })),
          order: vi.fn().mockReturnValue({
            range: vi.fn().mockResolvedValue({ data: null, count: 0, error: null }),
          }),
        }),
        insert: vi.fn().mockResolvedValue({ data: null, error: null }),
      })),
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(mockSupabase as any);

    superAdminUser = db.createProfile({
      id: 'a0000000-0000-0000-0000-000000000001',
      tenantId: NIL_UUID,
      fullName: 'Platform Super Admin',
      email: 'super@paypulse.internal',
      isSuperAdmin: true,
      isTenantAdmin: false,
      isActive: true,
    });
    superAdminToken = generateTestToken({
      userId: superAdminUser.id,
      tenantId: NIL_UUID,
      isSuperAdmin: true,
      appMetadata: { role: 'SUPER_ADMIN' },
    });

    tenantA = db.createTenant({
      name: 'Alpha Corp',
      code: 'ALPHA',
      isActive: true,
      status: 'Active',
      startDate: '2025-01-01T00:00:00.000Z',
      endDate: null,
    });

    orgAdminA = db.createProfile({
      id: 'a0000000-0000-0000-0000-000000000002',
      tenantId: tenantA.id,
      fullName: 'Alice Org Admin',
      email: 'alice@alpha.test',
      isSuperAdmin: false,
      isTenantAdmin: true,
      isActive: true,
    });
    orgAdminAToken = generateTestToken({
      userId: orgAdminA.id,
      tenantId: tenantA.id,
      isSuperAdmin: false,
      isTenantAdmin: true,
      appMetadata: { organization_id: tenantA.id, role: 'ADMIN' },
    });
  });

  describe('1. Platform-Level NULL Organization Attribution & Nil-UUID Rejection', () => {
    it('extractTrustedActor produces null organizationId for system events instead of nil UUID', () => {
      const actor = extractTrustedActor(undefined, { system: true });
      expect(actor.organizationId).toBeNull();
      expect(actor.organizationId).not.toBe(NIL_UUID);
    });

    it('extractTrustedActor rejects explicit nil UUID in overrideContext', () => {
      expect(() =>
        extractTrustedActor(undefined, { system: true, organizationId: NIL_UUID })
      ).toThrow(AuditValidationError);
    });

    it('recordAuditLog stores NULL organization_id for platform-level events', async () => {
      const entry = await auditLogsService.recordAuditLog({
        organizationId: null,
        actor: extractTrustedActor(undefined, { system: true }),
        module: 'PLATFORM',
        entityType: 'system_config',
        entityId: 'cfg-1',
        action: 'UPDATE',
        newValues: { maintenanceMode: false },
      });

      expect(entry.organization_id).toBeNull();
    });

    it('recordAuditLog rejects nil UUID with AuditValidationError', async () => {
      await expect(
        auditLogsService.recordAuditLog({
          organizationId: NIL_UUID,
          actor: null,
          module: 'PLATFORM',
          entityType: 'system_config',
          entityId: 'cfg-2',
          action: 'UPDATE',
        })
      ).rejects.toThrow(AuditValidationError);
    });

    it('GET /api/audit-logs rejects nil UUID organizationId with HTTP 400', async () => {
      const res = await request(app)
        .get(`/api/audit-logs?organizationId=${NIL_UUID}`)
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.code).toBe('INVALID_ORGANIZATION_ID');
    });

    it('GET /api/audit-logs rejects nil UUID tenantId alias with HTTP 400', async () => {
      const res = await request(app)
        .get(`/api/audit-logs?tenantId=${NIL_UUID}`)
        .set('Authorization', `Bearer ${orgAdminAToken}`);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_ORGANIZATION_ID');
    });
  });

  describe('2. PLATFORM Filter Handling & Tenant Isolation', () => {
    it('SuperAdmin can filter strictly platform-level (NULL organization_id) events via organizationId=PLATFORM', async () => {
      await auditLogsService.recordAuditLog({
        organizationId: null,
        actor: null,
        module: 'PLATFORM',
        entityType: 'platform_policy',
        entityId: 'pol-1',
        action: 'CREATE',
      });
      await auditLogsService.recordAuditLog({
        organizationId: tenantA.id,
        actor: null,
        module: 'DEPARTMENTS',
        entityType: 'departments',
        entityId: 'dept-1',
        action: 'CREATE',
      });

      const res = await request(app)
        .get('/api/audit-logs?organizationId=PLATFORM')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].organization_id).toBeNull();
      expect(res.body.data[0].entity_id).toBe('pol-1');
    });

    it('Non-SuperAdmin requesting organizationId=PLATFORM is rejected with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/audit-logs?organizationId=PLATFORM')
        .set('Authorization', `Bearer ${orgAdminAToken}`);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('PLATFORM_AUDIT_ACCESS_FORBIDDEN');
    });

    it('Non-SuperAdmin cannot access a platform-level (NULL org) audit log by ID (403)', async () => {
      const platformLog = await auditLogsService.recordAuditLog({
        organizationId: null,
        actor: null,
        module: 'PLATFORM',
        entityType: 'platform_policy',
        entityId: 'pol-secret',
        action: 'CREATE',
      });

      const res = await request(app)
        .get(`/api/audit-logs/${platformLog.id}`)
        .set('Authorization', `Bearer ${orgAdminAToken}`);

      expect(res.status).toBe(403);
    });
  });

  describe('3. READ-04 — getAuditLogById Null-Result Handling & Sanitized HTTP 500 Responses', () => {
    it('getAuditLogById returns null when Supabase returns { data: null, error: null } and MUST NOT fall back to in-memory repository', async () => {
      // Seed a record in the in-memory repository
      const inMemoryOnly = db.createAuditLog({
        organization_id: tenantA.id,
        actor_id: orgAdminA.id,
        actor_name: 'Alice Org Admin',
        actor_email: 'alice@alpha.test',
        module_id: 'DEPARTMENTS',
        entity_type: 'departments',
        entity_id: 'dept-ghost',
        action: 'CREATE',
        old_values: null,
        new_values: { name: 'Ghost' },
        ip_address: null,
        user_agent: null,
      });

      // Mock Supabase returning authoritative { data: null, error: null }
      const nullSupabase = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        }),
      };
      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(nullSupabase as any);

      const result = await auditLogsService.getAuditLogById(inMemoryOnly.id);
      expect(result).toBeNull();

      // HTTP endpoint must return 404 rather than leaking the in-memory record
      const res = await request(app)
        .get(`/api/audit-logs/${inMemoryOnly.id}`)
        .set('Authorization', `Bearer ${orgAdminAToken}`);
      expect(res.status).toBe(404);
    });

    it('GET /api/audit-logs sanitizes unexpected HTTP 500 errors without leaking internal messages', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(auditLogsService, 'getAuditLogs').mockRejectedValue(
        new Error('FATAL: password authentication failed for user "postgres" at 10.0.0.5')
      );

      const res = await request(app)
        .get('/api/audit-logs')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        success: false,
        error: 'Internal server error',
        code: 'INTERNAL_SERVER_ERROR',
      });
      expect(JSON.stringify(res.body)).not.toContain('postgres');
      expect(consoleSpy).toHaveBeenCalled();
    });

    it('GET /api/audit-logs/:id sanitizes unexpected HTTP 500 errors without leaking internal messages', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(auditLogsService, 'getAuditLogById').mockRejectedValue(
        new Error('relation "public.secret_table" does not exist')
      );

      const res = await request(app)
        .get('/api/audit-logs/some-id')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        success: false,
        error: 'Internal server error',
        code: 'INTERNAL_SERVER_ERROR',
      });
      expect(JSON.stringify(res.body)).not.toContain('secret_table');
      expect(consoleSpy).toHaveBeenCalled();
    });
  });
});
