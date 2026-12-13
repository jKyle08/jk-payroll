# PAYPULSE — MODULE 3, PHASE P3.1: BACKEND SECURITY REMEDIATION & RELIABILITY HARDENING HANDOVER

**Document Reference:** `PAYPULSE_MODULE_3_PHASE_P3_1_REMEDIATION_HANDOVER.md`  
**Project:** PayPulse (JK Payroll)  
**Module / Phase:** Module 3 — Organization Members, Phase P3.1 (Backend Security Remediation & Reliability Hardening)  
**Date:** 2026-12-02  
**Status:** **REMEDIATED LOCALLY (WITH EXTERNAL PHASE P5 VALIDATION GATES) — READY FOR INDEPENDENT P3.1 ACCEPTANCE REVIEW**  
**Scope:** Strictly Phase P3.1 remediation of `P3-REV-01` through `P3-REV-08`. Zero P4 UI changes, zero P5 staging/deployment execution, zero hosted database access, zero edits to historical P2/P2.1 migrations, zero automatic/default permission grants, zero prohibited Git operations.

---

## A. Executive Summary

- **Final Implementation Status:** **Locally Complete & Verified (External P5 Gates Documented Below).**
  - `npx tsc --noEmit`: **Exit `0`**
  - Full 19-suite regression (unit + mocked integration + PGlite PostgreSQL): **`19/19` suites, `257/257` tests passed, `0` failed, `0` skipped** (exact command and output in §G).
- **Findings Addressed:**
  - **All 3 HIGH blockers remediated:** `P3-REV-01` (immutable org-scoped `auth_version` JWT binding + fail-closed claim validation + Supabase Custom Access Token Hook), `P3-REV-02` (atomic `FOR UPDATE SKIP LOCKED` + lease claiming, partition failure halt, durable PostgreSQL watermarks & deduplication, exponential backoff, dead-letter replay, structured logging, and production `start()`/`stop()` wiring in `server.ts`), and `P3-REV-03` (strict conflict rejection for token-vs-header and `x-organization-id`-vs-`x-tenant-id` mismatches + malformed org IDs).
  - **All 2 MEDIUM findings remediated:** `P3-REV-04` (sole-active-org resolution independent of stale/null `profile.tenantId`, multi-org exempt-route `selectionPending` handling, narrow exact `/api/auth/*` exempt matching, fail-closed membership lookup error handling) and `P3-REV-05` (`resolveClientIp()` strictly uses Express `req.ip` + `node:net` `isIP()` IPv4/IPv6 normalization without trusting raw `X-Forwarded-For`).
  - **All 3 LOW findings remediated (local portion):** `P3-REV-06` (fail-closed on null/invalid DB `auth_version` + `CHECK (auth_version >= 1)` constraint), `P3-REV-07` (sanitized PostgREST `.or(..., { referencedTable: 'profiles' })` search executed before `.range()` pagination), and `P3-REV-08` (added 9 P3.1 unit/middleware tests and 3 PGlite PostgreSQL integration tests).
- **Remaining External Dependencies (Phase P5):**
  1. Hosted Supabase Auth Custom Access Token Hook activation (`pg-functions://postgres/public/custom_access_token_hook`) and applying forward-only migrations (`20261202000001`–`20261202000003`) to hosted staging (`mdonkcclybalmvathrez` — **NOT ACCESSED**).
  2. Standalone multi-session PostgreSQL 17.12 concurrency verification (local `psql`/`docker` unavailable; PGlite is single-connection).
  3. Unsandboxed HTTP `supertest` loopback suite execution and deployment reverse-proxy (`TRUST_PROXY`) validation.
- **Ready for Independent P3.1 Acceptance Review:** **YES.**

---

## B. Baseline and Preservation Evidence

| Metric | Initial Baseline (Before P3.1) | Final State (After P3.1) | Delta |
| :--- | :---: | :---: | :---: |
| **Branch** | `main` | `main` | `0` |
| **HEAD Commit** | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | `0` |
| **Staged Files** | `0` | `0` | `0` |
| **Modified Tracked Files (` M`)** | `46` | `47` *(+`src/server/server.ts`; `auth.middleware.ts`, `organization-context.service.ts`, `auth.service.ts` were already among the 46 pre-existing modified tracked files)* | `+1` |
| **Deleted Files (` D`)** | `0` | `0` | `0` |
| **Untracked Entries (`??`)** | `30` | `34` *(+1 new P3.1 migration, +2 new P3.1 test files, +this handover report)* | `+4` |
| **SQL Migrations (`supabase/migrations/*.sql`)** | `49` | `50` *(+1 forward-only P3.1 migration)* | `+1` |

