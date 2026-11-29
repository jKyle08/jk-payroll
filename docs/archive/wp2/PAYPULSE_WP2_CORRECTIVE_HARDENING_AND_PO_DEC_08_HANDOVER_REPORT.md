# PayPulse — WP2 Corrective Hardening & PO-DEC-08 Safeguards Handover Report

**Document Reference:** `PAYPULSE_WP2_CORRECTIVE_HARDENING_AND_PO_DEC_08_HANDOVER_REPORT.md`  
**Date:** November 28, 2026  
**Project:** PayPulse (JK Payroll)  
**Repository:** `C:\Users\HP_06\.gemini\antigravity-ide\scratch\jk-payroll` (`main` @ `c0576a40e90adfd0e0b19d99357c220523f6a9a7`)  
**Authorized Development Database:** `mdonkcclybalmvathrez` (`Jk-Auth`, PostgreSQL `17.12`)  
**Protected Main Database:** `fsnfqnbixitmmjmeogml` *(STRICTLY UNTOUCHED — ZERO ACCESS)*  
**Authorized Scope:** WP2 Corrective Hardening (`WP2-REV-02`, `WP2-REV-04`, `WP2-REV-05`) + `PO-DEC-08` Option A Safeguards ONLY

---

## 1. Executive Summary and Final Verdict

### Verdict: **`COMPLETE — VERIFIED ON DEVELOPMENT (POSTGRESQL 17.12)`**

All four authorized items from the WP2 independent security review and `PO-DEC-08` Option A approval have been implemented and verified with reproducible evidence:

1. **`WP2-REV-02` (CLOSED):** Forward-only migration `20261128000002_wp2_rev02_actor_profile_locking_and_revalidation.sql` adds leaf lock `L6` (`public.profiles FOR SHARE ORDER BY id ASC`) and post-lock actor profile active & non-SuperAdmin revalidation (`40001` / `42501`), proven live across 9 independent-connection PostgreSQL 17.12 concurrency races.
2. **`WP2-REV-04` (CLOSED):** `validateUserOrganizationMembership()` and `fetchOrganizationById()` no longer read from or cache into the process-local in-memory `db` repository in live `development` or `production` runtimes; offline in-memory fixtures are restricted strictly to offline unit tests.
3. **`WP2-REV-05` (CLOSED):** `GET /api/user-roles` (`listUserRolesResolved()`) reads committed PostgreSQL `user_roles` / `organization_members` / `profiles` / `roles` / `organizations` state when a live Supabase client is active; `POST /api/auth/switch-organization` refreshes and returns verified `isOrganizationOwner` and `isTenantAdmin`; frontend `AppLayout.handleSelectScope()` resets `isOrganizationOwner: false` on local org switch.
4. **`PO-DEC-08` Option A Safeguards (IMPLEMENTED):** Added maintainable source-level + behavioral CI guards in `tests/wp2-corrective-hardening.test.ts` enforcing frontend credential isolation, single centralized RPC invocation (`src/features/roles/role.service.ts`), mandatory `authenticateJwt` + `requireOrganizationOwner` guards, strict rejection of client-supplied actor/org fields, cross-org header protection, and `service_role`-only SQL `EXECUTE` grants.

**Zero TypeScript errors (`tsc --noEmit`), clean production client build (`vite build`), `48/48` Vitest suites (`790/790` tests) passing, and `9/9` real PG 17.12 concurrency races passing.**

---

## 2. Exact Findings Addressed and Closure Status

