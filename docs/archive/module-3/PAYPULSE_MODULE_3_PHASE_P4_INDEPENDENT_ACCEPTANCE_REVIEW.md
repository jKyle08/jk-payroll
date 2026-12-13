# PAYPULSE — MODULE 3 PHASE P4
# Independent Acceptance Review: Organization Members UI

**Project:** PayPulse / JK Payroll  
**Review Phase:** Module 3 — Phase P4 (Organization Members UI)  
**Review Type:** Independent, Adversarial, Read-Only Acceptance Audit  
**Design System:** Balanced Glossy Graphite  
**Review Date:** 2026-12-05  
**Final Verdict:** **PASS WITH QUALIFICATIONS**

---

## 1. Executive Summary

An independent, read-only adversarial audit was performed against the Module 3 Phase P4 Organization Members UI implementation and the submitted handover report (`PAYPULSE_MODULE_3_PHASE_P4_ORGANIZATION_MEMBERS_UI_HANDOVER.md`).

Core P4 objectives, strict P3 API contract adherence, and all 11 Product Owner security policies are **preserved** in the implementation and independently verified against source code and executable tests:
- Zero backend, migration, RLS, RPC, hosted Supabase, or deployment changes were introduced.
- Explicit lifecycle permission gating (`OrganizationMember.Deactivate`, `OrganizationMember.Reactivate`) is fail-closed with zero Owner bypass, zero `ORG_ADMIN` implicit grant, and strict Platform Super Admin exclusion.
- Backend enforcement remains the final authorization authority.
- All 55 targeted tests (including 19 P4 tests), `npx tsc --noEmit`, and `npm run build:client` passed on independent reproduction; full `npm test` confirmed zero P4-introduced regressions (935/947 passing vs. 916/928 pre-P4).

However, adversarial code inspection identified **3 Medium** and **2 Low** confirmed frontend defects, plus **1 Informational** verification limitation:
- **P4-REV-01 (Medium):** Organization-switch race condition and stale dialog/reconciliation state in `useOrganizationMembers` and `OrganizationMembersMain`.
- **P4-REV-02 (Medium):** Sidebar navigation visibility mismatch for `ORG_ADMIN`, non-admin users with `Organization.View`, and Platform Super Admin.
- **P4-REV-03 (Medium):** Stacked modal `Escape` key conflict when lifecycle confirmation dialogs open over `OrganizationMemberDetailModal`.
- **P4-REV-04 (Low):** Per-row-only mutation disablement and redundant `TableActionMenu` for read-only users.
- **P4-REV-05 (Low):** Unlabeled Status and Department `CustomSelect` dropdowns in `OrganizationMembersToolbar`.
- **P4-REV-06 (Informational):** Node-only SSR test coverage (no browser DOM/focus/E2E verification) and no lint script in `package.json`.

No Critical or High defects were found. The verdict is **PASS WITH QUALIFICATIONS**, with targeted P4.1 remediation recommended for the three Medium findings before P5 / production sign-off.

---

## 2. Final Verdict

**PASS WITH QUALIFICATIONS**

- **Critical findings:** 0
- **High findings:** 0
- **Medium findings:** 3 (`P4-REV-01`, `P4-REV-02`, `P4-REV-03`)
- **Low findings:** 2 (`P4-REV-04`, `P4-REV-05`)
- **Informational findings:** 1 (`P4-REV-06`)

---

## 3. Scope and Authorization

- **Authorized:** Read-only inspection of source files, git state/diffs, backend API contracts, routing, permissions, UI primitives, and execution of safe local tests, TypeScript checks, and client build. Creation of this independent review report only.
- **Prohibited (Strictly Observed):** Zero modifications to application files, test files, backend code, migrations, RLS/RPCs, or git index/history. No hosted Supabase access, no P5 execution, and no deployment commands.

---

## 4. Repository Baseline and Preservation Evidence

