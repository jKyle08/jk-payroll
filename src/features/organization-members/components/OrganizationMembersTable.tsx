// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4: ORGANIZATION MEMBERS TABLE
// Semantic, accessible, high-density table following Balanced Glossy Graphite.
// Displays strictly verified P3 API fields and permission-gated lifecycle actions.
// File: src/features/organization-members/components/OrganizationMembersTable.tsx
// ==============================================================================

import React from 'react';
import {
  Eye,
  Power,
  RotateCcw,
  SearchX,
  Shield,
  Users2,
} from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  Skeleton,
  StatusIndicator,
  TableActionMenu,
  type TableActionItem,
} from '../../../client/components/ui/index.js';
import { OrganizationMemberRecord } from '../types.js';
import {
  getAvailableMemberLifecycleActions,
  OrganizationMemberActorSnapshot,
} from '../utils/member-permissions.js';

export interface OrganizationMembersTableProps {
  members: OrganizationMemberRecord[];
  actor: OrganizationMemberActorSnapshot | null | undefined;
  isInitialLoading?: boolean;
  isLoading?: boolean;
  hasActiveFilters?: boolean;
  mutatingMembershipId?: string | null;
  onViewDetails: (member: OrganizationMemberRecord) => void;
  onRequestDeactivate: (member: OrganizationMemberRecord) => void;
  onRequestReactivate: (member: OrganizationMemberRecord) => void;
  onResetFilters?: () => void;
  pagination?: React.ReactNode;
}

function getInitials(fullName: string, email: string): string {
  const trimmed = fullName.trim();
  if (trimmed) {
    const parts = trimmed.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return trimmed.slice(0, 2).toUpperCase();
  }
  return email.trim().slice(0, 2).toUpperCase() || 'MB';
}

export const OrganizationMembersTableSkeleton: React.FC = () => (
  <div
    className="bg-white dark:bg-[#121620] rounded-2xl border border-[#E5E7EB] dark:border-white/10 shadow-xs overflow-hidden"
    role="status"
    aria-busy="true"
    aria-label="Loading organization members"
  >
    <div className="px-4 py-3 bg-[#FBFBFC] dark:bg-[#141924] border-b border-[#E5E7EB] dark:border-white/10 flex items-center gap-4">
      <Skeleton className="h-3.5 w-32" />
      <Skeleton className="h-3.5 w-40 hidden sm:block" />
      <Skeleton className="h-3.5 w-24 hidden md:block" />
      <Skeleton className="h-3.5 w-28 hidden lg:block" />
      <Skeleton className="h-3.5 w-16 ml-auto" />
    </div>
    <div className="divide-y divide-[#E5E7EB] dark:divide-white/10">
      {Array.from({ length: 6 }).map((_, idx) => (
        <div key={idx} className="px-4 py-3.5 flex items-center gap-4">
          <Skeleton variant="circular" className="w-8 h-8 shrink-0" />
          <div className="flex-1 min-w-0 space-y-1.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-52" />
          </div>
          <Skeleton className="h-5 w-24 hidden md:block" />
          <Skeleton className="h-4 w-28 hidden lg:block" />
          <Skeleton className="h-5 w-16" />
          <Skeleton className="h-7 w-7" />
        </div>
      ))}
    </div>
    <span className="sr-only">Loading organization members...</span>
  </div>
);

