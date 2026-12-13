// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4: ORGANIZATION MEMBERS MAIN PAGE
// Administrative lookup & membership lifecycle management interface.
// Design System: Balanced Glossy Graphite
// File: src/features/organization-members/components/OrganizationMembersMain.tsx
// ==============================================================================

import React, { useEffect, useRef, useState } from 'react';
import { Building2, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Pagination,
  UnauthorizedPage,
  toast,
} from '../../../client/components/ui/index.js';
import { useAuth } from '../../auth/hooks/use-auth.js';
import { useOrganizationMembers } from '../hooks/use-organization-members.js';
import { OrganizationMemberRecord } from '../types.js';
import {
  canAccessOrganizationMembersLookup,
  canDeactivateOrganizationMember,
  canReactivateOrganizationMember,
  formatOrganizationMemberApiError,
  FormattedMemberError,
  OrganizationMemberActorSnapshot,
} from '../utils/member-permissions.js';
import { OrganizationMembersToolbar } from './OrganizationMembersToolbar.js';
import { OrganizationMembersTable } from './OrganizationMembersTable.js';
import { OrganizationMemberDetailModal } from './OrganizationMemberDetailModal.js';
import {
  DeactivateMemberDialog,
  ReactivateMemberDialog,
} from './MemberLifecycleDialogs.js';

export interface OrganizationMembersMainProps {
  /** Optional override primarily for isolated component rendering in tests. */
  actorOverride?: OrganizationMemberActorSnapshot | null;
}