| Finding / Safeguard | Pre-Hardening Status | Post-Hardening Status | Primary Reproducible Evidence |
| :--- | :---: | :---: | :--- |
| **`WP2-REV-02`** (Actor profile locking & post-lock revalidation) | OPEN (MEDIUM) | **CLOSED** | `20261128000002_wp2_rev02_actor_profile_locking_and_revalidation.sql` (`L255-L279`); PG 17.12 Races 6 & 7 (`SQLSTATE 40001` & `42501`); PGlite `wp2-org-admin-promotion.integration.test.ts` (`11/11`) |
| **`WP2-REV-04`** (Nonproduction stale membership cache) | OPEN (MEDIUM) | **CLOSED** | `src/features/organizations/organization-context.service.ts:L140-L280`; `tests/wp2-corrective-hardening.test.ts` §1 (`2/2` passed: live `development` mode + `production` fail-closed) |
| **`WP2-REV-05`** (Stale role listing & `switchOrganization` owner UI state) | OPEN (LOW) | **CLOSED** | `role.service.ts:L464-L606`, `user-role.controller.ts:L48`, `auth.service.ts:L436-L535`, `AppLayout.tsx:L146`; `tests/wp2-corrective-hardening.test.ts` §2 (`2/2` passed) |
| **`PO-DEC-08` Option A Safeguards** | REQUIRED | **IMPLEMENTED** | `tests/wp2-corrective-hardening.test.ts` §3 (`4/4` CI/source-level & behavioral guards passed) |
| **`WP2-REV-03`** (Duplicate trigger audit row) | OPEN (MEDIUM) | **OPEN — DEFERRED (WP3)** | Explicitly untouched per §2 & §8 authorization boundary |

---

## 3. Implementation Details

### WP2-REV-02 — Actor-State Locking & Revalidation
- **Lock Order Preserved + Deadlock Analysis:**
  - `L1` `public.organizations FOR SHARE` (`L206-L215`)
  - `L2` `public.departments ORDER BY id ASC FOR SHARE` (`L218-L225`)
  - `L3` `public.roles ORDER BY id ASC FOR SHARE` (`L228-L233`)
  - `L4` `public.organization_members` ascending `user_id` (owner `FOR SHARE`, target `FOR UPDATE`, `L236-L246`)
  - `L5b` `public.user_roles FOR UPDATE` (`L249-L253`)
  - **`L6` (NEW)** `public.profiles WHERE id IN (p_actor_id, p_target_user_id) ORDER BY id ASC FOR SHARE` (`L256-L260`)
  - *Deadlock Analysis:* No other RBAC RPC (`rpc_assign_user_role()`, onboarding provisioner) acquires locks on `public.profiles`. Placing `L6` as a leaf lock in ascending `id` order strictly after `L1–L5b` guarantees zero lock-order inversions across concurrent promotions, role assignments, and profile updates.
- **Post-Lock Actor Revalidation (`L263-L279`):** Re-reads `public.profiles` for `p_actor_id` under `L6`: raises `SQLSTATE 40001` if `NOT FOUND OR NOT is_active`, and raises `SQLSTATE 42501` if `is_super_admin = true`. Existing post-lock checks for owner membership/lineage, target membership/profile/lineage, organization status/expiration, and active `CUSTOM` `ORG_ADMIN` role remain intact.

### WP2-REV-04 — Membership Cache Freshness
- **Implementation (`src/features/organizations/organization-context.service.ts:L140-L280`):**
  - Replaced `process.env.NODE_ENV === 'production'` gating with `isOfflineUnitTestMode()` (`NODE_ENV !== 'production' && RUN_HOSTED_SUPABASE_TESTS !== 'true' && (NODE_ENV === 'test' || VITEST === 'true' || VITEST_WORKER_ID)`).
  - Removed `db.tenants.set(...)` and `db.organizationMembers.set(...)` write-through caching from `fetchOrganizationById()` and `validateUserOrganizationMembership()`.
  - **Consistency Boundary:** In ALL real runtimes (`production`, `development`, staging, and hosted tests), every request queries live PostgreSQL `organizations` and `organization_members` directly with zero process-local caching, failing closed on missing/inactive records or query errors.

