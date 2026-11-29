-- ==============================================================================
-- JK-PAYROLL / PAYPULSE: WP-3 CORRECTIVE REMEDIATION
-- Migration: 20261129000001_wp3_remediation_audit_failure_and_claim_hardening.sql
--
-- Scope (Authorized WP3-R2, WP3-R3, WP3-R4 & WP3-REV-06/07 — Forward-Only):
--   1. WP3-R2 (WP3-REV-02): Harden private.rpc_audit_claims & public.record_audit_log()
--      so claim suppression is row-scoped (txid, table_name, rpc_name,
--      organization_id, target_user_id, expected_op) and atomically one-time
--      consumed (consumed = true via FOR UPDATE), with claim-ID-scoped cleanup
--      in rpc_assign_organization_admin() and rpc_assign_user_role() to prevent
--      nested-RPC claim clobbering or multi-row accidental suppression.
--      Also fixes legacy role join (p.id = r.id -> organization_members join)
--      in record_audit_log() (WP3-REV-06).
--   2. WP3-R3 (WP3-REV-03): Revoke unnecessary direct INSERT, UPDATE, DELETE,
--      TRUNCATE privileges on public.audit_logs from service_role (preserving
--      SELECT only). All legitimate application writes execute via postgres-owned
--      SECURITY DEFINER RPCs (rpc_record_application_audit_event,
--      rpc_assign_organization_admin, rpc_assign_user_role) and record_audit_log().
--      Hardens enforce_audit_log_immutability() to SET search_path = pg_catalog
--      (WP3-REV-07).
--   3. WP3-R4 (WP3-REV-04): Enforce non-recursive iterative JSONB metadata bounds
--      in private.validate_audit_metadata(JSONB) and invoke from
--      public.rpc_record_application_audit_event() (max 64 KB serialized size,
--      max depth 8, max 100 object keys, max 200 array elements, max 4096-char
--      strings, object-only root), plus restrict NULL organization_id strictly
--      to PLATFORM_SECURITY_EVENT.
--
-- Security Invariants Preserved:
--   - All existing WP1/WP2 lock ordering (L1-L6), post-lock revalidation,
--     PO-DEC-05/05b/06/08 Option A boundaries, and audit immutability triggers
--     (BEFORE UPDATE/DELETE/TRUNCATE -> SQLSTATE 55000) remain intact.
--   - private.rpc_audit_claims and its identity sequence remain REVOKE ALL FROM
--     PUBLIC, anon, authenticated, service_role.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. WP3-R2: EXTEND private.rpc_audit_claims FOR ROW-SCOPED ONE-TIME CONSUMPTION
-- ------------------------------------------------------------------------------
ALTER TABLE private.rpc_audit_claims
    DROP CONSTRAINT IF EXISTS rpc_audit_claims_pkey;

ALTER TABLE private.rpc_audit_claims
    ADD COLUMN IF NOT EXISTS id BIGINT GENERATED ALWAYS AS IDENTITY,
    ADD COLUMN IF NOT EXISTS organization_id UUID,
    ADD COLUMN IF NOT EXISTS target_user_id UUID,
    ADD COLUMN IF NOT EXISTS expected_op TEXT NOT NULL DEFAULT 'UPSERT',
    ADD COLUMN IF NOT EXISTS consumed BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'private.rpc_audit_claims'::regclass
          AND contype = 'p'
    ) THEN
        ALTER TABLE private.rpc_audit_claims
            ADD CONSTRAINT rpc_audit_claims_pkey PRIMARY KEY (id);
    END IF;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'private.rpc_audit_claims'::regclass
          AND conname = 'chk_rpc_audit_claims_expected_op'
    ) THEN
        ALTER TABLE private.rpc_audit_claims
            ADD CONSTRAINT chk_rpc_audit_claims_expected_op
            CHECK (expected_op IN ('INSERT', 'UPDATE', 'UPSERT'));
    END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_rpc_audit_claims_active_lookup
    ON private.rpc_audit_claims (txid, table_name, organization_id, target_user_id)
    WHERE consumed = false;

REVOKE ALL ON TABLE private.rpc_audit_claims FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE private.rpc_audit_claims_id_seq FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. WP3-R2 & WP3-REV-06: ROW-SCOPED ONE-TIME-CONSUMING public.record_audit_log()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_audit_log()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_txid                  xid8 := pg_catalog.pg_current_xact_id();
    v_claim_row             JSONB;
    v_claim_org_id          UUID;
    v_claim_target_user_id  UUID;
    v_module_id             TEXT;
    v_action                public.audit_action;
    v_entity_id             TEXT;
    v_org_id                UUID;
    v_row_json              JSONB;
    v_old_values            JSONB := NULL;
    v_new_values            JSONB := NULL;
    v_jwt                   JSONB;
    v_actor_id              UUID := NULL;
    v_actor_name            TEXT := NULL;
    v_actor_email           TEXT := NULL;
    v_actor_type            TEXT := 'USER';
    v_actor_role_name       TEXT := NULL;
    v_actor_department_name TEXT := NULL;
    v_ip                    INET := NULL;
    v_user_agent            TEXT := NULL;
    v_session_actor_id      TEXT;
    v_session_actor_type    TEXT;
    v_session_actor_name    TEXT;
    v_session_actor_email   TEXT;
