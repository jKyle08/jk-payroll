# PayPulse — Module 3, Phase P4.1: Organization Members UI Remediation Handover

**Project:** PayPulse (JK Payroll)  
**Phase:** Module 3 — Phase P4.1 (Organization Members UI Remediation)  
**Design System:** Balanced Glossy Graphite  
**Status:** Complete — Stopped Pending Independent P4.1 Acceptance Review  
**Date:** 2026-12-06

---

## 1. Executive Summary

Phase P4.1 remediates all five findings (`P4-REV-01` through `P4-REV-05`) identified in the independent P4 acceptance review (`PAYPULSE_MODULE_3_PHASE_P4_INDEPENDENT_ACCEPTANCE_REVIEW.md`) without altering any backend code, database migrations, RLS policies, RPCs, permission catalog entries, or Product Owner policies.

Key outcomes:
- **`P4-REV-01` (Medium):** Implemented strict organization-epoch isolation (`createOrganizationContextRequestGuard`), `AbortController` request cancellation, synchronized org-switch state reset (`syncedOrgKey`), and stale-dialog/reconciliation cleanup across `use-organization-members.ts`, `organization-member.client.ts`, and `OrganizationMembersMain.tsx`.
- **`P4-REV-02` (Medium):** Aligned `organization-members` sidebar visibility (`tenantAdminOnly: true`) with backend `requireTenantAdmin` lookup eligibility and active organization context, with fail-closed `isAuthLoading` protection.
- **`P4-REV-03` (Medium):** Added topmost-modal stack ownership (`isTopModal`) to `modal-inert.ts` and enforced it in `Modal.tsx` and `ConfirmDialog.tsx` (plus defense-in-depth `onClose` gating in `OrganizationMembersMain.tsx`), ensuring `Escape` only dismisses the active foreground dialog.
- **`P4-REV-04` (Low):** Extended table lifecycle disablement across all rows while any mutation is in flight and removed the redundant 3-dot `TableActionMenu` for read-only users while preserving accessible `Details` affordances.
- **`P4-REV-05` (Low):** Added programmatically associated accessible `<label htmlFor="...">` elements, trigger IDs, and `aria-label` attributes to the search, status, and department filter controls.
- Verified with 13 new P4.1 regression tests (84/84 targeted tests passing), full `npm test` (948/960 passing, 0 newly introduced failures), `npx tsc --noEmit` (0 errors), and `npm run build:client` (clean production bundle).

---

## 2. Baseline Git State and Final Git State

### Baseline (Before P4.1 Edits)
- **Branch:** `main`
- **HEAD Commit:** `54f595be4ce63fb382b3b20de17fdb1ef6d78196`
- **Staged Changes:** None
- **Working Tree Status Entries:** 90

### Final (After P4.1 Edits)
- **Branch:** `main`
- **HEAD Commit:** `54f595be4ce63fb382b3b20de17fdb1ef6d78196`
- **Staged Changes:** None
- **Working Tree Status Entries:** 97 (+5 newly modified shared UI/layout files for P4.1, +1 new P4.1 test file, +1 P4.1 handover report)
- **Git Preservation:** Zero mutating git commands (`reset`, `clean`, `checkout`, `switch`, `stash`, `restore`, `revert`, `add`, `commit`) were executed. All pre-existing user changes and unrelated files remain intact.

---

## 3. P4.1 Scope Completed

All five authorized findings were remediated strictly within frontend/test scope:
- `P4.1-A` (`P4-REV-01`): Organization-switch race and stale state protection.
- `P4.1-B` (`P4-REV-02`): Sidebar visibility and lookup authorization alignment.
- `P4.1-C` (`P4-REV-03`): Stacked modal `Escape`-key topmost-layer isolation.
- `P4.1-D` (`P4-REV-04`): Global row mutation disablement and removal of redundant read-only menu.
- `P4.1-E` (`P4-REV-05`): Programmatically associated accessible filter labels.

---

## 4. P4-REV-01 through P4-REV-05 Remediation Matrix

