# PAYPULSE — MODULE 3, PHASE P3.2: INDEPENDENT ACCEPTANCE REVIEW

**Document Reference:** `PAYPULSE_MODULE_3_PHASE_P3_2_INDEPENDENT_ACCEPTANCE_REVIEW.md`  
**Project:** PayPulse (JK Payroll)  
**Review Type:** Zero-Trust, Strictly Read-Only Independent Acceptance Review  
**Target:** Module 3 — Phase P3.2 Remediation  
**Primary Handover Reviewed:** `PAYPULSE_MODULE_3_PHASE_P3_2_REMEDIATION_HANDOVER.md`  
**Previous Review:** `PAYPULSE_MODULE_3_PHASE_P3_1_INDEPENDENT_ACCEPTANCE_REVIEW.md` (Verdict: `REJECTED`)  
**Review Date:** 2026-12-05  
**Overall Verdict:** **`PASS WITH QUALIFICATIONS`**

---

## 1. Executive Summary and Overall Verdict

**OVERALL VERDICT: `PASS WITH QUALIFICATIONS`**

Independent source inspection, SQL security analysis, and local test reproduction confirm that **all five P3.1 rejection findings (`P3.1-REV-01` through `P3.1-REV-05`) have been concretely remediated** with **zero Critical or High defects remaining**, zero Product Owner policy regressions, and zero regressions against previously accepted P2/P2.1/P3.1 controls:

- **`npx tsc --noEmit`:** **Exit `0`** (*Locally reproduced*).
- **21-suite Vitest regression:** **`21/21` suites, `269/269` tests passed, `0` failed, `0` skipped** (`35.51s`) (*Locally reproduced* — 7 unit/mocked suites + 14 embedded PostgreSQL PGlite suites).
- **Repository & migration integrity:** Branch `main`, HEAD `54f595be4ce63fb382b3b20de17fdb1ef6d78196`, all historical migration SHA-256 hashes unchanged, and P3.2 migration `20261202000004` SHA-256 verified (`9DFE24E55FB4342471A7C5C80C354EE4056563ED5C88C2F90910A2650E06F741`).

The verdict is **`PASS WITH QUALIFICATIONS`** (rather than unconditional `PASS`) due to:
1. **One bounded MEDIUM architectural qualification (`P3.2-QUAL-01`):** Outbox delivery is strictly **at-least-once with DB-fenced completion**, not exactly-once. While zero external listeners are currently registered in `src/` and built-in watermark invalidation is monotonically idempotent, any future external listener lacks a bounded timeout, lease renewal, and `dedupKey`/`claimGeneration` propagation.
2. **Two LOW non-blocking observations (`P3.2-QUAL-02`, `P3.2-QUAL-03`):** Direct non-HTTP callers of `authService.switchOrganization()` must supply pre-verified tokens; `sanitizePostgrestIlikeTerm()` strips literal backslashes rather than escaping them; `rpc_complete_*` enforces `v_row.organization_id` but does not assert `p_user_id = v_row.aggregate_id`.
3. **Three external Phase P5 validation gates (`P5 Gate A`, `P5 Gate B`, `P5 Gate C`)** that cannot be executed locally (hosted Supabase hook activation, real PostgreSQL 17.12 multi-session concurrency, unsandboxed HTTP loopback & reverse-proxy topology).

---

## 2. Review Scope and Limitations

- **Authorized read-only verification performed:** Full inspection of P3.2 source files, forward-only SQL migration `20261202000004`, unit and PGlite integration tests, Git status/hashes, and independent local execution of `npx tsc --noEmit` and the 21-suite Vitest regression.
- **Zero project mutations performed:** No source code, migrations, tests, configuration, or Git state were modified. Only this standalone review report was created.
- **Environmental limitations:** Hosted Supabase was not accessed (prohibited); standalone PostgreSQL 17.12 multi-session concurrency was not executed (`psql`/`docker` unavailable locally; PGlite is single-connection); unsandboxed HTTP loopback `supertest` was not executed.

---

## 3. Repository Baseline and Preservation Evidence

