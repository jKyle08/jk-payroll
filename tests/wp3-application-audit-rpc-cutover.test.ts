// ==============================================================================
// PAYPULSE — WP-3 APPLICATION AUDIT RPC CUTOVER & ATTRIBUTION SUITE
// File: tests/wp3-application-audit-rpc-cutover.test.ts
// Scope:
//   - Zero direct application INSERTs into public.audit_logs remain in src/
//   - AuditLogsService.recordAuditLog() invokes rpc_record_application_audit_event()
//   - Event-code catalog resolution & invalid event_code fail-closed rejection
//   - Sensitive metadata sanitization before RPC invocation
//   - RPC errors throw AuditPersistenceError and NEVER create fake in-memory logs
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  auditLogsService,
  AuditPersistenceError,
  AuditValidationError,
  AUDIT_METADATA_LIMITS,
  canonicalJsonbByteLength,
  codePointLength,
  sanitizeAuditMetadata,
  NIL_UUID,
} from '../src/features/audit-logs/audit-logs.service.js';
import { departmentController } from '../src/features/departments/department.controller.js';
import { departmentService } from '../src/features/departments/department.service.js';
import { organizationController } from '../src/features/organizations/organization.controller.js';
import { roleController } from '../src/features/roles/role.controller.js';
import { db } from '../src/server/db/repository.js';
import * as supabaseModule from '../src/server/db/supabase.js';

function walkSrc(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkSrc(full));
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

