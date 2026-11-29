// ==============================================================================
// PAYPULSE: ADMIN DASHBOARD — PAYROLL OVERVIEW & RECENT ACTIVITY
// Payroll section is rendered ONLY when the user has PayrollProcessing.View; it displays
// run counts, statuses, and periods only (never employee salaries or sensitive amounts).
// File: src/features/dashboard/admin/components/AdminPayrollAndActivity.tsx
// ==============================================================================

import React from 'react';
import type { DashboardQueryState } from '../../hooks/useDashboardQuery.js';
import type { DashboardActivityItem, Paginated, PayrollOverview } from '../../types.js';
import { DashboardSection } from '../../components/DashboardSection.js';
import { DashboardActivitySkeleton, DashboardChartSkeleton } from '../../components/DashboardSkeletons.js';
import { DonutChart } from '../../components/DashboardCharts.js';
import { DashboardActivityFeed } from '../../components/DashboardActivityFeed.js';
import { formatDate, formatNumber } from '../../components/format.js';

export const AdminPayrollSection: React.FC<{ query: DashboardQueryState<PayrollOverview> }> = ({ query }) => {
  const { data, isLoading, error, refetch } = query;
  const totalRuns = (data?.pendingRuns ?? 0) + (data?.completedRuns ?? 0);

  return (
    <DashboardSection
      title="Payroll Overview"
      description="Run statuses and current pay period"
      isLoading={isLoading}
      error={error}
      onRetry={refetch}
      isEmpty={!data || totalRuns === 0}
      emptyTitle="No payroll runs recorded"
      emptyDescription="Payroll run statuses will appear here once processing begins."
      skeleton={<DashboardChartSkeleton variant="donut" />}
    >
      {data && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#141924] border border-[#E5E7EB] dark:border-white/10">
              <div className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">Pending Runs</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#111827] dark:text-[#F8FAFC]">
                {formatNumber(data.pendingRuns)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#141924] border border-[#E5E7EB] dark:border-white/10">
              <div className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">Completed Runs</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#111827] dark:text-[#F8FAFC]">
                {formatNumber(data.completedRuns)}
              </div>
            </div>
          </div>
          {data.currentPeriod && (
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#141924] border border-[#E5E7EB] dark:border-white/10 flex items-center justify-between gap-2 text-xs">
              <span className="text-[#6B7280] dark:text-[#94A3B8]">
                Latest period: <strong className="text-[#111827] dark:text-[#F8FAFC]">{formatDate(data.currentPeriod.start)} – {formatDate(data.currentPeriod.end)}</strong>
              </span>
              <span className="px-2 py-0.5 rounded-md font-medium text-[11px] bg-[#F1F5F9] dark:bg-[#202637] border border-[#E2E8F0] dark:border-white/10 text-[#475569] dark:text-[#CBD5E1]">
                {data.currentPeriod.status}
              </span>
            </div>
          )}
          <DonutChart data={data.runsByStatus} ariaLabel="Payroll runs by status" centerLabel="Runs" />
        </div>
      )}
    </DashboardSection>
  );
};

export const AdminActivitySection: React.FC<{
  query: DashboardQueryState<Paginated<DashboardActivityItem>>;
  onPageChange: (offset: number) => void;
}> = ({ query, onPageChange }) => (
  <DashboardSection
    title="Recent Activities"
    description="Organization-scoped audit events"
    isLoading={query.isLoading}
    error={query.error}
    onRetry={query.refetch}
    isEmpty={(query.data?.total ?? 0) === 0}
    emptyTitle="No recorded activity yet"
    emptyDescription="Recent organization events will appear here."
    skeleton={<DashboardActivitySkeleton rows={6} />}
  >
    {query.data && <DashboardActivityFeed page={query.data} onPageChange={onPageChange} isFetching={query.isFetching} />}
  </DashboardSection>
);
