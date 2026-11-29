-- ==============================================================================
-- JK-PAYROLL / PAYPULSE: STAGE 4B — TARGETED CORRECTIVE MIGRATION
-- Migration: 20261127000001_stage4b_correct_slug_and_acl_privileges.sql
--
-- Scope (Strictly Narrowed Remediation for Confirmed Stage 4 Findings):
--   1. FIND-S4-03: Fix fallback slug normalization order in
--      public.provision_organization_from_onboarding_invitation() so v_code is
--      lowercased BEFORE applying the [^a-z0-9]+ regular expression.
--   2. FIND-S4-01: Enforce least-privilege ACLs on public.audit_event_catalog
--      and public.auth_invalidation_outbox (plus its identity sequence) by
--      explicitly revoking inherited Supabase default table/sequence privileges
--      from PUBLIC, anon, authenticated, and service_role before granting only
--      the minimum required privileges.
--
-- Explicitly Preserved (Unchanged):
--   - public.audit_logs privileges (service_role direct INSERT preserved;
--     audit RPC cutover is NOT authorized in Stage 4b)
--   - public.support_access_sessions lockdown (READ-02 remains disabled)
--   - All RLS policies, triggers, constraints, indexes, and unrelated RPCs
--   - Onboarding authorization, idempotent redemption, and slug uniqueness
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. FIND-S4-03: CORRECT FALLBACK SLUG NORMALIZATION ORDER
--    Previous expression:
--      pg_catalog.lower(pg_catalog.regexp_replace(v_code, '[^a-z0-9]+', '-', 'g'))
--    Because v_code is uppercased first, the case-sensitive [^a-z0-9]+ regex
--    replaced uppercase letters with '-' before lowercasing (e.g. 'ACME' -> '-',
--    'BETA' -> '-', causing invalid/colliding slugs).
--    Corrected expression:
--      pg_catalog.regexp_replace(pg_catalog.lower(v_code), '[^a-z0-9]+', '-', 'g')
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
    v_inv            RECORD;
    v_email          TEXT;
    v_code           TEXT;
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

    -- Prevent platform SuperAdmin from being onboarded as an organization owner
    IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user_id AND p.is_super_admin = true) THEN
        RAISE EXCEPTION 'Platform SuperAdmin accounts cannot be onboarded as organization owners' USING ERRCODE = '42501';
    END IF;

    IF p_organization IS NULL OR nullif(pg_catalog.btrim(p_organization->>'name'), '') IS NULL
       OR nullif(pg_catalog.btrim(p_organization->>'code'), '') IS NULL THEN
        RAISE EXCEPTION 'Organization name and code are required' USING ERRCODE = '22023';
    END IF;

    v_code := pg_catalog.upper(pg_catalog.btrim(p_organization->>'code'));

    -- 1. Insert Organization (FIND-S4-03: lowercase v_code before regexp_replace)
    INSERT INTO public.organizations (
        name, code, slug, legal_name, tax_id, industry, domain, sector, tier,
        status, start_date, end_date, currency, timezone, country_code,
        default_pay_frequency, supported_work_modes, statutory_ids, settings, modules,
        primary_contact_id, created_by
    ) VALUES (
        pg_catalog.btrim(p_organization->>'name'), v_code,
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
    ) RETURNING id INTO v_org_id;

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

    -- 4. Tier 1 & Tier 2: Initialize Organization Modules, Organization Permissions, and Root Department Modules
    --    U2-P1-01: Includes canonical UserRole module so newly provisioned owner can invoke rpc_assign_user_role()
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

    -- 5. Tier 3: Instantiate Standard Role Template Catalog (Decision P-01 Option C)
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
        pg_catalog.pg_current_xact_id(), v_org_id, p_user_id, v_custom_role_id,
        v_inv.id, 'provision_organization_from_onboarding_invitation'
    );

    -- 6. Insert Organization Membership (consumes om_consumed)
    INSERT INTO public.organization_members (
        organization_id, user_id, role_id, department_id, is_owner, is_active
    ) VALUES (v_org_id, p_user_id, v_custom_role_id, v_dept_id, true, true);

    -- 7. Insert User Role Assignment (consumes ur_consumed)
    INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
    VALUES (v_org_id, p_user_id, v_custom_role_id, v_inv.created_by);

    -- Clean up consumed transaction-bound claim
    DELETE FROM private.rpc_onboarding_owner_claims
    WHERE txid = pg_catalog.pg_current_xact_id()
      AND organization_id = v_org_id
      AND owner_user_id = p_user_id
      AND target_role_id = v_custom_role_id;

    -- 8. Mark Invitation as Redeemed
    UPDATE public.organization_onboarding_invitations
    SET redeemed_at = pg_catalog.clock_timestamp(), redeemed_by = p_user_id, organization_id = v_org_id
    WHERE id = v_inv.id;

    RETURN QUERY SELECT v_org_id, v_dept_id, p_user_id;
END;
$$;

ALTER FUNCTION public.provision_organization_from_onboarding_invitation(TEXT, UUID, JSONB, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.provision_organization_from_onboarding_invitation(TEXT, UUID, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_organization_from_onboarding_invitation(TEXT, UUID, JSONB, TEXT, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 2. FIND-S4-01: LEAST-PRIVILEGE ACL ENFORCEMENT
--    Supabase default table/sequence ACLs in schema public grant ALL to
--    anon, authenticated, and service_role upon object creation.
--    Unit 1 did not revoke ALL from service_role (or REFERENCES/TRIGGER/MAINTAIN
--    from authenticated on audit_event_catalog) before applying minimal grants.
-- ------------------------------------------------------------------------------

-- 2a. public.audit_event_catalog: immutable reference catalog (owner-managed only).
--     authenticated & service_role require SELECT only.
REVOKE ALL ON TABLE public.audit_event_catalog FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.audit_event_catalog TO authenticated, service_role;

-- 2b. public.auth_invalidation_outbox: operational delivery queue.
--     Enqueued exclusively by SECURITY DEFINER RPCs running as postgres (table owner).
--     Delivery worker (service_role) requires SELECT and UPDATE only.
--     PUBLIC, anon, and authenticated require zero table privileges.
REVOKE ALL ON TABLE public.auth_invalidation_outbox FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE ON TABLE public.auth_invalidation_outbox TO service_role;

-- 2c. public.auth_invalidation_outbox_id_seq: identity sequence used only on INSERT
--     by SECURITY DEFINER RPCs owned by postgres; revoke unintended default grants.
REVOKE ALL ON SEQUENCE public.auth_invalidation_outbox_id_seq FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
