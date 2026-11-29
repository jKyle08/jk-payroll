-- ==============================================================================
-- JK-PAYROLL / PAYPULSE: WP-3 PRODUCTION-GATING QUALIFICATIONS REMEDIATION
-- Migration: 20261129000003_wp3_production_gating_qualifications_remediation.sql
--
-- Scope (Authorized WP3-ACC-01 through WP3-ACC-04 Only — Forward-Only):
--   1. WP3-ACC-01: Enforce SQL-level legal_entity_id -> p_organization_id
--      ownership validation (with FOR SHARE / FOR UPDATE row locks) inside
--      public.rpc_execute_audited_organization_mutation() for both
--      UPSERT_STATUTORY_REG and UPDATE_STATUTORY_REG.
--   2. WP3-ACC-02: Integrate canonical rpc_record_application_audit_event()
--      atomically inside public.provision_organization_from_onboarding_invitation()
--      with a row-scoped, one-time-consumed private.rpc_audit_claims entry so
--      onboarding produces exactly ONE canonical organization audit record and
--      ZERO duplicate generic SYSTEM trigger rows, rolling back atomically on
--      audit failure.
--   3. WP3-ACC-03: Reconcile UPDATE_ORG_SETTINGS in
--      public.rpc_execute_audited_organization_mutation() to support all six
--      profile columns (legal_name, tax_id, domain, logo_url,
--      default_pay_frequency, supported_work_modes) with strict omitted vs.
--      explicit-null semantics.
--   4. WP3-ACC-04:
--      (a) Enforce canonical numeric parity in private.validate_audit_metadata()
--          rejecting scientific-notation numbers (e.g. 1e21, 1e-7) and values
--          exceeding JS safe integer bounds (|n| > 9007199254740991) with 22023.
--      (b) Extend row-scoped, one-time-consumed private.rpc_audit_claims
--          matching in public.record_audit_log() to public.organizations for
--          allowlisted RPCs ('rpc_execute_audited_organization_mutation',
--          'provision_organization_from_onboarding_invitation') so audited org
--          mutations emit strictly ONE canonical audit row and ZERO duplicate
--          SYSTEM trigger rows while unclaimed DML on organizations remains
--          fully audited (DIRECT_DML_MUTATION).
--
-- Security Invariants Preserved (Untouched):
--   - WP3-R2 user_roles claim scoping & one-time consumption
--   - WP3-R3 public.audit_logs strictly SELECT-only for authenticated/service_role
--     and immutability triggers (BEFORE UPDATE/DELETE/TRUNCATE -> 55000)
--   - WP2 rpc_assign_organization_admin() and rpc_assign_user_role()
--   - PO-DEC-05, PO-DEC-05b, PO-DEC-06, PO-DEC-07, PO-DEC-08 Option A
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. WP3-ACC-04b: ALLOW 'DELETE' EXPECTED_OP ON private.rpc_audit_claims
-- ------------------------------------------------------------------------------
ALTER TABLE private.rpc_audit_claims
    DROP CONSTRAINT IF EXISTS chk_rpc_audit_claims_expected_op;

ALTER TABLE private.rpc_audit_claims
    ADD CONSTRAINT chk_rpc_audit_claims_expected_op
    CHECK (expected_op IN ('INSERT', 'UPDATE', 'DELETE', 'UPSERT'));