| Finding ID | Root Cause | Changed Files & Key Symbols | Exact Remediation | Regression Tests |
| --- | --- | --- | --- | --- |
| **P4-REV-01** (Medium) | Same-commit org-switch effect fired `loadMembers` with prior org's `filters`/`page`; `pendingDeactivate`/`pendingReactivate` not cleared on org switch; post-mutation reconciliation used stale closure `selectedMembershipId`/`filters`/`page`. | `organization-member.client.ts`, `use-organization-members.ts` (`createOrganizationContextRequestGuard`, `useOrganizationMembers`), `OrganizationMembersMain.tsx`, `index.ts` | Added `AbortSignal` support to GET requests; introduced monotonic org-epoch + request-ID guard; gated list fetch on `syncedOrgKey === organizationKey`; cleared pending dialogs/errors on `organizationKey` change; guarded post-mutation reconciliation and toast/live announcements with epoch/org-key and live `selectedMembershipIdRef`. | `tests/module3-phase-p4-1-remediation.test.ts` (5 tests: Org A->B list, detail/mutation epoch, overlapping search, A->B->A session isolation, `AbortSignal` forwarding) — **5/5 passed** |
| **P4-REV-02** (Medium) | `organization-members` sidebar item gated on `Organization.View` without tenant-admin or Super Admin org-context check. | `src/client/components/layout/sidebar.tsx` (`NavItem`, `FilterNavOptions`, `filterNavSections`), `AppSidebar.tsx`, `AppLayout.tsx` | Added `tenantAdminOnly: true` on `organization-members`; updated `filterNavSections` to require `isTenantAdmin` (for non-SuperAdmin), `hasOrganizationContext` (for SuperAdmin), and `!isAuthLoading` (fail-closed during load). | `tests/module3-phase-p4-1-remediation.test.ts` (4 tests: ORG_ADMIN without `Organization.View`, non-admin with `Organization.View`, SuperAdmin with/without org context, `isAuthLoading`) + `tests/sidebar.test.ts` (11/11) — **Passed** |
| **P4-REV-03** (Medium) | `Modal.tsx` and `ConfirmDialog.tsx` handled document-level `Escape` without checking if they were the topmost modal on `activeModalStack`. | `src/client/components/ui/modal-inert.ts` (`isTopModal`, `getActiveModalStackSize`), `Modal.tsx`, `ConfirmDialog.tsx`, `OrganizationMembersMain.tsx` | Added `isTopModal(id)` check at the top of `handleKeyDown` in `Modal` and `ConfirmDialog`; added defense-in-depth guard on `OrganizationMemberDetailModal`'s `onClose` while a child confirmation dialog is open. | `tests/module3-phase-p4-1-remediation.test.ts` (1 comprehensive stacked-modal lifecycle test covering submitting Escape, first Escape, second Escape, and repeated open/close cycles) — **Passed** |
| **P4-REV-04** (Low) | Table disabled only the mutating row (`mutatingMembershipId === member.membershipId`) and rendered a 3-dot `TableActionMenu` containing only `View Details` for read-only users. | `src/features/organization-members/components/OrganizationMembersTable.tsx`, `OrganizationMembersMain.tsx` | Disabled all row lifecycle actions whenever `Boolean(mutatingMembershipId)` is true with handler guard; omitted `<TableActionMenu>` when `canDeactivate === false && canReactivate === false` while preserving inline `Details` button and clickable member name. | `tests/module3-phase-p4-1-remediation.test.ts` (2 tests: read-only menu omission, permission-scoped row menu rendering) — **2/2 passed** |
| **P4-REV-05** (Low) | Status and Department `CustomSelect` controls lacked programmatic labels / `aria-label`. | `src/client/components/ui/CustomSelect.tsx`, `src/features/organization-members/components/OrganizationMembersToolbar.tsx` | Added `ariaLabel` prop and trigger `id` to `CustomSelect`; added `<label htmlFor="..." className="sr-only">`, matching `id`s, and `ariaLabel` to Search, Status, and Department controls. | `tests/module3-phase-p4-1-remediation.test.ts` (1 test verifying `for`/`id`/`aria-label` across all three filters) — **Passed** |

---

## 5. Changed Files and Relevant Functions

### Created Files (P4.1)
1. `tests/module3-phase-p4-1-remediation.test.ts`
2. `PAYPULSE_MODULE_3_PHASE_P4_1_REMEDIATION_HANDOVER.md`

