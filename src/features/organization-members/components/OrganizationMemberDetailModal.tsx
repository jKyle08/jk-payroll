// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4: MEMBERSHIP DETAIL MODAL
// Displays fresh GET /api/organization-members/:membershipId data with loading,
// error, and strictly permission-gated lifecycle actions.
// Design System: Balanced Glossy Graphite
// File: src/features/organization-members/components/OrganizationMemberDetailModal.tsx
// ==============================================================================

import React from 'react';
import {
  Building2,
  Calendar,
  Mail,
  Power,
  RefreshCw,
  RotateCcw,
  Shield,
  UserCheck,
} from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Modal,
  Skeleton,
  StatusIndicator,
} from '../../../client/components/ui/index.js';
import { OrganizationMemberRecord } from '../types.js';
import {
  FormattedMemberError,
  getAvailableMemberLifecycleActions,
  OrganizationMemberActorSnapshot,
} from '../utils/member-permissions.js';

export interface OrganizationMemberDetailModalProps {
  isOpen: boolean;
  member: OrganizationMemberRecord | null;
  actor: OrganizationMemberActorSnapshot | null | undefined;
  isLoading: boolean;
  error: FormattedMemberError | null;
  isMutating?: boolean;
  onClose: () => void;
  onRetry: () => void;
  onRequestDeactivate: (member: OrganizationMemberRecord) => void;
  onRequestReactivate: (member: OrganizationMemberRecord) => void;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const OrganizationMemberDetailModal: React.FC<OrganizationMemberDetailModalProps> = ({
  isOpen,
  member,
  actor,
  isLoading,
  error,
  isMutating = false,
  onClose,
  onRetry,
  onRequestDeactivate,
  onRequestReactivate,
}) => {
  const { canDeactivate, canReactivate } = getAvailableMemberLifecycleActions(actor, member);
  const displayName = member?.fullName?.trim() || member?.email || 'Membership Details';

  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-3 w-full">
      <div className="flex items-center gap-2">
        {member && canDeactivate && (
          <Button
            type="button"
            variant="destructive"
            size="md"
            disabled={isMutating || isLoading}
            onClick={() => onRequestDeactivate(member)}
            leftIcon={<Power className="w-3.5 h-3.5" />}
          >
            Deactivate Membership
          </Button>
        )}
        {member && canReactivate && (
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={isMutating || isLoading}
            onClick={() => onRequestReactivate(member)}
            leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
          >
            Reactivate Membership
          </Button>
        )}
      </div>

      <Button type="button" variant="secondary" size="md" onClick={onClose}>
        Close
      </Button>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title={isLoading && !member ? 'Loading Membership Details' : displayName}
      description={
        member
          ? 'Verified organization membership record and lifecycle status.'
          : 'Inspecting organization membership details.'
      }
      footer={footer}
    >
      {/* Detail Loading State */}
      {isLoading && !member && (
        <div
          className="space-y-4 py-2"
          role="status"
          aria-busy="true"
          aria-label="Loading membership details"
        >
          <div className="flex items-center gap-3">
            <Skeleton variant="circular" className="w-10 h-10" />
            <div className="space-y-2 flex-1">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3.5 w-64" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
          <span className="sr-only">Loading membership details...</span>
        </div>
      )}

      {/* Detail Error State */}
      {!isLoading && error && (
        <div className="space-y-4 py-2">
          <Alert variant="destructive" title={error.title}>
            {error.message}
          </Alert>
          {!error.isNotFound && (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetry}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Retry Loading Details
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Detail Populated State */}
      {member && (
        <div className="space-y-5 text-xs">
          {/* Status Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#121620] border border-[#E5E7EB] dark:border-white/10">
            <div className="flex items-center gap-2.5 flex-wrap">
              <StatusIndicator isActive={member.isActive} />
              {member.isOwner && (
                <Badge variant="outline" size="md">
                  Organization Owner
                </Badge>
              )}
              {!member.profileIsActive && (
                <Badge variant="warning" size="md">
                  Profile Inactive
                </Badge>
              )}
            </div>
            <span className="font-mono text-[11px] text-[#6B7280] dark:text-[#64748B] tabular-nums">
              Auth Version v{member.authVersion}
            </span>
          </div>

          {/* Core Identity & Organization Assignment */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#121620] border border-[#E5E7EB] dark:border-white/10 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#64748B]">
                <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Email</span>
              </div>
              <p className="text-sm font-medium text-[#111827] dark:text-[#F8FAFC] break-all">
                {member.email || '—'}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-white dark:bg-[#121620] border border-[#E5E7EB] dark:border-white/10 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#64748B]">
                <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Account Profile</span>
              </div>
              <p className="text-sm font-medium text-[#111827] dark:text-[#F8FAFC]">
                {member.profileIsActive ? 'Active Account' : 'Inactive Account'}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-white dark:bg-[#121620] border border-[#E5E7EB] dark:border-white/10 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#64748B]">
                <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Organization Role</span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-medium text-[#111827] dark:text-[#F8FAFC]">
                  {member.roleName || member.roleCode || 'Unassigned'}
                </span>
                {member.roleCode && (
                  <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#181D2A] text-[#475569] dark:text-[#94A3B8] border border-transparent dark:border-white/10">
                    {member.roleCode}
                  </span>
                )}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-white dark:bg-[#121620] border border-[#E5E7EB] dark:border-white/10 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#64748B]">
                <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Department</span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-medium text-[#111827] dark:text-[#F8FAFC]">
                  {member.departmentName || member.departmentCode || 'Unassigned'}
                </span>
                {member.departmentCode && (
                  <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#181D2A] text-[#475569] dark:text-[#94A3B8] border border-transparent dark:border-white/10">
                    {member.departmentCode}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Deactivation Details (shown only when deactivated metadata is present) */}
          {(!member.isActive || member.deactivatedAt || member.deactivationReason) && (
            <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-500/20 space-y-2">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                Deactivation Record
              </h4>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <dt className="text-[11px] text-amber-700/80 dark:text-amber-400/80">
                    Deactivated At
                  </dt>
                  <dd className="font-medium text-amber-950 dark:text-amber-100 mt-0.5">
                    {formatTimestamp(member.deactivatedAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-amber-700/80 dark:text-amber-400/80">
                    Reason
                  </dt>
                  <dd className="font-medium text-amber-950 dark:text-amber-100 mt-0.5 break-words">
                    {member.deactivationReason?.trim() || 'No reason recorded'}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {/* Audit Timestamps */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-[#E5E7EB] dark:border-white/10">
            <div className="flex items-center gap-2 text-[#6B7280] dark:text-[#94A3B8]">
              <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                Joined:{' '}
                <strong className="font-medium text-[#111827] dark:text-[#CBD5E1]">
                  {formatTimestamp(member.createdAt)}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-2 text-[#6B7280] dark:text-[#94A3B8]">
              <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                Last Updated:{' '}
                <strong className="font-medium text-[#111827] dark:text-[#CBD5E1]">
                  {formatTimestamp(member.updatedAt)}
                </strong>
              </span>
            </div>
          </div>

          {/* Unavailable Lifecycle Action Explanation */}
          {!canDeactivate && !canReactivate && (
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#141924] border border-[#E5E7EB] dark:border-white/10 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
              {actor?.isSuperAdmin
                ? 'Read-only view: Platform Super Admin accounts cannot perform organization member lifecycle actions.'
                : member.isActive
                  ? 'Deactivation is unavailable because your account does not hold the explicit OrganizationMember.Deactivate permission.'
                  : 'Reactivation is unavailable because your account does not hold the explicit OrganizationMember.Reactivate permission.'}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};

export default OrganizationMemberDetailModal;