### P2 / P2.1 Migration Integrity Checksums (Unchanged)

| Migration File | SHA-256 Before P3.1 | SHA-256 After P3.1 | Status |
| :--- | :--- | :--- | :---: |
| `20261201000001_remediate_module2_1_department_security_and_lifecycle.sql` | `E480D1E5C40972C659E917A66F72B4732EC2F02BF4175F2B6541A70D3B7AE1C6` | `E480D1E5C40972C659E917A66F72B4732EC2F02BF4175F2B6541A70D3B7AE1C6` | **UNCHANGED** |
| `20261202000001_module3_phase_p2_organization_members_foundation.sql` | `3BB0FC426E238964928A32BB9E792A5E9F3FF2ABF89EB4A74314F0022DD9873B` | `3BB0FC426E238964928A32BB9E792A5E9F3FF2ABF89EB4A74314F0022DD9873B` | **UNCHANGED** |
| `20261202000002_module3_phase_p2_1_lifecycle_hardening.sql` | `A1A6960D3623F5C44C1D09EFB0C6216D951F71E13AAE1C79AB147C989E48964E` | `A1A6960D3623F5C44C1D09EFB0C6216D951F71E13AAE1C79AB147C989E48964E` | **UNCHANGED** |
| `20261202000003_module3_phase_p3_1_auth_version_and_outbox_hardening.sql` | *(new)* | `7DD9FE6E3D111B63335371DEA741363EA58CFB0B6A74FF51698F53EDF48AC3F1` | **NEW (Forward-Only)** |

**Confirmed:** Zero prohibited Git operations executed; all pre-existing user changes preserved intact; zero hosted database access.

---

## C. Architecture Decisions

1. **Organization-Bound `auth_version` Token Strategy (`P3-REV-01`):**
   - Implemented `public.custom_access_token_hook(event JSONB)` in forward-only migration `20261202000003`. On every Supabase Auth token mint and refresh, the hook queries `public.organization_members` joined with active, unexpired `public.organizations` and injects immutable server-controlled `app_metadata.org_auth_versions` (`{ "<orgId>": <int>, ... }`) directly into the signed JWT.
   - For single-eligible-org users, it also sets `app_metadata.organization_id` and `app_metadata.auth_version`. For multi-org users, it strips stale `organization_id`/`auth_version` so `P1-REV-04` enforces explicit organization selection while still immutably binding every eligible organization's `auth_version` inside the JWT.
   - `authMiddleware` extracts claims strictly from the **cryptographically verified JWT payload** (`decoded` on local JWT; `rawPayload` *only after* `supabase.auth.getUser(token)` validates signature/revocation), NEVER from mutable `authData.user.app_metadata` or client-writable `user_metadata`.
   - **Strict Fail-Closed Policy:** Missing `auth_version` → `401 AUTH_VERSION_MISSING`; `null`/string/fractional/negative/zero/non-finite → `401 AUTH_VERSION_INVALID`; mismatched version → `401 AUTH_VERSION_STALE`. Zero silent legacy fail-open bypass exists.
2. **Organization Switch & Refresh Flow:**
   - `authService.resolveUserSession()` and `authService.switchOrganization()` embed `authVersion` and `orgAuthVersions` into issued tokens; `authService.refreshToken()` preserves the verified `tokenOrgId` across refresh and re-mints with live `membership.authVersion`. In production Supabase Auth, `refreshSession()` re-invokes `custom_access_token_hook` to refresh `org_auth_versions` from PostgreSQL.
