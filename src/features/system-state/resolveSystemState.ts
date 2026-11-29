// ==============================================================================
// PAYPULSE: CENTRALIZED SYSTEM-STATE RESOLVER (PURE & DETERMINISTIC)
// File: src/features/system-state/resolveSystemState.ts
//
// Enforces clear, security-first precedence:
//   1. Unauthenticated                    -> UNAUTHORIZED
//   2. Loading availability               -> LOADING (Skeleton, never premature NO_MODULES)
//   3. Availability API failure           -> ERROR (never confused with NO_MODULES)
//   4. Global platform maintenance        -> MAINTENANCE (platform)
//   5. Organization maintenance           -> MAINTENANCE (organization)
//   6. Organization has 0 allocated mods  -> NO_MODULES (non-SuperAdmin only)
//   7. Route / Module RBAC authorization  -> UNAUTHORIZED (never masked as Under Development or No Modules)
//   8. Module-specific maintenance        -> MAINTENANCE (module only; other modules stay AVAILABLE)
//   9. Unreleased module                  -> UNDER_DEVELOPMENT
//  10. Otherwise                          -> AVAILABLE
// ==============================================================================

import { evaluatePermission } from '../access-control/hooks/use-permission.js';
import {
  MODULE_RELEASE_REGISTRY,
  type MaintenanceInfo,
  type SystemAvailabilityResponse,
  type SystemAvailabilityState,
} from './types.js';

export interface ResolveSystemStateInput {
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  effectivePermissions: string[];
  isLoading: boolean;
  error: Error | null;
  availability: SystemAvailabilityResponse | null;
  /** Optional module code associated with the target route. */
  moduleCode?: string;
  /** Optional permission key required to access the target route. */
  requiredPermission?: string;
  /** Restricts the target route strictly to Platform Super Admins. */
  superAdminOnly?: boolean;
  /** Excludes Platform Super Admins (e.g. organization-scoped Admin Dashboard). */
  excludeSuperAdmin?: boolean;
}

export interface ResolvedSystemState {
  state: SystemAvailabilityState;
  maintenance?: MaintenanceInfo;
  featureName?: string | null;
  announcement?: string | null;
  organizationName?: string | null;
  supportContact?: string | null;
}

function isModuleAllocatedToOrg(allocatedModules: string[], moduleCode: string): boolean {
  if (allocatedModules.includes(moduleCode)) return true;
  if ((moduleCode === 'Role' || moduleCode === 'UserRole') && allocatedModules.includes('RolePermission')) {
    return true;
  }
  if (moduleCode === 'Profile' && allocatedModules.includes('EmployeeProfile')) {
    return true;
  }
  return false;
}

export function resolveSystemState(input: ResolveSystemStateInput): ResolvedSystemState {
  const {
    isAuthenticated,
    isSuperAdmin,
    effectivePermissions,
    isLoading,
    error,
    availability,
    moduleCode,
    requiredPermission,
    superAdminOnly = false,
    excludeSuperAdmin = false,
  } = input;

  // 1. Authentication check
  if (!isAuthenticated) {
    return { state: 'UNAUTHORIZED' };
  }

  // 2. Loading state — never flash NO_MODULES or restricted content before verification
  if (isLoading && !availability) {
    return { state: 'LOADING' };
  }

  // 3. Error state — never confuse API failure with NO_MODULES
  if (error && !availability) {
    return { state: 'ERROR' };
  }

  if (!availability) {
    return { state: 'LOADING' };
  }

  // 4. Global platform maintenance (handled without exposing protected app content)
  if (availability.globalMaintenance.active) {
    return {
      state: 'MAINTENANCE',
      maintenance: availability.globalMaintenance,
      supportContact: availability.globalMaintenance.supportContact ?? availability.supportContact,
    };
  }

  // 5. Organization-specific maintenance (non-SuperAdmin)
  if (!isSuperAdmin && availability.organizationMaintenance.active) {
    return {
      state: 'MAINTENANCE',
      maintenance: availability.organizationMaintenance,
      organizationName: availability.organization?.name ?? null,
      supportContact: availability.organizationMaintenance.supportContact ?? availability.supportContact,
    };
  }

  // 6. Organization has NO allocated modules (non-SuperAdmin)
  if (!isSuperAdmin && availability.organization && !availability.organization.hasAllocatedModules) {
    return {
      state: 'NO_MODULES',
      organizationName: availability.organization.name,
      supportContact: availability.supportContact ?? null,
    };
  }

  // 7. Authorization / RBAC checks (must precede Under Development & Module Maintenance
  //    so unauthorized users never bypass access control or see unreleased module details)
  if (superAdminOnly && !isSuperAdmin) {
    return { state: 'UNAUTHORIZED' };
  }
  if (excludeSuperAdmin && isSuperAdmin) {
    return { state: 'UNAUTHORIZED' };
  }
  if (!isSuperAdmin && moduleCode && availability.organization) {
    if (!isModuleAllocatedToOrg(availability.organization.allocatedModules, moduleCode)) {
      return { state: 'UNAUTHORIZED' };
    }
  }
  if (!isSuperAdmin && requiredPermission) {
    if (!evaluatePermission(effectivePermissions, requiredPermission)) {
      return { state: 'UNAUTHORIZED' };
    }
  }

  // 8 & 9. Module-level maintenance and release status
  if (moduleCode) {
    const modEntry = availability.modules[moduleCode];
    const reg = MODULE_RELEASE_REGISTRY[moduleCode];

    if (modEntry?.status === 'MAINTENANCE' && modEntry.maintenance?.active) {
      return {
        state: 'MAINTENANCE',
        maintenance: modEntry.maintenance,
        supportContact: modEntry.maintenance.supportContact ?? availability.supportContact,
      };
    }

    if (modEntry?.status === 'UNDER_DEVELOPMENT' || reg?.status === 'UNDER_DEVELOPMENT') {
      return {
        state: 'UNDER_DEVELOPMENT',
        featureName: modEntry?.name || reg?.displayName || moduleCode,
        announcement: modEntry?.releaseAnnouncement ?? reg?.announcement ?? null,
      };
    }
  }

  return { state: 'AVAILABLE' };
}
