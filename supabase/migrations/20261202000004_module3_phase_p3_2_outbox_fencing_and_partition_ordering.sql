-- ==============================================================================
-- PAYPULSE (JK PAYROLL) — MODULE 3, PHASE P3.2: OUTBOX CLAIM FENCING,
-- STRICT PARTITION ORDERING & ORGANIZATION INTEGRITY (FORWARD-ONLY MIGRATION)
-- File: supabase/migrations/20261202000004_module3_phase_p3_2_outbox_fencing_and_partition_ordering.sql
--
-- Remediates:
--   - P3.1-REV-02: Adds unique per-claim `claim_token` (UUID) and monotonic
--                  `claim_generation` (BIGINT) fencing on `auth_invalidation_outbox`,
--                  enforces `claim_token` + unexpired `lease_expires_at > now` on
--                  verify/complete/fail/release RPCs, and adds durable pre-listener
--                  verification RPC `rpc_verify_auth_invalidation_outbox_claim`.
--   - P3.1-REV-03: Enforces strict head-of-partition ordering across ALL unresolved
--                  states (`delivery_status <> 'DELIVERED'`, including `PENDING`,
--                  `PROCESSING`, `FAILED`, and `DEAD_LETTER`) so concurrent
--                  `FOR UPDATE OF o SKIP LOCKED` workers cannot overtake locked
--                  earlier events and later events cannot overtake `DEAD_LETTER`.
--                  Enforces `v_row.organization_id` integrity in completion RPC.
--
-- Immutable Historical Migrations:
--   Zero edits to any prior migration (including P2, P2.1, and P3.1).
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Durable per-claim fencing columns & head-of-partition index
-- ------------------------------------------------------------------------------
ALTER TABLE public.auth_invalidation_outbox
    ADD COLUMN IF NOT EXISTS claim_token      UUID NULL,
    ADD COLUMN IF NOT EXISTS claim_generation BIGINT NOT NULL DEFAULT 0;

ALTER TABLE public.auth_invalidation_outbox
    DROP CONSTRAINT IF EXISTS chk_auth_invalidation_outbox_claim_generation_nonneg;

ALTER TABLE public.auth_invalidation_outbox
    ADD CONSTRAINT chk_auth_invalidation_outbox_claim_generation_nonneg
    CHECK (claim_generation >= 0);

CREATE INDEX IF NOT EXISTS idx_auth_outbox_partition_unresolved
    ON public.auth_invalidation_outbox (organization_id, aggregate_id, id ASC)
    WHERE delivery_status <> 'DELIVERED';