3. **Outbox Atomic Claiming, Partition Ordering & Durable State (`P3-REV-02`):**
   - `public.rpc_claim_auth_invalidation_outbox()` claims `PENDING`, backoff-ready `FAILED` (`next_retry_at <= now`), and lease-expired `PROCESSING` (`lease_expires_at <= now`) rows using `FOR UPDATE SKIP LOCKED` while excluding later rows in any partition that has an earlier unresolved `FAILED`/`PROCESSING` event.
   - Durable PostgreSQL tables `public.auth_invalidation_watermarks` and `public.auth_invalidation_processed_events` (RLS enabled/forced, `service_role` only) are updated atomically with `delivery_status = 'DELIVERED'` inside `rpc_complete_auth_invalidation_outbox_event()` under a compare-and-set ownership check (`delivery_status = 'PROCESSING' AND claimed_by = p_worker_id`).
   - On failure in a partition, `AuthInvalidationOutboxService` calls `rpc_fail_auth_invalidation_outbox_event()` (capped exponential backoff up to 300s, `DEAD_LETTER` on exhaustion), immediately **halts** that partition, and releases remaining claimed rows in that partition via `rpc_release_auth_invalidation_outbox_claim()` without incrementing `retry_count`. Unrelated partitions continue independently. Non-versioned/payload-less events pass `p_apply_watermark = false` and never fabricate synthetic watermarks.
   - Safe org-scoped dead-letter replay is exposed via `rpc_replay_dead_letter_outbox_event()` and `authInvalidationOutboxService.replayDeadLetterEvent()`.
4. **Worker Lifecycle (`src/server/server.ts`):**
   - `authInvalidationOutboxService.start()` is idempotent, prevents overlapping local ticks via `activePollPromise`, emits structured JSON operational logs, and is started inside `app.listen(...)` (skipped in offline unit tests). `gracefulShutdown()` closes the HTTP server and awaits `authInvalidationOutboxService.stop()`.
5. **Proxy Trust Assumptions (`P3-REV-05`):**
   - `src/server/app.ts` explicitly sets `app.set('trust proxy', 1)` when `ENV.TRUST_PROXY` is enabled and `false` otherwise. `resolveClientIp()` relies strictly on Express `req.ip` (with `req.socket.remoteAddress` fallback) and validates/normalizes IPv4/IPv6 via `node:net` `isIP()`, returning `null` for malformed inputs so raw `X-Forwarded-For` can never spoof audit logs or trigger PostgreSQL `22P02` `INET` errors.

---

## D. Finding-by-Finding Remediation Matrix

