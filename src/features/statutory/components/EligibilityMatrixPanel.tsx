// ==============================================================================
// JK-PAYROLL (PAYPULSE): EMPLOYMENT TYPE ELIGIBILITY MATRIX PANEL
// File: src/features/statutory/components/EligibilityMatrixPanel.tsx
// ==============================================================================

import React, { useState } from 'react';
import type { EligibilityMatrixResponse } from '../services/statutory.client.js';
import { upsertEligibilityEntry } from '../services/statutory.client.js';

interface EligibilityMatrixPanelProps {
  matrix: EligibilityMatrixResponse | null;
  canEdit: boolean;
  onMatrixUpdated: (updated: EligibilityMatrixResponse) => void;
}

export const EligibilityMatrixPanel: React.FC<EligibilityMatrixPanelProps> = ({
  matrix,
  canEdit,
  onMatrixUpdated,
}) => {
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!matrix) {
    return (
      <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
        Loading employment eligibility matrix...
      </div>
    );
  }

  const findOverride = (ruleCode: string, empType: string) =>
    matrix.overrides.find(
      (o) => o.ruleCode === ruleCode && o.employmentType === empType
    );

  const handleToggle = async (
    ruleCode: string,
    empType: string,
    nextEe: boolean,
    nextEr: boolean
  ) => {
    if (!canEdit) return;
    const key = `${ruleCode}:${empType}`;
    setSavingKey(key);
    setError(null);
    try {
      const updated = await upsertEligibilityEntry({
        ruleCode,
        employmentType: empType,
        applyEeShare: nextEe,
        applyErShare: nextEr,
      });
      onMatrixUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update eligibility');
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Employment Type Eligibility Matrix ({matrix.countryCode} · {matrix.sector})
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure employee (EE) and employer (ER) share applicability per employment type. Unconfigured rows inherit default rule contribution modes.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-100/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 uppercase tracking-wider">
            <tr>
              <th className="px-4 py-2.5">Rule</th>
              <th className="px-4 py-2.5">Employment Type</th>
              <th className="px-4 py-2.5">EE Share</th>
              <th className="px-4 py-2.5">ER Share</th>
              <th className="px-4 py-2.5">Configuration Source</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/70 bg-white dark:bg-slate-900">
            {matrix.rules.flatMap((rule) =>
              matrix.employmentTypes.map((empType) => {
                const override = findOverride(rule.code, empType);
                const modeAllowsEe = rule.contributionMode !== 'EMPLOYER_ONLY';
                const modeAllowsEr = rule.contributionMode !== 'EMPLOYEE_ONLY';
                const eeActive = override ? override.applyEeShare && modeAllowsEe : modeAllowsEe;
                const erActive = override ? override.applyErShare && modeAllowsEr : modeAllowsEr;
                const rowKey = `${rule.code}:${empType}`;
                const isSaving = savingKey === rowKey;

                return (
                  <tr key={rowKey} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      <span className="font-mono text-slate-600 dark:text-slate-300 mr-2">{rule.code}</span>
                      {rule.name}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">
                      {empType}
                    </td>
                    <td className="px-4 py-2.5">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={eeActive}
                          disabled={!canEdit || !modeAllowsEe || isSaving}
                          onChange={(e) => handleToggle(rule.code, empType, e.target.checked, erActive)}
                          className="rounded border-slate-300 dark:border-slate-600"
                        />
                        <span>{modeAllowsEe ? (eeActive ? 'On' : 'Off') : 'N/A'}</span>
                      </label>
                    </td>
                    <td className="px-4 py-2.5">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={erActive}
                          disabled={!canEdit || !modeAllowsEr || isSaving}
                          onChange={(e) => handleToggle(rule.code, empType, eeActive, e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-600"
                        />
                        <span>{modeAllowsEr ? (erActive ? 'On' : 'Off') : 'N/A'}</span>
                      </label>
                    </td>
                    <td className="px-4 py-2.5">
                      {override ? (
                        <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">
                          Organization Override
                        </span>
                      ) : (
                        <span className="text-slate-500 dark:text-slate-400">Inherited Default</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