### WP2-REV-05 — Live Role Listing & Organization-Owner UI State
- **Live Role Listing (`src/features/roles/role.service.ts:L464-L606`, `user-role.controller.ts:L48`):** Added `listUserRolesResolved()`, querying committed `public.user_roles` (tenant-scoped for non-SuperAdmins) enriched with `organizations`, `profiles`, `roles`, and `organization_members` (`isOwner`, `isActive`) from live PostgreSQL, falling back to `listUserRoles()` strictly in offline test isolation mode.
- **Organization Switching (`src/features/auth/auth.service.ts:L436-L535`, `src/client/layouts/AppLayout.tsx:L146`):** `switchOrganization()` now computes authoritative `isOrganizationOwner` (`!profile.isSuperAdmin && membership.isActive && membership.isOwner`) and `isTenantAdmin` from verified membership state and includes both in the returned `user` object. `AppLayout.handleSelectScope()` explicitly resets `isOrganizationOwner: false` on local org switch so stale owner UI state cannot persist.

---

## 4. Option A Safeguards Implemented & Residual Trust Limitations

- **Safeguards Verified (`tests/wp2-corrective-hardening.test.ts:L375-L450`):**
  1. Verified server-side actor & org derivation (`req.user.userId`, `req.user.organizationId`); `.strict()` schema rejects `actorId`, `p_actor_id`, `organizationId`, `isOwner`.
  2. Single centralized RPC invocation site: `src/features/roles/role.service.ts` (enforced via comment-stripped full-`src/` scan).
  3. Frontend credential isolation: zero `SUPABASE_SERVICE_ROLE_KEY`, `getSupabaseClient`, or `rpc_assign_organization_admin` references in `src/client/` or frontend feature components/hooks/clients.
  4. Route guard & cross-org protection: `authenticateJwt` + `requireOrganizationOwner` verified statically and behaviorally (cross-org `X-Organization-Id` header rejected `403 ORGANIZATION_OWNER_REQUIRED`).
  5. SQL privilege lock: zero `GRANT EXECUTE ... TO PUBLIC/anon/authenticated` across all migrations mentioning `rpc_assign_organization_admin`.
- **Acknowledged Residual Trust Limitation (`PO-DEC-08` Option A):** These safeguards prevent misuse by ordinary clients and application code, **but do not eliminate the residual risk of a compromised `SUPABASE_SERVICE_ROLE_KEY` or a compromised trusted backend runtime**. Under Option A, PostgreSQL does not independently authenticate the human actor via `auth.uid()`.

---

## 5. Exact Files Changed and Why

### Created Files (3)
1. `supabase/migrations/20261128000002_wp2_rev02_actor_profile_locking_and_revalidation.sql` — Forward-only `WP2-REV-02` migration adding `L6` profile locking and post-lock actor profile revalidation.
2. `tests/wp2-corrective-hardening.test.ts` — Focused tests for `WP2-REV-04`, `WP2-REV-05`, and `PO-DEC-08` Option A CI/source-level & behavioral guards (`8` tests).
3. `PAYPULSE_WP2_CORRECTIVE_HARDENING_AND_PO_DEC_08_HANDOVER_REPORT.md` — This handover report.

### Modified Files (7)
1. `src/features/organizations/organization-context.service.ts` — Eliminated indefinite nonproduction caching of `organization_members` and `organizations` (`WP2-REV-04`).
2. `src/features/auth/auth.service.ts` — Added authoritative `isOrganizationOwner` and `isTenantAdmin` to `switchOrganization()` return type and payload (`WP2-REV-05`).
3. `src/features/roles/role.service.ts` — Added PostgreSQL-backed `listUserRolesResolved()` (`WP2-REV-05`).
4. `src/features/roles/user-role.controller.ts` — Wired `GET /api/user-roles` to `roleService.listUserRolesResolved()` (`WP2-REV-05`).
5. `src/client/layouts/AppLayout.tsx` — Reset `isOrganizationOwner: false` on `handleSelectScope()` (`WP2-REV-05`).
6. `tests/integration/wp2-org-admin-promotion.integration.test.ts` — Added PGlite test for `WP2-REV-02` actor profile deactivation and SuperAdmin escalation.
7. `scripts/local-pg17/test-wp2-concurrency.mjs` — Expanded real multi-connection PG 17.12 concurrency suite from 5 to all 9 required races.

