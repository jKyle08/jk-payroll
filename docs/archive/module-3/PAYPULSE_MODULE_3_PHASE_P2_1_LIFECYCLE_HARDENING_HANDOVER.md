# PAYPULSE — MODULE 3, PHASE P2.1: LIFECYCLE AUTHORIZATION HARDENING & ACCEPTANCE REMEDIATION HANDOVER

**Document Reference:** `PAYPULSE_MODULE_3_PHASE_P2_1_LIFECYCLE_HARDENING_HANDOVER.md`  
**Project:** PayPulse (JK Payroll)  
**Module / Phase:** Module 3 — Organization Members, Phase P2.1 (Narrow Lifecycle Authorization Hardening & Acceptance Remediation)  
**Date:** 2026-12-02  
**Status:** **PASS WITH QUALIFICATIONS (LOCALLY VERIFIED IN PGlite) — READY FOR INDEPENDENT P2.1 ACCEPTANCE REVIEW**  
**Scope:** Strictly limited to P2.1-A through P2.1-F (`P2-REV-01`..`P2-REV-06`). Zero UI, zero P3–P5 implementation, zero automatic/default grants, zero edits to historical migrations, zero hosted DB access, zero prohibited Git operations.

---

## A. Executive Summary

- **Final Verdict:** **`PASS WITH QUALIFICATIONS`** *(all 12 local acceptance criteria verified in embedded PostgreSQL / PGlite with `16/16` suites, `239/239` tests passed, `0` failed, `0` skipped, and `npx tsc --noEmit` exit `0`; standalone multi-session PostgreSQL 17.12 concurrency verification and external staging validation remain bounded external qualifications).*
- **Findings Addressed:**
  - **`P2-REV-01` (MEDIUM — P2.1-A):** **REMEDIATED.** Added unforgeable `private.rpc_member_lifecycle_claims` (`REVOKE ALL` from `PUBLIC, anon, authenticated, service_role`), `private.consume_member_lifecycle_claim()`, and hardened `public.fn_guard_organization_member_lifecycle()` so both lifecycle RPCs mint, verify one-time consumption of, and clean up transaction-bound, row-scoped, operation-scoped (`DEACTIVATE` vs `REACTIVATE`) claims while preserving direct-DML rejection for `anon`/`authenticated`/`service_role`.
  - **`P2-REV-02` (MEDIUM — P2.1-B):** **REMEDIATED.** Removed `DEFAULT NULL` from `p_organization_id` on BOTH `public.rpc_deactivate_organization_member()` and `public.rpc_reactivate_organization_member()`, enforced mandatory non-null / non-nil-UUID `p_organization_id` (`22023`), validated actor authorization in `p_organization_id` first, and normalized cross-organization and nonexistent membership lookups to identical `SQLSTATE P0002` (`Organization membership not found`).
  - **`P2-REV-03` (MEDIUM — P2.1-C):** **REMEDIATED (SQL Lock Set) / QUALIFIED (Multi-Session Concurrency).** Updated `L3` role-lock set in both lifecycle RPCs to union BOTH `organization_members.role_id` and `user_roles.role_id` for actor and target in ascending UUID order (`ORDER BY r_id ASC FOR SHARE`), preserving canonical `L1→L2→L3→L4→L5b→L6` lock order. Multi-session PostgreSQL 17.12 concurrency verification remains an external Phase P5 qualification (PGlite is single-connection).
  - **`P2-REV-04` (LOW — P2.1-E):** **DOCUMENTED & PRESERVED.** Confirmed the secondary compatibility path in `public.record_audit_log()` branch `0d` remains required to preserve untouched WP2, Unit 2, Module 2.1, and onboarding RPCs; documented exact trusted call paths and why application roles cannot abuse it (§C.5).
  - **`P2-REV-05` (LOW — P2.1-D):** **REMEDIATED.** Added `tests/integration/module3-phase-p2-1-lifecycle-hardening.integration.test.ts` covering all 10 required acceptance & claim-isolation assertions.
  - **`P2-REV-06` (INFO — P2.1-F):** **DOCUMENTED.** Formalized the Phase P3 outbox consumer contract below (§C.6) without implementing a consumer.
- **Ready for Independent Acceptance Review:** **YES.**

---

## B. Modified Files and Database Objects

### Files Created (3 files; 0 pre-existing files modified)

