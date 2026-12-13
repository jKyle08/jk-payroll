# PAYPULSE — MODULE 3, PHASE P3.1: INDEPENDENT ACCEPTANCE REVIEW

---

## 1. Review Metadata

| Field | Value |
| :--- | :--- |
| **Document Reference** | `PAYPULSE_MODULE_3_PHASE_P3_1_INDEPENDENT_ACCEPTANCE_REVIEW.md` |
| **Project** | PayPulse (JK Payroll) |
| **Module / Phase** | Module 3 — Organization Members, Phase P3.1 (Backend Security Remediation & Reliability Hardening) |
| **Review Type** | Strictly Read-Only, Adversarial, Evidence-Based Independent Acceptance Review |
| **Review Date** | 2026-12-04 |
| **Handover Reviewed** | `PAYPULSE_MODULE_3_PHASE_P3_1_REMEDIATION_HANDOVER.md` |
| **Prior Review Baseline** | P3 Independent Review — **REJECTED** (`P3-REV-01` through `P3-REV-08`) |
| **Final Verdict** | **REJECTED** |

---

## 2. Final Verdict

**VERDICT: `REJECTED`**

Phase P3.1 resolves several prior findings cleanly (`P3-REV-03`, `P3-REV-04`, `P3-REV-05`, `P3-REV-06`) and preserves all Product Owner policies, **but three material HIGH-severity implementation defects remain in `P3-REV-01` and `P3-REV-02`**, alongside a MEDIUM defect in `P3-REV-07` and LOW test-coverage gaps in `P3-REV-08`:

1. **`P3.1-REV-01` (HIGH — `P3-REV-01`):** Production token-issuance split-brain — `authService.switchOrganization()` and `GET /api/auth/me` unconditionally fall back to `generateTestToken()` (minting local HS256 JWTs), which either throws when `JWT_SECRET` is unset or emits tokens rejected with `401` by `authMiddleware` in `NODE_ENV=production`.
2. **`P3.1-REV-02` (HIGH — `P3-REV-02`):** Insufficient stale-worker fencing — `rpc_complete_auth_invalidation_outbox_event`, `rpc_fail_auth_invalidation_outbox_event`, and `rpc_release_auth_invalidation_outbox_claim` check only `delivery_status = 'PROCESSING' AND claimed_by = p_worker_id` with **no unique per-claim lease fencing token** and **no `lease_expires_at > v_now` check**; additionally, listeners execute before durable ownership/deduplication verification.
3. **`P3.1-REV-03` (HIGH — `P3-REV-02`):** Partition ordering bypass in `rpc_claim_auth_invalidation_outbox` — the `NOT EXISTS` guard omits `'DEAD_LETTER'` (allowing later events in the same partition to overtake a dead-lettered event and advance the watermark past it) and allows concurrent `FOR UPDATE SKIP LOCKED` workers to claim `e2` while `e1` is locked as `'PENDING'`; `rpc_complete_auth_invalidation_outbox_event` also does not enforce `p_organization_id = v_row.organization_id`.
4. **`P3.1-REV-04` (MEDIUM — `P3-REV-07`):** Metacharacter-only search input (e.g. `'%%%'`, `'()'`) sanitizes to `''` and silently drops the search filter (returning all members); `_` wildcard is unsanitized; pagination lacks a deterministic `id` tie-breaker.
5. **`P3.1-REV-05` (LOW — `P3-REV-08`):** Test-coverage gaps and masked negative assertions in `module3-phase-p1-1-security-hardening.test.ts` (pre-P3 mock rows fail on `AUTH_VERSION_INVALID` before reaching `is_active !== true`).

Per Section 10 verdict rules, material security and reliability defects cannot be softened into qualifications. Phase P3.1 is **REJECTED** pending a targeted P3.2 remediation phase.

---

## 3. Executive Summary

### What Passed Independent Verification
- **Repository preservation & migration integrity:** Branch `main`, HEAD `54f595be4ce63fb382b3b20de17fdb1ef6d78196`, `0` staged, `47` modified, `0` deleted, `34` untracked (before writing this review report), `50` SQL migrations. All three historical P2/P2.1 migration SHA-256 hashes match the handover verbatim.
- **Local static & test execution reproduced:** `npx tsc --noEmit` exited `0`; the 19-suite Vitest regression passed `19/19` suites (`257/257` tests, `0` failed, `0` skipped).
- **`P3-REV-03` (Organization Context Conflict Rejection):** Verified in `organization-context.service.ts` — token-vs-header conflicts return `403 ORGANIZATION_CONTEXT_CONFLICT`, alias header conflicts return `400 ORGANIZATION_HEADER_CONFLICT`, duplicate header arrays and malformed IDs return `400 INVALID_ORGANIZATION_ID`.
- **`P3-REV-04` (Organization Resolution & Exempt Routes):** Verified — sole active membership resolves even when `profile.tenantId` is stale or null; multi-org protected routes return `409 ORGANIZATION_SELECTION_REQUIRED`; exact exempt paths are anchored to `/api/auth/{me,switch-organization,logout}` with `selectionPending` leaving tenant context empty; membership lookup failure returns `503`.
- **`P3-REV-05` (Client IP & Reverse Proxy Trust):** Verified — `resolveClientIp()` uses Express `req.ip` (with `req.socket.remoteAddress` fallback) and `node:net` `isIP()` normalization; raw `X-Forwarded-For` is ignored; `app.ts` binds `trust proxy` to `1` only when `TRUST_PROXY` is enabled. (Production proxy-chain hop count remains an external P5 validation gate.)
- **`P3-REV-06` (Invalid DB `auth_version`):** Verified — `isValidPositiveAuthVersion()` rejects null/0/negative/fractional/string values; live membership lookup fails closed with `401 AUTH_VERSION_INVALID`; SQL adds `CHECK (auth_version >= 1)`.
- **Product Owner Policies:** All 12 Product Owner policies (owner-is-ORG_ADMIN, zero owner/SuperAdmin lifecycle bypass, explicit Deactivate/Reactivate grants, no physical delete, zero default grants, ADR-012/ADR-013 preservation) remain intact.

### Why P3.1 Is Rejected
- **`P3-REV-01` is only partially remediated:** While `custom_access_token_hook()` and `authMiddleware`'s verified-JWT claim extraction are solid, production organization switching (`POST /api/auth/switch-organization`) and `GET /api/auth/me` still invoke `generateTestToken()`, breaking production token issuance.
- **`P3-REV-02` has critical SQL & fencing flaws:** Relying solely on `claimed_by = p_worker_id` without a per-claim fencing token or `lease_expires_at > v_now` check permits stale-worker mutation; `rpc_claim_auth_invalidation_outbox` fails to block later partition events behind `'DEAD_LETTER'` or concurrently locked `'PENDING'` events.
- **`P3-REV-07` has a broad-query edge case:** Metacharacter-only search strings silently become unfiltered full-organization queries.

---

## 4. Review Scope and Limitations

- **Authorized read-only verification performed:** Direct inspection of source files, SQL migrations, test suites, Git metadata, SHA-256 checksums, TypeScript static check (`npx tsc --noEmit`), and the 19-suite Vitest regression (unit + mocked integration + embedded PGlite).
- **Zero project mutations performed:** No source code, tests, migrations, dependencies, environment variables, or Git state were modified. Only this standalone review report (`PAYPULSE_MODULE_3_PHASE_P3_1_INDEPENDENT_ACCEPTANCE_REVIEW.md`) was created as required by Section 11.
- **Environmental limitations (not executed locally):**
  1. Hosted Supabase Auth Custom Access Token Hook activation and hosted migration execution (prohibited in this review).
  2. Standalone PostgreSQL 17.12 multi-session concurrency testing (`psql`/`docker` unavailable locally; PGlite is single-connection).
  3. Unsandboxed HTTP loopback `supertest` execution and live reverse-proxy topology validation.

