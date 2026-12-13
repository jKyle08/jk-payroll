-- ==============================================================================
-- PAYPULSE (JK PAYROLL) — MODULE 3, PHASE P3.1: AUTH_VERSION BINDING &
-- DURABLE OUTBOX CONSUMER HARDENING (FORWARD-ONLY MIGRATION)
-- File: supabase/migrations/20261202000003_module3_phase_p3_1_auth_version_and_outbox_hardening.sql
--
-- Remediates:
--   - P3-REV-01: Supabase Custom Access Token Hook (`public.custom_access_token_hook`)
--                embedding immutable server-controlled per-organization `org_auth_versions`
--                directly into signed JWT claims.
--   - P3-REV-02: Atomic outbox event claiming (`FOR UPDATE SKIP LOCKED` + leases),
--                durable watermarks (`public.auth_invalidation_watermarks`),
--                durable deduplication (`public.auth_invalidation_processed_events`),
--                exponential retry backoff (`next_retry_at`), and safe dead-letter replay.
--   - P3-REV-06: Enforces `organization_members.auth_version >= 1` CHECK constraint.
--
-- Immutable Historical Migrations:
--   Zero edits to any prior migration (including P2 20261202000001 and P2.1 20261202000002).
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. P3-REV-06: Enforce positive auth_version invariant on organization_members
-- ------------------------------------------------------------------------------
ALTER TABLE public.organization_members
    DROP CONSTRAINT IF EXISTS chk_organization_members_auth_version_positive;

ALTER TABLE public.organization_members
    ADD CONSTRAINT chk_organization_members_auth_version_positive
    CHECK (auth_version >= 1);

-- ------------------------------------------------------------------------------
-- 2. P3-REV-01: Supabase Custom Access Token Hook (org-scoped auth_version claims)
-- ------------------------------------------------------------------------------
-- Embeds immutable, server-derived `app_metadata.org_auth_versions` (`{ "<orgId>": <int> }`)
-- into every minted/refreshed Supabase Auth JWT. Never trusts client-supplied org IDs or
-- versions. Sets `app_metadata.organization_id` + `app_metadata.auth_version` ONLY when the
-- user has exactly one active eligible organization; omits them for multi-org users so
-- P1-REV-04 explicit organization selection remains enforced.
--
-- External P5 Activation Note:
--   In hosted Supabase, this function must be registered under Authentication -> Hooks ->
--   Custom Access Token Hook (`pg-functions://postgres/public/custom_access_token_hook`).
CREATE OR REPLACE FUNCTION public.custom_access_token_hook(event JSONB)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_user_id          UUID;
    v_claims           JSONB;
    v_app_metadata     JSONB;
    v_org_versions     JSONB := '{}'::jsonb;
    v_org_count        INT := 0;
    v_sole_org_id      UUID;
    v_sole_auth_ver    INT;
BEGIN
    IF event IS NULL OR jsonb_typeof(event) <> 'object' THEN
        RETURN event;
    END IF;

    BEGIN
        v_user_id := (event->>'user_id')::UUID;
    EXCEPTION WHEN OTHERS THEN
        RETURN event;
    END;

    IF v_user_id IS NULL THEN
        RETURN event;
    END IF;

    SELECT
        COALESCE(pg_catalog.jsonb_object_agg(om.organization_id::TEXT, om.auth_version), '{}'::jsonb),
        COUNT(*)::INT,
        CASE WHEN COUNT(*) = 1 THEN (array_agg(om.organization_id))[1] ELSE NULL END,
        CASE WHEN COUNT(*) = 1 THEN (array_agg(om.auth_version))[1] ELSE NULL END
      INTO v_org_versions, v_org_count, v_sole_org_id, v_sole_auth_ver
      FROM public.organization_members om
      JOIN public.organizations o
        ON o.id = om.organization_id
     WHERE om.user_id = v_user_id
       AND om.is_active = true
       AND om.auth_version >= 1
       AND o.is_active = true
       AND (o.status IS NULL OR lower(o.status::text) = 'active')
       AND (o.end_date IS NULL OR o.end_date >= CURRENT_DATE);

    v_claims := COALESCE(event->'claims', '{}'::jsonb);
    v_app_metadata := COALESCE(v_claims->'app_metadata', '{}'::jsonb);

    -- Strip any stale org_id / auth_version before writing authoritative server values
    v_app_metadata := v_app_metadata - 'organization_id' - 'auth_version' - 'org_auth_versions';
    v_app_metadata := v_app_metadata || pg_catalog.jsonb_build_object(
        'org_auth_versions', COALESCE(v_org_versions, '{}'::jsonb)
    );

    IF v_org_count = 1 AND v_sole_org_id IS NOT NULL AND v_sole_auth_ver IS NOT NULL THEN
        v_app_metadata := v_app_metadata || pg_catalog.jsonb_build_object(
            'organization_id', v_sole_org_id::TEXT,
            'auth_version', v_sole_auth_ver
        );
    END IF;

    v_claims := pg_catalog.jsonb_set(v_claims, '{app_metadata}', v_app_metadata, true);
    RETURN pg_catalog.jsonb_set(event, '{claims}', v_claims, true);
