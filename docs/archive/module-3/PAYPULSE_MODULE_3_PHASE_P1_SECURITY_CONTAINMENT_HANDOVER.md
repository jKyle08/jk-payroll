# PAYPULSE — MODULE 3, PHASE P1: ORGANIZATION MEMBERS SECURITY CONTAINMENT HANDOVER

**Project:** PayPulse (JK Payroll)  
**Module:** Module 3 — Organization Members (Phase P1 Only)  
**Date:** 2026-12-02  
**Status:** **PHASE P1 IMPLEMENTED & LOCALLY VERIFIED — READY FOR INDEPENDENT SECURITY REVIEW**  
**Scope:** Strictly Phase P1 security containment (`OM-CRIT-01`, `OM-CRIT-02`, `OM-HIGH-03`, `OM-HIGH-04`, `OM-HIGH-07`). Zero database migrations; zero P2–P5 implementation.

---

## A. Executive Summary

### P1 Objectives
Close the five critical and high-severity prerequisite security vulnerabilities identified in `PAYPULSE_ORGANIZATION_MEMBERS_PREREQUISITE_SECURITY_READINESS_AUDIT.md` without rewriting the authentication architecture, without adding database migrations, and without implementing deferred Phase P2–P5 functionality.

### Findings Addressed & Final Status

| Phase Item | Finding ID | Vulnerability Closed | Status |
|---|---|---|---|
| **P1-01** | `OM-CRIT-01` | Unverified base64 JWT refresh bypass & session disclosure in `POST /api/auth/refresh` | **REMEDIATED & TEST-VERIFIED** |
| **P1-02** | `OM-CRIT-02` | Cross-tenant permission-evaluation IDOR in `POST /api/access-control/evaluate` | **REMEDIATED & TEST-VERIFIED** |
| **P1-03** | `OM-HIGH-03` | Promoted `ORG_ADMIN` not recognized by `authMiddleware`, `authService`, or `repository` | **REMEDIATED & TEST-VERIFIED** |
| **P1-04** | `OM-HIGH-04` | Inactive profiles, inactive memberships, and inactive/expired orgs establishing sessions; fabricated `Default Organization` | **REMEDIATED & TEST-VERIFIED** |
| **P1-05** | `OM-HIGH-07` | `profiles.department_id` used as an authorization fallback across middleware, session, permission, and scoping paths | **REMEDIATED & TEST-VERIFIED** |

### Remaining Risks (Explicitly Deferred to P2–P5)
- `OM-HIGH-05` (`auth_version` runtime validation & `auth_invalidation_outbox` consumer), `OM-HIGH-06` (`organization_members` WP3 audit trigger & audited lifecycle RPC), `OM-HIGH-13` (full PostgreSQL cutover of `/api/users*`, `/api/user-roles*`, and frontend org switcher), `OM-MED-08..12`, and external standalone PostgreSQL / hosted Supabase / browser E2E validation remain explicitly deferred to Phases P2–P5.
- HTTP `supertest` integration tests could not bind loopback `127.0.0.1` inside the socket-restricted sandbox (`connect EACCES 127.0.0.1`); all non-socket unit tests and in-memory PGlite integration suites (239/239 executed tests) passed with zero failures.

---

## B. Repository Baseline and Final State

