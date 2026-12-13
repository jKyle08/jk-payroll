// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4: PERMISSION & ERROR UTILITIES
// Pure, fail-closed client helpers enforcing Product Owner Policy Boundaries.
// File: src/features/organization-members/utils/member-permissions.ts
// ==============================================================================

import { containsSensitiveDetails } from '../../../client/components/ui/toast/toast-error-handler.js';
import {
  ListOrganizationMembersParams,
  OrganizationMemberApiError,
  OrganizationMemberRecord,
} from '../types.js';

/**
 * Exact backend-verified lifecycle permission identifiers from P3 routes.
 */
export const ORGANIZATION_MEMBER_PERMISSIONS = {
  DEACTIVATE: 'OrganizationMember.Deactivate',
  REACTIVATE: 'OrganizationMember.Reactivate',
} as const;

export type OrganizationMemberLifecyclePermission =
  (typeof ORGANIZATION_MEMBER_PERMISSIONS)[keyof typeof ORGANIZATION_MEMBER_PERMISSIONS];

export interface OrganizationMemberActorSnapshot {
  userId?: string;
  tenantId?: string;
  organizationId?: string;
  isSuperAdmin?: boolean;
  isTenantAdmin?: boolean;
  isOrganizationAdmin?: boolean;
  isOrganizationOwner?: boolean;
  effectivePermissions?: string[] | null;
}

/**
 * Presentation-level check for accessing the Organization Members lookup view.
 * Mirrors backend `requireTenantAdmin` on GET /api/organization-members.
 * Backend remains the final authorization authority.
 */
export function canAccessOrganizationMembersLookup(
  user: OrganizationMemberActorSnapshot | null | undefined
): boolean {
  if (!user) return false;
  return Boolean(
    user.isTenantAdmin === true ||
      user.isOrganizationAdmin === true ||
      user.isSuperAdmin === true
  );
}

/**
 * Strict fail-closed visibility check for Deactivate Membership.
 *
 * Non-negotiable policy boundaries:
 * - Platform Super Admin NEVER receives organization-actor lifecycle privileges.
 * - Organization Owner status does NOT bypass explicit permission checks.
 * - ORG_ADMIN / isTenantAdmin status alone does NOT authorize Deactivate.
 * - Requires exact `OrganizationMember.Deactivate` in `effectivePermissions`.
 */
export function canDeactivateOrganizationMember(
  user: OrganizationMemberActorSnapshot | null | undefined
): boolean {
  if (!user) return false;
  if (user.isSuperAdmin === true) return false;
  if (!Array.isArray(user.effectivePermissions)) return false;
  return user.effectivePermissions.includes(ORGANIZATION_MEMBER_PERMISSIONS.DEACTIVATE);
}

/**
 * Strict fail-closed visibility check for Reactivate Membership.
 *
 * Non-negotiable policy boundaries:
 * - Platform Super Admin NEVER receives organization-actor lifecycle privileges.
 * - Organization Owner status does NOT bypass explicit permission checks.
 * - ORG_ADMIN / isTenantAdmin status alone does NOT authorize Reactivate.
 * - Requires exact `OrganizationMember.Reactivate` in `effectivePermissions`.
 */
export function canReactivateOrganizationMember(
  user: OrganizationMemberActorSnapshot | null | undefined
): boolean {
  if (!user) return false;
  if (user.isSuperAdmin === true) return false;
  if (!Array.isArray(user.effectivePermissions)) return false;
  return user.effectivePermissions.includes(ORGANIZATION_MEMBER_PERMISSIONS.REACTIVATE);
}

/**
 * Determines which lifecycle actions are visible for a specific member row/detail view.
 */
export function getAvailableMemberLifecycleActions(
  user: OrganizationMemberActorSnapshot | null | undefined,
  member: Pick<OrganizationMemberRecord, 'isActive'> | null | undefined
): { canDeactivate: boolean; canReactivate: boolean } {
  if (!user || !member) {
    return { canDeactivate: false, canReactivate: false };
  }

  return {
    canDeactivate: member.isActive === true && canDeactivateOrganizationMember(user),
    canReactivate: member.isActive === false && canReactivateOrganizationMember(user),
  };
}

/**
 * Builds a strict query string containing ONLY backend-supported P3 parameters.
 * Never includes client-supplied `organizationId`, `actorId`, `isOwner`, or `roleId`.
 */
export function buildOrganizationMembersQueryString(
  params: ListOrganizationMembersParams = {}
): string {
  const query = new URLSearchParams();

  if (params.status && (params.status === 'all' || params.status === 'active' || params.status === 'inactive')) {
    query.set('status', params.status);
  }

  const deptId = params.departmentId?.trim();
  if (deptId && deptId !== 'all') {
    query.set('departmentId', deptId);
  }

  const search = params.search?.trim();
  if (search) {
    query.set('search', search.slice(0, 120));
  }

  if (typeof params.limit === 'number' && Number.isFinite(params.limit)) {
    const clampedLimit = Math.min(Math.max(Math.trunc(params.limit), 1), 200);
    query.set('limit', String(clampedLimit));
  }

  if (typeof params.offset === 'number' && Number.isFinite(params.offset)) {
    const clampedOffset = Math.max(Math.trunc(params.offset), 0);
    query.set('offset', String(clampedOffset));
  }

  return query.toString();
}

/**
 * Computes a valid 1-based page number so searches or mutations never leave
 * pagination on an out-of-range page.
 */