---

## 5. Repository Baseline and Preservation Evidence

Independently captured via read-only PowerShell / Git commands prior to report creation:

| Metric | Handover Reported State | Independently Verified State | Match |
| :--- | :---: | :---: | :---: |
| **Branch** | `main` | `main` | YES |
| **HEAD Commit** | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | YES |
| **Staged Files** | `0` | `0` | YES |
| **Modified Tracked Files (` M`)** | `47` | `47` | YES |
| **Deleted Files (` D`)** | `0` | `0` | YES |
| **Untracked Entries (`??`)** | `34` | `34` *(becomes `35` after adding this report)* | YES |
| **SQL Migrations (`supabase/migrations/*.sql`)** | `50` | `50` | YES |

### Migration SHA-256 Verification

| Migration File | Independently Computed SHA-256 | Handover SHA-256 | Status |
| :--- | :--- | :--- | :---: |
| `20261201000001_remediate_module2_1_department_security_and_lifecycle.sql` | `E480D1E5C40972C659E917A66F72B4732EC2F02BF4175F2B6541A70D3B7AE1C6` | `E480D1E5C40972C659E917A66F72B4732EC2F02BF4175F2B6541A70D3B7AE1C6` | **UNCHANGED** |
| `20261202000001_module3_phase_p2_organization_members_foundation.sql` | `3BB0FC426E238964928A32BB9E792A5E9F3FF2ABF89EB4A74314F0022DD9873B` | `3BB0FC426E238964928A32BB9E792A5E9F3FF2ABF89EB4A74314F0022DD9873B` | **UNCHANGED** |
| `20261202000002_module3_phase_p2_1_lifecycle_hardening.sql` | `A1A6960D3623F5C44C1D09EFB0C6216D951F71E13AAE1C79AB147C989E48964E` | `A1A6960D3623F5C44C1D09EFB0C6216D951F71E13AAE1C79AB147C989E48964E` | **UNCHANGED** |
| `20261202000003_module3_phase_p3_1_auth_version_and_outbox_hardening.sql` | `7DD9FE6E3D111B63335371DEA741363EA58CFB0B6A74FF51698F53EDF48AC3F1` | `7DD9FE6E3D111B63335371DEA741363EA58CFB0B6A74FF51698F53EDF48AC3F1` | **VERIFIED** |

---

## 6. P3-REV-01 Review — Immutable Organization-Scoped JWT Auth Version

**Status: FAIL (`P3.1-REV-01` — HIGH)**

### A1. Actual Token Issuance (FAIL)
- **Production login (`authService.login`, `src/features/auth/auth.service.ts:28-54`) and invitation registration (`authService.register`, lines 57-127):** Call `supabaseAnon.auth.signInWithPassword()`, passing `authData.session.access_token` to `resolveUserSession()`. In production, Supabase Auth issues the signed JWT, and when `public.custom_access_token_hook(JSONB)` is activated in hosted Supabase, it injects `app_metadata.org_auth_versions`.
- **Production `POST /api/auth/switch-organization` (`src/features/auth/auth.controller.ts:119-142`, `src/features/auth/auth.service.ts:458-622`):** **DEFECT (`P3.1-REV-01`).** Lines 590-598 unconditionally call `generateTestToken(...)`, which signs a local HS256 JWT with `issuer: ENV.JWT_ISSUER`. In `NODE_ENV=production`:
  - `ENV.ALLOW_LOCAL_JWT` is forced `false` (`src/server/config/env.ts:520-521`).
  - `ENV.JWT_SECRET` is not required in production (`env.ts:526-538`), so `generateTestToken()` throws `'JWT_SECRET must be configured for token generation.'` (`auth.middleware.ts:106-108`) -> HTTP 400 failure.
  - Even if `JWT_SECRET` were configured, `authMiddleware` (`src/server/middleware/auth.middleware.ts:213-216`) explicitly rejects any token with `rawPayload.iss === ENV.JWT_ISSUER` (`401 Unauthorized: Local JWT tokens are not permitted in production`).
- **Production `GET /api/auth/me` (`src/features/auth/auth.controller.ts:65-82`):** **DEFECT (`P3.1-REV-01`).** Passes `accessToken = undefined` to `authService.resolveUserSession(authUser.userId, undefined, ...)`, which falls through to `generateTestToken(...)` at `auth.service.ts:366-374` — throwing in production if `JWT_SECRET` is unset, or returning a prohibited local JWT.
- **Production `POST /api/auth/refresh` (`src/features/auth/auth.service.ts:633-642`):** Calls `supabaseAnon.auth.refreshSession({ refresh_token })` and returns `data.session.access_token` (which re-runs `custom_access_token_hook`). However, `resolveUserSession(data.user.id, data.session.access_token)` does not pass any previously selected `requestedOrganizationId` for multi-org users, and the non-production branch (`lines 648-689`) uses a completely different local-JWT re-minting contract.

### A2. Hook Correctness (`20261202000003:44-122`) (PASS with minor note)
- **Directly inspected SQL:** Signature `public.custom_access_token_hook(event JSONB) RETURNS JSONB`, `STABLE SECURITY DEFINER`, `OWNER TO postgres`, `SET search_path = pg_catalog`.
- **Grants:** `REVOKE ALL FROM PUBLIC, anon, authenticated`; `GRANT EXECUTE TO service_role`; conditional `GRANT USAGE ON SCHEMA public` and `GRANT EXECUTE` to `supabase_auth_admin`.
- **Logic:** Queries `public.organization_members om JOIN public.organizations o` with `om.user_id = v_user_id AND om.is_active = true AND om.auth_version >= 1 AND o.is_active = true AND (o.status IS NULL OR lower(o.status::text) = 'active') AND (o.end_date IS NULL OR o.end_date >= CURRENT_DATE)`.
- Strips `organization_id`, `auth_version`, and `org_auth_versions` from `claims.app_metadata` before setting `org_auth_versions`. Sets singular `organization_id` + `auth_version` ONLY when `v_org_count = 1`. Does not trust `user_metadata`.
- **Minor note:** If `event->>'user_id'` is null or malformed UUID (lines 60-72), the hook returns `event` unmodified rather than stripping stale `app_metadata` claims; in real Supabase GoTrue invocations `user_id` is always the authenticated user's UUID, so this is low risk, though stripping stale org claims on malformed input would be stricter.
- **Reproduced in PGlite:** `module3-phase-p3-1-postgres-hardening.integration.test.ts:77-120` verified single-org overwrite of spoofed claims and multi-org stripping of `organization_id`/`auth_version` while excluding `ORG_INACTIVE`.

### A3. Verified JWT Claim Extraction (`src/server/middleware/auth.middleware.ts:45-92, 200-284, 401-442`) (PASS with minor note)
- **Directly inspected code:**
  - Local path (non-prod only, lines 224-254): `jwt.verify()` runs before `verifiedJwtPayload = decoded`.
  - Supabase path (lines 257-284): `supabase.auth.getUser(token)` validates signature/revocation before `verifiedJwtPayload = rawPayload` (from the exact same `token` string). Never reads mutable `authData.user.app_metadata` or `user_metadata`.
  - `extractOrganizationAuthVersionClaim()` fails closed on missing (`401 AUTH_VERSION_MISSING`), null/string/fractional/negative/zero/non-finite (`401 AUTH_VERSION_INVALID`), and mismatched/stale (`401 AUTH_VERSION_STALE` via `authInvalidationOutboxService.isVersionStale()`).
  - No silent legacy fail-open branch exists.
