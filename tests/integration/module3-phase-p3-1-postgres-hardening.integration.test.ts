// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P3.1: POSTGRESQL CUSTOM ACCESS TOKEN HOOK &
// DURABLE OUTBOX CONSUMER INTEGRATION SUITE (Embedded PostgreSQL / PGlite)
// File: tests/integration/module3-phase-p3-1-postgres-hardening.integration.test.ts
// Covers: P3-REV-01 (`custom_access_token_hook`), P3-REV-02 (atomic claiming,
//         lease expiry recovery, partition blocking, durable watermarks/dedup,
//         CAS ownership, exponential backoff, DEAD_LETTER & replay),
//         P3-REV-06 (`chk_organization_members_auth_version_positive`)
// ==============================================================================

import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, session } from './helpers/pg-harness.js';

describe('Module 3 Phase P3.1 — PostgreSQL Auth Hook & Durable Outbox Hardening (PGlite)', () => {
  let db: PGlite;
  let s: ReturnType<typeof session>;

  const ORG_A = 'e1000000-0000-4000-8000-000000000001';
  const ORG_B = 'e1000000-0000-4000-8000-000000000002';
  const ORG_INACTIVE = 'e1000000-0000-4000-8000-000000000003';
  const U_SINGLE = 'e2000000-0000-4000-8000-000000000001';
  const U_MULTI = 'e2000000-0000-4000-8000-000000000002';
  const R_EMP_A = 'e3000000-0000-4000-8000-000000000001';
  const R_EMP_B = 'e3000000-0000-4000-8000-000000000002';
  const R_EMP_I = 'e3000000-0000-4000-8000-000000000003';

  beforeAll(async () => {
    db = await createMigratedDb();
    s = session(db);
    await s.owner();

    await db.query(
      `INSERT INTO public.organizations (id, name, code, slug, is_active, status)
       VALUES ($1, 'P31 PG Org A', 'P31PGA', 'p31-pg-org-a', true, 'Active'),
              ($2, 'P31 PG Org B', 'P31PGB', 'p31-pg-org-b', true, 'Active'),
              ($3, 'P31 PG Org Inactive', 'P31PGI', 'p31-pg-org-inactive', false, 'Suspended')`,
      [ORG_A, ORG_B, ORG_INACTIVE]
    );

    await db.query(
      `INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active)
       VALUES ($1, $4, 'EMPLOYEE', 'Employee A', 'CUSTOM', true),
              ($2, $5, 'EMPLOYEE', 'Employee B', 'CUSTOM', true),
              ($3, $6, 'EMPLOYEE', 'Employee I', 'CUSTOM', true)`,
      [R_EMP_A, R_EMP_B, R_EMP_I, ORG_A, ORG_B, ORG_INACTIVE]
    );

    await db.query(
      `INSERT INTO auth.users (id, email)
       VALUES ($1, 'single@p31pg.test'),
              ($2, 'multi@p31pg.test')`,
      [U_SINGLE, U_MULTI]
    );

    await db.query(
      `INSERT INTO public.profiles (id, organization_id, full_name, email, is_active, is_super_admin)
       VALUES ($1, $3, 'Single User', 'single@p31pg.test', true, false),
              ($2, $3, 'Multi User', 'multi@p31pg.test', true, false)`,
      [U_SINGLE, U_MULTI, ORG_A]
    );

    await db.query(
      `INSERT INTO public.organization_members (id, organization_id, user_id, role_id, is_owner, is_active, auth_version)
       VALUES ('e4000000-0000-4000-8000-000000000001', $1, $4, $6, false, true, 3),
              ('e4000000-0000-4000-8000-000000000002', $1, $5, $6, false, true, 4),
              ('e4000000-0000-4000-8000-000000000003', $2, $5, $7, false, true, 2),
              ('e4000000-0000-4000-8000-000000000004', $3, $5, $8, false, true, 9)`,
      [ORG_A, ORG_B, ORG_INACTIVE, U_SINGLE, U_MULTI, R_EMP_A, R_EMP_B, R_EMP_I]
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  it('P3-REV-01: custom_access_token_hook embeds immutable org_auth_versions, ignores spoofed claims, and omits organization_id for multi-org users', async () => {
    await s.as(null, 'service_role');

    // 1. Single-org user: receives org_auth_versions + organization_id + auth_version (spoofed claims overwritten)
    const singleRes = await db.query<{ out: any }>(
      `SELECT public.custom_access_token_hook($1::jsonb) AS out`,
      [
        JSON.stringify({
          user_id: U_SINGLE,
          claims: {
            app_metadata: {
              organization_id: ORG_B,
              auth_version: 999,
            },
          },
        }),
      ]
    );
    const singleMeta = singleRes.rows[0].out.claims.app_metadata;
    expect(singleMeta.organization_id).toBe(ORG_A);
    expect(singleMeta.auth_version).toBe(3);
    expect(singleMeta.org_auth_versions).toEqual({ [ORG_A]: 3 });

    // 2. Multi-org user: receives org_auth_versions for active eligible orgs ONLY (ORG_INACTIVE excluded),
    //    and organization_id / auth_version are stripped so P1-REV-04 forces explicit org selection.
    const multiRes = await db.query<{ out: any }>(
      `SELECT public.custom_access_token_hook($1::jsonb) AS out`,
      [
        JSON.stringify({
          user_id: U_MULTI,
          claims: {
            app_metadata: {
              organization_id: ORG_A,
              auth_version: 1,
            },
          },
        }),
      ]
    );
    const multiMeta = multiRes.rows[0].out.claims.app_metadata;
    expect(multiMeta.organization_id).toBeUndefined();
    expect(multiMeta.auth_version).toBeUndefined();
    expect(multiMeta.org_auth_versions).toEqual({ [ORG_A]: 4, [ORG_B]: 2 });
  });

  it('P3-REV-06: organization_members enforces auth_version >= 1 CHECK constraint', async () => {
    await s.owner();
    let errCode = '';
    try {
      await db.query(
        `UPDATE public.organization_members SET auth_version = 0 WHERE user_id = $1 AND organization_id = $2`,
        [U_SINGLE, ORG_A]
      );
    } catch (e: any) {
      errCode = e.code;
    }
    expect(errCode).toBe('23514');
  });

  it('P3-REV-02: atomic claim exclusivity, lease expiry recovery, CAS ownership protection, durable dedup/watermarks, backoff, DEAD_LETTER & org-scoped replay', async () => {
    await s.owner();
    const ins = await db.query<{ id: number }>(
      `INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES
         ($1::uuid, 'ORGANIZATION_MEMBER_DEACTIVATED', 'USER', $2::uuid, jsonb_build_object('membership_id', 'e4000000-0000-4000-8000-000000000001', 'organization_id', $1::text, 'user_id', $2::text, 'is_active', false, 'auth_version', 2)),
         ($1::uuid, 'ORGANIZATION_MEMBER_REACTIVATED', 'USER', $2::uuid, jsonb_build_object('membership_id', 'e4000000-0000-4000-8000-000000000001', 'organization_id', $1::text, 'user_id', $2::text, 'is_active', true, 'auth_version', 3))
       RETURNING id`,
      [ORG_A, U_SINGLE]
    );
    const idV2 = Number(ins.rows[0].id);
    const idV3 = Number(ins.rows[1].id);

    await s.as(null, 'service_role');

    // 1. Worker A claims head-of-partition (idV2 only; idV3 stays blocked while idV2 is unresolved);
    //    Worker B immediately polls and gets 0 rows (exclusive lease ownership + head-of-partition)
    const claimA = await db.query<{ id: number; claim_token: string }>(
      `SELECT id, claim_token FROM public.rpc_claim_auth_invalidation_outbox('worker-A', 50, 60)`
    );
    expect(claimA.rows.map((r) => Number(r.id))).toEqual([idV2]);
    const tokenA1 = claimA.rows[0].claim_token;
    expect(tokenA1).toBeTruthy();

    const claimB = await db.query<{ id: number }>(`SELECT id FROM public.rpc_claim_auth_invalidation_outbox('worker-B', 50, 60)`);
    expect(claimB.rows).toHaveLength(0);

    // 2. Worker B CANNOT complete or fail Worker A's claimed row (CAS ownership + claim_token protection)
    const bogusComplete = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-B', $4::uuid, 'dup-k1', true, $2::uuid, $3::uuid, 'e4000000-0000-4000-8000-000000000001'::uuid, 2, false, 'ORGANIZATION_MEMBER_DEACTIVATED') AS res`,
      [idV2, ORG_A, U_SINGLE, tokenA1]
    );
    expect(bogusComplete.rows[0].res).toMatchObject({ completed: false, reason: 'OWNERSHIP_LOST' });

    // 3. Simulate Worker A failing v=2
    const failV2 = await db.query<{ res: any }>(
      `SELECT public.rpc_fail_auth_invalidation_outbox_event($1::bigint, 'worker-A', $2::uuid, 'transient error', 2, 30) AS res`,
      [idV2, tokenA1]
    );
    expect(failV2.rows[0].res).toMatchObject({ updated: true, delivery_status: 'FAILED', retry_count: 1 });
    expect(failV2.rows[0].res.next_retry_at).toBeTruthy();

    // 4. While v=2 is in FAILED backoff window, Worker B MUST NOT claim v=3 (partition ordering guard!)
    const blockedClaim = await db.query<{ id: number }>(`SELECT id FROM public.rpc_claim_auth_invalidation_outbox('worker-B', 50, 60)`);
    expect(blockedClaim.rows).toHaveLength(0);

    // 5. Expire v=2's backoff window -> Worker B claims v=2, completes v=2, then claims & completes v=3 atomically
    await s.owner();
    await db.query(`UPDATE public.auth_invalidation_outbox SET next_retry_at = clock_timestamp() - interval '1 second' WHERE id = $1::bigint`, [idV2]);
    await s.as(null, 'service_role');

    const reclaimB = await db.query<{ id: number; claim_token: string }>(
      `SELECT id, claim_token FROM public.rpc_claim_auth_invalidation_outbox('worker-B', 50, 60)`
    );
    expect(reclaimB.rows.map((r) => Number(r.id))).toEqual([idV2]);
    const tokenB2 = reclaimB.rows[0].claim_token;

    const comp2 = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-B', $4::uuid, 'orgA:uSingle:m1:2', true, $2::uuid, $3::uuid, 'e4000000-0000-4000-8000-000000000001'::uuid, 2, false, 'ORGANIZATION_MEMBER_DEACTIVATED') AS res`,
      [idV2, ORG_A, U_SINGLE, tokenB2]
    );
    expect(comp2.rows[0].res).toMatchObject({ completed: true, skipped_stale: false, watermark_version: 2 });

    const claimV3 = await db.query<{ id: number; claim_token: string }>(
      `SELECT id, claim_token FROM public.rpc_claim_auth_invalidation_outbox('worker-B', 50, 60)`
    );
    expect(claimV3.rows.map((r) => Number(r.id))).toEqual([idV3]);
    const tokenB3 = claimV3.rows[0].claim_token;

    const comp3 = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-B', $4::uuid, 'orgA:uSingle:m1:3', true, $2::uuid, $3::uuid, 'e4000000-0000-4000-8000-000000000001'::uuid, 3, true, 'ORGANIZATION_MEMBER_REACTIVATED') AS res`,
      [idV3, ORG_A, U_SINGLE, tokenB3]
    );
    expect(comp3.rows[0].res).toMatchObject({ completed: true, skipped_stale: false, watermark_version: 3 });

    // Verify durable watermark persisted in PostgreSQL
    const wm = await db.query<{ auth_version: number; is_active: boolean }>(
      `SELECT auth_version, is_active FROM public.auth_invalidation_watermarks WHERE organization_id = $1::uuid AND user_id = $2::uuid`,
      [ORG_A, U_SINGLE]
    );
    expect(wm.rows[0]).toEqual({ auth_version: 3, is_active: true });

    // 6. Lease expiry recovery & DEAD_LETTER + org-scoped replay
    await s.owner();
    const insCrash = await db.query<{ id: number }>(
      `INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES ($1::uuid, 'ORGANIZATION_MEMBER_DEACTIVATED', 'USER', $2::uuid, jsonb_build_object('membership_id', 'e4000000-0000-4000-8000-000000000001', 'organization_id', $1::text, 'user_id', $2::text, 'is_active', false, 'auth_version', 4))
       RETURNING id`,
      [ORG_A, U_SINGLE]
    );
    const idCrash = Number(insCrash.rows[0].id);
    await s.as(null, 'service_role');

    const claimCrash = await db.query<{ id: number; claim_token: string }>(
      `SELECT id, claim_token FROM public.rpc_claim_auth_invalidation_outbox('crashed-worker', 10, 60)`
    );
    expect(claimCrash.rows.map((r) => Number(r.id))).toEqual([idCrash]);

    // Simulate worker crash + lease expiration
    await s.owner();
    await db.query(`UPDATE public.auth_invalidation_outbox SET lease_expires_at = clock_timestamp() - interval '5 seconds' WHERE id = $1::bigint`, [idCrash]);
    await s.as(null, 'service_role');

    const recoverClaim = await db.query<{ id: number; claim_token: string }>(
      `SELECT id, claim_token FROM public.rpc_claim_auth_invalidation_outbox('recovery-worker', 10, 60)`
    );
    expect(recoverClaim.rows.map((r) => Number(r.id))).toEqual([idCrash]);
    const recoverToken = recoverClaim.rows[0].claim_token;

    // Exhaust retries (max_retries=1) -> DEAD_LETTER
    const deadRes = await db.query<{ res: any }>(
      `SELECT public.rpc_fail_auth_invalidation_outbox_event($1::bigint, 'recovery-worker', $2::uuid, 'fatal error', 1, 5) AS res`,
      [idCrash, recoverToken]
    );
    expect(deadRes.rows[0].res).toMatchObject({ updated: true, delivery_status: 'DEAD_LETTER', retry_count: 1 });

    // Cross-org replay (ORG_B) MUST fail to replay ORG_A's dead-letter event
    const crossReplay = await db.query<{ res: any }>(
      `SELECT public.rpc_replay_dead_letter_outbox_event($1::bigint, $2::uuid) AS res`,
      [idCrash, ORG_B]
    );
    expect(crossReplay.rows[0].res.replayed).toBe(false);

    // Same-org replay (ORG_A) resets to PENDING
    const okReplay = await db.query<{ res: any }>(
      `SELECT public.rpc_replay_dead_letter_outbox_event($1::bigint, $2::uuid) AS res`,
      [idCrash, ORG_A]
    );
    expect(okReplay.rows[0].res.replayed).toBe(true);
  });
});
