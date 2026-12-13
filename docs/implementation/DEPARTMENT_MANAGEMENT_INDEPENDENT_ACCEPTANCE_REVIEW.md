# PayPulse — Module 2 Independent Acceptance Review
## Department Management CRUD & ADR-012 Lifecycle Remediation

**Review type:** Read-only, adversarial, evidence-based  
**Date:** 2026-11-30  
**Repository:** `C:\Users\HP_06\.gemini\antigravity-ide\scratch\jk-payroll`

---

## 1. Executive Summary

**Final verdict: REJECTED — REMEDIATION REQUIRED.**

The core ADR-012 mechanics are sound and independently verified. Physical deletion is blocked at the UI, API, privilege and trigger layers. Deactivation and reactivation preserve department identity. The recursive-CTE hierarchy checks work and avoid string-prefix matching. The audit-claim mechanism writes exactly one WP3 audit row per department mutation. `tsc --noEmit` exits 0.

Three **HIGH** defects block acceptance:

1. **F-01. ADR-012 authorization is unmet.** Routes use the coarse `requireTenantAdmin` boolean guard, not the `Department.Edit` permission that ADR-012 mandates, even though `requirePermission` exists. The new RPC performs no actor or organization authorization of its own. Probes show an ordinary member and another tenant's admin were both accepted as `p_actor_id`.
2. **F-02. The handover's regression claims are false.** A full-suite rerun shows **14 existing tests red** (13 test failures plus 1 failed integration suite), all caused by Module 2. The handover reported only two of them, and mislabelled those two as "pre-existing".
3. **F-03. Inactive departments are still assignable server-side.** Selectors filter on `is_active`, but nothing enforces it at the API or DB layer outside the invitation RPCs.

Six MEDIUM findings and several LOW/INFO items are detailed in section 14.

No CRITICAL defect was found. Physical deletion could not be achieved through any application-role path.

---

## 2. Review Scope and Methodology

- Read-only source, SQL and test inspection. No repository files were modified.
- Scratch artifacts were written only under the conversation scratch directory, outside the repo: `scratch/probe.mts` and a partial `scratch/baseline` copy.
  - The baseline copy could not be completed because the sandbox denied creating the `node_modules` junction. No attempt was made to bypass this.
  - No baseline test execution was therefore possible. Attribution below relies on code analysis and the fact that department files were clean at HEAD before Module 2.
- Adversarial probes ran against an in-memory PGlite instance (all 45 migrations applied) through `tests/integration/helpers/pg-harness.ts`.
- Full local Vitest suite and `tsc --noEmit` were re-run. The Vitest run used the sandbox bypass solely so supertest could bind localhost ports; the earlier sandboxed run failed with EACCES. No hosted Supabase client was initialized (offline-isolation guard).
- Not re-run: `vite build`, because it writes `dist/`. Its earlier pass is taken from the handover and not independently re-verified.

---

## 3. Git State

| | Branch | HEAD | `git status --short` entries |
|---|---|---|---|
| Initial (review start) | `main` | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | 45 |
| Final (before report write) | `main` | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | 45 (unchanged) |

- `git stash list`: 0 entries.
- Reflog top entry is the pre-existing checkpoint commit.
- No staged or committed changes are attributable to Module 2.
- **Attribution limitation:** 41 tracked migrations show no diff, so no historical migration was edited. However, the following were already dirty or untracked at Module 2 start, so Module 2's effect on them cannot be isolated by diff alone:
  - `audit-logs.service.ts`
  - `src/features/organizations/*`
  - migrations `20261128000001` and `20261130000001`–`03`
  - statutory files
- Checksums:
  - Migration `…0004` SHA-256 = `9E3416426FDAFF55DCB52698929C52D2CA60019F70E3A5CAFCF1B63392B2FFEC`, which **matches** the handover.
  - Migration `…0003` SHA-256 = `7EE5F73C…9F69`, which matches the Organization Settings handover.
- `git diff --stat` over `src/client/components/onboarding/`, `src/client/pages/onboarding/`, `NewOrganizationPage.tsx` and `src/features/statutory` is empty.

