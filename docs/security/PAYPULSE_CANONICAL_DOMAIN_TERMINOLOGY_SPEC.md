# PAYPULSE — CANONICAL DOMAIN TERMINOLOGY SPECIFICATION & RECONCILIATION

**Document Reference:** `docs/security/PAYPULSE_CANONICAL_DOMAIN_TERMINOLOGY_SPEC.md`  
**Specification Version:** `1.1.0-CANONICAL-RECONCILED`  
**Status:** ARCHITECTURALLY RATIFIED SPECIFICATION (Strictly Documentation Only; Implementation NOT GRANTED)  
**Date:** November 25, 2026  
**Auditor Roles:** Principal Software Architect, Domain-Driven Design Specialist, PostgreSQL Security Architect, RBAC Specialist, QA Evidence Auditor, and Technical Documentation Auditor  
**Project:** PayPulse (JK Payroll)  
**Execution Directives:** **Strictly Read-Only for Application Code, Database Schemas, SQL Migrations, RLS Policies, and Runtime Configurations.** Implementation remains strictly **NOT AUTHORIZED**.

---

## 1. OBJECTIVE & ARCHITECTURAL CHARTER

This specification establishes **Organization** as the sole canonical business-domain term for the customer account, legal subscriber entity, and data-isolation boundary within PayPulse. 

> [!IMPORTANT]
> **Implementation Scope Boundary:**
> The canonical terminology has been established in this specification. **Repository-wide application migration remains pending and is strictly not authorized.** A documentation baseline ratifies architectural policy and establishes deprecation standards, but does not alter source code, database schemas, or runtime contracts.

The primary goals of this canonical specification are:
1. **Canonical Customer Boundary:** Standardize `Organization` across contracts, APIs, database schemas, and documentation while phasing out legacy `Tenant` terminology through controlled deprecation.
2. **Domain Boundary Preservation:** Strictly maintain Domain-Driven Design (DDD) boundaries between **Organization**, **Legal Entity**, **Department**, and **Organization Member**, ensuring legal employing entities and company subsidiaries are not collapsed into customer boundaries.
3. **Elimination of Boolean-Based Authorization Bypasses:** Reject coarse boolean-based authorization checks (such as `isOrganizationAdmin` or blanket SuperAdmin bypasses) in favor of the canonical, multi-tier granular RBAC permission-resolution algebra.
4. **Authoritative Backward-Compatibility Contract:** Define single sources of truth for types, runtime contexts, and compatibility aliases, eliminating duplicate or divergent authorization contexts.
5. **Deterministic JWT Claim Migration:** Establish strict claim resolution rules where `organization_id` is canonical, multi-claim presence requires absolute identity, and conflicting claims cause immediate authentication rejection (fail-closed).
6. **Preservation of Security Test Identifiers:** Retain stable historical test identifiers (`SEC-TEN-01` through `SEC-TEN-06`) under the canonical category **Organization Isolation** without breaking audit traceability.
7. **Independence of Terminology Migration from RBAC Phases:** Decouple the Terminology Migration Roadmap (Track A: Stages A1–A4) from the RBAC Subsystem Implementation Roadmap (Track B: Phases 1–10).
8. **Evidence-Based Test & Implementation Auditing:** Reconcile all implementation status claims with verified repository evidence, refuting prior unsubstantiated claims regarding Phase 1.1.1 alias completion.
9. **Precise Entitlement & Permission Semantics:** Clarify the distinct operational roles of `organization_modules` (module licensing), `organization_permissions` (action entitlement ceilings), and `get_user_effective_permissions` (individual user authorization).
10. **Measurable Deprecation Criteria:** Replace ambiguous "zero tenant strings" mandates with actionable, evidence-based legacy terminology removal gates and a complete, reproducible residual-reference inventory distinguishing matching lines from literal token occurrences.

---

## 2. CANONICAL DOMAIN GLOSSARY & BOUNDED CONTEXTS

PayPulse operates in a regulated HRIS, Payroll, and Workforce Compliance bounded context. Precision in domain terminology is critical to legal compliance, database isolation, and security enforcement.

### 2.1 The Four Canonical Entities

```mermaid
erDiagram
    ORGANIZATION ||--o{ LEGAL_ENTITY : "contains (1:N)"
    ORGANIZATION ||--o{ DEPARTMENT : "hierarchically structures (1:N)"
    ORGANIZATION ||--o{ ORGANIZATION_MEMBER : "enrolls (1:N)"
    LEGAL_ENTITY ||--o{ STATUTORY_REGISTRATION : "holds"
    DEPARTMENT ||--o{ DEPARTMENT : "parent_of (tree)"
    ORGANIZATION_MEMBER ||--o{ USER_ROLE : "assigned"
    ORGANIZATION_MEMBER ||--o{ USER_PERMISSION : "overridden"

    ORGANIZATION {
        uuid id PK
        varchar code UK
        varchar slug UK
        varchar name
        varchar status
        timestamptz end_date
    }

    LEGAL_ENTITY {
        uuid id PK
        uuid organization_id FK
        varchar legal_name
        varchar country_code
        varchar registration_number
        boolean is_primary
    }

    DEPARTMENT {
        uuid id PK
        uuid organization_id FK
        uuid parent_department_id FK
        varchar code
        varchar name
        boolean is_active
    }

    ORGANIZATION_MEMBER {
        uuid id PK
        uuid organization_id FK
        uuid user_id FK
        uuid department_id FK
        boolean is_owner
        boolean is_active
    }
```

