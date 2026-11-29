// ==============================================================================
// PAYPULSE: DASHBOARD AGGREGATION SERVICE
// File: src/features/dashboard/dashboard.service.ts
//
// Read-only aggregations over the repository projection used by the existing
// organization / department / user endpoints. No salary or personal data is returned:
// only counts, statuses and names already visible to the caller's authorized sections.
// Authorization is enforced by dashboard.guards.ts BEFORE any function here runs; the
// organization-level functions additionally take an explicit, server-resolved scope and
// never accept an organization id from the client.
// ==============================================================================

import { db } from '../../server/db/repository.js';
import { organizationService } from '../organizations/organization.service.js';
import { auditLogsService } from '../audit-logs/audit-logs.service.js';
import { payrollService } from '../payroll/payroll.service.js';
import type { AuditLogEntry } from '../audit-logs/types.js';
import type { Department, Profile, Tenant } from '../../shared/types/index.js';
import {
  DASHBOARD_PERIOD_OPTIONS,
  DEFAULT_DASHBOARD_PERIOD,
  type AdminSummary,
  type ChartDatum,
  type DashboardActivityItem,
  type DashboardPeriod,
  type DashboardPeriodDays,
  type DepartmentOverview,
  type Paginated,
  type PayrollOverview,
  type PlatformAnalytics,
  type PlatformOrganizationRow,
  type PlatformSummary,
  type WorkforceOverview,
} from './types.js';

const DAY_MS = 86_400_000;
const SYNC_TTL_MS = 30_000;

/** Server-resolved organization scope. `departmentIds === null` means organization-wide. */
export interface OrganizationScope {
  organizationId: string;
  departmentIds: Set<string> | null;
  departmentName: string | null;
}

export function parsePeriod(raw: unknown): DashboardPeriod {
  const parsed = Number(raw);
  const days = (DASHBOARD_PERIOD_OPTIONS as readonly number[]).includes(parsed)
    ? (parsed as DashboardPeriodDays)
    : DEFAULT_DASHBOARD_PERIOD;
  const to = new Date();
  return { days, from: new Date(to.getTime() - days * DAY_MS).toISOString(), to: to.toISOString() };
}

export function parsePage(rawLimit: unknown, rawOffset: unknown, maxLimit = 50, defaultLimit = 10) {
  const limit = Math.min(Math.max(1, Math.floor(Number(rawLimit)) || defaultLimit), maxLimit);
  const offset = Math.max(0, Math.floor(Number(rawOffset)) || 0);
  return { limit, offset };
}

const toTime = (value: unknown): number => {
  const t = value instanceof Date ? value.getTime() : new Date(String(value ?? '')).getTime();
  return Number.isNaN(t) ? 0 : t;
};
const toIso = (value: unknown): string | null => {
  const t = toTime(value);
  return t ? new Date(t).toISOString() : null;
};
const statusOf = (t: Tenant): string => t.status || (t.isActive ? 'Active' : 'Suspended');
const inPeriod = (value: unknown, period: DashboardPeriod) => toTime(value) >= toTime(period.from);

/** Last six calendar months (oldest first) with counts of the supplied timestamps. */
function monthlyGrowth(timestamps: unknown[]): ChartDatum[] {
  const now = new Date();
  const buckets: { key: string; label: string; value: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    buckets.push({
      key: `${d.getUTCFullYear()}-${d.getUTCMonth()}`,
      label: d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }),
      value: 0,
    });
  }
  for (const ts of timestamps) {
    const t = toTime(ts);
    if (!t) continue;
    const d = new Date(t);
    const bucket = buckets.find((b) => b.key === `${d.getUTCFullYear()}-${d.getUTCMonth()}`);
    if (bucket) bucket.value++;
  }
  return buckets.map(({ label, value }) => ({ label, value }));
}

function topN(counts: Map<string, number>, n: number): ChartDatum[] {
  return Array.from(counts.entries())
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([label, value]) => ({ label, value }));
}

function humanize(entityType: string): string {
  return entityType.replace(/[_-]+/g, ' ').trim().toLowerCase() || 'record';
}

const ACTION_VERB: Record<string, string> = {
  CREATE: 'created',
  UPDATE: 'updated',
  DELETE: 'deleted',
  RESTORE: 'restored',
  LOGIN: 'signed in to',
  EXPORT: 'exported',
};

export class DashboardService {
  private syncedAt = 0;
  private syncInFlight: Promise<void> | null = null;