| Finding | Original Severity | Remediation | Files / Functions | Tests | Status |
| :--- | :---: | :--- | :--- | :--- | :---: |
| **P3-REV-01** | **HIGH** | Implemented `custom_access_token_hook()` SQL hook, immutable verified-JWT `org_auth_versions`/`auth_version` extraction, strict fail-closed `401 AUTH_VERSION_MISSING`/`INVALID`/`STALE`, and `authService` version binding on switch/refresh. | `20261202000003_*.sql`, `auth.middleware.ts` (`extractOrganizationAuthVersionClaim`, `authMiddleware`), `auth.service.ts` (`resolveUserSession`, `switchOrganization`, `refreshToken`) | `module3-phase-p3-1-remediation.test.ts` (3 tests), `module3-phase-p3-1-postgres-hardening.integration.test.ts` (1 test) | **REMEDIATED** *(hosted hook activation in P5)* |
| **P3-REV-02** | **HIGH** | Implemented `FOR UPDATE SKIP LOCKED` + lease claiming RPC, partition failure halt + claim release, durable PG watermarks & dedup tables, CAS completion, exponential backoff + `DEAD_LETTER` + org-scoped replay, structured logs, and `server.ts` `start()`/`stop()` wiring. | `20261202000003_*.sql`, `auth-invalidation-outbox.service.ts`, `src/server/server.ts` | `module3-phase-p3-1-remediation.test.ts`, `module3-phase-p3-backend-cutover.test.ts`, `module3-phase-p3-1-postgres-hardening.integration.test.ts` | **REMEDIATED** *(multi-session PG 17.12 concurrency in P5)* |
| **P3-REV-03** | **HIGH** | Rejected token-vs-header org conflicts (`403 ORGANIZATION_CONTEXT_CONFLICT`), `x-organization-id` vs `x-tenant-id` alias conflicts (`400 ORGANIZATION_HEADER_CONFLICT`), duplicate header arrays, and malformed org IDs (`400 INVALID_ORGANIZATION_ID`). | `organization-context.service.ts` (`isValidOrganizationIdentifier`, `resolveOrganizationContext`), `auth.middleware.ts` | `module3-phase-p3-1-remediation.test.ts` | **REMEDIATED** |
| **P3-REV-04** | **MEDIUM** | Resolved sole active eligible org even when `profile.tenantId` is stale/null, handled multi-org exempt routes via `selectionPending` (empty tenant context), anchored exact exempt paths to `/api/auth/{me,switch-organization,logout}`, and failed closed (`503`) on membership lookup failure. | `organization-context.service.ts` (`fetchEligibleActiveMembershipsStrict`, `isOrganizationSelectionExemptRoute`, `resolveOrganizationContext`), `auth.middleware.ts` | `module3-phase-p3-1-remediation.test.ts` | **REMEDIATED** |
| **P3-REV-05** | **MEDIUM** | Removed raw `X-Forwarded-For` parsing; `resolveClientIp()` uses Express `req.ip` + `normalizeClientIp()` (`node:net` `isIP()`) supporting IPv4, IPv6, IPv4-mapped IPv6, and returning `null` on invalid inputs. | `organization-member.controller.ts` (`normalizeClientIp`, `resolveClientIp`) | `module3-phase-p3-1-remediation.test.ts` | **REMEDIATED** |
| **P3-REV-06** | **LOW** | Removed silent default `1` for null/invalid DB `auth_version` (fails closed with `401 AUTH_VERSION_INVALID` + diagnostic log); added `CHECK (auth_version >= 1)` constraint in SQL. | `organization-context.service.ts` (`isValidPositiveAuthVersion`, `validateUserOrganizationMembership`), `20261202000003_*.sql` | `module3-phase-p3-1-remediation.test.ts`, `module3-phase-p3-1-postgres-hardening.integration.test.ts` | **REMEDIATED** |
| **P3-REV-07** | **LOW** | Moved sanitized PostgREST `profiles` ILIKE search predicate before `.order().range()` pagination so paginated search and `count: 'exact'` reflect the filtered result set. | `organization-member.service.ts` (`sanitizePostgrestIlikeTerm`, `listOrganizationMembers`) | `module3-phase-p3-1-remediation.test.ts` | **REMEDIATED** |
| **P3-REV-08** | **LOW** | Added comprehensive P3.1 unit/middleware tests (9 tests) and PGlite PostgreSQL integration tests (3 tests); clearly separated local vs external P5 validation gates. | `tests/module3-phase-p3-1-remediation.test.ts`, `tests/integration/module3-phase-p3-1-postgres-hardening.integration.test.ts`, `tests/module3-phase-p3-backend-cutover.test.ts` | All 19 suites (`257/257` tests) | **REMEDIATED** *(external gates in P5)* |

---

## E. File-Level Change Inventory

### Created Files (4 files)
1. `supabase/migrations/20261202000003_module3_phase_p3_1_auth_version_and_outbox_hardening.sql` — Forward-only migration adding `chk_organization_members_auth_version_positive`, `custom_access_token_hook()`, outbox lease/backoff columns, `auth_invalidation_watermarks`, `auth_invalidation_processed_events`, and 5 atomic outbox RPCs.
2. `tests/module3-phase-p3-1-remediation.test.ts` — 9 unit/middleware/service/worker tests covering `P3-REV-01` through `P3-REV-07`.
3. `tests/integration/module3-phase-p3-1-postgres-hardening.integration.test.ts` — 3 PGlite PostgreSQL integration tests verifying the new SQL hook, CHECK constraint, and all 5 atomic outbox RPCs.
4. `PAYPULSE_MODULE_3_PHASE_P3_1_REMEDIATION_HANDOVER.md` — This handover report.

