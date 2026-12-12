// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4.1: ORGANIZATION MEMBERS HOOK
// Manages authenticated lookup, search, filtering, pagination, detail inspection,
// and non-optimistic deactivation/reactivation with strict organization-epoch
// isolation, AbortController cancellation, and duplicate-submission locking.
// File: src/features/organization-members/hooks/use-organization-members.ts
// ==============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  deactivateOrganizationMember,
  fetchOrganizationMemberById,
  fetchOrganizationMemberDepartmentOptions,
  fetchOrganizationMembers,
  reactivateOrganizationMember,
} from '../services/organization-member.client.js';
import {
  OrganizationMemberDepartmentOption,
  OrganizationMemberFilterState,
  OrganizationMemberLifecycleResult,
  OrganizationMemberListMeta,
  OrganizationMemberRecord,
} from '../types.js';
import {
  calculateValidPage,
  formatOrganizationMemberApiError,
  FormattedMemberError,
} from '../utils/member-permissions.js';

export const DEFAULT_MEMBER_PAGE_SIZE = 25;

export const INITIAL_MEMBER_FILTERS: OrganizationMemberFilterState = {
  search: '',
  status: 'all',
  departmentId: 'all',
};

export interface UseOrganizationMembersOptions {
  /** Authenticated organization key used solely to isolate & reset client state on org switch. */
  organizationKey?: string | null;
  /** Whether the current actor is permitted to query organization members. */
  enabled?: boolean;
  initialPageSize?: number;
}

/**
 * Pure generation & organization-epoch guard shared by hooks and unit tests.
 * Guarantees that:
 * - Switching A -> B -> A yields strictly distinct epochs (1 -> 2 -> 3), so responses
 *   from the first A session can never overwrite the second A session.
 * - Overlapping list/detail requests are invalidated by monotonic request IDs.
 */
export interface OrganizationContextRequestGuard {
  getEpoch: () => number;
  getOrganizationKey: () => string | null;
  advanceOrganization: (nextOrgKey: string | null) => number;
  beginListRequest: () => { epoch: number; requestId: number };
  isCurrentListRequest: (token: { epoch: number; requestId: number }) => boolean;
  beginDetailRequest: () => { epoch: number; requestId: number };
  isCurrentDetailRequest: (token: { epoch: number; requestId: number }) => boolean;
  invalidateDetailRequests: () => void;
  isCurrentEpoch: (epoch: number) => boolean;
}

export function createOrganizationContextRequestGuard(
  initialOrgKey: string | null = null
): OrganizationContextRequestGuard {
  let orgKey: string | null = initialOrgKey;
  let epoch = 1;
  let listRequestId = 0;
  let detailRequestId = 0;

  return {
    getEpoch: () => epoch,
    getOrganizationKey: () => orgKey,
    advanceOrganization: (nextOrgKey: string | null) => {
      orgKey = nextOrgKey;
      epoch += 1;
      listRequestId += 1;
      detailRequestId += 1;
      return epoch;
    },
    beginListRequest: () => {
      listRequestId += 1;
      return { epoch, requestId: listRequestId };
    },
    isCurrentListRequest: (token) =>
      token.epoch === epoch && token.requestId === listRequestId,
    beginDetailRequest: () => {
      detailRequestId += 1;
      return { epoch, requestId: detailRequestId };
    },
    isCurrentDetailRequest: (token) =>
      token.epoch === epoch && token.requestId === detailRequestId,
    invalidateDetailRequests: () => {
      detailRequestId += 1;
    },
    isCurrentEpoch: (candidateEpoch: number) => candidateEpoch === epoch,
  };
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted'))
  );
}