BEGIN
    -- --------------------------------------------------------------------------
    -- 0. WP3-R2: ROW-SCOPED, ONE-TIME-CONSUMED CANONICAL RPC AUDIT CLAIM CHECK
    --    Suppresses duplicate generic trigger row ONLY when:
    --      - TG_OP is INSERT or UPDATE (never DELETE)
    --      - TG_TABLE_NAME is 'user_roles'
    --      - Current transaction (v_txid) holds an unconsumed claim matching
    --        exact (table_name, rpc_name, organization_id, target_user_id, op)
    --    Atomically marks the matched claim consumed = true so no secondary or
    --    unrelated mutation in the same transaction can reuse it.
    -- --------------------------------------------------------------------------
    IF TG_OP IN ('INSERT', 'UPDATE') AND TG_TABLE_NAME = 'user_roles' THEN
        v_claim_row := pg_catalog.to_jsonb(NEW);
        v_claim_org_id := (v_claim_row->>'organization_id')::UUID;
        v_claim_target_user_id := (v_claim_row->>'user_id')::UUID;

        IF v_claim_org_id IS NOT NULL AND v_claim_target_user_id IS NOT NULL THEN
            WITH matched_claim AS (
                SELECT c.id
                FROM private.rpc_audit_claims c
                WHERE c.txid = v_txid
                  AND c.table_name = TG_TABLE_NAME::TEXT
                  AND c.rpc_name IN ('rpc_assign_organization_admin', 'rpc_assign_user_role')
                  AND c.consumed = false
                  AND c.organization_id = v_claim_org_id
                  AND c.target_user_id = v_claim_target_user_id
                  AND (c.expected_op = 'UPSERT' OR c.expected_op = TG_OP)
                ORDER BY c.id ASC
                LIMIT 1
                FOR UPDATE
            )
            UPDATE private.rpc_audit_claims c
            SET consumed = true
            FROM matched_claim m
            WHERE c.id = m.id;

            IF FOUND THEN
                RETURN NEW;
            END IF;
        END IF;
    END IF;

    -- Determine module identifier from TG_ARGV[0] or default to table name
    IF TG_NARGS > 0 AND TG_ARGV[0] IS NOT NULL AND TG_ARGV[0] <> '' THEN
        v_module_id := TG_ARGV[0];
    ELSE
        v_module_id := TG_TABLE_NAME::TEXT;
    END IF;

    -- Map TG_OP to action and extract serialized records
    IF TG_OP = 'INSERT' THEN
        v_action := 'CREATE'::public.audit_action;
        v_row_json := pg_catalog.to_jsonb(NEW);
        v_new_values := v_row_json;
        v_old_values := NULL;
    ELSIF TG_OP = 'DELETE' THEN
        v_action := 'DELETE'::public.audit_action;
        v_row_json := pg_catalog.to_jsonb(OLD);
        v_new_values := NULL;
        v_old_values := v_row_json;
    ELSIF TG_OP = 'UPDATE' THEN
        v_action := 'UPDATE'::public.audit_action;
        v_row_json := pg_catalog.to_jsonb(NEW);

        SELECT
            pg_catalog.jsonb_object_agg(old_entry.key, old_entry.value),
            pg_catalog.jsonb_object_agg(new_entry.key, new_entry.value)
        INTO v_old_values, v_new_values
        FROM pg_catalog.jsonb_each(pg_catalog.to_jsonb(OLD)) old_entry
        JOIN pg_catalog.jsonb_each(pg_catalog.to_jsonb(NEW)) new_entry
            ON old_entry.key = new_entry.key
        WHERE old_entry.value IS DISTINCT FROM new_entry.value;

        IF v_new_values IS NULL OR v_new_values = '{}'::jsonb THEN
            RETURN NEW;
        END IF;
    END IF;

    -- Resolve primary entity_id
    v_entity_id := coalesce(
        v_row_json->>'id',
        pg_catalog.concat_ws(':', v_row_json->>'organization_id', v_row_json->>'user_id', v_row_json->>'role_id'),
        'UNKNOWN'
    );

    -- Resolve organization_id (direct column, self-table, or JWT context)
    v_org_id := coalesce(
        (v_row_json->>'organization_id')::UUID,
        CASE WHEN TG_TABLE_NAME = 'organizations' THEN (v_row_json->>'id')::UUID ELSE NULL END,
        (auth.jwt()->'app_metadata'->>'organization_id')::UUID
    );

    -- 1. Session-local transaction parameter attribution (if explicitly set)
    BEGIN
        v_session_actor_id    := nullif(pg_catalog.current_setting('app.current_actor_id', true), '');
        v_session_actor_type  := nullif(pg_catalog.current_setting('app.current_actor_type', true), '');
        v_session_actor_name  := nullif(pg_catalog.current_setting('app.current_actor_name', true), '');
        v_session_actor_email := nullif(pg_catalog.current_setting('app.current_actor_email', true), '');
    EXCEPTION WHEN OTHERS THEN
        v_session_actor_id := NULL;
    END;

    IF v_session_actor_id IS NOT NULL THEN
        v_actor_id    := v_session_actor_id::UUID;
        v_actor_name  := v_session_actor_name;
        v_actor_email := v_session_actor_email;
        v_actor_type  := coalesce(v_session_actor_type, 'USER');
    END IF;

    -- 2. JWT claims fast path
    IF v_actor_id IS NULL THEN
        v_jwt := auth.jwt();
        IF v_jwt IS NOT NULL THEN
            v_actor_id := nullif(v_jwt->>'sub', '')::UUID;
            v_actor_email := v_jwt->>'email';
            v_actor_name := coalesce(
                v_jwt->'user_metadata'->>'full_name',
                v_jwt->'user_metadata'->>'name',
                v_jwt->'user_metadata'->>'display_name',
                pg_catalog.split_part(v_jwt->>'email', '@', 1)
            );
            v_actor_role_name := v_jwt->'app_metadata'->>'role_name';
            v_actor_department_name := v_jwt->'app_metadata'->>'department_name';

            IF (v_jwt->'app_metadata'->>'role' = 'SUPER_ADMIN') OR (v_jwt->'app_metadata'->>'role_name' = 'SUPER_ADMIN') THEN
                v_actor_type := 'SUPER_ADMIN';
            ELSIF (v_jwt->'app_metadata'->>'role' = 'ADMIN') OR (v_jwt->'app_metadata'->>'role_name' = 'ADMIN') THEN
                v_actor_type := 'ADMIN';
            END IF;
        END IF;
    END IF;

    -- 3. Relational lookup fallback via auth.uid() (WP3-REV-06: fixed roles join)
    IF v_actor_id IS NULL AND auth.uid() IS NOT NULL THEN
        v_actor_id := auth.uid();
        SELECT
            coalesce(p.full_name, pg_catalog.split_part(u.email, '@', 1)),
            coalesce(p.email, u.email),
            coalesce(r.name, CASE WHEN p.is_super_admin THEN 'Super Admin' WHEN p.is_organization_admin THEN 'Admin' ELSE 'Member' END),
            coalesce(d.name, 'General'),
            CASE
                WHEN p.is_super_admin THEN 'SUPER_ADMIN'
                WHEN p.is_organization_admin THEN 'ADMIN'
                ELSE 'USER'
            END
        INTO
            v_actor_name,
            v_actor_email,
            v_actor_role_name,
            v_actor_department_name,
            v_actor_type
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        LEFT JOIN public.organization_members om
            ON om.user_id = u.id
           AND om.organization_id = v_org_id
           AND om.is_active = true
        LEFT JOIN public.roles r ON r.id = om.role_id
        LEFT JOIN public.departments d ON d.id = coalesce(om.department_id, p.department_id)
        WHERE u.id = auth.uid()
        LIMIT 1;
    END IF;

    -- 4. System / automated default fallback for unclaimed non-user DML
    IF v_actor_id IS NULL THEN
        v_actor_name            := coalesce(v_actor_name, 'System / Automated');
        v_actor_role_name       := coalesce(v_actor_role_name, 'System / Automated');
        v_actor_department_name := coalesce(v_actor_department_name, 'System / Automated');
        v_actor_type            := 'SYSTEM';
    END IF;

    -- Resolve request network context safely
    BEGIN
        v_ip := pg_catalog.split_part(nullif(pg_catalog.current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1)::inet;
    EXCEPTION WHEN OTHERS THEN
        v_ip := NULL;
    END;

    BEGIN
        v_user_agent := pg_catalog.current_setting('request.headers', true)::json->>'user-agent';
    EXCEPTION WHEN OTHERS THEN
        v_user_agent := NULL;
    END;

    INSERT INTO public.audit_logs (
        organization_id,
        actor_id,
        actor_name,
        actor_email,
        actor_type,
        actor_role_name,
        actor_department_name,
        module_id,
        entity_type,
        entity_id,
        action,
        event_code,
        old_values,
        new_values,
        ip_address,
        user_agent,
        created_at
    ) VALUES (
        v_org_id,
        v_actor_id,
        v_actor_name,
        v_actor_email,
        v_actor_type,
        v_actor_role_name,
        v_actor_department_name,
        v_module_id,
        TG_TABLE_NAME::TEXT,
        v_entity_id,
        v_action,
        'DIRECT_DML_MUTATION',
        v_old_values,
        v_new_values,
        v_ip,
        v_user_agent,
        pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
    );

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

ALTER FUNCTION public.record_audit_log() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_audit_log() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. WP3-R2: UPDATE rpc_assign_organization_admin() FOR ROW-SCOPED CLAIM & ID CLEANUP
--    (Preserves 100% of WP2-REV-02 L1-L6 locking and post-lock revalidation)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_assign_organization_admin(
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
    v_audit_claim_id        BIGINT := NULL;
    v_actor_is_super        BOOLEAN := false;
    v_actor_is_owner        BOOLEAN := false;
    v_actor_role_id         UUID := NULL;
    v_actor_dept_id         UUID := NULL;
    v_actor_role_name       TEXT := NULL;
    v_actor_dept_name       TEXT := NULL;
    v_target_is_super       BOOLEAN := false;
    v_target_dept_id        UUID := NULL;
    v_target_is_owner       BOOLEAN := false;
    v_target_om_role_id     UUID := NULL;
    v_old_role_id           UUID := NULL;
    v_actor_dept_lineage    UUID[] := ARRAY[]::UUID[];
    v_target_dept_lineage   UUID[] := ARRAY[]::UUID[];
    v_postlock_actor_lin    UUID[] := ARRAY[]::UUID[];
    v_postlock_target_lin   UUID[] := ARRAY[]::UUID[];
    v_dept_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_role_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_actor_name            TEXT;
    v_actor_email           TEXT;
    v_actor_type            TEXT := 'ADMIN';
    v_cur_actor_prof_act    BOOLEAN;
    v_cur_actor_prof_sup    BOOLEAN;
    v_cur_role_id           UUID;
    v_cur_dept_id           UUID;
    v_cur_active            BOOLEAN;
    v_cur_is_owner          BOOLEAN;
    v_cur_target_org_id     UUID;
    v_cur_target_dept_id    UUID;
    v_cur_target_active     BOOLEAN;
    v_cur_target_is_owner   BOOLEAN;
    v_cur_target_role_id    UUID;
    v_cur_target_prof_act   BOOLEAN;
    v_cur_target_prof_sup   BOOLEAN;
    v_role_code             TEXT;
    v_allow_nonowner_target CONSTANT BOOLEAN := true;
BEGIN
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged RPC is prohibited'
            USING ERRCODE = '42501';
    END IF;

    IF p_organization_id IS NULL
       OR p_target_user_id IS NULL
       OR p_role_id IS NULL
       OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'Organization ID, target user ID, role ID, and actor ID are required'
            USING ERRCODE = '22023';
    END IF;

    SELECT p.is_super_admin, coalesce(p.full_name, p.email), p.email
    INTO v_actor_is_super, v_actor_name, v_actor_email
    FROM public.profiles p
    WHERE p.id = p_actor_id
      AND p.is_active = true;
    IF NOT FOUND OR v_actor_is_super THEN
        RAISE EXCEPTION 'Only an active organization owner may invoke rpc_assign_organization_admin'
            USING ERRCODE = '42501';
    END IF;

    IF p_actor_id = p_target_user_id THEN
        RAISE EXCEPTION 'Users cannot assign roles to themselves'
            USING ERRCODE = '42501';
    END IF;

    SELECT om.role_id, om.department_id, om.is_owner
    INTO v_actor_role_id, v_actor_dept_id, v_actor_is_owner
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id
      AND om.user_id = p_actor_id
      AND om.is_active = true;
    IF NOT FOUND OR NOT v_actor_is_owner THEN
        RAISE EXCEPTION 'Forbidden: organization owner membership required'
            USING ERRCODE = '42501';
    END IF;

    SELECT p.is_super_admin
    INTO v_target_is_super
    FROM public.profiles p
    WHERE p.id = p_target_user_id
      AND p.is_active = true;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target user profile not found or inactive'
            USING ERRCODE = 'P0002';
    END IF;
    IF v_target_is_super THEN
        RAISE EXCEPTION 'Platform SuperAdmin accounts cannot be promoted to ORG_ADMIN'
            USING ERRCODE = '42501';
    END IF;

    SELECT om.department_id, om.role_id, om.is_owner
    INTO v_target_dept_id, v_target_om_role_id, v_target_is_owner
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id
      AND om.user_id = p_target_user_id
      AND om.is_active = true;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target member not found or inactive in organization'
            USING ERRCODE = 'P0002';
    END IF;
    IF v_target_is_owner THEN
        RAISE EXCEPTION 'Organization owner cannot be promoted or modified via rpc_assign_organization_admin'
            USING ERRCODE = '42501';
    END IF;

    v_actor_dept_lineage  := private.get_valid_active_department_lineage(p_organization_id, v_actor_dept_id);
    v_target_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_target_dept_id);
    IF v_actor_dept_lineage IS NULL THEN
        RAISE EXCEPTION 'Owner department lineage inactive or invalid'
            USING ERRCODE = '42501';
    END IF;
    IF v_target_dept_lineage IS NULL THEN
        RAISE EXCEPTION 'Target department lineage inactive or invalid'
            USING ERRCODE = '23514';
    END IF;

    v_dept_ids_to_lock := ARRAY(
        SELECT DISTINCT d_id
        FROM pg_catalog.unnest(v_actor_dept_lineage || v_target_dept_lineage) d_id
        ORDER BY 1
    );
    v_role_ids_to_lock := ARRAY(
        SELECT DISTINCT r_id
        FROM pg_catalog.unnest(
            ARRAY[p_role_id]
            || CASE WHEN v_target_om_role_id IS NOT NULL THEN ARRAY[v_target_om_role_id] ELSE ARRAY[]::UUID[] END
            || CASE WHEN v_actor_role_id IS NOT NULL THEN ARRAY[v_actor_role_id] ELSE ARRAY[]::UUID[] END
        ) r_id
        ORDER BY 1
    );

    -- L1: Organization FOR SHARE
    PERFORM 1
    FROM public.organizations o
    WHERE o.id = p_organization_id
      AND o.status = 'Active'
      AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp())
    FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization inactive or expired'
            USING ERRCODE = '42501';
    END IF;

    -- L2: Departments FOR SHARE (ascending UUID)
    IF pg_catalog.cardinality(v_dept_ids_to_lock) > 0 THEN
        PERFORM 1
        FROM public.departments d
        WHERE d.organization_id = p_organization_id
          AND d.id = ANY(v_dept_ids_to_lock)
        ORDER BY d.id ASC
        FOR SHARE;
    END IF;

    -- L3: Roles FOR SHARE (ascending UUID)
    PERFORM 1
    FROM public.roles r
    WHERE r.id = ANY(v_role_ids_to_lock)
      AND (r.organization_id = p_organization_id OR (r.role_type = 'SYSTEM' AND r.organization_id IS NULL))
    ORDER BY r.id ASC
    FOR SHARE;

    -- L4: Lock owner (FOR SHARE) and target (FOR UPDATE) in ascending user_id order
    IF p_actor_id < p_target_user_id THEN
        PERFORM 1 FROM public.organization_members om
        WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
        PERFORM 1 FROM public.organization_members om
        WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.organization_members om
        WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id FOR UPDATE;
        PERFORM 1 FROM public.organization_members om
        WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
    END IF;

    -- L5b: Lock target user_roles FOR UPDATE
    PERFORM 1
    FROM public.user_roles ur
    WHERE ur.organization_id = p_organization_id
      AND ur.user_id = p_target_user_id
    FOR UPDATE;

    -- L6 (WP2-REV-02): Lock actor & target profiles FOR SHARE in ascending id order
    PERFORM 1
    FROM public.profiles p
    WHERE p.id IN (p_actor_id, p_target_user_id)
    ORDER BY p.id ASC
    FOR SHARE;

    -- Post-lock revalidation
    SELECT p.is_active, p.is_super_admin
    INTO v_cur_actor_prof_act, v_cur_actor_prof_sup
    FROM public.profiles p
    WHERE p.id = p_actor_id;

    IF NOT FOUND OR NOT v_cur_actor_prof_act THEN
        RAISE EXCEPTION 'Concurrent actor profile deactivation detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;
    IF v_cur_actor_prof_sup THEN
        RAISE EXCEPTION 'Only an active non-SuperAdmin organization owner may invoke rpc_assign_organization_admin'
            USING ERRCODE = '42501';
    END IF;

    SELECT om.role_id, om.department_id, om.is_active, om.is_owner
    INTO v_cur_role_id, v_cur_dept_id, v_cur_active, v_cur_is_owner
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id
      AND om.user_id = p_actor_id;

    IF NOT FOUND OR NOT v_cur_active OR NOT v_cur_is_owner
       OR v_cur_role_id IS DISTINCT FROM v_actor_role_id
       OR v_cur_dept_id IS DISTINCT FROM v_actor_dept_id THEN
        RAISE EXCEPTION 'Concurrent owner context drift detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;

    v_postlock_actor_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_dept_id);
    IF v_postlock_actor_lin IS NULL OR v_postlock_actor_lin IS DISTINCT FROM v_actor_dept_lineage THEN
        RAISE EXCEPTION 'Concurrent owner lineage drift detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;

    SELECT om.organization_id, om.department_id, om.is_active, om.is_owner, om.role_id
    INTO v_cur_target_org_id, v_cur_target_dept_id, v_cur_target_active, v_cur_target_is_owner, v_cur_target_role_id
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id
      AND om.user_id = p_target_user_id;

    IF NOT FOUND OR NOT v_cur_target_active
       OR v_cur_target_org_id IS DISTINCT FROM p_organization_id
       OR v_cur_target_dept_id IS DISTINCT FROM v_target_dept_id
       OR v_cur_target_is_owner IS DISTINCT FROM v_target_is_owner THEN
        RAISE EXCEPTION 'Concurrent target membership drift detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;

    IF v_cur_target_is_owner THEN
        RAISE EXCEPTION 'Organization owner cannot be promoted or modified via rpc_assign_organization_admin'
            USING ERRCODE = '42501';
    END IF;

    IF NOT v_cur_target_is_owner AND NOT v_allow_nonowner_target THEN
        RAISE EXCEPTION 'Non-owner promotion to ORG_ADMIN is not permitted'
            USING ERRCODE = '42501';
    END IF;

    SELECT p.is_active, p.is_super_admin
    INTO v_cur_target_prof_act, v_cur_target_prof_sup
    FROM public.profiles p
    WHERE p.id = p_target_user_id;

    IF NOT FOUND OR NOT v_cur_target_prof_act THEN
        RAISE EXCEPTION 'Concurrent target profile deactivation detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;
    IF v_cur_target_prof_sup THEN
        RAISE EXCEPTION 'Platform SuperAdmin accounts cannot be promoted to ORG_ADMIN'
            USING ERRCODE = '42501';
    END IF;

    v_postlock_target_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_target_dept_id);
    IF v_postlock_target_lin IS NULL OR v_postlock_target_lin IS DISTINCT FROM v_target_dept_lineage THEN
        RAISE EXCEPTION 'Concurrent target lineage drift detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;

    SELECT public.normalize_organization_role_code(r.code)
    INTO v_role_code
    FROM public.roles r
    WHERE r.id = p_role_id
      AND r.organization_id = p_organization_id
      AND r.role_type = 'CUSTOM'
      AND r.is_active = true;
    IF NOT FOUND OR v_role_code NOT IN ('ORGADMIN', 'ORGANIZATIONADMIN') THEN
        RAISE EXCEPTION 'rpc_assign_organization_admin strictly assigns active tenant-owned ORG_ADMIN roles'
            USING ERRCODE = '23514';
    END IF;

    SELECT ur.role_id
    INTO v_old_role_id
    FROM public.user_roles ur
    WHERE ur.organization_id = p_organization_id
      AND ur.user_id = p_target_user_id
    LIMIT 1;

    IF v_old_role_id = p_role_id AND v_cur_target_role_id = p_role_id THEN
        RETURN pg_catalog.jsonb_build_object(
            'success', true,
            'changed', false,
            'userId', p_target_user_id,
            'roleId', p_role_id
        );
    END IF;

    IF v_cur_target_role_id = p_role_id AND v_old_role_id IS DISTINCT FROM p_role_id THEN
        RAISE EXCEPTION 'Ambiguous membership state: organization_members and user_roles are out of sync'
            USING ERRCODE = '23514';
    END IF;

    SELECT r.name INTO v_actor_role_name FROM public.roles r WHERE r.id = v_cur_role_id;
    SELECT d.name INTO v_actor_dept_name FROM public.departments d WHERE d.id = v_cur_dept_id;

    -- WP3-R2: Row-scoped, one-time-consumed audit claim + promotion claim
    INSERT INTO private.rpc_audit_claims (
        txid, table_name, rpc_name, organization_id, target_user_id, expected_op, consumed
    ) VALUES (
        v_txid, 'user_roles', 'rpc_assign_organization_admin', p_organization_id, p_target_user_id, 'UPSERT', false
    ) RETURNING id INTO v_audit_claim_id;

    INSERT INTO private.rpc_role_promotion_claims (
        txid, organization_id, actor_user_id, target_user_id, target_role_id, rpc_name
    ) VALUES (
        v_txid, p_organization_id, p_actor_id, p_target_user_id, p_role_id, 'rpc_assign_organization_admin'
    );

    -- WRITE 1: organization_members FIRST
    UPDATE public.organization_members
    SET role_id = p_role_id,
        auth_version = auth_version + 1,
        updated_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id
      AND user_id = p_target_user_id
      AND is_owner = false;

    -- WRITE 2: user_roles SECOND (consumes audit claim & ur_consumed exactly once)
    UPDATE public.user_roles
    SET role_id = p_role_id,
        assigned_by = p_actor_id,
        assigned_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id
      AND user_id = p_target_user_id;

    IF NOT FOUND THEN
        INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
        VALUES (p_organization_id, p_target_user_id, p_role_id, p_actor_id);
    END IF;

    -- Clean up strictly this RPC's own claims (nested-RPC safe)
    DELETE FROM private.rpc_role_promotion_claims
    WHERE txid = v_txid
      AND organization_id = p_organization_id
      AND target_user_id = p_target_user_id
      AND target_role_id = p_role_id;

    DELETE FROM private.rpc_audit_claims
    WHERE id = v_audit_claim_id;

    -- Final cross-table consistency verification
    IF NOT EXISTS (
        SELECT 1
        FROM public.organization_members om
        JOIN public.user_roles ur
            ON ur.organization_id = om.organization_id
           AND ur.user_id = om.user_id
        WHERE om.organization_id = p_organization_id
          AND om.user_id = p_target_user_id
          AND om.role_id = p_role_id
          AND om.is_owner = false
          AND om.is_active = true
          AND ur.role_id = p_role_id
    ) THEN
        RAISE EXCEPTION 'Cross-table organization admin promotion consistency check failed'
            USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
    VALUES (p_organization_id, 'ORGANIZATION_ADMIN_ASSIGNED', 'USER', p_target_user_id);

    INSERT INTO public.audit_logs (
        organization_id, actor_id, actor_name, actor_email, actor_type,
        actor_role_name, actor_department_name,
        module_id, entity_type, entity_id, action, event_code, support_session_id,
        old_values, new_values, ip_address, created_at
    ) VALUES (
        p_organization_id, p_actor_id, v_actor_name, v_actor_email, v_actor_type,
        v_actor_role_name, v_actor_dept_name,
        'UserRole', 'user_roles', p_target_user_id::TEXT,
        'UPDATE'::public.audit_action, 'ORGANIZATION_ADMIN_ASSIGNED', NULL,
        pg_catalog.jsonb_build_object('role_id', v_old_role_id, 'is_owner', false),
        pg_catalog.jsonb_build_object('role_id', p_role_id, 'is_owner', false, 'outcome', 'PROMOTED'),
        p_client_ip, pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
    );

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'changed', true,
        'userId', p_target_user_id,
        'roleId', p_role_id
    );