-- ------------------------------------------------------------------------------
-- 2. Drop legacy unfenced P3.1 overloads so only fenced RPC signatures exist
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_claim_auth_invalidation_outbox(TEXT, INT, INT);
DROP FUNCTION IF EXISTS public.rpc_complete_auth_invalidation_outbox_event(BIGINT, TEXT, TEXT, BOOLEAN, UUID, UUID, UUID, INT, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.rpc_fail_auth_invalidation_outbox_event(BIGINT, TEXT, TEXT, INT, INT);
DROP FUNCTION IF EXISTS public.rpc_release_auth_invalidation_outbox_claim(BIGINT, TEXT);

-- ------------------------------------------------------------------------------
-- 3. Fenced Atomic Claim RPC (Head-of-Partition + Unique Claim Token)
-- ------------------------------------------------------------------------------
-- Strict Invariant:
--   For every (organization_id, aggregate_id) partition, ONLY the single earliest
--   unresolved event (`delivery_status <> 'DELIVERED'`, ordered by `id ASC`) is
--   ever eligible for claiming. If the head event is `PENDING`, `PROCESSING`,
--   `FAILED`, or `DEAD_LETTER`, NO later event in that partition can be claimed
--   (even under concurrent `FOR UPDATE OF o SKIP LOCKED` workers).
CREATE FUNCTION public.rpc_claim_auth_invalidation_outbox(
    p_worker_id     TEXT,
    p_batch_size    INT DEFAULT 50,
    p_lease_seconds INT DEFAULT 60
)
RETURNS TABLE (
    id               BIGINT,
    organization_id  UUID,
    event_type       VARCHAR(64),
    aggregate_type   VARCHAR(32),
    aggregate_id     UUID,
    payload          JSONB,
    delivery_status  VARCHAR(16),
    retry_count      INT,
    last_attempt_at  TIMESTAMPTZ,
    delivered_at     TIMESTAMPTZ,
    last_error       TEXT,
    created_at       TIMESTAMPTZ,
    claimed_by       TEXT,
    claim_token      UUID,
    claim_generation BIGINT,
    claimed_at       TIMESTAMPTZ,
    lease_expires_at TIMESTAMPTZ,
    next_retry_at    TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_now        TIMESTAMPTZ := pg_catalog.clock_timestamp();
    v_limit      INT := LEAST(GREATEST(COALESCE(p_batch_size, 50), 1), 500);
    v_lease_secs INT := LEAST(GREATEST(COALESCE(p_lease_seconds, 60), 5), 600);
BEGIN
    IF p_worker_id IS NULL OR btrim(p_worker_id) = '' THEN
        RAISE EXCEPTION 'p_worker_id is required' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    WITH eligible AS (
        SELECT o.id
          FROM public.auth_invalidation_outbox o
         WHERE (
                   o.delivery_status = 'PENDING'
                   OR (o.delivery_status = 'FAILED' AND (o.next_retry_at IS NULL OR o.next_retry_at <= v_now))
                   OR (o.delivery_status = 'PROCESSING' AND (o.lease_expires_at IS NULL OR o.lease_expires_at <= v_now))
               )
           -- Head-of-partition guard: block if ANY earlier event in this partition is unresolved
           -- (PENDING, PROCESSING, FAILED, or DEAD_LETTER).
           AND NOT EXISTS (
               SELECT 1
                 FROM public.auth_invalidation_outbox prev
                WHERE prev.organization_id = o.organization_id
                  AND prev.aggregate_id = o.aggregate_id
                  AND prev.id < o.id
                  AND prev.delivery_status <> 'DELIVERED'
           )
         ORDER BY o.created_at ASC, o.id ASC
         LIMIT v_limit
           FOR UPDATE OF o SKIP LOCKED
    ),
    claimed AS (
        UPDATE public.auth_invalidation_outbox target
           SET delivery_status  = 'PROCESSING',
               claimed_by       = p_worker_id,
               claim_token      = pg_catalog.gen_random_uuid(),
               claim_generation = COALESCE(target.claim_generation, 0) + 1,
               claimed_at       = v_now,
               lease_expires_at = v_now + pg_catalog.make_interval(secs => v_lease_secs),
               last_attempt_at  = v_now
          FROM eligible
         WHERE target.id = eligible.id
        RETURNING
            target.id,
            target.organization_id,
            target.event_type,
            target.aggregate_type,
            target.aggregate_id,
            target.payload,
            target.delivery_status,
            target.retry_count,
            target.last_attempt_at,
            target.delivered_at,
            target.last_error,
            target.created_at,
            target.claimed_by,
            target.claim_token,
            target.claim_generation,
            target.claimed_at,
            target.lease_expires_at,
            target.next_retry_at
    )
    SELECT *
      FROM claimed
     ORDER BY claimed.created_at ASC, claimed.id ASC;
END;
$$;

ALTER FUNCTION public.rpc_claim_auth_invalidation_outbox(TEXT, INT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_claim_auth_invalidation_outbox(TEXT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_claim_auth_invalidation_outbox(TEXT, INT, INT) TO service_role;

-- ------------------------------------------------------------------------------
-- 4. Durable Pre-Listener Ownership & Deduplication Verification RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_verify_auth_invalidation_outbox_claim(
    p_event_id     BIGINT,
    p_worker_id    TEXT,
    p_claim_token  UUID,
    p_dedup_key    TEXT,
    p_auth_version INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_now                TIMESTAMPTZ := pg_catalog.clock_timestamp();
    v_row                public.auth_invalidation_outbox%ROWTYPE;
    v_already_processed  BOOLEAN := false;
    v_existing_watermark INT;
    v_skipped_stale      BOOLEAN := false;
BEGIN
    IF p_event_id IS NULL
       OR p_worker_id IS NULL OR btrim(p_worker_id) = ''
       OR p_claim_token IS NULL
       OR p_dedup_key IS NULL OR btrim(p_dedup_key) = ''
    THEN
        RAISE EXCEPTION 'Invalid outbox claim verification arguments' USING ERRCODE = '22023';
    END IF;

    SELECT *
      INTO v_row
      FROM public.auth_invalidation_outbox
     WHERE id = p_event_id
       FOR SHARE;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('valid', false, 'reason', 'NOT_FOUND');
    END IF;

    IF v_row.delivery_status <> 'PROCESSING'
       OR v_row.claimed_by IS DISTINCT FROM p_worker_id
       OR v_row.claim_token IS DISTINCT FROM p_claim_token
    THEN
        RETURN pg_catalog.jsonb_build_object(
            'valid', false,
            'reason', 'OWNERSHIP_LOST',
            'current_status', v_row.delivery_status
        );
    END IF;

    IF v_row.lease_expires_at IS NULL OR v_row.lease_expires_at <= v_now THEN
        RETURN pg_catalog.jsonb_build_object(
            'valid', false,
            'reason', 'LEASE_EXPIRED',
            'lease_expires_at', v_row.lease_expires_at
        );
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.auth_invalidation_outbox prev
         WHERE prev.organization_id = v_row.organization_id
           AND prev.aggregate_id = v_row.aggregate_id
           AND prev.id < v_row.id
           AND prev.delivery_status <> 'DELIVERED'
    ) THEN
        RETURN pg_catalog.jsonb_build_object(
            'valid', false,
            'reason', 'PARTITION_ORDER_BLOCKED'
        );
    END IF;

    SELECT EXISTS (
        SELECT 1
          FROM public.auth_invalidation_processed_events pe
         WHERE pe.dedup_key = p_dedup_key
    )
      INTO v_already_processed;

    IF p_auth_version IS NOT NULL AND p_auth_version >= 1 THEN
        SELECT w.auth_version
          INTO v_existing_watermark
          FROM public.auth_invalidation_watermarks w
         WHERE w.organization_id = v_row.organization_id
           AND w.user_id = v_row.aggregate_id;

        IF v_existing_watermark IS NOT NULL AND p_auth_version <= v_existing_watermark THEN
            v_skipped_stale := true;
        END IF;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'valid', true,
        'already_processed', v_already_processed,
        'skipped_stale', v_skipped_stale,
        'claim_generation', v_row.claim_generation,
        'lease_expires_at', v_row.lease_expires_at
    );
END;
$$;

ALTER FUNCTION public.rpc_verify_auth_invalidation_outbox_claim(BIGINT, TEXT, UUID, TEXT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_verify_auth_invalidation_outbox_claim(BIGINT, TEXT, UUID, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_verify_auth_invalidation_outbox_claim(BIGINT, TEXT, UUID, TEXT, INT) TO service_role;

-- ------------------------------------------------------------------------------
-- 5. Fenced Atomic Outbox Completion + Org Integrity + Partition Guard RPC
-- ------------------------------------------------------------------------------
CREATE FUNCTION public.rpc_complete_auth_invalidation_outbox_event(
    p_event_id        BIGINT,
    p_worker_id       TEXT,
    p_claim_token     UUID,
    p_dedup_key       TEXT,
    p_apply_watermark BOOLEAN DEFAULT false,
    p_organization_id UUID DEFAULT NULL,
    p_user_id         UUID DEFAULT NULL,
    p_membership_id   UUID DEFAULT NULL,
    p_auth_version    INT DEFAULT NULL,
    p_is_active       BOOLEAN DEFAULT NULL,
    p_event_type      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_now                TIMESTAMPTZ := pg_catalog.clock_timestamp();
    v_row                public.auth_invalidation_outbox%ROWTYPE;
    v_existing_watermark INT;
    v_dedup_inserted     INT := 0;
    v_skipped_stale      BOOLEAN := false;
BEGIN
    IF p_event_id IS NULL
       OR p_worker_id IS NULL OR btrim(p_worker_id) = ''
       OR p_claim_token IS NULL
       OR p_dedup_key IS NULL OR btrim(p_dedup_key) = ''
    THEN
        RAISE EXCEPTION 'Invalid outbox completion arguments' USING ERRCODE = '22023';
    END IF;

    SELECT *
      INTO v_row
      FROM public.auth_invalidation_outbox
     WHERE id = p_event_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('completed', false, 'reason', 'NOT_FOUND');
    END IF;

    -- Per-claim fencing check: requires PROCESSING + matching worker + matching claim_token
    IF v_row.delivery_status <> 'PROCESSING'
       OR v_row.claimed_by IS DISTINCT FROM p_worker_id
       OR v_row.claim_token IS DISTINCT FROM p_claim_token
    THEN
        RETURN pg_catalog.jsonb_build_object(
            'completed', false,
            'reason', 'OWNERSHIP_LOST',
            'current_status', v_row.delivery_status
        );
    END IF;

    -- Reject expired leases even before another worker reclaims the row
    IF v_row.lease_expires_at IS NULL OR v_row.lease_expires_at <= v_now THEN
        RETURN pg_catalog.jsonb_build_object(
            'completed', false,
            'reason', 'LEASE_EXPIRED',
            'lease_expires_at', v_row.lease_expires_at
        );
    END IF;

    -- P3.1-REV-03: Enforce organization integrity against the claimed outbox row
    IF p_organization_id IS NOT NULL AND p_organization_id IS DISTINCT FROM v_row.organization_id THEN
        RETURN pg_catalog.jsonb_build_object(
            'completed', false,
            'reason', 'ORGANIZATION_MISMATCH'
        );
    END IF;

    -- Defense-in-depth: never complete or advance watermark past an unresolved earlier event
    IF EXISTS (
        SELECT 1
          FROM public.auth_invalidation_outbox prev
         WHERE prev.organization_id = v_row.organization_id
           AND prev.aggregate_id = v_row.aggregate_id
           AND prev.id < v_row.id
           AND prev.delivery_status <> 'DELIVERED'
    ) THEN
        RETURN pg_catalog.jsonb_build_object(
            'completed', false,
            'reason', 'PARTITION_ORDER_BLOCKED'
        );
    END IF;

    INSERT INTO public.auth_invalidation_processed_events (dedup_key, organization_id, outbox_event_id, processed_at)
    VALUES (p_dedup_key, v_row.organization_id, v_row.id, v_now)
    ON CONFLICT (dedup_key) DO NOTHING;

    GET DIAGNOSTICS v_dedup_inserted = ROW_COUNT;

    IF v_dedup_inserted = 0 THEN
        v_skipped_stale := true;
    END IF;

    IF p_apply_watermark
       AND p_user_id IS NOT NULL
       AND p_auth_version IS NOT NULL
       AND p_auth_version >= 1
    THEN
        SELECT w.auth_version
          INTO v_existing_watermark
          FROM public.auth_invalidation_watermarks w
         WHERE w.organization_id = v_row.organization_id
           AND w.user_id = p_user_id
           FOR UPDATE;

        IF v_existing_watermark IS NOT NULL AND p_auth_version <= v_existing_watermark THEN
            v_skipped_stale := true;
        ELSE
            INSERT INTO public.auth_invalidation_watermarks (
                organization_id, user_id, membership_id, auth_version, is_active,
                last_event_id, last_event_type, updated_at
            ) VALUES (
                v_row.organization_id,
                p_user_id,
                p_membership_id,
                p_auth_version,
                p_is_active,
                v_row.id,
                COALESCE(p_event_type, v_row.event_type),
                v_now
            )
            ON CONFLICT (organization_id, user_id) DO UPDATE
               SET membership_id   = COALESCE(EXCLUDED.membership_id, public.auth_invalidation_watermarks.membership_id),
                   auth_version    = GREATEST(public.auth_invalidation_watermarks.auth_version, EXCLUDED.auth_version),
                   is_active       = CASE
                                         WHEN EXCLUDED.auth_version >= public.auth_invalidation_watermarks.auth_version
                                         THEN EXCLUDED.is_active
                                         ELSE public.auth_invalidation_watermarks.is_active
                                     END,
                   last_event_id   = GREATEST(public.auth_invalidation_watermarks.last_event_id, EXCLUDED.last_event_id),
                   last_event_type = CASE
                                         WHEN EXCLUDED.auth_version >= public.auth_invalidation_watermarks.auth_version
                                         THEN EXCLUDED.last_event_type
                                         ELSE public.auth_invalidation_watermarks.last_event_type
                                     END,
                   updated_at      = v_now;
            v_existing_watermark := p_auth_version;
        END IF;
    END IF;

    UPDATE public.auth_invalidation_outbox
       SET delivery_status  = 'DELIVERED',
           delivered_at     = v_now,
           last_attempt_at  = v_now,
           last_error       = NULL,
           claimed_by       = NULL,
           claim_token      = NULL,
           claimed_at       = NULL,
           lease_expires_at = NULL,
           next_retry_at    = NULL
     WHERE id = p_event_id;

    RETURN pg_catalog.jsonb_build_object(
        'completed', true,
        'skipped_stale', v_skipped_stale,
        'watermark_version', COALESCE(v_existing_watermark, p_auth_version)
    );
END;
$$;

ALTER FUNCTION public.rpc_complete_auth_invalidation_outbox_event(BIGINT, TEXT, UUID, TEXT, BOOLEAN, UUID, UUID, UUID, INT, BOOLEAN, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_complete_auth_invalidation_outbox_event(BIGINT, TEXT, UUID, TEXT, BOOLEAN, UUID, UUID, UUID, INT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_complete_auth_invalidation_outbox_event(BIGINT, TEXT, UUID, TEXT, BOOLEAN, UUID, UUID, UUID, INT, BOOLEAN, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 6. Fenced Atomic Outbox Failure + Exponential Backoff / Dead-Letter RPC
-- ------------------------------------------------------------------------------
CREATE FUNCTION public.rpc_fail_auth_invalidation_outbox_event(
    p_event_id             BIGINT,
    p_worker_id            TEXT,
    p_claim_token          UUID,
    p_error                TEXT,
    p_max_retries          INT DEFAULT 5,
    p_base_backoff_seconds INT DEFAULT 5
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_now            TIMESTAMPTZ := pg_catalog.clock_timestamp();
    v_row            public.auth_invalidation_outbox%ROWTYPE;
    v_next_retry     INT;
    v_next_status    VARCHAR(16);
    v_backoff_secs   INT;
    v_next_retry_at  TIMESTAMPTZ;
BEGIN
    IF p_event_id IS NULL OR p_worker_id IS NULL OR btrim(p_worker_id) = '' OR p_claim_token IS NULL THEN
        RAISE EXCEPTION 'Invalid outbox failure arguments' USING ERRCODE = '22023';
    END IF;

    SELECT *
      INTO v_row
      FROM public.auth_invalidation_outbox
     WHERE id = p_event_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('updated', false, 'reason', 'NOT_FOUND');
    END IF;

    IF v_row.delivery_status <> 'PROCESSING'
       OR v_row.claimed_by IS DISTINCT FROM p_worker_id
       OR v_row.claim_token IS DISTINCT FROM p_claim_token
    THEN
        RETURN pg_catalog.jsonb_build_object(
            'updated', false,
            'reason', 'OWNERSHIP_LOST',
            'current_status', v_row.delivery_status
        );
    END IF;

    IF v_row.lease_expires_at IS NULL OR v_row.lease_expires_at <= v_now THEN
        RETURN pg_catalog.jsonb_build_object(
            'updated', false,
            'reason', 'LEASE_EXPIRED',
            'lease_expires_at', v_row.lease_expires_at
        );
    END IF;

    v_next_retry := COALESCE(v_row.retry_count, 0) + 1;
    IF v_next_retry >= GREATEST(COALESCE(p_max_retries, 5), 1) THEN
        v_next_status := 'DEAD_LETTER';
        v_next_retry_at := NULL;
    ELSE
        v_next_status := 'FAILED';
        v_backoff_secs := LEAST(
            300,
            GREATEST(COALESCE(p_base_backoff_seconds, 5), 1) * (2 ^ LEAST(v_next_retry - 1, 8))::INT
        );
        v_next_retry_at := v_now + pg_catalog.make_interval(secs => v_backoff_secs);
    END IF;

    UPDATE public.auth_invalidation_outbox
       SET delivery_status  = v_next_status,
           retry_count      = v_next_retry,
           last_attempt_at  = v_now,
           last_error       = left(COALESCE(p_error, 'Unknown outbox processing error'), 1000),
           claimed_by       = NULL,
           claim_token      = NULL,
           claimed_at       = NULL,
           lease_expires_at = NULL,
           next_retry_at    = v_next_retry_at
     WHERE id = p_event_id;

    RETURN pg_catalog.jsonb_build_object(
        'updated', true,
        'delivery_status', v_next_status,
        'retry_count', v_next_retry,
        'next_retry_at', v_next_retry_at
    );
END;
$$;

ALTER FUNCTION public.rpc_fail_auth_invalidation_outbox_event(BIGINT, TEXT, UUID, TEXT, INT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_fail_auth_invalidation_outbox_event(BIGINT, TEXT, UUID, TEXT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_fail_auth_invalidation_outbox_event(BIGINT, TEXT, UUID, TEXT, INT, INT) TO service_role;

-- ------------------------------------------------------------------------------
-- 7. Fenced Release Claim RPC (validates claim_token + unexpired lease)
-- ------------------------------------------------------------------------------
CREATE FUNCTION public.rpc_release_auth_invalidation_outbox_claim(
    p_event_id    BIGINT,
    p_worker_id   TEXT,
    p_claim_token UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_now TIMESTAMPTZ := pg_catalog.clock_timestamp();
    v_row public.auth_invalidation_outbox%ROWTYPE;
BEGIN
    IF p_event_id IS NULL OR p_worker_id IS NULL OR btrim(p_worker_id) = '' OR p_claim_token IS NULL THEN
        RAISE EXCEPTION 'Invalid outbox claim release arguments' USING ERRCODE = '22023';
    END IF;

    SELECT *
      INTO v_row
      FROM public.auth_invalidation_outbox
     WHERE id = p_event_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('released', false, 'reason', 'NOT_FOUND');
    END IF;

    IF v_row.delivery_status <> 'PROCESSING'
       OR v_row.claimed_by IS DISTINCT FROM p_worker_id
       OR v_row.claim_token IS DISTINCT FROM p_claim_token
    THEN
        RETURN pg_catalog.jsonb_build_object(
            'released', false,
            'reason', 'OWNERSHIP_LOST',
            'current_status', v_row.delivery_status
        );
    END IF;

    IF v_row.lease_expires_at IS NULL OR v_row.lease_expires_at <= v_now THEN
        RETURN pg_catalog.jsonb_build_object(
            'released', false,
            'reason', 'LEASE_EXPIRED',
            'lease_expires_at', v_row.lease_expires_at
        );
    END IF;

    UPDATE public.auth_invalidation_outbox
       SET delivery_status  = 'PENDING',
           claimed_by       = NULL,
           claim_token      = NULL,
           claimed_at       = NULL,
           lease_expires_at = NULL
     WHERE id = p_event_id;

    RETURN pg_catalog.jsonb_build_object('released', true);
END;
$$;

ALTER FUNCTION public.rpc_release_auth_invalidation_outbox_claim(BIGINT, TEXT, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_release_auth_invalidation_outbox_claim(BIGINT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_release_auth_invalidation_outbox_claim(BIGINT, TEXT, UUID) TO service_role;

-- ------------------------------------------------------------------------------
-- 8. Dead-Letter Replay RPC (also clears claim_token)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_replay_dead_letter_outbox_event(
    p_event_id        BIGINT,
    p_organization_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_updated INT := 0;
BEGIN
    IF p_event_id IS NULL OR p_organization_id IS NULL THEN
        RAISE EXCEPTION 'p_event_id and p_organization_id are required' USING ERRCODE = '22023';
    END IF;

    UPDATE public.auth_invalidation_outbox
       SET delivery_status  = 'PENDING',
           retry_count      = 0,
           last_error       = NULL,
           claimed_by       = NULL,
           claim_token      = NULL,
           claimed_at       = NULL,
           lease_expires_at = NULL,
           next_retry_at    = NULL
     WHERE id = p_event_id
       AND organization_id = p_organization_id
       AND delivery_status = 'DEAD_LETTER';

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    RETURN pg_catalog.jsonb_build_object(
        'replayed', v_updated > 0,
        'event_id', p_event_id,
        'organization_id', p_organization_id
    );
END;
$$;

ALTER FUNCTION public.rpc_replay_dead_letter_outbox_event(BIGINT, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_replay_dead_letter_outbox_event(BIGINT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_replay_dead_letter_outbox_event(BIGINT, UUID) TO service_role;

COMMIT;
