# PAYPULSE — INDEPENDENT WP2 SECURITY REVIEW & ADVERSARIAL VERIFICATION

**Document Reference:** `PAYPULSE_WP2_INDEPENDENT_SECURITY_REVIEW.md`  
**Date:** November 27, 2026  
**Project:** PayPulse (JK Payroll)  
**Repository:** `C:\Users\HP_06\.gemini\antigravity-ide\scratch\jk-payroll` (`main` @ `c0576a40e90adfd0e0b19d99357c220523f6a9a7`)  
**Review Target:** WP2 — Dedicated Organization Admin Promotion Workflow (`PO-DEC-05` Option A & `PO-DEC-05b`)  
**Development Database Reference:** `mdonkcclybalmvathrez` (`Jk-Auth`, PostgreSQL `17.12`) *(Zero remote commands executed in this review)*  
**Protected Main Database:** `fsnfqnbixitmmjmeogml` *(STRICTLY UNTOUCHED — ZERO ACCESS)*  
**Review Mode:** Strictly Read-Only Independent Adversarial Security Audit

---

## 1. Executive Verdict

### Verdict: **`PASS WITH QUALIFICATIONS`**

**Justification:**

Independent, adversarial code and SQL inspection confirms that WP2 enforces the approved `PO-DEC-05` Option A and `PO-DEC-05b` policy across normal and hostile client-originating attack paths:
- Ordinary `authenticated` and `anon` callers cannot invoke `public.rpc_assign_organization_admin()`, cannot forge `private.rpc_role_promotion_claims`, and cannot bypass `enforce_organization_role_assignment()` via direct DML or `rpc_assign_user_role()`.
- The Express route `POST /api/user-roles/promote-org-admin` derives `actorId` and `organizationId` exclusively from verified server-side auth context, enforces `requireOrganizationOwner`, rejects extra body fields with `.strict()`, and sanitizes `5xx` database errors.
- Owner invariants (`uq_organization_members_single_owner`, `enforce_organization_role_assignment()` `DELETE`/`UPDATE` guards, `is_owner = false` predicate) remain intact.

However, **four confirmed security/integrity qualifications** prevent an unqualified `PASS`:
1. **`WP2-REV-01` (HIGH — Architectural Trust Boundary):** `public.rpc_assign_organization_admin()` executes under `service_role` (where `auth.uid()` is `NULL`) and trusts the caller-supplied `p_actor_id` parameter. PostgreSQL enforces owner *state* for `p_actor_id`, but **cannot independently authenticate the human actor**; a compromised backend endpoint or leaked `service_role` key can impersonate any organization owner by passing their UUID as `p_actor_id`.
2. **`WP2-REV-02` (MEDIUM — Post-Lock Actor Profile TOCTOU & Untested Races):** `rpc_assign_organization_admin()` validates the actor's `public.profiles` (`is_active`, `is_super_admin`) only pre-lock (`L129-L137`) and never locks or re-verifies the actor's `profiles` row post-lock; additionally, 5 important concurrency races (profile deactivation, org suspension, role deactivation, ancestor department deactivation, owner department change) were not executed in `test-wp2-concurrency.mjs`.
3. **`WP2-REV-03` (MEDIUM — Duplicate Unattributed Audit Row):** `public.record_audit_log()` (`20261119000011:L59-L269`), attached to `public.user_roles` via `trg_audit_user_roles`, does **not** check `private.rpc_audit_claims`. Every promotion therefore writes **two** rows to `public.audit_logs`: an unattributed `SYSTEM` (`actor_id = NULL`, `event_code = NULL`, `module_id = 'USER_ROLES'`) trigger row plus the canonical `ORGANIZATION_ADMIN_ASSIGNED` row.
4. **`WP2-REV-04` (MEDIUM — Non-Production Stale Membership Cache):** In `NODE_ENV !== 'production'`, `validateUserOrganizationMembership()` caches `organization_members` in process-local `db.organizationMembers` with no TTL/invalidation (though PostgreSQL `rpc_assign_organization_admin()` still revalidates live DB state).

**Production / Main Cutover (`fsnfqnbixitmmjmeogml`) remains `NOT APPROVED`.**

---

## 2. Threat Model and Trust Boundaries

