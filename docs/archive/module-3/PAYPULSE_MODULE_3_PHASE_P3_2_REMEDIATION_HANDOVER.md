# PAYPULSE — MODULE 3, PHASE P3.2: TARGETED P3.1 ACCEPTANCE REMEDIATION HANDOVER

**Document Reference:** `PAYPULSE_MODULE_3_PHASE_P3_2_REMEDIATION_HANDOVER.md`  
**Project:** PayPulse (JK Payroll)  
**Module / Phase:** Module 3 — Organization Members, Phase P3.2 (Targeted P3.1 Acceptance Remediation)  
**Date:** 2026-12-04  
**Authoritative Baseline:** `PAYPULSE_MODULE_3_PHASE_P3_1_INDEPENDENT_ACCEPTANCE_REVIEW.md` (Verdict: `REJECTED`)  
**Status:** **IMPLEMENTATION COMPLETE LOCALLY (WITH EXTERNAL PHASE P5 VALIDATION GATES) — READY FOR INDEPENDENT P3.2 ACCEPTANCE REVIEW**

---

## A. Executive Summary

- **Original P3.1 Rejection Findings:** 5 findings (`P3.1-REV-01` HIGH, `P3.1-REV-02` HIGH, `P3.1-REV-03` HIGH, `P3.1-REV-04` MEDIUM, `P3.1-REV-05` LOW).
- **P3.2 Implementation Outcome:** **All 5 findings remediated locally with zero regressions.**
  - `npx tsc --noEmit`: **Exit `0`** (**PASS — Locally reproduced**)
  - Full 21-suite Vitest regression (7 unit/middleware suites + 14 embedded PostgreSQL / PGlite suites): **`21/21` suites, `269/269` tests passed, `0` failed, `0` skipped** (**PASS — Locally reproduced / PASS — Integration test**)
- **Previously Accepted P3.1 Remediations Preserved:** `P3-REV-03`, `P3-REV-04`, `P3-REV-05`, `P3-REV-06`, and all 15 Product Owner policies remain intact with zero weakening.
- **Remaining External Validation Gates (Phase P5 — Not Executed Here):**
  1. Hosted Supabase Custom Access Token Hook activation (`pg-functions://postgres/public/custom_access_token_hook`) and hosted staging migration application (`20261202000001`–`20261202000004`) (**BLOCKED — Requires external environment**).
  2. Standalone PostgreSQL 17.12 multi-session concurrency verification (local `psql`/`docker` unavailable; PGlite is single-connection) (**NOT VERIFIED — Environment limitation**).
  3. Unsandboxed HTTP `supertest` loopback suite and deployment reverse-proxy (`TRUST_PROXY`) topology verification (**NOT VERIFIED — Environment limitation**).

---

## B. Finding-by-Finding Remediation

### 1. `P3.1-REV-01` (HIGH) — Production JWT Issuance & Organization-Switch Consistency
- **Original Defect:** `authService.switchOrganization()` and `GET /api/auth/me` unconditionally fell back to `generateTestToken()`, throwing when `JWT_SECRET` was unset or issuing local HS256 JWTs rejected with `401` by production `authMiddleware`.
- **Root Cause:** `auth.controller.ts` passed `accessToken = undefined` in `me()`, `switchOrganization()` always minted via `generateTestToken()`, and `generateTestToken()` lacked a production guard.
- **Files Modified:**
  - `src/server/middleware/auth.middleware.ts` (`generateTestToken`)
  - `src/features/auth/auth.controller.ts` (`me`, `switchOrganization`)
  - `src/features/auth/auth.service.ts` (`resolveUserSession`, `switchOrganization`)