export function calculateValidPage(
  currentPage: number,
  total: number,
  pageSize: number
): number {
  const safeSize = Math.max(1, Math.trunc(pageSize || 1));
  const safeTotal = Math.max(0, Math.trunc(total || 0));
  const totalPages = Math.max(1, Math.ceil(safeTotal / safeSize));
  const safeCurrent = Math.max(1, Math.trunc(currentPage || 1));
  return Math.min(safeCurrent, totalPages);
}

export interface FormattedMemberError {
  title: string;
  message: string;
  status?: number;
  code?: string;
  isPermissionError: boolean;
  isNotFound: boolean;
  isConflict: boolean;
}

/**
 * Maps backend HTTP status codes and P3 error codes into safe, user-facing messages
 * without exposing stack traces, SQL errors, or internal implementation details.
 */
export function formatOrganizationMemberApiError(
  error: unknown,
  fallbackMessage = 'Unable to complete the organization membership request.'
): FormattedMemberError {
  let status: number | undefined;
  let code: string | undefined;
  let rawMessage = '';

  if (error instanceof OrganizationMemberApiError) {
    status = error.status;
    code = error.code;
    rawMessage = error.message;
  } else if (error instanceof Error) {
    rawMessage = error.message;
    const anyErr = error as unknown as Record<string, unknown>;
    if (typeof anyErr.status === 'number') status = anyErr.status;
    if (typeof anyErr.code === 'string') code = anyErr.code;
  } else if (typeof error === 'object' && error !== null) {
    const obj = error as Record<string, unknown>;
    if (typeof obj.status === 'number') status = obj.status;
    if (typeof obj.code === 'string') code = obj.code;
    if (typeof obj.error === 'string') rawMessage = obj.error;
    else if (typeof obj.message === 'string') rawMessage = obj.message;
  } else if (typeof error === 'string') {
    rawMessage = error;
  }

  const isSafeBackendMessage =
    Boolean(rawMessage) &&
    rawMessage.length <= 240 &&
    !containsSensitiveDetails(rawMessage);

  if (status === 401 || code === 'UNAUTHORIZED') {
    return {
      title: 'Session Expired',
      message: 'Your session has expired or is no longer valid. Please sign in again.',
      status: 401,
      code,
      isPermissionError: false,
      isNotFound: false,
      isConflict: false,
    };
  }

  if (status === 403) {
    if (code === 'ORGANIZATION_LIFECYCLE_FORBIDDEN') {
      return {
        title: 'Action Not Permitted',
        message:
          'Platform Super Admin accounts cannot perform organization member lifecycle actions.',
        status: 403,
        code,
        isPermissionError: true,
        isNotFound: false,
        isConflict: false,
      };
    }
    if (code === 'INSUFFICIENT_PERMISSIONS') {
      return {
        title: 'Permission Required',
        message:
          'You do not have the required explicit lifecycle permission for this action. Your permissions may have changed—please refresh the page.',
        status: 403,
        code,
        isPermissionError: true,
        isNotFound: false,
        isConflict: false,
      };
    }
    if (code === 'ORGANIZATION_CONTEXT_REQUIRED') {
      return {
        title: 'Organization Context Required',
        message:
          'An active organization context is required to view or manage organization members.',
        status: 403,
        code,
        isPermissionError: true,
        isNotFound: false,
        isConflict: false,
      };
    }
    if (code === 'ACCOUNT_INACTIVE') {
      return {
        title: 'Account Inactive',
        message: 'Your account is currently inactive and cannot perform this operation.',
        status: 403,
        code,
        isPermissionError: true,
        isNotFound: false,
        isConflict: false,
      };
    }
    return {
      title: 'Access Denied',
      message: isSafeBackendMessage
        ? rawMessage
        : 'You do not have permission to perform this action.',
      status: 403,
      code,
      isPermissionError: true,
      isNotFound: false,
      isConflict: false,
    };
  }

  if (status === 404 || code === 'ORGANIZATION_MEMBER_NOT_FOUND') {
    return {
      title: 'Membership Not Found',
      message:
        'This organization membership could not be found in your current organization. It may no longer be available.',
      status: 404,
      code,
      isPermissionError: false,
      isNotFound: true,
      isConflict: false,
    };
  }

  if (status === 409 || code === 'CONCURRENT_STATE_DRIFT') {
    return {
      title: 'Membership State Changed',
      message:
        'This membership was updated by another request. The list will be refreshed so you can review the latest state.',
      status: 409,
      code,
      isPermissionError: false,
      isNotFound: false,
      isConflict: true,
    };
  }

  if (status === 422 || code === 'MEMBERSHIP_INVARIANT_VIOLATION') {
    return {
      title: 'Lifecycle Rule Prevented Change',
      message: isSafeBackendMessage
        ? rawMessage
        : 'This membership cannot be modified due to an organization membership policy constraint.',
      status: 422,
      code,
      isPermissionError: false,
      isNotFound: false,
      isConflict: false,
    };
  }

  if (status === 400 || code === 'VALIDATION_ERROR' || code === 'INVALID_LIFECYCLE_REQUEST') {
    return {
      title: 'Invalid Request',
      message: isSafeBackendMessage
        ? rawMessage
        : 'The request parameters were not valid. Please check your input and try again.',
      status: 400,
      code,
      isPermissionError: false,
      isNotFound: false,
      isConflict: false,
    };
  }

  return {
    title: 'Request Failed',
    message: isSafeBackendMessage ? rawMessage : fallbackMessage,
    status,
    code,
    isPermissionError: false,
    isNotFound: false,
    isConflict: false,
  };
}
