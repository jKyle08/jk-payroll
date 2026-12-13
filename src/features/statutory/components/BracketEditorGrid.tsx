// ==============================================================================
// JK-PAYROLL (PAYPULSE): INLINE EDITABLE BRACKET GRID & CSV IMPORT/EXPORT
// File: src/features/statutory/components/BracketEditorGrid.tsx
// ==============================================================================

import React, { useState, useEffect } from 'react';
import {
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Download,
  Upload,
  Save,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { Button } from '../../../client/components/ui/Button.js';
import type { StatutoryBracketInput, StatutoryRule } from '../types.js';
import {
  validateBracketSet,
  type BracketValidationIssue,
} from '../statutory-validation.js';
import {
  downloadBracketCsvTemplate,
  exportStatutoryBracketsCsv,
  importStatutoryBracketsCsv,
  replaceStatutoryBrackets,
  type CsvImportResponse,
} from '../services/statutory.client.js';

interface BracketEditorGridProps {
  rule: StatutoryRule;
  canEdit: boolean;
  onRuleUpdated: (updated: StatutoryRule) => void;
}

export const BracketEditorGrid: React.FC<BracketEditorGridProps> = ({
  rule,
  canEdit,
  onRuleUpdated,
}) => {
  const isReadOnly = !canEdit || rule.organizationId === null;
  const supportsBrackets =
    rule.calculationMethod === 'BRACKET_MSC' || rule.calculationMethod === 'PROGRESSIVE_TAX';

  const [rows, setRows] = useState<StatutoryBracketInput[]>([]);
  const [issues, setIssues] = useState<BracketValidationIssue[]>([]);
  const [newEffectiveFrom, setNewEffectiveFrom] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // CSV Import state
  const [showCsvPanel, setShowCsvPanel] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [csvPreview, setCsvPreview] = useState<CsvImportResponse | null>(null);

  useEffect(() => {
    setRows(
      rule.brackets.map((b) => ({
        sortOrder: b.sortOrder,
        minAmount: b.minAmount,
        maxAmount: b.maxAmount,
        creditedBase: b.creditedBase,
        eeRate: b.eeRate,
        eeFixed: b.eeFixed,
        erRate: b.erRate,
        erFixed: b.erFixed,
      }))
    );
    setIssues([]);
    setStatusMessage(null);
    setErrorMessage(null);
    setCsvPreview(null);
  }, [rule]);

  if (!supportsBrackets) {
    return (
      <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/40 p-4 text-sm text-slate-600 dark:text-slate-300">
        This rule uses <span className="font-semibold">{rule.calculationMethod}</span> and does not use salary brackets.
      </div>
    );
  }

  const updateRow = (index: number, field: keyof StatutoryBracketInput, raw: string) => {
    setRows((prev) => {
      const next = [...prev];
      const current = { ...next[index] };
      if (field === 'maxAmount' || field === 'creditedBase') {
        current[field] = raw.trim() === '' ? null : Number(raw);
      } else {
        current[field] = Number(raw || 0);
      }
      next[index] = current;
      return next;
    });
  };

  const addRow = () => {
    const last = rows[rows.length - 1];
    const nextMin =
      last && last.maxAmount !== null
        ? rule.calculationMethod === 'BRACKET_MSC'
          ? Number((last.maxAmount + 0.01).toFixed(2))
          : last.maxAmount
        : 0;
    setRows((prev) => [
      ...prev,
      {
        sortOrder: prev.length + 1,
        minAmount: nextMin,
        maxAmount: null,
        creditedBase: rule.calculationMethod === 'BRACKET_MSC' ? Math.max(nextMin, 5000) : null,
        eeRate: last?.eeRate ?? 0,
        eeFixed: 0,
        erRate: last?.erRate ?? 0,
        erFixed: last?.erFixed ?? 0,
      },
    ]);
  };

  const removeRow = (index: number) => {
    setRows((prev) =>
      prev.filter((_, i) => i !== index).map((r, idx) => ({ ...r, sortOrder: idx + 1 }))
    );
  };

  const moveRow = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    setRows((prev) => {
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next.map((r, idx) => ({ ...r, sortOrder: idx + 1 }));
    });
  };

  const handleSave = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const validationIssues = validateBracketSet(rule.calculationMethod, rule.contributionMode, rows);
    setIssues(validationIssues);
    if (validationIssues.length > 0) return;

    if (rule.isUsedInFinalizedPayslips && !newEffectiveFrom) {
      setErrorMessage(
        'This rule is referenced by finalized payslips. Specify a New Effective From date to create a new version.'
      );
      return;
    }

    setIsSaving(true);
    try {
      const updated = await replaceStatutoryBrackets(
        rule.id,
        rows,
        rule.isUsedInFinalizedPayslips ? newEffectiveFrom : undefined
      );
      setStatusMessage('Brackets saved atomically.');
      onRuleUpdated(updated);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save brackets');
    } finally {
      setIsSaving(false);
    }
  };

  const triggerDownload = (content: string, filename: string) => {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = async () => {
    try {
      const csv = await exportStatutoryBracketsCsv(rule.id);
      triggerDownload(csv, `${rule.countryCode}_${rule.code}_v${rule.versionNumber}_brackets.csv`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      const csv = await downloadBracketCsvTemplate();
      triggerDownload(csv, 'statutory_brackets_template.csv');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Template download failed');
    }
  };

  const handleCsvPreview = async () => {
    setErrorMessage(null);
    try {
      const res = await importStatutoryBracketsCsv(rule.id, csvText, true);
      setCsvPreview(res);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'CSV preview failed');
    }
  };

  const handleCsvConfirmImport = async () => {
    if (!csvPreview?.valid) return;
    if (rule.isUsedInFinalizedPayslips && !newEffectiveFrom) {
      setErrorMessage('Specify a New Effective From date to version this finalized rule.');
      return;
    }
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const res = await importStatutoryBracketsCsv(
        rule.id,
        csvText,
        false,
        rule.isUsedInFinalizedPayslips ? newEffectiveFrom : undefined
      );
      if (res.saved && res.rule) {
        setShowCsvPanel(false);
        setCsvText('');
        setCsvPreview(null);
        setStatusMessage(`Imported ${res.previewRows.length} brackets atomically.`);
        onRuleUpdated(res.rule);
      } else {
        setCsvPreview(res);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'CSV import failed');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Bracket Schedule ({rows.length} rows)
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {rule.calculationMethod === 'BRACKET_MSC'
              ? 'Closed intervals [min, max] mapping compensation to credited Monthly Salary Credit (MSC).'
              : 'Half-open progressive intervals [min, max) with marginal EE tax rates.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={handleDownloadTemplate}>
            <FileSpreadsheet className="w-3.5 h-3.5 mr-1.5" />
            Template
          </Button>
          <Button variant="secondary" size="sm" onClick={handleExportCsv}>
            <Download className="w-3.5 h-3.5 mr-1.5" />
            Export CSV
          </Button>
          {!isReadOnly && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setShowCsvPanel((v) => !v)}>
                <Upload className="w-3.5 h-3.5 mr-1.5" />
                Import CSV
              </Button>
              <Button variant="secondary" size="sm" onClick={addRow}>
                <Plus className="w-3.5 h-3.5 mr-1.5" />
                Add Bracket
              </Button>
              <Button variant="primary" size="sm" onClick={handleSave} disabled={isSaving}>
                <Save className="w-3.5 h-3.5 mr-1.5" />
                {isSaving ? 'Saving...' : 'Save Brackets'}
              </Button>
            </>
          )}
        </div>
      </div>

      {!isReadOnly && rule.isUsedInFinalizedPayslips && (
        <div className="rounded-lg border border-amber-300/70 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-900 dark:text-amber-200">
            <span className="font-semibold">Finalized Rule Protection:</span> Saving will close the current version on the preceding day and create v{rule.versionNumber + 1}.
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
            New Effective From:
            <input
              type="date"
              value={newEffectiveFrom}
              onChange={(e) => setNewEffectiveFrom(e.target.value)}
              className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-xs"
            />
          </label>
        </div>
      )}

      {showCsvPanel && !isReadOnly && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/50 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              CSV Bracket Import (Atomic Replace)
            </span>
            <input
              type="file"
              accept=".csv,text/csv"
              aria-label="Upload CSV file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                file.text().then(setCsvText);
              }}
              className="text-xs text-slate-600 dark:text-slate-300"
            />
          </div>
          <textarea
            rows={5}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="sort_order,min_amount,max_amount,credited_base,ee_rate,ee_fixed,er_rate,er_fixed"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 font-mono text-xs text-slate-800 dark:text-slate-100"
          />
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={handleCsvPreview} disabled={!csvText.trim()}>
              Validate &amp; Preview
            </Button>
            {csvPreview?.valid && (
              <Button variant="primary" size="sm" onClick={handleCsvConfirmImport} disabled={isSaving}>
                Confirm &amp; Import {csvPreview.previewRows.length} Rows
              </Button>
            )}
          </div>
          {csvPreview && !csvPreview.valid && (
            <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-1">
              <p className="text-xs font-semibold text-rose-800 dark:text-rose-200">
                CSV Validation Errors ({csvPreview.errors.length})
              </p>
              {csvPreview.errors.map((err, idx) => (
                <p key={idx} className="text-xs text-rose-700 dark:text-rose-300">
                  Row {err.rowIndex} ({err.field}): {err.message}
                </p>
              ))}
            </div>
          )}
          {csvPreview?.valid && (
            <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 text-xs text-emerald-800 dark:text-emerald-200">
              Preview valid: {csvPreview.previewRows.length} brackets ready. Click &ldquo;Confirm &amp; Import&rdquo; to replace all brackets atomically.
            </div>
          )}
        </div>
      )}

      {issues.length > 0 && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40 p-3 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4" />
            Bracket Validation Issues
          </div>
          {issues.map((issue, idx) => (
            <p key={idx} className="text-xs text-rose-700 dark:text-rose-300">
              Row {issue.rowIndex} ({issue.field}): {issue.message}
            </p>
          ))}
        </div>
      )}

      {errorMessage && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300">
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/30 p-3 flex items-center gap-1.5 text-xs text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="w-4 h-4" />
          {statusMessage}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-100/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 uppercase tracking-wider">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Min Amount</th>
              <th className="px-3 py-2">Max Amount</th>
              <th className="px-3 py-2">Credited Base</th>
              <th className="px-3 py-2">EE Rate</th>
              <th className="px-3 py-2">EE Fixed</th>
              <th className="px-3 py-2">ER Rate</th>
              <th className="px-3 py-2">ER Fixed</th>
              {!isReadOnly && <th className="px-3 py-2 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/70 bg-white dark:bg-slate-900">
            {rows.map((row, idx) => (
              <tr key={`${row.sortOrder}-${idx}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="px-3 py-2 font-mono text-slate-500">{row.sortOrder}</td>
                <td className="px-3 py-2">
                  {isReadOnly ? (
                    <span className="font-mono">{row.minAmount.toLocaleString()}</span>
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      value={row.minAmount}
                      onChange={(e) => updateRow(idx, 'minAmount', e.target.value)}
                      className="w-24 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono"
                    />
                  )}
                </td>
                <td className="px-3 py-2">
                  {isReadOnly ? (
                    <span className="font-mono">{row.maxAmount === null ? '∞' : row.maxAmount.toLocaleString()}</span>
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Open"
                      value={row.maxAmount ?? ''}
                      onChange={(e) => updateRow(idx, 'maxAmount', e.target.value)}
                      className="w-24 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono"
                    />
                  )}
                </td>
                <td className="px-3 py-2">
                  {isReadOnly ? (
                    <span className="font-mono">{row.creditedBase === null ? '—' : row.creditedBase.toLocaleString()}</span>
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      placeholder="—"
                      value={row.creditedBase ?? ''}
                      onChange={(e) => updateRow(idx, 'creditedBase', e.target.value)}
                      className="w-24 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono"
                    />
                  )}
                </td>
                <td className="px-3 py-2">
                  {isReadOnly ? (
                    <span className="font-mono">{(row.eeRate * 100).toFixed(2)}%</span>
                  ) : (
                    <input
                      type="number"
                      step="0.0001"
                      value={row.eeRate}
                      onChange={(e) => updateRow(idx, 'eeRate', e.target.value)}
                      className="w-20 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono"
                    />
                  )}
                </td>
                <td className="px-3 py-2">
                  {isReadOnly ? (
                    <span className="font-mono">{row.eeFixed.toLocaleString()}</span>
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      value={row.eeFixed}
                      onChange={(e) => updateRow(idx, 'eeFixed', e.target.value)}
                      className="w-20 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono"
                    />
                  )}
                </td>
                <td className="px-3 py-2">
                  {isReadOnly ? (
                    <span className="font-mono">{(row.erRate * 100).toFixed(2)}%</span>
                  ) : (
                    <input
                      type="number"
                      step="0.0001"
                      value={row.erRate}
                      onChange={(e) => updateRow(idx, 'erRate', e.target.value)}
                      className="w-20 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono"
                    />
                  )}
                </td>
                <td className="px-3 py-2">
                  {isReadOnly ? (
                    <span className="font-mono">{row.erFixed.toLocaleString()}</span>
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      value={row.erFixed}
                      onChange={(e) => updateRow(idx, 'erFixed', e.target.value)}
                      className="w-20 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono"
                    />
                  )}
                </td>
                {!isReadOnly && (
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => moveRow(idx, -1)}
                      disabled={idx === 0}
                      aria-label="Move bracket up"
                      className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveRow(idx, 1)}
                      disabled={idx === rows.length - 1}
                      aria-label="Move bracket down"
                      className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeRow(idx)}
                      aria-label="Remove bracket"
                      className="p-1 text-rose-500 hover:text-rose-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