| Domain Concept | Canonical Definition | Architectural Role & Isolation Scope |
| :--- | :--- | :--- |
| **Organization** | The top-level customer account, legal subscriber entity, and multi-tenant data-isolation boundary. | Enforces PostgreSQL Row-Level Security (`FORCE RLS`), licensing ceilings (`organization_modules`, `organization_permissions`), and data ownership. Every operational record is scoped to an `organization_id`. |
| **Legal Entity** | A registered corporate entity, subsidiary, or employing entity belonging to an Organization (`OrganizationLegalEntity`). | Represents statutory employer registration, tax reporting entities, and international payroll jurisdictions. An Organization may own **multiple Legal Entities** (e.g., US parent + Philippine operating subsidiary). |
| **Department** | An operational unit, division, or cost center structured as a tree within an Organization (`departments`). | Enforces monotonic permission allocation (`ALLOW` at root, `RESTRICT` down the hierarchy). Constrains operational authority of members. |
| **Organization Member** | The enrollment of a verified user (`auth.users`) within a specific Organization (`organization_members`). | Bridges global user identity to organization context. Binds the user to an assigned department, role assignment, and ownership status. |

### 2.2 Preservation of "Company" & "Legal Entity" Semantics

> [!IMPORTANT]
> **Domain Rule: "Company" is NOT a generic synonym for "Organization".**
> The term "Company" in the codebase must NOT be blindly migrated to "Organization".

Repository analysis reveals three distinct existing usages of "Company" that must be preserved:
1. **SaaS Platform Provider / Vendor:** References in footers and copyright notices (e.g., `src/client/components/layout/AppFooter.tsx` referencing `companyName = 'jko.tech'`) denote the software platform vendor, not a customer organization.
2. **Statutory Employer / Legal Entity Subsidiary:** In `src/features/organizations/components/OrganizationSettingsForm.tsx`, "Company" is used in client-facing text to represent registered legal entities ("maintains a designated primary registered company. Additional subsidiaries and international branches..."). This refers to `OrganizationLegalEntity`, not the root isolation boundary.
3. **Colloquial Placeholders & Documentation:** UI placeholders (`name@company.com`, `admin@yourcompany.com`) represent user input hints and do not reflect architectural domain models.

**Rule:** Only identifiers proven to represent the top-level customer data-isolation boundary may migrate from `Tenant` to `Organization`. Domain concepts representing legal employers must use `LegalEntity` (`OrganizationLegalEntity`).

### 2.3 Canonical Terminology Standardization Table

| Canonical Term | Deprecated Legacy Term | Canonical Database Identifier | Canonical Application / API Identifier |
| :--- | :--- | :--- | :--- |
| **Organization** | Tenant | `organizations`, `organization_id` | `Organization`, `organizationId` |
| **Organization Admin** | Tenant Admin | `is_organization_admin` | `isOrganizationAdmin` |
| **Organization Member** | Tenant User / Member | `organization_members` | `OrganizationMember` |
| **Organization Context** | Tenant Context | Session RLS / context helpers | `organizationContext`, `req.organization` |
| **Organization Isolation**| Tenant Isolation | `FORCE ROW LEVEL SECURITY` | Organization Isolation Policy |
| **Organization-Scoped Role**| Tenant-Owned Role | `roles.organization_id` | `Role.organizationId` |
| **Organization Module** | Tenant Module | `organization_modules` | `OrganizationModule` |
| **Organization Permission**| Tenant Permission | `organization_permissions` | `OrganizationPermission` |

---

## 3. CRITICAL SECURITY SPECIFICATION: ELIMINATION OF BOOLEAN-BASED AUTHORIZATION BYPASS

### 3.1 Prohibition of Coarse Boolean Guard Patterns

Prior proposed drafts included coarse administrative route guards following this prohibited pattern:

```typescript
// ❌ PROHIBITED ARCHITECTURAL ANTI-PATTERN:
if (!req.user.isOrganizationAdmin && !isSuperAdmin(req.user)) {
  return res.status(403).json({ error: 'Forbidden: Tenant Admin privilege required' });
}
next();
```

**Architectural Rejection Rationale:**
1. **Bypasses RBAC Precedence:** Bypasses organization module entitlements ($P_{\text{org}}$), department restrictions ($P_{\text{dept}}$), and explicit user-level denials ($P_{\text{user\_denies}}$).
2. **Defeats Least Privilege:** Grants broad operational authority across all business modules to any user with an administrative flag, creating an escalation vector.
3. **Confuses Classification with Authority:** `isOrganizationAdmin` is an administrative *classification* (indicating ownership or admin profile status), **NOT an unrestricted capability grant**.
4. **SuperAdmin Overreach:** Unconditionally bypassing route checks for `isSuperAdmin(req.user)` violates ADR-008, which dictates that SuperAdmins possess platform management rights but cannot execute tenant operational workflows without explicit, audited impersonation.