```
[Human User / Browser]
   │  Untrusted: localStorage (isOrganizationOwner), request body, X-Organization-Id header, client IP headers
   ▼
[React Frontend: UserRoleMain / UserRoleTableRow]   <── UX Visibility ONLY (NOT a security boundary)
   │  Bearer JWT (Supabase Auth in prod; local HS256 JWT allowed only in dev/test)
   ▼
[Express API: authMiddleware -> requireOrganizationOwner -> userRoleController -> roleService]
   │  TRUSTED AUTHENTICATION BROKER:
   │   - Verifies JWT & resolves userId, active organization, and membership.isOwner
   │   - Derives p_actor_id = req.user.userId and p_organization_id = req.user.organizationId
   │   - Holds Supabase service_role credential (BYPASSRLS)
   ▼
[Supabase Service-Role Client -> PostgREST -> public.rpc_assign_organization_admin()]
   │  DATABASE POLICY BOUNDARY (SECURITY DEFINER, OWNER=postgres, search_path=pg_catalog):
   │   - auth.uid() is NULL under service_role; trusts p_actor_id from service_role caller
   │   - Enforces owner membership state, target eligibility, lock order, drift checks
   │   - Inserts/deletes owner-only private.rpc_role_promotion_claims & private.rpc_audit_claims
   ▼
[PostgreSQL Tables & Triggers]
   - public.organization_members & public.user_roles (trg_phase31b_* -> enforce_organization_role_assignment())
   - public.user_roles (trg_audit_user_roles -> record_audit_log('USER_ROLES'))
   - public.auth_invalidation_outbox & public.audit_logs (append-only, immutable)
```

---

## 3. Findings Summary

| Finding ID | Severity | Status | Affected Security Boundary | DB-Enforced or Backend-Dependent | Requires New PO Decision? |
| :--- | :---: | :---: | :--- | :---: | :---: |
| **`WP2-REV-01`** | **HIGH** | **CONFIRMED** | Service-role RPC trust boundary (`p_actor_id` actor spoofing) | **Backend-dependent** (human identity); DB checks state for supplied UUID | **Yes** (if changing `DESIGN_V7.md §8.12.1` from `service_role` + `p_actor_id` to `authenticated` + `auth.uid()`) |
| **`WP2-REV-02`** | **MEDIUM** | **CONFIRMED** | PostgreSQL RPC concurrency / post-lock actor profile check | **Database-enforced** (gap in `rpc_assign_organization_admin`) | **No** (hardening fix within approved policy) |
| **`WP2-REV-03`** | **MEDIUM** | **CONFIRMED** | Audit trigger deduplication (`record_audit_log` vs. `rpc_audit_claims`) | **Database-enforced** (`trg_audit_user_roles` / `record_audit_log`) | **No** (aligns with Unit 1 / WP3 audit architecture) |
| **`WP2-REV-04`** | **MEDIUM** | **CONFIRMED** | Non-production backend membership cache staleness | **Backend-dependent** (PG RPC still fails closed) | **No** (implementation hardening) |
| **`WP2-REV-05`** | **LOW** | **CONFIRMED** | Frontend/API list refresh & `switchOrganization()` owner flag | **Backend/Frontend UX** (no auth bypass) | **No** |
| **`WP2-REV-06`** | **INFORMATIONAL** | **CONFIRMED** | Pre-existing out-of-scope dependencies (`supabase/.temp/project-ref`, `auth.service.ts:refreshToken`) | Operational / Pre-existing auth dependency | **No** (separate operational/auth remediation) |

---

### Detailed Findings

#### Finding `WP2-REV-01`
- **Severity:** `HIGH`
- **Status:** `CONFIRMED`
- **Affected Security Boundary:** Database RPC actor authentication boundary (`public.rpc_assign_organization_admin`)
- **Exact File & Line Range:** `supabase/migrations/20261127000003_wp2_organization_admin_promotion_rpc.sql:L63-L74, L114-L155, L461-L463`; `src/server/db/supabase.ts:L52`; `src/features/roles/role.service.ts:L696-L702`
- **Attack Preconditions:** Either (a) a compromised/leaked `SUPABASE_SERVICE_ROLE_KEY`, or (b) a future/compromised backend endpoint that calls `rpc_assign_organization_admin()` with a caller-influenced `p_actor_id`.
- **Reproducible Attack Sequence (Conceptual — NOT Executed on Hosted DB):**
  1. Caller authenticates to PostgREST using `SUPABASE_SERVICE_ROLE_KEY` (no end-user JWT; `auth.uid()` is `NULL`, `auth.role()` is `'service_role'`).
  2. Caller queries `organization_members` (possible because `service_role` has `BYPASSRLS`) to obtain the `user_id` of Org A's real owner (`U_OWNER`).
  3. Caller invokes `POST /rest/v1/rpc/rpc_assign_organization_admin` with `p_actor_id = U_OWNER`, `p_organization_id = ORG_A`, `p_target_user_id = U_ATTACKER`, `p_role_id = R_ORG_ADMIN_A`.
  4. `rpc_assign_organization_admin()` verifies `U_OWNER` is an active owner, inserts a valid `private.rpc_role_promotion_claims` row, promotes `U_ATTACKER` to `ORG_ADMIN`, and records `U_OWNER` as the `audit_logs.actor_id`.
