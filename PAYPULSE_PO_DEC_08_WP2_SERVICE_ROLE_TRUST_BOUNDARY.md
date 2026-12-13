# PAYPULSE — PRODUCT OWNER DECISION BRIEF (`PO-DEC-08`): WP2-REV-01 SERVICE-ROLE TRUST BOUNDARY

**Document Reference:** `PAYPULSE_PO_DEC_08_WP2_SERVICE_ROLE_TRUST_BOUNDARY.md`  
**Decision Reference:** `PO-DEC-08`  
**Related Finding:** `WP2-REV-01` — **HIGH** — Architectural Trust Boundary  
**Related Architecture:** `DESIGN_V7.md §8.12.1` & `PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md §5.9`  
**Related Implementation:** WP2 — Dedicated Organization Admin Promotion Workflow (`PO-DEC-05` Option A & `PO-DEC-05b`)  
**Decision Date:** November 27, 2026  
**Decision Authority:** Product Owner  
**Architecture Approval Status:** **`APPROVED — OPTION A (2026-11-27)`**  
**Implementation Authorization Status:** **`NOT AUTHORIZED`** *(Architecture approval of Option A records the approved security model only; separate explicit authorization is required before modifying code, SQL, migrations, canonical docs, or starting WP2 corrective work / WP3.)*

---

## 1. Executive Summary

Independent adversarial security review of WP2 ([PAYPULSE_WP2_INDEPENDENT_SECURITY_REVIEW.md](./docs/archive/wp2/PAYPULSE_WP2_INDEPENDENT_SECURITY_REVIEW.md)) confirmed that ordinary authenticated and anonymous clients **cannot** invoke `public.rpc_assign_organization_admin()` directly, **cannot** forge `private.rpc_role_promotion_claims`, and **cannot** bypass `enforce_organization_role_assignment()` via direct DML or `rpc_assign_user_role()`.

However, the review confirmed an architectural trust-boundary qualification (**`WP2-REV-01` — HIGH**): because `public.rpc_assign_organization_admin()` executes exclusively under Supabase's `service_role` credential (where `auth.uid()` is `NULL`) and accepts `p_actor_id UUID` as a caller-supplied argument, **PostgreSQL cannot independently authenticate the human actor behind a `service_role` invocation**. A leaked `service_role` credential or a future misconfigured/compromised backend route could supply the UUID of a real organization owner as `p_actor_id` and promote an eligible member to `ORG_ADMIN` without an actual owner session.

This matches the currently documented `DESIGN_V7.md §8.12.1` trusted-backend model, so changing it is an **architectural and governance decision**, not a silent implementation fix. The Product Owner must explicitly choose between:

- **Option A:** Retain the trusted-backend `service_role` model (`DESIGN_V7.md §8.12.1`) with formal Tier-0 secret governance, centralized invocation guards, and incident-response controls.
- **Option B:** Authorize an architectural investigation/revision so `public.rpc_assign_organization_admin()` derives the human actor directly from `auth.uid()` via a verified user-scoped Supabase JWT instead of trusting a caller-supplied `p_actor_id`.

---

## 2. Confirmed Technical Facts from the WP2 Independent Review

All facts below are verified from source code and SQL migrations reviewed in `PAYPULSE_WP2_INDEPENDENT_SECURITY_REVIEW.md` (strictly read-only):

1. **RPC Signature & Execution Mode (`20261127000003_wp2_organization_admin_promotion_rpc.sql:L63-L74, L461-L463`):**
   - `public.rpc_assign_organization_admin(p_organization_id UUID, p_target_user_id UUID, p_role_id UUID, p_actor_id UUID, p_client_ip INET DEFAULT NULL) RETURNS JSONB`
   - `LANGUAGE plpgsql`, `SECURITY DEFINER`, `OWNER TO postgres`, `SET search_path = pg_catalog`.
   - `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`
   - Internal guard (`L114-L117`): rejects `coalesce(auth.role(), '') IN ('anon', 'authenticated')` with `SQLSTATE 42501`.
2. **PostgreSQL Policy Enforcement (`L129-L450`):**
   - Validates `p_actor_id` has an active non-SuperAdmin profile and an active `organization_members.is_owner = true` row in `p_organization_id`.
   - Enforces non-self, active non-owner non-SuperAdmin same-org target, active tenant-owned `CUSTOM` `ORG_ADMIN` role, strict lock order (`L1 -> L2 -> L3 -> L4 -> L5b`), transaction-bound `private.rpc_role_promotion_claims` (`REVOKE ALL` from `PUBLIC, anon, authenticated, service_role`), and atomic `organization_members` + `user_roles` + `auth_invalidation_outbox` + `audit_logs` writes.
