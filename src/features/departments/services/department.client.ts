// ==============================================================================
// JK-PAYROLL: DEPARTMENT HTTP CLIENT SERVICE
// File: src/features/departments/services/department.client.ts
// ==============================================================================

import {
  Department,
  DepartmentItem,
  DepartmentNode,
  DepartmentOrganizationOption,
  DepartmentLeadOption,
  CreateDepartmentInput,
  UpdateDepartmentInput,
} from '../types.js';
import { authFetch } from '../../../client/lib/auth-session.js';

export interface DepartmentListResponse {
  items: DepartmentItem[];
  total: number;
  activeCount: number;
  rootCount: number;
  subCount: number;
}

export async function fetchDepartments(params?: {
  search?: string;
  organizationId?: string;
  tenantId?: string;
  status?: string;
  depth?: string | number;
  page?: number;
  limit?: number;
}): Promise<DepartmentListResponse> {
  const query = new URLSearchParams();
  if (params?.search) query.append('search', params.search);
  const org = params?.organizationId || params?.tenantId;
  if (org && org !== 'All') query.append('organizationId', org);
  if (params?.status && params.status !== 'All') query.append('status', params.status);
  if (params?.depth !== undefined && params.depth !== 'All') query.append('depth', String(params.depth));
  if (params?.page) query.append('page', String(params.page));
  if (params?.limit) query.append('limit', String(params.limit));

  const qs = query.toString();
  const res = await authFetch(qs ? `/api/departments?${qs}` : '/api/departments');

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${res.status}: Failed to fetch departments`);
  }

  const json = await res.json();
  return {
    items: json.data || [],
    total: json.meta?.total || 0,
    activeCount: json.meta?.activeCount || 0,
    rootCount: json.meta?.rootCount || 0,
    subCount: json.meta?.subCount || 0,
  };
}

/**
 * Fetches the complete unpaginated list of departments (optionally filtered)
 * for hierarchy tree construction, parent selection, and descendant checks.
 */
export async function fetchAllDepartments(params?: {
  search?: string;
  organizationId?: string;
  status?: string;
  depth?: string | number;
}): Promise<DepartmentListResponse> {
  return fetchDepartments({
    search: params?.search,
    organizationId: params?.organizationId,
    status: params?.status,
    depth: params?.depth,
  });
}

export async function fetchDepartmentById(id: string): Promise<DepartmentItem> {
  const res = await authFetch(`/api/departments/${id}`);

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${res.status}: Failed to fetch department`);
  }

  const json = await res.json();
  return json.data || json.department;
}

export async function createDepartment(data: CreateDepartmentInput): Promise<Department> {
  const res = await authFetch('/api/departments', {
    method: 'POST',
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${res.status}: Failed to create department`);
  }

  const json = await res.json();
  return json.data || json.department;
}

export async function updateDepartment(id: string, data: UpdateDepartmentInput): Promise<Department> {
  const res = await authFetch(`/api/departments/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${res.status}: Failed to update department`);
  }

  const json = await res.json();
  return json.data || json.department;
}

export async function deactivateDepartment(id: string, reason?: string): Promise<Department> {
  const res = await authFetch(`/api/departments/${id}/deactivate`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${res.status}: Failed to deactivate department`);
  }

  const json = await res.json();
  return json.data || json.department;
}

export async function reactivateDepartment(id: string): Promise<Department> {
  const res = await authFetch(`/api/departments/${id}/reactivate`, {
    method: 'POST',
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${res.status}: Failed to reactivate department`);
  }

  const json = await res.json();
  return json.data || json.department;
}

export async function fetchDepartmentTree(organizationId?: string): Promise<DepartmentNode[]> {
  const query = new URLSearchParams();
  if (organizationId) query.append('organizationId', organizationId);

  const qs = query.toString();
  const res = await authFetch(qs ? `/api/departments/tree?${qs}` : '/api/departments/tree');

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${res.status}: Failed to fetch department tree`);
  }

  const json = await res.json();
  return json.data || json.departmentTree || [];
}

/**
 * Fetches live authorized organizations via GET /api/organizations.
 */
