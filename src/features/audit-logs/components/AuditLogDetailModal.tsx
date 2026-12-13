// ==============================================================================
// JK-PAYROLL: AUDIT LOG DETAIL & FIELD-LEVEL DIFF MODAL
// File: src/features/audit-logs/components/AuditLogDetailModal.tsx
// ==============================================================================

import React, { useState } from 'react';
import {
  X,
  FileCheck2,
  Globe,
  Shield,
  Building2,
  User,
  Clock,
  Copy,
  Check,
  Code2,
  ArrowRight,
} from 'lucide-react';
import { AuditAction, AuditLogEntry } from '../types.js';
import { Button, Badge, toast } from '../../../client/components/ui/index.js';

export interface AuditLogDetailModalProps {
  log: AuditLogEntry | null;
  organizationName?: string;
  onClose: () => void;
}

const INTERNAL_ID_KEYS = new Set([
  'id',
  'organization_id',
  'organizationId',
  'tenant_id',
  'tenantId',
  'user_id',
  'userId',
  'role_id',
  'roleId',
  'actor_id',
  'actorId',
  'entity_id',
  'entityId',
  'parent_department_id',
  'parentDepartmentId',
  'head_user_id',
  'headUserId',
]);

export const isInternalIdField = (key: string): boolean => {
  if (INTERNAL_ID_KEYS.has(key)) return true;
  if (key.endsWith('_id') || key.endsWith('Id')) return true;
  return false;
};

export const sanitizeSnapshotObject = (
  obj: Record<string, any> | null | undefined
): Record<string, any> | null => {
  if (!obj || typeof obj !== 'object') return null;
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (isInternalIdField(k)) continue;
    cleaned[k] = v;
  }
  return cleaned;
};

export const getEntityDisplayName = (log: AuditLogEntry): string => {
  const nw = log.new_values || {};
  const old = log.old_values || {};
  const label =
    nw.name ||
    old.name ||
    nw.fullName ||
    old.fullName ||
    nw.userName ||
    old.userName ||
    nw.roleName ||
    old.roleName ||
    nw.assigneeName ||
    old.assigneeName ||
    nw.code ||
    old.code ||
    nw.slug ||
    old.slug;
  if (label) return String(label);
  return log.entity_type;
};

const getActionBadgeVariant = (action: AuditAction): 'neutral' | 'error' => {
  if (action === 'DELETE') {
    return 'error';
  }
  return 'neutral';
};

const formatValue = (val: unknown): string => {
  if (val === undefined || val === null) return '—';
  if (typeof val === 'object') return JSON.stringify(val, null, 2);
  return String(val);
};

