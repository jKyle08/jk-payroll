// ==============================================================================
// JK-PAYROLL: ORGANIZATION CONTEXT & MEMBERSHIP VALIDATION SERVICE
// File: src/features/organizations/organization-context.service.ts
// Findings: SEC-FIND-04, SEC-FIND-08
// ==============================================================================

import { Request } from 'express';
import { db } from '../../server/db/repository.js';
import { getSupabaseClient } from '../../server/db/supabase.js';
import { Tenant, OrganizationMember, AuthUserContext } from '../../shared/types/index.js';
import { isSuperAdmin } from '../../server/middleware/rbac.guard.js';

export interface OrganizationEligibilityResult {
  valid: boolean;
  status: 'ACTIVE' | 'INACTIVE' | 'EXPIRED' | 'NOT_FOUND';
  error?: string;
  code?: 'ORGANIZATION_NOT_FOUND' | 'INACTIVE_ORGANIZATION' | 'INACTIVE_OR_EXPIRED_ORGANIZATION';
}

export interface OrganizationMembershipResult {
  valid: boolean;
  member?: OrganizationMember;
  error?: string;
  code?: 'TENANT_ACCESS_DENIED' | 'ORGANIZATION_ACCESS_DENIED' | 'UNAUTHORIZED' | 'AUTH_VERSION_INVALID';
}

export interface OrganizationContextResolutionResult {
  valid: boolean;
  organization?: Tenant;
  membership?: OrganizationMember;
  selectionPending?: boolean;
  error?: string;
  code?: string;
  statusCode?: number;
}

const STRICT_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_TEST_ORG_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function isValidOrganizationIdentifier(value: string): boolean {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed !== value) return false;
  if (isOfflineUnitTestMode()) {
    return SAFE_TEST_ORG_ID_PATTERN.test(trimmed);
  }
  return STRICT_UUID_PATTERN.test(trimmed);
}

export function isValidPositiveAuthVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && Number.isSafeInteger(value) && value >= 1;
}

/**
 * Parses end_date into a millisecond timestamp.
 * - Null / undefined: Returns null (unlimited subscription)
 * - ISO Timestamps (e.g. 2026-12-31T18:00:00Z): Returns exact timestamp
 * - Date-only format (YYYY-MM-DD): Evaluated as valid through the end of that calendar day (23:59:59.999Z in UTC)
 */