---

## 4. Files and Migrations Inspected

- **Canonical docs:**
  - `docs/security/PAYPULSE_RBAC_ARCHITECTURE_DECISIONS.md` (ADR-012, lines 237–300)
  - Org-settings and department handovers
- **Migrations:**
  - `20261104000001`, `…02`, `…03`, `…04`
  - `20261119000010` (RLS)
  - `20261121000019` (member invitations)
  - `20261122130000`, `20261122150000`
  - `20261126000001`
  - `20261129000001`–`03` (WP3, including the authoritative `record_audit_log()` at `…0003:60–311`)
  - `20261130000004` (new)
- **Backend:**
  - `department.{routes,controller,service,schema}.ts`
  - `audit-logs.service.ts` (`executeAuditedDepartmentMutation`)
  - `rbac.guard.ts`, `auth.middleware.ts`
  - `user.service.ts`
  - `dashboard.service.ts`, `data-scoping.middleware.ts`, `leave.service.ts`, `auth.service.ts`, `permission.service.ts`
  - `repository.ts`
- **Frontend:**
  - All 7 department components, `use-departments.ts`, `department.client.ts`
  - `UserRoleFormPage.tsx`, `toast-catalog.ts`
- **Tests:**
  - `department-crud-security-and-lifecycle.test.ts`
  - `department-postgres-parity.integration.test.ts`
  - `departments.test.ts`
  - `security-*` suites
  - `unit1-unit2-rbac-postgres.integration.test.ts`

---

## 5. Database Security Review

- **Delete prohibition:** verified in PGlite probe P8.
  - `authenticated`: `DELETE=false`, `TRUNCATE=false`.
  - `anon`: no privileges.
  - `service_role`: `DELETE=true`, `TRUNCATE=true`.
  - `trg_prevent_department_physical_delete` (migration:131) blocks row deletes for every role, including owner. This was exercised in `department-postgres-parity` test "DEPT-06/08/13/14".
  - RLS `departments_delete_policy USING (false)` is also present.
- **Residual delete paths:**
  - `service_role` retains TRUNCATE. A plain TRUNCATE is blocked by inbound FKs, and `TRUNCATE … CASCADE` hit the `audit_logs` immutability trigger in my probe (P8b). So it is blocked indirectly, not by design (F-12).
  - The `organizations ON DELETE CASCADE` path is permitted by the trigger by design. Whether it works with the new composite `RESTRICT` FK is not determinable: any org with audit rows already fails `DELETE_ORG` on audit immutability (P1, pre-existing).
- **FK/uniqueness:**
  - `uq_departments_org_id`, `chk_departments_no_self_parent`, `fk_departments_org_parent` and `fk_org_members_org_department` (migration:63–94).
  - The composite FK correctly blocked a cross-org member assignment (probe P3b).
  - The migration has no pre-flight report for legacy rows that would violate the new FKs, or for code normalization collisions (`upper(btrim(code))`). It would fail atomically, which is safe but unreported (F-13).
- **Grants:** the RPC is `SECURITY DEFINER`, has `search_path = pg_catalog`, is owned by `postgres`, and is executable only by `service_role`. It has a direct-client guard via `auth.role()`.
- **Authorization inside the RPC: none (F-01).** See section 14.

---

## 6. Organization Ownership and Isolation Review

- **Reads:** `resolveScopedOrganizationId` (`department.service.ts`) fails closed.
  - Non-super with no `tenantId` gets 403 `MISSING_TENANT_CONTEXT`.
  - A mismatched requested org gets 403.
  - Verified by `department-crud-security-and-lifecycle.test.ts` "DEPT-09/10", which runs in offline mode and does not exercise live PG reads.
  - The tree and sub-tree controllers reject forged `organizationId` with 403.
- **Mutations:** the service re-checks org ownership. `organization_id` is immutable at three layers:
  - the service (`ORGANIZATION_IMMUTABLE`)
  - the RPC (42501)
  - the trigger (`fn_sync_department_hierarchy`; PGlite test passes)
