// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4: ORGANIZATION MEMBERS API CLIENT
// Integrates strictly with existing P3 backend endpoints via `authFetch`.
// Never sends client-supplied actorId, organizationId, isOwner, or roleId.
// File: src/features/organization-members/services/organization-member.client.ts
// ==============================================================================

import { authFetch } from '../../../client/lib/auth-session.js';
import {
  DeactivateOrganizationMemberPayload,
  ListOrganizationMembersParams,
  OrganizationMemberApiError,
  OrganizationMemberDepartmentOption,
  OrganizationMemberLifecycleResult,
  OrganizationMemberListResponse,
  OrganizationMemberRecord,
} from '../types.js';
import { buildOrganizationMembersQueryString } from '../utils/member-permissions.js';

async function parseErrorResponse(
  res: Response,
  fallbackMessage: string
): Promise<OrganizationMemberApiError> {
  let code: string | undefined;
  let requiredPermission: string | undefined;
  let message = fallbackMessage;

  try {
    const body = await res.json();
    if (body && typeof body === 'object') {
      if (typeof body.code === 'string') code = body.code;
      if (typeof body.requiredPermission === 'string') {
        requiredPermission = body.requiredPermission;
      }
      if (typeof body.error === 'string' && body.error.trim()) {
        message = body.error.trim();
      } else if (typeof body.message === 'string' && body.message.trim()) {
        message = body.message.trim();
      }
    }
  } catch {
    // Non-JSON error response; keep fallback message.
  }

  return new OrganizationMemberApiError(message, res.status, code, requiredPermission);
}

export interface OrganizationMemberRequestOptions {
  signal?: AbortSignal;
}

/**
 * Lists organization members for the authenticated organization context.
 * Endpoint: GET /api/organization-members
 */
export async function fetchOrganizationMembers(
  params: ListOrganizationMembersParams = {},
  options: OrganizationMemberRequestOptions = {}
): Promise<OrganizationMemberListResponse> {
  const qs = buildOrganizationMembersQueryString(params);
  const url = qs ? `/api/organization-members?${qs}` : '/api/organization-members';

  const res = await authFetch(url, { method: 'GET', signal: options.signal });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to load organization members.');
  }

  const json = await res.json();
  const items: OrganizationMemberRecord[] = Array.isArray(json?.data) ? json.data : [];
  const meta = {
    total: typeof json?.meta?.total === 'number' ? json.meta.total : items.length,
    limit: typeof json?.meta?.limit === 'number' ? json.meta.limit : params.limit ?? 50,
    offset: typeof json?.meta?.offset === 'number' ? json.meta.offset : params.offset ?? 0,
  };

  return { items, meta };
}

/**
 * Fetches a single organization membership by ID within the authenticated organization context.
 * Endpoint: GET /api/organization-members/:membershipId
 */
export async function fetchOrganizationMemberById(
  membershipId: string,
  options: OrganizationMemberRequestOptions = {}
): Promise<OrganizationMemberRecord> {
  const res = await authFetch(
    `/api/organization-members/${encodeURIComponent(membershipId)}`,
    { method: 'GET', signal: options.signal }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to load membership details.');
  }

  const json = await res.json();
  if (!json?.data || typeof json.data !== 'object') {
    throw new OrganizationMemberApiError(
      'Received an invalid membership detail response.',
      500,
      'INVALID_RESPONSE'
    );
  }

  return json.data as OrganizationMemberRecord;
}

/**
 * Deactivates an organization membership.
 * Endpoint: POST /api/organization-members/:membershipId/deactivate
 * Strict body: `{}` or `{ reason: string }` (max 500 chars).
 */
export async function deactivateOrganizationMember(
  membershipId: string,
  payload?: DeactivateOrganizationMemberPayload
): Promise<OrganizationMemberLifecycleResult> {
  const trimmedReason =
    typeof payload?.reason === 'string' ? payload.reason.trim() : '';
  const bodyPayload: Record<string, string> = trimmedReason
    ? { reason: trimmedReason.slice(0, 500) }
    : {};

  const res = await authFetch(
    `/api/organization-members/${encodeURIComponent(membershipId)}/deactivate`,
    {
      method: 'POST',
      body: JSON.stringify(bodyPayload),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to deactivate organization membership.');
  }

  const json = await res.json();
  if (!json?.data || typeof json.data !== 'object') {
    throw new OrganizationMemberApiError(
      'Received an invalid deactivation response.',
      500,
      'INVALID_RESPONSE'
    );
  }

  return json.data as OrganizationMemberLifecycleResult;
}

/**
 * Reactivates an organization membership.
 * Endpoint: POST /api/organization-members/:membershipId/reactivate
 * Strict body: `{}` (verified by backend `reactivateOrganizationMemberSchema`).
 */
export async function reactivateOrganizationMember(
  membershipId: string
): Promise<OrganizationMemberLifecycleResult> {
  const res = await authFetch(
    `/api/organization-members/${encodeURIComponent(membershipId)}/reactivate`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to reactivate organization membership.');
  }

  const json = await res.json();
  if (!json?.data || typeof json.data !== 'object') {
    throw new OrganizationMemberApiError(
      'Received an invalid reactivation response.',
      500,
      'INVALID_RESPONSE'
    );
  }

  return json.data as OrganizationMemberLifecycleResult;
}

export interface OrganizationMemberDepartmentOptionsRequest extends OrganizationMemberRequestOptions {
  organizationId?: string | null;
}

/**
 * Optionally loads departments for the authenticated organization to populate
 * the department filter dropdown. Scopes explicitly to the active organizationId
 * (preventing cross-tenant department leakage for Platform Super Admin) and fails
 * silently to `[]` if the user does not hold `Department.View` permission.
 */
export async function fetchOrganizationMemberDepartmentOptions(
  options: OrganizationMemberDepartmentOptionsRequest = {}
): Promise<
  OrganizationMemberDepartmentOption[]
> {
  try {
    const trimmedOrgId =
      typeof options.organizationId === 'string' ? options.organizationId.trim() : '';
    const url = trimmedOrgId
      ? `/api/departments?organizationId=${encodeURIComponent(trimmedOrgId)}`
      : '/api/departments';
    const res = await authFetch(url, {
      method: 'GET',
      signal: options.signal,
    });
    if (!res.ok) return [];
    const json = await res.json();
    const list = Array.isArray(json?.data) ? json.data : [];
    return list
      .filter((d: any) => d && typeof d.id === 'string')
      .map((d: any) => ({
        id: String(d.id),
        code: String(d.code || ''),
        name: String(d.name || 'Department'),
      }))
      .sort((a: OrganizationMemberDepartmentOption, b: OrganizationMemberDepartmentOption) =>
        a.name.localeCompare(b.name)
      );
  } catch {
    return [];
  }
}
