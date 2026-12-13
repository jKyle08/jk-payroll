// ==============================================================================
// JK-PAYROLL: AUDIT LOGS FEATURE SERVICE
// Ultra-Low-Latency Zero-Join Point-in-Time Audit Read & Secure Attribution Operations
// File: src/features/audit-logs/audit-logs.service.ts
// ==============================================================================

import { Request } from 'express';
import crypto from 'node:crypto';
import { getSupabaseClient } from '../../server/db/supabase.js';
import { db } from '../../server/db/repository.js';
import {
  AuditLogEntry,
  AuditLogsFilterQuery,
  AuditAction,
  AuditActorType,
  TrustedActor,
  RecordAuditLogInput,
} from './types.js';

export const NIL_UUID = '00000000-0000-0000-0000-000000000000';
export const PLATFORM_ORG_FILTER = 'PLATFORM';

/**
 * Canonical active audit_event_catalog codes (synchronized with migrations
 * 20261126000001 and 20261127000003).
 */
export const VALID_AUDIT_EVENT_CODES = new Set<string>([
  'ROLE_PERMISSIONS_UPDATED',
  'USER_ROLE_ASSIGNED',
  'USER_ROLE_UPDATED',
  'USER_ROLE_REVOKED',
  'USER_PERMISSION_OVERRIDDEN',
  'ORGANIZATION_ADMIN_ASSIGNED',
  'DEPARTMENT_DEACTIVATED',
  'DEPARTMENT_REACTIVATED',
  'DEPARTMENT_REPARENTED',
  'DEPARTMENT_PERMISSIONS_UPDATED',
  'ORG_ENTITLEMENTS_UPDATED',
  'DELEGATION_CREATED',
  'DELEGATION_RENEWED',
  'DELEGATION_REVOKED',
  'DELEGATION_EXPIRED',
  'SUPPORT_SESSION_CREATED',
  'SUPPORT_SESSION_BREAK_GLASS',
  'SUPPORT_SESSION_REVOKED',
  'APPLICATION_AUDIT_EVENT',
  'PLATFORM_SECURITY_EVENT',
  'DIRECT_DML_MUTATION',
  'STATUTORY_RULE_CUSTOMIZED',
  'STATUTORY_RULE_CREATED',
  'STATUTORY_RULE_UPDATED',
  'STATUTORY_RULE_VERSIONED',
  'STATUTORY_RULE_STATUS_CHANGED',
  'STATUTORY_BRACKETS_UPDATED',
  'STATUTORY_BRACKETS_IMPORTED',
  'STATUTORY_ELIGIBILITY_UPDATED',
  'STATUTORY_LINES_FINALIZED',
]);

export const AUDIT_METADATA_LIMITS = {
  MAX_BYTES: 65536,
  MAX_DEPTH: 8,
  MAX_OBJECT_KEYS: 100,
  MAX_ARRAY_LENGTH: 200,
  MAX_STRING_LENGTH: 4096,
  MAX_KEY_LENGTH: 128,
  MAX_NODES: 2000,
} as const;

const SENSITIVE_AUDIT_KEYS = new Set<string>([
  'password',
  'password_hash',
  'passwordhash',
  'token',
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'session_token',
  'sessiontoken',
  'secret',
  'client_secret',
  'clientsecret',
  'private_key',
  'privatekey',
  'encrypted_value',
  'service_role_key',
  'api_key',
  'apikey',
  'authorization',
  'cookie',
  'set-cookie',
  'jwt',
]);

export class AuditValidationError extends Error {
  public readonly statusCode = 400;
  public readonly code: string;

  constructor(message: string, code = 'INVALID_AUDIT_ORGANIZATION_ID') {
    super(message);
    this.name = 'AuditValidationError';
    this.code = code;
  }
}

export class AuditPersistenceError extends Error {
  public readonly statusCode = 500;
  public readonly code: string;

  constructor(message: string, code = 'AUDIT_RPC_FAILED') {
    super(message);
    this.name = 'AuditPersistenceError';
    this.code = code;
  }
}

/**
 * Counts Unicode code points (matching PostgreSQL pg_catalog.char_length()).
 * Supplementary characters (e.g. emoji) count as 1, not 2 UTF-16 code units.
 */
export function codePointLength(str: string): number {
  return Array.from(str).length;
}

/**
 * Computes the exact UTF-8 byte length of PostgreSQL's canonical jsonb::TEXT
 * representation (1 space after every ':' and 1 space after every ',').
 * Ensures 100% byte-for-byte parity with private.validate_audit_metadata().
 */
