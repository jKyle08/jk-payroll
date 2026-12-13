# PAYPULSE — CANONICAL RBAC IMPLEMENTATION DEPENDENCY GRAPH

**Document Reference:** `docs/security/PAYPULSE_RBAC_IMPLEMENTATION_DEPENDENCY_GRAPH.md`  
**Revision:** `1.2`  
**Date:** November 26, 2026  
**Project:** PayPulse (JK Payroll)  
**Canonical Architecture Reference:** `docs/security/PAYPULSE_RBAC_SECURITY_ARCHITECTURE.md` (`Revision 1.2`)  
**Execution Mode:** **STRICTLY DOCUMENTATION-ONLY — PROPOSED DEPLOYMENT PLAN ONLY**  
**IMPLEMENTATION AUTHORIZATION: NONE**

> [!CAUTION]
> **IMPLEMENTATION AUTHORIZATION: NONE**  
> Documentation corrections in Revision 1.2 do **not** authorize implementation to begin. Independent verification of Revision 1.2 (9th Independent Review), resolution of unresolved Product Owner decisions (`PO-DEC-05`, `PO-DEC-05b`, `PO-DEC-06`, `PO-DEC-07`), and closure of all eight external evidence gates (1–8) remain mandatory prerequisites.

---

## 1. REVISION 1.2 MANDATORY PREREQUISITE CONSTRAINTS (`REV8-01`–`REV8-06`)

1. **Owner Protection Prerequisite (`REV8-01`, `REV8-02`, `REV8-06`):** Hardened `enforce_organization_role_assignment()` (`§4.1` — `user_id` immutability, `is_owner = true` role invariants on both `INSERT` and `UPDATE`, and standalone `CREATE TRIGGER` DDL) MUST deploy atomically before or with any role-assignment RPC (`rpc_assign_user_role()` v1 `§5.4` & v2 `§5.5` with `v_cur_target_is_owner` demotion guard) and `provision_organization_from_onboarding_invitation()` (`§4.2`).
2. **`ADR-004` / `ADR-012` Resolver Reconciliation Prerequisite (`REV8-03`):** Standalone Resolvers `v3.0` (`§3.2`), `v3.1` (`§3.3`), and `v3.2` (`§3.4`) enforcing $A_{\text{ops}} = \emptyset$ for `department_id IS NULL` (including departmentless delegators) and `ORG_ADMIN`/`is_owner` $A_{\text{admin}}$ recovery on deactivated departments MUST precede department lifecycle and permission implementation (Units 2, 3, and 5).
3. **Platform Audit End-to-End Hardening Prerequisite (`REV8-04`):** Stage A2 platform audit implementation (`§6.3`) MUST deploy pre-`try` nil-UUID `400` rejection, removal of `data.length > 0` empty-result fallback, `resolveOrgLabel` (`'SuperAdmin Platform'`) across `AuditLogMain.tsx:515,565,1020,1084`, `getAuditLog` single-record `NULL`-org `403` guard, and canonical `audit_logs_select_policy` atomically with Unit 2 direct `audit_logs` `INSERT` revocation.
4. **SuperAdmin Support-Session Consistency Prerequisite (`REV8-05`):** All SuperAdmin-capable privileged write RPCs (`§5.3`, `§5.4`, `§5.5`, `§5.7`) MUST enforce `sas.approved_by <> sas.super_admin_user_id ORDER BY sas.id ASC LIMIT 1 FOR SHARE` before SuperAdmin privileged RPC rollout.
5. **Encryption Queue Locking Prerequisite (`REV8-06`):** Step 5 finalization (`§7.3`) MUST acquire `LOCK TABLE public.statutory_encryption_reconciliation_queue IN SHARE ROW EXCLUSIVE MODE` immediately after locking `organization_statutory_registrations` in `ACCESS EXCLUSIVE MODE`, while keeping `trg_audit_statutory_registrations` active during `§7.2` bulk classification.

---

