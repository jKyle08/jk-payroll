// ==============================================================================
// JK-PAYROLL: DEPARTMENTS FEATURE SERVICE
// PostgreSQL-Backed CRUD, Explicit Persistence Selection, Active-Lineage
// Validation, Bounded Pagination/Aggregation, ADR-012 Lifecycle & WP3 Audit
// File: src/features/departments/department.service.ts
// ==============================================================================

import { randomUUID } from 'node:crypto';
import { db } from '../../server/db/repository.js';
import { getSupabaseClient } from '../../server/db/supabase.js';
import { auditLogsService } from '../audit-logs/audit-logs.service.js';
import {
  Department,
  DepartmentNode,
  DepartmentItem,
  CreateDepartmentInput,
  UpdateDepartmentInput,
  DepartmentFilterState,
} from './types.js';

export interface DepartmentActorContext {
  isSuperAdmin?: boolean;
  tenantId?: string;
  trustedActor?: any;
}

export type DepartmentPersistenceMode = 'auto' | 'postgres' | 'memory';

export class DepartmentServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = 'DEPARTMENT_ERROR') {
    super(message);
    this.name = 'DepartmentServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const PG_PAGE_SIZE = 1000;

function isTestEnvironment(): boolean {
  return Boolean(
    process.env.NODE_ENV === 'test' ||
      process.env.VITEST === 'true' ||
      process.env.VITEST_WORKER_ID
  );
}

function mapPgRowToDepartment(row: Record<string, any>): Department {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    tenantId: String(row.organization_id),
    parentDepartmentId: row.parent_department_id ? String(row.parent_department_id) : null,
    code: String(row.code),
    name: String(row.name),
    description: row.description ?? undefined,
    headUserId: row.head_user_id ? String(row.head_user_id) : null,
    depth: typeof row.depth === 'number' ? row.depth : 0,
    treePath: row.tree_path ?? String(row.code || '').toLowerCase(),
    isActive: row.is_active !== false,
    deactivatedAt: row.deactivated_at ? new Date(row.deactivated_at).toISOString() : null,
    deactivatedBy: row.deactivated_by ? String(row.deactivated_by) : null,
    deactivationReason: row.deactivation_reason ?? null,
    createdAt: row.created_at ? new Date(row.created_at) : new Date(),
    updatedAt: row.updated_at ? new Date(row.updated_at) : new Date(),
  };
}

function computeDepthLabel(depth: number): string {
  return depth === 0 ? 'Head Department' : depth === 1 ? 'Sub-Department' : 'Unit';
}

export class DepartmentService {
  /**
   * F-02: Explicit persistence selection (replaces heuristic hasQueryBuilder probe).
   * - In production: ALWAYS 'postgres' (never falls back to in-memory).
   * - In 'auto' during offline unit tests: 'memory' unless RUN_HOSTED_SUPABASE_TESTS === 'true'.
   * - Tests verifying live PostgreSQL reads/errors explicitly call setPersistenceMode('postgres').
   */
  private persistenceMode: DepartmentPersistenceMode = 'auto';

  public setPersistenceMode(mode: DepartmentPersistenceMode): void {
    if (process.env.NODE_ENV === 'production' && mode === 'memory') {
      throw new DepartmentServiceError(
        'In-memory persistence mode is prohibited in production',
        500,
        'MEMORY_MODE_FORBIDDEN_IN_PRODUCTION'
      );
    }
    this.persistenceMode = mode;
  }

  public getEffectivePersistenceMode(): 'postgres' | 'memory' {
    if (process.env.NODE_ENV === 'production') {
      return 'postgres';
    }
    if (this.persistenceMode === 'postgres') return 'postgres';
    if (this.persistenceMode === 'memory') return 'memory';
    if (isTestEnvironment() && process.env.RUN_HOSTED_SUPABASE_TESTS !== 'true') {
      return 'memory';
    }
    return 'postgres';
  }

  private requirePostgresClient(): ReturnType<typeof getSupabaseClient> {
    try {
      return getSupabaseClient();
    } catch (err: any) {
      throw new DepartmentServiceError(
        err?.message || 'Department database client unavailable',
        503,
        'DATABASE_UNAVAILABLE'
      );
    }
  }

  /**
   * F-11: Validate that an atomic_pg RPC returned a valid persisted department row.
   * Never silently fall through to in-memory success when mode === 'atomic_pg'.
   */
  private assertPersistedDepartmentRow(
    departmentRow: Record<string, any> | undefined,
    operation: string
  ): Department {
    if (
      !departmentRow ||
      typeof departmentRow !== 'object' ||
      typeof departmentRow.id !== 'string' ||
      departmentRow.id.trim().length === 0 ||
      typeof departmentRow.organization_id !== 'string'
    ) {
      throw new DepartmentServiceError(
        `Department ${operation} RPC did not return a valid persisted department record`,
        500,
        'PERSISTENCE_CONFIRMATION_MISSING'
      );
    }
    return mapPgRowToDepartment(departmentRow);
  }

