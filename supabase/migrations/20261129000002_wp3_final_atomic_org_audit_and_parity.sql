-- ==============================================================================
-- JK-PAYROLL / PAYPULSE: WP-3 FINAL CORRECTIVE REMEDIATION
-- Migration: 20261129000002_wp3_final_atomic_org_audit_and_parity.sql
--
-- Scope (Authorized WP3-POST-01 & WP3-POST-04 Only — Forward-Only):
--   1. WP3-POST-01: Install public.rpc_execute_audited_organization_mutation()
--      so all 10 persistent organization/legal-entity/statutory-registration
--      endpoints execute their PostgreSQL DML AND canonical
--      public.rpc_record_application_audit_event() inside ONE atomic PostgreSQL
--      transaction (Strategy A). If audit persistence fails, PostgreSQL rolls
--      back the business mutation atomically (zero partial commits, zero
--      duplicate retries, zero lost audit records).
--   2. WP3-POST-04: Revoke residual REFERENCES and TRIGGER table privileges on
--      public.audit_logs from PUBLIC, anon, authenticated, and service_role
--      using REVOKE ALL ...; GRANT SELECT TO authenticated, service_role;.
--
-- Security Invariants Preserved (Untouched):
--   - WP3-R2 row-scoped, one-time-consumed private.rpc_audit_claims &
--     public.record_audit_log()
--   - WP3-R3 audit immutability triggers (BEFORE UPDATE/DELETE/TRUNCATE -> 55000)
--   - WP3-R4 private.validate_audit_metadata() iterative validator
--   - WP2 rpc_assign_organization_admin() and rpc_assign_user_role()
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. WP3-POST-01: ATOMIC ORGANIZATION MUTATION + CANONICAL AUDIT RPC
--    Strategy A: Business DML + rpc_record_application_audit_event() execute
--    inside a single PostgreSQL transaction. Failure of either rolls back both.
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
    v_audit_id     UUID;
    v_audit_org_id UUID := p_organization_id;
    v_entity_uuid  UUID;
BEGIN
    -- 1. Defense-in-depth invocation guard (blocks direct PostgREST anon/authenticated calls)
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged organization mutation RPC is prohibited'
            USING ERRCODE = '42501';
    END IF;

    IF p_operation IS NULL OR pg_catalog.btrim(p_operation) = '' THEN
        RAISE EXCEPTION 'Organization mutation operation is required'
            USING ERRCODE = '22023';
    END IF;

    -- 2. Execute exact business DML inside this transaction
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
        UPDATE public.organizations
        SET
            name       = coalesce(nullif(p_payload->>'name', ''), name),
            status     = CASE WHEN nullif(p_payload->>'status', '') IS NOT NULL
                              THEN (p_payload->>'status')::public.organization_status
                              ELSE status END,
            is_active  = CASE WHEN p_payload ? 'is_active'
                              THEN (p_payload->>'is_active')::BOOLEAN
                              ELSE is_active END,
            settings   = CASE WHEN p_payload ? 'settings' AND p_payload->'settings' IS NOT NULL
                              THEN p_payload->'settings'
                              ELSE settings END,
            statutory_ids = CASE WHEN p_payload ? 'statutory_ids' AND p_payload->'statutory_ids' IS NOT NULL
                                 THEN p_payload->'statutory_ids'
                                 ELSE statutory_ids END,
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = p_organization_id;

    ELSIF p_operation = 'SET_ORG_MODULES' THEN
        UPDATE public.organizations
        SET
            modules    = coalesce(p_payload->'modules', modules),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = p_organization_id;

    ELSIF p_operation = 'DELETE_ORG' THEN
        DELETE FROM public.organizations
        WHERE id = p_organization_id;
        -- Deleted organization no longer exists for FK; record as platform security event
        v_audit_org_id := NULL;

    ELSIF p_operation = 'CREATE_LEGAL_ENTITY' THEN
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

    ELSIF p_operation = 'UPSERT_STATUTORY_REG' THEN
        INSERT INTO public.organization_statutory_registrations (
            id, legal_entity_id, identifier_definition_id, country_code,
            jurisdiction_code, encrypted_value, encryption_key_version,
            masked_value, registration_status, effective_date, expiration_date,
            created_by, updated_by
        ) VALUES (
            (p_payload->>'id')::UUID,
            (p_payload->>'legal_entity_id')::UUID,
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
        v_entity_uuid := (p_payload->>'id')::UUID;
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
        WHERE id = v_entity_uuid;

    ELSE
        RAISE EXCEPTION 'Unsupported audited organization mutation operation: %', p_operation
            USING ERRCODE = '22023';
    END IF;

    -- 3. Record canonical application audit event ATOMICALLY in the same transaction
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
-- 2. WP3-POST-04: REVOKE RESIDUAL REFERENCES & TRIGGER PRIVILEGES ON audit_logs
--    Leaves strictly SELECT for authenticated & service_role (zero write/DDL
--    privileges). SECURITY DEFINER RPCs (OWNER postgres) remain unaffected.
-- ------------------------------------------------------------------------------
REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.audit_logs TO authenticated, service_role;

COMMIT;
