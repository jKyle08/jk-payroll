// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY & TAX TABLES ADMIN SCREEN
// File: src/features/statutory/components/StatutoryTablesMain.tsx
// Balanced Glossy Graphite design system — zero hardcoded statutory rates.
// ==============================================================================

import React, { useState, useEffect, useCallback } from 'react';
import {
  Scale,
  Copy,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  Filter,
  SlidersHorizontal,
  Lock,
  Power,
} from 'lucide-react';
import { Button } from '../../../client/components/ui/Button.js';
import { ConfirmDialog } from '../../../client/components/ui/ConfirmDialog.js';
import { useAuth } from '../../auth/hooks/use-auth.js';
import type { CalculationMethod, StatutoryRule, StatutorySector } from '../types.js';
import {
  customizeStatutoryRule,
  fetchEligibilityMatrix,
  fetchStatutoryRuleHistory,
  fetchStatutoryRules,
  setStatutoryRuleStatus,
  type EligibilityMatrixResponse,
} from '../services/statutory.client.js';
import { BracketEditorGrid } from './BracketEditorGrid.js';
import { EligibilityMatrixPanel } from './EligibilityMatrixPanel.js';
import { RuleVersionHistoryPanel } from './RuleVersionHistoryPanel.js';

type ActiveTab = 'rules' | 'eligibility';

