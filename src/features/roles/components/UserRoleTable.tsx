// ==============================================================================
// JK-PAYROLL: USER ROLE TABLE COMPONENT
// Table view for User Role assignments
// Design System: Balanced Glossy Graphite
// File: src/features/roles/components/UserRoleTable.tsx
// ==============================================================================

import React from 'react';
import { ShieldAlert, Plus, Loader2 } from 'lucide-react';
import { UserRoleItem } from '../types.js';
import { UserRoleTableRow } from './UserRoleTableRow.js';
import { Button } from '../../../client/components/ui/index.js';

export interface UserRoleTableProps {
  userRoles: UserRoleItem[];
  isLoading: boolean;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onAddNew: () => void;
  canPromoteOrgAdmin?: boolean;
  currentUserId?: string;
  currentTenantId?: string;
  onPromoteOrgAdmin?: (item: UserRoleItem) => void;
  startIndex?: number;
  pagination?: React.ReactNode;
}

export const UserRoleTable: React.FC<UserRoleTableProps> = ({
  userRoles,
  isLoading,
  onEdit,
  onDelete,
  onAddNew,
  canPromoteOrgAdmin = false,
  currentUserId,
  currentTenantId,
  onPromoteOrgAdmin,
  startIndex = 0,
  pagination,
}) => {
  if (isLoading) {
    return (
      <div className="bg-white dark:bg-[#181D2A] rounded-2xl border border-[#E5E7EB] dark:border-white/10 p-12 text-center shadow-xs flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-[#0F172A] dark:text-[#CBD5E1]" />
        <span className="text-xs text-[#6B7280] dark:text-[#94A3B8]">Loading user roles...</span>
      </div>
    );
  }

  if (userRoles.length === 0) {
    return (
      <div className="bg-white dark:bg-[#181D2A] rounded-2xl border border-[#E5E7EB] dark:border-white/10 p-12 text-center shadow-xs flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-2xl bg-[#F8FAFC] dark:bg-[#121620] border border-[#E5E7EB] dark:border-white/10 flex items-center justify-center text-[#6B7280] dark:text-[#64748B] mb-3">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F8FAFC]">No User Roles Found</h3>
        <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-1 max-w-sm">
          No user roles match your current filter criteria.
        </p>
        <div className="mt-4">
          <Button
            variant="primary"
            size="md"
            onClick={onAddNew}
          >
            <Plus className="w-3.5 h-3.5 mr-1.5" />
            <span>Assign User Role</span>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#121620] rounded-2xl border border-[#E5E7EB] dark:border-white/10 shadow-xs">
      <div className="overflow-x-auto rounded-t-2xl">
        <table className="w-full min-w-[800px] text-left border-collapse">
          <thead>
            <tr className="border-b border-[#E5E7EB] dark:border-white/10 bg-[#FAFAFB] dark:bg-[#141924] text-[11px] font-semibold text-[#6B7280] dark:text-[#64748B] uppercase tracking-wider">
              <th className="py-3 px-3 text-center w-12">#</th>
              <th className="py-3 px-4">User</th>
              <th className="py-3 px-4">Organization</th>
              <th className="py-3 px-4">Current Role</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4">Assigned Date</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E7EB] dark:divide-white/10">
            {userRoles.map((item, idx) => (
              <UserRoleTableRow
                key={item.id}
                item={item}
                index={startIndex + idx}
                onEdit={onEdit}
                onDelete={onDelete}
                canPromoteOrgAdmin={canPromoteOrgAdmin}
                currentUserId={currentUserId}
                currentTenantId={currentTenantId}
                onPromoteOrgAdmin={onPromoteOrgAdmin}
              />
            ))}
          </tbody>
        </table>
      </div>

      {/* Table Footer: Pagination */}
      {pagination ?? (
        <div className="px-4 py-3 border-t border-[#E5E7EB] dark:border-white/10 bg-[#FAFAFB] dark:bg-[#141924] flex items-center justify-between text-xs text-[#6B7280] dark:text-[#64748B]">
          <span>
            Showing <span className="font-semibold text-[#111827] dark:text-[#F8FAFC]">{userRoles.length}</span> user roles
          </span>
          <span className="font-mono text-[11px]">PayPulse RBAC v2</span>
        </div>
      )}
    </div>
  );
};