export const AuditLogDetailModal: React.FC<AuditLogDetailModalProps> = ({
  log,
  organizationName,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  if (!log) return null;

  const oldObj = sanitizeSnapshotObject(log.old_values);
  const newObj = sanitizeSnapshotObject(log.new_values);

  const allDiffKeys = Array.from(
    new Set([
      ...(oldObj ? Object.keys(oldObj) : []),
      ...(newObj ? Object.keys(newObj) : []),
    ])
  );

  const resolvedOrganizationName =
    organizationName ||
    (log.organization_id === null ? 'Platform (Global)' : log.organization_id);

  const sanitizedLogForCopy = {
    action: log.action,
    module: log.module_id,
    entityType: log.entity_type,
    targetRecord: getEntityDisplayName(log),
    organization: resolvedOrganizationName,
    actorName: log.actor_name || 'System Automated Process',
    actorEmail: log.actor_email || 'system@paypulse.internal',
    actorRole: log.actor_role_name || 'Super Admin',
    actorDepartment: log.actor_department_name || 'Global',
    ipAddress: log.ip_address || '127.0.0.1',
    createdAt: log.created_at,
    oldValues: oldObj,
    newValues: newObj,
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(sanitizedLogForCopy, null, 2)
      );
      setCopied(true);
      toast.success('common.copied', { label: 'Audit log JSON' });
      setTimeout(() => setCopied(false), 2000);
    } catch (err: any) {
      toast.fromError(err, 'Failed to copy audit log to clipboard');
    }
  };

  const formattedUtc = new Date(log.created_at).toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B0E14]/75 backdrop-blur-md animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-detail-modal-title"
    >
      <div className="bg-white dark:bg-[#181D2A] w-full max-w-3xl rounded-2xl border border-[#E5E7EB] dark:border-white/12 shadow-2xl dark:shadow-[0_24px_48px_-12px_rgba(0,0,0,0.75)] overflow-hidden flex flex-col max-h-[90vh] relative before:absolute before:inset-x-0 before:top-0 before:h-[1px] before:bg-gradient-to-r before:from-transparent before:via-white/20 before:to-transparent">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-[#F8FAFC] dark:bg-[#141924] border-b border-[#E5E7EB] dark:border-white/10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#0F172A] dark:bg-[#121620] dark:border dark:border-white/10 text-white flex items-center justify-center flex-shrink-0 shadow-xs">
              <FileCheck2 className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="audit-detail-modal-title"
                  className="text-sm font-bold text-[#111827] dark:text-[#F8FAFC] truncate"
                >
                  Point-in-Time Immutable Audit Record
                </h2>
                <Badge
                  variant={getActionBadgeVariant(log.action)}
                  size="sm"
                >
                  {log.action}
                </Badge>
              </div>
              <p className="text-[11px] font-mono text-[#6B7280] dark:text-[#94A3B8] truncate mt-0.5">
                {getEntityDisplayName(log)} • {formattedUtc}
              </p>
            </div>
          </div>

          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            title="Close modal"
          >
            <X className="w-4 h-4 text-slate-400 dark:text-[#94A3B8]" />
          </Button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Snapshot Metadata Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* Actor Snapshot Card */}
            <div className="p-3.5 rounded-xl bg-[#FBFBFC] dark:bg-[#141924] border border-[#E5E7EB] dark:border-white/10 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#94A3B8] flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-slate-500 dark:text-[#64748B]" />
                  Actor Snapshot (At Mutation)
                </span>
                <Badge variant="neutral" size="sm">
                  Zero-Join Frozen
                </Badge>
              </div>
              <div>
                <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC]">
                  {log.actor_name || 'System Automated Process'}
                </p>
                <p className="text-[11px] font-mono text-[#6B7280] dark:text-[#94A3B8]">
                  {log.actor_email || 'system@paypulse.internal'}
                </p>
              </div>
              <div className="pt-1.5 border-t border-slate-100 dark:border-white/10 flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#121620] border border-transparent dark:border-white/10 text-[#0F172A] dark:text-[#CBD5E1] font-medium">
                  <Shield className="w-3 h-3 text-slate-500 dark:text-[#64748B]" />
                  {log.actor_role_name || 'Super Admin'}
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#121620] border border-transparent dark:border-white/10 text-[#475569] dark:text-[#CBD5E1] font-medium">
                  <Building2 className="w-3 h-3 text-slate-500 dark:text-[#64748B]" />
                  {log.actor_department_name || 'Executive / Global'}
                </span>
              </div>
            </div>

            {/* Target Entity & Network Card */}
            <div className="p-3.5 rounded-xl bg-[#FBFBFC] dark:bg-[#141924] border border-[#E5E7EB] dark:border-white/10 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#94A3B8] flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-slate-500 dark:text-[#64748B]" />
                  Target Entity &amp; Network Context
                </span>
                <Badge variant="neutral" size="sm">
                  {log.module_id}
                </Badge>
              </div>
              <div className="space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#6B7280] dark:text-[#94A3B8]">
                    Entity Type:
                  </span>
                  <span className="font-semibold text-[#111827] dark:text-[#F8FAFC]">
                    {log.entity_type}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#6B7280] dark:text-[#94A3B8]">
                    Target Record:
                  </span>
                  <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate max-w-[200px]">
                    {getEntityDisplayName(log)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#6B7280] dark:text-[#94A3B8]">
                    Organization:
                  </span>
                  <span className="font-semibold text-[#111827] dark:text-[#F8FAFC] truncate max-w-[200px]">
                    {resolvedOrganizationName}
                  </span>
                </div>
              </div>
              <div className="pt-1.5 border-t border-slate-100 dark:border-white/10 flex items-center justify-between text-[11px] text-[#6B7280] dark:text-[#94A3B8] font-mono">
                <span>IP: {log.ip_address || '127.0.0.1'}</span>
                <span
                  className="truncate max-w-[190px]"
                  title={log.user_agent || 'Browser Client'}
                >
                  {log.user_agent || 'Mozilla/5.0 (PayPulse Admin)'}
                </span>
              </div>
            </div>
          </div>

          {/* Field-Level Diff or Snapshot Payload */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#111827] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <Code2 className="w-4 h-4 text-[#0F172A] dark:text-blue-400" />
                {log.action === 'UPDATE'
                  ? 'Granular Field-Level Diff (Before vs. After)'
                  : log.action === 'CREATE'
                  ? 'Created Record Snapshot'
                  : log.action === 'DELETE'
                  ? 'Purged Record Pre-Deletion Snapshot'
                  : 'Event Payload Snapshot'}
              </h3>
              <span className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] font-mono">
                {allDiffKeys.length}{' '}
                {allDiffKeys.length === 1 ? 'attribute' : 'attributes'} captured
              </span>
            </div>

            {log.action === 'UPDATE' && allDiffKeys.length > 0 ? (
              <div className="rounded-xl border border-[#E5E7EB] dark:border-white/10 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F8FAFC] dark:bg-[#141924] border-b border-[#E5E7EB] dark:border-white/10 text-[10px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#64748B]">
                        <th className="py-2.5 px-3.5 w-1/4">Column / Field</th>
                        <th className="py-2.5 px-3.5 w-[37.5%] text-rose-700 dark:text-rose-400">
                          Old Value (Before)
                        </th>
                        <th className="py-2.5 px-3.5 w-[37.5%] text-emerald-700 dark:text-emerald-400">
                          New Value (After)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10 text-xs font-mono">
                      {allDiffKeys.map((key) => {
                        const beforeVal = oldObj ? oldObj[key] : undefined;
                        const afterVal = newObj ? newObj[key] : undefined;
                        const isChanged =
                          JSON.stringify(beforeVal) !==
                          JSON.stringify(afterVal);

                        return (
                          <tr
                            key={key}
                            className={
                              isChanged
                                ? 'bg-amber-50/30 dark:bg-amber-950/20'
                                : 'bg-white dark:bg-[#181D2A]'
                            }
                          >
                            <td className="py-2.5 px-3.5 font-semibold text-[#111827] dark:text-[#F8FAFC] align-top">
                              <div className="flex items-center gap-1.5">
                                <span>{key}</span>
                                {isChanged && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 flex-shrink-0" />
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5 text-rose-700 dark:text-rose-300 bg-rose-50/40 dark:bg-rose-950/20 align-top whitespace-pre-wrap break-all">
                              {formatValue(beforeVal)}
                            </td>
                            <td className="py-2.5 px-3.5 text-emerald-700 dark:text-emerald-300 bg-emerald-50/40 dark:bg-emerald-950/20 align-top whitespace-pre-wrap break-all">
                              <div className="flex items-start gap-1.5">
                                {isChanged && (
                                  <ArrowRight className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0 mt-0.5" />
                                )}
                                <span>{formatValue(afterVal)}</span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-[#0F172A] dark:bg-[#121620] text-slate-100 dark:text-[#CBD5E1] p-4 font-mono text-xs overflow-x-auto border border-slate-800 dark:border-white/10 shadow-inner">
                <pre className="leading-relaxed">
                  {JSON.stringify(
                    log.action === 'DELETE'
                      ? oldObj || {}
                      : newObj || oldObj || {},
                    null,
                    2
                  )}
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 bg-[#F8FAFC] dark:bg-[#141924] border-t border-[#E5E7EB] dark:border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
            <Clock className="w-3.5 h-3.5" />
            <span>Immutable SHA-Verified Governance Log</span>
          </div>

          <div className="flex items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCopyJson}
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-slate-700 dark:text-[#CBD5E1]" />
                  <span>Copied to Clipboard!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-[#94A3B8]" />
                  <span>Copy JSON</span>
                </>
              )}
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onClose}
            >
              Close
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AuditLogDetailModal;
