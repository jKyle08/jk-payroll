# PayPulse Master Phase Register

Status reflects repository evidence as of **2026-12-13 (Asia/Manila)** on `main` @ `54f595be4ce63fb382b3b20de17fdb1ef6d78196` (with uncommitted local worktree changes through `P5.6B.2A`). A specification is not implementation, an authored migration is not applied, and local acceptance does not constitute hosted staging or production approval.

---

## Summary

| Phase / Workstream | Layer | Objective | Status | Verified Completion | Dependencies / Acceptance Summary |
| :--- | :--- | :--- | :---: | :--- | :--- |
| **Phases 1 – 3 (`1.0`–`3.1`)** | Core Foundation & RBAC | Core schema, multi-tenancy, Decision P-01 Option C RBAC, migrations 1–27 | `CONDITIONALLY COMPLETE` | Verified on dev/remote PG (27 migrations, 510/510 baseline tests); prod approval NO | Baseline closed in [`PAYPULSE_PHASES_1_3_FINAL_ENGINEERING_REPORT.md`](../PAYPULSE_PHASES_1_3_FINAL_ENGINEERING_REPORT.md) & [`SECURITY_REMEDIATION_MASTER_TRACKER.md`](../security/SECURITY_REMEDIATION_MASTER_TRACKER.md). |
| **Stage 4b & Stage 5** | Core Governance | Slug/ACL fixes (`FIND-S4-01/03/04`) & PO policy approvals (`PO-DEC-05..07`) | `CONDITIONALLY COMPLETE` | Dev accepted (`mdonkcclybalmvathrez`, 34 migrations); prod approval NO | Accepted `2026-11-27` in [`PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md`](../security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md). |
| **WP-1 – WP-3** | Core RBAC & Audit | Permission catalog, OrgAdmin promotion RPC (`PO-DEC-08`), atomic claim-aware audit triggers | `CONDITIONALLY COMPLETE` | Dev accepted w/ qualifications (`mdonkcclybalmvathrez`, 40 migrations); prod approval NO | Closed in [`PAYPULSE_WP1_ACCEPTANCE_CLOSURE_REPORT.md`](../../PAYPULSE_WP1_ACCEPTANCE_CLOSURE_REPORT.md) & [`PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md`](../../PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md). |
| **Org Settings & Statutory Engine** | Core Org + HRIS Domain | Org Settings CRUD parity, Legal Entities CRUD, PH Statutory & Tax Engine + UI | `CONDITIONALLY COMPLETE` | Local unit + PGlite verified (`20261130000001`–`03`); hosted NOT VERIFIED | Handover in [`ORGANIZATION_SETTINGS_CRUD_REMEDIATION_HANDOVER.md`](../implementation/ORGANIZATION_SETTINGS_CRUD_REMEDIATION_HANDOVER.md). |
| **Module 2 / 2.1 (Departments)** | Core Org Structure | Department CRUD, ADR-012 deactivate/reactivate lifecycle, `F-01`–`F-12` remediation | `CONDITIONALLY COMPLETE` | Local unit (57/57 suites, 856/856 tests at closure) + PGlite verified (`20261130000004`, `20261201000001`); hosted NOT VERIFIED | Handover in [`DEPARTMENT_MANAGEMENT_MODULE_2_1_REMEDIATION_HANDOVER.md`](../implementation/DEPARTMENT_MANAGEMENT_MODULE_2_1_REMEDIATION_HANDOVER.md). |
| **Module 3 (`P1`–`P4.1`, Org Members)** | Core Membership & RBAC | Tenant membership foundation, lifecycle hardening, `auth_version` outbox fencing, backend cutover, Member UI | `CONDITIONALLY COMPLETE` | Independently accepted locally (`PASS WITH QUALIFICATIONS`, migrations `20261202000001`–`04`); hosted & live browser NOT VERIFIED | Acceptance in [`PAYPULSE_MODULE_3_PHASE_P4_1_INDEPENDENT_ACCEPTANCE_REVIEW.md`](../../PAYPULSE_MODULE_3_PHASE_P4_1_INDEPENDENT_ACCEPTANCE_REVIEW.md). |
| **P5.6A (`P5.6A.0`–`P5.6A.4-R1`)** | Core Authentication | Express BFF server-managed sessions, HttpOnly RT cookie, CSRF, memory-only AT, Web Locks, upstream logout revocation, cookie-backed org switching | `CONDITIONALLY COMPLETE` | Locally accepted (`PASS WITH QUALIFICATIONS`; 16 targeted suites 228/228, offline Chromium); hosted Supabase NOT VERIFIED | Closure in [`P5.6A-AUTHENTICATION-FOUNDATION-LOCAL-ACCEPTANCE.md`](../architecture/P5.6A-AUTHENTICATION-FOUNDATION-LOCAL-ACCEPTANCE.md). |
| **P5.6B (`P5.6B.0`–`P5.6B.2A`)** | Core Security & Env Isolation | Production build safety, `PAYPULSE_ENV` contract, startup/seed guards, dev/main secret separation, quarantine NTFS ACL lockdown | `CONDITIONALLY COMPLETE` | `P5.6B.1A–1C` independently accepted (`P5.6B.2`); `P5.6B.2A` completed & ready for PO review | Acceptance in [`P5.6B-2-INDEPENDENT-SECURITY-REMEDIATION-ACCEPTANCE.md`](../security/P5.6B-2-INDEPENDENT-SECURITY-REMEDIATION-ACCEPTANCE.md) & [`P5.6B-2A-LOCAL-SECURITY-CLEANUP.md`](../security/P5.6B-2A-LOCAL-SECURITY-CLEANUP.md). |
| **Remaining RBAC UIs & Delegation (`WP-6`)** | Core RBAC Extensions | Standalone Role Permission Matrix UI, User Permission Overrides UI, Delegation runtime (`PO-DEC-07`) | `IN PROGRESS` / `NOT AUTHORIZED` | Backend access-control APIs + `Delegation` catalog exist; UIs gated as `UNDER_DEVELOPMENT`; `WP-6` runtime `NOT AUTHORIZED` | [`src/features/system-state/types.ts`](../../src/features/system-state/types.ts), [`PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md`](../security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md). |
| **HRIS & Payroll Domain UIs** | HRIS / Payroll Domain | Staff Profiles (`/admin/profiles`), Payroll Processing (`/payroll/compute`), Leave Requests (`/leaves/requests`), Leave Policies (`/leaves/types`) | `IN PROGRESS` | Backend routes/services exist; frontend routes intentionally gated behind `<UnderDevelopmentPage />` | [`src/client/RootApp.tsx`](../../src/client/RootApp.tsx#L474-L534), [`src/features/system-state/types.ts`](../../src/features/system-state/types.ts#L80-L115). |
| **Hosted Staging & Production Release (`P5.6C`)** | Deployment & Ops | Hosted Supabase auth/hook/RT validation, migrations 41–51 remote push, `main` JWT rotation, production release sign-off | `BLOCKED` | `0` hosted validations run for `P5.6A`/`P5.6B`/migrations `41`–`51`; production approval `NO` | [`PRODUCTION_RELEASE_CHECKLIST.md`](../PRODUCTION_RELEASE_CHECKLIST.md), [`SECURITY_PRODUCTION_READINESS.md`](../security/SECURITY_PRODUCTION_READINESS.md). |

---

## Detailed Phase Records

### Phases 1 – 3 (`1.0` – `3.1`) — Multi-Tenant Foundation & Option C RBAC
- **Objective:** Establish multi-tenant schema, composite FKs, RLS isolation in `private` schema, invitation-based onboarding, and Decision P-01 Option C 3-tier cascading RBAC.
- **Status:** `CONDITIONALLY COMPLETE` (Pre-Production/Staging Baseline verified on dev; production approval not granted).
- **Evidence:** [`docs/PAYPULSE_PHASES_1_3_FINAL_ENGINEERING_REPORT.md`](../PAYPULSE_PHASES_1_3_FINAL_ENGINEERING_REPORT.md), [`docs/security/SECURITY_REMEDIATION_MASTER_TRACKER.md`](../security/SECURITY_REMEDIATION_MASTER_TRACKER.md), checkpoint commit `54f595b`.

### Stage 4b, Stage 5, and WP-1 – WP-3 — RBAC Governance & Atomic Audit Architecture
- **Objective:** Remediate dev ACL/slug findings (`FIND-S4-01/03/04`), reconcile PO decisions (`PO-DEC-05`–`08`), enforce permission catalog & `PayrollProcessing.Approve` separation (WP-1), implement owner-only OrgAdmin promotion RPC (WP-2), and cut over to claim-aware immutable audit triggers (WP-3).
- **Status:** `CONDITIONALLY COMPLETE` (Accepted on dev `mdonkcclybalmvathrez` through migration 40; production deployment not approved).
- **Evidence:** [`PAYPULSE_WP1_ACCEPTANCE_CLOSURE_REPORT.md`](../../PAYPULSE_WP1_ACCEPTANCE_CLOSURE_REPORT.md), [`PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md`](../../PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md), [`docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md`](../security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md).

### Organization Settings CRUD & Statutory Engine (`2026-11-30`)
- **Objective:** Achieve PostgreSQL persistence parity for Organization Settings, implement Legal Entities CRUD, harden statutory identifier encryption, and deliver the Philippine Statutory & Tax Calculation Engine + UI (`/admin/statutory-tables`).
- **Status:** `CONDITIONALLY COMPLETE` (Implemented, unit-tested, and PGlite-verified locally; hosted DB validation not run).
- **Migrations:** `20261130000001`–`20261130000003`.
- **Evidence:** [`docs/implementation/ORGANIZATION_SETTINGS_CRUD_REMEDIATION_HANDOVER.md`](../implementation/ORGANIZATION_SETTINGS_CRUD_REMEDIATION_HANDOVER.md).

### Module 2 / 2.1 — Department Management CRUD & ADR-012 Lifecycle (`2026-11-30` – `2026-12-01`)
- **Objective:** Implement hierarchical department management with ADR-012 deactivate/reactivate lifecycle (no physical delete) and remediate all 12 independent acceptance findings (`F-01`–`F-12`).
- **Status:** `CONDITIONALLY COMPLETE` (Locally remediated and PGlite-verified; standalone PG17 concurrency, browser E2E, and hosted validation not run).
- **Migrations:** `20261130000004`, `20261201000001`.
- **Evidence:** [`docs/implementation/DEPARTMENT_MANAGEMENT_INDEPENDENT_ACCEPTANCE_REVIEW.md`](../implementation/DEPARTMENT_MANAGEMENT_INDEPENDENT_ACCEPTANCE_REVIEW.md), [`docs/implementation/DEPARTMENT_MANAGEMENT_MODULE_2_1_REMEDIATION_HANDOVER.md`](../implementation/DEPARTMENT_MANAGEMENT_MODULE_2_1_REMEDIATION_HANDOVER.md).

### Module 3 (`P1` – `P4.1`) — Organization Members (`2026-12-02` – `2026-12-06`)
- **Objective:** Deliver tenant-scoped `organization_members` foundation, deactivate/reactivate lifecycle, `auth_version` + outbox fencing, backend cutover, and full Organization Members UI (`/admin/organization-members`) with P4.1 remediation (`P4-REV-01`–`05`).
- **Status:** `CONDITIONALLY COMPLETE` (`PASS WITH QUALIFICATIONS` in independent acceptance review; minor Low observations `P4.1-REV-01/02`, live browser switching and hosted DB not run).
- **Migrations:** `20261202000001`–`20261202000004`.
- **Evidence:** [`PAYPULSE_MODULE_3_PHASE_P4_1_INDEPENDENT_ACCEPTANCE_REVIEW.md`](../../PAYPULSE_MODULE_3_PHASE_P4_1_INDEPENDENT_ACCEPTANCE_REVIEW.md).

### P5.6A (`P5.6A.0` – `P5.6A.4-R1`) — Authentication Foundation (`2026-12-12`)
- **Objective:** Replace browser-stored tokens with Option B server-managed Supabase sessions via same-origin Express BFF: `HttpOnly` `paypulse_rt` cookie, double-submit CSRF (`paypulse_csrf`), memory-only access tokens, cross-tab Web Locks (`RefreshLockCoordinator`), current-session upstream revocation (`scope='local'`), and cookie-backed organization switching.
- **Status:** `CONDITIONALLY COMPLETE` (`LOCALLY ACCEPTED WITH QUALIFICATIONS`; production readiness not declared).
- **Open Qualifications:** Hosted Supabase validation (`custom_access_token_hook`, live RT rotation, HTTPS `Secure` cookies), `A4-REV-05` & `P5.6A.3-QUAL-01..03` (Low), Firefox `BLOCKED`, Safari `NOT VERIFIED`, and legacy CSRF test maintenance in `tests/security-org-context-phase2.test.ts`.
- **Evidence:** [`docs/architecture/P5.6A-AUTHENTICATION-FOUNDATION-LOCAL-ACCEPTANCE.md`](../architecture/P5.6A-AUTHENTICATION-FOUNDATION-LOCAL-ACCEPTANCE.md).

### P5.6B (`P5.6B.0` – `P5.6B.2A`) — Environment & Secret Isolation (`2026-12-12`)
- **Objective:** Audit and remediate pre-staging secret/environment isolation: production build safety (`P5.6B.1A`), startup/env/seed guards (`P5.6B.1B`), local dev/main credential separation & legacy `.env` quarantine (`P5.6B.1C`), independent acceptance (`P5.6B.2`), and local security cleanup of quarantine NTFS ACLs, docs, and `.gitleaks.toml` (`P5.6B.2A`).
- **Status:** `CONDITIONALLY COMPLETE` (`P5.6B.1A–1C` accepted with qualifications; `P5.6B.2A` completed and awaiting PO review).
- **Open Qualifications:** `P5.6B2-HOSTED-01` (High — hosted `main` JWT signing-secret rotation requires separate PO authorization), inactive hosted secret retention in `.env.main.local` (`ALLOW_LOCAL_JWT=false`), and `P5.6B2-SCAN-01` (Low — Gitleaks CLI binary not installed locally).
- **Evidence:** [`docs/security/P5.6B-2-INDEPENDENT-SECURITY-REMEDIATION-ACCEPTANCE.md`](../security/P5.6B-2-INDEPENDENT-SECURITY-REMEDIATION-ACCEPTANCE.md), [`docs/security/P5.6B-2A-LOCAL-SECURITY-CLEANUP.md`](../security/P5.6B-2A-LOCAL-SECURITY-CLEANUP.md).

### Remaining RBAC Extensions & HRIS/Payroll Domain UIs
- **Objective:** Deliver standalone UIs for `RolePermission` (`/admin/permissions`), `UserPermission` (`/admin/security/user-overrides`), `EmployeeProfile` (`/admin/profiles`), `PayrollProcessing` (`/payroll/compute`), `RequestForLeave` (`/leaves/requests`), `TypeOfLeave` (`/leaves/types`), plus `WP-6` Delegation runtime.
- **Status:** `IN PROGRESS` (backend APIs mounted in `src/server/routes/index.ts`; frontend routes gated behind `<UnderDevelopmentPage />`; `WP-6` not authorized).
- **Evidence:** [`src/client/RootApp.tsx`](../../src/client/RootApp.tsx#L474-L534), [`src/features/system-state/types.ts`](../../src/features/system-state/types.ts#L70-L115).

### Hosted Staging Validation & Production Release (`P5.6C` / Release Gate)
- **Objective:** Execute hosted Supabase validation on a designated disposable staging project, push/verify migrations `41`–`51`, rotate hosted `main` JWT signing secret, and complete [`PRODUCTION_RELEASE_CHECKLIST.md`](../PRODUCTION_RELEASE_CHECKLIST.md).
- **Status:** `BLOCKED` / `NOT STARTED` (requires separate PO authorization).