- **Exact Remediation:**
  - `generateTestToken()` now explicitly throws in `NODE_ENV === 'production'` or when `!ENV.ALLOW_LOCAL_JWT`.
  - `GET /api/auth/me` forwards the verified Bearer token from `req.headers.authorization` to `authService.resolveUserSession()`, which never calls `generateTestToken()` in production (fails closed with `401 SESSION_TOKEN_REQUIRED` if missing).
  - `POST /api/auth/switch-organization` forwards `bearerToken` and optional `refreshToken` to `authService.switchOrganization()`. When `refreshToken` is supplied, Supabase `refreshSession()` mints a fresh signed Supabase JWT (re-running `custom_access_token_hook()`); otherwise in production (or for any Supabase session) it validates and preserves the caller's verified Supabase JWT after verifying subject match, absence of conflicting singular `organization_id`, and valid non-stale `org_auth_versions[targetOrgId] === membership.authVersion`. Local test-token minting is strictly isolated to non-production `ALLOW_LOCAL_JWT` mode.
- **Tests Added:** `tests/module3-phase-p3-2-remediation.test.ts` (4 tests under `P3.2-A`).
- **Evidence:** **PASS — Locally reproduced** (mocked Supabase Auth in `NODE_ENV=production`; actual hosted Supabase Auth hook activation remains **BLOCKED — Requires external environment**).

### 2. `P3.1-REV-02` (HIGH) — Stale-Worker Fencing & Pre-Listener Verification
- **Original Defect:** Outbox completion, failure, and release RPCs checked only `delivery_status = 'PROCESSING' AND claimed_by = p_worker_id` without a unique per-claim fencing token or `lease_expires_at > now` check, and listeners ran before durable ownership/deduplication checks.
- **Root Cause:** No per-claim lease token column existed; consumer invoked listeners before contacting PostgreSQL to verify ownership or durable deduplication.
- **Files / Migration Modified:**
  - New forward-only migration: `supabase/migrations/20261202000004_module3_phase_p3_2_outbox_fencing_and_partition_ordering.sql`
  - `src/features/organizations/auth-invalidation-outbox.service.ts`
- **Exact Remediation:**
  - Added `claim_token UUID` and `claim_generation BIGINT NOT NULL DEFAULT 0 CHECK (claim_generation >= 0)` to `public.auth_invalidation_outbox`.
  - Dropped legacy unfenced P3.1 overloads so only fenced signatures exist.
  - `rpc_claim_auth_invalidation_outbox` generates a fresh `pg_catalog.gen_random_uuid()` `claim_token` and increments `claim_generation` on every claim.
  - Added `rpc_verify_auth_invalidation_outbox_claim(p_event_id, p_worker_id, p_claim_token, p_dedup_key, p_auth_version)` to verify ownership, `claim_token`, unexpired `lease_expires_at > now`, partition head status, and durable deduplication/watermark staleness **before** any listener executes.
  - `rpc_complete_*`, `rpc_fail_*`, and `rpc_release_*` all atomically enforce `claimed_by = p_worker_id AND claim_token = p_claim_token AND lease_expires_at > v_now`, rejecting stale or expired workers with `OWNERSHIP_LOST` or `LEASE_EXPIRED` even when the same `worker_id` reclaims the row.
  - Note on external listener side effects: PostgreSQL transactions cannot roll back arbitrary external HTTP/cache side effects; listeners remain at-least-once in the face of a crash between listener completion and DB commit, so listeners must be idempotent while pre-listener durable verification prevents duplicate execution on re-delivery or lost leases.
- **Tests Added:** `tests/module3-phase-p3-2-remediation.test.ts` (3 tests under `P3.2-B`), `tests/integration/module3-phase-p3-2-postgres-fencing-and-ordering.integration.test.ts` (`P3.2-B` PGlite test).
- **Evidence:** **PASS — Integration test** (PGlite) & **PASS — Locally reproduced** (unit/consumer). Multi-session concurrency remains **NOT VERIFIED — Environment limitation**.

