// ==============================================================================
// JK PAYROLL: RBAC PERMISSION GUARDS & SUPER ADMIN AUTHORIZATION
// File: src/server/middleware/rbac.guard.ts
// ==============================================================================
import { Request, Response, NextFunction } from 'express';
import { AuthUserContext } from '../../shared/types/index.js';
import { MUTATING_ACTIONS } from '../../shared/constants/permissions.js';

/**
 * Authoritatively verifies if the user context represents an active Super Administrator.
 *
 * Strict Security Rules:
 * 1. The user object must be present and defined.
 * 2. The user account must NOT be inactive (`isActive !== false`).
 * 3. The `isSuperAdmin` boolean flag must be explicitly `true`.
 * 4. Rejects untyped overrides, frontend-provided strings, or inactive accounts.
 */
export function isSuperAdmin(user?: AuthUserContext | null): boolean {
  if (!user) return false;
  return Boolean(user.isSuperAdmin === true && user.isActive !== false);
}

/**
 * Enforces a required granular permission key (e.g. 'TypeOfLeave.View', 'RequestForLeave.Add').
 * 
 * Evaluates against a Set<string> cached on the request for O(1) lookup efficiency.
 * Maintains implicit permission fallback:
 * If checking for *.View, any mutating action (*.Add, *.Edit, *.Delete, *.Approval.Create)
 * automatically satisfies the requirement!
 */
export function requirePermission(requiredKey: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized: User context missing' });
      return;
    }

    if (req.user.isActive === false) {
      res.status(403).json({ error: 'Forbidden: User account is inactive' });
      return;
    }

    // Active Super Admin has global bypass
    if (isSuperAdmin(req.user)) {
      return next();
    }

    // Cache Set<string> on request for O(1) lookups
    if (!req.permissionSet) {
      req.permissionSet = new Set<string>(req.effectivePermissions || []);
    }

    const permissionSet = req.permissionSet;
    let isPermitted = permissionSet.has(requiredKey);

    // Organization <-> Tenant legacy alias equivalence
    if (!isPermitted) {
      if (requiredKey.startsWith('Organization.')) {
        isPermitted = permissionSet.has('Tenant.' + requiredKey.slice(13));
      } else if (requiredKey.startsWith('Tenant.')) {
        isPermitted = permissionSet.has('Organization.' + requiredKey.slice(7));
      } else if (requiredKey.startsWith('OrganizationModule.')) {
        isPermitted = permissionSet.has('TenantModule.' + requiredKey.slice(19));
      } else if (requiredKey.startsWith('TenantModule.')) {
        isPermitted = permissionSet.has('OrganizationModule.' + requiredKey.slice(13));
      }
    }

    // Maintain implicit .View inheritance rule when checking for *.View
    if (!isPermitted && requiredKey.endsWith('.View')) {
      const modulePrefix = requiredKey.slice(0, -5);
      isPermitted =
        permissionSet.has(`${modulePrefix}.Add`) ||
        permissionSet.has(`${modulePrefix}.Edit`) ||
        permissionSet.has(`${modulePrefix}.Delete`) ||
        permissionSet.has(`${modulePrefix}.Approval.Create`) ||
        permissionSet.has(`${modulePrefix}.Approve`);

      if (!isPermitted) {
        if (modulePrefix === 'Organization') {
          isPermitted = permissionSet.has('Tenant.Add') || permissionSet.has('Tenant.Edit') || permissionSet.has('Tenant.Delete');
        } else if (modulePrefix === 'Tenant') {
          isPermitted = permissionSet.has('Organization.Add') || permissionSet.has('Organization.Edit') || permissionSet.has('Organization.Delete');
        }
      }
    }

    if (!isPermitted) {
      res.status(403).json({
        error: 'Forbidden: Insufficient permissions',
        requiredPermission: requiredKey,
        effectivePermissions: req.effectivePermissions || [],
      });
      return;
    }

    next();
  };
}

/**
 * Restricts access to Tenant Admins or Super Admins
 */
export function requireTenantAdmin() {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized: User context missing' });
      return;
    }

    if (req.user.isActive === false) {
      res.status(403).json({ error: 'Forbidden: User account is inactive' });
      return;
    }

    if (!req.user.isTenantAdmin && !isSuperAdmin(req.user)) {
      res.status(403).json({ error: 'Forbidden: Tenant Admin privilege required' });
      return;
    }

    next();
  };
}

/**
 * Restricts access strictly to verified active Organization Owners (PO-DEC-05 / PO-DEC-05b).
 * Rejects non-owners, non-owner ORG_ADMINs, regular members, inactive accounts,
 * and Platform SuperAdmins acting through organization workflows.
 */
export function requireOrganizationOwner() {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        error: 'Unauthorized: User context missing',
        code: 'UNAUTHORIZED',
      });
      return;
    }

    if (req.user.isActive === false) {
      res.status(403).json({
        success: false,
        error: 'Forbidden: User account is inactive',
        code: 'ACCOUNT_INACTIVE',
      });
      return;
    }

    if (isSuperAdmin(req.user)) {
      res.status(403).json({
        success: false,
        error: 'Forbidden: Organization owner membership is required for this workflow',
        code: 'ORGANIZATION_OWNER_REQUIRED',
      });
      return;
    }

    if (req.user.isOrganizationOwner !== true) {
      res.status(403).json({
        success: false,
        error: 'Forbidden: Only the verified organization owner may perform this action',
        code: 'ORGANIZATION_OWNER_REQUIRED',
      });
      return;
    }

    next();
  };
}

/**
 * Restricts access strictly to active Super Admins
 */
export function requireSuperAdmin() {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized: User context missing' });
      return;
    }

    if (req.user.isActive === false) {
      res.status(403).json({ error: 'Forbidden: User account is inactive' });
      return;
    }

    if (!isSuperAdmin(req.user)) {
      res.status(403).json({ error: 'Forbidden: Super Admin privilege required' });
      return;
    }

    next();
  };
}
