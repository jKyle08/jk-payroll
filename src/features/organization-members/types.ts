// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4: ORGANIZATION MEMBERS CLIENT TYPES
// Client-safe TypeScript contracts strictly aligned with P3 backend responses.
// File: src/features/organization-members/types.ts
// ==============================================================================

export interface OrganizationMemberRecord {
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

export interface OrganizationMemberListMeta {
  total: number;
  limit: number;
  offset: number;
}

export interface OrganizationMemberListResponse {
  items: OrganizationMemberRecord[];
  meta: OrganizationMemberListMeta;
}

export type OrganizationMemberLifecycleOutcome =
  | 'DEACTIVATED'
  | 'ALREADY_INACTIVE'
  | 'REACTIVATED'
  | 'ALREADY_ACTIVE';

export interface OrganizationMemberLifecycleResult {
  success: boolean;
  changed: boolean;
  outcome: OrganizationMemberLifecycleOutcome;
  membershipId: string;
  organizationId: string;
  userId: string;
  isActive: boolean;
  authVersion: number;
  auditId: string | null;
}

export type OrganizationMemberStatusFilter = 'all' | 'active' | 'inactive';

export interface OrganizationMemberFilterState {
  search: string;
  status: OrganizationMemberStatusFilter;
  departmentId: string;
}

export interface OrganizationMemberDepartmentOption {
  id: string;
  code: string;
  name: string;
}

export interface ListOrganizationMembersParams {
  status?: OrganizationMemberStatusFilter;
  departmentId?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface DeactivateOrganizationMemberPayload {
  reason?: string | null;
}

export class OrganizationMemberApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly requiredPermission?: string;

  constructor(
    message: string,
    status: number,
    code?: string,
    requiredPermission?: string
  ) {
    super(message);
    this.name = 'OrganizationMemberApiError';
    this.status = status;
    this.code = code;
    this.requiredPermission = requiredPermission;
  }
}
