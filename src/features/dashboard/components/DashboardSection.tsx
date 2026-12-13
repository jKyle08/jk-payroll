// ==============================================================================
// PAYPULSE: DASHBOARD SECTION CARD (loading -> content | empty | error)
// File: src/features/dashboard/components/DashboardSection.tsx
// ==============================================================================

import React from 'react';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';
import { Card } from '../../../client/components/ui/Card.js';

export interface DashboardSectionProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
  isLoading: boolean;
  error?: Error | null;
  onRetry?: () => void;
  isEmpty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  /** Skeleton rendered while loading (title/description/action stay visible). */
  skeleton: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

export const DashboardSection: React.FC<DashboardSectionProps> = ({
  title,
  description,
  action,
  isLoading,
  error,
  onRetry,
  isEmpty = false,
  emptyTitle = 'Nothing to show yet',
  emptyDescription,
  skeleton,
  className = '',
  children,
}) => {
  let body: React.ReactNode;
  if (isLoading) {
    body = skeleton;
  } else if (error) {
    body = (
      <div
        role="alert"
        className="min-h-[10rem] flex flex-col items-center justify-center text-center gap-2 rounded-xl border border-rose-200 dark:border-rose-500/20 bg-rose-50/60 dark:bg-rose-500/5 p-6"
      >
        <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
        <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">Could not load {title.toLowerCase()}</p>
        <p className="text-[11px] text-rose-600/80 dark:text-rose-300/70 max-w-xs">{error.message}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-rose-800 dark:text-rose-200 hover:underline cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        )}
      </div>
    );
  } else if (isEmpty) {
    body = (
      <div className="min-h-[10rem] flex flex-col items-center justify-center text-center gap-1.5 rounded-xl bg-[#F8FAFC] dark:bg-[#141924] border border-dashed border-[#E5E7EB] dark:border-white/10 p-6">
        <Inbox className="w-5 h-5 text-[#94A3B8]" />
        <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">{emptyTitle}</p>
        {emptyDescription && <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] max-w-xs">{emptyDescription}</p>}
      </div>
    );
  } else {
    body = children;
  }

  return (
    <Card className={`p-5 flex flex-col min-w-0 ${className}`}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h2 className="text-sm font-bold tracking-tight text-[#111827] dark:text-[#F8FAFC]">{title}</h2>
          {description && <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5">{description}</p>}
        </div>
        {action && <div className="flex-shrink-0">{action}</div>}
      </div>
      <div className="flex-1 min-w-0">{body}</div>
    </Card>
  );
};

export default DashboardSection;