### 3. `P3.1-REV-03` (HIGH) — Outbox Partition Ordering & Organization Integrity
- **Original Defect:** `rpc_claim_auth_invalidation_outbox`'s `NOT EXISTS` guard omitted `DEAD_LETTER` and allowed concurrent `FOR UPDATE SKIP LOCKED` workers to claim `e2` while `e1` remained locked as `PENDING`; `rpc_complete_auth_invalidation_outbox_event` did not validate `p_organization_id = v_row.organization_id`.
- **Root Cause:** `NOT EXISTS` only checked `FAILED`/`PROCESSING` with future timestamps rather than all unresolved states (`delivery_status <> 'DELIVERED'`).
- **Files / Migration Modified:**
  - `supabase/migrations/20261202000004_module3_phase_p3_2_outbox_fencing_and_partition_ordering.sql`
- **Exact Remediation:**
  - Added partial index `idx_auth_outbox_partition_unresolved (organization_id, aggregate_id, id ASC) WHERE delivery_status <> 'DELIVERED'`.
  - Updated `rpc_claim_auth_invalidation_outbox` to enforce `NOT EXISTS (SELECT 1 FROM public.auth_invalidation_outbox prev WHERE prev.organization_id = o.organization_id AND prev.aggregate_id = o.aggregate_id AND prev.id < o.id AND prev.delivery_status <> 'DELIVERED')` with `FOR UPDATE OF o SKIP LOCKED`.
  - Because `delivery_status <> 'DELIVERED'` covers `PENDING`, `PROCESSING`, `FAILED`, and `DEAD_LETTER`, only the single earliest unresolved event per partition is ever claimable; `DEAD_LETTER` blocks later events until explicitly replayed via `rpc_replay_dead_letter_outbox_event`, and independent partitions continue in parallel.
  - `rpc_complete_auth_invalidation_outbox_event` rejects `p_organization_id IS DISTINCT FROM v_row.organization_id` with `ORGANIZATION_MISMATCH`, writes watermarks strictly under `v_row.organization_id`, and includes a defense-in-depth `PARTITION_ORDER_BLOCKED` guard.
- **Tests Added:** `tests/integration/module3-phase-p3-2-postgres-fencing-and-ordering.integration.test.ts` (`P3.2-C` PGlite test).
- **Evidence:** **PASS — Integration test** (PGlite). True two-session PostgreSQL 17.12 contention remains **NOT VERIFIED — Environment limitation**.

### 4. `P3.1-REV-04` (MEDIUM) — Search Sanitization & Deterministic Pagination
- **Original Defect:** Metacharacter-only search inputs (`%%%`, `()`) sanitized to `''` and silently dropped the search filter; `_` remained an unescaped LIKE wildcard; `.order('created_at')` lacked a deterministic `id` tie-breaker.
- **Files Modified:**
  - `src/features/organization-members/organization-member.service.ts` (`sanitizePostgrestIlikeTerm`, `listOrganizationMembers`)
- **Exact Remediation:**
  - `sanitizePostgrestIlikeTerm()` strips PostgREST structural delimiters `[,()*\\'"]`, returns `''` for empty or wildcard-only inputs (`/^[%_]+$/`), and escapes literal `%` and `_` as `\%` and `\_`.
  - When `filters.search?.trim()` is non-empty but sanitizes to `''`, `listOrganizationMembers()` returns `{ items: [], total: 0 }` immediately instead of dropping the filter.
  - Added `.order('id', { ascending: true })` tie-breaker after `.order('created_at', { ascending: true })` in live SQL (and matching deterministic sort in offline mode).
- **Tests Added:** `tests/module3-phase-p3-2-remediation.test.ts` (3 tests under `P3.2-D`).
- **Evidence:** **PASS — Locally reproduced**.

### 5. `P3.1-REV-05` (LOW) — Correct Negative Test Coverage
- **Original Defect:** Negative `is_active` mocks (`false`, `null`, `undefined`) in `tests/module3-phase-p1-1-security-hardening.test.ts` omitted `auth_version: 1`, causing them to fail early with `AUTH_VERSION_INVALID` before reaching `member.isActive !== true`.
- **Files Modified:**
  - `tests/module3-phase-p1-1-security-hardening.test.ts`
