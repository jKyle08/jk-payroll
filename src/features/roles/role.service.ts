// ==============================================================================
// JK-PAYROLL: ROLES FEATURE SERVICE
// File: src/features/roles/role.service.ts
// ==============================================================================

import { db } from '../../server/db/repository.js';
import { getSupabaseClient } from '../../server/db/supabase.js';
import { ENV } from '../../server/config/env.js';
import {
  Role,
  RolePermission,
  CreateRoleInput,
  RoleItem,
  UpdateRoleInput,
  RoleType,
  PromoteOrganizationAdminResult,
} from './types.js';
import { isProtectedOrganizationRoleCode, normalizeRoleCode } from '../../shared/constants/role-security.js';

function assertRoleCanBeAssigned(targetRole: Role, effectiveTenantId: string): void {
  if (isProtectedOrganizationRoleCode(targetRole.code)) {
    throw Object.assign(new Error('Platform-privileged roles cannot be assigned through organization role management'), {
      statusCode: 400,
      code: 'PROTECTED_ROLE_ASSIGNMENT_FORBIDDEN',
    });
  }
  if (!targetRole.isActive) {
    throw Object.assign(new Error('Role is inactive and cannot be assigned'), {
      statusCode: 400,
      code: 'INACTIVE_ROLE_ASSIGNMENT',
    });
  }
  // Custom role must belong to effectiveTenantId. Cross-tenant roles are forbidden.
  if (targetRole.organizationId !== null && targetRole.organizationId !== effectiveTenantId) {
    throw Object.assign(new Error('Role belongs to another organization and cannot be assigned'), {
      statusCode: 400,
      code: 'ORGANIZATION_ACCESS_DENIED',
    });
  }
}

export class RoleService {
  // ----------------------------------------------------------------------------
  // ROLE DEFINITION CRUD (roles v2: SYSTEM = global/read-only, CUSTOM = per organization)
  // ----------------------------------------------------------------------------
  private codeExists(organizationId: string | null, code: string, ignoreId?: string): boolean {
    return Array.from(db.roles.values()).some(
      (r) =>
        r.id !== ignoreId &&
        (r.organizationId ?? null) === organizationId &&
        r.code.toUpperCase() === code.toUpperCase()
    );
  }

