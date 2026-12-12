// ==============================================================================
// JK-PAYROLL: ACCESS CONTROL CONTROLLER
// Runtime Privilege Evaluations, Role Permission Matrix & User Permission Overrides
// File: src/features/access-control/access-control.controller.ts
// ==============================================================================

import { Request, Response } from 'express';
import { permissionService } from './services/permission.service.js';
import { roleService } from '../roles/role.service.js';
import { db } from '../../server/db/repository.js';
import { getSupabaseClient } from '../../server/db/supabase.js';
import {
  isOfflineUnitTestMode,
  validateUserOrganizationMembership,
} from '../organizations/organization-context.service.js';
import { isPlatformOnlyModule } from '../../shared/constants/permissions.js';
import { auditLogsService, extractTrustedActor } from '../audit-logs/audit-logs.service.js';
import {
  EvaluatePermissionInput,
  UpdateRoleMatrixInput,
  UpdateUserOverridesInput,
  AllocateDeptModulesInput,
} from './access-control.schema.js';
import type {
  ModuleData,
  UserOverrideMemberSummary,
  UserPermissionOverrideEntry,
} from './types.js';

const MUTATING_ACTION_NAMES = new Set(['Add', 'Edit', 'Delete', 'Approval.Create', 'Approve']);

function resolveValidatedOrganizationId(req: Request): string | null {
  const orgId = req.organization?.id || req.user?.organizationId || req.user?.tenantId;
  return typeof orgId === 'string' && orgId.trim().length > 0 ? orgId.trim() : null;
}

/**
 * Expands granted action IDs so any mutating action automatically includes its module's View action.
 */
function expandImplicitViewActionIds(
  grantedIds: string[],
  allActions: Array<{ id: string; moduleId: string; action: string }>
): string[] {
  const actionById = new Map(allActions.map((a) => [a.id, a]));
  const viewByModule = new Map<string, string>();
  for (const act of allActions) {
    if (act.action === 'View') {
      viewByModule.set(act.moduleId, act.id);
    }
  }

  const normalized = new Set<string>();
  for (const id of grantedIds) {
    const act = actionById.get(id);
    if (!act) continue;
    normalized.add(id);
    if (MUTATING_ACTION_NAMES.has(act.action)) {
      const viewId = viewByModule.get(act.moduleId);
      if (viewId) normalized.add(viewId);
    }
  }
  return Array.from(normalized);
}

/**
 * Loads active modules & actions from PostgreSQL (excluding platform-only modules),
 * optionally scoped to the organization's active allocated modules.
 */
async function loadLiveCatalogModules(
  organizationId: string | null,
  restrictToOrgAllocated: boolean
): Promise<{
  modules: ModuleData[];
  actionMap: Map<string, { id: string; moduleId: string; action: string; fullKey: string; moduleCode: string; moduleName: string }>;
}> {
  const supabase = getSupabaseClient();

  let allowedModuleIds: Set<string> | null = null;
  if (restrictToOrgAllocated && organizationId) {
    const { data: orgMods, error: omErr } = await supabase
      .from('organization_modules')
      .select('module_id')
      .eq('organization_id', organizationId)
      .eq('is_active', true);
    if (omErr) throw omErr;
    allowedModuleIds = new Set((orgMods || []).map((row: any) => String(row.module_id)));
  }

  const [{ data: mods, error: mErr }, { data: acts, error: aErr }] = await Promise.all([
    supabase.from('modules').select('id, code, name, category, is_active').eq('is_active', true),
    supabase.from('module_actions').select('id, module_id, action, full_key'),
  ]);
  if (mErr) throw mErr;
  if (aErr) throw aErr;

  const filteredMods = (mods || []).filter((m: any) => {
    if (isPlatformOnlyModule(m.code)) return false;
    if (allowedModuleIds && !allowedModuleIds.has(String(m.id))) return false;
    return true;
  });

  const modMap = new Map<string, any>(filteredMods.map((m: any) => [String(m.id), m]));
  const actionsByMod = new Map<string, any[]>();
  const actionMap = new Map<
    string,
    { id: string; moduleId: string; action: string; fullKey: string; moduleCode: string; moduleName: string }
  >();

  for (const act of acts || []) {
    const mId = String(act.module_id);
    const mod = modMap.get(mId);
    if (!mod) continue;
    const item = {
      id: String(act.id),
      moduleId: mId,
      action: String(act.action),
      fullKey: String(act.full_key || `${mod.code}.${act.action}`),
    };
    const list = actionsByMod.get(mId) || [];
    list.push(item);
    actionsByMod.set(mId, list);
    actionMap.set(item.id, { ...item, moduleCode: String(mod.code), moduleName: String(mod.name) });
  }

  const modules: ModuleData[] = filteredMods.map((m: any) => ({
    id: String(m.id),
    code: String(m.code),
    name: String(m.name),
    category: (m.category || 'Platform') as ModuleData['category'],
    isActive: true,
    actions: actionsByMod.get(String(m.id)) || [],
  }));

  return { modules, actionMap };
}

/**
 * Computes active department lineage IDs in PostgreSQL for a target department.
 */
async function loadLiveDepartmentEligibleModuleIds(
  organizationId: string,
  departmentId: string | null
): Promise<Set<string>> {
  if (!departmentId) return new Set<string>();
  const supabase = getSupabaseClient();

  const { data: depts, error: dErr } = await supabase
    .from('departments')
    .select('id, parent_id, is_active')
    .eq('organization_id', organizationId);
  if (dErr || !Array.isArray(depts)) return new Set<string>();

  const byId = new Map<string, { id: string; parent_id: string | null; is_active: boolean }>();
  for (const d of depts as any[]) {
    byId.set(String(d.id), {
      id: String(d.id),
      parent_id: d.parent_id ? String(d.parent_id) : null,
      is_active: d.is_active !== false,
    });
  }

  const lineage: string[] = [];
  const visited = new Set<string>();
  let curr: string | null = departmentId;
  while (curr && !visited.has(curr)) {
    visited.add(curr);
    const node = byId.get(curr);
    if (!node || !node.is_active) {
      return new Set<string>();
    }
    lineage.push(node.id);
    curr = node.parent_id;
  }

  if (lineage.length === 0) return new Set<string>();

  const { data: deptMods, error: dmErr } = await supabase
    .from('department_modules')
    .select('module_id')
    .eq('organization_id', organizationId)
    .in('department_id', lineage);
  if (dmErr || !Array.isArray(deptMods)) return new Set<string>();

  return new Set((deptMods as any[]).map((row) => String(row.module_id)));
}

