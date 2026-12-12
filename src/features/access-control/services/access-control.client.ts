// ==============================================================================
// JK-PAYROLL (PAYPULSE): ACCESS CONTROL API CLIENT
// Role Permission Matrix & User Permission Overrides (via authFetch)
// File: src/features/access-control/services/access-control.client.ts
// ==============================================================================

import { authFetch } from '../../../client/lib/auth-session.js';
import type {
  RolePermissionMatrixData,
  UserOverrideMemberSummary,
  UserPermissionOverrideEntry,
  UserPermissionOverridesDetail,
} from '../types.js';

export class AccessControlApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'AccessControlApiError';
    this.status = status;
    this.code = code;
  }
}

async function parseErrorResponse(
  res: Response,
  fallbackMessage: string
): Promise<AccessControlApiError> {
  let code: string | undefined;
  let message = fallbackMessage;

  try {
    const body = await res.json();
    if (body && typeof body === 'object') {
      if (typeof body.code === 'string') code = body.code;
      if (typeof body.error === 'string' && body.error.trim()) {
        message = body.error.trim();
      } else if (typeof body.message === 'string' && body.message.trim()) {
        message = body.message.trim();
      }
    }
  } catch {
    // Non-JSON error body; keep fallback
  }

  return new AccessControlApiError(message, res.status, code);
}

export interface AccessControlRequestOptions {
  signal?: AbortSignal;
}

export async function fetchRolePermissionMatrix(
  roleId: string,
  options: AccessControlRequestOptions = {}
): Promise<RolePermissionMatrixData> {
  const res = await authFetch(`/api/access-control/matrix/${encodeURIComponent(roleId)}`, {
    method: 'GET',
    signal: options.signal,
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to load role permission matrix.');
  }
  const json = await res.json();
  if (!json?.data) {
    throw new AccessControlApiError('Invalid role permission matrix response.', 500, 'INVALID_RESPONSE');
  }
  return json.data as RolePermissionMatrixData;
}

export async function updateRolePermissionMatrix(
  roleId: string,
  grantedActionIds: string[]
): Promise<{ roleId: string; grantedActionIds: string[]; grantedCount: number }> {
  const res = await authFetch(`/api/access-control/matrix/${encodeURIComponent(roleId)}`, {
    method: 'PUT',
    body: JSON.stringify({ grantedActionIds }),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to update role permission matrix.');
  }
  const json = await res.json();
  return json.data as { roleId: string; grantedActionIds: string[]; grantedCount: number };
}

export async function fetchUserOverrideMembers(
  options: AccessControlRequestOptions = {}
): Promise<UserOverrideMemberSummary[]> {
  const res = await authFetch('/api/access-control/user-overrides/members', {
    method: 'GET',
    signal: options.signal,
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to load organization members.');
  }
  const json = await res.json();
  return Array.isArray(json?.data) ? (json.data as UserOverrideMemberSummary[]) : [];
}

export async function fetchUserPermissionOverrides(
  userId: string,
  options: AccessControlRequestOptions = {}
): Promise<UserPermissionOverridesDetail> {
  const res = await authFetch(
    `/api/access-control/user-overrides/${encodeURIComponent(userId)}`,
    {
      method: 'GET',
      signal: options.signal,
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to load user permission overrides.');
  }
  const json = await res.json();
  if (!json?.data) {
    throw new AccessControlApiError('Invalid user overrides response.', 500, 'INVALID_RESPONSE');
  }
  return json.data as UserPermissionOverridesDetail;
}

export async function updateUserPermissionOverrides(
  userId: string,
  overrides: UserPermissionOverrideEntry[]
): Promise<{
  userId: string;
  organizationId: string;
  overrides: UserPermissionOverrideEntry[];
  grantCount: number;
  denyCount: number;
  effectivePermissions: string[];
}> {
  const res = await authFetch(
    `/api/access-control/user-overrides/${encodeURIComponent(userId)}`,
    {
      method: 'PUT',
      body: JSON.stringify({ overrides }),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to save user permission overrides.');
  }
  const json = await res.json();
  return json.data;
}

export async function resetUserPermissionOverrides(
  userId: string
): Promise<{
  userId: string;
  organizationId: string;
  overrides: UserPermissionOverrideEntry[];
  effectivePermissions: string[];
}> {
  const res = await authFetch(
    `/api/access-control/user-overrides/${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to reset user permission overrides.');
  }
  const json = await res.json();
  return json.data;
}
