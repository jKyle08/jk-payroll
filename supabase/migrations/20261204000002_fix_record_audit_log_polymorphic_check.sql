-- ==============================================================================
-- JK-PAYROLL (PAYPULSE) — P5.6B.7G (G-A): POLYMORPHIC SHARED AUDIT TRIGGER FIX
-- Migration: 20261204000002_fix_record_audit_log_polymorphic_check.sql
--
-- Scope:
--   Remediates the 5 blocking PostgreSQL 17 plpgsql_check SQLSTATE 42703
--   diagnostics on public.record_audit_log() (PGCHK-ERR-01..05) across its
--   6 attached trigger relations (organization_members, user_roles, profiles,
--   roles, organizations, departments).
--
-- Change:
--   Replaces direct table-specific record field references (NEW.is_active,
--   OLD.is_active, NEW.role_id, OLD.role_id, NEW.department_id,
--   OLD.department_id, NEW.is_owner, OLD.is_owner) in branch 0d with
--   polymorphic JSONB row field comparisons using v_claim_row and
--   v_claim_old_row, matching the existing JSONB pattern in lines 0a-0d.
--
-- Preserved Invariants:
--   - Exact INSERT / UPDATE / DELETE audit behavior & event payloads
--   - Exact organization_members claim suppression & change detection
--   - SET search_path = pg_catalog, SECURITY DEFINER, OWNER TO postgres,
--     and REVOKE ALL FROM PUBLIC, anon, authenticated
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
    v_claim_row             JSONB;
    v_claim_old_row         JSONB;
    v_claim_org_id          UUID;
    v_claim_target_user_id  UUID;
    v_claim_entity_id       UUID;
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

    -- 0c. Module 2: Row-scoped, one-time-consumed claim check for departments
    IF TG_OP IN ('INSERT', 'UPDATE') AND TG_TABLE_NAME = 'departments' THEN
        v_claim_row := pg_catalog.to_jsonb(NEW);
        v_claim_org_id := (v_claim_row->>'organization_id')::UUID;
        v_claim_entity_id := (v_claim_row->>'id')::UUID;

        IF v_claim_org_id IS NOT NULL AND v_claim_entity_id IS NOT NULL THEN
            WITH matched_dept_claim AS (
                SELECT c.id
                FROM private.rpc_audit_claims c
                WHERE c.txid = v_txid
                  AND c.table_name = 'departments'
                  AND c.rpc_name = 'rpc_execute_audited_department_mutation'
                  AND c.consumed = false
                  AND c.organization_id = v_claim_org_id
                  AND c.target_entity_id = v_claim_entity_id
                  AND c.expected_op = TG_OP
                ORDER BY c.id ASC
                LIMIT 1
                FOR UPDATE
            )
            UPDATE private.rpc_audit_claims c
            SET consumed = true
            FROM matched_dept_claim m
            WHERE c.id = m.id;

            IF FOUND THEN
                RETURN NEW;
            END IF;
        END IF;
    END IF;

    -- 0d. Module 3 P2: Row-scoped, one-time-consumed claim check for organization_members
    IF TG_OP IN ('INSERT', 'UPDATE') AND TG_TABLE_NAME = 'organization_members' THEN
        v_claim_row := pg_catalog.to_jsonb(NEW);
        v_claim_old_row := CASE WHEN TG_OP = 'UPDATE' THEN pg_catalog.to_jsonb(OLD) ELSE NULL END;
        v_claim_org_id := (v_claim_row->>'organization_id')::UUID;
        v_claim_target_user_id := (v_claim_row->>'user_id')::UUID;
        v_claim_entity_id := (v_claim_row->>'id')::UUID;

        IF v_claim_org_id IS NOT NULL AND v_claim_target_user_id IS NOT NULL AND v_claim_entity_id IS NOT NULL THEN
            -- Primary P2 path: exact row-scoped, operation-scoped, one-time-consumed lifecycle claim
            WITH matched_member_claim AS (
                SELECT c.id
                FROM private.rpc_audit_claims c
                WHERE c.txid = v_txid
                  AND c.table_name = 'organization_members'
                  AND c.rpc_name IN (
                      'rpc_deactivate_organization_member',
                      'rpc_reactivate_organization_member'
                  )
                  AND c.consumed = false
                  AND c.organization_id = v_claim_org_id
                  AND c.target_user_id = v_claim_target_user_id
                  AND c.target_entity_id = v_claim_entity_id
                  AND c.expected_op = TG_OP
                ORDER BY c.id ASC
                LIMIT 1
                FOR UPDATE
            )
            UPDATE private.rpc_audit_claims c
            SET consumed = true
            FROM matched_member_claim m
            WHERE c.id = m.id;

            IF FOUND THEN
                RETURN NEW;
            END IF;

            -- Secondary compatibility path: preserve untouched WP2, Unit 2, Module 2.1,
            -- and onboarding audited RPCs without producing duplicate generic trigger rows.
            -- P5.6B.7G: Use polymorphic JSONB comparisons so static trigger validation
            -- succeeds across all 6 tables sharing public.record_audit_log().
            IF TG_OP = 'UPDATE' AND EXISTS (
                SELECT 1
                FROM private.rpc_audit_claims c
                WHERE c.txid = v_txid
                  AND c.organization_id = v_claim_org_id
                  AND (
                      (
                          c.table_name = 'user_roles'
                          AND c.rpc_name IN ('rpc_assign_organization_admin', 'rpc_assign_user_role')
                          AND c.target_user_id = v_claim_target_user_id
                          AND c.consumed = false
                      )
                      OR (
                          c.table_name = 'departments'
                          AND c.rpc_name = 'rpc_execute_audited_department_mutation'
                          AND (v_claim_row->>'is_active') IS NOT DISTINCT FROM (v_claim_old_row->>'is_active')
                          AND (v_claim_row->>'role_id') IS NOT DISTINCT FROM (v_claim_old_row->>'role_id')
                          AND (v_claim_row->>'department_id') IS NOT DISTINCT FROM (v_claim_old_row->>'department_id')
                          AND (v_claim_row->>'is_owner') IS NOT DISTINCT FROM (v_claim_old_row->>'is_owner')
                      )
                  )
            ) THEN
                RETURN NEW;
            END IF;

            IF TG_OP = 'INSERT' AND EXISTS (
                SELECT 1
                FROM private.rpc_audit_claims c
                WHERE c.txid = v_txid
                  AND c.table_name = 'organizations'
                  AND c.rpc_name = 'provision_organization_from_onboarding_invitation'
                  AND c.organization_id = v_claim_org_id
            ) THEN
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

COMMIT;