Captured via read-only git commands (`git branch --show-current`, `git rev-parse HEAD`, `git diff --cached --stat`, `git status --short`, `git ls-files --deleted`):

- **Current Branch:** `main`
- **Current HEAD Commit:** `54f595be4ce63fb382b3b20de17fdb1ef6d78196`
- **Staged Changes:** None (`git diff --cached --stat` returned empty)
- **Deleted Files:** None (`git ls-files --deleted` returned empty)
- **Modified Tracked Files:** 47 (exact match to handover baseline; only `src/client/RootApp.tsx` and `src/client/components/layout/sidebar.tsx` contain P4 additions)
- **Untracked Files/Directories:** Match handover baseline plus P4 frontend files, `tests/module3-phase-p4-organization-members-ui.test.ts`, `PAYPULSE_MODULE_3_PHASE_P4_ORGANIZATION_MEMBERS_UI_HANDOVER.md`, and this review report.
- **Git Preservation:** Zero mutating git commands (`reset`, `checkout`, `switch`, `stash`, `clean`, `restore`, `revert`, `add`, `commit`) were executed. All pre-existing user changes remain intact.

---

## 5. Actual P4 File Inventory

Independently verified via filesystem listing (`Get-ChildItem -Path src/features/organization-members -Recurse -File`) and `git diff`:

### P4 Created Files (11 code/test files + 1 handover doc)
1. `src/features/organization-members/types.ts`
2. `src/features/organization-members/utils/member-permissions.ts`
3. `src/features/organization-members/services/organization-member.client.ts`
4. `src/features/organization-members/hooks/use-organization-members.ts`
5. `src/features/organization-members/components/OrganizationMembersToolbar.tsx`
6. `src/features/organization-members/components/OrganizationMembersTable.tsx`
7. `src/features/organization-members/components/OrganizationMemberDetailModal.tsx`
8. `src/features/organization-members/components/MemberLifecycleDialogs.tsx`
9. `src/features/organization-members/components/OrganizationMembersMain.tsx`
10. `src/features/organization-members/index.ts`
11. `tests/module3-phase-p4-organization-members-ui.test.ts`
12. `PAYPULSE_MODULE_3_PHASE_P4_ORGANIZATION_MEMBERS_UI_HANDOVER.md`

### P4 Modified Tracked Files (2 files)
1. `src/client/RootApp.tsx` (lines 13, 270–279)
2. `src/client/components/layout/sidebar.tsx` (lines 15, 116–123, 253–260)

### Pre-Existing P3 Backend Files (Verified Unmodified by P4)
- `src/features/organization-members/organization-member.routes.ts`
- `src/features/organization-members/organization-member.schema.ts`
- `src/features/organization-members/organization-member.controller.ts`
- `src/features/organization-members/organization-member.service.ts`

*Note:* The P4 handover's file list is complete and accurate; no undisclosed files were created or modified.

---

## 6. Architecture and Integration Review

- **Layer Separation:** `src/features/organization-members/index.ts` exports strictly client-safe modules (zero Express/Supabase/Node server imports), verified by clean Vite client bundling (`npm run build:client`).
- **Authentication:** All HTTP calls in `organization-member.client.ts` (lines 58, 81, 116, 147, 179) route through `authFetch` (`src/client/lib/auth-session.ts`), preserving Bearer token injection, single-flight refresh, and fail-closed `401` session timeout.
- **No CRUD Expansion:** Only member lookup, detail view, deactivation, and reactivation are implemented; no create-member, delete-member, role-editing, or transfer workflows exist.
- **Routing (`src/client/RootApp.tsx:270-279`):** `/admin/organization-members` is wrapped in `<ProtectedDashboardLayout><SystemAvailabilityGuard><OrganizationMembersMain /></SystemAvailabilityGuard></ProtectedDashboardLayout>`, enforcing authentication, maintenance/no-modules checks, and `<UnauthorizedPage />` for non-admin direct URL access (`OrganizationMembersMain.tsx:91-93`).