3. **Express Backend Trust Boundary (`auth.middleware.ts`, `rbac.guard.ts`, `user-role.controller.ts`, `role.service.ts`):**
   - `POST /api/user-roles/promote-org-admin` runs `authenticateJwt` -> `requireOrganizationOwner` -> `userRoleController.promoteOrganizationAdmin`.
   - `actorId` (`req.user.userId`) and `organizationId` (`req.user.organizationId`) are derived strictly from verified server-side session context; `promoteOrgAdminSchema.strict()` rejects caller-supplied `actorId`, `organizationId`, or `isOwner`.
   - Only `src/features/roles/role.service.ts:L696` invokes `rpc_assign_organization_admin` across the entire repository.
4. **Confirmed `WP2-REV-01` Boundary Gap:**
   - `src/server/db/supabase.ts:L52` constructs the backend Supabase client with `SUPABASE_SERVICE_ROLE_KEY`. On PostgREST RPC calls with that key, `auth.uid()` is `NULL` and `auth.role()` is `'service_role'`.
   - PostgreSQL therefore validates *state* for `p_actor_id`, not cryptographic proof of a live owner session. A leaked `service_role` key or a second compromised/buggy backend route can pass any active owner's UUID as `p_actor_id`, induce the RPC to mint a valid promotion claim, promote an active member to `ORG_ADMIN`, and attribute the immutable `audit_logs` entry to that owner.
   - Note: `service_role` cannot forge `private.rpc_role_promotion_claims` directly (`REVOKE ALL`), nor bypass `enforce_organization_role_assignment()` via direct DML (`42501`), but it *can* invoke `rpc_assign_organization_admin()` with a fabricated `p_actor_id`.

---

## 3. Option A Analysis — Retain the Trusted-Backend Service-Role Model

### Model Summary
Retain the architecture documented in `DESIGN_V7.md §8.12.1`: the Express backend acts as the **Tier-0 trusted authentication broker**, verifies the human user's JWT and active owner membership, derives `p_actor_id` and `p_organization_id` server-side, and invokes `public.rpc_assign_organization_admin()` via the `service_role` client while PostgreSQL enforces all stateful owner, eligibility, claim, concurrency, and audit invariants.

### Required Governance & Engineering Safeguards (If Selected)
- Formally classify the Supabase `service_role` credential and backend runtime as a **Tier-0 privileged trust boundary** in canonical security architecture documentation.
- Restrict `SUPABASE_SERVICE_ROLE_KEY` strictly to backend runtime secrets; never expose to browsers, mobile clients, or frontend bundles.
- Maintain a single centralized RPC invocation site (`roleService.promoteOrganizationAdmin`) and enforce automated architectural/source-level CI tests verifying that no other route or service invokes `rpc_assign_organization_admin` and that `p_actor_id` / `p_organization_id` are never sourced from request input.
- Preserve all existing transaction-bound claim, owner-invariant, and audit-attribution protections.
- Establish a dedicated incident-response runbook for `service_role` credential compromise (immediate key rotation, forensic review of `ORGANIZATION_ADMIN_ASSIGNED` audit events and `user_roles` deltas).

### Advantages
- Preserves the validated WP2 SQL, API, and frontend implementation without redesign.
- Remains 100% consistent with `DESIGN_V7.md §8.12.1` and other `service_role`-brokered RPCs (`rpc_assign_user_role`, `provision_organization_from_onboarding_invitation`, `rpc_record_application_audit_event`).
- Avoids expanding `authenticated` database role execution privileges or introducing a second database authentication pattern solely for WP2.

### Risks & Limitations
- PostgreSQL cannot independently verify human-owner authentication behind a `service_role` call.
- A compromised `service_role` key or a compromised backend process/route can impersonate an organization owner via `p_actor_id` and record forged owner attribution in `audit_logs`.
- Governance and static/CI guards reduce misuse risk but do not neutralize a compromised `service_role` credential.

---

## 4. Option B Analysis — Require Database-Verifiable User Identity

### Model Summary
Authorize an architectural revision away from `DESIGN_V7.md §8.12.1` so `POST /api/user-roles/promote-org-admin` invokes `public.rpc_assign_organization_admin()` through a **user-scoped Supabase client** carrying the caller's verified end-user JWT. PostgreSQL derives the actor strictly from `auth.uid()`, removes/ignores caller-supplied `p_actor_id`, validates the authenticated user's active owner membership, and preserves all target eligibility, claim, lock, audit, and owner-invariant protections.

