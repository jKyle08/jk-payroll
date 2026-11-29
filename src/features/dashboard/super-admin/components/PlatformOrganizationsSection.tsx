// ==============================================================================
// PAYPULSE: SUPER ADMIN — ORGANIZATION OVERVIEW TABLE
// Header row is real in every state (stable column widths); only the body swaps.
// File: src/features/dashboard/super-admin/components/PlatformOrganizationsSection.tsx
// ==============================================================================

import React from 'react';
import { ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../../client/components/ui/Button.js';
import { Card } from '../../../../client/components/ui/Card.js';
import { Pagination } from '../../../../client/components/ui/Pagination.js';
import type { DashboardQueryState } from '../../hooks/useDashboardQuery.js';
import type { Paginated, PlatformOrganizationRow } from '../../types.js';
import { DashboardTableRowsSkeleton } from '../../components/DashboardSkeletons.js';
import { formatDate, formatNumber } from '../../components/format.js';

const COLUMN_SKELETONS = ['w-40', 'w-16', 'w-16', 'w-8', 'w-8', 'w-20'];

const STATUS_DOT: Record<string, string> = {
  Active: 'bg-emerald-500',
  Onboarding: 'bg-amber-500',
};

export interface PlatformOrganizationsSectionProps {
  query: DashboardQueryState<Paginated<PlatformOrganizationRow>>;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}

export const PlatformOrganizationsSection: React.FC<PlatformOrganizationsSectionProps> = ({
  query,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}) => {
  const navigate = useNavigate();
  const { data, isLoading, error, refetch, isFetching } = query;
  const empty = !isLoading && !error && (data?.total ?? 0) === 0;

  return (
    <Card className="p-5 min-w-0">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-sm font-bold tracking-tight text-[#111827] dark:text-[#F8FAFC]">Organization Overview</h2>
          <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5">Newest organizations on the platform.</p>
        </div>
        <Button type="button" variant="secondary" size="sm" rightIcon={<ArrowRight className="w-3.5 h-3.5" />} onClick={() => navigate('/organizations')}>
          Manage Organizations
        </Button>
      </div>

      <div className="overflow-x-auto -mx-5 px-5">
        <table className="w-full min-w-[34rem] text-xs text-left">
          <thead>
            <tr className="border-b border-[#E5E7EB] dark:border-white/10 text-[#6B7280] dark:text-[#94A3B8]">
              <th className="px-4 py-2.5 font-semibold">Organization</th>
              <th className="px-4 py-2.5 font-semibold">Code</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
              <th className="px-4 py-2.5 font-semibold text-right">Depts</th>
              <th className="px-4 py-2.5 font-semibold text-right">Users</th>
              <th className="px-4 py-2.5 font-semibold">Created</th>
            </tr>
          </thead>
          <tbody className={isFetching && !isLoading ? 'opacity-60' : ''}>
            {isLoading && <DashboardTableRowsSkeleton columns={COLUMN_SKELETONS} rows={pageSize} />}
            {!isLoading &&
              data?.items.map((org) => (
                <tr
                  key={org.id}
                  onClick={() => navigate(`/organizations/${encodeURIComponent(org.id)}/edit`)}
                  className="border-b border-[#F1F5F9] dark:border-white/5 last:border-0 hover:bg-[#F8FAFC] dark:hover:bg-white/[0.03] cursor-pointer"
                >
                  <td className="px-4 py-3 font-semibold text-[#111827] dark:text-[#F8FAFC] max-w-[14rem] truncate">{org.name}</td>
                  <td className="px-4 py-3 font-mono text-[#475569] dark:text-[#94A3B8]">{org.code}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md border border-[#E2E8F0] dark:border-white/10 bg-[#F1F5F9] dark:bg-[#202637] text-[#475569] dark:text-[#CBD5E1]">
                      <span className={`w-1.5 h-1.5 rounded-full ${STATUS_DOT[org.status] || 'bg-rose-500'}`} />
                      {org.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatNumber(org.departmentCount)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatNumber(org.userCount)}</td>
                  <td className="px-4 py-3 text-[#475569] dark:text-[#94A3B8] whitespace-nowrap">{formatDate(org.createdAt)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {error && (
        <div role="alert" className="mt-3 p-3 rounded-xl border border-rose-200 dark:border-rose-500/20 bg-rose-50/60 dark:bg-rose-500/5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
          <span>Could not load organizations: {error.message}</span>
          <button type="button" onClick={refetch} className="font-semibold hover:underline cursor-pointer">Retry</button>
        </div>
      )}
      {empty && (
        <p className="py-10 text-center text-xs text-[#6B7280] dark:text-[#94A3B8]">No organizations have been provisioned yet.</p>
      )}
      {!error && !empty && (
        <div className="mt-3">
          <Pagination
            page={page}
            pageSize={pageSize}
            total={data?.total ?? 0}
            onPageChange={onPageChange}
            onPageSizeChange={onPageSizeChange}
            itemLabel="organizations"
          />
        </div>
      )}
    </Card>
  );
};