### Modified Files (8 files)
1. `src/server/middleware/auth.middleware.ts` — Added `extractOrganizationAuthVersionClaim()`, immutable verified-JWT claim extraction, fail-closed `AUTH_VERSION_MISSING`/`INVALID`/`STALE`, `selectionPending` handling, and `orgAuthVersions`/`omitAuthVersion` support in `generateTestToken()`.
2. `src/features/organizations/organization-context.service.ts` — Added `isValidOrganizationIdentifier()`, `isValidPositiveAuthVersion()`, `fetchEligibleActiveMembershipsStrict()`, strict conflict rejection (`400`/`403`), narrow exact `isOrganizationSelectionExemptRoute()`, sole-active-org resolution, and fail-closed DB `auth_version` validation.
3. `src/features/auth/auth.service.ts` — Bound `authVersion` and `orgAuthVersions` in `resolveUserSession()` and `switchOrganization()`; preserved `app_metadata.organization_id` in `refreshToken()`.
4. `src/features/organizations/auth-invalidation-outbox.service.ts` — Replaced non-atomic `SELECT`/`UPDATE` with atomic PostgreSQL RPC calls, partition halt + claim release, post-commit cache updates, structured JSON logging, `replayDeadLetterEvent()`, and idempotent `start()`/`stop()` worker lifecycle.
5. `src/server/server.ts` — Wired `authInvalidationOutboxService.start()` on server listen and `await authInvalidationOutboxService.stop()` in `gracefulShutdown()`.
6. `src/features/organization-members/organization-member.controller.ts` — Added `normalizeClientIp()` and hardened `resolveClientIp()` to rely strictly on `req.ip` + `node:net` `isIP()`.
7. `src/features/organization-members/organization-member.service.ts` — Added `sanitizePostgrestIlikeTerm()` and moved search `.or(..., { referencedTable: 'profiles' })` before `.order().range()` in `listOrganizationMembers()`.
8. `tests/module3-phase-p3-backend-cutover.test.ts` & `tests/module3-phase-p1-1-security-hardening.test.ts` — Updated mocked outbox RPC adapter in P3 test and added `auth_version: 1` to 2 pre-P2 mocked `organization_members` rows in P1.1 test so strict `P3-REV-06` validation holds without weakening enforcement.

---

## F. Database Changes

- **Migration:** `supabase/migrations/20261202000003_module3_phase_p3_1_auth_version_and_outbox_hardening.sql` (forward-only; zero edits to prior migrations).
- **Schema & Constraints:**
  - `public.organization_members`: `chk_organization_members_auth_version_positive` (`CHECK (auth_version >= 1)`).
  - `public.auth_invalidation_outbox`: added `claimed_by`, `claimed_at`, `lease_expires_at`, `next_retry_at`; updated `delivery_status` check to include `'PROCESSING'`; added partial indexes `idx_auth_outbox_claimable` and `idx_auth_outbox_partition_active`.
  - `public.auth_invalidation_watermarks` & `public.auth_invalidation_processed_events`: tenant-scoped (`organization_id NOT NULL REFERENCES organizations(id) ON DELETE CASCADE`), RLS enabled & forced, `REVOKE ALL` from `PUBLIC, anon, authenticated`, `service_role` only.
- **Functions (`SECURITY DEFINER`, `OWNER postgres`, `SET search_path = pg_catalog`, `service_role` only + `supabase_auth_admin` on hook):**
  - `public.custom_access_token_hook(JSONB)`
  - `public.rpc_claim_auth_invalidation_outbox(TEXT, INT, INT)`
  - `public.rpc_complete_auth_invalidation_outbox_event(...)`
  - `public.rpc_fail_auth_invalidation_outbox_event(...)`
  - `public.rpc_release_auth_invalidation_outbox_claim(BIGINT, TEXT)`
  - `public.rpc_replay_dead_letter_outbox_event(BIGINT, UUID)`
- **Application Status:**
  - **Local Embedded PostgreSQL (PGlite):** Applied and verified cleanly across all 13 PGlite integration suites.
  - **Hosted Supabase (`mdonkcclybalmvathrez` / `fsnfqnbixitmmjmeogml`):** **NOT APPLIED — NOT ACCESSED.**

---

## G. Test Evidence

| Exact Command | Category | Exit Code | Suites | Passed | Failed | Skipped |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `npx tsc --noEmit` | Static TypeScript Check | `0` | N/A | PASS | `0` | `0` |
| `npx vitest run --maxWorkers 2 --hookTimeout 45000 --testTimeout 45000 tests/module3-phase-p3-1-remediation.test.ts tests/integration/module3-phase-p3-1-postgres-hardening.integration.test.ts tests/module3-phase-p3-backend-cutover.test.ts tests/module3-phase-p1-security-containment.test.ts tests/module3-phase-p1-1-security-hardening.test.ts tests/integration/module3-phase-p2-1-lifecycle-hardening.integration.test.ts tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts tests/integration/database-function-security-hardening.integration.test.ts tests/integration/wp1-catalog-and-audit-rls.integration.test.ts tests/integration/wp2-org-admin-promotion.integration.test.ts tests/integration/wp3-audit-trigger-and-rpc.integration.test.ts tests/integration/unit1-unit2-rbac-postgres.integration.test.ts tests/integration/department-postgres-parity.integration.test.ts tests/integration/org-settings-postgres-parity.integration.test.ts tests/integration/statutory-engine-postgres.integration.test.ts tests/integration/security-phase1-2-provisioning.integration.test.ts tests/integration/security-phase1-postgres.integration.test.ts tests/integration/security-phase1-1-1-postgres.integration.test.ts tests/statutory-calculation-engine.test.ts` | Unit + Mocked Integration (6 suites) + Embedded PostgreSQL / PGlite (13 suites) | `0` | **`19`** | **`257`** | **`0`** | **`0`** |

