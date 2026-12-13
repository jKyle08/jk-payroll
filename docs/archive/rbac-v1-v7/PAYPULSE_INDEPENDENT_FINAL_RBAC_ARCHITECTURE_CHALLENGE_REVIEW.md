# PAYPULSE — INDEPENDENT FINAL RBAC ARCHITECTURE CHALLENGE REVIEW

**Document Reference:** `docs/security/PAYPULSE_INDEPENDENT_FINAL_RBAC_ARCHITECTURE_CHALLENGE_REVIEW.md`  
**Review Version:** `1.0.0-INDEPENDENT-ARCHITECTURE-CHALLENGE`  
**Date:** November 25, 2026  
**Project:** PayPulse (JK Payroll)  
**Review Roles:** Principal Software Architect, Senior Application Security Architect, PostgreSQL Security Specialist, Database Concurrency Specialist, Backend Architect, Independent QA Auditor  
**Execution Mode:** **STRICTLY READ-ONLY** *(Zero modifications to application code, SQL migrations, RLS policies, SQL functions, middleware, frontend components, tests, or canonical documents)*  
**Implementation Authorization Status:** **NOT GRANTED** *(RBAC Phases 1–10 and Terminology Stages A2–A4 remain strictly prohibited)*

---

## 1. EXECUTIVE VERDICT

# **ARCHITECTURE NOT VALIDATED — MATERIAL SECURITY OR DESIGN DEFECTS REMAIN**

> [!CAUTION]
> **Independent Technical Assessment (Not Implementation Authorization):**  
> Although the six updated remediation documents achieve substantial internal alignment and incorporate Product Owner decisions `PO-DEC-01` through `PO-DEC-04`, **independent adversarial validation against the actual PostgreSQL schema, migrations, middleware, and Express routes uncovered 4 CRITICAL and 4 HIGH technical defects** that would cause guaranteed runtime SQL failures, permit explicit `DENY` bypasses, leave PostgreSQL RLS SuperAdmin bypasses open, fail to prevent concurrent revocation TOCTOU races, and break Phase 1 deployment against the existing database schema.  
>
> **Core RBAC implementation authorization MUST NOT be granted until the material defects in Section 3 and Section 11 are remediated in design and re-validated.**

### Summary of Independent Verdict Drivers

| Finding ID | Severity | Status | Core Defect |
| :--- | :---: | :---: | :--- |
| **CHAL-01** | **CRITICAL** | **FAIL** | Proposed mutation RPCs insert invalid string literals into `public.audit_logs.action` (`public.audit_action` ENUM only allows `'CREATE'`, `'UPDATE'`, `'DELETE'`, `'RESTORE'`, `'LOGIN'`, `'EXPORT'`) $\rightarrow$ guaranteed runtime crash (`SQLSTATE 22P02`) + duplicate trigger logging. |
| **CHAL-02** | **CRITICAL** | **FAIL** | Explicit `DENY` on `*.View` is bypassed by TWO independent paths: (1) `rbac.guard.ts:70-85` re-derives implicit `.View` from mutating actions without knowing about `DENY`, and (2) `get_user_effective_permissions()` expands `Tenant.View` alongside `Organization.View` (and `TenantModule.View` alongside `OrganizationModule.View`), which `rbac.guard.ts:58-66` maps back to `Organization.View`. |
| **CHAL-03** | **CRITICAL** | **FAIL** | SuperAdmin isolation (`CRIT-02`) is incomplete: all existing PostgreSQL RLS policies and `private.is_organization_member()` / `private.is_organization_admin()` retain unconditional `private.is_super_admin()` bypasses without `support_access_sessions` checks; `organization-context.service.ts:317` and `audit-logs.routes.ts:37` also bypass isolation. |
| **CHAL-04** | **CRITICAL** | **FAIL** | Lock-Before-Authorize protocol (`HIGH-01`) locks `organizations FOR SHARE` and the *target* entity, NOT the *actor's* (`p_actor_id`) membership/role/permission rows. Concurrent revocation of the actor's permission acquires zero conflicting locks $\rightarrow$ `READ COMMITTED` TOCTOU remains exploitable; direct RLS writes also invert lock order (`user_roles -> roles`) causing `40P01` deadlock risk. |
| **CHAL-05** | **HIGH** | **FAIL** | Phase 1 RPCs (`rpc_update_role_permissions`, `rpc_assign_user_role`) are unimplementable in Phase 1: they reference nonexistent `auth_version` columns, require Phase 2 `organization_permissions` backfill (contradicting prose), call Phase 6 `get_user_effective_permissions()` v2, and block even Organization Owners from assigning `ORG_ADMIN` via `private.is_assignable_organization_role()`. |
| **CHAL-06** | **HIGH** | **FAIL** | Route audit (`HIGH-06`) missed `audit-logs.routes.ts:37-44` (blanket admin bypass + nonexistent `AuditLogs.View` key), 15+ unprotected `GET` routes across 5 route files, and nonexistent `Payroll.Approve` key in acceptance matrix vs. `PayrollComputation.Edit` in `payroll.routes.ts:36`. |
| **CHAL-07** | **HIGH** | **FAIL** | All 8 `private.*` and 7+ existing `public.*` `SECURITY DEFINER` functions retain `pg_temp` and/or `public`-first `search_path` without a remediation migration inventory; Migration #31 omits `FORCE ROW LEVEL SECURITY` and `organization_id` on `organization_statutory_registrations`. |
| **CHAL-08** | **HIGH** | **FAIL** | Delegation cache invalidation (`CRIT-03`) has blind spots: `rpc_update_role_permissions` and department deactivation/restriction do NOT increment `organization_members.auth_version` for active delegates, and Tier B version validation checks only the delegate's version vector — leaving revoked delegations usable under Tier B and Tier C. |
| **CHAL-09** | **MEDIUM** | **FAIL** | Cross-document contradictions persist inside `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md` (`v3.1.0` still claims `payroll_runs` has a `department_id` `ON DELETE RESTRICT` FK, contradicting `PO-DEC-03`; stale version numbers & ADR approval status; duplicate untracked root file). |
| **CHAL-10** | **MEDIUM** | **BLOCKED** | Gate D verification (`38 files / 655 tests`, `30/31` remote migrations) is `OPERATOR-REPORTED` only (no raw stdout/SQL ledger attached); Migration #31 (`20261123130000`) has an unapplied remote parity gap; existing tests do not verify any new RBAC controls or multi-connection concurrency. |

---

## 2. SCOPE AND EVIDENCE

### 2.1 Repository Revision & Working-Tree Status

- **Commit Inspected:** `c0576a40e90adfd0e0b19d99357c220523f6a9a7` (`HEAD`)
- **Pre-Existing Working-Tree Status (Before Review):**
  - 9 modified files (`M`): `src/features/roles/components/RoleFormPage.tsx`, `RoleMain.tsx`, `UserRoleFormPage.tsx`, `UserRoleMain.tsx`, `UserRoleToolbar.tsx`, `role.controller.ts`, `role.service.ts`, `user-role.controller.ts`, `src/server/db/repository.ts`.
  - 17 untracked files (`??`): root `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md`, 14 `docs/security/PAYPULSE_*.md` files, and 2 test files (`tests/role-directory-tenant-visibility.test.ts`, `tests/security-rbac-post-implementation-audit.test.ts`).
- **Working-Tree Status After Review:** All 26 pre-existing modified/untracked files preserved untouched; only this single new report (`docs/security/PAYPULSE_INDEPENDENT_FINAL_RBAC_ARCHITECTURE_CHALLENGE_REVIEW.md`) created.

### 2.2 Documents, Source Files, SQL Objects & Tests Inspected

- **Six Updated Canonical Remediation Documents (`DOCUMENTED-ONLY`):**
  1. [PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md) (`1.1.0-CRITICAL-REMEDIATION-DESIGN`)
  2. [PAYPULSE_CANONICAL_ORGANIZATION_NAMING_AUDIT.md](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/archive/rbac-v1-v7/PAYPULSE_CANONICAL_ORGANIZATION_NAMING_AUDIT.md) (`1.1.0-ORGANIZATION-NAMING-AUDIT`)
  3. [PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX.md](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX.md) (`2.5.0-REMEDIATION-BASELINE`)
  4. [PAYPULSE_RBAC_IMPLEMENTATION_ROADMAP.md](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_IMPLEMENTATION_ROADMAP.md) (`2.5.0-REMEDIATION-BASELINE`)
  5. [PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md) (`3.1.0-REMEDIATION-CONSISTENCY-AUDIT`)
  6. [PAYPULSE_RBAC_REMEDIATION_EXECUTION_REPORT.md](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_REMEDIATION_EXECUTION_REPORT.md) (`1.1.0-REMEDIATION-DESIGN-COMPLETE`)
- **Original Baseline Architecture Docs Cross-Checked:** `PAYPULSE_RBAC_TARGET_DATABASE_DESIGN.md`, `PAYPULSE_RBAC_PERMISSION_RESOLUTION_SPEC.md`, `PAYPULSE_RBAC_ARCHITECTURE_DECISIONS.md`, root `AGENTS.md`, `supabase/AGENTS.md`.
- **Application Source Files (`SOURCE-VERIFIED`):**
  - Middleware & Shared: [auth.middleware.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/server/middleware/auth.middleware.ts), [rbac.guard.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/server/middleware/rbac.guard.ts), [permissions.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/shared/constants/permissions.ts), [index.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/shared/types/index.ts), [organization-context.service.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/organizations/organization-context.service.ts), [repository.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/server/db/repository.ts).
  - All 10 Express Route Files: [access-control.routes.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/access-control/access-control.routes.ts), [audit-logs.routes.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/audit-logs/audit-logs.routes.ts), [department.routes.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/departments/department.routes.ts), [leave.routes.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/leave-management/leave.routes.ts), [organization.routes.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/organizations/organization.routes.ts), [payroll.routes.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/payroll/payroll.routes.ts), [role.routes.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/roles/role.routes.ts), [user-role.routes.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/roles/user-role.routes.ts), [user.routes.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/users/user.routes.ts).
  - Frontend: [AuthSessionManager.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/client/core/auth/AuthSessionManager.ts), [RootApp.tsx](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/client/RootApp.tsx).