| Metric | P3.2 Handover Reported | Independently Verified Before Report | Independently Verified After Report |
| :--- | :---: | :---: | :---: |
| **Branch** | `main` | `main` | `main` |
| **HEAD Commit** | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` |
| **Staged Files** | `0` | `0` | `0` |
| **Modified Tracked Files (` M`)** | `47` | `47` | `47` |
| **Deleted Files (` D`)** | `0` | `0` | `0` |
| **Untracked Entries (`??`)** | `39` | `39` | `40` *(+1 solely this review report)* |
| **SQL Migrations** | `51` | `51` | `51` |

### Migration SHA-256 Integrity Check

| Migration File | Independently Computed SHA-256 | Handover Match |
| :--- | :--- | :---: |
| `20261201000001_remediate_module2_1_department_security_and_lifecycle.sql` | `E480D1E5C40972C659E917A66F72B4732EC2F02BF4175F2B6541A70D3B7AE1C6` | **MATCH (Unchanged)** |
| `20261202000001_module3_phase_p2_organization_members_foundation.sql` | `3BB0FC426E238964928A32BB9E792A5E9F3FF2ABF89EB4A74314F0022DD9873B` | **MATCH (Unchanged)** |
| `20261202000002_module3_phase_p2_1_lifecycle_hardening.sql` | `A1A6960D3623F5C44C1D09EFB0C6216D951F71E13AAE1C79AB147C989E48964E` | **MATCH (Unchanged)** |
| `20261202000003_module3_phase_p3_1_auth_version_and_outbox_hardening.sql` | `7DD9FE6E3D111B63335371DEA741363EA58CFB0B6A74FF51698F53EDF48AC3F1` | **MATCH (Unchanged)** |
| `20261202000004_module3_phase_p3_2_outbox_fencing_and_partition_ordering.sql` | `9DFE24E55FB4342471A7C5C80C354EE4056563ED5C88C2F90910A2650E06F741` | **MATCH (Verified)** |

---

## 4. `P3.1-REV-01` through `P3.1-REV-05` Verification Matrix

| Finding | Original Severity | P3.2 Status | Evidence Classification | Summary |
| :--- | :---: | :---: | :--- | :--- |
| **P3.1-REV-01** | **HIGH** | **PASS** *(P5 Gate A + `P3.2-QUAL-02`)* | Source inspection + Locally reproduced + Mocked validation | `generateTestToken()` throws in production; `/api/auth/me` and `switchOrganization()` preserve/refresh Supabase JWTs and fail closed on missing/stale/conflicting claims. |
| **P3.1-REV-02** | **HIGH** | **PASS WITH QUALIFICATION** (`P3.2-QUAL-01` + P5 Gate B) | Source inspection + Locally reproduced + PGlite validation | Per-claim `claim_token` + `claim_generation` + `lease_expires_at > now` + `rpc_verify_*` pre-listener check enforced; DB fencing is solid; delivery is strictly at-least-once (no external listeners currently registered). |
| **P3.1-REV-03** | **HIGH** | **PASS** *(P5 Gate B + `P3.2-QUAL-03`)* | Source inspection + PGlite validation | Head-of-partition `NOT EXISTS (... delivery_status <> 'DELIVERED')` with `FOR UPDATE OF o SKIP LOCKED` blocks `PENDING`/`PROCESSING`/`FAILED`/`DEAD_LETTER`; `ORGANIZATION_MISMATCH` enforced in completion RPC. |
| **P3.1-REV-04** | **MEDIUM** | **PASS** *(`P3.2-QUAL-03`)* | Source inspection + Locally reproduced | Metacharacter/wildcard-only search returns `{ items: [], total: 0 }`; `%`/`_` escaped; `.order('created_at').order('id')` deterministic tie-breaker added; cross-org `.eq('organization_id')` preserved. |
| **P3.1-REV-05** | **LOW** | **PASS** | Source inspection + Locally reproduced | `P1-REV-02` negative `is_active` fixtures include `auth_version: 1` and reach `ORGANIZATION_ACCESS_DENIED`; invalid `auth_version` tested separately (`AUTH_VERSION_INVALID`). |

---

## 5. Outbox Stale-Worker Race Analysis (`P3.1-REV-02`)

### 9-Step Stale-Worker Race Evaluation (ADV-01)
Tracing `src/features/organizations/auth-invalidation-outbox.service.ts:464-615` and `20261202000004`:
1. **Worker A claims E (`claim_token = A`, `claim_generation = 1`)** -> DB sets `PROCESSING`, `lease_expires_at = T + 60s`.
2. **Worker A calls `rpc_verify_auth_invalidation_outbox_claim`** -> returns `{ valid: true, already_processed: false, skipped_stale: false }`.
3. **Worker A begins executing `await listener(candidateWatermark)`** (`lines 539-543`).
4. **Worker A's lease expires (`T + 61s`) while listener is still running.**
5. **Worker B calls `rpc_claim_auth_invalidation_outbox`** -> reclaims E (`claim_token = B`, `claim_generation = 2`, `lease_expires_at = T + 121s`).
6. **Worker B calls `rpc_verify_auth_invalidation_outbox_claim(E, workerB, B, ...)`** -> returns `{ valid: true, already_processed: false }`.
7. **Worker B begins executing `await listener(candidateWatermark)`.**
8. **Duplicate listener invocation occurs** because `AuthInvalidationOutboxService` has:
   - **No lease renewal / heartbeat** during listener execution.
   - **No bounded timeout / `AbortSignal`** cancelling a listener before `leaseSeconds` expires.
   - **No `dedupKey` / `claimGeneration` passed to `InvalidationListener`** (`InvalidationListener` receives only `AppliedInvalidationWatermark`).
9. **Worker A attempts `rpc_complete_auth_invalidation_outbox_event(E, workerA, A, ...)`** -> **REJECTED by PostgreSQL (`OWNERSHIP_LOST`)** because `claim_token` is now `B` (and rejected with `LEASE_EXPIRED` even before Worker B reclaims). Worker A does NOT mutate `auth_invalidation_outbox`, `auth_invalidation_watermarks`, `auth_invalidation_processed_events`, or its local watermark mirror.

### Architectural Distinction
- **Database claim fencing:** **ENFORCED** (per-claim UUID `claim_token`, monotonic `claim_generation`, `lease_expires_at > now`, same-`worker_id` reclaim protection).
- **Listener execution exclusivity:** **NOT ENFORCED** if a listener outlives `leaseSeconds` (default 60s).
- **External side-effect idempotency:** **Verified safe for current codebase** — `Select-String` across all of `src/` confirmed **zero external listeners are registered** (`registerListener` has zero production callers); the built-in auth-invalidation watermark is monotonically idempotent (`GREATEST(auth_version)`).
- **Delivery guarantee:** Strictly **at-least-once with DB-fenced completion** (correctly stated in the P3.2 handover; NOT claimed as exactly-once).

---

## 6. Organization Switching and JWT Consistency Analysis (`P3.1-REV-01`)

Directly inspected `src/server/middleware/auth.middleware.ts:94-112`, `src/features/auth/auth.controller.ts:65-85, 121-157`, and `src/features/auth/auth.service.ts:366-389, 469-702`:
- `generateTestToken()` throws `Security Violation` whenever `process.env.NODE_ENV === 'production' || ENV.NODE_ENV === 'production' || !ENV.ALLOW_LOCAL_JWT`.
- `GET /api/auth/me` forwards the verified Bearer token from `req.headers.authorization` into `resolveUserSession()`; if absent in production, fails closed with `401 SESSION_TOKEN_REQUIRED`.
- `POST /api/auth/switch-organization`:
  - With `refreshToken`: calls `supabaseAnon.auth.refreshSession({ refresh_token })`, verifies `refreshed.user.id === userId`, and validates target org claims via `validateSupabaseTokenForTargetOrg()`. If the hook is not active or omits `org_auth_versions[targetOrgId]`, fails closed (`401 AUTH_VERSION_MISSING`).
  - Without `refreshToken` in production: validates and returns `currentAccessToken` (verified by `authenticateJwt` via `supabase.auth.getUser()`), rejecting local JWTs (`401 LOCAL_JWT_FORBIDDEN`), conflicting singular `organization_id` claims (`409 TOKEN_REFRESH_REQUIRED`), missing/invalid/stale target `auth_version` (`401 AUTH_VERSION_MISSING`/`INVALID`/`STALE`), and non-member target orgs (`403 ORGANIZATION_ACCESS_DENIED`).
  - **Subsequent request context:** Multi-org users carry a multi-org JWT (no singular `organization_id`, server-signed `org_auth_versions` map) and convey the active org via `x-organization-id`. Sending `ORG_A` after switching to `ORG_B` executes strictly within `ORG_A` (never blending org contexts); omitting the header returns `409 ORGANIZATION_SELECTION_REQUIRED`; conflicting headers return `400`/`403`; deactivation/version bump is enforced on the very next request via live `organization_members` lookup.

---

## 7. Partition Ordering and Tenant-Integrity Analysis (`P3.1-REV-03`)

Directly inspected `20261202000004:38-40, 83-102, 296-313, 344`:
- Partial index `idx_auth_outbox_partition_unresolved (organization_id, aggregate_id, id ASC) WHERE delivery_status <> 'DELIVERED'` directly supports the `NOT EXISTS` head-of-partition predicate.
- `rpc_claim_auth_invalidation_outbox` selects only rows where no earlier row in `(organization_id, aggregate_id)` has `delivery_status <> 'DELIVERED'` (`PENDING`, `PROCESSING`, `FAILED`, or `DEAD_LETTER`) and locks with `FOR UPDATE OF o SKIP LOCKED`.
- Under concurrent workers: Worker A locks head `e1` (`PENDING`); Worker B skips locked `e1` and evaluates `e2`, which fails `NOT EXISTS` because `e1.delivery_status = 'PENDING' <> 'DELIVERED'`, while Worker B can claim `e3` in an independent partition. (True multi-session contention remains **P5 Gate B**.)
- `rpc_complete_auth_invalidation_outbox_event` rejects `p_organization_id IS DISTINCT FROM v_row.organization_id` (`ORGANIZATION_MISMATCH`), enforces `PARTITION_ORDER_BLOCKED` before updating watermarks, and persists watermarks/dedup strictly under `v_row.organization_id`.

---

## 8. Search Sanitization and Pagination Analysis (`P3.1-REV-04`)

Directly inspected `src/features/organization-members/organization-member.service.ts:106-124, 139-270`:
- `sanitizePostgrestIlikeTerm()` strips `[,()*\\'"]`, returns `''` for empty or `/^[%_]+$/` inputs, and escapes `%` -> `\%` and `_` -> `\_`.
- `listOrganizationMembers()` checks `if (searchLower && !safeSearch) return { items: [], total: 0 };` before querying, guaranteeing metacharacter/wildcard-only input never produces an unfiltered broad query.
- Organization scope `.eq('organization_id', organizationId)` and `.or('full_name.ilike.%...%,email.ilike.%...%', { referencedTable: 'profiles' })` execute before `.order('created_at', { ascending: true }).order('id', { ascending: true }).range(offset, offset + limit - 1)`.
- Matching deterministic sort (`createdAt` then `membershipId`) verified in offline mode.

---

## 9. Migration / RPC Security Review (`20261202000004`)

Directly inspected all 493 lines of `20261202000004_module3_phase_p3_2_outbox_fencing_and_partition_ordering.sql`:
- Forward-only (`BEGIN; ... COMMIT;`), zero edits to prior migrations.
- `claim_token UUID NULL`, `claim_generation BIGINT NOT NULL DEFAULT 0 CHECK (claim_generation >= 0)`.
- Drops exact legacy unfenced P3.1 overloads (`rpc_claim`, `rpc_complete`, `rpc_fail`, `rpc_release`) so no unfenced overload remains callable.
- All 6 RPCs (`rpc_claim`, `rpc_verify`, `rpc_complete`, `rpc_fail`, `rpc_release`, `rpc_replay`) are `SECURITY DEFINER`, `OWNER TO postgres`, `SET search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE TO service_role`.
- Verified in PGlite (`module3-phase-p3-2-postgres-fencing-and-ordering.integration.test.ts:251-259`): `authenticated` role receives `SQLSTATE 42501` (`permission denied`).
- Application callers in `auth-invalidation-outbox.service.ts` match all 6 RPC signatures exactly.

---

## 10. Product Owner Policy Regression Matrix

| Policy | Status | Evidence |
| :--- | :---: | :--- |
| Organization Owner is always `ORG_ADMIN`; zero owner bypass | **PASS** | Source inspection (`organization-member.routes.ts:24-68`, `organization-context.service.ts:362`); P3 (`6/6`) + P2/P2.1 (`15/15`) tests passed. |
| Explicit `OrganizationMember.Deactivate` / `Reactivate` required; `ORG_ADMIN` alone insufficient | **PASS** | Source inspection + P2/P2.1/P3 regression suites passed. |
| Zero automatic/default permission grants | **PASS** | `20261202000004` inserts zero permission/entitlement rows. |
| Physical organization-member deletion prohibited | **PASS** | P2 triggers/revocations untouched; no `.delete()` route in `organization-member.routes.ts`. |
| Platform SuperAdmin cannot perform org-member lifecycle actions | **PASS** | `organization-member.routes.ts:46-53` + P2/P2.1 RPCs unchanged. |
| Department/role boundaries & P2/P2.1 lifecycle protections intact | **PASS** | P1.1 (`10/10`), P2 (`8/8`), P2.1 (`7/7`), Department (`5/5`), Unit 1-2 RBAC (`14/14`) passed. |
| Prior P3.1 remediations (`P3-REV-03`–`06`) intact | **PASS** | `module3-phase-p3-1-remediation.test.ts` (`9/9`) + `module3-phase-p3-1-postgres-hardening` (`3/3`) passed. |

---

## 11. Adversarial Scenario Matrix (`ADV-01` through `ADV-18`)

| ID | Scenario | Relevant Code / RPC | Expected Safe Behavior | Actual Behavior & Evidence | Verdict |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **ADV-01** | Worker A listener continues after lease expires and Worker B reclaims | `auth-invalidation-outbox.service.ts:539-543`, `20261202000004` | DB completion fenced; at-least-once listener risk bounded | DB completion rejected (`OWNERSHIP_LOST`), but no listener timeout/heartbeat prevents concurrent listener execution (`P3.2-QUAL-01`; zero external listeners currently registered). *(Source inspection)* | **PASS (Qualified)** |
| **ADV-02** | Worker A attempts completion after Worker B reclaims | `rpc_complete_auth_invalidation_outbox_event` (`20261202000004:276-285`) | Rejected (`OWNERSHIP_LOST`), zero DB mutation | Rejected for both different `worker_id` and same `worker_id` via `claim_token`. *(PGlite validation)* | **PASS** |
| **ADV-03** | Worker A loses network connectivity during listener execution | `auth-invalidation-outbox.service.ts:539-612` | Lease expires, another worker reclaims; Worker A cannot mutate DB on reconnect | `rpc_complete`/`rpc_fail` reject expired/reclaimed token (`LEASE_EXPIRED`/`OWNERSHIP_LOST`). *(Source inspection + PGlite)* | **PASS** |
| **ADV-04** | Listener succeeds but DB completion fails | `auth-invalidation-outbox.service.ts:547-612` | Not marked delivered; retry scheduled; local mirror not mutated | `rpc_complete` error throws into `catch` -> `rpc_fail` schedules retry; local watermark only updated after `result.completed === true`. *(Source inspection)* | **PASS** |
| **ADV-05** | Worker crashes after listener side effect before DB completion | `rpc_claim_auth_invalidation_outbox` (`20261202000004:86`) | Lease expires, event reclaimed (at-least-once delivery) | Expired `PROCESSING` row reclaimed cleanly with new `claim_token` & `claim_generation++`. *(PGlite validation)* | **PASS** |
| **ADV-06** | Earlier event locked while later event eligible | `rpc_claim_auth_invalidation_outbox` (`20261202000004:91-102`) | Later event blocked by `NOT EXISTS (... delivery_status <> 'DELIVERED')` | Statically enforced in SQL; single-session verified in PGlite; multi-session requires real PG 17.12. *(Source inspection + PGlite; multi-session NOT VERIFIED)* | **NOT VERIFIED** *(multi-session P5 Gate B)* |
| **ADV-07** | Earlier event is `DEAD_LETTER` while later event is `PENDING` | `rpc_claim_auth_invalidation_outbox` (`20261202000004:91-99`) | Later event blocked until explicit replay & delivery | Verified in `module3-phase-p3-2-postgres-fencing-and-ordering.integration.test.ts:212-249`. *(PGlite validation)* | **PASS** |
| **ADV-08** | Two workers claim different events in same partition concurrently | `rpc_claim_auth_invalidation_outbox` (`20261202000004:91-102`) | Only head event claimable; second worker gets 0 rows for that partition | Statically enforced by head-of-partition `NOT EXISTS`; multi-session requires real PG 17.12. *(Source inspection; multi-session NOT VERIFIED)* | **NOT VERIFIED** *(multi-session P5 Gate B)* |
| **ADV-09** | Two workers claim events in independent partitions | `rpc_claim_auth_invalidation_outbox` (`20261202000004:91-102`) | Independent partitions proceed concurrently | Verified `e3` (ORG_B) claimed and delivered while `e1`/`e2` (ORG_A) in flight/dead-lettered. *(PGlite validation)* | **PASS** |
| **ADV-10** | Organization ID differs between claimed event and completion request | `rpc_complete_auth_invalidation_outbox_event` (`20261202000004:296-301`) | Rejected (`ORGANIZATION_MISMATCH`), zero watermark written | Verified in `module3-phase-p3-2-postgres-fencing-and-ordering.integration.test.ts:189-194`. *(PGlite validation)* | **PASS** |
| **ADV-11** | User switches ORG_A -> ORG_B but continues sending ORG_A context | `auth.service.ts:604-702`, `auth.middleware.ts:356-445` | No cross-org bleed; request executes strictly in ORG_A if eligible, or 409/403 if omitted/conflicting | Multi-org JWT binds each org's version in `org_auth_versions`; `ORG_A` header scopes solely to `ORG_A`. *(Source inspection + Mocked validation)* | **PASS** |
| **ADV-12** | Conflicting org header and token claim | `organization-context.service.ts:624-667` | Rejected (`403 ORGANIZATION_CONTEXT_CONFLICT` / `400 ORGANIZATION_HEADER_CONFLICT`) | Reproduced in `module3-phase-p3-1-remediation.test.ts:432-532`. *(Locally reproduced)* | **PASS** |
| **ADV-13** | Membership deactivated between auth and subsequent request | `auth.middleware.ts:356-445`, `organization-context.service.ts:226-333` | Denied on next request (`403` while inactive, `401 AUTH_VERSION_STALE` after reactivation) | Reproduced in `module3-phase-p3-1-remediation.test.ts:318-352`. *(Locally reproduced)* | **PASS** |
| **ADV-14** | Wildcard-only search input (`%%%`, `___`) | `organization-member.service.ts:113-152` | Returns `{ items: [], total: 0 }`, never unfiltered list | Reproduced in `module3-phase-p3-2-remediation.test.ts:451-470`. *(Locally reproduced)* | **PASS** |
| **ADV-15** | Metacharacter-only input (`()`, `,,,`) | `organization-member.service.ts:113-152` | Returns `{ items: [], total: 0 }`, never unfiltered list | Reproduced in `module3-phase-p3-2-remediation.test.ts:451-470`. *(Locally reproduced)* | **PASS** |
| **ADV-16** | Search contains literal `%`, `_`, and `\` | `organization-member.service.ts:113-124` | `%`/`_` escaped as `\%`/`\_`; `\` stripped before escaping (no escape injection) | `%`/`_` escaping reproduced in `module3-phase-p3-2-remediation.test.ts:438-503`; `\` stripped safely (`P3.2-QUAL-03`). *(Source inspection + Locally reproduced)* | **PASS** |
| **ADV-17** | Inactive membership has valid `auth_version` | `organization-context.service.ts:312-319` | Reaches `isActive !== true` and returns `ORGANIZATION_ACCESS_DENIED` | Reproduced in `module3-phase-p1-1-security-hardening.test.ts:219-253` (zero `Invalid database auth_version` stderr logs). *(Locally reproduced)* | **PASS** |
| **ADV-18** | Missing or invalid `auth_version` supplied | `auth.middleware.ts:402-442`, `organization-context.service.ts:285-296` | Fails closed (`401 AUTH_VERSION_MISSING` / `AUTH_VERSION_INVALID`) | Reproduced in `module3-phase-p3-1-remediation.test.ts:233-294` & `p1-1:256-288`. *(Locally reproduced)* | **PASS** |

---

## 12. Test Execution Evidence (Independently Reproduced During This Review)

| Exact Command | Exit Code | Suites | Tests | Failed / Skipped | Duration | Classification |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `npx tsc --noEmit` | `0` | N/A | PASS | `0 / 0` | ~25s | **Locally reproduced** |
| `npx vitest run --maxWorkers 2 --hookTimeout 45000 --testTimeout 45000 tests/module3-phase-p3-2-remediation.test.ts tests/integration/module3-phase-p3-2-postgres-fencing-and-ordering.integration.test.ts tests/module3-phase-p3-1-remediation.test.ts tests/integration/module3-phase-p3-1-postgres-hardening.integration.test.ts tests/module3-phase-p3-backend-cutover.test.ts tests/module3-phase-p1-security-containment.test.ts tests/module3-phase-p1-1-security-hardening.test.ts tests/integration/module3-phase-p2-1-lifecycle-hardening.integration.test.ts tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts tests/integration/database-function-security-hardening.integration.test.ts tests/integration/wp1-catalog-and-audit-rls.integration.test.ts tests/integration/wp2-org-admin-promotion.integration.test.ts tests/integration/wp3-audit-trigger-and-rpc.integration.test.ts tests/integration/unit1-unit2-rbac-postgres.integration.test.ts tests/integration/department-postgres-parity.integration.test.ts tests/integration/org-settings-postgres-parity.integration.test.ts tests/integration/statutory-engine-postgres.integration.test.ts tests/integration/security-phase1-2-provisioning.integration.test.ts tests/integration/security-phase1-postgres.integration.test.ts tests/integration/security-phase1-1-1-postgres.integration.test.ts tests/statutory-calculation-engine.test.ts` | `0` | **`21/21`** | **`269/269`** | **`0 / 0`** | `35.51s` | **Locally reproduced** (Mocked + PGlite) |

---

## 13. Findings and Qualifications

### `P3.2-QUAL-01` — Outbox Listener Execution Lacks Lease Heartbeat, Timeout, and Downstream Idempotency Key
- **Severity:** **MEDIUM** *(Blocks acceptance: **NO** — zero external listeners currently registered in `src/`)*
- **Location:** `src/features/organizations/auth-invalidation-outbox.service.ts:50-71, 539-543`
- **Behavior & Failure Scenario:** `processSingleRow()` awaits `listener(candidateWatermark)` without a bounded timeout, lease heartbeat, or `dedupKey`/`claimGeneration` parameter. If a future external listener runs longer than `leaseSeconds` (60s), Worker B can reclaim the event and invoke the listener concurrently (ADV-01), even though DB completion remains strictly fenced.
- **Impact:** Duplicate side effects for any future non-idempotent external listener. Zero impact today because no external listeners are registered and built-in watermarks are monotonically idempotent.
- **Required Remediation (Future Gate):** Before registering any external non-idempotent listener, add a bounded listener timeout (< `leaseSeconds`), pass `{ dedupKey, claimGeneration }` to listeners, or require downstream idempotency keys.

### `P3.2-QUAL-02` — `validateSupabaseTokenForTargetOrg()` Relies on Upstream `authenticateJwt` Signature Verification
- **Severity:** **LOW** *(Blocks acceptance: **NO**)*
- **Location:** `src/features/auth/auth.service.ts:615-617`
- **Behavior:** Uses `jwt.decode(candidateToken)` for `currentAccessToken` (safe on all HTTP routes because `auth.routes.ts:15` mounts `authenticateJwt` which verifies via `supabase.auth.getUser()`). Direct non-HTTP callers must not pass unverified strings.
- **Required Remediation (Optional Hardening):** Document precondition or verify via `supabase.auth.getUser()` if `switchOrganization()` is ever invoked outside `authenticateJwt`.

### `P3.2-QUAL-03` — Literal Backslash Stripping in Search & `p_user_id` Consistency in Completion RPC
- **Severity:** **LOW** *(Blocks acceptance: **NO**)*
- **Location:** `src/features/organization-members/organization-member.service.ts:116`; `supabase/migrations/20261202000004_module3_phase_p3_2_outbox_fencing_and_partition_ordering.sql:324`
- **Behavior:** `sanitizePostgrestIlikeTerm()` strips `\` (safe against injection, but names containing literal `\` are searched without `\`). `rpc_complete_auth_invalidation_outbox_event` enforces `v_row.organization_id` but does not assert `p_user_id = v_row.aggregate_id` for `USER` aggregates (`service_role`-only RPC).

---

## 14. External P5 Validation Gates

| Gate | Status | Required Evidence Before Production Cutover |
| :--- | :--- | :--- |
| **P5 Gate A — Hosted Supabase** | **Not executed (Not authorized in P3.2)** | Apply `20261202000001`–`20261202000004` to staging; activate `pg-functions://postgres/public/custom_access_token_hook`; verify real minted/refreshed JWTs, org switching, and deployed grants. |
| **P5 Gate B — Real PostgreSQL 17.12 Concurrency** | **Not executed (Environment limitation)** | Two-session PostgreSQL 17.12 test verifying `FOR UPDATE OF o SKIP LOCKED`, same-partition predecessor blocking (ADV-06/ADV-08), independent partition progress, lease expiry/reclaim, stale-worker rejection, and dead-letter replay. |
| **P5 Gate C — HTTP & Reverse-Proxy Topology** | **Not executed (Environment limitation)** | Unsandboxed HTTP `supertest` suite + staging reverse-proxy hop validation for `TRUST_PROXY` and forwarded-header spoofing resistance. |

---

## 15. Final Acceptance Rationale

All three HIGH findings (`P3.1-REV-01`, `P3.1-REV-02` DB fencing & pre-listener durable verification, `P3.1-REV-03`), the MEDIUM finding (`P3.1-REV-04`), and the LOW finding (`P3.1-REV-05`) from the P3.1 rejection are concretely remediated and independently verified locally (`npx tsc --noEmit` exit `0`; `21/21` suites, `269/269` tests passed). No Critical or High defects remain, all Product Owner policies are preserved, and remaining items (`P3.2-QUAL-01` through `P3.2-QUAL-03` plus External P5 Gates A–C) are bounded, transparent, and properly gated. Phase P3.2 is therefore accepted locally as **`PASS WITH QUALIFICATIONS`**.

---

## 16. Explicit Next-Phase Recommendation and Stop Confirmation

- **Local Phase P3.2 Acceptance:** **`PASS WITH QUALIFICATIONS`**
- **Recommended Next Action:** Request explicit Product Owner authorization to proceed to **Phase P4 (Organization Members UI)** and/or **Phase P5 (External Staging, PostgreSQL 17.12 Concurrency, and HTTP/Proxy Validation)**, tracking `P3.2-QUAL-01` as a pre-condition before registering any future external outbox listener.
- **Stop Confirmation:** Zero source files, migrations, tests, configuration, or Git state were modified during this review. Phase P4 and Phase P5 have **NOT** been started. Hosted Supabase was **NOT** accessed.

**STOPPED. Waiting for explicit Product Owner authorization.**