| File Path | Change Type | Purpose |
| :--- | :---: | :--- |
| `supabase/migrations/20261202000002_module3_phase_p2_1_lifecycle_hardening.sql` | **Created (New Forward-Only Migration)** | Implements P2.1-A, P2.1-B, and P2.1-C without editing `20261201000001` or `20261202000001`. |
| `tests/integration/module3-phase-p2-1-lifecycle-hardening.integration.test.ts` | **Created (New Test Suite)** | Implements all 10 P2.1-D acceptance, claim-isolation, mandatory-org-scope, and rollback tests. |
| `PAYPULSE_MODULE_3_PHASE_P2_1_LIFECYCLE_HARDENING_HANDOVER.md` | **Created (Handover Report)** | This implementation handover report. |

### Database Objects Added / Updated (`20261202000002_module3_phase_p2_1_lifecycle_hardening.sql`)

| Database Object | Lines | Exact Change | Reason |
| :--- | :---: | :--- | :--- |
| `private.rpc_member_lifecycle_claims` (+ `idx_rpc_member_lifecycle_claims_lookup`) | `L34–L56` | Created `UNLOGGED` table bound to `(txid, organization_id, membership_id, target_user_id, actor_id, operation, rpc_name, consumed)` with `REVOKE ALL` on table & sequence from `PUBLIC, anon, authenticated, service_role`. | P2.1-A (`P2-REV-01`): Unforgeable, transaction-bound, row-scoped, operation-scoped lifecycle claim storage. |
| `private.consume_member_lifecycle_claim(xid8, UUID, UUID, UUID, TEXT)` | `L66–L125` | Created `SECURITY DEFINER OWNER postgres SET search_path = pg_catalog` one-time claim consumer (`FOR UPDATE` + `SET consumed = true`), returning `'CONSUMED'`, `'CLAIM_MISMATCH'`, or `'NO_TX_CLAIMS'`. | P2.1-A (`P2-REV-01`): Atomic single-use claim consumption and cross-row / cross-operation / reuse rejection. |
| `public.fn_guard_organization_member_lifecycle()` | `L144–L211` | Preserved `SECURITY INVOKER` direct-DML block for `anon`/`authenticated`/`service_role` AND integrated `private.consume_member_lifecycle_claim()` for `is_active` / `deactivated_*` transitions (rejecting `CLAIM_MISMATCH` and non-superuser unclaimed mutations with `42501`). | P2.1-A (`P2-REV-01`): Defense-in-depth lifecycle claim enforcement without breaking legacy superuser test fixtures. |
| `public.rpc_deactivate_organization_member(UUID, UUID, UUID, TEXT, INET, TEXT)` | `L222–L526` | Dropped/recreated with mandatory `p_organization_id UUID` (no default), `22023` on `NULL`/nil-UUID, uniform `P0002` for nonexistent/cross-org targets, `L3` role lock unioning `organization_members.role_id` + `user_roles.role_id`, and lifecycle claim mint + consumption verification + cleanup. | P2.1-A, P2.1-B, P2.1-C (`P2-REV-01`, `P2-REV-02`, `P2-REV-03`). |
| `public.rpc_reactivate_organization_member(UUID, UUID, UUID, INET, TEXT)` | `L537–L856` | Dropped/recreated with mandatory `p_organization_id UUID` (no default), `22023` on `NULL`/nil-UUID, uniform `P0002` for nonexistent/cross-org targets, `L3` role lock unioning `organization_members.role_id` + `user_roles.role_id`, and lifecycle claim mint + consumption verification + cleanup. | P2.1-A, P2.1-B, P2.1-C (`P2-REV-01`, `P2-REV-02`, `P2-REV-03`). |

---

## C. Security and Authorization Results

### C.1 Trigger Protection & Lifecycle Claims (P2.1-A)
- `private.rpc_member_lifecycle_claims` and its sequence have `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role` (verified in PGlite: `anon_ins = false, auth_ins = false, svc_ins = false`, direct `service_role` `INSERT` rejected with `permission denied`).
- Direct `anon`, `authenticated`, and `service_role` `UPDATE` of `is_active`, `auth_version`, or `deactivated_*` remains unconditionally rejected (`SQLSTATE 42501`).
- No caller-settable GUC is used as authorization evidence.
- Both lifecycle RPCs mint a claim bound to `(txid, organization_id, membership_id, target_user_id, actor_id, operation, rpc_name)`, assert `consumed = true` immediately after `UPDATE`, and `DELETE` the claim by `id` before returning.
- Verified in PGlite: claim for membership A cannot mutate membership B (`42501`), `DEACTIVATE` claim cannot authorize `REACTIVATE` (`42501`), claim reuse in the same transaction is rejected (`42501`), and `0` leftover claims remain after RPC completion.
- *Superuser maintenance compatibility:* Direct `postgres` superuser (`current_user = 'postgres' AND session_user = 'postgres'`) with zero claims in the transaction remains permitted strictly to preserve unmodified historical superuser test fixtures (`unit1-unit2-rbac-postgres`, `security-phase1-1-1-postgres`).

