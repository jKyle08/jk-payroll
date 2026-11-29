// ==============================================================================
// PAYPULSE: DASHBOARD KPI SKELETON
// Mirrors the structure and box model of the shared KpiCard (label + icon, value, footer row)
// so content replaces it without layout shift.
// File: src/features/dashboard/components/DashboardKpiSkeleton.tsx
// ==============================================================================

import React from 'react';
import { Skeleton } from '../../../client/components/ui/Skeleton.js';

export const KPI_SURFACE =
  'relative overflow-hidden bg-white dark:bg-[#181D2A] rounded-xl p-4 sm:p-5 border border-[#E5E7EB] dark:border-white/10 shadow-2xs flex flex-col justify-between';

export const DashboardKpiSkeleton: React.FC = () => (
  <div className={KPI_SURFACE} role="status" aria-label="Loading metric" data-testid="dashboard-kpi-skeleton">
    <div className="flex items-center justify-between gap-3">
      <Skeleton className="h-3.5 w-28" />
      <Skeleton className="w-8 h-8 rounded-lg flex-shrink-0" />
    </div>
    <div className="mt-3 flex items-baseline gap-2">
      <Skeleton className="h-8 sm:h-9 w-20" />
    </div>
    <div className="mt-2.5 pt-2 border-t border-[#F1F5F9] dark:border-white/10">
      <Skeleton className="h-4 w-36" />
    </div>
  </div>
);

export default DashboardKpiSkeleton;