## 2. STAGED DEPLOYMENT DEPENDENCY GRAPH (`REVISION 1.2`)

```mermaid
flowchart TD
    G0["Gate 0 (BLOCKED — Governance & Evidence)<br>9th Independent Review of Rev 1.2 + PO-DEC-05/05b, PO-DEC-06<br>+ External Gates 1–8 + PG15+ Multi-Conn CI"]
    ENC_GATE["Encryption Pre-Gate (BLOCKED)<br>Unit 1 org_id + Gate 4 (#31 Parity) + Gate 1 (Legacy v1 Key)"]
    ENC["Parallel Encryption Track (§7 — V7-REVIEW-10 & REV8-06)<br>Atomic Tx (Steps 1+2): DROP DEFAULT + Queue + Validate Pre-Existing Legacy<br>+ Transitional CHECK (Audit Trigger Active)<br>Step 3: App Metadata Fix + Dual Re-Encrypt | Step 4: Reconcile<br>Step 5: LOCK stat_regs (ACCESS EXCL) + LOCK recon_queue (SHARE ROW EXCL)<br>+ Zero-Legacy/Queue Gate + Final CHECK"]
    U1["Unit 1 (Additive — Zero Downtime)<br>§6.1: Statutory org_id + Composite FK + Immutable Trigger (42501) + record_audit_log()<br>§6.2: Hardened rpc_record_application_audit_event() (Nil-UUID 22023 Guard)<br>ALTER DEFAULT PRIVILEGES + audit_event_catalog + outbox + support_sessions"]
    U2["Unit 2 (Atomic Maintenance Window)<br>§3.1–3.2: get_valid_active_department_lineage() + Resolver v3.0 (ADR-004/012, REV8-03)<br>§4.1–4.2: Claims + enforce_organization_role_assignment() + Trigger DDL (REV8-01/06)<br>+ Standalone Onboarding Provisioner (V7-REVIEW-08)<br>§5.4: rpc_assign_user_role() v1 (Owner Guard REV8-02 + Support Session REV8-05)<br>Conditional (PO-DEC-05 ONLY): Option A v1 (§5.9) OR Option B v1 (§5.10)<br>Stage A2 (§6.3): Pre-try Nil-UUID 400 + Empty-Result Fix + UI/CSV NULL Labels<br>+ getAuditLog 403 Guard (REV8-04) + Final Lockdown"]
    U3["Unit 3 (Phases 3–5)<br>§3.3: department_permissions + ADR-012 + Active-Lineage Resolver v3.1 (REV8-03)"]
    U4["Unit 4 (Phases 6–7 & Stage A3)<br>Tier A/B/C Version Validator + Outbox Worker + Frontend Matrix"]
    U5["Unit 5 (Phase 8)<br>§3.4: Active-Lineage Resolver v3.2 (ADR-004/012 + No Deptless Delegation, REV8-03)<br>§5.3, §5.5–5.8: L1.25 Graph Locks + V7-REVIEW-07 + REV8-02/03/05-Fixed RPCs<br>Conditional (PO-DEC-05 ONLY): Option A v2 (§5.9) OR Option B v2 (§5.10)"]
    U6["Unit 6 (Phase 10 & Stage A4)<br>Full 172-Spec Acceptance Suite (87 V6 + 55 V7 + 16 Rev 1.0/1.1 + 14 Rev 1.2) + Legacy Alias Removal"]
    P9["Phase 9: Payroll SoD (DEFERRED — ADR-011)"]
    PO7["PO-DEC-07: ORG_ADMIN Delegation (BLOCKED — Unresolved)"]

    G0 --> U1
    U1 --> ENC_GATE
    ENC_GATE --> ENC
    U1 --> U2
    U2 --> U3
    U3 --> U4
    U4 --> U5
    U5 --> U6
    P9 -.->|"Deferred"| U6
    PO7 -.->|"Blocked unless approved"| U5
```

---