- **SQL Migrations & Seeds (`SCHEMA-VERIFIED`):** All 31 files in `supabase/migrations/` indexed; full line-by-line inspection of `20261104000001_core_schema.sql`, `20261104000002_functions_and_rls.sql`, `20261104000003_audit_logs.sql`, `20261104000004_attach_audit_triggers.sql`, `20261119000011_harden_audit_attribution_and_integrity.sql`, `20261121153500_phase_3_1b_database_role_authorization_boundary.sql`, `20261122100001_phase_3_0a_organization_permission_entitlements.sql`, `20261122100002_phase_3_0b_single_role_per_organization_user.sql`, `20261122100004_phase_3_0c_onboarding_role_compatibility.sql`, `20261122100005_seed_canonical_module_catalog.sql`, `20261122130000_harden_database_functions_and_security.sql`, `20261122150000_isolate_rls_helpers_in_private_schema.sql`, `20261123130000_normalize_legal_entities_and_statutory_registrations.sql`, and `supabase/seeds/20261101000001_seed_catalog.sql`.
- **Tests & Harness (`SOURCE-VERIFIED`):** All 38 test files listed; inspected [pg-harness.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/tests/integration/helpers/pg-harness.ts), [database-function-security-hardening.integration.test.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/tests/integration/database-function-security-hardening.integration.test.ts), and [security-rbac-post-implementation-audit.test.ts](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/tests/security-rbac-post-implementation-audit.test.ts).

### 2.3 Evidence Limitations

- **Remote Supabase Instance (`fsnfqnbixitmmjmeogml`):** Not directly queried in this read-only sandbox session (`NOT-VERIFIED` / `OPERATOR-REPORTED`).
- **Raw `npm test` Execution Output:** Not attached to the repository (`OPERATOR-REPORTED`). No mutating commands or remote deployments were executed.

---

## 3. FINDINGS REGISTER

### CHAL-01 — Guaranteed Runtime Crash: Proposed RPCs Insert Non-Enum Strings into `public.audit_logs.action` + Duplicate Audit Trigger Collision