END;
$$;

ALTER FUNCTION public.rpc_assign_organization_admin(UUID, UUID, UUID, UUID, INET) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_assign_organization_admin(UUID, UUID, UUID, UUID, INET) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_assign_organization_admin(UUID, UUID, UUID, UUID, INET) TO service_role;

-- ------------------------------------------------------------------------------
-- 4. WP3-R2: UPDATE rpc_assign_user_role() FOR ROW-SCOPED CLAIM & ID CLEANUP
-- ------------------------------------------------------------------------------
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
    v_audit_claim_id        BIGINT := NULL;
    v_actor_is_super        BOOLEAN := false;
    v_actor_is_owner        BOOLEAN := false;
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
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged RPC is prohibited' USING ERRCODE = '42501';
    END IF;

    SELECT p.is_super_admin, coalesce(p.full_name, p.email), p.email,
           CASE WHEN p.is_super_admin THEN 'SUPER_ADMIN'
                WHEN p.is_organization_admin THEN 'ADMIN' ELSE 'USER' END
    INTO v_actor_is_super, v_actor_name, v_actor_email, v_actor_type
    FROM public.profiles p WHERE p.id = p_actor_id AND p.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Actor not found or inactive' USING ERRCODE = '42501'; END IF;

    IF v_actor_is_super THEN
        RAISE EXCEPTION 'Operational SuperAdmin support-session write authorization is disabled (READ-02)'
            USING ERRCODE = '42501';
    END IF;

    IF p_actor_id = p_target_user_id THEN
        RAISE EXCEPTION 'Users cannot assign roles to themselves' USING ERRCODE = '42501';
    END IF;

    SELECT om.role_id, om.department_id, om.is_owner
    INTO v_actor_role_id, v_actor_dept_id, v_actor_is_owner
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id AND om.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Actor is not an active member of organization' USING ERRCODE = '42501'; END IF;

    v_actor_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_actor_dept_id);
    IF v_actor_dept_lineage IS NULL THEN
        RAISE EXCEPTION 'Actor department or ancestor department is inactive or invalid' USING ERRCODE = '42501';
    END IF;

    SELECT om.department_id, om.role_id INTO v_target_dept_id, v_old_role_id
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id AND om.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Target member not found or inactive in organization' USING ERRCODE = 'P0002'; END IF;

    v_target_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_target_dept_id);
    IF v_target_dept_lineage IS NULL THEN
        RAISE EXCEPTION 'Target member department or ancestor department is inactive or invalid' USING ERRCODE = '23514';
    END IF;

    v_dept_ids_to_lock := ARRAY(
        SELECT DISTINCT d_id FROM pg_catalog.unnest(v_actor_dept_lineage || v_target_dept_lineage) d_id ORDER BY 1
    );
    v_role_ids_to_lock := ARRAY(
        SELECT DISTINCT r_id FROM pg_catalog.unnest(
            ARRAY[p_role_id]
            || CASE WHEN v_old_role_id IS NOT NULL THEN ARRAY[v_old_role_id] ELSE ARRAY[]::UUID[] END
            || CASE WHEN v_actor_role_id IS NOT NULL THEN ARRAY[v_actor_role_id] ELSE ARRAY[]::UUID[] END
        ) r_id ORDER BY 1
    );

    PERFORM 1 FROM public.organizations o
    WHERE o.id = p_organization_id AND o.status = 'Active'
      AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp()) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Organization inactive or expired' USING ERRCODE = '42501'; END IF;

    IF pg_catalog.cardinality(v_dept_ids_to_lock) > 0 THEN
        PERFORM 1 FROM public.departments d
        WHERE d.organization_id = p_organization_id AND d.id = ANY(v_dept_ids_to_lock)
        ORDER BY d.id ASC FOR SHARE;
    END IF;

    PERFORM 1 FROM public.roles r
    WHERE r.id = ANY(v_role_ids_to_lock)
      AND (r.organization_id = p_organization_id OR (r.role_type = 'SYSTEM' AND r.organization_id IS NULL))
    ORDER BY r.id ASC FOR SHARE;

    IF p_actor_id < p_target_user_id THEN
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id FOR UPDATE;
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
    END IF;

    PERFORM 1 FROM public.user_roles ur
    WHERE ur.organization_id = p_organization_id AND ur.user_id = p_target_user_id
    FOR UPDATE;

    SELECT om.role_id, om.department_id, om.is_active, om.is_owner
    INTO v_cur_role_id, v_cur_dept_id, v_cur_active, v_cur_is_owner
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id;

    IF NOT FOUND OR NOT v_cur_active
       OR v_cur_role_id IS DISTINCT FROM v_actor_role_id
       OR v_cur_dept_id IS DISTINCT FROM v_actor_dept_id
       OR v_cur_is_owner IS DISTINCT FROM v_actor_is_owner THEN
        RAISE EXCEPTION 'Concurrent actor context change; retry transaction' USING ERRCODE = '40001';
    END IF;

    v_postlock_actor_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_dept_id);
    IF v_postlock_actor_lin IS NULL OR v_postlock_actor_lin IS DISTINCT FROM v_actor_dept_lineage THEN
        RAISE EXCEPTION 'Concurrent actor department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
    END IF;

    SELECT om.organization_id, om.department_id, om.is_active, om.is_owner
    INTO v_cur_target_org_id, v_cur_target_dept_id, v_cur_target_active, v_cur_target_is_owner
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id;

    IF NOT FOUND OR NOT v_cur_target_active
       OR v_cur_target_org_id IS DISTINCT FROM p_organization_id
       OR v_cur_target_dept_id IS DISTINCT FROM v_target_dept_id THEN
        RAISE EXCEPTION 'Concurrent target membership drift detected; retry transaction' USING ERRCODE = '40001';
    END IF;

    IF v_cur_target_is_owner THEN
        RAISE EXCEPTION 'Organization owner role cannot be modified through rpc_assign_user_role (READ-03)'
            USING ERRCODE = '42501';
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

    -- WP3-R2: Row-scoped, one-time-consumed audit claim
    INSERT INTO private.rpc_audit_claims (
        txid, table_name, rpc_name, organization_id, target_user_id, expected_op, consumed
    ) VALUES (
        v_txid, 'user_roles', 'rpc_assign_user_role', p_organization_id, p_target_user_id, 'UPSERT', false
    ) RETURNING id INTO v_audit_claim_id;

    -- WRITE 1 (organization_members FIRST)
    UPDATE public.organization_members
    SET role_id = p_role_id, auth_version = auth_version + 1, updated_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id AND user_id = p_target_user_id;

    -- WRITE 2 (user_roles SECOND — consumes claim exactly once)
    INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
    VALUES (p_organization_id, p_target_user_id, p_role_id, p_actor_id)
    ON CONFLICT (organization_id, user_id) DO UPDATE
        SET role_id = EXCLUDED.role_id,
            assigned_by = EXCLUDED.assigned_by,
            assigned_at = pg_catalog.clock_timestamp();

    -- Clean up strictly this RPC's own claim (nested-RPC safe)
    DELETE FROM private.rpc_audit_claims WHERE id = v_audit_claim_id;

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