---

## 7. Security Findings

### Verified Secure Controls
1. **Explicit Lifecycle Permission Gating (`member-permissions.ts:61-103`):**
   - `canDeactivateOrganizationMember` and `canReactivateOrganizationMember` return `false` when `!user`, `user.isSuperAdmin === true`, or `!Array.isArray(user.effectivePermissions)`.
   - Both check exact inclusion of `'OrganizationMember.Deactivate'` and `'OrganizationMember.Reactivate'` — never `isOwner`, `isOrganizationOwner`, `isTenantAdmin`, `isOrganizationAdmin`, or role display names.
   - Applied consistently across `OrganizationMembersTable.tsx:169-172`, `OrganizationMemberDetailModal.tsx:73`, and `OrganizationMembersMain.tsx:98-108`.
2. **API Request Integrity (`member-permissions.ts:109-139`, `organization-member.client.ts:106-168`):**
   - Query builder emits only `status`, `departmentId`, `search`, `limit`, `offset`.
   - Deactivate sends `{}` or `{ reason }` (max 500 chars); Reactivate sends `{}`. Never sends `organizationId`, `actorId`, `isOwner`, or `roleId`.
3. **Backend Remains Final Authority (`organization-member.routes.ts:24-94`):**
   - `GET /` and `GET /:membershipId` enforce `authMiddleware` + `requireTenantAdmin`.
   - `POST /:membershipId/deactivate` and `POST /:membershipId/reactivate` enforce `requireExplicitOrganizationLifecyclePermission(...)`, rejecting Platform Super Admin (`403 ORGANIZATION_LIFECYCLE_FORBIDDEN`) and missing explicit keys (`403 INSUFFICIENT_PERMISSIONS`).
   - Zero `DELETE` routes exist.
4. **Error Sanitization (`member-permissions.ts:171-339`):**
   - Uses `containsSensitiveDetails` to suppress raw SQL/stack traces and maps `401`, `403`, `404`, `409`, `422`, `400` cleanly.

### Security-Adjacent Findings
- **P4-REV-02 (Medium):** Sidebar navigation gating mismatch (detailed in Section 17). Does not enable unauthorized data access (route guard + backend `403` still block), but exposes dead-end links to non-admins with `Organization.View` and Platform Super Admin without org context.

---

## 8. Tenant-Isolation Findings

- **Server-Side Isolation:** Fully preserved. No client-supplied `organizationId` is transmitted; backend derives tenant strictly from verified request context (`req.organization?.id || req.user?.organizationId`).
- **Client-Side Org-Switch Races (`P4-REV-01` — Medium):**
  1. `use-organization-members.ts:86-103` and `189-191`: When `organizationKey` changes (Org A -> Org B), Effect 1 queues `setFiltersState(INITIAL_MEMBER_FILTERS)` and `setPageState(1)` for the next render, while Effect 3 fires **in the same commit** calling `loadMembers(filters, page, pageSize)` with Org A's stale `filters` (`departmentId`, `search`, `status`) and `page` against Org B's token before the reset render runs.
  2. `OrganizationMembersMain.tsx:84-88, 340-363`: `pendingDeactivate`, `pendingReactivate`, and `mutationError` are never cleared on `organizationKey` change. An open confirmation dialog retains Org A's `OrganizationMemberRecord` after switching to Org B.
  3. `use-organization-members.ts:288-294, 301-306, 331-337, 343-348`: If a mutation is in flight during an org switch (or after the user closes the detail modal), post-mutation reconciliation runs `loadMembers(filters, page, pageSize)` with stale Org A closure values and calls `loadMemberDetail(membershipId)` if `selectedMembershipId === membershipId` in the stale closure — re-opening Org A's `membershipId` modal under Org B (triggering a `404` modal in Org B).

---

## 9. Permission and Policy Compliance Matrix