export class AccessControlController {
  /**
   * POST /api/access-control/evaluate
   * Evaluates if the authenticated actor (or an authorized same-organization target user)
   * has a specific permission within the actor's validated organization context.
   */
  public async evaluatePermission(req: Request, res: Response): Promise<void> {
    try {
      const actor = req.user;
      const organizationId = resolveValidatedOrganizationId(req);

      if (!actor?.userId || !organizationId) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Validated authenticated organization context is required',
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
        });
        return;
      }

      const { userId: requestedUserId, permissionKey }: EvaluatePermissionInput = req.body;
      const targetUserId = requestedUserId || actor.userId;
      const isSelfEvaluation = targetUserId === actor.userId;

      if (!isSelfEvaluation) {
        const canEvaluateOthers = Boolean(
          actor.isSuperAdmin || actor.isOrganizationOwner || actor.isOrganizationAdmin || actor.isTenantAdmin
        );
        if (!canEvaluateOthers) {
          res.status(403).json({
            success: false,
            error: 'Forbidden: You are only authorized to evaluate your own permissions',
            code: 'PERMISSION_EVALUATION_FORBIDDEN',
          });
          return;
        }

        const targetMembership = await validateUserOrganizationMembership(organizationId, targetUserId);
        if (!targetMembership.valid) {
          res.status(404).json({
            success: false,
            error: 'User not found in the active organization',
            code: 'ORGANIZATION_MEMBER_NOT_FOUND',
          });
          return;
        }
      }

      let effectivePermissions: string[] = [];
      if (isSelfEvaluation && Array.isArray(req.effectivePermissions)) {
        effectivePermissions = req.effectivePermissions;
      } else if (!isOfflineUnitTestMode()) {
        try {
          const supabase = getSupabaseClient();
          const { data, error } = await supabase.rpc('get_user_effective_permissions', {
            p_organization_id: organizationId,
            p_user_id: targetUserId,
          });
          effectivePermissions = !error && Array.isArray(data) ? data : [];
        } catch {
          effectivePermissions = [];
        }
      } else {
        effectivePermissions = permissionService.getUserEffectivePermissions(organizationId, targetUserId);
      }

      const hasPermission = permissionService.evaluatePermission(effectivePermissions, permissionKey);

      res.status(200).json({
        success: true,
        data: {
          userId: targetUserId,
          organizationId,
          permissionKey,
          hasPermission,
          evaluatedAt: new Date().toISOString(),
        },
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message || 'Permission evaluation failed',
      });
    }
  }

  /**
   * GET /api/access-control/matrix/:roleId
   * Retrieves the permission matrix catalog and active grants for a role.
   */
  public async getRoleMatrix(req: Request, res: Response): Promise<void> {
    try {
      const roleId = req.params.roleId as string;
      const user = req.user;
      const isSuper = Boolean(user?.isSuperAdmin);
      const activeOrgId = resolveValidatedOrganizationId(req);

      if (!isOfflineUnitTestMode()) {
        const supabase = getSupabaseClient();
        const { data: roleRow, error: roleErr } = await supabase
          .from('roles')
          .select('id, organization_id, code, name, role_type, is_mutable, is_active')
          .eq('id', roleId)
          .maybeSingle();

        if (roleErr || !roleRow) {
          res.status(404).json({
            success: false,
            error: `Role with ID '${roleId}' not found`,
          });
          return;
        }

        const isGlobal = roleRow.role_type === 'SYSTEM' || roleRow.organization_id === null;
        if (!isSuper && !isGlobal && roleRow.organization_id !== activeOrgId) {
          res.status(404).json({
            success: false,
            error: `Role with ID '${roleId}' not found`,
          });
          return;
        }

        const targetOrgId = roleRow.organization_id ? String(roleRow.organization_id) : activeOrgId;
        const { modules } = await loadLiveCatalogModules(targetOrgId, !isSuper && Boolean(targetOrgId));

        let rpQuery = supabase.from('role_permissions').select('module_action_id').eq('role_id', roleId);
        if (roleRow.organization_id) {
          rpQuery = rpQuery.eq('organization_id', roleRow.organization_id);
        }
        const { data: rpRows, error: rpErr } = await rpQuery;
        if (rpErr) throw rpErr;

        const grantedActionIds = (rpRows || []).map((r: any) => String(r.module_action_id));

        res.status(200).json({
          success: true,
          data: {
            roleId: String(roleRow.id),
            roleName: String(roleRow.name),
            roleCode: String(roleRow.code),
            roleType: roleRow.role_type as 'SYSTEM' | 'CUSTOM',
            organizationId: roleRow.organization_id ? String(roleRow.organization_id) : null,
            isMutable: roleRow.is_mutable !== false,
            modules,
            grantedActionIds,
          },
        });
        return;
      }

      const actor = user
        ? {
            isSuperAdmin: isSuper,
            tenantId: user.tenantId,
            organizationId: activeOrgId || user.tenantId,
          }
        : undefined;

      const role = roleService.getRoleById(roleId, actor);

      if (!role) {
        res.status(404).json({
          success: false,
          error: `Role with ID '${roleId}' not found`,
        });
        return;
      }

      // Platform-only modules (SuperAdminDashboard) are never exposed in organization permission matrices
      const modules: ModuleData[] = Array.from(db.modules.values())
        .filter((mod) => !isPlatformOnlyModule(mod.code))
        .map((mod) => ({
          id: mod.id,
          code: mod.code,
          name: mod.name,
          category: (mod.category || 'Platform') as ModuleData['category'],
          isActive: true,
          actions: Array.from(db.moduleActions.values())
            .filter((act) => act.moduleId === mod.id)
            .map((act) => ({
              id: act.id,
              moduleId: act.moduleId,
              action: act.action,
              fullKey: `${mod.code}.${act.action}`,
            })),
        }));

      const grantedActionIds = Array.from(db.rolePermissions.values())
        .filter((rp) => rp.roleId === roleId)
        .map((rp) => rp.actionId || (rp as any).moduleActionId);

      res.status(200).json({
        success: true,
        data: {
          roleId,
          roleName: role.name,
          roleCode: role.code,
          roleType: role.roleType,
          organizationId: role.organizationId ?? null,
          isMutable: role.isMutable !== false,
          modules,
          grantedActionIds,
        },
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to retrieve permission matrix',
      });
    }
  }

  /**
   * PUT /api/access-control/matrix/:roleId
   * Updates granted actions for a role with implicit view enforcement,
   * Tier 1 module ceiling validation, WP3 auditing, and PostgreSQL persistence.
   */
  public async updateRoleMatrix(req: Request, res: Response): Promise<void> {
    try {
      const roleId = req.params.roleId as string;
      const { grantedActionIds }: UpdateRoleMatrixInput = req.body;
      const user = req.user;
      const isSuper = Boolean(user?.isSuperAdmin);
      const activeOrgId = resolveValidatedOrganizationId(req);

      if (!isOfflineUnitTestMode()) {
        const supabase = getSupabaseClient();
        const { data: roleRow, error: roleErr } = await supabase
          .from('roles')
          .select('id, organization_id, code, name, role_type, is_mutable, is_active')
          .eq('id', roleId)
          .maybeSingle();

        if (roleErr || !roleRow) {
          res.status(404).json({
            success: false,
            error: `Role with ID '${roleId}' not found`,
          });
          return;
        }

        if ((roleRow.role_type === 'SYSTEM' || roleRow.organization_id === null) && !isSuper) {
          res.status(403).json({
            success: false,
            error: 'Forbidden: Global SYSTEM roles can only be edited by Super Admin',
            code: 'SYSTEM_ROLE_MODIFICATION_FORBIDDEN',
          });
          return;
        }

        if (!isSuper && roleRow.organization_id !== activeOrgId) {
          res.status(403).json({
            success: false,
            error: 'Forbidden: You can only modify permissions of roles in your own organization',
            code: 'ORGANIZATION_ACCESS_DENIED',
          });
          return;
        }

        const targetOrgId = roleRow.organization_id ? String(roleRow.organization_id) : activeOrgId;
        if (!targetOrgId) {
          res.status(400).json({
            success: false,
            error: 'Organization context required for role permissions update',
            code: 'ORGANIZATION_CONTEXT_REQUIRED',
          });
          return;
        }

        const { modules: allNonPlatformMods, actionMap: allActionMap } = await loadLiveCatalogModules(null, false);
        const { actionMap: orgAllowedActionMap } = await loadLiveCatalogModules(targetOrgId, !isSuper);

        for (const actionId of grantedActionIds) {
          const action = allActionMap.get(actionId);
          if (!action) {
            res.status(400).json({
              success: false,
              error: `Invalid permission: Module action '${actionId}' does not exist or is platform-only`,
              code: 'INVALID_PERMISSION_ASSIGNMENT',
            });
            return;
          }
          if (!isSuper && !orgAllowedActionMap.has(actionId)) {
            res.status(403).json({
              success: false,
              error: `Cannot grant permission '${action.action}' for module '${action.moduleName}': module is not allocated to organization`,
              code: 'MODULE_NOT_ALLOCATED',
            });
            return;
          }
        }

        const allActionsFlat = allNonPlatformMods.flatMap((m) => m.actions || []);
        const normalizedActionIds = expandImplicitViewActionIds(grantedActionIds, allActionsFlat);

        const { data: existingRows } = await supabase
          .from('role_permissions')
          .select('module_action_id')
          .eq('organization_id', targetOrgId)
          .eq('role_id', roleId);
        const previousActionIds = (existingRows || []).map((r: any) => String(r.module_action_id));

        const trustedActor = extractTrustedActor(req);
        await auditLogsService.recordAuditLog({
          organizationId: targetOrgId,
          actor: trustedActor,
          module: 'RBAC',
          entityType: 'role_permissions',
          entityId: roleId,
          action: 'UPDATE',
          oldValues: { grantedActionIds: previousActionIds },
          newValues: { roleId, grantedActionIds: normalizedActionIds },
        });

        const { error: delErr } = await supabase
          .from('role_permissions')
          .delete()
          .eq('organization_id', targetOrgId)
          .eq('role_id', roleId);
        if (delErr) throw delErr;

        if (normalizedActionIds.length > 0) {
          const rows = normalizedActionIds.map((actionId) => ({
            organization_id: targetOrgId,
            role_id: roleId,
            module_action_id: actionId,
          }));
          const { error: insErr } = await supabase.from('role_permissions').insert(rows);
          if (insErr) throw insErr;
        }

        res.status(200).json({
          success: true,
          message: 'Role permissions matrix updated successfully',
          data: {
            roleId,
            grantedActionIds: normalizedActionIds,
            grantedCount: normalizedActionIds.length,
          },
        });
        return;
      }

      const actor = user
        ? {
            isSuperAdmin: isSuper,
            tenantId: user.tenantId,
            organizationId: activeOrgId || user.tenantId,
          }
        : undefined;

      const role = roleService.getRoleById(roleId, actor);
      if (!role) {
        res.status(404).json({
          success: false,
          error: `Role with ID '${roleId}' not found`,
        });
        return;
      }

      if ((role.roleType === 'SYSTEM' || role.organizationId === null) && !isSuper) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Global SYSTEM roles can only be edited by Super Admin',
          code: 'SYSTEM_ROLE_MODIFICATION_FORBIDDEN',
        });
        return;
      }

      if (!isSuper && role.organizationId !== activeOrgId) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: You can only modify permissions of roles in your own organization',
          code: 'ORGANIZATION_ACCESS_DENIED',
        });
        return;
      }

      for (const actionId of grantedActionIds) {
        const action = db.moduleActions.get(actionId);
        if (!action) {
          res.status(400).json({
            success: false,
            error: `Invalid permission: Module action '${actionId}' does not exist`,
            code: 'INVALID_PERMISSION_ASSIGNMENT',
          });
          return;
        }

        const mod = db.modules.get(action.moduleId);
        if (isPlatformOnlyModule(mod?.code)) {
          res.status(403).json({
            success: false,
            error: `Cannot grant platform-only module permission '${action.fullKey}'`,
            code: 'PLATFORM_MODULE_FORBIDDEN',
          });
          return;
        }

        if (!isSuper && activeOrgId && !db.isModuleActiveForTenant(activeOrgId, action.moduleId)) {
          res.status(403).json({
            success: false,
            error: `Cannot grant permission '${action.action}' for module '${mod?.name || action.moduleId}': module is not allocated to organization`,
            code: 'MODULE_NOT_ALLOCATED',
          });
          return;
        }
      }

      const normalizedActionIds = expandImplicitViewActionIds(
        grantedActionIds,
        Array.from(db.moduleActions.values())
      );

      const previousActionIds = Array.from(db.rolePermissions.values())
        .filter((rp) => rp.roleId === roleId)
        .map((rp) => rp.actionId || (rp as any).moduleActionId);

      const trustedActor = extractTrustedActor(req);
      const auditOrgId = role.organizationId ?? (isSuper ? null : activeOrgId ?? null);
      if (!auditOrgId && !isSuper) {
        res.status(400).json({
          success: false,
          error: 'Organization context required for role permissions audit',
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
        });
        return;
      }

      // WP3-POST-01: Persist audit BEFORE mutating in-memory rolePermissions map
      await auditLogsService.recordAuditLog({
        organizationId: auditOrgId,
        actor: trustedActor,
        module: 'RBAC',
        entityType: 'role_permissions',
        entityId: roleId,
        action: 'UPDATE',
        oldValues: { grantedActionIds: previousActionIds },
        newValues: { roleId, grantedActionIds: normalizedActionIds },
      });

      for (const [key, rp] of db.rolePermissions.entries()) {
        if (rp.roleId === roleId) {
          db.rolePermissions.delete(key);
        }
      }

      for (const actionId of normalizedActionIds) {
        const id = `rp-${roleId}-${actionId}`;
        db.rolePermissions.set(id, {
          id,
          roleId,
          moduleActionId: actionId,
          actionId,
        } as any);
      }

      res.status(200).json({
        success: true,
        message: 'Role permissions matrix updated successfully',
        data: {
          roleId,
          grantedActionIds: normalizedActionIds,
          grantedCount: normalizedActionIds.length,
        },
      });
    } catch (error: any) {
      const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 400;
      res.status(statusCode).json({
        success: false,
        error:
          statusCode >= 500
            ? 'Audit logging failed; operation could not be confirmed'
            : error.message || 'Failed to update role permissions matrix',
        code: error?.code,
      });
    }
  }

  /**
   * GET /api/access-control/user-overrides/members
   * Lists active members in the actor's validated organization along with override summary counts.
   */
  public async listUserOverrideMembers(req: Request, res: Response): Promise<void> {
    try {
      const organizationId = resolveValidatedOrganizationId(req);
      if (!organizationId) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Validated authenticated organization context is required',
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
        });
        return;
      }

      if (!isOfflineUnitTestMode()) {
        const supabase = getSupabaseClient();
        const [
          { data: members, error: memErr },
          { data: userPerms, error: upErr },
          { data: userRoles, error: urErr },
          { data: roles, error: rErr },
          { data: depts, error: dErr },
        ] = await Promise.all([
          supabase
            .from('organization_members')
            .select('user_id, department_id, is_owner, is_active, profiles:user_id(full_name, email)')
            .eq('organization_id', organizationId)
            .eq('is_active', true),
          supabase
            .from('user_permissions')
            .select('user_id, effect')
            .eq('organization_id', organizationId),
          supabase
            .from('user_roles')
            .select('user_id, role_id')
            .eq('organization_id', organizationId),
          supabase
            .from('roles')
            .select('id, code, name')
            .eq('organization_id', organizationId),
          supabase
            .from('departments')
            .select('id, name')
            .eq('organization_id', organizationId),
        ]);

        if (memErr) throw memErr;
        if (upErr) throw upErr;
        if (urErr) throw urErr;
        if (rErr) throw rErr;
        if (dErr) throw dErr;

        const roleById = new Map<string, { code: string; name: string }>(
          (roles || []).map((r: any) => [String(r.id), { code: String(r.code), name: String(r.name) }])
        );
        const deptById = new Map<string, string>(
          (depts || []).map((d: any) => [String(d.id), String(d.name)])
        );
        const userRoleMap = new Map<string, string>(
          (userRoles || []).map((ur: any) => [String(ur.user_id), String(ur.role_id)])
        );

        const countsByUser = new Map<string, { grant: number; deny: number }>();
        for (const up of userPerms || []) {
          const uid = String((up as any).user_id);
          const entry = countsByUser.get(uid) || { grant: 0, deny: 0 };
          if ((up as any).effect === 'DENY') entry.deny += 1;
          else entry.grant += 1;
          countsByUser.set(uid, entry);
        }

        const summaries: UserOverrideMemberSummary[] = (members || []).map((m: any) => {
          const uid = String(m.user_id);
          const profile = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
          const deptId = m.department_id ? String(m.department_id) : null;
          const roleId = userRoleMap.get(uid) || null;
          const roleInfo = roleId ? roleById.get(roleId) : undefined;
          const counts = countsByUser.get(uid) || { grant: 0, deny: 0 };
          return {
            userId: uid,
            fullName: String(profile?.full_name || 'Unknown Member'),
            email: String(profile?.email || ''),
            departmentId: deptId,
            departmentName: deptId ? deptById.get(deptId) || null : null,
            roleId,
            roleName: roleInfo?.name || null,
            roleCode: roleInfo?.code || null,
            isOwner: Boolean(m.is_owner),
            overrideCount: counts.grant + counts.deny,
            grantCount: counts.grant,
            denyCount: counts.deny,
          };
        });

        summaries.sort((a, b) => a.fullName.localeCompare(b.fullName));
        res.status(200).json({ success: true, data: summaries });
        return;
      }

      const activeMembers = Array.from(db.organizationMembers.values()).filter(
        (m) => m.organizationId === organizationId && m.isActive !== false
      );

      const summaries: UserOverrideMemberSummary[] = activeMembers.map((m) => {
        const profile = db.getProfileById(m.userId);
        const dept = m.departmentId ? db.getDepartmentById(m.departmentId) : undefined;
        const userRole = Array.from(db.userRoles.values()).find(
          (ur) => ur.tenantId === organizationId && ur.userId === m.userId && ur.isActive !== false
        );
        const role = userRole ? db.roles.get(userRole.roleId) : undefined;
        const overrides = db.userPermissions.filter(
          (up) => up.tenantId === organizationId && up.userId === m.userId
        );
        const denyCount = overrides.filter((up) => up.effect === 'DENY').length;
        const grantCount = overrides.length - denyCount;

        return {
          userId: m.userId,
          fullName: profile?.fullName || 'Unknown Member',
          email: profile?.email || '',
          departmentId: m.departmentId ?? null,
          departmentName: dept?.name ?? null,
          roleId: role?.id ?? null,
          roleName: role?.name ?? null,
          roleCode: role?.code ?? null,
          isOwner: Boolean(m.isOwner),
          overrideCount: overrides.length,
          grantCount,
          denyCount,
        };
      });

      summaries.sort((a, b) => a.fullName.localeCompare(b.fullName));
      res.status(200).json({ success: true, data: summaries });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to load organization members for overrides',
      });
    }
  }

  /**
   * GET /api/access-control/user-overrides/:userId
   * Returns role baseline grants, explicit GRANT/DENY overrides, eligible modules, and effective permissions.
   */
  public async getUserOverrides(req: Request, res: Response): Promise<void> {
    try {
      const organizationId = resolveValidatedOrganizationId(req);
      const targetUserId = req.params.userId as string;

      if (!organizationId) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Validated authenticated organization context is required',
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
        });
        return;
      }

      const membershipCheck = await validateUserOrganizationMembership(organizationId, targetUserId);
      if (!membershipCheck.valid) {
        res.status(404).json({
          success: false,
          error: 'User not found in the active organization',
          code: 'ORGANIZATION_MEMBER_NOT_FOUND',
        });
        return;
      }

      if (!isOfflineUnitTestMode()) {
        const supabase = getSupabaseClient();
        const [
          { data: memberRow, error: memErr },
          { data: urRows, error: urErr },
          { data: upRows, error: upErr },
          { data: effData },
        ] = await Promise.all([
          supabase
            .from('organization_members')
            .select('user_id, department_id, is_owner, profiles:user_id(full_name, email)')
            .eq('organization_id', organizationId)
            .eq('user_id', targetUserId)
            .eq('is_active', true)
            .maybeSingle(),
          supabase
            .from('user_roles')
            .select('role_id, roles:role_id(id, code, name, is_active)')
            .eq('organization_id', organizationId)
            .eq('user_id', targetUserId),
          supabase
            .from('user_permissions')
            .select('module_action_id, effect')
            .eq('organization_id', organizationId)
            .eq('user_id', targetUserId),
          supabase.rpc('get_user_effective_permissions', {
            p_organization_id: organizationId,
            p_user_id: targetUserId,
          }),
        ]);

        if (memErr || !memberRow) {
          res.status(404).json({
            success: false,
            error: 'User not found in the active organization',
            code: 'ORGANIZATION_MEMBER_NOT_FOUND',
          });
          return;
        }
        if (urErr) throw urErr;
        if (upErr) throw upErr;

        const deptId = memberRow.department_id ? String(memberRow.department_id) : null;
        let deptName: string | null = null;
        if (deptId) {
          const { data: deptRow } = await supabase
            .from('departments')
            .select('name')
            .eq('id', deptId)
            .maybeSingle();
          deptName = deptRow?.name ? String(deptRow.name) : null;
        }

        const primaryRole = (urRows || [])
          .map((row: any) => (Array.isArray(row.roles) ? row.roles[0] : row.roles))
          .find((r: any) => r && r.is_active !== false);

        const activeRoleIds = (urRows || [])
          .map((row: any) => (Array.isArray(row.roles) ? row.roles[0] : row.roles))
          .filter((r: any) => r && r.is_active !== false)
          .map((r: any) => String(r.id));

        let roleGrantedActionIds: string[] = [];
        if (activeRoleIds.length > 0) {
          const { data: rpRows } = await supabase
            .from('role_permissions')
            .select('module_action_id')
            .eq('organization_id', organizationId)
            .in('role_id', activeRoleIds);
          roleGrantedActionIds = Array.from(
            new Set((rpRows || []).map((r: any) => String(r.module_action_id)))
          );
        }

        const [{ modules: orgModules }, deptEligibleIds] = await Promise.all([
          loadLiveCatalogModules(organizationId, true),
          loadLiveDepartmentEligibleModuleIds(organizationId, deptId),
        ]);

        const modulesWithEligibility: ModuleData[] = orgModules.map((mod) => ({
          ...mod,
          isDepartmentEligible: deptId ? deptEligibleIds.has(mod.id) : false,
        }));

        const overrides: UserPermissionOverrideEntry[] = (upRows || []).map((r: any) => ({
          moduleActionId: String(r.module_action_id),
          effect: r.effect === 'DENY' ? 'DENY' : 'GRANT',
        }));

        const profile = Array.isArray((memberRow as any).profiles)
          ? (memberRow as any).profiles[0]
          : (memberRow as any).profiles;

        res.status(200).json({
          success: true,
          data: {
            user: {
              userId: targetUserId,
              fullName: String(profile?.full_name || 'Unknown Member'),
              email: String(profile?.email || ''),
              departmentId: deptId,
              departmentName: deptName,
              roleId: primaryRole?.id ? String(primaryRole.id) : null,
              roleName: primaryRole?.name ? String(primaryRole.name) : null,
              roleCode: primaryRole?.code ? String(primaryRole.code) : null,
              isOwner: Boolean(memberRow.is_owner),
            },
            organizationId,
            modules: modulesWithEligibility,
            roleGrantedActionIds,
            overrides,
            effectivePermissions: Array.isArray(effData) ? effData : [],
          },
        });
        return;
      }

      const member = db.getOrganizationMember(organizationId, targetUserId)!;
      const profile = db.getProfileById(targetUserId);
      const dept = member.departmentId ? db.getDepartmentById(member.departmentId) : undefined;

      const activeUserRoles = Array.from(db.userRoles.values()).filter(
        (ur) => ur.tenantId === organizationId && ur.userId === targetUserId && ur.isActive !== false
      );
      const primaryRole = activeUserRoles.length > 0 ? db.roles.get(activeUserRoles[0].roleId) : undefined;

      const roleGrantedSet = new Set<string>();
      for (const ur of activeUserRoles) {
        const role = db.roles.get(ur.roleId);
        if (!role || !role.isActive) continue;
        for (const rp of db.rolePermissions.values()) {
          if (rp.roleId === ur.roleId) {
            roleGrantedSet.add(rp.actionId || (rp as any).moduleActionId);
          }
        }
      }

      const deptEligibleIds = new Set<string>(
        member.departmentId && db.isDepartmentLineageActive(organizationId, member.departmentId)
          ? db.getDepartmentEffectiveModules(organizationId, member.departmentId).map((m) => m.id)
          : []
      );

      const orgActiveModuleIds = new Set(
        db.tenantModules
          .filter((tm) => tm.tenantId === organizationId && tm.isActive)
          .map((tm) => tm.moduleId)
      );

      const modules: ModuleData[] = Array.from(db.modules.values())
        .filter((mod) => !isPlatformOnlyModule(mod.code))
        .filter((mod) => orgActiveModuleIds.size === 0 || orgActiveModuleIds.has(mod.id))
        .map((mod) => ({
          id: mod.id,
          code: mod.code,
          name: mod.name,
          category: (mod.category || 'Platform') as ModuleData['category'],
          isActive: true,
          isDepartmentEligible: deptEligibleIds.has(mod.id),
          actions: Array.from(db.moduleActions.values())
            .filter((act) => act.moduleId === mod.id)
            .map((act) => ({
              id: act.id,
              moduleId: act.moduleId,
              action: act.action,
              fullKey: `${mod.code}.${act.action}`,
            })),
        }));

      const overrides: UserPermissionOverrideEntry[] = db.userPermissions
        .filter((up) => up.tenantId === organizationId && up.userId === targetUserId)
        .map((up) => ({
          moduleActionId: up.moduleActionId,
          effect: up.effect === 'DENY' ? 'DENY' : 'GRANT',
        }));

      const effectivePermissions = permissionService.getUserEffectivePermissions(
        organizationId,
        targetUserId
      );

      res.status(200).json({
        success: true,
        data: {
          user: {
            userId: targetUserId,
            fullName: profile?.fullName || 'Unknown Member',
            email: profile?.email || '',
            departmentId: member.departmentId ?? null,
            departmentName: dept?.name ?? null,
            roleId: primaryRole?.id ?? null,
            roleName: primaryRole?.name ?? null,
            roleCode: primaryRole?.code ?? null,
            isOwner: Boolean(member.isOwner),
          },
          organizationId,
          modules,
          roleGrantedActionIds: Array.from(roleGrantedSet),
          overrides,
          effectivePermissions,
        },
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to load user permission overrides',
      });
    }
  }

  /**
   * PUT /api/access-control/user-overrides/:userId
   * Replaces explicit GRANT/DENY per-user permission overrides with strict multi-tenant,
   * Tier 1/Tier 2 ceiling, WP3 audit, and PostgreSQL persistence guarantees.
   */
  public async updateUserOverrides(req: Request, res: Response): Promise<void> {
    try {
      const organizationId = resolveValidatedOrganizationId(req);
      const targetUserId = req.params.userId as string;
      const { overrides }: UpdateUserOverridesInput = req.body;

      if (!organizationId) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Validated authenticated organization context is required',
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
        });
        return;
      }

      const membershipCheck = await validateUserOrganizationMembership(organizationId, targetUserId);
      if (!membershipCheck.valid) {
        res.status(404).json({
          success: false,
          error: 'User not found in the active organization',
          code: 'ORGANIZATION_MEMBER_NOT_FOUND',
        });
        return;
      }

      // Deduplicate & reject conflicting GRANT vs DENY on the same moduleActionId
      const dedupedMap = new Map<string, 'GRANT' | 'DENY'>();
      for (const item of overrides) {
        const existing = dedupedMap.get(item.moduleActionId);
        if (existing && existing !== item.effect) {
          res.status(400).json({
            success: false,
            error: `Conflicting GRANT and DENY overrides provided for action '${item.moduleActionId}'`,
            code: 'DUPLICATE_OVERRIDE_CONFLICT',
          });
          return;
        }
        dedupedMap.set(item.moduleActionId, item.effect);
      }
      const normalizedOverrides: UserPermissionOverrideEntry[] = Array.from(dedupedMap.entries()).map(
        ([moduleActionId, effect]) => ({ moduleActionId, effect })
      );

      if (!isOfflineUnitTestMode()) {
        const supabase = getSupabaseClient();
        const { data: memberRow } = await supabase
          .from('organization_members')
          .select('department_id, is_owner')
          .eq('organization_id', organizationId)
          .eq('user_id', targetUserId)
          .eq('is_active', true)
          .maybeSingle();

        if (!memberRow) {
          res.status(404).json({
            success: false,
            error: 'User not found in the active organization',
            code: 'ORGANIZATION_MEMBER_NOT_FOUND',
          });
          return;
        }

        const [{ actionMap: allActionMap }, { actionMap: orgAllowedActionMap }, deptEligibleIds] =
          await Promise.all([
            loadLiveCatalogModules(null, false),
            loadLiveCatalogModules(organizationId, true),
            loadLiveDepartmentEligibleModuleIds(
              organizationId,
              memberRow.department_id ? String(memberRow.department_id) : null
            ),
          ]);

        for (const item of normalizedOverrides) {
          const action = allActionMap.get(item.moduleActionId);
          if (!action) {
            res.status(400).json({
              success: false,
              error: `Invalid permission: Module action '${item.moduleActionId}' does not exist or is platform-only`,
              code: 'INVALID_PERMISSION_ASSIGNMENT',
            });
            return;
          }
          if (!orgAllowedActionMap.has(item.moduleActionId)) {
            res.status(403).json({
              success: false,
              error: `Cannot override permission '${action.fullKey}': module '${action.moduleName}' is not allocated to organization`,
              code: 'MODULE_NOT_ALLOCATED',
            });
            return;
          }
          if (item.effect === 'GRANT' && !memberRow.is_owner && !deptEligibleIds.has(action.moduleId)) {
            res.status(403).json({
              success: false,
              error: `Cannot grant '${action.fullKey}': module '${action.moduleName}' is not allocated to the user's active department lineage`,
              code: 'DEPARTMENT_MODULE_NOT_ALLOCATED',
            });
            return;
          }
        }

        const { data: existingRows } = await supabase
          .from('user_permissions')
          .select('module_action_id, effect')
          .eq('organization_id', organizationId)
          .eq('user_id', targetUserId);
        const previousOverrides = (existingRows || []).map((r: any) => ({
          moduleActionId: String(r.module_action_id),
          effect: r.effect === 'DENY' ? 'DENY' : 'GRANT',
        }));

        const trustedActor = extractTrustedActor(req);
        await auditLogsService.recordAuditLog({
          organizationId,
          actor: trustedActor,
          module: 'RBAC',
          entityType: 'user_permissions',
          entityId: targetUserId,
          action: 'UPDATE',
          oldValues: { overrides: previousOverrides },
          newValues: { userId: targetUserId, overrides: normalizedOverrides },
        });

        const { error: delErr } = await supabase
          .from('user_permissions')
          .delete()
          .eq('organization_id', organizationId)
          .eq('user_id', targetUserId);
        if (delErr) throw delErr;

        if (normalizedOverrides.length > 0) {
          const rows = normalizedOverrides.map((o) => ({
            organization_id: organizationId,
            user_id: targetUserId,
            module_action_id: o.moduleActionId,
            effect: o.effect,
          }));
          const { error: insErr } = await supabase.from('user_permissions').insert(rows);
          if (insErr) throw insErr;
        }

        const { data: effData } = await supabase.rpc('get_user_effective_permissions', {
          p_organization_id: organizationId,
          p_user_id: targetUserId,
        });

        const denyCount = normalizedOverrides.filter((o) => o.effect === 'DENY').length;
        res.status(200).json({
          success: true,
          message: 'User permission overrides updated successfully',
          data: {
            userId: targetUserId,
            organizationId,
            overrides: normalizedOverrides,
            grantCount: normalizedOverrides.length - denyCount,
            denyCount,
            effectivePermissions: Array.isArray(effData) ? effData : [],
          },
        });
        return;
      }

      const member = db.getOrganizationMember(organizationId, targetUserId)!;
      const deptEligibleIds = new Set<string>(
        member.departmentId && db.isDepartmentLineageActive(organizationId, member.departmentId)
          ? db.getDepartmentEffectiveModules(organizationId, member.departmentId).map((m) => m.id)
          : []
      );

      for (const item of normalizedOverrides) {
        const action = db.moduleActions.get(item.moduleActionId);
        if (!action) {
          res.status(400).json({
            success: false,
            error: `Invalid permission: Module action '${item.moduleActionId}' does not exist`,
            code: 'INVALID_PERMISSION_ASSIGNMENT',
          });
          return;
        }
        const mod = db.modules.get(action.moduleId);
        if (isPlatformOnlyModule(mod?.code)) {
          res.status(403).json({
            success: false,
            error: `Cannot override platform-only module permission '${action.fullKey}'`,
            code: 'PLATFORM_MODULE_FORBIDDEN',
          });
          return;
        }
        if (!db.isModuleActiveForTenant(organizationId, action.moduleId)) {
          res.status(403).json({
            success: false,
            error: `Cannot override permission '${action.fullKey}': module '${mod?.name || action.moduleId}' is not allocated to organization`,
            code: 'MODULE_NOT_ALLOCATED',
          });
          return;
        }
        if (item.effect === 'GRANT' && !member.isOwner && !deptEligibleIds.has(action.moduleId)) {
          res.status(403).json({
            success: false,
            error: `Cannot grant '${action.fullKey}': module '${mod?.name || action.moduleId}' is not allocated to the user's active department lineage`,
            code: 'DEPARTMENT_MODULE_NOT_ALLOCATED',
          });
          return;
        }
      }

      const previousOverrides: UserPermissionOverrideEntry[] = db.userPermissions
        .filter((up) => up.tenantId === organizationId && up.userId === targetUserId)
        .map((up) => ({
          moduleActionId: up.moduleActionId,
          effect: up.effect === 'DENY' ? 'DENY' : 'GRANT',
        }));

      const trustedActor = extractTrustedActor(req);
      await auditLogsService.recordAuditLog({
        organizationId,
        actor: trustedActor,
        module: 'RBAC',
        entityType: 'user_permissions',
        entityId: targetUserId,
        action: 'UPDATE',
        oldValues: { overrides: previousOverrides },
        newValues: { userId: targetUserId, overrides: normalizedOverrides },
      });

      db.userPermissions = db.userPermissions.filter(
        (up) => !(up.tenantId === organizationId && up.userId === targetUserId)
      );
      const now = new Date();
      for (const item of normalizedOverrides) {
        db.userPermissions.push({
          tenantId: organizationId,
          userId: targetUserId,
          moduleActionId: item.moduleActionId,
          effect: item.effect,
          grantedAt: now,
        });
      }

      const effectivePermissions = permissionService.getUserEffectivePermissions(
        organizationId,
        targetUserId
      );
      const denyCount = normalizedOverrides.filter((o) => o.effect === 'DENY').length;

      res.status(200).json({
        success: true,
        message: 'User permission overrides updated successfully',
        data: {
          userId: targetUserId,
          organizationId,
          overrides: normalizedOverrides,
          grantCount: normalizedOverrides.length - denyCount,
          denyCount,
          effectivePermissions,
        },
      });
    } catch (error: any) {
      const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 400;
      res.status(statusCode).json({
        success: false,
        error:
          statusCode >= 500
            ? 'Audit logging failed; operation could not be confirmed'
            : error.message || 'Failed to update user permission overrides',
        code: error?.code,
      });
    }
  }

  /**
   * DELETE /api/access-control/user-overrides/:userId
   * Clears all explicit GRANT/DENY overrides for a same-org member, restoring pure role defaults.
   */
  public async resetUserOverrides(req: Request, res: Response): Promise<void> {
    try {
      const organizationId = resolveValidatedOrganizationId(req);
      const targetUserId = req.params.userId as string;

      if (!organizationId) {
        res.status(403).json({
          success: false,
          error: 'Forbidden: Validated authenticated organization context is required',
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
        });
        return;
      }

      const membershipCheck = await validateUserOrganizationMembership(organizationId, targetUserId);
      if (!membershipCheck.valid) {
        res.status(404).json({
          success: false,
          error: 'User not found in the active organization',
          code: 'ORGANIZATION_MEMBER_NOT_FOUND',
        });
        return;
      }

      const trustedActor = extractTrustedActor(req);

      if (!isOfflineUnitTestMode()) {
        const supabase = getSupabaseClient();
        const { data: existingRows } = await supabase
          .from('user_permissions')
          .select('module_action_id, effect')
          .eq('organization_id', organizationId)
          .eq('user_id', targetUserId);
        const previousOverrides = (existingRows || []).map((r: any) => ({
          moduleActionId: String(r.module_action_id),
          effect: r.effect === 'DENY' ? 'DENY' : 'GRANT',
        }));

        await auditLogsService.recordAuditLog({
          organizationId,
          actor: trustedActor,
          module: 'RBAC',
          entityType: 'user_permissions',
          entityId: targetUserId,
          action: 'DELETE',
          oldValues: { overrides: previousOverrides },
          newValues: { userId: targetUserId, overrides: [] },
        });

        const { error: delErr } = await supabase
          .from('user_permissions')
          .delete()
          .eq('organization_id', organizationId)
          .eq('user_id', targetUserId);
        if (delErr) throw delErr;

        const { data: effData } = await supabase.rpc('get_user_effective_permissions', {
          p_organization_id: organizationId,
          p_user_id: targetUserId,
        });

        res.status(200).json({
          success: true,
          message: 'User permission overrides reset to role defaults',
          data: {
            userId: targetUserId,
            organizationId,
            overrides: [],
            effectivePermissions: Array.isArray(effData) ? effData : [],
          },
        });
        return;
      }

      const previousOverrides = db.userPermissions
        .filter((up) => up.tenantId === organizationId && up.userId === targetUserId)
        .map((up) => ({
          moduleActionId: up.moduleActionId,
          effect: up.effect === 'DENY' ? 'DENY' : 'GRANT',
        }));

      await auditLogsService.recordAuditLog({
        organizationId,
        actor: trustedActor,
        module: 'RBAC',
        entityType: 'user_permissions',
        entityId: targetUserId,
        action: 'DELETE',
        oldValues: { overrides: previousOverrides },
        newValues: { userId: targetUserId, overrides: [] },
      });

      db.userPermissions = db.userPermissions.filter(
        (up) => !(up.tenantId === organizationId && up.userId === targetUserId)
      );

      const effectivePermissions = permissionService.getUserEffectivePermissions(
        organizationId,
        targetUserId
      );

      res.status(200).json({
        success: true,
        message: 'User permission overrides reset to role defaults',
        data: {
          userId: targetUserId,
          organizationId,
          overrides: [],
          effectivePermissions,
        },
      });
    } catch (error: any) {
      const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 400;
      res.status(statusCode).json({
        success: false,
        error:
          statusCode >= 500
            ? 'Audit logging failed; operation could not be confirmed'
            : error.message || 'Failed to reset user permission overrides',
        code: error?.code,
      });
    }
  }

  /**
   * POST /api/access-control/departments/modules
   * Allocates tenant-enabled modules to a department
   */
  public async allocateDepartmentModules(req: Request, res: Response): Promise<void> {
    try {
      const { departmentId, moduleIds }: AllocateDeptModulesInput = req.body;
      const user = req.user;
      const isSuper = Boolean(user?.isSuperAdmin);
      const tenantId = resolveValidatedOrganizationId(req);

      if (!tenantId) {
        res.status(400).json({
          success: false,
          error: 'Organization context required for department module allocation',
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
        });
        return;
      }

      const dept = db.getDepartmentById(departmentId);
      const deptOrg = dept?.organizationId || dept?.tenantId;
      if (!dept || (!isSuper && deptOrg !== tenantId)) {
        res.status(404).json({
          success: false,
          error: `Department with ID '${departmentId}' not found`,
        });
        return;
      }

      const allocated = permissionService.allocateDepartmentModules(
        deptOrg || tenantId,
        departmentId,
        moduleIds
      );

      const trustedActor = extractTrustedActor(req);
      await auditLogsService.recordAuditLog({
        organizationId: deptOrg || tenantId,
        actor: trustedActor,
        module: 'DEPARTMENTS',
        entityType: 'department_modules',
        entityId: departmentId,
        action: 'UPDATE',
        oldValues: null,
        newValues: { departmentId, moduleIds },
      });

      res.status(200).json({
        success: true,
        message: 'Department modules allocated successfully',
        data: allocated,
      });
    } catch (error: any) {
      const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 400;
      res.status(statusCode).json({
        success: false,
        error:
          statusCode >= 500
            ? 'Audit logging failed; operation could not be confirmed'
            : error.message || 'Failed to allocate department modules',
        code: error?.code,
      });
    }
  }
}

export const accessControlController = new AccessControlController();
export default accessControlController;
