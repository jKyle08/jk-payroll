// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4: ORGANIZATION MEMBERS CLIENT BARREL
// Client-safe exports only (zero server/Express/Supabase imports).
// File: src/features/organization-members/index.ts
// ==============================================================================

export {
  OrganizationMembersMain,
  type OrganizationMembersMainProps,
} from './components/OrganizationMembersMain.js';
export {
  OrganizationMembersTable,
  OrganizationMembersTableSkeleton,
  type OrganizationMembersTableProps,
} from './components/OrganizationMembersTable.js';
export {
  OrganizationMembersToolbar,
  type OrganizationMembersToolbarProps,
} from './components/OrganizationMembersToolbar.js';
export {
  OrganizationMemberDetailModal,
  type OrganizationMemberDetailModalProps,
} from './components/OrganizationMemberDetailModal.js';
export {
  DeactivateMemberDialog,
  ReactivateMemberDialog,
  type DeactivateMemberDialogProps,
  type ReactivateMemberDialogProps,
} from './components/MemberLifecycleDialogs.js';
export {
  useOrganizationMembers,
  createOrganizationContextRequestGuard,
  DEFAULT_MEMBER_PAGE_SIZE,
  INITIAL_MEMBER_FILTERS,
  type OrganizationContextRequestGuard,
  type UseOrganizationMembersOptions,
} from './hooks/use-organization-members.js';
export {
  fetchOrganizationMembers,
  fetchOrganizationMemberById,
  deactivateOrganizationMember,
  reactivateOrganizationMember,
  fetchOrganizationMemberDepartmentOptions,
  type OrganizationMemberRequestOptions,
} from './services/organization-member.client.js';
export {
  ORGANIZATION_MEMBER_PERMISSIONS,
  canAccessOrganizationMembersLookup,
  canDeactivateOrganizationMember,
  canReactivateOrganizationMember,
  getAvailableMemberLifecycleActions,
  buildOrganizationMembersQueryString,
  calculateValidPage,
  formatOrganizationMemberApiError,
  type OrganizationMemberLifecyclePermission,
  type OrganizationMemberActorSnapshot,
  type FormattedMemberError,
} from './utils/member-permissions.js';
export {
  OrganizationMemberApiError,
  type OrganizationMemberRecord,
  type OrganizationMemberListMeta,
  type OrganizationMemberListResponse,
  type OrganizationMemberLifecycleOutcome,
  type OrganizationMemberLifecycleResult,
  type OrganizationMemberStatusFilter,
  type OrganizationMemberFilterState,
  type OrganizationMemberDepartmentOption,
  type ListOrganizationMembersParams,
  type DeactivateOrganizationMemberPayload,
} from './types.js';
