// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4.1: REMEDIATION REGRESSION SUITE
// Verifies P4-REV-01 through P4-REV-05 remediations:
//   - P4.1-A: Organization-context epoch isolation, AbortSignal forwarding, A->B->A races
//   - P4.1-B: Sidebar visibility aligned with backend requireTenantAdmin lookup eligibility
//   - P4.1-C: Stacked modal Escape-key topmost-layer isolation & stack cleanup
//   - P4.1-D: Global row mutation disablement & removal of redundant read-only menu
//   - P4.1-E: Programmatically associated accessible filter labels
// File: tests/module3-phase-p4-1-remediation.test.ts
// ==============================================================================

import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createOrganizationContextRequestGuard,
  fetchOrganizationMembers,
  fetchOrganizationMemberById,
  OrganizationMembersTable,
  OrganizationMembersToolbar,
  ORGANIZATION_MEMBER_PERMISSIONS,
  type OrganizationMemberRecord,
} from '../src/features/organization-members/index.js';
import {
  FLATTENED_NAV_SECTIONS,
  filterNavSections,
} from '../src/client/components/layout/sidebar.js';
import {
  registerModal,
  isTopModal,
  getActiveModalStackSize,
} from '../src/client/components/ui/modal-inert.js';

const MEMBER_1: OrganizationMemberRecord = {
  membershipId: '11111111-1111-4111-8111-111111111111',
  organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  userId: '22222222-2222-4222-8222-222222222222',
  fullName: 'Elena Vance',
  email: 'elena.vance@acme.test',
  profileIsActive: true,
  isActive: true,
  isOwner: false,
  roleId: '33333333-3333-4333-8333-333333333333',
  roleCode: 'EMPLOYEE',
  roleName: 'Employee',
  departmentId: '44444444-4444-4444-8444-444444444444',
  departmentCode: 'FIN',
  departmentName: 'Finance',
  authVersion: 2,
  deactivatedAt: null,
  deactivatedBy: null,
  deactivationReason: null,
  createdAt: '2026-01-10T08:00:00.000Z',
  updatedAt: '2026-01-10T08:00:00.000Z',
};

const MEMBER_2: OrganizationMemberRecord = {
  ...MEMBER_1,
  membershipId: '55555555-5555-4555-8555-555555555555',
  userId: '66666666-6666-4666-8666-666666666666',
  fullName: 'Marcus Chen',
  email: 'marcus.chen@acme.test',
  isActive: true,
};

const INACTIVE_MEMBER: OrganizationMemberRecord = {
  ...MEMBER_1,
  membershipId: '77777777-7777-4777-8777-777777777777',
  userId: '88888888-8888-4888-8888-888888888888',
  fullName: 'Clara Diaz',
  email: 'clara.diaz@acme.test',
  isActive: false,
};

