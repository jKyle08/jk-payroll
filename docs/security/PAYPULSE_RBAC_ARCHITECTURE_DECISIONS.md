# PAYPULSE — ROLE-BASED ACCESS CONTROL ARCHITECTURE DECISION RECORD (ADR)

**Document Reference:** `PAYPULSE_RBAC_ARCHITECTURE_DECISIONS.md`  
**Document Version:** 2.3.0-CONSOLIDATED-BASELINE  
**Status:** ARCHITECTURALLY RATIFIED PROPOSAL (Pending Formal Product Owner Sign-Off)  
**Date:** November 25, 2026  
**Author:** Principal Software Architect, Senior PostgreSQL/Supabase Engineer, RBAC Security Specialist, Multi-Tenant SaaS Architect  
**Project:** PayPulse (JK Payroll)  
**Execution Directives:** **Strictly Documentation Only.** No application code, database objects, or migrations have been modified. Implementation is NOT authorized.

---

## EXECUTIVE SUMMARY & ARCHITECTURAL CONTEXT

PayPulse is a multi-tenant payroll and workforce compliance SaaS platform engineered with PostgreSQL (Supabase), Express, and React 19. Phases 1 through 3 established baseline tenant isolation (Row-Level Security, composite tenant foreign keys on `user_roles`, single-role-per-tenant constraints, and audit log immutability triggers).

This document serves as the authoritative **Architecture Decision Record (ADR)** for the PayPulse Role-Based Access Control (RBAC) subsystem. It formalizes thirteen foundational architecture decisions (ADR-001 through ADR-013), evaluates rejected alternatives, specifies the deterministic mathematical resolution model, and defines mandatory security enforcement layers across PostgreSQL, Express, and React.

> [!NOTE]
> **Scope Clarification & ADR-011 Status:**
> In accordance with architecture governance directives, **payroll anti-self-approval is DEFERRED from the current RBAC consolidation scope**. The RBAC engine is responsible for authorizing granular payroll permissions (`Payroll.View`, `Payroll.Create`, `Payroll.Edit`, `Payroll.Delete`, `Payroll.Approve`). Separation-of-duties business rules specific to the payroll approval workflow are preserved under ADR-011 as historical context but deferred to a dedicated business workflow specification.

---

## TABLE OF CONTENTS