  /**
   * Fail-closed tenant scope resolution for department reads & mutations.
   */
  private resolveScopedOrganizationId(
    actor?: DepartmentActorContext,
    requestedOrgId?: string | 'All'
  ): string | undefined {
    const normalizedRequested =
      requestedOrgId && requestedOrgId !== 'All' ? String(requestedOrgId).trim() : undefined;

    if (!actor) {
      return normalizedRequested;
    }

    if (actor.isSuperAdmin) {
      return normalizedRequested;
    }

    const actorTenantId = actor.tenantId ? String(actor.tenantId).trim() : '';
    if (!actorTenantId) {
      throw new DepartmentServiceError(
        'Access denied: organization context is required',
        403,
        'MISSING_TENANT_CONTEXT'
      );
    }

    if (normalizedRequested && normalizedRequested !== actorTenantId) {
      throw new DepartmentServiceError(
        'Access denied: cannot access departments belonging to another organization',
        403,
        'CROSS_TENANT_FORBIDDEN'
      );
    }

    return actorTenantId;
  }

  /**
   * F-08: Paginated PostgREST read with deterministic ordering (tree_path ASC, id ASC)
   * so default PostgREST max_rows (1000) can NEVER silently truncate results.
   */
  private async fetchRawDepartments(organizationId?: string): Promise<Department[]> {
    if (this.getEffectivePersistenceMode() === 'postgres') {
      const supabase = this.requirePostgresClient();
      const collected: Department[] = [];
      let offset = 0;

      while (true) {
        let query = supabase
          .from('departments')
          .select('*')
          .order('tree_path', { ascending: true })
          .order('id', { ascending: true })
          .range(offset, offset + PG_PAGE_SIZE - 1);

        if (organizationId) {
          query = query.eq('organization_id', organizationId);
        }

        const { data, error } = await query;
        if (error) {
          throw new DepartmentServiceError(
            error.message || 'Failed to read departments from PostgreSQL',
            500,
            'DEPARTMENT_READ_FAILED'
          );
        }

        const batch = Array.isArray(data) ? data : [];
        for (const row of batch) {
          collected.push(mapPgRowToDepartment(row));
        }

        if (batch.length < PG_PAGE_SIZE) {
          break;
        }
        offset += PG_PAGE_SIZE;
      }

      return collected;
    }

    let all = Array.from(db.departments.values());
    if (organizationId) {
      all = all.filter((d) => (d.organizationId || d.tenantId) === organizationId);
    }
    return all;
  }

  private async fetchRawDepartmentById(id: string): Promise<Department | undefined> {
    if (this.getEffectivePersistenceMode() === 'postgres') {
      const supabase = this.requirePostgresClient();
      const { data, error } = await supabase
        .from('departments')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) {
        throw new DepartmentServiceError(
          error.message || 'Failed to read department from PostgreSQL',
          500,
          'DEPARTMENT_READ_FAILED'
        );
      }
      return data ? mapPgRowToDepartment(data) : undefined;
    }

