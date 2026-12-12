// ==============================================================================
// JK-PAYROLL: ACCESS CONTROL FEATURE ROUTES
// Express Router with Auth, Granular RBAC Guards, and Zod Validation
// File: src/features/access-control/access-control.routes.ts
// ==============================================================================

import { Router } from 'express';
import { accessControlController } from './access-control.controller.js';
import { authMiddleware, requireTenantAdmin } from '../../server/middleware/auth.middleware.js';
import { requirePermission } from '../../server/middleware/rbac.guard.js';
import { validate } from '../../server/middleware/validate.middleware.js';
import { PERMISSIONS } from '../../shared/constants/permissions.js';
import {
  evaluatePermissionSchema,
  updateRoleMatrixSchema,
  updateUserOverridesSchema,
  allocateDeptModulesSchema,
} from './access-control.schema.js';

export const accessControlRoutes = Router();

accessControlRoutes.use(authMiddleware);

/**
 * @route   POST /api/access-control/evaluate
 * @desc    Evaluate a user's runtime authorization for a permission key
 * @access  Authenticated Users (self) / Org Admin (same-org members)
 */
accessControlRoutes.post(
  '/evaluate',
  validate({ body: evaluatePermissionSchema }),
  (req, res) => accessControlController.evaluatePermission(req, res)
);

/**
 * @route   GET /api/access-control/matrix/:roleId
 * @desc    Get permissions matrix catalog and active grants for a role
 * @access  RolePermission.View (or SuperAdmin)
 */
accessControlRoutes.get(
  '/matrix/:roleId',
  requirePermission(PERMISSIONS.ROLE_PERMISSION.VIEW),
  (req, res) => accessControlController.getRoleMatrix(req, res)
);

/**
 * @route   PUT /api/access-control/matrix/:roleId
 * @desc    Update permissions matrix for a role
 * @access  RolePermission.Edit (or SuperAdmin)
 */
accessControlRoutes.put(
  '/matrix/:roleId',
  requirePermission(PERMISSIONS.ROLE_PERMISSION.EDIT),
  validate({ body: updateRoleMatrixSchema }),
  (req, res) => accessControlController.updateRoleMatrix(req, res)
);

/**
 * @route   GET /api/access-control/user-overrides/members
 * @desc    List active organization members with user permission override summary counts
 * @access  UserPermission.View (or SuperAdmin)
 */
accessControlRoutes.get(
  '/user-overrides/members',
  requirePermission(PERMISSIONS.USER_PERMISSION.VIEW),
  (req, res) => accessControlController.listUserOverrideMembers(req, res)
);

/**
 * @route   GET /api/access-control/user-overrides/:userId
 * @desc    Get role baseline grants, explicit GRANT/DENY overrides, and effective permissions for a user
 * @access  UserPermission.View (or SuperAdmin)
 */
accessControlRoutes.get(
  '/user-overrides/:userId',
  requirePermission(PERMISSIONS.USER_PERMISSION.VIEW),
  (req, res) => accessControlController.getUserOverrides(req, res)
);

/**
 * @route   PUT /api/access-control/user-overrides/:userId
 * @desc    Replace explicit GRANT/DENY per-user permission overrides for a same-org member
 * @access  UserPermission.Edit (or SuperAdmin)
 */
accessControlRoutes.put(
  '/user-overrides/:userId',
  requirePermission(PERMISSIONS.USER_PERMISSION.EDIT),
  validate({ body: updateUserOverridesSchema }),
  (req, res) => accessControlController.updateUserOverrides(req, res)
);

/**
 * @route   DELETE /api/access-control/user-overrides/:userId
 * @desc    Reset all explicit per-user overrides back to role defaults
 * @access  UserPermission.Edit (or SuperAdmin)
 */
accessControlRoutes.delete(
  '/user-overrides/:userId',
  requirePermission(PERMISSIONS.USER_PERMISSION.EDIT),
  (req, res) => accessControlController.resetUserOverrides(req, res)
);

/**
 * @route   POST /api/access-control/departments/modules
 * @desc    Allocate tenant modules to a department
 * @access  Tenant Admin
 */
accessControlRoutes.post(
  '/departments/modules',
  requireTenantAdmin,
  validate({ body: allocateDeptModulesSchema }),
  (req, res) => accessControlController.allocateDepartmentModules(req, res)
);

export default accessControlRoutes;