- **Parent:** same-org enforcement via composite FK, trigger and service.
- **No sharing model was introduced.** Every department has exactly one `organization_id`.
- **RLS (authenticated):** a Tenant-B admin sees 0 Tenant-A rows, and an ordinary member's INSERT is rejected (PGlite test "DEPT-09/11/20").
- **Gap:** the backend uses the `service_role` client, which bypasses RLS. Organization isolation for real requests therefore rests on service-layer checks. The RPC accepts `p_organization_id` and `p_actor_id` without verifying that the actor belongs to that organization (F-01).

---

## 7. Department Lifecycle Review

- **Deactivate and reactivate:** ID and `organization_members.department_id` are preserved.
  - Reactivation under an inactive ancestor is rejected (trigger ancestor walk).
  - `auth_version` is bumped on the subtree and its members.
  - Verified in PGlite test "DEPT-04/05/07/20".
- **Descendants:** they remain `is_active = true` under an inactive parent. This matches ADR-012's non-cascading design, but it creates the gaps in F-05.
- **Failed operations:** the RPC runs in one transaction. The audit-failure rollback is proven in PGlite ("DEPT-22").
- **Non-atomic path (F-10):** `updateDepartment` with both field edits and an `isActive` change issues two RPC calls in separate transactions.

---

## 8. Hierarchy Integrity Review

- **Self-parent:** rejected by CHECK constraint, trigger, service, and RPC.
- **Cycles:** rejected by the recursive CTE with a `visited` array in SQL, and `walkAncestors` with a `visited` Set in TypeScript. Both terminate.
- **String prefix:** none is used. `HR → HR-PAYROLL` reparenting succeeded in service and PGlite tests, and tree paths were recomputed correctly.
- **Depth:** an 8-level chain was traversed untruncated in the service test. This used the in-memory path only.
- **Inactive parent:** a direct inactive parent is rejected on insert, reparent, and reactivation. **Gap:** an active child of an *active* node whose *ancestor* is inactive is accepted (probe P15), so the `…03` canonical lineage rule is not applied.
- **Concurrency:**

| Property | Status |
|---|---|
| Sequential cycle, duplicate-code and parent rules | **Proven** (PGlite) |
| Org-wide row locks (`organizations FOR SHARE → departments ORDER BY id FOR UPDATE`) serialize RPC mutations in real PG; `uq_departments_organization_code` handles duplicate codes | **Supported by SQL, not exercised concurrently** |
| Direct DML bypassing the RPC (see F-06) takes no such lock | **Not covered** |
| Multi-connection behavior on real PostgreSQL / Supabase | **Not verified** |

---

## 9. PostgreSQL Persistence Review

- **Service reads and writes** (`fetchRawDepartments`, `fetchActiveMemberCounts`, `executeAuditedDepartmentMutation`) target PostgreSQL when a client with `.from(...).order` is available. In production `hasQueryBuilder` returns true unconditionally.
- **Fallback to in-memory** occurs only if `getSupabaseClient` throws the "Offline Test Isolation Error", which is a test-only condition.
  - Weakness: `hasQueryBuilder` (`department.service.ts:57–68`) probes the client shape. This fragile heuristic caused the Phase-5 failures (F-02).
  - A real RPC response lacking a `department` row makes `createDepartment` and the other mutations fall through to an in-memory success path (F-11).
- **Mutation order:** the cache is updated only after the RPC succeeds. A failing RPC leaves `db.departments` unchanged (unit test, but mocked).
- **Not tested end-to-end:** no test drives the service against a real PG (PGlite) client. The service-to-RPC payload and row mapping are untested against real SQL.
- **Split-brain remains for other consumers:** `dashboard.service.ts:147–376`, `data-scoping.middleware.ts`, `leave.service.ts`, `auth.service.ts:221` and `permission.service.ts:19–36` still read the in-memory `db.departments` (F-09).
- **Row caps (F-08):** queries have no `.range()`/pagination, so PostgREST `max_rows` (default 1000) would silently truncate department lists and member counts.

---

## 10. WP3 Audit Atomicity Review

