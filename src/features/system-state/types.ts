// ==============================================================================
// PAYPULSE: SYSTEM STATE & MODULE AVAILABILITY TYPES
// File: src/features/system-state/types.ts
// ==============================================================================

export type SystemAvailabilityState =
  | 'AVAILABLE'
  | 'NO_MODULES'
  | 'MAINTENANCE'
  | 'UNDER_DEVELOPMENT'
  | 'UNAUTHORIZED'
  | 'LOADING'
  | 'ERROR';

export type MaintenanceScope = 'platform' | 'organization' | 'module';

export type ModuleReleaseStatus = 'RELEASED' | 'UNDER_DEVELOPMENT';

export interface MaintenanceInfo {
  active: boolean;
  scope: MaintenanceScope;
  /** Optional operator-configured announcement. Never fabricated. */
  announcement?: string | null;
  /** Only populated when explicitly configured by operators. */
  expectedRestoration?: string | null;
  /** Only populated when explicitly configured by operators. */
  supportContact?: string | null;
  /** Human-readable affected module or service name (module-scoped maintenance). */
  affectedService?: string | null;
}

export interface ModuleAvailabilityEntry {
  code: string;
  name: string;
  status: 'AVAILABLE' | 'MAINTENANCE' | 'UNDER_DEVELOPMENT';
  releaseStatus: ModuleReleaseStatus;
  maintenance?: MaintenanceInfo;
  releaseAnnouncement?: string | null;
}

export interface SystemAvailabilityResponse {
  checkedAt: string;
  globalMaintenance: MaintenanceInfo;
  organizationMaintenance: MaintenanceInfo;
  organization: {
    id: string;
    name: string;
    code: string;
    /** False when a non-SuperAdmin organization has zero allocated modules. */
    hasAllocatedModules: boolean;
    /** Only modules allocated to this organization (never leaks unallocated modules). */
    allocatedModules: string[];
  } | null;
  /** Availability keyed by module code (scoped strictly to authorized/allocated modules). */
  modules: Record<string, ModuleAvailabilityEntry>;
  /** Optional configured administrator/support contact email or URL. */
  supportContact?: string | null;
}

export interface PublicSystemStatusResponse {
  checkedAt: string;
  maintenance: MaintenanceInfo;
}

/**
 * Authoritative release status for modules that are registered in the catalog
 * but whose frontend workflows are intentionally not yet released.
 * Routes mapped to these modules display UnderDevelopmentPage (only after auth/RBAC checks).
 */
export const MODULE_RELEASE_REGISTRY: Readonly<
  Record<string, { status: ModuleReleaseStatus; displayName: string; announcement?: string }>
> = {
  SuperAdminDashboard: { status: 'RELEASED', displayName: 'Platform Overview' },
  AdminDashboard: { status: 'RELEASED', displayName: 'Organization Overview' },
  Organization: { status: 'RELEASED', displayName: 'Organizations' },
  Department: { status: 'RELEASED', displayName: 'Departments' },
  Role: { status: 'RELEASED', displayName: 'Role Management' },
  UserRole: { status: 'RELEASED', displayName: 'User Role Assignment' },
  AuditLogs: { status: 'RELEASED', displayName: 'Audit Logs' },
  EmployeeProfile: {
    status: 'UNDER_DEVELOPMENT',
    displayName: 'Staff Profiles',
    announcement: 'Staff directory and profile management is currently in active development.',
  },
  Profile: {
    status: 'UNDER_DEVELOPMENT',
    displayName: 'Staff Profiles',
    announcement: 'Staff directory and profile management is currently in active development.',
  },
  RolePermission: {
    status: 'UNDER_DEVELOPMENT',
    displayName: 'Role Permission Matrix',
    announcement: 'Standalone matrix management is being finalized. Manage role permissions via Role Management.',
  },
  UserPermission: {
    status: 'UNDER_DEVELOPMENT',
    displayName: 'User Permission Overrides',
    announcement: 'Direct per-user permission overrides UI is currently being developed.',
  },
  PayrollProcessing: {
    status: 'UNDER_DEVELOPMENT',
    displayName: 'Payroll Processing',
    announcement: 'Interactive payroll run workspace is currently under development.',
  },
  RequestForLeave: {
    status: 'UNDER_DEVELOPMENT',
    displayName: 'Leave Requests Queue',
    announcement: 'Leave request submission and approval workflows are coming soon.',
  },
  TypeOfLeave: {
    status: 'UNDER_DEVELOPMENT',
    displayName: 'Leave Policies',
    announcement: 'Leave policy configuration is currently under development.',
  },
};