---

## 6. New Migrations, Filenames, Checksums, and Deployment Status

- **Filename:** `supabase/migrations/20261128000002_wp2_rev02_actor_profile_locking_and_revalidation.sql`
- **SHA-256 Checksum:** `A6E1E2E30B514C4D74D2194F5B26B5943E835FDEF928BCF557FA340DFF58A09B`
- **Deployment Method & Target:**
  - `npx -y supabase db push --remote=mdonkcclybalmvathrez --dry-run --skip-vault` revealed an unrelated, unauthorized untracked migration (`20261128000001_register_dashboard_modules.sql`) in the working tree.
  - To avoid pushing the unauthorized migration `20261128000001`, ONLY `20261128000002_wp2_rev02_actor_profile_locking_and_revalidation.sql` was applied explicitly via `npx -y supabase db query --remote=mdonkcclybalmvathrez --yes -f supabase/migrations/20261128000002_wp2_rev02_actor_profile_locking_and_revalidation.sql`, followed by recording version `20261128000002` in `supabase_migrations.schema_migrations`.
  - *Honest distinction:* Single-file `db query --remote=mdonkcclybalmvathrez` + ledger insert was used intentionally instead of `db push` to preserve scope isolation from `20261128000001_register_dashboard_modules.sql`.

---

## 7. Exact Development Project Reference

- **Verified Development Target:** `mdonkcclybalmvathrez` (`Jk-Auth`, `ap-northeast-1`, PostgreSQL `17.12`)
- **CLI Target Confirmation Output:** `Target: project mdonkcclybalmvathrez (not the linked project)`

---

## 8. Migration Ledger Evidence (`mdonkcclybalmvathrez`)

Verified via `npx -y supabase db query --remote=mdonkcclybalmvathrez --read-only`:
- `migration_count`: **`37`** (all 36 prior dev migrations + `20261128000002`; unrelated `20261128000001_register_dashboard_modules.sql` intentionally NOT applied)
- `latest_version`: **`20261128000002`**
- `has_wp2_rev02_guard`: **`true`**
- `owner`: **`postgres`**, `secdef`: **`true`**, `config`: **`["search_path=pg_catalog"]`**
- `anon_exec`: **`false`**, `auth_exec`: **`false`**, `svc_exec`: **`true`**

---

## 9. PostgreSQL Version and Validation Results

- **Hosted Development Engine:** `PostgreSQL 17.12 on aarch64-unknown-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit` (`mdonkcclybalmvathrez`)
- **Local Validation Engine:** `PostgreSQL 17.12` Windows x64 (`127.0.0.1:54329`, `paypulse_local_validation`)
- **SQL Compilation:** Passed cleanly on both local PG `17.12`, hosted PG `17.12`, and embedded PGlite.
- **`plpgsql_check`:** Not available on Windows EDB PG 17 binaries (documented environment limitation from `LOCAL_POSTGRESQL_17_VALIDATION_GUIDE.md`); static analysis deferred to Linux/Docker CI.
- **Grants & Security Mode:** Verified on live `mdonkcclybalmvathrez` (`OWNER postgres`, `SECURITY DEFINER`, `search_path=pg_catalog`, `service_role`-only `EXECUTE`).

---

## 10. Concurrency Test Matrix (Real Independent PG 17.12 Connections)

Executed via `node scripts\local-pg17\test-wp2-concurrency.mjs` against PostgreSQL `17.12` (`127.0.0.1:54329`) with independent `psql.exe` processes synchronized via advisory-lock barriers:

| # | Competing Scenario | Backend PIDs | Outcomes & SQLSTATE | Final `om` / `ur` / `is_owner` / `ur_count` |
| :-: | :--- | :---: | :--- | :--- |
| **1** | Same-target concurrent promotion (`U_M1`) | `30392` vs. `24232` | `R1B` `OK (changed=true)`; `R1A` `OK (changed=false)` | `active=true`, `ORG_ADMIN` / `ORG_ADMIN`, `is_owner=false`, `count=1` |
| **2** | Different-target concurrent promotion (`U_M2`, `U_M3`) | `36156` vs. `33380` | Both `OK (changed=true)`, zero deadlock | Both `ORG_ADMIN` / `ORG_ADMIN`, `is_owner=false`, `count=1` each |
| **3** | Target membership deactivation (`U_M4`) | `11956` vs. `33508` | `DEACT` `OK`; `PROMO` `ERR 0` -> **`SQLSTATE P0002`** | `active=false`, `EMPLOYEE` / `EMPLOYEE`, `is_owner=false`, `count=1` |
| **4** | Conflicting `rpc_assign_user_role()` (`U_M5`) | `29496` vs. `35888` | Cleanly serialized, zero split-brain | `active=true`, `ORG_ADMIN` / `ORG_ADMIN`, `is_owner=false`, `count=1` |
| **5** | Target department reassignment (`U_M6`) | `35212` vs. `12968` | `DEPT` `OK`; `PROMO` **`SQLSTATE 40001`** (drift) | `active=true`, `EMPLOYEE` / `EMPLOYEE`, `is_owner=false`, `count=1` |
| **6** | **WP2-REV-02:** Actor profile deactivation (`U_M7`) | `25792` vs. `13952` | `ACTOR_DEACT` `OK`; `PROMO` **`SQLSTATE 40001`** (`Concurrent actor profile deactivation detected`) | `active=true`, `EMPLOYEE` / `EMPLOYEE`, `is_owner=false`, `count=1` |
| **7** | **WP2-REV-02:** Actor SuperAdmin escalation (`U_M8`) | `17940` vs. `6828` | `ACTOR_SUPER` `OK`; `PROMO` **`SQLSTATE 42501`** (`Only an active non-SuperAdmin organization owner...`) | `active=true`, `EMPLOYEE` / `EMPLOYEE`, `is_owner=false`, `count=1` |
| **8** | Organization suspension (`U_M9`) | `39948` vs. `12044` | `ORG_SUSP` `OK`; `PROMO` **`SQLSTATE 42501`** (`Organization inactive or expired`) | `active=true`, `EMPLOYEE` / `EMPLOYEE`, `is_owner=false`, `count=1` |
| **9** | Role & department deactivation (`U_M10`) | `41520` vs. `41800` / `34308` | `ROLE_DEACT` & `DEPT_DEACT` `OK`; `PROMO` **`SQLSTATE 23514`** (`Target department lineage inactive or invalid`) | `active=true`, `EMPLOYEE` / `EMPLOYEE`, `is_owner=false`, `count=1` |

**Global Invariant Proof:** `owner_count = 1`, `owner_id = U_OWNER`, `private.rpc_role_promotion_claims = 0`, `private.rpc_audit_claims = 0`, zero partial/duplicate promotions.

---

## 11. Test Suite Results (Before vs. After)