1. [Established Architecture Decisions Baseline](#1-established-architecture-decisions-baseline)
2. [ADR-001: Single Authoritative Permission Resolution & Dual-Store Remediation](#adr-001-single-authoritative-permission-resolution--dual-store-remediation)
3. [ADR-002: Organization Permission Boundary & Entitlement Lifecycle (Tier 1)](#adr-002-organization-permission-boundary--entitlement-lifecycle-tier-1)
4. [ADR-003: Department Permission Inheritance & Monotonic Child Restrictions (Tier 2)](#adr-003-department-permission-inheritance--monotonic-child-restrictions-tier-2)
5. [ADR-004: Organization Administrator Without Department Assignment & Recovery](#adr-004-organization-administrator-without-department-assignment--recovery)
6. [ADR-005: Reusable Tenant-Owned Roles & Cross-Department Portability (Tier 3)](#adr-005-reusable-tenant-owned-roles--cross-department-portability-tier-3)
7. [ADR-006: Individual User Overrides (GRANT and DENY Semantics) (Tier 4)](#adr-006-individual-user-overrides-grant-and-deny-semantics-tier-4)
8. [ADR-007: Tenant-Safe Temporary Permission Delegation Architecture (Tier 5)](#adr-007-tenant-safe-temporary-permission-delegation-architecture-tier-5)
9. [ADR-008: SuperAdmin and Administrative Boundaries vs. Separation of Duties](#adr-008-superadmin-and-administrative-boundaries-vs-separation-of-duties)
10. [ADR-009: Implicit View Action Permissions & Explicit Denial Semantics](#adr-009-implicit-view-action-permissions--explicit-denial-semantics)
11. [ADR-010: Database Security, RLS, Volatility & Layered Cache Consistency](#adr-010-database-security-rls-volatility--layered-cache-consistency)
12. [ADR-011: Strict Anti-Self-Approval Compliance (Deferred Scope)](#adr-011-strict-anti-self-approval-compliance-deferred-scope)
13. [ADR-012: Department Decommissioning, Referential Integrity & Lifecycle Management](#adr-012-department-decommissioning-referential-integrity--lifecycle-management)
14. [ADR-013: 30-Day Maximum Temporary Delegation Window & Re-Authorization Mandate](#adr-013-30-day-maximum-temporary-delegation-window--re-authorization-mandate)
15. [Architectural Decision Baseline Status & Product Owner Approval Gate](#15-architectural-decision-baseline-status--product-owner-approval-gate)

---

## 1. ESTABLISHED ARCHITECTURE DECISIONS BASELINE

The following core principles are established by PayPulse governance and remain immutable foundations for this ADR:

### 1.1 Permission Hierarchy
PayPulse enforces a cascading six-tier authorization hierarchy:
1. **Platform SuperAdmin:** Platform catalog licensing, global tenant administration.
2. **Organization Entitlements (Tier 1):** Module licensing and granular action ceilings.
3. **Department Permissions (Tier 2):** Monotonic parent inheritance with child restrictions per department node.
4. **Role Permissions (Tier 3):** Reusable tenant-owned role responsibility profiles.
5. **Individual User Permissions (Tier 4):** Explicit individual `GRANT` and absolute `DENY` overrides.
6. **Temporary Delegated Permissions (Tier 5):** Time-bounded, revocable non-cascading grants.

### 1.2 Administrative Ownership Matrix

| Configuration Layer | Authorized Administrator | Permitted Operations | Prohibited Operations |
| :--- | :--- | :--- | :--- |
| **Organization Entitlements** | Platform SuperAdmin Only | Enable/disable modules; toggle specific module action availability per organization. | Cannot access tenant payroll/leave records without an audited impersonation session. |
| **Department Permissions** | Organization Admin | Allocate organization-entitled actions to root departments; configure monotonic `RESTRICT` records in child branches. | Cannot allocate actions disabled at the organization level; cannot grant actions to child departments. |
| **Role Permissions** | Authorized Org Admin | Create/edit custom roles; assign module actions to roles. | Cannot allocate actions unallocated to the organization or edit global SYSTEM roles. |
| **Individual Overrides** | Authorized Org Admin | Grant exceptional actions or impose explicit `DENY` restrictions on specific users. | Cannot grant actions outside org/dept boundaries; cannot self-deny administrative access. |
| **Temporary Delegation** | Authorized Users | Temporarily transfer an active, non-delegated permission to another qualified user in same tenant. | Cannot delegate actions they do not hold; cannot chain delegations; cannot approve own records. |

### 1.3 Department Membership Invariant
- A user belongs to **strictly one department** per organization.
- Authoritative assignment: `public.organization_members.department_id`.
- The redundant and unconstrained `public.profiles.department_id` is deprecated and treated as non-authoritative cache.
- The database must enforce that a user's department belongs to the same organization using a composite foreign key.

---

## ADR-001: SINGLE AUTHORITATIVE PERMISSION RESOLUTION & DUAL-STORE REMEDIATION

### Context & Problem Statement
In the verified codebase, authorization state suffers from a severe dual-store split:
1. Production runtime (`auth.middleware.ts#L296-L306`) executes Supabase RPC `get_user_effective_permissions` against PostgreSQL.
2. Development / non-production runtime executes `repository.ts:getUserEffectivePermissions` against in-memory JavaScript Maps.
3. All administrative mutations (`RoleService`, `UserRoleService`, `AccessControlController`) write exclusively to in-memory Maps (`db.roles`, `db.rolePermissions`, `db.userRoles`).
4. Audit logging in `AccessControlController` calls `auditLogsService.recordAuditLog(...).catch(() => {})` as an unawaited background promise with no transaction boundary.

**Impact:** In production, any role or permission modification submitted via the web UI or REST API updates only Node.js RAM. The PostgreSQL database remains unchanged, meaning `get_user_effective_permissions` never reflects mutations, creating a fatal production desynchronization.

### Decision
1. **PostgreSQL Single Source of Truth:** PostgreSQL is designated as the sole authoritative persistence and resolution store for both production and development environments.
2. **Atomic SQL Mutation Procedures:** All authorization modifications must be executed via transactional PostgreSQL RPCs:
   - `rpc_update_role_permissions(p_org_id, p_role_id, p_action_ids)`
   - `rpc_assign_user_role(p_org_id, p_user_id, p_role_id)`
   - `rpc_set_user_permission_override(p_org_id, p_user_id, p_action_id, p_effect, p_reason)`
   - `rpc_allocate_department_permissions(p_org_id, p_dept_id, p_action_ids, p_effect)`
   - `rpc_create_role_delegation(p_org_id, p_delegator_id, p_delegate_id, p_action_id, p_from, p_until, p_notes)`
   - `rpc_revoke_role_delegation(p_org_id, p_delegation_id, p_reason)`
3. **Atomic Audit Logging:** Every mutation RPC must record its audit entry into `public.audit_logs` within the same database transaction. If the audit insert fails, the entire authorization mutation rolls back.
4. **Deprecation of In-Memory Authority:** `src/server/db/repository.ts` in-memory Maps are strictly relegated to isolated test fixture mocking. No business controller or middleware may read or write in-memory permission Maps in runtime operation.

---

## ADR-002: ORGANIZATION PERMISSION BOUNDARY & ENTITLEMENT LIFECYCLE (TIER 1)

### Context & Problem Statement
In migration `20261122100001`, `public.organization_permissions` was created with `(organization_id, module_action_id)`. However, `get_user_effective_permissions` completely omits it, filtering only by `organization_modules`. Consequently, fine-grained action disabling by SuperAdmins has zero effect.

### Decision
1. **Enforce Two-Key Organization Gate:**
   $$P_{\text{org}} = \{ a \in \text{module\_actions} \mid \text{organization\_modules}(org\_id, a.module\_id, \text{is\_active}=\text{true}) \land \text{organization\_permissions}(org\_id, a.id, \text{is\_active}=\text{true}) \}$$
2. **Fail-Closed Default:** If an organization lacks an active record in `organization_permissions` for a module action, that action is completely disabled for all users in that tenant ($A \notin P_{\text{effective}}$).
3. **SuperAdmin Fine-Grained Control:** SuperAdmins can selectively toggle actions (e.g. disabling `Payroll.Approve` while keeping `Payroll.View` enabled) to enforce tiering or compliance holds.

---

## ADR-003: DEPARTMENT PERMISSION INHERITANCE & MONOTONIC CHILD RESTRICTIONS (TIER 2)

### Context & Problem Statement
`public.department_modules` allocates entire modules, offering zero action-level granularity. Furthermore, child departments inherit all permissions of any ancestor without the ability to restrict inherited authority.

### Decision
1. **Dedicated Action-Level Table:** Create `public.department_permissions` with columns `(organization_id, department_id, module_action_id, effect)` where `effect IN ('ALLOW', 'RESTRICT')`.
2. **Root Department Allocation:** Root departments (`parent_department_id IS NULL`) define the departmental ceiling by explicitly configuring `effect = 'ALLOW'`:
   $$P_{\text{root}} = \text{RootAllows} \cap P_{\text{org}}$$
3. **Monotonic Child Restrictions:** Child departments inherit the parent department's effective permissions and can only subtract actions via `effect = 'RESTRICT'`:
   $$P_{\text{child}} = P_{\text{parent}} \setminus \text{ChildRestrictions}$$
   A child department cannot expand its access beyond its parent ($P_{\text{child}} \subseteq P_{\text{parent}}$).
4. **Cycle Prevention:** Stored procedures validating department hierarchy updates explicitly reject cyclic parent assignments.

---

## ADR-004: ORGANIZATION ADMINISTRATOR WITHOUT DEPARTMENT ASSIGNMENT & RECOVERY

### Context & Problem Statement
In `get_user_effective_permissions`, if `organization_members.department_id IS NULL`, the function immediately returns `ARRAY[]::TEXT[]`. This creates a total lockout for Organization Admins during initial onboarding or administrative restructuring when they have no operational department.

### Decision
1. **Administrative Capability Decoupling:** Department assignment is optional for administrative access. If `department_id IS NULL`:
   - If the user holds `ORG_ADMIN` (or `is_owner = true`), they evaluate to all administrative module actions ($A_{\text{admin}}$: `Organization.*`, `User.*`, `Role.*`, `Department.*`, `AuditLog.*`).
   - Operational business actions evaluate to empty ($A_{\text{ops}} = \emptyset$).
2. **Operational Access Requirement:** To exercise operational business functions (`Payroll.*`, `Leave.*`, `Claim.*`), an administrator must assign themselves to an operational department, subjecting themselves to departmental ceilings.

---

## ADR-005: REUSABLE TENANT-OWNED ROLES & CROSS-DEPARTMENT PORTABILITY (TIER 3)

### Context & Problem Statement
Whether roles are bound to specific departments or reusable across departments was previously ambiguous.

### Decision
1. **Portable Roles:** Custom roles (`role_type = 'CUSTOM'`) are tenant-scoped but department-agnostic. A single role (e.g., `Supervisor`) can be assigned to users in different departments.
2. **Dynamic Department Bounding:** The effective permissions of a role are bounded at query time by the user's assigned department boundary ($P_{\text{dept}}$).
3. **Single Role Per User:** Migration `20261122100002` strictly enforced `PRIMARY KEY (organization_id, user_id)` on `public.user_roles`. A user possesses exactly one role per organization at any time.

---

## ADR-006: INDIVIDUAL USER OVERRIDES (GRANT AND DENY SEMANTICS) (TIER 4)

### Context & Problem Statement
`public.user_permissions` was purely additive (lacking an `effect` column). Administrators could not explicitly restrict an individual user from an inherited role action without stripping the role.

### Decision
1. **Discriminator Column:** Add `effect VARCHAR(10) NOT NULL DEFAULT 'GRANT' CHECK (effect IN ('GRANT', 'DENY'))` to `public.user_permissions`.
2. **User Grants Bounded by Department:** Direct grants ($P_{\text{user\_grants}}$) are bounded by $P_{\text{dept}}$ and $P_{\text{org}}$.
3. **Absolute Precedence of User Denies:** Explicit denials ($P_{\text{user\_denies}}$) take absolute subtractive precedence over role grants, direct grants, temporary delegations, and implicit View expansions:
   $$P_{\text{effective}} = \dots \setminus P_{\text{user\_denies}}$$

---

## ADR-007: TENANT-SAFE TEMPORARY PERMISSION DELEGATION ARCHITECTURE (TIER 5)

### Context & Problem Statement
No data model or logic existed for temporary role delegation during staff absences.

### Decision
1. **Relational Tenant Containment:** Create `public.role_delegations` with dual composite foreign keys referencing `organization_members(organization_id, user_id)` for both `delegator_user_id` and `delegate_user_id`.
2. **Non-Chaining Invariant:** A user can only delegate permissions they hold directly via role or user grant. Delegating a delegated action is strictly rejected.
3. **Self-Delegation Prevention:** Table check constraint `CHECK (delegator_user_id <> delegate_user_id)` strictly prohibits self-delegation.

---

## ADR-008: SUPERADMIN AND ADMINISTRATIVE BOUNDARIES VS. SEPARATION OF DUTIES

### Context & Problem Statement
`repository.ts` contained a blanket bypass granting all actions to `profile.isTenantAdmin || member.isOwner`.

### Decision
1. **Abolish Blanket Bypass:** Blanket bypasses in application middleware and repositories are abolished.
2. **SuperAdmin Tenant Containment:** Platform SuperAdmins cannot execute tenant transactions without an explicit, audited tenant impersonation session.

---

## ADR-009: IMPLICIT VIEW ACTION PERMISSIONS & EXPLICIT DENIAL SEMANTICS

### Context & Problem Statement
Mutating actions (`Add`, `Edit`, `Delete`, `Approve`) require viewing data. Without implicit View expansion, users would require two explicit grants for every operational capability.

### Decision
1. **Implicit View Expansion:** Possessing a mutating action in a module automatically implies the corresponding module `View` action.
2. **Denial Precedence:** If a user possesses an explicit `DENY: *.View`, the `View` action is stripped, and all mutating endpoints fail closed (HTTP 403) due to lack of read access.

---

## ADR-010: DATABASE SECURITY, RLS, VOLATILITY & LAYERED CACHE CONSISTENCY

### Context & Problem Statement
Authorization functions must be fast, deterministic, and protected against race conditions and cache desynchronization. A 60-second TTL alone provides bounded staleness, not immediate revocation.

### Decision
1. **Model B Service-Role Gateway:** `get_user_effective_permissions` is `SECURITY DEFINER` with search path fixed to `public, pg_temp`. Execution is revoked from `PUBLIC`, `anon`, and `authenticated`, callable strictly via backend `service_role`.
2. **Layered Cache Consistency Model:**
   - **Layer 1 (Permission Versioning):** Maintain `auth_version INT NOT NULL DEFAULT 1` tokens across entities:
     - `organizations.auth_version` (increments on org entitlement/module toggles).
     - `departments.auth_version` (increments on department permission changes, deactivation, reactivation).
     - `roles.auth_version` (increments on role permission modifications).
     - `organization_members.auth_version` (increments on user role assignment, user grant/deny, dept reassignment, member deactivation, delegation grant/revocation).
   - **Layer 2 (Cache Invalidation Events):** Committed database mutations trigger transactional invalidation events (via outbox pattern or post-commit hooks) delivered across multi-instance backends. Rolled-back transactions never publish invalidations.
   - **Layer 3 (Version Validation):** Cached permissions contain the version vector. For sensitive operations, the cache version must match the authoritative DB version; mismatches force real-time re-resolution. Authoritative version lookup failure fails closed (HTTP 403).
   - **Layer 4 (Maximum 60-Second Fallback TTL):** The 60-second TTL is strictly a fallback consistency boundary and maximum cache lifetime for routine read operations, NOT the primary revocation mechanism.
3. **Consistency Classification:**
   - **Tier A (Direct DB Resolution):** Sensitive transactions (payroll approval, financial disbursements, role/permission mutations) bypass cache entirely.
   - **Tier B (Immediate Invalidation with Version Validation):** Mutating business actions validate version tokens before execution.
   - **Tier C (Bounded Consistency with $\le 60$s TTL):** Routine read operations (`*.View`) and UI navigation.

---

## ADR-011: STRICT ANTI-SELF-APPROVAL COMPLIANCE (DEFERRED SCOPE)

**Status:** **DEFERRED — OUTSIDE CURRENT RBAC CONSOLIDATION SCOPE**

### Context & Scope Separation
In earlier drafts, payroll anti-self-approval was proposed as a mandatory core RBAC trigger rule. Following architectural governance review, domain workflow rules are decoupled from core RBAC authorization:
- Core RBAC authorizes the permission `Payroll.Approve`.
- Operational separation-of-duties rules (creator/preparer anti-self-approval) operate at the transaction workflow layer.
- ADR-011 is preserved for future implementation within a dedicated Payroll Workflow Architecture Specification upon Product Owner prioritization.

---

## ADR-012: DEPARTMENT DECOMMISSIONING, REFERENTIAL INTEGRITY & LIFECYCLE MANAGEMENT

**Status:** **APPROVED — Product Owner Decision (Option B — Block Physical Deletion)**  
**Approval Date:** November 25, 2026 *(Policy Approved; Phase 3 Implementation Remains NOT AUTHORIZED)*

### Context & Architectural Evaluation
When an organizational department is restructured, dissolved, or decommissioned, two operational strategies were evaluated:
- **Option A (Cascade Reassignment — REJECTED):** Automatically moving members and sub-departments to the parent department upon deletion.
- **Option B (Block Deletion via Relational Restrict — APPROVED BY PRODUCT OWNER):** Enforce `ON DELETE RESTRICT` on all referencing rows, prohibiting department deletion through ordinary application workflows until all dependencies are explicitly reassigned or resolved, and using controlled deactivation/reactivation as the standard lifecycle.

### Decision
By formal Product Owner decision, PayPulse adopts **Option B — Block Physical Deletion**:
1. **Permanent Deletion Referential Integrity:**
   - Permanent deletion (`DELETE FROM public.departments`) is restricted at the database engine level.
   - Any referencing foreign key blocks deletion with SQLSTATE `23503` (`ON DELETE RESTRICT`).
   - Relational foreign keys evaluate table rows regardless of business status: **both active and inactive membership records in `public.organization_members` block physical deletion**.
   - Child departments (both active and inactive) in `public.departments` block physical deletion.
   - Historical transactional records (`public.payroll_runs`, etc.) block physical deletion.
2. **Deactivation as the Standard Operational Alternative:**
   - Because historical transactional records must be preserved indefinitely for compliance and statutory audit, **departments with historical transactions can never be physically deleted; they must be deactivated**.
   - Permanent deletion is strictly reserved for empty, unreferenced department nodes created in error.

### Referential Dependency & Blocking Analysis

| Referencing Table & Column | Constraint Name | Action on Delete | Business Impact on Physical Deletion | Resolution Requirement |
| :--- | :--- | :--- | :--- | :--- |
| `organization_members(organization_id, department_id)` | `fk_org_members_org_department` | `ON DELETE RESTRICT` | **BLOCKS DELETION:** References by active AND inactive members block deletion. | All members (active and inactive) must be explicitly reassigned via `rpc_reassign_department_members`. |
| `departments(organization_id, parent_department_id)` | `fk_departments_parent_dept` | `ON DELETE RESTRICT` | **BLOCKS DELETION:** References by active AND inactive child departments block deletion. | Child departments must be reparented or deleted first. |
| `payroll_runs(organization_id, department_id)` | `fk_payroll_runs_department` | `ON DELETE RESTRICT` | **PERMANENTLY BLOCKS DELETION:** Historical transactions must be preserved. | Physical deletion prohibited. Department must be **deactivated**, not deleted. |
| `department_permissions(organization_id, department_id)` | `fk_dept_permissions_department` | `ON DELETE CASCADE` | Does not block: Permissions cascade-deleted upon department deletion. | Handled automatically by database engine. |
| `audit_logs(entity_id)` | None (unconstrained UUID string) | None | Does not block: Preserves forensic audit trail independently. | No action required; audit history remains intact. |

### Department Deactivation & Reactivation Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Active: Creation (Parent Active)
    Active --> Inactive: Deactivation (Reason Required)
    Inactive --> Active: Reactivation (Parent Active Required)
    Active --> Deleted: Permanent Deletion (0 Members, 0 Children, 0 Transactions)
    Inactive --> Deleted: Permanent Deletion (0 Members, 0 Children, 0 Transactions)
    Deleted --> [*]
```

#### Lifecycle State Definitions:
1. **Active Department:** Department is fully operational. Enrolled members evaluate to active departmental ceilings ($P_{\text{dept}}$).
2. **Inactive Department (`is_active = false`):** Department is operationally disabled. All enrolled members evaluate to zero operational permissions ($A_{\text{ops}} = \emptyset$). Historical records and administrative visibility are preserved.
3. **Permanently Deleted Department:** The row is physically removed from `public.departments`. Permitted only when zero relational references remain.

#### Deactivation Policy:
- **Authorization:** Requires granular permission `Department.Edit` (seeded catalog key in `20261122100005_seed_canonical_module_catalog.sql`), enforced independently at both the Express middleware and database stored procedure layers. Coarse boolean checks (`is_organization_admin()`, `is_super_admin()`) are strictly prohibited as authorization bypasses.
- **Allowed Conditions:** Allowed while active members remain assigned. Allowed while child departments exist.
- **Permission Behavior ($A_{\text{ops}} = \emptyset$):** Enrolled members immediately evaluate to $A_{\text{ops}} = \emptyset$ on their next request.
- **Inactive Ancestor Traversal Rule & Descendant Invalidation:** If any ancestor department in the lineage has `is_active = false`, the resolution traversal halts; all descendant departments evaluate to $A_{\text{ops}} = \emptyset$. Deactivation atomically increments `departments.auth_version` across the entire descendant subtree and increments `organization_members.auth_version` for all members assigned to the target department or any descendant department.
- **Administrative Recovery Access:** Inactive status does **not** lock out Organization Admins holding explicitly granted administrative permissions ($A_{\text{admin}}$: `Department.View`, `Department.Edit`, `Profile.View`, `Profile.Edit`). Admins can inspect the inactive department, review members, reassign members, reparent children, or reactivate the department. Administrative access is explicitly permission-controlled, never a blanket bypass.
- **Audit & Invalidation:** Requires an administrative reason. Increments `departments.auth_version` across the affected subtree and emits `DEPARTMENT_DEACTIVATED`.

#### Reactivation Policy:
- **Authorization:** Requires granular permission `Department.Edit`, enforced independently in Express and PostgreSQL.
- **Parent & Ancestor Active Prerequisite:** **Reactivation requires the parent department and all ancestor departments to be active (`is_active = true`)**. If any ancestor is inactive, reactivation is rejected with an error: *"Cannot reactivate department under an inactive parent. Reactivate parent department first or reparent child department to an active parent."*
- **Dynamic Recalculation & Descendant Scope:** Reactivation never automatically restores stale cached permissions and never overrides restrictions configured elsewhere (organization entitlements, department `RESTRICT` rules, inactive child nodes, or user `DENY` overrides). Effective permissions are recomputed dynamically from authoritative records.
- **Audit & Invalidation:** Increments `departments.auth_version` and `organization_members.auth_version` across the reactivated department and its active descendant subtree, invalidating stale caches. Emits `DEPARTMENT_REACTIVATED`.

#### Lifecycle Scenario Matrix:

| Scenario | Operational Permissions ($A_{\text{ops}}$) | Administrative Recovery Access | Permission Recalculation Behavior | Expected Architectural Result |
| :--- | :--- | :--- | :--- | :--- |
| **Active Department** | Active ($P_{\text{org}} \cap P_{\text{dept}} \dots$) | Normal administrative management | Standard resolution | Normal business operations. |
| **Inactive Assigned Dept** | Empty ($A_{\text{ops}} = \emptyset$) | OrgAdmin can view, reassign, reactivate | Dynamic drop to $\emptyset$ on next request | Members fail closed; recovery unhindered. |
| **Active Child of Inactive Parent** | Empty ($A_{\text{ops}} = \emptyset$) | OrgAdmin can reparent or reactivate parent | Lineage check halts traversal at inactive ancestor | Child members fail closed due to inactive ancestor. |
| **Reactivation (Parent Active)** | Restored dynamically | Normal administrative management | Full recalculation from authoritative DB | Permissions restored dynamically; stale cache evicted. |
| **Reactivation (Parent Inactive)** | Blocked / Rejected | OrgAdmin notified of prerequisite | No recalculation; state remains inactive | Rejection with actionable error message. |
| **Member Reassigned from Inactive Dept** | Restored to target dept ceiling | Normal administrative management | Target department $P_{\text{dept}}$ applied immediately | User regains operational access matching new dept. |
| **Deactivation with Active Members** | Dropped to $A_{\text{ops}} = \emptyset$ | OrgAdmin prompted to reassign or leave inactive | Immediate invalidation via `auth_version` | Deactivation succeeds; members fail closed safely. |

### Administrative Decommissioning Workflow Sequence:
1. **Dependency Inspection:** Admin requests department decommissioning. Backend queries count of active members, inactive members, child departments, and historical transactions.
2. **Path Selection:**
   - If historical transactions exist $\rightarrow$ Physical deletion disabled; system mandates **Department Deactivation**.
   - If no historical transactions exist $\rightarrow$ Admin may proceed with permanent deletion workflow.
3. **Member Reassignment:** Admin executes `rpc_reassign_department_members(p_org_id, p_source_dept, p_target_dept, p_actor_id)` to migrate all active and inactive members.
4. **Child Department Restructuring:** Admin reparents child departments to an active parent or promotes them to root.
5. **Referential Integrity Verification:** System verifies `COUNT(referencing rows) = 0`.
6. **Execution & Audit:** Physical deletion executed. Emits `DEPARTMENT_DELETED`.

---

## ADR-013: 30-DAY MAXIMUM TEMPORARY DELEGATION WINDOW & RE-AUTHORIZATION MANDATE

**Status:** **APPROVED — Product Owner Decision (Option A — Maximum 30 Days / 720 Elapsed Hours)**  
**Approval Date:** November 25, 2026 *(Policy Approved; Phase 8 Implementation Remains NOT AUTHORIZED)*

### Context & Architectural Evaluation
Temporary permission delegation enables operational continuity during leaves of absence. Two duration models were evaluated:
- **Option A (30-Day Maximum Ceiling — APPROVED BY PRODUCT OWNER):** Every delegation must have a mandatory finite validity period not exceeding 30 calendar days (720 elapsed hours). No open-ended delegations.
- **Option B (Configurable / Indefinite Windows — REJECTED):** Permitting open-ended delegations or organization-configurable windows exceeding 30 days.

### Decision
By formal Product Owner decision, PayPulse adopts **Option A — 30-Day Maximum Delegation Duration**:
1. **Finite Duration Mandate:** Every delegation must have an explicit start timestamp (`valid_from`) and expiration timestamp (`valid_until`). Unlimited, open-ended, or permanent delegations are strictly prohibited.
2. **Exact 720-Hour Ceiling:** The validity period (`valid_until - valid_from`) must not exceed **30 × 24 elapsed hours = 720 hours**.
3. **No Silent Extensions:** An expired delegation cannot be silently renewed or auto-extended. Continued delegation requires a new, explicit, auditable authorization action.

### Required Technical Specifications
1. **Mandatory Timestamps & Temporal Integrity:**
   - Every delegation record requires `valid_from TIMESTAMPTZ NOT NULL` and `valid_until TIMESTAMPTZ NOT NULL`.
   - Both timestamps are `TIMESTAMPTZ` and represent absolute instants in time.
   - Comparisons between `TIMESTAMPTZ` values use `CURRENT_TIMESTAMP` directly on the absolute UTC timeline. Conversion using `AT TIME ZONE 'UTC'` must **not** be performed within SQL comparisons because that produces a `TIMESTAMP WITHOUT TIME ZONE`, distorting temporal comparisons.
2. **Database Engine & Backend Enforcement:**
   - Table-level check constraints enforce the 720-hour ceiling:
     ```sql
     CONSTRAINT chk_delegation_time_window CHECK (valid_until > valid_from),
     CONSTRAINT chk_delegation_max_duration CHECK (valid_until <= valid_from + INTERVAL '720 hours')
     ```
   - The stored procedure `rpc_create_role_delegation` and backend validation schemas reject any request where `valid_until > valid_from + INTERVAL '720 hours'` with `400 Bad Request` / SQLSTATE `23514`.
3. **Expiration Enforcement vs. Expiration Audit Events:**
   - **Dynamic Expiration Enforcement:** At resolution time, delegations contribute permissions only when `valid_from <= CURRENT_TIMESTAMP AND CURRENT_TIMESTAMP < valid_until`. Once `CURRENT_TIMESTAMP >= valid_until`, permissions immediately cease at query time without requiring background worker execution.
   - **Decoupled Expiration Audit Events:** Generating `DELEGATION_EXPIRED` audit events is decoupled from permission resolution. A scheduled background processor scans for expired delegations and emits `DELEGATION_EXPIRED` audit events idempotently. Permission resolution **never** depends on the expiration processor running.
4. **Revocation Enforcement & Concurrent Use:**
   - Revocation is executed by updating `revoked_at = CURRENT_TIMESTAMP`, `revoked_by = auth.uid()`, and `revocation_reason = TEXT`.
   - The partial index `idx_role_delegations_active_lookup WHERE revoked_at IS NULL` is an index scan optimization; the **authoritative security enforcement** is performed by the explicit query predicate `rd.revoked_at IS NULL` in `get_user_effective_permissions`.
5. **Renewal Workflow:**
   - Renewal requires a **new authorization action**, creating a **new delegation record** with a distinct UUID, new validity window ($\le 720$ hours), and dedicated audit log entry (`DELEGATION_RENEWED`).
   - The original delegation remains untouched as an immutable historical record.
6. **Delegation History & Audit Preservation (`ON DELETE RESTRICT`):**
   - Expired and revoked delegations are never physically deleted from `public.role_delegations`. They are preserved indefinitely for compliance and statutory audit.
   - Foreign keys referencing `public.organization_members(organization_id, user_id)` enforce **`ON DELETE RESTRICT`** (not `ON DELETE CASCADE`) so removing or attempting to delete a member row cannot silently erase delegation history. Offboarded members with delegation history must be **deactivated** (`organization_members.is_active = false`), which immediately suspends any active delegations granted by that delegator without deleting historical records.

---

## 15. ARCHITECTURAL DECISION BASELINE STATUS & PRODUCT OWNER APPROVAL GATE

### 15.1 Formal Approval Status of Architectural Decisions

| ADR Reference | Decision Title | Proposed Policy | Formal Approval Status |
| :--- | :--- | :--- | :--- |
| **ADR-001** | Single Authoritative Store & Dual-Store Remediation | PostgreSQL authoritative source of truth; transactional RPCs | Architecturally Ratified Baseline |
| **ADR-002** | Organization Entitlement Boundary (Tier 1) | Two-key gate; fail-closed missing entitlements | Architecturally Ratified Baseline |
| **ADR-003** | Department Monotonic Inheritance (Tier 2) | Root ALLOW, Child RESTRICT; monotonic inheritance | Architecturally Ratified Baseline |
| **ADR-004** | Org Admin Without Department Assignment | Admin modules permitted; operational modules require dept | Architecturally Ratified Baseline |
| **ADR-005** | Reusable Tenant-Owned Roles (Tier 3) | Roles portable across departments; single role per user | Architecturally Ratified Baseline |
| **ADR-006** | Individual User Overrides (Tier 4) | Explicit GRANT and DENY; absolute DENY precedence | Architecturally Ratified Baseline |
| **ADR-007** | Temporary Role Delegation Architecture (Tier 5) | Dual composite FKs; non-chaining; tenant containment | Architecturally Ratified Baseline |
| **ADR-008** | Separation of Duties vs. Admin Boundaries | Abolish blanket bypass; trigger-enforced SoD | Architecturally Ratified Baseline |
| **ADR-009** | Implicit View Permissions & Denial Semantics | Mutating implies View; explicit DENY overrides View | Architecturally Ratified Baseline |
| **ADR-010** | Database Security, RLS & Layered Cache Consistency | Model B service-role resolution; layered cache consistency | Architecturally Ratified Baseline |
| **ADR-011** | Strict Payroll Anti-Self-Approval | Option A — Strict Compliance (Deferred SoD proposal) | **DEFERRED — Outside Current RBAC Scope** |
| **ADR-012** | Department Decommissioning Strategy | Option B — Block Deletion via `ON DELETE RESTRICT` | **APPROVED — Product Owner Decision (2026-11-25)** *(Phase 3 Impl. NOT Authorized)* |
| **ADR-013** | Maximum Delegation Duration | Option A — Mandatory 720-Hour (30-Day) Maximum Window | **APPROVED — Product Owner Decision (2026-11-25)** *(Phase 8 Impl. NOT Authorized)* |

### 15.2 Distinction Between ADR Approval and Phase Implementation Authorization

> [!IMPORTANT]
> **GOVERNANCE RULE: ADR APPROVAL $\neq$ IMPLEMENTATION AUTHORIZATION**
> 
> Product Owner approval of an Architecture Decision Record (such as ADR-012 or ADR-013) ratifies the **policy and technical specification**. It does **NOT** constitute authorization to write application code, create database migrations, or start rollout phases.
> 
> An implementation phase may proceed **ONLY** when five distinct gates are satisfied:
> 1. **Architecture Policy Approval:** Underlying ADR formally approved by the Product Owner.
> 2. **Technical Readiness:** Upstream engineering dependencies successfully completed and verified.
> 3. **Security Test Verification:** Formal acceptance test criteria defined and automated suites prepared.
> 4. **Scope Approval:** Specific implementation sprint backlog approved by engineering leadership.
> 5. **Explicit Implementation Authorization:** Formal execution sign-off granted by Product Owner and Project Lead.
>
> **Current Status: IMPLEMENTATION AUTHORIZATION IS NOT GRANTED FOR ANY PHASE.**

---

### 15.3 Stage 5 Formal Product Owner Governance Decisions Register (Approved `2026-11-27`)

| Decision ID | Decision Title | Approved Product Owner Policy | Policy Approval Status | Implementation Authorization |
| :--- | :--- | :--- | :---: | :---: |
| **`PO-DEC-05`** | Organization Admin Assignment | **Option A — Dedicated Owner-Only RPC (`public.rpc_assign_organization_admin()`).** Owner-only, same-org active non-SuperAdmin target, transactional DB validation, immutable audit trail, never transfers ownership, preserves owner invariants. Option B (owner exception in `rpc_assign_user_role()`) is **REJECTED**. | **APPROVED (`2026-11-27`)** | **NOT AUTHORIZED** |
| **`PO-DEC-05b`** | Owner Promotion Authority | **YES, with restrictions.** Verified owner may promote an existing active same-org non-owner, non-SuperAdmin member to `ORG_ADMIN` strictly via `rpc_assign_organization_admin()`. Grants admin authority only (never ownership, never creates a second owner); `ORG_ADMIN` cannot assign another `ORG_ADMIN`, transfer ownership, remove/demote the owner, or modify platform permissions. | **APPROVED (`2026-11-27`)** | **NOT AUTHORIZED** |
| **`PO-DEC-06`** | Canonical Permission Definitions | Canonical audit read permission is **`AuditLogs.View`** (SuperAdmin: platform-wide; Org Owner: org-scoped; `ORG_ADMIN`: **only when explicitly granted**; ordinary members: denied by default). Payroll permissions **`PayrollProcessing.Edit`** and **`PayrollProcessing.Approve`** are strictly separate; editing never implies approval. Anti-self-approval / maker-checker remains deferred under `ADR-011`. | **APPROVED (`2026-11-27`)** | **WP-1 ACCEPTED WITH QUALIFICATIONS (Dev `mdonkcclybalmvathrez`)** *(No production payroll-edit endpoint yet; production NOT APPROVED)* |
| **`PO-DEC-07`** | Module-Based Delegation | Delegation is a **permission-controlled module (`Delegation`)** with actions `Delegation.View`, `Delegation.Create`, `Delegation.Edit`, `Delegation.Revoke` — not hardcoded exclusively to owners or `ORG_ADMIN`s. Eligibility is determined by granted permissions and authorized scope. Enforces 12 mandatory constraints including no privilege amplification, scope ceiling, explicit `DENY` dominance, no ownership/SuperAdmin delegation, mandatory expiration ($\le 720$ elapsed hours per `ADR-013`), immediate revocation, full auditability, no re-delegation (1-hop), non-permanence, and separation of delegation module permissions vs. delegated permissions. | **APPROVED (`2026-11-27`)** | **CATALOG ONLY IN WP-1 (Dev) — PHASE 8 RUNTIME NOT AUTHORIZED** |