## 3. DEVELOPMENT MILESTONE STATUS REGISTER — STAGE 4B FORMAL ACCEPTANCE (2026-11-27)

| Field | Recorded Value |
| :--- | :--- |
| **Milestone** | `Stage 4b` — Targeted Corrective Migration & Development Validation |
| **Formal Product Owner Acceptance Date** | `2026-11-27` |
| **Status** | **`ACCEPTED — DEVELOPMENT REMEDIATION MILESTONE COMPLETE`** |
| **Accepted Findings** | `FIND-S4-01`, `FIND-S4-03`, `FIND-S4-04` |
| **Development Migration** | `supabase/migrations/20261127000001_stage4b_correct_slug_and_acl_privileges.sql` |
| **Development Project Ref** | `mdonkcclybalmvathrez` (`Jk-Auth`, PostgreSQL 17.12; 34/34 migrations matched) |
| **Evidence Reference** | `PAYPULSE — STAGE 4B CORRECTIVE MIGRATION & DEVELOPMENT VALIDATION HANDOVER REPORT` |
| **Main / Production Deployment Status** | **`NOT APPROVED`** *(Protected main project `fsnfqnbixitmmjmeogml` unmodified; Stage 4b acceptance does not authorize Unit 3, Phase 8, or production cutover.)* |

**Open Dependencies Blocking Subsequent Phases & Production Cutover (Kept Open):**
- Open Stage 4 findings: `FIND-S4-02` (cross-org audit actor attribution), `FIND-S4-05` (hosted test residual data lifecycle), `FIND-S4-06` (legacy volatility warnings).
- Resolved Product Owner policy decisions (now `POLICY APPROVED — IMPLEMENTATION NOT AUTHORIZED`, see `§4` below): `PO-DEC-05`, `PO-DEC-05b`, `PO-DEC-06`, `PO-DEC-07`.
- Unimplemented / unapproved tracks: `READ-02` SuperAdmin support access activation, audit RPC application cutover, Unit 3 department lifecycle, Phase 8 delegation RPCs, Resolver v3.2, and main statutory encryption compatibility.

---

## 4. STAGE 5 RECONCILED IMPLEMENTATION DEPENDENCY GRAPH (`2026-11-27`, REVISION `1.3`)

> [!IMPORTANT]
> **DOCUMENTATION-ONLY — IMPLEMENTATION NOT AUTHORIZED.**  
> All four governance policies (`PO-DEC-05`, `PO-DEC-05b`, `PO-DEC-06`, `PO-DEC-07`) are approved as policy. Each downstream work package (`WP-1` through `WP-7`) requires separate explicit implementation authorization.