- **Expected Secure Behavior:** Ideally, database-layer actor authentication is bound to an unforgeable per-request end-user identity (`auth.uid()` from a verified Supabase JWT), or the trusted-backend boundary and `service_role` blast radius are explicitly documented and strictly isolated.
- **Actual Behavior Demonstrated by Evidence:** `rpc_assign_organization_admin()` trusts `p_actor_id` passed by `service_role`. It cannot independently verify that `U_OWNER` actually authenticated the request.
- **Impact:** Full owner impersonation and forged audit attribution (`actor_id = U_OWNER`) if `service_role` is compromised or misused by another backend route. Zero impact from ordinary unprivileged `authenticated` or `anon` clients (which are blocked at `REVOKE EXECUTE` and `auth.role()`).
- **Enforcement Layer:** Human actor authentication is **backend-dependent**; owner *state* validation is **database-enforced**.
- **Recommended Remediation Direction:** (1) Explicitly document `service_role` as a Tier-0 trusted broker in security governance; (2) enforce static/CI lint rules prohibiting any other route from calling `rpc_assign_organization_admin`; (3) if independent DB-level human-actor binding is desired, evaluate executing the RPC via a user-scoped JWT client (`auth.uid()` as actor instead of `p_actor_id`) — **this requires a Product Owner / Architecture decision** because `DESIGN_V7.md §8.12.1` explicitly specifies `service_role`-only + `p_actor_id`.

---

#### Finding `WP2-REV-02`
- **Severity:** `MEDIUM`
- **Status:** `CONFIRMED`
- **Affected Security Boundary:** PostgreSQL RPC concurrency & post-lock drift verification
- **Exact File & Line Range:** `supabase/migrations/20261127000003_wp2_organization_admin_promotion_rpc.sql:L129-L137` (pre-lock actor profile check), `L246-L285` (L4 locks & post-lock owner check), `L310-L322` (post-lock target profile check — actor omitted); `scripts/local-pg17/test-wp2-concurrency.mjs`
- **Attack Preconditions:** Concurrent transaction deactivating the owner's `public.profiles` row (`is_active = false`) while `rpc_assign_organization_admin()` is between pre-lock (`L129`) and lock acquisition (`L247`).
- **Reproducible Counterexample:**
  1. Session A enters `rpc_assign_organization_admin()`, reads owner's `profiles.is_active = true` at `L129-L133`.
  2. Session B commits `UPDATE public.profiles SET is_active = false WHERE id = U_OWNER;` (leaving `organization_members.is_active = true`).
  3. Session A acquires L1–L5b locks (`organization_members` only, NOT `profiles`), runs post-lock `organization_members` check (`L267-L278` — passes because `om.is_active` is unchanged), never re-checks `public.profiles` for `p_actor_id`, and commits the promotion on behalf of a deactivated profile.
- **Expected Secure Behavior:** Lock `public.profiles` (`FOR SHARE` in ascending `id` order for actor and target) or re-verify `public.profiles` (`is_active = true AND is_super_admin = false`) for `p_actor_id` post-lock, raising `40001` on drift.
- **Actual Behavior Demonstrated by Evidence:** Only target `public.profiles` is re-checked post-lock (`L310-L322`); actor `public.profiles` is not.
- **Impact:** Narrow TOCTOU race window allowing an in-flight promotion to commit after the owner's profile is deactivated.
- **Enforcement Layer:** Database-enforced (`rpc_assign_organization_admin`).
- **Recommended Remediation Direction:** Add `FOR SHARE` lock on `public.profiles` (ascending `id` for `p_actor_id`, `p_target_user_id`) and post-lock `profiles` re-verification for `p_actor_id`, plus add concurrency tests for actor/target profile deactivation, org suspension, role deactivation, and ancestor department deactivation.
- **Requires New PO Decision?** `No`.

---

#### Finding `WP2-REV-03`
- **Severity:** `MEDIUM`
- **Status:** `CONFIRMED`
- **Affected Security Boundary:** Audit trail integrity & single-event attribution
- **Exact File & Line Range:** `supabase/migrations/20261104000004_attach_audit_triggers.sql:L28-L32`; `supabase/migrations/20261119000011_harden_audit_attribution_and_integrity.sql:L59-L269` (`L214-L219` `SYSTEM` fallback); `supabase/migrations/20261127000003_wp2_organization_admin_promotion_rpc.sql:L370-L372, L391-L401, L410-L412, L437-L450`; `tests/integration/wp2-org-admin-promotion.integration.test.ts:L212-L216`
- **Attack Preconditions:** None — occurs on every normal `rpc_assign_organization_admin()` promotion (and similarly on `rpc_assign_user_role()`).
- **Concrete Counterexample:**
  1. `rpc_assign_organization_admin()` inserts `(v_txid, 'user_roles', 'rpc_assign_organization_admin')` into `private.rpc_audit_claims` (`L370-L372`).
  2. `UPDATE public.user_roles ...` (`L391-L396`) fires `AFTER UPDATE` trigger `trg_audit_user_roles` -> `public.record_audit_log('USER_ROLES')`.
  3. Because `record_audit_log()` (`20261119000011:L59-L269`) never queries `private.rpc_audit_claims`, and `auth.uid()` is `NULL` under `service_role`, `record_audit_log()` falls through to `L214-L219` and inserts an immutable `audit_logs` row with `actor_id = NULL`, `actor_name = 'System / Automated'`, `actor_type = 'SYSTEM'`, `module_id = 'USER_ROLES'`, `event_code = NULL`.
  4. `rpc_assign_organization_admin()` then inserts the canonical `ORGANIZATION_ADMIN_ASSIGNED` row (`L437-L450`).