### C.2 Mandatory Organization Scope & Anti-Enumeration (P2.1-B)
- Both RPCs require explicit non-null `p_organization_id` (omitting `p_organization_id` raises `42883`; passing `NULL` or nil-UUID raises `22023`).
- Actor membership and effective permission (`OrganizationMember.Deactivate` / `OrganizationMember.Reactivate`) are validated in `p_organization_id` BEFORE looking up `p_membership_id`.
- Nonexistent and cross-organization membership IDs both raise identical `SQLSTATE P0002` (`Organization membership not found`) on both RPCs.

### C.3 Role Locking & Concurrency Review (P2.1-C)
- `L3` locks `public.roles` `ORDER BY r.id ASC FOR SHARE` for the deduplicated union of `v_actor_om.role_id`, `v_target_om.role_id`, and `public.user_roles.role_id` (actor and target in `p_organization_id`).
- Canonical lock order `L1 (organizations SHARE) → L2 (departments ASC SHARE) → L3 (roles ASC SHARE) → L4 (organization_members ascending user_id: actor SHARE, target UPDATE) → L5b (user_roles ASC SHARE) → L6 (profiles ASC SHARE)` is preserved with zero broad table locks.
- **Residual concurrency assumption:** Under PostgreSQL `READ COMMITTED`, Tier 1–3 permission tables (`organization_modules`, `organization_permissions`, `department_modules`, `role_permissions`, `user_permissions`) are re-evaluated post-lock via `get_user_effective_permissions()` without locking those tables `FOR SHARE`. Multi-session interleaving tests must be executed against standalone PostgreSQL 17.12 in Phase P5.

### C.4 Permission Denial, Owner & Organization Admin Behavior
- Verified split-permission enforcement: Deactivate-only actor cannot reactivate (`42501`); Reactivate-only actor cannot deactivate (`42501`); inactive global actor profile cannot perform either operation (`42501`); expired organization `end_date` blocks reactivation (`42501`); Platform SuperAdmin invitation acceptance is rejected (`42501`).
- Owner without explicit permission is denied (`42501`); owner cannot be deactivated (`42501`); non-owner `ORG_ADMIN` cannot deactivate or reactivate another `ORG_ADMIN` (`42501`).

### C.5 `record_audit_log()` Secondary Compatibility Path Documentation (P2.1-E)
- **Status:** **REQUIRED & PRESERVED UNCHANGED** (`20261202000001` `L515–L549`).
- **Why still required:** Untouched authoritative RPCs (`rpc_assign_organization_admin` [WP2], `rpc_assign_user_role` [Unit 2], `rpc_execute_audited_department_mutation` [Module 2.1], and `provision_organization_from_onboarding_invitation` [WP3-ACC-02]) mutate `public.organization_members` (`role_id`, `auth_version` cascade, or initial owner `INSERT`) while emitting claims under `table_name = 'user_roles'`, `'departments'`, or `'organizations'`. Removing the secondary path would cause `trg_audit_organization_members` to emit duplicate `DIRECT_DML_MUTATION` audit rows and break WP2/WP3/Module 2.1 regression tests.
- **Exact trusted call path & transaction assumptions:** Only `postgres`-owned `SECURITY DEFINER` RPCs can insert into `private.rpc_audit_claims` (`REVOKE ALL` from `PUBLIC, anon, authenticated, service_role`); each RPC deletes its claims before returning; suppression is scoped strictly to the same `txid` and `organization_id`, and for `departments` additionally requires `is_active`, `role_id`, `department_id`, and `is_owner` to be unchanged (pure `auth_version` cascade).
- **Why application roles cannot bypass lifecycle authorization:** Neither `anon`, `authenticated`, nor `service_role` can insert into `private.rpc_audit_claims` OR bypass `trg_guard_organization_member_lifecycle` (`42501`).

