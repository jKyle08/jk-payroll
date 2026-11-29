// ==============================================================================
// PAYPULSE: ADMIN DASHBOARD — WORKFORCE OVERVIEW
// File: src/features/dashboard/admin/components/AdminWorkforceSection.tsx
// ==============================================================================

import React from 'react';
import type { DashboardQueryState } from '../../hooks/useDashboardQuery.js';
import type { WorkforceOverview } from '../../types.js';
import { DashboardSection } from '../../components/DashboardSection.js';
import { DashboardChartSkeleton } from '../../components/DashboardSkeletons.js';
import { BarList, ColumnChart, DonutChart } from '../../components/DashboardCharts.js';

export const AdminWorkforceSection: React.FC<{ query: DashboardQueryState<WorkforceOverview> }> = ({ query }) => {
  const { data, isLoading, error, refetch } = query;
  const shared = { isLoading, error, onRetry: refetch };
  const totalEmployees = data?.activeVersusInactive.reduce((sum, d) => sum + d.value, 0) ?? 0;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <DashboardSection
        {...shared}
        title="Employees by Department"
        description="Active and inactive personnel distribution"
        isEmpty={!data || data.employeesByDepartment.length === 0}
        emptyTitle="No employees in scope"
        skeleton={<DashboardChartSkeleton variant="bars" />}
      >
        <BarList data={data?.employeesByDepartment ?? []} ariaLabel="Employees by department" />
      </DashboardSection>

      <DashboardSection
        {...shared}
        title="Employment Status"
        description="Active versus inactive personnel"
        isEmpty={!data || totalEmployees === 0}
        emptyTitle="No employees in scope"
        skeleton={<DashboardChartSkeleton variant="donut" />}
      >
        <DonutChart data={data?.activeVersusInactive ?? []} ariaLabel="Active versus inactive employees" centerLabel="Employees" />
      </DashboardSection>

      <DashboardSection
        {...shared}
        title="Employee Growth"
        description="New profiles added per month"
        isEmpty={!data || data.employeeGrowth.every((d) => d.value === 0)}
        emptyTitle="No new employees in the last 6 months"
        skeleton={<DashboardChartSkeleton variant="columns" />}
        className="md:col-span-2"
      >
        <ColumnChart data={data?.employeeGrowth ?? []} ariaLabel="New employees per month" />
      </DashboardSection>
    </div>
  );
};