- **Expected Secure Behavior:** Exactly one authoritative, owner-attributed `audit_logs` record (`ORGANIZATION_ADMIN_ASSIGNED`) per promotion; trigger-level `record_audit_log()` suppresses duplicate logging when a valid `private.rpc_audit_claims` row exists for `(pg_current_xact_id(), TG_TABLE_NAME)`.
- **Actual Behavior Demonstrated by Evidence:** Two `audit_logs` rows are written per promotion (one unattributed `SYSTEM` noise row + one canonical `ORGANIZATION_ADMIN_ASSIGNED` row). WP2 tests missed this because `wp2-org-admin-promotion.integration.test.ts:L213` filtered `WHERE event_code = 'ORGANIZATION_ADMIN_ASSIGNED'`.
- **Impact:** Audit log pollution with misleading `SYSTEM` / `actor_id = NULL` mutation entries for every owner-initiated promotion; weakens forensic signal-to-noise ratio (does not lose the canonical owner-attributed record).
- **Enforcement Layer:** Database-enforced (`public.record_audit_log()`).
- **Recommended Remediation Direction:** Update `public.record_audit_log()` (as part of WP3 audit alignment) to skip trigger insertion when a matching `(pg_current_xact_id(), TG_TABLE_NAME)` row exists in `private.rpc_audit_claims`.
- **Requires New PO Decision?** `No`.

---

#### Finding `WP2-REV-04`
- **Severity:** `MEDIUM`
- **Status:** `CONFIRMED`
- **Affected Security Boundary:** Backend authorization freshness in non-production (`development`) environments
- **Exact File & Line Range:** `src/features/organizations/organization-context.service.ts:L146-L147, L174, L192-L205, L232`; `src/server/middleware/auth.middleware.ts:L181, L272-L294`
- **Attack Preconditions:** Backend running with `NODE_ENV !== 'production'` (e.g., `development` against `mdonkcclybalmvathrez`); an owner's membership or profile is subsequently modified/deactivated in PostgreSQL without restarting the Node.js process.
- **Concrete Counterexample:**
  1. Owner authenticates once -> `validateUserOrganizationMembership()` fetches from Supabase and caches in `db.organizationMembers` (`L232`) with no TTL or invalidation.
  2. Membership is deactivated or altered in PostgreSQL.
  3. Next request hits `validateUserOrganizationMembership()` (`L192-L205`), which returns the stale `localMember` (`isOwner: true, isActive: true`), passing `authMiddleware` and `requireOrganizationOwner`.
  4. When the request reaches `rpc_assign_organization_admin()` in PostgreSQL, PostgreSQL revalidates live DB state and rejects the promotion (`42501`).
- **Expected Secure Behavior:** Membership and owner status should be read fresh from PostgreSQL (or invalidated via `auth_version` / outbox) in live development mode just as in production.
- **Actual Behavior Demonstrated by Evidence:** Production (`NODE_ENV === 'production'`) bypasses `db.organizationMembers` and queries PostgreSQL on every request (`L192`); development mode caches indefinitely in memory, relying on PostgreSQL RPC as the final backstop.
- **Impact:** Stale middleware authorization in development mode (mitigated for promotion writes by PostgreSQL `rpc_assign_organization_admin()`).
- **Enforcement Layer:** Backend-dependent middleware; database-enforced backstop on RPC execution.
- **Recommended Remediation Direction:** Bypass process-local `db` cache whenever a real Supabase client is active (not only when `NODE_ENV === 'production'`).
- **Requires New PO Decision?** `No`.

---

#### Finding `WP2-REV-05`
- **Severity:** `LOW`
- **Status:** `CONFIRMED`
- **Affected Security Boundary:** Frontend state synchronization after promotion / organization switch
- **Exact File & Line Range:** `src/features/roles/user-role.controller.ts:L43`; `src/features/roles/role.service.ts:L414, L696-L702`; `src/features/auth/auth.service.ts:L498-L505`; `src/features/roles/components/UserRoleMain.tsx:L131`
- **Attack Preconditions:** Live Supabase-backed deployment where `GET /api/user-roles` serves in-memory `db.getUserRoles()` while `POST /api/user-roles/promote-org-admin` mutates PostgreSQL via RPC; or user invokes `POST /api/auth/switch-organization`.
- **Actual Behavior Demonstrated by Evidence:**
  1. `roleService.promoteOrganizationAdmin()` updates PostgreSQL via RPC without updating in-memory `db.userRoles`, and `GET /api/user-roles` reads only `db.getUserRoles()`, so `refetch()` in `UserRoleMain.tsx:L131` can display stale role data in live mode.
  2. `authService.switchOrganization()` (`auth.service.ts:L498-L505`) omits `isOrganizationOwner` in the returned `user` object (unlike `resolveUserSession()` at `L358`).