- **Exact Remediation:**
  - Added `auth_version: 1` to the negative `is_active` mocks and asserted `expect(res.code).toBe('ORGANIZATION_ACCESS_DENIED')`.
  - Added a dedicated negative loop for invalid/missing `auth_version` (`undefined`, `null`, `0`, `-1`, `'1'`) on active memberships asserting `expect(badVerRes.code).toBe('AUTH_VERSION_INVALID')`.
- **Evidence:** **PASS — Locally reproduced** (verified zero `Invalid database auth_version` stderr logs on the `is_active` loop and exactly 5 on the `auth_version` loop).

---

## C. Database and Migration Inventory

- **New Forward-Only Migration:** `supabase/migrations/20261202000004_module3_phase_p3_2_outbox_fencing_and_partition_ordering.sql`
- **Schema / Index Changes:**
  - `public.auth_invalidation_outbox`: added `claim_token UUID NULL`, `claim_generation BIGINT NOT NULL DEFAULT 0`, `chk_auth_invalidation_outbox_claim_generation_nonneg CHECK (claim_generation >= 0)`, `idx_auth_outbox_partition_unresolved`.
- **RPCs Created / Replaced (All `SECURITY DEFINER`, `OWNER TO postgres`, `SET search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE TO service_role`):**
  - `public.rpc_claim_auth_invalidation_outbox(TEXT, INT, INT)`
  - `public.rpc_verify_auth_invalidation_outbox_claim(BIGINT, TEXT, UUID, TEXT, INT)` *(new)*
  - `public.rpc_complete_auth_invalidation_outbox_event(BIGINT, TEXT, UUID, TEXT, BOOLEAN, UUID, UUID, UUID, INT, BOOLEAN, TEXT)`
  - `public.rpc_fail_auth_invalidation_outbox_event(BIGINT, TEXT, UUID, TEXT, INT, INT)`
  - `public.rpc_release_auth_invalidation_outbox_claim(BIGINT, TEXT, UUID)`
  - `public.rpc_replay_dead_letter_outbox_event(BIGINT, UUID)`
- **Rollback Considerations (Informational — Not Executed):** Because `20261202000004` drops the legacy unfenced P3.1 overloads, reverting application code to P3.1 would require a forward-only compatibility migration; P3.2 application code and `20261202000004` should be deployed together.

### Migration Integrity Checksums

| Migration File | SHA-256 | Status |
| :--- | :--- | :---: |
| `20261201000001_remediate_module2_1_department_security_and_lifecycle.sql` | `E480D1E5C40972C659E917A66F72B4732EC2F02BF4175F2B6541A70D3B7AE1C6` | **UNCHANGED** |
| `20261202000001_module3_phase_p2_organization_members_foundation.sql` | `3BB0FC426E238964928A32BB9E792A5E9F3FF2ABF89EB4A74314F0022DD9873B` | **UNCHANGED** |
| `20261202000002_module3_phase_p2_1_lifecycle_hardening.sql` | `A1A6960D3623F5C44C1D09EFB0C6216D951F71E13AAE1C79AB147C989E48964E` | **UNCHANGED** |
| `20261202000003_module3_phase_p3_1_auth_version_and_outbox_hardening.sql` | `7DD9FE6E3D111B63335371DEA741363EA58CFB0B6A74FF51698F53EDF48AC3F1` | **UNCHANGED** |
| `20261202000004_module3_phase_p3_2_outbox_fencing_and_partition_ordering.sql` | `9DFE24E55FB4342471A7C5C80C354EE4056563ED5C88C2F90910A2650E06F741` | **NEW (Forward-Only)** |

---

## D. Authentication Evidence

- **Production Token Issuance:** Supabase Auth (`signInWithPassword` / `refreshSession`) + `public.custom_access_token_hook(JSONB)` (`app_metadata.org_auth_versions`).
- **Organization Switch (`POST /api/auth/switch-organization`) & `GET /api/auth/me`:** Verified in `tests/module3-phase-p3-2-remediation.test.ts` (`NODE_ENV=production`): neither calls `generateTestToken()`, returned Supabase JWT is accepted by `authMiddleware`, stale/missing/conflicting org claims fail closed (`401`/`409`), and non-member orgs fail closed (`403`).
- **Test-Token Isolation:** `generateTestToken()` throws `Security Violation` in `NODE_ENV=production` or `!ENV.ALLOW_LOCAL_JWT`, while remaining functional in `NODE_ENV=test` with `ALLOW_LOCAL_JWT=true`.

