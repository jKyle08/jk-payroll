// ==============================================================================
// PAYPULSE: DASHBOARD ACTIVITY FEED (real audit events, paginated)
// File: src/features/dashboard/components/DashboardActivityFeed.tsx
// ==============================================================================

import React from 'react';
import { ChevronLeft, ChevronRight, FilePlus2, Pencil, Trash2, Activity, ArrowUpRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { DashboardActivityItem, Paginated } from '../types.js';
import { formatDateTime, formatRelative } from './format.js';

const ACTION_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  CREATE: FilePlus2,
  UPDATE: Pencil,
  DELETE: Trash2,
};

export interface DashboardActivityFeedProps {
  page: Paginated<DashboardActivityItem>;
  onPageChange: (offset: number) => void;
  isFetching?: boolean;
}

export const DashboardActivityFeed: React.FC<DashboardActivityFeedProps> = ({ page, onPageChange, isFetching }) => {
  const navigate = useNavigate();
  const hasPrev = page.offset > 0;
  const hasNext = page.offset + page.limit < page.total;

  return (
    <div>
      <ul className={`divide-y divide-[#F1F5F9] dark:divide-white/5 ${isFetching ? 'opacity-60' : ''}`}>
        {page.items.map((item) => {
          const Icon = ACTION_ICON[item.action] || Activity;
          return (
            <li key={item.id} className="flex items-start gap-3 py-3">
              <div className="w-8 h-8 rounded-full bg-[#F8FAFC] dark:bg-white/[0.05] border border-[#E5E7EB] dark:border-white/10 text-[#64748B] dark:text-[#94A3B8] flex items-center justify-center flex-shrink-0">
                <Icon className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-[#111827] dark:text-[#F8FAFC] leading-snug break-words">{item.description}</p>
                <p className="mt-0.5 text-[11px] text-[#6B7280] dark:text-[#94A3B8]" title={formatDateTime(item.occurredAt)}>
                  {formatRelative(item.occurredAt)}
                </p>
              </div>
              {item.link && (
                <button
                  type="button"
                  onClick={() => navigate(item.link!)}
                  aria-label="Open related record"
                  className="p-1 rounded-md text-[#64748B] hover:text-[#111827] dark:hover:text-white hover:bg-[#F1F5F9] dark:hover:bg-white/[0.06] cursor-pointer"
                >
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {(hasPrev || hasNext) && (
        <div className="mt-3 pt-3 border-t border-[#F1F5F9] dark:border-white/5 flex items-center justify-between text-xs text-[#6B7280] dark:text-[#94A3B8]">
          <span>
            {page.offset + 1}–{Math.min(page.offset + page.limit, page.total)} of {page.total}
          </span>
          <div className="flex gap-1">
            <button
              type="button"
              disabled={!hasPrev}
              onClick={() => onPageChange(Math.max(0, page.offset - page.limit))}
              aria-label="Newer activity"
              className="p-1.5 rounded-md border border-[#E5E7EB] dark:border-white/10 disabled:opacity-40 hover:bg-[#F1F5F9] dark:hover:bg-white/[0.06] cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!hasNext}
              onClick={() => onPageChange(page.offset + page.limit)}
              aria-label="Older activity"
              className="p-1.5 rounded-md border border-[#E5E7EB] dark:border-white/10 disabled:opacity-40 hover:bg-[#F1F5F9] dark:hover:bg-white/[0.06] cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
