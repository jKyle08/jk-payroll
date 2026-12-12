// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4: MEMBER LIFECYCLE CONFIRMATION DIALOGS
// Explicit confirmation dialogs for Deactivate (with optional reason <= 500 chars)
// and Reactivate (strict empty payload), with duplicate-submission protection.
// Design System: Balanced Glossy Graphite
// File: src/features/organization-members/components/MemberLifecycleDialogs.tsx
// ==============================================================================

import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  Alert,
  Button,
  ConfirmDialog,
  Modal,
  Textarea,
} from '../../../client/components/ui/index.js';
import { OrganizationMemberRecord } from '../types.js';
import { FormattedMemberError } from '../utils/member-permissions.js';

export interface DeactivateMemberDialogProps {
  member: OrganizationMemberRecord | null;
  isOpen: boolean;
  isSubmitting: boolean;
  error: FormattedMemberError | null;
  onClose: () => void;
  onConfirm: (reason: string | null) => Promise<void> | void;
}

const MAX_REASON_LENGTH = 500;

export const DeactivateMemberDialog: React.FC<DeactivateMemberDialogProps> = ({
  member,
  isOpen,
  isSubmitting,
  error,
  onClose,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setReason('');
    }
  }, [isOpen, member?.membershipId]);

  const handleClose = () => {
    if (isSubmitting) return;
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !member) return;
    const trimmed = reason.trim();
    await onConfirm(trimmed ? trimmed.slice(0, MAX_REASON_LENGTH) : null);
  };

  const displayName = member?.fullName?.trim() || member?.email || 'this member';

  return (
    <Modal
      isOpen={isOpen && Boolean(member)}
      onClose={handleClose}
      size="md"
      title="Deactivate Organization Membership"
      description="Review the impact carefully before confirming."
      showCloseButton={!isSubmitting}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/25">
          <AlertTriangle
            className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="text-xs text-rose-900 dark:text-rose-200 space-y-1">
            <p className="font-semibold">
              You are about to deactivate membership for{' '}
              <span className="underline decoration-rose-400/70">{displayName}</span>
              {member?.email && member.fullName?.trim() ? ` (${member.email})` : ''}.
            </p>
            <p className="text-rose-800/90 dark:text-rose-200/85 leading-relaxed">
              This will immediately revoke their access to this organization and invalidate active
              organization sessions. Their historical audit records and membership entry will be
              preserved and can be reactivated later if authorized.
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="deactivate-member-reason"
              className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]"
            >
              Reason for deactivation{' '}
              <span className="font-normal text-[#6B7280] dark:text-[#94A3B8]">(optional)</span>
            </label>
            <span className="text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#64748B]">
              {reason.length}/{MAX_REASON_LENGTH}
            </span>
          </div>
          <Textarea
            id="deactivate-member-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value.slice(0, MAX_REASON_LENGTH))}
            disabled={isSubmitting}
            maxLength={MAX_REASON_LENGTH}
            rows={3}
            placeholder="Record an administrative reason for audit trail..."
          />
        </div>

        {error && (
          <Alert variant="destructive" title={error.title}>
            {error.message}
          </Alert>
        )}

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={isSubmitting}
            onClick={handleClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="destructive"
            size="md"
            isLoading={isSubmitting}
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Deactivating...' : 'Confirm Deactivation'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export interface ReactivateMemberDialogProps {
  member: OrganizationMemberRecord | null;
  isOpen: boolean;
  isSubmitting: boolean;
  error: FormattedMemberError | null;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}

export const ReactivateMemberDialog: React.FC<ReactivateMemberDialogProps> = ({
  member,
  isOpen,
  isSubmitting,
  error,
  onClose,
  onConfirm,
}) => {
  const displayName = member?.fullName?.trim() || member?.email || 'this member';

  return (
    <ConfirmDialog
      isOpen={isOpen && Boolean(member)}
      onClose={() => {
        if (!isSubmitting) onClose();
      }}
      onConfirm={() => {
        if (!isSubmitting) {
          return onConfirm();
        }
      }}
      title="Reactivate Organization Membership"
      isDestructive={false}
      isLoading={isSubmitting}
      confirmLabel={isSubmitting ? 'Reactivating...' : 'Confirm Reactivation'}
      cancelLabel="Cancel"
      description={
        <div className="space-y-3">
          <p>
            Reactivating membership for{' '}
            <strong className="font-semibold text-[#111827] dark:text-[#F8FAFC]">
              {displayName}
            </strong>
            {member?.email && member.fullName?.trim() ? ` (${member.email})` : ''} will restore
            their active membership status in this organization with their existing role and
            department assignment.
          </p>
          {error && (
            <Alert variant="destructive" title={error.title}>
              {error.message}
            </Alert>
          )}
        </div>
      }
    />
  );
};