- **Severity:** `CRITICAL`
- **Status:** `FAIL`
- **Affected Component:** `rpc_update_role_permissions`, `rpc_assign_user_role`, `rpc_deactivate_department`, `rpc_reactivate_department`, `rpc_reparent_department`, `rpc_create_role_delegation`, `rpc_revoke_role_delegation`, `support_access_sessions` audit logging, `public.audit_logs`.
- **Evidence (`SCHEMA-VERIFIED`):**
  - [20261104000003_audit_logs.sql:11,66](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/supabase/migrations/20261104000003_audit_logs.sql#L11-L66): `CREATE TYPE public.audit_action AS ENUM ('CREATE', 'UPDATE', 'DELETE', 'RESTORE', 'LOGIN', 'EXPORT');` and `action public.audit_action NOT NULL`. No subsequent migration alters `public.audit_action`.
  - [PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md:289-298,479-489](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md#L289-L298): Inserts `'ROLE_PERMISSIONS_UPDATED'`, `'USER_ROLE_ASSIGNED'`, `'USER_ROLE_UPDATED'` into `public.audit_logs.action`.
  - [20261104000004_attach_audit_triggers.sql:7-39](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/supabase/migrations/20261104000004_attach_audit_triggers.sql#L7-L39): `trg_audit_roles`, `trg_audit_user_roles`, and `trg_audit_departments` already fire `public.record_audit_log()` on `AFTER INSERT OR UPDATE OR DELETE`, inserting `'CREATE'`/`'UPDATE'`/`'DELETE'` with `actor_name = 'System / Automated'` unless `app.current_actor_id` is set via `set_config(..., true)`.
- **Technical Explanation:** PostgreSQL strictly validates enum input values. Inserting `'ROLE_PERMISSIONS_UPDATED'` or `'USER_ROLE_ASSIGNED'` into `action public.audit_action` immediately throws `SQLSTATE 22P02: invalid input value for enum public.audit_action`. Additionally, `rpc_assign_user_role` mutates `public.user_roles` (firing `trg_audit_user_roles` with `actor_type = 'SYSTEM'` because `app.current_actor_id` is never set by the RPC) AND manually inserts a second audit row with hardcoded `ip_address = '0.0.0.0'` and NULL `actor_name`/`actor_email`.
- **Exploit / Failure Scenario:** Deploying Phase 1 `rpc_update_role_permissions` or `rpc_assign_user_role` causes **100% of role permission updates and role assignments to crash and roll back**.
- **Required Correction:** Either (a) add a forward migration extending `public.audit_action` enum / adding an `event_code TEXT` column while using valid `audit_action` values (`'CREATE'`/`'UPDATE'`/`'DELETE'`), AND (b) set transaction-local `perform set_config('app.current_actor_id', p_actor_id::text, true)` or standardize trigger-vs-explicit audit ownership so mutations emit exactly one properly attributed audit event with real client IP/actor metadata.
- **Acceptance Test:** Execute `rpc_update_role_permissions` and `rpc_assign_user_role` in PGlite/PostgreSQL; assert HTTP 200 / JSONB `success: true`, valid `public.audit_logs` row with non-null `actor_id = p_actor_id`, valid `action` enum, and zero duplicate `'System / Automated'` rows.

---

### CHAL-02 — Explicit `DENY` Precedence Bypassed via `rbac.guard.ts` Implicit `.View` Re-Derivation & `Tenant.View` Catalog Alias Expansion

- **Severity:** `CRITICAL`
- **Status:** `FAIL`
- **Affected Component:** `src/server/middleware/rbac.guard.ts:56-85`, `public.get_user_effective_permissions()` (`expanded_actions` CTE), `public.module_actions` (`20261122100005`).
- **Evidence (`SOURCE-VERIFIED`, `SCHEMA-VERIFIED`):**
  - [rbac.guard.ts:70-85](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/server/middleware/rbac.guard.ts#L70-L85): When `permissionSet.has('X.View')` is `false`, `requirePermission('X.View')` checks `permissionSet.has('X.Add') || permissionSet.has('X.Edit') || permissionSet.has('X.Delete') || permissionSet.has('X.Approval.Create')` and **grants access**.
  - [PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md:855-872](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md#L855-L872): `authorized_actions` retains `X.Edit` when `X.View` is denied; `expanded_actions` omits `X.View` but still returns `X.Edit`.
  - [20261122100005_seed_canonical_module_catalog.sql:35-43,70-78](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/supabase/migrations/20261122100005_seed_canonical_module_catalog.sql#L35-L78): Both `Organization.View` (`...0111`) and `Tenant.View` (`...0115`) have `module_id = '...0011'` and `action = 'View'`. Same for `OrganizationModule.View` / `TenantModule.View`.
  - [PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX.md:87](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX.md#L87) (`SEC-USR-04`): Claims `DENY: Payroll.View` blocks `PUT /api/payroll/:id`, yet neither `get_user_effective_permissions()` nor `rbac.guard.ts` strips mutating actions when `View` is denied!
- **Technical Explanation:**
  1. **Bypass 1 (All Modules):** User holds role with `RequestForLeave.Edit` and receives explicit `DENY: RequestForLeave.View`. PostgreSQL returns `['RequestForLeave.Edit']`. When user calls `GET /api/leave/requests` (`requirePermission('RequestForLeave.View')`), `rbac.guard.ts:70-76` sees `RequestForLeave.Edit` in `permissionSet` and **grants `RequestForLeave.View`**, completely defeating explicit `DENY`!
  2. **Bypass 2 (`Organization` & `OrganizationModule`):** User holds `Organization.Edit` and receives `DENY: Organization.View`. In `get_user_effective_permissions():867`, `view_ma.module_id = aa.module_id AND view_ma.action = 'View'` matches `Tenant.View` (which is NOT in `user_denies`). PostgreSQL emits `'Tenant.View'`, and `rbac.guard.ts:58-59` maps `'Tenant.View'` $\rightarrow$ `'Organization.View'` = **GRANTED**!
  3. **Spec Contradiction (`SEC-USR-04`):** `PUT /api/payroll/:id` checks `PayrollProcessing.Edit`; because `get_user_effective_permissions()` did not strip `Edit` when `View` was denied, `PUT` succeeds instead of returning 403.
- **Required Correction:**
  1. **Remove implicit `.View` re-derivation from `rbac.guard.ts:70-85`** — PostgreSQL `get_user_effective_permissions()` must be the single authoritative source of implicit `View` expansion.
  2. In `get_user_effective_permissions()`, if `DENY` on `<Module>.View` must also block mutating actions (per `SEC-USR-04`), exclude all actions of any module whose `View` action is in `user_denies` (or explicitly document and test the exact rule).
  3. Restrict `expanded_actions` to canonical `view_ma.full_key = m.code || '.View'` (never expanding legacy `Tenant.View` / `TenantModule.View` aliases) and treat `DENY` on `Organization.View` as denying `Tenant.View` during any compatibility window.
- **Acceptance Test:** `SEC-USR-04` executed end-to-end through PostgreSQL + Express `requirePermission`: user with `RequestForLeave.Edit` + `DENY: RequestForLeave.View` receives HTTP 403 on both `GET /api/leave/requests` and mutating leave endpoints; user with `Organization.Edit` + `DENY: Organization.View` receives HTTP 403 on `Organization.View` (and `Tenant.View` is absent from effective permissions).

---

### CHAL-03 — Incomplete SuperAdmin Isolation: PostgreSQL RLS Policies, `private.*` Helpers, Context Resolver & Audit Routes Retain Blanket Bypass

- **Severity:** `CRITICAL`
- **Status:** `FAIL`
- **Affected Component:** `private.is_organization_member()`, `private.is_organization_admin()`, `private.get_profile_by_id()`, all PostgreSQL RLS policies (`20261122150000`, `20261122100001`, `20261119000011`, `20261123130000`), `src/features/organizations/organization-context.service.ts:317-331`, `src/features/audit-logs/audit-logs.routes.ts:37`, `get_user_effective_permissions():621-644`.
- **Evidence (`SCHEMA-VERIFIED`, `SOURCE-VERIFIED`):**
  - [20261122150000_isolate_rls_helpers_in_private_schema.sql:88,116,177,411,454,462,482,491](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/supabase/migrations/20261122150000_isolate_rls_helpers_in_private_schema.sql#L80-L185): `private.is_organization_member(p_org_id)` and `private.is_organization_admin(p_org_id)` unconditionally return `TRUE` whenever `private.is_super_admin()` is true. Every RLS policy (`profiles`, `user_roles`, `organization_members`, `organization_permissions`, `audit_logs`, `organization_legal_entities`, `organization_statutory_registrations`) short-circuits on `private.is_super_admin()`.
  - [organization-context.service.ts:317-331](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/organizations/organization-context.service.ts#L317-L331): `if (!isUserSuperAdmin)` skips `validateUserOrganizationMembership()` completely, allowing a SuperAdmin to supply any `X-Organization-Id` header without a support session.
  - [audit-logs.routes.ts:37](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/audit-logs/audit-logs.routes.ts#L37): `if (user.isSuperAdmin || user.isOrganizationAdmin || user.isTenantAdmin) return next();` bypasses `requirePermission()` and `support_access_sessions`.
  - [PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md:526 vs 621-644](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md#L621-L644): Prose at line 526 states that if no support session exists, a SuperAdmin who is also an explicit `organization_members` member is evaluated normally; however, the SQL at line 643 unconditionally executes `RETURN v_effective_keys;` inside `IF v_is_super_admin`, making that prose impossible.
  - **Indefinite Renewal Loophole:** `support_access_sessions` has a per-row 4-hour `CHECK` constraint (`valid_until <= valid_from + INTERVAL '4 hours'`), but no cooldown, no max-sessions-per-ticket limit, and no prohibition on a SuperAdmin creating consecutive 4-hour break-glass sessions indefinitely.
- **Exploit / Failure Scenario:** Even after Phase 6 removes `rbac.guard.ts:44` and updates `get_user_effective_permissions()`, a SuperAdmin authenticates to Supabase PostgREST directly with their JWT and queries `GET /rest/v1/profiles`, `GET /rest/v1/organization_statutory_registrations`, or `UPDATE /rest/v1/user_roles` for any customer organization. PostgreSQL RLS evaluates `private.is_super_admin() = true` and **grants full read/write access with zero support session and zero support-session audit trail**.
- **Required Correction:**
  1. Refactor operational tenant RLS policies and `private.is_organization_member()` / `private.is_organization_admin()` so SuperAdmins have **zero operational RLS bypass** unless an active, unexpired, unrevoked `public.support_access_sessions` row exists for `(organization_id, auth.uid())` (and restrict write policies to `allowed_action_ids` or `service_role` RPCs).
  2. Update `organization-context.service.ts` to require either an explicit platform route (`requireSuperAdmin`) or an active `support_access_sessions` row for tenant-scoped requests.
  3. Remove the blanket bypass in `audit-logs.routes.ts:37`.
  4. Reconcile `get_user_effective_permissions()` line 643 with line 526 (explicitly prohibit or explicitly fall through for dual SuperAdmin+Member accounts).
  5. Add explicit `support_access_sessions` lifecycle controls: no overlapping active sessions per `(organization_id, super_admin_user_id)`, mandatory separate second-approver (`approved_by_user_id <> super_admin_user_id`), and mandatory renewal justification / rate-limit policy.
- **Acceptance Test:** Real PostgreSQL RLS test where `authenticated` SuperAdmin JWT without a `support_access_sessions` row executes `SELECT`/`UPDATE` against `departments`, `profiles`, `user_roles`, `organization_legal_entities`, and `organization_statutory_registrations` $\rightarrow$ returns 0 rows / `42501`.

---

### CHAL-04 — Concurrency Protocol Defect: Actor Authorization Context Not Locked (`READ COMMITTED` TOCTOU Remains) & Reverse Lock Order Deadlock Risk

- **Severity:** `CRITICAL`
- **Status:** `FAIL`
- **Affected Component:** Universal Organization-Root Concurrency Hierarchy (`PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md:886-924`), `rpc_update_role_permissions`, `rpc_assign_user_role`, `enforce_organization_role_assignment()` (`20261122100004:52-120`), `supabase/AGENTS.md:12`.
- **Evidence (`DOCUMENTED-ONLY` vs `SCHEMA-VERIFIED`):**
  - [PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md:164-211](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md#L164-L211): `rpc_update_role_permissions` locks `organizations (FOR SHARE)`, `roles (p_role_id, FOR UPDATE)`, and `role_permissions (p_role_id, FOR UPDATE)`. It **never locks `p_actor_id`'s `organization_members` row, `p_actor_id`'s `user_roles` row, or `p_actor_id`'s `role` row**.
  - [PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md:373-438](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md#L373-L438): `rpc_assign_user_role` locks `p_target_user_id`'s `organization_members` and `user_roles`, **never `p_actor_id`'s membership or role**.
  - [PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md:899](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md#L899): Step B prose mentions locking the actor's `organization_members` row, **but neither RPC's SQL nor the Lock Order Matrix (Section 5.3) actually implements it!**
  - [20261122100004_phase_3_0c_onboarding_role_compatibility.sql:86-89](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/supabase/migrations/20261122100004_phase_3_0c_onboarding_role_compatibility.sql#L86-L89) & [supabase/AGENTS.md:12](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/supabase/AGENTS.md#L12): The existing `BEFORE INSERT OR UPDATE` trigger `enforce_organization_role_assignment()` on `user_roles` and `organization_members` acquires `SELECT ... FROM public.roles FOR SHARE` *after* the row lock on `user_roles`/`organization_members`, enforcing `user_roles -> organization_members -> roles` — the **exact inverse** of the new hierarchy (`roles -> organization_members -> user_roles`)!
- **Exploit / Failure Scenario:**
  1. **TOCTOU Race (Zero Conflicting Locks):** Admin A runs `rpc_set_user_permission_override(org, actor_B, 'RolePermission.Edit', 'DENY')` (locks `organizations FOR SHARE`, `organization_members(actor_B) FOR UPDATE`, `user_permissions(actor_B) FOR UPDATE`). Concurrently, Actor B runs `rpc_update_role_permissions(org, target_role_X, [...], actor_B)` (locks `organizations FOR SHARE`, `roles(target_role_X) FOR UPDATE`, `role_permissions(target_role_X) FOR UPDATE`). Because `FOR SHARE` is compatible with `FOR SHARE` and the target rows are disjoint, **neither transaction blocks the other**. Actor B's `get_user_effective_permissions()` runs 1ms before Admin A commits, returns `RolePermission.Edit`, Admin A commits the `DENY`, and then Actor B modifies `target_role_X` and commits **after** revocation!
  2. **Deadlock (`40P01`):** Direct RLS write to `user_roles` (currently permitted for OrgAdmins via `user_roles_insert_policy` in `20261122150000:451`) acquires row lock on `user_roles` then triggers `enforce_organization_role_assignment()` which requests `roles FOR SHARE`. Concurrently, `rpc_assign_user_role` or `rpc_update_role_permissions` acquires `roles FOR UPDATE` then requests `user_roles` $\rightarrow$ classic AB-BA deadlock (`40P01`).
- **Required Correction:**
  1. Every authorization-dependent mutation RPC MUST lock the **actor's** `organization_members` row (`FOR SHARE`, sorted deterministically by `user_id` with any target member), the **actor's** active role row (`FOR SHARE`, sorted deterministically by `role_id` with any target role), and the **actor's** department lineage (`FOR SHARE`, sorted by `id`) **before** calling `get_user_effective_permissions()` — OR acquire `organizations FOR UPDATE` on high-privilege revocations (serializing all org writes during revocation).
  2. Revoke direct `INSERT`/`UPDATE`/`DELETE` RLS write paths on `user_roles`, `role_permissions`, `organization_members`, and `user_permissions` for `authenticated` once RPCs are live so all writes obey the single lock hierarchy, and update `supabase/AGENTS.md` Rule 4 accordingly.
  3. Explicitly document that under `READ COMMITTED`, only mutations that lock the *intersecting* authorization-path rows are serialized against revocation; unlocked reads remain eventually consistent.
- **Acceptance Test:** Multi-connection PostgreSQL 15+ test (`SEC-CON-01` extended): Tx A revokes Actor B's `RolePermission.Edit` via `rpc_set_user_permission_override` while Tx B concurrently calls `rpc_update_role_permissions` on a *different* role `R2` using a synchronization barrier (`pg_advisory_lock` / two-phase hold). Assert Tx B blocks on `organization_members(actor_B)` and aborts with `42501` if Tx A commits first.

---

### CHAL-05 — Phase 1 RPCs Are Unimplementable Against the Phase 1 Schema & Dependency Graph

- **Severity:** `HIGH`
- **Status:** `FAIL`
- **Affected Component:** `PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md` (§3.2, §3.3), `PAYPULSE_RBAC_IMPLEMENTATION_ROADMAP.md` (Phase 1 vs Phases 2 & 6), `private.is_assignable_organization_role()`.
- **Evidence (`SCHEMA-VERIFIED`):**
  - `public.roles` (`20261104000001:204-223`) and `public.organization_members` (`20261104000003:17-28`) do **NOT** have an `auth_version` column. Phase 1 roadmap (`PAYPULSE_RBAC_IMPLEMENTATION_ROADMAP.md:56-58`) does NOT include `ALTER TABLE ... ADD COLUMN auth_version` for `roles`, `organization_members`, or `organizations`.
  - `rpc_update_role_permissions` (`lines 239-243`) joins `public.organization_permissions op ... WHERE om.module_id IS NULL OR op.module_action_id IS NULL`. Although prose at line 114 says Phase 1 should only reject explicit `op.is_active = false` prior to Phase 2 backfill, the SQL rejects **any missing row**. Organizations onboarded after `20261122100001` (because `provision_organization_from_onboarding_invitation` in `20261122100006` does not populate `organization_permissions`) will have 0 rows and fail every update with `23514`.
  - Both Phase 1 RPCs call `public.get_user_effective_permissions(p_organization_id, p_actor_id)`, but the remediated v2 function is not deployed until **Phase 6**! The existing Migration 02 `get_user_effective_permissions()` (`20261104000002:115-206`) returns `ARRAY[]::TEXT[]` for any department-less OrgAdmin (`IF v_dept_id IS NULL THEN RETURN ARRAY[]::TEXT[];`), ignores `organization_members`, ignores `organization_permissions`, and uses `SET search_path = public`. Calling it in Phase 1 will lock out department-less OrgAdmins from managing roles!
  - `rpc_assign_user_role:407` unconditionally calls `private.is_assignable_organization_role(p_role_id, p_organization_id)` (`20261122150000:188-210`), which rejects `normalize_organization_role_code(r.code) IN ('SUPERADMIN', 'PLATFORMSUPERADMIN', 'TENANTADMIN', 'ORGANIZATIONADMIN', 'ORGADMIN', 'ADMIN')`. This prevents even an Organization Owner (`is_owner = true`) from assigning the tenant-owned `ORG_ADMIN` role created under Decision P-01 Option C!
- **Required Correction:**
  1. Explicitly add `auth_version INT NOT NULL DEFAULT 1` to `organizations`, `departments`, `roles`, and `organization_members` in Phase 1 migration `20261125000001` (or a prerequisite schema migration).
  2. Reorder or co-deploy `organization_permissions` backfill/onboarding sync (Phase 2) and core `get_user_effective_permissions()` v2 (or a Phase 1 transitional entitlement check matching line 114 prose) BEFORE Phase 1 RPCs call them.
  3. Clarify whether Organization Owners (`om.is_owner = true`) may assign tenant-owned `ORG_ADMIN` via `rpc_assign_user_role`, or document explicitly that `ORG_ADMIN` assignment requires a dedicated owner-only RPC.
- **Acceptance Test:** Fresh PGlite migration test executing Phase 1 migration on top of Migrations 1–31 (with a newly provisioned organization and a department-less OrgAdmin) calling `rpc_update_role_permissions` and `rpc_assign_user_role` successfully.

---

### CHAL-06 — Incomplete Route Authorization Audit: Missed `audit-logs.routes.ts` Bypass, Unprotected `GET` Routes & Nonexistent Permission Keys

- **Severity:** `HIGH`
- **Status:** `FAIL`
- **Affected Component:** `src/features/audit-logs/audit-logs.routes.ts:21-53`, `department.routes.ts:15-18`, `role.routes.ts:14-16`, `user-role.routes.ts:14-15`, `user.routes.ts:14-17`, `organization.routes.ts:50-65,185-253`, `payroll.routes.ts:34-38`.
- **Evidence (`SOURCE-VERIFIED`, `SCHEMA-VERIFIED`):**
  - [audit-logs.routes.ts:37-44](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/audit-logs/audit-logs.routes.ts#L37-L44): Uses custom `requireAuditLogAuthorization` with blanket `if (user.isSuperAdmin || user.isOrganizationAdmin || user.isTenantAdmin) return next();` and checks `'AuditLogs.View'`, which does **NOT** exist in `public.module_actions` (`20261122100005`) or `src/shared/constants/permissions.ts`.
  - **18 Unprotected `GET` Routes:** None of `GET /api/departments/*` (4 routes), `GET /api/roles/*` (3 routes), `GET /api/user-roles/*` (2 routes), `GET /api/users/*` (4 routes), or `GET /api/organizations/*` including `/legal-entities` and `/statutory-registrations` (5 routes) have `requirePermission('*.View')` middleware. Any authenticated member of an organization (even one with explicit `DENY: Role.View` or `DENY: Profile.View`) can hit these endpoints unless controllers enforce permissions internally.
  - [payroll.routes.ts:34-38](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/src/features/payroll/payroll.routes.ts#L34-L38): `PUT /batches/:id/approve` requires `PayrollComputation.Edit`, while [PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX.md:35,47,84,86](file:///c:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll/docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX.md#L35-L86) tests `Payroll.Approve` and `Leave.Approve` — neither key exists in `20261122100005` (`PayrollProcessing` only has `View/Add/Edit/Delete`; `RequestForLeave` uses `RequestForLeave.Approval.Create`).
- **Required Correction:**
  1. Expand the `HIGH-06` route inventory to cover all 10 route files (including `audit-logs.routes.ts` and all 18 `GET` endpoints).
  2. Add `AuditLogs` module (`AuditLogs.View`) and `PayrollProcessing.Approve` (if distinct from `Edit`) to the forward permission catalog migration (alongside `LegalEntity.*`, `StatutoryRegistration.*`, and `TaxSettings.*`), or reconcile all acceptance tests to actual seeded keys (`RequestForLeave.Approval.Create`, `PayrollProcessing.*`).
- **Acceptance Test:** Route-inventory static + Supertest matrix verifying every non-public Express route enforces `requirePermission('<seeded_key>')` or `requireSuperAdmin` with zero blanket boolean bypasses.

---

### CHAL-07 — Existing `SECURITY DEFINER` Functions Retain `pg_temp` / `public`-First `search_path`; Migration #31 Omits `FORCE RLS`

- **Severity:** `HIGH`
- **Status:** `FAIL`
- **Affected Component:** All 8 `private.*` functions (`20261122150000`), 7+ existing `public.*` `SECURITY DEFINER` functions (`20261104000002`, `20261104000003`, `20261119000011`, `20261122100004`, `20261122130000`), and `20261123130000`.
- **Evidence (`SCHEMA-VERIFIED`):**
  - `20261122150000`: `private.is_super_admin` (`public, pg_temp`), `private.current_user_organization_id` (`public, pg_temp`), `private.is_organization_member` (`private, public, pg_temp`), `private.is_organization_admin` (`private, public, pg_temp`), `private.get_profile_by_id` (`private, public, pg_temp`), `private.is_assignable_organization_role` (`pg_catalog, public, pg_temp`), `private.is_existing_trusted_tenant_admin_*` (`pg_catalog, public, pg_temp`).
  - `20261122130000` & earlier: `public.record_audit_log`, `public.enforce_audit_log_immutability`, `public.fn_sync_department_hierarchy`, `public.fn_sync_organization_active_status`, `public.custom_access_token_hook`, `public.get_ancestor_department_ids`, `public.get_sub_department_ids` (`public, pg_temp`); `public.enforce_organization_role_assignment` (`pg_catalog, public, auth, pg_temp`); `public.get_user_effective_permissions` (`public`).
  - `20261123130000:170-171`: Enables RLS on `organization_legal_entities` and `organization_statutory_registrations` **without** `FORCE ROW LEVEL SECURITY`, and `organization_statutory_registrations` lacks a direct `organization_id` column (relying on `EXISTS` join to `organization_legal_entities`).
- **Required Correction:** Add an explicit `SECURITY DEFINER` hardening migration in Phase 1 converting **all** existing `private.*` and `public.*` `SECURITY DEFINER` functions to `SET search_path = pg_catalog` with explicit schema-qualification, and add `FORCE ROW LEVEL SECURITY` to `organization_legal_entities` and `organization_statutory_registrations`.
- **Acceptance Test:** `SEC-DEF-01` querying `pg_proc` across **both `public` and `private` schemas** asserting every `prosecdef = true` function has `proconfig @> ARRAY['search_path=pg_catalog']` (zero `pg_temp`, zero `public`-first).

---

### CHAL-08 — Delegation Cache Invalidation Blind Spots Under Tier B & Tier C

- **Severity:** `HIGH`
- **Status:** `FAIL`
- **Affected Component:** `rpc_update_role_permissions`, `rpc_deactivate_department`, `rpc_allocate_department_permissions`, Tier B Version Validation (`PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md:278-286,575`).
- **Evidence (`DOCUMENTED-ONLY`):**
  - Line 575 requires that whenever a delegator's role, direct permission, department, or membership is mutated, active delegates' `organization_members.auth_version` must be incremented.
  - However: (1) `rpc_update_role_permissions` (`lines 278-286`) ONLY increments `roles.auth_version` and enqueues `'ROLE'` outbox — it does **NOT** bump `organization_members.auth_version` for active delegates of users holding `p_role_id`. (2) `rpc_deactivate_department` and `rpc_allocate_department_permissions` only bump `auth_version` for members *inside* the mutated department subtree — an active delegate in a *different* department is missed! (3) Tier B version validation checks `(org_version, dept_version, role_version, member_version)` of the **delegate**, NOT the **delegator**.
- **Exploit / Failure Scenario:** Manager M (in Dept HR, Role `HR_Lead`) delegates `RequestForLeave.Approval.Create` to Delegate D (in Dept Finance). OrgAdmin removes `RequestForLeave.Approval.Create` from Role `HR_Lead` via `rpc_update_role_permissions` (or deactivates Dept HR). Delegate D's `(org_version, dept_version, role_version, member_version)` is **unchanged**. If the outbox event is dropped or Delegate D hits a Tier B endpoint, **Tier B version validation sees a matching version vector and serves the stale cached permission granting revoked delegated authority!**
- **Required Correction:**
  1. In `rpc_update_role_permissions`, `rpc_deactivate_department`, `rpc_allocate_department_permissions`, `rpc_reparent_department`, `rpc_assign_user_role`, and `rpc_set_user_permission_override`: cascade `UPDATE public.organization_members SET auth_version = auth_version + 1` (and enqueue `'USER'` outbox events) for all `delegate_user_id`s with active rows in `public.role_delegations` whose `delegator_user_id` is affected.
  2. Document explicitly that if outbox delivery fails, Tier C (cached reads) has up to 60s bounded staleness, while Tier A (direct DB) and Tier B (with cascaded delegate `member_version` bump) reject immediately.
- **Acceptance Test:** Multi-department delegation test where delegator's role permission is removed via `rpc_update_role_permissions` and delegator's department is deactivated; assert delegate's `organization_members.auth_version` increments atomically in the same transaction and Tier B cache validation rejects stale permissions even with outbox delivery disabled.

---

### CHAL-09 — Residual Cross-Document Contradictions & Duplicate Root Audit File

- **Severity:** `MEDIUM`
- **Status:** `FAIL`
- **Affected Component:** `docs/security/PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md`, root `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md`, `PAYPULSE_RBAC_TARGET_DATABASE_DESIGN.md`, `PAYPULSE_RBAC_PERMISSION_RESOLUTION_SPEC.md`.
- **Evidence (`SOURCE-VERIFIED`):**
  - `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md` (`v3.1.0`) contradicts `PO-DEC-03` and its own Section 12 (line 315) at **lines 28, 80, and 362**, stating `payroll_runs` references `department_id` and blocks deletion via `ON DELETE RESTRICT`.
  - Lines 351–352 still state Phase 3 / Phase 8 are blocked *"pending ADR-012 / ADR-013 approval"* (both approved 2026-11-25).
  - Lines 306–308 reference superseded versions `v1.0.0` and `v2.4.0` instead of `v1.1.0` and `v2.5.0`.
  - `PAYPULSE_RBAC_TARGET_DATABASE_DESIGN.md` and `PAYPULSE_RBAC_PERMISSION_RESOLUTION_SPEC.md` still contain `SET search_path = public, pg_temp`, `fk_payroll_runs_department`, `Strict Serializability`, and `is_super_admin()` bypasses inline.
  - A duplicate untracked copy of `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md` exists at the repository root.
- **Required Correction:** Reconcile lines 28, 80, 306–308, 351–352, and 362 in `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md`; remove or archive the duplicate root file; add prominent deprecation/supersession banners (or synchronize inline SQL) in `PAYPULSE_RBAC_TARGET_DATABASE_DESIGN.md` and `PAYPULSE_RBAC_PERMISSION_RESOLUTION_SPEC.md`.
- **Acceptance Test:** Grep audit confirming zero stale `Strict Serializability`, `m.status`, `fk_payroll_runs_department`, or `SET search_path = public, pg_temp` in active authoritative design sections.

---

### CHAL-10 — Gate D Evidence Unverified (`OPERATOR-REPORTED`) & 1-Migration Remote Parity Gap (`20261123130000`)

- **Severity:** `MEDIUM`
- **Status:** `BLOCKED`
- **Affected Component:** Remote Supabase database (`fsnfqnbixitmmjmeogml`), `supabase/migrations/20261123130000_normalize_legal_entities_and_statutory_registrations.sql`, CI test evidence.
- **Evidence (`OPERATOR-REPORTED`, `SCHEMA-VERIFIED`):**
  - 31 migration files verified on disk (`20261104000001`–`20261123130000`).
  - Remote ledger (`30/31` through `20261122150000`) and `npm test` (`38 files / 655 tests`) are `OPERATOR-REPORTED` only — raw CLI stdout and SQL ledger query output are not attached.
  - Existing 38 test files include PGlite single-connection tests only; zero tests exercise multi-connection PostgreSQL concurrency/TOCTOU, explicit `DENY`, delegation, support sessions, or new RBAC RPCs.
- **Required Correction:** Attach raw CI `npm test` stdout and remote `SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;` output; reconcile Migration #31 (`20261123130000`) parity before any Phase 1 migration is deployed.
- **Acceptance Test:** Signed CI artifact with 0 failed / 0 skipped / 0 environment-blocked tests and 31/31 remote migration ledger parity.

---

## 4. NINE PRIORITY ASSESSMENTS

| Priority | Review Area | Independent Conclusion | Key Evidence & Rationale |
| :-: | :--- | :---: | :--- |
| **1** | **Effective Permission Resolution** | **FAIL** | 5-tier algebra (`org_ceiling ∩ dept_ceiling ∩ candidate \ denies`) and `m.is_active = true` fix are sound in concept, **but** (1) `rbac.guard.ts:70-85` and `Tenant.View` expansion bypass explicit `DENY` on `*.View` (`CHAL-02`), (2) `get_user_effective_permissions()` line 643 contradicts line 526 for dual SuperAdmin+Member, (3) `SEC-USR-04` mutating-block on `View` deny is unimplemented in SQL/middleware, and (4) `rbac.guard.ts:44` and `repository.ts:1899` remain active bypasses in live code. |
| **2** | **Database Concurrency & Authorization Revocation** | **FAIL** | Retracting `"Strict Serializability"` and defining `organizations -> departments -> roles -> organization_members -> permission tables` is a major improvement, **but** locking omits the *actor's* membership/role/department rows (`CHAL-04`), leaving `READ COMMITTED` TOCTOU open between disjoint-target mutations and actor revocation; existing `enforce_organization_role_assignment()` trigger + `supabase/AGENTS.md:12` enforce inverse lock order (`user_roles -> roles`). |
| **3** | **Role-Management RPC Specifications** | **FAIL** | `rpc_update_role_permissions` and `rpc_assign_user_role` crash with `SQLSTATE 22P02` on `public.audit_action` enum (`CHAL-01`), reference nonexistent `auth_version` columns in Phase 1, fail closed before Phase 2 `organization_permissions` backfill, call Phase 6 `get_user_effective_permissions()` v2 (`CHAL-05`), and block Org Owners from assigning `ORG_ADMIN`. |
| **4** | **Delegation Security** | **FAIL** | `delegated_grants` live non-delegated delegator containment is mathematically cycle-free and sound (`DESIGN PASS — IMPLEMENTATION NOT VERIFIED` for query-time SQL), **but** cache invalidation fails to cascade `auth_version` bumps to active delegates on role permission changes (`rpc_update_role_permissions`) or delegator department changes, leaving Tier B and Tier C caches stale (`CHAL-08`). |
| **5** | **Department Hierarchy & Data Integrity** | **DESIGN PASS — IMPLEMENTATION NOT VERIFIED** | Preserves `ADR-012` Option B (`ON DELETE RESTRICT` on active/inactive `organization_members` & child `departments`) and `PO-DEC-03` (org-wide `payroll_runs` + composite FK on future `payroll_run_items`). `fn_sync_department_hierarchy` org-scoping, cycle check, and `rpc_reparent_department` are technically sound; however, `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md` still has contradictory `payroll_runs` FK text (`CHAL-09`) and `rpc_reparent_department` SQL body is not yet written. |
| **6** | **`SECURITY DEFINER` and RLS** | **FAIL** | `SET search_path = pg_catalog` + Model B `REVOKE`/`GRANT` is the right target standard, **but** (1) all existing `private.*` RLS helpers and RLS policies retain unconditional `private.is_super_admin()` operational bypasses (`CHAL-03`), (2) 15+ existing `SECURITY DEFINER` functions retain `pg_temp`/`public`-first `search_path` without a remediation inventory (`CHAL-07`), and (3) Migration #31 omits `FORCE ROW LEVEL SECURITY`. |
| **7** | **Express Routes & JWT Normalization** | **FAIL** | JWT normalization spec (`TOKEN_CLAIM_CONFLICT`, `INVALID_ORGANIZATION_CLAIM`, prohibiting `user_metadata`) is sound (`DESIGN PASS — IMPLEMENTATION NOT VERIFIED`), **but** live code still has `auth.middleware.ts:141,166` and `rbac.guard.ts:44`; route audit missed `audit-logs.routes.ts:37` bypass + nonexistent `AuditLogs.View`, 18 unprotected `GET` routes, and `Payroll.Approve` catalog mismatch (`CHAL-06`). |
| **8** | **Organization Naming Consistency** | **DESIGN PASS — IMPLEMENTATION NOT VERIFIED** | Layer naming standard (`organization_id` SQL/JWT, `organizationId` TS/JSON) and 9-category classification are sound. Independent scan reproduced metrics cleanly (415 vs 412 files; +3 files explained by newly created remediation docs). Obsolete `supabase/seeds/20261101000001_seed_catalog.sql` verified non-executable and referenced only in docs. Live `src/` still contains 569 `tenantId`, 41 `isTenantAdmin`, 37 `requireTenantAdmin`, `AuthSessionManager.ts:21`, and `RootApp.tsx:83`. |
| **9** | **Migration Parity & Test Evidence** | **BLOCKED — EVIDENCE REQUIRED** | 31 migration files verified on disk; `20261123130000` is unapplied remotely (`30/31` parity gap); Gate D `38 files / 655 tests` and remote ledger remain `OPERATOR-REPORTED` without raw artifacts; existing suites do not test any new RBAC controls or multi-connection concurrency (`CHAL-10`). |

---

## 5. SQL IMPLEMENTABILITY ASSESSMENT

| Proposed SQL Object / Reference | Actual Schema Status (`SCHEMA-VERIFIED`) | Implementability Verdict |
| :--- | :--- | :--- |
| `public.organizations (id, status, end_date)` | Exists (`20261104000001:40-100`). Missing `auth_version`. | **REQUIRES FORWARD MIGRATION** (`ADD COLUMN auth_version INT NOT NULL DEFAULT 1`) |
| `public.departments (id, organization_id, parent_department_id, is_active, depth, tree_path)` | Exists (`20261104000001:112-128`). Missing `uq_departments_org_id`, composite self-FK, `auth_version`. | **REQUIRES FORWARD MIGRATION** (Phase 3 + Phase 1 `auth_version`) |
| `public.roles (id, organization_id, code, role_type, is_active)` + `uq_roles_org_id` | Exists (`20261104000001:204`, `20261122100002:254`). **Missing `auth_version`**. | **TYPE/COLUMN MISMATCH IN PHASE 1** (`rpc_update_role_permissions:176,279` fails until `auth_version` added) |
| `public.organization_members (id, organization_id, user_id, role_id, department_id, is_owner, is_active)` | Exists (`20261104000003:17-28`). **Missing `auth_version`** and composite dept FK (`ON DELETE RESTRICT`). | **TYPE/COLUMN MISMATCH IN PHASE 1** (`rpc_assign_user_role:414,468` fails until `auth_version` added) |
| `public.user_roles` PK `(organization_id, user_id)` & `assigned_at` | Exists (`20261122100002:276`). Matches `ON CONFLICT (organization_id, user_id)`. | **MATCHES SCHEMA** |
| `public.organization_modules.is_active` | Exists (`20261122100001:14-15`). | **MATCHES SCHEMA** |
| `public.organization_permissions` | Exists (`20261122100001:21-33`), backfilled for pre-existing orgs only; onboarding RPC (`20261122100006`) does NOT populate it. | **UNSAFE IN PHASE 1** (`rpc_update_role_permissions:239-243` rejects newly onboarded orgs until Phase 2) |
| `public.modules.is_active` & `public.module_actions (id, module_id, action, full_key)` | Exists (`20261104000001:247-263`, `20261122100005`). Missing `LegalEntity.*`, `StatutoryRegistration.*`, `TaxSettings.*`, `AuditLogs.View`, `PayrollProcessing.Approve`. | **REQUIRES FORWARD CATALOG MIGRATION** |
| `public.audit_logs.action` | Exists as **`public.audit_action` ENUM** (`'CREATE','UPDATE','DELETE','RESTORE','LOGIN','EXPORT'`). | **CANNOT BE IMPLEMENTED AS SPECIFIED (`CHAL-01` — `SQLSTATE 22P02` CRASH)** |
| `public.department_permissions`, `public.role_delegations`, `public.support_access_sessions`, `public.auth_invalidation_outbox` | **Do NOT exist** in `supabase/migrations/`. | **REQUIRES FORWARD MIGRATIONS** (Phases 1/3/6/8) |
| `public.user_permissions.effect` | **Does NOT exist** (`20261104000001:288-294` has no `effect` column). | **REQUIRES FORWARD MIGRATION** (Phase 5) |
| `private.is_assignable_organization_role(p_role_id, p_organization_id)` | Exists (`20261122150000:188-210`). Signature matches, but rejects `ORG_ADMIN` even for org owners and uses `search_path = pg_catalog, public, pg_temp`. | **AUTHORIZATION / SEARCH_PATH DEFECT** |
| `public.get_user_effective_permissions(p_organization_id, p_user_id)` | Legacy v1 exists (`20261104000002:115-206`). **Incompatible** with Phase 1 RPCs (fails department-less OrgAdmins). | **PHASE ORDERING DEFECT (`CHAL-05`)** |

---

## 6. CONCURRENCY AND THREAT SCENARIOS

### 6.1 Guarantee Terminology Assessment

| Guarantee Term | Actually Achieved by Proposed Design? | Independent Technical Assessment |
| :--- | :---: | :--- |
| **`READ COMMITTED`** | **YES** (PostgreSQL default) | Each SQL statement sees a fresh MVCC snapshot at statement start. |
| **Explicit Transaction Locking** | **PARTIAL** | Target rows are locked, **but actor authorization rows (`organization_members`, actor's `roles`, actor's `departments`) are NOT locked in `rpc_update_role_permissions` or `rpc_assign_user_role` (`CHAL-04`).** |
| **Authorization Ordering** | **NO (Broken for Disjoint Targets)** | Only holds when revocation and protected write lock the *same* row (e.g., org-wide revocation locking `organizations FOR UPDATE`). Fails when revoking actor's permission while actor mutates a different role/member. |
| **Serialization / `SERIALIZABLE` (SSI)** | **NO** | Correctly retracted by design (`HIGH-01`). |
| **Strict Serializability / Linearizable Revocation** | **NO** | Not achievable under `READ COMMITTED` + multi-instance TTL caches + async outbox. Tier C retains up to 60s staleness; Tier B misses delegator mutations (`CHAL-08`). |

### 6.2 Eight Mandatory Concurrent Race-Condition Scenarios

| # | Transaction A (Revocation / Change) | Transaction B (Protected Operation) | Current Design Ordering & Lock Behavior | Stale Auth Decision Possible? | Deadlock (`40P01`) Possible? | Required PostgreSQL Test |
| :-: | :--- | :--- | :--- | :---: | :---: | :--- |
| **1** | Revoke user B's `RolePermission.Edit` (`rpc_set_user_permission_override`) | User B runs `rpc_update_role_permissions` on Role R2 | Both take `organizations FOR SHARE`; Tx A locks `om(B)` + `up(B)`; Tx B locks `roles(R2)` + `rp(R2)`. **Zero overlapping locks!** | **YES (FAIL — `CHAL-04`)** — Tx B can read old snapshot, Tx A commits, Tx B commits after revocation. | No (disjoint rows) | Multi-conn PG test with barrier after Tx B's `get_user_effective_permissions()` |
| **2** | Deactivate Organization Member B (`om.is_active = false`) | Member B performs protected RPC (e.g., `rpc_update_role_permissions` or `rpc_assign_user_role` on User C) | Both take `organizations FOR SHARE`; Tx A locks `om(B) FOR UPDATE`; Tx B locks `roles`/`om(C)` — **not `om(B)`**. | **YES (FAIL — `CHAL-04`)** | No | Multi-conn PG test: member deactivation vs. member executing RPC |
| **3** | Deactivate Department D (`rpc_deactivate_department`) | Dept D user performs protected RPC | Tx A locks `organizations FOR SHARE`, `departments(D) FOR UPDATE`, `om(D members) FOR UPDATE`. Tx B does NOT lock `departments(D)` or `om(actor)`. | **YES (FAIL — `CHAL-04`)** | No | Multi-conn PG test: `rpc_deactivate_department` vs. dept member mutation |
| **4** | Remove Org Entitlement (`organizations FOR UPDATE`) | User performs protected RPC (`organizations FOR SHARE`) | **Serialized on `organizations` row.** If Tx A commits first, Tx B unblocks, takes fresh post-lock snapshot, sees disabled entitlement, aborts `23514`/`42501`. | **NO (DESIGN PASS)** *(assuming org entitlement mutation locks `organizations FOR UPDATE`)* | No (L1 first) | `SEC-CON-04` (multi-conn PG) |
| **5** | Revoke delegator's authority (role change or `DENY` on delegator) | Delegate performs protected RPC | Tx A locks `om(delegator)` / `roles(delegator_role)`; Tx B does NOT lock delegator's rows. Even worse, delegate's `auth_version` not bumped on role change (`CHAL-08`). | **YES (FAIL — `CHAL-04`, `CHAL-08`)** | No | Multi-conn PG test: delegator revocation vs. delegate write + Tier B cache check |
| **6** | Revoke delegation (`rpc_revoke_role_delegation`) | Delegate performs protected RPC | Tx A locks `organizations FOR SHARE`, `om(delegate) FOR UPDATE`, `role_delegations FOR UPDATE`. Tx B does NOT lock `om(delegate)` unless fixed. | **YES (FAIL — `CHAL-04`)** | No (fixed L4->L5 order in `rpc_revoke_role_delegation`) | `SEC-CON-02` + delegate-write barrier test |
| **7** | Change Role R1 permissions (`rpc_update_role_permissions` on R1) | User with Role R1 runs `rpc_update_role_permissions` on Role R2 | Tx A locks `roles(R1) FOR UPDATE`; Tx B locks `roles(R2) FOR UPDATE`. **Zero overlapping locks!** | **YES (FAIL — `CHAL-04`)** | Yes if Tx A/B lock two roles unsorted; also **YES (`40P01`)** vs direct RLS write on `user_roles` (`enforce_organization_role_assignment` locks `user_roles` -> `roles`) | Multi-conn PG test: R1 permission revoke vs. R1-holder mutating R2 |
| **8** | Reparent Department D (`rpc_reparent_department`) | Dept D user performs protected RPC | Tx A locks `departments(old, new, subtree)` + `om(subtree)`. Tx B does NOT lock `om(actor)` or `departments(D)`. | **YES (FAIL — `CHAL-04`)** | No if both sort `departments` by `id` | `SEC-CON-03` + reparent vs. member write test |

### 6.3 Step-by-Step TOCTOU Failure Sequence (Scenario 1 — `CHAL-04`)

```text
Time   Tx A (Admin Revokes Actor B)                    Tx B (Actor B Mutates Role R2)
────   ─────────────────────────────────────────────   ─────────────────────────────────────────────
t1     BEGIN (READ COMMITTED)                          BEGIN (READ COMMITTED)
t2     SELECT ... organizations (id=org) FOR SHARE     SELECT ... organizations (id=org) FOR SHARE
       [Acquired: SHARE compatible with SHARE]         [Acquired: SHARE compatible with SHARE]
t3     SELECT ... organization_members(B) FOR UPDATE   SELECT ... roles(R2) FOR UPDATE
       [Acquired]                                      [Acquired — disjoint from om(B)!]
t4     INSERT user_permissions(B, RolePermission.Edit, SELECT ... role_permissions(R2) FOR UPDATE
         effect='DENY')                                [Acquired — disjoint!]
t5     UPDATE organization_members(B) auth_version+1   CALL get_user_effective_permissions(org, B)
                                                       [Snapshot predates Tx A COMMIT -> RETURNS
                                                        'RolePermission.Edit' = TRUE!]
t6     COMMIT  <-- Revocation is now durable!
t7                                                     DELETE/INSERT role_permissions(R2)
t8                                                     COMMIT  <-- STALE PRIVILEGE WRITE SUCCEEDS
                                                                   AFTER REVOCATION COMMITTED!
```

**Fix Requirement:** Tx B MUST lock `organization_members(B) FOR SHARE` (and Actor B's `roles` / `departments` `FOR SHARE` in strict ascending UUID order alongside any target locks) **before** `t5`. Then Tx B blocks at `t3` until Tx A commits at `t6`, evaluates `get_user_effective_permissions(org, B)` on a post-`t6` snapshot, observes `DENY`, and aborts with `42501`.

---

## 7. ORGANIZATION NAMING ASSESSMENT

### 7.1 Independent Scan Reproduction & Reconciliation

Re-running the exact exclusion methodology from `PAYPULSE_CANONICAL_ORGANIZATION_NAMING_AUDIT.md` (excluding `.git`, `node_modules`, `dist`, `build`, `.output`, `.gemini`, `.vite`, `coverage`, lockfiles, and binaries) produced:

| Metric | Naming Audit (`v1.1.0`) | Independent Reproduction | Delta & Verified Explanation |
| :--- | :---: | :---: | :--- |
| **Files Scanned** | `412` | **`415`** | **+3 files:** The 3 new remediation documents (`CRITICAL_SECURITY_REMEDIATION_DESIGN`, `CANONICAL_ORGANIZATION_NAMING_AUDIT`, `REMEDIATION_EXECUTION_REPORT`) were created after `scan_naming.mjs` ran. |
| **Matching Files (`tenant` OR `organization`)** | `280` | **`283`** | **+3 files:** All 3 new docs match both terms. |
| **Matching Lines** | `9,932` | **`10,240`** | **+308 lines:** From the 3 new docs + updates to Roadmap/Matrix/Consistency Audit. |
| **Literal Token Occurrences** | `13,981` | **`14,621`** | **+640 tokens:** Properly distinguished from matching lines. |
| `tenantId` (exact word) | `778` | **`793`** | +15 doc mentions |
| `organization_id` (exact word) | `1,971` | **`2,087`** | +116 doc mentions |
| `organizationId` (exact word) | `513` | **`534`** | +21 doc mentions |
| `tenant_id` / `isTenantAdmin` / `requireTenantAdmin` | `17` / `169` / `92` | **`33` / `175` / `132`** | Increase entirely in `docs/security/` remediation tables. |

### 7.2 Verification of Specific Active Legacy Artifacts (`SOURCE-VERIFIED`)

- **`supabase/seeds/20261101000001_seed_catalog.sql`:** Confirmed **non-executable** against the current schema — lines 12–24 `TRUNCATE` nonexistent tables (`public.tenants`, `public.tenant_modules`, `public.leave_requests`, `public.leave_types`), and line 206 inserts into nonexistent `profiles.tenant_id` and `profiles.is_tenant_admin`. Referenced only in `ARCHITECTURE.md` and 10 historical docs under `docs/` (not executed by `supabase/config.toml` or `scripts/seed-live-supabase.ts`). Classification: **Obsolete Historical / Genuine Naming Inconsistency**.
- **`src/client/core/auth/AuthSessionManager.ts:21`:** Confirmed active (`tenant_id?: string` alongside `organization_id?: string` in `DecodedTokenPayload`). Classification: **Active Application Compatibility**.
- **`src/client/RootApp.tsx:83`:** Confirmed active (`role: user.isSuperAdmin ? 'Super Admin' : user.isTenantAdmin ? 'Tenant Admin' : 'Staff'`). Classification: **Active Legacy UI Label**.
- **Active Legacy Security Guards:** Confirmed 26 `requireTenantAdmin` routes across 6 files + 1 blanket admin bypass in `audit-logs.routes.ts:37` + `rbac.guard.ts:44` SuperAdmin bypass + `auth.middleware.ts:141,166` fallback/`user_metadata` trust + `repository.ts:1899-1901` in-memory bypass. Classification: **Active Security Usage (HIGH)**.

---

## 8. MIGRATION AND TEST EVIDENCE

### 8.1 Five-Stage Migration Verification Status

| Stage | Status | Evidence Classification | Verified Basis |
| :--- | :---: | :---: | :--- |
| **1. Files present on disk** | **31 / 31** | `SCHEMA-VERIFIED` | `supabase/migrations/20261104000001` through `20261123130000` inspected directly. |
| **2. Locally executed (PGlite)** | **31 / 31** | `SOURCE-VERIFIED` / `OPERATOR-REPORTED` | `pg-harness.ts:53-61` loads all `.sql` files in sorted order into PGlite. |
| **3. Locally recorded ledger** | **N/A** | `NOT-VERIFIED` | PGlite is ephemeral WASM; no local Docker Supabase ledger inspected. |
| **4. Remotely applied ledger** | **30 / 31 (1-Migration Gap)** | `OPERATOR-REPORTED` | Reported 30 versions through `20261122150000`; **`20261123130000` NOT applied remotely**; raw SQL output not attached. |
| **5. Remote schema verified** | **NOT VERIFIED** | `BLOCKED — EVIDENCE REQUIRED` | Remote database `fsnfqnbixitmmjmeogml` not directly inspected. |

### 8.2 Migration #31 (`20261123130000`) Conflict & Security Assessment

- **Filename:** `20261123130000_normalize_legal_entities_and_statutory_registrations.sql`.
- **Ordering:** Safely precedes any future `20261125...` RBAC migrations once applied remotely.
- **RBAC Security Gaps Found in Migration #31:** (1) Uses `ENABLE ROW LEVEL SECURITY` without `FORCE ROW LEVEL SECURITY`; (2) RLS policies rely on `private.is_organization_admin()` (which includes `private.is_super_admin()` bypass); (3) `organization_statutory_registrations` has no `organization_id` column; (4) legacy data migration (lines 342–358) copies plaintext `statutory_ids` values into `encrypted_value` without encryption.

### 8.3 Test Suite Coverage Gap Analysis

- **Test Count:** 38 `.test.ts` files verified on disk (`SOURCE-VERIFIED`); `655 tests passed` is **`OPERATOR-REPORTED`** (raw CLI stdout unavailable).
- **What Existing Tests Actually Exercise:** Legacy Express/in-memory RBAC, PGlite RLS for Migrations 1–31 (`database-function-security-hardening`, `security-phase1-*`), and `search_path IS NOT NULL` checks.
- **What Existing Tests Do NOT Exercise (Missing Acceptance Tests):**
  1. Multi-connection PostgreSQL concurrency, lock ordering, deadlock freedom (`40P01`), and TOCTOU elimination (`SEC-CON-01..04` + actor-lock scenarios).
  2. Explicit `DENY` precedence over role/direct/delegated grants and implicit `.View` (`SEC-USR-02..04`).
  3. SuperAdmin operational isolation at **both** Express and PostgreSQL RLS layers + 4-hour `support_access_sessions` (`SEC-DEF-04..06`).
  4. Temporary delegation lifecycle, 720h cap, anti-chaining, live delegator containment, and delegate `auth_version` cascade (`SEC-DEL-01..19`).
  5. Department deactivation/reactivation/reparenting and `ON DELETE RESTRICT` (`SEC-DPT-05..18`).
  6. `rpc_update_role_permissions` and `rpc_assign_user_role` atomicity, audit enum compliance, and idempotency (`SEC-ROL-01..05`).
  7. `BEFORE TRUNCATE` on `audit_logs`, JWT `TOKEN_CLAIM_CONFLICT`, and `user_metadata` rejection (`SEC-NAM-01..06`).

---

## 9. CROSS-DOCUMENT CONSISTENCY

| # | Contradiction / Drift | Conflicting Locations | Severity |
| :-: | :--- | :--- | :---: |
| 1 | **`payroll_runs` FK claim vs `PO-DEC-03`:** Claims `payroll_runs` has `department_id` with `ON DELETE RESTRICT` while `PO-DEC-03` keeps `payroll_runs` org-wide. | `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md:28,80,362` vs `:315` & `CRITICAL_SECURITY_REMEDIATION_DESIGN.md:949-953` | **HIGH** |
| 2 | **`audit_logs.action` enum mismatch:** RPC SQL inserts `'ROLE_PERMISSIONS_UPDATED'` / `'USER_ROLE_ASSIGNED'` into a 6-value ENUM column. | `CRITICAL_SECURITY_REMEDIATION_DESIGN.md:294,479` vs `20261104000003_audit_logs.sql:11,66` | **CRITICAL** |
| 3 | **Phase 1 `organization_permissions` prose vs SQL:** Prose allows missing rows in Phase 1 before Phase 2 backfill; SQL rejects any missing row (`op.module_action_id IS NULL`). | `CRITICAL_SECURITY_REMEDIATION_DESIGN.md:114` vs `:239-243` | **HIGH** |
| 4 | **SuperAdmin dual-membership prose vs SQL:** Prose allows fallthrough to `organization_members` if no support session; SQL unconditionally returns `ARRAY[]`. | `CRITICAL_SECURITY_REMEDIATION_DESIGN.md:526` vs `:621-644` | **MEDIUM** |
| 5 | **Lock-actor prose vs SQL:** Step B prose requires locking actor's `organization_members` row; RPC SQL and Lock Matrix omit it. | `CRITICAL_SECURITY_REMEDIATION_DESIGN.md:899` vs `:164-211,373-438,907-918` | **CRITICAL** |
| 6 | **Lock order contradiction with `supabase/AGENTS.md`:** `supabase/AGENTS.md:12` mandates `user_roles -> organization_members -> roles`, opposite to new hierarchy. | `supabase/AGENTS.md:12` vs `CRITICAL_SECURITY_REMEDIATION_DESIGN.md:890` | **HIGH** |
| 7 | **`SEC-USR-04` vs `get_user_effective_permissions()`:** Matrix expects `DENY: Payroll.View` to block `PUT /api/payroll/:id`; SQL leaves `Edit` granted and `rbac.guard.ts:70-85` re-grants `View`. | `SECURITY_ACCEPTANCE_MATRIX.md:87` vs `CRITICAL_SECURITY_REMEDIATION_DESIGN.md:855-872` & `rbac.guard.ts:70-85` | **CRITICAL** |
| 8 | **Nonexistent permission keys in Matrix/Routes:** `Payroll.Approve`, `Leave.Approve`, `AuditLogs.View` do not exist in `20261122100005` or `permissions.ts`. | `SECURITY_ACCEPTANCE_MATRIX.md:35,39,47`, `audit-logs.routes.ts:42` vs `20261122100005` | **HIGH** |
| 9 | **Stale ADR approval status, version labels & duplicate root file:** Consistency audit cites `v1.0.0`/`v2.4.0`, says Phase 3/8 pending ADR approval, and duplicates file at repo root. | `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md:306-308,351-352` & root copy | **LOW** |
| 10 | **Superseded baseline docs unedited inline:** `TARGET_DATABASE_DESIGN.md` & `PERMISSION_RESOLUTION_SPEC.md` still contain `Strict Serializability`, `search_path = public, pg_temp`, `fk_payroll_runs_department`, and `is_super_admin()` bypass. | `PAYPULSE_RBAC_TARGET_DATABASE_DESIGN.md`, `PAYPULSE_RBAC_PERMISSION_RESOLUTION_SPEC.md` | **MEDIUM** |

---

## 10. IMPLEMENTATION READINESS MATRIX

| Domain | Design Readiness | Schema Compatibility | Security Verification | Overall Readiness |
| :--- | :---: | :---: | :---: | :---: |
| **Database Design** | Partial | **FAIL** (`audit_action` enum, missing `auth_version` in P1) | Partial | **NOT READY** |
| **Permission Resolver** | **FAIL** (`CHAL-02`, `CHAL-03`) | Partial | **FAIL** | **NOT READY** |
| **Role Management RPCs** | **FAIL** (`CHAL-01`, `CHAL-04`, `CHAL-05`) | **FAIL** | **FAIL** | **NOT READY** |
| **Delegation Engine** | Partial (`CHAL-08` cache blind spot) | Forward migration req. | **FAIL** (Tier B/C staleness) | **NOT READY** |
| **Department Lifecycle** | **DESIGN PASS** (except doc drift) | Forward migration req. | Not implemented | **CONDITIONALLY READY (Post-P2)** |
| **Authentication / JWT** | **DESIGN PASS** | N/A | Live `auth.middleware.ts:141,166` unfixed | **READY FOR STAGE A2 SPEC ONLY** |
| **PostgreSQL RLS** | **FAIL** (`CHAL-03` SuperAdmin bypass, M31 `FORCE RLS`) | Live RLS unhardened | **FAIL** | **NOT READY** |
| **`SECURITY DEFINER`** | Partial (`CHAL-07` 15+ existing funcs unscheduled) | Live funcs use `pg_temp` | **FAIL** | **NOT READY** |
| **Frontend** | Not implemented | N/A | `RootApp.tsx:83`, `AuthSessionManager.ts:21` | **NOT READY (Awaits P6/A3)** |
| **Automated Tests** | Acceptance specs incomplete (`CHAL-06`, `CHAL-10`) | PGlite cannot test concurrency | **BLOCKED** (`OPERATOR-REPORTED`) | **NOT READY** |
| **Migration Pipeline** | **BLOCKED** (`20261123130000` parity gap) | 30/31 remote (reported) | **BLOCKED — EVIDENCE REQUIRED** | **NOT READY** |

---

## 11. REQUIRED REMEDIATION BEFORE AUTHORIZATION

### 11.1 Security Blockers (Mandatory Before Any Implementation Authorization)
1. **Fix Explicit `DENY` Bypass (`CHAL-02`):** Specify removal of `rbac.guard.ts:70-85` implicit `.View` re-derivation; restrict `expanded_actions` to canonical `m.code || '.View'`; align SQL/middleware with `SEC-USR-04` (mutating actions blocked when `View` is denied).
2. **Close PostgreSQL RLS SuperAdmin Bypass (`CHAL-03`):** Specify RLS remediation for `private.is_organization_member()`, `private.is_organization_admin()`, `private.get_profile_by_id()`, all operational RLS policies, `organization-context.service.ts:317`, and `audit-logs.routes.ts:37`; close `support_access_sessions` renewal/overlap loophole and reconcile line 526 vs 643.
3. **Fix Lock-Before-Authorize Actor Locking (`CHAL-04`):** Mandate locking the *actor's* `organization_members`, `roles`, and `departments` rows (`FOR SHARE`, sorted deterministically by UUID) before calling `get_user_effective_permissions()` (or `organizations FOR UPDATE` on revocations); revoke direct `authenticated` RLS writes on role/member/permission tables once RPCs deploy; reconcile `supabase/AGENTS.md:12`.
4. **Close Delegation Cache Invalidation Blind Spots (`CHAL-08`):** Add active-delegate `organization_members.auth_version` cascade to `rpc_update_role_permissions`, `rpc_deactivate_department`, `rpc_allocate_department_permissions`, and `rpc_reparent_department`.
5. **Complete Route & `SECURITY DEFINER` Inventories (`CHAL-06`, `CHAL-07`):** Map `audit-logs.routes.ts` and all 18 unprotected `GET` routes; schedule all 15+ existing `private.*` and `public.*` `SECURITY DEFINER` functions for `SET search_path = pg_catalog`; add `FORCE ROW LEVEL SECURITY` to Migration #31 tables.

### 11.2 Schema Blockers (Mandatory Before Phase 1)
1. **Fix `public.audit_logs.action` Enum Crash (`CHAL-01`):** Design forward migration adding an `event_code TEXT` column (or extending `public.audit_action`) and eliminating duplicate trigger-vs-RPC audit inserts on `roles`/`user_roles`/`departments`.
2. **Fix Phase 1 Dependency Ordering (`CHAL-05`):** Add `auth_version` columns to `organizations`, `departments`, `roles`, and `organization_members` in Phase 1; resolve `organization_permissions` backfill/onboarding gap; resolve Phase 1 dependency on Phase 6 `get_user_effective_permissions()` v2.

### 11.3 Product Owner Clarifications Needed (No ADR Reopening Required)
1. **Owner `ORG_ADMIN` Assignment (`CHAL-05`):** Confirm whether Organization Owners (`is_owner = true`) should be permitted to assign the tenant-owned `ORG_ADMIN` role via `rpc_assign_user_role` (currently blocked by `private.is_assignable_organization_role()`).
2. **`AuditLogs.View` & `PayrollProcessing.Approve` Keys (`CHAL-06`):** Confirm adding `AuditLogs.View` (and whether payroll approval uses `PayrollProcessing.Approve` or `PayrollProcessing.Edit`) in the forward catalog migration alongside `PO-DEC-01`/`PO-DEC-02`.

### 11.4 External Environment Blockers
1. **Gate D Raw Evidence & Migration #31 Parity (`CHAL-10`):** Attach raw `npm test` stdout (0 failures, 0 blocked) and raw remote `supabase_migrations.schema_migrations` query output; schedule authorized remote deployment of Migration #31 (`20261123130000`) prior to any `20261125...` RBAC migration.
2. **Real PostgreSQL 15+ Multi-Connection CI Runner:** Provision Docker/PostgreSQL 15+ for Track 3 concurrency/TOCTOU tests (`PGlite` cannot execute them).

### 11.5 Documentation-Only Corrections
1. Correct `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md` lines 28, 80, 306–308, 351–352, 362 (`CHAL-09`), remove duplicate root copy, and add supersession notices to `TARGET_DATABASE_DESIGN.md`, `PERMISSION_RESOLUTION_SPEC.md`, and `AGENTS.md`.

---

## 12. FINAL RECOMMENDATION

### What May Be Authorized Next (Documentation & Evidence Only)
1. **Targeted Architecture Remediation Pass (Documentation Only):** Update the remediation specifications to resolve `CHAL-01` through `CHAL-09` (specifically: `audit_action` enum fix, `rbac.guard.ts` + `Tenant.View` `DENY` fix, RLS SuperAdmin isolation, actor-row locking, Phase 1 schema/dependency alignment, delegate `auth_version` cascade, full route + `SECURITY DEFINER` inventories, and consistency cleanup).
2. **Gate D Raw Evidence Collection (Read-Only):** Capture and archive raw CI `npm test` stdout and remote `schema_migrations` ledger output.
3. **Independent Re-Validation:** Re-run challenge verification on the corrected design before presenting for Phase 1 / Stage A2 authorization.

### What MUST Remain Strictly Prohibited
- **RBAC Implementation Phases 1–10:** **PROHIBITED** until `CHAL-01`–`CHAL-08` are resolved in design and re-validated.
- **Terminology Migration Stages A2–A4:** **PROHIBITED** until explicitly authorized after route/catalog reconciliation.
- **Database Migrations, RLS/Function Changes, Application Code Changes, and Remote Deployments:** **PROHIBITED**.

---
*End of Independent Final RBAC Architecture Challenge Review (`1.0.0-INDEPENDENT-ARCHITECTURE-CHALLENGE`). Strictly Read-Only — Zero Pre-Existing Files Modified.*
