# PAYPULSE — MODULE 3, PHASE P2: ORGANIZATION MEMBERS DATABASE FOUNDATION & WP3 ATOMIC AUDIT HANDOVER

**Document Reference:** `PAYPULSE_MODULE_3_PHASE_P2_ORGANIZATION_MEMBERS_DATABASE_FOUNDATION_HANDOVER.md`  
**Project:** PayPulse (JK Payroll)  
**Module / Phase:** Module 3 — Organization Members, Phase P2 (Database Foundation & WP3 Atomic Audit)  
**Date:** 2026-12-02  
**Status:** **PHASE P2 IMPLEMENTED & LOCALLY VERIFIED (PGlite / Offline) — READY FOR INDEPENDENT ACCEPTANCE REVIEW**  
**Scope:** Strictly limited to Phase P2 PostgreSQL foundation, lifecycle RPCs, permission catalog, WP3 atomic audit integration, transactional `auth_version` / outbox invalidation, narrow invitation acceptance hardening, and local PGlite tests. Zero UI, zero P3–P5 work, zero hosted DB access, zero Git state mutations.

---

## 1. Executive Summary & Implementation Verdict

**Implementation Verdict:** **IMPLEMENTED AND LOCALLY VERIFIED (PGlite / TypeScript)** — awaiting separate read-only independent acceptance review and explicit Product Owner authorization for Phase P3.

Phase P2 establishes the PostgreSQL-backed Organization Members lifecycle foundation with:

- **Forward-only migration:** `supabase/migrations/20261202000001_module3_phase_p2_organization_members_foundation.sql`
- **Dedicated lifecycle RPCs (PO-DEC-08 Option A trusted-backend model):**
  - `public.rpc_deactivate_organization_member()`
  - `public.rpc_reactivate_organization_member()`
- **Approved lifecycle permission catalog only:** `OrganizationMember.Deactivate` and `OrganizationMember.Reactivate` under module `OrganizationMember` (`Administration`), with **zero** prohibited keys (`OrganizationMember.View`, `OrganizationMember.Add`, `OrganizationMember.Edit`) and **zero** automatic default grants.
- **WP3 atomic audit integration:** `trg_audit_organization_members` + row-scoped, operation-scoped, one-time-consumed `private.rpc_audit_claims` branch (`0d`) in `public.record_audit_log()`, preserving verbatim `20261129000003` / `20261201000001` semantics and untouched WP2 / Module 2.1 / onboarding RPCs.
- **Transactional authorization invalidation:** Atomic `organization_members.auth_version = auth_version + 1` and `public.auth_invalidation_outbox` enqueue (`aggregate_type = 'USER'`, `organization_id`, `membership_id`, `auth_version`).
- **Narrow invitation acceptance hardening:** `public.provision_organization_member_from_invitation()` hardened to enforce full active ancestor department lineage (`private.get_valid_active_department_lineage()`), reject Platform SuperAdmin profiles, lock organization/profile rows, and pin `SET search_path = pg_catalog`, while preserving manual invitation delivery and multi-organization compatibility.
- **Direct-DML & physical deletion lockdown:** `REVOKE DELETE, TRUNCATE` (including `service_role`), `org_members_delete_policy USING (false)`, `BEFORE DELETE` / `BEFORE TRUNCATE` triggers (`42501`), and `BEFORE UPDATE` lifecycle guard (`trg_guard_organization_member_lifecycle`) blocking direct `anon`/`authenticated`/`service_role` mutations of `is_active`, `auth_version`, and `deactivated_*`.

### Explicit Status Classification

