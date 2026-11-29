# PAYPULSE — REPOSITORY CLEANUP INVENTORY & DELETION MANIFEST

**Document Reference:** `PAYPULSE_REPOSITORY_CLEANUP_INVENTORY.md`  
**Date:** November 29, 2026  
**Project:** PayPulse (JK Payroll)  
**Phase:** Phase 1 — Read-Only Inventory, Classification & Proposed Manifests (**APPROVAL GATE**)  
**Execution Status:** **NO FILES DELETED, MOVED, RENAMED, OR MODIFIED**  
**Scope Constraints:** Documentation and test artifact audit only. Zero changes to application source code, SQL migrations (including untouched/unapplied `20261128000001_register_dashboard_modules.sql`), database objects, `.env*`, `supabase/.temp/project-ref`, or Git state.

---

## A. Repository Overview

### 1. Exact Inventory Counts (Excluding `node_modules/`, `.git/`, `dist/`)

| Asset Class | Count | Notes |
| :--- | :---: | :--- |
| **Total Repository Files** | **553** | Excludes `node_modules/`, `.git/`, `dist/` |
| **Total Markdown Files (`.md`)** | **183** | `3,609.7 KB` total across root, `docs/`, `src/`, `supabase/`, `tests/` |
| **Vitest Test Source Files (`*.test.ts`)** | **52** | `40` unit/API/UI/security suites in `tests/` + `12` integration suites in `tests/integration/` (`50` offline + `2` hosted) |
| **Shared Test Helpers** | **1** | `tests/integration/helpers/pg-harness.ts` |
| **Local PG 17 Validation & Concurrency Scripts** | **7** | `scripts/local-pg17/*` (`.ps1`, `.sql`, `.mjs`) |
| **Operational / Test Runner Scripts** | **3** | `scripts/run-hosted-tests.mjs`, `scripts/run-with-env.mjs`, `scripts/seed-live-supabase.ts` |
| **Staging SQL Verification Scripts** | **2** | `supabase/staging/phase1_1_1_*.sql` (actively executed by `security-phase1-1-1-postgres.integration.test.ts`) |
| **Temporary / Generated Test Artifacts** | **0** | Zero `.log`, `.tmp`, `.out`, `.bak`, `.txt`, `.xml`, or generated coverage/report files present |

### 2. Relevant Documentation Directories

- **Repository Root (`./`):** `19` Markdown files (`README.md`, `ARCHITECTURE.md`, `AGENTS.md`, `2` mandatory WP3 governance/verification records, `14` WP1/WP2/WP3/RBAC reports).
- **`docs/security/`:** `72` Markdown files (`5` mandatory canonical RBAC documents, `CONSOLIDATED_SECURITY_SPECIFICATION.md`, `PAYPULSE_CANONICAL_DOMAIN_TERMINOLOGY_SPEC.md`, `38` superseded V1–V7 drafts/reports/stub, `14` historical Phase 3/RBAC docs, `12` active/referenced security baselines & matrices).
- **`docs/archive/`:** `44` Markdown files (`README.md` + `4` Phase 1 + `16` Phase 2 + `23` Phase 3/review — already archived and indexed).
- **`docs/design-system/`:** `8` Markdown files (`4` active production standards + `4` historical phase audit/implementation reports).
- **`docs/project-management/`:** `8` Markdown files (active governance trackers and dashboard).
- **`docs/` (Other Active Subdirectories):** `11` Markdown files (`docs/architecture/`, `docs/database/`, `docs/decisions/`, `docs/deployment/`, `docs/onboarding/`, `docs/testing/`, `docs/PRODUCTION_*.md`, `docs/PAYPULSE_PHASES_1_3_FINAL_ENGINEERING_REPORT.md`).
- **Scoped Agent Rules (`src/`, `supabase/`, `tests/`):** `20` `AGENTS.md` files (plus root `AGENTS.md` = `21` total).

### 3. Test Directories & Configuration Files

- **Test Configuration:** `vitest.config.ts` (offline suite: `50` files; explicitly excludes `2` hosted suites), `vitest.hosted.config.ts` (hosted suite: `2` files, run exclusively via `npm run test:hosted` -> `scripts/run-hosted-tests.mjs`), `package.json` (`test`, `test:watch`, `test:hosted`).
- **CI Workflows:** No `.github/` directory exists in the repository.
- **Test Directories:** `tests/`, `tests/integration/`, `tests/integration/helpers/`, `scripts/local-pg17/`, `supabase/staging/`.

### 4. Mandatory Canonical Documents — Exact Location Verification

All 7 mandatory canonical documents from Section 2 were located and verified intact. Note the exact directory split (5 in `docs/security/`, 2 in repository root):

| Mandatory Document | Exact Repository Path | Status | Action |
| :--- | :--- | :---: | :---: |
| `PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Active Canonical | **KEEP (Protected)** |
| `PAYPULSE_RBAC_ARCHITECTURE_DECISIONS.md` | `docs/security/PAYPULSE_RBAC_ARCHITECTURE_DECISIONS.md` | Active Canonical | **KEEP (Protected)** |
| `PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | Active Canonical | **KEEP (Protected)** |
| `PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | Active Canonical | **KEEP (Protected)** |
| `PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` | `docs/security/PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` | Active Canonical | **KEEP (Protected)** |
| `PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md` | `PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md` | Final Milestone Closure | **KEEP (Protected)** |
| `PAYPULSE_WP3_PRODUCTION_GATING_FINAL_INDEPENDENT_VERIFICATION_REPORT.md` | `PAYPULSE_WP3_PRODUCTION_GATING_FINAL_INDEPENDENT_VERIFICATION_REPORT.md` | Final Independent Evidence | **KEEP (Protected)** |

---

## B. Markdown Classification (All 183 Files Accounted For)

### B.1 Mandatory Canonical & Final Closure Documents (7 Files — KEEP)

| File path | Category | Current purpose | Status | References | Recommended action | Reason |
| :--- | :---: | :--- | :---: | :--- | :---: | :--- |
| `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | A | Single source of truth for RBAC security architecture | Active | 5 files (3 canonical) | **KEEP** | Mandatory canonical document (never delete/rename/move) |
| `docs/security/PAYPULSE_RBAC_ARCHITECTURE_DECISIONS.md` | A | Authoritative RBAC ADRs | Active | 13 files (1 canonical) | **KEEP** | Mandatory canonical document (never delete/rename/move) |
| `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | A | Consolidated security findings & WP3 closure tracker (rev 1.3.4) | Active | 4 files (2 canonical) | **KEEP** | Mandatory canonical document (never delete/rename/move) |
| `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | A | Authoritative staged deployment dependency graph | Active | 3 files (1 canonical) | **KEEP** | Mandatory canonical document (never delete/rename/move) |
| `docs/security/PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` | A | Authoritative security acceptance matrix | Active | 3 files (1 canonical) | **KEEP** | Mandatory canonical document (never delete/rename/move) |
| `PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md` | B | Formal WP3 development milestone closure record (`ACCEPTED — PASS`) | Historical (Final) | 2 files (1 canonical) | **KEEP** | Mandatory canonical closure record (never delete/rename/move) |
| `PAYPULSE_WP3_PRODUCTION_GATING_FINAL_INDEPENDENT_VERIFICATION_REPORT.md` | B | Controlling final independent WP3 verification report (`PASS`) | Historical (Final) | 2 files (2 canonical) | **KEEP** | Mandatory final independent evidence (never delete/rename/move) |

