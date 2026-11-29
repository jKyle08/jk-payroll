# PAYPULSE — CANONICAL RBAC SECURITY ARCHITECTURE

**Document Reference:** `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md`  
**Revision:** `1.2` (Consolidated Authoritative Baseline — Controlled Incremental Revision Model)  
**Date:** November 26, 2026  
**Project:** PayPulse (JK Payroll)  
**Verified Repository Baseline:** `c0576a40e90adfd0e0b19d99357c220523f6a9a7` (Branch: `main`)  
**Supersedes:** Historical architecture snapshots `V1`–`V7` (`PAYPULSE_RBAC_CRITICAL_SECURITY_REMEDIATION_DESIGN*.md`), which remain preserved unmodified as historical records.  
**Execution Mode:** **STRICTLY DOCUMENTATION-ONLY — STATICALLY REVIEWED, NOT EXECUTED**  
**IMPLEMENTATION AUTHORIZATION: NONE**

> [!CAUTION]
> **IMPLEMENTATION AUTHORIZATION: NONE**  
> This canonical architecture document is **strictly documentation-only**. All SQL specifications herein are **statically reviewed and `NOT EXECUTED`**. Nothing in this document authorizes application code changes, SQL migration creation or execution, RLS modifications, trigger or function deployment, encryption remediation execution, RBAC Phases 1–10, Terminology Stages A2–A4, or Foundations F-01/F-02. Independent verification of Revision 1.2, resolution of unresolved Product Owner decisions (`PO-DEC-05`, `PO-DEC-05b`, `PO-DEC-06`, `PO-DEC-07`), and closure of all eight external evidence gates are mandatory prerequisites before any implementation-readiness discussion.

---

## 1. DOCUMENT GOVERNANCE, AUTHORITY RULES & REVISION HISTORY

### 1.1 Document Authority Hierarchy
PayPulse uses a **single authoritative architecture with controlled incremental revisions** rather than proliferating full versioned document packages.

| Document | Canonical Path | Authority Role |
| :--- | :--- | :--- |
| **Canonical RBAC Security Architecture** | `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` | **Single source of truth** for current RBAC security architecture & standalone SQL specifications |
| **Architecture Decision Records (ADRs)** | `docs/security/PAYPULSE_RBAC_ARCHITECTURE_DECISIONS.md` | Approved, deferred, or pending architectural & Product Owner policy decisions |
| **Consolidated Security Findings Tracker** | `docs/security/PAYPULSE_RBAC_SECURITY_FINDINGS_TRACKER.md` | Authoritative finding status, remediation traceability, and verification state |
| **Canonical Implementation Dependency Graph** | `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md` | Authoritative staged deployment ordering, cross-dependencies, and external gates |
| **Canonical Security Acceptance Matrix** | `docs/security/PAYPULSE_RBAC_CANONICAL_SECURITY_ACCEPTANCE_MATRIX.md` | Authoritative verification and test specifications (172 total specs — all `NOT EXECUTED`) |
| **Independent Review Reports** | External / historical review artifacts (`1st`–`8th` independent reviews) | Immutable historical independent challenge evidence |
| **Historical Snapshots (`V1`–`V7`)** | `docs/security/*_V2.md` .. `*_V7.md` & V1 baseline docs | Immutable historical architecture snapshots; superseded by this document where conflicts exist |

**Conflict Resolution Rule:** Where any historical `V1`–`V7` snapshot disagrees with this canonical document, this canonical document controls, citing the specific finding ID or ADR that superseded the earlier statement. Unresolved Product Owner decisions (`PO-DEC-05`, `PO-DEC-05b`, `PO-DEC-06`, `PO-DEC-07`) are never silently resolved.

### 1.2 Architectural Statement Status Taxonomy
Every architectural control in this document carries an explicit maturity classification:
- **`APPROVED-POLICY`:** Policy approved by Product Owner (`ADR-012`, `ADR-013`), not yet authorized for implementation.
- **`SPECIFIED-UNEXECUTED`:** Statically designed and internally consistent specification; not yet compiled or executed against PostgreSQL 15+.
- **`CONDITIONAL-UNAPPROVED`:** Documented solely for Product Owner evaluation (`PO-DEC-05` Option A vs. Option B); **DO NOT IMPLEMENT**.
- **`BLOCKED-EXTERNAL`:** Depends on unavailable external evidence (e.g., historical `v1` encryption key, PG15+ multi-connection CI, remote `schema_migrations`).

### 1.3 Controlled Revision History

| Revision | Date | Affected Sections | Description of Change | Reason / Finding / ADR | Verification Status |
| :---: | :---: | :--- | :--- | :--- | :---: |
| **`1.0`** | 2026-11-26 | `§1`–`§8` | Consolidated validated `V1`–`V7` architecture into single authoritative document; remediated all five 7th-review findings: fixed `SQLSTATE 42P10` aggregate `DISTINCT`/`ORDER BY` error (`V7-REVIEW-07`); closed unclaimed `service_role` `is_owner = true` escalation & cross-org mutation + published complete standalone `provision_organization_from_onboarding_invitation()` (`V7-REVIEW-08`); published complete standalone Resolver `v3.0`/`v3.1`/`v3.2` SQL with active ancestor validation (`V7-REVIEW-09`); merged Encryption Track Steps 1 & 2 into one atomic transaction with pre-existing legacy payload validation (`V7-REVIEW-10`); extended Stage A2 platform audit `NULL` contract to read/filter path using `'PLATFORM'` token (`V7-REVIEW-11`). | Governance reset + Seventh Independent Review (`V7-REVIEW-07`–`11`) | `DOCUMENTATION CORRECTED — PENDING INDEPENDENT VERIFICATION` |
| **`1.1`** | 2026-11-26 | `§1`, `§3.2`–`§3.4`, `§5.6`, `§5.8`, `§6.1`–`§6.3`, `§7.3`, `§8.3` | Self-containment and defense-in-depth hardening: (1) inlined complete standalone SQL for `organization_delegation_graph_locks` & `rpc_create_role_delegation()` (`§5.6`), `rpc_process_expired_delegations()` (`§5.8`), `fn_sync_stat_reg_organization_id()` (`§6.1`), `rpc_record_application_audit_event()` (`§6.2`), and Encryption Step 5 Final `CHECK` (`§7.3`) so no normative SQL depends on historical `DESIGN_V7.md`; (2) added defense-in-depth `sas.approved_by <> sas.super_admin_user_id` check to Resolvers `v3.0`/`v3.1`/`v3.2` and `rpc_record_application_audit_event()`; (3) closed `AuditLogMain.tsx:359-396` client-side `orgOptions` & `filteredLogs` `'PLATFORM'` filter bugs (`V7-REVIEW-11`) and added `CAN-REV-T16`. | Self-containment audit & source-verified `V7-REVIEW-11` client-filter completion | `REVIEWED (8TH REVIEW — TARGETED CORRECTIONS REQUIRED)` |
| **`1.2`** | 2026-11-26 | `§1`, `§3`, `§3.2`–`§3.4`, `§4.1`–`§4.2`, `§5.3`–`§5.5`, `§5.7`, `§6.3`, `§7.2`–`§7.3`, `§8.3` | Targeted remediation of all six 8th-review findings (`REV8-01`–`REV8-06`): (1) blocked `UPDATE` mutating `user_id` (`42501`), enforced `is_owner = true` role invariants on both `INSERT` and `UPDATE`, and inlined standalone `CREATE TRIGGER` DDL in `§4.1` (`REV8-01`, `REV8-06`); (2) enforced `v_cur_target_is_owner` owner-demotion guard in `rpc_assign_user_role()` v1 (`§5.4`) and v2 (`§5.5`) (`REV8-02`); (3) reconciled Resolvers `v3.0`/`v3.1`/`v3.2` (`§3.2`–`§3.4`), `§4.2`, and write RPCs with `ADR-004` (`department_id IS NULL` $\Rightarrow A_{\text{ops}} = \emptyset$, $A_{\text{admin}}$ for `ORG_ADMIN`/`is_owner` only, departmentless delegators cannot grant operational actions) and approved `ADR-012` (OrgAdmin `A_admin` recovery on deactivated department without restoring $A_{\text{ops}}$) (`REV8-03`); (4) hardened Stage A2 (`§6.3`) with pre-`try` nil-UUID `400` rejection, removal of `data.length > 0` empty-result fallback, `AuditLogMain.tsx:515,565,1020,1084` `'SuperAdmin Platform'` attribution, `getAuditLog` single-record `NULL`-org guard, and accurate `20261119000011` RLS citation (`REV8-04`); (5) added `sas.approved_by <> sas.super_admin_user_id ORDER BY sas.id ASC LIMIT 1 FOR SHARE` to `§5.3`, `§5.4`, `§5.5`, `§5.7` (`REV8-05`); (6) added `LOCK TABLE public.statutory_encryption_reconciliation_queue IN SHARE ROW EXCLUSIVE MODE` to Step 5 (`§7.3`), clarified audit-trigger behavior during `§7.2` bulk classification, and synchronized Revision `1.2` labels & 172 acceptance specs (`REV8-06`). Preserves `ADR-004`, `ADR-011` (`DEFERRED`), `ADR-012` (`POLICY APPROVED ONLY`), `ADR-013` (`POLICY APPROVED ONLY`), and `PO-DEC-05`/`05b`/`06`/`07` (`UNRESOLVED`). SQL: `STATICALLY REVIEWED — NOT EXECUTED`. | Eighth Independent Review (`REV8-01`–`REV8-06`); preserves `ADR-004`, `ADR-011`–`ADR-013`, `PO-DEC-05`–`07` | `DOCUMENTATION CORRECTED — PENDING INDEPENDENT VERIFICATION` |
| **`1.3`** | 2026-11-27 | `§1.3`, `§5.9`–`§5.11`, `§8.2` | Stage 5 Governance Reconciliation: formally incorporated approved Product Owner decisions `PO-DEC-05` (Option A dedicated owner-only `rpc_assign_organization_admin()`; Option B rejected/superseded), `PO-DEC-05b` (owner promotion authority with strict restrictions reconciled with Option A), `PO-DEC-06` (canonical `AuditLogs.View` scope policy and separate `PayrollProcessing.Edit` vs. `PayrollProcessing.Approve`; `ADR-011` remains deferred), and `PO-DEC-07` (permission-controlled `Delegation` module `§5.11` with `Delegation.View/Create/Edit/Revoke`, 12 mandatory delegation constraints, and separation of delegation module permissions vs. delegated permissions). Strictly documentation-only; no implementation authorized. | Stage 5 Product Owner Governance Approvals (`PO-DEC-05`, `PO-DEC-05b`, `PO-DEC-06`, `PO-DEC-07`) | `POLICY APPROVED — IMPLEMENTATION NOT AUTHORIZED` |
| **`1.3.1`** | 2026-11-27 | `§1.3`, `§8.2` | WP-1 Acceptance Closure & Evidence Reconciliation: recorded WP-1 development milestone (`20261127000002_wp1_permission_catalog_and_po_dec_06_authorization.sql`) on `mdonkcclybalmvathrez` as **`ACCEPTED WITH QUALIFICATIONS`** (`PAYPULSE_WP1_ACCEPTANCE_CLOSURE_REPORT.md`): `AuditLogs.View` catalog/RLS/API enforcement, `PayrollProcessing.Edit` vs. `PayrollProcessing.Approve` catalog/resolver/guard separation (`PUT /api/payroll/batches/:id/approve` enforced; no production payroll-edit endpoint exists yet), and `Delegation.*` catalog-only alignment. Preserved `WP-2` (`PO-DEC-05`/`05b`), `WP-3`–`WP-7`, `READ-02`, `ADR-011`, and production cutover as `NOT AUTHORIZED` / `NOT APPROVED`. | WP-1 Independent Acceptance Closure (`PAYPULSE_WP1_ACCEPTANCE_CLOSURE_REPORT.md`) | `WP-1 ACCEPTED WITH QUALIFICATIONS (DEV ONLY) — WP-2 NOT AUTHORIZED` |

---

## 2. IDENTITY, MULTI-TENANCY & ORGANIZATIONAL BOUNDARIES

1. **Strict Multi-Tenancy (`SPECIFIED-UNEXECUTED`):** Every operational table, record, query, and RPC is bound to `organization_id`. Cross-tenant reads, writes, role assignments, delegations, or reparenting are strictly prohibited. Composite foreign keys `(organization_id, role_id) REFERENCES public.roles(organization_id, id) ON DELETE NO ACTION` enforce relational role-tenant isolation (`20261122100002`).
2. **Decision P-01 Option C Role Ownership (`20261122100004`):** Standard roles (`ORG_ADMIN`, `EMPLOYEE`) are instantiated per tenant during onboarding as tenant-owned records (`role_type = 'CUSTOM'`, `organization_id = v_org_id`). Global `SYSTEM` roles (`organization_id IS NULL`) are reserved strictly for platform SuperAdmins and cannot be assigned on tenant tables.
3. **Organization & Department Hierarchy (`ADR-012`, `APPROVED-POLICY`):** Physical deletion of departments is blocked (`ON DELETE RESTRICT` + policy); department lifecycle uses deactivation/reactivation (`departments.is_active`). An inactive department — or **any inactive ancestor** in its parent chain — immediately invalidates authorization for all descendant members and incoming delegators (`§3.1`).
4. **Platform SuperAdmin Boundary (`SPECIFIED-UNEXECUTED`):** Platform SuperAdmins (`profiles.is_super_admin = true`) cannot hold tenant roles, cannot delegate or receive delegations, and cannot act inside an organization without an active, unrevoked `public.support_access_sessions` row satisfying `valid_from <= clock_timestamp() < valid_until` AND `valid_until <= valid_from + INTERVAL '4 hours'` AND `approved_by <> super_admin_user_id`.
5. **Fail-Closed Default:** Missing context, inactive/expired organization (`status <> 'Active'` or `end_date < clock_timestamp()`), inactive profile/membership, inactive ancestor department, or RPC failure MUST deny access (`401`/`403`/`42501`). Fallback grants are strictly prohibited.

---

## 3. PERMISSION RESOLUTION, EXPLICIT DENY & ACTIVE ANCESTOR LINEAGE (`V7-REVIEW-09` & `REV8-03` REMEDIATED)

PayPulse enforces **Three-Tier Cascading RBAC**:
- **Tier 1 (Organization Ceiling):** Active `organization_modules` $\cap$ active `organization_permissions` $\cap$ active `modules`.
- **Tier 2 (Department Ceiling — Reconciled with `ADR-004` & Approved `ADR-012`, `REV8-03`):**
  - **Active Department Lineage (`v_dept_id IS NOT NULL` and `v_dept_lineage IS NOT NULL`):** In `v3.0` (`F-02`), union of `department_modules` across the user's validated active ancestor lineage; in `v3.1`/`v3.2` (Phase 3/8), `department_permissions` where at least one active ancestor has `effect = 'ALLOW'` and **no** active ancestor has `effect = 'RESTRICT'`.
  - **Departmentless Members (`department_id IS NULL`, `ADR-004`):** Operational business permissions strictly evaluate to empty (**$A_{\text{ops}} = \emptyset$**). Non-`ORG_ADMIN`, non-owner members with `department_id IS NULL` receive zero permissions (`ARRAY[]::TEXT[]`). Only an active `ORG_ADMIN` or `is_owner = true` member evaluates to explicitly granted, non-denied **Administration** module actions ($A_{\text{admin}}$: `modules.category = 'Administration'`, bounded by `org_ceiling`, `role_grants`/`direct_grants`, and user `DENY`s). A departmentless delegator (`delegator_dept_id IS NULL`) cannot grant operational permissions through delegation.
  - **Deactivated Department / Inactive Ancestor (`v_dept_lineage IS NULL`, Approved `ADR-012`):** Operational business permissions strictly evaluate to empty (**$A_{\text{ops}} = \emptyset$**), and all non-`ORG_ADMIN` / non-owner members immediately fail closed (`ARRAY[]::TEXT[]`). To prevent permanent lockout during administrative recovery (including when the onboarding root department is deactivated), an active `ORG_ADMIN` or `is_owner = true` member retains **only** explicitly granted, non-denied `Administration` module actions ($A_{\text{admin}}$) within `org_ceiling` (never a blanket bypass and never restoring $A_{\text{ops}}$).
- **Tier 3 (User & Role Grants vs. Explicit `DENY`):** Union of active `role_permissions` (via `user_roles`), direct `user_permissions` (`GRANT`), and (in `v3.2`) valid 1-hop `role_delegations` (bounded by delegator's own non-NULL active department ceiling and delegator's `DENY`s), intersected with Tier 1 & Tier 2, minus user's explicit `DENY`s (with canonical `Organization.*` $\leftrightarrow$ `Tenant.*` alias normalization and module-wide `View` denial dominance). Implicit `.View` expansion applies to `Add`/`Edit`/`Delete`/`Approval.Create`/`Approve` only when `.View` is within Tier 1/2 ceilings and not denied.

**`V7-REVIEW-09` & `REV8-03` Resolution:** All three Resolver versions (`v3.0`, `v3.1`, `v3.2`) are published below as **complete standalone SQL** invoking `private.get_valid_active_department_lineage()`, enforcing `ADR-004` ($A_{\text{ops}} = \emptyset$ for `department_id IS NULL`) and approved `ADR-012` (OrgAdmin `A_admin` recovery without restoring $A_{\text{ops}}$) consistently across read-only permission resolution and write RPCs.

### 3.1 `private.get_valid_active_department_lineage()` — Foundation `F-02` (Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Signature:** `private.get_valid_active_department_lineage(UUID, UUID) RETURNS UUID[]`
- **Attributes:** `plpgsql` | `STABLE` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role;`
- **Semantics:** Returns `ARRAY[]::UUID[]` if `p_dept_id IS NULL`; returns sorted `UUID[]` iff `p_dept_id` and every ancestor up to `parent_department_id IS NULL` exist in `p_organization_id`, have `is_active = true`, and contain no cycle; returns `NULL` on any missing, inactive, cross-org, or cyclic node.

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Foundation F-02) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION private.get_valid_active_department_lineage(
    p_organization_id UUID,
    p_dept_id         UUID
)
RETURNS UUID[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_lineage     UUID[] := ARRAY[]::UUID[];
    v_has_root    BOOLEAN := false;
    v_has_invalid BOOLEAN := false;
BEGIN
    IF p_organization_id IS NULL THEN
        RETURN NULL;
    END IF;

    IF p_dept_id IS NULL THEN
        RETURN ARRAY[]::UUID[];
    END IF;

    WITH RECURSIVE walk AS (
        SELECT
            d.id,
            d.parent_department_id,
            d.is_active,
            ARRAY[d.id] AS visited,
            false AS is_cycle,
            false AS missing_parent
        FROM public.departments d
        WHERE d.id = p_dept_id
          AND d.organization_id = p_organization_id

        UNION ALL

        SELECT
            p.id,
            p.parent_department_id,
            pg_catalog.coalesce(p.is_active, false),
            CASE WHEN p.id IS NOT NULL THEN w.visited || p.id ELSE w.visited END,
            (p.id IS NOT NULL AND p.id = ANY(w.visited)),
            (p.id IS NULL)
        FROM walk w
        LEFT JOIN public.departments p
            ON p.id = w.parent_department_id
           AND p.organization_id = p_organization_id
        WHERE w.parent_department_id IS NOT NULL
          AND NOT w.is_cycle
          AND NOT w.missing_parent
    )
    SELECT
        pg_catalog.array_agg(w.id ORDER BY w.id) FILTER (WHERE w.id IS NOT NULL),
        pg_catalog.bool_or(w.id IS NOT NULL AND w.parent_department_id IS NULL AND w.is_active AND NOT w.is_cycle),
        pg_catalog.bool_or(NOT w.is_active OR w.is_cycle OR w.missing_parent)
    INTO v_lineage, v_has_root, v_has_invalid
    FROM walk w;

    IF v_lineage IS NULL
       OR pg_catalog.cardinality(v_lineage) = 0
       OR NOT pg_catalog.coalesce(v_has_root, false)
       OR pg_catalog.coalesce(v_has_invalid, true) THEN
        RETURN NULL;
    END IF;

    RETURN v_lineage;
END;
$$;

ALTER FUNCTION private.get_valid_active_department_lineage(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.get_valid_active_department_lineage(UUID, UUID) FROM PUBLIC, anon, authenticated, service_role;
```

### 3.2 `public.get_user_effective_permissions()` — **`v3.0`** (Foundation `F-02` — Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Signature:** `public.get_user_effective_permissions(UUID, UUID) RETURNS TEXT[]` | `plpgsql` | `STABLE` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`

```sql
-- CANONICAL ARCHITECTURE REV 1.2 — RESOLVER v3.0 (Foundation F-02, V7-REVIEW-09 & REV8-03 Fixed) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.get_user_effective_permissions(
    p_organization_id UUID,
    p_user_id         UUID
)
RETURNS TEXT[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_is_super_admin     BOOLEAN := false;
    v_is_owner           BOOLEAN := false;
    v_is_org_admin_owner BOOLEAN := false;
    v_dept_id            UUID := NULL;
    v_dept_lineage       UUID[] := ARRAY[]::UUID[];
    v_effective_keys     TEXT[] := ARRAY[]::TEXT[];
BEGIN
    IF p_organization_id IS NULL OR p_user_id IS NULL THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.organizations o
        WHERE o.id = p_organization_id
          AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp())
    ) THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    SELECT p.is_super_admin INTO v_is_super_admin
    FROM public.profiles p
    WHERE p.id = p_user_id AND p.is_active = true;
    IF NOT FOUND THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    IF v_is_super_admin THEN
        SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT ma.full_key ORDER BY ma.full_key), ARRAY[]::TEXT[])
        INTO v_effective_keys
        FROM public.support_access_sessions sas
        CROSS JOIN LATERAL pg_catalog.unnest(sas.allowed_action_ids) AS aid(module_action_id)
        JOIN public.module_actions ma ON ma.id = aid.module_action_id
        JOIN public.modules m ON m.id = ma.module_id AND m.is_active = true
        JOIN public.organization_modules om
            ON om.organization_id = p_organization_id AND om.module_id = ma.module_id AND om.is_active = true
        JOIN public.organization_permissions op
            ON op.organization_id = p_organization_id AND op.module_action_id = ma.id AND op.is_active = true
        WHERE sas.organization_id = p_organization_id
          AND sas.super_admin_user_id = p_user_id
          AND sas.revoked_at IS NULL
          AND sas.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < sas.valid_until
          AND sas.valid_until <= sas.valid_from + INTERVAL '4 hours'
          AND sas.approved_by <> sas.super_admin_user_id
          AND ma.full_key = m.code || '.' || ma.action;
        RETURN v_effective_keys;
    END IF;

    SELECT om.department_id, om.is_owner INTO v_dept_id, v_is_owner
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id
      AND om.user_id = p_user_id
      AND om.is_active = true;
    IF NOT FOUND THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    -- ADR-004 & ADR-012 (REV8-03): Identify active tenant ORG_ADMIN or organization owner
    v_is_org_admin_owner := pg_catalog.coalesce(v_is_owner, false) OR EXISTS (
        SELECT 1
        FROM public.user_roles ur
        JOIN public.roles r
            ON r.id = ur.role_id
           AND r.organization_id = p_organization_id
           AND r.role_type = 'CUSTOM'
           AND r.is_active = true
        WHERE ur.organization_id = p_organization_id
          AND ur.user_id = p_user_id
          AND public.normalize_organization_role_code(r.code) IN ('ORGADMIN', 'ORGANIZATIONADMIN')
    );

    -- Active ancestor lineage validation (V7-REVIEW-09 & REV8-03: fail closed for non-admins)
    v_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_dept_id);
    IF (v_dept_id IS NULL OR v_dept_lineage IS NULL) AND NOT v_is_org_admin_owner THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    WITH org_ceiling AS (
        SELECT ma.id AS module_action_id, ma.module_id, ma.action, ma.full_key,
               m.code AS module_code, m.category AS module_category
        FROM public.organization_modules om
        JOIN public.organization_permissions op
            ON op.organization_id = om.organization_id AND op.module_id = om.module_id AND op.is_active = true
        JOIN public.module_actions ma ON ma.id = op.module_action_id
        JOIN public.modules m ON m.id = ma.module_id AND m.is_active = true
        WHERE om.organization_id = p_organization_id
          AND om.is_active = true
    ),
    dept_ceiling AS (
        -- ADR-004 (department_id IS NULL) & ADR-012 (inactive dept recovery):
        -- Operational actions A_ops = empty; ONLY Administration modules (A_admin) for ORG_ADMIN / is_owner
        SELECT oc.module_action_id
        FROM org_ceiling oc
        WHERE (v_dept_id IS NULL OR v_dept_lineage IS NULL)
          AND v_is_org_admin_owner
          AND oc.module_category = 'Administration'
        UNION
        SELECT oc.module_action_id
        FROM org_ceiling oc
        JOIN public.department_modules dm
            ON dm.organization_id = p_organization_id
           AND dm.module_id = oc.module_id
           AND dm.department_id = ANY(v_dept_lineage)
        WHERE v_dept_id IS NOT NULL
          AND v_dept_lineage IS NOT NULL
    ),
    role_grants AS (
        SELECT DISTINCT rp.module_action_id
        FROM public.user_roles ur
        JOIN public.roles r ON r.id = ur.role_id AND r.organization_id = p_organization_id AND r.is_active = true
        JOIN public.role_permissions rp ON rp.organization_id = p_organization_id AND rp.role_id = ur.role_id
        WHERE ur.organization_id = p_organization_id AND ur.user_id = p_user_id
    ),
    direct_grants AS (
        SELECT DISTINCT up.module_action_id
        FROM public.user_permissions up
        WHERE up.organization_id = p_organization_id AND up.user_id = p_user_id AND up.effect = 'GRANT'
    ),
    candidate_actions AS (
        SELECT module_action_id FROM role_grants
        UNION
        SELECT module_action_id FROM direct_grants
    ),
    user_denies_raw AS (
        SELECT up.module_action_id, ma.module_id, ma.action, ma.full_key
        FROM public.user_permissions up
        JOIN public.module_actions ma ON ma.id = up.module_action_id
        WHERE up.organization_id = p_organization_id AND up.user_id = p_user_id AND up.effect = 'DENY'
    ),
    view_denied_modules AS (
        SELECT DISTINCT module_id FROM user_denies_raw WHERE action = 'View'
    ),
    denied_action_keys AS (
        SELECT full_key FROM user_denies_raw
        UNION
        SELECT CASE
            WHEN full_key LIKE 'Organization.%' THEN 'Tenant.' || pg_catalog.substr(full_key, 14)
            WHEN full_key LIKE 'Tenant.%' THEN 'Organization.' || pg_catalog.substr(full_key, 8)
            WHEN full_key LIKE 'OrganizationModule.%' THEN 'TenantModule.' || pg_catalog.substr(full_key, 20)
            WHEN full_key LIKE 'TenantModule.%' THEN 'OrganizationModule.' || pg_catalog.substr(full_key, 14)
            ELSE full_key
        END
        FROM user_denies_raw
    ),
    authorized_actions AS (
        SELECT oc.module_action_id, oc.module_id, oc.action, oc.full_key, oc.module_code
        FROM candidate_actions ca
        JOIN dept_ceiling dc ON dc.module_action_id = ca.module_action_id
        JOIN org_ceiling oc ON oc.module_action_id = ca.module_action_id
        WHERE oc.full_key = oc.module_code || '.' || oc.action
          AND NOT EXISTS (SELECT 1 FROM denied_action_keys dak WHERE dak.full_key = oc.full_key)
          AND NOT EXISTS (SELECT 1 FROM view_denied_modules vdm WHERE vdm.module_id = oc.module_id)
    ),
    expanded_actions AS (
        SELECT full_key FROM authorized_actions
        UNION
        SELECT view_ma.full_key
        FROM authorized_actions aa
        JOIN public.module_actions view_ma
            ON view_ma.module_id = aa.module_id AND view_ma.action = 'View' AND view_ma.full_key = aa.module_code || '.View'
        JOIN dept_ceiling dc ON dc.module_action_id = view_ma.id
        JOIN org_ceiling oc ON oc.module_action_id = view_ma.id
        WHERE aa.action IN ('Add', 'Edit', 'Delete', 'Approval.Create', 'Approve')
          AND NOT EXISTS (SELECT 1 FROM denied_action_keys dak WHERE dak.full_key = view_ma.full_key)
          AND NOT EXISTS (SELECT 1 FROM view_denied_modules vdm WHERE vdm.module_id = aa.module_id)
    )
    SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT full_key ORDER BY full_key), ARRAY[]::TEXT[])
    INTO v_effective_keys
    FROM expanded_actions;

    RETURN v_effective_keys;
END;
$$;

ALTER FUNCTION public.get_user_effective_permissions(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_user_effective_permissions(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_effective_permissions(UUID, UUID) TO service_role;
```

### 3.3 `public.get_user_effective_permissions()` — **`v3.1`** (Phase 3 — Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Stage:** Unit 3 (Phase 3) | **Adds:** `public.department_permissions` (`ALLOW`/`RESTRICT` over validated active `v_dept_lineage`) reconciled with `ADR-004` & `ADR-012` (`REV8-03`).