---

## E. Outbox Evidence

- **Claim Fencing & Lease Expiration:** Verified in PGlite (`module3-phase-p3-2-postgres-fencing-and-ordering.integration.test.ts`): unique `claim_token` + monotonic `claim_generation`; wrong token rejected (`OWNERSHIP_LOST`); expired lease rejected (`LEASE_EXPIRED`) on verify/complete/fail/release even before reclaim; same `worker_id` reclaim generates new `claim_token` and rejects old token (`OWNERSHIP_LOST`).
- **Pre-Listener Verification & Deduplication:** Verified in `module3-phase-p3-2-remediation.test.ts`: listeners never fire on `OWNERSHIP_LOST`, `LEASE_EXPIRED`, or `already_processed: true`; listener failure calls `rpc_fail` with `p_claim_token` and never marks delivered.
- **Partition Ordering, Dead-Letter & Org Integrity:** Verified in PGlite: head-of-partition (`e1`) blocks `e2` across `PENDING`, `PROCESSING`, `FAILED`, and `DEAD_LETTER`; independent partition (`e3`) proceeds; mismatched `p_organization_id` rejected (`ORGANIZATION_MISMATCH`); `authenticated` role rejected (`42501`).
- **Concurrency Limitation:** PGlite is single-connection; true two-session `FOR UPDATE OF o SKIP LOCKED` contention remains an external P5 validation gate.

---

## F. Search Evidence

- Verified in `tests/module3-phase-p3-2-remediation.test.ts`:
  - `%` and `_` escaped as `\%` and `\_` in PostgREST `.or(..., { referencedTable: 'profiles' })`.
  - Metacharacter-only inputs (`%%%`, `()`, `___`, `,,,`) return `{ items: [], total: 0 }` without executing an unfiltered query.
  - Empty / whitespace-only inputs omit `.or()` and return normal paginated list.
  - Deterministic secondary ordering `.order('created_at', { ascending: true }).order('id', { ascending: true })` verified across identical `created_at` timestamps and repeated requests.
  - Strict `.eq('organization_id', organizationId)` cross-organization isolation verified.

---

## G. Regression Results

| Validation Item | Exact Command / Scope | Exit Code | Result | Classification |
| :--- | :--- | :---: | :--- | :--- |
| TypeScript Check | `npx tsc --noEmit` | `0` | 0 errors | **PASS — Locally reproduced** |
| Full 21-Suite Regression (Unit + Mocked Integration + 14 PGlite Suites) | `npx vitest run --maxWorkers 2 --hookTimeout 45000 --testTimeout 45000 tests/module3-phase-p3-2-remediation.test.ts tests/integration/module3-phase-p3-2-postgres-fencing-and-ordering.integration.test.ts tests/module3-phase-p3-1-remediation.test.ts tests/integration/module3-phase-p3-1-postgres-hardening.integration.test.ts tests/module3-phase-p3-backend-cutover.test.ts tests/module3-phase-p1-security-containment.test.ts tests/module3-phase-p1-1-security-hardening.test.ts tests/integration/module3-phase-p2-1-lifecycle-hardening.integration.test.ts tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts tests/integration/database-function-security-hardening.integration.test.ts tests/integration/wp1-catalog-and-audit-rls.integration.test.ts tests/integration/wp2-org-admin-promotion.integration.test.ts tests/integration/wp3-audit-trigger-and-rpc.integration.test.ts tests/integration/unit1-unit2-rbac-postgres.integration.test.ts tests/integration/department-postgres-parity.integration.test.ts tests/integration/org-settings-postgres-parity.integration.test.ts tests/integration/statutory-engine-postgres.integration.test.ts tests/integration/security-phase1-2-provisioning.integration.test.ts tests/integration/security-phase1-postgres.integration.test.ts tests/integration/security-phase1-1-1-postgres.integration.test.ts tests/statutory-calculation-engine.test.ts` | `0` | **`21/21` suites, `269/269` tests passed, `0` failed, `0` skipped** (52.35s) | **PASS — Locally reproduced / PASS — Integration test** |
| Product Owner Policies (1–15) & Prior P3.1 Remediations (`P3-REV-03`–`06`) | Verified via P2 (`8/8`), P2.1 (`7/7`), P3 (`6/6`), P3.1 (`9/9` + `3/3`), P1 (`17/17`), P1.1 (`10/10`), WP1–WP3, Department, Org Settings suites | `0` | Zero policy or security regressions | **PASS — Locally reproduced / PASS — Integration test** |

