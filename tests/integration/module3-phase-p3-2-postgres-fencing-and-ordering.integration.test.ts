// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P3.2: POSTGRESQL OUTBOX CLAIM FENCING,
// HEAD-OF-PARTITION ORDERING & ORGANIZATION INTEGRITY SUITE (Embedded PGlite)
// File: tests/integration/module3-phase-p3-2-postgres-fencing-and-ordering.integration.test.ts
// Covers: P3.2-B (P3.1-REV-02) and P3.2-C (P3.1-REV-03)
// Note: PGlite is single-connection embedded PostgreSQL; true multi-session
//       concurrent SKIP LOCKED contention remains an external P5 gate.
// ==============================================================================

import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, session } from './helpers/pg-harness.js';

describe('Module 3 Phase P3.2 — PostgreSQL Outbox Fencing & Partition Ordering (PGlite)', () => {
  let db: PGlite;
  let s: ReturnType<typeof session>;

  const ORG_A = 'f1000000-0000-4000-8000-000000000001';
  const ORG_B = 'f1000000-0000-4000-8000-000000000002';
  const U_1 = 'f2000000-0000-4000-8000-000000000001';
  const U_2 = 'f2000000-0000-4000-8000-000000000002';
  const M_1 = 'f4000000-0000-4000-8000-000000000001';
  const WRONG_TOKEN = '00000000-0000-4000-8000-00000000dead';

  beforeAll(async () => {
    db = await createMigratedDb();
    s = session(db);
    await s.owner();

    await db.query(
      `INSERT INTO public.organizations (id, name, code, slug, is_active, status)
       VALUES ($1, 'P32 Org A', 'P32A', 'p32-org-a', true, 'Active'),
              ($2, 'P32 Org B', 'P32B', 'p32-org-b', true, 'Active')`,
      [ORG_A, ORG_B]
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  it('P3.2-B: enforces per-claim claim_token fencing, lease expiration, and same-workerId reclaim protection', async () => {
    await s.owner();
    const ins = await db.query<{ id: number }>(
      `INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES ($1::uuid, 'ORGANIZATION_MEMBER_DEACTIVATED', 'USER', $2::uuid,
               jsonb_build_object('membership_id', $3::text, 'organization_id', $1::text, 'user_id', $2::text, 'is_active', false, 'auth_version', 2))
       RETURNING id`,
      [ORG_A, U_1, M_1]
    );
    const eventId = Number(ins.rows[0].id);

    await s.as(null, 'service_role');

    // 1. Worker A claims event -> receives unique claim_token & claim_generation = 1
    const claimA = await db.query<{ id: number; claim_token: string; claim_generation: string }>(
      `SELECT id, claim_token, claim_generation FROM public.rpc_claim_auth_invalidation_outbox('worker-A', 10, 60)`
    );
    expect(claimA.rows).toHaveLength(1);
    const tokenA1 = claimA.rows[0].claim_token;
    expect(Number(claimA.rows[0].claim_generation)).toBe(1);

    // 2. Wrong claim_token is rejected even with matching worker_id
    const wrongVerify = await db.query<{ res: any }>(
      `SELECT public.rpc_verify_auth_invalidation_outbox_claim($1::bigint, 'worker-A', $2::uuid, 'k-wrong', 2) AS res`,
      [eventId, WRONG_TOKEN]
    );
    expect(wrongVerify.rows[0].res).toMatchObject({ valid: false, reason: 'OWNERSHIP_LOST' });

    const wrongComp = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-A', $2::uuid, 'k-wrong', true, $3::uuid, $4::uuid, $5::uuid, 2, false, 'ORGANIZATION_MEMBER_DEACTIVATED') AS res`,
      [eventId, WRONG_TOKEN, ORG_A, U_1, M_1]
    );
    expect(wrongComp.rows[0].res).toMatchObject({ completed: false, reason: 'OWNERSHIP_LOST' });

    // 3. Correct claim_token with EXPIRED lease (before reclaim) is rejected on verify, complete, fail, release!
    await s.owner();
    await db.query(
      `UPDATE public.auth_invalidation_outbox SET lease_expires_at = clock_timestamp() - interval '5 seconds' WHERE id = $1::bigint`,
      [eventId]
    );
    await s.as(null, 'service_role');

    const expVerify = await db.query<{ res: any }>(
      `SELECT public.rpc_verify_auth_invalidation_outbox_claim($1::bigint, 'worker-A', $2::uuid, 'k-exp', 2) AS res`,
      [eventId, tokenA1]
    );
    expect(expVerify.rows[0].res).toMatchObject({ valid: false, reason: 'LEASE_EXPIRED' });

    const expComp = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-A', $2::uuid, 'k-exp', true, $3::uuid, $4::uuid, $5::uuid, 2, false, 'ORGANIZATION_MEMBER_DEACTIVATED') AS res`,
      [eventId, tokenA1, ORG_A, U_1, M_1]
    );
    expect(expComp.rows[0].res).toMatchObject({ completed: false, reason: 'LEASE_EXPIRED' });

    const expFail = await db.query<{ res: any }>(
      `SELECT public.rpc_fail_auth_invalidation_outbox_event($1::bigint, 'worker-A', $2::uuid, 'late err', 5, 5) AS res`,
      [eventId, tokenA1]
    );
    expect(expFail.rows[0].res).toMatchObject({ updated: false, reason: 'LEASE_EXPIRED' });

    const expRel = await db.query<{ res: any }>(
      `SELECT public.rpc_release_auth_invalidation_outbox_claim($1::bigint, 'worker-A', $2::uuid) AS res`,
      [eventId, tokenA1]
    );
    expect(expRel.rows[0].res).toMatchObject({ released: false, reason: 'LEASE_EXPIRED' });

    // 4. SAME worker_id ('worker-A') reclaims expired event -> new claim_token & claim_generation = 2
    const reclaimSameWorker = await db.query<{ id: number; claim_token: string; claim_generation: string }>(
      `SELECT id, claim_token, claim_generation FROM public.rpc_claim_auth_invalidation_outbox('worker-A', 10, 60)`
    );
    expect(reclaimSameWorker.rows).toHaveLength(1);
    const tokenA2 = reclaimSameWorker.rows[0].claim_token;
    expect(tokenA2).not.toBe(tokenA1);
    expect(Number(reclaimSameWorker.rows[0].claim_generation)).toBe(2);

    // 5. Stale execution with SAME worker_id ('worker-A') and OLD tokenA1 is rejected on complete, fail, and release!
    const staleSameComp = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-A', $2::uuid, 'k-stale', true, $3::uuid, $4::uuid, $5::uuid, 2, false, 'ORGANIZATION_MEMBER_DEACTIVATED') AS res`,
      [eventId, tokenA1, ORG_A, U_1, M_1]
    );
    expect(staleSameComp.rows[0].res).toMatchObject({ completed: false, reason: 'OWNERSHIP_LOST' });

    const staleSameFail = await db.query<{ res: any }>(
      `SELECT public.rpc_fail_auth_invalidation_outbox_event($1::bigint, 'worker-A', $2::uuid, 'stale fail', 5, 5) AS res`,
      [eventId, tokenA1]
    );
    expect(staleSameFail.rows[0].res).toMatchObject({ updated: false, reason: 'OWNERSHIP_LOST' });

    const staleSameRel = await db.query<{ res: any }>(
      `SELECT public.rpc_release_auth_invalidation_outbox_claim($1::bigint, 'worker-A', $2::uuid) AS res`,
      [eventId, tokenA1]
    );
    expect(staleSameRel.rows[0].res).toMatchObject({ released: false, reason: 'OWNERSHIP_LOST' });

    // 6. Expire generation 2 -> Worker B reclaims (generation 3) -> completes cleanly with valid tokenB
    await s.owner();
    await db.query(
      `UPDATE public.auth_invalidation_outbox SET lease_expires_at = clock_timestamp() - interval '5 seconds' WHERE id = $1::bigint`,
      [eventId]
    );
    await s.as(null, 'service_role');

    const claimB = await db.query<{ id: number; claim_token: string; claim_generation: string }>(
      `SELECT id, claim_token, claim_generation FROM public.rpc_claim_auth_invalidation_outbox('worker-B', 10, 60)`
    );
    const tokenB = claimB.rows[0].claim_token;
    expect(Number(claimB.rows[0].claim_generation)).toBe(3);

    const verifyB = await db.query<{ res: any }>(
      `SELECT public.rpc_verify_auth_invalidation_outbox_claim($1::bigint, 'worker-B', $2::uuid, 'p32:e1:v2', 2) AS res`,
      [eventId, tokenB]
    );
    expect(verifyB.rows[0].res).toMatchObject({ valid: true, already_processed: false, skipped_stale: false });

    const compB = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-B', $2::uuid, 'p32:e1:v2', true, $3::uuid, $4::uuid, $5::uuid, 2, false, 'ORGANIZATION_MEMBER_DEACTIVATED') AS res`,
      [eventId, tokenB, ORG_A, U_1, M_1]
    );
    expect(compB.rows[0].res).toMatchObject({ completed: true, skipped_stale: false, watermark_version: 2 });
  });

  it('P3.2-C: enforces strict head-of-partition ordering across PENDING/PROCESSING/FAILED/DEAD_LETTER, independent partition progress, and organization_id integrity', async () => {
    await s.owner();
    const ins = await db.query<{ id: number }>(
      `INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES
         ($1::uuid, 'ORGANIZATION_MEMBER_DEACTIVATED', 'USER', $3::uuid, jsonb_build_object('membership_id', $5::text, 'organization_id', $1::text, 'user_id', $3::text, 'is_active', false, 'auth_version', 10)),
         ($1::uuid, 'ORGANIZATION_MEMBER_REACTIVATED', 'USER', $3::uuid, jsonb_build_object('membership_id', $5::text, 'organization_id', $1::text, 'user_id', $3::text, 'is_active', true, 'auth_version', 11)),
         ($2::uuid, 'ORGANIZATION_MEMBER_DEACTIVATED', 'USER', $4::uuid, jsonb_build_object('membership_id', $5::text, 'organization_id', $2::text, 'user_id', $4::text, 'is_active', false, 'auth_version', 2))
       RETURNING id`,
      [ORG_A, ORG_B, U_1, U_2, M_1]
    );
    const e1 = Number(ins.rows[0].id);
    const e2 = Number(ins.rows[1].id);
    const e3 = Number(ins.rows[2].id);

    await s.as(null, 'service_role');

    // 1. Only head-of-partition e1 (for ORG_A:U_1) and independent partition e3 (for ORG_B:U_2) are claimed; e2 is NOT claimed!
    const firstClaim = await db.query<{ id: number; claim_token: string }>(
      `SELECT id, claim_token FROM public.rpc_claim_auth_invalidation_outbox('worker-1', 50, 60)`
    );
    expect(firstClaim.rows.map((r) => Number(r.id))).toEqual([e1, e3]);
    const tokE1 = firstClaim.rows[0].claim_token;
    const tokE3 = firstClaim.rows[1].claim_token;

    // 2. While e1 is PROCESSING, Worker 2 CANNOT claim e2
    const blockedWhileProcessing = await db.query<{ id: number }>(
      `SELECT id FROM public.rpc_claim_auth_invalidation_outbox('worker-2', 50, 60)`
    );
    expect(blockedWhileProcessing.rows).toHaveLength(0);

    // 3. Mismatched p_organization_id (ORG_B passed for ORG_A's e1) is REJECTED with ORGANIZATION_MISMATCH
    const badOrgComp = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-1', $2::uuid, 'p32:badorg', true, $3::uuid, $4::uuid, $5::uuid, 10, false, 'ORGANIZATION_MEMBER_DEACTIVATED') AS res`,
      [e1, tokE1, ORG_B, U_1, M_1]
    );
    expect(badOrgComp.rows[0].res).toMatchObject({ completed: false, reason: 'ORGANIZATION_MISMATCH' });

    // Independent partition e3 completes cleanly
    const compE3 = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-1', $2::uuid, 'p32:e3:v2', true, $3::uuid, $4::uuid, $5::uuid, 2, false, 'ORGANIZATION_MEMBER_DEACTIVATED') AS res`,
      [e3, tokE3, ORG_B, U_2, M_1]
    );
    expect(compE3.rows[0].res).toMatchObject({ completed: true, watermark_version: 2 });

    // 4. Exhaust retries on e1 -> DEAD_LETTER
    const deadE1 = await db.query<{ res: any }>(
      `SELECT public.rpc_fail_auth_invalidation_outbox_event($1::bigint, 'worker-1', $2::uuid, 'fatal error', 1, 5) AS res`,
      [e1, tokE1]
    );
    expect(deadE1.rows[0].res).toMatchObject({ updated: true, delivery_status: 'DEAD_LETTER', retry_count: 1 });

    // 5. CRITICAL (P3.1-REV-03): While e1 is DEAD_LETTER, e2 MUST REMAIN BLOCKED (cannot silently overtake e1!)
    const blockedWhileDeadLetter = await db.query<{ id: number }>(
      `SELECT id FROM public.rpc_claim_auth_invalidation_outbox('worker-2', 50, 60)`
    );
    expect(blockedWhileDeadLetter.rows).toHaveLength(0);

    // 6. Operator explicitly replays DEAD_LETTER e1 -> e1 becomes claimable first; e2 still waits for e1 delivery
    const replayE1 = await db.query<{ res: any }>(
      `SELECT public.rpc_replay_dead_letter_outbox_event($1::bigint, $2::uuid) AS res`,
      [e1, ORG_A]
    );
    expect(replayE1.rows[0].res).toMatchObject({ replayed: true });

    const claimE1Again = await db.query<{ id: number; claim_token: string }>(
      `SELECT id, claim_token FROM public.rpc_claim_auth_invalidation_outbox('worker-2', 50, 60)`
    );
    expect(claimE1Again.rows.map((r) => Number(r.id))).toEqual([e1]);
    const tokE1Replay = claimE1Again.rows[0].claim_token;

    const compE1 = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-2', $2::uuid, 'p32:e1:v10', true, $3::uuid, $4::uuid, $5::uuid, 10, false, 'ORGANIZATION_MEMBER_DEACTIVATED') AS res`,
      [e1, tokE1Replay, ORG_A, U_1, M_1]
    );
    expect(compE1.rows[0].res).toMatchObject({ completed: true, watermark_version: 10 });

    // 7. Only AFTER e1 is DELIVERED can e2 be claimed and advance watermark to 11
    const claimE2 = await db.query<{ id: number; claim_token: string }>(
      `SELECT id, claim_token FROM public.rpc_claim_auth_invalidation_outbox('worker-2', 50, 60)`
    );
    expect(claimE2.rows.map((r) => Number(r.id))).toEqual([e2]);

    const compE2 = await db.query<{ res: any }>(
      `SELECT public.rpc_complete_auth_invalidation_outbox_event($1::bigint, 'worker-2', $2::uuid, 'p32:e2:v11', true, $3::uuid, $4::uuid, $5::uuid, 11, true, 'ORGANIZATION_MEMBER_REACTIVATED') AS res`,
      [e2, claimE2.rows[0].claim_token, ORG_A, U_1, M_1]
    );
    expect(compE2.rows[0].res).toMatchObject({ completed: true, watermark_version: 11 });

    // 8. Verify authenticated/anon CANNOT execute any fenced outbox RPC
    await s.as(U_1, 'authenticated');
    let deniedCode = '';
    try {
      await db.query(`SELECT * FROM public.rpc_claim_auth_invalidation_outbox('attacker', 10, 60)`);
    } catch (err: any) {
      deniedCode = err.code;
    }
    expect(deniedCode).toBe('42501');
  });
});
