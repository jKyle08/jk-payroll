// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P3: ORGANIZATION MEMBERS SERVICE
// File: src/features/organization-members/organization-member.service.ts
//
// PO-DEC-08 Option A Centralized Invocation Boundary:
//   - Sole authorized invocation site for:
//       * public.rpc_deactivate_organization_member()
//       * public.rpc_reactivate_organization_member()
//   - Always supplies mandatory non-null p_organization_id and p_actor_id from
//     verified server request context (never from client body/params).
//   - Zero owner-specific permission bypass; zero automatic permission grants.
//   - Lookup-oriented queries only (no generic CRUD, no physical DELETE).
// ==============================================================================

import { getSupabaseClient } from '../../server/db/supabase.js';
import { db } from '../../server/db/repository.js';
import { isOfflineUnitTestMode } from '../organizations/organization-context.service.js';
import { authInvalidationOutboxService } from '../organizations/auth-invalidation-outbox.service.js';

export class OrganizationMemberServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'OrganizationMemberServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface OrganizationMemberLookupRecord {
  membershipId: string;
  organizationId: string;
  userId: string;
  fullName: string;
  email: string;
  profileIsActive: boolean;
  isActive: boolean;
  isOwner: boolean;
  roleId: string | null;
  roleCode: string | null;
  roleName: string | null;
  departmentId: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  authVersion: number;
  deactivatedAt: string | null;
  deactivatedBy: string | null;
  deactivationReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemberLifecycleRpcResult {
  success: boolean;
  changed: boolean;
  outcome: 'DEACTIVATED' | 'ALREADY_INACTIVE' | 'REACTIVATED' | 'ALREADY_ACTIVE';
  membershipId: string;
  organizationId: string;
  userId: string;
  isActive: boolean;
  authVersion: number;
  auditId: string | null;
}

