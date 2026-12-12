// ==============================================================================
// JK-PAYROLL: ACCESS CONTROL & PERMISSION TYPES
// File: src/features/access-control/types.ts
// ==============================================================================

export type ActionType =
  | 'View'
  | 'Add'
  | 'Edit'
  | 'Delete'
  | 'Approval.Create'
  | 'Approve'
  | 'Deactivate'
  | 'Reactivate'
  | (string & {});

export type PermissionOverrideEffect = 'GRANT' | 'DENY';

export interface ModuleActionItem {
  id: string;
  moduleId: string;
  action: ActionType;
  fullKey: string;
  description?: string;
  createdAt?: string | Date;
}

export type ModuleCategory =
  | 'Settings'
  | 'Transactions'
  | 'Reports'
  | 'Payroll'
  | 'Administration'
  | 'Platform'
  | (string & {});

export interface ModuleData {
  id: string;
  code: string;
  name: string;
  category: ModuleCategory;
  isActive: boolean;
  isDepartmentEligible?: boolean;
  actions?: ModuleActionItem[];
  createdAt?: string | Date;
}

export interface RolePermissionMatrixData {
  roleId: string;
  roleName: string;
  roleCode?: string;
  roleType?: 'SYSTEM' | 'CUSTOM';
  organizationId?: string | null;
  isMutable?: boolean;
  modules: ModuleData[];
  grantedActionIds: string[];
}

export interface UserPermissionOverrideEntry {
  moduleActionId: string;
  effect: PermissionOverrideEffect;
}

export interface UserOverrideMemberSummary {
  userId: string;
  fullName: string;
  email: string;
  departmentId: string | null;
  departmentName: string | null;
  roleId: string | null;
  roleName: string | null;
  roleCode: string | null;
  isOwner: boolean;
  overrideCount: number;
  grantCount: number;
  denyCount: number;
}

export interface UserPermissionOverridesDetail {
  user: {
    userId: string;
    fullName: string;
    email: string;
    departmentId: string | null;
    departmentName: string | null;
    roleId: string | null;
    roleName: string | null;
    roleCode: string | null;
    isOwner: boolean;
  };
  organizationId: string;
  modules: ModuleData[];
  roleGrantedActionIds: string[];
  overrides: UserPermissionOverrideEntry[];
  effectivePermissions: string[];
}

export interface PermissionState {
  effectivePermissions: string[];
  hasPermission: (key: string) => boolean;
  hasAnyPermission: (...keys: string[]) => boolean;
  hasAllPermissions: (...keys: string[]) => boolean;
}