| Suite | Before Hardening | After Hardening | Delta |
| :--- | :---: | :---: | :---: |
| **Focused WP2 Suites** (`wp2-corrective-hardening`, `wp2-org-admin-promotion-api-and-ui`, `wp2-org-admin-promotion.integration`) | `2` files / `19` tests | **`3` files / `28` tests PASSED** | `+1` file, `+9` tests |
| **Full Offline Vitest Suite (`npm test`)** | `45` files / `754` tests *(prior WP2 baseline; `47` files with user's parallel additions)* | **`48 / 48` files passed, `790 / 790` tests passed** | `0` failures, `0` skipped, `0` regressions |

---

## 12. Build and TypeScript Results

- **`npx tsc --noEmit`:** **PASSED (`0` errors)** — `TSC_PASS_ZERO_ERRORS`.
- **`npm run build:client` (`vite build`):** **PASSED (exit `0`)** — `2230 modules transformed`, built in `7.16s` (standard chunk-size warning only; zero build errors).

---

## 13. CI / Source-Level Guard Evidence

All 4 automated Option A CI guards in `tests/wp2-corrective-hardening.test.ts` executed and passed:
1. Frontend scan (`src/client/**`, `src/features/**/components/**`, `hooks/**`, `*.client.ts`): `0` references to `SUPABASE_SERVICE_ROLE_KEY`, `getSupabaseClient`, or `rpc_assign_organization_admin`.
2. Repository-wide `src/` invocation scan (comment-stripped): `rpc_assign_organization_admin` appears ONLY in `['src/features/roles/role.service.ts']`.
3. Route & behavioral guard: `userRoleRoutes` enforces `authenticateJwt` + `requireOrganizationOwner`, rejects cross-org `X-Organization-Id` (`403`), and rejects `actorId`/`p_actor_id` body fields (`400`).
4. SQL migration privilege guard: zero migrations grant `EXECUTE` on `rpc_assign_organization_admin` to `PUBLIC`, `anon`, or `authenticated`.

---

## 14. Remaining Findings, Blockers, and Limitations

1. **`WP2-REV-03` (OPEN — DEFERRED TO WP3):** `public.record_audit_log()` still writes a duplicate unattributed `SYSTEM` row alongside `ORGANIZATION_ADMIN_ASSIGNED`; intentionally untouched per authorization.
2. **`PO-DEC-08` Option A Residual Risk:** Compromised `service_role` credentials or compromised trusted backend processes can assert `p_actor_id` to PostgreSQL.
3. **`plpgsql_check` Unavailable on Windows:** Static PL/pgSQL analysis not executed locally; run in Linux/Docker CI before any future production promotion.
4. **Unrelated Untracked Migration Present:** `supabase/migrations/20261128000001_register_dashboard_modules.sql` exists in the working tree (not authored by this workstream and not pushed to `mdonkcclybalmvathrez`).
5. **`supabase/.temp/project-ref` Operational Risk (Pre-Existing):** Still points to `fsnfqnbixitmmjmeogml` (untouched).

---

## 15. Confirmation: WP2-REV-03 and WP3 Not Modified

Confirmed: zero modifications to `public.record_audit_log()`, `trg_audit_user_roles`, `private.rpc_audit_claims` semantics, `AuditLogsService.recordAuditLog()`, or any WP3 scope.

---

## 16. Confirmation: Canonical Docs & PO-DEC-08 Record Not Modified

Confirmed: zero modifications to `docs/security/*` canonical architecture documents or `PAYPULSE_PO_DEC_08_WP2_SERVICE_ROLE_TRUST_BOUNDARY.md`.

---

## 17. Confirmation: Protected Main Database Not Accessed or Modified

Confirmed: `fsnfqnbixitmmjmeogml` was never connected to, queried, or modified. Every remote CLI invocation explicitly passed `--remote=mdonkcclybalmvathrez` and confirmed `(not the linked project)`. `supabase/.temp/project-ref` and `.env*` files were untouched.

---

## 18. Final Git State & Preservation Confirmation

- **Branch:** `main` (unchanged)
- **HEAD:** `c0576a40e90adfd0e0b19d99357c220523f6a9a7` (unchanged)
- **Staged Changes:** `0` (no `git add`, `git commit`, or prohibited Git commands executed)
- **Pre-Existing User Modifications:** Preserved intact.

**STOPPED.** WP2 corrective hardening and `PO-DEC-08` Option A safeguards are complete. Awaiting separate Product Owner authorization before starting WP3, canonical documentation updates, or production/main cutover.