```sql
-- CANONICAL ARCHITECTURE REV 1.2 — RESOLVER v3.1 (Phase 3, V7-REVIEW-09 & REV8-03 Fixed) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.get_user_effective_permissions(
    p_organization_id UUID,
    p_user_id         UUID
)
RETURNS TEXT[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_is_super_admin     BOOLEAN := false;
    v_is_owner           BOOLEAN := false;
    v_is_org_admin_owner BOOLEAN := false;
    v_dept_id            UUID := NULL;
    v_dept_lineage       UUID[] := ARRAY[]::UUID[];
    v_effective_keys     TEXT[] := ARRAY[]::TEXT[];
BEGIN
    IF p_organization_id IS NULL OR p_user_id IS NULL THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.organizations o
        WHERE o.id = p_organization_id
          AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp())
    ) THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    SELECT p.is_super_admin INTO v_is_super_admin
    FROM public.profiles p
    WHERE p.id = p_user_id AND p.is_active = true;
    IF NOT FOUND THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    IF v_is_super_admin THEN
        SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT ma.full_key ORDER BY ma.full_key), ARRAY[]::TEXT[])
        INTO v_effective_keys
        FROM public.support_access_sessions sas
        CROSS JOIN LATERAL pg_catalog.unnest(sas.allowed_action_ids) AS aid(module_action_id)
        JOIN public.module_actions ma ON ma.id = aid.module_action_id
        JOIN public.modules m ON m.id = ma.module_id AND m.is_active = true
        JOIN public.organization_modules om
            ON om.organization_id = p_organization_id AND om.module_id = ma.module_id AND om.is_active = true
        JOIN public.organization_permissions op
            ON op.organization_id = p_organization_id AND op.module_action_id = ma.id AND op.is_active = true
        WHERE sas.organization_id = p_organization_id
          AND sas.super_admin_user_id = p_user_id
          AND sas.revoked_at IS NULL
          AND sas.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < sas.valid_until
          AND sas.valid_until <= sas.valid_from + INTERVAL '4 hours'
          AND sas.approved_by <> sas.super_admin_user_id
          AND ma.full_key = m.code || '.' || ma.action;
        RETURN v_effective_keys;
    END IF;

    SELECT om.department_id, om.is_owner INTO v_dept_id, v_is_owner
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id
      AND om.user_id = p_user_id
      AND om.is_active = true;
    IF NOT FOUND THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    -- ADR-004 & ADR-012 (REV8-03): Identify active tenant ORG_ADMIN or organization owner
    v_is_org_admin_owner := pg_catalog.coalesce(v_is_owner, false) OR EXISTS (
        SELECT 1
        FROM public.user_roles ur
        JOIN public.roles r
            ON r.id = ur.role_id
           AND r.organization_id = p_organization_id
           AND r.role_type = 'CUSTOM'
           AND r.is_active = true
        WHERE ur.organization_id = p_organization_id
          AND ur.user_id = p_user_id
          AND public.normalize_organization_role_code(r.code) IN ('ORGADMIN', 'ORGANIZATIONADMIN')
    );

    v_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_dept_id);
    IF (v_dept_id IS NULL OR v_dept_lineage IS NULL) AND NOT v_is_org_admin_owner THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    WITH org_ceiling AS (
        SELECT ma.id AS module_action_id, ma.module_id, ma.action, ma.full_key,
               m.code AS module_code, m.category AS module_category
        FROM public.organization_modules om
        JOIN public.organization_permissions op
            ON op.organization_id = om.organization_id AND op.module_id = om.module_id AND op.is_active = true
        JOIN public.module_actions ma ON ma.id = op.module_action_id
        JOIN public.modules m ON m.id = ma.module_id AND m.is_active = true
        WHERE om.organization_id = p_organization_id
          AND om.is_active = true
    ),
    dept_ceiling AS (
        -- ADR-004 (department_id IS NULL) & ADR-012 (inactive dept recovery):
        -- Operational actions A_ops = empty; ONLY Administration modules (A_admin) for ORG_ADMIN / is_owner
        SELECT oc.module_action_id
        FROM org_ceiling oc
        WHERE (v_dept_id IS NULL OR v_dept_lineage IS NULL)
          AND v_is_org_admin_owner
          AND oc.module_category = 'Administration'
        UNION
        SELECT oc.module_action_id
        FROM org_ceiling oc
        WHERE v_dept_id IS NOT NULL
          AND v_dept_lineage IS NOT NULL
          AND EXISTS (
              SELECT 1 FROM public.department_permissions dp
              WHERE dp.organization_id = p_organization_id
                AND dp.department_id = ANY(v_dept_lineage)
                AND dp.module_action_id = oc.module_action_id
                AND dp.effect = 'ALLOW'
          )
          AND NOT EXISTS (
              SELECT 1 FROM public.department_permissions dp
              WHERE dp.organization_id = p_organization_id
                AND dp.department_id = ANY(v_dept_lineage)
                AND dp.module_action_id = oc.module_action_id
                AND dp.effect = 'RESTRICT'
          )
    ),
    role_grants AS (
        SELECT DISTINCT rp.module_action_id
        FROM public.user_roles ur
        JOIN public.roles r ON r.id = ur.role_id AND r.organization_id = p_organization_id AND r.is_active = true
        JOIN public.role_permissions rp ON rp.organization_id = p_organization_id AND rp.role_id = ur.role_id
        WHERE ur.organization_id = p_organization_id AND ur.user_id = p_user_id
    ),
    direct_grants AS (
        SELECT DISTINCT up.module_action_id
        FROM public.user_permissions up
        WHERE up.organization_id = p_organization_id AND up.user_id = p_user_id AND up.effect = 'GRANT'
    ),
    candidate_actions AS (
        SELECT module_action_id FROM role_grants
        UNION
        SELECT module_action_id FROM direct_grants
    ),
    user_denies_raw AS (
        SELECT up.module_action_id, ma.module_id, ma.action, ma.full_key
        FROM public.user_permissions up
        JOIN public.module_actions ma ON ma.id = up.module_action_id
        WHERE up.organization_id = p_organization_id AND up.user_id = p_user_id AND up.effect = 'DENY'
    ),
    view_denied_modules AS (
        SELECT DISTINCT module_id FROM user_denies_raw WHERE action = 'View'
    ),
    denied_action_keys AS (
        SELECT full_key FROM user_denies_raw
        UNION
        SELECT CASE
            WHEN full_key LIKE 'Organization.%' THEN 'Tenant.' || pg_catalog.substr(full_key, 14)
            WHEN full_key LIKE 'Tenant.%' THEN 'Organization.' || pg_catalog.substr(full_key, 8)
            WHEN full_key LIKE 'OrganizationModule.%' THEN 'TenantModule.' || pg_catalog.substr(full_key, 20)
            WHEN full_key LIKE 'TenantModule.%' THEN 'OrganizationModule.' || pg_catalog.substr(full_key, 14)
            ELSE full_key
        END
        FROM user_denies_raw
    ),
    authorized_actions AS (
        SELECT oc.module_action_id, oc.module_id, oc.action, oc.full_key, oc.module_code
        FROM candidate_actions ca
        JOIN dept_ceiling dc ON dc.module_action_id = ca.module_action_id
        JOIN org_ceiling oc ON oc.module_action_id = ca.module_action_id
        WHERE oc.full_key = oc.module_code || '.' || oc.action
          AND NOT EXISTS (SELECT 1 FROM denied_action_keys dak WHERE dak.full_key = oc.full_key)
          AND NOT EXISTS (SELECT 1 FROM view_denied_modules vdm WHERE vdm.module_id = oc.module_id)
    ),
    expanded_actions AS (
        SELECT full_key FROM authorized_actions
        UNION
        SELECT view_ma.full_key
        FROM authorized_actions aa
        JOIN public.module_actions view_ma
            ON view_ma.module_id = aa.module_id AND view_ma.action = 'View' AND view_ma.full_key = aa.module_code || '.View'
        JOIN dept_ceiling dc ON dc.module_action_id = view_ma.id
        JOIN org_ceiling oc ON oc.module_action_id = view_ma.id
        WHERE aa.action IN ('Add', 'Edit', 'Delete', 'Approval.Create', 'Approve')
          AND NOT EXISTS (SELECT 1 FROM denied_action_keys dak WHERE dak.full_key = view_ma.full_key)
          AND NOT EXISTS (SELECT 1 FROM view_denied_modules vdm WHERE vdm.module_id = aa.module_id)
    )
    SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT full_key ORDER BY full_key), ARRAY[]::TEXT[])
    INTO v_effective_keys
    FROM expanded_actions;

    RETURN v_effective_keys;
END;
$$;

ALTER FUNCTION public.get_user_effective_permissions(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_user_effective_permissions(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_effective_permissions(UUID, UUID) TO service_role;
```

### 3.4 `public.get_user_effective_permissions()` — **`v3.2`** (Phase 8 — Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Stage:** Unit 5 (Phase 8) | **Adds:** Delegation grants bounded by `private.get_valid_active_department_lineage()` for BOTH user AND every incoming delegator (`V7-REVIEW-09` & `REV8-03` fixed: departmentless delegators cannot grant operational permissions), delegator direct `user_roles` check, `<=720h` window, and delegator `DENY`s.

```sql
-- CANONICAL ARCHITECTURE REV 1.2 — RESOLVER v3.2 (Phase 8, V7-REVIEW-09 & REV8-03 Fixed) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.get_user_effective_permissions(
    p_organization_id UUID,
    p_user_id         UUID
)
RETURNS TEXT[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_is_super_admin     BOOLEAN := false;
    v_is_owner           BOOLEAN := false;
    v_is_org_admin_owner BOOLEAN := false;
    v_dept_id            UUID := NULL;
    v_dept_lineage       UUID[] := ARRAY[]::UUID[];
    v_effective_keys     TEXT[] := ARRAY[]::TEXT[];
BEGIN
    IF p_organization_id IS NULL OR p_user_id IS NULL THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.organizations o
        WHERE o.id = p_organization_id
          AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp())
    ) THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    SELECT p.is_super_admin INTO v_is_super_admin
    FROM public.profiles p
    WHERE p.id = p_user_id AND p.is_active = true;
    IF NOT FOUND THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    IF v_is_super_admin THEN
        SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT ma.full_key ORDER BY ma.full_key), ARRAY[]::TEXT[])
        INTO v_effective_keys
        FROM public.support_access_sessions sas
        CROSS JOIN LATERAL pg_catalog.unnest(sas.allowed_action_ids) AS aid(module_action_id)
        JOIN public.module_actions ma ON ma.id = aid.module_action_id
        JOIN public.modules m ON m.id = ma.module_id AND m.is_active = true
        JOIN public.organization_modules om
            ON om.organization_id = p_organization_id AND om.module_id = ma.module_id AND om.is_active = true
        JOIN public.organization_permissions op
            ON op.organization_id = p_organization_id AND op.module_action_id = ma.id AND op.is_active = true
        WHERE sas.organization_id = p_organization_id
          AND sas.super_admin_user_id = p_user_id
          AND sas.revoked_at IS NULL
          AND sas.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < sas.valid_until
          AND sas.valid_until <= sas.valid_from + INTERVAL '4 hours'
          AND sas.approved_by <> sas.super_admin_user_id
          AND ma.full_key = m.code || '.' || ma.action;
        RETURN v_effective_keys;
    END IF;

    SELECT om.department_id, om.is_owner INTO v_dept_id, v_is_owner
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id
      AND om.user_id = p_user_id
      AND om.is_active = true;
    IF NOT FOUND THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    -- ADR-004 & ADR-012 (REV8-03): Identify active tenant ORG_ADMIN or organization owner
    v_is_org_admin_owner := pg_catalog.coalesce(v_is_owner, false) OR EXISTS (
        SELECT 1
        FROM public.user_roles ur
        JOIN public.roles r
            ON r.id = ur.role_id
           AND r.organization_id = p_organization_id
           AND r.role_type = 'CUSTOM'
           AND r.is_active = true
        WHERE ur.organization_id = p_organization_id
          AND ur.user_id = p_user_id
          AND public.normalize_organization_role_code(r.code) IN ('ORGADMIN', 'ORGANIZATIONADMIN')
    );

    -- User active ancestor lineage validation (V7-REVIEW-09 & REV8-03)
    v_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_dept_id);
    IF (v_dept_id IS NULL OR v_dept_lineage IS NULL) AND NOT v_is_org_admin_owner THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    WITH org_ceiling AS (
        SELECT ma.id AS module_action_id, ma.module_id, ma.action, ma.full_key,
               m.code AS module_code, m.category AS module_category
        FROM public.organization_modules om
        JOIN public.organization_permissions op
            ON op.organization_id = om.organization_id AND op.module_id = om.module_id AND op.is_active = true
        JOIN public.module_actions ma ON ma.id = op.module_action_id
        JOIN public.modules m ON m.id = ma.module_id AND m.is_active = true
        WHERE om.organization_id = p_organization_id
          AND om.is_active = true
    ),
    dept_ceiling AS (
        -- ADR-004 (department_id IS NULL) & ADR-012 (inactive dept recovery):
        -- Operational actions A_ops = empty; ONLY Administration modules (A_admin) for ORG_ADMIN / is_owner
        SELECT oc.module_action_id
        FROM org_ceiling oc
        WHERE (v_dept_id IS NULL OR v_dept_lineage IS NULL)
          AND v_is_org_admin_owner
          AND oc.module_category = 'Administration'
        UNION
        SELECT oc.module_action_id
        FROM org_ceiling oc
        WHERE v_dept_id IS NOT NULL
          AND v_dept_lineage IS NOT NULL
          AND EXISTS (
              SELECT 1 FROM public.department_permissions dp
              WHERE dp.organization_id = p_organization_id
                AND dp.department_id = ANY(v_dept_lineage)
                AND dp.module_action_id = oc.module_action_id
                AND dp.effect = 'ALLOW'
          )
          AND NOT EXISTS (
              SELECT 1 FROM public.department_permissions dp
              WHERE dp.organization_id = p_organization_id
                AND dp.department_id = ANY(v_dept_lineage)
                AND dp.module_action_id = oc.module_action_id
                AND dp.effect = 'RESTRICT'
          )
    ),
    role_grants AS (
        SELECT DISTINCT rp.module_action_id
        FROM public.user_roles ur
        JOIN public.roles r ON r.id = ur.role_id AND r.organization_id = p_organization_id AND r.is_active = true
        JOIN public.role_permissions rp ON rp.organization_id = p_organization_id AND rp.role_id = ur.role_id
        WHERE ur.organization_id = p_organization_id AND ur.user_id = p_user_id
    ),
    direct_grants AS (
        SELECT DISTINCT up.module_action_id
        FROM public.user_permissions up
        WHERE up.organization_id = p_organization_id AND up.user_id = p_user_id AND up.effect = 'GRANT'
    ),
    active_delegations AS (
        SELECT
            rd.delegator_user_id,
            rd.role_id,
            dom.department_id AS delegator_dept_id,
            dlin.lin AS delegator_dept_lineage
        FROM public.role_delegations rd
        JOIN public.organization_members dom
            ON dom.organization_id = p_organization_id
           AND dom.user_id = rd.delegator_user_id
           AND dom.is_active = true
           AND dom.role_id = rd.role_id
        JOIN public.profiles dp
            ON dp.id = rd.delegator_user_id
           AND dp.is_active = true
           AND dp.is_super_admin = false
        JOIN public.user_roles dur
            ON dur.organization_id = p_organization_id
           AND dur.user_id = rd.delegator_user_id
           AND dur.role_id = rd.role_id
        JOIN public.roles dr
            ON dr.id = rd.role_id
           AND dr.organization_id = p_organization_id
           AND dr.role_type = 'CUSTOM'
           AND dr.is_active = true
        CROSS JOIN LATERAL (
            SELECT private.get_valid_active_department_lineage(p_organization_id, dom.department_id) AS lin
        ) dlin
        WHERE rd.organization_id = p_organization_id
          AND rd.delegate_user_id = p_user_id
          AND rd.revoked_at IS NULL
          AND rd.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < rd.valid_until
          AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours'
          AND dlin.lin IS NOT NULL
    ),
    delegator_denies_raw AS (
        SELECT up.user_id AS delegator_user_id, up.module_action_id, ma.module_id, ma.action, ma.full_key
        FROM public.user_permissions up
        JOIN public.module_actions ma ON ma.id = up.module_action_id
        WHERE up.organization_id = p_organization_id
          AND up.effect = 'DENY'
          AND up.user_id IN (SELECT DISTINCT delegator_user_id FROM active_delegations)
    ),
    delegator_view_denied_modules AS (
        SELECT DISTINCT delegator_user_id, module_id FROM delegator_denies_raw WHERE action = 'View'
    ),
    delegator_denied_action_keys AS (
        SELECT delegator_user_id, full_key FROM delegator_denies_raw
        UNION
        SELECT delegator_user_id,
               CASE
                   WHEN full_key LIKE 'Organization.%' THEN 'Tenant.' || pg_catalog.substr(full_key, 14)
                   WHEN full_key LIKE 'Tenant.%' THEN 'Organization.' || pg_catalog.substr(full_key, 8)
                   WHEN full_key LIKE 'OrganizationModule.%' THEN 'TenantModule.' || pg_catalog.substr(full_key, 20)
                   WHEN full_key LIKE 'TenantModule.%' THEN 'OrganizationModule.' || pg_catalog.substr(full_key, 14)
                   ELSE full_key
               END
        FROM delegator_denies_raw
    ),
    delegated_grants AS (
        SELECT DISTINCT rp.module_action_id
        FROM active_delegations ad
        JOIN public.role_permissions rp ON rp.organization_id = p_organization_id AND rp.role_id = ad.role_id
        JOIN public.module_actions ma ON ma.id = rp.module_action_id
        -- REV8-03 (ADR-004): Departmentless delegator cannot grant operational permissions (A_ops = empty)
        WHERE ad.delegator_dept_id IS NOT NULL
          AND EXISTS (
              SELECT 1 FROM public.department_permissions dp
              WHERE dp.organization_id = p_organization_id
                AND dp.department_id = ANY(ad.delegator_dept_lineage)
                AND dp.module_action_id = rp.module_action_id
                AND dp.effect = 'ALLOW'
          )
          AND NOT EXISTS (
              SELECT 1 FROM public.department_permissions dp
              WHERE dp.organization_id = p_organization_id
                AND dp.department_id = ANY(ad.delegator_dept_lineage)
                AND dp.module_action_id = rp.module_action_id
                AND dp.effect = 'RESTRICT'
          )
          AND NOT EXISTS (
            SELECT 1 FROM delegator_denied_action_keys ddak
            WHERE ddak.delegator_user_id = ad.delegator_user_id AND ddak.full_key = ma.full_key
        )
        AND NOT EXISTS (
            SELECT 1 FROM delegator_view_denied_modules dvdm
            WHERE dvdm.delegator_user_id = ad.delegator_user_id AND dvdm.module_id = ma.module_id
        )
    ),
    candidate_actions AS (
        SELECT module_action_id FROM role_grants
        UNION
        SELECT module_action_id FROM direct_grants
        UNION
        SELECT module_action_id FROM delegated_grants
    ),
    user_denies_raw AS (
        SELECT up.module_action_id, ma.module_id, ma.action, ma.full_key
        FROM public.user_permissions up
        JOIN public.module_actions ma ON ma.id = up.module_action_id
        WHERE up.organization_id = p_organization_id AND up.user_id = p_user_id AND up.effect = 'DENY'
    ),
    view_denied_modules AS (
        SELECT DISTINCT module_id FROM user_denies_raw WHERE action = 'View'
    ),
    denied_action_keys AS (
        SELECT full_key FROM user_denies_raw
        UNION
        SELECT CASE
            WHEN full_key LIKE 'Organization.%' THEN 'Tenant.' || pg_catalog.substr(full_key, 14)
            WHEN full_key LIKE 'Tenant.%' THEN 'Organization.' || pg_catalog.substr(full_key, 8)
            WHEN full_key LIKE 'OrganizationModule.%' THEN 'TenantModule.' || pg_catalog.substr(full_key, 20)
            WHEN full_key LIKE 'TenantModule.%' THEN 'OrganizationModule.' || pg_catalog.substr(full_key, 14)
            ELSE full_key
        END
        FROM user_denies_raw
    ),
    authorized_actions AS (
        SELECT oc.module_action_id, oc.module_id, oc.action, oc.full_key, oc.module_code
        FROM candidate_actions ca
        JOIN dept_ceiling dc ON dc.module_action_id = ca.module_action_id
        JOIN org_ceiling oc ON oc.module_action_id = ca.module_action_id
        WHERE oc.full_key = oc.module_code || '.' || oc.action
          AND NOT EXISTS (SELECT 1 FROM denied_action_keys dak WHERE dak.full_key = oc.full_key)
          AND NOT EXISTS (SELECT 1 FROM view_denied_modules vdm WHERE vdm.module_id = oc.module_id)
    ),
    expanded_actions AS (
        SELECT full_key FROM authorized_actions
        UNION
        SELECT view_ma.full_key
        FROM authorized_actions aa
        JOIN public.module_actions view_ma
            ON view_ma.module_id = aa.module_id AND view_ma.action = 'View' AND view_ma.full_key = aa.module_code || '.View'
        JOIN dept_ceiling dc ON dc.module_action_id = view_ma.id
        JOIN org_ceiling oc ON oc.module_action_id = view_ma.id
        WHERE aa.action IN ('Add', 'Edit', 'Delete', 'Approval.Create', 'Approve')
          AND NOT EXISTS (SELECT 1 FROM denied_action_keys dak WHERE dak.full_key = view_ma.full_key)
          AND NOT EXISTS (SELECT 1 FROM view_denied_modules vdm WHERE vdm.module_id = aa.module_id)
    )
    SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT full_key ORDER BY full_key), ARRAY[]::TEXT[])
    INTO v_effective_keys
    FROM expanded_actions;

    RETURN v_effective_keys;
END;
$$;

ALTER FUNCTION public.get_user_effective_permissions(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_user_effective_permissions(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_effective_permissions(UUID, UUID) TO service_role;
```

---

## 4. ROLE ASSIGNMENT, OWNER AUTHORIZATION, ONBOARDING & CLAIM PROVENANCE (`V7-REVIEW-08`, `REV8-01` & `REV8-02` REMEDIATED)

**Key Invariants (`SPECIFIED-UNEXECUTED`):**
1. **Self-Assignment Prohibition:** Non-SuperAdmins cannot assign roles to themselves (`42501` at RPC boundary, `CHECK (actor_user_id <> target_user_id)` on `private.rpc_role_promotion_claims`, and trigger check).
2. **`service_role` Is Not Business Authorization (`V7-REVIEW-08` & `REV8-01`):** Direct `service_role` DML cannot create an `is_owner = true` membership (even with `role_id = NULL` or a standard role like `EMPLOYEE`), cannot flip `is_owner` on `UPDATE`, cannot reassign `user_id` on `organization_members` or `user_roles` (`42501`), cannot set `role_id = NULL` or a non-`ORG_ADMIN` role on an existing `is_owner = true` membership on `UPDATE` (`42501`), cannot assign `ORG_ADMIN` without a transaction-bound claim, and cannot move `organization_members` or `user_roles` across organizations.
3. **Owner Demotion Prohibition (`REV8-02`):** Standard role assignment (`rpc_assign_user_role()` v1/v2) and `enforce_organization_role_assignment()` unconditionally reject demoting or reassigning an `is_owner = true` member to `NULL` or any non-`ORG_ADMIN` role (`42501`).
4. **Atomic `organization_members -> user_roles` Write Order:** All role-assignment and onboarding functions write `organization_members` FIRST (`om_consumed: false -> true`) and `user_roles` SECOND (`ur_consumed: false -> true` only when `om_consumed = true`), then delete the claim and verify `om.role_id = ur.role_id`.
5. **Platform SuperAdmin Unconditional Exclusion:** `SUPERADMIN` / `PLATFORMSUPERADMIN` codes and `profiles.is_super_admin = true` targets are unconditionally blocked on tenant tables (`42501`), even if any claim exists.