- **Minor note:** If `org_auth_versions` is absent (e.g., pre-hook token) and singular `auth_version` is present without an explicit `organization_id` claim, lines 77-91 accept singular `auth_version` without verifying org binding. Once `custom_access_token_hook` is active, `org_auth_versions` is always emitted (even `{}`), closing this path in production.

### A4. Organization Switching & Refresh (FAIL)
- Fails due to `P3.1-REV-01`: `switchOrganization()` issues a local test JWT instead of a coherent production session/selection contract (e.g., keeping the Supabase JWT with `org_auth_versions` and returning verified org context without calling `generateTestToken()` in production).

---

## 7. P3-REV-02 Review — Atomic Outbox Processing and Durable Reliability

**Status: FAIL (`P3.1-REV-02` — HIGH, `P3.1-REV-03` — HIGH)**

### B1. Inspection of All Five RPCs (`20261202000003:201-585`)
All five RPCs are `SECURITY DEFINER`, `OWNER TO postgres`, `SET search_path = pg_catalog`, with `REVOKE ALL FROM PUBLIC, anon, authenticated` and `GRANT EXECUTE TO service_role`.

| RPC | Parameter Validation | Locking / Atomicity | Identified Defects |
| :--- | :--- | :--- | :--- |
| `rpc_claim_auth_invalidation_outbox` (lines 201-293) | Validates `p_worker_id` non-blank (`22023`); clamps `p_batch_size` `[1..500]` and `p_lease_seconds` `[5..600]`. | `FOR UPDATE SKIP LOCKED` in CTE + `UPDATE ... RETURNING`. | **HIGH (`P3.1-REV-03`):** `NOT EXISTS` omits `DEAD_LETTER` and allows concurrent `SKIP LOCKED` workers to overtake locked `PENDING` rows in same partition. **HIGH (`P3.1-REV-02`):** No per-claim fencing token generated. |
| `rpc_complete_auth_invalidation_outbox_event` (lines 302-428) | Validates `p_event_id`, `p_worker_id`, `p_dedup_key` (`22023`). | `SELECT ... FOR UPDATE` on outbox row + watermark row; atomic dedup/watermark/delivery update. | **HIGH (`P3.1-REV-02`):** CAS checks only `delivery_status = 'PROCESSING' AND claimed_by = p_worker_id`; no fencing token, no `lease_expires_at > v_now`. **MEDIUM:** Does not assert `p_organization_id = v_row.organization_id`. |
| `rpc_fail_auth_invalidation_outbox_event` (lines 433-506) | Does not validate `p_worker_id` non-blank (returns `OWNERSHIP_LOST`). | `SELECT ... FOR UPDATE` + atomic status/retry/backoff update. | **HIGH (`P3.1-REV-02`):** No fencing token, no `lease_expires_at > v_now`. |
| `rpc_release_auth_invalidation_outbox_claim` (lines 511-539) | Does not validate `p_worker_id` non-blank (returns `false`). | Single `UPDATE ... WHERE id = p_event_id AND delivery_status = 'PROCESSING' AND claimed_by = p_worker_id`. | **HIGH (`P3.1-REV-02`):** No fencing token, no `lease_expires_at > v_now`. |
| `rpc_replay_dead_letter_outbox_event` (lines 544-584) | Validates `p_event_id` and `p_organization_id` (`22023`). | Single org-scoped `UPDATE` where `delivery_status = 'DEAD_LETTER'`. | Safe org scoping, but because `DEAD_LETTER` didn't block later events (`P3.1-REV-03`), replayed events can arrive after watermarks already advanced. |

### B2 & B4. Atomic Claiming & Partition Ordering (FAIL — `P3.1-REV-03`)
- **Static SQL proof (`20261202000003:247-257`):**
  ```sql
  AND NOT EXISTS (
      SELECT 1
        FROM public.auth_invalidation_outbox prev
       WHERE prev.organization_id = o.organization_id
         AND prev.aggregate_id = o.aggregate_id
         AND prev.id < o.id
         AND (
             (prev.delivery_status = 'FAILED' AND prev.next_retry_at IS NOT NULL AND prev.next_retry_at > v_now)
             OR (prev.delivery_status = 'PROCESSING' AND prev.lease_expires_at IS NOT NULL AND prev.lease_expires_at > v_now)
         )
  )
  ```
  1. **Dead-letter overtake:** If `e1` (`id=1`, `v=2`) transitions to `DEAD_LETTER`, `NOT EXISTS` returns `TRUE` for `e2` (`id=2`, `v=3`). The next poll claims and delivers `e2`, advancing `auth_invalidation_watermarks` to `v=3` and skipping `e1`.
  2. **Concurrent `SKIP LOCKED` overtake:** If `e1` (`id=1`, `PENDING`) and `e2` (`id=2`, `PENDING`) are in the same partition, Worker A locks `e1` (`FOR UPDATE SKIP LOCKED`). Before Worker A commits, Worker B runs the claim query: `SKIP LOCKED` skips `e1`, evaluates `e2`, and in Worker B's MVCC snapshot `e1` is still `'PENDING'` (not `'PROCESSING'`), so `NOT EXISTS` returns `TRUE` and Worker B claims `e2` concurrently!
  3. **Ordering key mismatch:** SQL orders by `(created_at ASC, id ASC)` and guards by `prev.id < o.id`, while `AuthInvalidationOutboxService` (`auth-invalidation-outbox.service.ts:410-417`) sorts buckets by `(auth_version ASC NULLS LAST, id ASC)`.

### B3. Lease Ownership & Stale-Worker Protection (FAIL — `P3.1-REV-02`)
- **Challenging `claimed_by` alone:** `claimed_by` is **NOT sufficient** for stale-worker fencing:
  1. **Expired lease before reclaim:** Worker A claims `E` (`lease_expires_at = T+60s`), pauses 120s. Before Worker B reclaims `E`, Worker A calls `rpc_complete`, `rpc_fail`, or `rpc_release` — all three SUCCEED because `lease_expires_at > v_now` is never checked.
  2. **Same `workerId` reuse / duplicate worker configuration:** Worker A-1 (`workerId = 'w1'`) claims `E`, stalls past expiry; Worker A-2 (restarted or identically configured with `workerId = 'w1'`) reclaims `E`; Worker A-1 wakes up and calls `rpc_complete(E, 'w1', ...)` — CAS `claimed_by = 'w1'` PASSES and Worker A-1 corrupts/completes Worker A-2's active lease.
  3. **Pre-commit listener side effects (`auth-invalidation-outbox.service.ts:485-489`):** Listeners execute *before* `rpc_complete_auth_invalidation_outbox_event` verifies ownership or durable deduplication, allowing duplicate listener execution when a lease expires mid-processing.