| Metric | Initial Baseline (Before P1) | Final State (After P1) |
|---|---|---|
| **Repository Root** | `C:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll` | `C:/Users/HP_06/.gemini/antigravity-ide/scratch/jk-payroll` |
| **Branch** | `main` | `main` |
| **HEAD Commit** | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` | `54f595be4ce63fb382b3b20de17fdb1ef6d78196` |
| **Staged Files** | `0` | `0` |
| **Deleted Files** | `0` | `0` |
| **Modified Tracked Files (` M`)** | `36` | `46` (`36` pre-existing preserved + `10` newly modified in P1; `src/server/db/repository.ts` was already among the 36 pre-existing modified files and received surgical P1 additions only) |
| **Untracked Entries (`??`)** | `16` | `18` (`16` pre-existing preserved + `tests/module3-phase-p1-security-containment.test.ts` + `PAYPULSE_MODULE_3_PHASE_P1_SECURITY_CONTAINMENT_HANDOVER.md`) |

### Pre-Existing Changes Preserved
All 36 pre-existing modified files and 16 pre-existing untracked files/directories (Department Management Module 2.1, Organization Settings CRUD, Statutory Engine, Dashboard modules, `docs/implementation/`, and migrations `20261128000001`–`20261201000001`) were preserved untouched.

### Files Modified or Created by Phase P1
1. `src/features/auth/auth.service.ts` (P1-01, P1-03, P1-04, P1-05)
2. `src/features/auth/auth.controller.ts` (P1-04 — pass validated `organizationId` in `GET /api/auth/me`)
3. `src/features/auth/types.ts` (P1-04 — optional `isOrganizationAdmin`, `requiresOrganizationSelection`, `organizations` fields on `UserSessionData`)
4. `src/server/middleware/auth.middleware.ts` (P1-03, P1-04, P1-05)
5. `src/features/organizations/organization-context.service.ts` (P1-03, P1-04 — `isOrganizationAdminRoleCode`, `resolveActiveOrganizationAdminStatus`, `fetchEligibleActiveMemberships`)
6. `src/features/access-control/access-control.controller.ts` (P1-02)
7. `src/features/access-control/access-control.schema.ts` (P1-02 — optional `userId` for self-evaluation)
8. `src/features/access-control/services/permission.service.ts` (P1-05)
9. `src/features/dashboard/dashboard.guards.ts` (P1-05)
10. `src/server/middleware/data-scoping.middleware.ts` (P1-05)
11. `src/server/db/repository.ts` (P1-03, P1-05 — surgical additions only; all pre-existing edits preserved)
12. `tests/module3-phase-p1-security-containment.test.ts` *(new — 17 negative security tests)*
13. `PAYPULSE_MODULE_3_PHASE_P1_SECURITY_CONTAINMENT_HANDOVER.md` *(new — this report)*

### Files Intentionally Not Changed
- Zero migrations created or modified (`supabase/migrations/*` untouched).
- Zero changes to `rpc_assign_organization_admin()`, `record_audit_log()`, onboarding forms, statutory engine, Organization Settings CRUD, Department Module 2.1, payroll, Employee Profiles, delegation, or frontend UI pages.
- Display-only/analytics references to `profiles.departmentId` in `src/features/dashboard/dashboard.service.ts`, `src/features/audit-logs/audit-logs.service.ts`, and `src/features/departments/services/department.client.ts` were intentionally left outside P1 as they do not influence authorization or tenant isolation.

### Git & Database Safety Confirmation
- **Confirmed:** Zero prohibited Git commands (`reset`, `checkout`, `switch`, `stash`, `clean`, `restore`, `revert`, `add`, `commit`) were executed.
- **Confirmed:** Zero hosted Supabase projects (including `fsnfqnbixitmmjmeogml`), production databases, or persistent databases were accessed or mutated.

---

## C. Finding-by-Finding Remediation

### 1. P1-01 — `OM-CRIT-01`: Unverified JWT Refresh Bypass
- **Original Vulnerability:** `POST /api/auth/refresh` accepted a client-provided `token` without `refreshToken`, base64-decoded segment 2 without verifying signature/issuer/audience/expiration, extracted `sub`/`userId`, and called `resolveUserSession(userId)`.
- **Root Cause:** `authService.refreshToken()` (`src/features/auth/auth.service.ts:563-580`) manually parsed base64 JWT payloads instead of performing cryptographic verification.
- **Files & Functions Changed:** `src/features/auth/auth.service.ts` (`AuthService.refreshToken`).
- **Exact Security Behavior Implemented:**
  - When `refreshToken` is supplied, validates strictly via `supabaseAnon.auth.refreshSession({ refresh_token })` and requires `data.user` + `data.session.access_token`, then runs hardened `resolveUserSession()`.
  - When `refreshToken` is omitted: **production (`ENV.NODE_ENV === 'production'`) and `!ENV.ALLOW_LOCAL_JWT` fail closed** (`'Valid refresh token is required'`).
  - In non-production with `ENV.ALLOW_LOCAL_JWT=true`, cryptographically verifies `token` via `jwt.verify(token, ENV.JWT_SECRET, { algorithms: ['HS256'], issuer: ENV.JWT_ISSUER, audience: ENV.JWT_AUDIENCE })` and requires a non-empty string `decoded.sub` (never reading `userId` or unverified payloads).
- **Tests Proving Correction:** `tests/module3-phase-p1-security-containment.test.ts` (5 test blocks covering forged `sub`, forged `userId`, missing/invalid signature, expired, wrong issuer, wrong audience, malformed, production bare-token rejection, valid local verified refresh, and valid Supabase `refreshSession` flow).
- **Remaining Qualifications:** Frontend `AuthSessionManager.ts` does not yet store/send Supabase `refresh_token` in production (tracked for P3/P4); when refresh fails, `AuthSessionManager` fails closed to session timeout and `/login`.

### 2. P1-02 — `OM-CRIT-02`: Cross-Tenant Permission-Evaluation IDOR
- **Original Vulnerability:** `POST /api/access-control/evaluate` loaded `db.getProfileById(req.body.userId)` and evaluated `user.tenantId` with no permission guard and no tenant match check.
- **Root Cause:** `accessControlController.evaluatePermission()` trusted client-supplied `userId` and used the target user's profile to choose the tenant.
- **Files & Functions Changed:** `src/features/access-control/access-control.controller.ts` (`evaluatePermission`), `src/features/access-control/access-control.schema.ts` (`evaluatePermissionSchema`).
- **Exact Security Behavior Implemented:**
  - Derives actor identity (`req.user.userId`) and organization (`req.organization?.id || req.user.organizationId`) exclusively from verified server context; fails closed (`403 ORGANIZATION_CONTEXT_REQUIRED`) if missing.
  - Defaults to self-evaluation when `userId` is omitted.
  - Rejects ordinary members attempting to evaluate any `userId !== actor.userId` with `403 PERMISSION_EVALUATION_FORBIDDEN`.
  - For authorized administrators evaluating another user, validates target membership in the **actor's active organization** via `validateUserOrganizationMembership(organizationId, targetUserId)` and returns `404 ORGANIZATION_MEMBER_NOT_FOUND` on mismatch without cross-tenant leakage.
  - Ignores client-supplied `departmentId`. Uses PostgreSQL `get_user_effective_permissions()` in production (failing closed to `[]`).
- **Tests Proving Correction:** `tests/module3-phase-p1-security-containment.test.ts` (4 test blocks covering ordinary member cross-user `403`, Owner cross-tenant `404`, missing org context `403`, and valid self + same-org admin evaluation).
- **Remaining Qualifications:** None for P1.

### 3. P1-03 — `OM-HIGH-03`: Promoted `ORG_ADMIN` Recognition
- **Original Vulnerability:** `authMiddleware`, `authService`, and `db.getUserEffectivePermissions()` recognized org admins only from `membership?.isOwner || profile.isTenantAdmin`, ignoring `ORG_ADMIN` role assignments created by `rpc_assign_organization_admin()`.
- **Root Cause:** Authorization checked the legacy single-org `profiles.is_organization_admin` boolean instead of active membership + `user_roles`/`roles` (`ORG_ADMIN`).
- **Files & Functions Changed:** `src/features/organizations/organization-context.service.ts` (`isOrganizationAdminRoleCode`, `resolveActiveOrganizationAdminStatus`), `src/server/middleware/auth.middleware.ts`, `src/features/auth/auth.service.ts`, `src/server/db/repository.ts` (`hasActiveOrganizationAdminRole`, `getUserEffectivePermissions`).
- **Exact Security Behavior Implemented:**
  - Resolves `isOrganizationAdmin` from active `organization_members` (`isOwner`) OR active `user_roles` / `organization_members.role_id` referencing an active `ORG_ADMIN` / `ORGANIZATION_ADMIN` role in the selected organization (queried live from PostgreSQL in non-test runtimes).
  - Never treats promoted `ORG_ADMIN` as `isOrganizationOwner` (`isOrganizationOwner` remains `false`; owner-only `requireOrganizationOwner` continues to reject non-owner `ORG_ADMIN`).
  - Stale `profiles.isTenantAdmin = true` without owner status or active `ORG_ADMIN` role no longer grants admin privileges.
  - Deactivating membership or deactivating/removing the `ORG_ADMIN` role immediately revokes `isOrganizationAdmin`.
- **Tests Proving Correction:** `tests/module3-phase-p1-security-containment.test.ts` (2 comprehensive test blocks) + `tests/integration/wp2-org-admin-promotion.integration.test.ts` (11/11 passed).
- **Remaining Qualifications:** Full cutover of legacy `/api/user-roles` CRUD routes to PG RPCs remains in P3.

### 4. P1-04 — `OM-HIGH-04`: Inactive Account & Membership Session Issuance
- **Original Vulnerability:** `resolveUserSession()` did not check `profiles.is_active`, did not require an active `organization_members` row, ignored remote org `is_active`/`status`/`end_date`, and fabricated `'Default Organization'` / `'APEX-HLTH'`. Live non-prod `authMiddleware` read stale in-memory `db.profiles` first.
- **Root Cause:** Legacy fallback defaults and unguarded in-memory cache preference in `auth.service.ts` and `auth.middleware.ts`.
- **Files & Functions Changed:** `src/features/auth/auth.service.ts` (`resolveUserSession`, `switchOrganization`), `src/features/auth/auth.controller.ts` (`me`), `src/features/auth/types.ts`, `src/features/organizations/organization-context.service.ts` (`fetchEligibleActiveMemberships`), `src/server/middleware/auth.middleware.ts`.
- **Exact Security Behavior Implemented:**
  - Rejects `profile.is_active === false` unconditionally (`403 USER_ACCOUNT_INACTIVE`).
  - Queries PostgreSQL directly in all live runtimes (production AND live development); in-memory `db` fixtures restricted strictly to offline Vitest mode.
  - Validates organization existence (`404`), active membership (`403`), and full organization eligibility (`is_active`, `status`, `end_date`) via `fetchOrganizationById` + `validateOrganizationEligibility`.
  - Never fabricates `'Default Organization'` / `'APEX-HLTH'` for membership-less users (returns empty org context & `effectivePermissions: []`).
  - Supports multi-organization users: deactivating one membership leaves the global profile active and other active org memberships usable; when `>1` eligible active organizations exist on initial login, returns `requiresOrganizationSelection: true` with `organizations[]` instead of silently picking an arbitrary org.
- **Tests Proving Correction:** `tests/module3-phase-p1-security-containment.test.ts` (4 comprehensive test blocks) + `tests/wp2-corrective-hardening.test.ts` (WP2-REV-04 live cache freshness tests passed).
- **Remaining Qualifications:** Production org-switching token rotation (replacing local HS256 token in `switchOrganization` + wiring `AppLayout.tsx`) remains in P3/P4.

### 5. P1-05 — `OM-HIGH-07`: Remove `profiles.department_id` as Authorization Fallback
- **Original Vulnerability:** `authMiddleware:292` fell back to `profile.departmentId` when `organization_members.department_id` was `null`; `authService`, `permissionService`, and `db.assignUserPermissions` read `profiles.department_id` exclusively.
- **Root Cause:** Legacy profile-level department references left over from pre-multi-org schema.
- **Files & Functions Changed:** `src/server/middleware/auth.middleware.ts`, `src/features/auth/auth.service.ts`, `src/features/access-control/services/permission.service.ts`, `src/server/db/repository.ts` (`assignUserPermissions`), `src/features/dashboard/dashboard.guards.ts`, `src/server/middleware/data-scoping.middleware.ts`.
- **Exact Security Behavior Implemented:**
  - `authMiddleware` sets `req.user.departmentId = membership?.departmentId ?? null` (never falling back to `profiles.department_id`).
  - `resolveUserSession` and `switchOrganization` resolve department strictly from `membership?.departmentId ?? null`.
  - `permissionService.getEligibleModulesForUser` and `db.assignUserPermissions` validate active `organization_members`, `member.departmentId`, and `isDepartmentLineageActive(tenantId, member.departmentId)` (preserving Module 2.1 active-lineage protection).
  - `dashboard.guards.ts` and `data-scoping.middleware.ts` enforce active same-org department lineage and fail closed to empty/`Self` scope when unassigned or inactive.
- **Tests Proving Correction:** `tests/module3-phase-p1-security-containment.test.ts` (2 comprehensive test blocks) + `tests/integration/department-postgres-parity.integration.test.ts` (5/5 passed) + `tests/security-phase1-1-1-correction.test.ts` (19/19 passed).
- **Remaining Qualifications:** Display-only references in `dashboard.service.ts`, `audit-logs.service.ts`, and `department.client.ts` intentionally deferred; DB-level deprecation guard on `profiles.department_id` deferred to P2.

---

## D. Product Owner Decision Preservation

Explicitly confirmed preserved across all Phase P1 changes:
- **Owner-only `ORG_ADMIN` promotion & demotion:** Preserved (`PO-DEC-05`, `PO-DEC-05b`, `PO-DEC-08`); `rpc_assign_organization_admin()` untouched; promoted `ORG_ADMIN`s remain `isOrganizationOwner = false` and blocked from `requireOrganizationOwner`.
- **Deactivation-only membership lifecycle:** Preserved; `organization_members.is_active` retained; no status enum introduced; no physical deletion added; deactivating one membership preserves global profile and other org memberships.
- **Multi-organization selection after authentication:** Preserved and enforced (`requiresOrganizationSelection` + `organizations[]` when `>1` active memberships exist).
- **Lookup-oriented Organization Members design:** Preserved; no general CRUD endpoints added in P1.
- **Permission Catalog Guardrails:** Zero references, seeds, grants, or registrations of `OrganizationMember.View`, `OrganizationMember.Add`, or `OrganizationMember.Edit` anywhere in the codebase. Future lifecycle permissions `OrganizationMember.Deactivate` and `OrganizationMember.Reactivate` were **not** prematurely added in P1 (deferred to P2).
- **Manual invitation delivery:** Preserved untouched.

---

## E. Regression Results

| Command | Scope | Result | Notes / Limitations |
|---|---|---|---|
| `npx tsc --noEmit` | Full TypeScript project | **PASS (exit 0)** | Zero compiler/type errors across `src/` and `tests/`. |
| `npx vitest run tests/module3-phase-p1-security-containment.test.ts` | New P1 negative security suite | **17/17 PASSED** | Covers all 5 P1 findings (P1-01..P1-05). |
| `npx vitest run --hookTimeout 30000 --testTimeout 30000 tests/wp3-application-audit-rpc-cutover.test.ts tests/security-phase1-1-1-correction.test.ts tests/auth-session-timeout.test.ts tests/session-recovery.test.ts tests/statutory-calculation-engine.test.ts` | WP3 audit CI guards, Phase 1.1.1, session recovery, statutory engine | **70/70 PASSED** | 100% pass rate. |
| `npx vitest run --hookTimeout 30000 --testTimeout 30000 tests/integration/wp2-org-admin-promotion.integration.test.ts tests/integration/wp3-audit-trigger-and-rpc.integration.test.ts tests/integration/department-postgres-parity.integration.test.ts tests/integration/org-settings-postgres-parity.integration.test.ts tests/integration/unit1-unit2-rbac-postgres.integration.test.ts tests/integration/security-phase1-postgres.integration.test.ts tests/integration/security-phase1-1-1-postgres.integration.test.ts tests/integration/security-phase1-2-provisioning.integration.test.ts` | 8 in-memory **PGlite** PostgreSQL integration suites (all 44 migrations) | **147/147 PASSED** | Full WP2, WP3, Module 2.1, Org Settings, Unit 1/2 RBAC, Phase 1/1.1.1/1.2 provisioning parity verified. |
| `npx vitest run tests/wp2-corrective-hardening.test.ts` | WP2 cache freshness + PO-DEC-08 CI guards + 3 HTTP `supertest` cases | **5/5 non-HTTP PASSED; 3 HTTP BLOCKED** | 3 `supertest` tests failed with `connect EACCES 127.0.0.1` due to sandbox loopback port-binding restriction (not a code defect). |
| Hosted Supabase suites (`vitest.hosted.config.ts`) | Hosted Supabase | **NOT EXECUTED** | Prohibited by P1 database restrictions. |

**Total Executed & Passing Tests:** **239 / 239 executable offline tests PASSED (0 real failures)**.

---

## F. Deferred Work (Not Implemented in P1)

- **Phase P2 (Database Foundation):** Forward-only migration for `organization_members` `record_audit_log()` trigger + row-scoped claim branch (`0d`), `OrganizationMember.Deactivate` & `OrganizationMember.Reactivate` permission catalog seeding, `rpc_execute_audited_member_mutation()` (atomic deactivation/reactivation/reassignment + `auth_version` + `auth_invalidation_outbox` + `audit_logs`), owner-only `ORG_ADMIN` demotion RPC, invitation active-ancestor lineage & unique pending invite hardening, and defensive `profiles.department_id` DB guard.
- **Phase P3 (Backend PG Cutover):** PG-backed Organization Members lookup & lifecycle routes, PG cutover of `/api/user-roles*`, production org-switching token flow, runtime `auth_version`/outbox session invalidation, and PG alignment of `data-scoping.middleware.ts`.
- **Phase P4 (Frontend Lookup UI):** Organization Members administrative lookup table (Balanced Glossy Graphite), deactivation/reactivation controls gated by `OrganizationMember.Deactivate`/`Reactivate`, owner-only promotion/demotion UI, org switcher wiring, and removal of adjacent mock fallbacks.
- **Phase P5 (External Validation):** Standalone PostgreSQL multi-connection concurrency testing, hosted Supabase staging preflight, live auth revocation E2E, browser E2E, and independent production acceptance review.

---

## G. Final Recommendation

**Phase P1 is COMPLETE and READY FOR INDEPENDENT SECURITY REVIEW.**

- Do **not** claim production readiness (Phases P2–P5 and external validation remain required).
- Recommend running the HTTP `supertest` suites (`npm test`) in an un-sandboxed local shell during independent review to confirm loopback HTTP assertions alongside the 239/239 passing offline/PGlite tests.
- **Stopped after Phase P1 as instructed. Awaiting explicit Product Owner authorization before beginning Phase P2.**