export const OrganizationMembersMain: React.FC<OrganizationMembersMainProps> = ({
  actorOverride,
}) => {
  const { user } = useAuth();
  const actor = actorOverride !== undefined ? actorOverride : user;

  const canViewPage = canAccessOrganizationMembersLookup(actor);
  const organizationKey = actor?.organizationId || actor?.tenantId || null;

  const {
    members,
    meta,
    filters,
    hasActiveFilters,
    page,
    pageSize,
    departments,
    isInitialLoading,
    isLoading,
    error,
    selectedMembershipId,
    selectedMember,
    isDetailLoading,
    detailError,
    isMutating,
    mutatingMembershipId,
    mutationAction,
    updateFilters,
    resetFilters,
    setPage,
    setPageSize,
    refresh,
    selectMember,
    clearSelection,
    refreshSelectedMember,
    deactivateMember,
    reactivateMember,
  } = useOrganizationMembers({
    organizationKey,
    enabled: canViewPage,
  });

  const [pendingDeactivate, setPendingDeactivate] =
    useState<OrganizationMemberRecord | null>(null);
  const [pendingReactivate, setPendingReactivate] =
    useState<OrganizationMemberRecord | null>(null);
  const [mutationError, setMutationError] = useState<FormattedMemberError | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');
  const activeOrgKeyRef = useRef<string | null>(organizationKey);
  activeOrgKeyRef.current = organizationKey;

  // P4.1-A (P4-REV-01): Close/invalidate any pending confirmation dialog and
  // mutation feedback whenever the authenticated organization context changes.
  useEffect(() => {
    setPendingDeactivate(null);
    setPendingReactivate(null);
    setMutationError(null);
    setLiveAnnouncement('');
  }, [organizationKey]);

  if (!canViewPage) {
    return <UnauthorizedPage />;
  }

  const hasAnyLifecyclePermission =
    canDeactivateOrganizationMember(actor) || canReactivateOrganizationMember(actor);

  const handleRequestDeactivate = (member: OrganizationMemberRecord) => {
    if (isMutating || !canDeactivateOrganizationMember(actor) || !member.isActive) return;
    setMutationError(null);
    setPendingDeactivate(member);
  };

  const handleRequestReactivate = (member: OrganizationMemberRecord) => {
    if (isMutating || !canReactivateOrganizationMember(actor) || member.isActive) return;
    setMutationError(null);
    setPendingReactivate(member);
  };

  const handleConfirmDeactivate = async (reason: string | null) => {
    if (!pendingDeactivate || isMutating) return;
    const target = pendingDeactivate;
    const initiatedOrgKey = activeOrgKeyRef.current;
    const displayName = target.fullName.trim() || target.email || 'Member';
    setMutationError(null);
    setLiveAnnouncement(`Deactivating membership for ${displayName}...`);

    try {
      const result = await deactivateMember(target.membershipId, reason);
      if (!result || activeOrgKeyRef.current !== initiatedOrgKey) return;

      setPendingDeactivate(null);
      if (result.outcome === 'ALREADY_INACTIVE') {
        toast.info({
          title: 'Membership Already Inactive',
          description: `${displayName} was already inactive. The list has been refreshed.`,
        });
        setLiveAnnouncement(`Membership for ${displayName} is already inactive.`);
      } else {
        toast.success({
          title: 'Membership Deactivated',
          description: `${displayName}'s organization membership has been deactivated.`,
        });
        setLiveAnnouncement(`Membership for ${displayName} was deactivated.`);
      }
    } catch (err) {
      if (activeOrgKeyRef.current !== initiatedOrgKey) return;
      const formatted = formatOrganizationMemberApiError(
        err,
        `Failed to deactivate membership for ${displayName}.`
      );
      setMutationError(formatted);
      toast.error({
        title: formatted.title,
        description: formatted.message,
      });
      setLiveAnnouncement(`Failed to deactivate membership for ${displayName}.`);
    }
  };

  const handleConfirmReactivate = async () => {
    if (!pendingReactivate || isMutating) return;
    const target = pendingReactivate;
    const initiatedOrgKey = activeOrgKeyRef.current;
    const displayName = target.fullName.trim() || target.email || 'Member';
    setMutationError(null);
    setLiveAnnouncement(`Reactivating membership for ${displayName}...`);

    try {
      const result = await reactivateMember(target.membershipId);
      if (!result || activeOrgKeyRef.current !== initiatedOrgKey) return;

      setPendingReactivate(null);
      if (result.outcome === 'ALREADY_ACTIVE') {
        toast.info({
          title: 'Membership Already Active',
          description: `${displayName} was already active. The list has been refreshed.`,
        });
        setLiveAnnouncement(`Membership for ${displayName} is already active.`);
      } else {
        toast.success({
          title: 'Membership Reactivated',
          description: `${displayName}'s organization membership has been reactivated.`,
        });
        setLiveAnnouncement(`Membership for ${displayName} was reactivated.`);
      }
    } catch (err) {
      if (activeOrgKeyRef.current !== initiatedOrgKey) return;
      const formatted = formatOrganizationMemberApiError(
        err,
        `Failed to reactivate membership for ${displayName}.`
      );
      setMutationError(formatted);
      toast.error({
        title: formatted.title,
        description: formatted.message,
      });
      setLiveAnnouncement(`Failed to reactivate membership for ${displayName}.`);
    }
  };

  return (
    <div className="space-y-6 pb-12 text-[#111827] dark:text-[#F8FAFC] font-sans">
      {/* Screen-reader live region for loading and mutation status updates */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {isMutating && mutationAction
          ? `${mutationAction === 'deactivate' ? 'Deactivating' : 'Reactivating'} organization membership...`
          : liveAnnouncement}
      </div>

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#E5E7EB] dark:border-white/10">
        <div>
          <div className="flex items-center space-x-2 mb-1.5 text-xs">
            <span className="font-semibold text-[#6B7280] dark:text-[#64748B]">
              Administration
            </span>
            <span className="text-[#E5E7EB] dark:text-white/10">/</span>
            <span className="font-semibold text-[#111827] dark:text-[#CBD5E1]">
              Organization Members
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#111827] dark:text-[#F8FAFC]">
            Organization Members
          </h1>
          <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
            Review active and inactive memberships, role assignments, and authorized membership
            lifecycle status for your organization.
          </p>
        </div>

        {/* Display-only authenticated organization context pill */}
        {user?.tenantName && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-[#121620] border border-[#E5E7EB] dark:border-white/10 self-start sm:self-auto shadow-2xs">
            <Building2
              className="w-3.5 h-3.5 text-[#64748B] dark:text-[#94A3B8] shrink-0"
              aria-hidden="true"
            />
            <span className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
              {user.tenantName}
            </span>
            {user.tenantCode && (
              <Badge variant="neutral" size="sm">
                {user.tenantCode}
              </Badge>
            )}
          </div>
        )}
      </div>

      {/* Platform Super Admin Read-Only Policy Notice */}
      {actor?.isSuperAdmin === true && (
        <Alert variant="info" title="Platform Super Admin Read-Only Mode">
          Platform Super Admin accounts cannot perform organization member lifecycle actions
          (deactivation or reactivation) as an organization actor.
        </Alert>
      )}

      {/* Non-SuperAdmin Read-Only Notice when explicit lifecycle permissions are absent */}
      {actor?.isSuperAdmin !== true && !hasAnyLifecyclePermission && (
        <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#F8FAFC] dark:bg-[#141924] border border-[#E5E7EB] dark:border-white/10 text-xs text-[#475569] dark:text-[#94A3B8]">
          <ShieldAlert className="w-4 h-4 shrink-0 text-[#64748B]" aria-hidden="true" />
          <span>
            You have lookup access to organization members. Lifecycle actions require explicit{' '}
            <code className="font-mono text-[11px]">OrganizationMember.Deactivate</code> or{' '}
            <code className="font-mono text-[11px]">OrganizationMember.Reactivate</code>{' '}
            permissions.
          </span>
        </div>
      )}

      {/* Search & Filters Toolbar */}
      <OrganizationMembersToolbar
        filters={filters}
        departments={departments}
        isLoading={isLoading}
        onSearchSubmit={(search) => updateFilters({ search })}
        onStatusChange={(status) => updateFilters({ status })}
        onDepartmentChange={(departmentId) => updateFilters({ departmentId })}
        onResetFilters={resetFilters}
        onRefresh={() => {
          void refresh();
        }}
      />

      {/* API / Permission Error State */}
      {error && (
        <Alert variant="destructive" title={error.title}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span>{error.message}</span>
            {!error.isPermissionError && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void refresh();
                }}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                className="self-start sm:self-auto shrink-0"
              >
                Retry
              </Button>
            )}
          </div>
        </Alert>
      )}

      {/* Members Table + Pagination */}
      {!error && (
        <OrganizationMembersTable
          members={members}
          actor={actor}
          isInitialLoading={isInitialLoading}
          isLoading={isLoading}
          hasActiveFilters={hasActiveFilters}
          mutatingMembershipId={mutatingMembershipId}
          onViewDetails={(member) => selectMember(member.membershipId)}
          onRequestDeactivate={handleRequestDeactivate}
          onRequestReactivate={handleRequestReactivate}
          onResetFilters={resetFilters}
          pagination={
            meta.total > 0 ? (
              <Pagination
                page={page}
                pageSize={pageSize}
                total={meta.total}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
                itemLabel="members"
              />
            ) : undefined
          }
        />
      )}

      {/* Membership Detail Modal */}
      <OrganizationMemberDetailModal
        isOpen={selectedMembershipId !== null}
        member={selectedMember}
        actor={actor}
        isLoading={isDetailLoading}
        error={detailError}
        isMutating={isMutating}
        onClose={() => {
          // Defense-in-depth (P4.1-C): do not dismiss underlying detail modal while a child confirmation dialog is open
          if (pendingDeactivate !== null || pendingReactivate !== null) return;
          clearSelection();
        }}
        onRetry={() => {
          void refreshSelectedMember();
        }}
        onRequestDeactivate={handleRequestDeactivate}
        onRequestReactivate={handleRequestReactivate}
      />

      {/* Deactivate Confirmation Dialog */}
      <DeactivateMemberDialog
        member={pendingDeactivate}
        isOpen={pendingDeactivate !== null}
        isSubmitting={isMutating && mutationAction === 'deactivate'}
        error={pendingDeactivate ? mutationError : null}
        onClose={() => {
          setPendingDeactivate(null);
          setMutationError(null);
        }}
        onConfirm={handleConfirmDeactivate}
      />

      {/* Reactivate Confirmation Dialog */}
      <ReactivateMemberDialog
        member={pendingReactivate}
        isOpen={pendingReactivate !== null}
        isSubmitting={isMutating && mutationAction === 'reactivate'}
        error={pendingReactivate ? mutationError : null}
        onClose={() => {
          setPendingReactivate(null);
          setMutationError(null);
        }}
        onConfirm={handleConfirmReactivate}
      />
    </div>
  );
};

export default OrganizationMembersMain;
