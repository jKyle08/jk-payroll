// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4: ORGANIZATION MEMBERS UI TEST SUITE
// Covers rendering, search/pagination contracts, strict permission visibility
// policies, lifecycle confirmation dialogs, error handling, and backend enforcement.
// File: tests/module3-phase-p4-organization-members-ui.test.ts
// ==============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { db } from '../src/server/db/repository.js';
import {
  OrganizationMembersMain,
  OrganizationMembersTable,
  OrganizationMembersTableSkeleton,
  OrganizationMembersToolbar,
  OrganizationMemberDetailModal,
  DeactivateMemberDialog,
  ReactivateMemberDialog,
  ORGANIZATION_MEMBER_PERMISSIONS,
  canAccessOrganizationMembersLookup,
  canDeactivateOrganizationMember,
  canReactivateOrganizationMember,
  getAvailableMemberLifecycleActions,
  buildOrganizationMembersQueryString,
  calculateValidPage,
  formatOrganizationMemberApiError,
  fetchOrganizationMembers,
  fetchOrganizationMemberById,
  deactivateOrganizationMember,
  reactivateOrganizationMember,
  OrganizationMemberApiError,
  type OrganizationMemberRecord,
} from '../src/features/organization-members/index.js';
import {
  FLATTENED_NAV_SECTIONS,
  filterNavSections,
} from '../src/client/components/layout/sidebar.js';