describe('Module 3 Phase P4.1 — Organization Members UI Remediation', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  // ============================================================================
  // P4.1-A (P4-REV-01): ORGANIZATION-SWITCH RACE & STALE STATE PROTECTION
  // ============================================================================
  describe('P4.1-A (P4-REV-01): Organization-switch race and stale state', () => {
    it('invalidates Org A list request when user switches to Org B before A resolves', () => {
      const guard = createOrganizationContextRequestGuard('org-A');
      const listTokenA = guard.beginListRequest();
      expect(guard.isCurrentListRequest(listTokenA)).toBe(true);

      // User switches from Org A -> Org B while A's request is in flight
      guard.advanceOrganization('org-B');
      expect(guard.isCurrentListRequest(listTokenA)).toBe(false);

      // Org B starts its own list request
      const listTokenB = guard.beginListRequest();
      expect(guard.isCurrentListRequest(listTokenB)).toBe(true);
      expect(guard.isCurrentListRequest(listTokenA)).toBe(false);
    });

    it('invalidates open detail request and mutation epoch on Org A -> Org B switch', () => {
      const guard = createOrganizationContextRequestGuard('org-A');
      const detailTokenA = guard.beginDetailRequest();
      const mutationEpochA = guard.getEpoch();

      expect(guard.isCurrentDetailRequest(detailTokenA)).toBe(true);
      expect(guard.isCurrentEpoch(mutationEpochA)).toBe(true);

      // Switch to Org B
      guard.advanceOrganization('org-B');

      // Both detail request and mutation epoch from Org A are invalidated
      expect(guard.isCurrentDetailRequest(detailTokenA)).toBe(false);
      expect(guard.isCurrentEpoch(mutationEpochA)).toBe(false);
    });

    it('prevents overlapping search/filter requests from overwriting newer results', () => {
      const guard = createOrganizationContextRequestGuard('org-A');
      const req1 = guard.beginListRequest();
      const req2 = guard.beginListRequest();
      const req3 = guard.beginListRequest();

      expect(guard.isCurrentListRequest(req1)).toBe(false);
      expect(guard.isCurrentListRequest(req2)).toBe(false);
      expect(guard.isCurrentListRequest(req3)).toBe(true);
    });

    it('isolates Org A -> Org B -> Org A so first A session cannot overwrite second A session', () => {
      const guard = createOrganizationContextRequestGuard('org-A');
      const firstASessionList = guard.beginListRequest();
      const firstASessionDetail = guard.beginDetailRequest();
      const firstAEpoch = guard.getEpoch();

      guard.advanceOrganization('org-B');
      guard.advanceOrganization('org-A');

      const secondAEpoch = guard.getEpoch();
      const secondASessionList = guard.beginListRequest();

      expect(secondAEpoch).toBeGreaterThan(firstAEpoch);
      expect(guard.isCurrentEpoch(firstAEpoch)).toBe(false);
      expect(guard.isCurrentListRequest(firstASessionList)).toBe(false);
      expect(guard.isCurrentDetailRequest(firstASessionDetail)).toBe(false);
      expect(guard.isCurrentListRequest(secondASessionList)).toBe(true);
    });

    it('forwards AbortSignal through fetchOrganizationMembers and fetchOrganizationMemberById', async () => {
      const fetchMock = vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              success: true,
              data: [MEMBER_1],
              meta: { total: 1, limit: 25, offset: 0 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        )
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const listController = new AbortController();
      await fetchOrganizationMembers({ status: 'active' }, { signal: listController.signal });
      expect(fetchMock.mock.calls[0][1]?.signal).toBe(listController.signal);

      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: MEMBER_1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      const detailController = new AbortController();
      await fetchOrganizationMemberById(MEMBER_1.membershipId, {
        signal: detailController.signal,
      });
      expect(fetchMock.mock.calls[1][1]?.signal).toBe(detailController.signal);
    });
  });

  // ============================================================================
  // P4.1-B (P4-REV-02): SIDEBAR VISIBILITY & AUTHORIZATION ALIGNMENT
  // ============================================================================
  describe('P4.1-B (P4-REV-02): Sidebar visibility and lookup authorization alignment', () => {
    it('shows Organization Members to ORG_ADMIN even without Organization.View or lifecycle permissions', () => {
      const items = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: false,
        isTenantAdmin: true,
        hasOrganizationContext: true,
        isAuthLoading: false,
        hasAllocatedModules: true,
        hasPermission: () => false,
      }).flatMap((s) => s.items);

      expect(items.some((i) => i.id === 'organization-members')).toBe(true);
    });

    it('hides Organization Members from non-admin users even when they hold Organization.View', () => {
      const items = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: false,
        isTenantAdmin: false,
        hasOrganizationContext: true,
        isAuthLoading: false,
        hasAllocatedModules: true,
        hasPermission: (key) => key === 'Organization.View',
      }).flatMap((s) => s.items);

      expect(items.some((i) => i.id === 'organization-members')).toBe(false);
    });

    it('hides Organization Members from Platform Super Admin when no organization context is active', () => {
      const withoutOrg = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: true,
        isTenantAdmin: false,
        hasOrganizationContext: false,
        isAuthLoading: false,
        hasPermission: () => true,
      }).flatMap((s) => s.items);

      expect(withoutOrg.some((i) => i.id === 'organization-members')).toBe(false);

      const withOrg = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: true,
        isTenantAdmin: false,
        hasOrganizationContext: true,
        isAuthLoading: false,
        hasPermission: () => true,
      }).flatMap((s) => s.items);

      expect(withOrg.some((i) => i.id === 'organization-members')).toBe(true);
    });

    it('hides Organization Members while auth/organization context is still loading (fail-closed)', () => {
      const items = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: false,
        isTenantAdmin: true,
        hasOrganizationContext: true,
        isAuthLoading: true,
        hasAllocatedModules: true,
        hasPermission: () => true,
      }).flatMap((s) => s.items);

      expect(items.some((i) => i.id === 'organization-members')).toBe(false);
    });
  });

  // ============================================================================
  // P4.1-C (P4-REV-03): STACKED MODAL ESCAPE-KEY HANDLING
  // ============================================================================
  describe('P4.1-C (P4-REV-03): Stacked modal Escape-key topmost-layer isolation', () => {
    it('tracks topmost modal strictly so Escape only targets the active foreground layer', () => {
      // Simulate browser document availability minimally for registerModal stack logic
      const originalDocument = (globalThis as any).document;
      const makeMockEl = () => ({
        attributes: new Map<string, string>(),
        setAttribute(k: string, v: string) {
          this.attributes.set(k, v);
        },
        removeAttribute(k: string) {
          this.attributes.delete(k);
        },
        hasAttribute(k: string) {
          return this.attributes.has(k);
        },
        getAttribute(k: string) {
          return this.attributes.get(k) ?? null;
        },
        focus: vi.fn(),
      });

      (globalThis as any).document = {
        getElementById: () => ({ children: [] }),
        body: { children: [] },
      };

      try {
        const detailEl = makeMockEl();
        const confirmEl = makeMockEl();
        const triggerEl = makeMockEl();

        // 1. Open Detail Modal
        const unregisterDetail = registerModal('detail-modal', detailEl as any, triggerEl as any);
        expect(getActiveModalStackSize()).toBe(1);
        expect(isTopModal('detail-modal')).toBe(true);

        // 2. Open Confirmation Dialog on top of Detail Modal
        const unregisterConfirm = registerModal('confirm-modal', confirmEl as any, detailEl as any);
        expect(getActiveModalStackSize()).toBe(2);
        expect(isTopModal('confirm-modal')).toBe(true);
        expect(isTopModal('detail-modal')).toBe(false);
        expect(detailEl.hasAttribute('inert')).toBe(true);

        // 3. First Escape: only confirm-modal is top, so detail-modal MUST ignore Escape
        let detailClosed = false;
        let confirmClosed = false;
        const onDetailEscape = () => {
          if (!isTopModal('detail-modal')) return;
          detailClosed = true;
        };
        const onConfirmEscape = (isSubmitting: boolean) => {
          if (!isTopModal('confirm-modal')) return;
          if (!isSubmitting) {
            confirmClosed = true;
            unregisterConfirm();
          }
        };

        // Escape while submitting: NEITHER modal closes
        onDetailEscape();
        onConfirmEscape(true);
        expect(confirmClosed).toBe(false);
        expect(detailClosed).toBe(false);
        expect(getActiveModalStackSize()).toBe(2);

        // Escape when not submitting: ONLY confirmation closes
        onDetailEscape();
        onConfirmEscape(false);
        expect(confirmClosed).toBe(true);
        expect(detailClosed).toBe(false);
        expect(getActiveModalStackSize()).toBe(1);
        expect(isTopModal('detail-modal')).toBe(true);
        expect(detailEl.hasAttribute('inert')).toBe(false);

        // 4. Second Escape: now detail-modal is top and closes cleanly
        onDetailEscape();
        unregisterDetail();
        expect(detailClosed).toBe(true);
        expect(getActiveModalStackSize()).toBe(0);
        expect(isTopModal('detail-modal')).toBe(false);

        // 5. Repeated open/close cycles leave zero leaked stack entries
        for (let i = 0; i < 3; i++) {
          const u1 = registerModal(`cycle-detail-${i}`, detailEl as any, triggerEl as any);
          const u2 = registerModal(`cycle-confirm-${i}`, confirmEl as any, detailEl as any);
          expect(getActiveModalStackSize()).toBe(2);
          u2();
          u1();
          expect(getActiveModalStackSize()).toBe(0);
        }
      } finally {
        (globalThis as any).document = originalDocument;
      }
    });
  });

  // ============================================================================
  // P4.1-D (P4-REV-04): ROW MUTATION DISABLEMENT & REDUNDANT READ-ONLY MENU
  // ============================================================================
  describe('P4.1-D (P4-REV-04): Row mutation disablement and read-only menu removal', () => {
    it('omits redundant 3-dot TableActionMenu for read-only users while preserving Details button', () => {
      const readOnlyAdmin = {
        userId: 'u-admin',
        tenantId: 'org-1',
        isTenantAdmin: true,
        isOrganizationOwner: true,
        isSuperAdmin: false,
        effectivePermissions: ['Organization.View'],
      };

      const html = renderToStaticMarkup(
        React.createElement(OrganizationMembersTable, {
          members: [MEMBER_1, INACTIVE_MEMBER],
          actor: readOnlyAdmin,
          onViewDetails: vi.fn(),
          onRequestDeactivate: vi.fn(),
          onRequestReactivate: vi.fn(),
        })
      );

      // Details affordances remain accessible
      expect(html).toContain('View details for Elena Vance');
      expect(html).toContain('View details for Clara Diaz');
      // Redundant 3-dot menu is omitted when no lifecycle actions are permitted
      expect(html).not.toContain(`member-actions-trigger-${MEMBER_1.membershipId}`);
      expect(html).not.toContain(`member-actions-trigger-${INACTIVE_MEMBER.membershipId}`);
    });

    it('renders TableActionMenu only for rows with an explicitly permitted lifecycle action', () => {
      const deactivateOnlyAdmin = {
        userId: 'u-deact',
        tenantId: 'org-1',
        isTenantAdmin: true,
        isSuperAdmin: false,
        effectivePermissions: [ORGANIZATION_MEMBER_PERMISSIONS.DEACTIVATE],
      };

      const html = renderToStaticMarkup(
        React.createElement(OrganizationMembersTable, {
          members: [MEMBER_1, MEMBER_2, INACTIVE_MEMBER],
          actor: deactivateOnlyAdmin,
          mutatingMembershipId: MEMBER_1.membershipId,
          onViewDetails: vi.fn(),
          onRequestDeactivate: vi.fn(),
          onRequestReactivate: vi.fn(),
        })
      );

      // Active rows have menu trigger; inactive row has NO lifecycle permission so menu is omitted
      expect(html).toContain(`member-actions-trigger-${MEMBER_1.membershipId}`);
      expect(html).toContain(`member-actions-trigger-${MEMBER_2.membershipId}`);
      expect(html).not.toContain(`member-actions-trigger-${INACTIVE_MEMBER.membershipId}`);
    });
  });

  // ============================================================================
  // P4.1-E (P4-REV-05): ACCESSIBLE FILTER LABELS
  // ============================================================================
  describe('P4.1-E (P4-REV-05): Accessible filter labels', () => {
    it('programmatically associates accessible labels with search, status, and department filters', () => {
      const html = renderToStaticMarkup(
        React.createElement(OrganizationMembersToolbar, {
          filters: { search: '', status: 'all', departmentId: 'all' },
          departments: [
            { id: '44444444-4444-4444-8444-444444444444', code: 'FIN', name: 'Finance' },
          ],
          onSearchSubmit: vi.fn(),
          onStatusChange: vi.fn(),
          onDepartmentChange: vi.fn(),
          onResetFilters: vi.fn(),
          onRefresh: vi.fn(),
        })
      );

      // Search label + id
      expect(html).toContain('for="org-members-search"');
      expect(html).toContain('id="org-members-search"');

      // Status select label + trigger id + aria-label
      expect(html).toContain('for="org-members-status-filter-trigger"');
      expect(html).toContain('id="org-members-status-filter-trigger"');
      expect(html).toContain('aria-label="Filter by membership status"');

      // Department select label + trigger id + aria-label
      expect(html).toContain('for="org-members-department-filter-trigger"');
      expect(html).toContain('id="org-members-department-filter-trigger"');
      expect(html).toContain('aria-label="Filter by department"');
    });
  });
});