export function canonicalJsonbByteLength(node: any): number {
  if (node === null || node === undefined) return 4; // "null"
  if (typeof node === 'boolean') return node ? 4 : 5;
  if (typeof node === 'number') return Buffer.byteLength(String(node), 'utf8');
  if (typeof node === 'string') return Buffer.byteLength(JSON.stringify(node), 'utf8');
  if (Array.isArray(node)) {
    if (node.length === 0) return 2; // "[]"
    let bytes = 2; // "[" + "]"
    for (let i = 0; i < node.length; i++) {
      if (i > 0) bytes += 2; // ", "
      bytes += canonicalJsonbByteLength(node[i]);
    }
    return bytes;
  }
  const entries = Object.entries(node);
  if (entries.length === 0) return 2; // "{}"
  let bytes = 2; // "{" + "}"
  for (let i = 0; i < entries.length; i++) {
    const [k, v] = entries[i];
    if (i > 0) bytes += 2; // ", "
    bytes += Buffer.byteLength(JSON.stringify(k), 'utf8') + 2 + canonicalJsonbByteLength(v); // key + ": " + val
  }
  return bytes;
}

export function sanitizeAuditMetadata(
  value: Record<string, any> | null | undefined,
  fieldName = 'metadata'
): Record<string, any> | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new AuditValidationError(
      `Audit ${fieldName} must be a JSON object`,
      'INVALID_AUDIT_METADATA'
    );
  }

  let visitedNodes = 0;
  const ancestors = new WeakSet<object>();

  const sanitizeNode = (node: any, depth: number): any => {
    visitedNodes += 1;
    if (visitedNodes > AUDIT_METADATA_LIMITS.MAX_NODES) {
      throw new AuditValidationError(
        `Audit ${fieldName} exceeds maximum node count of ${AUDIT_METADATA_LIMITS.MAX_NODES}`,
        'INVALID_AUDIT_METADATA'
      );
    }
    if (depth > AUDIT_METADATA_LIMITS.MAX_DEPTH) {
      throw new AuditValidationError(
        `Audit ${fieldName} exceeds maximum nesting depth of ${AUDIT_METADATA_LIMITS.MAX_DEPTH}`,
        'INVALID_AUDIT_METADATA'
      );
    }

    if (node === null || node === undefined) return null;
    if (typeof node === 'boolean') return node;
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        throw new AuditValidationError(
          `Audit ${fieldName} contains a non-finite number`,
          'INVALID_AUDIT_METADATA'
        );
      }
      // Normalize -0 to 0 to match PostgreSQL JSONB numeric serialization
      const normalized = Object.is(node, -0) ? 0 : node;
      // WP3-ACC-04a: Canonical numeric parity with private.validate_audit_metadata()
      // Reject scientific notation (e.g. 1e21, 1e-7), |n| > MAX_SAFE_INTEGER, or tiny nonzero decimals < 1e-6
      if (
        Math.abs(normalized) > Number.MAX_SAFE_INTEGER ||
        /[eE]/.test(String(normalized)) ||
        (normalized !== 0 && Math.abs(normalized) < 0.000001)
      ) {
        throw new AuditValidationError(
          `Audit ${fieldName} numeric value is outside supported canonical decimal range`,
          'INVALID_AUDIT_METADATA'
        );
      }
      return normalized;
    }
    if (typeof node === 'string') {
      if (codePointLength(node) > AUDIT_METADATA_LIMITS.MAX_STRING_LENGTH) {
        throw new AuditValidationError(
          `Audit ${fieldName} string value exceeds maximum length of ${AUDIT_METADATA_LIMITS.MAX_STRING_LENGTH} characters`,
          'INVALID_AUDIT_METADATA'
        );
      }
      return node;
    }
    if (node instanceof Date) {
      return node.toISOString();
    }
    if (typeof node !== 'object') {
      throw new AuditValidationError(
        `Audit ${fieldName} contains unsupported value type`,
        'INVALID_AUDIT_METADATA'
      );
    }

    if (ancestors.has(node)) {
      throw new AuditValidationError(
        `Audit ${fieldName} contains a circular reference`,
        'INVALID_AUDIT_METADATA'
      );
    }

    ancestors.add(node);
    try {
      if (Array.isArray(node)) {
        if (node.length > AUDIT_METADATA_LIMITS.MAX_ARRAY_LENGTH) {
          throw new AuditValidationError(
            `Audit ${fieldName} array exceeds maximum length of ${AUDIT_METADATA_LIMITS.MAX_ARRAY_LENGTH}`,
            'INVALID_AUDIT_METADATA'
          );
        }
        return node.map((item) => sanitizeNode(item, depth + 1));
      }

      const entries = Object.entries(node);
      if (entries.length > AUDIT_METADATA_LIMITS.MAX_OBJECT_KEYS) {
        throw new AuditValidationError(
          `Audit ${fieldName} object exceeds maximum key count of ${AUDIT_METADATA_LIMITS.MAX_OBJECT_KEYS}`,
          'INVALID_AUDIT_METADATA'
        );
      }

      const clean: Record<string, any> = {};
      for (const [k, v] of entries) {
        if (codePointLength(k) > AUDIT_METADATA_LIMITS.MAX_KEY_LENGTH) {
          throw new AuditValidationError(
            `Audit ${fieldName} object key exceeds maximum length of ${AUDIT_METADATA_LIMITS.MAX_KEY_LENGTH} characters`,
            'INVALID_AUDIT_METADATA'
          );
        }
        if (SENSITIVE_AUDIT_KEYS.has(k.toLowerCase())) {
          continue;
        }
        if (v === undefined) continue;
        clean[k] = sanitizeNode(v, depth + 1);
      }
      return clean;
    } finally {
      ancestors.delete(node);
    }
  };

  const sanitized = sanitizeNode(value, 1);
  const serializedBytes = canonicalJsonbByteLength(sanitized);
  if (serializedBytes > AUDIT_METADATA_LIMITS.MAX_BYTES) {
    throw new AuditValidationError(
      `Audit ${fieldName} exceeds maximum serialized size of ${AUDIT_METADATA_LIMITS.MAX_BYTES} bytes`,
      'INVALID_AUDIT_METADATA'
    );
  }
  return sanitized;
}

