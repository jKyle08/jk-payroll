-- ==============================================================================
-- JK-PAYROLL (PAYPULSE) — P5.6B.7A (WP-A): SECURITY DEFINER SEARCH PATH HARDENING
-- Migration: 20261204000001_harden_security_definer_search_paths.sql
-- Finding: PG17-FN-01 (Medium / P1)
--
-- Scope:
--   Hardens the 7 older PL/pgSQL SECURITY DEFINER functions that retained
--   `pg_temp` in their search_path, plus their 2 transitive SQL helper
--   dependencies (`public.is_active_org_admin_for_user` and
--   `public.normalize_organization_role_code`), to the canonical PayPulse
--   `SET search_path = pg_catalog` standard with 100% explicit schema
--   qualification and preserved signatures, ownership, grants, and behavior.
--
--   1. public.create_organization_onboarding_invitation(UUID, TEXT, TEXT)
--   2. public.create_organization_member_invitation(UUID, UUID, TEXT, UUID, UUID, TEXT)
--   3. public.enforce_member_invitation_role_eligibility()
--   4. public.fn_sync_organization_active_status()
--   5. public.prevent_assigned_role_identity_or_scope_change()
--   6. public.reject_superadmin_role_assignment()
--   7. public.reject_superadmin_role_code_with_assignments()
--   8. public.is_active_org_admin_for_user(UUID, UUID)          [transitive SQL helper]
--   9. public.normalize_organization_role_code(TEXT)            [transitive SQL helper]
--
-- READ-01 Compliance:
--   SQL grammar keywords (`coalesce`, `nullif`, `trim`, etc.) are never prefixed
--   with `pg_catalog.`; `pg_catalog.btrim(...)` is used for whitespace trimming.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. TRANSITIVE HELPER: public.is_active_org_admin_for_user(UUID, UUID)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_org_admin_for_user(
    p_user_id UUID,
    p_org_id  UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.organizations o ON o.id = p_org_id
        WHERE p.id = p_user_id
          AND p.is_active = true
          AND p.is_super_admin = true
          AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp())
    ) OR EXISTS (
        SELECT 1
        FROM public.organization_members om
        JOIN public.organizations o ON o.id = om.organization_id
        JOIN public.profiles p ON p.id = om.user_id
        WHERE om.user_id = p_user_id
          AND om.organization_id = p_org_id
          AND om.is_active = true
          AND p.is_active = true
          AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp())
          AND (
              om.is_owner = true
              OR (p.organization_id = p_org_id AND p.is_organization_admin = true)
              OR EXISTS (
                  SELECT 1
                  FROM public.user_roles ur
                  JOIN public.roles r ON r.id = ur.role_id
                  WHERE ur.organization_id = p_org_id
                    AND ur.user_id = p_user_id
                    AND r.is_active = true
                    AND r.role_type = 'SYSTEM'
                    AND r.organization_id IS NULL
                    AND pg_catalog.upper(r.code) IN ('TENANT_ADMIN', 'ORGANIZATION_ADMIN', 'ORG_ADMIN', 'ADMIN')
              )
              OR EXISTS (
                  SELECT 1
                  FROM public.roles r
                  WHERE r.id = om.role_id
                    AND r.is_active = true
                    AND r.role_type = 'SYSTEM'
                    AND r.organization_id IS NULL
                    AND pg_catalog.upper(r.code) IN ('TENANT_ADMIN', 'ORGANIZATION_ADMIN', 'ORG_ADMIN', 'ADMIN')
              )
          )
    );
$$;