### C.6 Outbox Consumer Contract Documentation for Future Phase P3 (P2.1-F)
Source of truth: `public.auth_invalidation_outbox` (`20261126000001` `L136–L153`) and P2.1 RPC producers (`20261202000002` `L478–L493`, `L806–L821`).

| Contract Field | Source Column / Path | Exact Type & Value |
| :--- | :--- | :--- |
| **Event Identifier** | `auth_invalidation_outbox.id` | `BIGINT` monotonically increasing identity primary key. |
| **Organization Scope (`org_id`)** | `auth_invalidation_outbox.organization_id` & `payload->>'organization_id'` | `UUID NOT NULL` — strictly scopes invalidation to one tenant; never invalidates other organizations for multi-org users. |
| **Event Type** | `auth_invalidation_outbox.event_type` | `'ORGANIZATION_MEMBER_DEACTIVATED'` or `'ORGANIZATION_MEMBER_REACTIVATED'`. |
| **Aggregate Type** | `auth_invalidation_outbox.aggregate_type` | `'USER'`. |
| **Aggregate ID** | `auth_invalidation_outbox.aggregate_id` | `UUID` (`organization_members.user_id`). |
| **Membership Identifier** | `payload->>'membership_id'` | `UUID` (`organization_members.id`). |
| **Active State** | `payload->>'is_active'` | `BOOLEAN` (`false` on deactivation, `true` on reactivation). |
| **`auth_version`** | `(payload->>'auth_version')::INT` | Monotonically incremented `organization_members.auth_version` after the committed transition. |
| **Expected Deduplication Key** | Consumer-derived composite key | `(organization_id, aggregate_id, payload->>'membership_id', payload->>'auth_version')` (or `id` for per-row delivery tracking). |
| **Ordering Expectations** | Consumer processing order | Process per `(organization_id, aggregate_id)` ordered by `(payload->>'auth_version')::INT ASC, id ASC`; ignore stale events whose `auth_version` is `<=` the consumer's last applied version for that `(organization_id, membership_id)`. |
| **Retry & Failure Expectations** | `delivery_status`, `retry_count`, `last_attempt_at`, `delivered_at`, `last_error` | Pending rows queried via `idx_auth_outbox_pending` (`delivery_status IN ('PENDING', 'FAILED') ORDER BY created_at ASC`); on transient error increment `retry_count`, set `last_attempt_at`, `last_error`, `delivery_status = 'FAILED'`; on terminal retry exhaustion transition to `'DEAD_LETTER'`; on success set `delivery_status = 'DELIVERED'`, `delivered_at = clock_timestamp()`. Consumer operations MUST be idempotent. |

*No outbox consumer, worker, queue, or notification delivery system was implemented in P2.1.*

---

## D. Test Evidence

### Commands & Exact Observed Results

| Exact Command | Exit Code | Suites | Passed | Failed | Skipped | Timed Out |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `npx tsc --noEmit` | `0` | N/A | PASS | `0` | `0` | `0` |
| `npx vitest run --maxWorkers 2 --hookTimeout 45000 --testTimeout 45000 tests/integration/module3-phase-p2-1-lifecycle-hardening.integration.test.ts` | `0` | `1` | **`7`** | `0` | `0` | `0` |
| `npx vitest run --maxWorkers 2 --hookTimeout 45000 --testTimeout 45000 tests/integration/module3-phase-p2-1-lifecycle-hardening.integration.test.ts tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts tests/integration/database-function-security-hardening.integration.test.ts tests/integration/wp1-catalog-and-audit-rls.integration.test.ts tests/integration/wp2-org-admin-promotion.integration.test.ts tests/integration/wp3-audit-trigger-and-rpc.integration.test.ts tests/integration/unit1-unit2-rbac-postgres.integration.test.ts tests/integration/department-postgres-parity.integration.test.ts tests/integration/org-settings-postgres-parity.integration.test.ts tests/integration/statutory-engine-postgres.integration.test.ts tests/integration/security-phase1-2-provisioning.integration.test.ts tests/integration/security-phase1-postgres.integration.test.ts tests/integration/security-phase1-1-1-postgres.integration.test.ts tests/module3-phase-p1-security-containment.test.ts tests/module3-phase-p1-1-security-hardening.test.ts tests/statutory-calculation-engine.test.ts` | `0` | **`16`** | **`239`** | **`0`** | **`0`** | **`0`** |

### Migration Integrity & SHA-256 Checksums

