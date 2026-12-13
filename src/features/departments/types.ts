// ==============================================================================
// JK-PAYROLL: DEPARTMENTS FEATURE TYPES
// File: src/features/departments/types.ts
// ==============================================================================

export interface Department {
  id: string;
  organizationId: string;
  /** Backward compatibility alias for tenantId */
  tenantId?: string;
  parentDepartmentId: string | null;
  code: string;
  name: string;
  description?: string;
  headUserId?: string | null;
  depth: number;
  treePath?: string;
  isActive: boolean;
  deactivatedAt?: string | null;
  deactivatedBy?: string | null;
  deactivationReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DepartmentNode extends Department {
  children: DepartmentNode[];
  path?: string[];
  /** Optional enriched display metadata when built from DepartmentItem records */
  organizationName?: string;
  organizationCode?: string;
  parentDepartmentName?: string;
  parentDepartmentCode?: string;
  headUserName?: string;
  headUserEmail?: string;
  depthLabel?: string;
  childrenCount?: number;
  memberCount?: number;
}

export interface DepartmentItem {
  id: string;
  organizationId: string;
  organizationName: string;
  organizationCode: string;
  parentDepartmentId: string | null;
  parentDepartmentName?: string;
  parentDepartmentCode?: string;
  code: string;
  name: string;
  description?: string;
  headUserId?: string | null;
  headUserName?: string;
  headUserEmail?: string;
  depth: number;
  depthLabel: string; // "Head Department" (0), "Sub-Department" (1), "Unit" (2+)
  treePath: string;
  isActive: boolean;
  hasInactiveAncestor?: boolean;
  childrenCount: number;
  memberCount: number;
  deactivatedAt?: string | null;
  deactivatedBy?: string | null;
  deactivationReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DepartmentOrganizationOption {
  id: string;
  name: string;
  code: string;
}

export interface DepartmentLeadOption {
  id: string;
  fullName: string;
  email: string;
  departmentId?: string | null;
  isActive?: boolean;
}

export interface CreateDepartmentInput {
  organizationId?: string;
  tenantId?: string;
  parentDepartmentId?: string | null;
  code: string;
  name: string;
  description?: string;
  headUserId?: string | null;
  isActive?: boolean;
}

export interface UpdateDepartmentInput {
  organizationId?: string;
  parentDepartmentId?: string | null;
  code?: string;
  name?: string;
  description?: string;
  headUserId?: string | null;
  isActive?: boolean;
}

export interface DepartmentFilterState {
  search?: string;
  organizationId?: string | 'All';
  status?: 'All' | 'Active' | 'Inactive';
  depth?: number | string | 'All';
}

export interface AllocateDeptModulesInput {
  moduleIds: string[];
}

/**
 * @deprecated Retained only for backward compatibility with existing module export checks.
 * UI components must load live organizations via GET /api/organizations.
 */
export const DEFAULT_DEPARTMENT_ORGANIZATIONS: DepartmentOrganizationOption[] = [
  { id: '00000000-0000-0000-0000-000000000000', name: 'SuperAdmin Platform', code: 'ROOT' },
  { id: '00000000-0000-0000-0000-000000000001', name: 'Apex Health Systems', code: 'APEX-HLTH' },
];
