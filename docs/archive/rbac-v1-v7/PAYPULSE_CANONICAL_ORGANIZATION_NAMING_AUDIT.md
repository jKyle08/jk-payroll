# PAYPULSE — CANONICAL ORGANIZATION NAMING & REPOSITORY-WIDE STANDARDIZATION AUDIT

**Document Reference:** `docs/security/PAYPULSE_CANONICAL_ORGANIZATION_NAMING_AUDIT.md`  
**Document Version:** `1.1.0-ORGANIZATION-NAMING-AUDIT`  
**Date:** November 25, 2026  
**Authors:** Principal Software Architect, Domain-Driven Design Specialist, Application Security Architect, Database Architect, Independent QA Auditor  
**Project:** PayPulse (JK Payroll)  
**Execution Mode:** **STRICTLY READ-ONLY FOR APPLICATION CODE, MIGRATIONS & CONFIGS — DOCUMENTATION ONLY**  
**Implementation Authorization Status:** **Terminology Stages A2–A4 STRICTLY NOT AUTHORIZED**

---

## 1. EXECUTIVE SUMMARY & CANONICAL DOMAIN TERMINOLOGY

This audit establishes one authoritative naming convention for **Organization** across the complete PayPulse repository (PostgreSQL, SQL functions, JWT claims, Express backend, React 19 frontend, API contracts, tests, scripts, configuration, and documentation), eliminating unexplained naming drift and deprecated `Tenant`-based authorization concepts.

### 1.1 Distinct Canonical Domain Entities

| Domain Concept | Canonical Name | Isolation / Domain Role | Distinct From |
| :--- | :--- | :--- | :--- |
| **Customer Account & Isolation Boundary** | **Organization** | Top-level subscriber account, billing/licensing boundary, and PostgreSQL `FORCE RLS` isolation boundary (`organizations.id`). | Legal Entity, Department |
| **User Membership** | **Organization Member** | Enrollment binding a global `auth.users` identity to one `Organization`, one `Department`, and one `Role` (`organization_members`). | Profile (global user identity) |
| **Employer / Subsidiary Entity** | **Organization Legal Entity** | Registered corporate/statutory employer belonging to an `Organization` (`organization_legal_entities`). An Organization may own multiple Legal Entities. | Organization (never collapse) |
| **Organizational Unit** | **Department** | Tree-structured operational unit enforcing monotonic Tier 2 permission ceilings (`departments`). | Organization, Legal Entity |
| **Permission Template** | **Role** | Reusable organization-scoped permission profile (`roles`, `role_type = 'CUSTOM'`). | Organization Member |

### 1.2 Preservation of "Company" Semantics
`"Company"` is **NOT** automatically renamed to `"Organization"`. Repository inspection confirms:
- `src/client/components/layout/AppFooter.tsx` (`companyName = 'jko.tech'`) refers to the SaaS platform vendor.
- `src/features/organizations/components/OrganizationSettingsForm.tsx` refers to registered employer subsidiaries (**Organization Legal Entity**).
- UI input placeholders (`name@company.com`) are colloquial user hints.

---

## 2. CANONICAL NAMING CONVENTIONS BY TECHNOLOGY LAYER

Database and protocol serialization use **`snake_case`**; TypeScript and JSON API contracts use **`camelCase`**. Conversions MUST occur at explicit, tested serialization boundaries — never via duplicate independently mutable fields.

| Layer | Canonical Naming | Deprecated / Prohibited Equivalents |
| :--- | :--- | :--- |
| **PostgreSQL Tables** | `organizations`, `organization_members`, `organization_modules`, `organization_permissions` | `tenants`, `tenant_modules` |
| **PostgreSQL Foreign Keys & Local Variables** | `organization_id` | `tenant_id` |
| **PostgreSQL Function Input Parameters** | `p_organization_id` | `p_tenant_id` |
| **JWT Organization Claim** | `organization_id` | `tenant_id`, `tenantId`, `organizationId` |
| **API JSON Request / Response Field** | `organizationId` | `tenantId`, `tenant_id` |
| **TypeScript Variables & Properties** | `organizationId`, `isOrganizationAdmin` | `tenantId`, `isTenantAdmin` |
| **TypeScript Interfaces** | `Organization`, `OrganizationMember`, `OrganizationContext` | `Tenant` (deprecated alias only) |
| **Backend Express Request Context** | `req.organization` | `req.tenant` (deprecated getter only) |
| **Backend Route Authorization Guard** | `requirePermission('<Module.Action>')` | `requireTenantAdmin`, `requireOrganizationAdmin` (coarse boolean bypass prohibited) |
| **Frontend React Context** | `OrganizationContext` | `TenantContext` |