### Modified Files (P4.1)
1. `src/features/organization-members/services/organization-member.client.ts` — `OrganizationMemberRequestOptions`, `signal` forwarding in `fetchOrganizationMembers`, `fetchOrganizationMemberById`, `fetchOrganizationMemberDepartmentOptions`.
2. `src/features/organization-members/hooks/use-organization-members.ts` — `createOrganizationContextRequestGuard`, `syncedOrgKey`, `listAbortRef`/`detailAbortRef`, live refs (`filtersRef`, `pageRef`, `pageSizeRef`, `selectedMembershipIdRef`), epoch-guarded mutations.
3. `src/features/organization-members/components/OrganizationMembersMain.tsx` — org-switch cleanup `useEffect`, `activeOrgKeyRef` mutation guards, `isMutating` request guards, detail modal `onClose` stacking guard.
4. `src/features/organization-members/components/OrganizationMembersTable.tsx` — `isAnyMutationInFlight` global disablement, `hasLifecycleActions` conditional `TableActionMenu`.
5. `src/features/organization-members/components/OrganizationMembersToolbar.tsx` — sr-only `<label>` + `id` + `ariaLabel` for Search, Status, Department filters.
6. `src/features/organization-members/index.ts` — exported `createOrganizationContextRequestGuard`, `OrganizationContextRequestGuard`, `OrganizationMemberRequestOptions`.
7. `src/client/components/layout/sidebar.tsx` — `tenantAdminOnly`, `isTenantAdmin`, `hasOrganizationContext`, `isAuthLoading` in `NavItem`, `FilterNavOptions`, `filterNavSections`.
8. `src/client/components/layout/AppSidebar.tsx` — wired `isTenantAdmin`, `hasOrganizationContext`, `isAuthLoading` into `filterNavSections`.
9. `src/client/layouts/AppLayout.tsx` — passed `isTenantAdmin`, `hasOrganizationContext`, and `isAuthLoading` to `<AppSidebar>`.
10. `src/client/components/ui/modal-inert.ts` — added `isTopModal` and `getActiveModalStackSize`.
11. `src/client/components/ui/Modal.tsx` — added `isTopModal(modalId)` guard in `handleKeyDown`.
12. `src/client/components/ui/ConfirmDialog.tsx` — added `isTopModal(dialogId)` guard in `handleKeyDown`.
13. `src/client/components/ui/CustomSelect.tsx` — added `ariaLabel` prop and `${id}-trigger` button ID + `aria-label`.
14. `tests/module3-phase-p4-organization-members-ui.test.ts` — updated Section 4 sidebar navigation assertion to match `tenantAdminOnly: true`.

---

## 6. Organization-Context Race Protection Design

`useOrganizationMembers` uses a two-layer boundary:
1. **Transport Cancellation (`AbortController`):** Every list, detail, and department `GET` call receives an `AbortSignal`. Switching organizations, changing filters/page, selecting another member, or unmounting immediately aborts prior in-flight requests.
2. **Monotonic Epoch & Request Generation (`createOrganizationContextRequestGuard`):**
   - Every `organizationKey` transition increments `epoch` (`A -> B -> A` yields `1 -> 2 -> 3`), invalidating every request and mutation initiated in any prior session—even if the user returns to Organization A.
   - `syncedOrgKey` defers the next organization's list fetch until `filters` and `page` have reset to `INITIAL_MEMBER_FILTERS` and `1`, preventing Organization A's `departmentId`/`search`/`page` from ever being sent under Organization B's session.
   - `OrganizationMembersMain` clears `pendingDeactivate`, `pendingReactivate`, `mutationError`, and `liveAnnouncement` on `organizationKey` change and checks `activeOrgKeyRef.current === initiatedOrgKey` before showing any mutation toast or error.

---

## 7. Sidebar Authorization Alignment Explanation

- Backend `GET /api/organization-members` enforces `authMiddleware` + `requireTenantAdmin` (`isTenantAdmin || isSuperAdmin`) + non-null `organizationId`.
- `organization-members` now uses `tenantAdminOnly: true` instead of `requiredPermission: PERMISSIONS.ORGANIZATION.VIEW`:
  - `ORG_ADMIN` (`isTenantAdmin: true`) sees the link even without `Organization.View` or lifecycle permissions (read-only view when lifecycle keys are absent).
  - Non-admin users with `Organization.View` do not see a dead-end link.
  - Platform Super Admin sees the link only when `hasOrganizationContext === true` (and remains strictly read-only on the page, with zero lifecycle actions).
  - While `isAuthLoading === true`, the item is hidden fail-closed.

---

## 8. Modal Stacking and Keyboard Behavior Explanation