### 4.1 Claim Tables, Hardened `public.enforce_organization_role_assignment()` & Standalone Trigger DDL — Phase 1 (Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Claim Tables:** `private.rpc_onboarding_owner_claims`, `private.rpc_role_promotion_claims` (`UNLOGGED`, `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role;`).
- **Trigger Function:** `public.enforce_organization_role_assignment() RETURNS TRIGGER` | `plpgsql` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role;`
- **Triggers (`REV8-01`, `REV8-06`):** `trg_phase31b_user_role_assignment` (`BEFORE INSERT OR UPDATE OF organization_id, user_id, role_id ON public.user_roles`) and `trg_phase31b_organization_member_role_assignment` (`BEFORE INSERT OR UPDATE OF organization_id, user_id, role_id, is_owner ON public.organization_members`).

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Phase 1 — V7-REVIEW-08, REV8-01, REV8-02 & REV8-06 Hardened) — STATICALLY REVIEWED — NOT EXECUTED
CREATE UNLOGGED TABLE IF NOT EXISTS private.rpc_onboarding_owner_claims (
    txid            xid8 NOT NULL,
    organization_id UUID NOT NULL,
    owner_user_id   UUID NOT NULL,
    target_role_id  UUID NOT NULL,
    invitation_id   UUID NOT NULL,
    rpc_name        TEXT NOT NULL CHECK (rpc_name = 'provision_organization_from_onboarding_invitation'),
    om_consumed     BOOLEAN NOT NULL DEFAULT false,
    ur_consumed     BOOLEAN NOT NULL DEFAULT false,
    claimed_at      TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (txid, organization_id, owner_user_id, target_role_id)
);

REVOKE ALL ON TABLE private.rpc_onboarding_owner_claims FROM PUBLIC, anon, authenticated, service_role;

CREATE UNLOGGED TABLE IF NOT EXISTS private.rpc_role_promotion_claims (
    txid            xid8 NOT NULL,
    organization_id UUID NOT NULL,
    actor_user_id   UUID NOT NULL,
    target_user_id  UUID NOT NULL,
    target_role_id  UUID NOT NULL,
    rpc_name        TEXT NOT NULL CHECK (rpc_name IN ('rpc_assign_organization_admin', 'rpc_assign_user_role')),
    om_consumed     BOOLEAN NOT NULL DEFAULT false,
    ur_consumed     BOOLEAN NOT NULL DEFAULT false,
    claimed_at      TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (txid, organization_id, target_user_id, target_role_id),
    CONSTRAINT chk_promo_claim_no_self CHECK (actor_user_id <> target_user_id)
);

REVOKE ALL ON TABLE private.rpc_role_promotion_claims FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enforce_organization_role_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_txid              xid8 := pg_catalog.pg_current_xact_id();
    v_role              public.roles%ROWTYPE;
    v_code              TEXT;
    v_claim_consumed    BOOLEAN := false;
    -- =========================================================================
    -- PO-DEC-05 SINGLE-PATH PROVENANCE BINDING (UNRESOLVED — NEVER ENABLE BOTH)
    -- Option A (Fail-Closed Default Until PO Decides): 'rpc_assign_organization_admin'
    -- Option B (ONLY if PO selects Option B):          'rpc_assign_user_role'
    -- =========================================================================
    v_allowed_promo_rpc CONSTANT TEXT := 'rpc_assign_organization_admin';
BEGIN
    -- 1. Unconditional cross-organization & user_id attribution immutability (even for service_role — V7-REVIEW-08 & REV8-01)
    IF TG_OP = 'UPDATE' AND NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
        RAISE EXCEPTION 'organization_id is immutable on %; cross-organization reassignment is prohibited', TG_TABLE_NAME
            USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
        RAISE EXCEPTION 'user_id is immutable on %; membership or role reassignment to another user is prohibited', TG_TABLE_NAME
            USING ERRCODE = '42501';
    END IF;

    -- 2. Strict owner-flag & owner-role protection on organization_members (blocks unclaimed service_role escalation — V7-REVIEW-08 & REV8-01)
    IF TG_TABLE_NAME = 'organization_members' THEN
        -- Block ANY direct UPDATE changing is_owner (no unclaimed service_role owner promotion)
        IF TG_OP = 'UPDATE' AND NEW.is_owner IS DISTINCT FROM OLD.is_owner THEN
            RAISE EXCEPTION 'Direct mutation of organization owner status is prohibited'
                USING ERRCODE = '42501';
        END IF;

        -- Block NULL role_id on BOTH INSERT and UPDATE whenever is_owner = true (REV8-01)
        IF NEW.is_owner = true AND NEW.role_id IS NULL THEN
            RAISE EXCEPTION 'Organization owner membership requires an active tenant ORG_ADMIN role (role_id cannot be NULL)'
                USING ERRCODE = '42501';
        END IF;

        -- Block INSERT with is_owner = true unless paired with a valid tenant ORG_ADMIN role + onboarding claim
        IF TG_OP = 'INSERT' AND NEW.is_owner = true THEN
            -- Verify a matching unconsumed onboarding claim exists for this exact (txid, org, user, role)
            IF NOT EXISTS (
                SELECT 1 FROM private.rpc_onboarding_owner_claims oc
                WHERE oc.txid = v_txid
                  AND oc.organization_id = NEW.organization_id
                  AND oc.owner_user_id = NEW.user_id
                  AND oc.target_role_id = NEW.role_id
                  AND oc.rpc_name = 'provision_organization_from_onboarding_invitation'
                  AND oc.om_consumed = false
                  AND oc.ur_consumed = false
            ) THEN
                RAISE EXCEPTION 'Only trusted onboarding provisioning with a valid transaction claim may create an organization owner membership'
                    USING ERRCODE = '42501';
            END IF;
        END IF;

        -- Non-owner membership with NULL role_id allowed (e.g., pending assignment)
        IF NEW.role_id IS NULL THEN
            RETURN NEW;
        END IF;
    END IF;

    -- 3. Resolve target role
    SELECT r.* INTO v_role
    FROM public.roles r
    WHERE r.id = NEW.role_id
    FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Assigned role does not exist' USING ERRCODE = '23503';
    END IF;

    v_code := public.normalize_organization_role_code(v_role.code);

    -- 4. Platform SuperAdmin codes unconditionally blocked on tenant tables (even with any claim)
    IF v_code IN ('SUPERADMIN', 'PLATFORMSUPERADMIN') THEN
        RAISE EXCEPTION 'Platform SuperAdmin roles cannot be assigned on organization tables'
            USING ERRCODE = '42501';
    END IF;

    -- 5. Tenant-scoped ORG_ADMIN family: permitted ONLY via transaction-bound claim (Path A or Path B)
    IF v_code IN ('ORGADMIN', 'ORGANIZATIONADMIN', 'TENANTADMIN', 'ADMIN') THEN
        IF v_role.role_type = 'CUSTOM'
           AND v_role.organization_id = NEW.organization_id
           AND v_role.is_active = true
           AND EXISTS (
               SELECT 1 FROM public.profiles p
               WHERE p.id = NEW.user_id AND p.is_active = true AND p.is_super_admin = false
           ) THEN

            -- Path A: Initial Owner Onboarding ONLY (TG_OP = 'INSERT' + rpc_onboarding_owner_claims)
            IF TG_OP = 'INSERT' AND v_code IN ('ORGADMIN', 'ORGANIZATIONADMIN') THEN
                IF TG_TABLE_NAME = 'organization_members' AND NEW.is_owner = true THEN
                    UPDATE private.rpc_onboarding_owner_claims oc
                    SET om_consumed = true
                    WHERE oc.txid = v_txid
                      AND oc.organization_id = NEW.organization_id
                      AND oc.owner_user_id = NEW.user_id
                      AND oc.target_role_id = NEW.role_id
                      AND oc.rpc_name = 'provision_organization_from_onboarding_invitation'
                      AND oc.om_consumed = false
                      AND oc.ur_consumed = false;
                    v_claim_consumed := FOUND;
                ELSIF TG_TABLE_NAME = 'user_roles' THEN
                    IF EXISTS (
                        SELECT 1 FROM public.organization_members om
                        WHERE om.organization_id = NEW.organization_id
                          AND om.user_id = NEW.user_id
                          AND om.role_id = NEW.role_id
                          AND om.is_owner = true
                          AND om.is_active = true
                    ) THEN
                        UPDATE private.rpc_onboarding_owner_claims oc
                        SET ur_consumed = true
                        WHERE oc.txid = v_txid
                          AND oc.organization_id = NEW.organization_id
                          AND oc.owner_user_id = NEW.user_id
                          AND oc.target_role_id = NEW.role_id
                          AND oc.rpc_name = 'provision_organization_from_onboarding_invitation'
                          AND oc.om_consumed = true
                          AND oc.ur_consumed = false;
                        v_claim_consumed := FOUND;
                    END IF;
                END IF;

                IF v_claim_consumed THEN
                    RETURN NEW;
                END IF;
            END IF;

            -- Path B: Kernel-verified, single-path RPC promotion claim (one-time consumed)
            IF TG_TABLE_NAME = 'organization_members' THEN
                UPDATE private.rpc_role_promotion_claims c
                SET om_consumed = true
                WHERE c.txid = v_txid
                  AND c.organization_id = NEW.organization_id
                  AND c.target_user_id = NEW.user_id
                  AND c.target_role_id = NEW.role_id
                  AND c.rpc_name = v_allowed_promo_rpc
                  AND c.actor_user_id <> NEW.user_id
                  AND c.om_consumed = false
                  AND c.ur_consumed = false;
                v_claim_consumed := FOUND;
            ELSIF TG_TABLE_NAME = 'user_roles' THEN
                IF EXISTS (
                    SELECT 1 FROM public.organization_members om
                    WHERE om.organization_id = NEW.organization_id
                      AND om.user_id = NEW.user_id
                      AND om.role_id = NEW.role_id
                      AND om.is_active = true
                ) THEN
                    UPDATE private.rpc_role_promotion_claims c
                    SET ur_consumed = true
                    WHERE c.txid = v_txid
                      AND c.organization_id = NEW.organization_id
                      AND c.target_user_id = NEW.user_id
                      AND c.target_role_id = NEW.role_id
                      AND c.rpc_name = v_allowed_promo_rpc
                      AND c.actor_user_id <> NEW.user_id
                      AND c.om_consumed = true
                      AND c.ur_consumed = false;
                    v_claim_consumed := FOUND;
                END IF;
            END IF;

            IF v_claim_consumed THEN
                RETURN NEW;
            END IF;
        END IF;

        RAISE EXCEPTION 'Protected role codes cannot be assigned through organization role management'
            USING ERRCODE = '42501';
    END IF;

    -- 6. Block creating OR updating is_owner = true with a non-ORG_ADMIN role (e.g. EMPLOYEE — REV8-01 & REV8-02)
    IF TG_TABLE_NAME = 'organization_members' AND NEW.is_owner = true THEN
        RAISE EXCEPTION 'Organization owner membership must retain the tenant ORG_ADMIN role'
            USING ERRCODE = '42501';
    END IF;

    -- 7. Standard custom role checks
    IF v_role.role_type <> 'CUSTOM'
       OR v_role.organization_id IS DISTINCT FROM NEW.organization_id
       OR NOT v_role.is_active THEN
        RAISE EXCEPTION 'Role must be active, custom, and scoped to the assignment organization'
            USING ERRCODE = '23514';
    END IF;

    IF TG_TABLE_NAME = 'user_roles'
       AND NOT EXISTS (
           SELECT 1 FROM public.organization_members om
           WHERE om.organization_id = NEW.organization_id
             AND om.user_id = NEW.user_id
             AND om.is_active = true
       ) THEN
        RAISE EXCEPTION 'User role assignment requires active membership in the same organization'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_organization_role_assignment() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_organization_role_assignment() FROM PUBLIC, anon, authenticated, service_role;

-- Standalone normative trigger attachment DDL (REV8-01 & REV8-06)
DROP TRIGGER IF EXISTS trg_phase31b_user_role_assignment ON public.user_roles;
CREATE TRIGGER trg_phase31b_user_role_assignment
    BEFORE INSERT OR UPDATE OF organization_id, user_id, role_id
    ON public.user_roles
    FOR EACH ROW EXECUTE FUNCTION public.enforce_organization_role_assignment();

DROP TRIGGER IF EXISTS trg_phase31b_organization_member_role_assignment ON public.organization_members;
CREATE TRIGGER trg_phase31b_organization_member_role_assignment
    BEFORE INSERT OR UPDATE OF organization_id, user_id, role_id, is_owner
    ON public.organization_members
    FOR EACH ROW EXECUTE FUNCTION public.enforce_organization_role_assignment();
```

### 4.2 `public.provision_organization_from_onboarding_invitation()` — Unit 2 Hardened Standalone (`V7-REVIEW-08` & `REV8-03` Fixed — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Signature:** `public.provision_organization_from_onboarding_invitation(TEXT, UUID, JSONB, TEXT DEFAULT 'General', TEXT DEFAULT 'GEN') RETURNS TABLE (organization_id UUID, department_id UUID, user_id UUID)`
- **Attributes:** `plpgsql` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`
- **Fixes Included:** Restores `organization_permissions` initialization omitted in Migration `20261122100006`; enforces `auth.role()` client guard; enforces `is_super_admin = false` on invited owner; inserts and consumes `private.rpc_onboarding_owner_claims` atomically; deletes claim after Write 2.
- **`ADR-012` Recovery Guarantee (`REV8-03`):** Although onboarding assigns the initial owner (`is_owner = true`, `ORG_ADMIN`) to the newly created root department (`v_dept_id`), deactivating that root department later does **not** lock out administrative recovery: Resolvers `v3.0`–`v3.2` (`§3.2`–`§3.4`) and administrative write RPCs (`§5.3`–`§5.7`) preserve explicitly granted `Administration` actions ($A_{\text{admin}}$) for active `ORG_ADMIN`/`is_owner` actors while enforcing $A_{\text{ops}} = \emptyset$.

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Unit 2 — V7-REVIEW-08 & REV8-03 Complete Standalone Onboarding Provisioner) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.provision_organization_from_onboarding_invitation(
    p_token_hash      TEXT,
    p_user_id         UUID,
    p_organization    JSONB,
    p_department_name TEXT DEFAULT 'General',
    p_department_code TEXT DEFAULT 'GEN'
)
RETURNS TABLE (
    organization_id UUID,
    department_id   UUID,
    user_id         UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
#variable_conflict use_column
DECLARE
    v_txid           xid8 := pg_catalog.pg_current_xact_id();
    v_inv            public.organization_onboarding_invitations%ROWTYPE;
    v_email          TEXT;
    v_code           TEXT;
    v_org_id         UUID;
    v_dept_id        UUID;
    v_mod_id         UUID;
    v_custom_role_id UUID;
BEGIN
    IF pg_catalog.coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of onboarding provisioner is prohibited' USING ERRCODE = '42501';
    END IF;

    IF pg_catalog.nullif(pg_catalog.btrim(p_token_hash), '') IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Valid 64-char hex invitation token hash is required' USING ERRCODE = '22023';
    END IF;

    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'Authenticated user id is required' USING ERRCODE = '22023';
    END IF;

    -- Concurrency-safe atomic invitation lock
    SELECT * INTO v_inv
    FROM public.organization_onboarding_invitations i
    WHERE i.token_hash = pg_catalog.btrim(p_token_hash)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid onboarding invitation' USING ERRCODE = '42501';
    END IF;

    IF v_inv.redeemed_at IS NOT NULL THEN
        IF v_inv.redeemed_by = p_user_id AND v_inv.organization_id IS NOT NULL THEN
            SELECT d.id INTO v_dept_id
            FROM public.departments d
            WHERE d.organization_id = v_inv.organization_id
            ORDER BY d.created_at ASC LIMIT 1;
            RETURN QUERY SELECT v_inv.organization_id, v_dept_id, p_user_id;
            RETURN;
        END IF;
        RAISE EXCEPTION 'Onboarding invitation has already been used' USING ERRCODE = '42501';
    END IF;

    IF v_inv.expires_at <= pg_catalog.clock_timestamp() THEN
        RAISE EXCEPTION 'Onboarding invitation has expired' USING ERRCODE = '42501';
    END IF;

    SELECT pg_catalog.lower(u.email) INTO v_email FROM auth.users u WHERE u.id = p_user_id;
    IF v_email IS NULL OR v_email <> pg_catalog.lower(v_inv.invited_email) THEN
        RAISE EXCEPTION 'Authenticated account does not match the invited email' USING ERRCODE = '42501';
    END IF;

    -- Prevent platform SuperAdmin from being onboarded as an organization owner
    IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user_id AND p.is_super_admin = true) THEN
        RAISE EXCEPTION 'Platform SuperAdmin accounts cannot be onboarded as organization owners' USING ERRCODE = '42501';
    END IF;

    IF p_organization IS NULL
       OR pg_catalog.nullif(pg_catalog.btrim(p_organization->>'name'), '') IS NULL
       OR pg_catalog.nullif(pg_catalog.btrim(p_organization->>'code'), '') IS NULL THEN
        RAISE EXCEPTION 'Organization name and code are required' USING ERRCODE = '22023';
    END IF;

    v_code := pg_catalog.upper(pg_catalog.btrim(p_organization->>'code'));

    -- 1. Insert Organization
    INSERT INTO public.organizations (
        name, code, slug, legal_name, tax_id, industry, domain, sector, tier,
        status, start_date, end_date, currency, timezone, country_code,
        default_pay_frequency, supported_work_modes, statutory_ids, settings, modules,
        primary_contact_id, created_by
    ) VALUES (
        pg_catalog.btrim(p_organization->>'name'), v_code,
        pg_catalog.coalesce(
            pg_catalog.nullif(pg_catalog.btrim(p_organization->>'slug'), ''),
            pg_catalog.lower(pg_catalog.regexp_replace(v_code, '[^a-z0-9]+', '-', 'g'))
        ),
        pg_catalog.nullif(p_organization->>'legalName', ''),
        pg_catalog.nullif(p_organization->>'taxId', ''),
        pg_catalog.coalesce(pg_catalog.nullif(p_organization->>'industry', ''), 'Technology & Software'),
        pg_catalog.nullif(p_organization->>'domain', ''),
        pg_catalog.coalesce(pg_catalog.nullif(p_organization->>'sector', ''), 'Private')::public.organization_sector,
        pg_catalog.coalesce(pg_catalog.nullif(p_organization->>'tier', ''), 'Enterprise')::public.organization_tier,
        'Active'::public.organization_status,
        pg_catalog.coalesce(pg_catalog.nullif(p_organization->>'startDate', '')::timestamptz, pg_catalog.clock_timestamp()),
        pg_catalog.nullif(p_organization->>'endDate', '')::timestamptz,
        pg_catalog.coalesce(pg_catalog.nullif(p_organization->>'currency', ''), 'PHP'),
        pg_catalog.coalesce(pg_catalog.nullif(p_organization->>'timezone', ''), 'Asia/Manila'),
        pg_catalog.coalesce(pg_catalog.nullif(p_organization->>'countryCode', ''), 'PH'),
        pg_catalog.coalesce(pg_catalog.nullif(p_organization->>'defaultPayFrequency', ''), 'Semi-Monthly')::public.pay_frequency,
        pg_catalog.coalesce(p_organization->'supportedWorkModes', '["OnSite","Remote","Hybrid"]'::jsonb),
        pg_catalog.coalesce(p_organization->'statutoryIds', '{}'::jsonb),
        pg_catalog.coalesce(p_organization->'settings', '{}'::jsonb),
        pg_catalog.coalesce(p_organization->'modules', '["Department","EmployeeProfile","RolePermission"]'::jsonb),
        p_user_id, v_inv.created_by
    ) RETURNING id INTO v_org_id;

    -- 2. Insert Root Department
    INSERT INTO public.departments (organization_id, code, name, created_by)
    VALUES (v_org_id, pg_catalog.upper(pg_catalog.btrim(p_department_code)), pg_catalog.btrim(p_department_name), v_inv.created_by)
    RETURNING id INTO v_dept_id;

    -- 3. Insert Profile (is_super_admin strictly false)
    INSERT INTO public.profiles (
        id, organization_id, department_id, full_name, email, username, title,
        is_organization_admin, is_super_admin, is_active, created_by
    ) VALUES (
        p_user_id, v_org_id, v_dept_id,
        pg_catalog.coalesce(pg_catalog.nullif(pg_catalog.btrim(p_organization #>> '{admin,fullName}'), ''), pg_catalog.split_part(v_email, '@', 1)),
        v_email, pg_catalog.nullif(p_organization #>> '{admin,username}', ''),
        pg_catalog.nullif(p_organization #>> '{admin,title}', ''), false, false, true, v_inv.created_by
    );

    -- 4. Tier 1 & Tier 2: Initialize organization_modules, organization_permissions, and department_modules (V7-REVIEW-08)
    FOR v_mod_id IN
        SELECT m.id FROM public.modules m
        WHERE m.code IN ('Department', 'EmployeeProfile', 'RolePermission')
          AND m.is_active = true
    LOOP
        INSERT INTO public.organization_modules (organization_id, module_id, is_active, allocated_at)
        VALUES (v_org_id, v_mod_id, true, pg_catalog.clock_timestamp())
        ON CONFLICT (organization_id, module_id) DO NOTHING;

        INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active, created_at)
        SELECT v_org_id, v_mod_id, ma.id, true, pg_catalog.clock_timestamp()
        FROM public.module_actions ma
        WHERE ma.module_id = v_mod_id
        ON CONFLICT (organization_id, module_action_id) DO NOTHING;

        INSERT INTO public.department_modules (organization_id, department_id, module_id, allocated_at)
        VALUES (v_org_id, v_dept_id, v_mod_id, pg_catalog.clock_timestamp())
        ON CONFLICT (organization_id, department_id, module_id) DO NOTHING;
    END LOOP;

    -- 5. Tier 3: Instantiate Decision P-01 Option C tenant-owned roles (ORG_ADMIN & EMPLOYEE)
    INSERT INTO public.roles (
        organization_id, code, name, description, role_type, is_default, is_mutable, is_active
    ) VALUES (
        v_org_id, 'ORG_ADMIN', 'Organization Administrator',
        'Administrative authority for this organization. Manages departments, invitations, and roles.',
        'CUSTOM', true, true, true
    ) RETURNING id INTO v_custom_role_id;

    INSERT INTO public.role_permissions (organization_id, role_id, module_action_id, allocated_at)
    SELECT v_org_id, v_custom_role_id, ma.id, pg_catalog.clock_timestamp()
    FROM public.module_actions ma
    JOIN public.modules m ON m.id = ma.module_id
    WHERE m.code IN ('Department', 'EmployeeProfile', 'RolePermission')
    ON CONFLICT (organization_id, role_id, module_action_id) DO NOTHING;

    INSERT INTO public.roles (
        organization_id, code, name, description, role_type, is_default, is_mutable, is_active
    ) VALUES (
        v_org_id, 'EMPLOYEE', 'Employee (Self-Service)',
        'Standard employee self-service access.',
        'CUSTOM', true, false, true
    );

    -- 6. Insert transaction-bound onboarding owner claim (consumed atomically by om -> ur triggers)
    INSERT INTO private.rpc_onboarding_owner_claims (
        txid, organization_id, owner_user_id, target_role_id, invitation_id, rpc_name
    ) VALUES (
        v_txid, v_org_id, p_user_id, v_custom_role_id, v_inv.id, 'provision_organization_from_onboarding_invitation'
    );

    -- WRITE 1 (organization_members FIRST -> consumes om_consumed)
    INSERT INTO public.organization_members (
        organization_id, user_id, role_id, department_id, is_owner, is_active
    ) VALUES (v_org_id, p_user_id, v_custom_role_id, v_dept_id, true, true);

    -- WRITE 2 (user_roles SECOND -> consumes ur_consumed)
    INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
    VALUES (v_org_id, p_user_id, v_custom_role_id, v_inv.created_by);

    -- Clean up consumed onboarding claim
    DELETE FROM private.rpc_onboarding_owner_claims
    WHERE txid = v_txid AND organization_id = v_org_id
      AND owner_user_id = p_user_id AND target_role_id = v_custom_role_id;

    -- 7. Mark Invitation as Redeemed
    UPDATE public.organization_onboarding_invitations
    SET redeemed_at = pg_catalog.clock_timestamp(), redeemed_by = p_user_id, organization_id = v_org_id
    WHERE id = v_inv.id;

    RETURN QUERY SELECT v_org_id, v_dept_id, p_user_id;
END;
$$;

ALTER FUNCTION public.provision_organization_from_onboarding_invitation(TEXT, UUID, JSONB, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.provision_organization_from_onboarding_invitation(TEXT, UUID, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_organization_from_onboarding_invitation(TEXT, UUID, JSONB, TEXT, TEXT) TO service_role;
```

### 4.3 Unresolved `PO-DEC-05` & `PO-DEC-05b` Comparison (`CONDITIONAL-UNAPPROVED`)
Neither Option A (`§5.9`) nor Option B (`§5.10`) is approved or authorized. NEVER deploy both simultaneously.

| Dimension | **Option A: Dedicated `rpc_assign_organization_admin()` (`§5.9`)** | **Option B: Owner Exception in `rpc_assign_user_role()` (`§5.10`)** |
| :--- | :--- | :--- |
| **Authorization Surface** | Separate owner-only endpoint & RPC; `rpc_assign_user_role()` always enforces `is_assignable_organization_role()`. | Single RPC branches when target role is active tenant `CUSTOM` `ORG_ADMIN` and post-lock `v_cur_is_owner = true`. |
| **Trigger `v_allowed_promo_rpc`** | Compiled to `'rpc_assign_organization_admin'` ONLY. | Compiled to `'rpc_assign_user_role'` ONLY. |
| **Self-Assignment & `PO-DEC-05b`** | `p_actor_id <> p_target_user_id` (`42501`); `v_allow_nonowner_target := false` until `PO-DEC-05b` resolves. | Identical guards (`42501`); `v_allow_nonowner_target := false` until `PO-DEC-05b` resolves. |
| **Status** | **`CONDITIONAL — NOT APPROVED — DO NOT IMPLEMENT`** | **`CONDITIONAL — NOT APPROVED — DO NOT IMPLEMENT`** |

---

## 5. DELEGATION LIFECYCLE, CONCURRENCY SERIALIZATION & LOCK MATRIX (`V7-REVIEW-07` REMEDIATED)

**Key Invariants (`SPECIFIED-UNEXECUTED`):**
1. **Finite Delegation Duration (`ADR-013`, `APPROVED-POLICY`):** `valid_until > valid_from`, `valid_until <= valid_from + INTERVAL '720 hours'` (30 elapsed days), `valid_until > clock_timestamp()`, per-delegator active cap `<= 25`, depth = 1 (direct `user_roles` ownership required; no transitive re-delegation), no self-delegation.
2. **`ORG_ADMIN` Delegation Blocked (`PO-DEC-07`, `UNRESOLVED`):** `rpc_create_role_delegation()` enforces `private.is_assignable_organization_role(p_role_id, p_organization_id)`, unconditionally blocking `ORG_ADMIN` and platform roles (`23514`).
3. **Organization-Scoped Graph Serialization (`L1.25`):** `public.organization_delegation_graph_locks` (`FOR UPDATE` in `rpc_create_role_delegation` and `rpc_revoke_role_delegation`; `FOR SHARE` in `rpc_process_expired_delegations`) eliminates disjoint-path concurrent cycle creation under PostgreSQL `READ COMMITTED` without cross-tenant contention.
4. **Symmetric Incoming-Delegator Snapshots (`V7-REVIEW-07` Fixed):** Pre-read and post-lock incoming-delegator snapshots use **literally identical** joins (`role_delegations`, `organization_members`, `profiles`, `user_roles`, `roles`, and `private.get_valid_active_department_lineage()`) with zero `LEFT JOIN LATERAL unnest` row duplication and zero illegal `jsonb_agg(DISTINCT ... ORDER BY ...)` (`SQLSTATE 42P10`). Delegator department IDs are extracted cleanly in a separate `jsonb_array_elements` + `jsonb_array_elements_text` query.
5. **Global Strict Lock Hierarchy:** Every operation acquires locks in strict ascending level order:
   `L1 (organizations)` $\rightarrow$ `L1.25 (organization_delegation_graph_locks)` $\rightarrow$ `L1.5 (support_access_sessions)` $\rightarrow$ `L2 (departments, ORDER BY id ASC)` $\rightarrow$ `L3 (roles, ORDER BY id ASC)` $\rightarrow$ `L4 (organization_members, ORDER BY user_id ASC)` $\rightarrow$ `L5a (role_delegations, ORDER BY id ASC)` $\rightarrow$ `L5b (user_roles, ORDER BY user_id ASC)` $\rightarrow$ `L5c (role_permissions / user_permissions / department_permissions)`.
6. **Cache Invalidation (`Tier A/B/C`) & `<=50` / `>50` Overflow:** Mutations affecting `<=50` delegates lock L1 `FOR SHARE` and L4 `FOR UPDATE` on those delegates (bumping `organization_members.auth_version` + `'USER'` outbox events). Mutations affecting `>50` delegates acquire L1 `organizations FOR UPDATE` directly from pre-read (zero lock-upgrade deadlock) and bump `organizations.auth_version` + `organizations.delegation_epoch` in O(1) (`'ORGANIZATION'` outbox event). Tier B synchronously validates version tokens on every request.

### 5.1 Canonical 19-Operation Global Lock Matrix

| # | Operation (RPC) | L1 (`orgs`) | L1.25 (`org_del_graph_locks`) | L1.5 (`support_sessions`) | L2 (`depts`, `ORDER BY id`) | L3 (`roles`, `ORDER BY id`) | L4 (`org_members`, `ORDER BY user_id`) | L5 (`L5a del -> L5b ur -> L5c perm`) | Post-Lock Validation & Invalidation | Failure Behavior |
| :-: | :--- | :---: | :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `rpc_update_role_permissions` (v1 / v2 `§5.3`) | `SHARE` (`UPDATE` if `>50` del.) | — | `SHARE` (if SA) | Actor + delegator active lineages (`SHARE`) | Auth (`SHARE`), Target `R` (`UPDATE`) | Actor + delegators (`SHARE`), `<=50` role delegates (`UPDATE`) | L5a incoming del (`SHARE`), L5b delegator `ur` (`SHARE`), L5c `rp(R)` (`UPDATE`) | Symmetric delegator snap + active lineages + delegate drift (`40001`); `roles.auth_version++` + `<=50`/O(1) | `40001` / `42501` / `23514` |
| 2 | `rpc_assign_user_role` Phase 1 (`v1`, `§5.4`) | `SHARE` | — | `SHARE` (if SA) | Actor + target active lineages (`SHARE`) | Auth + `v_old` + `p_role` (`SHARE`) | Actor (`SHARE`), Target `U` (`UPDATE`) | L5b `ur(U)` (`UPDATE`) | Self-assign (`42501`); actor/target active lineage drift (`40001`); `om(U).auth_version++` | `40001` / `42501` / `23514` / `P0002` |
| 3 | `rpc_assign_user_role` Phase 8 (`v2`, `§5.5`) | `SHARE` (`UPDATE` if `>50` target del.) | — | `SHARE` (if SA) | Actor + delegator + target active lineages (`SHARE`) | Auth + `v_old` + `p_role` (`SHARE`) | Actor + delegators (`SHARE`), `U` + `<=50` `U` delegates (`UPDATE`) | L5a incoming del (`SHARE`), L5b delegator `ur` (`SHARE`) + `ur(U)` (`UPDATE`) | Self-assign (`42501`); symmetric delegator snap + active lineages + `U` delegate drift (`40001`); `om(U)++` + `<=50`/O(1) | `40001` / `42501` / `23514` / `P0002` |
| 4 | `rpc_assign_organization_admin` Phase 1 (`v1`, Cond. `§5.9.1`) | `SHARE` | — | — *(Owner-only)* | Owner + target active lineages (`SHARE`) | Owner + `v_old` + `ORG_ADMIN` (`SHARE`) | Owner (`SHARE`), Target `U` (`UPDATE`) | L5b `ur(U)` (`UPDATE`) | Self-assign (`42501`); owner + target active lineage + `PO-DEC-05b` + claim `rpc_name`; `om(U).auth_version++` | `40001` / `42501` / `23514` |
| 5 | `rpc_assign_organization_admin` Phase 8 (`v2`, Cond. `§5.9.2`) | `SHARE` (`UPDATE` if `>50` target del.) | — | — *(Owner-only)* | Owner + target active lineages (`SHARE`) | Owner + `v_old` + `ORG_ADMIN` (`SHARE`) | Owner (`SHARE`), `U` + `<=50` `U` delegates (`UPDATE`) | L5b `ur(U)` (`UPDATE`) | Same as v1 + `U` outgoing delegate drift (`40001`) + `<=50` direct / `>50` O(1) overflow invalidation | `40001` / `42501` / `23514` |
| 6 | `rpc_revoke_user_role` | `SHARE` (`UPDATE` if `>50` del.) | — | `SHARE` (if SA) | Actor + delegator active lineages (`SHARE`) | Auth (`SHARE`) | Actor + delegators (`SHARE`), `U` + `<=50` `U` del (`UPDATE`) | L5a incoming (`SHARE`), L5b delegator `ur` (`SHARE`) + `ur(U)` (`UPDATE`) | Symmetric delegator snap + `U` delegate drift (`40001`); `om++` + overflow | `40001` / `42501` |
| 7 | `rpc_set_user_permission_override` | `SHARE` (`UPDATE` if `>50` del.) | — | `SHARE` (if SA) | Actor + delegator active lineages (`SHARE`) | Auth (`SHARE`) | Actor + delegators (`SHARE`), `U` + `<=50` `U` del (`UPDATE`) | L5a incoming (`SHARE`), L5b delegator `ur` (`SHARE`), L5c `up(U)` (`UPDATE`) | Symmetric delegator snap + `U` delegate drift (`40001`); `om++` + overflow | `40001` / `42501` |
| 8 | `rpc_reassign_user_department` | `SHARE` (`UPDATE` if `>50` del.) | — | `SHARE` (if SA) | Actor + delegator + old/new active lineages (`SHARE`) | Auth (`SHARE`) | Actor + delegators (`SHARE`), `U` + `<=50` `U` del (`UPDATE`) | L5a incoming (`SHARE`), L5b delegator `ur` (`SHARE`) | Symmetric delegator snap + target dept drift (`40001`); `om++` + overflow | `40001` / `42501` |
| 9 | `rpc_deactivate_department` | `SHARE` (`UPDATE` if `>50` del.) | — | `SHARE` (if SA) | Auth lineages (`SHARE`), `subtree(D)` (`UPDATE`) | Auth (`SHARE`) | Auth (`SHARE`), `subtree_members` + `<=50` del (`UPDATE`) | L5a incoming (`SHARE`), L5b delegator `ur` (`SHARE`) | Symmetric delegator + subtree + member + delegate drift (`40001`) | `40001` / `42501` |
| 10 | `rpc_reactivate_department` | `SHARE` | — | `SHARE` (if SA) | Auth + ancestors (`SHARE`), `D` (`UPDATE`) | Auth (`SHARE`) | Auth (`SHARE`), `D_members` (`UPDATE`) | L5a incoming (`SHARE`), L5b delegator `ur` (`SHARE`) | Symmetric delegator + member drift (`40001`) | `40001` / `42501` |
| 11 | `rpc_reparent_department` | `SHARE` (`UPDATE` if `>50` del.) | — | `SHARE` (if SA) | Auth + old/new ancestors (`SHARE`), `subtree(D)` (`UPDATE`) | Auth (`SHARE`) | Auth (`SHARE`), `subtree_members` + `<=50` del (`UPDATE`) | L5a incoming (`SHARE`), L5b delegator `ur` (`SHARE`) | Symmetric delegator + subtree + member + delegate drift (`40001`) | `40001` / `42501` |
| 12 | `rpc_allocate_department_permissions` | `SHARE` (`UPDATE` if `>50` del.) | — | `SHARE` (if SA) | Auth + ancestors (`SHARE`), `subtree(D)` (`UPDATE`) | Auth (`SHARE`) | Auth (`SHARE`), `subtree_members` + `<=50` del (`UPDATE`) | L5a incoming (`SHARE`), L5b delegator `ur` (`SHARE`), L5c `dp(D)` (`UPDATE`) | Symmetric delegator + subtree + member + delegate drift (`40001`) | `40001` / `42501` |
| 13 | Org Entitlement / Module Update | **`UPDATE`** | — | — | — | — | — | L5c `org_modules`/`org_perms` (`UPDATE`) | Post-L1 org active check; `org.auth_version++` | `42501` / `23514` |
| 14 | Org Suspension / Expiry Update | **`UPDATE`** | — | — | — | — | — | — | Post-L1 org check; `org.auth_version++` | `42501` |
| 15 | `rpc_create_role_delegation` (`§5.6`) | `SHARE` | **`UPDATE`** | — *(No SA)* | Delegator + delegate active lineages (`SHARE`) | Delegated role (`SHARE`) | Delegator (`SHARE`), Delegate (`UPDATE`) | L5b delegator `ur` (`SHARE`) | Post-L1.25 fresh-snapshot cycle/cap/dup (`23514`/`23505`), `is_assignable` (`23514`), active lineage drift (`40001`); `om(del)++` | `23514` / `23505` / `40001` / `42501` |
| 16 | `rpc_revoke_role_delegation` (`§5.7`) | `SHARE` | **`UPDATE`** | `SHARE` (if SA) | Actor + delegator active lineages (`SHARE`) | Auth (`SHARE`) | Actor + delegators (`SHARE`), Delegate (`UPDATE`) | L5a incoming (`SHARE`) + target del (`UPDATE`), L5b delegator `ur` (`SHARE`) | Symmetric delegator snap (`40001`); auth check (`42501`); `om(del)++` | `40001` / `42501` / `P0002` |
| 17 | `rpc_process_expired_delegations` (`§5.8`) | `SHARE` | **`SHARE`** | — | — | — | Batch `<=50` pre-read delegates (`UPDATE`) | L5a pre-read expired del (`UPDATE SKIP LOCKED`) | Strict `L1 -> L1.25 -> L4 -> L5a`; idempotent batch; `om.auth_version++` | Batch-safe |
| 18 | `rpc_create_support_session` / `revoke` | `SHARE` (`UPDATE` on revoke) | — | `INSERT` / `UPDATE` | — | — | — | — | Post-L1 org active + `<=4h` + `approved_by <> super_admin` | `42501` / `23514` |
| 19 | Member Deactivation / OrgAdmin Flag | `SHARE` (`UPDATE` if `>50` del.) | — | `SHARE` (if SA) | Actor + delegator active lineages (`SHARE`) | Auth (`SHARE`) | Actor + delegators (`SHARE`), `U` + `<=50` `U` del (`UPDATE`) | L5a incoming (`SHARE`), L5b delegator `ur` (`SHARE`) | Symmetric delegator + `U` delegate drift (`40001`); `om++` + overflow | `40001` / `42501` |