### B5 & B6. Durable Idempotency, Watermarks, Retry, Dead-Letter & Replay
- `auth_invalidation_watermarks` and `auth_invalidation_processed_events` (`20261202000003:163-196`) have proper `organization_id NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE`, primary keys, forced RLS, and `service_role`-only grants.
- Exponential backoff (`LEAST(300, base * 2^(retry-1))`) uses DB `clock_timestamp()` consistently.
- Non-versioned events pass `p_apply_watermark = false` (`auth-invalidation-outbox.service.ts:498`) and do not fabricate watermarks.
- However, `rpc_complete_auth_invalidation_outbox_event` fails to assert `p_organization_id = v_row.organization_id`, and `DEAD_LETTER` replay interacts unsafely with `P3.1-REV-03` (watermarks may already have overtaken the dead-lettered event).

### B7. Production Worker Lifecycle (`src/server/server.ts`, `auth-invalidation-outbox.service.ts:261-328`) (PASS)
- `server.ts:18-31` starts `authInvalidationOutboxService.start()` inside `app.listen()` when `!isOfflineUnitTestMode()`.
- `start()` is idempotent (`if (this.running) return`), prevents overlapping local ticks via `activePollPromise`, catches poll errors without terminating the interval, and `unref()`s the timer.
- `gracefulShutdown()` (`server.ts:36-57`) closes the HTTP server first and then awaits `authInvalidationOutboxService.stop()`, which clears the interval and awaits any in-flight `activePollPromise` under a 10s force-exit timeout.

---

## 8. P3-REV-03 Review — Organization Context Conflict Rejection

**Status: PASS**

Directly inspected `src/features/organizations/organization-context.service.ts:40-48, 604-667` and `src/server/middleware/auth.middleware.ts:240-284, 356-366`:
- Duplicate header arrays (`Array.isArray(rawOrgHeader) || Array.isArray(rawTenantHeader)`) -> `400 INVALID_ORGANIZATION_ID` (lines 612-619).
- Conflicting aliases (`x-organization-id !== x-tenant-id`) -> `400 ORGANIZATION_HEADER_CONFLICT` (lines 625-632).
- Malformed org IDs (non-UUID in live mode; comma-separated values, SQLi strings, whitespace-padded values) -> `400 INVALID_ORGANIZATION_ID` (lines 637-644, 650-657).
- Explicit token org vs request header mismatch -> `403 ORGANIZATION_CONTEXT_CONFLICT` (lines 660-667).
- Conflict checks execute in `resolveOrganizationContext()` before fetching business data or calling `next()`.
- Downstream controllers (`organization-member.controller.ts`) read `req.organization?.id || req.user?.organizationId`, never raw headers.
- Reproduced in `tests/module3-phase-p3-1-remediation.test.ts:432-532`.

---

## 9. P3-REV-04 Review — Organization Resolution and Exempt Routes

**Status: PASS** *(with minor non-blocking note)*

Directly inspected `src/features/organizations/organization-context.service.ts:447-589, 674-732` and `src/server/middleware/auth.middleware.ts:370-388`:
- Zero eligible memberships: returns `403 ORGANIZATION_ACCESS_DENIED` (or preserves `INACTIVE_ORGANIZATION` / `INACTIVE_OR_EXPIRED_ORGANIZATION` if historical org is inactive/expired).
- Sole eligible membership: resolves to `eligibleMemberships[0].organization.id` even when `profile.tenantId` is stale or empty/null (line 715).
- Multiple eligible memberships on protected routes: returns `409 ORGANIZATION_SELECTION_REQUIRED` (lines 704-711).
- Multiple eligible memberships on exempt routes: returns `{ valid: true, selectionPending: true }`, and `authMiddleware` sets `req.user.organizationId = ''`, `req.organization = undefined`, `req.effectivePermissions = []` (lines 370-388).
- Exact exempt route matching (`lines 551-589`): anchored to `/api/auth/me`, `/api/auth/switch-organization`, `/api/auth/logout` (strips query/hash and trailing slash). Rejects `/api/auth/me-settings`, `/api/users/me`, `/me`.
- Membership lookup failure (`!lookup.ok`): fails closed with `503 ORGANIZATION_MEMBERSHIP_LOOKUP_FAILED` (lines 677-684).
- **Minor non-blocking note:** Inside `fetchEligibleActiveMembershipsStrict()` (line 504), if `fetchOrganizationById()` fails due to a transient DB error/timeout, it returns `undefined` and is skipped (`continue`), turning an `organizations`-table outage into `403 ORGANIZATION_ACCESS_DENIED` rather than `503` (still fail-closed).

---

## 10. P3-REV-05 Review — Client IP and Reverse Proxy Trust

**Status: PASS (Local)** *(External P5 Proxy Topology Gate Required)*

Directly inspected `src/features/organization-members/organization-member.controller.ts:24-65`, `src/server/app.ts:18-22`, `src/server/config/env.ts:423`, and `src/features/audit-logs/audit-logs.service.ts:330-343`:
- `resolveClientIp()` strictly uses Express `req.ip` (fallback `req.socket?.remoteAddress`) and passes it through `normalizeClientIp()`. Raw `X-Forwarded-For` is never read.
- `normalizeClientIp()` strips IPv6 brackets `[::1]`, strips zone IDs `%eth0`, normalizes IPv4-mapped IPv6 `::ffff:192.0.2.10` -> `192.0.2.10`, and validates via `node:net` `isIP()`. Malformed values and comma-separated lists return `null`, preventing PostgreSQL `22P02` `INET` errors.
- `app.ts:18-22` sets `app.set('trust proxy', 1)` only when `TRUST_PROXY` is enabled, else `false`.
- **External P5 Gate:** `trust proxy = 1` is only safe if production deploys exactly one trusted reverse proxy in front of Express. If deployed behind 0 proxies (with `TRUST_PROXY=true`) or 2+ proxies, client IPs could be spoofed or misattributed.
- **Minor note:** `audit-logs.service.ts:330-343` (`extractTrustedIp`) does not apply `isIP()` validation to `req.ip`, though it also avoids reading raw `X-Forwarded-For`.

---

## 11. P3-REV-06 Review — Invalid Database Auth Version

**Status: PASS**

Directly inspected `src/features/organizations/organization-context.service.ts:50-52, 244-255, 285-296` and `20261202000003:25-30`:
- `isValidPositiveAuthVersion()` checks `typeof value === 'number' && Number.isInteger(value) && Number.isSafeInteger(value) && value >= 1`.
- In live mode (`validateUserOrganizationMembership`, lines 285-296), any null, 0, negative, fractional, or string DB `auth_version` logs an error and fails closed with `AUTH_VERSION_INVALID` -> HTTP `401`.
- SQL migration adds `chk_organization_members_auth_version_positive CHECK (auth_version >= 1)` on `public.organization_members` (which already has `INT NOT NULL DEFAULT 1` from `20261126000001:63`).
- Reproduced in both `module3-phase-p3-1-remediation.test.ts:609-626` and `module3-phase-p3-1-postgres-hardening.integration.test.ts:122-134` (`SQLSTATE 23514`).

---

## 12. P3-REV-07 Review — Search Before Pagination

**Status: FAIL (`P3.1-REV-04` — MEDIUM)**

