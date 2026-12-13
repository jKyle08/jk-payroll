// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY & TAX ENGINE — EXPRESS CONTROLLER
// File: src/features/statutory/statutory.controller.ts
// Strictly derives organizationId & actorId from verified req.user (fail-closed).
// Never trusts client-supplied organization_id.
// ==============================================================================

import { Request, Response } from 'express';
import { statutoryService } from './statutory.service.js';
import { StatutoryDomainError } from './types.js';
import {
  calculateStatutorySchema,
  createStatutoryRuleSchema,
  csvBracketImportSchema,
  listStatutoryRulesQuerySchema,
  replaceBracketsSchema,
  setRuleStatusSchema,
  updateStatutoryRuleSchema,
  upsertEligibilitySchema,
} from './statutory.schema.js';

function resolveVerifiedOrgId(req: Request): string {
  const user = req.user;
  if (!user || !user.userId) {
    throw new StatutoryDomainError('UNAUTHENTICATED', 'Authentication required', { statusCode: 401 });
  }
  const orgId = user.tenantId;
  if (!orgId) {
    throw new StatutoryDomainError(
      'MISSING_ORGANIZATION_CONTEXT',
      'Active organization context is required',
      { statusCode: 403 }
    );
  }
  return orgId;
}

function getAuditContext(req: Request) {
  const organizationId = resolveVerifiedOrgId(req);
  return {
    organizationId,
    actorId: req.user!.userId,
    clientIp: req.ip || null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
  };
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof StatutoryDomainError) {
    res.status(err.statusCode).json({
      success: false,
      error: err.message,
      code: err.code,
      ruleCode: err.ruleCode,
      details: err.details,
    });
    return;
  }
  res.status(500).json({
    success: false,
    error: 'Internal statutory engine error',
    code: 'INTERNAL_ERROR',
  });
}

export class StatutoryController {
  listRules = async (req: Request, res: Response): Promise<void> => {
    try {
      const organizationId = resolveVerifiedOrgId(req);
      const parsed = listStatutoryRulesQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid query parameters',
          details: parsed.error.flatten(),
        });
        return;
      }

      const rules = await statutoryService.listRules(organizationId, parsed.data);
      res.status(200).json({ success: true, data: rules });
    } catch (err) {
      handleError(res, err);
    }
  };

  getRuleDetail = async (req: Request, res: Response): Promise<void> => {
    try {
      const organizationId = resolveVerifiedOrgId(req);
      const rule = await statutoryService.getRuleDetail(organizationId, String(req.params.id));
      res.status(200).json({ success: true, data: rule });
    } catch (err) {
      handleError(res, err);
    }
  };

  getRuleHistory = async (req: Request, res: Response): Promise<void> => {
    try {
      const organizationId = resolveVerifiedOrgId(req);
      const history = await statutoryService.getRuleHistory(organizationId, String(req.params.id));
      res.status(200).json({ success: true, data: history });
    } catch (err) {
      handleError(res, err);
    }
  };

  createRule = async (req: Request, res: Response): Promise<void> => {
    try {
      const ctx = getAuditContext(req);
      const parsed = createStatutoryRuleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid statutory rule payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const created = await statutoryService.createOrganizationRule(ctx, parsed.data);
      res.status(201).json({ success: true, data: created });
    } catch (err) {
      handleError(res, err);
    }
  };

  customizeSystemRule = async (req: Request, res: Response): Promise<void> => {
    try {
      const ctx = getAuditContext(req);
      const customized = await statutoryService.customizeSystemRule(ctx, String(req.params.id));
      res.status(201).json({ success: true, data: customized });
    } catch (err) {
      handleError(res, err);
    }
  };

  updateRule = async (req: Request, res: Response): Promise<void> => {
    try {
      const ctx = getAuditContext(req);
      const parsed = updateStatutoryRuleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid statutory rule update payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const result = await statutoryService.updateOrganizationRule(
        ctx,
        String(req.params.id),
        parsed.data
      );
      res.status(200).json({ success: true, data: result.rule, meta: { mode: result.mode, previousRuleId: result.previousRuleId } });
    } catch (err) {
      handleError(res, err);
    }
  };

  setRuleStatus = async (req: Request, res: Response): Promise<void> => {
    try {
      const ctx = getAuditContext(req);
      const parsed = setRuleStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid status payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const updated = await statutoryService.setRuleStatus(ctx, String(req.params.id), parsed.data.isActive);
      res.status(200).json({ success: true, data: updated });
    } catch (err) {
      handleError(res, err);
    }
  };

  replaceBrackets = async (req: Request, res: Response): Promise<void> => {
    try {
      const ctx = getAuditContext(req);
      const parsed = replaceBracketsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid brackets payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const result = await statutoryService.replaceBrackets(
        ctx,
        String(req.params.id),
        parsed.data.brackets,
        parsed.data.newEffectiveFrom
      );
      res.status(200).json({ success: true, data: result.rule, meta: { mode: result.mode } });
    } catch (err) {
      handleError(res, err);
    }
  };

  importBracketsCsv = async (req: Request, res: Response): Promise<void> => {
    try {
      const ctx = getAuditContext(req);
      const parsed = csvBracketImportSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid CSV import payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const result = await statutoryService.importBracketsCsv(
        ctx,
        String(req.params.id),
        parsed.data.csv,
        parsed.data.dryRun,
        parsed.data.newEffectiveFrom
      );
      res.status(result.valid ? 200 : 400).json({ success: result.valid, data: result });
    } catch (err) {
      handleError(res, err);
    }
  };

  exportBracketsCsv = async (req: Request, res: Response): Promise<void> => {
    try {
      const organizationId = resolveVerifiedOrgId(req);
      const { filename, csv } = await statutoryService.exportBracketsCsv(
        organizationId,
        String(req.params.id)
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.status(200).send(csv);
    } catch (err) {
      handleError(res, err);
    }
  };

  downloadCsvTemplate = async (_req: Request, res: Response): Promise<void> => {
    const csv = statutoryService.getBracketCsvTemplate();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="statutory_brackets_template.csv"');
    res.status(200).send(csv);
  };

  getEligibilityMatrix = async (req: Request, res: Response): Promise<void> => {
    try {
      const organizationId = resolveVerifiedOrgId(req);
      const matrix = await statutoryService.getEligibilityMatrix(organizationId);
      res.status(200).json({ success: true, data: matrix });
    } catch (err) {
      handleError(res, err);
    }
  };

  upsertEligibility = async (req: Request, res: Response): Promise<void> => {
    try {
      const ctx = getAuditContext(req);
      const parsed = upsertEligibilitySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid eligibility payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const matrix = await statutoryService.upsertEligibility(ctx, parsed.data);
      res.status(200).json({ success: true, data: matrix });
    } catch (err) {
      handleError(res, err);
    }
  };

  calculate = async (req: Request, res: Response): Promise<void> => {
    try {
      const organizationId = resolveVerifiedOrgId(req);
      const parsed = calculateStatutorySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid calculation payload',
          details: parsed.error.flatten(),
        });
        return;
      }

      const result = await statutoryService.calculateForEmployee(organizationId, parsed.data);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      handleError(res, err);
    }
  };
}

export const statutoryController = new StatutoryController();