  /**
   * Pulls remote organizations into the repository projection (existing behaviour of the
   * organization list endpoint). Coalesced + short TTL so parallel dashboard sections trigger
   * at most one remote read.
   */
  private async ensureOrganizationsSynced(): Promise<void> {
    if (Date.now() - this.syncedAt < SYNC_TTL_MS) return;
    if (!this.syncInFlight) {
      this.syncInFlight = organizationService
        .listOrganizations({})
        .then(() => undefined)
        .catch(() => undefined)
        .finally(() => {
          this.syncedAt = Date.now();
          this.syncInFlight = null;
        });
    }
    await this.syncInFlight;
  }

  // ---------------------------------------------------------------------------
  // PLATFORM (Super Admin) — callers MUST have passed requireSuperAdmin
  // ---------------------------------------------------------------------------

  public async getPlatformSummary(period: DashboardPeriod): Promise<PlatformSummary> {
    await this.ensureOrganizationsSynced();
    const tenants = db.getAllTenants();
    const profiles = Array.from(db.profiles.values());
    const departments = Array.from(db.departments.values());
    const allocations = db.tenantModules.filter((tm) => tm.isActive && db.tenants.has(tm.tenantId));

    const statuses = tenants.map(statusOf);
    const active = statuses.filter((s) => s === 'Active').length;
    const onboarding = statuses.filter((s) => s === 'Onboarding').length;

    return {
      period,
      generatedAt: new Date().toISOString(),
      organizations: {
        total: tenants.length,
        active,
        onboarding,
        inactive: tenants.length - active - onboarding,
        createdInPeriod: tenants.filter((t) => inPeriod(t.createdAt, period)).length,
      },
      users: {
        total: profiles.length,
        active: profiles.filter((p) => p.isActive).length,
        inactive: profiles.filter((p) => !p.isActive).length,
        platformAdministrators: profiles.filter((p) => p.isSuperAdmin).length,
        createdInPeriod: profiles.filter((p) => inPeriod(p.createdAt, period)).length,
      },
      departments: {
        total: departments.length,
        active: departments.filter((d) => d.isActive).length,
      },
      moduleAllocations: {
        total: allocations.length,
        distinctModules: new Set(allocations.map((a) => a.moduleId)).size,
        organizationsWithModules: new Set(allocations.map((a) => a.tenantId)).size,
      },
    };
  }

  public async getPlatformOrganizations(
    limit: number,
    offset: number,
    search?: string
  ): Promise<Paginated<PlatformOrganizationRow>> {
    await this.ensureOrganizationsSynced();
    const term = (search || '').trim().toLowerCase();
    const departmentCounts = new Map<string, number>();
    for (const d of db.departments.values()) {
      const org = d.organizationId || d.tenantId || '';
      departmentCounts.set(org, (departmentCounts.get(org) || 0) + 1);
    }
    const userCounts = new Map<string, number>();
    for (const p of db.profiles.values()) {
      if (p.isSuperAdmin) continue;
      userCounts.set(p.tenantId, (userCounts.get(p.tenantId) || 0) + 1);
    }

    const rows = db
      .getAllTenants()
      .filter((t) => !term || t.name.toLowerCase().includes(term) || t.code.toLowerCase().includes(term))
      .sort((a, b) => toTime(b.createdAt) - toTime(a.createdAt))
      .map<PlatformOrganizationRow>((t) => ({
        id: t.id,
        name: t.name,
        code: t.code,
        status: statusOf(t),
        departmentCount: departmentCounts.get(t.id) || 0,
        userCount: userCounts.get(t.id) || 0,
        createdAt: toIso(t.createdAt),
      }));

    return { items: rows.slice(offset, offset + limit), total: rows.length, limit, offset };
  }

  public async getPlatformAnalytics(): Promise<PlatformAnalytics> {
    await this.ensureOrganizationsSynced();
    const tenants = db.getAllTenants();
    const nameOf = new Map(tenants.map((t) => [t.id, t.name]));

    const byStatus = new Map<string, number>();
    for (const t of tenants) byStatus.set(statusOf(t), (byStatus.get(statusOf(t)) || 0) + 1);

    const users = new Map<string, number>();
    for (const p of db.profiles.values()) {
      if (p.isSuperAdmin || !nameOf.has(p.tenantId)) continue;
      const n = nameOf.get(p.tenantId)!;
      users.set(n, (users.get(n) || 0) + 1);
    }
    const depts = new Map<string, number>();
    for (const d of db.departments.values()) {
      const n = nameOf.get(d.organizationId || d.tenantId || '');
      if (n) depts.set(n, (depts.get(n) || 0) + 1);
    }
    const perModule = new Map<string, number>();
    for (const tm of db.tenantModules) {
      if (!tm.isActive || !nameOf.has(tm.tenantId)) continue;
      const mod = db.modules.get(tm.moduleId);
      if (mod) perModule.set(mod.name, (perModule.get(mod.name) || 0) + 1);
    }

    return {
      organizationsByStatus: Array.from(byStatus, ([label, value]) => ({ label, value })),
      organizationGrowth: monthlyGrowth(tenants.map((t) => t.createdAt)),
      usersByOrganization: topN(users, 8),
      departmentsByOrganization: topN(depts, 8),
      moduleAllocationDistribution: topN(perModule, 10),
    };
  }