```mermaid
flowchart TD
    GOV["Stage 5 Governance Policies (APPROVED 2026-11-27)<br>PO-DEC-05 (Option A) | PO-DEC-05b | PO-DEC-06 | PO-DEC-07<br>+ ADR-012 & ADR-013 (Policy Approved)"]
    DEV_BASE["Development Baseline (ACCEPTED Stage 4b)<br>mdonkcclybalmvathrez | PG 17.12 | 34/34 Migrations"]

    WP1["WP-1: Canonical Module & Action Catalog Alignment (PO-DEC-06 & PO-DEC-07 Prep)<br>Seed AuditLogs.View, PayrollProcessing.Approve, Delegation.*<br>+ AuditLogs.View RLS/Route Fix (Remove ORG_ADMIN Bypass)<br>+ Separate PayrollProcessing.Edit vs Approve Guards"]
    WP2["WP-2: Owner-Only ORG_ADMIN Promotion RPC (PO-DEC-05 Option A & PO-DEC-05b)<br>public.rpc_assign_organization_admin() v1 (READ-01/02 aligned)<br>+ Owner-Only Controller/UI + Security & Concurrency Tests"]
    WP3["WP-3: Audit RPC Application Cutover & FIND-S4-02 Assessment<br>Migrate app writes to rpc_record_application_audit_event()<br>+ Resolve FIND-S4-02 + Lock down audit_logs service_role INSERT"]
    WP4["WP-4: Unit 3 — Department Lifecycle & Tier 2 Permissions (ADR-012)<br>department_permissions (ALLOW/RESTRICT) + Resolver v3.1<br>+ Deactivation/Reactivation/Reparenting RPCs"]
    WP5["WP-5: Unit 4 — Cache Versioning & Outbox Worker (ADR-010)<br>Tier A/B/C Version Validator + Outbox Delivery Worker"]
    WP6["WP-6: Phase 8 — Module-Based Delegation & Resolver v3.2 (PO-DEC-07 & ADR-013)<br>Resolve 5 Technical Design Qs (Arch §5.11.3)<br>+ Delegation Schema, Graph Locks, CRUD/Revoke/Expiry RPCs<br>+ Resolver v3.2 + rpc_assign_organization_admin() v2"]
    WP7["WP-7: Statutory Encryption Parity, READ-02 & Production Readiness Gates<br>Main v1 Encryption Compatibility + FIND-S4-05 Test Lifecycle<br>+ Multi-Conn PG17 Concurrency CI + Full Acceptance Suite"]
    PROD["Production / Main Cutover (fsnfqnbixitmmjmeogml)<br>STATUS: NOT APPROVED"]

    GOV --> WP1
    DEV_BASE --> WP1
    GOV --> WP2
    DEV_BASE --> WP2
    WP1 --> WP3
    WP1 --> WP4
    WP2 --> WP4
    WP4 --> WP5
    WP1 --> WP6
    WP2 --> WP6
    WP4 --> WP6
    WP5 --> WP6
    WP3 --> WP7
    WP6 --> WP7
    WP7 --> PROD
```

---

## 5. WP-1 DEVELOPMENT ACCEPTANCE CLOSURE STATUS (`2026-11-27`)

| Field | Recorded Value |
| :--- | :--- |
| **Work Package** | `WP-1` — Permission Catalog Alignment & `PO-DEC-06` Authorization Enforcement |
| **Acceptance Verdict** | **`ACCEPTED WITH QUALIFICATIONS`** *(Development — `mdonkcclybalmvathrez` only)* |
| **Evidence Reference** | `PAYPULSE_WP1_ACCEPTANCE_CLOSURE_REPORT.md` |
| **Development Migration** | `supabase/migrations/20261127000002_wp1_permission_catalog_and_po_dec_06_authorization.sql` *(applied via manual `supabase db query --remote` path; normal `supabase db push` runner did not execute due to IPv6 config error)* |
| **Recorded Qualifications** | (1) No production payroll-edit endpoint exists yet (`PayrollProcessing.Edit` verified at catalog, resolver, and Express guard/probe level only; `PUT /api/payroll/batches/:id/approve` verified on production route); (2) `schema_migrations` ledger & PG 17.12 live RLS logs not independently re-queried via PostgREST in this pass; (3) Hosted-test residual data (`FIND-S4-05`) inventoried as current state (`11` test orgs, `8` owner memberships, `127` immutable audit logs) without reconstructible pre-WP1 delta; (4) Unreferenced `src/client/lib/constants/permissions.ts` lags `src/shared/constants/permissions.ts`. |
| **Subsequent Work Packages (`WP-2`–`WP-7`)** | **`NOT AUTHORIZED`** *(WP-2 is ready for separate Product Owner authorization; no WP-2 work has begun.)* |
| **Main / Production Deployment (`fsnfqnbixitmmjmeogml`)** | **`NOT APPROVED`** *(Unmodified; `supabase/.temp/project-ref` still points to `fsnfqnbixitmmjmeogml` — keep isolated.)* |

---
*End of Canonical Implementation Dependency Graph (`Revision 1.3.1` — WP-1 Acceptance Closure `2026-11-27`). WP-2..WP-7 Implementation Authorization: NONE. Production Readiness: NOT APPROVED.*