- **Atomicity is sound.** `rpc_execute_audited_department_mutation` writes business DML and calls `rpc_record_application_audit_event` inside one function body.
  - A bad event code raises inside the same transaction. PGlite test "DEPT-22" confirmed the department row was absent afterwards.
  - Claims are row-scoped, one-time-consumed, and cleaned at the end.
- **Duplicate suppression:** 0 `DIRECT_DML_MUTATION` rows were produced for RPC-driven department changes (PGlite test). There is no audit trigger on `organization_members`, so the member `auth_version` bump produces no duplicate.
- **Actor and org:** `p_actor_id` comes from `extractTrustedActor`. `organization_id` is validated server-side. The RPC does not independently authenticate either.
- **Audit values:** `old_values`/`new_values` are service-computed projections (including TS-computed depth and path), not DB-derived. Informational.
- **F-07:** `public.record_audit_log()` was fully replaced in migration `…0004:334` and **differs from the authoritative WP3 body** in `20261129000003`:
  - `…0004` omits `AND om.is_active = true` in the actor-role join (`…0003:269`).
  - `…0004` writes `created_at = clock_timestamp()` instead of `timezone('utc', clock_timestamp())` (`…0003:303`).
  - This is out-of-scope modification of a protected WP3 function.
  - The existing WP3 suites pass, but they do not cover these differences.

---

## 11. Frontend Review

- **No Delete action:** `Trash2` and "Delete Department" are absent from the 5 list components (static test plus inspection). A deprecated `deleteDepartment` client function is still exported and is not wired to any UI.
- **Deactivate/Reactivate:** `ConfirmDialog` wording matches the ADR requirements. Inactive rows and nodes are visually distinct, and Add-Sub-Department is hidden when inactive.
- **Selectors:**
  - `DepartmentFormPage` and `MoveDepartmentModal` exclude inactive parents.
  - `UserRoleFormPage:528` requests `status=Active`, but **`:538–560` falls back to hardcoded `DEFAULT_FACILITY_DEPARTMENTS`** on fetch failure or an empty list.
  - After the Module 2 filter, this fallback is reachable whenever all departments are inactive (F-04).
- **Forms:** server errors are preserved without clearing input, and submit is disabled while submitting.
- **Behavioral evidence:** no component render or browser tests exist. Frontend "tests" are source-string checks.

---

## 12. Test Evidence

**TypeScript:** `npx tsc --noEmit` → exit 0 (re-run).

**Full Vitest suite (re-run):** 57 files, **53 passed, 4 failed**. 829 tests passed, 13 failed, 14 skipped, plus 1 failed integration suite.

New suites, all passing:
- `department-crud-security-and-lifecycle.test.ts` 7/7
- `department-postgres-parity.integration.test.ts` 5/5
- `departments.test.ts` 10/10

Regression suites, all passing at file level:
- the Organization Settings suites
- the statutory suites
- the WP3 suites
- `database-function-security-hardening` 13/13
- `rbac`
- `security-isolation-phase3` 30/30

**Failing (all new relative to Module 2):**

| File | Failing tests | Cause |
|---|---|---|
| `tests/security-audit-integrity-phase5.test.ts` | #1, 2, 3, 7, 8, 9, 11, 21 | Phase-5's partial Supabase mock makes `hasQueryBuilder` true; `query.eq is not a function` → HTTP 400 |
| `tests/security-audit-integrity-phase5.test.ts` | #10 | Expects 400; now returns 403 (intentional behavior change, test not updated) |
| `tests/security-audit-integrity-phase5.test.ts` | #22 | Expects a DELETE audit row; now 405 (intentional) |
| `tests/security-org-context-phase2.test.ts` | #8, #9 | Expect 400 / 200; now 403 |
| `tests/security-phase1.test.ts` | tree endpoint "Tenant A cannot enumerate…" | Expects 200; now 403 |
| `tests/integration/unit1-unit2-rbac-postgres.integration.test.ts` | suite setup | Its fixture inserts an active child under an inactive parent (`…:61–65`); the new trigger rejects it |

**What the new tests prove.**
- Real DB behavior, in PGlite only:
  - lifecycle
  - trigger and RLS behavior
  - cycle rejection
  - audit rollback
  - zero duplicate trigger audit rows
  - physical-delete blocking