REVOKE ALL ON TABLE private.rpc_audit_claims FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE private.rpc_audit_claims_id_seq FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. WP3-ACC-04b: EXTEND public.record_audit_log() FOR ROW-SCOPED ONE-TIME
--    ORGANIZATIONS CLAIM CONSUMPTION (PRESERVING USER_ROLES & UNCLAIMED DML)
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
    -- 0a. WP3-R2: Row-scoped, one-time-consumed claim check for user_roles
    IF TG_OP IN ('INSERT', 'UPDATE') AND TG_TABLE_NAME = 'user_roles' THEN
        v_claim_row := pg_catalog.to_jsonb(NEW);
        v_claim_org_id := (v_claim_row->>'organization_id')::UUID;
        v_claim_target_user_id := (v_claim_row->>'user_id')::UUID;

        IF v_claim_org_id IS NOT NULL AND v_claim_target_user_id IS NOT NULL THEN
            WITH matched_claim AS (
                SELECT c.id
                FROM private.rpc_audit_claims c
                WHERE c.txid = v_txid
                  AND c.table_name = 'user_roles'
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

    -- 0b. WP3-ACC-04b / WP3-ACC-02: Row-scoped, one-time-consumed claim check for organizations
    IF TG_OP IN ('INSERT', 'UPDATE', 'DELETE') AND TG_TABLE_NAME = 'organizations' THEN
        v_claim_row := CASE WHEN TG_OP = 'DELETE' THEN pg_catalog.to_jsonb(OLD) ELSE pg_catalog.to_jsonb(NEW) END;
        v_claim_org_id := (v_claim_row->>'id')::UUID;

        IF v_claim_org_id IS NOT NULL THEN
            WITH matched_org_claim AS (
                SELECT c.id
                FROM private.rpc_audit_claims c
                WHERE c.txid = v_txid
                  AND c.table_name = 'organizations'
                  AND c.rpc_name IN (
                      'rpc_execute_audited_organization_mutation',
                      'provision_organization_from_onboarding_invitation'
                  )
                  AND c.consumed = false
                  AND c.organization_id = v_claim_org_id
                  AND c.expected_op = TG_OP
                ORDER BY c.id ASC
                LIMIT 1
                FOR UPDATE
            )
            UPDATE private.rpc_audit_claims c
            SET consumed = true
            FROM matched_org_claim m
            WHERE c.id = m.id;

            IF FOUND THEN
                IF TG_OP = 'DELETE' THEN
                    RETURN OLD;
                END IF;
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

    v_entity_id := coalesce(
        v_row_json->>'id',
        pg_catalog.concat_ws(':', v_row_json->>'organization_id', v_row_json->>'user_id', v_row_json->>'role_id'),
        'UNKNOWN'
    );

    v_org_id := coalesce(
        (v_row_json->>'organization_id')::UUID,
        CASE WHEN TG_TABLE_NAME = 'organizations' THEN (v_row_json->>'id')::UUID ELSE NULL END,
        (auth.jwt()->'app_metadata'->>'organization_id')::UUID
    );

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

    IF v_actor_id IS NULL THEN
        v_actor_name            := coalesce(v_actor_name, 'System / Automated');
        v_actor_role_name       := coalesce(v_actor_role_name, 'System / Automated');
        v_actor_department_name := coalesce(v_actor_department_name, 'System / Automated');
        v_actor_type            := 'SYSTEM';
    END IF;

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
        organization_id, actor_id, actor_name, actor_email, actor_type,
        actor_role_name, actor_department_name, module_id, entity_type, entity_id,
        action, event_code, old_values, new_values, ip_address, user_agent, created_at
    ) VALUES (
        v_org_id, v_actor_id, v_actor_name, v_actor_email, v_actor_type,
        v_actor_role_name, v_actor_department_name, v_module_id, TG_TABLE_NAME::TEXT, v_entity_id,
        v_action, 'DIRECT_DML_MUTATION', v_old_values, v_new_values, v_ip, v_user_agent,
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
-- 3. WP3-ACC-04a: CANONICAL NUMERIC PARITY IN private.validate_audit_metadata()
--    Rejects scientific-notation numbers (e.g. 1e21, 1e-7) and numbers outside
--    JavaScript safe integer magnitude (|n| > 9007199254740991) deterministically
--    with SQLSTATE 22023, matching TypeScript sanitizeAuditMetadata().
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
    c_max_safe_int   CONSTANT NUMERIC := 9007199254740991;
    v_stack_val      JSONB[];
    v_stack_depth    INT[];
    v_top            INT := 1;
    v_visited        INT := 0;
    v_cur            JSONB;
    v_depth          INT;
    v_type           TEXT;
    v_num_text       TEXT;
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
        ELSIF v_type = 'number' THEN
            v_num_text := v_cur::TEXT;
            IF v_num_text ~ '[eE]'
               OR pg_catalog.abs((v_cur #>> '{}')::NUMERIC) > c_max_safe_int
               OR ((v_cur #>> '{}')::NUMERIC <> 0 AND pg_catalog.abs((v_cur #>> '{}')::NUMERIC) < 0.000001) THEN
                RAISE EXCEPTION 'Audit % numeric value is outside supported canonical decimal range', p_field_name
                    USING ERRCODE = '22023';
            END IF;
        END IF;
    END LOOP;
END;
$$;

ALTER FUNCTION private.validate_audit_metadata(JSONB, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.validate_audit_metadata(JSONB, TEXT) FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. WP3-ACC-01, WP3-ACC-03, WP3-ACC-04b: HARDENED ATOMIC ORGANIZATION RPC
--    - WP3-ACC-01: SQL-level legal_entity_id -> p_organization_id ownership
--      validation with row locks in UPSERT_STATUTORY_REG & UPDATE_STATUTORY_REG
--    - WP3-ACC-03: All 6 profile fields in UPDATE_ORG_SETTINGS with omitted vs
--      explicit-null preservation
--    - WP3-ACC-04b: Row-scoped one-time claim on public.organizations to
--      suppress duplicate generic SYSTEM trigger rows
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_execute_audited_organization_mutation(
    p_operation       TEXT,
    p_organization_id UUID,
    p_actor_id        UUID,
    p_payload         JSONB,
    p_audit_module    TEXT,
    p_entity_type     TEXT,
    p_entity_id       TEXT,
    p_audit_action    public.audit_action,
    p_event_code      VARCHAR(64),
    p_old_values      JSONB DEFAULT NULL,
    p_new_values      JSONB DEFAULT NULL,
    p_client_ip       INET DEFAULT NULL,
    p_user_agent      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_txid            xid8 := pg_catalog.pg_current_xact_id();
    v_audit_claim_id  BIGINT := NULL;
    v_audit_id        UUID;
    v_audit_org_id    UUID := p_organization_id;
    v_entity_uuid     UUID;
    v_legal_entity_id UUID;
    v_expected_org_op TEXT := NULL;
BEGIN
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged organization mutation RPC is prohibited'
            USING ERRCODE = '42501';
    END IF;

    IF p_operation IS NULL OR pg_catalog.btrim(p_operation) = '' THEN
        RAISE EXCEPTION 'Organization mutation operation is required'
            USING ERRCODE = '22023';
    END IF;

    IF p_organization_id IS NULL THEN
        RAISE EXCEPTION 'Organization ID is required'
            USING ERRCODE = '22023';
    END IF;

    -- Determine if this operation mutates public.organizations (for WP3-ACC-04b one-time claim)
    IF p_operation = 'CREATE_ORG' THEN
        v_expected_org_op := 'INSERT';
    ELSIF p_operation IN ('UPDATE_ORG', 'UPDATE_ORG_SETTINGS', 'SUSPEND_ORG', 'SET_ORG_MODULES') THEN
        v_expected_org_op := 'UPDATE';
    ELSIF p_operation = 'DELETE_ORG' THEN
        v_expected_org_op := 'DELETE';
    END IF;

    IF v_expected_org_op IS NOT NULL THEN
        INSERT INTO private.rpc_audit_claims (
            txid, table_name, rpc_name, organization_id, target_user_id, expected_op, consumed
        ) VALUES (
            v_txid, 'organizations', 'rpc_execute_audited_organization_mutation',
            p_organization_id, NULL, v_expected_org_op, false
        ) RETURNING id INTO v_audit_claim_id;
    END IF;

    IF p_operation = 'CREATE_ORG' THEN
        INSERT INTO public.organizations (
            id, name, code, slug, status, start_date, is_active
        ) VALUES (
            p_organization_id,
            p_payload->>'name',
            p_payload->>'code',
            coalesce(
                nullif(pg_catalog.btrim(p_payload->>'slug'), ''),
                pg_catalog.regexp_replace(pg_catalog.lower(p_payload->>'code'), '[^a-z0-9]+', '-', 'g')
            ),
            coalesce(nullif(p_payload->>'status', ''), 'Active')::public.organization_status,
            coalesce(nullif(p_payload->>'start_date', '')::TIMESTAMPTZ, pg_catalog.clock_timestamp()),
            coalesce((p_payload->>'is_active')::BOOLEAN, true)
        );

    ELSIF p_operation IN ('UPDATE_ORG', 'UPDATE_ORG_SETTINGS', 'SUSPEND_ORG') THEN
        PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Organization not found' USING ERRCODE = 'P0002';
        END IF;

        UPDATE public.organizations
        SET
            name                  = CASE WHEN p_payload ? 'name' AND nullif(p_payload->>'name', '') IS NOT NULL
                                         THEN p_payload->>'name' ELSE name END,
            status                = CASE WHEN p_payload ? 'status' AND nullif(p_payload->>'status', '') IS NOT NULL
                                         THEN (p_payload->>'status')::public.organization_status ELSE status END,
            is_active             = CASE WHEN p_payload ? 'is_active' AND p_payload->>'is_active' IS NOT NULL
                                         THEN (p_payload->>'is_active')::BOOLEAN ELSE is_active END,
            -- WP3-ACC-03: 6 organization settings profile fields (omitted preserves existing; explicit null clears nullable fields)
            legal_name            = CASE WHEN p_payload ? 'legal_name' THEN nullif(p_payload->>'legal_name', '') ELSE legal_name END,
            tax_id                = CASE WHEN p_payload ? 'tax_id' THEN nullif(p_payload->>'tax_id', '') ELSE tax_id END,
            domain                = CASE WHEN p_payload ? 'domain' THEN nullif(p_payload->>'domain', '') ELSE domain END,
            logo_url              = CASE WHEN p_payload ? 'logo_url' THEN nullif(p_payload->>'logo_url', '') ELSE logo_url END,
            default_pay_frequency = CASE WHEN p_payload ? 'default_pay_frequency' AND nullif(p_payload->>'default_pay_frequency', '') IS NOT NULL
                                         THEN (p_payload->>'default_pay_frequency')::public.pay_frequency ELSE default_pay_frequency END,
            supported_work_modes  = CASE WHEN p_payload ? 'supported_work_modes' AND p_payload->'supported_work_modes' IS NOT NULL
                                         THEN p_payload->'supported_work_modes' ELSE supported_work_modes END,
            settings              = CASE WHEN p_payload ? 'settings' AND p_payload->'settings' IS NOT NULL
                                         THEN p_payload->'settings' ELSE settings END,
            statutory_ids         = CASE WHEN p_payload ? 'statutory_ids' AND p_payload->'statutory_ids' IS NOT NULL
                                         THEN p_payload->'statutory_ids' ELSE statutory_ids END,
            updated_at            = pg_catalog.clock_timestamp()
        WHERE id = p_organization_id;

    ELSIF p_operation = 'SET_ORG_MODULES' THEN
        PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Organization not found' USING ERRCODE = 'P0002';
        END IF;

        UPDATE public.organizations
        SET
            modules    = coalesce(p_payload->'modules', modules),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = p_organization_id;

    ELSIF p_operation = 'DELETE_ORG' THEN
        DELETE FROM public.organizations
        WHERE id = p_organization_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Organization not found' USING ERRCODE = 'P0002';
        END IF;
        v_audit_org_id := NULL;

    ELSIF p_operation = 'CREATE_LEGAL_ENTITY' THEN
        PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Organization not found' USING ERRCODE = 'P0002';
        END IF;

        INSERT INTO public.organization_legal_entities (
            id, organization_id, legal_name, trading_name, country_code,
            registration_number, is_primary, status
        ) VALUES (
            (p_payload->>'id')::UUID,
            p_organization_id,
            p_payload->>'legal_name',
            nullif(p_payload->>'trading_name', ''),
            p_payload->>'country_code',
            nullif(p_payload->>'registration_number', ''),
            coalesce((p_payload->>'is_primary')::BOOLEAN, false),
            coalesce(nullif(p_payload->>'status', ''), 'Active')
        );

    ELSIF p_operation = 'UPDATE_LEGAL_ENTITY' THEN
        v_entity_uuid := (p_payload->>'id')::UUID;
        IF v_entity_uuid IS NULL THEN
            RAISE EXCEPTION 'Legal entity ID is required' USING ERRCODE = '22023';
        END IF;

        UPDATE public.organization_legal_entities
        SET
            legal_name          = coalesce(nullif(p_payload->>'legal_name', ''), legal_name),
            trading_name        = CASE WHEN p_payload ? 'trading_name' THEN nullif(p_payload->>'trading_name', '') ELSE trading_name END,
            country_code        = coalesce(nullif(p_payload->>'country_code', ''), country_code),
            registration_number = CASE WHEN p_payload ? 'registration_number' THEN nullif(p_payload->>'registration_number', '') ELSE registration_number END,
            is_primary          = CASE WHEN p_payload ? 'is_primary' THEN (p_payload->>'is_primary')::BOOLEAN ELSE is_primary END,
            status              = coalesce(nullif(p_payload->>'status', ''), status),
            updated_at          = pg_catalog.clock_timestamp()
        WHERE id = v_entity_uuid
          AND organization_id = p_organization_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Legal entity not found in organization' USING ERRCODE = '42501';
        END IF;

    ELSIF p_operation = 'UPSERT_STATUTORY_REG' THEN
        -- WP3-ACC-01: Database-level legal_entity_id -> p_organization_id ownership validation with FOR SHARE lock
        v_legal_entity_id := nullif(pg_catalog.btrim(p_payload->>'legal_entity_id'), '')::UUID;
        IF v_legal_entity_id IS NULL THEN
            RAISE EXCEPTION 'Legal entity ID is required' USING ERRCODE = '22023';
        END IF;

        PERFORM 1
        FROM public.organization_legal_entities le
        WHERE le.id = v_legal_entity_id
          AND le.organization_id = p_organization_id
        FOR SHARE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Legal entity not found in organization' USING ERRCODE = '42501';
        END IF;

        INSERT INTO public.organization_statutory_registrations (
            id, legal_entity_id, identifier_definition_id, country_code,
            jurisdiction_code, encrypted_value, encryption_key_version,
            masked_value, registration_status, effective_date, expiration_date,
            created_by, updated_by
        ) VALUES (
            (p_payload->>'id')::UUID,
            v_legal_entity_id,
            (p_payload->>'identifier_definition_id')::UUID,
            p_payload->>'country_code',
            nullif(p_payload->>'jurisdiction_code', ''),
            p_payload->>'encrypted_value',
            coalesce(nullif(p_payload->>'encryption_key_version', ''), 'v1'),
            p_payload->>'masked_value',
            coalesce(nullif(p_payload->>'registration_status', ''), 'Active'),
            nullif(p_payload->>'effective_date', '')::DATE,
            nullif(p_payload->>'expiration_date', '')::DATE,
            nullif(p_payload->>'created_by', '')::UUID,
            nullif(p_payload->>'updated_by', '')::UUID
        )
        ON CONFLICT (legal_entity_id, identifier_definition_id) DO UPDATE SET
            encrypted_value        = EXCLUDED.encrypted_value,
            encryption_key_version = EXCLUDED.encryption_key_version,
            masked_value           = EXCLUDED.masked_value,
            registration_status    = EXCLUDED.registration_status,
            jurisdiction_code      = EXCLUDED.jurisdiction_code,
            effective_date         = EXCLUDED.effective_date,
            expiration_date        = EXCLUDED.expiration_date,
            updated_by             = EXCLUDED.updated_by,
            updated_at             = pg_catalog.clock_timestamp();

    ELSIF p_operation = 'UPDATE_STATUTORY_REG' THEN
        -- WP3-ACC-01: Database-level registration -> legal_entity -> p_organization_id ownership lock & check
        v_entity_uuid := nullif(pg_catalog.btrim(p_payload->>'id'), '')::UUID;
        IF v_entity_uuid IS NULL THEN
            RAISE EXCEPTION 'Statutory registration ID is required' USING ERRCODE = '22023';
        END IF;

        SELECT sr.legal_entity_id
        INTO v_legal_entity_id
        FROM public.organization_statutory_registrations sr
        JOIN public.organization_legal_entities le ON le.id = sr.legal_entity_id
        WHERE sr.id = v_entity_uuid
          AND le.organization_id = p_organization_id
        FOR SHARE OF le
        FOR UPDATE OF sr;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Statutory registration not found in organization' USING ERRCODE = '42501';
        END IF;

        UPDATE public.organization_statutory_registrations
        SET
            encrypted_value        = coalesce(nullif(p_payload->>'encrypted_value', ''), encrypted_value),
            encryption_key_version = coalesce(nullif(p_payload->>'encryption_key_version', ''), encryption_key_version),
            masked_value           = coalesce(nullif(p_payload->>'masked_value', ''), masked_value),
            registration_status    = coalesce(nullif(p_payload->>'registration_status', ''), registration_status),
            jurisdiction_code      = CASE WHEN p_payload ? 'jurisdiction_code' THEN nullif(p_payload->>'jurisdiction_code', '') ELSE jurisdiction_code END,
            effective_date         = CASE WHEN p_payload ? 'effective_date' THEN nullif(p_payload->>'effective_date', '')::DATE ELSE effective_date END,
            expiration_date        = CASE WHEN p_payload ? 'expiration_date' THEN nullif(p_payload->>'expiration_date', '')::DATE ELSE expiration_date END,
            updated_by             = nullif(p_payload->>'updated_by', '')::UUID,
            updated_at             = pg_catalog.clock_timestamp()
        WHERE id = v_entity_uuid
          AND legal_entity_id = v_legal_entity_id;

    ELSE
        RAISE EXCEPTION 'Unsupported audited organization mutation operation: %', p_operation
            USING ERRCODE = '22023';
    END IF;

    -- Clean up strictly this RPC's own audit claim (nested-RPC safe)
    IF v_audit_claim_id IS NOT NULL THEN
        DELETE FROM private.rpc_audit_claims WHERE id = v_audit_claim_id;
    END IF;

    -- Record canonical application audit event ATOMICALLY in the same transaction
    v_audit_id := public.rpc_record_application_audit_event(
        v_audit_org_id,
        p_actor_id,
        p_audit_module,
        p_entity_type,
        p_entity_id,
        p_audit_action,
        CASE WHEN p_operation = 'DELETE_ORG' THEN 'PLATFORM_SECURITY_EVENT' ELSE p_event_code END,
        p_old_values,
        p_new_values,
        p_client_ip,
        p_user_agent
    );

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'operation', p_operation,
        'auditId', v_audit_id
    );
END;
$$;

ALTER FUNCTION public.rpc_execute_audited_organization_mutation(
    TEXT, UUID, UUID, JSONB, TEXT, TEXT, TEXT, public.audit_action, VARCHAR, JSONB, JSONB, INET, TEXT
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_execute_audited_organization_mutation(
    TEXT, UUID, UUID, JSONB, TEXT, TEXT, TEXT, public.audit_action, VARCHAR, JSONB, JSONB, INET, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_execute_audited_organization_mutation(
    TEXT, UUID, UUID, JSONB, TEXT, TEXT, TEXT, public.audit_action, VARCHAR, JSONB, JSONB, INET, TEXT
) TO service_role;

-- ------------------------------------------------------------------------------
-- 5. WP3-ACC-02: ATOMIC CANONICAL AUDIT INSIDE
--    public.provision_organization_from_onboarding_invitation()
--    - Pre-generates v_org_id := gen_random_uuid()
--    - Inserts row-scoped one-time claim on ('organizations', v_org_id, 'INSERT')
--      so trg_audit_organizations does not create a duplicate SYSTEM row
--    - Calls rpc_record_application_audit_event() atomically in the same tx
--    - Audit failure rolls back entire onboarding provisioning atomically
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.provision_organization_from_onboarding_invitation(
    p_token_hash      TEXT,
    p_user_id         UUID,
    p_organization    JSONB,
    p_department_name TEXT DEFAULT 'General',
    p_department_code TEXT DEFAULT 'GEN'
)
RETURNS TABLE (
    organization_id UUID,
    department_id   UUID,
    user_id         UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
#variable_conflict use_column
DECLARE
    v_txid           xid8 := pg_catalog.pg_current_xact_id();
    v_audit_claim_id BIGINT := NULL;
    v_inv            RECORD;
    v_email          TEXT;
    v_code           TEXT;
    v_org_name       TEXT;
    v_org_id         UUID;
    v_dept_id        UUID;
    v_mod_id         UUID;
    v_custom_role_id UUID;
BEGIN
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of onboarding provisioner is prohibited' USING ERRCODE = '42501';
    END IF;

    IF nullif(pg_catalog.btrim(p_token_hash), '') IS NULL THEN
        RAISE EXCEPTION 'Invitation token hash is required' USING ERRCODE = '22023';
    END IF;

    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'Authenticated user id is required' USING ERRCODE = '22023';
    END IF;

    -- Concurrency-safe atomic invitation lock
    SELECT * INTO v_inv
    FROM public.organization_onboarding_invitations
    WHERE token_hash = pg_catalog.btrim(p_token_hash)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid onboarding invitation' USING ERRCODE = '42501';
    END IF;

    IF v_inv.redeemed_at IS NOT NULL THEN
        IF v_inv.redeemed_by = p_user_id AND v_inv.organization_id IS NOT NULL THEN
            SELECT d.id INTO v_dept_id
            FROM public.departments d
            WHERE d.organization_id = v_inv.organization_id
            ORDER BY d.created_at ASC LIMIT 1;
            RETURN QUERY SELECT v_inv.organization_id, v_dept_id, p_user_id;
            RETURN;
        END IF;
        RAISE EXCEPTION 'Onboarding invitation has already been used' USING ERRCODE = '42501';
    END IF;

    IF v_inv.expires_at <= pg_catalog.clock_timestamp() THEN
        RAISE EXCEPTION 'Onboarding invitation has expired' USING ERRCODE = '42501';
    END IF;

    SELECT pg_catalog.lower(u.email) INTO v_email FROM auth.users u WHERE u.id = p_user_id;
    IF v_email IS NULL OR v_email <> pg_catalog.lower(v_inv.invited_email) THEN
        RAISE EXCEPTION 'Authenticated account does not match the invited email' USING ERRCODE = '42501';
    END IF;

    IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user_id AND p.is_super_admin = true) THEN
        RAISE EXCEPTION 'Platform SuperAdmin accounts cannot be onboarded as organization owners' USING ERRCODE = '42501';
    END IF;

    IF p_organization IS NULL OR nullif(pg_catalog.btrim(p_organization->>'name'), '') IS NULL
       OR nullif(pg_catalog.btrim(p_organization->>'code'), '') IS NULL THEN
        RAISE EXCEPTION 'Organization name and code are required' USING ERRCODE = '22023';
    END IF;

    v_org_name := pg_catalog.btrim(p_organization->>'name');
    v_code     := pg_catalog.upper(pg_catalog.btrim(p_organization->>'code'));
    v_org_id   := pg_catalog.gen_random_uuid();

    -- WP3-ACC-02: Row-scoped one-time claim suppresses duplicate SYSTEM trigger row on organizations INSERT
    INSERT INTO private.rpc_audit_claims (
        txid, table_name, rpc_name, organization_id, target_user_id, expected_op, consumed
    ) VALUES (
        v_txid, 'organizations', 'provision_organization_from_onboarding_invitation',
        v_org_id, NULL, 'INSERT', false
    ) RETURNING id INTO v_audit_claim_id;

    -- 1. Insert Organization (FIND-S4-03 lowercase before regex preserved)
    INSERT INTO public.organizations (
        id, name, code, slug, legal_name, tax_id, industry, domain, sector, tier,
        status, start_date, end_date, currency, timezone, country_code,
        default_pay_frequency, supported_work_modes, statutory_ids, settings, modules,
        primary_contact_id, created_by
    ) VALUES (
        v_org_id, v_org_name, v_code,
        coalesce(nullif(pg_catalog.btrim(p_organization->>'slug'), ''), pg_catalog.regexp_replace(pg_catalog.lower(v_code), '[^a-z0-9]+', '-', 'g')),
        nullif(p_organization->>'legalName', ''), nullif(p_organization->>'taxId', ''),
        coalesce(nullif(p_organization->>'industry', ''), 'Technology & Software'),
        nullif(p_organization->>'domain', ''),
        coalesce(nullif(p_organization->>'sector', ''), 'Private')::public.organization_sector,
        coalesce(nullif(p_organization->>'tier', ''), 'Enterprise')::public.organization_tier,
        'Active'::public.organization_status,
        coalesce(nullif(p_organization->>'startDate', '')::timestamptz, pg_catalog.clock_timestamp()),
        nullif(p_organization->>'endDate', '')::timestamptz,
        coalesce(nullif(p_organization->>'currency', ''), 'PHP'),
        coalesce(nullif(p_organization->>'timezone', ''), 'Asia/Manila'),
        coalesce(nullif(p_organization->>'countryCode', ''), 'PH'),
        coalesce(nullif(p_organization->>'defaultPayFrequency', ''), 'Semi-Monthly')::public.pay_frequency,
        coalesce(p_organization->'supportedWorkModes', '["OnSite","Remote","Hybrid"]'::jsonb),
        coalesce(p_organization->'statutoryIds', '{}'::jsonb),
        coalesce(p_organization->'settings', '{}'::jsonb),
        coalesce(p_organization->'modules', '["Department","EmployeeProfile","RolePermission","UserRole"]'::jsonb),
        p_user_id, v_inv.created_by
    );

    DELETE FROM private.rpc_audit_claims WHERE id = v_audit_claim_id;

    -- 2. Insert Root Department
    INSERT INTO public.departments (organization_id, code, name, created_by)
    VALUES (v_org_id, pg_catalog.upper(pg_catalog.btrim(p_department_code)), pg_catalog.btrim(p_department_name), v_inv.created_by)
    RETURNING id INTO v_dept_id;

    -- 3. Insert Profile
    INSERT INTO public.profiles (
        id, organization_id, department_id, full_name, email, username, title,
        is_organization_admin, is_super_admin, is_active, created_by
    ) VALUES (
        p_user_id, v_org_id, v_dept_id,
        coalesce(nullif(pg_catalog.btrim(p_organization #>> '{admin,fullName}'), ''), pg_catalog.split_part(v_email, '@', 1)),
        v_email, nullif(p_organization #>> '{admin,username}', ''),
        nullif(p_organization #>> '{admin,title}', ''), false, false, true, v_inv.created_by
    );

    -- 4. Tier 1 & Tier 2: Initialize Organization Modules, Permissions, and Root Department Modules
    FOR v_mod_id IN
        SELECT m.id FROM public.modules m
        WHERE m.code IN ('Department', 'EmployeeProfile', 'RolePermission', 'UserRole')
          AND m.is_active = true
    LOOP
        INSERT INTO public.organization_modules (organization_id, module_id, is_active, allocated_at)
        VALUES (v_org_id, v_mod_id, true, pg_catalog.clock_timestamp())
        ON CONFLICT (organization_id, module_id) DO NOTHING;

        INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active, created_at)
        SELECT v_org_id, v_mod_id, ma.id, true, pg_catalog.clock_timestamp()
        FROM public.module_actions ma
        WHERE ma.module_id = v_mod_id
        ON CONFLICT (organization_id, module_action_id) DO NOTHING;

        INSERT INTO public.department_modules (organization_id, department_id, module_id, allocated_at)
        VALUES (v_org_id, v_dept_id, v_mod_id, pg_catalog.clock_timestamp())
        ON CONFLICT (organization_id, department_id, module_id) DO NOTHING;
    END LOOP;

    -- 5. Tier 3: Standard Role Template Catalog (Decision P-01 Option C)
    INSERT INTO public.roles (
        organization_id, code, name, description, role_type, is_default, is_mutable, is_active
    ) VALUES (
        v_org_id, 'ORG_ADMIN', 'Organization Administrator',
        'Administrative authority for this organization. Manages departments, invitations, and roles.',
        'CUSTOM', true, true, true
    ) RETURNING id INTO v_custom_role_id;

    INSERT INTO public.role_permissions (organization_id, role_id, module_action_id, allocated_at)
    SELECT v_org_id, v_custom_role_id, ma.id, pg_catalog.clock_timestamp()
    FROM public.module_actions ma
    JOIN public.modules m ON m.id = ma.module_id
    WHERE m.code IN ('Department', 'EmployeeProfile', 'RolePermission', 'UserRole')
      AND m.is_active = true
    ON CONFLICT (organization_id, role_id, module_action_id) DO NOTHING;

    INSERT INTO public.roles (
        organization_id, code, name, description, role_type, is_default, is_mutable, is_active
    ) VALUES (
        v_org_id, 'EMPLOYEE', 'Employee (Self-Service)',
        'Standard employee self-service access.',
        'CUSTOM', true, false, true
    );

    -- V7-CHAL-05: Transaction-bound one-time onboarding owner claim
    INSERT INTO private.rpc_onboarding_owner_claims (
        txid, organization_id, owner_user_id, target_role_id, invitation_id, rpc_name
    ) VALUES (
        v_txid, v_org_id, p_user_id, v_custom_role_id,
        v_inv.id, 'provision_organization_from_onboarding_invitation'
    );

    -- 6. Insert Organization Membership (consumes om_consumed)
    INSERT INTO public.organization_members (
        organization_id, user_id, role_id, department_id, is_owner, is_active
    ) VALUES (v_org_id, p_user_id, v_custom_role_id, v_dept_id, true, true);

    -- 7. Insert User Role Assignment (consumes ur_consumed)
    INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
    VALUES (v_org_id, p_user_id, v_custom_role_id, v_inv.created_by);

    DELETE FROM private.rpc_onboarding_owner_claims
    WHERE txid = v_txid
      AND organization_id = v_org_id
      AND owner_user_id = p_user_id
      AND target_role_id = v_custom_role_id;

    -- 8. Mark Invitation as Redeemed
    UPDATE public.organization_onboarding_invitations
    SET redeemed_at = pg_catalog.clock_timestamp(), redeemed_by = p_user_id, organization_id = v_org_id
    WHERE id = v_inv.id;

    -- 9. WP3-ACC-02: Record canonical organization creation audit event ATOMICALLY
    PERFORM public.rpc_record_application_audit_event(
        v_org_id,
        v_inv.created_by,
        'ORGANIZATION',
        'organizations',
        v_org_id::TEXT,
        'CREATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT',
        NULL,
        pg_catalog.jsonb_build_object(
            'id', v_org_id,
            'name', v_org_name,
            'code', v_code,
            'status', 'Active',
            'onboardingOwnerId', p_user_id
        ),
        NULL,
        NULL
    );

    RETURN QUERY SELECT v_org_id, v_dept_id, p_user_id;
END;
$$;

ALTER FUNCTION public.provision_organization_from_onboarding_invitation(TEXT, UUID, JSONB, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.provision_organization_from_onboarding_invitation(TEXT, UUID, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_organization_from_onboarding_invitation(TEXT, UUID, JSONB, TEXT, TEXT) TO service_role;

COMMIT;