export const OrganizationMembersTable: React.FC<OrganizationMembersTableProps> = ({
  members,
  actor,
  isInitialLoading = false,
  isLoading = false,
  hasActiveFilters = false,
  mutatingMembershipId = null,
  onViewDetails,
  onRequestDeactivate,
  onRequestReactivate,
  onResetFilters,
  pagination,
}) => {
  if (isInitialLoading) {
    return <OrganizationMembersTableSkeleton />;
  }

  if (!isLoading && members.length === 0) {
    if (hasActiveFilters) {
      return (
        <EmptyState
          icon={<SearchX className="w-6 h-6" />}
          title="No Matching Members"
          description="No organization memberships match your current search or filter criteria."
          actionLabel={onResetFilters ? 'Reset Filters' : undefined}
          onAction={onResetFilters}
        />
      );
    }

    return (
      <EmptyState
        icon={<Users2 className="w-6 h-6" />}
        title="No Organization Members Found"
        description="There are currently no membership records available in this organization."
      />
    );
  }

  return (
    <div
      className="bg-white dark:bg-[#121620] rounded-2xl border border-[#E5E7EB] dark:border-white/10 shadow-xs"
      aria-busy={isLoading}
    >
      <div className="relative overflow-x-auto rounded-t-2xl">
        <table className="w-full min-w-[780px] text-left border-collapse">
          <caption className="sr-only">
            Organization members directory showing identity, email, role, department, status, and available actions.
          </caption>
          <thead>
            <tr className="bg-[#FBFBFC] dark:bg-[#141924] border-b border-[#E5E7EB] dark:border-white/10 text-[11px] font-semibold text-[#6B7280] dark:text-[#64748B] uppercase tracking-wider">
              <th scope="col" className="py-3 px-4">
                Member
              </th>
              <th scope="col" className="py-3 px-4">
                Email
              </th>
              <th scope="col" className="py-3 px-4">
                Organization Role
              </th>
              <th scope="col" className="py-3 px-4">
                Department
              </th>
              <th scope="col" className="py-3 px-4">
                Membership Status
              </th>
              <th scope="col" className="py-3 px-4 text-right">
                Actions
              </th>
            </tr>
          </thead>

          <tbody
            className={`divide-y divide-[#E5E7EB] dark:divide-white/10 transition-opacity ${
              isLoading ? 'opacity-60' : 'opacity-100'
            }`}
          >
            {members.map((member) => {
              const { canDeactivate, canReactivate } = getAvailableMemberLifecycleActions(
                actor,
                member
              );
              const isAnyMutationInFlight = Boolean(mutatingMembershipId);
              const hasLifecycleActions = canDeactivate || canReactivate;
              const displayName = member.fullName.trim() || member.email || 'Unnamed Member';

              const actions: TableActionItem[] = [
                {
                  key: 'view',
                  label: 'View Details',
                  icon: <Eye className="w-3.5 h-3.5" />,
                  onClick: () => onViewDetails(member),
                  testId: `member-action-view-${member.membershipId}`,
                },
                ...(canDeactivate
                  ? [
                      {
                        key: 'deactivate',
                        label: 'Deactivate Membership',
                        icon: <Power className="w-3.5 h-3.5" />,
                        variant: 'danger' as const,
                        divider: true,
                        disabled: isAnyMutationInFlight,
                        onClick: () => {
                          if (!isAnyMutationInFlight) {
                            onRequestDeactivate(member);
                          }
                        },
                        testId: `member-action-deactivate-${member.membershipId}`,
                      },
                    ]
                  : []),
                ...(canReactivate
                  ? [
                      {
                        key: 'reactivate',
                        label: 'Reactivate Membership',
                        icon: (
                          <RotateCcw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        ),
                        divider: true,
                        disabled: isAnyMutationInFlight,
                        onClick: () => {
                          if (!isAnyMutationInFlight) {
                            onRequestReactivate(member);
                          }
                        },
                        testId: `member-action-reactivate-${member.membershipId}`,
                      },
                    ]
                  : []),
              ];

              return (
                <tr
                  key={member.membershipId}
                  data-testid={`member-row-${member.membershipId}`}
                  className={`transition-colors text-xs ${
                    !member.isActive
                      ? 'bg-slate-50/50 dark:bg-white/[0.015]'
                      : 'hover:bg-[#F8FAFC] dark:hover:bg-white/[0.03]'
                  }`}
                >
                  {/* Member Identity */}
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-8 h-8 rounded-full bg-slate-100 dark:bg-[#181D2A] border border-[#E5E7EB] dark:border-white/10 text-[#0F172A] dark:text-[#CBD5E1] text-[11px] font-bold flex items-center justify-center shrink-0"
                        aria-hidden="true"
                      >
                        {getInitials(member.fullName, member.email)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onViewDetails(member)}
                            className="font-semibold text-[#111827] dark:text-[#F8FAFC] hover:underline text-left truncate cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A] dark:focus-visible:ring-[#CBD5E1] rounded"
                          >
                            {displayName}
                          </button>
                          {member.isOwner && (
                            <Badge variant="outline" size="sm">
                              Owner
                            </Badge>
                          )}
                        </div>
                        {!member.profileIsActive && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
                            Account profile inactive
                          </p>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* Email */}
                  <td className="py-3.5 px-4 text-[#475569] dark:text-[#CBD5E1] max-w-[240px] truncate">
                    {member.email || '—'}
                  </td>

                  {/* Organization Role */}
                  <td className="py-3.5 px-4">
                    {member.roleName || member.roleCode ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Shield
                          className="w-3.5 h-3.5 text-[#64748B] dark:text-[#94A3B8] shrink-0"
                          aria-hidden="true"
                        />
                        <span className="font-medium text-[#111827] dark:text-[#F8FAFC]">
                          {member.roleName || member.roleCode}
                        </span>
                        {member.roleCode && member.roleName && (
                          <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#181D2A] text-[#475569] dark:text-[#94A3B8] border border-transparent dark:border-white/10">
                            {member.roleCode}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[#6B7280] dark:text-[#64748B]">Unassigned</span>
                    )}
                  </td>

                  {/* Department */}
                  <td className="py-3.5 px-4">
                    {member.departmentName || member.departmentCode ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[#111827] dark:text-[#CBD5E1]">
                          {member.departmentName || member.departmentCode}
                        </span>
                        {member.departmentCode && member.departmentName && (
                          <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#181D2A] text-[#475569] dark:text-[#94A3B8] border border-transparent dark:border-white/10">
                            {member.departmentCode}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[#6B7280] dark:text-[#64748B]">Unassigned</span>
                    )}
                  </td>

                  {/* Membership Status */}
                  <td className="py-3.5 px-4">
                    <StatusIndicator isActive={member.isActive} />
                  </td>

                  {/* Actions */}
                  <td className="py-3.5 px-4 text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => onViewDetails(member)}
                        aria-label={`View details for ${displayName}`}
                        title="View membership details"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        <span className="sr-only sm:not-sr-only">Details</span>
                      </Button>

                      {hasLifecycleActions && (
                        <TableActionMenu
                          title={`Actions for ${displayName}`}
                          triggerTestId={`member-actions-trigger-${member.membershipId}`}
                          actions={actions}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pagination}
    </div>
  );
};

export default OrganizationMembersTable;