| Policy | Verdict | Verification Evidence |
| --- | --- | --- |
| Owner is always `ORG_ADMIN` | **Preserved** | P3 backend unchanged; P4 UI never alters role semantics or treats owner separately from `ORG_ADMIN`. |
| Owner status does not grant bypass | **Preserved** | `member-permissions.ts:61-86` ignores `isOrganizationOwner`; verified in P4 test suite (`tests/module3-phase-p4-organization-members-ui.test.ts:154-170`) and backend supertest (`730-840`). |
| `ORG_ADMIN` alone does not grant lifecycle actions | **Preserved** | `member-permissions.ts:61-86` ignores `isTenantAdmin`/`isOrganizationAdmin`; verified in unit, SSR, and backend tests. |
| Explicit lifecycle permissions required | **Preserved** | Exact match on `OrganizationMember.Deactivate` and `OrganizationMember.Reactivate` (`member-permissions.ts:17-20, 67, 85`). |
| No automatic/default permission grants | **Preserved** | Fail-closed `false` on missing/null/malformed `effectivePermissions` (`member-permissions.ts:64-66, 82-84`). |
| Platform Super Admin cannot act as org lifecycle actor | **Preserved** | Explicit `if (user.isSuperAdmin === true) return false;` (`member-permissions.ts:65, 83`); read-only notice shown (`OrganizationMembersMain.tsx:238-243`); backend enforces `403 ORGANIZATION_LIFECYCLE_FORBIDDEN`. |
| No physical membership deletion | **Preserved** | Zero delete UI controls, zero delete client methods, zero backend `DELETE` routes. |
| Membership lifecycle is deactivate/reactivate only | **Preserved** | Only deactivate and reactivate dialogs/endpoints exist. |
| Department and role boundaries remain intact | **Preserved** | Read-only display of API-returned role and department fields; no role/department mutation UI. |
| Backend remains final authorization authority | **Preserved** | P3 routes/middleware unmodified; verified via Express `supertest` bypassing UI controls. |
| No cross-organization data leakage | **Preserved (with client race qualification `P4-REV-01`)** | Backend strictly enforces tenant scope (no Org A data can be fetched from Org B). Client-side org-switch stale dialog/request race documented under `P4-REV-01`. |

---

## 10. API Contract Verification

Compared `src/features/organization-members/services/organization-member.client.ts` and `types.ts` directly against `organization-member.routes.ts`, `organization-member.schema.ts`, `organization-member.controller.ts`, and `organization-member.service.ts`:

| Endpoint | Contract Alignment | Evidence |
| --- | --- | --- |
| `GET /api/organization-members` | **Exact Match** | Strict query params `status`, `departmentId`, `search` (<=120), `limit` (1..200), `offset` (>=0) match `listOrganizationMembersQuerySchema.strict()`. Response `{ data, meta: { total, limit, offset } }` matches controller lines 92–100. |
| `GET /api/organization-members/:membershipId` | **Exact Match** | URL-encoded `membershipId`; expects `{ data: OrganizationMemberRecord }` matching `OrganizationMemberLookupRecord` (all 20 fields match verbatim). |
| `POST /api/organization-members/:membershipId/deactivate` | **Exact Match** | Sends `{}` or `{ reason }` (trimmed, <=500 chars) matching `deactivateOrganizationMemberSchema.strict()`. Handles `DEACTIVATED` and idempotent `ALREADY_INACTIVE`. |
| `POST /api/organization-members/:membershipId/reactivate` | **Exact Match** | Sends strict `{}` matching `reactivateOrganizationMemberSchema.strict()`. Handles `REACTIVATED` and idempotent `ALREADY_ACTIVE`. |

No API contract mismatches were found.

---

## 11. Functional UI Findings

