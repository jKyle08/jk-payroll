// ==============================================================================
// PAYPULSE: DASHBOARD QUICK ACTIONS / SHORTCUTS
// Callers pass only actions the principal is authorized for AND whose routes exist.
// Naming: New [Entity] (standalone) / Add [Entity] (related) / Assign [Entity] (relationship).
// File: src/features/dashboard/components/DashboardQuickActions.tsx
// ==============================================================================

import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Card } from '../../../client/components/ui/Card.js';

export interface DashboardAction {
  id: string;
  label: string;
  description: string;
  path: string;
  icon: React.ReactNode;
}

export const DashboardQuickActions: React.FC<{ title: string; actions: DashboardAction[] }> = ({ title, actions }) => {
  const navigate = useNavigate();
  if (actions.length === 0) return null;
  return (
    <Card className="p-5">
      <h2 className="text-sm font-bold tracking-tight text-[#111827] dark:text-[#F8FAFC] mb-4">{title}</h2>
      <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2">
        {actions.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              onClick={() => navigate(a.path)}
              className="group w-full flex items-center gap-3 p-3 rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#F8FAFC] dark:bg-[#141924] hover:border-slate-300 dark:hover:border-white/20 hover:bg-white dark:hover:bg-[#202637] text-left transition-colors cursor-pointer"
            >
              <span className="w-8 h-8 rounded-lg bg-white dark:bg-white/[0.05] border border-[#E5E7EB] dark:border-white/10 text-[#64748B] dark:text-[#94A3B8] flex items-center justify-center flex-shrink-0">
                {a.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold text-[#111827] dark:text-[#F8FAFC] truncate">{a.label}</span>
                <span className="block text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">{a.description}</span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#94A3B8] group-hover:text-[#111827] dark:group-hover:text-white flex-shrink-0" />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
};