---

## H. Repository Preservation Evidence

| Metric | Before P3.2 | After P3.2 | Delta |
| :--- | :---: | :---: | :---: |
| **Branch** | `main` | `main` | `0` |
| **HEAD Commit** | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | `0` |
| **Staged Files** | `0` | `0` | `0` |
| **Modified Tracked Files (` M`)** | `47` | `47` *(all modified tracked files were already among the 47 pre-existing modified tracked files)* | `0` |
| **Deleted Files (` D`)** | `0` | `0` | `0` |
| **Untracked Entries (`??`)** | `35` | `39` *(+1 migration `20261202000004`, +2 P3.2 test files, +this P3.2 handover report)* | `+4` |
| **SQL Migrations (`supabase/migrations/*.sql`)** | `50` | `51` *(+1 forward-only P3.2 migration)* | `+1` |

### Files Created / Modified in P3.2
- **Created (4):**
  1. `supabase/migrations/20261202000004_module3_phase_p3_2_outbox_fencing_and_partition_ordering.sql`
  2. `tests/module3-phase-p3-2-remediation.test.ts`
  3. `tests/integration/module3-phase-p3-2-postgres-fencing-and-ordering.integration.test.ts`
  4. `PAYPULSE_MODULE_3_PHASE_P3_2_REMEDIATION_HANDOVER.md`
- **Modified (9):**
  1. `src/server/middleware/auth.middleware.ts`
  2. `src/features/auth/auth.controller.ts`
  3. `src/features/auth/auth.service.ts`
  4. `src/features/organizations/auth-invalidation-outbox.service.ts`
  5. `src/features/organization-members/organization-member.service.ts`
  6. `tests/module3-phase-p1-1-security-hardening.test.ts`
  7. `tests/module3-phase-p3-backend-cutover.test.ts`
  8. `tests/module3-phase-p3-1-remediation.test.ts`
  9. `tests/integration/module3-phase-p3-1-postgres-hardening.integration.test.ts`

Zero Git staging, commits, resets, or cleanup performed. All pre-existing user work preserved intact.

---

## I. Remaining Risks and Next Recommendation

- **External Phase P5 Validation Gates Required Before Production Rollout:**
  1. Hosted Supabase staging migration application (`20261202000001`–`20261202000004`) + Custom Access Token Hook activation (`pg-functions://postgres/public/custom_access_token_hook`).
  2. Standalone PostgreSQL 17.12 two-session concurrency test of `rpc_claim_auth_invalidation_outbox` (`FOR UPDATE OF o SKIP LOCKED` + head-of-partition invariant + fencing token).
  3. Unsandboxed HTTP `supertest` loopback suite + production reverse-proxy (`TRUST_PROXY`) hop verification.
- **Recommended Next Action:** Conduct an **independent P3.2 acceptance review** before authorizing Phase P4 (UI) or Phase P5 (Staging / External Validation).

**STOPPED.** Phase P4 and Phase P5 have NOT been started. Zero hosted migrations were applied. Zero Git staging or commits were performed. Waiting for explicit Product Owner authorization.