  public async getPlatformActivity(limit: number, offset: number): Promise<Paginated<DashboardActivityItem>> {
    const result = await auditLogsService.getAuditLogs({ limit, offset });
    return {
      items: result.logs.map((log) => this.toActivityItem(log, 'platform', null)),
      total: result.total,
      limit,
      offset,
    };
  }

  // ---------------------------------------------------------------------------
  // ORGANIZATION (Admin) — scope is server-resolved; never from client input
  // ---------------------------------------------------------------------------

  private scopedProfiles(scope: OrganizationScope): Profile[] {
    return Array.from(db.profiles.values()).filter((p) => {
      if (p.tenantId !== scope.organizationId || p.isSuperAdmin) return false;
      if (scope.departmentIds === null) return true;
      const deptId = db.getOrganizationMember(scope.organizationId, p.id)?.departmentId ?? p.departmentId;
      return Boolean(deptId && scope.departmentIds.has(deptId));
    });
  }

  private scopedDepartments(scope: OrganizationScope): Department[] {
    return Array.from(db.departments.values()).filter((d) => {
      if ((d.organizationId || d.tenantId) !== scope.organizationId) return false;
      return scope.departmentIds === null || scope.departmentIds.has(d.id);
    });
  }

  public async getAdminSummary(
    scope: OrganizationScope,
    organization: Tenant,
    capabilities: AdminSummary['capabilities'],
    period: DashboardPeriod
  ): Promise<AdminSummary> {
    const summary: AdminSummary = {
      period,
      generatedAt: new Date().toISOString(),
      organization: {
        id: organization.id,
        name: organization.name,
        code: organization.code,
        status: statusOf(organization),
      },
      capabilities,
      scope: { organizationWide: scope.departmentIds === null, departmentName: scope.departmentName },
    };

    if (capabilities.workforce) {
      const people = this.scopedProfiles(scope);
      const active = people.filter((p) => p.isActive).length;
      summary.employees = {
        total: people.length,
        active,
        inactive: people.length - active,
        newInPeriod: people.filter((p) => inPeriod(p.createdAt, period)).length,
      };
    }
    if (capabilities.departments) {
      const depts = this.scopedDepartments(scope);
      const active = depts.filter((d) => d.isActive).length;
      summary.departments = { total: depts.length, active, inactive: depts.length - active };
    }
    if (capabilities.payroll) {
      const latest = this.latestBatch(scope.organizationId);
      summary.payroll = {
        latestStatus: latest?.status ?? null,
        latestPeriodStart: latest ? toIso(latest.periodStart) : null,
        latestPeriodEnd: latest ? toIso(latest.periodEnd) : null,
      };
    }
    return summary;
  }

  public getWorkforce(scope: OrganizationScope): WorkforceOverview {
    const people = this.scopedProfiles(scope);
    const byDept = new Map<string, number>();
    for (const p of people) {
      const deptId = db.getOrganizationMember(scope.organizationId, p.id)?.departmentId ?? p.departmentId;
      const name = (deptId && db.departments.get(deptId)?.name) || 'Unassigned';
      byDept.set(name, (byDept.get(name) || 0) + 1);
    }
    const active = people.filter((p) => p.isActive).length;
    return {
      employeesByDepartment: topN(byDept, 10),
      activeVersusInactive: [
        { label: 'Active', value: active },
        { label: 'Inactive', value: people.length - active },
      ],
      employeeGrowth: monthlyGrowth(people.map((p) => p.createdAt)),
    };
  }