| Migration File | Status | SHA-256 Checksum |
| :--- | :---: | :--- |
| `supabase/migrations/20261201000001_remediate_module2_1_department_security_and_lifecycle.sql` | **UNCHANGED** | `E480D1E5C40972C659E917A66F72B4732EC2F02BF4175F2B6541A70D3B7AE1C6` |
| `supabase/migrations/20261202000001_module3_phase_p2_organization_members_foundation.sql` | **UNCHANGED** | `3BB0FC426E238964928A32BB9E792A5E9F3FF2ABF89EB4A74314F0022DD9873B` |
| `supabase/migrations/20261202000002_module3_phase_p2_1_lifecycle_hardening.sql` | **NEW (Forward-Only)** | `A1A6960D3623F5C44C1D09EFB0C6216D951F71E13AAE1C79AB147C989E48964E` |

### Concurrency Verification Status
- **Embedded PGlite (Single-Connection):** Verified lock order, role-lock union (`organization_members.role_id` + `user_roles.role_id`), claim isolation, and transactional rollback (`239/239` tests passed).
- **Standalone Multi-Session PostgreSQL 17.12 Concurrency:** **NOT EXECUTED / OUTSTANDING (Phase P5).** Must verify 2-session lock contention, concurrent permission revocation (`40001`/`42501`), and concurrent duplicate deactivation/reactivation races on disposable standalone PostgreSQL 17.12.

---

## E. Product Owner Policy Confirmation

- **Organization Owner is always an Organization Admin (`ORG_ADMIN`):** Confirmed — owner invariant preserved unchanged.
- **No owner permission bypass exists:** Confirmed — owners must hold explicit `OrganizationMember.Deactivate` / `OrganizationMember.Reactivate` via `get_user_effective_permissions()`.
- **Platform Super Admin remains responsible for explicit permission assignment under the current model:** Confirmed.
- **No automatic/default grants were introduced:** Confirmed (`0` rows across `organization_modules`, `organization_permissions`, `role_permissions` for `OrganizationMember` on a clean migrated DB).
- **Future automatic permissions extension point (NOT implemented):** If a future authorized phase introduces automatic permission assignment, it can be layered cleanly via an explicit onboarding/template provisioning hook or a dedicated SuperAdmin-governed policy table without altering `rpc_deactivate_organization_member()`, `rpc_reactivate_organization_member()`, or `get_user_effective_permissions()`.

---

## F. Remaining Qualifications

| Finding ID | Severity | Technical Consequence | Required Next Action | Blocks P3? |
| :--- | :---: | :--- | :--- | :---: |
| **`P2-REV-03` (Multi-Session Concurrency)** | **MEDIUM (External Verification)** | True 2-session PostgreSQL lock/revocation interleaving is unverified in single-connection PGlite; Tier 1–3 permission tables are read under `READ COMMITTED`. | Run 2-session concurrency harness on disposable standalone PostgreSQL 17.12 in Phase P5. | **No** |
| **Hosted Staging / Production Validation** | **External Gate** | Migrations `20261202000001` & `20261202000002` have not been applied to hosted Supabase (`mdonkcclybalmvathrez` / `fsnfqnbixitmmjmeogml` — **NOT ACCESSED**). | Apply and verify in staging under Phase P5 release governance. | **No** |
| **HTTP `supertest` Loopback Suites** | **Env Limitation** | Sandbox blocks loopback `127.0.0.1` binding (`EACCES`); P2.1 introduced zero Express route changes. | Run in unsandboxed CI/local shell when Phase P3 routes are added. | **No** |

---

## G. Repository Preservation

| Metric | Initial Baseline (Before P2.1) | Final State (After P2.1) |
| :--- | :---: | :---: |
| **Branch** | `main` | `main` |
| **HEAD Commit** | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` |
| **Staged Changes** | `0` | `0` |
| **Deleted Files** | `0` | `0` |
| **Modified Tracked Files (` M`)** | `46` | `46` *(zero tracked files touched by P2.1)* |
| **Untracked Entries (`??`)** | `23` | `26` *(+3 new P2.1 files only)* |
| **SQL Migrations (`supabase/migrations/*.sql`)** | `48` | `49` *(+1 new forward-only migration)* |

- **Confirmed:** Zero pre-existing work was discarded, overwritten, staged, or committed. Zero prohibited Git operations were executed. Zero hosted or production databases were accessed.

---

**STOPPED after completing P2.1 and producing this handover report. Phase P3 has NOT been started. Waiting for independent P2.1 acceptance review and explicit Product Owner authorization.**