### 3.2 Granular Permission Authorization Model

Effective authorization for all routes—both administrative and operational—must resolve through the 5-tier evaluation algebra defined in `PAYPULSE_RBAC_PERMISSION_RESOLUTION_SPEC.md`:

$$\mathbf{P}_{\text{effective}} = \Big( \mathbf{P}_{\text{org}} \;\cap\; \mathbf{P}_{\text{dept}} \;\cap\; \big( \mathbf{P}_{\text{role}} \;\cup\; \mathbf{P}_{\text{user\_grants}} \;\cup\; \mathbf{P}_{\text{delegated}} \big) \Big) \;\setminus\; \mathbf{P}_{\text{user\_denies}}$$

Every administrative action in PayPulse requires an explicit, granular permission key drawn from the canonical permission catalog (`src/shared/constants/permissions.ts` and migration `20261122100005_seed_canonical_module_catalog.sql`):

| Administrative Endpoint / Action | Canonical Permission Key | Catalog Status |
| :--- | :--- | :--- |
| View Department Tree / Details | `Department.View` | **Defined** |
| Create New Department Node | `Department.Add` | **Defined** |
| Update Department Attributes | `Department.Edit` | **Defined** |
| Delete Department (Empty) | `Department.Delete` | **Defined** |
| Allocate Department Modules | `DepartmentModule.Edit` | **Defined** |
| Deactivate / Reactivate / Reassign Dept (ADR-012) | `Department.Edit` *(seeded catalog; optional future `Department.Manage` split noted)* | **Defined (`Department.Edit`)** |
| View Personnel Directory | `Profile.View` | **Defined** |
| Create / Invite Users | `Profile.Add` | **Defined** |
| Assign Direct User Permissions | `UserPermission.Edit` | **Defined** |
| View Roles | `Role.View` | **Defined** |
| Create / Edit / Delete Custom Roles | `Role.Add`, `Role.Edit`, `Role.Delete` | **Defined** |
| View / Update Role Permission Matrix | `RolePermission.View`, `RolePermission.Edit` | **Defined** |
| Assign / Update / Revoke User Roles | `UserRole.Add`, `UserRole.Edit`, `UserRole.Delete` | **Defined** |
| Update Organization Profile & Settings | `Organization.Edit` | **Defined** |
| Create / Edit / Delete Legal Entities & Statutory Regs | `Organization.Edit` *(or dedicated `LegalEntity.*`)* | **Unresolved (Pending Catalog Decision)** |
| Manage Entitlements (Platform Only) | `OrganizationModule.Edit` *(Platform SuperAdmin)* | **Defined** |

### 3.3 Strict Remediation Mandate: `requireTenantAdmin` Cannot Bypass Permissions

> [!WARNING]
> **Active Implementation Finding:**
> **26 active Express route registrations** across 6 route files (`access-control.routes.ts`, `department.routes.ts`, `organization.routes.ts`, `role.routes.ts`, `user-role.routes.ts`, `user.routes.ts`) continue to invoke `requireTenantAdmin`. **These routes are NOT compliant with the granular authorization architecture and constitute active remediation items.**

The compatibility export `requireTenantAdmin` (and its alias `requireOrganizationAdmin`):
1. **Must NEVER be used as a substitute for `requirePermission()`**.
2. Is strictly a transitional legacy compatibility export intended to prevent compilation breaks during migration.
3. Does not confer authorization to bypass granular permissions. Every administrative endpoint must declare its exact granular permission via `requirePermission('<ActionKey>')`.
4. **Deprecation Policy:** Deprecated in Stage A1; internal callers migrated to `requirePermission(...)` in Stage A2; fully removed at Stage A4.

### 3.4 Express Middleware Requirements

The canonical Express authorization layer must:
1. **Require Authenticated Context:** Verify caller identity via cryptographically signed JWT issued by an approved issuer.
2. **Validate Membership & Active State:** Confirm active user profile (`profiles.is_active = true`), active organization (`organizations.status = 'Active'`), unexpired subscription (`end_date IS NULL OR end_date >= NOW()`), and active organization membership (`organization_members.is_active = true`).
3. **Establish Trusted Organization Context:** Scoped strictly from server-verified database records; caller-supplied body, query, or arbitrary headers (`X-Organization-Id`) are never trusted.
4. **Invoke Canonical Resolution:** Resolve permissions via `public.get_user_effective_permissions(p_organization_id, p_user_id)` or its cached equivalent.
5. **Enforce `requirePermission(permissionKey)`:** All route handlers must declare their specific required permission key. The middleware performs $O(1)$ set evaluation against `req.permissionSet`.
6. **Fail-Closed Security:** If any check fails, or if context is missing, return HTTP 401 Unauthorized or HTTP 403 Forbidden with zero operational fallback.
7. **Department-less OrgAdmin Recovery Handling:** If an Organization Admin has no assigned department (`department_id IS NULL`), their department ceiling ($P_{\text{dept}}$) evaluates exclusively to administrative categories (`Settings`, `Administration`, `AccessControl`, `Roles`, `Users`, `AuditLogs`). Operational categories evaluate to empty ($A_{\text{ops}} = \emptyset$), strictly enforcing ADR-004.

