// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY RULE VERSION HISTORY PANEL
// File: src/features/statutory/components/RuleVersionHistoryPanel.tsx
// ==============================================================================

import React from 'react';
import { History, Lock } from 'lucide-react';
import type { StatutoryRule } from '../types.js';

interface RuleVersionHistoryPanelProps {
  history: StatutoryRule[];
  selectedRuleId: string;
  onSelectVersion: (rule: StatutoryRule) => void;
}

export const RuleVersionHistoryPanel: React.FC<RuleVersionHistoryPanelProps> = ({
  history,
  selectedRuleId,
  onSelectVersion,
}) => {
  const today = new Date().toISOString().slice(0, 10);

  const getStatusLabel = (r: StatutoryRule): string => {
    if (!r.isActive) return 'Inactive';
    if (r.effectiveTo && r.effectiveTo < today) return 'Historical';
    if (r.effectiveFrom > today) return 'Scheduled';
    return 'Active';
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <History className="w-4 h-4 text-slate-500" />
        <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Rule Version History ({history.length})
        </h4>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-100/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 uppercase tracking-wider">
            <tr>
              <th className="px-3 py-2">Version</th>
              <th className="px-3 py-2">Scope</th>
              <th className="px-3 py-2">Effective From</th>
              <th className="px-3 py-2">Effective To</th>
              <th className="px-3 py-2">Created</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Finalized Payslips</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/70 bg-white dark:bg-slate-900">
            {history.map((v) => {
              const isSelected = v.id === selectedRuleId;
              return (
                <tr
                  key={v.id}
                  onClick={() => onSelectVersion(v)}
                  className={`cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-slate-100 dark:bg-slate-800/80'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <td className="px-3 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    v{v.versionNumber}
                  </td>
                  <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                    {v.organizationId === null ? 'System Default' : 'Customized'}
                  </td>
                  <td className="px-3 py-2 font-mono">{v.effectiveFrom}</td>
                  <td className="px-3 py-2 font-mono">{v.effectiveTo ?? 'Open'}</td>
                  <td className="px-3 py-2 text-slate-500">
                    {v.createdAt ? v.createdAt.slice(0, 10) : '—'}
                  </td>
                  <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200">
                    {getStatusLabel(v)}
                  </td>
                  <td className="px-3 py-2">
                    {v.isUsedInFinalizedPayslips ? (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium">
                        <Lock className="w-3 h-3" />
                        Locked (Used)
                      </span>
                    ) : (
                      <span className="text-slate-400">Not Used</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
