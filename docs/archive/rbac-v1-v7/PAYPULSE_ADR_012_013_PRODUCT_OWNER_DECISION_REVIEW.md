# PAYPULSE — PRODUCT OWNER DECISION REVIEW: ADR-012 AND ADR-013

**Document Reference:** `docs/security/PAYPULSE_ADR_012_013_PRODUCT_OWNER_DECISION_REVIEW.md`  
**Document Version:** `1.0.0-PRODUCT-OWNER-REVIEW`  
**Date:** November 25, 2026  
**Prepared By:** Principal Software Architect, Security Architect, Database Architect, and Product Owner Decision Support Analyst  
**Project:** PayPulse (JK Payroll)  
**Scope:** Formal Product Owner Decision Package for Pending Architecture Decisions (ADR-012 and ADR-013)  
**Execution Mode:** **STRICTLY READ-ONLY — NO IMPLEMENTATION.** No source code, database migrations, RLS policies, middleware, tests, or canonical ADRs were modified.

---

## 1. EXECUTIVE SUMMARY

Two pending Architecture Decision Records currently gate downstream phases of the PayPulse RBAC consolidation roadmap:

1. **ADR-012 — Department Decommissioning (Proposed: Option B — Block Deletion via `ON DELETE RESTRICT` + Deactivation Lifecycle):** Currently **BLOCKS RBAC Phase 3** (Department Architecture & Decommissioning Lifecycle).
2. **ADR-013 — Temporary Delegation Duration (Proposed: Option A — Mandatory Maximum 30 Days / 720 Elapsed Hours):** Currently **BLOCKS RBAC Phase 8** (Temporary Permission Delegation Engine).

This review evaluates the business, security, operational, and technical consequences of both proposals against the full canonical RBAC documentation suite.

### Summary of Technical Recommendations (Non-Binding — Pending Product Owner Decision)
- **ADR-012:** **Recommend APPROVE Option B (Block Deletion + Deactivation Lifecycle).** Payroll and HRIS compliance require preserving immutable historical references (`payroll_runs`, member history). Blocking physical deletion at the PostgreSQL engine level (`ON DELETE RESTRICT`) while using deactivation (`is_active = false`) for routine decommissioning prevents accidental data corruption and silent privilege shifts.
- **ADR-013:** **Recommend APPROVE Option A (30-Day / 720-Hour Maximum Window).** A hard 720-hour ceiling balances realistic leave coverage (vacation, short medical leave, monthly payroll cycle) against the high security risk of forgotten "temporary" delegations becoming permanent shadow privileges.

### Critical Pre-Implementation Findings Identified During Source Inspection
Direct inspection of the canonical documents confirmed strong architectural alignment overall, but surfaced **five technical inconsistencies** that should be harmonized in documentation **before** any future implementation authorization is granted (see Section 6):
1. Proposed ADR-012 SQL procedures (`PAYPULSE_RBAC_TARGET_DATABASE_DESIGN.md`) still check `is_organization_admin()` / `is_super_admin()` rather than granular permissions (`PAYPULSE_CANONICAL_DOMAIN_TERMINOLOGY_SPEC.md` §3).
2. Permission key naming mismatch: ADR-012 text references `Department.Manage` and `User.Manage`, whereas the seeded catalog defines CRUD keys (`Department.Edit`, `Profile.Edit`).
3. `rpc_deactivate_department` and `rpc_reactivate_department` only increment `organization_members.auth_version` for direct members of `p_dept_id`, omitting members of descendant departments whose operational permissions also drop to $\emptyset$.
4. Proposed SQL procedure bodies for ADR-013 (`rpc_create_role_delegation`, `rpc_revoke_role_delegation`, `rpc_process_expired_delegations`) are referenced across the suite but not yet drafted in `PAYPULSE_RBAC_TARGET_DATABASE_DESIGN.md`.
5. `public.role_delegations` DDL uses `ON DELETE CASCADE` on `organization_members` foreign keys, which conflicts with ADR-013's mandate that expired/revoked delegations are never physically deleted.

> [!IMPORTANT]
> **Governance Reminder:** Product Owner approval of ADR-012 or ADR-013 ratifies **architecture policy only**. It does **not** authorize writing code, creating SQL migrations, or starting Terminology Stages A2–A4 or RBAC Phases 1–10. ADR-011 remains **DEFERRED** outside the core RBAC consolidation scope.