---

## 4. AUTHORITATIVE BACKWARD-COMPATIBILITY CONTRACT

To ensure zero regressions across active services and APIs during the migration window, a strict backward-compatibility contract governs all interfaces.

### 4.1 Single Source of Truth Invariant

Legacy properties must always be **derived aliases** of canonical properties. They must never exist as independent, separately assignable state variables.

```
Canonical Property (Source of Truth)  ──(Derives)──>  Legacy Compatibility Alias
         organizationId                                        tenantId
      isOrganizationAdmin                                   isTenantAdmin
         Organization                                           Tenant
       req.organization                                       req.tenant
```

**Prohibited Divergent State:**
```typescript
// ❌ REJECTED: Inconsistent dual-state context
const context = {
  organizationId: "d3b07384-d113-40b9-b88d-71b31d0d4e32",
  tenantId: "8f5a2879-1111-4444-8888-000000000000" // CONFLICT!
};
```

### 4.2 Authoritative TypeScript Domain Interfaces

The authoritative domain model resides in `Organization`. Legacy `Tenant` is maintained as a direct, unextended type alias:

```typescript
// Authoritative Domain Interface (src/features/organizations/types.ts)
export interface Organization {
  id: string;
  code: string;
  slug: string;
  name: string;
  legalName?: string | null;
  taxId?: string | null;
  industry: string;
  domain?: string | null;
  logoUrl?: string | null;
  sector: OrganizationSector;
  tier: OrganizationTier;
  status: OrganizationStatus;
  startDate: string;
  endDate?: string | null;

  // Multi-modal work & Statutory registrations
  supportedWorkModes: WorkMode[];
  statutoryIds: Record<string, string>;

  // Dynamic organizational settings
  settings: OrganizationSettings;

  // HRIS / Payroll config
  currency: string;
  timezone: string;
  countryCode: string;
  defaultPayFrequency: PayFrequency;
  modules: string[];

  // Audit metadata
  primaryContactId?: string | null;
  createdAt: string;
  createdBy?: string | null;
  updatedAt: string;
  updatedBy?: string | null;

  // Normalized Legal Entities & Statutory Registrations
  primaryLegalEntity?: OrganizationLegalEntity;
  legalEntities?: OrganizationLegalEntity[];
  statutoryRegistrations?: OrganizationStatutoryRegistration[];

  // Presentation & UI backward-compatibility aliases
  planTier?: OrganizationTier;
  headcount?: number;
  healthStatus?: OrganizationHealth;
  admin?: OrganizationAdmin;
}

/**
 * @deprecated Use `Organization`. Maintained exclusively for compile-time backward compatibility.
 * Removal Gate: Stage A4.
 */
export type Tenant = Organization;
```

### 4.3 Runtime Context & Getters

A compile-time type alias does not provide runtime field mapping. Runtime objects in Express middleware and repositories must enforce single-source-of-truth invariants:

```typescript
// Express Request Context Augmentation
export interface RequestWithOrgContext extends Request {
  organization: Organization; // Canonical source of truth
  user: AuthUserContext;
  effectivePermissions: string[];
  permissionSet: Set<string>;

  // Deprecated runtime alias: Object reference equality required
  readonly tenant?: Organization;
}

// Runtime Middleware Assignment Guarantee:
req.organization = canonicalOrg;
// req.tenant points directly to the exact same object reference:
Object.defineProperty(req, 'tenant', {
  get: () => req.organization,
  enumerable: true,
  configurable: true,
});
```

Similarly, in user authentication contexts:
```typescript
export interface AuthUserContext {
  userId: string;
  organizationId: string; // Canonical source of truth
  email: string;
  isOrganizationAdmin: boolean; // Canonical source of truth
  isSuperAdmin: boolean;
  isActive: boolean;
  departmentId: string | null;

  // Deprecated runtime getters
  readonly tenantId?: string;
  readonly isTenantAdmin?: boolean;
}
```

---

## 5. DETERMINISTIC JWT CLAIM MIGRATION PROTOCOL

The migration of JWT claims follows a deterministic four-stage lifecycle:

