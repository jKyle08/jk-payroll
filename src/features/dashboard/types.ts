// ==============================================================================
// PAYPULSE: DASHBOARD API CONTRACTS (shared by server + client)
// File: src/features/dashboard/types.ts
//
// Endpoints (all GET, authenticated):
//   Platform (Super Admin ONLY, mounted at /api/super-admin/dashboard)
//     /summary         -> PlatformSummary
//     /organizations   -> Paginated<PlatformOrganizationRow>
//     /analytics       -> PlatformAnalytics
//     /activity        -> Paginated<DashboardActivityItem>
//   Organization (needs AdminDashboard.View, never Super Admin; /api/admin-dashboard)
//     /summary         -> AdminSummary        (identity + capabilities + permitted KPIs)
//     /workforce       -> WorkforceOverview   (needs Profile/EmployeeProfile.View)
//     /departments     -> DepartmentOverview  (needs Department.View)
//     /payroll         -> PayrollOverview     (needs PayrollProcessing.View; counts/status only)
//     /activity        -> Paginated<DashboardActivityItem> (needs audit visibility, PO-DEC-06)
// Common query: `days` = 7 | 30 | 90 | 365 (reporting window for "new in period" metrics).
// ==============================================================================

export const DASHBOARD_PERIOD_OPTIONS = [7, 30, 90, 365] as const;
export type DashboardPeriodDays = (typeof DASHBOARD_PERIOD_OPTIONS)[number];
export const DEFAULT_DASHBOARD_PERIOD: DashboardPeriodDays = 30;

export interface DashboardPeriod {
  days: DashboardPeriodDays;
  from: string;
  to: string;
}

export interface ChartDatum {
  label: string;
  value: number;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

// ---------------------------- Platform (Super Admin) ----------------------------

export interface PlatformSummary {
  period: DashboardPeriod;
  generatedAt: string;
  organizations: {
    total: number;
    active: number;
    inactive: number;
    onboarding: number;
    createdInPeriod: number;
  };
  users: {
    total: number;
    active: number;
    inactive: number;
    platformAdministrators: number;
    createdInPeriod: number;
  };
  departments: { total: number; active: number };
  moduleAllocations: { total: number; distinctModules: number; organizationsWithModules: number };
}

export interface PlatformOrganizationRow {
  id: string;
  name: string;
  code: string;
  status: string;
  departmentCount: number;
  userCount: number;
  createdAt: string | null;
}

export interface PlatformAnalytics {
  organizationsByStatus: ChartDatum[];
  /** New organizations per calendar month (last 6 months, oldest first). */
  organizationGrowth: ChartDatum[];
  usersByOrganization: ChartDatum[];
  departmentsByOrganization: ChartDatum[];
  moduleAllocationDistribution: ChartDatum[];
}

export interface DashboardActivityItem {
  id: string;
  occurredAt: string;
  actorName: string;
  actorType: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  organizationId: string | null;
  organizationName: string | null;
  description: string;
  /** In-app path to the related record, only when it exists and is navigable. */
  link: string | null;
}

// ---------------------------- Organization (Admin) ------------------------------

export interface AdminCapabilities {
  workforce: boolean;
  departments: boolean;
  payroll: boolean;
  activity: boolean;
  /** True when the caller sees the whole organization; false when scoped to a department subtree. */
  organizationWide: boolean;
}

export interface AdminSummary {
  period: DashboardPeriod;
  generatedAt: string;
  organization: { id: string; name: string; code: string; status: string };
  capabilities: AdminCapabilities;
  scope: { organizationWide: boolean; departmentName: string | null };
  employees?: { total: number; active: number; inactive: number; newInPeriod: number };
  departments?: { total: number; active: number; inactive: number };
  payroll?: { latestStatus: string | null; latestPeriodStart: string | null; latestPeriodEnd: string | null };
}

export interface WorkforceOverview {
  employeesByDepartment: ChartDatum[];
  activeVersusInactive: ChartDatum[];
  /** New employees per calendar month (last 6 months, oldest first). */
  employeeGrowth: ChartDatum[];
}

export interface DepartmentOverviewRow {
  id: string;
  code: string;
  name: string;
  depth: number;
  parentName: string | null;
  isActive: boolean;
  headName: string | null;
  employeeCount: number;
}

export interface DepartmentOverview {
  totals: { total: number; active: number; inactive: number; rootDepartments: number; maxDepth: number };
  rows: DepartmentOverviewRow[];
}

export interface PayrollOverview {
  runsByStatus: ChartDatum[];
  pendingRuns: number;
  completedRuns: number;
  currentPeriod: { start: string; end: string; status: string } | null;
}