Directly inspected `src/features/organization-members/organization-member.service.ts:106-113, 183-271`:
- **What works:** Uses `profiles!inner(id, full_name, email, is_active)` with `{ count: 'exact' }`, scoped by `.eq('organization_id', organizationId)`, and calls `.or('full_name.ilike.%...%,email.ilike.%...%', { referencedTable: 'profiles' })` before `.order().range()`. Verified `@supabase/postgrest-js` `v2.118.0` is installed, which supports `{ referencedTable: 'profiles' }`.
- **Defects (`P3.1-REV-04`):**
  1. **Metacharacter-only search becomes unfiltered broad query:** `sanitizePostgrestIlikeTerm('%%%')` or `sanitizePostgrestIlikeTerm('()')` returns `''`. At line 222, `if (safeSearch)` is `false`, so the `.or(...)` predicate is omitted completely and **all** organization members are returned instead of zero matches or a `400` validation error.
  2. **Unsanitized SQL `_` wildcard:** `sanitizePostgrestIlikeTerm` strips `[%,()*\\'"]` but leaves `_` unescaped, so `search: '___'` acts as a SQL `ILIKE` wildcard matching any 3-character string.
  3. **Non-deterministic pagination ordering:** Line 230 orders only by `.order('created_at', { ascending: true })` without a secondary `.order('id', { ascending: true })` tie-breaker.

---

## 13. P3-REV-08 Review — Tests and Regression Evidence

**Status: FAIL (`P3.1-REV-05` — LOW; plus missed HIGH/MEDIUM defects above)**

| Test File | What It Exercises | Execution Mode | What It Does NOT Prove |
| :--- | :--- | :--- | :--- |
| `tests/module3-phase-p3-1-remediation.test.ts` (9 tests) | `authMiddleware` claim validation, `org_auth_versions` map, mocked Supabase `getUser()`, `switchOrganization`/`refreshToken` (local JWT), header conflicts, exempt routes, invalid DB version, mocked outbox partition halt, `normalizeClientIp`/`resolveClientIp`, mocked `listOrganizationMembers` call order. | Offline in-memory `db` + mocked Supabase client (Vitest) | Does NOT test `switchOrganization()` or `GET /api/auth/me` in `NODE_ENV=production`; does NOT test Supabase `refreshSession()`; does NOT test `503` on membership lookup DB error; does NOT test metacharacter-only search (`'%%%'`); mocks `listOrganizationMembers` query builder rather than executing PostgREST. |
| `tests/integration/module3-phase-p3-1-postgres-hardening.integration.test.ts` (3 tests) | `custom_access_token_hook` SQL, `chk_organization_members_auth_version_positive`, and all 5 outbox RPCs sequentially. | Embedded PostgreSQL (`PGlite`, single-connection) | Single-connection only (no multi-session `SKIP LOCKED` contention); does NOT test later event overtaking a `DEAD_LETTER` event; does NOT test completion/failure/release after `lease_expires_at` expiry; does NOT test same `worker_id` reuse fencing. |
| `tests/module3-phase-p3-backend-cutover.test.ts` (6 tests) | PO-DEC-08 static CI guard, Zod strict schemas, lifecycle permission guard, mocked lifecycle controller, mocked outbox ordering/retry/dead-letter, `authMiddleware` stale version & `409`. | Offline in-memory `db` + mocked Supabase client | Outbox RPCs are mocked in-process; does not validate real SQL behavior. |
| `tests/module3-phase-p1-1-security-hardening.test.ts` (10 tests) | P1.1 regressions (`is_active === true`, live PG permission resolution, `resolveActiveOrganizationAdminStatus`). | Offline + mocked live mode | **Bug (`P3.1-REV-05`):** Lines 222-250 omit `auth_version: 1` on the negative `is_active` mock rows (`false`, `null`, `undefined`), causing `validateUserOrganizationMembership` to reject them on `AUTH_VERSION_INVALID` (visible in Vitest stderr) *before* reaching line 312 `member.isActive !== true`. |

---

## 14. Product Owner Policy Regression Review

Directly inspected `organization-member.routes.ts`, `organization-member.controller.ts`, `organization-member.service.ts`, `organization-member.schema.ts`, `rbac.guard.ts`, `20261202000001`, `20261202000002`, and `20261202000003`:

| # | Product Owner Policy | Status | Evidence |
| :--- | :--- | :---: | :--- |
| 1 | Organization Owner is always an `ORG_ADMIN` | **PRESERVED** | `organization-context.service.ts:362-364`; P2/P2.1 migrations unchanged. |
| 2 | Owner status does not create a permission bypass | **PRESERVED** | `requireExplicitOrganizationLifecyclePermission` (`organization-member.routes.ts:24-68`) checks `permissionSet.has(requiredKey)` with zero owner bypass. |
| 3 | No separate owner permission bypass introduced | **PRESERVED** | Directly inspected all P3.1 modified files. |
| 4 | `ORG_ADMIN` status alone does not grant lifecycle permissions | **PRESERVED** | `organization-member.routes.ts:55-64` and P2 RPCs unchanged. |
| 5 | Deactivate/reactivate require explicit assignment | **PRESERVED** | Exact `OrganizationMember.Deactivate` / `OrganizationMember.Reactivate` checks; verified in `module3-phase-p3-backend-cutover.test.ts:112-214`. |
| 6 | Platform SuperAdmin cannot perform org-member lifecycle actions as org actor | **PRESERVED** | `organization-member.routes.ts:46-53` explicitly rejects `isSuperAdmin(req.user)` with `403`. |
| 7 | Physical organization-member deletion remains prohibited | **PRESERVED** | No `.delete()` route in `organization-member.routes.ts`; P2 triggers/revocations unchanged. |
| 8 | No automatic or default permission grants introduced | **PRESERVED** | `20261202000003` contains zero inserts into permission/entitlement tables. |
| 9 | Department and role boundaries remain enforced | **PRESERVED** | `authMiddleware` still derives `departmentId` solely from `organization_members.department_id` (`auth.middleware.ts:458`); P1.1 tests pass. |
| 10 | Existing P2/P2.1 lifecycle authorization protections remain intact | **PRESERVED** | P2 (`8/8`) and P2.1 (`7/7`) PGlite integration tests pass; migration hashes unchanged. |
| 11 | No changes to ADR-012 or ADR-013 policy | **PRESERVED** | Department parity (`5/5`) and RBAC (`14/14`) PGlite tests pass. |
| 12 | No unrelated RBAC policy changes introduced | **PRESERVED** | P3.1 diff is confined to auth version, org context, outbox, IP normalization, and member search. |

---

## 15. Database Migration Security Review (`20261202000003`)

