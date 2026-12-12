-- ==============================================================================
-- JK-PAYROLL (PAYPULSE) — ORGANIZATION SETTINGS PERSISTENCE PARITY & LIFECYCLE
-- Migration: 20261130000003_remediate_org_settings_persistence_and_lifecycle.sql
--
-- Scope (Strictly Organization Settings Remediation — No Onboarding Form Changes):
--   1. Extend public.rpc_execute_audited_organization_mutation():
--      a. Separate UPDATE_ORG_SETTINGS (tenant-controlled fields only, incl.
--         industry, sector, currency, timezone, country_code, legal_name, tax_id,
--         domain, logo_url, default_pay_frequency, supported_work_modes, settings)
--         from UPDATE_ORG / SUSPEND_ORG / REACTIVATE_ORG (platform-controlled
--         fields: code, slug, tier, status, is_active, start_date, end_date,
--         modules, primary_contact_id).
--      b. Concurrency-safe primary legal entity invariant in CREATE_LEGAL_ENTITY
--         and UPDATE_LEGAL_ENTITY: lock parent org FOR UPDATE, atomically demote
--         prior primary entity before promoting/inserting new primary entity.
--      c. Atomic audited DELETE_LEGAL_ENTITY (blocking primary entity deletion)
--         and DELETE_STATUTORY_REG operations.
--   2. Preserve WP3 row-scoped one-time audit claims, atomic canonical audit
--      logging, fixed search_path = pg_catalog, OWNER TO postgres, and strict
--      service_role-only EXECUTE grant.
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_execute_audited_organization_mutation(
    p_operation       TEXT,
    p_organization_id UUID,
    p_actor_id        UUID,
    p_payload         JSONB,
    p_audit_module    TEXT,
    p_entity_type     TEXT,
    p_entity_id       TEXT,
    p_audit_action    public.audit_action,
    p_event_code      VARCHAR(64) DEFAULT 'APPLICATION_AUDIT_EVENT',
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
    v_entity_uuid     UUID;
    v_legal_entity_id UUID;
    v_is_primary      BOOLEAN;
    v_audit_org_id    UUID := p_organization_id;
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
    ELSIF p_operation IN ('UPDATE_ORG', 'UPDATE_ORG_SETTINGS', 'SUSPEND_ORG', 'REACTIVATE_ORG', 'SET_ORG_MODULES') THEN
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

    ELSIF p_operation = 'UPDATE_ORG_SETTINGS' THEN
        -- Tenant-controlled organization settings ONLY (platform fields are strictly excluded)
        PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Organization not found' USING ERRCODE = 'P0002';
        END IF;

        UPDATE public.organizations
        SET
            name                  = CASE WHEN p_payload ? 'name' AND nullif(p_payload->>'name', '') IS NOT NULL
                                         THEN p_payload->>'name' ELSE name END,
            legal_name            = CASE WHEN p_payload ? 'legal_name' THEN nullif(p_payload->>'legal_name', '') ELSE legal_name END,
            tax_id                = CASE WHEN p_payload ? 'tax_id' THEN nullif(p_payload->>'tax_id', '') ELSE tax_id END,
            domain                = CASE WHEN p_payload ? 'domain' THEN nullif(p_payload->>'domain', '') ELSE domain END,
            logo_url              = CASE WHEN p_payload ? 'logo_url' THEN nullif(p_payload->>'logo_url', '') ELSE logo_url END,
            industry              = CASE WHEN p_payload ? 'industry' THEN nullif(p_payload->>'industry', '') ELSE industry END,
            sector                = CASE WHEN p_payload ? 'sector' AND nullif(p_payload->>'sector', '') IS NOT NULL
                                         THEN (p_payload->>'sector')::public.organization_sector ELSE sector END,
            currency              = CASE WHEN p_payload ? 'currency' AND nullif(p_payload->>'currency', '') IS NOT NULL
                                         THEN pg_catalog.upper(p_payload->>'currency') ELSE currency END,
            timezone              = CASE WHEN p_payload ? 'timezone' AND nullif(p_payload->>'timezone', '') IS NOT NULL
                                         THEN p_payload->>'timezone' ELSE timezone END,
            country_code          = CASE WHEN p_payload ? 'country_code' AND nullif(p_payload->>'country_code', '') IS NOT NULL
                                         THEN pg_catalog.upper(p_payload->>'country_code') ELSE country_code END,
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

    ELSIF p_operation IN ('UPDATE_ORG', 'SUSPEND_ORG', 'REACTIVATE_ORG') THEN
        -- Platform SuperAdmin organization updates & lifecycle transitions
        PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Organization not found' USING ERRCODE = 'P0002';
        END IF;

        UPDATE public.organizations
        SET
            name                  = CASE WHEN p_payload ? 'name' AND nullif(p_payload->>'name', '') IS NOT NULL
                                         THEN p_payload->>'name' ELSE name END,
            code                  = CASE WHEN p_payload ? 'code' AND nullif(p_payload->>'code', '') IS NOT NULL
                                         THEN pg_catalog.upper(p_payload->>'code') ELSE code END,
            slug                  = CASE WHEN p_payload ? 'slug' AND nullif(p_payload->>'slug', '') IS NOT NULL
                                         THEN pg_catalog.lower(p_payload->>'slug') ELSE slug END,
            tier                  = CASE WHEN p_payload ? 'tier' AND nullif(p_payload->>'tier', '') IS NOT NULL
                                         THEN (p_payload->>'tier')::public.organization_tier ELSE tier END,
            status                = CASE
                                         WHEN p_operation = 'SUSPEND_ORG' THEN 'Suspended'::public.organization_status
                                         WHEN p_operation = 'REACTIVATE_ORG' THEN 'Active'::public.organization_status
                                         WHEN p_payload ? 'status' AND nullif(p_payload->>'status', '') IS NOT NULL
                                              THEN (p_payload->>'status')::public.organization_status
                                         ELSE status
                                    END,
            is_active             = CASE
                                         WHEN p_operation = 'SUSPEND_ORG' THEN false
                                         WHEN p_operation = 'REACTIVATE_ORG' THEN true
                                         WHEN p_payload ? 'is_active' AND p_payload->>'is_active' IS NOT NULL
                                              THEN (p_payload->>'is_active')::BOOLEAN
                                         ELSE is_active
                                    END,
            start_date            = CASE WHEN p_payload ? 'start_date' THEN nullif(p_payload->>'start_date', '')::TIMESTAMPTZ ELSE start_date END,
            end_date              = CASE WHEN p_payload ? 'end_date' THEN nullif(p_payload->>'end_date', '')::TIMESTAMPTZ ELSE end_date END,
            modules               = CASE WHEN p_payload ? 'modules' AND p_payload->'modules' IS NOT NULL
                                         THEN p_payload->'modules' ELSE modules END,
            primary_contact_id    = CASE WHEN p_payload ? 'primary_contact_id' THEN nullif(p_payload->>'primary_contact_id', '')::UUID ELSE primary_contact_id END,
            legal_name            = CASE WHEN p_payload ? 'legal_name' THEN nullif(p_payload->>'legal_name', '') ELSE legal_name END,
            tax_id                = CASE WHEN p_payload ? 'tax_id' THEN nullif(p_payload->>'tax_id', '') ELSE tax_id END,
            domain                = CASE WHEN p_payload ? 'domain' THEN nullif(p_payload->>'domain', '') ELSE domain END,
            logo_url              = CASE WHEN p_payload ? 'logo_url' THEN nullif(p_payload->>'logo_url', '') ELSE logo_url END,
            industry              = CASE WHEN p_payload ? 'industry' THEN nullif(p_payload->>'industry', '') ELSE industry END,
            sector                = CASE WHEN p_payload ? 'sector' AND nullif(p_payload->>'sector', '') IS NOT NULL
                                         THEN (p_payload->>'sector')::public.organization_sector ELSE sector END,
            currency              = CASE WHEN p_payload ? 'currency' AND nullif(p_payload->>'currency', '') IS NOT NULL
                                         THEN pg_catalog.upper(p_payload->>'currency') ELSE currency END,
            timezone              = CASE WHEN p_payload ? 'timezone' AND nullif(p_payload->>'timezone', '') IS NOT NULL
                                         THEN p_payload->>'timezone' ELSE timezone END,
            country_code          = CASE WHEN p_payload ? 'country_code' AND nullif(p_payload->>'country_code', '') IS NOT NULL
                                         THEN pg_catalog.upper(p_payload->>'country_code') ELSE country_code END,
            default_pay_frequency = CASE WHEN p_payload ? 'default_pay_frequency' AND nullif(p_payload->>'default_pay_frequency', '') IS NOT NULL
                                         THEN (p_payload->>'default_pay_frequency')::public.pay_frequency ELSE default_pay_frequency END,
            supported_work_modes  = CASE WHEN p_payload ? 'supported_work_modes' AND p_payload->'supported_work_modes' IS NOT NULL
                                         THEN p_payload->'supported_work_modes' ELSE supported_work_modes END,
            settings              = CASE WHEN p_payload ? 'settings' AND p_payload->'settings' IS NOT NULL
                                         THEN p_payload->'settings' ELSE settings END,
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
        -- Lock parent organization FOR UPDATE to serialize primary-entity transitions
        PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Organization not found' USING ERRCODE = 'P0002';
        END IF;

        v_is_primary := coalesce((p_payload->>'is_primary')::BOOLEAN, false);

        -- Concurrency-safe demotion of prior primary entity before inserting new primary
        IF v_is_primary THEN
            UPDATE public.organization_legal_entities
            SET is_primary = false,
                updated_at = pg_catalog.clock_timestamp()
            WHERE organization_id = p_organization_id
              AND is_primary = true;
        END IF;

        INSERT INTO public.organization_legal_entities (
            id, organization_id, legal_name, trading_name, country_code,
            registration_number, is_primary, status
        ) VALUES (
            (p_payload->>'id')::UUID,
            p_organization_id,
            p_payload->>'legal_name',
            nullif(p_payload->>'trading_name', ''),
            pg_catalog.upper(p_payload->>'country_code'),
            nullif(p_payload->>'registration_number', ''),
            v_is_primary,
            coalesce(nullif(p_payload->>'status', ''), 'Active')
        );

    ELSIF p_operation = 'UPDATE_LEGAL_ENTITY' THEN
        v_entity_uuid := (p_payload->>'id')::UUID;
        IF v_entity_uuid IS NULL THEN
            RAISE EXCEPTION 'Legal entity ID is required' USING ERRCODE = '22023';
        END IF;

        -- Lock parent organization FOR UPDATE to serialize concurrent primary switches
        PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Organization not found' USING ERRCODE = 'P0002';
        END IF;

        -- Verify entity exists in organization
        PERFORM 1 FROM public.organization_legal_entities
        WHERE id = v_entity_uuid AND organization_id = p_organization_id
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Legal entity not found in organization' USING ERRCODE = '42501';
        END IF;

        -- Demote existing primary entity atomically BEFORE promoting the target entity
        IF (p_payload ? 'is_primary') AND (p_payload->>'is_primary')::BOOLEAN = true THEN
            UPDATE public.organization_legal_entities
            SET is_primary = false,
                updated_at = pg_catalog.clock_timestamp()
            WHERE organization_id = p_organization_id
              AND is_primary = true
              AND id <> v_entity_uuid;
        END IF;

        UPDATE public.organization_legal_entities
        SET
            legal_name          = coalesce(nullif(p_payload->>'legal_name', ''), legal_name),
            trading_name        = CASE WHEN p_payload ? 'trading_name' THEN nullif(p_payload->>'trading_name', '') ELSE trading_name END,
            country_code        = coalesce(nullif(pg_catalog.upper(p_payload->>'country_code'), ''), country_code),
            registration_number = CASE WHEN p_payload ? 'registration_number' THEN nullif(p_payload->>'registration_number', '') ELSE registration_number END,
            is_primary          = CASE WHEN p_payload ? 'is_primary' THEN (p_payload->>'is_primary')::BOOLEAN ELSE is_primary END,
            status              = coalesce(nullif(p_payload->>'status', ''), status),
            updated_at          = pg_catalog.clock_timestamp()
        WHERE id = v_entity_uuid
          AND organization_id = p_organization_id;

    ELSIF p_operation = 'DELETE_LEGAL_ENTITY' THEN
        v_entity_uuid := nullif(pg_catalog.btrim(p_payload->>'id'), '')::UUID;
        IF v_entity_uuid IS NULL THEN
            RAISE EXCEPTION 'Legal entity ID is required' USING ERRCODE = '22023';
        END IF;

        PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Organization not found' USING ERRCODE = 'P0002';
        END IF;

        SELECT le.is_primary INTO v_is_primary
        FROM public.organization_legal_entities le
        WHERE le.id = v_entity_uuid
          AND le.organization_id = p_organization_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Legal entity not found in organization' USING ERRCODE = '42501';
        END IF;

        IF v_is_primary = true THEN
            RAISE EXCEPTION 'Cannot delete primary legal entity. Designate another entity as primary first.'
                USING ERRCODE = '23514';
        END IF;

        DELETE FROM public.organization_legal_entities
        WHERE id = v_entity_uuid
          AND organization_id = p_organization_id;

    ELSIF p_operation = 'UPSERT_STATUTORY_REG' THEN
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
            pg_catalog.upper(p_payload->>'country_code'),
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

    ELSIF p_operation = 'DELETE_STATUTORY_REG' THEN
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

        DELETE FROM public.organization_statutory_registrations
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

COMMIT;
