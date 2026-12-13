// ==============================================================================
// PAYPULSE: DASHBOARD KPI CARD (state-aware wrapper over the shared KpiCard)
// loading -> skeleton | error -> same-size error card with retry | data -> KpiCard
// File: src/features/dashboard/components/DashboardKpiCard.tsx
// ==============================================================================

import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { KpiCard } from '../../../client/components/ui/KpiCard.js';
import { DashboardKpiSkeleton, KPI_SURFACE } from './DashboardKpiSkeleton.js';
import { formatNumber } from './format.js';

export interface DashboardKpiCardProps {
  label: string;
  icon: React.ReactNode;
  value?: number | string;
  suffix?: string;
  /** Contextual line shown under the value. Always rendered to keep card height stable. */
  description: string;
  isLoading: boolean;
  error?: Error | null;
  onRetry?: () => void;
}

export const DashboardKpiCard: React.FC<DashboardKpiCardProps> = ({
  label,
  icon,
  value,
  suffix,
  description,
  isLoading,
  error,
  onRetry,
}) => {
  if (isLoading) return <DashboardKpiSkeleton />;

  if (error || value === undefined) {
    return (
      <div className={KPI_SURFACE} role="alert">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8] truncate">{label}</span>
          <div className="w-8 h-8 rounded-lg bg-[#F8FAFC] dark:bg-white/[0.05] border border-[#E5E7EB] dark:border-white/10 text-[#64748B] flex items-center justify-center flex-shrink-0">
            <AlertCircle className="w-4 h-4" />
          </div>
        </div>
        <div className="mt-3 text-2xl sm:text-3xl font-bold font-mono text-[#94A3B8] dark:text-[#64748B] leading-[2rem] sm:leading-9">
          —
        </div>
        <div className="mt-2.5 pt-2 border-t border-[#F1F5F9] dark:border-white/10 flex items-center justify-between gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
          <span className="truncate">Unavailable</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1 font-semibold text-[#111827] dark:text-[#F8FAFC] hover:underline cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <KpiCard
      label={label}
      icon={icon}
      value={typeof value === 'number' ? formatNumber(value) : value}
      suffix={suffix}
      description={description}
    />
  );
};

export default DashboardKpiCard;