- **Transaction & forward-only safety:** Wrapped in `BEGIN; ... COMMIT;`, uses `ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, idempotent constraint replacement. Existing `organization_members` rows already have `auth_version INT NOT NULL DEFAULT 1` (from `20261126000001:63`), and existing `auth_invalidation_outbox` rows default `claimed_by/claimed_at/lease_expires_at/next_retry_at` to `NULL` (compatible with claim query).
- **RLS & Table Privileges:** `auth_invalidation_watermarks` and `auth_invalidation_processed_events` have `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`, `REVOKE ALL FROM PUBLIC, anon, authenticated`, and minimal `GRANT` to `service_role`.
- **Function Security:** All 6 functions (`custom_access_token_hook` + 5 outbox RPCs) are `OWNER TO postgres`, `SECURITY DEFINER`, `SET search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE TO service_role` (plus `supabase_auth_admin` on `custom_access_token_hook` only). Zero unintended privileges exposed to `PUBLIC`, `anon`, or `authenticated`.
- **Material SQL Defects Identified:**
  1. `rpc_claim_auth_invalidation_outbox` (`lines 247-257`): `DEAD_LETTER` and concurrent `SKIP LOCKED` `PENDING` partition overtake (`P3.1-REV-03`).
  2. `rpc_complete_*`, `rpc_fail_*`, `rpc_release_*`: Missing lease fencing token and missing `lease_expires_at > v_now` guard (`P3.1-REV-02`).
  3. `rpc_complete_auth_invalidation_outbox_event` (`lines 359-364`): Does not validate `p_organization_id = v_row.organization_id` before upserting `auth_invalidation_watermarks`.

---

## 16. Adversarial Scenario Results (`ADV-01` through `ADV-24`)

| ID | Scenario | Result | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| **ADV-01** | Old token after deactivation | **Reproduced PASS** | `module3-phase-p3-1-remediation.test.ts:318-334` (`403` when `isActive=false`). |
| **ADV-02** | Old token after reactivation | **Reproduced PASS** | `module3-phase-p3-1-remediation.test.ts:336-352` (`401 AUTH_VERSION_STALE` when `v=2` vs live `v=4`). |
| **ADV-03** | Old token after role/dept auth mutation | **Static PASS** | `authMiddleware:428-441` rejects any `tokenVersion !== membership.authVersion` (`401 AUTH_VERSION_STALE`), provided DB mutation bumps `auth_version` (P2/Unit 2). |
| **ADV-04** | Mutable `app_metadata` conflicts with signed JWT claims | **Reproduced PASS** | `module3-phase-p3-1-remediation.test.ts:369-409` (frozen JWT `v=2` rejected despite `getUser().app_metadata` returning `v=4`). |
| **ADV-05** | Missing or malformed auth-version claim | **Reproduced PASS** | `module3-phase-p3-1-remediation.test.ts:233-294` (missing -> `AUTH_VERSION_MISSING`; null/string/2.5/-1/0 -> `AUTH_VERSION_INVALID`). |
| **ADV-06** | ORG_A token with ORG_B organization header | **Reproduced PASS** | `module3-phase-p3-1-remediation.test.ts:435-463` (`403 ORGANIZATION_CONTEXT_CONFLICT`). |
| **ADV-07** | Conflicting organization header aliases | **Reproduced PASS** | `module3-phase-p3-1-remediation.test.ts:465-482` (`400 ORGANIZATION_HEADER_CONFLICT`). |
| **ADV-08** | Single membership with stale/null profile tenant | **Reproduced PASS** | `module3-phase-p3-1-remediation.test.ts:537-562` (resolves sole active org). |
| **ADV-09** | Multi-org user accessing protected route without selection | **Reproduced PASS** | `module3-phase-p3-backend-cutover.test.ts:469-485` (`409 ORGANIZATION_SELECTION_REQUIRED`). |
| **ADV-10** | Membership lookup database failure | **Static PASS** | `organization-context.service.ts:480-486, 676-684` (`503 ORGANIZATION_MEMBERSHIP_LOOKUP_FAILED` on `organization_members` error; `403` fail-closed on `organizations` error). Not directly covered by unit test. |
| **ADV-11** | Worker A lease expires and Worker B reclaims event | **Reproduced PASS** | `module3-phase-p3-1-postgres-hardening.integration.test.ts:221-230` (PGlite single-session). |
| **ADV-12** | Stale Worker A attempts completion after Worker B reclaims (or after lease expiry) | **Static FAIL** | **Defect `P3.1-REV-02`:** If Worker B has a different ID and holds the active lease, `claimed_by IS DISTINCT FROM p_worker_id` rejects Worker A; **however**, if Worker A resumes after lease expiry *before* reclaim, or after Worker B fails/releases, or if Worker A executes listeners prior to RPC (`auth-invalidation-outbox.service.ts:485-489`), Worker A mutates/completes with an expired lease (`rpc_complete`/`rpc_fail`/`rpc_release` never check `lease_expires_at > v_now` or a lease fencing token). |
| **ADV-13** | Same worker ID reused across concurrent instances | **Static FAIL** | **Defect `P3.1-REV-02`:** `20261202000003:341, 463, 530` check only `claimed_by = p_worker_id` with no unique per-claim lease token. Two instances sharing `workerId` can complete/fail/release each other's active leases. |
| **ADV-14** | Earlier event fails while later event exists | **Reproduced PASS (FAILED backoff) / Static FAIL (concurrent PENDING)** | `FAILED` with future `next_retry_at` blocks later event in PGlite (`module3-phase-p3-1-postgres-hardening.integration.test.ts:165-181`). **However**, under concurrent multi-session `FOR UPDATE SKIP LOCKED` on `PENDING` rows, Worker B skips locked `e1` and claims `e2` (`P3.1-REV-03`). |
| **ADV-15** | Retry exhaustion and dead-letter transition | **Reproduced PASS (transition) / Static FAIL (partition blocking)** | Transition to `DEAD_LETTER` passes in PGlite (`lines 232-237`), **but** once `e1` is `DEAD_LETTER`, `rpc_claim_auth_invalidation_outbox:247-257` no longer blocks `e2` in the same partition (`P3.1-REV-03`). |
| **ADV-16** | Dead-letter replay and partition ordering | **Static FAIL** | **Defect `P3.1-REV-03`:** Because `DEAD_LETTER` does not block `e2`, `e2` (`v=3`) can advance the watermark before `e1` (`v=2`) is replayed, causing replayed `e1` to be silently skipped as stale. |
| **ADV-17** | Duplicate event completion | **Static PASS** | `rpc_complete_auth_invalidation_outbox_event:341` returns `OWNERSHIP_LOST` once `delivery_status = 'DELIVERED'`; `auth_invalidation_processed_events` (`ON CONFLICT DO NOTHING`) deduplicates distinct rows with the same `dedup_key`. |
| **ADV-18** | Worker restart with an expired lease | **Reproduced PASS (different workerId) / Static FAIL (reused workerId)** | Reclaim works in PGlite (`lines 224-230`), but lacks fencing token if `workerId` is reused across restart (`P3.1-REV-02`). |
| **ADV-19** | Raw `X-Forwarded-For` spoofing attempt | **Reproduced PASS** | `module3-phase-p3-1-remediation.test.ts:777-782`; `organization-member.controller.ts:61-65` ignores raw `X-Forwarded-For`. (Live proxy chain validation is external P5 gate.) |
| **ADV-20** | Malformed IP reaching audit persistence | **Reproduced PASS** | `module3-phase-p3-1-remediation.test.ts:766-789` (`normalizeClientIp` returns `null`). |
| **ADV-21** | Invalid database `auth_version` | **Reproduced PASS** | `module3-phase-p3-1-remediation.test.ts:609-626` (`401 AUTH_VERSION_INVALID`) and PGlite `CHECK (auth_version >= 1)` (`SQLSTATE 23514`). |
| **ADV-22** | Search filtering and count correctness before pagination | **Static FAIL** | **Defect `P3.1-REV-04`:** Standard search applies `.or(..., { referencedTable: 'profiles' })` before `.range()`, **but** metacharacter-only search (`'%%%'`, `'()'`) sanitizes to `''` and silently drops the filter (returning all members); `_` is unsanitized; `.order('created_at')` lacks an `id` tie-breaker. |
| **ADV-23** | Cross-organization member search isolation | **Static PASS** | `organization-member.service.ts:209` unconditionally applies `.eq('organization_id', organizationId)` before `.or(..., { referencedTable: 'profiles' })`. |
| **ADV-24** | Production worker startup and graceful shutdown | **Static PASS** | Directly inspected `src/server/server.ts:13-60` and `auth-invalidation-outbox.service.ts:261-328`; idempotent `start()`, non-overlapping ticks, graceful `server.close()` -> `await stop()`. (Live process signal test not executed in sandbox.) |

---

## 17. Test Execution Evidence

Independently executed in the local workspace without modifying any files:

| Exact Command | Exit Code | Suites | Passed | Failed | Skipped | Duration |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `npx tsc --noEmit` | `0` | N/A | PASS | `0` | `0` | ~15s |
| `npx vitest run --maxWorkers 2 --hookTimeout 45000 --testTimeout 45000 tests/module3-phase-p3-1-remediation.test.ts tests/integration/module3-phase-p3-1-postgres-hardening.integration.test.ts tests/module3-phase-p3-backend-cutover.test.ts tests/module3-phase-p1-security-containment.test.ts tests/module3-phase-p1-1-security-hardening.test.ts tests/integration/module3-phase-p2-1-lifecycle-hardening.integration.test.ts tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts tests/integration/database-function-security-hardening.integration.test.ts tests/integration/wp1-catalog-and-audit-rls.integration.test.ts tests/integration/wp2-org-admin-promotion.integration.test.ts tests/integration/wp3-audit-trigger-and-rpc.integration.test.ts tests/integration/unit1-unit2-rbac-postgres.integration.test.ts tests/integration/department-postgres-parity.integration.test.ts tests/integration/org-settings-postgres-parity.integration.test.ts tests/integration/statutory-engine-postgres.integration.test.ts tests/integration/security-phase1-2-provisioning.integration.test.ts tests/integration/security-phase1-postgres.integration.test.ts tests/integration/security-phase1-1-1-postgres.integration.test.ts tests/statutory-calculation-engine.test.ts` | `0` | `19/19` | `257` | `0` | `0` | `72.49s` |

---

## 18. Confirmed Defects

### `P3.1-REV-01` — Production Token Issuance Split-Brain in `switchOrganization()` and `GET /api/auth/me`
- **Severity:** **HIGH**
- **Location:** `src/features/auth/auth.service.ts:366-374, 590-598`; `src/features/auth/auth.controller.ts:73-77, 136-137`; `src/server/middleware/auth.middleware.ts:106-108, 213-216`
- **Actual Behavior:** `switchOrganization()` unconditionally mints a local HS256 JWT via `generateTestToken()`. `GET /api/auth/me` calls `resolveUserSession(userId, undefined, orgId)`, which also falls back to `generateTestToken()`. In `NODE_ENV=production`, `generateTestToken()` either throws (when `JWT_SECRET` is unset) or issues a local JWT with `iss = ENV.JWT_ISSUER` that `authMiddleware` rejects with `401`.
- **Expected Behavior:** Production authentication has one coherent Supabase Auth token contract. Neither `switchOrganization()` nor `GET /api/auth/me` may call `generateTestToken()` in production; multi-org switching in production must either preserve the verified Supabase JWT (whose `app_metadata.org_auth_versions` already binds every eligible organization) alongside explicit `x-organization-id` header selection, or refresh via Supabase Auth without minting local HS256 test tokens.
- **Impact:** Production multi-org switching and `/api/auth/me` fail with HTTP 400 or emit immediately-rejected tokens.
- **Static Proof:** Trace `NODE_ENV=production` -> `authController.switchOrganization()` -> `authService.switchOrganization():590` -> `generateTestToken()` -> `jwt.sign({ ..., iss: ENV.JWT_ISSUER })` -> next request hits `authMiddleware:213` (`if (ENV.NODE_ENV === 'production' && rawPayload.iss === ENV.JWT_ISSUER) return 401`).
- **Why Existing Tests Missed It:** `module3-phase-p3-1-remediation.test.ts:412-427` runs in `NODE_ENV=test` with `ALLOW_LOCAL_JWT=true` and never passes the switched token through `authMiddleware` in `NODE_ENV=production`.
- **Required Remediation Direction:** Guard `generateTestToken()` strictly to non-production `ALLOW_LOCAL_JWT` mode; pass the caller's verified Bearer token (or omit token regeneration) in `GET /api/auth/me` and `switchOrganization()` in production, and add production-mode unit tests.

### `P3.1-REV-02` — Insufficient Stale-Worker Fencing & Pre-Commit Listener Execution in Outbox RPCs
- **Severity:** **HIGH**
- **Location:** `supabase/migrations/20261202000003_module3_phase_p3_1_auth_version_and_outbox_hardening.sql:201-293, 340-347, 463-469, 523-530`; `src/features/organizations/auth-invalidation-outbox.service.ts:485-520`
- **Actual Behavior:** Ownership CAS checks only `delivery_status = 'PROCESSING' AND claimed_by = p_worker_id`. There is no unique per-claim lease token/generation (`lease_token UUID` or `claim_generation BIGINT`), and none of `rpc_complete`, `rpc_fail`, or `rpc_release` verifies `lease_expires_at > v_now`. In addition, `processSingleRow()` invokes all listeners before durable ownership/deduplication verification.
- **Expected Behavior:** Each claim must mint a unique monotonic/UUID fencing token (`lease_token`) returned by `rpc_claim_*` and required by `rpc_complete_*`, `rpc_fail_*`, and `rpc_release_*`, combined with `lease_expires_at > v_now`. Listener side effects should be idempotent or gated behind durable completion/deduplication.
- **Impact:** Expired workers can complete/fail/release rows after lease expiry; two instances or restarted workers sharing a `workerId` can corrupt each other's active leases; listeners can fire twice on lease expiry.
- **Static Proof:** Worker A-1 (`workerId='w1'`) claims `E` (`claimed_by='w1'`), stalls past `lease_expires_at`; Worker A-2 (`workerId='w1'`) reclaims `E` (`claimed_by='w1'`); Worker A-1 calls `rpc_complete(E, 'w1', ...)` -> `v_row.delivery_status = 'PROCESSING' AND v_row.claimed_by = 'w1'` evaluates `TRUE` -> stale completion succeeds.
- **Why Existing Tests Missed It:** `module3-phase-p3-1-postgres-hardening.integration.test.ts:158-163` only tests a different `worker-B` against an unexpired `worker-A` lease; it never tests expired-lease completion or reused `workerId`.
- **Required Remediation Direction:** Add a forward-only migration introducing `lease_token UUID` (or `claim_generation BIGINT`) on `auth_invalidation_outbox`, enforce `lease_token = p_lease_token AND lease_expires_at > v_now` in complete/fail/release RPCs, and add PGlite tests for expired-lease rejection and reused-`workerId` fencing.

### `P3.1-REV-03` — Partition Ordering Bypass in `rpc_claim_auth_invalidation_outbox` (`DEAD_LETTER` & Concurrent `PENDING`) and Unvalidated Watermark `organization_id`
- **Severity:** **HIGH**
- **Location:** `supabase/migrations/20261202000003_module3_phase_p3_1_auth_version_and_outbox_hardening.sql:246-260, 359-364`
- **Actual Behavior:**
  1. `NOT EXISTS` only checks `prev.delivery_status IN ('FAILED', 'PROCESSING')` with future timestamps — it omits `'DEAD_LETTER'`, allowing `e2` (`v=3`) to be claimed and advance `auth_invalidation_watermarks` past dead-lettered `e1` (`v=2`).
  2. Under concurrent multi-session `FOR UPDATE SKIP LOCKED`, Worker B skips `e1` (locked by Worker A while still `'PENDING'`) and sees `e1.delivery_status = 'PENDING'` in its MVCC snapshot, allowing Worker B to claim `e2` concurrently with `e1`.
  3. `rpc_complete_auth_invalidation_outbox_event` uses caller-supplied `p_organization_id` for `auth_invalidation_watermarks` without verifying `p_organization_id = v_row.organization_id`.
- **Expected Behavior:** Any earlier unresolved event (`PENDING`, `FAILED`, `PROCESSING`, or `DEAD_LETTER`) in the same `(organization_id, aggregate_id)` partition must block later events from being claimed (e.g., claim only the head-of-partition or acquire a partition-level advisory/row lock so concurrent workers cannot skip a locked head row); `rpc_complete_*` must derive `organization_id` from `v_row.organization_id` (or reject mismatches).
- **Impact:** Out-of-order delivery, watermark advancement past failed/dead-lettered events, and broken dead-letter replay semantics.
- **Static Proof:** Insert `e1` (`id=1, v=2`) and `e2` (`id=2, v=3`) for `(ORG_A, U1)`; fail `e1` until `delivery_status = 'DEAD_LETTER'`; call `rpc_claim_auth_invalidation_outbox('w1', 50, 60)` -> `NOT EXISTS` finds no `FAILED`/`PROCESSING` predecessor -> `e2` is claimed and delivered, setting watermark to `3`.
- **Why Existing Tests Missed It:** PGlite tests never placed a second event behind a `DEAD_LETTER` event and cannot test concurrent two-session `SKIP LOCKED` execution.
- **Required Remediation Direction:** In a forward-only migration, block later events whenever *any* earlier event in `(organization_id, aggregate_id)` has `delivery_status <> 'DELIVERED'` (including `PENDING` and `DEAD_LETTER`), and prevent concurrent same-partition overtaking (e.g., head-of-partition selection + transaction-scoped `pg_advisory_xact_lock` on partition hash or claiming strictly one head event per partition per batch). Enforce `v_row.organization_id` in `rpc_complete_*`.

### `P3.1-REV-04` — Metacharacter-Only Search Becomes Unfiltered Broad Query & Missing Pagination Tie-Breaker
- **Severity:** **MEDIUM**
- **Location:** `src/features/organization-members/organization-member.service.ts:106-113, 184, 222-231`
- **Actual Behavior:** Inputs like `'%%%'` or `'()'` sanitize to `''`, causing `if (safeSearch)` to be skipped and returning all organization members. `_` is not escaped/stripped. `.order('created_at', { ascending: true })` has no `id` tie-breaker.
- **Expected Behavior:** When `filters.search` is non-empty after trimming but sanitizes to `''`, return `{ items: [], total: 0 }` (or reject with `400 VALIDATION_ERROR`) rather than dropping the filter; escape or strip `_`; add `.order('id', { ascending: true })` as a deterministic tie-breaker.
- **Impact:** Malformed search input produces an unintended broad query; pagination across equal timestamps is non-deterministic.
- **Why Existing Tests Missed It:** `module3-phase-p3-1-remediation.test.ts:795-876` only tested `'Zara,id.eq.1'` (non-empty after stripping).
- **Required Remediation Direction:** Handle empty-after-sanitization search explicitly (return empty result or `400`), escape/strip `_`, and add `.order('id', { ascending: true })`.

### `P3.1-REV-05` — Masked Negative Assertions and Missing Production/Error Tests
- **Severity:** **LOW**
- **Location:** `tests/module3-phase-p1-1-security-hardening.test.ts:222-250`; `tests/module3-phase-p3-1-remediation.test.ts`
- **Actual Behavior:** Negative `is_active` mocks in `module3-phase-p1-1-security-hardening.test.ts` omit `auth_version: 1`, failing on `AUTH_VERSION_INVALID` before exercising `member.isActive !== true`. Missing tests for `503` membership lookup failure, `NODE_ENV=production` `switchOrganization`/`/me`, `DEAD_LETTER` partition blocking, and expired-lease / reused-`workerId` fencing.
- **Required Remediation Direction:** Add `auth_version: 1` to the `P1-REV-02` negative `is_active` mocks so they test `is_active`, and add targeted regression tests for all defects above.

---

## 19. Qualifications and External Validation Gates

Even after P3.2 remediates the confirmed defects above, the following external gates remain required in Phase P5 prior to production cutover:

| Gate | Owner | Required Evidence | Closure Condition |
| :--- | :--- | :--- | :--- |
| **EXT-01: Hosted Supabase Hook & Migrations** | Platform / DevOps + Backend Lead | Apply `20261202000001`–`20261202000003` (+ P3.2 migration) to staging; register `pg-functions://postgres/public/custom_access_token_hook`; verify minted & refreshed JWTs contain `app_metadata.org_auth_versions`. | Verified staging JWTs + end-to-end login/refresh/deactivation/reactivation pass. |
| **EXT-02: Standalone PostgreSQL 17.12 Multi-Session Concurrency** | Backend / DB Engineer | Two concurrent PostgreSQL sessions racing `rpc_claim_auth_invalidation_outbox` on the same and different partitions. | Zero duplicate active claims, zero same-partition overtaking, fencing token rejection verified. |
| **EXT-03: Unsandboxed HTTP Loopback & Reverse-Proxy (`TRUST_PROXY`) Validation** | QA / DevOps | Full `supertest` HTTP suite + staging proxy hop verification matching `trust proxy` configuration. | All HTTP suites green; spoofed `X-Forwarded-For` ignored behind actual proxy chain. |

