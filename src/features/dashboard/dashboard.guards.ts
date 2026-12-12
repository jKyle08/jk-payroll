// ==============================================================================
// PAYPULSE: DASHBOARD AUTHORIZATION GUARDS
// File: src/features/dashboard/dashboard.guards.ts
//
// SuperAdminDashboard : requireSuperAdmin (platform status only). No module/permission grant
//                       of any kind can satisfy it; AdminDashboard.View is irrelevant.
// AdminDashboard      : organization-level principals only. Platform Super Admins are rejected
//                       (no special privileges inside ordinary organization APIs) and the
//                       caller must hold the explicit 'AdminDashboard.View' effective permission,
//                       which already encodes the 3-tier module/department/role/user resolution.
// ==============================================================================

import type { NextFunction, Request, Response } from 'express';
import { db } from '../../server/db/repository.js';
import { isSuperAdmin } from '../../server/middleware/rbac.guard.js';
import { permissionService } from '../access-control/services/permission.service.js';
import { isAuthorizedForAuditLogs } from '../audit-logs/audit-logs.routes.js';
import { PERMISSIONS } from '../../shared/constants/permissions.js';
import type { AdminCapabilities } from './types.js';
import type { OrganizationScope } from './dashboard.service.js';

export function requireAdminDashboardAccess(req: Request, res: Response, next: NextFunction): void {
  const user = req.user;
  if (!user) {
    res.status(401).json({ success: false, error: 'Unauthorized: User context missing' });
    return;
  }
  if (user.isActive === false) {
    res.status(403).json({ success: false, error: 'Forbidden: User account is inactive' });
    return;
  }
  if (isSuperAdmin(user)) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: The organization dashboard is available to organization members only',
      code: 'ADMIN_DASHBOARD_ORGANIZATION_USER_REQUIRED',
    });
    return;
  }
  const permissions = req.effectivePermissions || [];
  if (!permissions.includes(PERMISSIONS.ADMIN_DASHBOARD.VIEW) || !req.organization?.id) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: Admin Dashboard access has not been granted',
      code: 'ADMIN_DASHBOARD_FORBIDDEN',
    });
    return;
  }
  next();
}

export function resolveAdminCapabilities(req: Request): AdminCapabilities {
  const permissions = req.effectivePermissions || [];
  const can = (key: string) => permissionService.evaluatePermission(permissions, key);
  const user = req.user!;
  return {
    workforce: can(PERMISSIONS.PROFILE.VIEW) || can('EmployeeProfile.View'),
    departments: can(PERMISSIONS.DEPARTMENT.VIEW),
    payroll: can(PERMISSIONS.PAYROLL_PROCESSING.VIEW),
    activity: isAuthorizedForAuditLogs(req),
    organizationWide: Boolean(user.isOrganizationOwner || user.isOrganizationAdmin),
  };
}

/**
 * Department boundary: organization owners/admins see the whole organization; everyone else
 * is limited to their membership department and its descendants. A user with no department
 * resolves to an empty set (fail closed).
 */
export function resolveOrganizationScope(req: Request): OrganizationScope {
  const user = req.user!;
  const organizationId = req.organization!.id;
  const organizationWide = Boolean(user.isOrganizationOwner || user.isOrganizationAdmin);
  // P1-05 / OM-HIGH-07: user.departmentId is strictly membership-sourced (never profiles.department_id)
  const member = db.getOrganizationMember(organizationId, user.userId);
  const departmentId = member ? (member.departmentId ?? null) : (user.departmentId ?? null);
  const department = departmentId ? db.getDepartmentById(departmentId) : undefined;
  const validDepartment =
    department &&
    (department.organizationId || department.tenantId) === organizationId &&
    db.isDepartmentLineageActive(organizationId, department.id)
      ? department
      : undefined;

  if (organizationWide) {
    return { organizationId, departmentIds: null, departmentName: validDepartment?.name ?? null };
  }
  const ids = validDepartment
    ? new Set(db.getDepartmentSubTree(organizationId, validDepartment.id).map((d) => d.id))
    : new Set<string>();
  return { organizationId, departmentIds: ids, departmentName: validDepartment?.name ?? null };
}

export const requireDashboardSection =
  (section: keyof Omit<AdminCapabilities, 'organizationWide'>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (!resolveAdminCapabilities(req)[section]) {
      res.status(403).json({
        success: false,
        error: `Forbidden: Insufficient permissions for the ${section} dashboard section`,
        code: 'DASHBOARD_SECTION_FORBIDDEN',
      });
      return;
    }
    next();
  };
