# PayPulse Project Deliverable Tracker

Evidence inventory verified **2026-12-13 (Asia/Manila)**. Statuses reflect artifact existence and verification tier (local/PGlite vs. hosted dev vs. production); they do not authorize deployment or database operations.

## Reusable Core Platform Deliverables (Foundation -> Auth -> Org -> RBAC)

| Phase / Deliverable | Expected Evidence | Status | Evidence / Note |
| :--- | :--- | :---: | :--- |
| **Phases 1 – 3 Foundation & Option C RBAC** | Migrations 1–27, RLS, composite FKs, baseline test suite | `VERIFIED` *(Dev Baseline)* | [`docs/PAYPULSE_PHASES_1_3_FINAL_ENGINEERING_REPORT.md`](../PAYPULSE_PHASES_1_3_FINAL_ENGINEERING_REPORT.md); 27 migrations & 510/510 baseline tests verified on dev; production approval NO. |
| **Stage 4b Slug & ACL Remediation** | Migration `20261127000001`, PG 17.12 validation | `VERIFIED` *(Dev Accepted)* | Accepted `2026-11-27` on `mdonkcclybalmvathrez` (`34/34` parity, `708/708` offline, `27/27` hosted); see [`PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md`](../security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md). |
| **WP-1 Permission Catalog & `PO-DEC-06`** | Migration `20261127000002`, audit & payroll approve guards | `VERIFIED` *(Dev Accepted w/ Quals)* | [`PAYPULSE_WP1_ACCEPTANCE_CLOSURE_REPORT.md`](../../PAYPULSE_WP1_ACCEPTANCE_CLOSURE_REPORT.md). |
| **WP-2 OrgAdmin Promotion RPC (`PO-DEC-08`)** | Migrations `20261127000003`, `20261128000002`, API/UI | `VERIFIED` *(Dev / Local)* | [`PAYPULSE_PO_DEC_08_WP2_SERVICE_ROLE_TRUST_BOUNDARY.md`](../../PAYPULSE_PO_DEC_08_WP2_SERVICE_ROLE_TRUST_BOUNDARY.md); `tests/wp2-*.test.ts`. |
| **WP-3 Atomic Claim-Aware Audit Triggers** | Migrations `20261128000003`–`20261129000003`, Audit Logs UI | `VERIFIED` *(Dev Accepted w/ Quals)* | [`PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md`](../../PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md) (`mdonkcclybalmvathrez`, ledger = 40). |
| **Org Settings CRUD & Legal Entities** | Migration `20261130000003`, Settings & Legal Entities UI | `VERIFIED` *(Local + PGlite)* | [`ORGANIZATION_SETTINGS_CRUD_REMEDIATION_HANDOVER.md`](../implementation/ORGANIZATION_SETTINGS_CRUD_REMEDIATION_HANDOVER.md); hosted NOT VERIFIED. |
| **Module 2 / 2.1 Department Management** | Migrations `20261130000004`, `20261201000001`, Dept UI | `VERIFIED` *(Local + PGlite)* | [`DEPARTMENT_MANAGEMENT_MODULE_2_1_REMEDIATION_HANDOVER.md`](../implementation/DEPARTMENT_MANAGEMENT_MODULE_2_1_REMEDIATION_HANDOVER.md) (`F-01`–`F-12` resolved); hosted & PG17 concurrency NOT VERIFIED. |
| **Module 3 (`P1`–`P4.1`) Organization Members** | Migrations `20261202000001`–`04`, outbox fencing, Member UI | `VERIFIED` *(Locally Accepted w/ Quals)* | [`PAYPULSE_MODULE_3_PHASE_P4_1_INDEPENDENT_ACCEPTANCE_REVIEW.md`](../../PAYPULSE_MODULE_3_PHASE_P4_1_INDEPENDENT_ACCEPTANCE_REVIEW.md); hosted & live browser NOT VERIFIED. |
| **P5.6A Authentication Foundation (`P5.6A.0`–`4-R1`)** | Express BFF `paypulse_rt` cookie, CSRF, memory AT, Web Locks, logout revocation, org switch | `VERIFIED` *(Locally Accepted w/ Quals)* | [`P5.6A-AUTHENTICATION-FOUNDATION-LOCAL-ACCEPTANCE.md`](../architecture/P5.6A-AUTHENTICATION-FOUNDATION-LOCAL-ACCEPTANCE.md) (16 targeted suites 228/228, offline Chromium); hosted Supabase NOT VERIFIED. |
| **P5.6B.1A–1C & P5.6B.2 Security Isolation** | Build verifier, env/startup/seed guards, dev/main `JWT_SECRET` split, legacy `.env` quarantine | `VERIFIED` *(Locally Accepted w/ Quals)* | [`P5.6B-2-INDEPENDENT-SECURITY-REMEDIATION-ACCEPTANCE.md`](../security/P5.6B-2-INDEPENDENT-SECURITY-REMEDIATION-ACCEPTANCE.md); hosted `main` JWT rotation & Gitleaks CLI OPEN. |
| **P5.6B.2A Local Security Cleanup** | Quarantine NTFS ACL protection, deployment doc reconciliation, `.gitleaks.toml` allowlist | `UNDER REVIEW` *(Ready for PO Review)* | [`P5.6B-2A-LOCAL-SECURITY-CLEANUP.md`](../security/P5.6B-2A-LOCAL-SECURITY-CLEANUP.md). |
| **Role Permission Matrix & User Overrides UI** | `/admin/permissions`, `/admin/security/user-overrides`, PostgreSQL-backed APIs & WP3 auditing | `VERIFIED` *(Locally Verified)* | `RolePermissionMatrixMain.tsx`, `UserPermissionOverridesMain.tsx`, `access-control.controller.ts`, `tests/permissions-matrix-and-overrides.test.ts` (78/78 suite pass, `verify-production-build.mjs` PASS); hosted NOT VERIFIED. |
| **Delegation Runtime (`WP-6` / `PO-DEC-07`)** | Delegation tables, RPCs, Resolver v3.2 | `NOT STARTED` *(Catalog Only)* | Catalog seeded in WP-1; runtime `NOT AUTHORIZED`. |