---

## 20. Required Remediation (Phase P3.2)

Before requesting re-review or authorizing Phase P4/P5, implement a targeted **Phase P3.2** remediation addressing:
1. **`P3.1-REV-01` (HIGH):** Eliminate `generateTestToken()` from production `switchOrganization()` and `GET /api/auth/me`; establish a single coherent production Supabase Auth token + org-selection contract.
2. **`P3.1-REV-02` (HIGH):** Forward-only migration adding per-claim `lease_token` fencing + `lease_expires_at > v_now` checks in complete/fail/release RPCs; ensure duplicate listener side effects cannot occur on lost leases.
3. **`P3.1-REV-03` (HIGH):** Forward-only migration fixing `rpc_claim_auth_invalidation_outbox` so `DEAD_LETTER` and locked `PENDING` predecessors block later events in the same partition, and enforcing `v_row.organization_id` in `rpc_complete_auth_invalidation_outbox_event`.
4. **`P3.1-REV-04` (MEDIUM):** Prevent metacharacter-only search from becoming an unfiltered broad query, handle `_`, and add deterministic `.order('id', { ascending: true })`.
5. **`P3.1-REV-05` (LOW):** Fix masked `P1-REV-02` negative mocks and add unit + PGlite tests covering every defect above.

---

## 21. Final Acceptance Decision

- **Phase P3.1 Acceptance Decision:** **REJECTED**
- **Phase P4 (UI) Authorized:** **NO**
- **Phase P5 (Staging / Deployment) Authorized:** **NO**
- **Next Required Action:** Product Owner authorization for a scoped **Phase P3.2** remediation to resolve `P3.1-REV-01` through `P3.1-REV-05`, followed by independent re-verification.

---

## 22. Explicit Stop Confirmation

Confirmed:
1. Zero application source files modified.
2. Zero SQL migrations created, modified, or applied.
3. Zero test files modified.
4. Zero remediation implemented.
5. Phase P4 not started.
6. Phase P5 not started.
7. Hosted Supabase not accessed.
8. Zero Git staging, commit, reset, or mutating operations performed.
9. All pre-existing user changes preserved intact.
10. Standalone review report written to `PAYPULSE_MODULE_3_PHASE_P3_1_INDEPENDENT_ACCEPTANCE_REVIEW.md`.

**STOPPED. Waiting for explicit Product Owner authorization.**