- `modal-inert.ts` exposes `isTopModal(id)` backed by `activeModalStack`.
- Both `Modal.tsx` (`handleKeyDown`) and `ConfirmDialog.tsx` (`handleKeyDown`) return early if `!isTopModal(...)`.
- When `DeactivateMemberDialog` or `ReactivateMemberDialog` opens over `OrganizationMemberDetailModal`:
  - First `Escape`: handled only by the confirmation dialog (blocked if `isSubmitting === true`, leaving both modals intact; otherwise closes only the confirmation dialog and restores focus to the detail modal).
  - Second `Escape`: now `OrganizationMemberDetailModal` is top of stack and closes cleanly.
- `OrganizationMembersMain` additionally guards `OrganizationMemberDetailModal`'s `onClose` while a confirmation dialog is open.

---

## 9. Accessibility Improvements

- Programmatic `<label htmlFor="...">` + matching `id` + `aria-label` on Search (`org-members-search`), Status (`org-members-status-filter-trigger`), and Department (`org-members-department-filter-trigger`).
- Removed redundant 3-dot `TableActionMenu` for read-only rows, reducing redundant tab stops while keeping `View details for <member>` buttons intact.
- Preserved Balanced Glossy Graphite layout and visual hierarchy unchanged.

---

## 10. Test Commands and Exact Results

| Suite / Check | Exact Command | Result |
| --- | --- | --- |
| Targeted P4.1 + P4 + Frontend + P3 Suites | `npx vitest run tests/module3-phase-p4-1-remediation.test.ts tests/module3-phase-p4-organization-members-ui.test.ts tests/sidebar.test.ts tests/table-action-menu.test.ts tests/system-state.test.ts tests/module3-phase-p3-backend-cutover.test.ts tests/module3-phase-p3-1-remediation.test.ts tests/module3-phase-p3-2-remediation.test.ts` | **PASS — 8/8 files, 84/84 tests** (`p4-1-remediation`: 13/13, `p4-ui`: 19/19, `sidebar`: 11/11, `table-action-menu`: 4/4, `system-state`: 12/12, `p3-cutover`: 6/6, `p3-1`: 9/9, `p3-2`: 10/10) |
| Full Vitest Regression Suite | `npm test` | **63/68 files passed, 948/960 tests passed** (12 pre-existing unrelated backend failures; **0 newly introduced failures**) |
| TypeScript Check | `npx tsc --noEmit` | **PASS — exit code 0 (0 errors)** |
| Client Production Build | `npm run build:client` | **PASS — exit code 0 (`vite build` succeeded in 9.36s)** |

---

## 11. Browser Verification Results and Limitations

- **Limitation:** Real browser execution (Playwright / Cypress / jsdom interactive DOM runner) is not installed in this repository (`package.json` runs Vitest in the Node environment), and no live authenticated Supabase/backend session is provisioned in this offline phase.
- **Unverified in Live Browser (Remaining for P4.1 Acceptance / P5):**
  - Live interactive Org A -> Org B switching in a browser session.
  - Real browser keyboard focus trapping/restoration and `Escape` sequencing in DOM.
  - Visual contrast and responsive layout verification across desktop/tablet/mobile viewports.
- No browser verification is claimed where only Node unit/SSR tests were executed.

---

## 12. Existing Baseline Failures vs. Newly Introduced Failures

- **Baseline (Pre-P4 / Post-P4):** 12 failures across 5 unrelated backend suites (`security-auth-phase1.test.ts` [2], `security-org-context-phase2.test.ts` [6], `security-phase1.test.ts` [1], `wp2-corrective-hardening.test.ts` [2], `dashboard.test.ts` [1]).
- **Current (Post-P4.1):** Exact same 12 failures across the same 5 unrelated backend suites (63/68 files passed, 948/960 tests passed).
- **Newly Introduced Failures:** **0**.

---

## 13. Non-Scope & Policy Preservation Confirmation

Explicit confirmation:
- **Zero** backend routes, controllers, services, middleware, or repositories were modified.
- **Zero** database schemas, migrations, SQL functions, triggers, or RLS policies were modified.
- **Zero** permission catalog entries, automatic grants, or Product Owner policies were altered.
- **Zero** hosted Supabase, P5, or deployment operations were performed.

---

## 14. Remaining Risks and External Dependencies

- Live browser E2E verification of interactive org-switching, focus restoration, and responsive layouts remains dependent on a browser test environment / staging session.
- The 12 pre-existing unrelated backend test failures remain outside P4.1 scope.

---

## 15. Recommended Next Step

**Independent P4.1 Acceptance Review.**  
All implementation work has stopped at the P4.1 boundary pending explicit Product Owner authorization.