export function resolveAuditEventCode(
  input: RecordAuditLogInput,
  organizationId: string | null
): string {
  if (input.eventCode !== undefined) {
    const trimmed = String(input.eventCode).trim();
    if (!VALID_AUDIT_EVENT_CODES.has(trimmed)) {
      throw new AuditValidationError(
        `Invalid or unregistered audit event_code: "${trimmed}"`,
        'INVALID_AUDIT_EVENT_CODE'
      );
    }
    return trimmed;
  }

  if (organizationId === null) {
    return 'PLATFORM_SECURITY_EVENT';
  }

  const entity = (input.entityType || '').toLowerCase();
  if (entity === 'role_permissions') return 'ROLE_PERMISSIONS_UPDATED';
  if (entity === 'user_permissions') return 'USER_PERMISSION_OVERRIDDEN';
  if (entity === 'organization_modules') return 'ORG_ENTITLEMENTS_UPDATED';
  if (entity === 'department_modules') return 'DEPARTMENT_PERMISSIONS_UPDATED';
  if (entity === 'user_roles') {
    if (input.action === 'CREATE') return 'USER_ROLE_ASSIGNED';
    if (input.action === 'DELETE') return 'USER_ROLE_REVOKED';
    return 'USER_ROLE_UPDATED';
  }

  return 'APPLICATION_AUDIT_EVENT';
}

export function isNilUuid(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === NIL_UUID;
}

/**
 * Safely extracts client IP address from trusted server context.
 * Strictly ignores arbitrary client-supplied headers (e.g. X-Forwarded-For)
 * unless the application is explicitly running behind a trusted reverse proxy.
 */
export function extractTrustedIp(req?: Request): string | null {
  if (!req) return null;
  const trustProxy = Boolean(
    process.env.TRUST_PROXY === 'true' || (req.app && req.app.get && req.app.get('trust proxy'))
  );
  if (trustProxy && req.ip) {
    return req.ip;
  }
  // Untrusted proxy mode: rely strictly on verified remote socket address
  const remote = req.socket?.remoteAddress;
  if (!remote) return null;
  if (remote === '::1' || remote === '::ffff:127.0.0.1') return '127.0.0.1';
  return remote.replace(/^::ffff:/, '');
}

/**
 * Resolves trusted actor identity from authoritative server-side session context.
 * Never trusts client request bodies, query params, or unverified frontend headers.
 */