### B.2 Root & Scoped Operating Rules, Core Engineering & Operational Docs (49 Files — KEEP)

| File path | Category | Current purpose | Status | References | Recommended action | Reason |
| :--- | :---: | :--- | :---: | :--- | :---: | :--- |
| `AGENTS.md` + 20 scoped `AGENTS.md` (`src/**`, `supabase/`, `tests/`) | A | Root and directory-scoped AI engineering operating rules | Active | Root `AGENTS.md` | **KEEP** | Active repository governance rules |
| `README.md` | A | System overview, setup, and run/test commands | Active | `docs/archive/README.md`, `SECURITY_REMEDIATION_MASTER_TRACKER.md` | **KEEP** | Primary developer entry point |
| `ARCHITECTURE.md` | A | System architecture and 3-tier cascading RBAC overview | Active | 20 files (4 canonical) | **KEEP** | Canonical architecture entry point |
| `docs/architecture/CONSOLIDATED_ARCHITECTURE.md` | A | Consolidated system topology and multi-tenancy spec | Active | `AGENTS.md`, `README.md`, `docs/archive/README.md` | **KEEP** | Active canonical reference |
| `docs/database/CONSOLIDATED_DATABASE_GUIDE.md` | A | PostgreSQL schema, migrations, constraints, triggers | Active | `AGENTS.md`, `README.md`, `docs/archive/README.md` | **KEEP** | Active database reference |
| `docs/database/LOCAL_POSTGRESQL_17_VALIDATION_GUIDE.md` | A | Reproducible local PG 17 validation & concurrency guide | Active | References `scripts/local-pg17/*` | **KEEP** | Active operational test environment guide |
| `docs/decisions/ARCHITECTURAL_DECISION_RECORDS.md` | A | Foundational ADRs (Decisions P-01 through P-05) | Active | `docs/archive/README.md` | **KEEP** | Authoritative foundational ADRs |
| `docs/deployment/DEPLOYMENT_AND_MIGRATION_PROCEDURES.md` | A | Migration, preflight, and rollback procedures | Active | `docs/archive/README.md` | **KEEP** | Active deployment standard |
| `docs/onboarding/CONSOLIDATED_ONBOARDING_SPECIFICATION.md` | A | SuperAdmin onboarding & atomic provisioning RPC spec | Active | `docs/archive/README.md` | **KEEP** | Active onboarding specification |
| `docs/security/CONSOLIDATED_SECURITY_SPECIFICATION.md` | A | Consolidated auth, RBAC, RLS, and fail-closed spec | Active | `AGENTS.md`, `docs/archive/README.md` | **KEEP** | Active security specification |
| `docs/security/PAYPULSE_CANONICAL_DOMAIN_TERMINOLOGY_SPEC.md` | A | Ratified domain terminology specification | Active | Cited by security specs | **KEEP** | Active ratified terminology standard |
| `docs/testing/TESTING_AND_ACCEPTANCE_CRITERIA.md` | A | Test architecture and acceptance criteria | Active | `README.md`, `ARCHITECTURE.md`, `docs/archive/README.md` | **KEEP** | Active testing reference |
| `docs/PRODUCTION_DEPLOYMENT.md` | A | Production deployment runbook | Active | Referenced by release checklist | **KEEP** | Active operational runbook |
| `docs/PRODUCTION_RELEASE_CHECKLIST.md` | A | Production release readiness checklist | Active | Operational release gate | **KEEP** | Active operational checklist |
| `docs/PAYPULSE_PHASES_1_3_FINAL_ENGINEERING_REPORT.md` | B | Master Phase 1–3 implementation & deployment report | Historical (Final) | `docs/archive/README.md` | **KEEP** | Final Phase 1–3 engineering closure record |
| `docs/security/SUPABASE_DEV_DEPLOYMENT_REPORT.md` | B | Fresh Supabase dev initialization & verification report | Historical (Final) | 4 files (PM tracker, archive) | **KEEP** | Unique environment initialization evidence |
| `docs/archive/README.md` | A | Index and authority notice for `docs/archive/` | Active | Archive root | **KEEP** | Required index for archived docs |
| `docs/design-system/COMPONENT_STANDARDS.md`, `DESIGN_TOKENS.md`, `FRONTEND_UI_GUIDELINES.md`, `THEMING_GUIDELINES.md` (4 files) | A | Production UI design system standards | Active | Referenced by UI & tests | **KEEP** | Active frontend standards |
| `docs/design-system/APPLICATION_UI_ADOPTION_AUDIT.md`, `DESIGN_SYSTEM_AUDIT.md`, `DESIGN_SYSTEM_ENFORCEMENT_PHASE3.md`, `DESIGN_SYSTEM_IMPLEMENTATION_REPORT.md` (4 files) | B | Completed UI design system audits & phase 3 enforcement evidence | Historical (Final) | Referenced by `tests/design-system-phase3.test.ts` & design-system docs | **KEEP** | Final UI audit evidence referenced by tests |
| `docs/project-management/*.md` (8 files) | A | Master project dashboard, phase/decision/risk/deliverable registers | Active | Cross-referenced across PM docs | **KEEP** | Active project governance trackers |

### B.3 Already-Archived Historical Docs (`docs/archive/`, 43 Files — KEEP)

| File path | Category | Current purpose | Status | References | Recommended action | Reason |
| :--- | :---: | :--- | :---: | :--- | :---: | :--- |
| `docs/archive/phase-1/*.md` (4 files) | B/C | Archived Phase 1 security remediation & evidence | Historical | Indexed in `docs/archive/README.md` | **KEEP** | Already properly archived |
| `docs/archive/phase-2/*.md` (16 files) | B/C | Archived Phase 2 database & RBAC proposals/closure | Historical | Indexed in `docs/archive/README.md` | **KEEP** | Already properly archived |
| `docs/archive/phase-3/*.md` & `review/*.md` (23 files) | B/C | Archived Phase 3.0 execution & SQL peer review reports | Historical | Indexed in `docs/archive/README.md` | **KEEP** | Already properly archived |