- **Search & Filtering:** Intentional submit-on-Enter / `SearchButton` pattern (consistent with `DepartmentToolbar.tsx`), max 120 chars, whitespace trimmed, clear button resets query, active filter chips allow individual or bulk reset. Optional department fetch (`organization-member.client.ts:175-196`) fails silently to `[]` if `Department.View` is absent.
- **Pagination:** Server-driven `limit`/`offset`, resets to page 1 on filter/search/pageSize change, clamps out-of-range pages via `calculateValidPage` (`use-organization-members.ts:156-167`), omits pagination footer when `meta.total === 0`.
- **Non-Optimistic Mutations:** Confirmed — neither `members` nor `selectedMember` is mutated prior to `200 OK`; reconciliation re-fetches from backend after confirmation.
- **Defects Identified:**
  - `P4-REV-01` (Medium): Org-switch stale filter request, unclosed confirmation dialogs, and stale post-mutation reconciliation closure.
  - `P4-REV-04` (Low): Only the mutating row is disabled during an active mutation (`OrganizationMembersTable.tsx:173`), and read-only users see a redundant 3-dot `TableActionMenu` containing only `View Details` next to the inline `Details` button (`OrganizationMembersTable.tsx:311-328`).

---

## 12. Accessibility and Design Findings

- **Balanced Glossy Graphite Consistency:** Surfaces (`bg-white dark:bg-[#121620]`, `#FBFBFC`/`#141924` table headers, hairline `border-[#E5E7EB] dark:border-white/10`), typography, and reused primitives align with `DepartmentMain` and `OrganizationMain`.
- **Semantic Structure:** `<table>` includes `<caption className="sr-only">`, `<th scope="col">`, `aria-busy`, `role="status"` skeleton, and `aria-live="polite"` status region (`OrganizationMembersMain.tsx:191-195`).
- **Defects Identified:**
  - `P4-REV-03` (Medium): Stacked modal `Escape` conflict. `OrganizationMemberDetailModal` (`Modal.tsx:81-86, 115`) and `DeactivateMemberDialog` (`Modal.tsx:81-86, 115`) / `ReactivateMemberDialog` (`ConfirmDialog.tsx:73-78, 107`) both remain `isOpen={true}` simultaneously when a lifecycle action is launched from the detail modal. Neither `Modal` nor `ConfirmDialog` checks whether it is the topmost modal in `activeModalStack` (`modal-inert.ts:14`) before handling `Escape`. Pressing `Escape` fires both listeners, closing both modals at once — and while `isSubmitting === true`, pressing `Escape` closes the underlying `OrganizationMemberDetailModal` behind the locked confirmation dialog.
  - `P4-REV-05` (Low): `OrganizationMembersToolbar.tsx:142-164` renders Status and Department `CustomSelect` controls without `label` or `aria-label` attributes.

---

## 13. Test Reproduction Results

All reported checks were independently executed and reproduced:

| Check | Exact Command | Result |
| --- | --- | --- |
| Targeted P4 + Sidebar + P3 Suites | `npx vitest run tests/module3-phase-p4-organization-members-ui.test.ts tests/sidebar.test.ts tests/module3-phase-p3-backend-cutover.test.ts tests/module3-phase-p3-1-remediation.test.ts tests/module3-phase-p3-2-remediation.test.ts` | **PASS — 5/5 files, 55/55 tests** (P4: 19/19, Sidebar: 11/11, P3: 6/6, P3.1: 9/9, P3.2: 10/10) |
| TypeScript Check | `npx tsc --noEmit` | **PASS — exit code 0 (0 errors)** |
| Client Production Build | `npm run build:client` | **PASS — exit code 0 (`vite build` succeeded in 9.15s)** |
| Full Vitest Suite | `npm test` | **62/67 files passed, 935/947 tests passed** (12 pre-existing unrelated backend failures; 0 new failures) |
| Lint | N/A | **Unavailable** — no `lint` script configured in `package.json` |

---

## 14. Baseline Failure Investigation