### 5.2 Tier A / B / C Authorization Cache Invalidation & Overflow Protocol
- **Tier A (Database Authoritative):** `public.get_user_effective_permissions()` evaluates live DB state; every privileged write RPC re-evaluates permissions strictly post-lock.
- **Tier B (Synchronous Version Validator):** Every authenticated Express request verifies `(organization.auth_version, organization.delegation_epoch, organization_members.auth_version, roles.auth_version)` against the cached permission vector; any mismatch forces synchronous reload regardless of outbox worker latency.
- **Tier C (Asynchronous Outbox):** `public.auth_invalidation_outbox` emits `'USER'`, `'ROLE'`, or `'ORGANIZATION'` events atomically inside the mutating transaction to proactively evict distributed caches.

### 5.3 `public.rpc_update_role_permissions()` — Phase 8 (`v2`, `V7-REVIEW-07`, `REV8-03` & `REV8-05` Fixed — Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Signature:** `public.rpc_update_role_permissions(UUID, UUID, UUID[], UUID, INET DEFAULT NULL) RETURNS JSONB` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Phase 8 — v2, V7-REVIEW-07, REV8-03 & REV8-05 Fixed) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.rpc_update_role_permissions(
    p_organization_id UUID,
    p_role_id         UUID,
    p_action_ids      UUID[],
    p_actor_id        UUID,
    p_client_ip       INET DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_txid                    xid8 := pg_catalog.pg_current_xact_id();
    v_eval_ts                 TIMESTAMPTZ;
    v_actor_is_super          BOOLEAN := false;
    v_actor_is_owner          BOOLEAN := false;
    v_actor_is_admin_owner    BOOLEAN := false;
    v_support_session_id      UUID := NULL;
    v_actor_role_id           UUID := NULL;
    v_actor_dept_id           UUID := NULL;
    v_actor_dept_lineage      UUID[] := ARRAY[]::UUID[];
    v_postlock_actor_lin      UUID[] := ARRAY[]::UUID[];
    v_auth_delegator_ids      UUID[] := ARRAY[]::UUID[];
    v_postlock_delegator_ids  UUID[] := ARRAY[]::UUID[];
    v_preread_delegator_snap  JSONB := '[]'::jsonb;
    v_postlock_delegator_snap JSONB := '[]'::jsonb;
    v_delegator_dept_ids      UUID[] := ARRAY[]::UUID[];
    v_auth_dept_ids           UUID[] := ARRAY[]::UUID[];
    v_auth_role_ids           UUID[] := ARRAY[]::UUID[];
    v_preread_delegates       UUID[] := ARRAY[]::UUID[];
    v_postlock_delegates      UUID[] := ARRAY[]::UUID[];
    v_l4_share_ids            UUID[] := ARRAY[]::UUID[];
    v_l4_update_ids           UUID[] := ARRAY[]::UUID[];
    v_overflow_invalidation   BOOLEAN := false;
    v_actor_perms             TEXT[];
    v_old_action_ids          UUID[];
    v_new_action_ids          UUID[];
    v_actor_name              TEXT;
    v_actor_email             TEXT;
    v_actor_type              TEXT;
    v_cur_role_id             UUID;
    v_cur_dept_id             UUID;
    v_cur_active              BOOLEAN;
    v_uid                     UUID;
BEGIN
    IF pg_catalog.coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged RPC is prohibited' USING ERRCODE = '42501';
    END IF;

    v_new_action_ids := ARRAY(
        SELECT DISTINCT aid FROM pg_catalog.unnest(pg_catalog.coalesce(p_action_ids, ARRAY[]::UUID[])) aid ORDER BY 1
    );

    SELECT p.is_super_admin, pg_catalog.coalesce(p.full_name, p.email), p.email,
           CASE WHEN p.is_super_admin THEN 'SUPER_ADMIN'
                WHEN p.is_organization_admin THEN 'ADMIN' ELSE 'USER' END
    INTO v_actor_is_super, v_actor_name, v_actor_email, v_actor_type
    FROM public.profiles p WHERE p.id = p_actor_id AND p.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Actor not found or inactive' USING ERRCODE = '42501'; END IF;

    IF NOT v_actor_is_super THEN
        SELECT om.role_id, om.department_id, om.is_owner INTO v_actor_role_id, v_actor_dept_id, v_actor_is_owner
        FROM public.organization_members om
        WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id AND om.is_active = true;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Actor is not an active member of organization' USING ERRCODE = '42501';
        END IF;

        v_actor_is_admin_owner := pg_catalog.coalesce(v_actor_is_owner, false) OR EXISTS (
            SELECT 1 FROM public.user_roles ur
            JOIN public.roles r ON r.id = ur.role_id AND r.organization_id = p_organization_id
             AND r.role_type = 'CUSTOM' AND r.is_active = true
            WHERE ur.organization_id = p_organization_id AND ur.user_id = p_actor_id
              AND public.normalize_organization_role_code(r.code) IN ('ORGADMIN', 'ORGANIZATIONADMIN')
        );

        v_actor_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_actor_dept_id);
        IF v_actor_dept_lineage IS NULL THEN
            IF NOT v_actor_is_admin_owner THEN
                RAISE EXCEPTION 'Actor department or ancestor department is inactive or invalid' USING ERRCODE = '42501';
            END IF;
            -- ADR-012 (REV8-03): ORG_ADMIN/owner retains A_admin recovery; lock empty dept lineage
            v_actor_dept_lineage := ARRAY[]::UUID[];
        END IF;

        v_eval_ts := pg_catalog.clock_timestamp();

        -- Pre-read snapshot (1 row per active delegation; zero DISTINCT/ORDER BY 42P10 error — V7-REVIEW-07)
        SELECT
            pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT snap.delegator_user_id ORDER BY snap.delegator_user_id), ARRAY[]::UUID[]),
            pg_catalog.coalesce(pg_catalog.jsonb_agg(snap.obj ORDER BY snap.delegation_id), '[]'::jsonb)
        INTO v_auth_delegator_ids, v_preread_delegator_snap
        FROM (
            SELECT
                rd.id AS delegation_id,
                rd.delegator_user_id,
                pg_catalog.jsonb_build_object(
                    'delegation_id', rd.id,
                    'delegator_user_id', rd.delegator_user_id,
                    'role_id', rd.role_id,
                    'member_role_id', dom.role_id,
                    'dept_id', dom.department_id,
                    'dept_lineage', pg_catalog.to_jsonb(dlin.lin)
                ) AS obj
            FROM public.role_delegations rd
            JOIN public.organization_members dom
                ON dom.organization_id = p_organization_id AND dom.user_id = rd.delegator_user_id
               AND dom.is_active = true AND dom.role_id = rd.role_id
            JOIN public.profiles dp
                ON dp.id = rd.delegator_user_id AND dp.is_active = true AND dp.is_super_admin = false
            JOIN public.user_roles dur
                ON dur.organization_id = p_organization_id AND dur.user_id = rd.delegator_user_id AND dur.role_id = rd.role_id
            JOIN public.roles dr
                ON dr.id = rd.role_id AND dr.organization_id = p_organization_id AND dr.role_type = 'CUSTOM' AND dr.is_active = true
            CROSS JOIN LATERAL (
                SELECT private.get_valid_active_department_lineage(p_organization_id, dom.department_id) AS lin
            ) dlin
            WHERE rd.organization_id = p_organization_id
              AND rd.delegate_user_id = p_actor_id
              AND rd.revoked_at IS NULL
              AND rd.valid_from <= v_eval_ts
              AND v_eval_ts < rd.valid_until
              AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours'
              AND dlin.lin IS NOT NULL
        ) snap;

        -- Extract delegator department IDs separately from snapshot JSONB
        SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT d_id::UUID ORDER BY d_id::UUID), ARRAY[]::UUID[])
        INTO v_delegator_dept_ids
        FROM pg_catalog.jsonb_array_elements(v_preread_delegator_snap) AS elem
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(elem->'dept_lineage') AS d_id;

        v_auth_dept_ids := ARRAY(
            SELECT DISTINCT d_id FROM pg_catalog.unnest(v_actor_dept_lineage || v_delegator_dept_ids) d_id ORDER BY 1
        );

        SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT r_id ORDER BY r_id), ARRAY[]::UUID[])
        INTO v_auth_role_ids
        FROM (
            SELECT v_actor_role_id AS r_id WHERE v_actor_role_id IS NOT NULL AND v_actor_role_id <> p_role_id
            UNION
            SELECT (elem->>'role_id')::UUID AS r_id
            FROM pg_catalog.jsonb_array_elements(v_preread_delegator_snap) AS elem
            WHERE (elem->>'role_id')::UUID <> p_role_id
        ) all_roles;
    END IF;

    SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT rd.delegate_user_id ORDER BY rd.delegate_user_id), ARRAY[]::UUID[])
    INTO v_preread_delegates
    FROM public.role_delegations rd
    WHERE rd.organization_id = p_organization_id AND rd.role_id = p_role_id
      AND rd.revoked_at IS NULL AND rd.valid_from <= pg_catalog.clock_timestamp()
      AND pg_catalog.clock_timestamp() < rd.valid_until
      AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours';

    v_overflow_invalidation := (pg_catalog.cardinality(v_preread_delegates) > 50);

    -- L1: Organization
    IF v_overflow_invalidation THEN
        PERFORM 1 FROM public.organizations o
        WHERE o.id = p_organization_id AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp()) FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.organizations o
        WHERE o.id = p_organization_id AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp()) FOR SHARE;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'Organization inactive or expired' USING ERRCODE = '42501'; END IF;

    -- L1.5: SuperAdmin <= 4h non-self-approved support session (deterministic single-row lock — REV8-05)
    IF v_actor_is_super THEN
        SELECT sas.id INTO v_support_session_id
        FROM public.support_access_sessions sas
        WHERE sas.organization_id = p_organization_id AND sas.super_admin_user_id = p_actor_id
          AND sas.revoked_at IS NULL AND sas.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < sas.valid_until
          AND sas.valid_until <= sas.valid_from + INTERVAL '4 hours'
          AND sas.approved_by <> sas.super_admin_user_id
        ORDER BY sas.id ASC
        LIMIT 1
        FOR SHARE;
        IF v_support_session_id IS NULL THEN
            RAISE EXCEPTION 'Active <=4h non-self-approved support session required for SuperAdmin' USING ERRCODE = '42501';
        END IF;
    END IF;

    -- L2: Departments FOR SHARE (ascending UUID)
    IF pg_catalog.cardinality(v_auth_dept_ids) > 0 THEN
        PERFORM 1 FROM public.departments d
        WHERE d.organization_id = p_organization_id AND d.id = ANY(v_auth_dept_ids)
        ORDER BY d.id ASC FOR SHARE;
    END IF;

    -- L3: Roles strict ascending UUID pass
    IF pg_catalog.cardinality(v_auth_role_ids) > 0 THEN
        PERFORM 1 FROM public.roles r
        WHERE r.id = ANY(v_auth_role_ids) AND r.id < p_role_id
          AND (r.organization_id = p_organization_id OR (r.role_type = 'SYSTEM' AND r.organization_id IS NULL))
        ORDER BY r.id ASC FOR SHARE;
    END IF;
    PERFORM 1 FROM public.roles r
    WHERE r.id = p_role_id AND r.organization_id = p_organization_id
      AND r.role_type = 'CUSTOM' AND r.is_mutable = true AND r.is_active = true
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Role not found, system-owned, or immutable' USING ERRCODE = '23514'; END IF;
    IF pg_catalog.cardinality(v_auth_role_ids) > 0 THEN
        PERFORM 1 FROM public.roles r
        WHERE r.id = ANY(v_auth_role_ids) AND r.id > p_role_id
          AND (r.organization_id = p_organization_id OR (r.role_type = 'SYSTEM' AND r.organization_id IS NULL))
        ORDER BY r.id ASC FOR SHARE;
    END IF;

    -- L4: Single ascending user_id pass
    v_l4_update_ids := CASE WHEN v_overflow_invalidation THEN ARRAY[]::UUID[] ELSE v_preread_delegates END;
    v_l4_share_ids  := CASE WHEN v_actor_is_super THEN ARRAY[]::UUID[] ELSE ARRAY[p_actor_id] || v_auth_delegator_ids END;
    FOR v_uid IN SELECT DISTINCT u_id FROM pg_catalog.unnest(v_l4_share_ids || v_l4_update_ids) u_id ORDER BY 1 LOOP
        IF v_uid = ANY(v_l4_update_ids) THEN
            PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = v_uid FOR UPDATE;
        ELSE
            PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = v_uid FOR SHARE;
        END IF;
    END LOOP;

    -- L5a -> L5b -> L5c
    IF NOT v_actor_is_super THEN
        PERFORM 1 FROM public.role_delegations rd
        WHERE rd.organization_id = p_organization_id AND rd.delegate_user_id = p_actor_id
          AND rd.revoked_at IS NULL AND rd.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < rd.valid_until
          AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours'
        ORDER BY rd.id ASC FOR SHARE;

        IF pg_catalog.cardinality(v_auth_delegator_ids) > 0 THEN
            PERFORM 1 FROM public.user_roles dur
            WHERE dur.organization_id = p_organization_id AND dur.user_id = ANY(v_auth_delegator_ids)
            ORDER BY dur.user_id ASC FOR SHARE;
        END IF;
    END IF;

    PERFORM 1 FROM public.role_permissions rp
    WHERE rp.organization_id = p_organization_id AND rp.role_id = p_role_id
    ORDER BY rp.module_action_id ASC FOR UPDATE;

    -- Post-lock actor + symmetric incoming delegator drift check
    IF NOT v_actor_is_super THEN
        SELECT om.role_id, om.department_id, om.is_active INTO v_cur_role_id, v_cur_dept_id, v_cur_active
        FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id;

        IF NOT FOUND OR NOT v_cur_active
           OR v_cur_role_id IS DISTINCT FROM v_actor_role_id
           OR v_cur_dept_id IS DISTINCT FROM v_actor_dept_id THEN
            RAISE EXCEPTION 'Concurrent actor context change; retry transaction' USING ERRCODE = '40001';
        END IF;

        v_postlock_actor_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_dept_id);
        IF v_postlock_actor_lin IS NULL THEN
            IF NOT v_actor_is_admin_owner THEN
                RAISE EXCEPTION 'Concurrent actor department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
            END IF;
            v_postlock_actor_lin := ARRAY[]::UUID[];
        END IF;
        IF v_postlock_actor_lin IS DISTINCT FROM v_actor_dept_lineage THEN
            RAISE EXCEPTION 'Concurrent actor department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
        END IF;

        v_eval_ts := pg_catalog.clock_timestamp();

        SELECT
            pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT snap.delegator_user_id ORDER BY snap.delegator_user_id), ARRAY[]::UUID[]),
            pg_catalog.coalesce(pg_catalog.jsonb_agg(snap.obj ORDER BY snap.delegation_id), '[]'::jsonb)
        INTO v_postlock_delegator_ids, v_postlock_delegator_snap
        FROM (
            SELECT
                rd.id AS delegation_id,
                rd.delegator_user_id,
                pg_catalog.jsonb_build_object(
                    'delegation_id', rd.id,
                    'delegator_user_id', rd.delegator_user_id,
                    'role_id', rd.role_id,
                    'member_role_id', dom.role_id,
                    'dept_id', dom.department_id,
                    'dept_lineage', pg_catalog.to_jsonb(dlin.lin)
                ) AS obj
            FROM public.role_delegations rd
            JOIN public.organization_members dom
                ON dom.organization_id = p_organization_id AND dom.user_id = rd.delegator_user_id
               AND dom.is_active = true AND dom.role_id = rd.role_id
            JOIN public.profiles dp
                ON dp.id = rd.delegator_user_id AND dp.is_active = true AND dp.is_super_admin = false
            JOIN public.user_roles dur
                ON dur.organization_id = p_organization_id AND dur.user_id = rd.delegator_user_id AND dur.role_id = rd.role_id
            JOIN public.roles dr
                ON dr.id = rd.role_id AND dr.organization_id = p_organization_id AND dr.role_type = 'CUSTOM' AND dr.is_active = true
            CROSS JOIN LATERAL (
                SELECT private.get_valid_active_department_lineage(p_organization_id, dom.department_id) AS lin
            ) dlin
            WHERE rd.organization_id = p_organization_id
              AND rd.delegate_user_id = p_actor_id
              AND rd.revoked_at IS NULL
              AND rd.valid_from <= v_eval_ts
              AND v_eval_ts < rd.valid_until
              AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours'
              AND dlin.lin IS NOT NULL
        ) snap;

        IF v_postlock_delegator_ids IS DISTINCT FROM v_auth_delegator_ids
           OR v_postlock_delegator_snap IS DISTINCT FROM v_preread_delegator_snap THEN
            RAISE EXCEPTION 'Concurrent incoming delegator context or lineage drift detected; retry transaction'
                USING ERRCODE = '40001';
        END IF;
    END IF;

    IF NOT v_overflow_invalidation THEN
        SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT rd.delegate_user_id ORDER BY rd.delegate_user_id), ARRAY[]::UUID[])
        INTO v_postlock_delegates
        FROM public.role_delegations rd
        WHERE rd.organization_id = p_organization_id AND rd.role_id = p_role_id
          AND rd.revoked_at IS NULL AND rd.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < rd.valid_until
          AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours';

        IF EXISTS (
            SELECT 1 FROM pg_catalog.unnest(v_postlock_delegates) pd(uid)
            WHERE NOT (pd.uid = ANY(v_preread_delegates))
        ) THEN
            RAISE EXCEPTION 'Concurrent delegation drift detected; retry transaction' USING ERRCODE = '40001';
        END IF;
    END IF;

    v_actor_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
    IF NOT ('RolePermission.Edit' = ANY(v_actor_perms)) THEN
        RAISE EXCEPTION 'Forbidden: missing RolePermission.Edit' USING ERRCODE = '42501';
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_catalog.unnest(v_new_action_ids) req(aid)
        LEFT JOIN public.module_actions ma ON ma.id = req.aid
        LEFT JOIN public.organization_modules om
            ON om.organization_id = p_organization_id AND om.module_id = ma.module_id AND om.is_active = true
        LEFT JOIN public.organization_permissions op
            ON op.organization_id = p_organization_id AND op.module_action_id = req.aid AND op.is_active = true
        WHERE ma.id IS NULL OR om.module_id IS NULL OR op.module_action_id IS NULL
    ) THEN
        RAISE EXCEPTION 'Requested permission outside active organization entitlements' USING ERRCODE = '23514';
    END IF;

    SELECT pg_catalog.coalesce(pg_catalog.array_agg(rp.module_action_id ORDER BY rp.module_action_id), ARRAY[]::UUID[])
    INTO v_old_action_ids
    FROM public.role_permissions rp
    WHERE rp.organization_id = p_organization_id AND rp.role_id = p_role_id;
    IF v_old_action_ids = v_new_action_ids THEN
        RETURN pg_catalog.jsonb_build_object('success', true, 'changed', false, 'roleId', p_role_id);
    END IF;

    INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name)
    VALUES (v_txid, 'roles', 'rpc_update_role_permissions') ON CONFLICT (txid, table_name) DO NOTHING;

    DELETE FROM public.role_permissions WHERE organization_id = p_organization_id AND role_id = p_role_id;
    IF pg_catalog.cardinality(v_new_action_ids) > 0 THEN
        INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
        SELECT p_organization_id, p_role_id, aid FROM pg_catalog.unnest(v_new_action_ids) aid;
    END IF;

    UPDATE public.roles SET auth_version = auth_version + 1, updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_role_id AND organization_id = p_organization_id;

    IF v_overflow_invalidation THEN
        INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name)
        VALUES (v_txid, 'organizations', 'rpc_update_role_permissions') ON CONFLICT (txid, table_name) DO NOTHING;

        UPDATE public.organizations
        SET auth_version = auth_version + 1, delegation_epoch = delegation_epoch + 1, updated_at = pg_catalog.clock_timestamp()
        WHERE id = p_organization_id;

        DELETE FROM private.rpc_audit_claims WHERE txid = v_txid AND table_name = 'organizations';

        INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
        VALUES (p_organization_id, 'DELEGATION_OVERFLOW_INVALIDATION', 'ORGANIZATION', p_organization_id);
    ELSIF pg_catalog.cardinality(v_preread_delegates) > 0 THEN
        UPDATE public.organization_members
        SET auth_version = auth_version + 1, updated_at = pg_catalog.clock_timestamp()
        WHERE organization_id = p_organization_id AND user_id = ANY(v_preread_delegates);

        INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
        SELECT p_organization_id, 'DELEGATED_ROLE_PERMISSIONS_UPDATED', 'USER', d_uid
        FROM pg_catalog.unnest(v_preread_delegates) d_uid;
    END IF;

    DELETE FROM private.rpc_audit_claims WHERE txid = v_txid AND table_name = 'roles';

    INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
    VALUES (p_organization_id, 'ROLE_PERMISSIONS_UPDATED', 'ROLE', p_role_id);

    INSERT INTO public.audit_logs (
        organization_id, actor_id, actor_name, actor_email, actor_type,
        module_id, entity_type, entity_id, action, event_code, support_session_id,
        old_values, new_values, ip_address, created_at
    ) VALUES (
        p_organization_id, p_actor_id, v_actor_name, v_actor_email, v_actor_type,
        'RolePermission', 'roles', p_role_id::TEXT,
        'UPDATE'::public.audit_action, 'ROLE_PERMISSIONS_UPDATED', v_support_session_id,
        pg_catalog.jsonb_build_object('module_action_ids', v_old_action_ids),
        pg_catalog.jsonb_build_object('module_action_ids', v_new_action_ids, 'overflow_invalidation', v_overflow_invalidation),
        p_client_ip, pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
    );

    RETURN pg_catalog.jsonb_build_object('success', true, 'changed', true, 'roleId', p_role_id, 'overflowInvalidation', v_overflow_invalidation);
END;
$$;