- **Impact:** Stale UI display only; zero authorization bypass.
- **Enforcement Layer:** Frontend/API UX layer.
- **Recommended Remediation Direction:** Include `isOrganizationOwner` in `switchOrganization()` response and align `GET /api/user-roles` with PostgreSQL reads in live mode.
- **Requires New PO Decision?** `No`.

---

#### Finding `WP2-REV-06`
- **Severity:** `INFORMATIONAL`
- **Status:** `CONFIRMED` *(Pre-Existing, Outside WP2 Scope)*
- **Affected Security Boundary:** Operational target isolation & legacy local JWT refresh
- **Exact File & Line Range:** `supabase/.temp/project-ref` (`fsnfqnbixitmmjmeogml`); `src/features/auth/auth.service.ts:L528-L548`
- **Actual Behavior Demonstrated by Evidence:**
  1. `supabase/.temp/project-ref` remains linked to protected main `fsnfqnbixitmmjmeogml` (any unguarded `supabase db ... --remote` without `=mdonkcclybalmvathrez` would target main).
  2. Pre-existing `authService.refreshToken()` (`L528-L548`) base64-decodes `token` without verifying the JWT signature when `refreshToken` is omitted (only reachable if local refresh flow is used; does not affect Supabase Auth refresh tokens).
- **Recommended Remediation Direction:** Track separately under operational hygiene and auth-hardening backlogs.
- **Requires New PO Decision?** `No`.

---

## 4. Actor-Spoofing Assessment (Security Review A)

**Direct Answer:** **YES — a `service_role` caller CAN impersonate an organization owner through `p_actor_id`.**  
Because `public.rpc_assign_organization_admin()` is granted to `service_role` (`20261127000003:L463`) and `auth.uid()` is `NULL` on `service_role` PostgREST calls, PostgreSQL has no independent cryptographic proof of the human caller and relies on the Express backend to supply the true authenticated `user.userId` as `p_actor_id`.

| Adversarial Scenario | Technically Possible? | Preventing Layer(s) | Exact Code / SQL Evidence | Depends on Trusted Backend? | Independently Enforced in PostgreSQL? |
| :--- | :---: | :--- | :--- | :---: | :---: |
| **1. Ordinary member submits own UUID as `p_actor_id`** | **NO** (via API or PostgREST) | PostgREST: `REVOKE EXECUTE` + `auth.role()` guard; API: `.strict()` schema rejects `p_actor_id` + `requireOrganizationOwner` + RPC owner check | `20261127000003:L114,L146-L155,L462`; `role.schema.ts:L83-L87`; `rbac.guard.ts:L159` | No (even if passed to RPC, PG rejects non-owner with `42501`) | **YES** |
| **2. Ordinary member submits real owner's UUID as `p_actor_id`** | **NO** (via API or PostgREST) | PostgREST: `REVOKE EXECUTE` + `auth.role()` guard; API: `.strict()` schema rejects `p_actor_id`, controller derives `actorId = req.user.userId`, `requireOrganizationOwner` rejects `403` | `20261127000003:L114,L462`; `role.schema.ts:L83-L87`; `user-role.controller.ts:L274,L305`; `rbac.guard.ts:L159` | **YES** for API path; **NO** for direct PostgREST | Direct PostgREST: **YES**; via `service_role`: **NO** |
| **3. `ORG_ADMIN` submits real owner's UUID** | **NO** (via API or PostgREST) | Same as Scenario 2 (`isOrganizationOwner` is `false` for non-owner `ORG_ADMIN`) | `auth.middleware.ts:L294`; `rbac.guard.ts:L159`; `user-role.controller.ts:L274,L305` | **YES** for API path | Direct PostgREST: **YES**; via `service_role`: **NO** |
| **4. Authenticated user modifies request body to supply `actorId`, `organizationId`, `isOwner`** | **NO** | `promoteOrgAdminSchema.strict()` rejects unknown keys (`400`); controller ignores body for `actorId`/`organizationId` | `role.schema.ts:L83-L87`; `user-role.controller.ts:L283,L293,L304-L305` | **YES** (controller/schema) | N/A (HTTP layer) |
| **5. A second backend route invokes RPC with a different `p_actor_id`** | **YES** (if such a route were introduced; **0 exist today**) | None in PostgreSQL if that route supplies the real owner's UUID via `service_role` | Full-repo grep confirms only `role.service.ts:L696` calls `rpc_assign_organization_admin` | **YES** | **NO** (see `WP2-REV-01`) |
| **6. Leaked `service_role` credential invokes RPC directly with owner's UUID** | **YES** | None in PostgreSQL (RPC accepts `p_actor_id` and sees `auth.role() = 'service_role'`) | `20261127000003:L67,L114-L155,L463` | **YES** (key secrecy) | **NO** (see `WP2-REV-01`) |

---

## 5. Claim-Integrity Assessment (Security Review B)

