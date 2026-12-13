// ==============================================================================
// JK-PAYROLL: USER ROLES FEATURE CONTROLLER
// Handles Page-Driven CRUD operations for User Role Assignments
// File: src/features/roles/user-role.controller.ts
// ==============================================================================

import { Request, Response } from 'express';
import { roleService } from './role.service.js';
import {
  createUserRoleSchema,
  updateUserRoleSchema,
  userRoleQuerySchema,
  promoteOrgAdminSchema,
} from './role.schema.js';
import {
  auditLogsService,
  extractTrustedActor,
  extractTrustedIp,
} from '../audit-logs/audit-logs.service.js';

export class UserRoleController {
  /**
   * GET /api/user-roles
   * List user roles with filters (search, tenantId, roleId, status)
   */
  public async listUserRoles(req: Request, res: Response): Promise<void> {
    try {
      const parsed = userRoleQuerySchema.safeParse(req.query);
      const filters = parsed.success ? parsed.data : undefined;
      const user = req.user!;
      const isSuper = Boolean(user.isSuperAdmin);
      const tenantId = (user.organizationId || user.tenantId) as string;

      if (!isSuper && filters?.tenantId && filters.tenantId !== 'All' && filters.tenantId !== tenantId) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Cannot access user roles of another organization',
          code: 'ORGANIZATION_ACCESS_DENIED',
        });
        return;
      }

      const actor = {
        isSuperAdmin: isSuper,
        tenantId,
        userId: user.userId,
      };
      const result = await roleService.listUserRolesResolved(filters, actor);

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
          rolesCount: result.rolesCount,
          tenantsCount: result.tenantsCount,
        },
      });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message || 'Failed to list user roles' });
    }
  }

  /**
   * GET /api/user-roles/:id
   * Get single user role assignment by ID
   */
  public async getUserRole(req: Request, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const user = req.user!;
      const isSuper = Boolean(user.isSuperAdmin);
      const tenantId = (user.organizationId || user.tenantId) as string;
      const actor = {
        isSuperAdmin: isSuper,
        tenantId,
        userId: user.userId,
      };
      const item = roleService.getUserRoleById(id, actor);
      if (!item) {
        res.status(404).json({ success: false, error: `User role assignment with ID '${id}' not found`, code: 'USER_ROLE_NOT_FOUND' });
        return;
      }
      res.status(200).json({ success: true, data: item });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message || 'Failed to retrieve user role' });
    }
  }

  /**
   * POST /api/user-roles
   * Create / assign user role
   */
  public async createUserRole(req: Request, res: Response): Promise<void> {
    try {
      const parsed = createUserRoleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ success: false, error: 'Validation Error', details: parsed.error.format() });
        return;
      }

      const user = req.user!;
      const isSuper = Boolean(user.isSuperAdmin);
      const tenantId = (user.organizationId || user.tenantId) as string;

      if (!isSuper && parsed.data.tenantId && parsed.data.tenantId !== tenantId) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Organization administrators cannot assign roles outside their organization',
          code: 'ORGANIZATION_ACCESS_DENIED',
        });
        return;
      }

      const actor = {
        isSuperAdmin: isSuper,
        tenantId,
        userId: user.userId,
      };

      const created = roleService.createUserRole(parsed.data, actor);

      const trustedActor = extractTrustedActor(req);
      const auditOrgId = created.tenantId || actor.tenantId || (isSuper ? null : null);
      if (!auditOrgId && !isSuper) {
        res.status(400).json({ success: false, error: 'Organization context required for user role audit', code: 'ORGANIZATION_CONTEXT_REQUIRED' });
        return;
      }
      await auditLogsService.recordAuditLog({
        organizationId: auditOrgId,
        actor: trustedActor,
        module: 'USER_ROLES',
        entityType: 'user_roles',
        entityId: created.id,
        action: 'CREATE',
        oldValues: null,
        newValues: { ...created },
      });

      res.status(201).json({
        success: true,
        message: 'User role assigned successfully',
        data: created,
      });
    } catch (error: any) {
      const statusCode = error.statusCode || (error.code === '23505' ? 409 : 400);
      res.status(statusCode).json({
        success: false,
        error: statusCode >= 500 ? 'Audit logging failed; operation could not be confirmed' : (error.message || 'Failed to assign user role'),
        code: error.code || (statusCode === 409 ? 'DUPLICATE_ROLE_ASSIGNMENT' : 'ASSIGNMENT_ERROR'),
      });
    }
  }

  /**
   * PUT /api/user-roles/:id
   * Update user role assignment
   */
  public async updateUserRole(req: Request, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const parsed = updateUserRoleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ success: false, error: 'Validation Error', details: parsed.error.format() });
        return;
      }

      const user = req.user!;
      const isSuper = Boolean(user.isSuperAdmin);
      const tenantId = (user.organizationId || user.tenantId) as string;

      const actor = {
        isSuperAdmin: isSuper,
        tenantId,
        userId: user.userId,
      };

      const updated = roleService.updateUserRole(id, parsed.data, actor);
      if (!updated) {
        res.status(404).json({ success: false, error: `User role assignment with ID '${id}' not found`, code: 'USER_ROLE_NOT_FOUND' });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'User role updated successfully',
        data: updated,
      });
    } catch (error: any) {
      if (error.message?.includes('Access denied')) {
        res.status(404).json({ success: false, error: `User role assignment with ID '${req.params.id}' not found`, code: 'USER_ROLE_NOT_FOUND' });
        return;
      }
      const statusCode = error.statusCode || 400;
      res.status(statusCode).json({ success: false, error: error.message || 'Failed to update user role', code: error.code });
    }
  }

  /**
   * DELETE /api/user-roles/:id
   * Delete / remove user role assignment
   */
  public async deleteUserRole(req: Request, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const user = req.user!;
      const isSuper = Boolean(user.isSuperAdmin);
      const tenantId = (user.organizationId || user.tenantId) as string;

      const actor = {
        isSuperAdmin: isSuper,
        tenantId,
      };

      const success = roleService.deleteUserRole(id, actor);
      if (!success) {
        res.status(404).json({ success: false, error: `User role assignment with ID '${id}' not found`, code: 'USER_ROLE_NOT_FOUND' });
        return;
      }

      const trustedActor = extractTrustedActor(req);
      const auditOrgId = actor.tenantId || (isSuper ? null : null);
      if (!auditOrgId && !isSuper) {
        res.status(400).json({ success: false, error: 'Organization context required for user role deletion audit', code: 'ORGANIZATION_CONTEXT_REQUIRED' });
        return;
      }
      await auditLogsService.recordAuditLog({
        organizationId: auditOrgId,
        actor: trustedActor,
        module: 'USER_ROLES',
        entityType: 'user_roles',
        entityId: id,
        action: 'DELETE',
        oldValues: { id },
        newValues: null,
      });

      res.status(200).json({
        success: true,
        message: 'User role assignment deleted successfully',
      });
    } catch (error: any) {
      if (error.message?.includes('Access denied')) {
        res.status(404).json({ success: false, error: `User role assignment with ID '${req.params.id}' not found`, code: 'USER_ROLE_NOT_FOUND' });
        return;
      }
      const statusCode = error.statusCode || 500;
      res.status(statusCode).json({
        success: false,
        error: statusCode >= 500 ? 'Audit logging failed; operation could not be confirmed' : (error.message || 'Failed to delete user role'),
        code: error.code,
      });
    }
  }

  /**
   * POST /api/user-roles/promote-org-admin
   * Dedicated owner-only workflow to promote an existing active member to ORG_ADMIN
   * (PO-DEC-05 Option A & PO-DEC-05b).
   */
  public async promoteOrganizationAdmin(req: Request, res: Response): Promise<void> {
    try {
      const user = req.user;
      if (!user || !user.userId) {
        res.status(401).json({
          success: false,
          error: 'Unauthorized: Authenticated session required',
          code: 'UNAUTHORIZED',
        });
        return;
      }

      if (user.isSuperAdmin || user.isOrganizationOwner !== true) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Only the verified organization owner may promote a member to Organization Admin',
          code: 'ORGANIZATION_OWNER_REQUIRED',
        });
        return;
      }

      const organizationId = user.organizationId || user.tenantId;
      if (!organizationId) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Verified organization context is required',
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
        });
        return;
      }

      const parsed = promoteOrgAdminSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid promotion request payload',
          code: 'VALIDATION_ERROR',
        });
        return;
      }

      const result = await roleService.promoteOrganizationAdmin({
        organizationId,
        actorId: user.userId,
        targetUserId: parsed.data.targetUserId,
        roleId: parsed.data.roleId,
        clientIp: extractTrustedIp(req),
      });

      res.status(200).json({
        success: true,
        message: result.changed
          ? 'Member promoted to Organization Admin successfully'
          : 'Member already holds the Organization Admin role',
        data: result,
      });
    } catch (error: any) {
      const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      const safeError =
        statusCode >= 500
          ? 'Unable to complete Organization Admin promotion'
          : error?.message || 'Promotion request rejected';
      res.status(statusCode).json({
        success: false,
        error: safeError,
        code: error?.code || (statusCode >= 500 ? 'PROMOTION_FAILED' : 'PROMOTION_REJECTED'),
      });
    }
  }
}

export const userRoleController = new UserRoleController();
