// ==============================================================================
// PAYPULSE: SUPER ADMIN — PLATFORM ANALYTICS + ACTIVITY
// File: src/features/dashboard/super-admin/components/PlatformAnalyticsSection.tsx
// ==============================================================================

import React from 'react';
import type { DashboardQueryState } from '../../hooks/useDashboardQuery.js';
import type { DashboardActivityItem, Paginated, PlatformAnalytics } from '../../types.js';
import { DashboardSection } from '../../components/DashboardSection.js';
import { DashboardChartSkeleton, DashboardActivitySkeleton } from '../../components/DashboardSkeletons.js';
import { BarList, ColumnChart, DonutChart } from '../../components/DashboardCharts.js';
import { DashboardActivityFeed } from '../../components/DashboardActivityFeed.js';

export const PlatformAnalyticsSection: React.FC<{ query: DashboardQueryState<PlatformAnalytics> }> = ({ query }) => {
  const { data, isLoading, error, refetch } = query;
  const shared = { isLoading, error, onRetry: refetch };
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <DashboardSection
        {...shared}
        title="Organizations by Status"
        description="Current lifecycle distribution"
        isEmpty={!data || data.organizationsByStatus.length === 0}
        emptyTitle="No organizations yet"
        skeleton={<DashboardChartSkeleton variant="donut" />}
      >
        <DonutChart data={data?.organizationsByStatus ?? []} ariaLabel="Organizations by status" centerLabel="Organizations" />
      </DashboardSection>

      <DashboardSection
        {...shared}
        title="Organization Growth"
        description="New organizations per month"
        isEmpty={!data || data.organizationGrowth.every((d) => d.value === 0)}
        emptyTitle="No organizations created in the last 6 months"
        skeleton={<DashboardChartSkeleton variant="columns" />}
      >
        <ColumnChart data={data?.organizationGrowth ?? []} ariaLabel="New organizations per month" />
      </DashboardSection>

      <DashboardSection
        {...shared}
        title="Users by Organization"
        description="Top organizations by user count"
        isEmpty={!data || data.usersByOrganization.length === 0}
        emptyTitle="No users assigned to organizations"
        skeleton={<DashboardChartSkeleton variant="bars" />}
      >
        <BarList data={data?.usersByOrganization ?? []} ariaLabel="Users by organization" />
      </DashboardSection>

      <DashboardSection
        {...shared}
        title="Module Allocation"
        description="Organizations licensed per module"
        isEmpty={!data || data.moduleAllocationDistribution.length === 0}
        emptyTitle="No modules allocated"
        skeleton={<DashboardChartSkeleton variant="bars" />}
      >
        <BarList data={data?.moduleAllocationDistribution ?? []} ariaLabel="Organizations per module" />
      </DashboardSection>
    </div>
  );
};

export const PlatformActivitySection: React.FC<{
  query: DashboardQueryState<Paginated<DashboardActivityItem>>;
  onPageChange: (offset: number) => void;
}> = ({ query, onPageChange }) => (
  <DashboardSection
    title="Platform Activity"
    description="Latest audited events across all organizations"
    isLoading={query.isLoading}
    error={query.error}
    onRetry={query.refetch}
    isEmpty={(query.data?.total ?? 0) === 0}
    emptyTitle="No recorded activity yet"
    emptyDescription="Audited platform events will appear here."
    skeleton={<DashboardActivitySkeleton rows={6} />}
  >
    {query.data && <DashboardActivityFeed page={query.data} onPageChange={onPageChange} isFetching={query.isFetching} />}
  </DashboardSection>
);