Inspected `private.rpc_role_promotion_claims` (`20261126000002:L312-L326`), `enforce_organization_role_assignment()` (`20261126000002:L570-L606`), and `rpc_assign_organization_admin()` (`20261127000003:L374-L413`):

1. **Direct insert by `authenticated` or `service_role`:** **BLOCKED.** `REVOKE ALL ON TABLE private.rpc_role_promotion_claims FROM PUBLIC, anon, authenticated, service_role;` (`20261126000002:L326`). Only `postgres`-owned `SECURITY DEFINER` functions can insert/update/delete rows.
2. **Transaction-bound & field-bound:** Primary key `(txid, organization_id, target_user_id, target_role_id)` with `txid = pg_catalog.pg_current_xact_id()`, `CHECK (actor_user_id <> target_user_id)`, `CHECK (rpc_name IN ('rpc_assign_organization_admin', 'rpc_assign_user_role'))`, and sequential one-time flags `om_consumed` -> `ur_consumed`.
3. **Trigger validation completeness:** `enforce_organization_role_assignment()` validates `txid`, `organization_id`, `target_user_id`, `target_role_id`, `rpc_name = 'rpc_assign_organization_admin'` (`v_allowed_promo_rpc`), `actor_user_id <> NEW.user_id`, `om_consumed = false AND ur_consumed = false` on `organization_members`, and `om_consumed = true AND ur_consumed = false` (plus active synced `organization_members` row) on `user_roles`.
4. **Replay / leak prevention:** Deleted before commit (`20261127000003:L404-L408`); any transaction failure automatically rolls back the `INSERT` via MVCC. Cross-org, cross-user, cross-role, and post-commit reuse are all impossible.
5. **Search-path safety:** Both `rpc_assign_organization_admin()` (`L73`) and `enforce_organization_role_assignment()` (`20261126000002:L340`) set `SET search_path = pg_catalog` and schema-qualify all table/function references.
6. **Residual Caveat:** Claims are unforgeable via direct SQL, but a `service_role` caller can still cause `rpc_assign_organization_admin()` to mint a legitimate claim by spoofing `p_actor_id` (`WP2-REV-01`).

---

## 6. Direct-Write and Generic-Role Bypass Assessment (Security Review C)

| Bypass Path | Blocked? | Enforcing Layer(s) | Exact Evidence |
| :--- | :---: | :--- | :--- |
| Direct `authenticated` `INSERT`/`UPDATE` on `organization_members` or `user_roles` | **YES** | **Database** (RLS `is_assignable_organization_role` + `enforce_organization_role_assignment()` trigger `42501`) | `20261121153500:L286-L338`; `20261126000002:L518-L611` |
| Direct `service_role` `INSERT`/`UPDATE` to `ORG_ADMIN` or `is_owner = true` | **YES** | **Database** (`BEFORE INSERT OR UPDATE OR DELETE` trigger fires even under `BYPASSRLS`; rejects unclaimed writes with `42501`) | `20261126000002:L363-L611, L652-L660` |
| `public.rpc_assign_user_role()` with `ORG_ADMIN` role (even by owner) | **YES** | **Database** (`private.is_assignable_organization_role()` permanently rejects with `23514`; trigger `v_allowed_promo_rpc` rejects `rpc_assign_user_role`) | `20261126000002:L353, L1073-L1075` |
| `POST /api/user-roles` or `PUT /api/user-roles/:id` with `ORG_ADMIN` | **YES** | **Backend** (`assertRoleCanBeAssigned()` -> `isProtectedOrganizationRoleCode()`) + **Database** trigger | `src/features/roles/role.service.ts:L10-L16`; `src/shared/constants/role-security.ts:L5-L22` |
| Self-promotion by ordinary member or owner | **YES** | **Backend** (`requireOrganizationOwner`) + **Database** (`p_actor_id = p_target_user_id` -> `42501` + `chk_promo_claim_no_self`) | `20261127000003:L140-L143`; `20261126000002:L323` |
| Ownership transfer / duplicate owner / owner demotion or deletion | **YES** | **Database** (`uq_organization_members_single_owner`, `enforce_organization_role_assignment()` `READ-03` guards `42501`, `AND is_owner = false` predicate) | `20261126000002:L364-L411, L456-L489, L647-L649`; `20261127000003:L387` |
| Offline `db.promoteOrganizationAdmin()` fallback in production | **YES** | **Backend** (`ENV.NODE_ENV !== 'production'` + `Offline Test Isolation Error` check; fails closed `503` in production) | `src/features/roles/role.service.ts:L647-L662` |

---

## 7. Owner Invariant and Concurrency Assessment (Security Review D)