ALTER FUNCTION public.rpc_update_role_permissions(UUID, UUID, UUID[], UUID, INET) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_update_role_permissions(UUID, UUID, UUID[], UUID, INET) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_update_role_permissions(UUID, UUID, UUID[], UUID, INET) TO service_role;
```

### 5.4 `public.rpc_assign_user_role()` — Phase 1 (`v1`, Pre-Delegation, `REV8-02`, `REV8-03` & `REV8-05` Fixed — Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Stage:** Unit 2 (Phase 1) | **Signature:** `public.rpc_assign_user_role(UUID, UUID, UUID, UUID, INET DEFAULT NULL) RETURNS JSONB` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Phase 1 — v1, REV8-02, REV8-03 & REV8-05 Fixed) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.rpc_assign_user_role(
    p_organization_id UUID,
    p_target_user_id  UUID,
    p_role_id         UUID,
    p_actor_id        UUID,
    p_client_ip       INET DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_txid                  xid8 := pg_catalog.pg_current_xact_id();
    v_actor_is_super        BOOLEAN := false;
    v_actor_is_owner        BOOLEAN := false;
    v_actor_is_admin_owner  BOOLEAN := false;
    v_support_session_id    UUID := NULL;
    v_actor_role_id         UUID := NULL;
    v_actor_dept_id         UUID := NULL;
    v_target_dept_id        UUID := NULL;
    v_old_role_id           UUID := NULL;
    v_actor_dept_lineage    UUID[] := ARRAY[]::UUID[];
    v_target_dept_lineage   UUID[] := ARRAY[]::UUID[];
    v_postlock_actor_lin    UUID[] := ARRAY[]::UUID[];
    v_postlock_target_lin   UUID[] := ARRAY[]::UUID[];
    v_dept_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_role_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_actor_perms           TEXT[];
    v_actor_name            TEXT;
    v_actor_email           TEXT;
    v_actor_type            TEXT;
    v_cur_role_id           UUID;
    v_cur_dept_id           UUID;
    v_cur_active            BOOLEAN;
    v_cur_is_owner          BOOLEAN;
    v_cur_target_org_id     UUID;
    v_cur_target_dept_id    UUID;
    v_cur_target_active     BOOLEAN;
    v_cur_target_is_owner   BOOLEAN;
    v_event_code            VARCHAR(64);
    v_audit_action          public.audit_action;
BEGIN
    IF pg_catalog.coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged RPC is prohibited' USING ERRCODE = '42501';
    END IF;

    SELECT p.is_super_admin, pg_catalog.coalesce(p.full_name, p.email), p.email,
           CASE WHEN p.is_super_admin THEN 'SUPER_ADMIN'
                WHEN p.is_organization_admin THEN 'ADMIN' ELSE 'USER' END
    INTO v_actor_is_super, v_actor_name, v_actor_email, v_actor_type
    FROM public.profiles p WHERE p.id = p_actor_id AND p.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Actor not found or inactive' USING ERRCODE = '42501'; END IF;

    IF NOT v_actor_is_super AND p_actor_id = p_target_user_id THEN
        RAISE EXCEPTION 'Users cannot assign roles to themselves' USING ERRCODE = '42501';
    END IF;

    IF NOT v_actor_is_super THEN
        SELECT om.role_id, om.department_id, om.is_owner
        INTO v_actor_role_id, v_actor_dept_id, v_actor_is_owner
        FROM public.organization_members om
        WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id AND om.is_active = true;
        IF NOT FOUND THEN RAISE EXCEPTION 'Actor is not an active member of organization' USING ERRCODE = '42501'; END IF;

        v_actor_is_admin_owner := pg_catalog.coalesce(v_actor_is_owner, false) OR EXISTS (
            SELECT 1 FROM public.user_roles ur
            JOIN public.roles r ON r.id = ur.role_id AND r.organization_id = p_organization_id
             AND r.role_type = 'CUSTOM' AND r.is_active = true
            WHERE ur.organization_id = p_organization_id AND ur.user_id = p_actor_id
              AND public.normalize_organization_role_code(r.code) IN ('ORGADMIN', 'ORGANIZATIONADMIN')
        );

        v_actor_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_actor_dept_id);
        IF v_actor_dept_lineage IS NULL THEN
            IF NOT v_actor_is_admin_owner THEN
                RAISE EXCEPTION 'Actor department or ancestor department is inactive or invalid' USING ERRCODE = '42501';
            END IF;
            v_actor_dept_lineage := ARRAY[]::UUID[];
        END IF;
    END IF;

    SELECT om.department_id, om.role_id INTO v_target_dept_id, v_old_role_id
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id AND om.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target member not found or inactive in organization' USING ERRCODE = 'P0002'; END IF;

    v_target_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_target_dept_id);
    IF v_target_dept_lineage IS NULL THEN
        RAISE EXCEPTION 'Target member department or ancestor department is inactive or invalid' USING ERRCODE = '23514';
    END IF;

    v_dept_ids_to_lock := ARRAY(SELECT DISTINCT d_id FROM pg_catalog.unnest(v_actor_dept_lineage || v_target_dept_lineage) d_id ORDER BY 1);
    v_role_ids_to_lock := ARRAY(
        SELECT DISTINCT r_id FROM pg_catalog.unnest(
            ARRAY[p_role_id]
            || CASE WHEN v_old_role_id IS NOT NULL THEN ARRAY[v_old_role_id] ELSE ARRAY[]::UUID[] END
            || CASE WHEN v_actor_role_id IS NOT NULL THEN ARRAY[v_actor_role_id] ELSE ARRAY[]::UUID[] END
        ) r_id ORDER BY 1
    );

    -- L1 -> L1.5 -> L2 -> L3 -> L4 -> L5b
    PERFORM 1 FROM public.organizations o
    WHERE o.id = p_organization_id AND o.status = 'Active'
      AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp()) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Organization inactive or expired' USING ERRCODE = '42501'; END IF;

    IF v_actor_is_super THEN
        SELECT sas.id INTO v_support_session_id
        FROM public.support_access_sessions sas
        WHERE sas.organization_id = p_organization_id AND sas.super_admin_user_id = p_actor_id
          AND sas.revoked_at IS NULL AND sas.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < sas.valid_until
          AND sas.valid_until <= sas.valid_from + INTERVAL '4 hours'
          AND sas.approved_by <> sas.super_admin_user_id
        ORDER BY sas.id ASC
        LIMIT 1
        FOR SHARE;
        IF v_support_session_id IS NULL THEN
            RAISE EXCEPTION 'Active <=4h non-self-approved support session required for SuperAdmin' USING ERRCODE = '42501';
        END IF;
    END IF;

    IF pg_catalog.cardinality(v_dept_ids_to_lock) > 0 THEN
        PERFORM 1 FROM public.departments d
        WHERE d.organization_id = p_organization_id AND d.id = ANY(v_dept_ids_to_lock)
        ORDER BY d.id ASC FOR SHARE;
    END IF;

    PERFORM 1 FROM public.roles r
    WHERE r.id = ANY(v_role_ids_to_lock)
      AND (r.organization_id = p_organization_id OR (r.role_type = 'SYSTEM' AND r.organization_id IS NULL))
    ORDER BY r.id ASC FOR SHARE;

    IF NOT v_actor_is_super AND p_actor_id < p_target_user_id THEN
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id FOR UPDATE;
    ELSIF NOT v_actor_is_super AND p_actor_id > p_target_user_id THEN
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id FOR UPDATE;
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
    ELSE
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id FOR UPDATE;
    END IF;

    PERFORM 1 FROM public.user_roles ur
    WHERE ur.organization_id = p_organization_id AND ur.user_id = p_target_user_id FOR UPDATE;

    -- Post-lock drift checks
    IF NOT v_actor_is_super THEN
        SELECT om.role_id, om.department_id, om.is_active, om.is_owner
        INTO v_cur_role_id, v_cur_dept_id, v_cur_active, v_cur_is_owner
        FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id;

        IF NOT FOUND OR NOT v_cur_active OR v_cur_role_id IS DISTINCT FROM v_actor_role_id
           OR v_cur_dept_id IS DISTINCT FROM v_actor_dept_id OR v_cur_is_owner IS DISTINCT FROM v_actor_is_owner THEN
            RAISE EXCEPTION 'Concurrent actor context change; retry transaction' USING ERRCODE = '40001';
        END IF;

        v_postlock_actor_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_dept_id);
        IF v_postlock_actor_lin IS NULL THEN
            IF NOT v_actor_is_admin_owner THEN
                RAISE EXCEPTION 'Concurrent actor department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
            END IF;
            v_postlock_actor_lin := ARRAY[]::UUID[];
        END IF;
        IF v_postlock_actor_lin IS DISTINCT FROM v_actor_dept_lineage THEN
            RAISE EXCEPTION 'Concurrent actor department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
        END IF;
    END IF;

    SELECT om.organization_id, om.department_id, om.is_active, om.is_owner
    INTO v_cur_target_org_id, v_cur_target_dept_id, v_cur_target_active, v_cur_target_is_owner
    FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id;

    IF NOT FOUND OR NOT v_cur_target_active OR v_cur_target_org_id IS DISTINCT FROM p_organization_id
       OR v_cur_target_dept_id IS DISTINCT FROM v_target_dept_id THEN
        RAISE EXCEPTION 'Concurrent target membership drift detected; retry transaction' USING ERRCODE = '40001';
    END IF;

    v_postlock_target_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_target_dept_id);
    IF v_postlock_target_lin IS NULL OR v_postlock_target_lin IS DISTINCT FROM v_target_dept_lineage THEN
        RAISE EXCEPTION 'Concurrent target department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
    END IF;

    v_actor_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
    IF NOT ('UserRole.Add' = ANY(v_actor_perms) OR 'UserRole.Edit' = ANY(v_actor_perms)) THEN
        RAISE EXCEPTION 'Forbidden: missing UserRole.Add/Edit' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.roles r
        WHERE r.id = p_role_id AND r.organization_id = p_organization_id
          AND r.role_type = 'CUSTOM' AND r.is_active = true
          AND public.normalize_organization_role_code(r.code) NOT IN ('SUPERADMIN', 'PLATFORMSUPERADMIN')
    ) THEN
        RAISE EXCEPTION 'Target role is invalid, inactive, cross-org, or platform-reserved' USING ERRCODE = '23514';
    END IF;

    -- REV8-02: Prevent unauthorized demotion or reassignment of an organization owner
    IF pg_catalog.coalesce(v_cur_target_is_owner, false) THEN
        RAISE EXCEPTION 'Cannot demote or reassign organization owner role via standard role assignment'
            USING ERRCODE = '42501';
    END IF;

    -- PO-DEC-05 FAIL-CLOSED DEFAULT (UNRESOLVED): Conditional Option B branch in §5.10 (NOT APPROVED)
    IF NOT private.is_assignable_organization_role(p_role_id, p_organization_id) THEN
        RAISE EXCEPTION 'Role assignment blocked pending PO-DEC-05 / admin-role policy' USING ERRCODE = '23514';
    END IF;

    SELECT ur.role_id INTO v_old_role_id
    FROM public.user_roles ur WHERE ur.organization_id = p_organization_id AND ur.user_id = p_target_user_id LIMIT 1;
    IF v_old_role_id = p_role_id THEN
        RETURN pg_catalog.jsonb_build_object('success', true, 'changed', false, 'userId', p_target_user_id, 'roleId', p_role_id);
    END IF;

    v_audit_action := CASE WHEN v_old_role_id IS NULL THEN 'CREATE'::public.audit_action ELSE 'UPDATE'::public.audit_action END;
    v_event_code   := CASE WHEN v_old_role_id IS NULL THEN 'USER_ROLE_ASSIGNED' ELSE 'USER_ROLE_UPDATED' END;

    INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name)
    VALUES (v_txid, 'user_roles', 'rpc_assign_user_role') ON CONFLICT (txid, table_name) DO NOTHING;

    UPDATE public.organization_members
    SET role_id = p_role_id, auth_version = auth_version + 1, updated_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id AND user_id = p_target_user_id;

    INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
    VALUES (p_organization_id, p_target_user_id, p_role_id, p_actor_id)
    ON CONFLICT (organization_id, user_id) DO UPDATE
        SET role_id = EXCLUDED.role_id, assigned_by = EXCLUDED.assigned_by, assigned_at = pg_catalog.clock_timestamp();

    DELETE FROM private.rpc_audit_claims WHERE txid = v_txid AND table_name = 'user_roles';

    IF NOT EXISTS (
        SELECT 1 FROM public.organization_members om
        JOIN public.user_roles ur ON ur.organization_id = om.organization_id AND ur.user_id = om.user_id
        WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id
          AND om.role_id = p_role_id AND ur.role_id = p_role_id
    ) THEN
        RAISE EXCEPTION 'Cross-table role assignment consistency check failed' USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
    VALUES (p_organization_id, v_event_code, 'USER', p_target_user_id);

    INSERT INTO public.audit_logs (
        organization_id, actor_id, actor_name, actor_email, actor_type,
        module_id, entity_type, entity_id, action, event_code, support_session_id,
        old_values, new_values, ip_address, created_at
    ) VALUES (
        p_organization_id, p_actor_id, v_actor_name, v_actor_email, v_actor_type,
        'UserRole', 'user_roles', p_target_user_id::TEXT,
        v_audit_action, v_event_code, v_support_session_id,
        pg_catalog.jsonb_build_object('role_id', v_old_role_id),
        pg_catalog.jsonb_build_object('role_id', p_role_id),
        p_client_ip, pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
    );

    RETURN pg_catalog.jsonb_build_object('success', true, 'changed', true, 'userId', p_target_user_id, 'roleId', p_role_id);
END;
$$;

ALTER FUNCTION public.rpc_assign_user_role(UUID, UUID, UUID, UUID, INET) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_assign_user_role(UUID, UUID, UUID, UUID, INET) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_assign_user_role(UUID, UUID, UUID, UUID, INET) TO service_role;
```

### 5.5 `public.rpc_assign_user_role()` — Phase 8 (`v2`, `V7-REVIEW-07`, `REV8-02`, `REV8-03` & `REV8-05` Fixed — Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Stage:** Unit 5 (Phase 8) | **Signature:** `public.rpc_assign_user_role(UUID, UUID, UUID, UUID, INET DEFAULT NULL) RETURNS JSONB` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Phase 8 — v2, V7-REVIEW-07, REV8-02, REV8-03 & REV8-05 Fixed) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.rpc_assign_user_role(
    p_organization_id UUID,
    p_target_user_id  UUID,
    p_role_id         UUID,
    p_actor_id        UUID,
    p_client_ip       INET DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_txid                    xid8 := pg_catalog.pg_current_xact_id();
    v_eval_ts                 TIMESTAMPTZ;
    v_actor_is_super          BOOLEAN := false;
    v_actor_is_owner          BOOLEAN := false;
    v_actor_is_admin_owner    BOOLEAN := false;
    v_support_session_id      UUID := NULL;
    v_actor_role_id           UUID := NULL;
    v_actor_dept_id           UUID := NULL;
    v_target_dept_id          UUID := NULL;
    v_old_role_id             UUID := NULL;
    v_actor_dept_lineage      UUID[] := ARRAY[]::UUID[];
    v_target_dept_lineage     UUID[] := ARRAY[]::UUID[];
    v_postlock_actor_lin      UUID[] := ARRAY[]::UUID[];
    v_postlock_target_lin     UUID[] := ARRAY[]::UUID[];
    v_auth_delegator_ids      UUID[] := ARRAY[]::UUID[];
    v_postlock_delegator_ids  UUID[] := ARRAY[]::UUID[];
    v_preread_delegator_snap  JSONB := '[]'::jsonb;
    v_postlock_delegator_snap JSONB := '[]'::jsonb;
    v_delegator_dept_ids      UUID[] := ARRAY[]::UUID[];
    v_preread_target_dels     UUID[] := ARRAY[]::UUID[];
    v_postlock_target_dels    UUID[] := ARRAY[]::UUID[];
    v_overflow_invalidation   BOOLEAN := false;
    v_dept_ids_to_lock        UUID[] := ARRAY[]::UUID[];
    v_role_ids_to_lock        UUID[] := ARRAY[]::UUID[];
    v_l4_share_ids            UUID[] := ARRAY[]::UUID[];
    v_l4_update_ids           UUID[] := ARRAY[]::UUID[];
    v_actor_perms             TEXT[];
    v_actor_name              TEXT;
    v_actor_email             TEXT;
    v_actor_type              TEXT;
    v_cur_role_id             UUID;
    v_cur_dept_id             UUID;
    v_cur_active              BOOLEAN;
    v_cur_is_owner            BOOLEAN;
    v_cur_target_org_id       UUID;
    v_cur_target_dept_id      UUID;
    v_cur_target_active       BOOLEAN;
    v_cur_target_is_owner     BOOLEAN;
    v_event_code              VARCHAR(64);
    v_audit_action            public.audit_action;
    v_uid                     UUID;
BEGIN
    IF pg_catalog.coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged RPC is prohibited' USING ERRCODE = '42501';
    END IF;

    SELECT p.is_super_admin, pg_catalog.coalesce(p.full_name, p.email), p.email,
           CASE WHEN p.is_super_admin THEN 'SUPER_ADMIN'
                WHEN p.is_organization_admin THEN 'ADMIN' ELSE 'USER' END
    INTO v_actor_is_super, v_actor_name, v_actor_email, v_actor_type
    FROM public.profiles p WHERE p.id = p_actor_id AND p.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Actor not found or inactive' USING ERRCODE = '42501'; END IF;

    IF NOT v_actor_is_super AND p_actor_id = p_target_user_id THEN
        RAISE EXCEPTION 'Users cannot assign roles to themselves' USING ERRCODE = '42501';
    END IF;

    IF NOT v_actor_is_super THEN
        SELECT om.role_id, om.department_id, om.is_owner
        INTO v_actor_role_id, v_actor_dept_id, v_actor_is_owner
        FROM public.organization_members om
        WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id AND om.is_active = true;
        IF NOT FOUND THEN RAISE EXCEPTION 'Actor is not an active member of organization' USING ERRCODE = '42501'; END IF;

        v_actor_is_admin_owner := pg_catalog.coalesce(v_actor_is_owner, false) OR EXISTS (
            SELECT 1 FROM public.user_roles ur
            JOIN public.roles r ON r.id = ur.role_id AND r.organization_id = p_organization_id
             AND r.role_type = 'CUSTOM' AND r.is_active = true
            WHERE ur.organization_id = p_organization_id AND ur.user_id = p_actor_id
              AND public.normalize_organization_role_code(r.code) IN ('ORGADMIN', 'ORGANIZATIONADMIN')
        );

        v_actor_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_actor_dept_id);
        IF v_actor_dept_lineage IS NULL THEN
            IF NOT v_actor_is_admin_owner THEN
                RAISE EXCEPTION 'Actor department or ancestor department is inactive or invalid' USING ERRCODE = '42501';
            END IF;
            v_actor_dept_lineage := ARRAY[]::UUID[];
        END IF;

        v_eval_ts := pg_catalog.clock_timestamp();

        -- Pre-read snapshot (1 row per active delegation; zero 42P10 error — V7-REVIEW-07)
        SELECT
            pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT snap.delegator_user_id ORDER BY snap.delegator_user_id), ARRAY[]::UUID[]),
            pg_catalog.coalesce(pg_catalog.jsonb_agg(snap.obj ORDER BY snap.delegation_id), '[]'::jsonb)
        INTO v_auth_delegator_ids, v_preread_delegator_snap
        FROM (
            SELECT
                rd.id AS delegation_id,
                rd.delegator_user_id,
                pg_catalog.jsonb_build_object(
                    'delegation_id', rd.id,
                    'delegator_user_id', rd.delegator_user_id,
                    'role_id', rd.role_id,
                    'member_role_id', dom.role_id,
                    'dept_id', dom.department_id,
                    'dept_lineage', pg_catalog.to_jsonb(dlin.lin)
                ) AS obj
            FROM public.role_delegations rd
            JOIN public.organization_members dom
                ON dom.organization_id = p_organization_id AND dom.user_id = rd.delegator_user_id
               AND dom.is_active = true AND dom.role_id = rd.role_id
            JOIN public.profiles dp
                ON dp.id = rd.delegator_user_id AND dp.is_active = true AND dp.is_super_admin = false
            JOIN public.user_roles dur
                ON dur.organization_id = p_organization_id AND dur.user_id = rd.delegator_user_id AND dur.role_id = rd.role_id
            JOIN public.roles dr
                ON dr.id = rd.role_id AND dr.organization_id = p_organization_id AND dr.role_type = 'CUSTOM' AND dr.is_active = true
            CROSS JOIN LATERAL (
                SELECT private.get_valid_active_department_lineage(p_organization_id, dom.department_id) AS lin
            ) dlin
            WHERE rd.organization_id = p_organization_id
              AND rd.delegate_user_id = p_actor_id
              AND rd.revoked_at IS NULL
              AND rd.valid_from <= v_eval_ts
              AND v_eval_ts < rd.valid_until
              AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours'
              AND dlin.lin IS NOT NULL
        ) snap;

        SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT d_id::UUID ORDER BY d_id::UUID), ARRAY[]::UUID[])
        INTO v_delegator_dept_ids
        FROM pg_catalog.jsonb_array_elements(v_preread_delegator_snap) AS elem
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(elem->'dept_lineage') AS d_id;
    END IF;

    SELECT om.department_id, om.role_id INTO v_target_dept_id, v_old_role_id
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id AND om.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target member not found or inactive in organization' USING ERRCODE = 'P0002'; END IF;

    v_target_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_target_dept_id);
    IF v_target_dept_lineage IS NULL THEN
        RAISE EXCEPTION 'Target member department or ancestor department is inactive or invalid' USING ERRCODE = '23514';
    END IF;

    SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT rd.delegate_user_id ORDER BY rd.delegate_user_id), ARRAY[]::UUID[])
    INTO v_preread_target_dels
    FROM public.role_delegations rd
    WHERE rd.organization_id = p_organization_id AND rd.delegator_user_id = p_target_user_id
      AND rd.revoked_at IS NULL AND rd.valid_from <= pg_catalog.clock_timestamp()
      AND pg_catalog.clock_timestamp() < rd.valid_until
      AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours';

    v_overflow_invalidation := (pg_catalog.cardinality(v_preread_target_dels) > 50);

    v_dept_ids_to_lock := ARRAY(
        SELECT DISTINCT d_id FROM pg_catalog.unnest(v_actor_dept_lineage || v_target_dept_lineage || v_delegator_dept_ids) d_id ORDER BY 1
    );
    SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT r_id ORDER BY r_id), ARRAY[]::UUID[])
    INTO v_role_ids_to_lock
    FROM (
        SELECT p_role_id AS r_id
        UNION SELECT v_old_role_id AS r_id WHERE v_old_role_id IS NOT NULL
        UNION SELECT v_actor_role_id AS r_id WHERE v_actor_role_id IS NOT NULL
        UNION SELECT (elem->>'role_id')::UUID AS r_id FROM pg_catalog.jsonb_array_elements(v_preread_delegator_snap) AS elem
    ) all_roles;

    -- L1 -> L1.5 -> L2 -> L3 -> L4 -> L5a -> L5b
    IF v_overflow_invalidation THEN
        PERFORM 1 FROM public.organizations o
        WHERE o.id = p_organization_id AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp()) FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.organizations o
        WHERE o.id = p_organization_id AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp()) FOR SHARE;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'Organization inactive or expired' USING ERRCODE = '42501'; END IF;

    IF v_actor_is_super THEN
        SELECT sas.id INTO v_support_session_id
        FROM public.support_access_sessions sas
        WHERE sas.organization_id = p_organization_id AND sas.super_admin_user_id = p_actor_id
          AND sas.revoked_at IS NULL AND sas.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < sas.valid_until
          AND sas.valid_until <= sas.valid_from + INTERVAL '4 hours'
          AND sas.approved_by <> sas.super_admin_user_id
        ORDER BY sas.id ASC
        LIMIT 1
        FOR SHARE;
        IF v_support_session_id IS NULL THEN
            RAISE EXCEPTION 'Active <=4h non-self-approved support session required for SuperAdmin' USING ERRCODE = '42501';
        END IF;
    END IF;

    IF pg_catalog.cardinality(v_dept_ids_to_lock) > 0 THEN
        PERFORM 1 FROM public.departments d
        WHERE d.organization_id = p_organization_id AND d.id = ANY(v_dept_ids_to_lock)
        ORDER BY d.id ASC FOR SHARE;
    END IF;

    PERFORM 1 FROM public.roles r
    WHERE r.id = ANY(v_role_ids_to_lock)
      AND (r.organization_id = p_organization_id OR (r.role_type = 'SYSTEM' AND r.organization_id IS NULL))
    ORDER BY r.id ASC FOR SHARE;

    v_l4_update_ids := ARRAY[p_target_user_id] || CASE WHEN v_overflow_invalidation THEN ARRAY[]::UUID[] ELSE v_preread_target_dels END;
    v_l4_share_ids  := CASE WHEN v_actor_is_super THEN ARRAY[]::UUID[] ELSE ARRAY[p_actor_id] || v_auth_delegator_ids END;
    FOR v_uid IN SELECT DISTINCT u_id FROM pg_catalog.unnest(v_l4_share_ids || v_l4_update_ids) u_id ORDER BY 1 LOOP
        IF v_uid = ANY(v_l4_update_ids) THEN
            PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = v_uid FOR UPDATE;
        ELSE
            PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = v_uid FOR SHARE;
        END IF;
    END LOOP;

    IF NOT v_actor_is_super THEN
        PERFORM 1 FROM public.role_delegations rd
        WHERE rd.organization_id = p_organization_id AND rd.delegate_user_id = p_actor_id
          AND rd.revoked_at IS NULL AND rd.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < rd.valid_until
          AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours'
        ORDER BY rd.id ASC FOR SHARE;
    END IF;

    FOR v_uid IN SELECT DISTINCT u_id FROM pg_catalog.unnest(ARRAY[p_target_user_id] || v_auth_delegator_ids) u_id ORDER BY 1 LOOP
        IF v_uid = p_target_user_id THEN
            PERFORM 1 FROM public.user_roles ur WHERE ur.organization_id = p_organization_id AND ur.user_id = v_uid FOR UPDATE;
        ELSE
            PERFORM 1 FROM public.user_roles ur WHERE ur.organization_id = p_organization_id AND ur.user_id = v_uid FOR SHARE;
        END IF;
    END LOOP;

    -- Post-lock symmetric verification
    IF NOT v_actor_is_super THEN
        SELECT om.role_id, om.department_id, om.is_active, om.is_owner
        INTO v_cur_role_id, v_cur_dept_id, v_cur_active, v_cur_is_owner
        FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id;

        IF NOT FOUND OR NOT v_cur_active OR v_cur_role_id IS DISTINCT FROM v_actor_role_id
           OR v_cur_dept_id IS DISTINCT FROM v_actor_dept_id OR v_cur_is_owner IS DISTINCT FROM v_actor_is_owner THEN
            RAISE EXCEPTION 'Concurrent actor context change; retry transaction' USING ERRCODE = '40001';
        END IF;

        v_postlock_actor_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_dept_id);
        IF v_postlock_actor_lin IS NULL THEN
            IF NOT v_actor_is_admin_owner THEN
                RAISE EXCEPTION 'Concurrent actor department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
            END IF;
            v_postlock_actor_lin := ARRAY[]::UUID[];
        END IF;
        IF v_postlock_actor_lin IS DISTINCT FROM v_actor_dept_lineage THEN
            RAISE EXCEPTION 'Concurrent actor department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
        END IF;

        v_eval_ts := pg_catalog.clock_timestamp();

        SELECT
            pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT snap.delegator_user_id ORDER BY snap.delegator_user_id), ARRAY[]::UUID[]),
            pg_catalog.coalesce(pg_catalog.jsonb_agg(snap.obj ORDER BY snap.delegation_id), '[]'::jsonb)
        INTO v_postlock_delegator_ids, v_postlock_delegator_snap
        FROM (
            SELECT
                rd.id AS delegation_id,
                rd.delegator_user_id,
                pg_catalog.jsonb_build_object(
                    'delegation_id', rd.id,
                    'delegator_user_id', rd.delegator_user_id,
                    'role_id', rd.role_id,
                    'member_role_id', dom.role_id,
                    'dept_id', dom.department_id,
                    'dept_lineage', pg_catalog.to_jsonb(dlin.lin)
                ) AS obj
            FROM public.role_delegations rd
            JOIN public.organization_members dom
                ON dom.organization_id = p_organization_id AND dom.user_id = rd.delegator_user_id
               AND dom.is_active = true AND dom.role_id = rd.role_id
            JOIN public.profiles dp
                ON dp.id = rd.delegator_user_id AND dp.is_active = true AND dp.is_super_admin = false
            JOIN public.user_roles dur
                ON dur.organization_id = p_organization_id AND dur.user_id = rd.delegator_user_id AND dur.role_id = rd.role_id
            JOIN public.roles dr
                ON dr.id = rd.role_id AND dr.organization_id = p_organization_id AND dr.role_type = 'CUSTOM' AND dr.is_active = true
            CROSS JOIN LATERAL (
                SELECT private.get_valid_active_department_lineage(p_organization_id, dom.department_id) AS lin
            ) dlin
            WHERE rd.organization_id = p_organization_id
              AND rd.delegate_user_id = p_actor_id
              AND rd.revoked_at IS NULL
              AND rd.valid_from <= v_eval_ts
              AND v_eval_ts < rd.valid_until
              AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours'
              AND dlin.lin IS NOT NULL
        ) snap;

        IF v_postlock_delegator_ids IS DISTINCT FROM v_auth_delegator_ids
           OR v_postlock_delegator_snap IS DISTINCT FROM v_preread_delegator_snap THEN
            RAISE EXCEPTION 'Concurrent incoming delegator context or lineage drift detected; retry transaction' USING ERRCODE = '40001';
        END IF;
    END IF;

    SELECT om.organization_id, om.department_id, om.is_active, om.is_owner
    INTO v_cur_target_org_id, v_cur_target_dept_id, v_cur_target_active, v_cur_target_is_owner
    FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id;

    IF NOT FOUND OR NOT v_cur_target_active OR v_cur_target_org_id IS DISTINCT FROM p_organization_id
       OR v_cur_target_dept_id IS DISTINCT FROM v_target_dept_id THEN
        RAISE EXCEPTION 'Concurrent target membership drift detected; retry transaction' USING ERRCODE = '40001';
    END IF;

    v_postlock_target_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_target_dept_id);
    IF v_postlock_target_lin IS NULL OR v_postlock_target_lin IS DISTINCT FROM v_target_dept_lineage THEN
        RAISE EXCEPTION 'Concurrent target department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
    END IF;

    IF NOT v_overflow_invalidation THEN
        SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT rd.delegate_user_id ORDER BY rd.delegate_user_id), ARRAY[]::UUID[])
        INTO v_postlock_target_dels
        FROM public.role_delegations rd
        WHERE rd.organization_id = p_organization_id AND rd.delegator_user_id = p_target_user_id
          AND rd.revoked_at IS NULL AND rd.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < rd.valid_until
          AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours';

        IF EXISTS (
            SELECT 1 FROM pg_catalog.unnest(v_postlock_target_dels) pd(uid)
            WHERE NOT (pd.uid = ANY(v_preread_target_dels))
        ) THEN
            RAISE EXCEPTION 'Concurrent target outgoing delegation drift detected; retry transaction' USING ERRCODE = '40001';
        END IF;
    END IF;

    v_actor_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
    IF NOT ('UserRole.Add' = ANY(v_actor_perms) OR 'UserRole.Edit' = ANY(v_actor_perms)) THEN
        RAISE EXCEPTION 'Forbidden: missing UserRole.Add/Edit' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.roles r
        WHERE r.id = p_role_id AND r.organization_id = p_organization_id
          AND r.role_type = 'CUSTOM' AND r.is_active = true
          AND public.normalize_organization_role_code(r.code) NOT IN ('SUPERADMIN', 'PLATFORMSUPERADMIN')
    ) THEN
        RAISE EXCEPTION 'Target role is invalid, inactive, cross-org, or platform-reserved' USING ERRCODE = '23514';
    END IF;

    -- REV8-02: Prevent unauthorized demotion or reassignment of an organization owner
    IF pg_catalog.coalesce(v_cur_target_is_owner, false) THEN
        RAISE EXCEPTION 'Cannot demote or reassign organization owner role via standard role assignment'
            USING ERRCODE = '42501';
    END IF;

    -- PO-DEC-05 FAIL-CLOSED DEFAULT (UNRESOLVED): Conditional Option B branch in §5.10 (NOT APPROVED)
    IF NOT private.is_assignable_organization_role(p_role_id, p_organization_id) THEN
        RAISE EXCEPTION 'Role assignment blocked pending PO-DEC-05 / admin-role policy' USING ERRCODE = '23514';
    END IF;

    SELECT ur.role_id INTO v_old_role_id
    FROM public.user_roles ur WHERE ur.organization_id = p_organization_id AND ur.user_id = p_target_user_id LIMIT 1;
    IF v_old_role_id = p_role_id THEN
        RETURN pg_catalog.jsonb_build_object('success', true, 'changed', false, 'userId', p_target_user_id, 'roleId', p_role_id);
    END IF;

    v_audit_action := CASE WHEN v_old_role_id IS NULL THEN 'CREATE'::public.audit_action ELSE 'UPDATE'::public.audit_action END;
    v_event_code   := CASE WHEN v_old_role_id IS NULL THEN 'USER_ROLE_ASSIGNED' ELSE 'USER_ROLE_UPDATED' END;

    INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name)
    VALUES (v_txid, 'user_roles', 'rpc_assign_user_role') ON CONFLICT (txid, table_name) DO NOTHING;

    UPDATE public.organization_members
    SET role_id = p_role_id, auth_version = auth_version + 1, updated_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id AND user_id = p_target_user_id;

    INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
    VALUES (p_organization_id, p_target_user_id, p_role_id, p_actor_id)
    ON CONFLICT (organization_id, user_id) DO UPDATE
        SET role_id = EXCLUDED.role_id, assigned_by = EXCLUDED.assigned_by, assigned_at = pg_catalog.clock_timestamp();

    DELETE FROM private.rpc_audit_claims WHERE txid = v_txid AND table_name = 'user_roles';

    IF NOT EXISTS (
        SELECT 1 FROM public.organization_members om
        JOIN public.user_roles ur ON ur.organization_id = om.organization_id AND ur.user_id = om.user_id
        WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id
          AND om.role_id = p_role_id AND ur.role_id = p_role_id
    ) THEN
        RAISE EXCEPTION 'Cross-table role assignment consistency check failed' USING ERRCODE = '23514';
    END IF;

    IF v_overflow_invalidation THEN
        INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name)
        VALUES (v_txid, 'organizations', 'rpc_assign_user_role') ON CONFLICT (txid, table_name) DO NOTHING;

        UPDATE public.organizations
        SET auth_version = auth_version + 1, delegation_epoch = delegation_epoch + 1, updated_at = pg_catalog.clock_timestamp()
        WHERE id = p_organization_id;

        DELETE FROM private.rpc_audit_claims WHERE txid = v_txid AND table_name = 'organizations';

        INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
        VALUES (p_organization_id, 'DELEGATION_OVERFLOW_INVALIDATION', 'ORGANIZATION', p_organization_id);
    ELSIF pg_catalog.cardinality(v_preread_target_dels) > 0 THEN
        UPDATE public.organization_members
        SET auth_version = auth_version + 1, updated_at = pg_catalog.clock_timestamp()
        WHERE organization_id = p_organization_id AND user_id = ANY(v_preread_target_dels);

        INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
        SELECT p_organization_id, 'DELEGATOR_ROLE_CHANGED', 'USER', d_uid
        FROM pg_catalog.unnest(v_preread_target_dels) d_uid;
    END IF;

    INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
    VALUES (p_organization_id, v_event_code, 'USER', p_target_user_id);

    INSERT INTO public.audit_logs (
        organization_id, actor_id, actor_name, actor_email, actor_type,
        module_id, entity_type, entity_id, action, event_code, support_session_id,
        old_values, new_values, ip_address, created_at
    ) VALUES (
        p_organization_id, p_actor_id, v_actor_name, v_actor_email, v_actor_type,
        'UserRole', 'user_roles', p_target_user_id::TEXT,
        v_audit_action, v_event_code, v_support_session_id,
        pg_catalog.jsonb_build_object('role_id', v_old_role_id),
        pg_catalog.jsonb_build_object('role_id', p_role_id, 'overflow_invalidation', v_overflow_invalidation),
        p_client_ip, pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
    );

    RETURN pg_catalog.jsonb_build_object(
        'success', true, 'changed', true, 'userId', p_target_user_id,
        'roleId', p_role_id, 'overflowInvalidation', v_overflow_invalidation
    );
