// ==============================================================================
// PAYPULSE: SYSTEM STATE & MODULE AVAILABILITY ROUTES + ENFORCEMENT MIDDLEWARE
// File: src/features/system-state/system-state.routes.ts
// ==============================================================================

import { Router, type NextFunction, type Request, type Response } from 'express';
import { authMiddleware } from '../../server/middleware/auth.middleware.js';
import { isSuperAdmin } from '../../server/middleware/rbac.guard.js';
import { db } from '../../server/db/repository.js';
import { isPlatformOnlyModule } from '../../shared/constants/permissions.js';
import { systemStateService } from './system-state.service.js';
import { MODULE_RELEASE_REGISTRY } from './types.js';

export const systemStateRoutes = Router();

/**
 * GET /api/system/status
 * Lightweight public check for global platform maintenance. Exposes zero internal details.
 */
systemStateRoutes.get('/status', (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    data: systemStateService.getPublicStatus(),
  });
});

/**
 * GET /api/system/availability
 * Authoritative availability snapshot for the authenticated user and validated organization.
 */
systemStateRoutes.get('/availability', authMiddleware, (req: Request, res: Response) => {
  if (!req.user) {
    res.status(401).json({ success: false, error: 'Unauthorized: User context missing' });
    return;
  }
  const data = systemStateService.getAvailabilityForUser(req.user, req.organization);
  res.status(200).json({ success: true, data });
});

/**
 * Backend enforcement middleware for module availability & maintenance.
 * Enforces server-side so manual API/URL calls cannot bypass maintenance or unallocated state.
 * Must run AFTER authMiddleware.
 */
export function requireModuleAvailable(moduleCode: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      res.status(401).json({ success: false, error: 'Unauthorized: User context missing' });
      return;
    }

    // 1. Global platform maintenance blocks non-status API traffic
    const globalMaint = systemStateService.getGlobalMaintenance();
    if (globalMaint.active) {
      res.status(503).json({
        success: false,
        error: 'This service is temporarily unavailable while we perform maintenance.',
        code: 'SYSTEM_MAINTENANCE',
        maintenance: globalMaint,
      });
      return;
    }

    const superAdmin = isSuperAdmin(user);

    // 2. Organization-scoped maintenance & allocation checks (non-SuperAdmin)
    if (!superAdmin) {
      const orgId = req.organization?.id || user.organizationId || user.tenantId;
      if (orgId) {
        const orgMaint = systemStateService.getOrganizationMaintenance(orgId);
        if (orgMaint.active) {
          res.status(503).json({
            success: false,
            error: 'Your organization workspace is temporarily unavailable for maintenance.',
            code: 'ORGANIZATION_MAINTENANCE',
            maintenance: orgMaint,
          });
          return;
        }

        const allocatedCodes = db
          .getTenantModules(orgId)
          .map((m) => m.code)
          .filter((code) => !isPlatformOnlyModule(code));

        if (allocatedCodes.length === 0) {
          res.status(403).json({
            success: false,
            error: 'Your organization does not currently have any modules enabled.',
            code: 'NO_MODULES_AVAILABLE',
          });
          return;
        }
      }
    }

    // 3. Module-specific maintenance (scoped ONLY to this module)
    const modMaint = systemStateService.getModuleMaintenance(moduleCode);
    if (modMaint.active) {
      res.status(503).json({
        success: false,
        error: `${modMaint.affectedService || 'This module'} is temporarily unavailable for maintenance.`,
        code: 'MODULE_MAINTENANCE',
        moduleCode,
        maintenance: modMaint,
      });
      return;
    }

    // 4. Unreleased / under-development module check
    const reg = MODULE_RELEASE_REGISTRY[moduleCode];
    if (reg?.status === 'UNDER_DEVELOPMENT') {
      res.status(503).json({
        success: false,
        error: `${reg.displayName} is currently under development and not yet available.`,
        code: 'MODULE_UNDER_DEVELOPMENT',
        moduleCode,
      });
      return;
    }

    next();
  };
}