export const StatutoryTablesMain: React.FC = () => {
  const { user } = useAuth();
  const canEdit = Boolean(user?.isSuperAdmin || user?.isTenantAdmin || user?.isOrganizationOwner);

  const [activeTab, setActiveTab] = useState<ActiveTab>('rules');
  const [rules, setRules] = useState<StatutoryRule[]>([]);
  const [selectedRule, setSelectedRule] = useState<StatutoryRule | null>(null);
  const [ruleHistory, setRuleHistory] = useState<StatutoryRule[]>([]);
  const [eligibilityMatrix, setEligibilityMatrix] = useState<EligibilityMatrixResponse | null>(null);

  // Filters
  const [countryFilter, setCountryFilter] = useState('');
  const [sectorFilter, setSectorFilter] = useState<StatutorySector | ''>('');
  const [codeFilter, setCodeFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState<CalculationMethod | ''>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE' | 'SCHEDULED' | 'HISTORICAL'>('ALL');
  const [effectiveDateFilter, setEffectiveDateFilter] = useState('');

  // UI States
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [customizeTarget, setCustomizeTarget] = useState<StatutoryRule | null>(null);
  const [isCustomizing, setIsCustomizing] = useState(false);

  const loadRules = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await fetchStatutoryRules({
        countryCode: countryFilter || undefined,
        sector: sectorFilter || undefined,
        code: codeFilter || undefined,
        calculationMethod: methodFilter || undefined,
        status: statusFilter,
        effectiveDate: effectiveDateFilter || undefined,
      });
      setRules(data);
      setSelectedRule((prev) => {
        if (prev) {
          const refreshed = data.find((r) => r.id === prev.id);
          if (refreshed) return refreshed;
        }
        return data[0] ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load statutory rules');
    } finally {
      setIsLoading(false);
    }
  }, [countryFilter, sectorFilter, codeFilter, methodFilter, statusFilter, effectiveDateFilter]);

  const loadEligibility = useCallback(async () => {
    try {
      const data = await fetchEligibilityMatrix();
      setEligibilityMatrix(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load eligibility matrix');
    }
  }, []);

  useEffect(() => {
    loadRules();
  }, [loadRules]);

  useEffect(() => {
    if (activeTab === 'eligibility') {
      loadEligibility();
    }
  }, [activeTab, loadEligibility]);

  useEffect(() => {
    if (!selectedRule) {
      setRuleHistory([]);
      return;
    }
    fetchStatutoryRuleHistory(selectedRule.id)
      .then(setRuleHistory)
      .catch(() => setRuleHistory([]));
  }, [selectedRule]);

  const handleConfirmCustomize = async () => {
    if (!customizeTarget) return;
    setIsCustomizing(true);
    setError(null);
    try {
      const created = await customizeStatutoryRule(customizeTarget.id);
      setCustomizeTarget(null);
      await loadRules();
      setSelectedRule(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to customize rule');
    } finally {
      setIsCustomizing(false);
    }
  };

  const handleToggleStatus = async (rule: StatutoryRule) => {
    if (!canEdit || rule.organizationId === null) return;
    try {
      const updated = await setStatutoryRuleStatus(rule.id, !rule.isActive);
      await loadRules();
      setSelectedRule(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update rule status');
    }
  };

  const today = new Date().toISOString().slice(0, 10);
  const getLifecycleLabel = (r: StatutoryRule) => {
    if (!r.isActive) return 'Inactive';
    if (r.effectiveTo && r.effectiveTo < today) return 'Historical';
    if (r.effectiveFrom > today) return 'Scheduled';
    return 'Active';
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center shadow-sm">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              Statutory &amp; Tax Tables
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Multi-country, multi-sector statutory contribution schedules, progressive tax tables, and employment eligibility.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('rules')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                activeTab === 'rules'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Rules &amp; Brackets
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('eligibility')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${
                activeTab === 'eligibility'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Employment Eligibility
            </button>
          </div>

          <Button variant="secondary" size="sm" onClick={activeTab === 'rules' ? loadRules : loadEligibility}>
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/90 dark:bg-rose-950/40 p-4 text-sm text-rose-700 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      {activeTab === 'eligibility' ? (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white/90 dark:bg-slate-900/90 p-5 shadow-sm">
          <EligibilityMatrixPanel
            matrix={eligibilityMatrix}
            canEdit={canEdit}
            onMatrixUpdated={setEligibilityMatrix}
          />
        </div>
      ) : (
        <>
          {/* Filter Bar */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white/90 dark:bg-slate-900/90 p-4 shadow-sm">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
              <Filter className="w-3.5 h-3.5" />
              Filter Statutory Schedules
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <input
                type="text"
                placeholder="Country (e.g. PH)"
                maxLength={2}
                value={countryFilter}
                onChange={(e) => setCountryFilter(e.target.value.toUpperCase())}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
              <select
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value as StatutorySector | '')}
                aria-label="Filter by sector"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              >
                <option value="">All Sectors</option>
                <option value="PRIVATE">Private</option>
                <option value="GOVERNMENT">Government</option>
                <option value="ALL">All (Universal)</option>
              </select>
              <input
                type="text"
                placeholder="Rule Code (e.g. SSS)"
                value={codeFilter}
                onChange={(e) => setCodeFilter(e.target.value.toUpperCase())}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
              <select
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value as CalculationMethod | '')}
                aria-label="Filter by calculation method"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              >
                <option value="">All Methods</option>
                <option value="PERCENTAGE_CAPPED">Percentage Capped</option>
                <option value="BRACKET_MSC">Bracket MSC</option>
                <option value="PROGRESSIVE_TAX">Progressive Tax</option>
                <option value="FLAT_AMOUNT">Flat Amount</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(
                    e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE' | 'SCHEDULED' | 'HISTORICAL'
                  )
                }
                aria-label="Filter by status"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="SCHEDULED">Scheduled</option>
                <option value="HISTORICAL">Historical</option>
                <option value="INACTIVE">Inactive</option>
              </select>
              <input
                type="date"
                aria-label="Filter by effective date"
                value={effectiveDateFilter}
                onChange={(e) => setEffectiveDateFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          {/* Master-Detail Layout */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Rule List */}
            <div className="xl:col-span-5 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white/90 dark:bg-slate-900/90 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Statutory Rules ({rules.length})
                </h2>
              </div>

              {isLoading ? (
                <div className="p-8 text-center text-sm text-slate-500">Loading statutory schedules...</div>
              ) : rules.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No statutory rules match the selected filters.
                </div>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-700/70 max-h-[680px] overflow-y-auto">
                  {rules.map((rule) => {
                    const isSelected = selectedRule?.id === rule.id;
                    const isSystem = rule.organizationId === null;
                    const lifecycle = getLifecycleLabel(rule);
                    return (
                      <button
                        key={rule.id}
                        type="button"
                        onClick={() => setSelectedRule(rule)}
                        className={`w-full text-left px-4 py-3.5 transition-colors ${
                          isSelected
                            ? 'bg-slate-100/90 dark:bg-slate-800/90'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {rule.code}
                              </span>
                              <span className="text-xs text-slate-500">v{rule.versionNumber}</span>
                            </div>
                            <p className="text-sm font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                              {rule.name}
                            </p>
                          </div>
                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                              isSystem
                                ? 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'
                                : 'border-slate-900 dark:border-slate-200 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                            }`}
                          >
                            {isSystem ? 'System Default' : 'Customized'}
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>{rule.countryCode} · {rule.sector}</span>
                          <span>{rule.calculationMethod}</span>
                          <span>{rule.contributionMode}</span>
                          <span>Eff. {rule.effectiveFrom}</span>
                          <span className="font-medium text-slate-700 dark:text-slate-300">{lifecycle}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Rule Detail & Brackets */}
            <div className="xl:col-span-7 space-y-6">
              {selectedRule ? (
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white/90 dark:bg-slate-900/90 p-5 shadow-sm space-y-6">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200/80 dark:border-slate-700/80 pb-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
                          {selectedRule.name}
                        </h2>
                        <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {selectedRule.code} · v{selectedRule.versionNumber}
                        </span>
                      </div>
                      {selectedRule.description && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          {selectedRule.description}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {selectedRule.organizationId === null ? (
                        canEdit && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => setCustomizeTarget(selectedRule)}
                          >
                            <Copy className="w-3.5 h-3.5 mr-1.5" />
                            Customize for Organization
                          </Button>
                        )
                      ) : (
                        canEdit && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => handleToggleStatus(selectedRule)}
                          >
                            <Power className="w-3.5 h-3.5 mr-1.5" />
                            {selectedRule.isActive ? 'Deactivate' : 'Activate'}
                          </Button>
                        )
                      )}
                    </div>
                  </div>

                  {selectedRule.organizationId === null && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 p-3 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <Lock className="w-4 h-4 shrink-0 text-slate-500" />
                      <span>
                        System default schedules are read-only. Click <strong>Customize for Organization</strong> to create an organization-owned copy via copy-on-write.
                      </span>
                    </div>
                  )}

                  {/* Metadata Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div className="rounded-lg border border-slate-200/70 dark:border-slate-700/70 p-2.5">
                      <span className="text-slate-500 block">Salary Base</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {selectedRule.salaryBaseType}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200/70 dark:border-slate-700/70 p-2.5">
                      <span className="text-slate-500 block">Cutoff Schedule</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {selectedRule.deductionSchedule}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200/70 dark:border-slate-700/70 p-2.5">
                      <span className="text-slate-500 block">Computation Order</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        #{selectedRule.computationOrder}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200/70 dark:border-slate-700/70 p-2.5">
                      <span className="text-slate-500 block">Tax Deductible (EE)</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {selectedRule.isTaxDeductible ? 'Yes (Reduces Taxable Income)' : 'No'}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200/70 dark:border-slate-700/70 p-2.5">
                      <span className="text-slate-500 block">Effective Period</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {selectedRule.effectiveFrom} → {selectedRule.effectiveTo ?? 'Open'}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200/70 dark:border-slate-700/70 p-2.5">
                      <span className="text-slate-500 block">Rates / Caps</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {selectedRule.calculationMethod === 'PERCENTAGE_CAPPED'
                          ? `EE ${(selectedRule.eeRate * 100).toFixed(2)}% / ER ${(selectedRule.erRate * 100).toFixed(2)}%`
                          : selectedRule.calculationMethod === 'FLAT_AMOUNT'
                          ? `EE ${selectedRule.flatEeAmount} / ER ${selectedRule.flatErAmount}`
                          : `${selectedRule.brackets.length} bracket(s)`}
                      </span>
                    </div>
                  </div>

                  {/* Authoritative Source */}
                  {selectedRule.sourceReference && (
                    <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                        <ShieldCheck className="w-4 h-4 text-slate-500 shrink-0" />
                        <span>
                          <strong>Official Source:</strong> {selectedRule.sourceReference}
                          {selectedRule.verifiedAt ? ` (Verified ${selectedRule.verifiedAt})` : ''}
                        </span>
                      </div>
                      {selectedRule.sourceUrl && (
                        <a
                          href={selectedRule.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 underline"
                        >
                          Reference <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  )}

                  {/* Inline Bracket Editor + CSV */}
                  <BracketEditorGrid
                    rule={selectedRule}
                    canEdit={canEdit}
                    onRuleUpdated={(updated) => {
                      setSelectedRule(updated);
                      loadRules();
                    }}
                  />

                  {/* Version History */}
                  <RuleVersionHistoryPanel
                    history={ruleHistory}
                    selectedRuleId={selectedRule.id}
                    onSelectVersion={setSelectedRule}
                  />
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white/90 dark:bg-slate-900/90 p-10 text-center text-sm text-slate-500">
                  Select a statutory rule from the list to inspect its formula, brackets, and version history.
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Copy-on-Write Customize Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(customizeTarget)}
        onClose={() => setCustomizeTarget(null)}
        onConfirm={handleConfirmCustomize}
        title="Customize System Default Rule"
        description={
          customizeTarget
            ? `This will create an organization-owned copy of "${customizeTarget.name}" (${customizeTarget.code}) along with all ${customizeTarget.brackets.length} bracket(s). The platform system default will remain unchanged.`
            : ''
        }
        confirmLabel={isCustomizing ? 'Creating Copy...' : 'Create Organization Copy'}
        isLoading={isCustomizing}
      />
    </div>
  );
};

export default StatutoryTablesMain;