END;
$$;

ALTER FUNCTION public.rpc_assign_user_role(UUID, UUID, UUID, UUID, INET) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_assign_user_role(UUID, UUID, UUID, UUID, INET) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_assign_user_role(UUID, UUID, UUID, UUID, INET) TO service_role;
```

### 5.6 `public.organization_delegation_graph_locks` & `public.rpc_create_role_delegation()` — Phase 8 (Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Graph Lock Table:** `public.organization_delegation_graph_locks` (`L1.25 FOR UPDATE`, `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role;`) + `AFTER INSERT` init trigger on `public.organizations`.
- **RPC Signature:** `public.rpc_create_role_delegation(UUID, UUID, UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT DEFAULT NULL, INET DEFAULT NULL) RETURNS JSONB` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Phase 8 — L1.25 Graph Lock + Active Lineage + ADR-004 + L5b Lock) — STATICALLY REVIEWED — NOT EXECUTED
CREATE TABLE IF NOT EXISTS public.organization_delegation_graph_locks (
    organization_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

INSERT INTO public.organization_delegation_graph_locks (organization_id)
SELECT o.id FROM public.organizations o
ON CONFLICT (organization_id) DO NOTHING;

ALTER TABLE public.organization_delegation_graph_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_delegation_graph_locks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organization_delegation_graph_locks FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_init_org_delegation_graph_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    INSERT INTO public.organization_delegation_graph_locks (organization_id)
    VALUES (NEW.id) ON CONFLICT (organization_id) DO NOTHING;
    RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_init_org_delegation_graph_lock() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_init_org_delegation_graph_lock() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_init_org_delegation_graph_lock ON public.organizations;
CREATE TRIGGER trg_init_org_delegation_graph_lock
    AFTER INSERT ON public.organizations
    FOR EACH ROW EXECUTE FUNCTION public.fn_init_org_delegation_graph_lock();

CREATE OR REPLACE FUNCTION public.rpc_create_role_delegation(
    p_organization_id   UUID,
    p_delegator_user_id UUID,
    p_delegate_user_id  UUID,
    p_role_id           UUID,
    p_valid_from        TIMESTAMPTZ,
    p_valid_until       TIMESTAMPTZ,
    p_notes             TEXT DEFAULT NULL,
    p_client_ip         INET DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_delegation_id          UUID;
    v_delegator_is_super     BOOLEAN := false;
    v_delegate_is_super      BOOLEAN := false;
    v_delegator_name         TEXT;
    v_delegator_email        TEXT;
    v_delegator_type         TEXT;
    v_delegator_role_id      UUID := NULL;
    v_delegator_dept_id      UUID := NULL;
    v_delegate_dept_id       UUID := NULL;
    v_delegator_dept_lin     UUID[] := ARRAY[]::UUID[];
    v_delegate_dept_lin      UUID[] := ARRAY[]::UUID[];
    v_postlock_delegator_lin UUID[] := ARRAY[]::UUID[];
    v_postlock_delegate_lin  UUID[] := ARRAY[]::UUID[];
    v_dept_ids_to_lock       UUID[] := ARRAY[]::UUID[];
    v_cur_role_id            UUID;
    v_cur_dept_id            UUID;
    v_cur_active             BOOLEAN;
    v_cur_del_dept_id        UUID;
    v_cur_del_active         BOOLEAN;
    v_active_count           INT := 0;
    v_has_cycle              BOOLEAN := false;
BEGIN
    IF pg_catalog.coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged RPC is prohibited' USING ERRCODE = '42501';
    END IF;

    IF p_organization_id IS NULL OR p_delegator_user_id IS NULL OR p_delegate_user_id IS NULL OR p_role_id IS NULL THEN
        RAISE EXCEPTION 'Missing required delegation parameters' USING ERRCODE = '22023';
    END IF;
    IF p_delegator_user_id = p_delegate_user_id THEN
        RAISE EXCEPTION 'Self-delegation is prohibited' USING ERRCODE = '23514';
    END IF;
    IF p_valid_from IS NULL OR p_valid_until IS NULL OR p_valid_until <= p_valid_from THEN
        RAISE EXCEPTION 'Delegation valid_until must be strictly after valid_from' USING ERRCODE = '23514';
    END IF;
    IF p_valid_until > p_valid_from + INTERVAL '720 hours' THEN
        RAISE EXCEPTION 'Delegation duration exceeds 720-hour (30-day) maximum (ADR-013)' USING ERRCODE = '23514';
    END IF;
    IF p_valid_until <= pg_catalog.clock_timestamp() THEN
        RAISE EXCEPTION 'Delegation valid_until must be in the future' USING ERRCODE = '23514';
    END IF;

    SELECT p.is_super_admin, pg_catalog.coalesce(p.full_name, p.email), p.email,
           CASE WHEN p.is_organization_admin THEN 'ADMIN' ELSE 'USER' END
    INTO v_delegator_is_super, v_delegator_name, v_delegator_email, v_delegator_type
    FROM public.profiles p WHERE p.id = p_delegator_user_id AND p.is_active = true;
    IF NOT FOUND OR v_delegator_is_super THEN
        RAISE EXCEPTION 'Delegator not found, inactive, or SuperAdmin' USING ERRCODE = '42501';
    END IF;

    SELECT p.is_super_admin INTO v_delegate_is_super
    FROM public.profiles p WHERE p.id = p_delegate_user_id AND p.is_active = true;
    IF NOT FOUND OR v_delegate_is_super THEN
        RAISE EXCEPTION 'Delegate not found, inactive, or SuperAdmin' USING ERRCODE = '23514';
    END IF;

    SELECT om.role_id, om.department_id INTO v_delegator_role_id, v_delegator_dept_id
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id AND om.user_id = p_delegator_user_id AND om.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Delegator is not an active member of organization' USING ERRCODE = '42501'; END IF;

    SELECT om.department_id INTO v_delegate_dept_id
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id AND om.user_id = p_delegate_user_id AND om.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Delegate is not an active member of organization' USING ERRCODE = 'P0002'; END IF;

    -- REV8-03 (ADR-004): Departmentless delegator cannot delegate operational roles
    IF v_delegator_dept_id IS NULL THEN
        RAISE EXCEPTION 'Departmentless members cannot delegate roles (ADR-004)' USING ERRCODE = '42501';
    END IF;

    v_delegator_dept_lin := private.get_valid_active_department_lineage(p_organization_id, v_delegator_dept_id);
    IF v_delegator_dept_lin IS NULL THEN
        RAISE EXCEPTION 'Delegator department or ancestor department is inactive or invalid' USING ERRCODE = '42501';
    END IF;

    v_delegate_dept_lin := private.get_valid_active_department_lineage(p_organization_id, v_delegate_dept_id);
    IF v_delegate_dept_lin IS NULL THEN
        RAISE EXCEPTION 'Delegate department or ancestor department is inactive or invalid' USING ERRCODE = '23514';
    END IF;

    v_dept_ids_to_lock := ARRAY(
        SELECT DISTINCT d_id FROM pg_catalog.unnest(v_delegator_dept_lin || v_delegate_dept_lin) d_id ORDER BY 1
    );

    -- L1: Organization FOR SHARE
    PERFORM 1 FROM public.organizations o
    WHERE o.id = p_organization_id AND o.status = 'Active'
      AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp()) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Organization inactive or expired' USING ERRCODE = '42501'; END IF;

    -- L1.25: Organization-scoped delegation graph serialization lock (FOR UPDATE)
    PERFORM 1 FROM public.organization_delegation_graph_locks gl
    WHERE gl.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Organization delegation graph lock row missing' USING ERRCODE = '23503'; END IF;

    -- L2: Delegator + Delegate active department lineages FOR SHARE (ascending UUID)
    IF pg_catalog.cardinality(v_dept_ids_to_lock) > 0 THEN
        PERFORM 1 FROM public.departments d
        WHERE d.organization_id = p_organization_id AND d.id = ANY(v_dept_ids_to_lock)
        ORDER BY d.id ASC FOR SHARE;
    END IF;

    -- L3: Target delegated role FOR SHARE + strict assignable-role policy (blocks ORG_ADMIN & platform roles)
    PERFORM 1 FROM public.roles r
    WHERE r.id = p_role_id AND r.organization_id = p_organization_id FOR SHARE;
    IF NOT FOUND OR NOT private.is_assignable_organization_role(p_role_id, p_organization_id) THEN
        RAISE EXCEPTION 'Delegated role is not an assignable custom organization role (admin and platform roles cannot be delegated)'
            USING ERRCODE = '23514';
    END IF;

    -- L4: Delegator (FOR SHARE) and Delegate (FOR UPDATE) in deterministic ascending user_id order
    IF p_delegator_user_id < p_delegate_user_id THEN
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_delegator_user_id FOR SHARE;
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_delegate_user_id FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_delegate_user_id FOR UPDATE;
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_delegator_user_id FOR SHARE;
    END IF;

    -- L5b: Lock delegator user_roles FOR SHARE
    PERFORM 1 FROM public.user_roles ur
    WHERE ur.organization_id = p_organization_id AND ur.user_id = p_delegator_user_id FOR SHARE;

    -- Post-lock delegator + delegate context & active ancestor-lineage drift checks (40001)
    SELECT om.role_id, om.department_id, om.is_active INTO v_cur_role_id, v_cur_dept_id, v_cur_active
    FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_delegator_user_id;
    IF NOT FOUND OR NOT v_cur_active
       OR v_cur_role_id IS DISTINCT FROM v_delegator_role_id
       OR v_cur_dept_id IS DISTINCT FROM v_delegator_dept_id THEN
        RAISE EXCEPTION 'Concurrent delegator context drift detected; retry transaction' USING ERRCODE = '40001';
    END IF;

    v_postlock_delegator_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_dept_id);
    IF v_postlock_delegator_lin IS NULL OR v_postlock_delegator_lin IS DISTINCT FROM v_delegator_dept_lin THEN
        RAISE EXCEPTION 'Concurrent delegator department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
    END IF;

    SELECT om.department_id, om.is_active INTO v_cur_del_dept_id, v_cur_del_active
    FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_delegate_user_id;
    IF NOT FOUND OR NOT v_cur_del_active OR v_cur_del_dept_id IS DISTINCT FROM v_delegate_dept_id THEN
        RAISE EXCEPTION 'Concurrent delegate membership drift detected; retry transaction' USING ERRCODE = '40001';
    END IF;

    v_postlock_delegate_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_del_dept_id);
    IF v_postlock_delegate_lin IS NULL OR v_postlock_delegate_lin IS DISTINCT FROM v_delegate_dept_lin THEN
        RAISE EXCEPTION 'Concurrent delegate department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
    END IF;

    -- Depth=1 enforcement: Delegator MUST hold p_role_id directly in user_roles
    IF NOT EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.organization_id = p_organization_id AND ur.user_id = p_delegator_user_id AND ur.role_id = p_role_id
    ) THEN
        RAISE EXCEPTION 'Delegator does not directly hold the specified role (re-delegation prohibited)' USING ERRCODE = '42501';
    END IF;

    -- Duplicate active delegation prevention
    IF EXISTS (
        SELECT 1 FROM public.role_delegations rd
        WHERE rd.organization_id = p_organization_id
          AND rd.delegator_user_id = p_delegator_user_id
          AND rd.delegate_user_id = p_delegate_user_id
          AND rd.role_id = p_role_id
          AND rd.revoked_at IS NULL
          AND rd.valid_until > pg_catalog.clock_timestamp()
    ) THEN
        RAISE EXCEPTION 'An active delegation already exists for this delegator, delegate, and role' USING ERRCODE = '23505';
    END IF;

    -- Per-delegator active cap (<= 25)
    SELECT pg_catalog.count(*) INTO v_active_count
    FROM public.role_delegations rd
    WHERE rd.organization_id = p_organization_id
      AND rd.delegator_user_id = p_delegator_user_id
      AND rd.revoked_at IS NULL
      AND rd.valid_until > pg_catalog.clock_timestamp();
    IF v_active_count >= 25 THEN
        RAISE EXCEPTION 'Active delegation limit (25) exceeded for delegator' USING ERRCODE = '23514';
    END IF;

    -- Post-L1.25 cycle prevention (fresh READ COMMITTED snapshot observes all prior committed edges)
    WITH RECURSIVE graph AS (
        SELECT rd.delegate_user_id AS next_user_id, ARRAY[p_delegate_user_id, rd.delegate_user_id] AS visited
        FROM public.role_delegations rd
        WHERE rd.organization_id = p_organization_id
          AND rd.delegator_user_id = p_delegate_user_id
          AND rd.revoked_at IS NULL
          AND rd.valid_until > pg_catalog.clock_timestamp()
        UNION ALL
        SELECT rd.delegate_user_id, g.visited || rd.delegate_user_id
        FROM public.role_delegations rd
        JOIN graph g ON g.next_user_id = rd.delegator_user_id
        WHERE rd.organization_id = p_organization_id
          AND rd.revoked_at IS NULL
          AND rd.valid_until > pg_catalog.clock_timestamp()
          AND NOT (rd.delegate_user_id = ANY(g.visited))
    )
    SELECT EXISTS (SELECT 1 FROM graph WHERE next_user_id = p_delegator_user_id) INTO v_has_cycle;
    IF v_has_cycle THEN
        RAISE EXCEPTION 'Delegation cycle detected and prohibited' USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.role_delegations (
        organization_id, delegator_user_id, delegate_user_id, role_id,
        valid_from, valid_until, notes, created_by
    ) VALUES (
        p_organization_id, p_delegator_user_id, p_delegate_user_id, p_role_id,
        p_valid_from, p_valid_until, p_notes, p_delegator_user_id
    ) RETURNING id INTO v_delegation_id;

    UPDATE public.organization_members
    SET auth_version = auth_version + 1, updated_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id AND user_id = p_delegate_user_id;

    INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
    VALUES (p_organization_id, 'DELEGATION_CREATED', 'USER', p_delegate_user_id);

    INSERT INTO public.audit_logs (
        organization_id, actor_id, actor_name, actor_email, actor_type,
        module_id, entity_type, entity_id, action, event_code, support_session_id,
        old_values, new_values, ip_address, created_at
    ) VALUES (
        p_organization_id, p_delegator_user_id, v_delegator_name, v_delegator_email, v_delegator_type,
        'RoleDelegation', 'role_delegations', v_delegation_id::TEXT,
        'CREATE'::public.audit_action, 'DELEGATION_CREATED', NULL,
        NULL,
        pg_catalog.jsonb_build_object(
            'delegate_user_id', p_delegate_user_id,
            'role_id', p_role_id,
            'valid_from', p_valid_from,
            'valid_until', p_valid_until
        ),
        p_client_ip, pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
    );

    RETURN pg_catalog.jsonb_build_object('success', true, 'delegationId', v_delegation_id);
END;
$$;

ALTER FUNCTION public.rpc_create_role_delegation(UUID, UUID, UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INET) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_create_role_delegation(UUID, UUID, UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INET) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_role_delegation(UUID, UUID, UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INET) TO service_role;
```

### 5.7 `public.rpc_revoke_role_delegation()` — Phase 8 (`V7-REVIEW-07`, `REV8-03` & `REV8-05` Fixed — Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Signature:** `public.rpc_revoke_role_delegation(UUID, UUID, UUID, TEXT DEFAULT NULL, INET DEFAULT NULL) RETURNS JSONB` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Phase 8 — V7-REVIEW-07, REV8-03 & REV8-05 Fixed) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.rpc_revoke_role_delegation(
    p_organization_id UUID,
    p_delegation_id   UUID,
    p_actor_id        UUID,
    p_reason          TEXT DEFAULT NULL,
    p_client_ip       INET DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_eval_ts                 TIMESTAMPTZ;
    v_actor_is_super          BOOLEAN := false;
    v_actor_is_owner          BOOLEAN := false;
    v_actor_is_admin_owner    BOOLEAN := false;
    v_support_session_id      UUID := NULL;
    v_actor_role_id           UUID := NULL;
    v_actor_dept_id           UUID := NULL;
    v_actor_dept_lineage      UUID[] := ARRAY[]::UUID[];
    v_postlock_actor_lin      UUID[] := ARRAY[]::UUID[];
    v_auth_delegator_ids      UUID[] := ARRAY[]::UUID[];
    v_postlock_delegator_ids  UUID[] := ARRAY[]::UUID[];
    v_preread_delegator_snap  JSONB := '[]'::jsonb;
    v_postlock_delegator_snap JSONB := '[]'::jsonb;
    v_delegator_dept_ids      UUID[] := ARRAY[]::UUID[];
    v_auth_dept_ids           UUID[] := ARRAY[]::UUID[];
    v_auth_role_ids           UUID[] := ARRAY[]::UUID[];
    v_l4_share_ids            UUID[] := ARRAY[]::UUID[];
    v_actor_perms             TEXT[];
    v_actor_name              TEXT;
    v_actor_email             TEXT;
    v_actor_type              TEXT;
    v_cur_role_id             UUID;
    v_cur_dept_id             UUID;
    v_cur_active              BOOLEAN;
    v_del_rec                 public.role_delegations%ROWTYPE;
    v_uid                     UUID;
BEGIN
    IF pg_catalog.coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged RPC is prohibited' USING ERRCODE = '42501';
    END IF;

    IF p_organization_id IS NULL OR p_delegation_id IS NULL OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'Missing required revocation parameters' USING ERRCODE = '22023';
    END IF;

    SELECT p.is_super_admin, pg_catalog.coalesce(p.full_name, p.email), p.email,
           CASE WHEN p.is_super_admin THEN 'SUPER_ADMIN'
                WHEN p.is_organization_admin THEN 'ADMIN' ELSE 'USER' END
    INTO v_actor_is_super, v_actor_name, v_actor_email, v_actor_type
    FROM public.profiles p WHERE p.id = p_actor_id AND p.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Actor not found or inactive' USING ERRCODE = '42501'; END IF;

    SELECT rd.* INTO v_del_rec
    FROM public.role_delegations rd
    WHERE rd.id = p_delegation_id AND rd.organization_id = p_organization_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Delegation not found in organization' USING ERRCODE = 'P0002'; END IF;

    IF NOT v_actor_is_super THEN
        SELECT om.role_id, om.department_id, om.is_owner INTO v_actor_role_id, v_actor_dept_id, v_actor_is_owner
        FROM public.organization_members om
        WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id AND om.is_active = true;
        IF NOT FOUND THEN RAISE EXCEPTION 'Actor is not an active member of organization' USING ERRCODE = '42501'; END IF;

        v_actor_is_admin_owner := pg_catalog.coalesce(v_actor_is_owner, false) OR EXISTS (
            SELECT 1 FROM public.user_roles ur
            JOIN public.roles r ON r.id = ur.role_id AND r.organization_id = p_organization_id
             AND r.role_type = 'CUSTOM' AND r.is_active = true
            WHERE ur.organization_id = p_organization_id AND ur.user_id = p_actor_id
              AND public.normalize_organization_role_code(r.code) IN ('ORGADMIN', 'ORGANIZATIONADMIN')
        );

        v_actor_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_actor_dept_id);
        IF v_actor_dept_lineage IS NULL THEN
            IF NOT v_actor_is_admin_owner THEN
                RAISE EXCEPTION 'Actor department or ancestor department is inactive or invalid' USING ERRCODE = '42501';
            END IF;
            v_actor_dept_lineage := ARRAY[]::UUID[];
        END IF;

        v_eval_ts := pg_catalog.clock_timestamp();

        -- Pre-read snapshot (1 row per active delegation; zero 42P10 error — V7-REVIEW-07)
        SELECT
            pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT snap.delegator_user_id ORDER BY snap.delegator_user_id), ARRAY[]::UUID[]),
            pg_catalog.coalesce(pg_catalog.jsonb_agg(snap.obj ORDER BY snap.delegation_id), '[]'::jsonb)
        INTO v_auth_delegator_ids, v_preread_delegator_snap
        FROM (
            SELECT
                rd.id AS delegation_id,
                rd.delegator_user_id,
                pg_catalog.jsonb_build_object(
                    'delegation_id', rd.id,
                    'delegator_user_id', rd.delegator_user_id,
                    'role_id', rd.role_id,
                    'member_role_id', dom.role_id,
                    'dept_id', dom.department_id,
                    'dept_lineage', pg_catalog.to_jsonb(dlin.lin)
                ) AS obj
            FROM public.role_delegations rd
            JOIN public.organization_members dom
                ON dom.organization_id = p_organization_id AND dom.user_id = rd.delegator_user_id
               AND dom.is_active = true AND dom.role_id = rd.role_id
            JOIN public.profiles dp
                ON dp.id = rd.delegator_user_id AND dp.is_active = true AND dp.is_super_admin = false
            JOIN public.user_roles dur
                ON dur.organization_id = p_organization_id AND dur.user_id = rd.delegator_user_id AND dur.role_id = rd.role_id
            JOIN public.roles dr
                ON dr.id = rd.role_id AND dr.organization_id = p_organization_id AND dr.role_type = 'CUSTOM' AND dr.is_active = true
            CROSS JOIN LATERAL (
                SELECT private.get_valid_active_department_lineage(p_organization_id, dom.department_id) AS lin
            ) dlin
            WHERE rd.organization_id = p_organization_id
              AND rd.delegate_user_id = p_actor_id
              AND rd.revoked_at IS NULL
              AND rd.valid_from <= v_eval_ts
              AND v_eval_ts < rd.valid_until
              AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours'
              AND dlin.lin IS NOT NULL
        ) snap;

        SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT d_id::UUID ORDER BY d_id::UUID), ARRAY[]::UUID[])
        INTO v_delegator_dept_ids
        FROM pg_catalog.jsonb_array_elements(v_preread_delegator_snap) AS elem
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(elem->'dept_lineage') AS d_id;

        v_auth_dept_ids := ARRAY(
            SELECT DISTINCT d_id FROM pg_catalog.unnest(v_actor_dept_lineage || v_delegator_dept_ids) d_id ORDER BY 1
        );

        SELECT pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT r_id ORDER BY r_id), ARRAY[]::UUID[])
        INTO v_auth_role_ids
        FROM (
            SELECT v_actor_role_id AS r_id WHERE v_actor_role_id IS NOT NULL
            UNION
            SELECT (elem->>'role_id')::UUID AS r_id FROM pg_catalog.jsonb_array_elements(v_preread_delegator_snap) AS elem
        ) all_roles;
    END IF;

    -- L1 -> L1.25 -> L1.5 -> L2 -> L3 -> L4 -> L5a -> L5b
    PERFORM 1 FROM public.organizations o
    WHERE o.id = p_organization_id AND o.status = 'Active'
      AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp()) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Organization inactive or expired' USING ERRCODE = '42501'; END IF;

    PERFORM 1 FROM public.organization_delegation_graph_locks gl
    WHERE gl.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Organization delegation graph lock row missing' USING ERRCODE = '23503'; END IF;

    IF v_actor_is_super THEN
        SELECT sas.id INTO v_support_session_id
        FROM public.support_access_sessions sas
        WHERE sas.organization_id = p_organization_id AND sas.super_admin_user_id = p_actor_id
          AND sas.revoked_at IS NULL AND sas.valid_from <= pg_catalog.clock_timestamp()
          AND pg_catalog.clock_timestamp() < sas.valid_until
          AND sas.valid_until <= sas.valid_from + INTERVAL '4 hours'
          AND sas.approved_by <> sas.super_admin_user_id
        ORDER BY sas.id ASC
        LIMIT 1
        FOR SHARE;
        IF v_support_session_id IS NULL THEN
            RAISE EXCEPTION 'Active <=4h non-self-approved support session required for SuperAdmin' USING ERRCODE = '42501';
        END IF;
    END IF;

    IF pg_catalog.cardinality(v_auth_dept_ids) > 0 THEN
        PERFORM 1 FROM public.departments d
        WHERE d.organization_id = p_organization_id AND d.id = ANY(v_auth_dept_ids)
        ORDER BY d.id ASC FOR SHARE;
    END IF;

    IF pg_catalog.cardinality(v_auth_role_ids) > 0 THEN
        PERFORM 1 FROM public.roles r
        WHERE r.id = ANY(v_auth_role_ids)
          AND (r.organization_id = p_organization_id OR (r.role_type = 'SYSTEM' AND r.organization_id IS NULL))
        ORDER BY r.id ASC FOR SHARE;
    END IF;

    v_l4_share_ids := CASE WHEN v_actor_is_super THEN ARRAY[]::UUID[] ELSE ARRAY[p_actor_id] || v_auth_delegator_ids END;
    FOR v_uid IN SELECT DISTINCT u_id FROM pg_catalog.unnest(v_l4_share_ids || ARRAY[v_del_rec.delegate_user_id]) u_id ORDER BY 1 LOOP
        IF v_uid = v_del_rec.delegate_user_id THEN
            PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = v_uid FOR UPDATE;
        ELSE
            PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = v_uid FOR SHARE;
        END IF;
    END LOOP;

    IF NOT v_actor_is_super THEN
        PERFORM 1 FROM public.role_delegations rd
        WHERE rd.organization_id = p_organization_id AND rd.delegate_user_id = p_actor_id
          AND rd.id < p_delegation_id AND rd.revoked_at IS NULL
        ORDER BY rd.id ASC FOR SHARE;
    END IF;
    SELECT rd.* INTO v_del_rec
    FROM public.role_delegations rd
    WHERE rd.id = p_delegation_id AND rd.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Delegation not found in organization' USING ERRCODE = 'P0002'; END IF;
    IF NOT v_actor_is_super THEN
        PERFORM 1 FROM public.role_delegations rd
        WHERE rd.organization_id = p_organization_id AND rd.delegate_user_id = p_actor_id
          AND rd.id > p_delegation_id AND rd.revoked_at IS NULL
        ORDER BY rd.id ASC FOR SHARE;

        IF pg_catalog.cardinality(v_auth_delegator_ids) > 0 THEN
            PERFORM 1 FROM public.user_roles dur
            WHERE dur.organization_id = p_organization_id AND dur.user_id = ANY(v_auth_delegator_ids)
            ORDER BY dur.user_id ASC FOR SHARE;
        END IF;
    END IF;

    IF v_del_rec.revoked_at IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object('success', true, 'changed', false, 'delegationId', p_delegation_id);
    END IF;

    IF NOT v_actor_is_super THEN
        SELECT om.role_id, om.department_id, om.is_active INTO v_cur_role_id, v_cur_dept_id, v_cur_active
        FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id;

        IF NOT FOUND OR NOT v_cur_active OR v_cur_role_id IS DISTINCT FROM v_actor_role_id
           OR v_cur_dept_id IS DISTINCT FROM v_actor_dept_id THEN
            RAISE EXCEPTION 'Concurrent actor context change; retry transaction' USING ERRCODE = '40001';
        END IF;

        v_postlock_actor_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_dept_id);
        IF v_postlock_actor_lin IS NULL THEN
            IF NOT v_actor_is_admin_owner THEN
                RAISE EXCEPTION 'Concurrent actor department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
            END IF;
            v_postlock_actor_lin := ARRAY[]::UUID[];
        END IF;
        IF v_postlock_actor_lin IS DISTINCT FROM v_actor_dept_lineage THEN
            RAISE EXCEPTION 'Concurrent actor department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
        END IF;

        v_eval_ts := pg_catalog.clock_timestamp();

        SELECT
            pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT snap.delegator_user_id ORDER BY snap.delegator_user_id), ARRAY[]::UUID[]),
            pg_catalog.coalesce(pg_catalog.jsonb_agg(snap.obj ORDER BY snap.delegation_id), '[]'::jsonb)
        INTO v_postlock_delegator_ids, v_postlock_delegator_snap
        FROM (
            SELECT
                rd.id AS delegation_id,
                rd.delegator_user_id,
                pg_catalog.jsonb_build_object(
                    'delegation_id', rd.id,
                    'delegator_user_id', rd.delegator_user_id,
                    'role_id', rd.role_id,
                    'member_role_id', dom.role_id,
                    'dept_id', dom.department_id,
                    'dept_lineage', pg_catalog.to_jsonb(dlin.lin)
                ) AS obj
            FROM public.role_delegations rd
            JOIN public.organization_members dom
                ON dom.organization_id = p_organization_id AND dom.user_id = rd.delegator_user_id
               AND dom.is_active = true AND dom.role_id = rd.role_id
            JOIN public.profiles dp
                ON dp.id = rd.delegator_user_id AND dp.is_active = true AND dp.is_super_admin = false
            JOIN public.user_roles dur
                ON dur.organization_id = p_organization_id AND dur.user_id = rd.delegator_user_id AND dur.role_id = rd.role_id
            JOIN public.roles dr
                ON dr.id = rd.role_id AND dr.organization_id = p_organization_id AND dr.role_type = 'CUSTOM' AND dr.is_active = true
            CROSS JOIN LATERAL (
                SELECT private.get_valid_active_department_lineage(p_organization_id, dom.department_id) AS lin
            ) dlin
            WHERE rd.organization_id = p_organization_id
              AND rd.delegate_user_id = p_actor_id
              AND rd.revoked_at IS NULL
              AND rd.valid_from <= v_eval_ts
              AND v_eval_ts < rd.valid_until
              AND rd.valid_until <= rd.valid_from + INTERVAL '720 hours'
              AND dlin.lin IS NOT NULL
        ) snap;

        IF v_postlock_delegator_ids IS DISTINCT FROM v_auth_delegator_ids
           OR v_postlock_delegator_snap IS DISTINCT FROM v_preread_delegator_snap THEN
            RAISE EXCEPTION 'Concurrent incoming delegator context or lineage drift detected; retry transaction' USING ERRCODE = '40001';
        END IF;

        IF p_actor_id <> v_del_rec.delegator_user_id THEN
            v_actor_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
            IF NOT ('RoleDelegation.Revoke' = ANY(v_actor_perms) OR 'RoleDelegation.Edit' = ANY(v_actor_perms)) THEN
                RAISE EXCEPTION 'Forbidden: actor not authorized to revoke this delegation' USING ERRCODE = '42501';
            END IF;
        END IF;
    ELSE
        v_actor_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
        IF NOT ('RoleDelegation.Revoke' = ANY(v_actor_perms) OR 'RoleDelegation.Edit' = ANY(v_actor_perms)) THEN
            RAISE EXCEPTION 'Forbidden: support session lacks RoleDelegation.Revoke/Edit' USING ERRCODE = '42501';
        END IF;
    END IF;

    UPDATE public.role_delegations
    SET revoked_at = pg_catalog.clock_timestamp(), revoked_by = p_actor_id, revocation_reason = p_reason
    WHERE id = p_delegation_id AND organization_id = p_organization_id;

    UPDATE public.organization_members
    SET auth_version = auth_version + 1, updated_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id AND user_id = v_del_rec.delegate_user_id;

    INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
    VALUES (p_organization_id, 'DELEGATION_REVOKED', 'USER', v_del_rec.delegate_user_id);

    INSERT INTO public.audit_logs (
        organization_id, actor_id, actor_name, actor_email, actor_type,
        module_id, entity_type, entity_id, action, event_code, support_session_id,
        old_values, new_values, ip_address, created_at
    ) VALUES (
        p_organization_id, p_actor_id, v_actor_name, v_actor_email, v_actor_type,
        'RoleDelegation', 'role_delegations', p_delegation_id::TEXT,
        'UPDATE'::public.audit_action, 'DELEGATION_REVOKED', v_support_session_id,
        pg_catalog.jsonb_build_object('revoked_at', NULL),
        pg_catalog.jsonb_build_object('revoked_by', p_actor_id, 'delegate_user_id', v_del_rec.delegate_user_id, 'role_id', v_del_rec.role_id, 'reason', p_reason),
        p_client_ip, pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
    );

    RETURN pg_catalog.jsonb_build_object('success', true, 'changed', true, 'delegationId', p_delegation_id);