  public createRole(data: CreateRoleInput): Role {
    const roleType: RoleType = data.roleType ?? (data.organizationId ? 'CUSTOM' : 'SYSTEM');

    if (roleType === 'CUSTOM' && !data.organizationId) {
      throw new Error('A custom role must belong to an organization');
    }
    if (roleType === 'SYSTEM' && data.organizationId) {
      throw new Error('A system role is global and cannot belong to an organization');
    }
    if (data.organizationId && !db.getTenantById(data.organizationId)) {
      throw new Error(`Organization ${data.organizationId} not found`);
    }

    const code = data.code.trim().toUpperCase();
    if (this.codeExists(data.organizationId, code)) {
      throw new Error(`Role code '${code}' already exists in this scope`);
    }

    const role: Role = {
      id: crypto.randomUUID(),
      organizationId: data.organizationId,
      code,
      name: data.name.trim(),
      description: data.description?.trim() || undefined,
      roleType,
      isDefault: data.isDefault ?? false,
      isMutable: data.isMutable ?? true,
      isActive: data.isActive ?? true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (role.isDefault) this.clearDefaultFlag(role.organizationId, role.id);
    db.roles.set(role.id, role);
    return role;
  }

  /** Only one default role per scope (organization or global) */
  private clearDefaultFlag(organizationId: string | null, exceptId: string): void {
    for (const r of db.roles.values()) {
      if (r.id !== exceptId && (r.organizationId ?? null) === organizationId && r.isDefault) {
        r.isDefault = false;
      }
    }
  }

  public getRoleById(
    id: string,
    actor?: { isSuperAdmin?: boolean; tenantId?: string; organizationId?: string }
  ): Role | undefined {
    const role = db.roles.get(id);
    if (!role) return undefined;

    if (actor && !actor.isSuperAdmin) {
      const activeOrgId = actor.organizationId || actor.tenantId;
      const isGlobal = role.roleType === 'SYSTEM' || role.organizationId === null;
      if (!isGlobal && activeOrgId && role.organizationId !== activeOrgId) {
        return undefined;
      }
    }
    return role;
  }

  /** Roles visible to an organization: its own CUSTOM roles + all global SYSTEM roles */
  public getRolesByOrganization(organizationId: string): Role[] {
    return Array.from(db.roles.values()).filter(
      (r) => r.organizationId === null || r.organizationId === organizationId
    );
  }

  public getAllRoles(): Role[] {
    return Array.from(db.roles.values());
  }

  /** @deprecated use getRolesByOrganization */
  public getRolesByTenant(tenantId: string): Role[] {
    return this.getRolesByOrganization(tenantId);
  }

  public mapRoleToItem(role: Role, isSuperAdmin = false): RoleItem {
    const org = role.organizationId ? db.getTenantById(role.organizationId) : undefined;
    const assignedUsers = db.getUserRoles().filter((ur) => ur.roleId === role.id).length;
    return {
      id: role.id,
      organizationId: role.organizationId,
      organizationName: role.organizationId ? org?.name || 'Organization' : 'Global (All Organizations)',
      organizationCode: role.organizationId ? org?.code || null : null,
      code: role.code,
      name: role.name,
      description: role.description,
      roleType: role.roleType,
      isDefault: role.isDefault,
      isMutable: role.isMutable,
      isEditable: isSuperAdmin ? true : (role.roleType === 'CUSTOM' && role.isMutable),
      assignedUsers,
    };
  }

  public listRoles(filters?: {
    search?: string;
    organizationId?: string;
    roleType?: string;
    /** When provided, restricts results to global roles + this organization's roles */
    scopeOrganizationId?: string;
    isSuperAdmin?: boolean;
  }): { items: RoleItem[]; total: number; systemCount: number; customCount: number } {
    let roles = Array.from(db.roles.values());

    const isSuper = Boolean(filters?.isSuperAdmin);

    if (!isSuper && filters?.scopeOrganizationId) {
      // Non-superadmin: strictly global SYSTEM roles + own organization's CUSTOM roles
      roles = roles.filter((r) => r.organizationId === null || r.organizationId === filters.scopeOrganizationId);
    } else if (isSuper) {
      // Platform SuperAdmin: respect organization filter if specified
      if (filters?.organizationId && filters.organizationId !== 'All') {
        roles =
          filters.organizationId === 'GLOBAL'
            ? roles.filter((r) => r.organizationId === null)
            : roles.filter((r) => r.organizationId === filters.organizationId);
      }
    }

    if (filters?.roleType && filters.roleType !== 'All') {
      roles = roles.filter((r) => r.roleType === filters.roleType);
    }

    let items = roles.map((r) => this.mapRoleToItem(r, filters?.isSuperAdmin));
    if (filters?.search) {
      const q = filters.search.toLowerCase();
      items = items.filter(
        (i) =>
          i.code.toLowerCase().includes(q) ||
          i.name.toLowerCase().includes(q) ||
          (i.description || '').toLowerCase().includes(q) ||
          i.organizationName.toLowerCase().includes(q)
      );
    }

    items.sort((a, b) => (a.roleType === b.roleType ? a.name.localeCompare(b.name) : a.roleType === 'SYSTEM' ? -1 : 1));

    return {
      items,
      total: items.length,
      systemCount: items.filter((i) => i.roleType === 'SYSTEM').length,
      customCount: items.filter((i) => i.roleType === 'CUSTOM').length,
    };
  }

  private assertMutable(role: Role, isSuperAdmin = false): void {
    if (role.roleType === 'SYSTEM' && !isSuperAdmin) {
      throw new Error('System Global roles can only be edited by Super Admin');
    }
    if (!role.isMutable && !isSuperAdmin) {
      throw new Error('This role is locked (immutable) to prevent administrative lockout');
    }
  }

  public updateRole(
    id: string,
    data: UpdateRoleInput,
    isSuperAdmin = false,
    actorOrgId?: string
  ): Role | undefined {
    const role = db.roles.get(id);
    if (!role) return undefined;

    if (!isSuperAdmin) {
      if (role.roleType === 'SYSTEM' || role.organizationId === null) {
        throw Object.assign(new Error('System Global roles can only be edited by Super Admin'), {
          statusCode: 403,
          code: 'SYSTEM_ROLE_MODIFICATION_FORBIDDEN',
        });
      }
      if (actorOrgId && role.organizationId !== actorOrgId) {
        throw Object.assign(new Error('Access denied: You can only modify roles of your own organization'), {
          statusCode: 403,
          code: 'ORGANIZATION_ACCESS_DENIED',
        });
      }
    }

    this.assertMutable(role, isSuperAdmin);

    if (data.name !== undefined) role.name = data.name.trim();
    if (data.description !== undefined) role.description = data.description.trim() || undefined;
    if (data.isActive !== undefined) role.isActive = data.isActive;
    if (data.isDefault !== undefined) {
      role.isDefault = data.isDefault;
      if (role.isDefault) this.clearDefaultFlag(role.organizationId, role.id);
    }
    role.updatedAt = new Date();
    return role;
  }

  public deleteRole(id: string, isSuperAdmin = false, actorOrgId?: string): boolean {
    const role = db.roles.get(id);
    if (!role) return false;

    if (!isSuperAdmin) {
      if (role.roleType === 'SYSTEM' || role.organizationId === null) {
        throw Object.assign(new Error('System Global roles can only be deleted by Super Admin'), {
          statusCode: 403,
          code: 'SYSTEM_ROLE_MODIFICATION_FORBIDDEN',
        });
      }
      if (actorOrgId && role.organizationId !== actorOrgId) {
        throw Object.assign(new Error('Access denied: You can only delete roles of your own organization'), {
          statusCode: 403,
          code: 'ORGANIZATION_ACCESS_DENIED',
        });
      }
    }

    this.assertMutable(role, isSuperAdmin);

    const inUse = db.getUserRoles().some((ur) => ur.roleId === id);
    if (inUse) {
      throw new Error('This role is assigned to users. Remove those assignments before deleting it');
    }
    for (const [key, rp] of db.rolePermissions.entries()) {
      if (rp.roleId === id) db.rolePermissions.delete(key);
    }
    return db.roles.delete(id);
  }

  public assignRolePermissions(
    roleId: string,
    actionIds: string[],
    actor?: { isSuperAdmin?: boolean; tenantId?: string; organizationId?: string }
  ): RolePermission[] {
    const role = db.roles.get(roleId);
    if (!role) {
      throw Object.assign(new Error(`Role with ID '${roleId}' not found`), {
        statusCode: 404,
        code: 'ROLE_NOT_FOUND',
      });
    }

    const isSuper = Boolean(actor?.isSuperAdmin);
    const actorOrgId = actor?.organizationId || actor?.tenantId;

    if (!isSuper) {
      if (role.roleType === 'SYSTEM' || role.organizationId === null) {
        throw Object.assign(new Error('Global SYSTEM roles can only be edited by Super Admin'), {
          statusCode: 403,
          code: 'SYSTEM_ROLE_MODIFICATION_FORBIDDEN',
        });
      }
      if (actorOrgId && role.organizationId !== actorOrgId) {
        throw Object.assign(new Error('Access denied: You can only modify permissions of roles in your own organization'), {
          statusCode: 403,
          code: 'ORGANIZATION_ACCESS_DENIED',
        });
      }
    }

    this.assertMutable(role, isSuper);

    // Validate that every actionId exists and is valid
    const targetOrgId = role.organizationId || actorOrgId;
    for (const actionId of actionIds) {
      const action = db.moduleActions.get(actionId);
      if (!action) {
        throw Object.assign(new Error(`Invalid permission: Module action '${actionId}' does not exist`), {
          statusCode: 400,
          code: 'INVALID_PERMISSION_ASSIGNMENT',
        });
      }

      // Tier 1 constraint: module must be enabled for the organization if not Super Admin
      if (!isSuper && targetOrgId && !db.isModuleActiveForTenant(targetOrgId, action.moduleId)) {
        const mod = db.modules.get(action.moduleId);
        throw Object.assign(
          new Error(`Cannot grant permission '${action.action}' for module '${mod?.name || action.moduleId}': module is not allocated to organization`),
          {
            statusCode: 403,
            code: 'MODULE_NOT_ALLOCATED',
          }
        );
      }
    }

    // Clear existing
    for (const [key, rp] of db.rolePermissions.entries()) {
      if (rp.roleId === roleId) {
        db.rolePermissions.delete(key);
      }
    }

    const assigned: RolePermission[] = [];
    for (const actionId of actionIds) {
      const rp: RolePermission = {
        roleId,
        actionId,
        createdAt: new Date(),
      };
      db.rolePermissions.set(`${roleId}:${actionId}`, rp);
      assigned.push(rp);
    }
    return assigned;
  }

  public getRolePermissions(
    roleId: string,
    actor?: { isSuperAdmin?: boolean; tenantId?: string; organizationId?: string }
  ): string[] {
    const role = this.getRoleById(roleId, actor);
    if (!role) {
      throw Object.assign(new Error(`Role with ID '${roleId}' not found`), {
        statusCode: 404,
        code: 'ROLE_NOT_FOUND',
      });
    }

    return Array.from(db.rolePermissions.values())
      .filter((rp) => rp.roleId === roleId)
      .map((rp) => rp.actionId);
  }

  // ----------------------------------------------------------------------------
  // USER ROLE CRUD METHODS (Page-Driven Architecture)
  // ----------------------------------------------------------------------------
  public mapUserRoleToItem(ur: any): any {
    const tenant = db.getTenantById(ur.tenantId);
    const profile = db.getProfileById(ur.userId);
    const role = db.getRoleById(ur.roleId);
    const membership = db.getOrganizationMember(ur.tenantId, ur.userId);

    return {
      id: ur.id,
      tenantId: ur.tenantId,
      tenantName: tenant?.name || 'Default Organization',
      tenantCode: tenant?.code || 'ORG',
      userId: ur.userId,
      userName: profile?.fullName || 'User',
      userEmail: profile?.email || 'user@example.com',
      userUsername: profile?.username || '',
      roleId: ur.roleId,
      roleName: role?.name || 'Administrator',
      roleCode: role?.code || 'ADMIN',
      roleDescription: role?.description,
      isOwner: Boolean(membership?.isOwner),
      isSuperAdmin: Boolean(profile?.isSuperAdmin),
      isActive: ur.isActive !== undefined ? ur.isActive : true,
      assignedAt: new Date(ur.createdAt || Date.now()).toLocaleDateString('en-US', {
        month: 'short',
        day: '2-digit',
        year: 'numeric',
      }),
      updatedAt: ur.updatedAt
        ? new Date(ur.updatedAt).toLocaleDateString('en-US', {
            month: 'short',
            day: '2-digit',
            year: 'numeric',
          })
        : undefined,
    };
  }

  public listUserRoles(
    filters?: {
      search?: string;
      tenantId?: string;
      roleId?: string;
      status?: string;
    },
    actor?: { isSuperAdmin?: boolean; tenantId?: string; userId?: string }
  ): { items: any[]; total: number; activeCount: number; rolesCount: number; tenantsCount: number } {
    let all = db.getUserRoles().map((ur) => this.mapUserRoleToItem(ur));

    const isSuper = Boolean(actor?.isSuperAdmin);
    if (actor && !isSuper && actor.tenantId) {
      all = all.filter((item) => item.tenantId === actor.tenantId);
    } else if (filters?.tenantId && filters.tenantId !== 'All') {
      all = all.filter((item) => item.tenantId === filters.tenantId);
    }

    if (filters) {
      if (filters.search) {
        const q = filters.search.toLowerCase();
        all = all.filter(
          (item) =>
            item.userName.toLowerCase().includes(q) ||
            item.userEmail.toLowerCase().includes(q) ||
            item.roleName.toLowerCase().includes(q) ||
            item.roleCode.toLowerCase().includes(q) ||
            item.tenantName.toLowerCase().includes(q) ||
            item.tenantCode.toLowerCase().includes(q)
        );
      }

      if (isSuper && filters.tenantId && filters.tenantId !== 'All') {
        all = all.filter((item) => item.tenantId === filters.tenantId);
      }

      if (filters.roleId && filters.roleId !== 'All') {
        all = all.filter((item) => item.roleId === filters.roleId);
      }

      if (filters.status && filters.status !== 'All') {
        const wantActive = filters.status === 'Active';
        all = all.filter((item) => item.isActive === wantActive);
      }
    }

    const uniqueRoles = new Set(all.map((item) => item.roleId));
    const uniqueTenants = new Set(all.map((item) => item.tenantId));

    return {
      items: all,
      total: all.length,
      activeCount: all.filter((item) => item.isActive).length,
      rolesCount: uniqueRoles.size,
      tenantsCount: uniqueTenants.size,
    };
  }

  /**
   * WP2-REV-05: Live PostgreSQL-backed user role listing so GET /api/user-roles reflects
   * committed database state after rpc_assign_organization_admin() promotions.
   * Falls back to in-memory listUserRoles() strictly in offline test mode.
   */
  public async listUserRolesResolved(
    filters?: {
      search?: string;
      tenantId?: string;
      roleId?: string;
      status?: string;
    },
    actor?: { isSuperAdmin?: boolean; tenantId?: string; userId?: string }
  ): Promise<{ items: any[]; total: number; activeCount: number; rolesCount: number; tenantsCount: number }> {
    const isSuper = Boolean(actor?.isSuperAdmin);
    const scopedTenantId = !isSuper && actor?.tenantId
      ? actor.tenantId
      : (filters?.tenantId && filters.tenantId !== 'All' ? filters.tenantId : undefined);

    try {
      const supabase = getSupabaseClient();
      let query = supabase
        .from('user_roles')
        .select('id, organization_id, user_id, role_id, assigned_at');

      if (scopedTenantId) {
        query = query.eq('organization_id', scopedTenantId);
      }

      const { data: rows, error } = await query;
      if (error || !Array.isArray(rows)) {
        if (ENV.NODE_ENV === 'production') {
          throw new Error('Failed to load user role assignments from database');
        }
        return this.listUserRoles(filters, actor);
      }

      const orgIds = Array.from(new Set(rows.map((r: any) => r.organization_id).filter(Boolean)));
      const userIds = Array.from(new Set(rows.map((r: any) => r.user_id).filter(Boolean)));
      const roleIds = Array.from(new Set(rows.map((r: any) => r.role_id).filter(Boolean)));

      const [orgsRes, profilesRes, rolesRes, membersRes] = await Promise.all([
        orgIds.length > 0
          ? supabase.from('organizations').select('id, name, code').in('id', orgIds)
          : Promise.resolve({ data: [] as any[], error: null }),
        userIds.length > 0
          ? supabase.from('profiles').select('id, full_name, email, username, is_super_admin, is_active').in('id', userIds)
          : Promise.resolve({ data: [] as any[], error: null }),
        roleIds.length > 0
          ? supabase.from('roles').select('id, code, name, description').in('id', roleIds)
          : Promise.resolve({ data: [] as any[], error: null }),
        orgIds.length > 0 && userIds.length > 0
          ? supabase
              .from('organization_members')
              .select('organization_id, user_id, is_owner, is_active')
              .in('organization_id', orgIds)
              .in('user_id', userIds)
          : Promise.resolve({ data: [] as any[], error: null }),
      ]);

      const orgMap = new Map<string, any>((orgsRes.data || []).map((o: any) => [o.id, o]));
      const profileMap = new Map<string, any>((profilesRes.data || []).map((p: any) => [p.id, p]));
      const roleMap = new Map<string, any>((rolesRes.data || []).map((r: any) => [r.id, r]));
      const memberMap = new Map<string, any>(
        (membersRes.data || []).map((m: any) => [`${m.organization_id}:${m.user_id}`, m])
      );

      let all = rows.map((ur: any) => {
        const org = orgMap.get(ur.organization_id);
        const profile = profileMap.get(ur.user_id);
        const role = roleMap.get(ur.role_id);
        const member = memberMap.get(`${ur.organization_id}:${ur.user_id}`);
        const isActive = member ? member.is_active !== false : profile?.is_active !== false;

        return {
          id: ur.id || `${ur.organization_id}:${ur.user_id}`,
          tenantId: ur.organization_id,
          tenantName: org?.name || 'Organization',
          tenantCode: org?.code || 'ORG',
          userId: ur.user_id,
          userName: profile?.full_name || 'User',
          userEmail: profile?.email || '',
          userUsername: profile?.username || '',
          roleId: ur.role_id,
          roleName: role?.name || 'Member',
          roleCode: role?.code || 'MEMBER',
          roleDescription: role?.description,
          isOwner: Boolean(member?.is_owner && member?.is_active !== false),
          isSuperAdmin: Boolean(profile?.is_super_admin),
          isActive,
          assignedAt: new Date(ur.assigned_at || Date.now()).toLocaleDateString('en-US', {
            month: 'short',
            day: '2-digit',
            year: 'numeric',
          }),
        };
      });

      if (filters) {
        if (filters.search) {
          const q = filters.search.toLowerCase();
          all = all.filter(
            (item) =>
              item.userName.toLowerCase().includes(q) ||
              item.userEmail.toLowerCase().includes(q) ||
              item.roleName.toLowerCase().includes(q) ||
              item.roleCode.toLowerCase().includes(q) ||
              item.tenantName.toLowerCase().includes(q) ||
              item.tenantCode.toLowerCase().includes(q)
          );
        }
        if (filters.roleId && filters.roleId !== 'All') {
          all = all.filter((item) => item.roleId === filters.roleId);
        }
        if (filters.status && filters.status !== 'All') {
          const wantActive = filters.status === 'Active';
          all = all.filter((item) => item.isActive === wantActive);
        }
      }

      const uniqueRoles = new Set(all.map((item) => item.roleId));
      const uniqueTenants = new Set(all.map((item) => item.tenantId));

      return {
        items: all,
        total: all.length,
        activeCount: all.filter((item) => item.isActive).length,
        rolesCount: uniqueRoles.size,
        tenantsCount: uniqueTenants.size,
      };
    } catch (err: any) {
      const isOfflineIsolation =
        ENV.NODE_ENV !== 'production' &&
        (typeof err?.message === 'string' && err.message.includes('Offline Test Isolation Error') ||
          process.env.NODE_ENV === 'test' ||
          process.env.VITEST === 'true');
      if (isOfflineIsolation) {
        return this.listUserRoles(filters, actor);
      }
      throw err;
    }
  }

  public getUserRoleById(
    id: string,
    actor?: { isSuperAdmin?: boolean; tenantId?: string; userId?: string }
  ): any | undefined {
    const ur = db.getUserRoleById(id);
    if (!ur) return undefined;
    const isSuper = Boolean(actor?.isSuperAdmin);
    if (actor && !isSuper && actor.tenantId && ur.tenantId !== actor.tenantId) {
      return undefined;
    }
    return this.mapUserRoleToItem(ur);
  }

  public createUserRole(
    data: {
      tenantId: string;
      userId: string;
      roleId: string;
      isActive?: boolean;
    },
    actor?: { isSuperAdmin?: boolean; tenantId?: string; userId?: string }
  ): any {
    const isSuper = Boolean(actor?.isSuperAdmin);
    if (actor && !isSuper && data.tenantId && data.tenantId !== actor.tenantId) {
      throw Object.assign(new Error('Organization administrators cannot assign roles outside their organization'), {
        statusCode: 403,
        code: 'ORGANIZATION_ACCESS_DENIED',
      });
    }
    const effectiveTenantId = actor && !isSuper && actor.tenantId ? actor.tenantId : data.tenantId;

    if (!effectiveTenantId) {
      throw Object.assign(new Error('Organization ID is required'), {
        statusCode: 400,
        code: 'ORGANIZATION_REQUIRED',
      });
    }

    const targetUser = db.getProfileById(data.userId);
    if (!targetUser) {
      throw Object.assign(new Error(`User with ID '${data.userId}' not found`), {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      });
    }

    const targetMembership = db.getOrganizationMember(effectiveTenantId, data.userId);
    if (!targetMembership || !targetMembership.isActive) {
      throw Object.assign(new Error('Target user does not belong to your organization'), {
        statusCode: 400,
        code: 'TARGET_USER_NOT_IN_ORGANIZATION',
      });
    }

    const targetRole = db.getRoleById(data.roleId);
    if (!targetRole) {
      throw Object.assign(new Error(`Role with ID '${data.roleId}' not found`), {
        statusCode: 404,
        code: 'ROLE_NOT_FOUND',
      });
    }
    assertRoleCanBeAssigned(targetRole, effectiveTenantId);

    if (actor && !isSuper) {
      if (actor.userId === data.userId) {
        throw Object.assign(new Error('Organization administrators cannot assign a role to themselves'), {
          statusCode: 400,
          code: 'SELF_ASSIGNMENT_FORBIDDEN',
        });
      }
    }

    // Check for duplicate assignment
    const existing = db.getUserRoles().find(
      (ur) => ur.tenantId === effectiveTenantId && ur.userId === data.userId && ur.roleId === data.roleId
    );
    if (existing) {
      throw Object.assign(new Error('User is already assigned to this role in this organization'), {
        statusCode: 409,
        code: 'DUPLICATE_ROLE_ASSIGNMENT',
      });
    }

    const created = db.assignUserRole({
      ...data,
      tenantId: effectiveTenantId,
    });
    return this.mapUserRoleToItem(created);
  }

  public updateUserRole(
    id: string,
    data: { tenantId?: string; userId?: string; roleId?: string; isActive?: boolean },
    actor?: { isSuperAdmin?: boolean; tenantId?: string; userId?: string }
  ): any | undefined {
    const existing = db.getUserRoleById(id);
    if (!existing) return undefined;

    const isSuper = Boolean(actor?.isSuperAdmin);
    if (actor && !isSuper && data.tenantId !== undefined && data.tenantId !== actor.tenantId) {
      throw new Error('Organization administrators cannot move assignments to another organization');
    }
    if (actor && !isSuper && actor.tenantId && existing.tenantId !== actor.tenantId) {
      throw new Error('Access denied: Cannot modify user role assignment of another organization');
    }

    const effectiveTenantId = actor && !isSuper && actor.tenantId
      ? actor.tenantId
      : (data.tenantId || existing.tenantId);

    const resultingUserId = data.userId || existing.userId;
    const resultingRoleId = data.roleId || existing.roleId;
    const assignmentScopeChanged = data.userId !== undefined || data.roleId !== undefined || data.tenantId !== undefined;

    if (assignmentScopeChanged) {
      const targetUser = db.getProfileById(resultingUserId);
      if (!targetUser) throw new Error(`User with ID '${resultingUserId}' not found`);
      const targetMembership = db.getOrganizationMember(effectiveTenantId, resultingUserId);
      if (!targetMembership || !targetMembership.isActive) {
        throw new Error('Target user does not belong to the selected organization');
      }

      const targetRole = db.getRoleById(resultingRoleId);
      if (!targetRole) throw new Error(`Role with ID '${resultingRoleId}' not found`);
      assertRoleCanBeAssigned(targetRole, effectiveTenantId);

      if (actor && !isSuper && resultingUserId === actor.userId) {
        throw new Error('Organization administrators cannot assign a role to themselves');
      }
    }

    const updated = db.updateUserRole(id, {
      ...data,
      tenantId: effectiveTenantId,
    });
    if (!updated) return undefined;
    return this.mapUserRoleToItem(updated);
  }

  public deleteUserRole(
    id: string,
    actor?: { isSuperAdmin?: boolean; tenantId?: string }
  ): boolean {
    const existing = db.getUserRoleById(id);
    if (!existing) return false;

    const isSuper = Boolean(actor?.isSuperAdmin);
    if (actor && !isSuper && actor.tenantId && existing.tenantId !== actor.tenantId) {
      throw Object.assign(new Error('Access denied: Cannot delete user role assignment of another organization'), {
        statusCode: 403,
        code: 'ORGANIZATION_ACCESS_DENIED',
      });
    }

    return db.deleteUserRole(id);
  }

  /**
   * Dedicated owner-only ORG_ADMIN promotion workflow (PO-DEC-05 Option A & PO-DEC-05b).
   * Invokes PostgreSQL public.rpc_assign_organization_admin() with zero direct user_roles writes.
   */
  public async promoteOrganizationAdmin(params: {
    organizationId: string;
    actorId: string;
    targetUserId: string;
    roleId?: string;
    clientIp?: string | null;
  }): Promise<PromoteOrganizationAdminResult> {
    const { organizationId, actorId, targetUserId, roleId, clientIp } = params;

    let supabase: ReturnType<typeof getSupabaseClient> | null = null;
    try {
      supabase = getSupabaseClient();
    } catch (err: any) {
      const isOfflineIsolation =
        ENV.NODE_ENV !== 'production' &&
        typeof err?.message === 'string' &&
        err.message.includes('Offline Test Isolation Error');
      if (isOfflineIsolation) {
        return db.promoteOrganizationAdmin({
          organizationId,
          actorId,
          targetUserId,
          roleId,
        });
      }
      throw Object.assign(new Error('Database service unavailable for organization admin promotion'), {
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
      });
    }

    // Resolve tenant-owned active ORG_ADMIN role ID when not explicitly provided
    let resolvedRoleId = roleId;
    if (!resolvedRoleId) {
      const { data: candidateRoles, error: roleLookupError } = await supabase
        .from('roles')
        .select('id, code, role_type, is_active')
        .eq('organization_id', organizationId)
        .eq('role_type', 'CUSTOM')
        .eq('is_active', true);

      if (roleLookupError) {
        throw Object.assign(new Error('Unable to resolve organization administrator role'), {
          statusCode: 500,
          code: 'ORG_ADMIN_ROLE_LOOKUP_FAILED',
        });
      }

      const orgAdminRole = (candidateRoles || []).find((r: any) => {
        const norm = normalizeRoleCode(String(r.code || ''));
        return norm === 'ORGADMIN' || norm === 'ORGANIZATIONADMIN';
      });

      if (!orgAdminRole?.id) {
        throw Object.assign(new Error('No active ORG_ADMIN role is configured for this organization'), {
          statusCode: 400,
          code: 'INVALID_ORG_ADMIN_ROLE',
        });
      }
      resolvedRoleId = orgAdminRole.id;
    }

    const { data, error } = await supabase.rpc('rpc_assign_organization_admin', {
      p_organization_id: organizationId,
      p_target_user_id: targetUserId,
      p_role_id: resolvedRoleId,
      p_actor_id: actorId,
      p_client_ip: clientIp || null,
    });

    if (error) {
      throw this.mapPromotionRpcError(error);
    }

    const payload = (data && typeof data === 'object' ? data : {}) as Record<string, any>;
    return {
      success: Boolean(payload.success ?? true),
      changed: Boolean(payload.changed ?? true),
      userId: String(payload.userId || targetUserId),
      roleId: String(payload.roleId || resolvedRoleId),
      organizationId,
    };
  }

  private mapPromotionRpcError(error: { code?: string; message?: string }): Error {
    const sqlState = String(error?.code || '').toUpperCase();
    const msg = String(error?.message || '').toLowerCase();

    if (sqlState === '42501') {
      if (msg.includes('themselves')) {
        return Object.assign(new Error('Users cannot promote themselves to Organization Admin'), {
          statusCode: 403,
          code: 'SELF_PROMOTION_FORBIDDEN',
        });
      }
      if (msg.includes('superadmin')) {
        return Object.assign(new Error('Platform SuperAdmin accounts cannot be promoted to Organization Admin'), {
          statusCode: 403,
          code: 'TARGET_SUPERADMIN_FORBIDDEN',
        });
      }
      if (msg.includes('owner cannot be promoted') || msg.includes('owner')) {
        return Object.assign(
          new Error('Only the verified organization owner may promote an eligible non-owner member'),
          {
            statusCode: 403,
            code: 'ORGANIZATION_OWNER_REQUIRED',
          }
        );
      }
      return Object.assign(new Error('Forbidden: You are not authorized to promote this member'), {
        statusCode: 403,
        code: 'PROMOTION_FORBIDDEN',
      });
    }

    if (sqlState === 'P0002') {
      return Object.assign(new Error('Target member was not found or is inactive in this organization'), {
        statusCode: 404,
        code: 'TARGET_MEMBER_NOT_FOUND',
      });
    }

    if (sqlState === '40001') {
      return Object.assign(
        new Error('A concurrent membership or role change occurred. Please refresh and try again.'),
        {
          statusCode: 409,
          code: 'CONCURRENT_MODIFICATION',
        }
      );
    }

    if (sqlState === '23514' || sqlState === '22023') {
      return Object.assign(new Error('Promotion request is not eligible under organization role policy'), {
        statusCode: 400,
        code: 'PROMOTION_INELIGIBLE',
      });
    }

    return Object.assign(new Error('Unable to complete Organization Admin promotion'), {
      statusCode: 500,
      code: 'PROMOTION_FAILED',
    });
  }
}

export const roleService = new RoleService();
export const userRoleService = roleService;

