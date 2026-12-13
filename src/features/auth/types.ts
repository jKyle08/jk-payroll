// ==============================================================================
// JK-PAYROLL: AUTH FEATURE TYPES
// File: src/features/auth/types.ts
// ==============================================================================

export interface LoginInput {
  email: string;
  password: string;
}

export interface RegisterInput {
  email: string;
  password: string;
  fullName: string;
  invitationToken: string;
}

export interface UserSessionData {
  userId: string;
  email: string;
  fullName: string;
  tenantId: string;
  /** Alias of tenantId (organization-based naming) */
  organizationId?: string;
  tenantName: string;
  tenantCode: string;
  departmentId: string | null;
  departmentName: string;
  isOrganizationOwner?: boolean;
  isOrganizationAdmin?: boolean;
  isTenantAdmin: boolean;
  isSuperAdmin: boolean;
  requiresOrganizationSelection?: boolean;
  organizations?: Array<{
    id: string;
    name: string;
    code: string;
    isOwner: boolean;
    departmentId: string | null;
  }>;
  token: string;
  effectivePermissions: string[];
}

export interface AuthResponse {
  token: string;
  user: UserSessionData;
}

/** Authenticated user shape used by client hooks */
export type AuthUser = UserSessionData;