- **Lock Ordering:** `L1` `organizations FOR SHARE` -> `L2` `departments ORDER BY id ASC FOR SHARE` -> `L3` `roles ORDER BY id ASC FOR SHARE` -> `L4` `organization_members` ascending `user_id` (owner `FOR SHARE`, target `FOR UPDATE`) -> `L5b` target `user_roles FOR UPDATE` (`20261127000003:L217-L264`). Matches canonical Lock Matrix §4.3 Row 4 and prevents AB-BA deadlocks across concurrent promotions.
- **Verified Races (`scripts/local-pg17/test-wp2-concurrency.mjs`):** (1) Same member x2, (2) Different eligible members, (3) Target membership deactivation, (4) Conflicting `rpc_assign_user_role()`, (5) Target department change.
- **Missing / Untested Concurrency Races:**
  1. **Actor `profiles.is_active = false` during promotion** — **confirmed gap** (`WP2-REV-02`, not locked or re-checked post-lock).
  2. **Target `profiles.is_active = false` during promotion** — re-checked post-lock (`L310-L318`), but not locked `FOR SHARE` and **not tested** in `test-wp2-concurrency.mjs`.
  3. **Organization suspension/expiration** (`organizations.status = 'Suspended'`) racing with promotion — protected by L1 `FOR SHARE`, **not tested** concurrently.
  4. **Target `ORG_ADMIN` role deactivation** (`roles.is_active = false`) racing with promotion — protected by L3 `FOR SHARE` + `L331-L341`, **not tested** concurrently.
  5. **Ancestor department deactivation** (`departments.is_active = false`) or **owner department change** racing with promotion — protected by L2 `FOR SHARE` + post-lock lineage checks (`L280-L284, L324-L328`), **not tested** concurrently.

---

## 8. Stale Authorization Assessment (Security Review E)

- **Frontend (`localStorage.currentUser.isOrganizationOwner`):** Client-modifiable and potentially stale after org switch (`WP2-REV-05`). **Harmless UI visibility only** — never trusted by the backend or PostgreSQL.
- **JWT Payload:** `isOrganizationOwner` is **not** embedded in the JWT (`generateTestToken` in `auth.middleware.ts:L30-L60` does not carry `isOrganizationOwner`).
- **Backend Per-Request Revalidation:**
  - In **production (`NODE_ENV === 'production'`)**: `authMiddleware` -> `resolveOrganizationContext()` -> `validateUserOrganizationMembership()` queries PostgreSQL `organization_members` fresh on every request (`organization-context.service.ts:L192-L243`).
  - In **development (`NODE_ENV !== 'production'`)**: Process-local `db.organizationMembers` caches the first lookup indefinitely (`WP2-REV-04`), creating middleware staleness until restart — **but** PostgreSQL `rpc_assign_organization_admin()` always revalidates live DB state before writing.

---

## 9. Audit and Atomicity Assessment (Security Review F)

- **Audit Claim Protection:** `private.rpc_audit_claims` has `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role;` (`20261126000001:L48`).
- **Single-Event Guarantee:** **NOT MET** — confirmed finding `WP2-REV-03` (`trg_audit_user_roles` -> `record_audit_log()` writes a duplicate unattributed `SYSTEM` row alongside the canonical `ORGANIZATION_ADMIN_ASSIGNED` row).
- **Atomicity:** All writes (`organization_members`, `user_roles`, `auth_invalidation_outbox`, `audit_logs`) execute inside the single PL/pgSQL transaction of `rpc_assign_organization_admin()`. Audit-failure rollback is verified in `wp2-org-admin-promotion.integration.test.ts:L423-L469`; outbox-failure rollback is guaranteed by PostgreSQL transaction semantics (though not individually unit-tested).
- **`p_client_ip`:** Derived from `extractTrustedIp(req)` (`audit-logs.service.ts:L43-L56`), which ignores `X-Forwarded-For` unless `TRUST_PROXY=true` / Express `trust proxy` is explicitly configured; used strictly as audit metadata, never for authorization.
- **Idempotency:** Duplicate promotion returns `{ success: true, changed: false }` (`L351-L358`) without writing redundant `user_roles`, outbox, or `audit_logs` rows.

---

## 10. API and Frontend Assessment (Security Review G)

- **Middleware Chain:** `userRoleRoutes.use(authenticateJwt)` (`user-role.routes.ts:L15`) -> `userRoleRoutes.post('/promote-org-admin', requireOrganizationOwner, ...)` (`L18-L20`). No alternate route reaches `userRoleController.promoteOrganizationAdmin()` or `roleService.promoteOrganizationAdmin()`.
- **Request Handling:** `promoteOrgAdminSchema.strict()` (`role.schema.ts:L83-L87`) rejects extra/spoofed fields (`400`); `actorId` and `organizationId` come strictly from `req.user`; cross-org `X-Organization-Id` headers are blocked by `resolveOrganizationContext()` + `requireOrganizationOwner` (`403`).
- **Error Sanitization:** `mapPromotionRpcError()` (`role.service.ts:L718-L778`) and controller catch (`user-role.controller.ts:L318-L329`) suppress raw PostgreSQL error details on `5xx` responses.
- **Frontend Safeguards:** `UserRoleMain.tsx` enforces confirmation dialog identifying target member (`userName`, `userEmail`, `roleName`), `isPromoting` duplicate-submission guard, common `toast` notifications, and hides the action from non-owner `ORG_ADMIN`, regular members, and SuperAdmins (with UX staleness caveat `WP2-REV-05`).

