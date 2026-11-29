// ==============================================================================
// PAYPULSE: DASHBOARD HEADER (follows the Organizations / Roles page-header convention)
// File: src/features/dashboard/components/DashboardHeader.tsx
// ==============================================================================

import React from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '../../../client/components/ui/Button.js';
import { Select } from '../../../client/components/ui/Select.js';
import { DASHBOARD_PERIOD_OPTIONS, type DashboardPeriodDays } from '../types.js';
import { PERIOD_LABELS } from './format.js';

export interface DashboardHeaderProps {
  breadcrumb: string;
  title: string;
  subtitle: string;
  /** Identity line, e.g. current administrator / organization. Rendered immediately (no data wait). */
  identity?: React.ReactNode;
  days: DashboardPeriodDays;
  onDaysChange: (days: DashboardPeriodDays) => void;
  onRefresh: () => void;
  isRefreshing?: boolean;
}

export const DashboardHeader: React.FC<DashboardHeaderProps> = ({
  breadcrumb,
  title,
  subtitle,
  identity,
  days,
  onDaysChange,
  onRefresh,
  isRefreshing = false,
}) => (
  <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#E5E7EB] dark:border-white/10">
    <div className="min-w-0">
      <div className="flex items-center space-x-2 mb-1.5">
        <span className="text-xs font-semibold text-[#6B7280] dark:text-[#64748B]">Dashboard</span>
        <span className="text-xs text-[#E5E7EB] dark:text-white/10">/</span>
        <span className="text-xs font-semibold text-[#111827] dark:text-[#CBD5E1]">{breadcrumb}</span>
      </div>
      <h1 className="text-2xl font-bold tracking-tight text-[#111827] dark:text-[#F8FAFC]">{title}</h1>
      <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5">{subtitle}</p>
      {identity && (
        <div className="mt-2 text-xs text-[#475569] dark:text-[#94A3B8] flex flex-wrap items-center gap-x-3 gap-y-1">
          {identity}
        </div>
      )}
    </div>

    <div className="flex items-center gap-2.5 flex-shrink-0">
      <div className="w-40">
        <Select
          selectSize="md"
          aria-label="Reporting period"
          value={String(days)}
          onChange={(e) => onDaysChange(Number(e.target.value) as DashboardPeriodDays)}
          options={DASHBOARD_PERIOD_OPTIONS.map((d) => ({ value: String(d), label: PERIOD_LABELS[d] }))}
        />
      </div>
      <Button
        type="button"
        variant="secondary"
        size="lg"
        onClick={onRefresh}
        disabled={isRefreshing}
        leftIcon={<RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />}
        title="Refresh dashboard data"
      >
        Refresh
      </Button>
    </div>
  </header>
);

export default DashboardHeader;