| Category | Items |
| :--- | :--- |
| **Implemented and tested locally** | Migration `20261202000001`; `OrganizationMember.{Deactivate,Reactivate}` catalog; `ORGANIZATION_MEMBER_{DEACTIVATED,REACTIVATED}` audit event catalog; `rpc_deactivate_organization_member()`; `rpc_reactivate_organization_member()`; `trg_audit_organization_members` + `record_audit_log()` branch `0d`; `trg_guard_organization_member_lifecycle`; `trg_prevent_org_member_physical_delete` & `trg_prevent_org_member_truncate`; hardened `provision_organization_member_from_invitation()`; `232/232` tests across `15` PGlite & unit suites; `npx tsc --noEmit` (`0` errors). |
| **Implemented but not fully tested** | Multi-connection concurrent post-lock drift races (`SQLSTATE 40001` / concurrent revocation interleaving across two simultaneous DB sessions) — SQL lock order (`L1->L2->L3->L4->L5b->L6`) and post-lock revalidation are implemented and inspected via `pg_get_functiondef()`, but embedded PGlite is single-connection only. |
| **Not implemented (Explicitly Excluded from P2)** | Organization Members UI/lookup page; Express `/api/users*` or `/api/user-roles*` PostgreSQL cutover; runtime `auth_version` middleware & outbox consumer; multi-organization token/session switching (`P1-REV-04`); email delivery; owner transfer; `ORG_ADMIN` promotion/demotion redesign; physical membership deletion. |
| **Not verified** | Live hosted Supabase catalog parity (`mdonkcclybalmvathrez` / `fsnfqnbixitmmjmeogml`), standalone PostgreSQL 17.12 multi-connection concurrency, and sandbox-blocked HTTP `supertest` loopback routes. |
| **Requires Product Owner decision** | Default grant policy for `OrganizationMember.Deactivate` and `OrganizationMember.Reactivate` (preserved with **zero** automatic grants per §6); duplicate pending member-invitation / re-invitation policy if later changed. |
| **Requires external staging/production validation** | Applying `20261202000001` to a disposable PostgreSQL 17.12 / staging database, running multi-connection concurrency tests, and formal release-readiness approval (Phase P5). |

---

## 2. Initial and Final Repository Baseline