export interface ListOrganizationMembersFilters {
  status?: 'all' | 'active' | 'inactive';
  departmentId?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface MemberLifecycleActorContext {
  actorId: string;
  organizationId: string;
  clientIp?: string | null;
  userAgent?: string | null;
}

function mapPgErrorToServiceError(error: any, fallbackMessage: string): OrganizationMemberServiceError {
  const pgCode = String(error?.code || '').trim();
  const message = String(error?.message || fallbackMessage);

  if (pgCode === 'P0002') {
    // Uniform 404 for both nonexistent and cross-organization membership IDs (P2.1-B)
    return new OrganizationMemberServiceError(404, 'ORGANIZATION_MEMBER_NOT_FOUND', 'Organization membership not found');
  }
  if (pgCode === '42501') {
    return new OrganizationMemberServiceError(403, 'ORGANIZATION_MEMBER_FORBIDDEN', message);
  }
  if (pgCode === '22023') {
    return new OrganizationMemberServiceError(400, 'INVALID_LIFECYCLE_REQUEST', message);
  }
  if (pgCode === '23514') {
    return new OrganizationMemberServiceError(422, 'MEMBERSHIP_INVARIANT_VIOLATION', message);
  }
  if (pgCode === '40001') {
    return new OrganizationMemberServiceError(409, 'CONCURRENT_STATE_DRIFT', message);
  }

  return new OrganizationMemberServiceError(500, 'LIFECYCLE_MUTATION_FAILED', fallbackMessage);
}

/**
 * Sanitizes a user-provided search term for PostgREST `.or(...ilike...)` queries (P3.2-D / P3.1-REV-04):
 * - Strips PostgREST structural filter metacharacters (commas, parens, asterisks, quotes, backslashes).
 * - Rejects metacharacter-only / wildcard-only inputs (e.g. "%%%", "()", "___") by returning `''`
 *   so callers explicitly return an empty result instead of silently dropping the filter.
 * - Escapes SQL ILIKE wildcards (`%` and `_`) so they are matched as literal characters.
 */
export function sanitizePostgrestIlikeTerm(rawSearch: string): string {
  const withoutFilterMeta = rawSearch
    .trim()
    .replace(/[,()*\\'"]/g, '')
    .trim();

  if (!withoutFilterMeta || /^[%_]+$/.test(withoutFilterMeta)) {
    return '';
  }

  return withoutFilterMeta.replace(/([%_])/g, '\\$1');
}

export class OrganizationMemberService {
  /**
   * Lists memberships strictly scoped to the verified organizationId.
   * Lookup-oriented administrative view (no generic CRUD).
   */
  public async listOrganizationMembers(
    organizationId: string,
    filters: ListOrganizationMembersFilters = {}
  ): Promise<{ items: OrganizationMemberLookupRecord[]; total: number }> {
    if (!organizationId) {
      throw new OrganizationMemberServiceError(400, 'ORGANIZATION_CONTEXT_REQUIRED', 'Organization ID is required');
    }

    const status = filters.status ?? 'all';
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
    const offset = Math.max(filters.offset ?? 0, 0);
    const searchLower = filters.search?.trim().toLowerCase() || '';
    const safeSearch = searchLower ? sanitizePostgrestIlikeTerm(searchLower) : '';

    // P3.2-D (P3.1-REV-04): If the caller explicitly requested a non-empty search
    // containing only stripped metacharacters or wildcards (e.g. "%%%", "()", "___"),
    // NEVER drop the filter to return an unfiltered member list — return an empty result.
    if (searchLower && !safeSearch) {
      return {
        items: [],
        total: 0,
      };
    }

    if (isOfflineUnitTestMode()) {
      const members = Array.from(db.organizationMembers.values()).filter(
        (m) => m.organizationId === organizationId
      );
      const literalSearch = searchLower
        ? searchLower.replace(/[,()*\\'"]/g, '').trim()
        : '';
      const mapped: OrganizationMemberLookupRecord[] = [];
      for (const m of members) {
        if (status === 'active' && m.isActive !== true) continue;
        if (status === 'inactive' && m.isActive === true) continue;
        if (filters.departmentId && m.departmentId !== filters.departmentId) continue;

        const profile = db.getProfileById(m.userId);
        const role = m.roleId ? db.getRoleById(m.roleId) : undefined;
        const dept = m.departmentId ? db.getDepartmentById(m.departmentId) : undefined;
        const fullName = profile?.fullName || '';
        const email = profile?.email || '';

        if (
          literalSearch &&
          !fullName.toLowerCase().includes(literalSearch) &&
          !email.toLowerCase().includes(literalSearch)
        ) {
          continue;
        }

        mapped.push({
          membershipId: m.id,
          organizationId: m.organizationId,
          userId: m.userId,
          fullName,
          email,
          profileIsActive: profile?.isActive === true,
          isActive: m.isActive === true,
          isOwner: Boolean(m.isOwner),
          roleId: m.roleId ?? null,
          roleCode: role?.code ?? null,
          roleName: role?.name ?? null,
          departmentId: m.departmentId ?? null,
          departmentCode: dept?.code ?? null,
          departmentName: dept?.name ?? null,
          authVersion: m.authVersion ?? 1,
          deactivatedAt: m.deactivatedAt ? new Date(m.deactivatedAt).toISOString() : null,
          deactivatedBy: m.deactivatedBy ?? null,
          deactivationReason: m.deactivationReason ?? null,
          createdAt: m.createdAt.toISOString(),
          updatedAt: m.updatedAt.toISOString(),
        });
      }

      // Deterministic ordering matching live SQL (created_at ASC, id ASC)
      mapped.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.membershipId.localeCompare(b.membershipId));

      return {
        items: mapped.slice(offset, offset + limit),
        total: mapped.length,
      };
    }

    const supabase = getSupabaseClient();

    let query = supabase
      .from('organization_members')
      .select(
        `
        id,
        organization_id,
        user_id,
        role_id,
        department_id,
        is_owner,
        is_active,
        auth_version,
        deactivated_at,
        deactivated_by,
        deactivation_reason,
        created_at,
        updated_at,
        profiles!inner(id, full_name, email, is_active),
        roles(id, code, name),
        departments(id, code, name)
      `,
        { count: 'exact' }
      )
      .eq('organization_id', organizationId);

    if (status === 'active') {
      query = query.eq('is_active', true);
    } else if (status === 'inactive') {
      query = query.eq('is_active', false);
    }

    if (filters.departmentId) {
      query = query.eq('department_id', filters.departmentId);
    }

    // P3-REV-07 / P3.2-D: Apply sanitized search predicate in PostgreSQL BEFORE pagination and exact counting
    if (safeSearch) {
      query = query.or(
        `full_name.ilike.%${safeSearch}%,email.ilike.%${safeSearch}%`,
        { referencedTable: 'profiles' }
      );
    }

    // P3.2-D: Deterministic secondary sort by unique membership `id` tie-breaker
    query = query
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + limit - 1);

    const { data, error, count } = await query;
    if (error) {
      throw new OrganizationMemberServiceError(500, 'MEMBER_LOOKUP_FAILED', `Failed to load organization members: ${error.message}`);
    }

    const rows = Array.isArray(data) ? data : [];
    const items: OrganizationMemberLookupRecord[] = rows.map((row: any) => {
      const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
      const role = Array.isArray(row.roles) ? row.roles[0] : row.roles;
      const dept = Array.isArray(row.departments) ? row.departments[0] : row.departments;
      return {
        membershipId: row.id,
        organizationId: row.organization_id,
        userId: row.user_id,
        fullName: profile?.full_name || '',
        email: profile?.email || '',
        profileIsActive: profile?.is_active === true,
        isActive: row.is_active === true,
        isOwner: Boolean(row.is_owner),
        roleId: row.role_id ?? null,
        roleCode: role?.code ?? null,
        roleName: role?.name ?? null,
        departmentId: row.department_id ?? null,
        departmentCode: dept?.code ?? null,
        departmentName: dept?.name ?? null,
        authVersion: typeof row.auth_version === 'number' ? row.auth_version : 1,
        deactivatedAt: row.deactivated_at ?? null,
        deactivatedBy: row.deactivated_by ?? null,
        deactivationReason: row.deactivation_reason ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });

    return {
      items,
      total: count ?? items.length,
    };
  }

  /**
   * Looks up one membership strictly within organizationId (returns 404 for both
   * nonexistent and cross-organization membership IDs).
   */
  public async getOrganizationMemberById(
    organizationId: string,
    membershipId: string
  ): Promise<OrganizationMemberLookupRecord> {
    if (!organizationId || !membershipId) {
      throw new OrganizationMemberServiceError(400, 'INVALID_LOOKUP_REQUEST', 'Organization ID and membership ID are required');
    }

    if (isOfflineUnitTestMode()) {
      const members = Array.from(db.organizationMembers.values()).filter(
        (m) => m.organizationId === organizationId
      );
      const match = members.find((m) => m.id === membershipId);
      if (!match) {
        throw new OrganizationMemberServiceError(404, 'ORGANIZATION_MEMBER_NOT_FOUND', 'Organization membership not found');
      }
      const profile = db.getProfileById(match.userId);
      const role = match.roleId ? db.getRoleById(match.roleId) : undefined;
      const dept = match.departmentId ? db.getDepartmentById(match.departmentId) : undefined;
      return {
        membershipId: match.id,
        organizationId: match.organizationId,
        userId: match.userId,
        fullName: profile?.fullName || '',
        email: profile?.email || '',
        profileIsActive: profile?.isActive === true,
        isActive: match.isActive === true,
        isOwner: Boolean(match.isOwner),
        roleId: match.roleId ?? null,
        roleCode: role?.code ?? null,
        roleName: role?.name ?? null,
        departmentId: match.departmentId ?? null,
        departmentCode: dept?.code ?? null,
        departmentName: dept?.name ?? null,
        authVersion: match.authVersion ?? 1,
        deactivatedAt: match.deactivatedAt ? new Date(match.deactivatedAt).toISOString() : null,
        deactivatedBy: match.deactivatedBy ?? null,
        deactivationReason: match.deactivationReason ?? null,
        createdAt: match.createdAt.toISOString(),
        updatedAt: match.updatedAt.toISOString(),
      };
    }

    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('organization_members')
      .select(
        `
        id,
        organization_id,
        user_id,
        role_id,
        department_id,
        is_owner,
        is_active,
        auth_version,
        deactivated_at,
        deactivated_by,
        deactivation_reason,
        created_at,
        updated_at,
        profiles!inner(id, full_name, email, is_active),
        roles(id, code, name),
        departments(id, code, name)
      `
      )
      .eq('organization_id', organizationId)
      .eq('id', membershipId)
      .maybeSingle();

    if (error) {
      throw new OrganizationMemberServiceError(500, 'MEMBER_LOOKUP_FAILED', `Failed to fetch organization member: ${error.message}`);
    }

    if (!data) {
      throw new OrganizationMemberServiceError(404, 'ORGANIZATION_MEMBER_NOT_FOUND', 'Organization membership not found');
    }

    const profile = Array.isArray((data as any).profiles) ? (data as any).profiles[0] : (data as any).profiles;
    const role = Array.isArray((data as any).roles) ? (data as any).roles[0] : (data as any).roles;
    const dept = Array.isArray((data as any).departments) ? (data as any).departments[0] : (data as any).departments;

    return {
      membershipId: data.id,
      organizationId: data.organization_id,
      userId: data.user_id,
      fullName: profile?.full_name || '',
      email: profile?.email || '',
      profileIsActive: profile?.is_active === true,
      isActive: data.is_active === true,
      isOwner: Boolean(data.is_owner),
      roleId: data.role_id ?? null,
      roleCode: role?.code ?? null,
      roleName: role?.name ?? null,
      departmentId: data.department_id ?? null,
      departmentCode: dept?.code ?? null,
      departmentName: dept?.name ?? null,
      authVersion: typeof data.auth_version === 'number' ? data.auth_version : 1,
      deactivatedAt: data.deactivated_at ?? null,
      deactivatedBy: data.deactivated_by ?? null,
      deactivationReason: data.deactivation_reason ?? null,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  }

  /**
   * Sole centralized PO-DEC-08 invocation site for public.rpc_deactivate_organization_member().
   * Mandatory non-null p_organization_id and p_actor_id are derived strictly from verified server context.
   */
  public async deactivateOrganizationMember(
    ctx: MemberLifecycleActorContext,
    membershipId: string,
    reason?: string | null
  ): Promise<MemberLifecycleRpcResult> {
    if (!ctx.organizationId || !ctx.actorId || !membershipId) {
      throw new OrganizationMemberServiceError(
        400,
        'INVALID_LIFECYCLE_REQUEST',
        'Valid organization ID, actor ID, and membership ID are required'
      );
    }

    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rpc_deactivate_organization_member', {
      p_membership_id: membershipId,
      p_actor_id: ctx.actorId,
      p_organization_id: ctx.organizationId,
      p_reason: reason?.trim() || null,
      p_client_ip: ctx.clientIp || null,
      p_user_agent: ctx.userAgent || null,
    });

    if (error) {
      throw mapPgErrorToServiceError(error, 'Failed to deactivate organization membership');
    }

    if (!data || typeof data !== 'object' || (data as any).success !== true) {
      throw new OrganizationMemberServiceError(
        500,
        'LIFECYCLE_MUTATION_FAILED',
        'PostgreSQL lifecycle RPC returned an invalid response'
      );
    }

    const result = data as MemberLifecycleRpcResult;
    if (result.changed && typeof result.authVersion === 'number') {
      authInvalidationOutboxService.recordObservedVersion({
        organizationId: result.organizationId,
        userId: result.userId,
        membershipId: result.membershipId,
        authVersion: result.authVersion,
        isActive: false,
        eventType: 'ORGANIZATION_MEMBER_DEACTIVATED',
      });
    }

    return result;
  }

  /**
   * Sole centralized PO-DEC-08 invocation site for public.rpc_reactivate_organization_member().
   * Mandatory non-null p_organization_id and p_actor_id are derived strictly from verified server context.
   */
  public async reactivateOrganizationMember(
    ctx: MemberLifecycleActorContext,
    membershipId: string
  ): Promise<MemberLifecycleRpcResult> {
    if (!ctx.organizationId || !ctx.actorId || !membershipId) {
      throw new OrganizationMemberServiceError(
        400,
        'INVALID_LIFECYCLE_REQUEST',
        'Valid organization ID, actor ID, and membership ID are required'
      );
    }

    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rpc_reactivate_organization_member', {
      p_membership_id: membershipId,
      p_actor_id: ctx.actorId,
      p_organization_id: ctx.organizationId,
      p_client_ip: ctx.clientIp || null,
      p_user_agent: ctx.userAgent || null,
    });

    if (error) {
      throw mapPgErrorToServiceError(error, 'Failed to reactivate organization membership');
    }

    if (!data || typeof data !== 'object' || (data as any).success !== true) {
      throw new OrganizationMemberServiceError(
        500,
        'LIFECYCLE_MUTATION_FAILED',
        'PostgreSQL lifecycle RPC returned an invalid response'
      );
    }

    const result = data as MemberLifecycleRpcResult;
    if (result.changed && typeof result.authVersion === 'number') {
      authInvalidationOutboxService.recordObservedVersion({
        organizationId: result.organizationId,
        userId: result.userId,
        membershipId: result.membershipId,
        authVersion: result.authVersion,
        isActive: true,
        eventType: 'ORGANIZATION_MEMBER_REACTIVATED',
      });
    }

    return result;
  }
}

export const organizationMemberService = new OrganizationMemberService();