---

## 11. Evidence Limitations

1. **No Remote Database Queries Executed:** Per §2–§3 of this review authorization, zero remote commands were executed against `mdonkcclybalmvathrez` or `fsnfqnbixitmmjmeogml`. Live hosted `mdonkcclybalmvathrez` migration ledger parity (`36/36`), runtime trigger list, and live PG 17.12 execution are therefore **NOT INDEPENDENTLY RE-VERIFIED** in this read-only pass (only local SQL, code, and test artifacts were independently audited).
2. **Active Exploit Tests Not Executed:** Conceptual attack sequences (`WP2-REV-01`, `WP2-REV-02`, `WP2-REV-03`) were proven by static SQL/code trace rather than live execution against hosted `mdonkcclybalmvathrez`.
3. **Outbox-Failure Rollback:** Verified by PostgreSQL transactional semantics rather than an executed failing-trigger test.

---

## 12. Remediation Recommendations

### Code / SQL Fixes (No New PO Decision Required)
1. **[Medium — `WP2-REV-03`]** Update `public.record_audit_log()` (in WP3 or a targeted corrective migration) to suppress duplicate trigger insertion when `private.rpc_audit_claims` holds a matching `(pg_current_xact_id(), TG_TABLE_NAME)` row, and assert total `audit_logs` row count = `1` in WP2 tests.
2. **[Medium — `WP2-REV-02`]** Add `FOR SHARE` lock and post-lock `is_active = true AND is_super_admin = false` re-verification on `public.profiles` for `p_actor_id` in `rpc_assign_organization_admin()`, and expand `test-wp2-concurrency.mjs` with actor/target profile deactivation, org suspension, and role deactivation races.
3. **[Medium — `WP2-REV-04`]** Disable indefinite in-memory caching of `organization_members` / `organizations` / `profiles` in `organization-context.service.ts` and `auth.middleware.ts` whenever a live Supabase client is configured (not only in `NODE_ENV === 'production'`).
4. **[Low — `WP2-REV-05`]** Include `isOrganizationOwner` in `authService.switchOrganization()` and back `GET /api/user-roles` with PostgreSQL reads in live mode.

### Policy / Architecture Decision Required
5. **[High — `WP2-REV-01`]** Product Owner / Principal Architect to confirm whether the **trusted-backend `service_role` + `p_actor_id` boundary** (`DESIGN_V7.md §8.12.1`) is formally accepted with strict `service_role` key governance and CI route-usage guards, **OR** authorize an architectural revision binding `rpc_assign_organization_admin()` directly to `auth.uid()` under a user-scoped JWT.

---

## 13. WP2 Acceptance Recommendation

### Recommendation: **`Accept WP2 with qualifications`** *(Development Milestone on `mdonkcclybalmvathrez` Only)*

- WP2 satisfies `PO-DEC-05` Option A and `PO-DEC-05b` against all unprivileged/client-side threats and preserves all owner invariants.
- Acceptance is qualified by `WP2-REV-01` (documented `service_role` trust boundary), `WP2-REV-02` (actor profile post-lock check + expanded concurrency races), `WP2-REV-03` (duplicate `SYSTEM` trigger audit row), and `WP2-REV-04` (dev-mode membership cache).
- **Production deployment (`fsnfqnbixitmmjmeogml`) remains `NOT APPROVED`** until `WP2-REV-02`, `WP2-REV-03`, and `WP2-REV-04` are remediated and `WP2-REV-01` trust-boundary acceptance is formally recorded.

---

## 14. WP3 Readiness

**WP3 (Application Audit RPC Cutover & `audit_logs` Direct-Write Lockdown) is READY for separate Product Owner authorization**, and is the natural vehicle to remediate `WP2-REV-03` (`record_audit_log()` honoring `private.rpc_audit_claims`) alongside the authorized WP3 scope.

No WP3 work has been initiated.

---

## 15. Repository Preservation and Scope Confirmation

- **Branch & HEAD:** `main` @ `c0576a40e90adfd0e0b19d99357c220523f6a9a7` (unchanged).
- **Staged Changes:** `0` (unchanged).
- **No source files modified:** Confirmed (zero edits under `src/`, `tests/`, `scripts/`).
- **No migrations created or modified:** Confirmed (zero changes under `supabase/`).
- **No database writes or hosted exploit attempts:** Confirmed (zero remote DB commands executed).
- **No main database (`fsnfqnbixitmmjmeogml`) access:** Confirmed.
- **No environment or `.temp/project-ref` changes:** Confirmed (`supabase/.temp/project-ref` untouched).
- **No Git staging, commits, or state-mutating Git commands:** Confirmed.
- **No WP3 implementation:** Confirmed.
- **Sole file created by this review:** `PAYPULSE_WP2_INDEPENDENT_SECURITY_REVIEW.md`.

**STOPPED.** Awaiting separate Product Owner authorization before any remediation or WP3 execution.
