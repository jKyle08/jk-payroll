// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY & TAX ENGINE — EXPRESS ROUTES
// File: src/features/statutory/statutory.routes.ts
// ==============================================================================

import { Router } from 'express';
import { authMiddleware } from '../../server/middleware/auth.middleware.js';
import { requireTenantAdmin } from '../../server/middleware/rbac.guard.js';
import { statutoryController } from './statutory.controller.js';

const router = Router();

// All statutory endpoints require verified JWT + active organization context
router.use(authMiddleware);

// CSV Template download
router.get('/brackets/template', statutoryController.downloadCsvTemplate);

// Rules (read requires authenticated tenant context; mutations require OrgAdmin/Owner/SuperAdmin)
router.get('/rules', statutoryController.listRules);
router.get('/rules/:id', statutoryController.getRuleDetail);
router.get('/rules/:id/history', statutoryController.getRuleHistory);
router.get('/rules/:id/brackets/export', statutoryController.exportBracketsCsv);

router.post('/rules', requireTenantAdmin(), statutoryController.createRule);
router.post('/rules/:id/customize', requireTenantAdmin(), statutoryController.customizeSystemRule);
router.put('/rules/:id', requireTenantAdmin(), statutoryController.updateRule);
router.patch('/rules/:id/status', requireTenantAdmin(), statutoryController.setRuleStatus);
router.put('/rules/:id/brackets', requireTenantAdmin(), statutoryController.replaceBrackets);
router.post('/rules/:id/brackets/import-csv', requireTenantAdmin(), statutoryController.importBracketsCsv);

// Employment Type Eligibility Matrix
router.get('/eligibility', statutoryController.getEligibilityMatrix);
router.put('/eligibility', requireTenantAdmin(), statutoryController.upsertEligibility);

// Calculation endpoint (restricted strictly to OrgAdmin/Owner/SuperAdmin — never public or arbitrary employee probing)
router.post('/calculate', requireTenantAdmin(), statutoryController.calculate);

export const statutoryRoutes = router;
export default router;