export function extractTrustedActor(
  req?: Request,
  overrideContext?: { system?: boolean; organizationId?: string | null }
): TrustedActor {
  if (overrideContext?.organizationId && isNilUuid(overrideContext.organizationId)) {
    throw new AuditValidationError(
      'Sentinel nil UUID is prohibited for organizationId; pass null for platform-level events'
    );
  }

  if (overrideContext?.system || !req?.user) {
    return {
      actorId: null,
      actorName: 'System / Automated',
      actorEmail: null,
      actorType: 'SYSTEM',
      actorRoleName: 'System Process',
      actorDepartmentName: null,
      organizationId: overrideContext?.organizationId ?? null,
      ipAddress: null,
      userAgent: null,
    };
  }

  const user = req.user;
  let actorType: AuditActorType = 'USER';
  let actorRoleName = 'Member';

  if (user.isSuperAdmin) {
    actorType = 'SUPER_ADMIN';
    actorRoleName = 'Super Administrator';
  } else if (user.isOrganizationAdmin || user.isTenantAdmin) {
    actorType = 'ADMIN';
    actorRoleName = 'Organization Administrator';
  }

  // Look up authoritative name and email from server-side database repository
  const profile = db.getProfileById(user.userId);
  const actorName = profile?.fullName || user.fullName || 'Authenticated User';
  const actorEmail = profile?.email || null;

  // Organization attribution strictly from validated context (Stage A2: NULL for platform scope)
  const rawOrgId = req.organization?.id ?? user.organizationId ?? user.tenantId ?? null;
  let organizationId: string | null = rawOrgId;
  if (isNilUuid(rawOrgId)) {
    if (user.isSuperAdmin) {
      organizationId = null;
    } else {
      throw new AuditValidationError(
        'Sentinel nil UUID is prohibited for organizationId; pass null for platform-level events'
      );
    }
  }

  const ipAddress = extractTrustedIp(req);
  const userAgent =
    req && typeof req.get === 'function'
      ? req.get('user-agent') || null
      : (req?.headers && (req.headers['user-agent'] as string)) || null;

  return {
    actorId: user.userId,
    actorName,
    actorEmail,
    actorType,
    actorRoleName,
    actorDepartmentName: user.departmentId ? (db.getDepartmentById(user.departmentId)?.name || null) : null,
    organizationId,
    ipAddress,
    userAgent,
  };
}