Full `npm test` reproduced the exact 12 failures across the same 5 unrelated backend suites reported in the handover:
1. `tests/security-auth-phase1.test.ts` (2 failures: `generateTestToken` production guard & auth test)
2. `tests/security-org-context-phase2.test.ts` (6 failures: HTTP status/code expectations for `ORGANIZATION_CONTEXT_CONFLICT` vs `404`/`400`/`INACTIVE_OR_EXPIRED_ORGANIZATION`)
3. `tests/security-phase1.test.ts` (1 failure: `get_user_effective_permissions` RPC spy expectation)
4. `tests/wp2-corrective-hardening.test.ts` (2 failures: membership cache freshness & `ORGANIZATION_CONTEXT_CONFLICT` precedence)
5. `tests/dashboard.test.ts` (1 failure: `POST/GET /api/admin-dashboard/activity` expecting 200 vs 403)

**Determination:** Verified via `git diff` that P4 made zero changes to `src/server/`, `src/features/auth/`, `src/features/dashboard/`, `src/features/organizations/`, or `src/features/access-control/`. The 12 failures are genuinely unrelated to P4 (originating from earlier Module 3 P1–P3 backend modifications already present in the dirty working tree).

---

## 15. Regression Analysis

- Comparing full `npm test` before P4 (61/66 files, 916/928 tests) vs. after P4 (62/67 files, 935/947 tests) shows **+1 file, +19 passing tests, and 0 new failures**.
- All UI/component/navigation/system-state tests (`sidebar.test.ts`, `topbar.test.ts`, `table-action-menu.test.ts`, `toast.test.ts`, `status-indicator.test.ts`, `system-state.test.ts`) pass without regression.
- All Module 3 P1, P2, P3, P3.1, and P3.2 suites pass without regression.

---

## 16. External Validation Limitations

Clear distinction of evidence categories:
1. **Static Source Inspection:** Performed in full across all P4 files, `RootApp.tsx`, `sidebar.tsx`, `Modal.tsx`, `ConfirmDialog.tsx`, `modal-inert.ts`, and P3 backend files.
2. **Locally Reproduced Automated Tests:** Performed in full (Vitest Node SSR, unit, mocked fetch, Express `supertest`, PGlite integration suites).
3. **Browser-Level Verification:** **NOT PERFORMED** (Vitest runs in Node without jsdom/Playwright). Interactive DOM events, real focus trapping/restoration, Escape key handling, visual contrast, and responsive layouts are unverified in a live browser.
4. **Real PostgreSQL Multi-Session Verification:** Not executed in this frontend review (previously scoped to P3/P5).
5. **Hosted Supabase Validation:** **NOT PERFORMED** (explicitly prohibited in P4/review).
6. **Production Validation:** **NOT PERFORMED** (explicitly prohibited in P4/review).

---

## 17. Severity-Ranked Findings

### `P4-REV-01` — MEDIUM: Organization-Switch Race & Stale Dialog / Reconciliation State
- **Files & Lines:**
  - `src/features/organization-members/hooks/use-organization-members.ts:86-103, 189-191, 288-306, 331-348`
  - `src/features/organization-members/components/OrganizationMembersMain.tsx:84-88, 340-363`
- **Evidence:**
  1. On `organizationKey` change, Effect 1 queues filter/page reset while Effect 3 immediately runs `loadMembers(filters, page, pageSize)` in the same commit with the prior organization's `departmentId`/`search`/`page`.
  2. `pendingDeactivate`, `pendingReactivate`, and `mutationError` in `OrganizationMembersMain` are not reset when `organizationKey` changes.
  3. In-flight `deactivateMember`/`reactivateMember` post-success reconciliation uses stale closure `filters`/`page`/`selectedMembershipId` without checking whether `organizationKey` changed or whether the detail modal is still open.