-- ------------------------------------------------------------------------------
-- 5. WP3-R4: NON-RECURSIVE ITERATIVE METADATA VALIDATOR & AUDIT RPC HARDENING
--    Limits (aligned with AuditLogsService TypeScript validation):
--      - Root must be JSON object (when non-NULL)
--      - Max serialized UTF-8 byte length: 65,536 bytes (64 KB)
--      - Max nesting depth: 8 levels
--      - Max object keys per object: 100
--      - Max array elements per array: 200
--      - Max scalar string length: 4,096 characters
--      - Max total visited nodes per payload: 2,000 (anti-CPU-exhaustion)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.validate_audit_metadata(
    p_payload    JSONB,
    p_field_name TEXT DEFAULT 'metadata'
)
RETURNS VOID
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    c_max_bytes      CONSTANT INT := 65536;
    c_max_depth      CONSTANT INT := 8;
    c_max_obj_keys   CONSTANT INT := 100;
    c_max_arr_len    CONSTANT INT := 200;
    c_max_str_len    CONSTANT INT := 4096;
    c_max_nodes      CONSTANT INT := 2000;
    v_stack_val      JSONB[];
    v_stack_depth    INT[];
    v_top            INT := 1;
    v_visited        INT := 0;
    v_cur            JSONB;
    v_depth          INT;
    v_type           TEXT;
    v_count          INT;
    v_child          RECORD;
    v_elem           JSONB;
