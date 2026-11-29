-- ==============================================================================
-- JK-PAYROLL / PAYPULSE: WP-3 — WP2-REV-03 CLAIM-AWARE AUDIT TRIGGER
-- Migration: 20261128000003_wp3_claim_aware_audit_trigger.sql
--
-- Scope (Authorized WP-3 & WP2-REV-03 Only — Forward-Only):
--   Updates public.record_audit_log() so that trigger-generated audit logging
--   suppresses duplicate generic SYSTEM rows ONLY when the current transaction
--   holds a verified, transaction-bound, table-scoped claim in
--   private.rpc_audit_claims created by an allowlisted canonical-audit RPC
--   ('rpc_assign_organization_admin', 'rpc_assign_user_role').
--
-- Security Invariants Preserved:
--   1. private.rpc_audit_claims remains REVOKE ALL FROM PUBLIC, anon,
--      authenticated, service_role (only postgres-owned SECURITY DEFINER RPCs
--      can insert/delete claims; unforgeable by clients or direct DML).
--   2. Suppression requires ALL THREE predicates:
--        - c.txid = pg_catalog.pg_current_xact_id() (strictly current xact)
--        - c.table_name = TG_TABLE_NAME::TEXT (exact claimed table only)
--        - c.rpc_name IN ('rpc_assign_organization_admin', 'rpc_assign_user_role')
--   3. All unclaimed DML on user_roles, roles, departments, organizations, and
--      profiles continues generating legitimate immutable trigger audit rows
--      with event_code = 'DIRECT_DML_MUTATION'.
--   4. Function hardened to OWNER TO postgres, SECURITY DEFINER,
--      SET search_path = pg_catalog, REVOKE ALL FROM PUBLIC, anon, authenticated.
--   5. Audit immutability triggers, RLS policies, support_access_sessions
--      lockdown, and existing service_role grants remain strictly preserved.
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.record_audit_log()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_txid                  xid8 := pg_catalog.pg_current_xact_id();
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
    -- 0. WP2-REV-03: TRANSACTION-BOUND CANONICAL RPC AUDIT CLAIM SUPPRESSION
    --    Suppresses duplicate generic trigger row ONLY when the exact current
    --    transaction & table are claimed by an allowlisted SECURITY DEFINER RPC
    --    that writes its own canonical audit_logs event atomically.
    -- --------------------------------------------------------------------------
    IF EXISTS (
        SELECT 1
        FROM private.rpc_audit_claims c
        WHERE c.txid = v_txid
          AND c.table_name = TG_TABLE_NAME::TEXT
          AND c.rpc_name IN ('rpc_assign_organization_admin', 'rpc_assign_user_role')
    ) THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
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

        -- If no columns actually changed, bypass logging to conserve IOPS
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

    -- 3. Relational lookup fallback via auth.uid()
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
        LEFT JOIN public.roles r ON p.id = r.id
        LEFT JOIN public.departments d ON d.id = p.department_id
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

COMMIT;