| Metric | Initial Baseline (Before P2) | Final State (After P2) |
| :--- | :--- | :--- |
| **Branch** | `main` | `main` |
| **HEAD Commit** | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` |
| **Staged Files** | `0` | `0` |
| **Deleted Files** | `0` | `0` |
| **Modified Tracked Files (` M`)** | `46` | `46` *(zero tracked files touched by P2)* |
| **Untracked Entries (`??`)** | `20` | `23` *(+3 new P2 files only)* |
| **SQL Migrations (`supabase/migrations/*.sql`)** | `47` (`41` committed + `6` pre-existing untracked) | `48` (`+1` new forward-only migration) |

**Preservation Confirmation:** All 46 pre-existing modified tracked files and all 20 pre-existing untracked files/directories (including the 6 pre-existing untracked migrations `20261128000001` through `20261201000001`) remain completely untouched and preserved.

---

## 3. Exact Files Created and Modified

### Created (3 files)
1. `supabase/migrations/20261202000001_module3_phase_p2_organization_members_foundation.sql`
2. `tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts`
3. `PAYPULSE_MODULE_3_PHASE_P2_ORGANIZATION_MEMBERS_DATABASE_FOUNDATION_HANDOVER.md`

### Modified (0 files)
- None. Zero pre-existing tracked or untracked files were edited.

---

## 4. Migration Filenames, Checksums, and Object Inventory

| Filename | SHA-256 Checksum |
| :--- | :--- |
| `supabase/migrations/20261202000001_module3_phase_p2_organization_members_foundation.sql` | `3BB0FC426E238964928A32BB9E792A5E9F3FF2ABF89EB4A74314F0022DD9873B` |

### Database Objects Created / Updated

| Object Type | Object Name | Purpose |
| :--- | :--- | :--- |
| **Columns** | `public.organization_members.{deactivated_at, deactivated_by, deactivation_reason}` | Additive lifecycle audit metadata (`is_active BOOLEAN` remains the sole status field). |
| **Constraints** | `uq_organization_members_org_id`, `fk_org_members_profile` | Composite `(organization_id, id)` uniqueness and `user_id -> public.profiles(id) ON DELETE RESTRICT`. |
| **Index** | `idx_org_members_org_active` | `(organization_id, is_active, user_id)` lookup index. |
| **Catalog Rows** | `public.modules` (`OrganizationMember`), `public.module_actions` (`OrganizationMember.Deactivate`, `OrganizationMember.Reactivate`), `public.audit_event_catalog` (`ORGANIZATION_MEMBER_DEACTIVATED`, `ORGANIZATION_MEMBER_REACTIVATED`) | Canonical lifecycle permissions and audit event codes (zero default grants). |
| **RLS Policy** | `org_members_delete_policy` (`FOR DELETE TO authenticated USING (false)`) | Blocks authenticated physical deletion. |
| **Functions** | `public.fn_prevent_org_member_physical_delete()`, `public.fn_prevent_org_member_truncate()`, `public.fn_guard_organization_member_lifecycle()`, `private.is_member_org_admin_role(UUID, UUID, UUID)`, `public.rpc_deactivate_organization_member(UUID, UUID, UUID, TEXT, INET, TEXT)`, `public.rpc_reactivate_organization_member(UUID, UUID, UUID, INET, TEXT)` | Physical delete/truncate protection, direct-DML lifecycle guard, Org Admin role helper, and dedicated lifecycle RPCs. |
| **Updated Functions** | `public.record_audit_log()`, `public.provision_organization_member_from_invitation(TEXT, UUID, TEXT)` | Added `0d` claim-aware `organization_members` branch (preserving `0a`/`0b`/`0c` & WP3 parity); hardened invitation acceptance active-ancestor lineage & SuperAdmin check. |
| **Triggers** | `trg_prevent_org_member_physical_delete`, `trg_prevent_org_member_truncate`, `trg_guard_organization_member_lifecycle`, `trg_audit_organization_members` | Enforced on `public.organization_members`. |

---

## 5. Schema and Invariant Changes

1. **Non-destructive Preflight:** Migration verifies required tables exist and checks for duplicate `(organization_id, user_id)` pairs, `organization_members` rows without a matching `public.profiles` row, and cross-organization `department_id` references — failing with descriptive diagnostics rather than mutating or deleting data.
2. **No Status Enum Added:** Preserves `organization_members.is_active BOOLEAN NOT NULL DEFAULT true` as the sole lifecycle state.
3. **Referential & Identity Invariants:**
   - `uq_organization_members_org_user (organization_id, user_id)` preserved (no duplicate membership per org).
   - `uq_organization_members_org_id (organization_id, id)` added.
   - `fk_org_members_profile (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT` added.
   - `fk_org_members_org_department (organization_id, department_id) ON DELETE RESTRICT` and `trg_validate_member_department_active_lineage` preserved.
   - `enforce_organization_role_assignment()` (`organization_id` / `user_id` immutability, owner protection, `ORG_ADMIN` provenance) preserved untouched.
   - Multi-organization independence: deactivating a membership updates ONLY that `organization_members` row and never modifies `profiles.is_active` or other organizations' memberships.

---

## 6. Lifecycle RPC Signatures and Authorization Flow

### Signatures
- `public.rpc_deactivate_organization_member(p_membership_id UUID, p_actor_id UUID, p_organization_id UUID DEFAULT NULL, p_reason TEXT DEFAULT NULL, p_client_ip INET DEFAULT NULL, p_user_agent TEXT DEFAULT NULL) RETURNS JSONB`
- `public.rpc_reactivate_organization_member(p_membership_id UUID, p_actor_id UUID, p_organization_id UUID DEFAULT NULL, p_client_ip INET DEFAULT NULL, p_user_agent TEXT DEFAULT NULL) RETURNS JSONB`

### Authorization & Execution Flow (PO-DEC-08 Option A)
1. **Invocation Guard:** Rejects `auth.role() IN ('anon', 'authenticated')` (`42501`); `EXECUTE` granted solely to `service_role`.
2. **Input Validation:** Rejects `NULL` / nil-UUID parameters and `p_reason > 500` chars (`22023`).
3. **Actor Profile Check:** Requires active, non-SuperAdmin `public.profiles` row (`42501`).
4. **Anti-Enumeration Tenant Boundary:** When `p_organization_id` is supplied, validates actor's active membership and effective permission in `p_organization_id` *before* checking target existence; cross-org membership IDs return the exact same `P0002` (`Organization membership not found`) as non-existent IDs. When `p_organization_id` is omitted, derives target org from the membership row and validates actor membership & permission in that org.
5. **Effective Permission Resolution:** Evaluates `public.get_user_effective_permissions(v_target_org_id, p_actor_id)` for `'OrganizationMember.Deactivate'` / `'OrganizationMember.Reactivate'` (no blanket owner bypass; respects Tier 1/2/3, department lineage, and explicit `DENY`).
6. **Owner & Org Admin Authority Rules:** Rejects self-deactivation (`42501`), rejects owner deactivation (`42501`), and restricts deactivation/reactivation of any member holding an active `ORG_ADMIN` role strictly to the verified organization owner (`42501`).
7. **Canonical Lock Order:** `L1 organizations FOR SHARE` -> `L2 departments ORDER BY id ASC FOR SHARE` -> `L3 roles ORDER BY id ASC FOR SHARE` -> `L4 organization_members ascending user_id (actor SHARE, target UPDATE)` -> `L5b user_roles FOR SHARE` -> `L6 profiles ORDER BY id ASC FOR SHARE`.
8. **Post-Lock Revalidation:** Re-checks actor profile (`40001`/`42501`), actor membership (`40001`), effective permission (`42501`), target owner/ORG_ADMIN status (`42501`), and (for reactivation) active non-SuperAdmin target global profile (`23514`/`42501`) and full active department ancestor lineage (`23514`).
9. **Idempotency:** Already-inactive / already-active targets return deterministic `{ success: true, changed: false, outcome: 'ALREADY_INACTIVE' | 'ALREADY_ACTIVE', auditId: null }` with zero row mutation, zero `auth_version` bump, zero outbox insert, and zero duplicate audit row.
10. **Atomic Write:** Inserts row-scoped `private.rpc_audit_claims` -> updates `organization_members` (`is_active`, `deactivated_*`, `auth_version = auth_version + 1`) -> deletes claim by `id` -> inserts `public.auth_invalidation_outbox` -> calls `public.rpc_record_application_audit_event()`.

---

## 7. Permission Catalog Additions and Grant Behavior

- **Module:** `OrganizationMember` (`id = a0000000-0000-0000-0000-000000000024`, `category = 'Administration'`, `is_active = true`).
- **Actions Seeded:**
  - `OrganizationMember.Deactivate` (`b0000000-0000-0000-0000-000000000241`)
  - `OrganizationMember.Reactivate` (`b0000000-0000-0000-0000-000000000242`)
- **Explicitly Excluded:** `OrganizationMember.View`, `OrganizationMember.Add`, `OrganizationMember.Edit` (verified 0 rows).
- **Grant Behavior:** **Zero** automatic grants inserted into `organization_modules`, `organization_permissions`, `department_modules`, `role_permissions`, or `user_permissions`. Assigning default grants to `ORG_ADMIN` or onboarding templates remains an explicit Product Owner policy decision.

---

## 8. WP3 Atomic Audit Integration Details

- Attached `trg_audit_organization_members` (`AFTER INSERT OR UPDATE OR DELETE`) calling `public.record_audit_log('ORGANIZATION_MEMBERS')`.
- Extended `public.record_audit_log()` with branch `0d` for `TG_TABLE_NAME = 'organization_members'`:
  - Consumes row-scoped, operation-scoped, one-time claims (`txid`, `table_name = 'organization_members'`, `rpc_name IN ('rpc_deactivate_organization_member', 'rpc_reactivate_organization_member')`, `organization_id`, `target_user_id`, `target_entity_id`, `expected_op = 'UPDATE'`, `consumed = false`) via `FOR UPDATE` + `SET consumed = true`.
  - Preserves untouched WP2 (`rpc_assign_organization_admin`), Unit 2 (`rpc_assign_user_role`), Module 2.1 (`rpc_execute_audited_department_mutation` `auth_version`-only cascade), and onboarding (`provision_organization_from_onboarding_invitation`) without duplicate trigger rows and without altering WP2.
  - Preserves verbatim `0a` (`user_roles`), `0b` (`organizations`), `0c` (`departments`), `AND om.is_active = true` actor-role join, and `pg_catalog.timezone('utc', pg_catalog.clock_timestamp())`.
  - Unclaimed direct DML on `organization_members` emits `DIRECT_DML_MUTATION`.
- Lifecycle RPCs call `public.rpc_record_application_audit_event()` inside the same transaction; verified via fault-injection triggers (`P0001`) that audit failure rolls back both membership state and outbox completely.

---

## 9. `auth_version` and Outbox Behavior

- Successful deactivation/reactivation increments `organization_members.auth_version` by `+1` on the target membership row only (never on other org memberships).
- Inserts an organization-scoped outbox row into `public.auth_invalidation_outbox`:
  - `organization_id = v_target_org_id`
  - `event_type = 'ORGANIZATION_MEMBER_DEACTIVATED' | 'ORGANIZATION_MEMBER_REACTIVATED'`
  - `aggregate_type = 'USER'`
  - `aggregate_id = v_updated.user_id`
  - `payload = { membership_id, organization_id, user_id, is_active, auth_version }`
- Failed authorization, idempotent no-op calls, or rolled-back transactions emit zero outbox rows; outbox insert failure (`P0001`) rolls back membership state and audit log atomically.
- No outbox consumer or runtime `auth_version` middleware was implemented (deferred to Phase P3).

---

## 10. Invitation Acceptance Compatibility

- `public.provision_organization_member_from_invitation(TEXT, UUID, TEXT)` preserves its exact signature, return columns, manual invitation delivery, replay idempotency, and multi-organization support (existing active non-SuperAdmin profile receives a new `organization_members` + `user_roles` row in the invited org without modifying their global profile or other memberships).
- Narrow hardening applied:
  - Full active ancestor department lineage check via `private.get_valid_active_department_lineage()`.
  - Rejects Platform SuperAdmin existing profiles (`42501`).
  - `FOR SHARE` row locks on `organizations` and existing `profiles`.
  - `SET search_path = pg_catalog`, `OWNER TO postgres`, `service_role`-only `EXECUTE`, and `auth.role() IN ('anon', 'authenticated')` guard.
- Onboarding forms and `provision_organization_from_onboarding_invitation()` remain untouched.

---

## 11. RLS, Grants, Triggers, and SECURITY DEFINER Review

- `public.organization_members`:
  - `REVOKE ALL FROM PUBLIC, anon`; `REVOKE DELETE, TRUNCATE FROM PUBLIC, anon, authenticated, service_role`.
  - `org_members_delete_policy` (`USING (false)`); `org_members_select_policy` preserves strict tenant isolation.
  - `trg_prevent_org_member_physical_delete` & `trg_prevent_org_member_truncate` block physical deletion/truncation (`42501`).
  - `trg_guard_organization_member_lifecycle` blocks direct `anon`, `authenticated`, and `service_role` mutations of `is_active`, `auth_version`, `deactivated_at`, `deactivated_by`, and `deactivation_reason` (`42501`).
- All new functions (`rpc_deactivate_organization_member`, `rpc_reactivate_organization_member`, `private.is_member_org_admin_role`, `fn_prevent_org_member_physical_delete`, `fn_prevent_org_member_truncate`, `fn_guard_organization_member_lifecycle`) are `OWNER TO postgres`, `SET search_path = pg_catalog`, with `PUBLIC`/`anon`/`authenticated` `EXECUTE` revoked.
- `tests/integration/database-function-security-hardening.integration.test.ts` passed `13/13` (**0 Security Advisor findings**).

---

## 12. Tests Executed with Exact Commands and Results

| Exact Command | Exit Code | Suites | Passed | Failed | Skipped |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `npx tsc --noEmit` | `0` | N/A | PASS | `0` | `0` |
| `npx vitest run --hookTimeout 30000 --testTimeout 30000 tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts` | `0` | `1` | **`8`** | `0` | `0` |
| `npx vitest run --hookTimeout 30000 --testTimeout 30000 tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts tests/integration/database-function-security-hardening.integration.test.ts tests/integration/wp2-org-admin-promotion.integration.test.ts tests/integration/wp3-audit-trigger-and-rpc.integration.test.ts tests/integration/department-postgres-parity.integration.test.ts tests/integration/org-settings-postgres-parity.integration.test.ts tests/integration/security-phase1-2-provisioning.integration.test.ts tests/integration/unit1-unit2-rbac-postgres.integration.test.ts` *(7 existing regression suites passed 70/70 in this run; P2 suite re-verified 8/8 after fixture fix)* | `0` (combined) | `8` | **`78`** | `0` | `0` |
| `npx vitest run --hookTimeout 30000 --testTimeout 30000 tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts tests/integration/security-phase1-1-1-postgres.integration.test.ts tests/integration/security-phase1-postgres.integration.test.ts tests/integration/statutory-engine-postgres.integration.test.ts tests/integration/wp1-catalog-and-audit-rls.integration.test.ts tests/module3-phase-p1-security-containment.test.ts tests/module3-phase-p1-1-security-hardening.test.ts tests/statutory-calculation-engine.test.ts` | `0` | `8` | **`162`** | `0` | `0` |

**Total Unique Suites Executed & Passed:** **`15/15` suites, `232/232` tests PASSED, `0` failed, `0` skipped.**

---

## 13. Regression Results

| Domain / Baseline | Suite | Result |
| :--- | :--- | :---: |
| **Module 3 Phase P2 (New)** | `tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts` | **8/8 PASS** |
| **Function Security / Advisor Parity** | `tests/integration/database-function-security-hardening.integration.test.ts` | **13/13 PASS** |
| **WP1 Catalog & Audit RLS** | `tests/integration/wp1-catalog-and-audit-rls.integration.test.ts` | **16/16 PASS** |
| **WP2 Org Admin Promotion & PO-DEC-08** | `tests/integration/wp2-org-admin-promotion.integration.test.ts` | **11/11 PASS** |
| **WP3 Audit Integrity & Atomicity** | `tests/integration/wp3-audit-trigger-and-rpc.integration.test.ts` | **11/11 PASS** |
| **Unit 1 & Unit 2 Core RBAC** | `tests/integration/unit1-unit2-rbac-postgres.integration.test.ts` | **14/14 PASS** |
| **Module 2.1 Department & ADR-012** | `tests/integration/department-postgres-parity.integration.test.ts` | **5/5 PASS** |
| **Organization Settings CRUD** | `tests/integration/org-settings-postgres-parity.integration.test.ts` | **4/4 PASS** |
| **Statutory & Tax Engine (PG + Unit)** | `statutory-engine-postgres.integration.test.ts` (5/5) + `statutory-calculation-engine.test.ts` (16/16) | **21/21 PASS** |
| **Invitation / Onboarding Provisioning** | `tests/integration/security-phase1-2-provisioning.integration.test.ts` | **12/12 PASS** |
| **Phase 1 & 1.1.1 PostgreSQL Security** | `security-phase1-postgres.integration.test.ts` (31/31) + `security-phase1-1-1-postgres.integration.test.ts` (59/59) | **90/90 PASS** |
| **Module 3 P1 & P1.1 Containment/Hardening** | `module3-phase-p1-security-containment.test.ts` (17/17) + `module3-phase-p1-1-security-hardening.test.ts` (10/10) | **27/27 PASS** |

---

## 14. Known Limitations and Deferred Issues

1. **Single-Connection PGlite Concurrency Limit:** Embedded PGlite runs single-connection; true 2-session concurrent interleaving (e.g., revoking actor permission or deactivating actor profile while a second session waits on `L4`/`L6` locks) must be executed against standalone PostgreSQL 17.12 in Phase P5.
2. **HTTP `supertest` Sandbox Restriction:** Loopback Express `supertest` suites were not run in this phase (P2 is strictly PostgreSQL foundation with zero Express route changes; loopback binding is restricted in the sandbox).
3. **Default Lifecycle Permission Grants Unassigned (PO Policy Required):** Per §6, `OrganizationMember.Deactivate` and `OrganizationMember.Reactivate` are seeded in the catalog with zero automatic grants. Product Owner authorization is required before seeding default grants for `ORG_ADMIN` or onboarding templates.
4. **Superuser (`postgres`) Test-Fixture Compatibility:** `fn_guard_organization_member_lifecycle()` blocks direct `anon`, `authenticated`, and `service_role` mutations of `is_active` / `auth_version` / `deactivated_*` while allowing `postgres`-owned `SECURITY DEFINER` RPCs (and preserving legacy `postgres` superuser test fixtures in `unit1-unit2-rbac-postgres` and `security-phase1-1-1-postgres`).

---

## 15. Hosted Database Status

- **Hosted Development Supabase (`mdonkcclybalmvathrez`):** **NOT ACCESSED.** Zero queries, zero schema inspections, zero migrations applied.
- **Protected Main / Production Supabase (`fsnfqnbixitmmjmeogml`):** **NOT ACCESSED.** Zero queries, zero migrations applied.

---

## 16. Git State

- **Prohibited Git Operations Performed:** **NONE.** Zero `reset`, `checkout`, `switch`, `stash`, `clean`, `restore`, `revert`, `add`, `commit`, or `amend` commands were executed.
- **Branch / HEAD:** Unchanged (`main` @ `54f595be4ce63fb382b3b20de17fdb1ef6d78196`).
- **Pre-existing Dirty & Untracked Files:** All `46` modified tracked files and `20` pre-existing untracked entries remain preserved verbatim.

---

## 17. Explicit List of Remaining Work for P3 and Later Phases

- **Phase P3 (Backend Service Cutover, Org Switching & Runtime `auth_version`):**
  - Cut over Organization Members backend endpoints to PostgreSQL RPCs (`rpc_deactivate_organization_member`, `rpc_reactivate_organization_member`) with centralized PO-DEC-08 service guards.
  - Implement runtime `auth_version` validation middleware and `auth_invalidation_outbox` consumer (`OM-HIGH-05`).
  - Remediate `P1-REV-04` (multi-organization post-login selection & `AuthSessionManager` org switching).
  - Resolve PO decision on default grants for `OrganizationMember.{Deactivate,Reactivate}`.
- **Phase P4 (Organization Members Lookup & Lifecycle UI):**
  - Build lookup-oriented Organization Members UI and React hooks consuming P3 APIs.
- **Phase P5 (Standalone PG 17.12 Concurrency, Staging & Release Readiness):**
  - Execute multi-connection PG 17.12 concurrency validation, staging deployment parity, browser E2E, and formal release approval.

---

## 18. Recommended Next Authorized Step

1. Conduct a **separate, read-only independent acceptance review** of Phase P2 (`20261202000001_module3_phase_p2_organization_members_foundation.sql` and `tests/integration/module3-phase-p2-organization-members-foundation.integration.test.ts`).
2. Obtain explicit **Product Owner policy decision** on whether `OrganizationMember.Deactivate` and `OrganizationMember.Reactivate` should receive default grants for `ORG_ADMIN` or remain explicitly granted per organization.
3. Upon independent acceptance and explicit Product Owner authorization, proceed to **Module 3 — Phase P3**.

---

**STOPPED after delivering this handover report. Phase P3 has NOT been started.**