END;
$$;

ALTER FUNCTION public.custom_access_token_hook(JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.custom_access_token_hook(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(JSONB) TO service_role;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin') THEN
        GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
        GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(JSONB) TO supabase_auth_admin;
    END IF;
END;
$$;

-- ------------------------------------------------------------------------------
-- 3. P3-REV-02: Durable Outbox Claiming, Leases, Backoff, Watermarks & Dedup
-- ------------------------------------------------------------------------------
ALTER TABLE public.auth_invalidation_outbox
    ADD COLUMN IF NOT EXISTS claimed_by       TEXT NULL,
    ADD COLUMN IF NOT EXISTS claimed_at       TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS next_retry_at    TIMESTAMPTZ NULL;

-- Expand delivery_status CHECK constraint to support explicit PROCESSING lease state
DO $$
DECLARE
    v_constraint_name TEXT;
BEGIN
    FOR v_constraint_name IN
        SELECT conname
          FROM pg_catalog.pg_constraint
         WHERE conrelid = 'public.auth_invalidation_outbox'::regclass
           AND contype = 'c'
           AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%delivery_status%'
    LOOP
        EXECUTE format('ALTER TABLE public.auth_invalidation_outbox DROP CONSTRAINT %I', v_constraint_name);
    END LOOP;
END;
$$;

ALTER TABLE public.auth_invalidation_outbox
    ADD CONSTRAINT chk_auth_invalidation_outbox_delivery_status
    CHECK (delivery_status IN ('PENDING', 'PROCESSING', 'DELIVERED', 'FAILED', 'DEAD_LETTER'));

CREATE INDEX IF NOT EXISTS idx_auth_outbox_claimable
    ON public.auth_invalidation_outbox (created_at ASC, id ASC)
    WHERE delivery_status IN ('PENDING', 'FAILED', 'PROCESSING');

CREATE INDEX IF NOT EXISTS idx_auth_outbox_partition_active
    ON public.auth_invalidation_outbox (organization_id, aggregate_id, id ASC)
    WHERE delivery_status IN ('PENDING', 'FAILED', 'PROCESSING');

-- Durable per-(organization_id, user_id) auth_version watermarks
CREATE TABLE IF NOT EXISTS public.auth_invalidation_watermarks (
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    user_id         UUID NOT NULL,
    membership_id   UUID NULL,
    auth_version    INT NOT NULL CHECK (auth_version >= 1),
    is_active       BOOLEAN NULL,
    last_event_id   BIGINT NOT NULL DEFAULT 0,
    last_event_type VARCHAR(64) NOT NULL DEFAULT 'SYNCHRONOUS_LIFECYCLE_UPDATE',
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (organization_id, user_id)
);

ALTER TABLE public.auth_invalidation_watermarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_invalidation_watermarks FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.auth_invalidation_watermarks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.auth_invalidation_watermarks TO service_role;

-- Durable deduplication log surviving process restarts and multi-instance workers
CREATE TABLE IF NOT EXISTS public.auth_invalidation_processed_events (
    dedup_key       TEXT PRIMARY KEY,
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    outbox_event_id BIGINT NOT NULL,
    processed_at    TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_auth_processed_events_org
    ON public.auth_invalidation_processed_events (organization_id, processed_at DESC);

ALTER TABLE public.auth_invalidation_processed_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_invalidation_processed_events FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.auth_invalidation_processed_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.auth_invalidation_processed_events TO service_role;

-- ------------------------------------------------------------------------------
-- 4. Atomic Outbox Claim RPC (FOR UPDATE SKIP LOCKED + Lease Expiry Recovery)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_claim_auth_invalidation_outbox(
    p_worker_id     TEXT,
    p_batch_size    INT DEFAULT 50,
    p_lease_seconds INT DEFAULT 60
)
RETURNS TABLE (
    id              BIGINT,
    organization_id UUID,
    event_type      VARCHAR(64),
    aggregate_type  VARCHAR(32),
    aggregate_id    UUID,
    payload         JSONB,
    delivery_status VARCHAR(16),
    retry_count     INT,
    last_attempt_at TIMESTAMPTZ,
    delivered_at    TIMESTAMPTZ,
    last_error      TEXT,
    created_at      TIMESTAMPTZ,
    claimed_by      TEXT,
    claimed_at      TIMESTAMPTZ,
    lease_expires_at TIMESTAMPTZ,
    next_retry_at   TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_now           TIMESTAMPTZ := pg_catalog.clock_timestamp();
    v_limit         INT := LEAST(GREATEST(COALESCE(p_batch_size, 50), 1), 500);
    v_lease_secs    INT := LEAST(GREATEST(COALESCE(p_lease_seconds, 60), 5), 600);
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
           -- Do not claim a later event in a partition if an earlier FAILED/PROCESSING event is still unresolved
           AND NOT EXISTS (
               SELECT 1
                 FROM public.auth_invalidation_outbox prev
                WHERE prev.organization_id = o.organization_id
                  AND prev.aggregate_id = o.aggregate_id
                  AND prev.id < o.id
                  AND (
                      (prev.delivery_status = 'FAILED' AND prev.next_retry_at IS NOT NULL AND prev.next_retry_at > v_now)
                      OR (prev.delivery_status = 'PROCESSING' AND prev.lease_expires_at IS NOT NULL AND prev.lease_expires_at > v_now)
                  )
           )
         ORDER BY o.created_at ASC, o.id ASC
         LIMIT v_limit
           FOR UPDATE SKIP LOCKED
    ),
    claimed AS (
        UPDATE public.auth_invalidation_outbox target
           SET delivery_status  = 'PROCESSING',
               claimed_by       = p_worker_id,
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
-- 5. Atomic Outbox Completion + Durable Deduplication & Watermark Upsert RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_complete_auth_invalidation_outbox_event(
    p_event_id        BIGINT,
    p_worker_id       TEXT,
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
    IF p_event_id IS NULL OR p_worker_id IS NULL OR btrim(p_worker_id) = '' OR p_dedup_key IS NULL OR btrim(p_dedup_key) = '' THEN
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

    -- Compare-and-set ownership check: never overwrite another worker's lease or terminal state
    IF v_row.delivery_status <> 'PROCESSING' OR v_row.claimed_by IS DISTINCT FROM p_worker_id THEN
        RETURN pg_catalog.jsonb_build_object(
            'completed', false,
            'reason', 'OWNERSHIP_LOST',
            'current_status', v_row.delivery_status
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
       AND p_organization_id IS NOT NULL
       AND p_user_id IS NOT NULL
       AND p_auth_version IS NOT NULL
       AND p_auth_version >= 1
    THEN
        SELECT w.auth_version
          INTO v_existing_watermark
          FROM public.auth_invalidation_watermarks w
         WHERE w.organization_id = p_organization_id
           AND w.user_id = p_user_id
           FOR UPDATE;

        IF v_existing_watermark IS NOT NULL AND p_auth_version <= v_existing_watermark THEN
            v_skipped_stale := true;
        ELSE
            INSERT INTO public.auth_invalidation_watermarks (
                organization_id, user_id, membership_id, auth_version, is_active,
                last_event_id, last_event_type, updated_at
            ) VALUES (
                p_organization_id,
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

ALTER FUNCTION public.rpc_complete_auth_invalidation_outbox_event(BIGINT, TEXT, TEXT, BOOLEAN, UUID, UUID, UUID, INT, BOOLEAN, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_complete_auth_invalidation_outbox_event(BIGINT, TEXT, TEXT, BOOLEAN, UUID, UUID, UUID, INT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_complete_auth_invalidation_outbox_event(BIGINT, TEXT, TEXT, BOOLEAN, UUID, UUID, UUID, INT, BOOLEAN, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 6. Atomic Outbox Failure + Exponential Backoff / Dead-Letter RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_fail_auth_invalidation_outbox_event(
    p_event_id             BIGINT,
    p_worker_id            TEXT,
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
    SELECT *
      INTO v_row
      FROM public.auth_invalidation_outbox
     WHERE id = p_event_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('updated', false, 'reason', 'NOT_FOUND');
    END IF;

    IF v_row.delivery_status <> 'PROCESSING' OR v_row.claimed_by IS DISTINCT FROM p_worker_id THEN
        RETURN pg_catalog.jsonb_build_object(
            'updated', false,
            'reason', 'OWNERSHIP_LOST',
            'current_status', v_row.delivery_status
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

ALTER FUNCTION public.rpc_fail_auth_invalidation_outbox_event(BIGINT, TEXT, TEXT, INT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_fail_auth_invalidation_outbox_event(BIGINT, TEXT, TEXT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_fail_auth_invalidation_outbox_event(BIGINT, TEXT, TEXT, INT, INT) TO service_role;

-- ------------------------------------------------------------------------------
-- 7. Release Claim RPC (used when halting a partition after an earlier failure)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_release_auth_invalidation_outbox_claim(
    p_event_id  BIGINT,
    p_worker_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_updated INT := 0;
BEGIN
    UPDATE public.auth_invalidation_outbox
       SET delivery_status  = 'PENDING',
           claimed_by       = NULL,
           claimed_at       = NULL,
           lease_expires_at = NULL
     WHERE id = p_event_id
       AND delivery_status = 'PROCESSING'
       AND claimed_by = p_worker_id;

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated > 0;
END;
$$;

ALTER FUNCTION public.rpc_release_auth_invalidation_outbox_claim(BIGINT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_release_auth_invalidation_outbox_claim(BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_release_auth_invalidation_outbox_claim(BIGINT, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 8. Safe Operational Dead-Letter Replay RPC (strictly organization-scoped)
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