END;
$$;

ALTER FUNCTION public.rpc_revoke_role_delegation(UUID, UUID, UUID, TEXT, INET) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_revoke_role_delegation(UUID, UUID, UUID, TEXT, INET) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_revoke_role_delegation(UUID, UUID, UUID, TEXT, INET) TO service_role;
```

### 5.8 `public.rpc_process_expired_delegations()` — Phase 8 (Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Signature:** `public.rpc_process_expired_delegations(UUID, INT DEFAULT 50) RETURNS JSONB` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`
- **Lock Protocol:** Pre-reads up to `LEAST(GREATEST(p_batch_limit, 1), 50)` expired candidates $\rightarrow$ `L1 organizations FOR SHARE` $\rightarrow$ `L1.25 organization_delegation_graph_locks FOR SHARE` $\rightarrow$ `L4 organization_members FOR UPDATE` (`ORDER BY user_id ASC`) $\rightarrow$ `L5a role_delegations FOR UPDATE SKIP LOCKED` (`ORDER BY id ASC`). Strict ascending order with zero `L5 -> L4` inversion.

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Phase 8 — Complete Standalone Expiry Processor) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.rpc_process_expired_delegations(
    p_organization_id UUID,
    p_batch_limit     INT DEFAULT 50
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_limit              INT := pg_catalog.least(pg_catalog.greatest(pg_catalog.coalesce(p_batch_limit, 50), 1), 50);
    v_candidate_del_ids  UUID[] := ARRAY[]::UUID[];
    v_candidate_uids     UUID[] := ARRAY[]::UUID[];
    v_locked_del_ids     UUID[] := ARRAY[]::UUID[];
    v_locked_uids        UUID[] := ARRAY[]::UUID[];
    v_processed_count    INT := 0;
BEGIN
    IF pg_catalog.coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged RPC is prohibited' USING ERRCODE = '42501';
    END IF;

    IF p_organization_id IS NULL THEN
        RAISE EXCEPTION 'organization_id is required' USING ERRCODE = '22023';
    END IF;

    SELECT
        pg_catalog.coalesce(pg_catalog.array_agg(c.id ORDER BY c.id), ARRAY[]::UUID[]),
        pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT c.delegate_user_id ORDER BY c.delegate_user_id), ARRAY[]::UUID[])
    INTO v_candidate_del_ids, v_candidate_uids
    FROM (
        SELECT rd.id, rd.delegate_user_id
        FROM public.role_delegations rd
        WHERE rd.organization_id = p_organization_id
          AND rd.revoked_at IS NULL
          AND rd.expired_audit_emitted_at IS NULL
          AND rd.valid_until <= pg_catalog.clock_timestamp()
        ORDER BY rd.valid_until ASC, rd.id ASC
        LIMIT v_limit
    ) c;

    IF pg_catalog.cardinality(v_candidate_del_ids) = 0 THEN
        RETURN pg_catalog.jsonb_build_object('success', true, 'processedCount', 0);
    END IF;

    -- L1 -> L1.25 -> L4 -> L5a (strict ascending order)
    PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR SHARE;
    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('success', true, 'processedCount', 0);
    END IF;

    PERFORM 1 FROM public.organization_delegation_graph_locks gl
    WHERE gl.organization_id = p_organization_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Organization delegation graph lock row missing' USING ERRCODE = '23503'; END IF;

    PERFORM 1 FROM public.organization_members om
    WHERE om.organization_id = p_organization_id AND om.user_id = ANY(v_candidate_uids)
    ORDER BY om.user_id ASC FOR UPDATE;

    SELECT
        pg_catalog.coalesce(pg_catalog.array_agg(locked.id ORDER BY locked.id), ARRAY[]::UUID[]),
        pg_catalog.coalesce(pg_catalog.array_agg(DISTINCT locked.delegate_user_id ORDER BY locked.delegate_user_id), ARRAY[]::UUID[])
    INTO v_locked_del_ids, v_locked_uids
    FROM (
        SELECT rd.id, rd.delegate_user_id
        FROM public.role_delegations rd
        WHERE rd.organization_id = p_organization_id
          AND rd.id = ANY(v_candidate_del_ids)
          AND rd.revoked_at IS NULL
          AND rd.expired_audit_emitted_at IS NULL
          AND rd.valid_until <= pg_catalog.clock_timestamp()
        ORDER BY rd.id ASC
        FOR UPDATE SKIP LOCKED
    ) locked;

    v_processed_count := pg_catalog.cardinality(v_locked_del_ids);
    IF v_processed_count = 0 THEN
        RETURN pg_catalog.jsonb_build_object('success', true, 'processedCount', 0);
    END IF;

    UPDATE public.role_delegations
    SET expired_audit_emitted_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id AND id = ANY(v_locked_del_ids);

    UPDATE public.organization_members
    SET auth_version = auth_version + 1, updated_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id AND user_id = ANY(v_locked_uids);

    INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
    SELECT p_organization_id, 'DELEGATION_EXPIRED', 'USER', d_uid
    FROM pg_catalog.unnest(v_locked_uids) d_uid;

    INSERT INTO public.audit_logs (
        organization_id, actor_id, actor_name, actor_email, actor_type,
        module_id, entity_type, entity_id, action, event_code, support_session_id,
        old_values, new_values, created_at
    )
    SELECT
        p_organization_id, NULL, 'System / Automated', NULL, 'SYSTEM',
        'RoleDelegation', 'role_delegations', rd.id::TEXT,
        'UPDATE'::public.audit_action, 'DELEGATION_EXPIRED', NULL,
        pg_catalog.jsonb_build_object('expired_audit_emitted_at', NULL),
        pg_catalog.jsonb_build_object(
            'delegator_user_id', rd.delegator_user_id,
            'delegate_user_id', rd.delegate_user_id,
            'role_id', rd.role_id,
            'valid_until', rd.valid_until
        ),
        pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
    FROM public.role_delegations rd
    WHERE rd.organization_id = p_organization_id AND rd.id = ANY(v_locked_del_ids);

    RETURN pg_catalog.jsonb_build_object('success', true, 'processedCount', v_processed_count);
END;
$$;