export async function fetchDepartmentOrganizations(): Promise<DepartmentOrganizationOption[]> {
  const res = await authFetch('/api/organizations');
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${res.status}: Failed to fetch organizations`);
  }

  const json = await res.json();
  const list = Array.isArray(json) ? json : Array.isArray(json.data) ? json.data : [];
  return list.map((o: any) => ({
    id: String(o.id),
    name: String(o.name || 'Organization'),
    code: String(o.code || o.slug || 'ORG'),
  }));
}

/**
 * Fetches authorized users for department leadership selection via GET /api/users.
 * Scoped to the specified organizationId when provided.
 */
export async function fetchDepartmentLeadOptions(
  organizationId?: string
): Promise<DepartmentLeadOption[]> {
  const query = new URLSearchParams();
  if (organizationId && organizationId !== 'All') {
    query.append('organizationId', organizationId);
  }

  const qs = query.toString();
  const res = await authFetch(qs ? `/api/users?${qs}` : '/api/users');
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${res.status}: Failed to fetch organization users`);
  }

  const json = await res.json();
  const list = Array.isArray(json.data)
    ? json.data
    : Array.isArray(json.users)
      ? json.users
      : Array.isArray(json)
        ? json
        : [];

  return list
    .filter((u: any) => u && u.id && u.isActive !== false)
    .map((u: any) => ({
      id: String(u.id),
      fullName: String(u.fullName || u.full_name || u.email || 'User'),
      email: String(u.email || ''),
      departmentId: u.departmentId ?? u.department_id ?? null,
      isActive: u.isActive ?? u.is_active ?? true,
    }));
}

/**
 * Builds a hierarchical DepartmentNode[] tree from enriched DepartmentItem[] records.
 * Preserves organization, lead, status, and hierarchy metadata on every node.
 */
export function buildDepartmentTreeFromItems(items: DepartmentItem[]): DepartmentNode[] {
  const nodeMap = new Map<string, DepartmentNode>();

  for (const item of items) {
    nodeMap.set(item.id, {
      id: item.id,
      organizationId: item.organizationId,
      tenantId: item.organizationId,
      parentDepartmentId: item.parentDepartmentId,
      code: item.code,
      name: item.name,
      description: item.description,
      headUserId: item.headUserId,
      depth: item.depth,
      treePath: item.treePath,
      isActive: item.isActive,
      createdAt: new Date(item.createdAt),
      updatedAt: new Date(item.updatedAt),
      organizationName: item.organizationName,
      organizationCode: item.organizationCode,
      parentDepartmentName: item.parentDepartmentName,
      parentDepartmentCode: item.parentDepartmentCode,
      headUserName: item.headUserName,
      headUserEmail: item.headUserEmail,
      depthLabel: item.depthLabel,
      childrenCount: item.childrenCount,
      memberCount: item.memberCount,
      children: [],
    });
  }

  const roots: DepartmentNode[] = [];
  for (const item of items) {
    const node = nodeMap.get(item.id)!;
    if (item.parentDepartmentId && nodeMap.has(item.parentDepartmentId)) {
      nodeMap.get(item.parentDepartmentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortNodes = (list: DepartmentNode[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name));
    for (const n of list) {
      if (n.children.length > 0) sortNodes(n.children);
    }
  };
  sortNodes(roots);

  return roots;
}

/**
 * Collects all descendant department IDs of rootId (excluding rootId itself)
 * using BFS with cycle protection. Used to prevent circular parent assignments.
 */
export function getDescendantDepartmentIds(
  allDepartments: Pick<DepartmentItem, 'id' | 'parentDepartmentId'>[],
  rootId: string
): Set<string> {
  const descendants = new Set<string>();
  const childrenByParent = new Map<string, string[]>();

  for (const d of allDepartments) {
    if (d.parentDepartmentId) {
      const list = childrenByParent.get(d.parentDepartmentId) || [];
      list.push(d.id);
      childrenByParent.set(d.parentDepartmentId, list);
    }
  }

  const queue: string[] = [...(childrenByParent.get(rootId) || [])];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (descendants.has(current) || current === rootId) continue;
    descendants.add(current);
    const next = childrenByParent.get(current);
    if (next) queue.push(...next);
  }

  return descendants;
}

/**
 * F-05: Returns true ONLY when deptId and every ancestor up to root are active.
 * Cycle-safe via visited Set.
 */
export function hasActiveDepartmentLineage(
  allDepartments: Pick<DepartmentItem, 'id' | 'parentDepartmentId' | 'isActive'>[],
  deptId: string
): boolean {
  const byId = new Map(allDepartments.map((d) => [d.id, d]));
  const visited = new Set<string>();
  let currentId: string | null = deptId;
  while (currentId) {
    if (visited.has(currentId)) return false;
    visited.add(currentId);
    const node = byId.get(currentId);
    if (!node || node.isActive === false) return false;
    currentId = node.parentDepartmentId;
  }
  return visited.size > 0;
}
