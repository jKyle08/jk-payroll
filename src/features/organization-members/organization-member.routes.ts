// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P3: ORGANIZATION MEMBERS ROUTES
// File: src/features/organization-members/organization-member.routes.ts
//
// Enforces confirmed Product Owner policies:
//   - Lookup-oriented endpoints only (no generic CRUD, no physical DELETE).
//   - Lifecycle actions require EXPLICIT OrganizationMember.Deactivate or
//     OrganizationMember.Reactivate permission with ZERO owner bypass and
//     ZERO Platform SuperAdmin bypass.
//   - Only approved lifecycle permissions (Deactivate / Reactivate) are used.
// ==============================================================================

import { Router, Request, Response, NextFunction } from 'express';
import { authMiddleware, requireTenantAdmin } from '../../server/middleware/auth.middleware.js';
import { isSuperAdmin } from '../../server/middleware/rbac.guard.js';
import { organizationMemberController } from './organization-member.controller.js';

/**
 * Strict explicit organization lifecycle permission guard:
 * - Rejects missing/inactive user context.
 * - Rejects Platform SuperAdmin (does not hold organization member lifecycle authority).
 * - Requires exact permission key in req.effectivePermissions (no owner bypass, no .View expansion).
 */
export function requireExplicitOrganizationLifecyclePermission(
  requiredKey: 'OrganizationMember.Deactivate' | 'OrganizationMember.Reactivate'
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        code: 'UNAUTHORIZED',
        error: 'Unauthorized: User context missing',
      });
      return;
    }

    if (req.user.isActive !== true) {
      res.status(403).json({
        success: false,
        code: 'ACCOUNT_INACTIVE',
        error: 'Forbidden: User account is inactive',
      });
      return;
    }

    if (isSuperAdmin(req.user)) {
      res.status(403).json({
        success: false,
        code: 'ORGANIZATION_LIFECYCLE_FORBIDDEN',
        error: 'Forbidden: Platform SuperAdmin accounts cannot perform organization member lifecycle mutations',
      });
      return;
    }

    const permissionSet = req.permissionSet ?? new Set<string>(req.effectivePermissions || []);
    if (!permissionSet.has(requiredKey)) {
      res.status(403).json({
        success: false,
        code: 'INSUFFICIENT_PERMISSIONS',
        error: `Forbidden: Explicit ${requiredKey} permission is required`,
        requiredPermission: requiredKey,
      });
      return;
    }

    next();
  };
}

export const organizationMemberRoutes = Router();

organizationMemberRoutes.use(authMiddleware);

// Lookup endpoints follow existing administrative organization access rules
organizationMemberRoutes.get('/', requireTenantAdmin, (req, res) =>
  organizationMemberController.listMembers(req, res)
);

organizationMemberRoutes.get('/:membershipId', requireTenantAdmin, (req, res) =>
  organizationMemberController.getMember(req, res)
);

// Dedicated lifecycle endpoints (explicit permission only; no owner or SuperAdmin bypass)
organizationMemberRoutes.post(
  '/:membershipId/deactivate',
  requireExplicitOrganizationLifecyclePermission('OrganizationMember.Deactivate'),
  (req, res) => organizationMemberController.deactivateMember(req, res)
);

organizationMemberRoutes.post(
  '/:membershipId/reactivate',
  requireExplicitOrganizationLifecyclePermission('OrganizationMember.Reactivate'),
  (req, res) => organizationMemberController.reactivateMember(req, res)
);

export default organizationMemberRoutes;