```mermaid
flowchart TD
    TokenReceived["JWT Received in Authorization Header"] --> VerifySignature["Verify Signature & Expiry"]
    VerifySignature -- "Invalid" --> Reject401["HTTP 401 Unauthorized"]
    VerifySignature -- "Valid" --> InspectClaims["Inspect Claims:<br/>(organization_id, tenant_id, organizationId, tenantId)"]
    InspectClaims --> NormalizeClaims["Normalize & Validate Formats<br/>(Reject Empty, Whitespace, or Malformed UUIDs)"]
    NormalizeClaims --> CountFound{"How many unique valid<br/>claims present?"}
    CountFound -- "0" --> CheckSuperAdmin{"Is SuperAdmin?"}
    CheckSuperAdmin -- "Yes" --> AllowSuperAdmin["Platform Scope (Org IS NULL)"]
    CheckSuperAdmin -- "No" --> RejectNoOrg["HTTP 401: Missing Organization Claim"]
    CountFound -- "1" --> SetCanonical["Resolve canonical organizationId"]
    CountFound -- "> 1" --> CompareClaims{"Do all present claims have<br/>identical string value?"}
    CompareClaims -- "Identical" --> SetCanonical
    CompareClaims -- "Different Values" --> RejectConflict["HTTP 401: TOKEN_CLAIM_CONFLICT<br/>Immediate Rejection (Fail-Closed)"]
    SetCanonical --> VerifyDB["Authoritative DB Verification<br/>(organization_members.is_active = true)"]
    VerifyDB -- "Not Member / Inactive" --> RejectForbidden["HTTP 403 Forbidden"]
    VerifyDB -- "Active Member" --> EstablishContext["Establish Trusted req.organization Context"]
```

### 5.1 Strict Stage-by-Stage JWT Migration Rules

Recognized organization claims in the compatibility contract:
- Canonical claim: **`organization_id`**
- Temporary legacy claim aliases: **`tenant_id`**, **`organizationId`**, **`tenantId`**

| Stage | Token Issuance Policy | Recognized Claims Accepted | Validation, Normalization & Conflict Behavior |
| :--- | :--- | :--- | :--- |
| **Stage A1 (Specification)** | Specification defined; zero runtime change. | Current runtime accepts `tenant_id`, `organization_id`, `tenantId`, `organizationId`. | Current runtime (`auth.middleware.ts:141`) silently picks first truthy claim; documented as active defect. |
| **Stage A2 (Backend Rollout)** | Newly issued JWTs encode canonical `organization_id` exclusively. | Temporarily accepts all four recognized claims (`organization_id`, `tenant_id`, `organizationId`, `tenantId`). | **STRICT VALIDATION & EQUALITY:** Every present recognized claim must be non-empty, trimmed, canonically normalized, and pass UUID format validation (malformed or empty present claims rejected with HTTP 401). All present claims must resolve to the identical organization ID; divergent values reject immediately with HTTP 401 `TOKEN_CLAIM_CONFLICT`. Trusted server-side `organization_members` verification required. |
| **Stage A3 (Client Rollout)** | Tokens continue issuing canonical `organization_id`. | Frontend session managers (`AuthSessionManager.ts`) and test helpers migrate to `organization_id`; backend continues Stage A2 validation. | Multi-claim format validation and equality enforcement remain active. |
| **Stage A4 (Legacy Deprecation)** | Strictly `organization_id` issued. | **ONLY `organization_id` accepted.** All legacy aliases (`tenant_id`, `organizationId`, `tenantId`) permanently removed from decoder. | Tokens relying on any legacy claim alias are rejected with HTTP 401. |

---

## 6. SECURITY TEST IDENTIFIER TRACEABILITY

### 6.1 Preservation of Stable Historical References

The repository contains six critical security regression test identifiers established in early phases:
- `SEC-TEN-01`: Cross-tenant database read blocked
- `SEC-TEN-02`: Cross-tenant database write blocked
- `SEC-TEN-03`: Forged organization header rejected
- `SEC-TEN-04`: Composite keys prevent tenant manipulation
- `SEC-TEN-05`: Direct PostgREST execution of resolution RPC blocked
- `SEC-TEN-06`: Service-role identity model protection

> [!CAUTION]
> **Audit Rule:** `SEC-TEN-01` through `SEC-TEN-06` must **NOT** be renamed to `SEC-ORG-...` in existing test suites or audit matrices.
> Renaming historical identifiers breaks external compliance traceability, git blame history, and audit references.

### 6.2 Canonical Category Reclassification

The identifiers are formally classified under the canonical category:

$$\mathbf{Category:\; Organization\; Isolation}$$

| Historical Test ID | Canonical Category | Traceable Test Description |
| :--- | :--- | :--- |
| **SEC-TEN-01** | Organization Isolation | Cross-organization database read blocked via PostgreSQL RLS |
| **SEC-TEN-02** | Organization Isolation | Cross-organization database write blocked via PostgreSQL RLS |
| **SEC-TEN-03** | Organization Isolation | Forged organization header (`X-Organization-Id`) rejected |
| **SEC-TEN-04** | Organization Isolation | Composite foreign keys prevent cross-organization role manipulation |
| **SEC-TEN-05** | Organization Isolation | Direct PostgREST execution of resolution RPC blocked for anon/authenticated |
| **SEC-TEN-06** | Organization Isolation | Service-role identity model protected; caller-supplied `userId` ignored |

---

## 7. DECOUPLING: TERMINOLOGY MIGRATION (TRACK A) VS. RBAC IMPLEMENTATION (TRACK B)