- **Real Standalone PostgreSQL 17.12 Multi-Session Concurrency:** **NOT EXECUTED** (`psql` and `docker` are not installed in this local environment).
- **Live HTTP Express `supertest` Loopback Suites:** **NOT EXECUTED** (sandbox blocks loopback socket binding).
- **Hosted Supabase Validation:** **NOT EXECUTED** (prohibited in P3.1).

---

## H. Security Evidence

- **Stale Token Replay (Post-Reactivation / RBAC Mutation):** Verified in `module3-phase-p3-1-remediation.test.ts` — pre-deactivation token (`v=2`) is blocked during deactivation (`403`) AND remains rejected (`401 AUTH_VERSION_STALE`) after reactivation (`v=4`), while `ORG_B` (`v=1`) stays unaffected; mutable `getUser().app_metadata` cannot override frozen JWT claims.
- **Missing / Malformed Claim Bypass:** Verified — missing (`401 AUTH_VERSION_MISSING`), `null`, `"2"`, `2.5`, `-1`, `0` (`401 AUTH_VERSION_INVALID`) all fail closed.
- **Cross-Organization Header Override:** Verified — token `ORG_A` + `x-organization-id`/`x-tenant-id: ORG_B` rejected (`403 ORGANIZATION_CONTEXT_CONFLICT`); conflicting alias headers rejected (`400 ORGANIZATION_HEADER_CONFLICT`).
- **Concurrent Event Duplication & Ownership Protection:** Verified in PGlite (`module3-phase-p3-1-postgres-hardening.integration.test.ts`) — `rpc_claim_auth_invalidation_outbox` grants exclusive lease (`worker-B` gets 0 rows while `worker-A` holds lease), `rpc_complete_auth_invalidation_outbox_event` rejects non-owner (`OWNERSHIP_LOST`), and expired leases are safely reclaimed.
- **Event Version Skipping & Watermark Corruption:** Verified — `v=2` failure halts partition, releases `v=3`, blocks `worker-B` from claiming `v=3` during `v=2` backoff, and non-versioned events pass `p_apply_watermark = false` without fabricating watermarks.
- **Untrusted IP Spoofing & Invalid DB Version:** Verified — raw `X-Forwarded-For` ignored, malformed IPs normalized to `null` (no `22P02`), and invalid DB `auth_version` fails closed (`401 AUTH_VERSION_INVALID` + SQL `CHECK (auth_version >= 1)`).

---

## I. Remaining Limitations (External Phase P5 Validation Required)

1. **Hosted Supabase Custom Access Token Hook Activation (External P5 Gate — Required Before Production Cutover):** Migration `20261202000003` creates `public.custom_access_token_hook(JSONB)` locally, but hosted Supabase requires enabling Authentication → Hooks → Custom Access Token Hook (`pg-functions://postgres/public/custom_access_token_hook`) in the staging/production Supabase project.
2. **Standalone PostgreSQL 17.12 Two-Session Concurrency Verification (External P5 Gate):** PGlite validates single-connection SQL logic, leases, and partition guards, but true multi-session `FOR UPDATE SKIP LOCKED` contention must be validated against standalone PostgreSQL 17.12 in P5.
3. **Unsandboxed HTTP `supertest` Loopback & Reverse-Proxy (`TRUST_PROXY`) Topology Validation (External P5 Gate):** Must be executed in an unsandboxed environment matching the deployed proxy chain.

---

## J. Next-Step Recommendation

**Recommended Next Action:** Conduct an **independent P3.1 acceptance review** of this remediation before authorizing Phase P4 (UI) or Phase P5 (Staging/External Validation).

**STOPPED.** Phase P4 and Phase P5 have NOT been started. Zero hosted migrations were applied. Zero Git staging or commits were performed. Waiting for independent P3.1 review and explicit Product Owner authorization.