describe('WP-3 — Application Audit RPC Cutover', () => {
  const ORG_A = 'f5000000-0000-0000-0000-00000000000a';
  const ACTOR_A = 'f6000000-0000-0000-0000-000000000001';

  beforeEach(() => {
    vi.restoreAllMocks();
    db.resetTestData();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('CI GUARD: zero direct supabase.from("audit_logs").insert(...) calls remain anywhere in src/', () => {
    const files = walkSrc(path.resolve('src'));
    const offenders: string[] = [];

    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      if (/from\(\s*['"]audit_logs['"]\s*\)\s*\.insert\s*\(/.test(src)) {
        offenders.push(path.relative(process.cwd(), file));
      }
    }

    expect(offenders).toEqual([]);
  });

  it('routes organization-scoped and platform-level audit writes through rpc_record_application_audit_event() and sanitizes secrets', async () => {
    const returnedId1 = 'f7000000-0000-0000-0000-000000000001';
    const returnedId2 = 'f7000000-0000-0000-0000-000000000002';
    const rpcMock = vi
      .fn()
      .mockResolvedValueOnce({ data: returnedId1, error: null })
      .mockResolvedValueOnce({ data: returnedId2, error: null });
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ rpc: rpcMock } as any);

    const entry = await auditLogsService.recordAuditLog({
      organizationId: ORG_A,
      actor: {
        actorId: ACTOR_A,
        actorName: 'Owner A',
        actorEmail: 'owner@wp3.test',
        actorType: 'ADMIN',
        organizationId: ORG_A,
        ipAddress: '127.0.0.1',
        userAgent: 'Vitest-WP3',
      },
      module: 'ROLE_PERMISSIONS',
      entityType: 'role_permissions',
      entityId: 'role-1',
      action: 'UPDATE',
      oldValues: { count: 2, password: 'LEAK', token: 'SECRET_TOK' },
      newValues: { count: 3, encrypted_value: 'CIPHER', service_role_key: 'SRK' },
    });

    expect(entry.id).toBe(returnedId1);
    expect(entry.event_code).toBe('ROLE_PERMISSIONS_UPDATED');
    expect(rpcMock).toHaveBeenCalledWith('rpc_record_application_audit_event', {
      p_organization_id: ORG_A,
      p_actor_id: ACTOR_A,
      p_module_id: 'ROLE_PERMISSIONS',
      p_entity_type: 'role_permissions',
      p_entity_id: 'role-1',
      p_action: 'UPDATE',
      p_event_code: 'ROLE_PERMISSIONS_UPDATED',
      p_old_values: { count: 2 },
      p_new_values: { count: 3 },
      p_client_ip: '127.0.0.1',
      p_user_agent: 'Vitest-WP3',
    });

    // Platform-level event with NULL organization_id resolves to PLATFORM_SECURITY_EVENT
    await auditLogsService.recordAuditLog({
      organizationId: null,
      actor: {
        actorId: ACTOR_A,
        actorName: 'SuperAdmin',
        actorEmail: 'super@wp3.test',
        actorType: 'SUPER_ADMIN',
        organizationId: null,
      },
      module: 'ORGANIZATION',
      entityType: 'organizations',
      entityId: ORG_A,
      action: 'CREATE',
      newValues: { code: 'ACME' },
    });

    expect(rpcMock).toHaveBeenLastCalledWith(
      'rpc_record_application_audit_event',
      expect.objectContaining({
        p_organization_id: null,
        p_event_code: 'PLATFORM_SECURITY_EVENT',
      })
    );
  });

  it('throws AuditPersistenceError on RPC failure and does NOT fabricate an in-memory audit log', async () => {
    const rpcMock = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '23503', message: 'Invalid or inactive audit event_code' },
    });
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ rpc: rpcMock } as any);

    await expect(
      auditLogsService.recordAuditLog({
        organizationId: ORG_A,
        actor: {
          actorId: ACTOR_A,
          actorName: 'Owner A',
          actorEmail: 'owner@wp3.test',
          actorType: 'ADMIN',
          organizationId: ORG_A,
        },
        module: 'DEPARTMENTS',
        entityType: 'departments',
        entityId: 'dept-1',
        action: 'CREATE',
      })
    ).rejects.toBeInstanceOf(AuditPersistenceError);

    // Zero fake in-memory success rows persisted
    const stored = db.getAuditLogs({ organizationId: ORG_A });
    expect(stored.total).toBe(0);
  });

  it('rejects unregistered eventCode and sentinel nil UUID before calling RPC', async () => {
    const rpcMock = vi.fn();
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ rpc: rpcMock } as any);

    await expect(
      auditLogsService.recordAuditLog({
        organizationId: ORG_A,
        module: 'DEPARTMENTS',
        entityType: 'departments',
        entityId: 'dept-1',
        action: 'CREATE',
        eventCode: 'UNREGISTERED_FAKE_EVENT',
      })
    ).rejects.toBeInstanceOf(AuditValidationError);

    await expect(
      auditLogsService.recordAuditLog({
        organizationId: NIL_UUID,
        module: 'ORGANIZATION',
        entityType: 'organizations',
        entityId: ORG_A,
        action: 'CREATE',
      })
    ).rejects.toBeInstanceOf(AuditValidationError);

    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('WP3-R1 CI GUARD: zero unawaited recordAuditLog calls, zero .catch() audit swallowers, and zero nil-UUID fallbacks in src/', () => {
    const files = walkSrc(path.resolve('src'));
    const unawaitedOffenders: string[] = [];
    const swallowedOffenders: string[] = [];
    const nilUuidOffenders: string[] = [];

    for (const file of files) {
      const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
      const src = fs.readFileSync(file, 'utf8');

      // Check every invocation of auditLogsService.recordAuditLog(
      const callRegex = /auditLogsService\s*\.\s*recordAuditLog\s*\(/g;
      let match: RegExpExecArray | null;
      while ((match = callRegex.exec(src)) !== null) {
        const prefix = src.slice(Math.max(0, match.index - 20), match.index);
        if (!/\bawait\s+$/.test(prefix)) {
          unawaitedOffenders.push(`${rel}@${match.index}`);
        }
        const suffix = src.slice(match.index, Math.min(src.length, match.index + 600));
        if (/\)\s*\.\s*catch\s*\(/.test(suffix)) {
          swallowedOffenders.push(`${rel}@${match.index}`);
        }
        if (suffix.includes('00000000-0000-0000-0000-000000000000')) {
          nilUuidOffenders.push(`${rel}@${match.index}`);
        }
      }
    }

    expect(unawaitedOffenders).toEqual([]);
    expect(swallowedOffenders).toEqual([]);
    expect(nilUuidOffenders).toEqual([]);
  });

  it('WP3-R1: controllers propagate AuditPersistenceError as HTTP 500 and createDepartment rolls back in-memory state on audit failure', async () => {
    const rpcMock = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'Simulated audit RPC outage' },
    });
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ rpc: rpcMock } as any);

    const seededOrgId = '00000000-0000-0000-0000-000000000001';

    // 1. departmentController.createDepartment fails closed with 500 and compensates created department
    const deptBefore = db.getDepartmentsByOrganization(seededOrgId).length;
    const deptReq: any = {
      user: { userId: ACTOR_A, isSuperAdmin: false, isOrganizationAdmin: true, organizationId: seededOrgId, tenantId: seededOrgId },
      body: { organizationId: seededOrgId, code: 'AUDFAIL', name: 'Audit Fail Dept' },
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
      get: () => undefined,
    };
    const deptRes: any = { statusCode: 0, payload: null, status(c: number) { this.statusCode = c; return this; }, json(p: any) { this.payload = p; return this; } };
    await departmentController.createDepartment(deptReq, deptRes);

    expect(deptRes.statusCode).toBe(500);
    expect(deptRes.payload.success).toBe(false);
    expect(deptRes.payload.code).toBe('P0001');
    expect(db.getDepartmentsByOrganization(seededOrgId).length).toBe(deptBefore);

    // 2. roleController.createRole fails closed with 500 when audit RPC fails
    const roleReq: any = {
      user: { userId: ACTOR_A, isSuperAdmin: false, isOrganizationAdmin: true, organizationId: seededOrgId, tenantId: seededOrgId },
      body: { code: 'AUD_ROLE', name: 'Audit Fail Role' },
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
      get: () => undefined,
    };
    const roleRes: any = { statusCode: 0, payload: null, status(c: number) { this.statusCode = c; return this; }, json(p: any) { this.payload = p; return this; } };
    await roleController.createRole(roleReq, roleRes);

    expect(roleRes.statusCode).toBe(500);
    expect(roleRes.payload.success).toBe(false);
    expect(roleRes.payload.code).toBe('P0001');
  });

  it('WP3-R4: enforces metadata size, depth, key count, array length, string length, circular-ref, and non-platform NULL-org bounds without leaking secrets', async () => {
    const rpcMock = vi.fn();
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ rpc: rpcMock } as any);

    const baseInput = {
      organizationId: ORG_A,
      module: 'DEPARTMENTS',
      entityType: 'departments',
      entityId: 'dept-1',
      action: 'UPDATE' as const,
    };

    // 1. Oversized (>64KB)
    await expect(
      auditLogsService.recordAuditLog({
        ...baseInput,
        newValues: Object.fromEntries(
          Array.from({ length: 25 }, (_, i) => [`k${i}`, 'x'.repeat(3500)])
        ),
      })
    ).rejects.toThrow(/exceeds maximum serialized size/);

    // 2. Excessively nested (>8 levels)
    let deep: any = { leaf: 'ok' };
    for (let i = 0; i < AUDIT_METADATA_LIMITS.MAX_DEPTH + 1; i++) deep = { nested: deep };
    await expect(
      auditLogsService.recordAuditLog({ ...baseInput, newValues: deep })
    ).rejects.toThrow(/exceeds maximum nesting depth/);

    // 3. Too many object keys (>100)
    const manyKeys = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`k${i}`, i]));
    await expect(
      auditLogsService.recordAuditLog({ ...baseInput, newValues: manyKeys })
    ).rejects.toThrow(/exceeds maximum key count/);

    // 4. Array too long (>200)
    await expect(
      auditLogsService.recordAuditLog({ ...baseInput, newValues: { items: Array.from({ length: 201 }, (_, i) => i) } })
    ).rejects.toThrow(/exceeds maximum array length|array exceeds maximum length/);

    // 5. String too long (>4096) — must NOT leak secret text in error message
    const secretSentinel = 'SUPER_SECRET_SENTINEL_VALUE_999';
    try {
      await auditLogsService.recordAuditLog({
        ...baseInput,
        newValues: { note: secretSentinel + 'a'.repeat(AUDIT_METADATA_LIMITS.MAX_STRING_LENGTH) },
      });
      throw new Error('Expected AuditValidationError');
    } catch (err: any) {
      expect(err).toBeInstanceOf(AuditValidationError);
      expect(err.message).not.toContain(secretSentinel);
    }

    // 6. Circular reference
    const cyclic: any = { name: 'cycle' };
    cyclic.self = cyclic;
    await expect(
      auditLogsService.recordAuditLog({ ...baseInput, newValues: cyclic })
    ).rejects.toThrow(/circular reference/);

    // 7. Non-platform event with organizationId: null rejected
    await expect(
      auditLogsService.recordAuditLog({
        ...baseInput,
        organizationId: null,
        eventCode: 'APPLICATION_AUDIT_EVENT',
      })
    ).rejects.toBeInstanceOf(AuditValidationError);

    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('WP3-POST-01: organization endpoints use atomic rpc_execute_audited_organization_mutation and fail closed with zero partial mutation; department update never overwrites concurrent updates', async () => {
    const seededOrgId = '00000000-0000-0000-0000-000000000001';
    const rpcMock = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'Simulated atomic org audit failure' },
    });
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ rpc: rpcMock } as any);

    // 1. organizationController.createLegalEntity fails closed with 500 and leaves 0 leaked legal entities
    const entitiesBefore = Array.from(db.legalEntities.values()).filter((e) => e.organizationId === seededOrgId).length;
    const leReq: any = {
      params: { id: seededOrgId },
      user: { userId: ACTOR_A, isSuperAdmin: true, organizationId: seededOrgId, tenantId: seededOrgId },
      body: { legalName: 'Atomic Fail Entity', countryCode: 'PH', isPrimary: false },
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
      get: () => undefined,
    };
    const leRes: any = { statusCode: 0, payload: null, status(c: number) { this.statusCode = c; return this; }, json(p: any) { this.payload = p; return this; } };
    await organizationController.createLegalEntity(leReq, leRes);

    expect(leRes.statusCode).toBe(500);
    expect(rpcMock).toHaveBeenCalledWith(
      'rpc_execute_audited_organization_mutation',
      expect.objectContaining({ p_operation: 'CREATE_LEGAL_ENTITY', p_organization_id: seededOrgId })
    );
    expect(Array.from(db.legalEntities.values()).filter((e) => e.organizationId === seededOrgId).length).toBe(entitiesBefore);

    // 2. departmentService.updateDepartment preserves concurrent update when audit fails
    const existingDept = db.getDepartmentsByOrganization(seededOrgId)[0];
    let releaseAudit!: () => void;
    const delayedFailRpc = vi.fn().mockImplementation(
      () => new Promise((resolve) => {
        releaseAudit = () => resolve({ data: null, error: { code: 'P0001', message: 'Delayed audit fail' } });
      })
    );
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ rpc: delayedFailRpc } as any);

    const updateAPromise = departmentService.updateDepartment(
      existingDept.id,
      { name: 'Stale Request A' },
      { isSuperAdmin: true, tenantId: seededOrgId }
    );
    // Simulate concurrent Request B committing while Request A is awaiting audit
    db.updateDepartment(existingDept.id, { name: 'Concurrent Winner B' });
    releaseAudit();

    await expect(updateAPromise).rejects.toBeInstanceOf(AuditPersistenceError);
    // Concurrent Winner B MUST NOT be overwritten by Request A's failure!
    expect(db.getDepartmentById(existingDept.id)?.name).toBe('Concurrent Winner B');
  });

  it('WP3-POST-02: exact metadata boundary parity (65536 vs 65537 bytes, depth 8 vs 9, 100 vs 101 keys, 200 vs 201 items, 4096 vs 4097 supplementary emojis, 128 vs 129 key emojis, 2000 vs 2001 nodes)', () => {
    // 1. Supplementary Unicode code points (emoji = 1 code point, matching PG char_length)
    const emoji4096 = '😀'.repeat(4096);
    const emoji4097 = '😀'.repeat(4097);
    expect(codePointLength(emoji4096)).toBe(4096);
    expect(sanitizeAuditMetadata({ s: emoji4096 })).toEqual({ s: emoji4096 });
    expect(() => sanitizeAuditMetadata({ s: emoji4097 })).toThrow(/string value exceeds/);

    // 2. Key code points: 128 passes, 129 fails
    const key128 = '😀'.repeat(128);
    const key129 = '😀'.repeat(129);
    expect(sanitizeAuditMetadata({ [key128]: 1 })).toEqual({ [key128]: 1 });
    expect(() => sanitizeAuditMetadata({ [key129]: 1 })).toThrow(/object key exceeds/);

    // 3. Exact canonicalJsonbByteLength: 65536 passes, 65537 fails
    const exact64k: Record<string, string> = {};
    // {"k00": "aaa...", ...}: build 17 keys of 3840 ASCII chars + adjust last key to hit 65536 exactly
    for (let i = 0; i < 16; i++) exact64k[`k${String(i).padStart(2, '0')}`] = 'a'.repeat(4000);
    const rem = 65536 - canonicalJsonbByteLength(exact64k) - Buffer.byteLength(', "k16": ""', 'utf8');
    exact64k['k16'] = 'a'.repeat(rem);
    expect(canonicalJsonbByteLength(exact64k)).toBe(65536);
    expect(sanitizeAuditMetadata(exact64k)).toEqual(exact64k);
    expect(() => sanitizeAuditMetadata({ ...exact64k, k16: exact64k['k16'] + 'a' })).toThrow(/serialized size/);

    // 4. Exact depth 8 passes, depth 9 fails
    const depth8 = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }; // root(1)..g(7)->1(8)
    const depth9 = { a: { b: { c: { d: { e: { f: { g: { h: 1 } } } } } } } }; // h(8)->1(9)
    expect(sanitizeAuditMetadata(depth8)).toEqual(depth8);
    expect(() => sanitizeAuditMetadata(depth9)).toThrow(/nesting depth/);

    // 5. Exact 100 keys passes, 101 fails
    const keys100 = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`k${i}`, i]));
    const keys101 = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`k${i}`, i]));
    expect(sanitizeAuditMetadata(keys100)).toEqual(keys100);
    expect(() => sanitizeAuditMetadata(keys101)).toThrow(/key count/);

    // 6. Exact 200 array items passes, 201 fails
    expect(sanitizeAuditMetadata({ a: Array.from({ length: 200 }, (_, i) => i) })).toBeTruthy();
    expect(() => sanitizeAuditMetadata({ a: Array.from({ length: 201 }, (_, i) => i) })).toThrow(/array exceeds/);

    // 7. Exact 2000 nodes passes, 2001 fails (1 root + 10 arrays of 198 + 1 array of 8 = 1 + 11 + 1988 = 2000)
    const nodes2000: Record<string, number[]> = {};
    for (let i = 0; i < 10; i++) nodes2000[`a${i}`] = Array.from({ length: 198 }, () => 1);
    nodes2000['a10'] = Array.from({ length: 8 }, () => 1);
    expect(sanitizeAuditMetadata(nodes2000)).toBeTruthy();
    expect(() => sanitizeAuditMetadata({ ...nodes2000, a10: Array.from({ length: 9 }, () => 1) })).toThrow(/node count/);

    // 8. Empty object, empty array, null, Date, non-finite numbers
    expect(sanitizeAuditMetadata({})).toEqual({});
    expect(sanitizeAuditMetadata({ arr: [], n: null })).toEqual({ arr: [], n: null });
    expect(sanitizeAuditMetadata(null)).toBeNull();
    expect(() => sanitizeAuditMetadata({ bad: Number.NaN })).toThrow(/non-finite/);

    // 9. WP3-ACC-04a: Canonical numeric parity (scientific notation & safe-int boundaries)
    expect(sanitizeAuditMetadata({ z: -0, max: Number.MAX_SAFE_INTEGER, min: -Number.MAX_SAFE_INTEGER, dec: 0.000001, price: 123.45 })).toEqual({
      z: 0,
      max: Number.MAX_SAFE_INTEGER,
      min: -Number.MAX_SAFE_INTEGER,
      dec: 0.000001,
      price: 123.45,
    });
    expect(() => sanitizeAuditMetadata({ sci: 1e21 })).toThrow(/canonical decimal range/);
    expect(() => sanitizeAuditMetadata({ tiny: 1e-7 })).toThrow(/canonical decimal range/);
    expect(() => sanitizeAuditMetadata({ over: Number.MAX_SAFE_INTEGER + 1 })).toThrow(/canonical decimal range/);
  });

  it('WP3-ACC-05: saveStatutoryRegistration leaves in-memory db untouched when atomic RPC fails', async () => {
    const seededOrgId = '00000000-0000-0000-0000-000000000001';
    const entity = Array.from(db.legalEntities.values()).find((e) => e.organizationId === seededOrgId)!;
    const def =
      Array.from(db.statutoryDefinitions.values()).find(
        (d) => d.countryCode === entity.countryCode && !d.validationConfig?.regex
      ) || Array.from(db.statutoryDefinitions.values()).find((d) => d.countryCode === entity.countryCode)!;

    const rpcMock = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'Simulated statutory audit failure' },
    });
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ rpc: rpcMock } as any);

    const regsBefore = db.statutoryRegistrations.size;
    const sampleVal = def.countryCode === 'PH' ? '123-456-789-000' : '12-3456789';
    const req: any = {
      params: { id: seededOrgId, entityId: entity.id },
      user: { userId: ACTOR_A, isSuperAdmin: true, organizationId: seededOrgId, tenantId: seededOrgId },
      body: { identifierDefinitionId: def.id, value: sampleVal, registrationStatus: 'Active' },
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
      get: () => undefined,
    };
    const res: any = { statusCode: 0, payload: null, status(c: number) { this.statusCode = c; return this; }, json(p: any) { this.payload = p; return this; } };
    await organizationController.saveStatutoryRegistration(req, res);

    expect(res.statusCode).toBe(500);
    expect(db.statutoryRegistrations.size).toBe(regsBefore);
  });
});