```
TRACK A: Terminology Migration Roadmap (Documentation & Naming Refactor)
├── Stage A1: Canonical Definition & Specification Alignment (THIS DOCUMENT)
├── Stage A2: Backend Services, Repositories & Middleware Terminology Refactor
├── Stage A3: Frontend SPA, Components & Test Harness Terminology Refactor
└── Stage A4: Deprecated Legacy Alias & Compatibility Removal

TRACK B: RBAC Architecture Subsystem Implementation (Functionality & DB Migrations)
├── Phase 1: Core Foundation & Immutable Schema Alignment
├── Phase 2: Platform SuperAdmin & Tier 1 Organization Entitlements
├── Phase 3: Tier 2 Department Hierarchy & Monotonic Boundaries (ADR-012 Gate)
├── Phase 4: Tier 3 Reusable Role Portability & Single-Role Invariant
├── Phase 5: Tier 4 Individual User Overrides (GRANT / DENY)
├── Phase 6: Core Engine Compilation & Stored Procedure Deployment
├── Phase 7: Real-Time Cache Invalidation & Event Outbox Bus
├── Phase 8: Tier 5 Temporary Permission Delegation (ADR-013 Gate)
├── Phase 9: Admin UI Matrix, Toolbars & Visual Indication
└── Phase 10: Production Cutover & Hardened RLS Lockdown
```

### 7.1 Non-Interference Governance Invariants

1. **Stage A1 does NOT authorize Phase 1:** Authorizing canonical terminology documentation does not authorize schema mutations or application code modifications.
2. **Stage A2 does NOT authorize Phases 2–4:** Refactoring backend variable names from `tenantId` to `organizationId` does not implement department monotonic inheritance, single-role constraints, or entitlement ceilings.
3. **Stage A3 does NOT authorize Phases 5–7:** Updating React props or test descriptions does not implement outbox event invalidation or GRANT/DENY matrix algebra.
4. **Stage A4 does NOT authorize Phase 10:** Removing deprecated aliases does not constitute production RBAC cutover.
5. **No Phase Dependency Alterations:** The strict phase dependencies ($1 \rightarrow 2 \rightarrow 3 \rightarrow \dots \rightarrow 10$) and the blocking gates of ADR-012 (blocking Phase 3) and ADR-013 (blocking Phase 8) remain completely authoritative and unmodified by this specification.

---

## 8. ENTITLEMENT CEILINGS VS. ACTION PERMISSIONS VS. EFFECTIVE USER PERMISSIONS

The multi-tenant data model defines three distinct tiers of permissions:

1. **Organization Module Entitlement (`organization_modules`):**
   - **Scope:** Organization-wide licensing.
   - **Authority:** Platform SuperAdmin only.
   - **Semantics:** Determines whether a coarse module (e.g., `PayrollProcessing`, `TypeOfLeave`) is active for an Organization. If inactive, all actions belonging to that module are instantly unavailable to all members of the organization.
2. **Organization Action Entitlement (`organization_permissions`):**
   - **Scope:** Granular action ceiling within an enabled module.
   - **Authority:** Platform SuperAdmin only.
   - **Semantics:** Defines whether a specific fine-grained action (e.g., `Payroll.Approve`, `Claim.Export`) is licensed to the organization. This establishes the absolute upper bound ($P_{\text{org}}$). An action not active in this table can never be granted by any downstream role, department, or individual grant.
3. **Department Action Allocation (`department_permissions`):**
   - **Scope:** Department tree branch.
   - **Authority:** Organization Admin.
   - **Semantics:** Restricts organization-entitled actions down the departmental hierarchy ($P_{\text{dept}}$). Monotonic invariant: Root departments allocate actions via `ALLOW`; sub-departments can only subtract via `RESTRICT`.
4. **Effective User Permissions (`public.get_user_effective_permissions`):**
   - **Scope:** Individual user session within an organization.
   - **Authority:** Deterministic SQL resolution engine.
   - **Semantics:** The resulting authorized action set after intersecting candidate grants with organization and departmental ceilings and subtracting explicit `DENY` overrides.

---

## 9. RECONCILED TEST RUNNER EVIDENCE & MIGRATION HISTORY

### 9.1 Test-Runner Output Reconciliation (655 Tests / 38 Suites)

The empirical test execution (`npm test`, Vitest v3.2.7) evaluated **38 test files** containing **655 total tests**. 

> [!IMPORTANT]
> **Authoritative Test Evidence Statement:**
> **No application assertion failures were observed among the 445 executed passing tests. A further 194 tests remain unverified because of environment restrictions. Their application-level correctness cannot be concluded until they execute successfully in a suitable environment.**

$$\mathbf{Total\; Tests:\;} 655 = 445 \text{ (PASSED)} + 16 \text{ (SKIPPED)} + 194 \text{ (BLOCKED by Environment)} + 0 \text{ (FAILED Defect)}$$