### Required Pre-Implementation Architecture Investigation (If Selected)
- Assess safe `GRANT EXECUTE` to `authenticated` (and whether `service_role` execute should be revoked or restricted so `service_role` cannot bypass `auth.uid()`).
- Audit `auth.uid()` and `auth.role()` behavior through live Supabase PostgREST under user-scoped JWTs (including compatibility with local HS256 dev/test JWTs vs. Supabase GoTrue JWTs).
- Audit `SECURITY DEFINER` + `SET search_path = pg_catalog` behavior, table RLS/grants, and whether any existing trigger or helper (e.g., `enforce_organization_role_assignment()`, `record_audit_log()`) assumes `auth.role() = 'service_role'`.
- Verify `private.rpc_role_promotion_claims` and `private.rpc_audit_claims` creation, consumption, and cleanup under `authenticated` -> `SECURITY DEFINER` (`postgres`) execution.
- Define how `p_client_ip` and `audit_logs` attribution behave without allowing client header spoofing.
- Design and execute a fresh adversarial security review, PGlite suite, hosted PG 17.12 suite, and full multi-connection concurrency validation.

### Advantages
- PostgreSQL independently authenticates the human actor via verified GoTrue JWT (`auth.uid()`).
- Eliminates `p_actor_id` spoofing by a misconfigured backend route or `service_role` caller (if `service_role` cannot supply an arbitrary actor).
- Stronger defense-in-depth between the application tier and database tier.

### Risks & Limitations
- Breaks alignment with `DESIGN_V7.md §8.12.1` and diverges from the execution model of `rpc_assign_user_role()` and `rpc_record_application_audit_event()`.
- Exposes `rpc_assign_organization_admin()` directly to the `authenticated` PostgREST role, increasing the PostgREST attack surface if grants, parameters, or trigger assumptions are misconfigured.
- Requires backend user-scoped Supabase client plumbing, migration rework, fresh adversarial review, and full re-validation before WP2 can close.

---

## 5. Security and Operational Trade-Offs

| Decision Factor | Option A (Trusted-Backend `service_role`) | Option B (DB-Verifiable `auth.uid()` JWT) |
| :--- | :--- | :--- |
| **Preserves current WP2 architecture (`DESIGN_V7.md §8.12.1`)** | Yes | No |
| **Database independently authenticates human actor** | No (backend-brokered) | Yes (via verified end-user JWT `auth.uid()`) |
| **`service_role` credential involved in actor assertion** | Yes | No |
| **Requires architecture revision** | No (documentation hardening only) | Yes (new RPC & client execution model) |
| **Requires database privilege / RLS / trigger redesign** | Not inherently | Must be investigated and redesigned |
| **PostgREST `authenticated` surface area** | Minimized (`REVOKE EXECUTE FROM authenticated`) | Expanded (`GRANT EXECUTE TO authenticated`) |
| **Requires new adversarial & concurrency validation** | Targeted (CI route guard + WP2-REV-02/03/04 fixes) | Extensive (full new RPC + JWT path + concurrency re-validation) |
| **Primary security risk** | Privileged backend / `service_role` key compromise | Misconfigured `authenticated`-role privileges or JWT/trigger assumptions |

---

## 6. Explicit Product Owner Decision Record

> [!IMPORTANT]
> **DECISION STATUS: `APPROVED — OPTION A (POLICY APPROVED ONLY — IMPLEMENTATION NOT AUTHORIZED)`**  
> On November 27, 2026, the Product Owner explicitly selected **Option A — Retain the Trusted-Backend Service-Role Model** (`DESIGN_V7.md §8.12.1`).

| Field | Product Owner Entry |
| :--- | :--- |
| **Selected Option** | **`[x] Option A — Retain Trusted-Backend Service-Role Model`** (`DESIGN_V7.md §8.12.1`) |
| **Product Owner Rationale** | Retains the validated WP2 service-role-brokered architecture and avoids broadening `authenticated`-role PostgREST RPC execution privileges, subject to formal Tier-0 secret governance, centralized invocation guards, and compromise incident-response controls. |
| **Architecture Approval** | **`APPROVED (2026-11-27)`** *(Security model approved; Option B rejected/not selected)* |
| **Implementation Authorization** | **`NOT AUTHORIZED`** *(Requires separate explicit Product Owner authorization)* |
| **WP2 Corrective Phase Required?** | **Recommended (Targeted Hardening — Not Yet Authorized):** Option A CI route-usage guard + `WP2-REV-02` (post-lock actor profile check & expanded concurrency races) + `WP2-REV-04` (dev-mode membership cache) + `WP2-REV-05` (UI sync). |
| **Impact on WP3 Scope / Dependencies** | **No scope change.** WP3 (Application Audit RPC Cutover) remains ready for separate authorization and naturally resolves `WP2-REV-03` (`record_audit_log()` honoring `private.rpc_audit_claims`). |
| **Approved By / Date** | **Product Owner — November 27, 2026** |