  public getDepartments(scope: OrganizationScope): DepartmentOverview {
    const depts = this.scopedDepartments(scope);
    const counts = new Map<string, number>();
    for (const p of this.scopedProfiles(scope)) {
      const deptId = db.getOrganizationMember(scope.organizationId, p.id)?.departmentId ?? p.departmentId;
      if (deptId) counts.set(deptId, (counts.get(deptId) || 0) + 1);
    }
    const rows = depts
      .sort((a, b) => (a.treePath || a.code).localeCompare(b.treePath || b.code))
      .map((d) => ({
        id: d.id,
        code: d.code,
        name: d.name,
        depth: d.depth ?? 0,
        parentName: d.parentDepartmentId ? db.departments.get(d.parentDepartmentId)?.name ?? null : null,
        isActive: d.isActive,
        headName: d.headUserId ? db.profiles.get(d.headUserId)?.fullName ?? null : null,
        employeeCount: counts.get(d.id) || 0,
      }));
    const active = depts.filter((d) => d.isActive).length;
    return {
      totals: {
        total: depts.length,
        active,
        inactive: depts.length - active,
        // Top of the *visible* hierarchy (a scoped user's own department counts as a root)
        rootDepartments: depts.filter(
          (d) =>
            !d.parentDepartmentId ||
            (scope.departmentIds !== null && !scope.departmentIds.has(d.parentDepartmentId))
        ).length,
        maxDepth: depts.reduce((m, d) => Math.max(m, d.depth ?? 0), 0),
      },
      rows,
    };
  }

  private latestBatch(organizationId: string) {
    return payrollService
      .getBatches(organizationId)
      .sort((a, b) => toTime(b.createdAt) - toTime(a.createdAt))[0];
  }

  /** Counts, statuses and periods only — never amounts or per-employee data. */
  public getPayroll(organizationId: string): PayrollOverview {
    const batches = payrollService.getBatches(organizationId);
    const byStatus = new Map<string, number>();
    for (const b of batches) byStatus.set(b.status, (byStatus.get(b.status) || 0) + 1);
    const latest = this.latestBatch(organizationId);
    return {
      runsByStatus: Array.from(byStatus, ([label, value]) => ({ label, value })),
      pendingRuns: batches.filter((b) => b.status === 'Draft' || b.status === 'Computed').length,
      completedRuns: batches.filter((b) => b.status === 'Approved' || b.status === 'Dispatched').length,
      currentPeriod: latest
        ? {
            start: toIso(latest.periodStart) ?? String(latest.periodStart),
            end: toIso(latest.periodEnd) ?? String(latest.periodEnd),
            status: latest.status,
          }
        : null,
    };
  }

  public async getAdminActivity(
    organizationId: string,
    limit: number,
    offset: number
  ): Promise<Paginated<DashboardActivityItem>> {
    // organizationId is ALWAYS the caller's validated organization.
    const result = await auditLogsService.getAuditLogs({ organizationId, limit, offset });
    const items = result.logs
      .filter((log) => log.organization_id === organizationId)
      .map((log) => this.toActivityItem(log, 'organization', organizationId));
    return { items, total: result.total, limit, offset };
  }

  // ---------------------------------------------------------------------------

  private toActivityItem(
    log: AuditLogEntry,
    audience: 'platform' | 'organization',
    scopeOrgId: string | null
  ): DashboardActivityItem {
    const actorName = log.actor_name || 'System / Automated';
    const orgName = log.organization_id ? db.tenants.get(log.organization_id)?.name ?? null : null;
    const verb = ACTION_VERB[log.action] || String(log.action).toLowerCase();
    const entity = humanize(log.entity_type);
    const suffix = audience === 'platform' && orgName ? ` for ${orgName}` : '';

    let link: string | null = null;
    const entityId = log.entity_id || null;
    if (entityId && log.action !== 'DELETE') {
      if (audience === 'platform' && /^organizations?$/i.test(log.entity_type) && db.tenants.has(entityId)) {
        link = `/organizations/${encodeURIComponent(entityId)}/edit`;
      } else if (audience === 'organization' && scopeOrgId) {
        if (/^departments?$/i.test(log.entity_type) && (db.departments.get(entityId)?.organizationId === scopeOrgId)) {
          link = `/admin/departments/${encodeURIComponent(entityId)}/edit`;
        } else if (/^roles?$/i.test(log.entity_type) && db.roles.get(entityId)?.organizationId === scopeOrgId) {
          link = `/admin/roles/${encodeURIComponent(entityId)}/edit`;
        }
      }
    }

    return {
      id: log.id,
      occurredAt: log.created_at,
      actorName,
      actorType: log.actor_type ?? null,
      action: log.action,
      entityType: log.entity_type,
      entityId,
      organizationId: log.organization_id,
      organizationName: orgName,
      description: `${actorName} ${verb} ${entity}${suffix}`,
      link,
    };
  }
}

export const dashboardService = new DashboardService();