    return db.getDepartmentById(id);
  }

  /**
   * F-08: SQL GROUP BY aggregation via public.rpc_get_department_member_counts()
   * when in PostgreSQL mode — avoids loading all membership rows into memory
   * and avoids PostgREST row-cap undercounting.
   */
  private async fetchActiveMemberCounts(organizationId?: string): Promise<Map<string, number>> {
    const counts = new Map<string, number>();

    if (this.getEffectivePersistenceMode() === 'postgres') {
      const supabase = this.requirePostgresClient();
      const { data, error } = await supabase.rpc('rpc_get_department_member_counts', {
        p_organization_id: organizationId ?? null,
      });

      if (error) {
        throw new DepartmentServiceError(
          error.message || 'Failed to read department member counts from PostgreSQL',
          500,
          'DEPARTMENT_MEMBER_COUNT_FAILED'
        );
      }

      for (const row of Array.isArray(data) ? data : []) {
        const deptId = row.department_id ? String(row.department_id) : null;
        if (deptId) {
          counts.set(deptId, Number(row.member_count) || 0);
        }
      }
      return counts;
    }

    for (const member of db.organizationMembers.values()) {
      if (!member.isActive || !member.departmentId) continue;
      if (organizationId && member.organizationId !== organizationId) continue;
      counts.set(member.departmentId, (counts.get(member.departmentId) || 0) + 1);
    }
    return counts;
  }

  private async fetchLookupMaps(
    depts: Department[]
  ): Promise<{
    orgMap: Map<string, { name: string; code: string }>;
    profileMap: Map<string, { fullName: string; email?: string }>;
  }> {
    const orgMap = new Map<string, { name: string; code: string }>();
    const profileMap = new Map<string, { fullName: string; email?: string }>();

    const orgIds = Array.from(new Set(depts.map((d) => d.organizationId || d.tenantId || '').filter(Boolean)));
    const headIds = Array.from(new Set(depts.map((d) => d.headUserId).filter(Boolean) as string[]));

    if (this.getEffectivePersistenceMode() === 'postgres') {
      const supabase = this.requirePostgresClient();
      if (orgIds.length > 0) {
        const { data: orgs } = await supabase
          .from('organizations')
          .select('id, name, code')
          .in('id', orgIds);
        for (const o of orgs || []) {
          orgMap.set(String(o.id), { name: String(o.name), code: String(o.code) });
        }
      }
      if (headIds.length > 0) {
        const { data: profiles } = await supabase
          .from('profiles')
          .select('id, full_name, email')
          .in('id', headIds);
        for (const p of profiles || []) {
          profileMap.set(String(p.id), {
            fullName: String(p.full_name || ''),
            email: p.email ? String(p.email) : undefined,
          });
        }
      }
      return { orgMap, profileMap };
    }

    for (const orgId of orgIds) {
      const org = db.getTenantById(orgId);
      if (org) orgMap.set(orgId, { name: org.name, code: org.code });
    }
    for (const headId of headIds) {
      const profile = db.profiles.get(headId);
      if (profile) profileMap.set(headId, { fullName: profile.fullName, email: profile.email });
    }
    return { orgMap, profileMap };
  }

  /**
   * Walks the actual parentDepartmentId ancestor chain starting at startId.
   * Cycle-safe (visited Set), zero string-prefix matching, zero depth truncation.
   */
  private walkAncestors(
    allById: Map<string, Department>,
    startId: string | null | undefined
  ): Department[] {
    const ancestors: Department[] = [];
    const visited = new Set<string>();
    let currentId = startId || null;

    while (currentId) {
      if (visited.has(currentId)) break;
      visited.add(currentId);
      const node = allById.get(currentId);
      if (!node) break;
      ancestors.push(node);
      currentId = node.parentDepartmentId;
    }

    return ancestors;
  }

  /**
   * F-05: Returns true ONLY when deptId exists in allById, is active,
   * and every ancestor up to a root (parentDepartmentId === null) is active.
   */
  public isDepartmentLineageActive(
    allById: Map<string, Department>,
    deptId: string
  ): boolean {
    const visited = new Set<string>();
    let currentId: string | null = deptId;
    while (currentId) {
      if (visited.has(currentId)) return false;
      visited.add(currentId);
      const node = allById.get(currentId);
      if (!node || !node.isActive) return false;
      currentId = node.parentDepartmentId;
    }
    return visited.size > 0;
  }

  public enrichDepartment(
    dept: Department,
    context?: {
      allById?: Map<string, Department>;
      childrenCountMap?: Map<string, number>;
      memberCountMap?: Map<string, number>;
      orgMap?: Map<string, { name: string; code: string }>;
      profileMap?: Map<string, { fullName: string; email?: string }>;
    }
  ): DepartmentItem {
    const orgId = dept.organizationId || dept.tenantId || '';
    const org = context?.orgMap?.get(orgId) ?? db.getTenantById(orgId);
    const parent = dept.parentDepartmentId
      ? (context?.allById?.get(dept.parentDepartmentId) ?? db.getDepartmentById(dept.parentDepartmentId))
      : null;
    const headUser = dept.headUserId
      ? (context?.profileMap?.get(dept.headUserId) ?? db.profiles.get(dept.headUserId))
      : null;

    const childrenCount =
      context?.childrenCountMap !== undefined
        ? (context.childrenCountMap.get(dept.id) ?? 0)
        : Array.from(db.departments.values()).filter(
            (d) => (d.organizationId === orgId || d.tenantId === orgId) && d.parentDepartmentId === dept.id
          ).length;

    const memberCount =
      context?.memberCountMap !== undefined
        ? (context.memberCountMap.get(dept.id) ?? 0)
        : Array.from(db.organizationMembers.values()).filter(
            (m) => m.organizationId === orgId && m.isActive && m.departmentId === dept.id
          ).length;

    const hasInactiveAncestor =
      dept.parentDepartmentId && context?.allById
        ? !this.isDepartmentLineageActive(context.allById, dept.parentDepartmentId)
        : false;

    const depth = dept.depth ?? (dept.parentDepartmentId ? 1 : 0);

    return {
      id: dept.id,
      organizationId: orgId,
      organizationName: org?.name || 'Unknown Organization',
      organizationCode: org?.code || 'N/A',
      parentDepartmentId: dept.parentDepartmentId,
      parentDepartmentName: parent?.name,
      parentDepartmentCode: parent?.code,
      code: dept.code,
      name: dept.name,
      description: dept.description,
      headUserId: dept.headUserId,
      headUserName: headUser?.fullName,
      headUserEmail: headUser?.email,
      depth,
      depthLabel: computeDepthLabel(depth),
      treePath: dept.treePath || dept.code.toLowerCase(),
      isActive: dept.isActive,
      hasInactiveAncestor,
      childrenCount,
      memberCount,
      deactivatedAt: dept.deactivatedAt ?? null,
      deactivatedBy: dept.deactivatedBy ?? null,
      deactivationReason: dept.deactivationReason ?? null,
      createdAt: dept.createdAt ? new Date(dept.createdAt).toISOString() : new Date().toISOString(),
      updatedAt: dept.updatedAt ? new Date(dept.updatedAt).toISOString() : new Date().toISOString(),
    };
  }

  public async listDepartments(
    filters?: DepartmentFilterState,
    actor?: DepartmentActorContext
  ): Promise<{
    items: DepartmentItem[];
    total: number;
    activeCount: number;
    rootCount: number;
    subCount: number;
  }> {
    const scopedOrgId = this.resolveScopedOrganizationId(actor, filters?.organizationId);
    const allOrgDepts = await this.fetchRawDepartments(scopedOrgId);

    const allById = new Map<string, Department>();
    const childrenCountMap = new Map<string, number>();
    for (const d of allOrgDepts) {
      allById.set(d.id, d);
      if (d.parentDepartmentId) {
        childrenCountMap.set(d.parentDepartmentId, (childrenCountMap.get(d.parentDepartmentId) || 0) + 1);
      }
    }

    const [{ orgMap, profileMap }, memberCountMap] = await Promise.all([
      this.fetchLookupMaps(allOrgDepts),
      this.fetchActiveMemberCounts(scopedOrgId),
    ]);

    const enrichCtx = { allById, childrenCountMap, memberCountMap, orgMap, profileMap };
    let filtered = allOrgDepts;

    // F-05: status='Active' returns ONLY departments with complete active ancestor lineage
    if (filters?.status === 'Active') {
      filtered = filtered.filter((d) => this.isDepartmentLineageActive(allById, d.id));
    } else if (filters?.status === 'Inactive') {
      filtered = filtered.filter((d) => !d.isActive);
    }

    if (filters?.depth !== undefined && filters.depth !== 'All') {
      const targetDepth = Number(filters.depth);
      filtered = filtered.filter((d) => (d.depth ?? 0) === targetDepth);
    }

    let items = filtered.map((d) => this.enrichDepartment(d, enrichCtx));

    if (filters?.search && filters.search.trim().length > 0) {
      const q = filters.search.toLowerCase().trim();
      items = items.filter(
        (enriched) =>
          enriched.name.toLowerCase().includes(q) ||
          enriched.code.toLowerCase().includes(q) ||
          (enriched.description && enriched.description.toLowerCase().includes(q)) ||
          (enriched.treePath && enriched.treePath.toLowerCase().includes(q)) ||
          (enriched.organizationName && enriched.organizationName.toLowerCase().includes(q)) ||
          (enriched.headUserName && enriched.headUserName.toLowerCase().includes(q))
      );
    }

    const total = items.length;
    const activeCount = items.filter((i) => i.isActive && !i.hasInactiveAncestor).length;
    const rootCount = items.filter((i) => i.depth === 0).length;
    const subCount = items.filter((i) => i.depth > 0).length;

    return { items, total, activeCount, rootCount, subCount };
  }

  public async getDepartmentById(
    id: string,
    actor?: DepartmentActorContext
  ): Promise<DepartmentItem | undefined> {
    const scopedOrgId = this.resolveScopedOrganizationId(actor);
    const dept = await this.fetchRawDepartmentById(id);
    if (!dept) return undefined;

    const deptOrgId = dept.organizationId || dept.tenantId;
    if (scopedOrgId && deptOrgId !== scopedOrgId) {
      return undefined;
    }

    const orgDepts = await this.fetchRawDepartments(deptOrgId);
    const allById = new Map<string, Department>();
    const childrenCountMap = new Map<string, number>();
    for (const d of orgDepts) {
      allById.set(d.id, d);
      if (d.parentDepartmentId) {
        childrenCountMap.set(d.parentDepartmentId, (childrenCountMap.get(d.parentDepartmentId) || 0) + 1);
      }
    }

    const [{ orgMap, profileMap }, memberCountMap] = await Promise.all([
      this.fetchLookupMaps([dept]),
      this.fetchActiveMemberCounts(deptOrgId),
    ]);

    return this.enrichDepartment(dept, { allById, childrenCountMap, memberCountMap, orgMap, profileMap });
  }

  public async createDepartment(
    data: CreateDepartmentInput,
    actor?: DepartmentActorContext
  ): Promise<Department> {
    const requestedOrgId = data.organizationId || data.tenantId;
    const scopedOrgId = this.resolveScopedOrganizationId(actor, requestedOrgId);
    const orgId = scopedOrgId || requestedOrgId || actor?.tenantId;

    if (!orgId) {
      throw new DepartmentServiceError('Organization ID is required', 400, 'ORGANIZATION_ID_REQUIRED');
    }

    const normalizedCode = data.code.trim().toUpperCase();
    const orgDepts = await this.fetchRawDepartments(orgId);
    const byId = new Map(orgDepts.map((d) => [d.id, d]));

    if (orgDepts.some((d) => d.code.toUpperCase() === normalizedCode)) {
      throw new DepartmentServiceError(
        `Department code '${normalizedCode}' already exists in organization`,
        409,
        'DEPARTMENT_CODE_CONFLICT'
      );
    }

    // Validate parent department: exists, same org, AND full active ancestor lineage (F-05)
    let depth = 0;
    let treePath = normalizedCode.toLowerCase();
    if (data.parentDepartmentId) {
      const parent = byId.get(data.parentDepartmentId) ?? (await this.fetchRawDepartmentById(data.parentDepartmentId));
      if (!parent) {
        throw new DepartmentServiceError(
          `Parent department '${data.parentDepartmentId}' not found`,
          400,
          'INVALID_PARENT_DEPARTMENT'
        );
      }
      const parentOrgId = parent.organizationId || parent.tenantId;
      if (parentOrgId !== orgId) {
        throw new DepartmentServiceError(
          'Parent department must belong to the same organization',
          403,
          'CROSS_TENANT_PARENT_FORBIDDEN'
        );
      }
      if (!this.isDepartmentLineageActive(byId, data.parentDepartmentId)) {
        throw new DepartmentServiceError(
          'Parent department and its entire ancestor lineage must be active for new assignments',
          400,
          'INACTIVE_PARENT_DEPARTMENT'
        );
      }
      depth = (parent.depth ?? 0) + 1;
      treePath = `${parent.treePath || parent.code.toLowerCase()}/${normalizedCode.toLowerCase()}`;
    }

    if (data.headUserId && this.getEffectivePersistenceMode() === 'memory') {
      const headUser = db.getProfileById(data.headUserId);
      if (!headUser || headUser.tenantId !== orgId) {
        throw new DepartmentServiceError(
          `Head user ${data.headUserId} does not belong to organization ${orgId}`,
          403,
          'CROSS_TENANT_HEAD_USER'
        );
      }
    }

    const newId = randomUUID();
    const trustedActor = (actor as any)?.trustedActor ?? ((actor as any)?.actorType ? actor : undefined);

    const projectedNewValues = {
      id: newId,
      organizationId: orgId,
      parentDepartmentId: data.parentDepartmentId || null,
      code: normalizedCode,
      name: data.name.trim(),
      description: data.description?.trim() || null,
      headUserId: data.headUserId || null,
      depth,
      treePath,
      isActive: data.isActive !== undefined ? data.isActive : true,
    };

    const { mode, departmentRow } = await auditLogsService.executeAuditedDepartmentMutation({
      operation: 'CREATE_DEPT',
      organizationId: orgId,
      payload: {
        id: newId,
        parent_department_id: data.parentDepartmentId || null,
        code: normalizedCode,
        name: data.name.trim(),
        description: data.description?.trim() || null,
        head_user_id: data.headUserId || null,
        is_active: data.isActive !== undefined ? data.isActive : true,
      },
      audit: {
        organizationId: orgId,
        actor: trustedActor as any,
        module: 'DEPARTMENTS',
        entityType: 'departments',
        entityId: newId,
        action: 'CREATE',
        eventCode: 'APPLICATION_AUDIT_EVENT',
        oldValues: null,
        newValues: projectedNewValues,
      },
    });

    // F-11: Fail closed when PostgreSQL mode returns no persisted department row
    if (mode === 'atomic_pg') {
      if (this.getEffectivePersistenceMode() === 'postgres' || departmentRow !== undefined) {
        const persisted = this.assertPersistedDepartmentRow(departmentRow, 'CREATE_DEPT');
        db.departments.set(persisted.id, persisted);
        return persisted;
      }
      // Offline unit-test mode where a partial audit mock returned { data: [] } without departmentRow
      if (!isTestEnvironment()) {
        throw new DepartmentServiceError(
          'Department CREATE_DEPT RPC did not return a persisted department record',
          500,
          'PERSISTENCE_CONFIRMATION_MISSING'
        );
      }
    } else if (this.getEffectivePersistenceMode() === 'postgres') {
      throw new DepartmentServiceError(
        'PostgreSQL persistence required for CREATE_DEPT but RPC executed offline',
        500,
        'PERSISTENCE_CONFIRMATION_MISSING'
      );
    }

    const created = db.createDepartment({
      id: newId,
      organizationId: orgId,
      parentDepartmentId: data.parentDepartmentId,
      code: normalizedCode,
      name: data.name,
      description: data.description,
      headUserId: data.headUserId,
      isActive: data.isActive,
    });
    return created;
  }

  public async updateDepartment(
    id: string,
    data: UpdateDepartmentInput,
    actor?: DepartmentActorContext
  ): Promise<Department> {
    const scopedOrgId = this.resolveScopedOrganizationId(actor);
    const usePgReads = this.getEffectivePersistenceMode() === 'postgres';

    const existing = usePgReads
      ? await this.fetchRawDepartmentById(id)
      : db.getDepartmentById(id);
    if (!existing) {
      throw new DepartmentServiceError(`Department with ID '${id}' not found`, 404, 'DEPARTMENT_NOT_FOUND');
    }

    const existingOrgId = existing.organizationId || existing.tenantId || '';
    if (scopedOrgId && existingOrgId !== scopedOrgId) {
      throw new DepartmentServiceError(
        'Access denied: cannot update department of another organization',
        403,
        'CROSS_TENANT_FORBIDDEN'
      );
    }

    // DEPT-08: Organization ownership is strictly immutable
    if (data.organizationId !== undefined && data.organizationId !== existingOrgId) {
      throw new DepartmentServiceError(
        'Organization ownership of a department is immutable and cannot be changed',
        403,
        'ORGANIZATION_IMMUTABLE'
      );
    }

    // F-10: Reject lifecycle status mutation on ordinary PUT/PATCH to prevent
    // non-atomic two-transaction mixed updates. Dedicated /deactivate & /reactivate required.
    if (data.isActive !== undefined && data.isActive !== existing.isActive) {
      throw new DepartmentServiceError(
        'Department lifecycle status cannot be modified via ordinary update. Use POST /api/departments/:id/deactivate or POST /api/departments/:id/reactivate.',
        400,
        'LIFECYCLE_USE_DEDICATED_ENDPOINT'
      );
    }

    const orgDepts = usePgReads
      ? await this.fetchRawDepartments(existingOrgId)
      : Array.from(db.departments.values()).filter(
          (d) => (d.organizationId || d.tenantId) === existingOrgId
        );
    const byId = new Map(orgDepts.map((d) => [d.id, d]));

    const nextCode = data.code !== undefined ? data.code.trim().toUpperCase() : existing.code;
    if (data.code !== undefined && nextCode !== existing.code) {
      if (orgDepts.some((d) => d.id !== id && d.code.toUpperCase() === nextCode)) {
        throw new DepartmentServiceError(
          `Department code '${nextCode}' already exists in organization`,
          409,
          'DEPARTMENT_CODE_CONFLICT'
        );
      }
    }

    const parentChanged =
      data.parentDepartmentId !== undefined && data.parentDepartmentId !== existing.parentDepartmentId;

    if (data.parentDepartmentId !== undefined && data.parentDepartmentId !== null) {
      if (data.parentDepartmentId === id) {
        throw new DepartmentServiceError(
          'Cyclic hierarchy detected: a department cannot be its own parent',
          400,
          'SELF_PARENT_FORBIDDEN'
        );
      }

      const parent =
        byId.get(data.parentDepartmentId) ??
        (usePgReads
          ? await this.fetchRawDepartmentById(data.parentDepartmentId)
          : db.getDepartmentById(data.parentDepartmentId));

      if (!parent) {
        throw new DepartmentServiceError(
          `Parent department '${data.parentDepartmentId}' not found`,
          400,
          'INVALID_PARENT_DEPARTMENT'
        );
      }

      const parentOrgId = parent.organizationId || parent.tenantId;
      if (parentOrgId !== existingOrgId) {
        throw new DepartmentServiceError(
          'Parent department must belong to the same organization',
          403,
          'CROSS_TENANT_PARENT_FORBIDDEN'
        );
      }

      // F-05: Full active ancestor lineage required when reparenting
      if (parentChanged && !this.isDepartmentLineageActive(byId, data.parentDepartmentId)) {
        throw new DepartmentServiceError(
          'Parent department and its entire ancestor lineage must be active for new assignments',
          400,
          'INACTIVE_PARENT_DEPARTMENT'
        );
      }

      const ancestors = this.walkAncestors(byId, data.parentDepartmentId);
      if (ancestors.some((anc) => anc.id === id)) {
        throw new DepartmentServiceError(
          'Cyclic hierarchy detected: cannot move department under its own descendant',
          400,
          'CYCLIC_HIERARCHY'
        );
      }
    }

    if (data.headUserId && !usePgReads) {
      const headUser = db.getProfileById(data.headUserId);
      if (!headUser || headUser.tenantId !== existingOrgId) {
        throw new DepartmentServiceError(
          `Head user ${data.headUserId} does not belong to organization ${existingOrgId}`,
          403,
          'CROSS_TENANT_HEAD_USER'
        );
      }
    }

    const oldValues = { ...existing };
    const projectedNewValues = {
      ...existing,
      organizationId: existingOrgId,
      parentDepartmentId:
        data.parentDepartmentId !== undefined ? data.parentDepartmentId : existing.parentDepartmentId,
      code: nextCode,
      name: data.name !== undefined ? data.name.trim() : existing.name,
      description: data.description !== undefined ? data.description.trim() : existing.description,
      headUserId: data.headUserId !== undefined ? data.headUserId : existing.headUserId,
    };

    const trustedActor = (actor as any)?.trustedActor ?? ((actor as any)?.actorType ? actor : undefined);
    const rpcPayload: Record<string, any> = { id };
    if (data.parentDepartmentId !== undefined) rpcPayload.parent_department_id = data.parentDepartmentId;
    if (data.code !== undefined) rpcPayload.code = nextCode;
    if (data.name !== undefined) rpcPayload.name = data.name.trim();
    if (data.description !== undefined) rpcPayload.description = data.description;
    if (data.headUserId !== undefined) rpcPayload.head_user_id = data.headUserId;

    const { mode, departmentRow } = await auditLogsService.executeAuditedDepartmentMutation({
      operation: 'UPDATE_DEPT',
      organizationId: existingOrgId,
      payload: rpcPayload,
      audit: {
        organizationId: existingOrgId,
        actor: trustedActor as any,
        module: 'DEPARTMENTS',
        entityType: 'departments',
        entityId: id,
        action: 'UPDATE',
        eventCode: parentChanged ? 'DEPARTMENT_REPARENTED' : 'APPLICATION_AUDIT_EVENT',
        oldValues,
        newValues: projectedNewValues,
      },
    });

    if (mode === 'atomic_pg') {
      if (usePgReads || departmentRow !== undefined) {
        const persisted = this.assertPersistedDepartmentRow(departmentRow, 'UPDATE_DEPT');
        db.departments.set(persisted.id, persisted);
        return persisted;
      }
      if (!isTestEnvironment()) {
        throw new DepartmentServiceError(
          'Department UPDATE_DEPT RPC did not return a persisted department record',
          500,
          'PERSISTENCE_CONFIRMATION_MISSING'
        );
      }
    } else if (usePgReads) {
      throw new DepartmentServiceError(
        'PostgreSQL persistence required for UPDATE_DEPT but RPC executed offline',
        500,
        'PERSISTENCE_CONFIRMATION_MISSING'
      );
    }

    return db.updateDepartment(id, {
      organizationId: existingOrgId,
      parentDepartmentId: data.parentDepartmentId,
      code: data.code,
      name: data.name,
      description: data.description,
      headUserId: data.headUserId,
    });
  }

  public async deactivateDepartment(
    id: string,
    reason?: string,
    actor?: DepartmentActorContext
  ): Promise<Department> {
    const scopedOrgId = this.resolveScopedOrganizationId(actor);
    const usePgReads = this.getEffectivePersistenceMode() === 'postgres';
    const existing = await this.fetchRawDepartmentById(id);
    if (!existing) {
      throw new DepartmentServiceError(`Department with ID '${id}' not found`, 404, 'DEPARTMENT_NOT_FOUND');
    }

    const existingOrgId = existing.organizationId || existing.tenantId || '';
    if (scopedOrgId && existingOrgId !== scopedOrgId) {
      throw new DepartmentServiceError(
        'Access denied: cannot deactivate department of another organization',
        403,
        'CROSS_TENANT_FORBIDDEN'
      );
    }

    if (!existing.isActive) {
      throw new DepartmentServiceError(
        `Department '${existing.name}' is already inactive`,
        409,
        'DEPARTMENT_ALREADY_INACTIVE'
      );
    }

    const trimmedReason = reason?.trim() || null;
    const trustedActor = (actor as any)?.trustedActor ?? ((actor as any)?.actorType ? actor : undefined);

    const { mode, departmentRow } = await auditLogsService.executeAuditedDepartmentMutation({
      operation: 'DEACTIVATE_DEPT',
      organizationId: existingOrgId,
      payload: { id, reason: trimmedReason },
      audit: {
        organizationId: existingOrgId,
        actor: trustedActor as any,
        module: 'DEPARTMENTS',
        entityType: 'departments',
        entityId: id,
        action: 'UPDATE',
        eventCode: 'DEPARTMENT_DEACTIVATED',
        oldValues: { id: existing.id, code: existing.code, name: existing.name, isActive: true },
        newValues: {
          id: existing.id,
          code: existing.code,
          name: existing.name,
          isActive: false,
          deactivationReason: trimmedReason,
        },
      },
    });

    if (mode === 'atomic_pg') {
      if (usePgReads || departmentRow !== undefined) {
        const persisted = this.assertPersistedDepartmentRow(departmentRow, 'DEACTIVATE_DEPT');
        db.departments.set(persisted.id, persisted);
        return persisted;
      }
      if (!isTestEnvironment()) {
        throw new DepartmentServiceError(
          'Department DEACTIVATE_DEPT RPC did not return a persisted department record',
          500,
          'PERSISTENCE_CONFIRMATION_MISSING'
        );
      }
    } else if (usePgReads) {
      throw new DepartmentServiceError(
        'PostgreSQL persistence required for DEACTIVATE_DEPT but RPC executed offline',
        500,
        'PERSISTENCE_CONFIRMATION_MISSING'
      );
    }

    const updated = db.updateDepartment(id, { isActive: false });
    updated.deactivatedAt = new Date().toISOString();
    updated.deactivatedBy = trustedActor?.actorId ?? null;
    updated.deactivationReason = trimmedReason;
    db.departments.set(id, updated);
    return updated;
  }

  public async reactivateDepartment(
    id: string,
    actor?: DepartmentActorContext
  ): Promise<Department> {
    const scopedOrgId = this.resolveScopedOrganizationId(actor);
    const usePgReads = this.getEffectivePersistenceMode() === 'postgres';
    const existing = await this.fetchRawDepartmentById(id);
    if (!existing) {
      throw new DepartmentServiceError(`Department with ID '${id}' not found`, 404, 'DEPARTMENT_NOT_FOUND');
    }

    const existingOrgId = existing.organizationId || existing.tenantId || '';
    if (scopedOrgId && existingOrgId !== scopedOrgId) {
      throw new DepartmentServiceError(
        'Access denied: cannot reactivate department of another organization',
        403,
        'CROSS_TENANT_FORBIDDEN'
      );
    }

    if (existing.isActive) {
      throw new DepartmentServiceError(
        `Department '${existing.name}' is already active`,
        409,
        'DEPARTMENT_ALREADY_ACTIVE'
      );
    }

    // F-05 / ADR-012: Verify complete ancestor lineage is active
    if (existing.parentDepartmentId) {
      const orgDepts = await this.fetchRawDepartments(existingOrgId);
      const byId = new Map(orgDepts.map((d) => [d.id, d]));
      if (!this.isDepartmentLineageActive(byId, existing.parentDepartmentId)) {
        throw new DepartmentServiceError(
          'Cannot reactivate department under an inactive parent. Reactivate parent department first or reparent to an active parent.',
          400,
          'INACTIVE_PARENT_DEPARTMENT'
        );
      }
    }

    const trustedActor = (actor as any)?.trustedActor ?? ((actor as any)?.actorType ? actor : undefined);

    const { mode, departmentRow } = await auditLogsService.executeAuditedDepartmentMutation({
      operation: 'REACTIVATE_DEPT',
      organizationId: existingOrgId,
      payload: { id },
      audit: {
        organizationId: existingOrgId,
        actor: trustedActor as any,
        module: 'DEPARTMENTS',
        entityType: 'departments',
        entityId: id,
        action: 'UPDATE',
        eventCode: 'DEPARTMENT_REACTIVATED',
        oldValues: { id: existing.id, code: existing.code, name: existing.name, isActive: false },
        newValues: { id: existing.id, code: existing.code, name: existing.name, isActive: true },
      },
    });

    if (mode === 'atomic_pg') {
      if (usePgReads || departmentRow !== undefined) {
        const persisted = this.assertPersistedDepartmentRow(departmentRow, 'REACTIVATE_DEPT');
        db.departments.set(persisted.id, persisted);
        return persisted;
      }
      if (!isTestEnvironment()) {
        throw new DepartmentServiceError(
          'Department REACTIVATE_DEPT RPC did not return a persisted department record',
          500,
          'PERSISTENCE_CONFIRMATION_MISSING'
        );
      }
    } else if (usePgReads) {
      throw new DepartmentServiceError(
        'PostgreSQL persistence required for REACTIVATE_DEPT but RPC executed offline',
        500,
        'PERSISTENCE_CONFIRMATION_MISSING'
      );
    }

    const updated = db.updateDepartment(id, { isActive: true });
    updated.deactivatedAt = null;
    updated.deactivatedBy = null;
    updated.deactivationReason = null;
    db.departments.set(id, updated);
    return updated;
  }

  public async deleteDepartment(
    id: string,
    actor?: DepartmentActorContext
  ): Promise<never> {
    const scopedOrgId = this.resolveScopedOrganizationId(actor);
    const existing = await this.fetchRawDepartmentById(id);
    if (existing) {
      const existingOrgId = existing.organizationId || existing.tenantId || '';
      if (scopedOrgId && existingOrgId !== scopedOrgId) {
        throw new DepartmentServiceError(
          'Access denied: cannot access department of another organization',
          403,
          'CROSS_TENANT_FORBIDDEN'
        );
      }
    }

    throw new DepartmentServiceError(
      'Physical deletion of departments is prohibited under ADR-012. Use department deactivation instead.',
      405,
      'DEPARTMENT_PHYSICAL_DELETE_PROHIBITED'
    );
  }

  public async getDepartmentsByTenant(tenantId: string): Promise<Department[]> {
    const all = await this.fetchRawDepartments(tenantId);
    const byId = new Map(all.map((d) => [d.id, d]));
    return all.filter((d) => this.isDepartmentLineageActive(byId, d.id));
  }

  public async getDepartmentsByOrganization(organizationId: string): Promise<Department[]> {
    return this.getDepartmentsByTenant(organizationId);
  }

  public async getDepartmentTree(organizationId: string, includeInactive = false): Promise<DepartmentNode[]> {
    const allDepts = await this.fetchRawDepartments(organizationId);
    const byId = new Map(allDepts.map((d) => [d.id, d]));
    const filtered = includeInactive
      ? allDepts
      : allDepts.filter((d) => this.isDepartmentLineageActive(byId, d.id));
    const map = new Map<string, DepartmentNode>();

    for (const d of filtered) {
      map.set(d.id, { ...d, children: [] });
    }

    const roots: DepartmentNode[] = [];
    for (const d of filtered) {
      const node = map.get(d.id)!;
      if (d.parentDepartmentId && map.has(d.parentDepartmentId)) {
        map.get(d.parentDepartmentId)!.children.push(node);
      } else {
        roots.push(node);
      }
    }

    return roots;
  }

  public async getDepartmentSubTree(organizationId: string, departmentId: string): Promise<Department[]> {
    const allDepts = await this.fetchRawDepartments(organizationId);
    const root = allDepts.find((d) => d.id === departmentId);
    if (!root) return [];

    const result: Department[] = [root];
    const queue: string[] = [departmentId];
    const visited = new Set<string>([departmentId]);

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      for (const child of allDepts) {
        if (child.parentDepartmentId === currentId && !visited.has(child.id)) {
          visited.add(child.id);
          result.push(child);
          queue.push(child.id);
        }
      }
    }

    return result;
  }

  public async getDepartmentAncestors(organizationId: string, departmentId: string): Promise<Department[]> {
    const allDepts = await this.fetchRawDepartments(organizationId);
    const byId = new Map(allDepts.map((d) => [d.id, d]));
    return this.walkAncestors(byId, departmentId);
  }
}

export const departmentService = new DepartmentService();