---

## 7. Accepted Residual Risks

By selecting **Option A**, the Product Owner formally records and accepts the following residual risk boundary:

- `SUPABASE_SERVICE_ROLE_KEY` and the Express backend constitute a **Tier-0 trusted authentication broker** capable of asserting `p_actor_id` to `public.rpc_assign_organization_admin()`.
- PostgreSQL enforces stateful owner, eligibility, claim, concurrency, and audit invariants for the supplied `p_actor_id`, but does not independently authenticate the human owner behind a `service_role` call.
- This residual risk is mitigated (not eliminated) by backend-only secret isolation, centralized single-service RPC invocation, automated CI architectural tests preventing unauthorized call sites or request-sourced `p_actor_id`/`organization_id`, immutable audit trails, and a dedicated `service_role` compromise incident-response runbook.

---

## 8. Required Documentation Updates After Approval

*(Strictly deferred until after Product Owner selection and separate authorization to update canonical documents.)*

1. `docs/security/PAYPULSE_RBAC_ARCHITECTURE_DECISIONS.md` — Record `PO-DEC-08` in the Stage 5 / Governance Decisions Register.
2. `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` — Update `§5.9` and `§8.2` to record the approved `PO-DEC-08` trust boundary (Option A Tier-0 backend broker safeguards, or Option B `auth.uid()` revision specification).
3. `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` — Record `WP2-REV-01` through `WP2-REV-06` and link `WP2-REV-01` disposition to `PO-DEC-08`.
4. `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` — Reflect any WP2 corrective phase or WP3 dependency updates.
5. `docs/security/PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` — Add `PO-DEC-08` verification criteria (either Option A CI/guard checks or Option B `auth.uid()` adversarial specs).

---

## 9. Implementation Authorization Status

- **Architecture Approval (`PO-DEC-08` — Option A):** **`APPROVED (2026-11-27)`**
- **Canonical Documentation Update Authorization:** **`NOT AUTHORIZED`**
- **WP2 Corrective Remediation Authorization:** **`NOT AUTHORIZED`**
- **WP3 Implementation Authorization:** **`NOT AUTHORIZED`**
- **Production / Main Cutover (`fsnfqnbixitmmjmeogml`):** **`NOT APPROVED`**

*Architecture approval of Option A or Option B establishes the approved target policy only; it does **not** automatically authorize code, SQL, migration, test, or infrastructure modifications.*

---

## 10. Impact on WP3 and WP2 Corrective Work

| Workstream | Impact Under Option A | Impact Under Option B |
| :--- | :--- | :--- |
| **WP2 Corrective Phase** | Small, targeted hardening pass (no RPC signature/model redesign): fix `WP2-REV-02` (post-lock actor profile check + expanded concurrency races), `WP2-REV-04` (dev-mode membership cache), `WP2-REV-05` (UI sync), and add Option A CI route-usage guard. | Full WP2 architectural revision required: redesign `rpc_assign_organization_admin()` around `auth.uid()`, add user-scoped Supabase client path, audit RLS/triggers/grants, re-run independent adversarial review and full PG 17.12 concurrency validation. |
| **WP3 (Application Audit RPC Cutover)** | **No scope change.** WP3 remains ready for separate authorization and naturally resolves `WP2-REV-03` (`public.record_audit_log()` honoring `private.rpc_audit_claims`). | **Potential design dependency.** WP3 should evaluate whether `rpc_record_application_audit_event()` and `record_audit_log()` must also align with Option B's `authenticated`/JWT execution model or remain `service_role`-brokered. |

---

## 11. Strict Execution Boundary Confirmation

- **Decision-only update:** Recorded Product Owner's explicit selection of **Option A** in `PAYPULSE_PO_DEC_08_WP2_SERVICE_ROLE_TRUST_BOUNDARY.md`. Zero application source files, migrations, canonical documents, `.env` files, or `supabase/.temp/project-ref` modified; zero database connections or SQL executed; `fsnfqnbixitmmjmeogml` and `mdonkcclybalmvathrez` untouched; zero Git state changes.

**STOPPED.** Awaiting separate explicit Product Owner authorization before updating canonical documents, executing WP2 corrective hardening, or starting WP3.