BEGIN
    IF p_payload IS NULL THEN
        RETURN;
    END IF;

    IF pg_catalog.jsonb_typeof(p_payload) <> 'object' THEN
        RAISE EXCEPTION 'Audit % must be a JSON object', p_field_name
            USING ERRCODE = '22023';
    END IF;

    IF pg_catalog.octet_length(p_payload::TEXT) > c_max_bytes THEN
        RAISE EXCEPTION 'Audit % exceeds maximum serialized size of % bytes', p_field_name, c_max_bytes
            USING ERRCODE = '22023';
    END IF;

    v_stack_val := ARRAY[p_payload];
    v_stack_depth := ARRAY[1];

    WHILE v_top >= 1 LOOP
        v_cur := v_stack_val[v_top];
        v_depth := v_stack_depth[v_top];
        v_top := v_top - 1;

        v_visited := v_visited + 1;
        IF v_visited > c_max_nodes THEN
            RAISE EXCEPTION 'Audit % exceeds maximum node count of %', p_field_name, c_max_nodes
                USING ERRCODE = '22023';
        END IF;

        IF v_depth > c_max_depth THEN
            RAISE EXCEPTION 'Audit % exceeds maximum nesting depth of %', p_field_name, c_max_depth
                USING ERRCODE = '22023';
        END IF;

        v_type := pg_catalog.jsonb_typeof(v_cur);

        IF v_type = 'object' THEN
            v_count := 0;
            FOR v_child IN SELECT key, value FROM pg_catalog.jsonb_each(v_cur) LOOP
                v_count := v_count + 1;
                IF v_count > c_max_obj_keys THEN
                    RAISE EXCEPTION 'Audit % object exceeds maximum key count of %', p_field_name, c_max_obj_keys
                        USING ERRCODE = '22023';
                END IF;
                IF pg_catalog.char_length(v_child.key) > 128 THEN
                    RAISE EXCEPTION 'Audit % object key exceeds maximum length of 128 characters', p_field_name
                        USING ERRCODE = '22023';
                END IF;
                v_top := v_top + 1;
                v_stack_val[v_top] := v_child.value;
                v_stack_depth[v_top] := v_depth + 1;
            END LOOP;
        ELSIF v_type = 'array' THEN
            IF pg_catalog.jsonb_array_length(v_cur) > c_max_arr_len THEN
                RAISE EXCEPTION 'Audit % array exceeds maximum length of %', p_field_name, c_max_arr_len
                    USING ERRCODE = '22023';
            END IF;
            FOR v_elem IN SELECT value FROM pg_catalog.jsonb_array_elements(v_cur) LOOP
                v_top := v_top + 1;
                v_stack_val[v_top] := v_elem;
                v_stack_depth[v_top] := v_depth + 1;
            END LOOP;
        ELSIF v_type = 'string' THEN
            IF pg_catalog.char_length(v_cur #>> '{}') > c_max_str_len THEN
                RAISE EXCEPTION 'Audit % string value exceeds maximum length of % characters', p_field_name, c_max_str_len
                    USING ERRCODE = '22023';
            END IF;
        END IF;
    END LOOP;
END;
$$;

ALTER FUNCTION private.validate_audit_metadata(JSONB, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.validate_audit_metadata(JSONB, TEXT) FROM PUBLIC, anon, authenticated, service_role;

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
    -- 1. Defense-in-depth invocation guard (blocks direct PostgREST anon/authenticated calls)
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged audit RPC is prohibited'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Reject sentinel nil UUID (V7-CHAL-06: platform-level events MUST pass NULL)
    IF p_organization_id = '00000000-0000-0000-0000-000000000000'::UUID THEN
        RAISE EXCEPTION 'Sentinel nil UUID is prohibited for organization_id; pass NULL for platform-level events'
            USING ERRCODE = '22023';
    END IF;

    -- 3. Validate required parameters and active audit_event_catalog entry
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

    -- 4. WP3-R4: Restrict NULL organization_id strictly to PLATFORM_SECURITY_EVENT
    IF p_organization_id IS NULL AND p_event_code <> 'PLATFORM_SECURITY_EVENT' THEN
        RAISE EXCEPTION 'organization_id is required for non-platform audit event_code: %', p_event_code
            USING ERRCODE = '23502';
    END IF;

    -- 5. Verify non-NULL organization_id exists
    IF p_organization_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id
    ) THEN
        RAISE EXCEPTION 'Unknown organization_id for audit event: %', p_organization_id USING ERRCODE = '23503';
    END IF;

    -- 6. Redact sensitive statutory ciphertext/plaintext and require non-NULL org for statutory registrations
    IF p_entity_type = 'organization_statutory_registrations' THEN
        v_old_clean := CASE WHEN v_old_clean IS NOT NULL THEN v_old_clean - 'encrypted_value' ELSE NULL END;
        v_new_clean := CASE WHEN v_new_clean IS NOT NULL THEN v_new_clean - 'encrypted_value' ELSE NULL END;
        IF p_organization_id IS NULL THEN
            RAISE EXCEPTION 'Statutory registration audit event requires organization_id' USING ERRCODE = '23502';
        END IF;
    END IF;

    -- 7. WP3-R4: Enforce iterative metadata size, depth, key/array, and string limits
    PERFORM private.validate_audit_metadata(v_old_clean, 'old_values');
    PERFORM private.validate_audit_metadata(v_new_clean, 'new_values');

    -- 8. Resolve actor strictly from authoritative public.profiles
    IF p_actor_id IS NOT NULL THEN
        SELECT
            p.is_super_admin,
            coalesce(p.full_name, pg_catalog.split_part(p.email, '@', 1)),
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

        v_support_sid := NULL;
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

-- ------------------------------------------------------------------------------
-- 6. WP3-R3 & WP3-REV-07: REVOKE DIRECT service_role WRITES ON public.audit_logs
--    & HARDEN enforce_audit_log_immutability() search_path
-- ------------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.audit_logs TO authenticated, service_role;

ALTER FUNCTION public.enforce_audit_log_immutability() OWNER TO postgres;
ALTER FUNCTION public.enforce_audit_log_immutability() SET search_path = pg_catalog;
REVOKE ALL ON FUNCTION public.enforce_audit_log_immutability() FROM PUBLIC, anon, authenticated;

COMMIT;