| Test Category | Suite Count | Test Count | Percentage | Detailed Technical Root Cause & Evidence Reference |
| :--- | :--- | :--- | :--- | :--- |
| **PASSED** | **25 suites** | **445 tests** | 67.9% | Pure unit tests, UI component tests, PGlite in-memory tests, design-system tokens, toast catalogs, and sidebar tests execute and pass cleanly. |
| **SKIPPED** | **1 suite** | **16 tests** | 2.4% | `tests/integration/phase1-3-foundation-live.integration.test.ts` marked skipped by Vitest suite configuration pending cloud test credentials. |
| **BLOCKED (Environment: Local Socket EACCES)** | **11 suites** | **185 tests** | 28.3% | Windows sandboxed execution disallows dynamic localhost TCP port binding (`Error: connect EACCES 127.0.0.1:<port>`). Supertest HTTP server spin-up fails closed due to sandbox OS security policies. |
| **BLOCKED (Environment: Supabase DNS ENOTFOUND)** | **1 suite** | **9 tests** | 1.4% | `tests/integration/security-postgres.integration.test.ts` failed due to sandbox DNS network isolation (`TypeError: fetch failed: ENOTFOUND fsnfqnbixitmmjmeogml.supabase.co`). |
| **FAILED (Assertion / App Defect)** | **0 suites** | **0 tests** | 0.0% | Zero test assertion failures observed among passing suites; runner failures in blocked suites remain unverified. |
| **TOTAL** | **38 suites** | **655 tests** | **100.0%** | **Reconciliation complete.** Evidence log: `task-62.log`. |

### 9.2 Reconciled Migration History: 27 Frozen Baseline vs. 31 Migration Files on Disk

A detailed directory audit of `supabase/migrations/` separates repository immutability governance, local PGlite execution evidence, prior audit assertions, and direct remote ledger verification:

- **Direct Local PGlite Execution (`task-62.log`):** Three passing Vitest integration suites (`database-function-security-hardening.integration.test.ts` [13/13], `security-phase1-2-provisioning.integration.test.ts` [12/12], `supabase-performance-advisor-remediation.integration.test.ts` [15/15]) invoke `createMigratedDb()` (`tests/integration/helpers/pg-harness.ts:49-61`), executing **all 31 `.sql` files** sequentially in PGlite with zero errors.
- **Direct Remote Ledger Inspection (Current Audit):** **UNVERIFIED (0/31)** — sandbox DNS isolation (`ENOTFOUND fsnfqnbixitmmjmeogml.supabase.co`) prevents direct querying of remote `supabase_migrations.schema_migrations`.
- **Prior Audit Document Assertions:** `PAYPULSE_AUTHORIZATION_ARCHITECTURE_REVIEW_AND_IMPLEMENTATION_PLAN.md:12` and `PAYPULSE_ENVIRONMENT_AND_DEPLOYMENT_TRACKER.md:9` report migrations 1–19 (`20261104000001`–`20261121000019`) applied on dev project `fsnfqnbixitmmjmeogml`. Later engineering docs (`SECURITY_REMEDIATION_DECISION_LOG.md:17`, `CONSOLIDATED_DATABASE_GUIDE.md:4`) variously assert 27 or 29 applied remotely; all remote deployment states remain **UNVERIFIED** in this read-only session.

| Migration Ledger Category | File Count | Timestamp Range | Evidence Classification |
| :--- | :--- | :--- | :--- |
| **Migration Files on Disk** | **31 files** | `20261104000001` – `20261123130000` | **Directly Observed** in `supabase/migrations/`. |
| **Local PGlite Execution** | **31 files** | `20261104000001` – `20261123130000` | **Directly Observed PASS** in `task-62.log` via `createMigratedDb()`. |
| **Frozen Core Baseline (`AGENTS.md`)** | **27 files** | `20261104000001` – `20261122100007` | **Repository Governance Rule** (immutability boundary, not remote deployment proof). |
| **Forward Hardening Migrations** | **4 files** | `20261122120000` – `20261123130000` | **Directly Observed on Disk** & PGlite PASS; remote deployment **UNVERIFIED**. |
| **Prior Audit Remote Baseline** | **19 files** | `20261104000001` – `20261121000019` | **Prior Audit Assertion** (`fsnfqnbixitmmjmeogml`); direct remote check **UNVERIFIED**. |
| **Baseline Remote Gap (20–27) + Forward (28–31)** | **12 files** | `20261121000020` – `20261123130000` | **Remote Deployment UNVERIFIED** in current audit. |

---

## 10. REPRODUCIBLE REPOSITORY TERMINOLOGY INVENTORY

### 10.1 Methodology & Measurement Distinctions

To ensure audit precision, the terminology inventory separates **matching lines** from **literal token occurrences**. 

> [!NOTE]
> **Measurement Distinction:**
> - **Matching Line:** A physical line of source code that contains at least one match for the pattern `tenant` (case-insensitive).
> - **Literal Token Occurrence:** The exact count of individual `tenant` substring tokens matching within that line. For example, in `src/features/roles/role.service.ts:467`, the line `if (actor && !isSuper && actor.tenantId && ur.tenantId !== actor.tenantId)` represents **1 matching line** but **3 literal token occurrences**.

```powershell
# Reproducible PowerShell Inventory Command:
$srcFiles = Get-ChildItem -Path "src" -Recurse -File -Include "*.ts", "*.tsx", "*.js", "*.jsx", "*.md"
# Iterates lines, counting both matching lines and [regex]::Matches($line, "tenant", "IgnoreCase").Count
```