- Service and API tests run in offline in-memory mode, or with hand-built Supabase mocks.
  - The live-PG error-propagation test mocks the query builder.
  - The Offline Test Isolation mechanism is test-only.

**Adversarial probes (PGlite, mine):**

| ID | Probe | Result |
|---|---|---|
| P5a/b | RPC called with an ordinary member as `p_actor_id`; with another org's admin as `p_actor_id` | both **succeeded** |
| P5c | RPC called with a non-existent actor UUID | fails on FK only |
| P6b/P15 | After deactivating A: child B stays active, and a new child X under B succeeds | confirmed |
| P2a | Direct `UPDATE depth=99, tree_path='forged/path'` as org admin (`authenticated`) | succeeded |
| P2b | Direct `UPDATE is_active=false` as org admin | succeeded, bypassing the RPC (no reason, no subtree/member invalidation) |
| P3 | Assigning a member to an inactive department directly | succeeded |

---

## 13. Acceptance Matrix

| ID | Result | Evidence and limitation |
|---|---|---|
| DEPT-01 | PASS WITH QUALIFICATIONS | `department.service.ts` `fetchRawDepartments`/`fetchActiveMemberCounts` (PG when client present). Never executed against real SQL; unpaginated (F-08); other consumers still in-memory (F-09). |
| DEPT-02 | PASS WITH QUALIFICATIONS | RPC `CREATE_DEPT` persists (PGlite test "DEPT-02/03/21"). Service-to-RPC glue is untested against real PG. |
| DEPT-03 | PASS WITH QUALIFICATIONS | `UPDATE_DEPT` + descendant cascade proven in PGlite; same glue caveat. |
| DEPT-04 | PASS WITH QUALIFICATIONS | `DEACTIVATE_DEPT` persists (PGlite). Service glue untested. |
| DEPT-05 | PASS WITH QUALIFICATIONS | `REACTIVATE_DEPT` persists (PGlite). Service glue untested. |
| DEPT-06 | PASS WITH QUALIFICATIONS | API 405 (unit test); `authenticated` has no DELETE; trigger blocks all roles; policy `USING(false)`. Residual `service_role` TRUNCATE (F-12). |
| DEPT-07 | PASS | PGlite test "DEPT-04/05/07/20": department ID and member `department_id` survive deactivate/reactivate. |
| DEPT-08 | PASS | Trigger (PGlite), RPC 42501, service `ORGANIZATION_IMMUTABLE`. |
| DEPT-09 | PASS WITH QUALIFICATIONS | Service/route checks and PGlite RLS read isolation. Backend runs as `service_role`, so isolation depends on service checks. |
| DEPT-10 | PASS | Unit test "DEPT-09/10"; tree controller returns 403. |
| DEPT-11 | FAIL | Ordinary members are blocked by `requireTenantAdmin` and RLS. ADR-012 (lines 287–295) mandates `Department.Edit` enforced in both Express and the DB procedure; `requirePermission` exists (`rbac.guard.ts:31`) but is unused, and the RPC checks no actor (F-01). |
| DEPT-12 | PASS | FK `fk_departments_org_parent`, trigger, service, PGlite. |
| DEPT-13 | PASS | CHECK, trigger, service. Tests pass. |
| DEPT-14 | PASS WITH QUALIFICATIONS | 3- and 4-level cycles rejected (service and PGlite). Concurrency not exercised. |
| DEPT-15 | PASS WITH QUALIFICATIONS | Direct inactive parents rejected. Active node under an inactive ancestor is accepted (F-05, probe P15). |
| DEPT-16 | PASS | `HR → HR-PAYROLL` reparent succeeds in the service test and the PGlite integration test. |
| DEPT-17 | PASS WITH QUALIFICATIONS | 8-level traversal proven (in-memory path); recursion is cycle-safe. Unpaginated PG reads (F-08). |
| DEPT-18 | PASS WITH QUALIFICATIONS | Org-scoped active counts proven only in in-memory mode. PG count query is untested and uncapped (F-08). |
| DEPT-19 | FAIL | UI filters only. `user.service.ts:24–30` (no `isActive` check, in-memory) and the DB (probe P3) accept inactive departments; the fallback list in `UserRoleFormPage:554–559` (F-03, F-04). |
| DEPT-20 | PASS | RLS select policy allows same-org reads of inactive departments (PGlite "DEPT-09/11/20"). |
| DEPT-21 | PASS WITH QUALIFICATIONS | One WP3 row per mutation and zero duplicates proven in PGlite. Replaced `record_audit_log()` deviates from the authoritative WP3 body (F-07). |
| DEPT-22 | PASS | PGlite "DEPT-22": audit failure rolls back the department insert. |
| DEPT-23 | PASS | No Delete or Trash2 in the 5 components (static test plus inspection). |
| DEPT-24 | NOT VERIFIED | No render, interaction or browser tests exist. Only type-check and static string checks. |
| DEPT-25 | NOT VERIFIED | Same: no behavioral test of loading, empty, error or validation states. |
| DEPT-26 | PASS | `npx tsc --noEmit` exit 0 (re-run). |
| DEPT-27 | FAIL | 13 existing tests fail in 3 files (Phase-5, Phase-2, Phase-1), all caused by Module 2 (F-02). |
| DEPT-28 | FAIL | `unit1-unit2-rbac-postgres.integration.test.ts` fails because of the new trigger (F-02, F-05). The new `department-postgres-parity` 5/5 passes. |
| DEPT-29 | PASS | Organization Settings and statutory suites pass in the full run. |
| DEPT-30 | PASS WITH QUALIFICATIONS | WP3 suites pass. The trigger function was rewritten with deviations (F-07). |
| DEPT-31 | PASS | `git diff --stat` over the onboarding paths is empty. |
| DEPT-32 | PASS | Offline-isolation guard blocked hosted client construction; no hosted traffic observed. |
| DEPT-33 | PASS WITH QUALIFICATIONS | HEAD unchanged, stash empty, no new commits. Module 2's command history is not independently auditable. |
| DEPT-34 | PASS WITH QUALIFICATIONS | Department, toast, shared-types, `audit-logs.service.ts` and `UserRoleFormPage` changes are supporting. Pre-existing dirty files prevent isolating Module 2's diff in `audit-logs.service.ts` (+175 lines in the file overall). |