export class AuditLogsService {
  /**
   * Records an immutable audit log entry with trusted actor attribution.
   * Atomically registers with in-memory repository and mirrors to Supabase PostgreSQL.
   */
  public async recordAuditLog(input: RecordAuditLogInput): Promise<AuditLogEntry> {
    const actor = input.actor;
    const actorId = actor ? actor.actorId : null;
    const actorName = actor ? actor.actorName : 'System / Automated';
    const actorEmail = actor ? actor.actorEmail : null;
    const actorType: AuditActorType = actor ? actor.actorType : 'SYSTEM';
    const actorRoleName = actor ? (actor.actorRoleName || null) : 'System / Automated';
    const actorDepartmentName = actor ? (actor.actorDepartmentName || null) : null;

    if (isNilUuid(input.organizationId)) {
      throw new AuditValidationError(
        'Sentinel nil UUID is prohibited for organizationId; pass null for platform-level events'
      );
    }

    const organizationId: string | null =
      input.organizationId !== undefined
        ? input.organizationId
        : (actor?.organizationId ?? null);

    if (isNilUuid(organizationId)) {
      throw new AuditValidationError(
        'Sentinel nil UUID is prohibited for organizationId; pass null for platform-level events'
      );
    }
    const ipAddress = actor?.ipAddress !== undefined ? actor.ipAddress : (input.ipAddress || null);
    const userAgent = actor?.userAgent !== undefined ? actor.userAgent : (input.userAgent || null);
    const eventCode = resolveAuditEventCode(input, organizationId);
    if (organizationId === null && eventCode !== 'PLATFORM_SECURITY_EVENT') {
      throw new AuditValidationError(
        `organizationId is required for non-platform audit event_code: "${eventCode}"`,
        'MISSING_AUDIT_ORGANIZATION_ID'
      );
    }
    const sanitizedOldValues = sanitizeAuditMetadata(input.oldValues, 'old_values');
    const sanitizedNewValues = sanitizeAuditMetadata(input.newValues, 'new_values');

    let auditId: string = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    // WP3 Application Audit RPC Cutover:
    // Route all live database audit writes strictly through public.rpc_record_application_audit_event()
    // with ZERO direct application INSERTs into public.audit_logs.
    // Never swallow real RPC errors or fabricate in-memory success records when the RPC fails.
    let supabase: ReturnType<typeof getSupabaseClient> | null = null;
    try {
      supabase = getSupabaseClient();
    } catch (err: any) {
      const isOfflineIsolation =
        process.env.NODE_ENV !== 'production' &&
        typeof err?.message === 'string' &&
        err.message.includes('Offline Test Isolation Error');
      if (!isOfflineIsolation) {
        throw new AuditPersistenceError('Audit database client unavailable', 'AUDIT_SERVICE_UNAVAILABLE');
      }
      supabase = null;
    }

    if (supabase) {
      const hasRpcMethod = typeof (supabase as any).rpc === 'function';
      if (!hasRpcMethod) {
        // Partial offline unit-test mocks without .rpc() fall back to in-memory repository only in test mode
        const isOfflineTest =
          process.env.NODE_ENV !== 'production' &&
          (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true');
        if (!isOfflineTest) {
          throw new AuditPersistenceError('Audit RPC interface is unavailable', 'AUDIT_RPC_UNAVAILABLE');
        }
      } else {
        const { data, error } = await supabase.rpc('rpc_record_application_audit_event', {
          p_organization_id: organizationId,
          p_actor_id: actorId,
          p_module_id: input.module,
          p_entity_type: input.entityType,
          p_entity_id: input.entityId,
          p_action: input.action,
          p_event_code: eventCode,
          p_old_values: sanitizedOldValues,
          p_new_values: sanitizedNewValues,
          p_client_ip: ipAddress,
          p_user_agent: userAgent,
        });

        if (error) {
          throw new AuditPersistenceError(
            error.message || 'Failed to record application audit event via RPC',
            error.code || 'AUDIT_RPC_FAILED'
          );
        }

        if (typeof data === 'string' && data.trim().length > 0) {
          auditId = data.trim();
        }
      }
    }

    const logEntry: AuditLogEntry = {
      id: auditId,
      organization_id: organizationId,
      actor_id: actorId,
      actor_name: actorName,
      actor_email: actorEmail,
      actor_type: actorType,
      actor_role_name: actorRoleName,
      actor_department_name: actorDepartmentName,
      module_id: input.module,
      entity_type: input.entityType,
      entity_id: input.entityId,
      resource_type: input.entityType,
      resource_id: input.entityId,
      action: input.action,
      event_code: eventCode,
      old_values: sanitizedOldValues,
      new_values: sanitizedNewValues,
      ip_address: ipAddress,
      user_agent: userAgent,
      created_at: createdAt,
    };

    // Append to in-memory repository ONLY after live RPC succeeded (or in offline test mode)
    db.createAuditLog(logEntry);

    return logEntry;
  }

  /**
   * WP3-POST-01 (Strategy A): Atomically executes a persistent organization/legal-entity/
   * statutory-registration PostgreSQL mutation AND canonical rpc_record_application_audit_event()
   * inside ONE PostgreSQL transaction via public.rpc_execute_audited_organization_mutation().
   *
   * If the RPC fails, PostgreSQL rolls back BOTH the business mutation and the audit write,
   * and this method throws AuditPersistenceError (zero partial commit, zero fake audit log).
   * In offline unit-test mode, mirrors the validated audit entry to in-memory db.createAuditLog().
   */
  public async executeAuditedOrganizationMutation(params: {
    operation:
      | 'CREATE_ORG'
      | 'UPDATE_ORG'
      | 'UPDATE_ORG_SETTINGS'
      | 'SUSPEND_ORG'
      | 'REACTIVATE_ORG'
      | 'DELETE_ORG'
      | 'SET_ORG_MODULES'
      | 'CREATE_LEGAL_ENTITY'
      | 'UPDATE_LEGAL_ENTITY'
      | 'DELETE_LEGAL_ENTITY'
      | 'UPSERT_STATUTORY_REG'
      | 'UPDATE_STATUTORY_REG'
      | 'DELETE_STATUTORY_REG';
    organizationId: string;
    payload: Record<string, any>;
    audit: RecordAuditLogInput;
  }): Promise<{ mode: 'atomic_pg' | 'offline'; auditEntry: AuditLogEntry }> {
    const input = params.audit;
    const actor = input.actor;
    const actorId = actor ? actor.actorId : null;
    const actorName = actor ? actor.actorName : 'System / Automated';
    const actorEmail = actor ? actor.actorEmail : null;
    const actorType: AuditActorType = actor ? actor.actorType : 'SYSTEM';
    const actorRoleName = actor ? (actor.actorRoleName || null) : 'System / Automated';
    const actorDepartmentName = actor ? (actor.actorDepartmentName || null) : null;

    if (isNilUuid(params.organizationId) || isNilUuid(input.organizationId)) {
      throw new AuditValidationError(
        'Sentinel nil UUID is prohibited for organizationId; pass null for platform-level events'
      );
    }

    const organizationId: string | null =
      params.operation === 'DELETE_ORG'
        ? null
        : (input.organizationId !== undefined ? input.organizationId : params.organizationId);

    const eventCode =
      params.operation === 'DELETE_ORG'
        ? 'PLATFORM_SECURITY_EVENT'
        : resolveAuditEventCode(input, organizationId);

    if (organizationId === null && eventCode !== 'PLATFORM_SECURITY_EVENT') {
      throw new AuditValidationError(
        `organizationId is required for non-platform audit event_code: "${eventCode}"`,
        'MISSING_AUDIT_ORGANIZATION_ID'
      );
    }

    const sanitizedOldValues = sanitizeAuditMetadata(input.oldValues, 'old_values');
    const sanitizedNewValues = sanitizeAuditMetadata(input.newValues, 'new_values');
    const ipAddress = actor?.ipAddress !== undefined ? actor.ipAddress : (input.ipAddress || null);
    const userAgent = actor?.userAgent !== undefined ? actor.userAgent : (input.userAgent || null);

    let auditId: string = crypto.randomUUID();
    let mode: 'atomic_pg' | 'offline' = 'offline';
    const createdAt = new Date().toISOString();

    let supabase: ReturnType<typeof getSupabaseClient> | null = null;
    try {
      supabase = getSupabaseClient();
    } catch (err: any) {
      const isOfflineIsolation =
        process.env.NODE_ENV !== 'production' &&
        typeof err?.message === 'string' &&
        err.message.includes('Offline Test Isolation Error');
      if (!isOfflineIsolation) {
        throw new AuditPersistenceError('Audit database client unavailable', 'AUDIT_SERVICE_UNAVAILABLE');
      }
      supabase = null;
    }

    if (supabase) {
      const hasRpcMethod = typeof (supabase as any).rpc === 'function';
      if (!hasRpcMethod) {
        const isOfflineTest =
          process.env.NODE_ENV !== 'production' &&
          (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true');
        if (!isOfflineTest) {
          throw new AuditPersistenceError('Audit RPC interface is unavailable', 'AUDIT_RPC_UNAVAILABLE');
        }
      } else {
        const { data, error } = await supabase.rpc('rpc_execute_audited_organization_mutation', {
          p_operation: params.operation,
          p_organization_id: params.organizationId,
          p_actor_id: actorId,
          p_payload: params.payload,
          p_audit_module: input.module,
          p_entity_type: input.entityType,
          p_entity_id: input.entityId,
          p_audit_action: input.action,
          p_event_code: eventCode,
          p_old_values: sanitizedOldValues,
          p_new_values: sanitizedNewValues,
          p_client_ip: ipAddress,
          p_user_agent: userAgent,
        });

        if (error) {
          throw new AuditPersistenceError(
            error.message || 'Atomic organization mutation and audit persistence failed',
            error.code || 'AUDIT_RPC_FAILED'
          );
        }

        mode = 'atomic_pg';
        const returnedAuditId = (data as any)?.auditId;
        if (typeof returnedAuditId === 'string' && returnedAuditId.trim().length > 0) {
          auditId = returnedAuditId.trim();
        }
      }
    }

    const auditEntry: AuditLogEntry = {
      id: auditId,
      organization_id: organizationId,
      actor_id: actorId,
      actor_name: actorName,
      actor_email: actorEmail,
      actor_type: actorType,
      actor_role_name: actorRoleName,
      actor_department_name: actorDepartmentName,
      module_id: input.module,
      entity_type: input.entityType,
      entity_id: input.entityId,
      resource_type: input.entityType,
      resource_id: input.entityId,
      action: input.action,
      event_code: eventCode,
      old_values: sanitizedOldValues,
      new_values: sanitizedNewValues,
      ip_address: ipAddress,
      user_agent: userAgent,
      created_at: createdAt,
    };

    db.createAuditLog(auditEntry);
    return { mode, auditEntry };
  }

  /**
   * Module 2 (ADR-012 + WP3 Strategy A): Atomically executes a persistent department
   * PostgreSQL mutation (CREATE_DEPT, UPDATE_DEPT, DEACTIVATE_DEPT, REACTIVATE_DEPT)
   * AND canonical rpc_record_application_audit_event() inside ONE PostgreSQL transaction
   * via public.rpc_execute_audited_department_mutation().
   *
   * If the RPC fails, PostgreSQL rolls back BOTH the department mutation and audit write.
   */
  public async executeAuditedDepartmentMutation(params: {
    operation: 'CREATE_DEPT' | 'UPDATE_DEPT' | 'DEACTIVATE_DEPT' | 'REACTIVATE_DEPT';
    organizationId: string;
    payload: Record<string, any>;
    audit: RecordAuditLogInput;
  }): Promise<{ mode: 'atomic_pg' | 'offline'; auditEntry: AuditLogEntry; departmentRow?: Record<string, any> }> {
    const input = params.audit;
    const actor = input.actor;
    const actorId = actor ? actor.actorId : null;
    const actorName = actor ? actor.actorName : 'System / Automated';
    const actorEmail = actor ? actor.actorEmail : null;
    const actorType: AuditActorType = actor ? actor.actorType : 'SYSTEM';
    const actorRoleName = actor ? (actor.actorRoleName || null) : 'System / Automated';
    const actorDepartmentName = actor ? (actor.actorDepartmentName || null) : null;

    if (isNilUuid(params.organizationId) || isNilUuid(input.organizationId)) {
      throw new AuditValidationError(
        'Sentinel nil UUID is prohibited for organizationId; pass null for platform-level events'
      );
    }

    const organizationId: string | null =
      input.organizationId !== undefined ? input.organizationId : params.organizationId;

    const eventCode = resolveAuditEventCode(input, organizationId);

    if (organizationId === null && eventCode !== 'PLATFORM_SECURITY_EVENT') {
      throw new AuditValidationError(
        `organizationId is required for non-platform audit event_code: "${eventCode}"`,
        'MISSING_AUDIT_ORGANIZATION_ID'
      );
    }

    const sanitizedOldValues = sanitizeAuditMetadata(input.oldValues, 'old_values');
    const sanitizedNewValues = sanitizeAuditMetadata(input.newValues, 'new_values');
    const ipAddress = actor?.ipAddress !== undefined ? actor.ipAddress : (input.ipAddress || null);
    const userAgent = actor?.userAgent !== undefined ? actor.userAgent : (input.userAgent || null);

    let auditId: string = crypto.randomUUID();
    let mode: 'atomic_pg' | 'offline' = 'offline';
    let departmentRow: Record<string, any> | undefined;
    const createdAt = new Date().toISOString();

    let supabase: ReturnType<typeof getSupabaseClient> | null = null;
    try {
      supabase = getSupabaseClient();
    } catch (err: any) {
      const isOfflineIsolation =
        process.env.NODE_ENV !== 'production' &&
        typeof err?.message === 'string' &&
        err.message.includes('Offline Test Isolation Error');
      if (!isOfflineIsolation) {
        throw new AuditPersistenceError('Audit database client unavailable', 'AUDIT_SERVICE_UNAVAILABLE');
      }
      supabase = null;
    }

    if (supabase) {
      const hasRpcMethod = typeof (supabase as any).rpc === 'function';
      if (!hasRpcMethod) {
        const isOfflineTest =
          process.env.NODE_ENV !== 'production' &&
          (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true');
        if (!isOfflineTest) {
          throw new AuditPersistenceError('Audit RPC interface is unavailable', 'AUDIT_RPC_UNAVAILABLE');
        }
      } else {
        const { data, error } = await supabase.rpc('rpc_execute_audited_department_mutation', {
          p_operation: params.operation,
          p_organization_id: params.organizationId,
          p_actor_id: actorId,
          p_payload: params.payload,
          p_audit_module: input.module,
          p_entity_type: input.entityType,
          p_entity_id: input.entityId,
          p_audit_action: input.action,
          p_event_code: eventCode,
          p_old_values: sanitizedOldValues,
          p_new_values: sanitizedNewValues,
          p_client_ip: ipAddress,
          p_user_agent: userAgent,
        });

        if (error) {
          const pgCode = String(error.code || '');
          if (pgCode === '42501') {
            const err: any = new Error(error.message || 'Forbidden department operation');
            err.statusCode = 403;
            err.code = 'DEPARTMENT_FORBIDDEN';
            throw err;
          }
          if (pgCode === 'P0002') {
            const err: any = new Error(error.message || 'Department not found');
            err.statusCode = 404;
            err.code = 'DEPARTMENT_NOT_FOUND';
            throw err;
          }
          if (pgCode === '23505') {
            const err: any = new Error(error.message || 'Department code already exists in organization');
            err.statusCode = 409;
            err.code = 'DEPARTMENT_CODE_CONFLICT';
            throw err;
          }
          if (pgCode === '22023' || pgCode === '23503' || pgCode === '23514') {
            const err: any = new Error(error.message || 'Invalid department hierarchy or lifecycle operation');
            err.statusCode = 400;
            err.code = 'DEPARTMENT_VALIDATION_ERROR';
            throw err;
          }
          throw new AuditPersistenceError(
            error.message || 'Atomic department mutation and audit persistence failed',
            error.code || 'AUDIT_RPC_FAILED'
          );
        }

        mode = 'atomic_pg';
        const returnedAuditId = (data as any)?.auditId;
        if (typeof returnedAuditId === 'string' && returnedAuditId.trim().length > 0) {
          auditId = returnedAuditId.trim();
        }
        if ((data as any)?.department && typeof (data as any).department === 'object') {
          departmentRow = (data as any).department;
        }
      }
    }

    const auditEntry: AuditLogEntry = {
      id: auditId,
      organization_id: organizationId,
      actor_id: actorId,
      actor_name: actorName,
      actor_email: actorEmail,
      actor_type: actorType,
      actor_role_name: actorRoleName,
      actor_department_name: actorDepartmentName,
      module_id: input.module,
      entity_type: input.entityType,
      entity_id: input.entityId,
      resource_type: input.entityType,
      resource_id: input.entityId,
      action: input.action,
      event_code: eventCode,
      old_values: sanitizedOldValues,
      new_values: sanitizedNewValues,
      ip_address: ipAddress,
      user_agent: userAgent,
      created_at: createdAt,
    };

    db.createAuditLog(auditEntry);
    return { mode, auditEntry, departmentRow };
  }

  /**
   * Fetch audit logs with multi-tenant filtering and zero-join point-in-time snapshot delivery.
   */
  public async getAuditLogs(filter: AuditLogsFilterQuery): Promise<{
    logs: AuditLogEntry[];
    total: number;
    stats: {
      total: number;
      creates: number;
      updates: number;
      deletes: number;
    };
  }> {
    if (isNilUuid(filter.organizationId)) {
      throw new AuditValidationError(
        'Sentinel nil UUID is prohibited for organizationId filter; use PLATFORM for platform-level events'
      );
    }

    try {
      const supabase = getSupabaseClient();
      let query = supabase.from('audit_logs').select('*', { count: 'exact' });

      if (filter.organizationId && filter.organizationId !== 'All') {
        if (filter.organizationId.toUpperCase() === PLATFORM_ORG_FILTER) {
          query = query.is('organization_id', null);
        } else {
          query = query.eq('organization_id', filter.organizationId);
        }
      }

      if (filter.moduleId && filter.moduleId !== 'All') {
        query = query.eq('module_id', filter.moduleId);
      }

      if (filter.action && filter.action !== ('All' as any)) {
        query = query.eq('action', filter.action);
      }

      if (filter.actorId) {
        query = query.eq('actor_id', filter.actorId);
      }

      if (filter.actorType) {
        query = query.eq('actor_type', filter.actorType);
      }

      if (filter.search && filter.search.trim() !== '') {
        const term = `%${filter.search.trim()}%`;
        query = query.or(
          `actor_name.ilike.${term},actor_email.ilike.${term},entity_type.ilike.${term},entity_id.ilike.${term},actor_role_name.ilike.${term}`
        );
      }

      const limit = Math.min(filter.limit || 50, 200);
      const offset = filter.offset || 0;

      query = query
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      const { data, count, error } = await query;

      if (!error && data && data.length > 0) {
        const logs: AuditLogEntry[] = data.map((d: any) => ({
          ...d,
          resource_type: d.resource_type || d.entity_type,
          resource_id: d.resource_id || d.entity_id,
        }));
        const total = count ?? logs.length;

        let creates = 0;
        let updates = 0;
        let deletes = 0;

        for (const log of logs) {
          if (log.action === 'CREATE') creates++;
          else if (log.action === 'UPDATE') updates++;
          else if (log.action === 'DELETE') deletes++;
        }

        return {
          logs,
          total,
          stats: { total, creates, updates, deletes },
        };
      }
    } catch {
      // Fallback
    }

    // Repository fallback
    return db.getAuditLogs(filter);
  }

  /**
   * Fetch a single audit log entry by ID.
   */
  public async getAuditLogById(id: string): Promise<AuditLogEntry | null> {
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (!error) {
        // READ-04: Authoritative database null result ({ data: null, error: null })
        // MUST return null and MUST NOT fall back to an in-memory record.
        if (!data) {
          return null;
        }
        return {
          ...data,
          resource_type: data.resource_type || data.entity_type,
          resource_id: data.resource_id || data.entity_id,
        } as AuditLogEntry;
      }
      console.error('Supabase getAuditLogById error:', error);
    } catch (err) {
      console.error('Exception in getAuditLogById:', err);
    }

    return db.getAuditLogById(id);
  }
}

export const auditLogsService = new AuditLogsService();
