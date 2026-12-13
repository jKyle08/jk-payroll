# PayPulse Environment and Deployment Tracker

As of **2026-12-13 (Asia/Manila)**. Environment identity, authorization, migration state, and deployment state are tracked independently. Credentials and secrets must never be copied into this file.

| Environment | Identity Verified | DB Changes Authorized | Migrations Applied | Deployment / Verification Status |
| :--- | :---: | :---: | :--- | :--- |
| **Local repository** | `YES` (`main` @ `54f595b`) | N/A | `51` migration files authored (`20261104000001` through `20261202000004`); all verified in embedded PGlite / unit suites | Dirty working tree (`84 M`, `74 ??`); `dist/client` verified `0` violations via `scripts/verify-production-build.mjs`; no deployment implied. |
| **Local dev env (`.env.development.local`)** | `YES` (`PAYPULSE_ENV=development` -> `mdonkcclybalmvathrez`) | Only via explicit `TEST_TARGET_PROJECT_REF` / `SEED_TARGET_PROJECT_REF` guards | Distinct local-only `JWT_SECRET` verified (`check-env-isolation.mjs` passed with `0` High/Critical) | Legacy root `.env` and `supabase/.temp/` quarantined outside repo under NTFS-protected `%USERPROFILE%\.local\paypulse-quarantine\` (`P5.6B.1C` / `P5.6B.2A`). |
| **Development Supabase (`mdonkcclybalmvathrez`, `Jk-Auth`)** | `YES` (PG 17.12) | Separate authorization required per phase | Ledger verified through `40` (WP-3, `2026-11-29`); migrations `41`–`51` (`20261128000001`, `20261130000001`–`20261202000004`) **NOT YET APPLIED** remotely | Stage 4b, WP-1, WP-2, WP-3 accepted on dev; `FIND-S4-05` residual test data remains open/deferred. |
| **Protected Shared / Main Supabase (`fsnfqnbixitmmjmeogml`)** | `YES` (Protected main; **NOT** dev/staging/prod) | `NO` (Protected; blocked by `hosted-test-guard.ts` & `seed-guard.ts`) | Baseline Phases 1–3 (`1`–`27`); unmodified since WP-1–P5.6B | `.env.main.local` sets `ALLOW_LOCAL_JWT=false`; hosted JWT signing-secret rotation (`P5.6B2-HOSTED-01`) **OPEN / REQUIRED**. |
| **Disposable Staging** | `NO` | `NO` | `NOT VERIFIED` | `BLOCKED` pending PO designation, hosting config (`Dockerfile`/CI/CD absent), and `P5.6C` authorization. |
| **Production** | `NO` | `NO` | `NOT VERIFIED` | `NOT APPROVED`; see [`SECURITY_PRODUCTION_READINESS.md`](../security/SECURITY_PRODUCTION_READINESS.md) and [`PRODUCTION_RELEASE_CHECKLIST.md`](../PRODUCTION_RELEASE_CHECKLIST.md). |

## Verification rules

- Verify target identity from an authoritative project owner record, never from variable names alone.
- Record least-privilege authorization and scope separately from environment identity.
- Capture migration ledger and catalog evidence with timestamp and target reference, omitting secrets.
- A checked-in migration proves `AUTHORED` only; PGlite verification proves local SQL parity only and never proves remote hosted state.
- Do not connect to remote services for documentation tasks. Any future read-only inspection or migration push needs explicit target designation and separate authorization.