**Tally:** PASS 11 · PASS WITH QUALIFICATIONS 16 · FAIL 4 (DEPT-11, 19, 27, 28) · NOT VERIFIED 2 (DEPT-24, 25).

---

## 14. Findings

### F-01 — HIGH — ADR-012 granular authorization not implemented; RPC has no actor authorization
- **Affected:** `department.routes.ts` (all mutation routes use `requireTenantAdmin`); `rpc_execute_audited_department_mutation` (migration:652–1118).
- **Evidence:**
  - ADR-012 (docs, lines 287, 295): "Requires `Department.Edit`… independently at both the Express middleware and database stored procedure layers. Coarse boolean checks are strictly prohibited."
  - `rbac.guard.ts:116` tests `isTenantAdmin || isSuperAdmin`.
  - `requirePermission(key)` exists (`rbac.guard.ts:31`) and is unused.
  - Probes P5a and P5b: an ordinary member, and a different organization's admin, were accepted as `p_actor_id` and the RPC created departments.
- **Reproduction:** as `service_role`, call `rpc_execute_audited_department_mutation('CREATE_DEPT', <orgA>, <orgB-admin-id>, …)`.
- **Impact:** the DB layer trusts any caller holding the service key, so there is no defense in depth. The mandatory permission model is bypassed.
- **Remediation:** add `requirePermission('Department.Edit')` (and `.Add` for create) to the routes. In the RPC, verify that the actor is an active member or admin of `p_organization_id` (or SuperAdmin) holding the permission, and fail closed with 42501.