### B.4 Referenced `docs/security/` & Root Final Evidence Docs (16 Files — KEEP)

| File path | Category | Current purpose | Status | References | Recommended action | Reason |
| :--- | :---: | :--- | :---: | :--- | :---: | :--- |
| `PAYPULSE_WP1_ACCEPTANCE_CLOSURE_REPORT.md` | B | Final WP1 acceptance closure & residual-data reconciliation | Historical (Final) | 4 canonical docs (`FINDINGS_TRACKER`, `SECURITY_ARCHITECTURE`, `ACCEPTANCE_MATRIX`, `DEPENDENCY_GRAPH`) | **KEEP** | Final WP1 milestone evidence directly cited by 4 canonical docs |
| `PAYPULSE_PO_DEC_08_WP2_SERVICE_ROLE_TRUST_BOUNDARY.md` | B | Formal Product Owner decision brief (`PO-DEC-08` Option A) | Historical (Final) | `PAYPULSE_WP2_CORRECTIVE_HARDENING_AND_PO_DEC_08_HANDOVER_REPORT.md`, `PAYPULSE_WP3_APPLICATION_AUDIT_RPC_CUTOVER_HANDOVER_REPORT.md` | **KEEP** | Unique PO decision record explaining service-role trust boundary |
| `docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX_V6.md` | B | 87 baseline V6 acceptance test specifications | Historical (Referenced) | Canonical `PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` (L17) | **KEEP** | Directly referenced by canonical matrix for 87 detailed test specs |
| `docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX_V7.md` | B | 55 targeted V7 acceptance test specifications | Historical (Referenced) | Canonical `PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` (L18) | **KEEP** | Directly referenced by canonical matrix for 55 detailed test specs |
| `docs/security/SECURITY_REMEDIATION_MASTER_TRACKER.md` | A/B | Phase 1–3 security remediation master tracker | Active/Historical | 16 files (`PRODUCTION_DEPLOYMENT.md`, `PRODUCTION_RELEASE_CHECKLIST.md`, PM trackers) | **KEEP** | Heavily linked by active production & PM docs |
| `docs/security/SECURITY_PRODUCTION_READINESS.md` | A/B | Phase 1–3 security production readiness assessment | Active/Historical | 11 files (`PRODUCTION_DEPLOYMENT.md`, `PRODUCTION_RELEASE_CHECKLIST.md`, `ARCHITECTURE.md`) | **KEEP** | Heavily linked by active production & PM docs |
| `docs/security/SECURITY_REMEDIATION_DECISION_LOG.md` | B | Phase 1–3 security remediation decision log | Historical (Final) | 5 files (`PAYPULSE_CANONICAL_DOMAIN_TERMINOLOGY_SPEC.md`, `SECURITY_REMEDIATION_MASTER_TRACKER.md`) | **KEEP** | Historical security decision evidence with active references |
| `docs/security/SECURITY_ARCHITECTURE_BASELINE.md` | B | Security architecture baseline summary | Historical | `SECURITY_REMEDIATION_MASTER_TRACKER.md` | **KEEP** | Referenced by master tracker |
| `docs/security/PAYPULSE_AUTHORIZATION_ARCHITECTURE_REVIEW_AND_IMPLEMENTATION_PLAN.md` | B | Combined authorization architecture review | Historical | `PAYPULSE_CANONICAL_DOMAIN_TERMINOLOGY_SPEC.md` | **KEEP** | Referenced by ratified terminology spec |
| `docs/security/PHASE_3_0_1_AUTHORIZATION_MODEL_DECISION.md` | B | Phase 3.0.1 authorization model decision | Historical | `PAYPULSE_MASTER_PHASE_REGISTER.md` | **KEEP** | Referenced by active PM register |
| `docs/security/PHASE_3_0_1_THREE_LEVEL_AUTHORIZATION_ARCHITECTURE.md` | B | Phase 3.0.1 three-level authorization design | Historical | `PAYPULSE_MASTER_PHASE_REGISTER.md` | **KEEP** | Referenced by active PM register |
| `docs/security/PHASE_3_0_2_SINGLE_ORGANIZATION_AUTHORIZATION_ARCHITECTURE.md` | B | Phase 3.0.2 single-org authorization architecture | Historical | `PAYPULSE_MASTER_PHASE_REGISTER.md`, `PAYPULSE_DECISION_AND_APPROVAL_REGISTER.md` | **KEEP** | Referenced by active PM registers |
| `docs/security/PHASE_3_1_GATE_0_1_PREFLIGHT_REPORT.md` | B | Phase 3.1 Gate 0–1 preflight evidence | Historical | 4 files (`SECURITY_PRODUCTION_READINESS.md`, PM trackers) | **KEEP** | Referenced by active readiness & PM docs |
| `docs/security/PHASE_3_1_SUPERADMIN_ROLE_ASSIGNMENT_REMEDIATION.md` | B | Phase 3.1 SuperAdmin role assignment remediation | Historical | 3 active PM trackers | **KEEP** | Referenced by active PM trackers |
| `docs/security/PHASE_3_1B_DATABASE_ROLE_AUTHORIZATION_REMEDIATION.md` | B | Phase 3.1B DB role authorization remediation | Historical | 2 active PM trackers | **KEEP** | Referenced by active PM trackers |
| `docs/security/PHASE_3_1C_REAL_POSTGRESQL_VERIFICATION.md` | B | Phase 3.1C real PostgreSQL verification evidence | Historical | 2 active PM trackers | **KEEP** | Referenced by active PM trackers |

### B.5 Historical Evidence Candidates for Archival (19 Files — ARCHIVE)