---

## 3. REPRODUCIBLE REPOSITORY-WIDE NAMING SCAN

### 3.1 Scan Methodology & Exclusions

The entire repository was scanned using a deterministic, read-only Node.js script (`scan_naming.mjs`) executed against the workspace root on November 25, 2026:
- **Excluded Directories:** `.git/`, `node_modules/`, `dist/`, `build/`, `.output/`, `.gemini/`, `.vite/`, `coverage/`.
- **Excluded Files:** Lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`) and binary assets (`.png`, `.ico`, `.svg`, `.woff*`, `.pdf`, `.wasm`, etc.).
- **Measurement Distinction:** **Matching Lines** (physical lines containing $\ge 1$ match) are reported strictly separately from **Literal Token Occurrences** (exact count of matched substrings/identifiers across all lines).

### 3.2 Repository-Wide Summary Metrics

| Metric | Value | Notes |
| :--- | :---: | :--- |
| **Total Repository Files Scanned** | **412** | All non-binary source, SQL, test, config, script, and doc files |
| **Total Matching Files (`tenant` OR `organization`, CI)** | **280** | 68.0% of repository files |
| **Total Matching Lines (`tenant` OR `organization`, CI)** | **9,932** | Physical lines matching either term |
| **Total Literal Token Occurrences (`tenant` OR `organization`, CI)** | **13,981** | `3,924` `tenant` + `10,057` `organization` |
| **Files Matching `tenant` (case-insensitive)** | **221** | `3,098` matching lines / `3,924` literal tokens |
| **Files Matching `organization` (case-insensitive)** | **250** | `7,654` matching lines / `10,057` literal tokens |

### 3.3 Exact Token-Level Identifier Inventory (Entire Repository)

| Identifier / Pattern | Affected Files | Matching Lines | Literal Token Occurrences | Status / Classification |
| :--- | :---: | :---: | :---: | :--- |
| `organization_id` (exact word) | 122 | 1,702 | **1,971** | **Canonical (SQL / JWT)** |
| `organizationId` (exact word) | 54 | 452 | **513** | **Canonical (TS / API JSON)** |
| `Organization` (exact word `\bOrganization\b`) | 177 | 820 | **879** | **Canonical (Domain / Interface)** |
| `Organization` (case-sensitive substring) | 200 | 1,630 | **1,809** | **Canonical (includes `OrganizationMember`, etc.)** |
| `organization_modules` (exact word) | 62 | 163 | **166** | **Canonical (DB Table)** |
| `isOrganizationAdmin` (exact word) | 11 | 18 | **18** | **Canonical Classification Flag (NOT Auth Bypass)** |
| `req.organization` (exact) | 4 | 8 | **8** | **Canonical Express Context** |
| `tenant_id` (exact word) | 10 | 17 | **17** | **Deprecated Legacy** (`4` in `src/`, `1` in `tests/`, `1` in `supabase/seeds/`, `9` in `docs/`, `2` in root) |
| `tenantId` (exact word) | 73 | 657 | **778** | **Deprecated Legacy** (`569` in `src/`, `188` in `tests/`, `20` in `docs/`, `1` in root) |
| `Tenant` (exact word `\bTenant\b`) | 97 | 498 | **543** | **Deprecated Legacy / Historical** (`130` in `src/`, `181` in `tests/`, `185` in `docs/`, `25` in `supabase/`, `22` in root) |
| `Tenant` (case-sensitive substring) | 124 | 1,095 | **1,242** | **Deprecated Legacy / Historical** (includes `TenantAdmin`, `TenantModule`) |
| `isTenantAdmin` (exact word) | 44 | 161 | **169** | **Deprecated Legacy Auth Flag** (`41` in `src/`, `87` in `tests/`, `39` in `docs/`, `2` in root) |
| `requireTenantAdmin` (exact word) | 26 | 90 | **92** | **Deprecated Legacy Auth Guard** (`37` in `src/`, `3` in `tests/`, `52` in `docs/`) |
| `requireOrganizationAdmin` (exact word) | 3 | 3 | **3** | **Deprecated Alias (Coarse Admin Guard Prohibited)** |
| `req.tenant` (exact) | 2 | 5 | **5** | **Deprecated Compatibility Alias** (`1` in `src/`, `4` in `docs/`) |
| `tenant_modules` (exact word) | 3 | 5 | **5** | **Deprecated Stale Seed / Historical Ref** |
| **Semantic Candidates** (`companyId`, `company_id`, `accountId`, `account_id`, `customerId`, `customer_id`, `workspaceId`, `workspace_id`) | **0** | **0** | **0** | **Verified Zero Occurrences Across Entire Repository** |

### 3.4 Occurrences by Directory

| Directory / File Group | Files Scanned | `tenant` Files | `tenant` Lines | `tenant` Tokens | `org` Files | `org` Lines | `org` Tokens | `tenant_id` | `tenantId` | `organization_id` | `organizationId` | `isTenantAdmin` | `requireTenantAdmin` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `src/` | 212 | 84 | 1,101 | 1,451 | 94 | 2,010 | 2,348 | 4 | 569 | 47 | 370 | 41 | 37 |
| `tests/` | 40 | 26 | 1,021 | 1,289 | 27 | 1,075 | 1,243 | 1 | 188 | 242 | 121 | 87 | 3 |
| `supabase/migrations/` | 31 | 19 | 120 | 124 | 30 | 1,488 | 1,961 | 0 | 0 | 670 | 0 | 0 | 0 |
| `supabase/seeds/` | 1 | 1 | 20 | 24 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 |
| `supabase/seed.sql` | 1 | 1 | 16 | 16 | 1 | 56 | 68 | 0 | 0 | 21 | 0 | 0 | 0 |
| `supabase/clean_and_seed_superadmin.sql` | 1 | 1 | 14 | 14 | 1 | 49 | 58 | 0 | 0 | 20 | 0 | 0 | 0 |
| `supabase/rollbacks/` | 1 | 1 | 4 | 4 | 1 | 71 | 96 | 0 | 0 | 38 | 0 | 0 | 0 |
| `supabase/staging/` | 2 | 2 | 5 | 5 | 2 | 68 | 86 | 0 | 0 | 32 | 0 | 0 | 0 |
| `supabase/config.toml` | 1 | 1 | 3 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `supabase/.temp/` & `AGENTS.md` | 10 | 0 | 0 | 0 | 2 | 4 | 6 | 0 | 0 | 2 | 0 | 0 | 0 |
| `scripts/` | 1 | 1 | 1 | 1 | 1 | 26 | 27 | 0 | 0 | 15 | 0 | 0 | 0 |
| `docs/` | 98 | 78 | 752 | 938 | 87 | 2,762 | 4,105 | 9 | 20 | 874 | 22 | 39 | 52 |
| `(root)` configs & docs | 13 | 6 | 41 | 54 | 3 | 44 | 58 | 2 | 1 | 10 | 0 | 2 | 0 |
| **TOTAL** | **412** | **221** | **3,098** | **3,924** | **250** | **7,654** | **10,057** | **17** | **778** | **1,971** | **513** | **169** | **92** |

---

## 4. NINE-CATEGORY OCCURRENCE CLASSIFICATION INVENTORY

Every identified repository occurrence maps to one of the 9 mandatory governance categories:

| # | Classification Category | Representative Paths & Line References | Identifiers & Counts | Security Impact? | Recommended Action |
| :-: | :--- | :--- | :--- | :---: | :--- |
| **1** | **Canonical usage** | `supabase/migrations/20261104000001..20261123130000`; `src/features/organizations/types.ts`; `src/server/middleware/auth.middleware.ts:281,292` | `organization_id` (1,971), `organizationId` (513), `Organization` (879), `organization_modules` (166), `req.organization` (8) | **NO** (Target baseline) | Preserve as authoritative standard. |
| **2** | **Deprecated legacy usage (Active Runtime)** | `src/features/*/*.routes.ts` (6 files, 26 routes); `src/server/middleware/auth.middleware.ts:47,141,253,257,282,286`; `src/server/middleware/rbac.guard.ts:103,115`; `src/server/db/repository.ts`; `src/features/roles/role.service.ts`; `src/features/roles/user-role.controller.ts:27,40,79,110` | `requireTenantAdmin` (37 in `src/`), `isTenantAdmin` (41 in `src/`), `tenantId` (569 in `src/`), `tenant_id` (4 in `src/`), `req.tenant` (1 in `src/`) | **YES (HIGH)** — Coarse boolean bypasses & first-truthy JWT fallback | Migrate routes to `requirePermission(...)` and refactor variables to `organizationId` in **Stage A2** (backend) & **Stage A3** (frontend). |
| **3** | **Temporary compatibility implementation** | `src/shared/constants/permissions.ts:24-25,38-43,75-80`; `src/server/middleware/rbac.guard.ts:58-66,79-83`; `src/server/middleware/auth.middleware.ts:80,293`; `src/shared/types/index.ts` (`Tenant = Organization` alias) | `TENANT`/`TENANT_MODULE` permission aliases, `requireOrganizationAdmin`, `req.tenant` alias | **MEDIUM** — Must remain strictly derived (never independent mutable state) | Enforce derived-only getters in Stage A2; remove completely in **Stage A4**. |
| **4** | **Historical migration reference** | `supabase/migrations/` (19 files, e.g., `20261121000020`, `20261122100005:39-43,74-78`, `20261122150000:140,213,244`) | 120 lines / 124 tokens (`Tenant.View` compat seed, `TENANTADMIN` role code normalization, `is_existing_trusted_tenant_admin_*`) | **NO** (Immutable history) | **PERMANENT EXCEPTION.** Never edit applied migrations. Any function rename uses forward-only migrations. |
| **5** | **Historical audit record** | `docs/security/` (78 files, `PAYPULSE_*`, `SECURITY_REMEDIATION_*`, `PHASE_3_*`), `tests/` (`SEC-TEN-01..06`) | `SEC-TEN-01..06`, historical ADR prose, audit reports (752 lines / 938 tokens in `docs/`) | **NO** | **PERMANENT EXCEPTION** for historical reports & `SEC-TEN-01..06` IDs (reclassified under category **Organization Isolation**). |
| **6** | **External protocol or library requirement** | `supabase/config.toml:331,352,353` (`single-tenant Azure`, `tenant = "my-auth0-tenant"`, `tenant_region = "us"`) | 3 lines / 4 tokens | **NO** | **PERMANENT EXCEPTION.** Supabase CLI / Azure / Auth0 OAuth configuration keys. |
| **7** | **Unrelated business concept** | `src/client/components/layout/AppFooter.tsx` (`companyName = 'jko.tech'`); `src/features/organizations/components/OrganizationSettingsForm.tsx` ("primary registered company"); UI placeholders (`name@company.com`) | `"Company"` / `companyName` (0 `companyId` tokens) | **NO** | **PRESERVE.** Represents SaaS vendor or `OrganizationLegalEntity`, not `Organization`. |
| **8** | **Genuine naming inconsistency** | `supabase/seeds/20261101000001_seed_catalog.sql` (references non-existent `public.tenants`, `public.tenant_modules`, `tenant_id`, `is_tenant_admin`); `src/client/core/auth/AuthSessionManager.ts:21` (`tenant_id?: string`); `src/client/RootApp.tsx:83` (`'Tenant Admin'` UI label) | `supabase/seeds/` (20 lines / 24 tokens), `AuthSessionManager.ts:21`, `RootApp.tsx:83` | **MEDIUM** — Stale seed script fails on current schema; client JWT type leaks legacy `tenant_id` | Archive/remove obsolete `20261101000001_seed_catalog.sql` and update client session/labels in Stage A3 (when authorized). |
| **9** | **Unresolved semantic ambiguity** *(Resolved in PO-DEC-01 & PO-DEC-02)* | `src/shared/constants/permissions.ts:21,112-117` (`PayrollComputation`) vs. `20261122100005:21,112-115` (`PayrollProcessing`); 6 Legal Entity / Statutory Registration routes in `organization.routes.ts` | Module code mismatch (`PayrollComputation` vs `PayrollProcessing`) & 6 previously unmapped routes | **HIGH** — Potential route/catalog permission mismatch | **RESOLVED IN DESIGN (`PO-DEC-01`, `PO-DEC-02`):** Standardize on `PayrollProcessing`, add `TaxSettings` CRUD when implemented, and add dedicated `LegalEntity.*` & `StatutoryRegistration.*` via forward migration when authorized. |

---

## 5. JWT CANONICALIZATION & API SERIALIZATION BOUNDARY SPECIFICATION

### 5.1 Canonical JWT Claim Contract

```json
{
  "sub": "user-uuid",
  "organization_id": "organization-uuid",
  "app_metadata": {
    "organization_id": "organization-uuid"
  }
}
```

- **Target State (Stage A4):** Issuers emit ONLY `organization_id` (and `app_metadata.organization_id` for Supabase Auth). Decoders accept ONLY `organization_id`.
- **Compatibility Window (Stages A2–A3):**
  1. Inspect all four recognized claims: `organization_id`, `tenant_id`, `organizationId`, `tenantId` (plus `app_metadata.organization_id`; **NEVER `user_metadata`**).
  2. Reject any present claim that is empty, whitespace-only, or not a valid UUID (**HTTP 401 `INVALID_ORGANIZATION_CLAIM`**).
  3. Require strict string equality (lowercased UUID) across all present claims. Any divergence immediately rejects with **HTTP 401 `TOKEN_CLAIM_CONFLICT`** (eliminating first-truthy fallback).
  4. Verify active membership against PostgreSQL `public.organization_members`. Never allow `X-Organization-Id` headers or request body fields to override the authenticated organization context.

### 5.2 Explicit API & Layer Serialization Boundaries

```
PostgreSQL (snake_case)         JWT Claim (snake_case)         Express / React TS (camelCase)        API JSON (camelCase)
───────────────────────         ──────────────────────         ──────────────────────────────        ────────────────────
organizations.id          <──>  organization_id          <──>  Organization.id                 <──>  id
*.organization_id         <──>  organization_id          <──>  organizationId                  <──>  organizationId
p_organization_id (RPC)   <──>  (bound from req.user)    <──>  req.organization.id             <──>  (never trusted from body)
organization_members      <──>  (DB-verified)            <──>  OrganizationMember              <──>  OrganizationMemberDTO
```

- **No Dual Mutable Fields:** During Stages A2–A3, if a temporary API response or request context exposes `tenantId` or `req.tenant` for backward compatibility, it MUST be a **read-only derived getter** from `organizationId` / `req.organization` (`Object.defineProperty(..., { get: () => req.organization })`). Incoming request bodies containing both `organizationId` and `tenantId` with different values MUST fail closed with **HTTP 400 `PAYLOAD_FIELD_CONFLICT`**.

---

## 6. STAGE A4 LEGACY REMOVAL CRITERIA & ACCEPTANCE GATES

> [!IMPORTANT]
> **Zero Unexplained Active Legacy Usage Standard:** Stage A4 does **NOT** require zero `tenant` strings in immutable historical SQL migrations (`supabase/migrations/`), historical audit records (`docs/`, `SEC-TEN-01..06`), or external protocol/library configurations (`supabase/config.toml`). It requires **zero unexplained active legacy usage** across runtime application code, JWT decoding/issuance, and API contracts.

Legacy `Tenant` compatibility aliases (`tenant_id`, `tenantId`, `isTenantAdmin`, `requireTenantAdmin`, `requireOrganizationAdmin`, `req.tenant`, `Tenant` type alias, `Tenant.*` / `TenantModule.*` permission aliases) may be removed in **Stage A4** ONLY when ALL criteria are verified:

1. **Zero Unexplained Active Legacy Usage in `src/`:** Re-running `scan_naming.mjs` confirms `0` unexplained active runtime occurrences of `requireTenantAdmin`, `requireOrganizationAdmin`, `isTenantAdmin`, `req.tenant`, `tenantId`, and `tenant_id` in `src/` (preserving documented historical, audit, and external-protocol exceptions).
2. **All 26 Legacy Admin Routes Migrated:** Including the 6 Legal Entity / Statutory Registration routes mapped to dedicated `LegalEntity.*` and `StatutoryRegistration.*` keys (`PO-DEC-01`).
3. **JWT Telemetry Gate:** 100% of JWTs issued use `organization_id` exclusively, and production/staging auth logs confirm zero legacy-claim tokens for $\ge 14$ consecutive days (exceeding max token TTL + refresh lifetime).
4. **Full Automated Test Suite Pass:** All 655+ tests (baseline verified at 38 files / 655 tests per Gate D evidence, plus newly added JWT conflict and cross-organization isolation tests) pass with 0 failures and 0 environment-blocked suites.
5. **Explicit Stage A4 Authorization:** Separate Product Owner authorization granted for Stage A4.

---
*End of Canonical Organization Naming Audit (`1.1.0-ORGANIZATION-NAMING-AUDIT`). Strictly Read-Only — Terminology Stages A2–A4 Remain NOT AUTHORIZED.*