- **Reproducible Counterexample:** In Org A, filter by `departmentId = deptA`, open Deactivate dialog for Member A, then switch to Org B. The confirmation dialog stays open showing Member A; meanwhile Effect 3 dispatches `GET /api/organization-members?departmentId=deptA...` under Org B's token. If a mutation was in flight during the switch, `loadMemberDetail(memberA)` re-opens Member A's detail modal in Org B (yielding a `404` modal).
- **Impact:** Stale UI state and spurious cross-org-ID requests (server still enforces tenant isolation and returns `404`/empty, so no server data leaks).
- **Required Remediation:** Track an `orgEpochRef` / current `organizationKeyRef` and `selectedMembershipIdRef`; guard Effect 3 from fetching until reset state matches `organizationKey` (or pass reset params directly); clear `pendingDeactivate`/`pendingReactivate`/`mutationError` on `organizationKey` change; abort post-mutation reconciliation if `orgEpochRef` changed, and only refresh detail if `selectedMembershipIdRef.current === membershipId`.
- **Blocks P4 Acceptance:** No (Qualification — recommended fix in P4.1 prior to P5).

### `P4-REV-02` — MEDIUM: Sidebar Navigation Visibility Mismatch
- **Files & Lines:** `src/client/components/layout/sidebar.tsx:116-123, 253-260, 383-399`
- **Evidence:** `organization-members` uses `requiredPermission: PERMISSIONS.ORGANIZATION.VIEW` and `moduleCode: 'Organization'` without `excludeSuperAdmin` or tenant-admin alignment.
- **Reproducible Counterexample:**
  1. A regular non-admin user holding `Organization.View` sees "Organization Members" in the sidebar, clicks it, and hits `<UnauthorizedPage />`.
  2. A Platform Super Admin without an active organization context sees the link (`filterNavSections` line 398 bypasses `requiredPermission` for `isSuper`), clicks it, and hits `403 ORGANIZATION_CONTEXT_REQUIRED`.
  3. An `ORG_ADMIN` (`isTenantAdmin: true`) without `Organization.View` does not see the sidebar link even though the backend (`requireTenantAdmin`) authorizes them.
- **Impact:** Misaligned navigation discoverability and dead-end links for certain roles.
- **Required Remediation:** Align sidebar filtering for `organization-members` with `requireTenantAdmin` (e.g., an `adminOnly` / `tenantAdminOnly` flag in `NavItem` and `filterNavSections`, and hide from Super Admin when no organization context is active or set `excludeSuperAdmin: true` if Super Admin org-lookup is not intended via sidebar).
- **Blocks P4 Acceptance:** No (Qualification — recommended fix in P4.1 prior to P5).

### `P4-REV-03` — MEDIUM: Stacked Modal `Escape` Key Conflict
- **Files & Lines:**
  - `src/client/components/ui/Modal.tsx:81-86, 115`
  - `src/client/components/ui/ConfirmDialog.tsx:73-78, 107`
  - `src/features/organization-members/components/OrganizationMembersMain.tsx:324-363`
- **Evidence:** Opening `DeactivateMemberDialog` or `ReactivateMemberDialog` from inside `OrganizationMemberDetailModal` leaves both modals mounted with `isOpen={true}`. Both register document-level `keydown` listeners for `Escape` without checking whether they are the top modal on `activeModalStack`.
- **Reproducible Counterexample:** Open Member Detail Modal -> click "Deactivate Membership" -> press `Escape`. Both dialogs close simultaneously. Worse, click "Confirm Deactivation" and press `Escape` while `isSubmitting === true`: the deactivate dialog stays open, but `OrganizationMemberDetailModal` closes underneath it and unregisters from `modal-inert.ts`.
- **Impact:** Broken keyboard modal-stacking UX and premature underlying modal dismissal during in-flight mutation.
- **Required Remediation:** Either close/suspend `OrganizationMemberDetailModal`'s `onClose` while a child lifecycle dialog is open (e.g., `onClose={pendingDeactivate || pendingReactivate ? () => {} : clearSelection}`), or add an `isTopModal(id)` check in `modal-inert.ts` respected by `Modal.tsx` and `ConfirmDialog.tsx`.
- **Blocks P4 Acceptance:** No (Qualification — recommended fix in P4.1 prior to P5).