| File path | Category | Current purpose | Status | References | Recommended action | Reason |
| :--- | :---: | :--- | :---: | :--- | :---: | :--- |
| `PAYPULSE_WP2_INDEPENDENT_SECURITY_REVIEW.md` | B | Final independent WP2 security review | Historical (Final) | `PAYPULSE_PO_DEC_08_WP2_SERVICE_ROLE_TRUST_BOUNDARY.md` (plain text) | **ARCHIVE** (`docs/archive/wp2/`) | Retains WP2 independent review evidence while decluttering root |
| `PAYPULSE_WP2_CORRECTIVE_HARDENING_AND_PO_DEC_08_HANDOVER_REPORT.md` | B/C | WP2 corrective hardening & PO-DEC-08 safeguards handover | Historical | Zero canonical refs | **ARCHIVE** (`docs/archive/wp2/`) | Only post-review WP2 hardening record; retain in archive |
| `WP3_FINAL_INDEPENDENT_SECURITY_ACCEPTANCE_REPORT.md` | B | Prior independent WP3 acceptance (`PASS WITH QUALIFICATIONS`, closed `WP3-POST-01..04`) | Historical (Final) | 3 canonical docs (`FINDINGS_TRACKER` §7.1, `WP3_CLOSURE`, `WP3_FINAL_VERIFICATION`) | **ARCHIVE** (`docs/archive/wp3/`) — **`REQUIRES APPROVAL`** | Contains unique verification evidence for `WP3-POST-01..04`; PO may prefer KEEP in root or ARCHIVE |
| `PAYPULSE_WP3_PRODUCTION_GATING_INDEPENDENT_ACCEPTANCE_REPORT.md` | C | Short intermediate WP3-ACC acceptance summary reconciled by final verification report | Superseded | 2 canonical docs (`FINDINGS_TRACKER` §8, `WP3_CLOSURE` — listed as `(Preserved)`) | **ARCHIVE** (`docs/archive/wp3/`) — **`REQUIRES APPROVAL`** | Reconciled by `PAYPULSE_WP3_PRODUCTION_GATING_FINAL_INDEPENDENT_VERIFICATION_REPORT.md`, but cited as `(Preserved)` |
| `PAYPULSE_WP3_PRODUCTION_GATING_REMEDIATION_HANDOVER_REPORT.md` | C | Developer handover for WP3-ACC-01..05 remediation | Superseded | 3 canonical docs (`FINDINGS_TRACKER` §8, `WP3_CLOSURE`, `WP3_FINAL_VERIFICATION` — listed as `(Preserved)`) | **ARCHIVE** (`docs/archive/wp3/`) — **`REQUIRES APPROVAL`** | Superseded by final verification report, but cited as `(Preserved)` |
| `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V2.md` | C | V2 security defect traceability matrix | Historical | Cited as range `V2..V6` in `FINDINGS_TRACKER` §3 | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Preserves historical defect lineage cited by canonical tracker |
| `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V3.md` | C | V3 security defect traceability matrix | Historical | Cited as range `V2..V6` in `FINDINGS_TRACKER` §3 | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Preserves historical defect lineage cited by canonical tracker |
| `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V4.md` | C | V4 security defect traceability matrix | Historical | Cited as range `V2..V6` in `FINDINGS_TRACKER` §3 | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Preserves historical defect lineage cited by canonical tracker |
| `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V5.md` | C | V5 security defect traceability matrix | Historical | Cited as range `V2..V6` in `FINDINGS_TRACKER` §3 | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Preserves historical defect lineage cited by canonical tracker |
| `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V6.md` | C | V6 security defect traceability matrix | Historical | Cited as range `V2..V6` in `FINDINGS_TRACKER` §3 | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Preserves historical defect lineage cited by canonical tracker |
| `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V7.md` | C | V7 security defect traceability matrix | Historical | Cited directly in `FINDINGS_TRACKER` §3 | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Preserves V7 defect lineage cited by canonical tracker |
| `docs/security/PAYPULSE_ADR_012_013_PRODUCT_OWNER_DECISION_REVIEW.md` | B | Formal PO decision review package for ADR-012 & ADR-013 | Historical (Final) | Only superseded V1 docs | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Unique PO decision context; retain in archive |
| `docs/security/PAYPULSE_INDEPENDENT_FINAL_RBAC_ARCHITECTURE_CHALLENGE_REVIEW.md` | B | First independent RBAC architecture challenge review | Historical (Final) | Only superseded V2/V3 docs | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Independent review evidence explaining V2–V7 controls |
| `docs/security/PAYPULSE_SECOND_INDEPENDENT_V2_TECHNICAL_CHALLENGE_REVIEW.md` | B | Second independent V2 technical challenge review | Historical (Final) | Only superseded V3 docs | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Independent review evidence explaining V3–V7 controls |
| `docs/security/PAYPULSE_CANONICAL_ORGANIZATION_NAMING_AUDIT.md` | C | Repository-wide organization naming audit | Historical | Only superseded V1 docs | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Historical naming audit supporting terminology spec |
| `docs/security/PAYPULSE_AUTHORIZED_IMPLEMENTATION_COMPLETION_AND_REMAINING_WORK_REPORT.md` | C | Stage A2 / Unit 1–2 implementation completion report | Historical | None | **ARCHIVE** (`docs/archive/rbac-v1-v7/`) | Captures Unit 1–2 / Stage A2 milestone state |
| `docs/security/ORGANIZATION_ADMIN_AUTHORITY_ASSESSMENT.md` | C | Phase 3.0 read-only org-admin authority assessment | Historical | None | **ARCHIVE** (`docs/archive/phase-3/`) | Unreferenced Phase 3.0 assessment; belongs in existing `docs/archive/phase-3/` |
| `docs/security/PHASE_3_1_MIGRATION_20_PREDEPLOYMENT_REVIEW.md` | C | Phase 3.1 Migration 20 pre-deployment review | Historical | None | **ARCHIVE** (`docs/archive/phase-3/`) | Unreferenced Phase 3.1 review; belongs in existing `docs/archive/phase-3/` |
| `docs/security/ROLE_NORMALIZATION_ASSESSMENT.md` | C | TENANT_ADMIN vs ORG_ADMIN normalization assessment | Historical | None | **ARCHIVE** (`docs/archive/phase-3/`) | Unreferenced Phase 3.0 assessment; belongs in existing `docs/archive/phase-3/` |

### B.6 Superseded Working Reports, Drafts & Duplicates (45 Files — DELETE)

See **Section D (Proposed Deletion Manifest)** for the complete per-file table with exact superseding document, reference check result, and risk assessment for all 45 deletion candidates.

---

## C. Test File & Script Classification (All 65 Files — 100% KEEP)

Every test file and verification script in the repository was audited against `package.json`, `vitest.config.ts`, `vitest.hosted.config.ts`, imports, and security regression requirements. **Zero test files or test artifacts are recommended for deletion.**

