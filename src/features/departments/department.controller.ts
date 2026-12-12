// ==============================================================================
// JK-PAYROLL: DEPARTMENTS FEATURE CONTROLLER
// File: src/features/departments/department.controller.ts
// ==============================================================================

import { Request, Response } from 'express';
import { departmentService } from './department.service.js';
import { permissionService } from '../access-control/services/permission.service.js';
import { extractTrustedActor } from '../audit-logs/audit-logs.service.js';
import {
  createDepartmentSchema,
  updateDepartmentSchema,
  departmentQuerySchema,
  allocateDepartmentModulesSchema,
  deactivateDepartmentSchema,
} from './department.schema.js';

function getErrorStatus(error: any, fallback = 400): number {
  if (typeof error?.statusCode === 'number') return error.statusCode;
  return fallback;
}

export class DepartmentController {
  /**
   * GET /api/departments
   * List departments with query filters (search, organizationId, status, depth) and KPI stats
   */
  public async listDepartments(req: Request, res: Response): Promise<void> {
    try {
      const parsed = departmentQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: 'Invalid department query parameters',
        });
        return;
      }
      const rawOrgParam = parsed.data.organizationId ?? parsed.data.tenantId;
      if (
        (req.query.organizationId !== undefined || req.query.tenantId !== undefined) &&
        (!rawOrgParam || !rawOrgParam.trim())
      ) {
        res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: 'Organization scope parameter cannot be empty',
        });
        return;
      }
      const filters = {
        ...parsed.data,
        organizationId: rawOrgParam ? rawOrgParam.trim() : undefined,
      };
      const actor = req.user
        ? {
            isSuperAdmin: (req.user as any).isSuperAdmin ?? false,
            tenantId: (req.user as any).tenantId,
          }
        : undefined;

      const result = await departmentService.listDepartments(filters, actor);

      const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10);
      const pagedItems = hasPagination
        ? result.items.slice((page - 1) * limit, page * limit)
        : result.items;

      res.status(200).json({
        success: true,
        data: pagedItems,
        meta: {
          total: result.total,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(result.total / limit)),
          activeCount: result.activeCount,
          rootCount: result.rootCount,
          subCount: result.subCount,
        },
      });
    } catch (error: any) {
      const statusCode = getErrorStatus(error, 500);
      res.status(statusCode).json({
        success: false,
        error: error.message || 'Failed to list departments',
        code: error?.code,
      });
    }
  }

  /**
   * GET /api/departments/:id
   * Get single department by ID with enriched hierarchy metadata
   */
  public async getDepartment(req: Request, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const actor = req.user
        ? {
            isSuperAdmin: (req.user as any).isSuperAdmin ?? false,
            tenantId: (req.user as any).tenantId,
          }
        : undefined;

      const dept = await departmentService.getDepartmentById(id, actor);
      if (!dept) {
        res.status(404).json({ success: false, error: `Department '${id}' not found` });
        return;
      }
      res.status(200).json({ success: true, department: dept, data: dept });
    } catch (error: any) {
      const statusCode = getErrorStatus(error, 500);
      res.status(statusCode).json({
        success: false,
        error: error.message || 'Failed to retrieve department',
        code: error?.code,
      });
    }
  }

  /**
   * POST /api/departments
   * Create new department (Head or Sub-department)
   */
  public async createDepartment(req: Request, res: Response): Promise<void> {
    try {
      const trustedActor = req.user ? extractTrustedActor(req) : undefined;
      const actor = req.user
        ? {
            isSuperAdmin: (req.user as any).isSuperAdmin ?? false,
            tenantId: (req.user as any).tenantId,
            trustedActor,
          }
        : undefined;

      const parsed = createDepartmentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ success: false, error: 'Validation Error', details: parsed.error.format() });
        return;
      }

      const dept = await departmentService.createDepartment(
        {
          organizationId: parsed.data.organizationId || parsed.data.tenantId,
          parentDepartmentId: parsed.data.parentDepartmentId,
          code: parsed.data.code,
          name: parsed.data.name,
          description: parsed.data.description,
          headUserId: parsed.data.headUserId,
          isActive: parsed.data.isActive,
        },
        actor
      );

      res.status(201).json({
        success: true,
        message: 'Department created successfully',
        department: dept,
        data: dept,
      });
    } catch (error: any) {
      const statusCode = getErrorStatus(error, 400);
      res.status(statusCode).json({
        success: false,
        error:
          statusCode >= 500 && error?.name === 'AuditPersistenceError'
            ? 'Audit logging failed; operation could not be confirmed'
            : (error.message || 'Failed to create department'),
        code: error?.code,
      });
    }
  }

  /**
   * PUT / PATCH /api/departments/:id
   * Update department details, parent hierarchy, or head lead (organizationId immutable)
   */
  public async updateDepartment(req: Request, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const trustedActor = req.user ? extractTrustedActor(req) : undefined;
      const actor = req.user
        ? {
            isSuperAdmin: (req.user as any).isSuperAdmin ?? false,
            tenantId: (req.user as any).tenantId,
            trustedActor,
          }
        : undefined;

      const parsed = updateDepartmentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ success: false, error: 'Validation Error', details: parsed.error.format() });
        return;
      }

      const updated = await departmentService.updateDepartment(id, parsed.data, actor);
      res.status(200).json({
        success: true,
        message: 'Department updated successfully',
        department: updated,
        data: updated,
      });
    } catch (error: any) {
      const statusCode = getErrorStatus(error, 400);
      res.status(statusCode).json({
        success: false,
        error:
          statusCode >= 500 && error?.name === 'AuditPersistenceError'
            ? 'Audit logging failed; operation could not be confirmed'
            : (error.message || 'Failed to update department'),
        code: error?.code,
      });
    }
  }

  /**
   * POST /api/departments/:id/deactivate
   * ADR-012: Deactivate department instead of physical deletion
   */
  public async deactivateDepartment(req: Request, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const trustedActor = req.user ? extractTrustedActor(req) : undefined;
      const actor = req.user
        ? {
            isSuperAdmin: (req.user as any).isSuperAdmin ?? false,
            tenantId: (req.user as any).tenantId,
            trustedActor,
          }
        : undefined;

      const parsed = deactivateDepartmentSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ success: false, error: 'Validation Error', details: parsed.error.format() });
        return;
      }

      const updated = await departmentService.deactivateDepartment(id, parsed.data.reason, actor);
      res.status(200).json({
        success: true,
        message: 'Department deactivated successfully',
        department: updated,
        data: updated,
      });
    } catch (error: any) {
      const statusCode = getErrorStatus(error, 400);
      res.status(statusCode).json({
        success: false,
        error:
          statusCode >= 500 && error?.name === 'AuditPersistenceError'
            ? 'Audit logging failed; operation could not be confirmed'
            : (error.message || 'Failed to deactivate department'),
        code: error?.code,
      });
    }
  }

  /**
   * POST /api/departments/:id/reactivate
   * ADR-012: Reactivate an inactive department (requires active parent & ancestors)
   */
  public async reactivateDepartment(req: Request, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const trustedActor = req.user ? extractTrustedActor(req) : undefined;
      const actor = req.user
        ? {
            isSuperAdmin: (req.user as any).isSuperAdmin ?? false,
            tenantId: (req.user as any).tenantId,
            trustedActor,
          }
        : undefined;

      const updated = await departmentService.reactivateDepartment(id, actor);
      res.status(200).json({
        success: true,
        message: 'Department reactivated successfully',
        department: updated,
        data: updated,
      });
    } catch (error: any) {
      const statusCode = getErrorStatus(error, 400);
      res.status(statusCode).json({
        success: false,
        error:
          statusCode >= 500 && error?.name === 'AuditPersistenceError'
            ? 'Audit logging failed; operation could not be confirmed'
            : (error.message || 'Failed to reactivate department'),
        code: error?.code,
      });
    }
  }

  /**
   * DELETE /api/departments/:id
   * ADR-012: Physical deletion is prohibited; return 405 Method Not Allowed (or 403 cross-tenant)
   */
  public async deleteDepartment(req: Request, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const actor = req.user
        ? {
            isSuperAdmin: (req.user as any).isSuperAdmin ?? false,
            tenantId: (req.user as any).tenantId,
          }
        : undefined;

      await departmentService.deleteDepartment(id, actor);
    } catch (error: any) {
      const statusCode = getErrorStatus(error, 405);
      res.status(statusCode).json({
        success: false,
        error:
          error.message ||
          'Physical deletion of departments is prohibited under ADR-012. Use POST /api/departments/:id/deactivate instead.',
        code: error?.code || 'DEPARTMENT_PHYSICAL_DELETE_PROHIBITED',
      });
    }
  }

  /**
   * GET /api/departments/tree
   * Get recursive department tree
   */
  public async getDepartmentTree(req: Request, res: Response): Promise<void> {
    try {
      const isSuper = Boolean(req.user?.isSuperAdmin);
      const requestedOrgId = (req.query.organizationId as string) || (req.query.tenantId as string);
      if (!isSuper && requestedOrgId && req.user?.tenantId && requestedOrgId !== req.user.tenantId) {
        res.status(403).json({
          success: false,
          error: 'Access denied: cannot view department tree of another organization',
          code: 'CROSS_TENANT_FORBIDDEN',
        });
        return;
      }
      const tenantId = isSuper && requestedOrgId ? requestedOrgId : req.user?.tenantId;
      if (!tenantId) {
        res.status(isSuper ? 400 : 403).json({
          success: false,
          error: 'Organization ID is required',
          code: isSuper ? 'ORGANIZATION_ID_REQUIRED' : 'MISSING_TENANT_CONTEXT',
        });
        return;
      }
      const includeInactive = req.query.includeInactive === 'true';
      const tree = await departmentService.getDepartmentTree(tenantId, includeInactive);
      res.status(200).json({ success: true, tenantId, departmentTree: tree, data: tree });
    } catch (error: any) {
      const statusCode = getErrorStatus(error, 400);
      res.status(statusCode).json({
        success: false,
        error: error.message || 'Failed to retrieve department tree',
        code: error?.code,
      });
    }
  }

  /**
   * GET /api/departments/:id/sub-tree
   * Get subtree rooted at department :id
   */
  public async getDepartmentSubTree(req: Request, res: Response): Promise<void> {
    try {
      const isSuper = Boolean(req.user?.isSuperAdmin);
      const requestedOrgId = (req.query.organizationId as string) || (req.query.tenantId as string);
      const tenantId = isSuper && requestedOrgId ? requestedOrgId : req.user?.tenantId;
      const departmentId = req.params.id as string;
      const actor = req.user
        ? {
            isSuperAdmin: isSuper,
            tenantId,
          }
        : undefined;

      const dept = await departmentService.getDepartmentById(departmentId, actor);
      if (!dept) {
        res.status(404).json({ success: false, error: `Department '${departmentId}' not found` });
        return;
      }

      const subTree = await departmentService.getDepartmentSubTree(dept.organizationId, departmentId);
      res.status(200).json({ success: true, departmentId, subTree, data: subTree });
    } catch (error: any) {
      const statusCode = getErrorStatus(error, 400);
      res.status(statusCode).json({
        success: false,
        error: error.message || 'Failed to retrieve subtree',
        code: error?.code,
      });
    }
  }

  /**
   * PUT /api/departments/:id/modules
   * Allocate modules to a department
   */
  public async allocateDepartmentModules(req: Request, res: Response): Promise<void> {
    try {
      const isSuper = Boolean(req.user?.isSuperAdmin);
      const requestedOrgId = req.body.organizationId as string;
      const tenantId = isSuper && requestedOrgId ? requestedOrgId : req.user?.tenantId;
      const departmentId = req.params.id as string;

      const parsed = allocateDepartmentModulesSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ success: false, error: 'Validation Error', details: parsed.error.format() });
        return;
      }

      const allocated = permissionService.allocateDepartmentModules(
        tenantId!,
        departmentId,
        parsed.data.moduleIds
      );

      res.status(200).json({
        success: true,
        message: 'Department modules allocated successfully',
        departmentId,
        allocatedModules: allocated,
      });
    } catch (error: any) {
      res.status(400).json({ success: false, error: error.message });
    }
  }
}

export const departmentController = new DepartmentController();