### `P4-REV-04` — LOW: Per-Row-Only Mutation Disablement & Redundant Read-Only Action Menu
- **Files & Lines:** `src/features/organization-members/components/OrganizationMembersTable.tsx:173, 311-328`
- **Evidence:** Only `mutatingMembershipId === member.membershipId` disables row lifecycle items while `inFlightMutationRef` blocks all concurrent mutations globally; read-only users see both a `Details` button and a 3-dot menu containing only `View Details`.
- **Required Remediation:** Disable lifecycle menu items whenever `Boolean(mutatingMembershipId)` is true, and omit `TableActionMenu` when `canDeactivate === false && canReactivate === false`.
- **Blocks P4 Acceptance:** No.

### `P4-REV-05` — LOW: Missing Accessible Labels on Toolbar Filter Selects
- **Files & Lines:** `src/features/organization-members/components/OrganizationMembersToolbar.tsx:142-164`
- **Evidence:** Status and Department `CustomSelect` components omit `label` / `aria-label`.
- **Required Remediation:** Add visually hidden or explicit labels (`aria-label="Filter by membership status"`, `aria-label="Filter by department"`) to both selects.
- **Blocks P4 Acceptance:** No.

### `P4-REV-06` — INFORMATIONAL: Unverified Browser Interactivity & Missing Lint Script
- **Files & Lines:** `tests/module3-phase-p4-organization-members-ui.test.ts`, `package.json`
- **Evidence:** Node-only Vitest SSR tests do not execute browser DOM events, focus trapping, or responsive rendering; `package.json` has no `lint` script.
- **Required Remediation:** Perform manual or automated browser verification (Playwright/jsdom) covering keyboard navigation, focus restoration, org switching, and responsive viewports during P4.1/P5 validation.
- **Blocks P4 Acceptance:** No (Qualification).

---

## 18. Required Remediation (Recommended P4.1 Scope)

Before proceeding to P5 / production validation, address the three Medium qualifications:
1. **`P4-REV-01`:** Eliminate the org-switch stale-filter request, clear pending confirmation dialog state on org switch, and guard post-mutation reconciliation with an org-epoch + live selection ref.
2. **`P4-REV-02`:** Align `organization-members` sidebar visibility with tenant-admin lookup authorization (preventing dead-end links for non-admins with `Organization.View` and Super Admin without org context).
3. **`P4-REV-03`:** Prevent `Escape` from closing `OrganizationMemberDetailModal` while a child confirmation dialog is open or submitting.

Optional polish (`P4-REV-04`, `P4-REV-05`) can be bundled into the same targeted P4.1 patch.

---

## 19. Acceptance Conditions

P4 is accepted with the following explicit qualifications:
1. **Qualification 1 (`P4-REV-01`, `P4-REV-02`, `P4-REV-03`):** Targeted P4.1 frontend remediation is recommended prior to P5 external validation and production sign-off.
2. **Qualification 2 (`P4-REV-06`):** Live browser verification of interactive flows, focus trapping/restoration, and responsive layout remains unverified and must be executed before production release.
3. **Qualification 3 (Pre-existing Backend Failures):** The 12 pre-existing unrelated backend test failures remain outside P4 scope and require separate triage.

---

## 20. Recommended Next Step

Present this Independent Acceptance Review to the Product Owner for authorization of a targeted **P4.1 Frontend Remediation** pass addressing `P4-REV-01`, `P4-REV-02`, and `P4-REV-03` (plus optional `P4-REV-04`/`P4-REV-05`), followed by live browser verification prior to P5.

All review work has stopped. No application or test files were modified.