export function useOrganizationMembers(options: UseOrganizationMembersOptions = {}) {
  const {
    organizationKey = null,
    enabled = true,
    initialPageSize = DEFAULT_MEMBER_PAGE_SIZE,
  } = options;

  const [syncedOrgKey, setSyncedOrgKey] = useState<string | null>(organizationKey);
  const [members, setMembers] = useState<OrganizationMemberRecord[]>([]);
  const [meta, setMeta] = useState<OrganizationMemberListMeta>({
    total: 0,
    limit: initialPageSize,
    offset: 0,
  });
  const [filters, setFiltersState] = useState<OrganizationMemberFilterState>(
    INITIAL_MEMBER_FILTERS
  );
  const [page, setPageState] = useState<number>(1);
  const [pageSize, setPageSizeState] = useState<number>(initialPageSize);

  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(enabled);
  const [isLoading, setIsLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<FormattedMemberError | null>(null);

  const [departments, setDepartments] = useState<OrganizationMemberDepartmentOption[]>([]);

  const [selectedMembershipId, setSelectedMembershipId] = useState<string | null>(null);
  const [selectedMember, setSelectedMember] = useState<OrganizationMemberRecord | null>(null);
  const [isDetailLoading, setIsDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<FormattedMemberError | null>(null);

  const [mutatingMembershipId, setMutatingMembershipId] = useState<string | null>(null);
  const [mutationAction, setMutationAction] = useState<'deactivate' | 'reactivate' | null>(null);

  const guardRef = useRef<OrganizationContextRequestGuard>(
    createOrganizationContextRequestGuard(organizationKey)
  );
  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const inFlightMutationRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);

  // Live refs for safe post-mutation reconciliation without stale closures
  const filtersRef = useRef(filters);
  const pageRef = useRef(page);
  const pageSizeRef = useRef(pageSize);
  const selectedMembershipIdRef = useRef<string | null>(selectedMembershipId);

  filtersRef.current = filters;
  pageRef.current = page;
  pageSizeRef.current = pageSize;
  selectedMembershipIdRef.current = selectedMembershipId;

  // Abort any pending GET requests on unmount
  useEffect(() => {
    return () => {
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
    };
  }, []);

  // P4.1-A (P4-REV-01): Hard organization-context boundary.
  // Advances org epoch, aborts in-flight list/detail requests, and resets all
  // organization-scoped state BEFORE the next org's list fetch can execute.
  useEffect(() => {
    if (guardRef.current.getOrganizationKey() !== organizationKey) {
      guardRef.current.advanceOrganization(organizationKey);
      listAbortRef.current?.abort();
      listAbortRef.current = null;
      detailAbortRef.current?.abort();
      detailAbortRef.current = null;
      hasLoadedOnceRef.current = false;
      selectedMembershipIdRef.current = null;

      setMembers([]);
      setMeta({ total: 0, limit: pageSizeRef.current, offset: 0 });
      setFiltersState(INITIAL_MEMBER_FILTERS);
      setPageState(1);
      setSelectedMembershipId(null);
      setSelectedMember(null);
      setDetailError(null);
      setIsDetailLoading(false);
      setError(null);
      setDepartments([]);
      setIsInitialLoading(enabled);
      setIsLoading(enabled);
      setSyncedOrgKey(organizationKey);
    }
  }, [organizationKey, enabled]);

  // Load optional department options for the current authenticated organization.
  useEffect(() => {
    if (!enabled || !organizationKey || syncedOrgKey !== organizationKey) {
      setDepartments([]);
      return;
    }
    const epoch = guardRef.current.getEpoch();
    const controller = new AbortController();
    fetchOrganizationMemberDepartmentOptions({
      organizationId: organizationKey,
      signal: controller.signal,
    }).then((opts) => {
      if (!controller.signal.aborted && guardRef.current.isCurrentEpoch(epoch)) {
        setDepartments(opts);
      }
    });
    return () => {
      controller.abort();
    };
  }, [enabled, organizationKey, syncedOrgKey]);

  const loadMembers = useCallback(
    async (
      targetFilters: OrganizationMemberFilterState,
      targetPage: number,
      targetPageSize: number
    ) => {
      if (!enabled) {
        setIsLoading(false);
        setIsInitialLoading(false);
        return;
      }

      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;

      const token = guardRef.current.beginListRequest();
      setIsLoading(true);
      if (!hasLoadedOnceRef.current) {
        setIsInitialLoading(true);
      }
      setError(null);

      try {
        const offset = Math.max(0, (targetPage - 1) * targetPageSize);
        const response = await fetchOrganizationMembers(
          {
            status: targetFilters.status,
            departmentId:
              targetFilters.departmentId && targetFilters.departmentId !== 'all'
                ? targetFilters.departmentId
                : undefined,
            search: targetFilters.search.trim() || undefined,
            limit: targetPageSize,
            offset,
          },
          { signal: controller.signal }
        );

        if (controller.signal.aborted || !guardRef.current.isCurrentListRequest(token)) {
          return;
        }

        const validPage = calculateValidPage(
          targetPage,
          response.meta.total,
          targetPageSize
        );

        // If the current page became out-of-range (e.g. after a filter/mutation shrank results),
        // clamp to the last valid page and reload cleanly.
        if (validPage !== targetPage) {
          setPageState(validPage);
          return;
        }

        hasLoadedOnceRef.current = true;
        setMembers(response.items);
        setMeta(response.meta);
      } catch (err) {
        if (
          controller.signal.aborted ||
          isAbortError(err) ||
          !guardRef.current.isCurrentListRequest(token)
        ) {
          return;
        }
        const formatted = formatOrganizationMemberApiError(
          err,
          'Unable to load organization members. Please try again.'
        );
        setError(formatted);
      } finally {
        if (guardRef.current.isCurrentListRequest(token)) {
          setIsLoading(false);
          setIsInitialLoading(false);
        }
      }
    },
    [enabled]
  );

  // Only fetch after syncedOrgKey catches up with organizationKey so prior-org
  // filters/page are NEVER sent under the new organization's session.
  useEffect(() => {
    if (syncedOrgKey !== organizationKey) {
      return;
    }
    loadMembers(filters, page, pageSize);
  }, [loadMembers, filters, page, pageSize, organizationKey, syncedOrgKey]);

  const refresh = useCallback(async () => {
    if (syncedOrgKey !== organizationKey) return;
    await loadMembers(filtersRef.current, pageRef.current, pageSizeRef.current);
  }, [loadMembers, syncedOrgKey, organizationKey]);

  const updateFilters = useCallback(
    (updater: Partial<OrganizationMemberFilterState>) => {
      setFiltersState((prev) => ({
        ...prev,
        ...updater,
      }));
      // Always reset to page 1 when search or filters change.
      setPageState(1);
    },
    []
  );

  const resetFilters = useCallback(() => {
    setFiltersState(INITIAL_MEMBER_FILTERS);
    setPageState(1);
  }, []);

  const setPage = useCallback((nextPage: number) => {
    setPageState(Math.max(1, Math.trunc(nextPage)));
  }, []);

  const setPageSize = useCallback((nextSize: number) => {
    const clamped = Math.min(Math.max(Math.trunc(nextSize), 1), 200);
    setPageSizeState(clamped);
    setPageState(1);
  }, []);

  const loadMemberDetail = useCallback(async (membershipId: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    const token = guardRef.current.beginDetailRequest();
    selectedMembershipIdRef.current = membershipId;
    setSelectedMembershipId(membershipId);
    setIsDetailLoading(true);
    setDetailError(null);

    try {
      const record = await fetchOrganizationMemberById(membershipId, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || !guardRef.current.isCurrentDetailRequest(token)) {
        return;
      }
      setSelectedMember(record);
    } catch (err) {
      if (
        controller.signal.aborted ||
        isAbortError(err) ||
        !guardRef.current.isCurrentDetailRequest(token)
      ) {
        return;
      }
      setSelectedMember(null);
      setDetailError(
        formatOrganizationMemberApiError(
          err,
          'Unable to load membership details. Please try again.'
        )
      );
    } finally {
      if (guardRef.current.isCurrentDetailRequest(token)) {
        setIsDetailLoading(false);
      }
    }
  }, []);

  const selectMember = useCallback(
    (membershipId: string) => {
      setSelectedMember(null);
      void loadMemberDetail(membershipId);
    },
    [loadMemberDetail]
  );

  const clearSelection = useCallback(() => {
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    guardRef.current.invalidateDetailRequests();
    selectedMembershipIdRef.current = null;
    setSelectedMembershipId(null);
    setSelectedMember(null);
    setDetailError(null);
    setIsDetailLoading(false);
  }, []);

  const refreshSelectedMember = useCallback(async () => {
    const currentId = selectedMembershipIdRef.current;
    if (!currentId) return;
    await loadMemberDetail(currentId);
  }, [loadMemberDetail]);

  /**
   * Non-optimistic deactivation mutation with synchronous in-flight guard
   * and organization-epoch isolation.
   */
  const deactivateMember = useCallback(
    async (
      membershipId: string,
      reason?: string | null
    ): Promise<OrganizationMemberLifecycleResult | null> => {
      if (inFlightMutationRef.current) {
        return null;
      }

      const mutationEpoch = guardRef.current.getEpoch();
      inFlightMutationRef.current = true;
      setMutatingMembershipId(membershipId);
      setMutationAction('deactivate');

      try {
        const result = await deactivateOrganizationMember(membershipId, { reason });

        // P4.1-A: If the user switched organizations while the mutation was in flight,
        // do NOT reconcile or notify against the new organization's UI.
        if (!guardRef.current.isCurrentEpoch(mutationEpoch)) {
          return null;
        }

        await loadMembers(filtersRef.current, pageRef.current, pageSizeRef.current);
        if (
          guardRef.current.isCurrentEpoch(mutationEpoch) &&
          selectedMembershipIdRef.current === membershipId
        ) {
          await loadMemberDetail(membershipId);
        }
        return result;
      } catch (err) {
        // Ignore stale errors from a previous organization context
        if (!guardRef.current.isCurrentEpoch(mutationEpoch)) {
          return null;
        }
        const formatted = formatOrganizationMemberApiError(
          err,
          'Unable to deactivate organization membership.'
        );
        if (formatted.isConflict || formatted.isNotFound) {
          void loadMembers(filtersRef.current, pageRef.current, pageSizeRef.current);
          if (selectedMembershipIdRef.current === membershipId && formatted.isConflict) {
            void loadMemberDetail(membershipId);
          }
        }
        throw err;
      } finally {
        inFlightMutationRef.current = false;
        setMutatingMembershipId(null);
        setMutationAction(null);
      }
    },
    [loadMembers, loadMemberDetail]
  );

  /**
   * Non-optimistic reactivation mutation with synchronous in-flight guard
   * and organization-epoch isolation.
   */
  const reactivateMember = useCallback(
    async (membershipId: string): Promise<OrganizationMemberLifecycleResult | null> => {
      if (inFlightMutationRef.current) {
        return null;
      }

      const mutationEpoch = guardRef.current.getEpoch();
      inFlightMutationRef.current = true;
      setMutatingMembershipId(membershipId);
      setMutationAction('reactivate');

      try {
        const result = await reactivateOrganizationMember(membershipId);

        // P4.1-A: If the user switched organizations while the mutation was in flight,
        // do NOT reconcile or notify against the new organization's UI.
        if (!guardRef.current.isCurrentEpoch(mutationEpoch)) {
          return null;
        }

        await loadMembers(filtersRef.current, pageRef.current, pageSizeRef.current);
        if (
          guardRef.current.isCurrentEpoch(mutationEpoch) &&
          selectedMembershipIdRef.current === membershipId
        ) {
          await loadMemberDetail(membershipId);
        }
        return result;
      } catch (err) {
        if (!guardRef.current.isCurrentEpoch(mutationEpoch)) {
          return null;
        }
        const formatted = formatOrganizationMemberApiError(
          err,
          'Unable to reactivate organization membership.'
        );
        if (formatted.isConflict || formatted.isNotFound) {
          void loadMembers(filtersRef.current, pageRef.current, pageSizeRef.current);
          if (selectedMembershipIdRef.current === membershipId && formatted.isConflict) {
            void loadMemberDetail(membershipId);
          }
        }
        throw err;
      } finally {
        inFlightMutationRef.current = false;
        setMutatingMembershipId(null);
        setMutationAction(null);
      }
    },
    [loadMembers, loadMemberDetail]
  );

  const hasActiveFilters = Boolean(
    filters.search.trim() ||
      filters.status !== 'all' ||
      (filters.departmentId && filters.departmentId !== 'all')
  );

  return {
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
    isMutating: mutatingMembershipId !== null,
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
  };
}