ALTER FUNCTION public.is_active_org_admin_for_user(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_active_org_admin_for_user(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 2. TRANSITIVE HELPER: public.normalize_organization_role_code(TEXT)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalize_organization_role_code(p_code TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
    SELECT pg_catalog.regexp_replace(pg_catalog.upper(coalesce(p_code, '')), '[[:space:]_-]+', '', 'g');
$$;

ALTER FUNCTION public.normalize_organization_role_code(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.normalize_organization_role_code(TEXT) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. FUNCTION 1/7: public.create_organization_onboarding_invitation
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_organization_onboarding_invitation(
    p_actor_id      UUID,
    p_invited_email TEXT,
    p_token_hash    TEXT
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_expires TIMESTAMPTZ := pg_catalog.clock_timestamp() + INTERVAL '24 hours';
BEGIN
    IF p_actor_id IS NULL OR p_invited_email IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Invalid onboarding invitation request' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = p_actor_id
          AND p.is_active = true
          AND p.is_super_admin = true
    ) THEN
        RAISE EXCEPTION 'Only an active SuperAdmin may issue organization onboarding links'
            USING ERRCODE = '42501';
    END IF;

    -- New issuance for the same address invalidates any older unredeemed link.
    DELETE FROM public.organization_onboarding_invitations
    WHERE pg_catalog.lower(invited_email) = pg_catalog.lower(pg_catalog.btrim(p_invited_email))
      AND redeemed_at IS NULL;

    INSERT INTO public.organization_onboarding_invitations (
        token_hash,
        invited_email,
        created_by,
        expires_at
    ) VALUES (
        p_token_hash,
        pg_catalog.lower(pg_catalog.btrim(p_invited_email)),
        p_actor_id,
        v_expires
    );

    RETURN v_expires;
END;
$$;

ALTER FUNCTION public.create_organization_onboarding_invitation(UUID, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_organization_onboarding_invitation(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_organization_onboarding_invitation(UUID, TEXT, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 4. FUNCTION 2/7: public.create_organization_member_invitation
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_organization_member_invitation(
    p_actor_id        UUID,
    p_organization_id UUID,
    p_invited_email   TEXT,
    p_department_id   UUID,
    p_role_id         UUID,
    p_token_hash      TEXT
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_role    public.roles%ROWTYPE;
    v_expires TIMESTAMPTZ := pg_catalog.clock_timestamp() + INTERVAL '24 hours';
BEGIN
    IF NOT public.is_active_org_admin_for_user(p_actor_id, p_organization_id) THEN
        RAISE EXCEPTION 'Active organization administrator authority is required' USING ERRCODE = '42501';
    END IF;

    IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_invited_email IS NULL THEN
        RAISE EXCEPTION 'Invalid member invitation' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.organizations o
        WHERE o.id = p_organization_id
          AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp())
    ) THEN
        RAISE EXCEPTION 'Organization is not eligible for invitations' USING ERRCODE = '42501';
    END IF;

    IF p_department_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.departments d
        WHERE d.id = p_department_id
          AND d.organization_id = p_organization_id
          AND d.is_active = true
    ) THEN
        RAISE EXCEPTION 'Department must be active and belong to the target organization' USING ERRCODE = '23514';
    END IF;

    SELECT * INTO v_role
    FROM public.roles r
    WHERE r.id = p_role_id
    FOR SHARE;

    IF NOT FOUND OR NOT v_role.is_active THEN
        RAISE EXCEPTION 'Role is missing or inactive' USING ERRCODE = '23514';
    END IF;

    IF v_role.role_type = 'SYSTEM'
       OR v_role.organization_id IS DISTINCT FROM p_organization_id
       OR pg_catalog.upper(v_role.code) IN ('TENANT_ADMIN', 'ORGANIZATION_ADMIN', 'ORG_ADMIN', 'ADMIN', 'SUPER_ADMIN') THEN
        RAISE EXCEPTION 'Organization administrators cannot invite privileged or out-of-organization roles'
            USING ERRCODE = '42501';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM auth.users u
        JOIN public.organization_members om
          ON om.user_id = u.id
         AND om.organization_id = p_organization_id
        WHERE pg_catalog.lower(u.email) = pg_catalog.lower(pg_catalog.btrim(p_invited_email))
    ) THEN
        RAISE EXCEPTION 'User already has an active membership in this organization' USING ERRCODE = '23505';
    END IF;

    DELETE FROM public.organization_member_invitations
    WHERE organization_id = p_organization_id
      AND pg_catalog.lower(invited_email) = pg_catalog.lower(pg_catalog.btrim(p_invited_email))
      AND redeemed_at IS NULL;

    INSERT INTO public.organization_member_invitations (
        token_hash,
        organization_id,
        invited_email,
        department_id,
        role_id,
        created_by,
        expires_at
    ) VALUES (
        p_token_hash,
        p_organization_id,
        pg_catalog.lower(pg_catalog.btrim(p_invited_email)),
        p_department_id,
        p_role_id,
        p_actor_id,
        v_expires
    );

    RETURN v_expires;
END;
$$;

ALTER FUNCTION public.create_organization_member_invitation(UUID, UUID, TEXT, UUID, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_organization_member_invitation(UUID, UUID, TEXT, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_organization_member_invitation(UUID, UUID, TEXT, UUID, UUID, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 5. FUNCTION 3/7: public.enforce_member_invitation_role_eligibility
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_member_invitation_role_eligibility()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    IF NOT private.is_assignable_organization_role(NEW.role_id, NEW.organization_id) THEN
        RAISE EXCEPTION 'Invitations require an active, same-organization custom role that is not protected'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_member_invitation_role_eligibility() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_member_invitation_role_eligibility() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 6. FUNCTION 4/7: public.fn_sync_organization_active_status
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_sync_organization_active_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    NEW.is_active := (NEW.status = 'Active');
    NEW.updated_at := pg_catalog.clock_timestamp();
    RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_sync_organization_active_status() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_sync_organization_active_status() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 7. FUNCTION 5/7: public.prevent_assigned_role_identity_or_scope_change
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_assigned_role_identity_or_scope_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_has_assignments BOOLEAN;
    v_old_code TEXT := public.normalize_organization_role_code(OLD.code);
    v_new_code TEXT := public.normalize_organization_role_code(NEW.code);
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM public.user_roles ur WHERE ur.role_id = OLD.id
        UNION ALL
        SELECT 1 FROM public.organization_members om WHERE om.role_id = OLD.id
    ) INTO v_has_assignments;

    IF v_has_assignments AND (
        NEW.organization_id IS DISTINCT FROM OLD.organization_id
        OR NEW.role_type IS DISTINCT FROM OLD.role_type
    ) THEN
        RAISE EXCEPTION 'Role organization scope/type cannot change while assignments reference it'
            USING ERRCODE = '42501';
    END IF;

    IF v_has_assignments AND v_new_code IS DISTINCT FROM v_old_code
       AND (
           v_new_code IN ('SUPERADMIN', 'PLATFORMSUPERADMIN', 'TENANTADMIN',
                          'ORGANIZATIONADMIN', 'ORGADMIN', 'ADMIN')
           OR v_old_code IN ('SUPERADMIN', 'PLATFORMSUPERADMIN', 'TENANTADMIN',
                             'ORGANIZATIONADMIN', 'ORGADMIN', 'ADMIN')
       ) THEN
        RAISE EXCEPTION 'Protected role identity cannot change while assignments reference it'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.prevent_assigned_role_identity_or_scope_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.prevent_assigned_role_identity_or_scope_change() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 8. FUNCTION 6/7: public.reject_superadmin_role_assignment
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reject_superadmin_role_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_role_id   UUID;
    v_role_code TEXT;
BEGIN
    v_role_id := NEW.role_id;

    SELECT pg_catalog.upper(pg_catalog.btrim(r.code)) INTO v_role_code
    FROM public.roles r
    WHERE r.id = v_role_id
    FOR SHARE;

    IF v_role_code IN ('SUPER_ADMIN', 'SUPERADMIN', 'PLATFORM_SUPER_ADMIN') THEN
        RAISE EXCEPTION 'Platform SuperAdmin authority is stored in profiles.is_super_admin and cannot be assigned as an organization role'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.reject_superadmin_role_assignment() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reject_superadmin_role_assignment() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 9. FUNCTION 7/7: public.reject_superadmin_role_code_with_assignments
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reject_superadmin_role_code_with_assignments()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    IF pg_catalog.upper(pg_catalog.btrim(NEW.code)) IN ('SUPER_ADMIN', 'SUPERADMIN', 'PLATFORM_SUPER_ADMIN')
       AND pg_catalog.upper(pg_catalog.btrim(OLD.code)) NOT IN ('SUPER_ADMIN', 'SUPERADMIN', 'PLATFORM_SUPER_ADMIN')
       AND (
           EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.role_id = NEW.id)
           OR EXISTS (SELECT 1 FROM public.organization_members om WHERE om.role_id = NEW.id)
       ) THEN
        RAISE EXCEPTION 'A role with existing assignments cannot be changed into a platform SuperAdmin role'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

ALTER FUNCTION public.reject_superadmin_role_code_with_assignments() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reject_superadmin_role_code_with_assignments() FROM PUBLIC, anon, authenticated;

COMMIT;