export function parseExpirationTimestamp(endDate: string | Date | null | undefined): number | null {
  if (!endDate) return null;
  if (endDate instanceof Date) {
    return endDate.getTime();
  }
  const trimmed = String(endDate).trim();
  if (!trimmed) return null;

  // Calendar day format (YYYY-MM-DD): valid throughout that day until 23:59:59.999 UTC
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T23:59:59.999Z`).getTime();
  }

  const parsed = new Date(trimmed).getTime();
  return isNaN(parsed) ? null : parsed;
}

/**
 * Determines whether an organization's subscription has expired relative to a reference time.
 */
export function isOrganizationExpired(
  endDate: string | Date | null | undefined,
  referenceTime = Date.now()
): boolean {
  const expirationTimestamp = parseExpirationTimestamp(endDate);
  if (expirationTimestamp === null) {
    return false; // Unlimited access
  }
  return referenceTime > expirationTimestamp;
}

/**
 * Validates organization status and subscription expiration.
 */
export function validateOrganizationEligibility(
  organization?: Tenant | null,
  referenceTime = Date.now()
): OrganizationEligibilityResult {
  if (!organization) {
    return {
      valid: false,
      status: 'NOT_FOUND',
      error: 'Organization not found',
      code: 'ORGANIZATION_NOT_FOUND',
    };
  }

  // Active status check: must not be suspended or onboarding
  const isStatusActive =
    organization.isActive !== false &&
    (!organization.status || organization.status.toLowerCase() === 'active');

  if (!isStatusActive) {
    return {
      valid: false,
      status: 'INACTIVE',
      error: 'Forbidden: Tenant account is inactive or suspended',
      code: 'INACTIVE_ORGANIZATION',
    };
  }

  // Expiration check
  if (isOrganizationExpired(organization.endDate, referenceTime)) {
    return {
      valid: false,
      status: 'EXPIRED',
      error: 'Organization subscription or access period has expired. Access blocked.',
      code: 'INACTIVE_OR_EXPIRED_ORGANIZATION',
    };
  }

  return {
    valid: true,
    status: 'ACTIVE',
  };
}

/**
 * Timeout wrapper for remote database queries to prevent hangs when offline or during tests.
 */
async function withSupabaseTimeout<T = any>(
  promise: PromiseLike<T> | Promise<T>,
  timeoutMs = (process.env.NODE_ENV === 'test' ? 150 : 2000)
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const res = await Promise.race([Promise.resolve(promise), timeoutPromise]);
    return res as T | null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Offline unit-test mode is strictly limited to local Vitest runs without hosted Supabase.
 * In ALL real runtimes (production, development, staging, and hosted tests), authorization
 * NEVER reads from or caches into the process-local in-memory repository (WP2-REV-04 / P1-REV-03).
 */
export function isOfflineUnitTestMode(): boolean {
  const nodeEnv = (process.env.NODE_ENV || '').toLowerCase();
  if (nodeEnv === 'production' || nodeEnv === 'staging' || nodeEnv === 'development') return false;
  if (process.env.RUN_HOSTED_SUPABASE_TESTS === 'true') return false;
  return Boolean(
    nodeEnv === 'test' ||
      process.env.VITEST === 'true' ||
      process.env.VITEST_WORKER_ID
  );
}

/**
 * Retrieves an organization record from PostgreSQL on every request in live runtimes
 * (both production and nonproduction), using the in-memory repository strictly in offline unit tests.
 */
export async function fetchOrganizationById(orgId: string): Promise<Tenant | undefined> {
  if (isOfflineUnitTestMode()) {
    const localTenant = db.getTenantById(orgId);
    if (localTenant) return localTenant;
  }

  try {
    const supabase = getSupabaseClient();
    const res = await withSupabaseTimeout(
      supabase
        .from('organizations')
        .select('*')
        .eq('id', orgId)
        .maybeSingle()
    );

    if (res && !res.error) {
      const remoteTenant = res.data;
      if (!remoteTenant) {
        return undefined;
      }
      const status = remoteTenant.status || (remoteTenant.is_active ? 'Active' : 'Suspended');
      return {
        id: remoteTenant.id,
        name: remoteTenant.name,
        code: remoteTenant.code,
        slug: remoteTenant.slug,
        isActive: status === 'Active',
        status,
        startDate: remoteTenant.start_date || remoteTenant.created_at,
        endDate: remoteTenant.end_date,
        createdAt: new Date(remoteTenant.created_at),
        updatedAt: new Date(remoteTenant.updated_at),
      };
    }
  } catch {
    // Fail closed below in live runtimes
  }

  return undefined;
}

/**
 * Validates that the authenticated user possesses an active membership in the target organization.
 * WP2-REV-04: Never reads from or writes to process-local in-memory cache in production OR
 * live nonproduction (development) runtimes. Offline in-memory lookup is strictly restricted
 * to offline unit tests.
 */
export async function validateUserOrganizationMembership(
  organizationId: string,
  userId: string
): Promise<OrganizationMembershipResult> {
  // 1. Offline unit-test fixture repository ONLY (never reachable in production or live development)
  if (isOfflineUnitTestMode()) {
    const localMember = db.getOrganizationMember(organizationId, userId);
    if (localMember) {
      if (localMember.isActive === false) {
        return {
          valid: false,
          member: localMember,
          error: 'Forbidden: Organization membership is inactive',
          code: 'ORGANIZATION_ACCESS_DENIED',
        };
      }
      // P3-REV-06: If an offline fixture explicitly sets an invalid authVersion, fail closed.
      // Only undefined (historical pre-P3 offline fixture) normalizes to 1 in offline test mode.
      if (localMember.authVersion !== undefined && !isValidPositiveAuthVersion(localMember.authVersion)) {
        console.error('[Auth] Invalid offline membership authVersion detected', {
          organizationId,
          userId,
          membershipId: localMember.id,
        });
        return {
          valid: false,
          error: 'Forbidden: Invalid organization membership authorization version',
          code: 'AUTH_VERSION_INVALID',
        };
      }
      const normalizedLocal: OrganizationMember =
        localMember.authVersion === undefined ? { ...localMember, authVersion: 1 } : localMember;
      return { valid: true, member: normalizedLocal };
    }
  }

  // 2. Live PostgreSQL lookup on every request (no indefinite process-local caching)
  try {
    const supabase = getSupabaseClient();
    const res = await withSupabaseTimeout(
      supabase
        .from('organization_members')
        .select('id, organization_id, user_id, role_id, department_id, is_owner, is_active, auth_version, created_at, updated_at')
        .eq('organization_id', organizationId)
        .eq('user_id', userId)
        .maybeSingle()
    );

    if (res && !res.error) {
      const remoteMember = res.data;
      if (!remoteMember) {
        return {
          valid: false,
          error: 'Forbidden: User is not an active member of this organization',
          code: 'ORGANIZATION_ACCESS_DENIED',
        };
      }

      // P3-REV-06: Never default null/invalid database auth_version to 1; fail closed.
      if (!isValidPositiveAuthVersion(remoteMember.auth_version)) {
        console.error('[Auth] Invalid database auth_version detected on organization_members', {
          organizationId,
          userId,
          membershipId: remoteMember.id,
        });
        return {
          valid: false,
          error: 'Forbidden: Invalid organization membership authorization version',
          code: 'AUTH_VERSION_INVALID',
        };
      }

      const member: OrganizationMember = {
        id: remoteMember.id,
        organizationId: remoteMember.organization_id,
        userId: remoteMember.user_id,
        roleId: remoteMember.role_id,
        departmentId: remoteMember.department_id,
        isOwner: Boolean(remoteMember.is_owner),
        // P1-REV-02: Strict boolean check (null/undefined fails closed)
        isActive: remoteMember.is_active === true,
        authVersion: remoteMember.auth_version,
        createdAt: new Date(remoteMember.created_at),
        updatedAt: new Date(remoteMember.updated_at),
      };

      if (member.isActive !== true) {
        return {
          valid: false,
          member,
          error: 'Forbidden: Organization membership is inactive',
          code: 'ORGANIZATION_ACCESS_DENIED',
        };
      }
      return { valid: true, member };
    }
  } catch {
    // Fail closed below
  }

  // 3. Phase 1.1.1: NO profile-based fallback. profiles.organization_id / token claims are not
  //    membership proof; only an active organization_members record authorizes access.
  return {
    valid: false,
    error: 'Forbidden: User is not an active member of this organization',
    code: 'ORGANIZATION_ACCESS_DENIED',
  };
}

/**
 * Canonical normalization for Organization Admin role codes.
 * Matches PostgreSQL rpc_assign_organization_admin() / enforce_organization_role_assignment().
 */
export function isOrganizationAdminRoleCode(code?: string | null): boolean {
  if (!code || typeof code !== 'string') return false;
  const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return normalized === 'ORGADMIN' || normalized === 'ORGANIZATIONADMIN';
}

/**
 * Resolves authoritative Organization Admin status for an active organization member (P1-03 / OM-HIGH-03).
 * - Organization Owners are distinct (`isOrganizationOwner = true`) and also carry org-admin authority.
 * - Non-owner Organization Admins are recognized from their active `user_roles` / `organization_members.role_id`
 *   assignment referencing an active `ORG_ADMIN` role in the target organization — NEVER from stale
 *   `profiles.is_organization_admin` alone.
 * - Fails closed (`false`) if membership is inactive/missing or role assignment is removed/inactive.
 */
export async function resolveActiveOrganizationAdminStatus(
  organizationId: string,
  userId: string,
  membership?: OrganizationMember
): Promise<boolean> {
  if (!organizationId || !userId || !membership || membership.isActive !== true) {
    return false;
  }

  if (membership.isOwner) {
    return true;
  }

  if (isOfflineUnitTestMode()) {
    return db.hasActiveOrganizationAdminRole(organizationId, userId);
  }

  try {
    const supabase = getSupabaseClient();

    // 1. Check authoritative user_roles -> roles binding for (organization_id, user_id)
    const userRoleRes = await withSupabaseTimeout(
      supabase
        .from('user_roles')
        .select('role_id, roles!inner(id, organization_id, code, is_active)')
        .eq('organization_id', organizationId)
        .eq('user_id', userId)
        .maybeSingle()
    );

    // P1-REV-05: Fail closed immediately if authoritative user_roles query errors,
    // returns null, or times out — NEVER fall through to membership.roleId.
    if (!userRoleRes || userRoleRes.error) {
      return false;
    }

    if (userRoleRes.data) {
      const joinedRole = Array.isArray(userRoleRes.data.roles)
        ? userRoleRes.data.roles[0]
        : userRoleRes.data.roles;
      if (
        joinedRole &&
        joinedRole.is_active === true &&
        (joinedRole.organization_id === organizationId || joinedRole.organization_id === null) &&
        isOrganizationAdminRoleCode(joinedRole.code)
      ) {
        return true;
      }
      // Authoritative user_roles row exists and is NOT an active ORG_ADMIN role -> fail closed
      return false;
    }

    // 2. Fallback to organization_members.role_id ONLY when user_roles query succeeded with zero rows
    if (membership.roleId) {
      const roleRes = await withSupabaseTimeout(
        supabase
          .from('roles')
          .select('id, organization_id, code, is_active')
          .eq('id', membership.roleId)
          .eq('organization_id', organizationId)
          .maybeSingle()
      );
      if (
        roleRes &&
        !roleRes.error &&
        roleRes.data &&
        roleRes.data.is_active === true &&
        isOrganizationAdminRoleCode(roleRes.data.code)
      ) {
        return true;
      }
    }
  } catch {
    // Fail closed
  }

  return false;
}

export interface ActiveOrganizationMembershipSummary {
  member: OrganizationMember;
  organization: Tenant;
}

export interface EligibleMembershipsLookupResult {
  ok: boolean;
  memberships: ActiveOrganizationMembershipSummary[];
  error?: string;
}

/**
 * Retrieves all active organization memberships whose organizations are active and unexpired (P1-04 / OM-HIGH-04),
 * distinguishing a real zero-membership result (`ok: true, memberships: []`) from a lookup failure (`ok: false`).
 */
export async function fetchEligibleActiveMembershipsStrict(
  userId: string
): Promise<EligibleMembershipsLookupResult> {
  if (!userId) return { ok: true, memberships: [] };

  const results: ActiveOrganizationMembershipSummary[] = [];

  if (isOfflineUnitTestMode()) {
    const localMembers = db
      .getOrganizationMembersByUser(userId)
      .filter((m) => m.isActive !== false);

    for (const member of localMembers) {
      const org = await fetchOrganizationById(member.organizationId);
      if (!org) continue;
      const eligibility = validateOrganizationEligibility(org);
      if (eligibility.valid) {
        results.push({ member, organization: org });
      }
    }
    return { ok: true, memberships: results };
  }

  try {
    const supabase = getSupabaseClient();
    const res = await withSupabaseTimeout(
      supabase
        .from('organization_members')
        .select('id, organization_id, user_id, role_id, department_id, is_owner, is_active, auth_version, created_at, updated_at')
        .eq('user_id', userId)
        .eq('is_active', true)
    );

    if (!res || res.error || !Array.isArray(res.data)) {
      return {
        ok: false,
        memberships: [],
        error: res?.error?.message || 'Membership lookup timed out or failed',
      };
    }

    for (const row of res.data) {
      // P1-REV-02: Strict boolean check (skip null/undefined/false rows)
      if (row.is_active !== true) continue;
      if (!isValidPositiveAuthVersion(row.auth_version)) continue;
      const member: OrganizationMember = {
        id: row.id,
        organizationId: row.organization_id,
        userId: row.user_id,
        roleId: row.role_id,
        departmentId: row.department_id,
        isOwner: Boolean(row.is_owner),
        isActive: row.is_active === true,
        authVersion: row.auth_version,
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
      };
      const org = await fetchOrganizationById(member.organizationId);
      if (!org) continue;
      const eligibility = validateOrganizationEligibility(org);
      if (eligibility.valid) {
        results.push({ member, organization: org });
      }
    }
    return { ok: true, memberships: results };
  } catch (err: any) {
    return {
      ok: false,
      memberships: [],
      error: err?.message || 'Membership lookup failed',
    };
  }
}

/**
 * Retrieves all active organization memberships whose organizations are active and unexpired (P1-04 / OM-HIGH-04).
 * Never fabricates a default organization and never returns inactive/suspended/expired organizations.
 */
export async function fetchEligibleActiveMemberships(
  userId: string
): Promise<ActiveOrganizationMembershipSummary[]> {
  const lookup = await fetchEligibleActiveMembershipsStrict(userId);
  return lookup.ok ? lookup.memberships : [];
}

/**
 * Checks if the request targets platform-wide administrative functions where Super Admins
 * are authorized to view or manage inactive/expired organizations.
 */
export function isAdministrativeRoute(req: Request): boolean {
  const originalUrl = req.originalUrl || req.url || '';
  const baseUrl = req.baseUrl || '';
  const path = req.path || '';

  return (
    originalUrl.startsWith('/api/organizations') ||
    originalUrl.startsWith('/api/super-admin') ||
    baseUrl.startsWith('/api/organizations') ||
    baseUrl.startsWith('/api/super-admin') ||
    path.startsWith('/organizations') ||
    path.startsWith('/super-admin')
  );
}

const EXACT_ORG_SELECTION_EXEMPT_PATHS = new Set<string>([
  '/api/auth/me',
  '/api/auth/switch-organization',
  '/api/auth/logout',
]);

const EXACT_AUTH_ROUTER_EXEMPT_SUBPATHS = new Set<string>([
  '/me',
  '/switch-organization',
  '/logout',
]);

function normalizeRoutePath(rawUrl: string): string {
  const withoutQuery = rawUrl.split('?')[0].split('#')[0].trim();
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) {
    return withoutQuery.slice(0, -1);
  }
  return withoutQuery;
}

/**
 * Narrow, exact exempt-route matching (P3-REV-04):
 * Only `/api/auth/me`, `/api/auth/switch-organization`, and `/api/auth/logout` are exempt
 * from pre-selection organization enforcement. Never matches broad prefixes or non-auth `/me` routes.
 */
export function isOrganizationSelectionExemptRoute(req: Request): boolean {
  const normalizedOriginal = normalizeRoutePath(req.originalUrl || req.url || '');
  if (EXACT_ORG_SELECTION_EXEMPT_PATHS.has(normalizedOriginal)) {
    return true;
  }

  const normalizedBase = normalizeRoutePath(req.baseUrl || '');
  const normalizedPath = normalizeRoutePath(req.path || '');
  if (normalizedBase === '/api/auth' && EXACT_AUTH_ROUTER_EXEMPT_SUBPATHS.has(normalizedPath)) {
    return true;
  }

  return false;
}

/**
 * Centralized Organization Context Resolution:
 * Resolves, validates, and scopes the active organization context for the incoming request.
 *
 * Security invariants:
 * - P3-REV-03: Rejects conflicting `x-organization-id` vs `x-tenant-id` headers (`400`),
 *   rejects malformed organization IDs (`400`), and rejects conflicts between an explicit
 *   token organization claim and a requested organization header (`403`).
 * - P1-REV-04 / P3-REV-04: Multi-org users without explicit org selection fail closed
 *   (`409 ORGANIZATION_SELECTION_REQUIRED`); single-active-org users resolve to their sole
 *   eligible active organization even if `profile.tenantId` is stale or null; membership
 *   lookup errors fail closed (`503`).
 */
export async function resolveOrganizationContext(
  req: Request,
  user: AuthUserContext,
  options?: { hasExplicitTokenOrg?: boolean; tokenOrganizationId?: string }
): Promise<OrganizationContextResolutionResult> {
  const rawOrgHeader = req.headers['x-organization-id'];
  const rawTenantHeader = req.headers['x-tenant-id'];

  if (Array.isArray(rawOrgHeader) || Array.isArray(rawTenantHeader)) {
    return {
      valid: false,
      statusCode: 400,
      code: 'INVALID_ORGANIZATION_ID',
      error: 'Duplicate organization context headers are not allowed',
    };
  }

  const orgHeaderTrimmed = typeof rawOrgHeader === 'string' ? rawOrgHeader.trim() : '';
  const tenantHeaderTrimmed = typeof rawTenantHeader === 'string' ? rawTenantHeader.trim() : '';

  // P3-REV-03: Reject conflicting x-organization-id and x-tenant-id aliases
  if (orgHeaderTrimmed && tenantHeaderTrimmed && orgHeaderTrimmed !== tenantHeaderTrimmed) {
    return {
      valid: false,
      statusCode: 400,
      code: 'ORGANIZATION_HEADER_CONFLICT',
      error: 'Conflicting x-organization-id and x-tenant-id headers',
    };
  }

  const requestedOrgId = orgHeaderTrimmed || tenantHeaderTrimmed || undefined;

  // Reject malformed header organization identifier
  if (requestedOrgId !== undefined && !isValidOrganizationIdentifier(requestedOrgId)) {
    return {
      valid: false,
      statusCode: 400,
      code: 'INVALID_ORGANIZATION_ID',
      error: 'Invalid organization identifier format',
    };
  }

  const explicitTokenOrgId =
    options?.tokenOrganizationId?.trim() ||
    (options?.hasExplicitTokenOrg && user.tenantId ? user.tenantId.trim() : undefined);

  if (explicitTokenOrgId !== undefined && !isValidOrganizationIdentifier(explicitTokenOrgId)) {
    return {
      valid: false,
      statusCode: 400,
      code: 'INVALID_ORGANIZATION_ID',
      error: 'Invalid token organization identifier format',
    };
  }

  // P3-REV-03: Reject conflict between explicit token organization claim and request header
  if (explicitTokenOrgId && requestedOrgId && explicitTokenOrgId !== requestedOrgId) {
    return {
      valid: false,
      statusCode: 403,
      code: 'ORGANIZATION_CONTEXT_CONFLICT',
      error: 'Forbidden: Requested organization header conflicts with token organization claim',
    };
  }

  const isUserSuperAdmin = isSuperAdmin(user);
  const isExemptRoute = isOrganizationSelectionExemptRoute(req);

  let resolvedImplicitOrgId: string | undefined;

  // P1-REV-04 / P3-REV-04: Resolve implicit organization context from active eligible memberships
  if (!isUserSuperAdmin && !requestedOrgId && !explicitTokenOrgId) {
    const lookup = await fetchEligibleActiveMembershipsStrict(user.userId);
    if (!lookup.ok) {
      return {
        valid: false,
        statusCode: 503,
        code: 'ORGANIZATION_MEMBERSHIP_LOOKUP_FAILED',
        error: 'Unable to verify organization memberships',
      };
    }

    const eligibleMemberships = lookup.memberships;

    if (isExemptRoute) {
      // Exempt auth routes (/api/auth/me, /api/auth/switch-organization, /api/auth/logout):
      // Never lock out multi-org or stale-profile users; expose validated single org only if 1 exists.
      if (eligibleMemberships.length === 1) {
        return {
          valid: true,
          organization: eligibleMemberships[0].organization,
          membership: eligibleMemberships[0].member,
        };
      }
      return {
        valid: true,
        selectionPending: true,
      };
    }

    if (eligibleMemberships.length > 1) {
      return {
        valid: false,
        statusCode: 409,
        code: 'ORGANIZATION_SELECTION_REQUIRED',
        error: 'Multiple active organizations found; explicit organization selection is required',
      };
    }

    if (eligibleMemberships.length === 1) {
      // P3-REV-04: Select the user's sole active eligible organization even if profile.tenantId is stale/null
      resolvedImplicitOrgId = eligibleMemberships[0].organization.id;
    } else {
      // Zero eligible active memberships: check if profile.tenantId is expired/inactive to preserve
      // specific error codes (INACTIVE_ORGANIZATION / INACTIVE_OR_EXPIRED_ORGANIZATION / ORGANIZATION_ACCESS_DENIED)
      resolvedImplicitOrgId = user.tenantId || undefined;
    }
  }

  const targetOrgId = requestedOrgId || explicitTokenOrgId || resolvedImplicitOrgId || (isUserSuperAdmin ? user.tenantId : undefined);

  if (!targetOrgId) {
    return {
      valid: false,
      statusCode: 403,
      code: 'ORGANIZATION_ACCESS_DENIED',
      error: 'Forbidden: User is not an active member of any eligible organization',
    };
  }

  // 1. Fetch target organization
  const organization = await fetchOrganizationById(targetOrgId);
  if (!organization) {
    return {
      valid: false,
      statusCode: 404,
      code: 'ORGANIZATION_NOT_FOUND',
      error: 'Organization not found',
    };
  }

  // 2. Validate Membership: Super Admin has platform-wide access; all others require active membership
  let membership: OrganizationMember | undefined;
  if (!isUserSuperAdmin) {
    const membershipResult = await validateUserOrganizationMembership(targetOrgId, user.userId);
    if (!membershipResult.valid) {
      return {
        valid: false,
        statusCode: membershipResult.code === 'AUTH_VERSION_INVALID' ? 401 : 403,
        code: membershipResult.code || 'ORGANIZATION_ACCESS_DENIED',
        error: membershipResult.error || 'Forbidden: Access denied to requested organization',
      };
    }
    membership = membershipResult.member;
  } else {
    // For Super Admin, check if local membership exists
    membership = db.getOrganizationMember(targetOrgId, user.userId);
  }

  // 3. Validate Organization Status & Expiration
  // Privileged Super Admin can only bypass organization expiration/status on explicit administrative routes
  const allowAdminBypass = isUserSuperAdmin && isAdministrativeRoute(req);
  if (!allowAdminBypass) {
    const eligibility = validateOrganizationEligibility(organization);
    if (!eligibility.valid) {
      return {
        valid: false,
        statusCode: 403,
        code: eligibility.code || 'INACTIVE_OR_EXPIRED_ORGANIZATION',
        error: eligibility.error || 'Organization access is blocked',
      };
    }
  }

  return {
    valid: true,
    organization,
    membership,
  };
}