const ACTIVE_MEMBER: OrganizationMemberRecord = {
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

const INACTIVE_MEMBER: OrganizationMemberRecord = {
  ...ACTIVE_MEMBER,
  membershipId: '55555555-5555-4555-8555-555555555555',
  userId: '66666666-6666-4666-8666-666666666666',
  fullName: 'Marcus Chen',
  email: 'marcus.chen@acme.test',
  isActive: false,
  isOwner: false,
  roleCode: 'ORG_ADMIN',
  roleName: 'Organization Administrator',
  departmentId: null,
  departmentCode: null,
  departmentName: null,
  authVersion: 4,
  deactivatedAt: '2026-02-01T10:30:00.000Z',
  deactivatedBy: '77777777-7777-4777-8777-777777777777',
  deactivationReason: 'Completed temporary contract assignment',
};

const OWNER_MEMBER: OrganizationMemberRecord = {
  ...ACTIVE_MEMBER,
  membershipId: '88888888-8888-4888-8888-888888888888',
  userId: '99999999-9999-4999-8999-999999999999',
  fullName: 'Sophia Reyes',
  email: 'sophia.reyes@acme.test',
  isActive: true,
  isOwner: true,
  roleCode: 'ORG_ADMIN',
  roleName: 'Organization Administrator',
};

describe('Module 3 Phase P4 — Organization Members UI', () => {
  // ============================================================================
  // 1. PRODUCT OWNER POLICY BOUNDARIES & EXPLICIT PERMISSION VISIBILITY
  // ============================================================================
  describe('1. Permission Visibility & Policy Boundaries', () => {
    it('denies lifecycle actions when explicit permissions are absent (regular user)', () => {
      const regularUser = {
        userId: 'u-1',
        tenantId: 'org-1',
        isSuperAdmin: false,
        isTenantAdmin: false,
        isOrganizationOwner: false,
        effectivePermissions: ['Organization.View'],
      };

      expect(canAccessOrganizationMembersLookup(regularUser)).toBe(false);
      expect(canDeactivateOrganizationMember(regularUser)).toBe(false);
      expect(canReactivateOrganizationMember(regularUser)).toBe(false);
      expect(getAvailableMemberLifecycleActions(regularUser, ACTIVE_MEMBER)).toEqual({
        canDeactivate: false,
        canReactivate: false,
      });
    });

    it('enforces PO policy: ORG_ADMIN without explicit lifecycle permission receives NO implicit action', () => {
      const orgAdminWithoutLifecycle = {
        userId: 'u-admin',
        tenantId: 'org-1',
        isSuperAdmin: false,
        isTenantAdmin: true,
        isOrganizationAdmin: true,
        isOrganizationOwner: false,
        effectivePermissions: [
          'Organization.View',
          'Organization.Edit',
          'Department.View',
          'Role.View',
          'UserRole.View',
        ],
      };

      expect(canAccessOrganizationMembersLookup(orgAdminWithoutLifecycle)).toBe(true);
      expect(canDeactivateOrganizationMember(orgAdminWithoutLifecycle)).toBe(false);
      expect(canReactivateOrganizationMember(orgAdminWithoutLifecycle)).toBe(false);
      expect(getAvailableMemberLifecycleActions(orgAdminWithoutLifecycle, ACTIVE_MEMBER)).toEqual({
        canDeactivate: false,
        canReactivate: false,
      });
      expect(getAvailableMemberLifecycleActions(orgAdminWithoutLifecycle, INACTIVE_MEMBER)).toEqual({
        canDeactivate: false,
        canReactivate: false,
      });
    });

    it('enforces PO policy: Organization Owner status does NOT bypass explicit permission checks', () => {
      const ownerWithoutLifecycle = {
        userId: 'u-owner',
        tenantId: 'org-1',
        isSuperAdmin: false,
        isTenantAdmin: true,
        isOrganizationAdmin: true,
        isOrganizationOwner: true,
        effectivePermissions: ['Organization.View', 'Organization.Edit'],
      };

      expect(canDeactivateOrganizationMember(ownerWithoutLifecycle)).toBe(false);
      expect(canReactivateOrganizationMember(ownerWithoutLifecycle)).toBe(false);
      expect(getAvailableMemberLifecycleActions(ownerWithoutLifecycle, ACTIVE_MEMBER)).toEqual({
        canDeactivate: false,
        canReactivate: false,
      });
    });

    it('enforces PO policy: Platform Super Admin NEVER receives organization-actor lifecycle privileges', () => {
      const superAdminEvenWithKeys = {
        userId: 'u-super',
        tenantId: 'org-1',
        isSuperAdmin: true,
        isTenantAdmin: true,
        isOrganizationOwner: false,
        effectivePermissions: [
          ORGANIZATION_MEMBER_PERMISSIONS.DEACTIVATE,
          ORGANIZATION_MEMBER_PERMISSIONS.REACTIVATE,
        ],
      };

      expect(canDeactivateOrganizationMember(superAdminEvenWithKeys)).toBe(false);
      expect(canReactivateOrganizationMember(superAdminEvenWithKeys)).toBe(false);
      expect(getAvailableMemberLifecycleActions(superAdminEvenWithKeys, ACTIVE_MEMBER)).toEqual({
        canDeactivate: false,
        canReactivate: false,
      });
      expect(getAvailableMemberLifecycleActions(superAdminEvenWithKeys, INACTIVE_MEMBER)).toEqual({
        canDeactivate: false,
        canReactivate: false,
      });
    });

    it('separates Deactivate and Reactivate strictly by explicit permission key and target active state', () => {
      const deactivateOnlyAdmin = {
        userId: 'u-deact',
        tenantId: 'org-1',
        isSuperAdmin: false,
        isTenantAdmin: true,
        effectivePermissions: [ORGANIZATION_MEMBER_PERMISSIONS.DEACTIVATE],
      };

      expect(getAvailableMemberLifecycleActions(deactivateOnlyAdmin, ACTIVE_MEMBER)).toEqual({
        canDeactivate: true,
        canReactivate: false,
      });
      expect(getAvailableMemberLifecycleActions(deactivateOnlyAdmin, INACTIVE_MEMBER)).toEqual({
        canDeactivate: false,
        canReactivate: false,
      });

      const reactivateOnlyAdmin = {
        userId: 'u-react',
        tenantId: 'org-1',
        isSuperAdmin: false,
        isTenantAdmin: true,
        effectivePermissions: [ORGANIZATION_MEMBER_PERMISSIONS.REACTIVATE],
      };

      expect(getAvailableMemberLifecycleActions(reactivateOnlyAdmin, ACTIVE_MEMBER)).toEqual({
        canDeactivate: false,
        canReactivate: false,
      });
      expect(getAvailableMemberLifecycleActions(reactivateOnlyAdmin, INACTIVE_MEMBER)).toEqual({
        canDeactivate: false,
        canReactivate: true,
      });
    });
  });

  // ============================================================================
  // 2. RENDERING STATES, ACCESSIBILITY, AND TABLE / MODAL / DIALOG OUTPUT
  // ============================================================================
  describe('2. UI Rendering States & Accessibility', () => {
    it('renders restricted unauthorized screen for non-admin actors', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(OrganizationMembersMain, {
            actorOverride: {
              userId: 'u-emp',
              tenantId: 'org-1',
              isSuperAdmin: false,
              isTenantAdmin: false,
              effectivePermissions: [],
            },
          })
        )
      );

      expect(html).toContain('data-testid="unauthorized-page"');
      expect(html).toContain('ACCESS DENIED');
      expect(html).not.toContain('Confirm Deactivation');
    });

    it('renders Platform Super Admin read-only policy notice on main page', () => {
      const html = renderToStaticMarkup(
        React.createElement(OrganizationMembersMain, {
          actorOverride: {
            userId: 'u-super',
            tenantId: 'org-1',
            isSuperAdmin: true,
            isTenantAdmin: false,
            effectivePermissions: [
              ORGANIZATION_MEMBER_PERMISSIONS.DEACTIVATE,
              ORGANIZATION_MEMBER_PERMISSIONS.REACTIVATE,
            ],
          },
        })
      );

      expect(html).toContain('Organization Members');
      expect(html).toContain('Platform Super Admin Read-Only Mode');
    });

    it('renders initial skeleton loading state with accessible status attributes', () => {
      const html = renderToStaticMarkup(React.createElement(OrganizationMembersTableSkeleton));
      expect(html).toContain('role="status"');
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain('Loading organization members');
    });

    it('renders empty organization state vs. no search results state distinctly', () => {
      const actor = {
        userId: 'u-admin',
        tenantId: 'org-1',
        isTenantAdmin: true,
        isSuperAdmin: false,
        effectivePermissions: [],
      };

      const emptyOrgHtml = renderToStaticMarkup(
        React.createElement(OrganizationMembersTable, {
          members: [],
          actor,
          isInitialLoading: false,
          isLoading: false,
          hasActiveFilters: false,
          onViewDetails: vi.fn(),
          onRequestDeactivate: vi.fn(),
          onRequestReactivate: vi.fn(),
        })
      );
      expect(emptyOrgHtml).toContain('No Organization Members Found');

      const noSearchHtml = renderToStaticMarkup(
        React.createElement(OrganizationMembersTable, {
          members: [],
          actor,
          isInitialLoading: false,
          isLoading: false,
          hasActiveFilters: true,
          onViewDetails: vi.fn(),
          onRequestDeactivate: vi.fn(),
          onRequestReactivate: vi.fn(),
          onResetFilters: vi.fn(),
        })
      );
      expect(noSearchHtml).toContain('No Matching Members');
      expect(noSearchHtml).toContain('Reset Filters');
    });

    it('renders populated table with semantic headers, owner badge, role, department, and status', () => {
      const actor = {
        userId: 'u-admin',
        tenantId: 'org-1',
        isTenantAdmin: true,
        isSuperAdmin: false,
        effectivePermissions: [
          ORGANIZATION_MEMBER_PERMISSIONS.DEACTIVATE,
          ORGANIZATION_MEMBER_PERMISSIONS.REACTIVATE,
        ],
      };

      const html = renderToStaticMarkup(
        React.createElement(OrganizationMembersTable, {
          members: [OWNER_MEMBER, ACTIVE_MEMBER, INACTIVE_MEMBER],
          actor,
          onViewDetails: vi.fn(),
          onRequestDeactivate: vi.fn(),
          onRequestReactivate: vi.fn(),
        })
      );

      expect(html).toContain('<table');
      expect(html).toContain('scope="col"');
      expect(html).toContain('Sophia Reyes');
      expect(html).toContain('Owner');
      expect(html).toContain('Elena Vance');
      expect(html).toContain('elena.vance@acme.test');
      expect(html).toContain('Finance');
      expect(html).toContain('FIN');
      expect(html).toContain('Marcus Chen');
      expect(html).toContain('Unassigned');
      expect(html).toContain('View details for Elena Vance');
    });

    it('renders detail modal across loading, error, and populated states with strict permission gating', () => {
      const loadingHtml = renderToStaticMarkup(
        React.createElement(OrganizationMemberDetailModal, {
          isOpen: true,
          member: null,
          actor: { isTenantAdmin: true, isSuperAdmin: false, effectivePermissions: [] },
          isLoading: true,
          error: null,
          onClose: vi.fn(),
          onRetry: vi.fn(),
          onRequestDeactivate: vi.fn(),
          onRequestReactivate: vi.fn(),
        })
      );
      expect(loadingHtml).toContain('Loading Membership Details');

      const errorHtml = renderToStaticMarkup(
        React.createElement(OrganizationMemberDetailModal, {
          isOpen: true,
          member: null,
          actor: { isTenantAdmin: true, isSuperAdmin: false, effectivePermissions: [] },
          isLoading: false,
          error: {
            title: 'Membership Not Found',
            message: 'This organization membership could not be found in your current organization.',
            status: 404,
            code: 'ORGANIZATION_MEMBER_NOT_FOUND',
            isPermissionError: false,
            isNotFound: true,
            isConflict: false,
          },
          onClose: vi.fn(),
          onRetry: vi.fn(),
          onRequestDeactivate: vi.fn(),
          onRequestReactivate: vi.fn(),
        })
      );
      expect(errorHtml).toContain('Membership Not Found');

      // Populated modal for ORG_ADMIN without explicit Deactivate permission: button hidden
      const noPermHtml = renderToStaticMarkup(
        React.createElement(OrganizationMemberDetailModal, {
          isOpen: true,
          member: ACTIVE_MEMBER,
          actor: {
            isTenantAdmin: true,
            isOrganizationOwner: true,
            isSuperAdmin: false,
            effectivePermissions: ['Organization.View'],
          },
          isLoading: false,
          error: null,
          onClose: vi.fn(),
          onRetry: vi.fn(),
          onRequestDeactivate: vi.fn(),
          onRequestReactivate: vi.fn(),
        })
      );
      expect(noPermHtml).toContain('Elena Vance');
      expect(noPermHtml).not.toContain('Deactivate Membership');
      expect(noPermHtml).toContain('OrganizationMember.Deactivate');

      // Populated modal for actor WITH explicit Reactivate permission on inactive member
      const withReactivateHtml = renderToStaticMarkup(
        React.createElement(OrganizationMemberDetailModal, {
          isOpen: true,
          member: INACTIVE_MEMBER,
          actor: {
            isTenantAdmin: true,
            isSuperAdmin: false,
            effectivePermissions: [ORGANIZATION_MEMBER_PERMISSIONS.REACTIVATE],
          },
          isLoading: false,
          error: null,
          onClose: vi.fn(),
          onRetry: vi.fn(),
          onRequestDeactivate: vi.fn(),
          onRequestReactivate: vi.fn(),
        })
      );
      expect(withReactivateHtml).toContain('Completed temporary contract assignment');
      expect(withReactivateHtml).toContain('Reactivate Membership');
    });

    it('renders deactivation and reactivation confirmation dialogs with consequence explanations and error feedback', () => {
      const deactivateHtml = renderToStaticMarkup(
        React.createElement(DeactivateMemberDialog, {
          member: ACTIVE_MEMBER,
          isOpen: true,
          isSubmitting: false,
          error: {
            title: 'Membership State Changed',
            message: 'This membership was updated by another request.',
            status: 409,
            code: 'CONCURRENT_STATE_DRIFT',
            isPermissionError: false,
            isNotFound: false,
            isConflict: true,
          },
          onClose: vi.fn(),
          onConfirm: vi.fn(),
        })
      );
      expect(deactivateHtml).toContain('Deactivate Organization Membership');
      expect(deactivateHtml).toContain('immediately revoke their access');
      expect(deactivateHtml).toContain('Elena Vance');
      expect(deactivateHtml).toContain('Reason for deactivation');
      expect(deactivateHtml).toContain('Membership State Changed');
      expect(deactivateHtml).toContain('Confirm Deactivation');

      const reactivateSubmittingHtml = renderToStaticMarkup(
        React.createElement(ReactivateMemberDialog, {
          member: INACTIVE_MEMBER,
          isOpen: true,
          isSubmitting: true,
          error: null,
          onClose: vi.fn(),
          onConfirm: vi.fn(),
        })
      );
      expect(reactivateSubmittingHtml).toContain('Reactivate Organization Membership');
      expect(reactivateSubmittingHtml).toContain('Marcus Chen');
      expect(reactivateSubmittingHtml).toContain('Reactivating...');
      expect(reactivateSubmittingHtml).toContain('disabled');
    });

    it('renders toolbar with active filter chips and search controls', () => {
      const html = renderToStaticMarkup(
        React.createElement(OrganizationMembersToolbar, {
          filters: { search: 'elena', status: 'active', departmentId: 'all' },
          departments: [{ id: '44444444-4444-4444-8444-444444444444', code: 'FIN', name: 'Finance' }],
          onSearchSubmit: vi.fn(),
          onStatusChange: vi.fn(),
          onDepartmentChange: vi.fn(),
          onResetFilters: vi.fn(),
          onRefresh: vi.fn(),
        })
      );
      expect(html).toContain('Search organization members by name or email');
      expect(html).toContain('Active Filters:');
      expect(html).toContain('Status: Active');
      expect(html).toContain('Clear All');
    });
  });

  // ============================================================================
  // 3. SEARCH, PAGINATION, API CLIENT CONTRACTS & ERROR SANITIZATION
  // ============================================================================
  describe('3. API Client Contracts, Pagination & Error Sanitization', () => {
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      vi.restoreAllMocks();
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it('builds strict query strings with only P3-supported parameters (never organizationId/actorId)', () => {
      const qs = buildOrganizationMembersQueryString({
        status: 'active',
        departmentId: '44444444-4444-4444-8444-444444444444',
        search: '  elena  ',
        limit: 25,
        offset: 50,
      });

      const parsed = new URLSearchParams(qs);
      expect(parsed.get('status')).toBe('active');
      expect(parsed.get('departmentId')).toBe('44444444-4444-4444-8444-444444444444');
      expect(parsed.get('search')).toBe('elena');
      expect(parsed.get('limit')).toBe('25');
      expect(parsed.get('offset')).toBe('50');
      expect(parsed.has('organizationId')).toBe(false);
      expect(parsed.has('actorId')).toBe(false);
      expect(parsed.has('page')).toBe(false);
    });

    it('clamps pagination safely when result count shrinks after search or mutation', () => {
      expect(calculateValidPage(4, 20, 10)).toBe(2);
      expect(calculateValidPage(3, 0, 25)).toBe(1);
      expect(calculateValidPage(2, 50, 25)).toBe(2);
      expect(calculateValidPage(0, 100, 25)).toBe(1);
    });

    it('sends strict payloads on deactivate and reactivate without actorId/organizationId/isOwner/roleId', async () => {
      const fetchMock = vi.fn();
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: [ACTIVE_MEMBER],
            meta: { total: 1, limit: 25, offset: 0 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const listRes = await fetchOrganizationMembers({ status: 'active', limit: 25, offset: 0 });
      expect(listRes.items).toHaveLength(1);
      expect(listRes.meta.total).toBe(1);
      expect(String(fetchMock.mock.calls[0][0])).toBe(
        '/api/organization-members?status=active&limit=25&offset=0'
      );

      // Deactivate with reason
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              success: true,
              changed: true,
              outcome: 'DEACTIVATED',
              membershipId: ACTIVE_MEMBER.membershipId,
              organizationId: ACTIVE_MEMBER.organizationId,
              userId: ACTIVE_MEMBER.userId,
              isActive: false,
              authVersion: 3,
              auditId: 'audit-1',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const deactRes = await deactivateOrganizationMember(ACTIVE_MEMBER.membershipId, {
        reason: 'Offboarding complete',
      });
      expect(deactRes.outcome).toBe('DEACTIVATED');
      const deactBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
      expect(deactBody).toEqual({ reason: 'Offboarding complete' });
      expect(deactBody.actorId).toBeUndefined();
      expect(deactBody.organizationId).toBeUndefined();
      expect(deactBody.isOwner).toBeUndefined();
      expect(deactBody.roleId).toBeUndefined();

      // Reactivate with strict empty object {}
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              success: true,
              changed: true,
              outcome: 'REACTIVATED',
              membershipId: INACTIVE_MEMBER.membershipId,
              organizationId: INACTIVE_MEMBER.organizationId,
              userId: INACTIVE_MEMBER.userId,
              isActive: true,
              authVersion: 5,
              auditId: 'audit-2',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const reactRes = await reactivateOrganizationMember(INACTIVE_MEMBER.membershipId);
      expect(reactRes.outcome).toBe('REACTIVATED');
      expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({});
    });

    it('surfaces 403, 404, and 409 errors safely without leaking SQL or stack traces', async () => {
      const fetchMock = vi.fn();
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            code: 'INSUFFICIENT_PERMISSIONS',
            error: 'Forbidden: Explicit OrganizationMember.Deactivate permission is required',
            requiredPermission: 'OrganizationMember.Deactivate',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      );

      await expect(
        deactivateOrganizationMember(ACTIVE_MEMBER.membershipId)
      ).rejects.toMatchObject({
        name: 'OrganizationMemberApiError',
        status: 403,
        code: 'INSUFFICIENT_PERMISSIONS',
      });

      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            code: 'ORGANIZATION_MEMBER_NOT_FOUND',
            error: 'Organization membership not found',
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } }
        )
      );

      await expect(fetchOrganizationMemberById(ACTIVE_MEMBER.membershipId)).rejects.toMatchObject({
        status: 404,
        code: 'ORGANIZATION_MEMBER_NOT_FOUND',
      });

      const formatted403 = formatOrganizationMemberApiError(
        new OrganizationMemberApiError('Forbidden', 403, 'INSUFFICIENT_PERMISSIONS')
      );
      expect(formatted403.isPermissionError).toBe(true);
      expect(formatted403.title).toBe('Permission Required');

      const formatted409 = formatOrganizationMemberApiError(
        new OrganizationMemberApiError('Concurrent conflict', 409, 'CONCURRENT_STATE_DRIFT')
      );
      expect(formatted409.isConflict).toBe(true);
      expect(formatted409.title).toBe('Membership State Changed');

      const formattedLeaky = formatOrganizationMemberApiError(
        new OrganizationMemberApiError(
          'SELECT * FROM organization_members violates row-level security at node_modules/pg/index.js:12:4',
          500,
          'INTERNAL_ERROR'
        ),
        'Unable to load organization members.'
      );
      expect(formattedLeaky.message).toBe('Unable to load organization members.');
      expect(formattedLeaky.message).not.toContain('SELECT');
      expect(formattedLeaky.message).not.toContain('node_modules');
    });
  });

  // ============================================================================
  // 4. SIDEBAR NAVIGATION INTEGRATION
  // ============================================================================
  describe('4. Navigation Integration', () => {
    it('registers Organization Members in FLATTENED_NAV_SECTIONS and filters by tenant-admin lookup eligibility', () => {
      const adminSection = FLATTENED_NAV_SECTIONS.find((s) => s.id === 'admin-sec');
      const navItem = adminSection?.items.find((i) => i.id === 'organization-members');

      expect(navItem).toBeDefined();
      expect(navItem?.path).toBe('/admin/organization-members');
      expect(navItem?.tenantAdminOnly).toBe(true);

      const visibleToOrgAdmin = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: false,
        isTenantAdmin: true,
        hasOrganizationContext: true,
        hasAllocatedModules: true,
        hasPermission: () => false,
      }).flatMap((s) => s.items);

      expect(visibleToOrgAdmin.some((i) => i.id === 'organization-members')).toBe(true);

      const hiddenFromNonAdmin = filterNavSections(FLATTENED_NAV_SECTIONS, {
        isSuper: false,
        isTenantAdmin: false,
        hasOrganizationContext: true,
        hasAllocatedModules: true,
        hasPermission: (key) => key === 'Organization.View',
      }).flatMap((s) => s.items);

      expect(hiddenFromNonAdmin.some((i) => i.id === 'organization-members')).toBe(false);
    });
  });

  // ============================================================================
  // 5. BACKEND AUTHORIZATION REMAINS FINAL AUTHORITY (NEGATIVE SECURITY CHECKS)
  // ============================================================================
  describe('5. Backend Enforcement When UI Controls Are Bypassed', () => {
    const app = createApp();

    it('rejects direct lifecycle API calls from ORG_ADMIN/Owner without explicit permission and from SuperAdmin', async () => {
      const orgId = '44000000-0000-4000-8000-000000000001';
      const adminId = '44000000-0000-4000-8000-000000000010';
      const superId = '44000000-0000-4000-8000-000000000011';
      const targetId = '44000000-0000-4000-8000-000000000012';
      const targetMembershipId = '44000000-0000-4000-8000-000000000099';
      const now = new Date();

      db.tenants.set(orgId, {
        id: orgId,
        code: 'P4-TEST',
        name: 'P4 Test Org',
        slug: 'p4-test-org',
        isActive: true,
        status: 'ACTIVE',
        tier: 'ENTERPRISE',
        createdAt: now,
        updatedAt: now,
      } as any);

      db.profiles.set(adminId, {
        id: adminId,
        tenantId: orgId,
        organizationId: orgId,
        email: 'owner-admin@p4.test',
        fullName: 'Owner Admin',
        isActive: true,
        isTenantAdmin: true,
        isSuperAdmin: false,
        createdAt: now,
        updatedAt: now,
      } as any);

      db.profiles.set(superId, {
        id: superId,
        tenantId: orgId,
        organizationId: orgId,
        email: 'super@p4.test',
        fullName: 'Platform Super Admin',
        isActive: true,
        isTenantAdmin: false,
        isSuperAdmin: true,
        createdAt: now,
        updatedAt: now,
      } as any);

      db.organizationMembers.set(`${orgId}:${adminId}`, {
        id: '44000000-0000-4000-8000-000000000098',
        organizationId: orgId,
        userId: adminId,
        isOwner: true,
        isActive: true,
        authVersion: 1,
        createdAt: now,
        updatedAt: now,
      } as any);

      db.organizationMembers.set(`${orgId}:${targetId}`, {
        id: targetMembershipId,
        organizationId: orgId,
        userId: targetId,
        isOwner: false,
        isActive: true,
        authVersion: 1,
        createdAt: now,
        updatedAt: now,
      } as any);

      try {
        const ownerAdminToken = generateTestToken({
          userId: adminId,
          email: 'owner-admin@p4.test',
          tenantId: orgId,
          isTenantAdmin: true,
          isSuperAdmin: false,
          authVersion: 1,
        });

        const superToken = generateTestToken({
          userId: superId,
          email: 'super@p4.test',
          tenantId: orgId,
          isTenantAdmin: false,
          isSuperAdmin: true,
        });

        // Even if a client manually calls POST /deactivate despite hidden UI, backend returns 403
        const adminRes = await request(app)
          .post(`/api/organization-members/${targetMembershipId}/deactivate`)
          .set('Authorization', `Bearer ${ownerAdminToken}`)
          .send({});
        expect(adminRes.status).toBe(403);
        expect(adminRes.body.code).toBe('INSUFFICIENT_PERMISSIONS');

        const superRes = await request(app)
          .post(`/api/organization-members/${targetMembershipId}/reactivate`)
          .set('Authorization', `Bearer ${superToken}`)
          .send({});
        expect(superRes.status).toBe(403);
        expect(superRes.body.code).toBe('ORGANIZATION_LIFECYCLE_FORBIDDEN');
      } finally {
        db.tenants.delete(orgId);
        db.profiles.delete(adminId);
        db.profiles.delete(superId);
        db.organizationMembers.delete(`${orgId}:${adminId}`);
        db.organizationMembers.delete(`${orgId}:${targetId}`);
      }
    });
  });
});