| Group / Exact Path | Count | Test Purpose | Executed by Script / CI | Imported / Referenced | Equivalent Coverage Elsewhere? | Protects Security Regression? | Action & Justification |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| `tests/security-auth-phase1.test.ts`, `security-org-context-phase2.test.ts`, `security-isolation-phase3.test.ts`, `security-database-rls-phase4.test.ts`, `security-audit-integrity-phase5.test.ts`, `security-express-hardening-phase6.test.ts` | 6 | Core Phase 1–6 auth, org-context, tenant isolation, RLS, audit integrity, Express hardening | `npm test` (`vitest.config.ts`) | Active docs & test docs | No | **Yes** | **KEEP** — Core multi-tenant security & RBAC regression suite |
| `tests/security-phase1.test.ts`, `security-phase1-1-1-correction.test.ts`, `security-phase1-containment.test.ts`, `security-phase1-correction.test.ts`, `security-rbac-post-implementation-audit.test.ts` | 5 | Phase 1 containment/correction and post-implementation RBAC audit regressions | `npm test` | Active docs & `tests/AGENTS.md` | No | **Yes** | **KEEP** — Mandatory Phase 1 & RBAC regression protection |
| `tests/stage1-corrective-remediation.test.ts`, `tests/stage1-environment-isolation.test.ts`, `tests/stage-a2-audit-hardening.test.ts` | 3 | Environment isolation (`fsnfqnbixitmmjmeogml` protection), Stage 1 & Stage A2 audit hardening | `npm test` | Guardrails & Stage A2 report | No | **Yes** | **KEEP** — Protects main-DB isolation & Stage A2 audit hardening |
| `tests/wp1-audit-and-payroll-authorization.test.ts`, `tests/wp2-org-admin-promotion-api-and-ui.test.ts`, `tests/wp2-corrective-hardening.test.ts`, `tests/wp3-application-audit-rpc-cutover.test.ts` | 4 | WP1 (`PO-DEC-06`), WP2 (`PO-DEC-05`/`05b`/`08` org-admin promotion), WP3 (22-callsite audit RPC cutover, `WP3-ACC-01..05`) | `npm test` | Canonical docs & WP1–WP3 reports | No | **Yes** | **KEEP** — Mandatory WP1/WP2/WP3 security regression protection |
| `tests/rbac.test.ts`, `permission-gate.test.ts`, `permission-matrix.test.ts`, `role-directory-tenant-visibility.test.ts`, `role-modules-distinction.test.ts`, `user-roles.test.ts`, `organizations.test.ts`, `organizations-page-crud.test.ts`, `organization-redesign-settings.test.ts`, `departments.test.ts`, `auth-session-timeout.test.ts`, `session-recovery.test.ts` | 12 | Core RBAC, permissions, tenant role visibility, organizations, departments, session lifecycle | `npm test` | Docs & architecture specs | No | **Yes** | **KEEP** — Active domain & authorization regression suites |
| `tests/dashboard.test.ts`, `collapsible-sidebar.test.ts`, `design-system-phase3.test.ts`, `footer.test.ts`, `sidebar.test.ts`, `status-indicator.test.ts`, `system-state.test.ts`, `table-action-menu.test.ts`, `toast.test.ts`, `topbar.test.ts` | 10 | Active frontend UI, layout, dashboard, system state, and design-system enforcement tests | `npm test` | UI components & design docs | No | Partial (UI/design guards) | **KEEP** — Active frontend regression coverage (`npm test`) |
| `tests/integration/database-function-security-hardening.integration.test.ts`, `security-phase1-1-1-postgres.integration.test.ts`, `security-phase1-2-provisioning.integration.test.ts`, `security-phase1-postgres.integration.test.ts`, `stage4b-slug-and-acl-remediation.integration.test.ts`, `supabase-performance-advisor-remediation.integration.test.ts`, `unit1-unit2-rbac-postgres.integration.test.ts`, `wp1-catalog-and-audit-rls.integration.test.ts`, `wp2-org-admin-promotion.integration.test.ts`, `wp3-audit-trigger-and-rpc.integration.test.ts` | 10 | Embedded PostgreSQL (PGlite) integration suites covering RLS, triggers, ACLs, provisioning, Unit 1–2, Stage 4b, WP1, WP2, WP3 | `npm test` | Imports `pg-harness.ts` | No | **Yes** | **KEEP** — Active PostgreSQL security & RPC regression suite |
| `tests/integration/phase1-3-foundation-live.integration.test.ts`, `tests/integration/security-postgres.integration.test.ts` | 2 | Hosted Supabase live integration suites | `npm run test:hosted` (`vitest.hosted.config.ts`) | Explicitly configured in `vitest.config.ts` & `vitest.hosted.config.ts` | No | **Yes** | **KEEP** — Active hosted integration suites |
| `tests/integration/helpers/pg-harness.ts` | 1 | Shared PGlite migration/test harness | Imported by all 10 PGlite suites | 19 references | No | **Yes** | **KEEP** — Required shared test utility |
| `scripts/local-pg17/bootstrap-and-migrate.ps1`, `reset-local-db.ps1`, `validate-unit1-unit2.sql`, `test-concurrency.mjs`, `test-wp2-concurrency.mjs`, `test-wp3-concurrency.mjs`, `test-wp3-acc-remediation.mjs` | 7 | Real PostgreSQL 17.12 bootstrap, Unit 1–2 validation, and multi-connection concurrency & `P0001` failure-injection rollback suites | Manual / PG 17 validation (`LOCAL_POSTGRESQL_17_VALIDATION_GUIDE.md`) | Referenced in canonical WP3 closure & final verification reports | No (PGlite is single-connection) | **Yes** | **KEEP** — Unique multi-connection PostgreSQL concurrency & rollback protection |
| `scripts/run-hosted-tests.mjs`, `scripts/run-with-env.mjs`, `scripts/seed-live-supabase.ts` | 3 | Hosted test guard runner, env-scoped dev launcher, live seed script | `package.json` (`test:hosted`, `dev:paypulse`, `dev:main`, `seed:live`) | `package.json` | No | **Yes** (`run-hosted-tests.mjs` enforces main-DB guard) | **KEEP** — Active package scripts |
| `supabase/staging/phase1_1_1_behavioral_smoke.sql`, `supabase/staging/phase1_1_1_structural_verification.sql` | 2 | Phase 1.1.1 behavioral & structural SQL verification scripts | Executed by `tests/integration/security-phase1-1-1-postgres.integration.test.ts` | Referenced by test & Phase 1 docs | No | **Yes** | **KEEP** — Actively loaded by Vitest integration test |

---

## D. Proposed Deletion Manifest (45 Markdown Files, `1,516.1 KB`)

> [!IMPORTANT]
> **Approval Gate:** No file below has been deleted. Items #5–#7 are marked **`REQUIRES APPROVAL`** because their filenames appear as plain-text historical mentions (not hyperlinks) in `PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md` §3.1; the Product Owner may either approve deletion or move them to `docs/archive/wp3/`.