### F-02 — HIGH — 14 existing tests red; handover misreported regressions
- **Evidence:** section 12 table. The full run was 53/57 files passing.
  - The handover §13 lists only Phase-2 #8/#9 (called "pre-existing") and Phase-5 #22.
  - It omits Phase-5 #1, 2, 3, 7, 8, 9, 10, 11, 21, `security-phase1` (tree) and the `unit1-unit2` integration suite.
  - Eight Phase-5 failures stem from `hasQueryBuilder` (`department.service.ts:57–68`) treating a partial mock as live PG; `fetchRawDepartments` then calls `.eq` on a builder that has none.
- **Reproduction:** `npx vitest run tests/security-audit-integrity-phase5.test.ts` (test #1 fails with 400).
- **Impact:** the regression suite is red and acceptance claims DEPT-27/28 are unsupported. The probe heuristic is fragile.
- **Remediation:** make offline selection explicit (inject a repository or test flag) instead of probing client shape. Update the intentional-behavior tests. Fix or justify the `unit1-unit2` fixture against the new insert rule. Correct the handover.

### F-03 — HIGH — Inactive departments assignable server-side
- **Affected:** `user.service.ts:24–30` (in-memory lookup, no `isActive` check); `organization_members.department_id` (no active-department constraint).
- **Evidence:** probe P3: `UPDATE organization_members SET department_id = <inactive dept>` succeeded. The member-invitation RPCs do enforce active departments (`20261121000019:117–121`, `:192–195`).
- **Impact:** ADR-012 and spec §4.8 ("Deactivated departments must not be available for new ordinary assignments") are enforced only in UI selectors.
- **Remediation:** validate `is_active` in every server-side assignment path (`createUser`, role/member assignment) and consider a DB trigger on `organization_members.department_id` INSERT/UPDATE that rejects inactive departments for new or changed assignments.

### F-04 — MEDIUM — Hardcoded fallback departments in assignment selector
- **Affected:** `UserRoleFormPage.tsx:538–560` (`DEFAULT_FACILITY_DEPARTMENTS`).
- **Impact:** if the active list is empty (all deactivated) or fetch fails, fake departments with non-existent IDs are shown. This is a silent mock fallback.
- **Remediation:** show an explicit empty/error state instead of fallback data.

### F-05 — MEDIUM — Active descendants of inactive ancestors remain selectable and creatable
- **Affected:** `fn_sync_department_hierarchy` (migration:139–256) checks only the direct parent on insert/reparent; selectors check each node's own `is_active`.
- **Evidence:** probes P6b and P15. The canonical `private.get_valid_active_department_lineage` exists (see the `unit1-unit2` test line ~209) but is not used here.
- **Impact:** departments whose ancestry is inactive appear as ordinary assignable or parent-eligible nodes.
- **Remediation:** reuse the lineage check for selectors and create/reparent validation, and keep the `unit1-unit2` fixture aligned.

### F-06 — MEDIUM — Direct DML can forge hierarchy fields and bypass lifecycle RPC
- **Affected:** the trigger column list (migration:260) omits `depth`, `tree_path`, `auth_version`. `authenticated` retains UPDATE (P8).
- **Evidence:** P2a forged `depth=99`, `tree_path='forged/path'`; P2b flipped `is_active` directly with no subtree or member `auth_version` bump.
- **Impact:** hierarchy metadata and the cache-invalidation invariant can be corrupted outside the RPC if direct authenticated access is reachable.
- **Remediation:** compute these columns unconditionally in a BEFORE UPDATE trigger (or revoke column UPDATE), and route `is_active` changes through the RPC.

### F-07 — MEDIUM — WP3 `record_audit_log()` replaced with deviations
- **Affected:** migration `20261130000004:334`.
- **Evidence:** differs from authoritative `20261129000003:266–270` (missing `om.is_active = true`) and `:303` (`created_at` expression).
- **Impact:** actor-role attribution can resolve through inactive memberships, and `created_at` semantics differ. This is an out-of-scope edit to a protected WP3 function.
- **Remediation:** re-base the function on the exact latest body and add only the `departments` claim block.

### F-08 — MEDIUM — Unbounded PostgREST reads can silently truncate
- **Affected:** `department.service.ts` (`fetchRawDepartments`, `fetchActiveMemberCounts`; no `.range()`).
- **Impact:** with the default `max_rows` (1000), department lists and member counts can be silently wrong.
- **Status:** confirmed by code; hosted behavior is unverified.
- **Remediation:** paginate, or compute counts in SQL (`GROUP BY`).

### F-09 — MEDIUM — In-memory department store still authoritative elsewhere
- **Affected:** `dashboard.service.ts`, `data-scoping.middleware.ts`, `leave.service.ts`, `auth.service.ts:221`, `permission.service.ts:19–36`, `organization.service.ts:1162`, `user.service.ts`.
- **Impact:** these consumers read or mutate `db.departments`, which is only updated by same-process mutations, so they diverge from PG across instances and restarts.
- **Remediation:** route these reads through the PG-backed service, or explicitly defer them in the handover.

### F-10 — LOW — Non-atomic combined update + lifecycle
- **Affected:** `updateDepartment` tail (second RPC for `isActive`).
- **Impact:** partial success when field edits commit but the lifecycle step fails, and the lifecycle step has no reason. The UI no longer sends `isActive`.
- **Remediation:** reject `isActive` on PUT, or reject mixed payloads.

### F-11 — LOW — Mutation success path without a persisted row
- **Affected:** `createDepartment` and the other mutations (`if (mode === 'atomic_pg' && departmentRow)`).
- **Impact:** an RPC that succeeds with an unexpected shape falls through to in-memory creation and reports success. This is exactly what the Phase-5 mock (`{data: []}`) exercises.
- **Remediation:** treat a missing `department` as an error when `mode === 'atomic_pg'`.

### F-12 — LOW — Residual delete-adjacent paths
- `service_role` holds TRUNCATE on `departments`; it is blocked only indirectly by FKs and `audit_logs` immutability.
- `db.deleteDepartment` remains in `repository.ts` and is used by tests; it is not reachable from the API.
- `deleteDepartment` is still exported from `department.client.ts`; it is unused by the UI.
- **Remediation:** REVOKE TRUNCATE plus a BEFORE TRUNCATE trigger. Remove the in-memory delete after migrating its tests.

### F-13 — INFORMATIONAL — Migration pre-flight
- No reporting query for legacy rows that would violate the new composite FKs, or for code-normalization collisions. The migration would fail atomically on dirty data. Recommended before any hosted apply.

### F-14 — INFORMATIONAL — Frontend evidence is static only
- No component render tests or browser E2E (DEPT-24/25).

### F-15 — INFORMATIONAL — Org deletion interplay unverified
- `DELETE_ORG` already fails for orgs with audit rows (P1, pre-existing audit immutability). Its interaction with `fk_org_members_org_department` could not be determined.

---

## 15. External Validation Requirements

- Real PostgreSQL 17 / Supabase staging run of migration `…0004`, with data pre-flight (F-13).
- True multi-connection concurrency tests for reparent / deactivate / create races.
- Verification of hosted PostgREST `max_rows` behavior (F-08).
- Browser E2E for department CRUD, deactivate and reactivate flows.
- Service-level tests against a real PG-backed client, instead of hand-built mocks.

---

## 16. Final Verdict

**REJECTED — REMEDIATION REQUIRED.**

Three HIGH findings (F-01, F-02, F-03) are confirmed, and four matrix criteria FAIL (DEPT-11, 19, 27, 28). No critical exploit was found. The delete prohibition, identity preservation, hierarchy algorithms and audit atomicity are materially sound.

---

## 17. Recommended Next Action

Product Owner direction is requested. Suggested narrow remediation scope:

1. **F-01:** enforce `Department.*` permissions at the routes and inside the RPC.
2. **F-03/F-04/F-05:** server-side active-department validation, removal of the hardcoded fallback, and lineage-aware checks.
3. **F-02:** replace the `hasQueryBuilder` probe, update the stale tests and fixture, and correct the handover.
4. **F-07:** re-base `record_audit_log()` on the authoritative body.
5. **F-06/F-08/F-09/F-11:** harden the trigger, paginate reads, and resolve the in-memory consumers.

Then re-run the full suite and request re-review. No fixes or other modules were started.
