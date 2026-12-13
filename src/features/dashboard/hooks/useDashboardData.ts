// ==============================================================================
// PAYPULSE: DASHBOARD SECTION HOOKS (one independent query per section)
// File: src/features/dashboard/hooks/useDashboardData.ts
// ==============================================================================

import { useAuth } from '../../auth/hooks/use-auth.js';
import { useDashboardQuery } from './useDashboardQuery.js';
import {
  ADMIN_DASHBOARD_BASE,
  PLATFORM_DASHBOARD_BASE,
  dashboardGet,
} from '../services/dashboard.client.js';
import type {
  AdminSummary,
  DashboardActivityItem,
  DashboardPeriodDays,
  DepartmentOverview,
  Paginated,
  PayrollOverview,
  PlatformAnalytics,
  PlatformOrganizationRow,
  PlatformSummary,
  WorkforceOverview,
} from '../types.js';

export interface PageWindow {
  limit: number;
  offset: number;
}

export function usePlatformDashboard(
  days: DashboardPeriodDays,
  refreshToken: number,
  organizations: PageWindow,
  activity: PageWindow
) {
  const { user } = useAuth();
  const scope = user ? `platform:${user.userId}` : null;
  const key = (suffix: string) => (scope ? `${scope}:${suffix}` : null);
  const get = <T,>(path: string, params = {}) => () => dashboardGet<T>(PLATFORM_DASHBOARD_BASE, path, params);

  return {
    summary: useDashboardQuery(key(`summary:${days}`), get<PlatformSummary>('/summary', { days }), refreshToken),
    organizations: useDashboardQuery(
      key(`orgs:${organizations.limit}:${organizations.offset}`),
      get<Paginated<PlatformOrganizationRow>>('/organizations', organizations),
      refreshToken
    ),
    analytics: useDashboardQuery(key('analytics'), get<PlatformAnalytics>('/analytics'), refreshToken),
    activity: useDashboardQuery(
      key(`activity:${activity.limit}:${activity.offset}`),
      get<Paginated<DashboardActivityItem>>('/activity', activity),
      refreshToken
    ),
  };
}

/** Which sections to render/fetch. Server authorization remains authoritative (403 => section error). */
export interface AdminSectionHints {
  workforce: boolean;
  departments: boolean;
  payroll: boolean;
  activity: boolean;
}

export function useAdminDashboard(
  days: DashboardPeriodDays,
  refreshToken: number,
  hints: AdminSectionHints,
  activity: PageWindow
) {
  const { user } = useAuth();
  const scope = user ? `admin:${user.userId}:${user.tenantId}` : null;
  const key = (allowed: boolean, suffix: string) => (scope && allowed ? `${scope}:${suffix}` : null);
  const get = <T,>(path: string, params = {}) => () => dashboardGet<T>(ADMIN_DASHBOARD_BASE, path, params);

  return {
    summary: useDashboardQuery(key(true, `summary:${days}`), get<AdminSummary>('/summary', { days }), refreshToken),
    workforce: useDashboardQuery(key(hints.workforce, 'workforce'), get<WorkforceOverview>('/workforce'), refreshToken),
    departments: useDashboardQuery(key(hints.departments, 'departments'), get<DepartmentOverview>('/departments'), refreshToken),
    payroll: useDashboardQuery(key(hints.payroll, 'payroll'), get<PayrollOverview>('/payroll'), refreshToken),
    activity: useDashboardQuery(
      key(hints.activity, `activity:${activity.limit}:${activity.offset}`),
      get<Paginated<DashboardActivityItem>>('/activity', activity),
      refreshToken
    ),
  };
}