---

## 2. SOURCE DOCUMENTS INSPECTED

All seven canonical RBAC documents and the canonical terminology specification were inspected directly from disk (read-only):

| # | Document Path | Version Inspected | Relevant Sections Verified |
| :--- | :--- | :--- | :--- |
| 1 | `docs/security/PAYPULSE_RBAC_ARCHITECTURE_DECISIONS.md` | `2.3.0-CONSOLIDATED-BASELINE` | ADR-003, ADR-004, ADR-007, ADR-010, ADR-011 (L225–233), **ADR-012 (L237–320)**, **ADR-013 (L323–361)**, §15 Approval Gate (L364–390) |
| 2 | `docs/security/PAYPULSE_RBAC_TARGET_DATABASE_DESIGN.md` | `2.3.0-CONSOLIDATED-BASELINE` | ERD (L23–79), §1.2 `departments` (L97–150), §1.3 `organization_members` (L153–171), §1.8 `role_delegations` (L284–324), §2.1–2.3 Dept RPCs (L330–526), §3.3–3.5 Cache & Expiration Processor (L550–586) |
| 3 | `docs/security/PAYPULSE_RBAC_PERMISSION_RESOLUTION_SPEC.md` | `2.3.0-CONSOLIDATED-BASELINE` | §1 Algebra (L13–38), §2 Flowchart (L41–61), §3 `get_user_effective_permissions` (`dept_lineage` L157–199, `delegated_grants` L219–233), §4.1 Dept Lifecycle (L286–308) |
| 4 | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_ROADMAP.md` | `2.3.0-CONSOLIDATED-BASELINE` | Phase 3 / ADR-012 (L92–110), Phase 8 / ADR-013 (L174–185), Phase 9 / ADR-011 (L188–194), §3 Authorization Matrix (L210–235) |
| 5 | `docs/security/PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX.md` | `2.3.0-CONSOLIDATED-BASELINE` | §2.2 `SEC-DPT-05`..`18` (L51–64), §2.5 `SEC-DEL-01`..`15` (L92–110), §2.7 `SEC-PHZ-01`..`06` (L129–138) |
| 6 | `docs/security/PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md` | `2.4.0-CONSOLIDATED-BASELINE` | Executive Clarifications (L1–50), Phase Matrix (L206–227), ADR Status (L319–321) |
| 7 | `docs/security/PAYPULSE_RBAC_ARCHITECTURE_AUDIT_AND_ROADMAP.md` | `4.5.0-CONSOLIDATED-BASELINE` | Header Gates (L11–12), Current Schema Audit (`departments`, `organization_members` L81–89) |
| 8 | `docs/security/PAYPULSE_CANONICAL_DOMAIN_TERMINOLOGY_SPEC.md` | `1.1.0-CANONICAL-RECONCILED` | §3 Granular Authorization (no boolean bypass), §7 Track A vs Track B decoupling, §11 Governance |

---

## 3. ADR-012 — DEPARTMENT DECOMMISSIONING (DETAILED ASSESSMENT)

**Proposed Policy:** Option B — Block physical deletion via database `ON DELETE RESTRICT` foreign keys; use **Department Deactivation (`is_active = false`)** as the standard operational decommissioning path.

### 3.1 Business Implications

1. **When an organization no longer needs a department:**
   - **Standard case (department was used operationally):** The administrator **deactivates** the department (with a mandatory reason). The department ceases to grant operational permissions, is hidden from active selection workflows, and remains preserved for reporting, payroll history, and statutory audits.
   - **Cleanup case (empty department created in error):** If the department has zero active members, zero inactive members, zero child departments, and zero historical transactions, the administrator may **permanently delete** it.
2. **Preservation of historical employee assignments and organizational records:**
   - Historical payroll runs (`payroll_runs.department_id`) and audit logs (`audit_logs`) permanently retain their original department reference. Financial and statutory reports (e.g., cost-center payroll breakdowns from prior tax years) remain accurate and tamper-proof.
3. **Departments with active or inactive members:**
   - **Deactivation** is allowed immediately even if active members are still assigned; those members immediately lose operational permissions ($A_{\text{ops}} = \emptyset$) until reassigned to an active department, preventing unauthorized activity under a defunct unit.
   - **Physical deletion** is unconditionally blocked if *any* member row—active **or** inactive—references the department. To physically delete an unused department, all referencing member rows must first be explicitly reassigned via an atomic administrative action (`rpc_reassign_department_members`).
4. **Departments with historical payroll or business transactions:**
   - Because statutory compliance requires preserving immutable transaction records, **departments with historical transactions can never be physically deleted**. The UI disables physical deletion and directs the administrator to deactivate the department instead.

### 3.2 Technical Implications

1. **Foreign Key Restrictions & Referential Integrity:**
   - PostgreSQL `ON DELETE RESTRICT` evaluates physical row existence, not business flags like `is_active`.
   - Candidate key `uq_departments_org_id UNIQUE (organization_id, id)` enables organization-scoped composite foreign keys:
     - `organization_members(organization_id, department_id) REFERENCES departments(organization_id, id) ON DELETE RESTRICT`
     - `departments(organization_id, parent_department_id) REFERENCES departments(organization_id, id) ON DELETE RESTRICT`
     - `payroll_runs(organization_id, department_id) ... ON DELETE RESTRICT`
   - Any direct SQL/PostgREST `DELETE` attempt against a referenced department fails closed at the database engine with SQLSTATE `23503`.
   - Composite FKs simultaneously prevent cross-organization parent assignment (`SEC-DPT-17`) and cross-organization member reassignment (`SEC-DPT-10`).
2. **Parent-Child Department Hierarchy Behavior:**
   - Deleting a parent department with active or inactive children is blocked until children are explicitly reparented (within the same organization) or promoted to root (`parent_department_id = NULL`).
   - Reparenting a child department monotonically recalculates its ceiling: $P_{\text{new\_child}} = P_{\text{new\_parent}} \setminus \text{ChildRestrictions}$.
3. **Atomic Employee Reassignment:**
   - `rpc_reassign_department_members` atomically moves all active and inactive members from a source department to an active, same-organization target department, increments `auth_version` on moved members and both departments, and writes an audit record.
   - Reassigned members immediately receive permissions bounded by the target department's ceiling.
4. **Authorization Behavior When a Department or Ancestor Becomes Inactive:**
   - In `get_user_effective_permissions`, `dept_lineage` filters `d.is_active = true` at every recursive hop. If the member's department **or any ancestor** is inactive, lineage traversal halts and operational permissions evaluate to empty ($A_{\text{ops}} = \emptyset$).
   - **Administrative Recovery Access:** Organization Admins whose department is inactive (or `NULL`) retain explicitly permission-controlled administrative recovery actions ($A_{\text{admin}}$) so they can inspect the inactive department, reassign members, reparent children, or reactivate the department—never an operational bypass.
   - **Reactivation Guardrail:** Reactivating an inactive department requires its parent and **all ancestors** to be active (`is_active = true`). Reactivation recomputes permissions dynamically from authoritative DB state (never restoring stale cache).

### 3.3 Alternatives Comparison (ADR-012)

| Evaluation Dimension | Option A: Cascade Reassignment / Controlled Auto-Deletion *(Documented & Rejected in ADR)* | Option B: Block Deletion (`ON DELETE RESTRICT`) + Deactivation *(Proposed)* | Option C: Soft-Delete Only (Prohibit All Physical Deletion) *(Additional Alternative)* |
| :--- | :--- | :--- | :--- |
| **Security & Least Privilege** | **High Risk:** Silently moving employees to a parent department can **accidentally expand** their permissions (since parents have broader ceilings than restricted children under ADR-003). | **Strongest:** Fail-closed. Explicit reassignment forces admins to review target department boundaries. Deactivation immediately drops $A_{\text{ops}} = \emptyset$. | **Strong:** Same fail-closed security as Option B, no accidental expansion. |
| **Data & Audit Integrity** | **High Risk:** Deleting a department breaks historical payroll/org-chart lineage or forces nullable `SET NULL` references that lose cost-center history. | **Strongest:** Historical transactions permanently block physical deletion; inactive records remain intact for statutory audits. | **Strongest:** Zero rows ever removed, preserving all history. |
| **Operational Complexity** | **Low initially, high recovery cost:** One-click delete feels simple, but fixing unintended permission escalation or broken reports is costly. | **Moderate (Well-Structured):** Routine decommissioning is a single Deactivate action; true deletion requires explicit reassignment first. | **Low-Moderate:** Simple mental model, but typos/test departments created in error clutter the database permanently. |
| **Long-Term Maintenance** | **Poor:** Complex cascade triggers and silent permission drift create recurring security audit findings. | **Excellent:** Standard relational integrity enforced natively by PostgreSQL; clean separation of error-cleanup vs. lifecycle decommissioning. | **Good:** Slight accumulation of permanently dead typo records; requires filtering `is_active` everywhere. |

### 3.4 Technical Recommendation (ADR-012)
**Recommendation: APPROVE Option B (Block Deletion + Deactivation Lifecycle).**  
Option B is the only alternative that simultaneously satisfies PostgreSQL relational integrity, payroll statutory audit retention, ADR-003 monotonic department security (preventing silent upward privilege escalation), and practical error cleanup for unused empty departments. Approval should be paired with resolving the 3 pre-Phase 3 alignment items noted in Section 6 (granular permission check in RPCs, catalog key decision, and descendant member `auth_version` invalidation).

---

## 4. ADR-013 — DELEGATION DURATION (DETAILED ASSESSMENT)

**Proposed Policy:** Option A — Mandatory finite validity window with a hard maximum of **30 days (720 elapsed hours)**; no open-ended delegations; renewal requires a new explicit authorization record.

### 4.1 Business Implications

1. **Why delegation requires a maximum duration:**
   - Temporary delegation is designed for short-term continuity (vacations, sick leave, travel, monthly payroll coverage)—not permanent role reassignment. Without a hard ceiling, managers routinely create "temporary" delegations and forget to revoke them, creating permanent, unreviewed privilege creep.
2. **When an employee is temporarily unavailable:**
   - A delegator can delegate specific permissions they directly hold (e.g., `RequestForLeave.Approval.Create` or `Payroll.Approve`) for any window from minutes up to 720 hours (30 full 24-hour days).
3. **Handling long-term absences (e.g., 90-day maternity/sabbatical leave):**
   - **Option 1 (Explicit Renewal):** Re-authorize delegation every $\le 30$ days via a fresh, audited delegation record (`DELEGATION_RENEWED`), confirming the absence and delegate assignment are still valid.
   - **Option 2 (Formal Role/Override Assignment):** For multi-month acting assignments, administrators should assign the appropriate organizational role or explicit user `GRANT` override rather than stretching temporary delegation beyond its intended security model.
4. **Operational inconvenience:**
   - Organizations covering absences longer than 30 days must perform a brief renewal action once per 30-day cycle (or use a formal acting role). This friction is intentional: it serves as a periodic security attestation checkpoint.

### 4.2 Security Implications

1. **Mitigating Forgotten / Excessive Delegation:** Caps maximum blast radius of an unrevoked delegation to 720 hours.
2. **Immediate Query-Time Expiration & Revocation:**
   - `get_user_effective_permissions` evaluates `rd.revoked_at IS NULL AND rd.valid_from <= CURRENT_TIMESTAMP AND CURRENT_TIMESTAMP < rd.valid_until`.
   - Access ceases **at the exact second** `valid_until` is reached—even if background cron jobs are delayed or offline.
   - Revocation (`revoked_at = CURRENT_TIMESTAMP`) takes effect immediately via `rd.revoked_at IS NULL` plus `auth_version` invalidation.
3. **Anti-Chaining & Authority Ceiling:**
   - A delegate cannot re-delegate a delegated permission (enforced by `rpc_create_role_delegation` verifying the delegator holds the action via non-delegated role/user grant).
   - Self-delegation is blocked by `CHECK (delegator_user_id <> delegate_user_id)`.
   - If the delegator becomes inactive (`delegator_om.is_active = false`), the delegation ceases to contribute permissions.
4. **Organization & Department Boundary Enforcement:**
   - Dual composite foreign keys `(organization_id, delegator_user_id)` and `(organization_id, delegate_user_id)` referencing `organization_members(organization_id, user_id)` physically block cross-organization delegation (`SEC-DEL-13`).
   - Delegated grants are still intersected with the delegate's organization ceiling ($P_{\text{org}}$) and department ceiling ($P_{\text{dept}}$), and remain strictly subordinate to explicit user `DENY` overrides (`SEC-USR-03`).
5. **Full Auditability:**
   - Creation (`DELEGATION_CREATED`), renewal (`DELEGATION_RENEWED` as a new UUID row), revocation (`revoked_by`, `revocation_reason`), and decoupled expiration (`DELEGATION_EXPIRED`) are all auditable. Silent `UPDATE valid_until` extensions on existing rows are prohibited (`SEC-DEL-11`).

### 4.3 Technical Verification (ADR-013)

| Technical Requirement | Cross-Document Verification Status | Evidence Reference |
| :--- | :--- | :--- |
| `TIMESTAMPTZ NOT NULL` for `valid_from` & `valid_until` | **VERIFIED CONSISTENT** | `TARGET_DATABASE_DESIGN.md:296-297`, `ARCHITECTURE_DECISIONS.md:340` |
| Direct `CURRENT_TIMESTAMP` comparison (no `AT TIME ZONE 'UTC'` distortion) | **VERIFIED CONSISTENT** | `PERMISSION_RESOLUTION_SPEC.md:229-230`, `ARCHITECTURE_DECISIONS.md:342`, `SEC-DEL-14` |
| `valid_until > valid_from` check constraint | **VERIFIED CONSISTENT** | `TARGET_DATABASE_DESIGN.md:317` (`chk_delegation_time_window`) |
| `valid_until <= valid_from + INTERVAL '720 hours'` | **VERIFIED CONSISTENT** | `TARGET_DATABASE_DESIGN.md:318` (`chk_delegation_max_duration`), `PERMISSION_RESOLUTION_SPEC.md:231` |
| Renewal via new delegation record (distinct UUID, immutable original) | **VERIFIED CONSISTENT** | `ARCHITECTURE_DECISIONS.md:357-358`, `SEC-DEL-10`, `SEC-DEL-11` |
| Idempotent expiration audit (`expired_audit_emitted_at IS NULL`) | **VERIFIED CONSISTENT** | `TARGET_DATABASE_DESIGN.md:302,580-585`, `SEC-DEL-15` |
| Stored procedure SQL bodies drafted in Target DB Design | **GAP IDENTIFIED** | `rpc_create_role_delegation`, `rpc_revoke_role_delegation`, `rpc_process_expired_delegations` bodies not yet written in `TARGET_DATABASE_DESIGN.md` |

### 4.4 Alternatives Comparison (ADR-013)

| Evaluation Dimension | 7-Day Max (168 Hours) | 30-Day Max (720 Hours) *(Proposed Option A)* | 60-Day Max (1,440 Hours) | Configurable Org-Level Max *(Rejected Option B)* |
| :--- | :--- | :--- | :--- | :--- |
| **Security Posture** | **Highest:** Very short exposure window. | **Strong:** Tight bound (1 monthly payroll cycle) enforced uniformly by DB `CHECK` constraint. | **Moderate:** Two full payroll cycles of unreviewed delegated privilege if forgotten. | **Weakest:** Tenants could configure excessive windows (e.g., 365 days), recreating permanent shadow admin risk; cannot be enforced by a static table `CHECK` constraint. |
| **Operational Usability** | **Poor:** Forces weekly renewals for standard 2-week vacations or monthly payroll cycles; high user friction. | **Balanced:** Covers standard vacations, short medical leave, and a full monthly payroll run without renewal friction. | **High:** Fewer renewals for medium leaves, but encourages using delegation instead of proper acting-role assignment. | **High flexibility, higher governance burden:** Requires per-org configuration UI, validation triggers, and platform hard ceiling anyway. |
| **Technical Complexity** | **Low:** Simple `CHECK` constraint. | **Low:** Simple, deterministic PostgreSQL `CHECK` constraint (`INTERVAL '720 hours'`). | **Low:** Simple `CHECK` constraint. | **High:** Requires org settings column, trigger-based validation (PG `CHECK` constraints cannot reference another table), and extra test matrix cases. |

### 4.5 Technical Recommendation (ADR-013)
**Recommendation: APPROVE Option A (30-Day / 720-Hour Maximum Window).**  
720 elapsed hours hits the optimal security-usability equilibrium for a payroll/HRIS platform: it covers a complete monthly payroll cycle and typical vacations without weekly renewal fatigue, while enforcing a simple, unbypassable PostgreSQL `CHECK` constraint that prevents long-term privilege drift. Approval should be paired with resolving the 2 pre-Phase 8 alignment items in Section 6 (drafting the 3 delegation RPC specifications and reconciling `ON DELETE CASCADE` on `role_delegations` FKs).

---

## 5. CROSS-DOCUMENT IMPACT ASSESSMENT

*Note: No documents, schemas, or tests have been modified during this review. This matrix documents what will require updates only **after** formal Product Owner approval (and separate implementation authorization where applicable).*

| Impact Area | ADR-012 (Department Decommissioning) | ADR-013 (30-Day Delegation Duration) |
| :--- | :--- | :--- |
| **Documents Requiring Status Update Post-Approval** | `PAYPULSE_RBAC_ARCHITECTURE_DECISIONS.md`, `PAYPULSE_RBAC_IMPLEMENTATION_ROADMAP.md`, `PAYPULSE_RBAC_SECURITY_ACCEPTANCE_MATRIX.md`, `PAYPULSE_RBAC_FINAL_CROSS_DOCUMENT_CONSISTENCY_AUDIT.md`, `PAYPULSE_RBAC_ARCHITECTURE_AUDIT_AND_ROADMAP.md`, `PAYPULSE_CANONICAL_DOMAIN_TERMINOLOGY_SPEC.md` | Same 6 canonical documents (updating ADR-013 status from Proposed to Approved; Phase 8 remains blocked until separate implementation authorization). |
| **Database Constraints & Procedures Affected** | `uq_departments_org_id`, `fk_departments_parent_dept (ON DELETE RESTRICT)`, `fk_org_members_org_department (ON DELETE RESTRICT)`, `fk_payroll_runs_department (ON DELETE RESTRICT)`, `departments.auth_version`; RPCs: `rpc_reassign_department_members`, `rpc_deactivate_department`, `rpc_reactivate_department`. | New table `public.role_delegations`, dual composite FKs to `organization_members`, `chk_delegation_no_self`, `chk_delegation_time_window`, `chk_delegation_max_duration (720 hours)`, `idx_role_delegations_active_lookup`; RPCs: `rpc_create_role_delegation`, `rpc_revoke_role_delegation`, `rpc_process_expired_delegations`. |
| **Permission Resolution Affected** | `get_user_effective_permissions`: `dept_lineage` active-ancestor check; inactive department drops $A_{\text{ops}} = \emptyset$; OrgAdmin recovery access ($A_{\text{admin}}$). | `get_user_effective_permissions`: `delegated_grants` CTE evaluating `revoked_at IS NULL`, `valid_from <= CURRENT_TIMESTAMP < valid_until`, `<= 720 hours`, and `delegator_om.is_active = true`. |
| **Security Acceptance Criteria Affected** | 14 test cases: `SEC-DPT-05` through `SEC-DPT-18`, plus `SEC-PHZ-01`, `SEC-PHZ-03`, `SEC-PHZ-04`. | 15 test cases: `SEC-DEL-01` through `SEC-DEL-15`, plus `SEC-PHZ-02`, `SEC-PHZ-03`, `SEC-PHZ-04`, `REG-08`, `REG-09`. |
| **Implementation Roadmap Phases Affected** | **Phase 3** (unblocks ADR policy gate; Phase 3 still requires Phase 2 completion + explicit Phase 3 implementation authorization). Downstream Phases 4–7 and 10 depend on Phase 3. | **Phase 8** (unblocks ADR policy gate; Phase 8 still requires Phase 6 completion + explicit Phase 8 implementation authorization). Does not block Phases 1–7. |
| **Required Automated Tests** | `tests/department-decommissioning.test.ts` + PGlite/PostgreSQL FK `23503` and lifecycle integration tests. | `tests/rbac-delegation.test.ts` + PGlite/PostgreSQL `23514` check-constraint, UTC boundary, anti-chaining, and idempotent expiration tests. |
| **Migration Implications** | Forward-only migration(s) must audit existing `organization_members` / `departments` data for any orphaned or cross-tenant references before adding composite `ON DELETE RESTRICT` FKs. | Clean additive forward-only migration creating `public.role_delegations`, indexes, RLS policies, and RPCs (low existing-data migration risk). |

---

## 6. DISCOVERED TECHNICAL INCONSISTENCIES & SECURITY RISKS (PRE-IMPLEMENTATION)

These findings do **not** invalidate the policy merits of ADR-012 or ADR-013, but **must** be reconciled in the target technical specifications before implementation authorization is granted:

| # | Related ADR | Discrepancy / Risk Discovered | Source Location | Recommended Pre-Implementation Resolution |
| :--- | :--- | :--- | :--- | :--- |
| **1** | ADR-012 | Proposed SQL procedures (`rpc_reassign_department_members`, `rpc_deactivate_department`, `rpc_reactivate_department`) authorize via boolean `is_organization_admin()` / `is_super_admin()`, conflicting with `PAYPULSE_CANONICAL_DOMAIN_TERMINOLOGY_SPEC.md` §3 (no boolean authorization bypass). `SEC-DPT-13` also cites `requireTenantAdmin`. | `TARGET_DATABASE_DESIGN.md:347,412,468,547`; `SECURITY_ACCEPTANCE_MATRIX.md:59` | Update proposed SQL guards and `SEC-DPT-13` to enforce granular permission checks via `get_user_effective_permissions`. |
| **2** | ADR-012 | ADR-012 text cites `Department.Manage` and `User.Manage`, which do not exist in the seeded catalog (`20261122100005` uses `Department.Edit`, `Profile.Edit`). | `ARCHITECTURE_DECISIONS.md:286,290,294`; `PERMISSION_RESOLUTION_SPEC.md:300` | Decide whether to map deactivation/reactivation/reassignment to `Department.Edit` or add `Department.Manage` to the module catalog. |
| **3** | ADR-012 | `rpc_deactivate_department` and `rpc_reactivate_department` only increment `organization_members.auth_version` for direct members of `p_dept_id`, omitting members of descendant departments whose operational permissions are also halted/restored. | `TARGET_DATABASE_DESIGN.md:431-434,508-511` | Update proposed RPCs to increment `auth_version` across the full descendant subtree of `p_dept_id`. |
| **4** | ADR-013 | SQL bodies for `rpc_create_role_delegation`, `rpc_revoke_role_delegation`, and `rpc_process_expired_delegations` are referenced in the Roadmap and Acceptance Matrix but not yet drafted in `TARGET_DATABASE_DESIGN.md`. | `TARGET_DATABASE_DESIGN.md` (§2, §3.5) | Draft all three `SECURITY DEFINER` procedure specs in `TARGET_DATABASE_DESIGN.md` prior to Phase 8 authorization. |
| **5** | ADR-013 | `role_delegations` DDL uses `ON DELETE CASCADE` on `fk_delegation_delegator_member` and `fk_delegation_delegate_member`, conflicting with ADR-013's rule that expired/revoked delegations are never physically deleted. | `TARGET_DATABASE_DESIGN.md:306-314` vs. `ARCHITECTURE_DECISIONS.md:360` | Change to `ON DELETE RESTRICT` (aligned with ADR-012 and soft-deactivation of members) prior to Phase 8 authorization. |

---

## 7. PRODUCT OWNER DECISION RECORD

Each ADR below is independent and may be approved, rejected, or revised separately by the Product Owner.

### Formal Decision Summary Table

| ADR | Proposed Decision | Technical Recommendation | Product Owner Status |
| :--- | :--- | :--- | :--- |
| **ADR-012** | Option B — Block Deletion (`ON DELETE RESTRICT`) + Deactivation Lifecycle | **APPROVE Option B** *(with pre-Phase 3 spec alignment)* | **PENDING** |
| **ADR-013** | Option A — Mandatory 30-Day (720-Hour) Maximum Delegation Window | **APPROVE Option A** *(with pre-Phase 8 spec alignment)* | **PENDING** |

---

### 7.1 Independent Decision Brief: ADR-012 (Department Decommissioning)

1. **Plain-Language Summary:** Organizations will deactivate unused departments instead of deleting them whenever the department has employees, sub-departments, or historical payroll records. Permanent deletion is reserved strictly for empty departments created by mistake.
2. **What Approving Means:** Ratifies Option B as PayPulse policy, unblocks the policy gate for RBAC Phase 3 (still subject to separate Phase 3 implementation authorization and Phase 2 completion), and authorizes aligning the 3 pre-Phase 3 technical spec items.
3. **What Rejecting Means:** Phase 3 (and downstream Phases 4–7 and 10) remain blocked until an alternative decommissioning policy is selected and all affected DB constraints, permission resolution rules, and 14 acceptance tests (`SEC-DPT-05`..`18`) are redesigned.
4. **Available Alternatives:**
   - **Option A:** Cascade-reassign members/children to parent upon deletion *(not recommended — risks silent permission escalation and breaks historical payroll references)*.
   - **Option C:** Soft-delete only (prohibit all physical deletion, even for empty typo departments).
5. **Consequences of Postponing:** RBAC Phase 3 (Tier 2 Department Permissions) and all subsequent dependent phases (Phases 4, 5, 6, 7, 10) remain blocked.
6. **Explicit Product Owner Approval Question:**  
   > *Do you **APPROVE** ADR-012 Option B (Block physical deletion via `ON DELETE RESTRICT` and use Department Deactivation as the standard decommissioning path), **REJECT** it in favor of an alternative (Option A or Option C), or **DEFER** the decision?*

---

### 7.2 Independent Decision Brief: ADR-013 (Delegation Duration)

1. **Plain-Language Summary:** Temporary permission delegations (such as covering for a manager on leave) must always have an end date and can last at most 30 days (720 hours). Longer coverage requires explicitly creating a new delegation record or assigning a formal role.
2. **What Approving Means:** Ratifies Option A as PayPulse policy, unblocks the policy gate for RBAC Phase 8 (still subject to separate Phase 8 implementation authorization and Phase 6 completion), and authorizes drafting the 3 delegation RPC specs and fixing the `ON DELETE RESTRICT` FK alignment.
3. **What Rejecting Means:** Phase 8 (Tier 5 Temporary Delegation) remains blocked until an alternative ceiling is selected and the DB check constraint, resolution RPC, and 15 acceptance tests (`SEC-DEL-01`..`15`) are revised. Phases 1–7 remain unaffected.
4. **Available Alternatives:**
   - **7-Day Maximum (168 hours):** Stricter security, higher weekly renewal friction.
   - **60-Day Maximum (1,440 hours):** Lower renewal friction for longer absences, wider unreviewed privilege window.
   - **Configurable Organization-Level Maximum:** Higher tenant flexibility, weaker security guarantee and higher schema/trigger complexity.
5. **Consequences of Postponing:** RBAC Phase 8 (Temporary Delegation) remains blocked; core RBAC Phases 1–7 are not blocked by ADR-013.
6. **Explicit Product Owner Approval Question:**  
   > *Do you **APPROVE** ADR-013 Option A (Mandatory finite delegation window with a 30-day / 720-hour maximum and explicit renewal), **REJECT** it in favor of an alternative (7-day, 60-day, or configurable maximum), or **DEFER** the decision?*

---

## 8. GOVERNANCE STATUS & OUTSTANDING QUESTIONS

| Governance Item | Current Status |
| :--- | :--- |
| **ADR-011 (Payroll Anti-Self-Approval)** | **DEFERRED — OUTSIDE CURRENT RBAC CONSOLIDATION SCOPE** |
| **ADR-012 (Department Decommissioning)** | **PROPOSED — PENDING PRODUCT OWNER APPROVAL** |
| **ADR-013 (Maximum Delegation Duration)** | **PROPOSED — PENDING PRODUCT OWNER APPROVAL** |
| **Terminology Migration Stages A2–A4** | **STRICTLY NOT AUTHORIZED** |
| **RBAC Implementation Phases 1–10** | **STRICTLY NOT AUTHORIZED** |

### Explicit Outstanding Questions for Product Owner / Architecture Review
1. **ADR-012 Decision:** Approve Option B, select an alternative (Option A / Option C), or defer?
2. **ADR-013 Decision:** Approve Option A (720 hours), select an alternative (7-day / 60-day / configurable), or defer?
3. **Permission Catalog Alignment (Pre-Stage A2 / Pre-Phase 3):** Should department deactivation, reactivation, and member reassignment use existing `Department.Edit` or introduce a new `Department.Manage` catalog key?

---
*End of Product Owner Decision Review — Awaiting Explicit Product Owner Decisions.*