| # | Exact Relative Path | Category | Why Obsolete | What Supersedes It | Reference / Dependency Check Result | Risk Assessment |
| :-: | :--- | :---: | :--- | :--- | :--- | :--- |
| 1 | `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md` | D | Duplicate earlier Nov 25 root copy of V1 cross-doc consistency audit | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` (Rev 1.2+) | Zero canonical refs; only cited by superseded V1–V3 docs | **Low** — Safe to delete |
| 2 | `PAYPULSE_WP2_IMPLEMENTATION_HANDOVER_REPORT.md` | C | Initial developer WP2 handover claim prior to independent review & corrective hardening | `PAYPULSE_WP2_INDEPENDENT_SECURITY_REVIEW.md` & `PAYPULSE_WP2_CORRECTIVE_HARDENING_AND_PO_DEC_08_HANDOVER_REPORT.md` | Zero canonical refs | **Low** — Safe to delete |
| 3 | `WP3_INDEPENDENT_SECURITY_REVIEW_REPORT.md` | C | 1st intermediate WP3 review (pre-remediation) | `PAYPULSE_WP3_PRODUCTION_GATING_FINAL_INDEPENDENT_VERIFICATION_REPORT.md` | Zero canonical refs (only cited by superseded handover #2) | **Low** — Safe to delete |
| 4 | `WP3_POST_REMEDIATION_INDEPENDENT_SECURITY_REVIEW.md` | C | 2nd intermediate WP3 review (prior to `20261129000002` & `20261129000003`) | `PAYPULSE_WP3_PRODUCTION_GATING_FINAL_INDEPENDENT_VERIFICATION_REPORT.md` | Zero canonical refs (only cited by superseded handover #3) | **Low** — Safe to delete |
| 5 | `PAYPULSE_WP3_APPLICATION_AUDIT_RPC_CUTOVER_HANDOVER_REPORT.md` | C | Developer handover #1 for WP3 (`20261128000003`) | `PAYPULSE_WP3_PRODUCTION_GATING_FINAL_INDEPENDENT_VERIFICATION_REPORT.md` & `PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md` | Plain-text mention in `WP3_CLOSURE` §3.1 (not a link) | **Low–Medium (`REQUIRES APPROVAL`)** — Delete or archive to `docs/archive/wp3/` |
| 6 | `WP3_CORRECTIVE_REMEDIATION_HANDOVER_REPORT.md` | C | Developer handover #2 for WP3 (`20261129000001`) | `PAYPULSE_WP3_PRODUCTION_GATING_FINAL_INDEPENDENT_VERIFICATION_REPORT.md` & `PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md` | Plain-text mention in `WP3_CLOSURE` §3.1 (not a link) | **Low–Medium (`REQUIRES APPROVAL`)** — Delete or archive to `docs/archive/wp3/` |
| 7 | `WP3_FINAL_CORRECTIVE_IMPLEMENTATION_HANDOVER_REPORT.md` | C | Developer handover #3 for WP3 (`20261129000002`) | `PAYPULSE_WP3_PRODUCTION_GATING_FINAL_INDEPENDENT_VERIFICATION_REPORT.md` & `PAYPULSE_WP3_DEVELOPMENT_MILESTONE_CLOSURE_REPORT.md` | Plain-text mention in `WP3_CLOSURE` §3.1 & `WP3_FINAL_INDEPENDENT_SECURITY_ACCEPTANCE_REPORT.md` | **Low–Medium (`REQUIRES APPROVAL`)** — Delete or archive to `docs/archive/wp3/` |
| 8 | `docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN.md` | C | V1 RBAC remediation design draft (`81.4 KB`) | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero direct canonical links (generic `V1–V7` mention only) | **Low** — Superseded draft |
| 9 | `docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN_V2.md` | C | V2 RBAC remediation design draft (`48.0 KB`) | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero direct canonical links | **Low** — Superseded draft |
| 10 | `docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN_V3.md` | C | V3 RBAC remediation design draft (`81.8 KB`) | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero direct canonical links | **Low** — Superseded draft |
| 11 | `docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN_V4.md` | C | V4 RBAC remediation design draft (`76.1 KB`) | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero direct canonical links | **Low** — Superseded draft |
| 12 | `docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN_V5.md` | C | V5 RBAC remediation design draft (`143.1 KB`) | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero direct canonical links | **Low** — Superseded draft |
| 13 | `docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN_V6.md` | C | V6 RBAC remediation design draft (`158.1 KB`) | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero direct canonical links | **Low** — Superseded draft |
| 14 | `docs/security/PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN_V7.md` | C | V7 RBAC remediation design draft (`222.5 KB`) | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero direct canonical links | **Low** — Superseded draft (consolidated into Canonical Arch) |
| 15 | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH_V2.md` | C | V2 dependency graph draft | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | Zero canonical refs | **Low** — Superseded draft |
| 16 | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH_V3.md` | C | V3 dependency graph draft | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | Zero canonical refs | **Low** — Superseded draft |
| 17 | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH_V4.md` | C | V4 dependency graph draft | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | Zero canonical refs | **Low** — Superseded draft |
| 18 | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH_V5.md` | C | V5 dependency graph draft | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | Zero canonical refs | **Low** — Superseded draft |
| 19 | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH_V6.md` | C | V6 dependency graph draft | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | Zero canonical refs | **Low** — Superseded draft |
| 20 | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH_V7.md` | C | V7 dependency graph draft | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | Zero canonical refs | **Low** — Superseded draft |
| 21 | `docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX.md` | C | V1 (2.5.0) acceptance matrix draft | `docs/security/PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` | Zero canonical refs (V6 & V7 are preserved separately) | **Low** — Superseded draft |
| 22 | `docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX_V2.md` | C | V2 acceptance matrix draft | `docs/security/PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` | Zero canonical refs | **Low** — Superseded draft |
| 23 | `docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX_V3.md` | C | V3 acceptance matrix draft | `docs/security/PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` | Zero canonical refs | **Low** — Superseded draft |
| 24 | `docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX_V4.md` | C | V4 acceptance matrix draft | `docs/security/PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` | Zero canonical refs | **Low** — Superseded draft |
| 25 | `docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX_V5.md` | C | V5 acceptance matrix draft | `docs/security/PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` | Zero canonical refs | **Low** — Superseded draft |
| 26 | `docs/security/PAYPULSE_RBAC_REMEDIATION_EXECUTION_REPORT.md` | C | V1 doc-only remediation execution log | `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | Zero canonical refs | **Low** — Superseded working report |
| 27 | `docs/security/PAYPULSE_RBAC_V3_REMEDIATION_EXECUTION_REPORT.md` | C | V3 doc-only remediation execution log | `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | Zero canonical refs | **Low** — Superseded working report |
| 28 | `docs/security/PAYPULSE_RBAC_V4_REMEDIATION_EXECUTION_REPORT.md` | C | V4 doc-only remediation execution log | `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | Zero canonical refs | **Low** — Superseded working report |
| 29 | `docs/security/PAYPULSE_RBAC_V5_REMEDIATION_EXECUTION_REPORT.md` | C | V5 doc-only remediation execution log | `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | Zero canonical refs | **Low** — Superseded working report |
| 30 | `docs/security/PAYPULSE_RBAC_V6_REMEDIATION_EXECUTION_REPORT.md` | C | V6 doc-only remediation execution log | `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | Zero canonical refs | **Low** — Superseded working report |
| 31 | `docs/security/PAYPULSE_RBAC_V7_REMEDIATION_EXECUTION_REPORT.md` | C | V7 doc-only remediation execution log | `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | Zero canonical refs | **Low** — Superseded working report |
| 32 | `docs/security/PAYPULSE_RBAC_V2_ARCHITECTURE_CONSISTENCY_REPORT.md` | C | V2 intermediate doc consistency report | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero canonical refs | **Low** — Superseded working report |
| 33 | `docs/security/PAYPULSE_RBAC_V3_ARCHITECTURE_CONSISTENCY_REPORT.md` | C | V3 intermediate doc consistency report | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero canonical refs | **Low** — Superseded working report |
| 34 | `docs/security/PAYPULSE_RBAC_V4_ARCHITECTURE_CONSISTENCY_REPORT.md` | C | V4 intermediate doc consistency report | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero canonical refs | **Low** — Superseded working report |
| 35 | `docs/security/PAYPULSE_RBAC_V5_ARCHITECTURE_CONSISTENCY_REPORT.md` | C | V5 intermediate doc consistency report | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero canonical refs | **Low** — Superseded working report |
| 36 | `docs/security/PAYPULSE_RBAC_V6_ARCHITECTURE_CONSISTENCY_REPORT.md` | C | V6 intermediate doc consistency report | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero canonical refs | **Low** — Superseded working report |
| 37 | `docs/security/PAYPULSE_RBAC_V7_ARCHITECTURE_CONSISTENCY_REPORT.md` | C | V7 intermediate doc consistency report | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero canonical refs | **Low** — Superseded working report |
| 38 | `docs/security/PAYPULSE_RBAC_ARCHITECTURE_AUDIT_AND_ROADMAP.md` | C | Pre-canonical Nov 25 RBAC audit & roadmap | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` & `PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | Zero canonical refs | **Low** — Superseded draft |
| 39 | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_ROADMAP.md` | C | Pre-canonical Nov 25 implementation roadmap (`v2.5.0`) | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | Zero canonical refs | **Low** — Superseded draft |
| 40 | `docs/security/PAYPULSE_RBAC_PERMISSION_RESOLUTION_SPEC.md` | C | Pre-canonical Nov 25 resolver spec (`v2.3.0`, explicitly superseded by V2/V3/Canonical) | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` (§3) | Zero canonical refs | **Low** — Explicitly superseded |
| 41 | `docs/security/PAYPULSE_RBAC_TARGET_DATABASE_DESIGN.md` | C | Pre-canonical Nov 25 DB design (`v2.3.0`, explicitly superseded by V2/V3/Canonical) | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` (§4–§5) | Zero canonical refs | **Low** — Explicitly superseded |
| 42 | `docs/security/PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md` | C | Pre-V2 Nov 25 cross-document consistency audit | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero canonical refs | **Low** — Superseded working report |
| 43 | `docs/security/PAYPULSE_POST_APPROVAL_ARCHITECTURE_RECONCILIATION_REPORT.md` | C | Pre-V2 Nov 25 intermediate reconciliation report | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | Zero canonical refs | **Low** — Superseded working report |
| 44 | `docs/security/PAYPULSE_FINAL_RBAC_ARCHITECTURE_ACCEPTANCE_AUDIT.md` | C | Pre-V2 Nov 25 acceptance audit (predates V2–V7 & canonical baseline) | `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | Zero canonical refs | **Low** — Superseded working report |
| 45 | `docs/security/SUPABASE_STAGING_DEPLOYMENT_REPORT.md` | D | 6-line obsolete redirect stub (`379 B`) pointing to `SUPABASE_DEV_DEPLOYMENT_REPORT.md` | `docs/security/SUPABASE_DEV_DEPLOYMENT_REPORT.md` | Only cited by already-archived `docs/archive/phase-3/PAYPULSE_PHASE_3_0_STAGING_PREFLIGHT_REPORT.md` | **Low** — Obsolete redirect stub |

---

## E. Proposed Archival Manifest (19 Markdown Files, `401.3 KB`)

> [!NOTE]
> No files have been moved during Phase 1. Items #3–#5 are flagged **`REQUIRES APPROVAL`** because they are referenced by filename in canonical WP3 documents; the Product Owner may choose to **ARCHIVE** them to `docs/archive/wp3/` or **KEEP** them in the repository root.

| # | Current Exact Relative Path | Proposed Archive Target | Category | Rationale for Archival Instead of Deletion |
| :-: | :--- | :--- | :---: | :--- |
| 1 | `PAYPULSE_WP2_INDEPENDENT_SECURITY_REVIEW.md` | `docs/archive/wp2/PAYPULSE_WP2_INDEPENDENT_SECURITY_REVIEW.md` | B | Final independent WP2 security review; preserves WP2 audit trail |
| 2 | `PAYPULSE_WP2_CORRECTIVE_HARDENING_AND_PO_DEC_08_HANDOVER_REPORT.md` | `docs/archive/wp2/PAYPULSE_WP2_CORRECTIVE_HARDENING_AND_PO_DEC_08_HANDOVER_REPORT.md` | B/C | Only post-review WP2 corrective hardening record |
| 3 | `WP3_FINAL_INDEPENDENT_SECURITY_ACCEPTANCE_REPORT.md` | `docs/archive/wp3/WP3_FINAL_INDEPENDENT_SECURITY_ACCEPTANCE_REPORT.md` | B (**`REQUIRES APPROVAL`**) | Unique verification evidence closing `WP3-POST-01..04`; cited by 3 canonical docs |
| 4 | `PAYPULSE_WP3_PRODUCTION_GATING_INDEPENDENT_ACCEPTANCE_REPORT.md` | `docs/archive/wp3/PAYPULSE_WP3_PRODUCTION_GATING_INDEPENDENT_ACCEPTANCE_REPORT.md` | C (**`REQUIRES APPROVAL`**) | Reconciled by final verification report, but cited as `(Preserved)` in canonical tracker & closure |
| 5 | `PAYPULSE_WP3_PRODUCTION_GATING_REMEDIATION_HANDOVER_REPORT.md` | `docs/archive/wp3/PAYPULSE_WP3_PRODUCTION_GATING_REMEDIATION_HANDOVER_REPORT.md` | C (**`REQUIRES APPROVAL`**) | Superseded by final verification report, but cited as `(Preserved)` in canonical tracker & closure |
| 6 | `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V2.md` | `docs/archive/rbac-v1-v7/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V2.md` | C | Historical defect traceability lineage cited in `FINDINGS_TRACKER` §3 |
| 7 | `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V3.md` | `docs/archive/rbac-v1-v7/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V3.md` | C | Historical defect traceability lineage cited in `FINDINGS_TRACKER` §3 |
| 8 | `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V4.md` | `docs/archive/rbac-v1-v7/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V4.md` | C | Historical defect traceability lineage cited in `FINDINGS_TRACKER` §3 |
| 9 | `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V5.md` | `docs/archive/rbac-v1-v7/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V5.md` | C | Historical defect traceability lineage cited in `FINDINGS_TRACKER` §3 |
| 10 | `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V6.md` | `docs/archive/rbac-v1-v7/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V6.md` | C | Historical defect traceability lineage cited in `FINDINGS_TRACKER` §3 |
| 11 | `docs/security/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V7.md` | `docs/archive/rbac-v1-v7/PAYPULSE_RBAC_SECURITY_DEFECT_TRACEABILITY_V7.md` | C | Historical V7 defect traceability lineage cited in `FINDINGS_TRACKER` §3 |
| 12 | `docs/security/PAYPULSE_ADR_012_013_PRODUCT_OWNER_DECISION_REVIEW.md` | `docs/archive/rbac-v1-v7/PAYPULSE_ADR_012_013_PRODUCT_OWNER_DECISION_REVIEW.md` | B | Formal PO decision review package for ADR-012 & ADR-013 |
| 13 | `docs/security/PAYPULSE_INDEPENDENT_FINAL_RBAC_ARCHITECTURE_CHALLENGE_REVIEW.md` | `docs/archive/rbac-v1-v7/PAYPULSE_INDEPENDENT_FINAL_RBAC_ARCHITECTURE_CHALLENGE_REVIEW.md` | B | Independent technical challenge review justifying V2–V7 controls |
| 14 | `docs/security/PAYPULSE_SECOND_INDEPENDENT_V2_TECHNICAL_CHALLENGE_REVIEW.md` | `docs/archive/rbac-v1-v7/PAYPULSE_SECOND_INDEPENDENT_V2_TECHNICAL_CHALLENGE_REVIEW.md` | B | Second independent technical challenge review justifying V3–V7 controls |
| 15 | `docs/security/PAYPULSE_CANONICAL_ORGANIZATION_NAMING_AUDIT.md` | `docs/archive/rbac-v1-v7/PAYPULSE_CANONICAL_ORGANIZATION_NAMING_AUDIT.md` | C | Supporting audit for ratified organization naming specification |
| 16 | `docs/security/PAYPULSE_AUTHORIZED_IMPLEMENTATION_COMPLETION_AND_REMAINING_WORK_REPORT.md` | `docs/archive/rbac-v1-v7/PAYPULSE_AUTHORIZED_IMPLEMENTATION_COMPLETION_AND_REMAINING_WORK_REPORT.md` | C | Captures Unit 1–2 / Stage A2 completion state |
| 17 | `docs/security/ORGANIZATION_ADMIN_AUTHORITY_ASSESSMENT.md` | `docs/archive/phase-3/ORGANIZATION_ADMIN_AUTHORITY_ASSESSMENT.md` | C | Unreferenced Phase 3.0 assessment; consolidates with existing Phase 3 archive |
| 18 | `docs/security/PHASE_3_1_MIGRATION_20_PREDEPLOYMENT_REVIEW.md` | `docs/archive/phase-3/PHASE_3_1_MIGRATION_20_PREDEPLOYMENT_REVIEW.md` | C | Unreferenced Phase 3.1 pre-deployment review |
| 19 | `docs/security/ROLE_NORMALIZATION_ASSESSMENT.md` | `docs/archive/phase-3/ROLE_NORMALIZATION_ASSESSMENT.md` | C | Unreferenced Phase 3.0 role normalization assessment |

---

## F. Expected Cleanup Impact

| Metric | Before | After (If Full Manifest Approved) | Change |
| :--- | :---: | :---: | :---: |
| **Total Markdown Files** | `183` (`3,609.7 KB`) | `138` (`2,093.6 KB`) | **`-45` files (`-24.6%`), `-1,516.1 KB` (`-42.0%` volume)** |
| **Root Markdown Files** | `19` | `7` (`README`, `ARCHITECTURE`, `AGENTS`, WP3 Closure, WP3 Final Verification, WP1 Closure, PO-DEC-08) | **`-12` root files (`-63.2%` root clutter)** |
| **`docs/security/` Markdown Files** | `72` | `20` (5 canonical RBAC + active/referenced specs & matrices) | **`-52` files (`-72.2%` active security folder clutter)** |
| **Markdown Files Kept In Place** | — | **`119`** | Includes all 7 mandatory canonical docs, 21 `AGENTS.md`, 43 existing archive docs |
| **Markdown Files Archived** | — | **`19`** (`401.3 KB`) | Moved to `docs/archive/{wp2,wp3,rbac-v1-v7,phase-3}/` |
| **Markdown Files Proposed for Deletion** | — | **`45`** (`1,516.1 KB`) | Zero canonical or active docs affected |
| **Uncertain Files (`REQUIRES APPROVAL`)** | — | **`6`** (3 WP3 handovers in Deletion #5–#7 + 3 WP3 reports in Archival #3–#5) | Explicitly flagged for Product Owner decision |
| **Active Test & Verification Files** | `65` | **`65`** (`0` deleted, `0` archived) | **100% regression coverage preserved** |

---

## Mandatory Approval Gate

**Phase 1 is complete. Execution is STOPPED pending explicit Product Owner approval of exact file paths.**

Please review **Section D (Proposed Deletion Manifest)** and **Section E (Proposed Archival Manifest)** and confirm:
1. Which exact files in **Section D** (items `#1–#45`, especially `#5–#7` flagged `REQUIRES APPROVAL`) are approved for deletion.
2. Which exact files in **Section E** (items `#1–#19`, especially `#3–#5` flagged `REQUIRES APPROVAL`) are approved for archival move (or should remain in place).