### 10.2 Metric Breakdown in `src/` (84 Files — Reconciled Additive Totals)

All line-based categories below are **mutually exclusive** (using precedence: Comment $\rightarrow$ Compatibility $\rightarrow$ Guard $\rightarrow$ Boolean Flag $\rightarrow$ Type $\rightarrow$ UI $\rightarrow$ Executable Logic). Both matching lines (`1,101`) and literal `tenant` substring tokens on those lines (`1,451`) reconcile with zero discrepancy:

```
Line-Based Classification Category (Mutually Exclusive)   Matching Lines    Literal Tokens
------------------------------------------------------------------------------------------
Executable Logic (Variables / Properties / Args)                932             1,259
Comment / Documentation (Non-executable)                         79                84
Legacy Route Guard / Middleware (requireTenantAdmin)             37                39
Legacy Boolean Admin Flag (isTenantAdmin)                        36                51
UI / Presentation / Label / Placeholder                           7                 7
Type / Interface Declaration                                      6                 6
Compatibility References (Getters / Aliases / req.tenant)         4                 5
------------------------------------------------------------------------------------------
RECONCILED TOTAL in `src/`                                    1,101             1,451
```

**Mutually Exclusive Token-Level Identifier Breakdown in `src/` (Sums to 1,451 Literal Tokens):**
- `tenantId` (exact camelCase identifier): **569 literal tokens**
- `tenant_id` (exact snake_case identifier): **4 literal tokens**
- `isTenantAdmin` (exact boolean flag identifier): **41 literal tokens** *(across 37 matching lines: 36 classified under Legacy Boolean Admin Flag + 1 classified under Compatibility Reference at `src/shared/types/index.ts:268`)*
- `requireTenantAdmin` (exact guard identifier): **37 literal tokens** *(across 37 matching lines: 26 active route registrations + 6 route imports + 4 middleware defs/exports + 1 `AGENTS.md` doc)*
- `req.tenant` (exact runtime context reference): **1 literal token**
- Other `tenant`-containing tokens (types, strings, comments, labels): **799 literal tokens**
- **Sum:** $569 + 4 + 41 + 37 + 1 + 799 = \mathbf{1,451}$ literal tokens (zero discrepancy).

### 10.3 Cross-Repository Scope Comparison

The search across `src/` covers application and server logic, but does not represent the entire repository. The table below documents occurrences across all repository directories:

| Repository Directory | Files With Matches | Matching Lines | Literal Token Occurrences | Architectural Role & Classification |
| :--- | :--- | :--- | :--- | :--- |
| `src/` | **84 files** | **1,101 lines** | **1,451 tokens** | Active application code, services, controllers, React components, and shared types. |
| `supabase/migrations/` | **19 files** | **120 lines** | **124 tokens** | Immutable SQL migration history. Permanent historical preservation. |
| `tests/` | **26 files** | **1,021 lines** | **1,289 tokens** | Vitest test suites. Contains preserved historical test IDs (`SEC-TEN-01..06`) and compatibility shims. |
| `docs/` | **75 files** | **757 lines** | **939 tokens** | Architectural documentation, historical ADRs (`ADR-005`, `ADR-007`), and audit reports. |
| **TOTAL REPOSITORY** | **204 files** | **2,999 lines** | **3,803 tokens** | **Full repository scope.** |

### 10.4 Exclusions & Justifications

The following directories were explicitly excluded from the inventory:
1. `.git/`: Internal version control ledger.
2. `node_modules/`: Third-party vendor dependencies.
3. `dist/`, `build/`, `.output/`: Compiled distribution bundles.
4. `.gemini/`: Tool metadata and execution logs.

---

## 11. GOVERNANCE & APPROVAL STATUS

| Subsystem / Governance Component | Current Status | Governance Authority | Blocking Dependencies |
| :--- | :--- | :--- | :--- |
| **Terminology Architecture (Track A)** | **Ratified Specification Baseline** | Architecture Review Board | Strictly Documentation Only; Code Refactoring Pending Implementation Authorization |
| **RBAC Architecture (Track B)** | **Ratified Specification Baseline** | Architecture Review Board | Product Owner Sign-Off Required for Rollout |
| **ADR-011 (Anti-Self-Approval)** | **DEFERRED** | Product Owner | Deferred outside Core RBAC Scope (Reserved for Workflow Engine) |
| **ADR-012 (Department Decommissioning)** | **APPROVED — Product Owner Decision (2026-11-25)** | Product Owner | Policy Approved (Option B); Phase 3 Implementation **NOT AUTHORIZED** |
| **ADR-013 (720-Hour Delegation Cap)** | **APPROVED — Product Owner Decision (2026-11-25)** | Product Owner | Policy Approved (Option A); Phase 8 Implementation **NOT AUTHORIZED** |
| **Phase Implementation Authorization** | **STRICTLY NOT GRANTED** | Product Owner & ARB | Terminology Stages A2–A4 and RBAC Phases 1–10 remain strictly blocked |

---
*End of Canonical Specification — PayPulse Architecture Review Board*
