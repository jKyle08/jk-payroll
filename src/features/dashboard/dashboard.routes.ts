// ==============================================================================
// PAYPULSE: DASHBOARD ROUTES
// File: src/features/dashboard/dashboard.routes.ts
//
// /api/super-admin/dashboard/*  -> Platform Super Admin ONLY (requireSuperAdmin)
// /api/admin-dashboard/*        -> AdminDashboard.View + organization member (never Super Admin),
//                                  each section additionally gated by its own permission
// ==============================================================================

import { Router, type Request, type Response } from 'express';
import { authMiddleware, requireSuperAdmin } from '../../server/middleware/auth.middleware.js';
import {
  dashboardService,
  parsePage,
  parsePeriod,
} from './dashboard.service.js';
import {
  requireAdminDashboardAccess,
  requireDashboardSection,
  resolveAdminCapabilities,
  resolveOrganizationScope,
} from './dashboard.guards.js';
import { requireModuleAvailable } from '../system-state/system-state.routes.js';

type Handler = (req: Request, res: Response) => Promise<unknown> | unknown;

/** Uniform success envelope + sanitized failures (no internals or permission lists leaked). */
const handle =
  (fn: Handler) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      const data = await fn(req, res);
      res.status(200).json({ success: true, data });
    } catch (error) {
      console.error('Dashboard endpoint error:', error);
      res.status(500).json({ success: false, error: 'Failed to load dashboard data', code: 'DASHBOARD_UNAVAILABLE' });
    }
  };

// ------------------------------ Platform ---------------------------------------

export const superAdminDashboardRoutes = Router();
superAdminDashboardRoutes.use(authMiddleware, requireSuperAdmin, requireModuleAvailable('SuperAdminDashboard'));

superAdminDashboardRoutes.get('/summary', handle((req) => dashboardService.getPlatformSummary(parsePeriod(req.query.days))));
superAdminDashboardRoutes.get(
  '/organizations',
  handle((req) => {
    const { limit, offset } = parsePage(req.query.limit, req.query.offset);
    return dashboardService.getPlatformOrganizations(limit, offset, typeof req.query.search === 'string' ? req.query.search : undefined);
  })
);
superAdminDashboardRoutes.get('/analytics', handle(() => dashboardService.getPlatformAnalytics()));
superAdminDashboardRoutes.get(
  '/activity',
  handle((req) => {
    const { limit, offset } = parsePage(req.query.limit, req.query.offset, 50, 8);
    return dashboardService.getPlatformActivity(limit, offset);
  })
);

// ------------------------------ Organization -----------------------------------

export const adminDashboardRoutes = Router();
adminDashboardRoutes.use(authMiddleware, requireAdminDashboardAccess, requireModuleAvailable('AdminDashboard'));

adminDashboardRoutes.get(
  '/summary',
  handle((req) =>
    dashboardService.getAdminSummary(
      resolveOrganizationScope(req),
      req.organization!,
      resolveAdminCapabilities(req),
      parsePeriod(req.query.days)
    )
  )
);
adminDashboardRoutes.get('/workforce', requireDashboardSection('workforce'), handle((req) => dashboardService.getWorkforce(resolveOrganizationScope(req))));
adminDashboardRoutes.get('/departments', requireDashboardSection('departments'), handle((req) => dashboardService.getDepartments(resolveOrganizationScope(req))));
adminDashboardRoutes.get('/payroll', requireDashboardSection('payroll'), handle((req) => dashboardService.getPayroll(req.organization!.id)));
adminDashboardRoutes.get(
  '/activity',
  requireDashboardSection('activity'),
  handle((req) => {
    const { limit, offset } = parsePage(req.query.limit, req.query.offset, 50, 8);
    return dashboardService.getAdminActivity(req.organization!.id, limit, offset);
  })
);