## HRIS & Payroll Domain Deliverables (Domain-Specific)

| Phase / Deliverable | Expected Evidence | Status | Evidence / Note |
| :--- | :--- | :---: | :--- |
| **PH Statutory & Tax Calculation Engine** | Migrations `20261130000001`–`02`, calculation engine, `/admin/statutory-tables` UI | `VERIFIED` *(Local + PGlite)* | `src/features/statutory/`, `tests/statutory-*.test.ts`; hosted DB NOT VERIFIED. |
| **Staff Profiles UI** | `/admin/profiles`, `src/features/users/` | `IN PROGRESS` | Backend routes/services exist; UI gated as `UNDER_DEVELOPMENT`. |
| **Payroll Processing UI** | `/payroll/compute`, `src/features/payroll/` | `IN PROGRESS` | Backend routes/services exist; UI gated as `UNDER_DEVELOPMENT`. |
| **Leave Requests & Policies UI** | `/leaves/requests`, `/leaves/types`, `src/features/leave-management/` | `IN PROGRESS` | Backend routes/services exist; UI gated as `UNDER_DEVELOPMENT`. |

## Deployment & Release Deliverables

| Phase / Deliverable | Expected Evidence | Status | Evidence / Note |
| :--- | :--- | :---: | :--- |
| **Hosted Staging Validation (`P5.6C`)** | Live Supabase auth hooks, RT rotation, HTTPS cookies, migrations 41–51 | `BLOCKED` | Requires hosted `main` JWT rotation, disposable staging target, and explicit PO authorization. |
| **Production Release** | Signed [`PRODUCTION_RELEASE_CHECKLIST.md`](../PRODUCTION_RELEASE_CHECKLIST.md) & security approval | `NOT STARTED` | Production approval NOT GRANTED (`SECURITY_PRODUCTION_READINESS.md`). |