ALTER FUNCTION public.rpc_process_expired_delegations(UUID, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_process_expired_delegations(UUID, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_process_expired_delegations(UUID, INT) TO service_role;
```

### 5.9 **POLICY APPROVED (`2026-11-27`) — IMPLEMENTATION NOT AUTHORIZED:** `PO-DEC-05` Option A & `PO-DEC-05b` — Dedicated Owner-Only `public.rpc_assign_organization_admin()`
> [!IMPORTANT]
> **POLICY APPROVED (`PO-DEC-05` Option A + `PO-DEC-05b`) — IMPLEMENTATION NOT AUTHORIZED.**  
> Product Owner approved **Option A (`rpc_assign_organization_admin()`)** as the sole canonical mechanism for promoting an existing active organization member to `ORG_ADMIN`. Implementation requires separate explicit authorization.
- **Reconciled Policy (`PO-DEC-05` + `PO-DEC-05b`):**
  1. Only the verified organization owner (`organization_members.is_owner = true`, `is_active = true`, non-SuperAdmin) may invoke `rpc_assign_organization_admin()`.
  2. Target must be an existing active member of the same organization, must NOT be the owner (`p_actor_id <> p_target_user_id`, `target.is_owner = false`), and must NOT be a Platform SuperAdmin (`profiles.is_super_admin = false`).
  3. Transactional database validation inserts a single-use `private.rpc_role_promotion_claims` record (`rpc_name = 'rpc_assign_organization_admin'`), updates `organization_members.role_id` + `auth_version`, upserts `user_roles`, cleans up the claim, enqueues `auth_invalidation_outbox`, and writes an immutable `audit_logs` record atomically.
  4. Never sets `is_owner = true`, never transfers ownership, and never creates a second owner (`uq_organization_members_single_owner` and `enforce_organization_role_assignment()` remain strictly enforced).
  5. Promoted `ORG_ADMIN` receives administrative authority only—never ownership—and cannot assign another `ORG_ADMIN`, transfer ownership, remove/demote the owner, or modify platform-level permissions.
  6. Future implementation MUST apply `READ-01` (`coalesce(...)` without `pg_catalog.`) and keep `READ-02` SuperAdmin support-session writes disabled until separately authorized.
- **Phase 1 `v1`** (pre-delegation, lock matrix `§5.1` row 4) and **Phase 8 `v2`** (delegation-aware w/ `<=50` direct / `>50` O(1) outgoing-delegate invalidation, lock matrix `§5.1` row 5) baseline SQL designs remain referenced from `DESIGN_V7.md §8.12.1`–`§8.12.2` pending `READ-01`/`READ-02` alignment prior to authorized implementation.

### 5.10 **REJECTED / SUPERSEDED (`2026-11-27`):** `PO-DEC-05` Option B Owner-Exception SQL Branch
> [!CAUTION]
> **REJECTED BY PRODUCT OWNER (`PO-DEC-05` = Option A). DO NOT IMPLEMENT.**  
> `rpc_assign_user_role()` MUST permanently reject `ORG_ADMIN` assignments (`private.is_assignable_organization_role() = false`). All `ORG_ADMIN` promotions route exclusively through `rpc_assign_organization_admin()` (`§5.9`).

### 5.11 **POLICY APPROVED (`2026-11-27`) — IMPLEMENTATION NOT AUTHORIZED:** Module-Based Delegation Architecture (`PO-DEC-07` & `ADR-013`)
> [!IMPORTANT]
> **POLICY APPROVED (`PO-DEC-07` + `ADR-013`) — IMPLEMENTATION NOT AUTHORIZED.**  
> Delegation is a **permission-controlled module (`Delegation`)** rather than an owner/`ORG_ADMIN`-only hardcoded capability. Prior draft references in `§5.6`–`§5.8` to `RoleDelegation.*` MUST be reconciled to canonical `Delegation.*` prior to Phase 8 implementation.

#### 5.11.1 Separation of Delegation Concepts (Mandatory Architectural Boundary)
| Concept | Definition | Canonical Identifiers | Controls |
| :--- | :--- | :--- | :--- |
| **A. Delegation Module Permissions** | Administrative/operational authority to manage delegation records themselves | Module `Delegation`: `Delegation.View`, `Delegation.Create`, `Delegation.Edit`, `Delegation.Revoke` | Who may inspect, create, modify (within policy), or revoke delegation records within their authorized scope |
| **B. Delegated Permissions** | The specific business/operational permissions temporarily conferred on a recipient during `[valid_from, valid_until)` | Any non-prohibited, delegator-held module actions within org & dept ceilings (e.g., `RequestForLeave.Approval.Create`, `PayrollProcessing.Edit`) | What temporary actions the recipient can perform; **strictly separate** from possessing `Delegation.*` |

*Possessing `Delegation.Create` authorizes the act of creating a delegation record; it does **NOT** automatically permit delegating every permission the user holds, nor does it grant the recipient `Delegation.*` management permissions.*

#### 5.11.2 Mandatory Enforcement Semantics (12 Product Owner Constraints)
1. **Delegator Authorization & Eligibility:** Eligibility is determined by effective permissions (`Delegation.Create` / `Delegation.Edit` / `Delegation.Revoke` / `Delegation.View`) and authorized organizational/departmental scope—never by job title alone. Eligible actors may include Organization Owners, `ORG_ADMIN`s, Department Heads, Department Supervisors, or other authorized members.
2. **Recipient Eligibility:** Recipient must be an active member (`organization_members.is_active = true`, `profiles.is_active = true`, `is_super_admin = false`) of the **same organization** (`delegator_user_id <> delegate_user_id`).
3. **No Privilege Amplification (Permission Ceiling):** A delegator can only delegate permissions they directly hold via their own active role or direct `GRANT` within Tier 1 (`organization_modules` $\cap$ `organization_permissions`) and Tier 2 (active department lineage).
4. **Organization & Department Scope Ceiling:** Delegated permissions are dynamically bounded at resolution time by the delegator's active organizational and departmental scope (`private.get_valid_active_department_lineage()`) AND the organization's active entitlements. Departmentless delegators (`department_id IS NULL`) cannot delegate operational permissions (`ADR-004`).
5. **Explicit `DENY` Precedence:** Explicit `DENY` overrides on **either** the delegator (stripping the permission from the delegator's delegable set) **or** the recipient (stripping the permission from the recipient's effective set, including module-wide `*.View` `DENY` dominance) always prevail.
6. **Non-Delegable Authorities:** Delegation can **never** grant organization ownership (`is_owner = true`), Platform SuperAdmin authority (`is_super_admin = true`), or platform-level capabilities.
7. **Mandatory Finite Expiration (`ADR-013`):** Every delegation requires `valid_from TIMESTAMPTZ NOT NULL` and `valid_until TIMESTAMPTZ NOT NULL` with `valid_until > valid_from` and `valid_until <= valid_from + INTERVAL '720 hours'` (30 days max). Enforced dynamically at resolution time (`valid_from <= clock_timestamp() AND clock_timestamp() < valid_until`).
8. **Immediate Revocation:** Revocation sets `revoked_at = clock_timestamp()`, `revoked_by`, `revocation_reason`, increments `organization_members.auth_version`, and emits `DELEGATION_REVOKED` + `auth_invalidation_outbox` atomically. Resolver excludes any row with `revoked_at IS NOT NULL` immediately.
9. **Full Audit Attribution:** Creation (`DELEGATION_CREATED`), modification (`DELEGATION_UPDATED` — to be seeded), renewal (`DELEGATION_RENEWED`), expiration (`DELEGATION_EXPIRED`), and revocation (`DELEGATION_REVOKED`) are recorded immutably in `audit_logs` with actor, delegator, recipient, scope, and window.
10. **Strict 1-Hop (No Further Delegation):** Recipients cannot re-delegate received permissions. Delegated grants are excluded from the delegator's delegable pool unless a separate Product Owner decision explicitly authorizes transitive delegation.
11. **Non-Permanence:** Delegations are stored strictly in dedicated delegation tables and evaluated dynamically by Resolver `v3.2`; they never mutate `user_roles`, `role_permissions`, or `user_permissions`.
12. **Interaction with Roles, Direct Overrides, Department Deactivation & Membership Changes:**
    - *Roles & Direct Overrides:* Delegated permissions union with the recipient's own role and direct `GRANT`s, then subtract the recipient's explicit `DENY`s.
    - *Department Deactivation:* Deactivating the delegator's department (or any ancestor) immediately drops the delegator's active lineage to `NULL`, suspending all operational delegated grants at resolution time without deleting historical records.
    - *Membership / Role Changes:* Deactivating the delegator or recipient, changing the delegator's role/department, or revoking a permission from the delegator immediately bounds or terminates the delegated effect (enforced via `auth_version` invalidation and live Resolver `v3.2` predicates).

#### 5.11.3 Unresolved Technical Design Questions (No PO Policy Invented)
1. **Granularity of Delegation Payload:** Whether Phase 8 stores role-level delegation (`role_delegations.role_id` as drafted in Rev 1.2 `§5.6`), granular action-level delegation (`module_action_id[]`), or both (bounded subset of delegator's direct permissions).
2. **Delegation of `ORG_ADMIN` Administrative Actions:** Whether an `ORG_ADMIN` holding `Delegation.Create` may delegate non-ownership administrative actions (e.g., `Department.Edit`) or if `ORG_ADMIN` role/admin-category actions remain restricted from delegation.
3. **`Delegation.Edit` Mutation Scope:** Whether `Delegation.Edit` permits shortening `valid_until` / updating notes only, or extending `valid_until` within the original 720h ceiling (vs. `ADR-013` new-record renewal rule).
4. **Proxy Delegation:** Whether a user with `Delegation.Create` may create a delegation only on their own behalf (`p_actor_id = p_delegator_id`) or on behalf of a subordinate within their department subtree.
5. **Implicit `.View` Expansion for `Delegation` Actions:** Updating Resolver `v3.2` implicit `.View` expansion to cover `'Create'` and `'Revoke'` actions (currently `IN ('Add', 'Edit', 'Delete', 'Approval.Create', 'Approve')`).

---

## 6. AUDIT LOGGING, IMMUTABLE ATTRIBUTION & PLATFORM `NULL` SEMANTICS (`V7-REVIEW-11` & `REV8-04` REMEDIATED)

### 6.1 Statutory Attribution Immutability & Organization Lifecycle (Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
1. **Immutable `organization_id` (`fn_sync_stat_reg_organization_id()`):** Denormalized `organization_id UUID NOT NULL` + composite FK `(organization_id, legal_entity_id) REFERENCES organization_legal_entities(organization_id, id) ON DELETE CASCADE ON UPDATE NO ACTION` on `public.organization_statutory_registrations`. On `UPDATE`, `fn_sync_stat_reg_organization_id()` unconditionally rejects `NEW.organization_id IS DISTINCT FROM OLD.organization_id` or cross-org `legal_entity_id` reparenting with **`SQLSTATE 42501`** (including `service_role`).
2. **Cascade vs. Audit Immutability (`trg_audit_logs_immutability`):**
   - **Legal-entity physical deletion (`DELETE FROM organization_legal_entities`):** Succeeds; `ON DELETE CASCADE` deletes child statutory registrations; `trg_audit_statutory_registrations` (`AFTER DELETE`) logs attributed `DELETE` rows (`encrypted_value` stripped; fails closed `23502` on NULL org).
   - **Organization physical deletion (`DELETE FROM organizations`):** Aborted with **`SQLSTATE 55000`** whenever any `audit_logs` row exists for the organization (`audit_logs.organization_id ON DELETE CASCADE` triggers `trg_audit_logs_immutability`). PayPulse MUST **NEVER** weaken audit immutability; organizations retire strictly via **deactivation/suspension** (`status = 'Suspended'`, `is_active = false`, `end_date` set).

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Foundation F-01 — Immutable Statutory Attribution) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.fn_sync_stat_reg_organization_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_parent_org_id UUID;
BEGIN
    SELECT le.organization_id INTO v_parent_org_id
    FROM public.organization_legal_entities le
    WHERE le.id = NEW.legal_entity_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced legal_entity_id % does not exist', NEW.legal_entity_id
            USING ERRCODE = '23503';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
            RAISE EXCEPTION 'organization_id is immutable on organization_statutory_registrations; cross-tenant reparenting is prohibited'
                USING ERRCODE = '42501';
        END IF;

        IF v_parent_org_id IS DISTINCT FROM OLD.organization_id THEN
            RAISE EXCEPTION 'Cannot reassign statutory registration to a legal entity in another organization'
                USING ERRCODE = '42501';
        END IF;

        RETURN NEW;
    END IF;

    IF NEW.organization_id IS NULL THEN
        NEW.organization_id := v_parent_org_id;
    ELSIF NEW.organization_id IS DISTINCT FROM v_parent_org_id THEN
        RAISE EXCEPTION 'organization_id does not match parent legal entity organization'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_sync_stat_reg_organization_id() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_sync_stat_reg_organization_id() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_stat_regs_sync_org_id ON public.organization_statutory_registrations;
CREATE TRIGGER trg_stat_regs_sync_org_id
    BEFORE INSERT OR UPDATE OF organization_id, legal_entity_id
    ON public.organization_statutory_registrations
    FOR EACH ROW EXECUTE FUNCTION public.fn_sync_stat_reg_organization_id();
```

### 6.2 `public.rpc_record_application_audit_event()` — Foundation `F-01` (Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Signature:** `public.rpc_record_application_audit_event(UUID, UUID, TEXT, TEXT, TEXT, public.audit_action, VARCHAR(64), JSONB DEFAULT NULL, JSONB DEFAULT NULL, INET DEFAULT NULL, TEXT DEFAULT NULL) RETURNS UUID` | `SECURITY DEFINER` | `OWNER TO postgres` | `SET search_path = pg_catalog` | `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Foundation F-01 — Complete Standalone Audit Event RPC) — STATICALLY REVIEWED — NOT EXECUTED
CREATE OR REPLACE FUNCTION public.rpc_record_application_audit_event(
    p_organization_id UUID,
    p_actor_id        UUID,
    p_module_id       TEXT,
    p_entity_type     TEXT,
    p_entity_id       TEXT,
    p_action          public.audit_action,
    p_event_code      VARCHAR(64),
    p_old_values      JSONB DEFAULT NULL,
    p_new_values      JSONB DEFAULT NULL,
    p_client_ip       INET DEFAULT NULL,
    p_user_agent      TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_audit_id       UUID;
    v_actor_name     TEXT := 'System / Automated';
    v_actor_email    TEXT := NULL;
    v_actor_type     TEXT := 'SYSTEM';
    v_actor_role     TEXT := NULL;
    v_actor_dept     TEXT := NULL;
    v_actor_is_super BOOLEAN := false;
    v_support_sid    UUID := NULL;
    v_old_clean      JSONB := p_old_values;
    v_new_clean      JSONB := p_new_values;
BEGIN
    IF pg_catalog.coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged audit RPC is prohibited' USING ERRCODE = '42501';
    END IF;

    IF p_organization_id = '00000000-0000-0000-0000-000000000000'::UUID THEN
        RAISE EXCEPTION 'Sentinel nil UUID is prohibited for organization_id; pass NULL for platform-level events'
            USING ERRCODE = '22023';
    END IF;

    IF p_module_id IS NULL OR pg_catalog.btrim(p_module_id) = ''
       OR p_entity_type IS NULL OR pg_catalog.btrim(p_entity_type) = ''
       OR p_entity_id IS NULL OR pg_catalog.btrim(p_entity_id) = ''
       OR p_action IS NULL OR p_event_code IS NULL THEN
        RAISE EXCEPTION 'Missing required audit event parameters' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.audit_event_catalog c
        WHERE c.event_code = p_event_code AND c.is_active = true
    ) THEN
        RAISE EXCEPTION 'Invalid or inactive audit event_code: %', p_event_code USING ERRCODE = '23503';
    END IF;

    IF p_organization_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id
    ) THEN
        RAISE EXCEPTION 'Unknown organization_id for audit event: %', p_organization_id USING ERRCODE = '23503';
    END IF;

    IF p_entity_type = 'organization_statutory_registrations' THEN
        v_old_clean := CASE WHEN v_old_clean IS NOT NULL THEN v_old_clean - 'encrypted_value' ELSE NULL END;
        v_new_clean := CASE WHEN v_new_clean IS NOT NULL THEN v_new_clean - 'encrypted_value' ELSE NULL END;
        IF p_organization_id IS NULL THEN
            RAISE EXCEPTION 'Statutory registration audit event requires organization_id' USING ERRCODE = '23502';
        END IF;
    END IF;

    IF p_actor_id IS NOT NULL THEN
        SELECT
            p.is_super_admin,
            pg_catalog.coalesce(p.full_name, pg_catalog.split_part(p.email, '@', 1)),
            p.email,
            CASE WHEN p.is_super_admin THEN 'SUPER_ADMIN'
                 WHEN p.is_organization_admin THEN 'ADMIN'
                 ELSE 'USER' END,
            r.name,
            d.name
        INTO v_actor_is_super, v_actor_name, v_actor_email, v_actor_type, v_actor_role, v_actor_dept
        FROM public.profiles p
        LEFT JOIN public.organization_members om
            ON om.user_id = p.id AND om.organization_id = p_organization_id AND om.is_active = true
        LEFT JOIN public.roles r ON r.id = om.role_id
        LEFT JOIN public.departments d ON d.id = om.department_id
        WHERE p.id = p_actor_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Unknown audit actor_id: %', p_actor_id USING ERRCODE = '23503';
        END IF;

        IF v_actor_is_super AND p_organization_id IS NOT NULL THEN
            SELECT sas.id INTO v_support_sid
            FROM public.support_access_sessions sas
            WHERE sas.organization_id = p_organization_id
              AND sas.super_admin_user_id = p_actor_id
              AND sas.revoked_at IS NULL
              AND sas.valid_from <= pg_catalog.clock_timestamp()
              AND pg_catalog.clock_timestamp() < sas.valid_until
              AND sas.valid_until <= sas.valid_from + INTERVAL '4 hours'
              AND sas.approved_by <> sas.super_admin_user_id
            LIMIT 1;
        END IF;
    END IF;

    INSERT INTO public.audit_logs (
        organization_id, actor_id, actor_name, actor_email, actor_type,
        actor_role_name, actor_department_name, module_id, entity_type, entity_id,
        action, event_code, support_session_id, old_values, new_values,
        ip_address, user_agent, created_at
    ) VALUES (
        p_organization_id, p_actor_id, v_actor_name, v_actor_email, v_actor_type,
        v_actor_role, v_actor_dept, p_module_id, p_entity_type, p_entity_id,
        p_action, p_event_code, v_support_sid, v_old_clean, v_new_clean,
        p_client_ip, p_user_agent, pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
    )
    RETURNING id INTO v_audit_id;

    RETURN v_audit_id;
END;
$$;

ALTER FUNCTION public.rpc_record_application_audit_event(UUID, UUID, TEXT, TEXT, TEXT, public.audit_action, VARCHAR, JSONB, JSONB, INET, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_record_application_audit_event(UUID, UUID, TEXT, TEXT, TEXT, public.audit_action, VARCHAR, JSONB, JSONB, INET, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_record_application_audit_event(UUID, UUID, TEXT, TEXT, TEXT, public.audit_action, VARCHAR, JSONB, JSONB, INET, TEXT) TO service_role;
```

### 6.3 Complete Stage A2 Write & Read/Filter Platform `NULL` Contract (`V7-REVIEW-11` & `REV8-04` Fixed — Documentation Only)
No application code is modified in Revision 1.2. When Stage A2 is formally authorized:
1. **TypeScript Types (`src/features/audit-logs/types.ts:12,51`):** Change `AuditLogEntry.organization_id` and `TrustedActor.organizationId` to `string | null` (matching `RecordAuditLogInput.organizationId?: string | null` and `20261119000011:28-29`). All UI helpers indexing `orgMap` MUST handle `organization_id: string | null` explicitly (never indexing `orgMap[null]`).
2. **Write Path (`src/features/audit-logs/audit-logs.service.ts:56,115-116,150-172`):**
   - Remove `'00000000-0000-0000-0000-000000000000'` at `:56` and `:116`; resolve `organizationId` to `input.organizationId ?? actor?.organizationId ?? null`.
   - Reject `'00000000-0000-0000-0000-000000000000'` explicitly if supplied by any caller (`400 Bad Request`, typed validation error).
   - Replace direct `audit_logs` `INSERT` and empty `catch {}` (`:150-172`) with an awaited call to `public.rpc_record_application_audit_event()` propagating errors fail-closed.
3. **Read / Filter Path (`V7-REVIEW-11` & `REV8-04`):**
   - **Canonical Platform Filter Token:** Define `'PLATFORM'` as the sole filter token representing platform-level audit events (`organization_id IS NULL`).
   - **Frontend UI (`src/features/audit-logs/components/AuditLogMain.tsx:349,359-396,515,565,1020,1084`):**
     - Remove `'00000000-0000-0000-0000-000000000000'` from `orgMap` (`:349`) and `orgOptions` (`:377`); add `'PLATFORM': 'SuperAdmin Platform'` to `orgMap` for active-chip display (`:515`), and define a null-safe helper `resolveOrgLabel(orgId: string | null): string` returning `'SuperAdmin Platform'` whenever `orgId === null` (or `'PLATFORM'`), otherwise `orgMap[orgId] || 'Unknown Organization'` (eliminating the hardcoded `'Apex Health Systems'` fallback).
     - Apply `resolveOrgLabel(...)` consistently across ALL four rendering/export sites: active filter chip (`:515`), **CSV export (`:565`)**, **audit table organization column (`:1020`)**, and **audit detail modal (`:1084`)**.
     - In `orgOptions` (`:359-389`), **always** include `{ value: 'PLATFORM', label: 'SuperAdmin Platform', sublabel: 'ROOT' }` for verified SuperAdmins regardless of whether `organizations.length === 0` or `> 0`; **never** render `'PLATFORM'` for Organization Admins.
     - In `filteredLogs` (`:392-396`), handle `selectedOrgId === 'PLATFORM'` explicitly by matching `entry.organization_id === null` (preventing client-side `entry.organization_id !== 'PLATFORM'` from hiding `NULL`-attributed rows).
   - **Controller Boundary (`src/features/audit-logs/audit-logs.controller.ts:50-61,89-95,102-153`):**
     - In `listAuditLogs`: non-SuperAdmins passing `?organizationId=PLATFORM` (or `?tenantId=PLATFORM`) MUST be rejected `403 Forbidden` (fail-closed) or have `requestedOrgId` strictly overwritten with their verified `effectiveOrgId`; non-SuperAdmins can never query `organization_id IS NULL` rows.
     - Error status mapping (`:89-95`): map typed validation errors (including nil-UUID rejection) to **`400 Bad Request`** rather than generic `500 Internal Server Error`.
     - **Single-Record Lookup (`getAuditLog`, `:102-153`):** Require verified `effectiveOrgId = user.organizationId || user.tenantId` for non-SuperAdmins; if `!effectiveOrgId`, reject **`403 Forbidden`**. If `!user.isSuperAdmin && (log.organization_id === null || log.organization_id !== effectiveOrgId)`, reject **`403 Forbidden`** (non-SuperAdmins can never retrieve a `NULL`-organization platform audit record by ID or any cross-tenant record).
   - **Service Query (`src/features/audit-logs/audit-logs.service.ts:180-260`):**
     - **Pre-`try` Nil-UUID Rejection (`REV8-04`):** Validate `filter.organizationId` **BEFORE** entering the `try { ... } catch` block; if `filter.organizationId === '00000000-0000-0000-0000-000000000000'`, immediately throw a typed `ValidationError` (mapped to HTTP `400`) so the `catch` fallback can **never** swallow it.
     - Inside the Supabase query: if `filter.organizationId === 'PLATFORM'`, apply `query = query.is('organization_id', null);`; else if `filter.organizationId && filter.organizationId !== 'All'`, apply `query = query.eq('organization_id', filter.organizationId);`.
     - **Remove Empty-Result Fallback (`:230`, `REV8-04`):** Change `if (!error && data && data.length > 0)` to `if (!error && Array.isArray(data))` so a legitimate empty Supabase result (`[]`, `count === 0`) returns `{ logs: [], total: 0, stats: { total: 0, creates: 0, updates: 0, deletes: 0 } }` without falling back to in-memory `db.getAuditLogs(filter)`. In-memory fallback is permitted ONLY on explicit transport/offline failure conditions and must never weaken tenant or `'PLATFORM'` isolation.
   - **Repository Fallback (`src/server/db/repository.ts:2154-2170`):**
     - Independently reject `filter.organizationId === '00000000-0000-0000-0000-000000000000'` with a typed validation error (`400`).
     - If `filter.organizationId === 'PLATFORM'`: filter `l.organization_id === null`.
     - Else if `filter.organizationId && filter.organizationId !== 'All'`: filter `l.organization_id === filter.organizationId`.
   - **RLS Boundary (Accurate Migration Lineage — `REV8-04`):**
     - **Existing Baseline (`20261119000011:288-300`):** `audit_logs_select_policy` enforces `public.is_super_admin() OR (organization_id IS NOT NULL AND public.is_organization_admin(organization_id))` (where `public.is_super_admin()` and `public.is_organization_admin()` delegate to `private.*` helpers as of `20261122150000`).
     - **Unit 2 Canonical Policy:** Updates `audit_logs_select_policy` to invoke `private.is_super_admin() OR (organization_id IS NOT NULL AND private.is_organization_admin(organization_id))` directly, preserving strict SuperAdmin-only visibility for `organization_id IS NULL` platform rows.

---

## 7. STATUTORY IDENTIFIER ENCRYPTION TRANSITION (`V7-REVIEW-10` REMEDIATED)

**External Pre-Gate (`BLOCKED-EXTERNAL`):** No encryption migration step may execute until Operations formally confirms the historical production/staging `v1` encryption key & SHA-256 derivation behavior (`encryption.service.ts:20-21`) AND Migration #31 remote parity is verified. Never decrypt using an assumed key and never fabricate key material.

### 7.1 Four-State Encryption Model (`VARCHAR(16)` — Zero Width Change)
1. **`'plaintext-legacy'` (16 chars):** Unambiguous Migration #31 plaintext (`created_by IS NULL AND updated_by IS NULL`, exact Migration #31 bullet-mask formula, `length > 0`, non-`ppenc$`, non-hex). Eligible for Step 3 Path A automatic encryption.
2. **`'v1-hex-legacy'` (13 chars):** Structurally valid legacy `v1` AES-256-GCM hex ciphertext (`^[0-9a-f]{24}:[0-9a-f]{32}:([0-9a-f]{2})+$`). Eligible for Step 3 Path B strict validator + operationally confirmed key GCM decrypt + `v2+` re-encryption. GCM decrypt failure moves row to `'reconcile-v1'` preserving original ciphertext.
3. **`'reconcile-v1'` (12 chars — QUARANTINE):** Preserved non-NULL payload for all malformed/mismatched `ppenc$` envelopes, malformed pre-existing `'plaintext-legacy'`/`'v1-hex-legacy'` rows (`V7-REVIEW-10`), metadata-updated Migration #31 rows, malformed hex, mask mismatches, empty payloads, unknown versions, and Path B GCM decrypt failures. Excluded from automatic encryption; blocked from app decryption (`QuarantinedStatutoryRegistrationError`, HTTP `409`/`503`); prohibited by final `CHECK`.
4. **`^v[2-9][0-9]*$` (`ppenc$` Target):** Sole state permitted by `chk_stat_reg_encryption_final`: exact regex `^ppenc\$<ver>\$aes-256-gcm\$[A-Za-z0-9_-]{16}\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]+$` (never a prefix check).

### 7.2 Atomic Step 1 + Step 2 Executable SQL (`V7-REVIEW-10` & `REV8-06` Fixed — Single Transaction, Zero Concurrent-Write Window — `STATICALLY REVIEWED — NOT EXECUTED`)
**`V7-REVIEW-10` & `REV8-06` Guarantees:**
1. **Single Atomic Transaction:** Step 1 (`DROP DEFAULT`, queue creation, deterministic classification) and Step 2 (`ADD CONSTRAINT chk_stat_reg_encryption_transition`) execute inside **ONE `BEGIN ... COMMIT` block** under the table lock acquired by `ALTER TABLE ... DROP DEFAULT`, eliminating any inter-transaction concurrent-write gap.
2. **Pre-Existing Legacy Payload Validation:** Step 1c validates the actual payload of any pre-existing `'plaintext-legacy'` or `'v1-hex-legacy'` row against the exact Step 2 format rules — quarantining any malformed `'plaintext-legacy'` or `'v1-hex-legacy'` row into `'reconcile-v1'` + queue rather than skipping it blindly. Also ensures any pre-existing `'reconcile-v1'` row without an open queue entry is queued (`ON CONFLICT DO NOTHING`).
3. **Audit Trigger Interaction (`REV8-06`):** `trg_audit_statutory_registrations` (deployed in Unit 1) remains **enabled** throughout Step 1+2 bulk classification and quarantine updates — audit immutability and audit attribution are **never** disabled or bypassed. Because Step 1+2 modifies only `encryption_key_version` and `updated_at` (never `organization_id` or `legal_entity_id`), `fn_sync_stat_reg_organization_id()` passes, and `trg_audit_statutory_registrations` records each state transition (`'v1'` $\rightarrow$ `'v1-hex-legacy'` / `'plaintext-legacy'` / `'reconcile-v1'`) into `public.audit_logs` with `actor_type = 'SYSTEM'`, preserved `organization_id`, and `encrypted_value` stripped from `old_values`/`new_values`.

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Encryption Track Steps 1 & 2 Atomic — V7-REVIEW-10 & REV8-06 Fixed) — STATICALLY REVIEWED — NOT EXECUTED
BEGIN;

-- 1. Drop Migration #31's DEFAULT 'v1' (acquires ACCESS EXCLUSIVE lock for entire tx; retains NOT NULL -> 23502)
ALTER TABLE public.organization_statutory_registrations
    ALTER COLUMN encryption_key_version DROP DEFAULT;

-- 2. Create durable reconciliation queue (stores ZERO plaintext and ZERO ciphertext)
CREATE TABLE IF NOT EXISTS public.statutory_encryption_reconciliation_queue (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    registration_id      UUID NOT NULL REFERENCES public.organization_statutory_registrations(id) ON DELETE CASCADE,
    organization_id      UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    original_key_version VARCHAR(16) NOT NULL,
    failure_reason       VARCHAR(64) NOT NULL,
    detected_at          TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    resolved_at          TIMESTAMPTZ,
    resolved_by          UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_stat_enc_recon_queue_open
    ON public.statutory_encryption_reconciliation_queue (registration_id)
    WHERE resolved_at IS NULL;

ALTER TABLE public.statutory_encryption_reconciliation_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.statutory_encryption_reconciliation_queue FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.statutory_encryption_reconciliation_queue FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.statutory_encryption_reconciliation_queue TO service_role;

-- 3. Classify structurally valid legacy v1 hex ciphertext
UPDATE public.organization_statutory_registrations sr
SET encryption_key_version = 'v1-hex-legacy',
    updated_at = pg_catalog.clock_timestamp()
WHERE sr.encryption_key_version = 'v1'
  AND sr.encrypted_value ~ '^[0-9a-f]{24}:[0-9a-f]{32}:([0-9a-f]{2})+$';

-- 4. Classify unambiguous Migration #31 plaintext backfill rows
UPDATE public.organization_statutory_registrations sr
SET encryption_key_version = 'plaintext-legacy',
    updated_at = pg_catalog.clock_timestamp()
WHERE sr.encryption_key_version = 'v1'
  AND pg_catalog.length(sr.encrypted_value) > 0
  AND sr.encrypted_value NOT LIKE 'ppenc$%'
  AND sr.encrypted_value !~ '^[0-9a-f]{24}:[0-9a-f]{32}:([0-9a-f]{2})+$'
  AND sr.created_by IS NULL
  AND sr.updated_by IS NULL
  AND sr.masked_value = CASE
      WHEN pg_catalog.length(sr.encrypted_value) <= 4
          THEN pg_catalog.repeat('•', pg_catalog.length(sr.encrypted_value))
      ELSE pg_catalog.repeat('•', pg_catalog.length(sr.encrypted_value) - 4) || pg_catalog.right(sr.encrypted_value, 4)
  END;

-- 5. Quarantine ALL remaining non-valid rows — INCLUDING malformed pre-existing 'plaintext-legacy' / 'v1-hex-legacy'
--    rows and any 'reconcile-v1' rows lacking an open queue entry (V7-REVIEW-10).
--    CRITICAL: Preserves original encrypted_value untouched!
WITH quarantine_candidates AS (
    SELECT
        sr.id AS registration_id,
        sr.organization_id,
        sr.encryption_key_version AS original_key_version,
        CASE
            WHEN sr.encryption_key_version = 'reconcile-v1'
                THEN 'PREEXISTING_QUARANTINE_UNQUEUED'
            WHEN sr.encryption_key_version = 'v1-hex-legacy'
                THEN 'MALFORMED_PREEXISTING_V1_HEX'
            WHEN sr.encryption_key_version = 'plaintext-legacy'
                THEN 'MALFORMED_PREEXISTING_PLAINTEXT'
            WHEN sr.encrypted_value ~ '^ppenc\$v[2-9][0-9]*\$aes-256-gcm\$[A-Za-z0-9_-]{16}\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]+$'
                THEN 'PPENC_VERSION_MISMATCH'
            WHEN sr.encrypted_value LIKE 'ppenc$%'
                THEN 'MALFORMED_PPENC_ENVELOPE'
            WHEN pg_catalog.length(sr.encrypted_value) = 0
                THEN 'EMPTY_PAYLOAD'
            WHEN sr.encryption_key_version = 'v1' AND sr.created_by IS NULL AND sr.updated_by IS NOT NULL
                THEN 'AMBIGUOUS_V1_METADATA_UPDATED'
            WHEN sr.encryption_key_version = 'v1' AND sr.encrypted_value LIKE '%:%:%'
                THEN 'MALFORMED_HEX_PAYLOAD'
            WHEN sr.encryption_key_version = 'v1' AND sr.created_by IS NULL AND sr.updated_by IS NULL
                THEN 'MASK_MISMATCH_V1'
            WHEN sr.encryption_key_version = 'v1'
                THEN 'AMBIGUOUS_V1_NON_HEX'
            ELSE 'UNKNOWN_KEY_VERSION'
        END AS failure_reason
    FROM public.organization_statutory_registrations sr
    WHERE NOT (
        -- Valid State 1: plaintext-legacy WITH verified payload format
        (
            sr.encryption_key_version = 'plaintext-legacy'
            AND pg_catalog.length(sr.encrypted_value) > 0
            AND sr.encrypted_value NOT LIKE 'ppenc$%'
            AND sr.encrypted_value !~ '^[0-9a-f]{24}:[0-9a-f]{32}:([0-9a-f]{2})+$'
        )
        -- Valid State 2: v1-hex-legacy WITH verified strict hex format
        OR (
            sr.encryption_key_version = 'v1-hex-legacy'
            AND sr.encrypted_value ~ '^[0-9a-f]{24}:[0-9a-f]{32}:([0-9a-f]{2})+$'
        )
        -- Valid State 3: already-quarantined reconcile-v1 WITH open queue entry
        OR (
            sr.encryption_key_version = 'reconcile-v1'
            AND sr.encrypted_value IS NOT NULL
            AND EXISTS (
                SELECT 1 FROM public.statutory_encryption_reconciliation_queue q
                WHERE q.registration_id = sr.id AND q.resolved_at IS NULL
            )
        )
        -- Valid State 4: ppenc$ target envelope matching encryption_key_version
        OR (
            sr.encryption_key_version ~ '^v[2-9][0-9]*$'
            AND sr.encrypted_value ~ ('^ppenc\$' || sr.encryption_key_version || '\$aes-256-gcm\$[A-Za-z0-9_-]{16}\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]+$')
        )
    )
),
queued AS (
    INSERT INTO public.statutory_encryption_reconciliation_queue (
        registration_id, organization_id, original_key_version, failure_reason
    )
    SELECT qc.registration_id, qc.organization_id, qc.original_key_version, qc.failure_reason
    FROM quarantine_candidates qc
    ON CONFLICT (registration_id) WHERE resolved_at IS NULL DO NOTHING
    RETURNING registration_id
)
UPDATE public.organization_statutory_registrations sr
SET encryption_key_version = 'reconcile-v1',
    updated_at = pg_catalog.clock_timestamp()
FROM quarantine_candidates qc
WHERE sr.id = qc.registration_id
  AND sr.encryption_key_version IS DISTINCT FROM 'reconcile-v1';

-- 6. Apply transitional CHECK in the SAME transaction (ZERO concurrent-write gap — V7-REVIEW-10)
ALTER TABLE public.organization_statutory_registrations
    DROP CONSTRAINT IF EXISTS chk_stat_reg_encryption_transition;

ALTER TABLE public.organization_statutory_registrations
    ADD CONSTRAINT chk_stat_reg_encryption_transition CHECK (
        (
            encryption_key_version = 'plaintext-legacy'
            AND pg_catalog.length(encrypted_value) > 0
            AND encrypted_value NOT LIKE 'ppenc$%'
            AND encrypted_value !~ '^[0-9a-f]{24}:[0-9a-f]{32}:([0-9a-f]{2})+$'
        )
        OR (
            encryption_key_version = 'v1-hex-legacy'
            AND encrypted_value ~ '^[0-9a-f]{24}:[0-9a-f]{32}:([0-9a-f]{2})+$'
        )
        OR (
            encryption_key_version = 'reconcile-v1'
            AND encrypted_value IS NOT NULL
        )
        OR (
            encryption_key_version ~ '^v[2-9][0-9]*$'
            AND encrypted_value ~ ('^ppenc\$' || encryption_key_version || '\$aes-256-gcm\$[A-Za-z0-9_-]{16}\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]+$')
        )
    );

COMMIT;
```

### 7.3 Step 3–4 (Worker & Reconciliation) & Step 5 Atomic Final `CHECK` (Complete Standalone — `STATICALLY REVIEWED — NOT EXECUTED`)
- **Step 3 (App Prep + Restartable Worker):** Deploy `organization.service.ts` column-scoped metadata-only update fix, plaintext write-back removal (`organizations.statutory_ids`), quarantine read block (`QuarantinedStatutoryRegistrationError`), and production fail-closed `validateEnv()`. Worker acquires `pg_try_advisory_lock`, processes strictly `IN ('plaintext-legacy', 'v1-hex-legacy')` in idempotent batches of 100 with per-row `SAVEPOINT`, moves Path B GCM failures to `'reconcile-v1'` preserving ciphertext.
- **Step 4 (Operator Reconciliation):** Resolve all `'reconcile-v1'` rows via corroborated evidence, confirmed legacy `v1` key decrypt, or org admin re-entry, updating to valid `v2+` `ppenc$` and setting `resolved_at`/`resolved_by`.
- **Step 5 (Atomic Gate + Final `CHECK`, `REV8-06`):** Acquire `LOCK TABLE public.organization_statutory_registrations IN ACCESS EXCLUSIVE MODE;` followed immediately by `LOCK TABLE public.statutory_encryption_reconciliation_queue IN SHARE ROW EXCLUSIVE MODE;` (`SHARE ROW EXCLUSIVE` blocks all concurrent `INSERT`/`UPDATE`/`DELETE` on the reconciliation queue while allowing read-only inspection, preventing any out-of-band queue mutation between the `v_open_queue = 0` assertion and `COMMIT`) $\rightarrow$ assert `0` non-target rows and `0` open queue rows (`23514` if non-zero) $\rightarrow$ swap `chk_stat_reg_encryption_transition` for `chk_stat_reg_encryption_final` inside one atomic transaction:

```sql
-- CANONICAL ARCHITECTURE REV 1.2 (Encryption Track Step 5 — Atomic Final CHECK + Queue Lock — REV8-06) — STATICALLY REVIEWED — NOT EXECUTED
BEGIN;

LOCK TABLE public.organization_statutory_registrations IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.statutory_encryption_reconciliation_queue IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
    v_non_target BIGINT;
    v_open_queue BIGINT;
BEGIN
    SELECT pg_catalog.count(*) INTO v_non_target
    FROM public.organization_statutory_registrations sr
    WHERE NOT (
        sr.encryption_key_version ~ '^v[2-9][0-9]*$'
        AND sr.encrypted_value ~ ('^ppenc\$' || sr.encryption_key_version || '\$aes-256-gcm\$[A-Za-z0-9_-]{16}\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]+$')
    );

    SELECT pg_catalog.count(*) INTO v_open_queue
    FROM public.statutory_encryption_reconciliation_queue q
    WHERE q.resolved_at IS NULL;

    IF v_non_target > 0 OR v_open_queue > 0 THEN
        RAISE EXCEPTION 'Step 5 gate failed: % non-target registration(s) and % open reconciliation queue row(s) remain',
            v_non_target, v_open_queue
            USING ERRCODE = '23514';
    END IF;
END $$;

ALTER TABLE public.organization_statutory_registrations
    DROP CONSTRAINT IF EXISTS chk_stat_reg_encryption_transition;

ALTER TABLE public.organization_statutory_registrations
    ADD CONSTRAINT chk_stat_reg_encryption_final CHECK (
        encryption_key_version ~ '^v[2-9][0-9]*$'
        AND encrypted_value ~ ('^ppenc\$' || encryption_key_version || '\$aes-256-gcm\$[A-Za-z0-9_-]{16}\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]+$')
    );

COMMIT;
```

---

## 8. POSTGRESQL RLS, SECURITY INVARIANTS, GOVERNANCE & EXTERNAL GATES

### 8.1 Database Enforcement & Security Invariants
- **RLS & Privileges:** `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on all RBAC, audit, delegation, and statutory tables. `ALTER DEFAULT PRIVILEGES` revokes default `PUBLIC` execute on new functions. All privileged RPCs are `OWNER TO postgres`, `SECURITY DEFINER`, `SET search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;`, with defense-in-depth `auth.role() IN ('anon', 'authenticated')` guard (`42501`).
- **Forward-Only Migrations:** Existing 31 migrations (`20261104000001`–`20261123130000`) are immutable; all future schema changes are forward-only.

### 8.2 Product Owner & ADR Governance States (Updated Stage 5 — `2026-11-27`)

| Decision | Status | Scope / Note |
| :--- | :---: | :--- |
| **`PO-DEC-05`** | **`POLICY APPROVED ONLY (2026-11-27)`** | **Option A:** Dedicated owner-only `rpc_assign_organization_admin()` (`§5.9`). Option B (`§5.10`) rejected. **Not authorized for implementation.** |
| **`PO-DEC-05b`** | **`POLICY APPROVED ONLY (2026-11-27)`** | **YES, with restrictions:** Verified owner may promote an active same-org non-owner, non-SuperAdmin member to `ORG_ADMIN` via `rpc_assign_organization_admin()` (`§5.9`); grants admin authority only (never ownership). **Not authorized for implementation.** |
| **`PO-DEC-06`** | **`WP-1 ACCEPTED WITH QUALIFICATIONS (Dev — 2026-11-27)`** | Canonical audit permission **`AuditLogs.View`** (SuperAdmin: platform-wide; Owner: org-scoped; `ORG_ADMIN`: explicit grant only; ordinary members: denied by default) and separate **`PayrollProcessing.Edit`** vs. **`PayrollProcessing.Approve`** implemented in WP-1 (`20261127000002`, dev `mdonkcclybalmvathrez`). **Qualification:** `PUT /api/payroll/batches/:id/approve` enforces `PayrollProcessing.Approve`, but no production payroll-edit endpoint currently exists (Edit separation verified at catalog, resolver, and Express guard/probe level only). Production cutover remains **NOT APPROVED**. |
| **`PO-DEC-07`** | **`CATALOG ONLY (WP-1 Dev) — RUNTIME NOT AUTHORIZED`** | Permission-controlled **`Delegation`** module (`Delegation.View`, `Delegation.Create`, `Delegation.Edit`, `Delegation.Revoke`) catalog entries seeded in WP-1 with zero default grants and zero runtime behavior. Phase 8 delegation runtime (`WP-6`, `§5.11`, 12 constraints) remains **NOT AUTHORIZED**. |
| **`ADR-011`** | **`DEFERRED`** | Payroll anti-self-approval SoD (deferred to dedicated workflow spec; not implied by `PO-DEC-06`). |
| **`ADR-012`** | **`POLICY APPROVED ONLY`** | Physical department deletion blocked; deactivation/reactivation lifecycle. Not authorized for implementation. |
| **`ADR-013`** | **`POLICY APPROVED ONLY`** | Maximum delegation duration of 30 days / 720 elapsed hours. Not authorized for implementation. |

### 8.3 External Evidence Gates (ALL 8 PRESERVED AS `BLOCKED`)
1. Historical `v1` encryption key & SHA-256 derivation confirmation (Operations).
2. Raw `npm test` stdout for reported 38 test files / 655 tests.
3. Remote `schema_migrations` ledger verification.
4. Migration #31 remote parity evidence.
5. PostgreSQL 15+ multi-connection concurrency CI.
6. Compilation and execution of canonical SQL specifications (`§3`–`§7`).
7. Execution evidence for the 87 V6 acceptance test specifications.
8. Execution evidence for the 55 V7 + 16 Revision 1.0/1.1 + 14 Revision 1.2 canonical acceptance test specifications (172 total — 0 executed).

---
*End of Canonical PayPulse RBAC Security Architecture (`Revision 1.2`). Strictly Documentation-Only. IMPLEMENTATION AUTHORIZATION: NONE.*
