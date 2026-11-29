// ==============================================================================
// PAYPULSE: DASHBOARD SKELETONS (charts, table rows, activity feed, generic section)
// All built on the shared <Skeleton/>; dimensions match the real content they stand in for.
// File: src/features/dashboard/components/DashboardSkeletons.tsx
// ==============================================================================

import React from 'react';
import { Skeleton } from '../../../client/components/ui/Skeleton.js';

export const CHART_HEIGHT = 'h-44';

/** Legend placeholder + graph-area placeholder (title is rendered by the real card header). */
export const DashboardChartSkeleton: React.FC<{ variant?: 'columns' | 'bars' | 'donut' }> = ({
  variant = 'columns',
}) => (
  <div role="status" aria-label="Loading chart" data-testid="dashboard-chart-skeleton">
    {variant === 'donut' ? (
      <div className={`flex items-center gap-6 ${CHART_HEIGHT}`}>
        <Skeleton variant="circular" className="w-32 h-32 flex-shrink-0" />
        <div className="flex-1 space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-3.5 w-full max-w-[10rem]" />
          ))}
        </div>
      </div>
    ) : variant === 'bars' ? (
      <div className={`space-y-3.5 ${CHART_HEIGHT}`}>
        {[92, 74, 58, 41, 26].map((w, i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-2.5" style={{ width: `${w}%` }} />
          </div>
        ))}
      </div>
    ) : (
      <div className={`flex items-end gap-3 ${CHART_HEIGHT}`}>
        {[38, 55, 46, 72, 63, 85].map((h, i) => (
          <Skeleton key={i} className="flex-1 rounded-t-lg rounded-b-none" style={{ height: `${h}%` }} />
        ))}
      </div>
    )}
    <div className="mt-3 flex items-center gap-3">
      <Skeleton className="h-3 w-16" />
      <Skeleton className="h-3 w-16" />
    </div>
  </div>
);

/** Body rows only: the real <thead> stays rendered so column widths never jump. */
export const DashboardTableRowsSkeleton: React.FC<{ columns: string[]; rows?: number }> = ({
  columns,
  rows = 5,
}) => (
  <>
    {Array.from({ length: rows }).map((_, r) => (
      <tr key={r} className="border-b border-[#F1F5F9] dark:border-white/5 last:border-0" data-testid="dashboard-table-skeleton-row">
        {columns.map((width, c) => (
          <td key={c} className="px-4 py-3.5">
            <Skeleton className={`h-3.5 ${width}`} />
          </td>
        ))}
      </tr>
    ))}
  </>
);

export const DashboardActivitySkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <ul className="divide-y divide-[#F1F5F9] dark:divide-white/5" role="status" aria-label="Loading activity" data-testid="dashboard-activity-skeleton">
    {Array.from({ length: rows }).map((_, i) => (
      <li key={i} className="flex items-start gap-3 py-3">
        <Skeleton variant="circular" className="w-8 h-8 flex-shrink-0" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-3.5 w-11/12" />
          <Skeleton className="h-3 w-24" />
        </div>
      </li>
    ))}
  </ul>
);

export const DashboardSectionSkeleton: React.FC<{ lines?: number }> = ({ lines = 4 }) => (
  <div className="space-y-3" role="status" aria-label="Loading section" data-testid="dashboard-section-skeleton">
    {Array.from({ length: lines }).map((_, i) => (
      <Skeleton key={i} className="h-10 w-full" />
    ))}
  </div>
);
