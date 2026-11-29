-- ==============================================================================
-- JK-PAYROLL / PAYPULSE: UNIT 2 — CORE RBAC SQL (STAGING/CI VALIDATION ONLY)
-- Migration: 20261126000002_unit2_core_rbac_staging_validation.sql
--
-- Scope (Authorized Staging/CI Compilation & Validation Only — NO PROD DEPLOY):
--   1. private.get_valid_active_department_lineage() (V7-CHAL-02, READ-01 fixed)
--   2. public.get_user_effective_permissions() Resolver v3.0 (active lineage,
--      READ-01 fixed, READ-02 operational support-session auth DISABLED)
--   3. private.rpc_onboarding_owner_claims & private.rpc_role_promotion_claims
--   4. public.enforce_organization_role_assignment() (V7-CHAL-05, READ-01 fixed,
--      READ-03 owner invariant protections across organization_members & user_roles
--      covering role updates, deletion, deactivation, and identity changes;
--      PO-DEC-05 / PO-DEC-05b preserved UNRESOLVED)
--   5. public.provision_organization_from_onboarding_invitation() (paired
--      transaction-bound onboarding owner claim + search_path = pg_catalog)
--   6. public.rpc_assign_user_role() Phase 1 v1 (V7-CHAL-03, READ-01 fixed,
--      READ-02 SuperAdmin support write DISABLED, READ-03 owner target blocked,
--      PO-DEC-05 fail-closed default preserved)
--
-- Excluded / Deferred:
--   - PO-DEC-05 Option A (rpc_assign_organization_admin) & Option B (NOT APPROVED)
--   - Unit 3 department lifecycle RPCs (READ-05)
--   - Phase 8 delegation RPCs & Resolver v3.2
--   - Operational SuperAdmin support-session authorization (READ-02)
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. ACTIVE DEPARTMENT LINEAGE HELPER (V7-CHAL-02, READ-01 FIXED)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.get_valid_active_department_lineage(
    p_organization_id UUID,
    p_dept_id         UUID
)
RETURNS UUID[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_lineage     UUID[] := ARRAY[]::UUID[];
    v_has_root    BOOLEAN := false;
    v_has_invalid BOOLEAN := false;
BEGIN
    IF p_organization_id IS NULL THEN
        RETURN NULL;
    END IF;

    -- Org-level member without department assignment is valid (empty array, distinct from NULL)
    IF p_dept_id IS NULL THEN
        RETURN ARRAY[]::UUID[];
    END IF;

    WITH RECURSIVE walk AS (
        SELECT
            d.id,
            d.parent_department_id,
            d.is_active,
            ARRAY[d.id] AS visited,
            false AS is_cycle,
            false AS missing_parent
        FROM public.departments d
        WHERE d.id = p_dept_id
          AND d.organization_id = p_organization_id

        UNION ALL

        SELECT
            p.id,
            p.parent_department_id,
            coalesce(p.is_active, false),
            CASE WHEN p.id IS NOT NULL THEN w.visited || p.id ELSE w.visited END,
            (p.id IS NOT NULL AND p.id = ANY(w.visited)),
            (p.id IS NULL)
        FROM walk w
        LEFT JOIN public.departments p
            ON p.id = w.parent_department_id
           AND p.organization_id = p_organization_id
        WHERE w.parent_department_id IS NOT NULL
          AND NOT w.is_cycle
          AND NOT w.missing_parent
    )
    SELECT
        pg_catalog.array_agg(w.id ORDER BY w.id) FILTER (WHERE w.id IS NOT NULL),
        pg_catalog.bool_or(w.id IS NOT NULL AND w.parent_department_id IS NULL AND w.is_active AND NOT w.is_cycle),
        pg_catalog.bool_or(NOT w.is_active OR w.is_cycle OR w.missing_parent)
    INTO v_lineage, v_has_root, v_has_invalid
    FROM walk w;

    IF v_lineage IS NULL
       OR pg_catalog.cardinality(v_lineage) = 0
       OR NOT coalesce(v_has_root, false)
       OR coalesce(v_has_invalid, true) THEN
        RETURN NULL;
    END IF;

    RETURN v_lineage;
END;
$$;

ALTER FUNCTION private.get_valid_active_department_lineage(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.get_valid_active_department_lineage(UUID, UUID) FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. RESOLVER v3.0: public.get_user_effective_permissions(UUID, UUID)
--    - Active department lineage validated via private.get_valid_active_department_lineage()
--    - READ-01 fixed (coalesce without invalid pg_catalog. qualification)
--    - READ-02 enforced (operational SuperAdmin support-session auth DISABLED -> returns {})
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_user_effective_permissions(
    p_organization_id UUID,
    p_user_id         UUID
)
RETURNS TEXT[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_is_super_admin     BOOLEAN := false;
    v_dept_id            UUID := NULL;
    v_is_owner           BOOLEAN := false;
    v_is_org_admin_owner BOOLEAN := false;
    v_dept_lineage       UUID[] := NULL;
    v_effective_keys     TEXT[] := ARRAY[]::TEXT[];
BEGIN
    IF p_organization_id IS NULL OR p_user_id IS NULL THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.organizations o
        WHERE o.id = p_organization_id
          AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= CURRENT_TIMESTAMP)
    ) THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    SELECT p.is_super_admin INTO v_is_super_admin
    FROM public.profiles p
    WHERE p.id = p_user_id AND p.is_active = true;
    IF NOT FOUND THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    -- READ-02: Operational SuperAdmin support-session authorization remains DISABLED.
    -- Fail closed until the same locked session is validated, used for authorization,
    -- and bound to audit attribution.
    IF v_is_super_admin THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    SELECT om.department_id, om.is_owner
    INTO v_dept_id, v_is_owner
    FROM public.organization_members om
    WHERE om.organization_id = p_organization_id
      AND om.user_id = p_user_id
      AND om.is_active = true;
    IF NOT FOUND THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    -- U2-P0-01 / ADR-004 & ADR-012 (REV8-03): Identify active tenant ORG_ADMIN or organization owner
    v_is_org_admin_owner := coalesce(v_is_owner, false) OR EXISTS (
        SELECT 1
        FROM public.user_roles ur
        JOIN public.roles r
            ON r.id = ur.role_id
           AND r.organization_id = p_organization_id
           AND r.role_type = 'CUSTOM'
           AND r.is_active = true
        WHERE ur.organization_id = p_organization_id
          AND ur.user_id = p_user_id
          AND public.normalize_organization_role_code(r.code) IN ('ORGADMIN', 'ORGANIZATIONADMIN')
    );

    -- V7-CHAL-02 / U2-P0-01: Validate complete active department lineage up to root.
    -- Non-admin, non-owner members with NULL department or inactive lineage fail closed.
    v_dept_lineage := private.get_valid_active_department_lineage(p_organization_id, v_dept_id);
    IF (v_dept_id IS NULL OR v_dept_lineage IS NULL) AND NOT v_is_org_admin_owner THEN
        RETURN ARRAY[]::TEXT[];
    END IF;

    WITH org_ceiling AS (
        SELECT ma.id AS module_action_id, ma.module_id, ma.action, ma.full_key,
               m.code AS module_code, m.category AS module_category
        FROM public.organization_modules om
        JOIN public.organization_permissions op
            ON op.organization_id = om.organization_id
           AND op.module_id = om.module_id
           AND op.is_active = true
        JOIN public.module_actions ma ON ma.id = op.module_action_id
        JOIN public.modules m ON m.id = ma.module_id AND m.is_active = true
        WHERE om.organization_id = p_organization_id
          AND om.is_active = true
    ),
    dept_ceiling AS (
        -- U2-P0-01 / ADR-004 (department_id IS NULL) & ADR-012 (inactive dept recovery):
        -- Operational actions A_ops = empty; ONLY Administration modules (A_admin) for
        -- active ORG_ADMIN / is_owner, bounded by org_ceiling, grants, and DENYs.
        SELECT oc.module_action_id
        FROM org_ceiling oc
        WHERE (v_dept_id IS NULL OR v_dept_lineage IS NULL)
          AND v_is_org_admin_owner
          AND oc.module_category = 'Administration'
        UNION
        SELECT oc.module_action_id
        FROM org_ceiling oc
        JOIN public.department_modules dm
            ON dm.organization_id = p_organization_id
           AND dm.module_id = oc.module_id
           AND dm.department_id = ANY(v_dept_lineage)
        WHERE v_dept_id IS NOT NULL
          AND v_dept_lineage IS NOT NULL
    ),
    role_grants AS (
        SELECT DISTINCT rp.module_action_id
        FROM public.user_roles ur
        JOIN public.roles r ON r.id = ur.role_id AND r.organization_id = p_organization_id AND r.is_active = true
        JOIN public.role_permissions rp ON rp.organization_id = p_organization_id AND rp.role_id = ur.role_id
        WHERE ur.organization_id = p_organization_id AND ur.user_id = p_user_id
    ),
    direct_grants AS (
        SELECT DISTINCT up.module_action_id
        FROM public.user_permissions up
        WHERE up.organization_id = p_organization_id AND up.user_id = p_user_id AND up.effect = 'GRANT'
    ),
    candidate_actions AS (
        SELECT module_action_id FROM role_grants
        UNION
        SELECT module_action_id FROM direct_grants
    ),
    user_denies_raw AS (
        SELECT up.module_action_id, ma.module_id, ma.action, ma.full_key
        FROM public.user_permissions up
        JOIN public.module_actions ma ON ma.id = up.module_action_id
        WHERE up.organization_id = p_organization_id AND up.user_id = p_user_id AND up.effect = 'DENY'
    ),
    view_denied_modules AS (
        SELECT DISTINCT module_id FROM user_denies_raw WHERE action = 'View'
    ),
    denied_action_keys AS (
        SELECT full_key FROM user_denies_raw
        UNION
        SELECT CASE
            WHEN full_key LIKE 'Organization.%' THEN 'Tenant.' || pg_catalog.substr(full_key, 14)
            WHEN full_key LIKE 'Tenant.%' THEN 'Organization.' || pg_catalog.substr(full_key, 8)
            WHEN full_key LIKE 'OrganizationModule.%' THEN 'TenantModule.' || pg_catalog.substr(full_key, 20)
            WHEN full_key LIKE 'TenantModule.%' THEN 'OrganizationModule.' || pg_catalog.substr(full_key, 14)
            ELSE full_key
        END
        FROM user_denies_raw
    ),
    authorized_actions AS (
        SELECT oc.module_action_id, oc.module_id, oc.action, oc.full_key, oc.module_code
        FROM candidate_actions ca
        JOIN dept_ceiling dc ON dc.module_action_id = ca.module_action_id
        JOIN org_ceiling oc ON oc.module_action_id = ca.module_action_id
        WHERE oc.full_key = oc.module_code || '.' || oc.action
          AND NOT EXISTS (SELECT 1 FROM denied_action_keys dak WHERE dak.full_key = oc.full_key)
          AND NOT EXISTS (SELECT 1 FROM view_denied_modules vdm WHERE vdm.module_id = oc.module_id)
    ),
    expanded_actions AS (
        SELECT full_key FROM authorized_actions
        UNION
        SELECT view_ma.full_key
        FROM authorized_actions aa
        JOIN public.module_actions view_ma
            ON view_ma.module_id = aa.module_id
           AND view_ma.action = 'View'
           AND view_ma.full_key = aa.module_code || '.View'
        JOIN dept_ceiling dc ON dc.module_action_id = view_ma.id
        JOIN org_ceiling oc ON oc.module_action_id = view_ma.id
        WHERE aa.action IN ('Add', 'Edit', 'Delete', 'Approval.Create', 'Approve')
          AND NOT EXISTS (SELECT 1 FROM denied_action_keys dak WHERE dak.full_key = view_ma.full_key)
          AND NOT EXISTS (SELECT 1 FROM view_denied_modules vdm WHERE vdm.module_id = aa.module_id)
    )
    SELECT coalesce(pg_catalog.array_agg(DISTINCT full_key ORDER BY full_key), ARRAY[]::TEXT[])
    INTO v_effective_keys
    FROM expanded_actions;

    RETURN v_effective_keys;
END;
$$;

ALTER FUNCTION public.get_user_effective_permissions(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_user_effective_permissions(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_effective_permissions(UUID, UUID) TO service_role;

-- ------------------------------------------------------------------------------
-- 3. TRANSACTION-BOUND ONBOARDING & PROMOTION CLAIM TABLES (V7-CHAL-05)
-- ------------------------------------------------------------------------------
CREATE UNLOGGED TABLE IF NOT EXISTS private.rpc_onboarding_owner_claims (
    txid            xid8 NOT NULL,
    organization_id UUID NOT NULL,
    owner_user_id   UUID NOT NULL,
    target_role_id  UUID NOT NULL,
    invitation_id   UUID NOT NULL,
    rpc_name        TEXT NOT NULL CHECK (rpc_name = 'provision_organization_from_onboarding_invitation'),
    om_consumed     BOOLEAN NOT NULL DEFAULT false,
    ur_consumed     BOOLEAN NOT NULL DEFAULT false,
    claimed_at      TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (txid, organization_id, owner_user_id, target_role_id)
);

REVOKE ALL ON TABLE private.rpc_onboarding_owner_claims FROM PUBLIC, anon, authenticated, service_role;

CREATE UNLOGGED TABLE IF NOT EXISTS private.rpc_role_promotion_claims (
    txid            xid8 NOT NULL,
    organization_id UUID NOT NULL,
    actor_user_id   UUID NOT NULL,
    target_user_id  UUID NOT NULL,
    target_role_id  UUID NOT NULL,
    rpc_name        TEXT NOT NULL CHECK (rpc_name IN ('rpc_assign_organization_admin', 'rpc_assign_user_role')),
    om_consumed     BOOLEAN NOT NULL DEFAULT false,
    ur_consumed     BOOLEAN NOT NULL DEFAULT false,
    claimed_at      TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (txid, organization_id, target_user_id, target_role_id),
    CONSTRAINT chk_promo_claim_no_self CHECK (actor_user_id <> target_user_id)
);

REVOKE ALL ON TABLE private.rpc_role_promotion_claims FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. HARDENED public.enforce_organization_role_assignment()
--    - V7-CHAL-05: Transaction-bound onboarding & promotion claims
--    - READ-01: Invalid pg_catalog.coalesce fixed to coalesce
--    - READ-03: Owner invariant protections across organization_members AND
--      user_roles covering role updates, deletion, deactivation, and identity
--      changes (without deciding PO-DEC-05/05b or inventing owner transfer)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_organization_role_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_txid               xid8 := pg_catalog.pg_current_xact_id();
    v_role               public.roles%ROWTYPE;
    v_code               TEXT;
    v_actor_role         TEXT := coalesce(auth.role(), 'anon');
    v_claim_consumed     BOOLEAN := false;
    v_is_existing_owner  BOOLEAN := false;
    v_old_is_owner       BOOLEAN := false;
    v_new_is_owner       BOOLEAN := false;
    v_new_is_active      BOOLEAN := false;
    -- PO-DEC-05 UNRESOLVED — fail-closed default; neither Option A nor Option B RPC is enabled.
    v_allowed_promo_rpc  CONSTANT TEXT := 'rpc_assign_organization_admin';
BEGIN
    -- =========================================================================
    -- 1. READ-03: OWNER & ATTRIBUTION PROTECTIONS (DELETE & UPDATE)
    --    - Unconditional organization_id & user_id immutability on UPDATE (REV8-01)
    --    - Owner deletion, deactivation, demotion, flag-flip blocked (READ-03)
    --    - U2-P1-02: Benign non-owner updates (department_id, auth_version,
    --      updated_at, is_active) where role_id/user_id/organization_id/is_owner
    --      are unchanged return early without requiring a new promotion claim.
    -- =========================================================================
    IF TG_TABLE_NAME = 'organization_members' THEN
        IF TG_OP = 'DELETE' THEN
            v_old_is_owner := coalesce((pg_catalog.to_jsonb(OLD)->>'is_owner')::BOOLEAN, false);
            IF v_old_is_owner THEN
                RAISE EXCEPTION 'Organization owner membership cannot be deleted (READ-03)'
                    USING ERRCODE = '42501';
            END IF;
            RETURN OLD;
        END IF;

        IF TG_OP = 'UPDATE' THEN
            v_old_is_owner  := coalesce((pg_catalog.to_jsonb(OLD)->>'is_owner')::BOOLEAN, false);
            v_new_is_owner  := coalesce((pg_catalog.to_jsonb(NEW)->>'is_owner')::BOOLEAN, false);
            v_new_is_active := coalesce((pg_catalog.to_jsonb(NEW)->>'is_active')::BOOLEAN, false);

            -- Unconditional cross-org & identity immutability (even for service_role)
            IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
                RAISE EXCEPTION 'Organization administrators cannot move assignments across organizations (organization_id is immutable on organization_members)'
                    USING ERRCODE = '42501';
            END IF;
            IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
                RAISE EXCEPTION 'user_id is immutable on organization_members; membership reassignment to another user is prohibited'
                    USING ERRCODE = '42501';
            END IF;

            IF v_old_is_owner THEN
                IF v_new_is_owner IS DISTINCT FROM v_old_is_owner THEN
                    RAISE EXCEPTION 'Organization owner flag cannot be revoked or transferred (READ-03)'
                        USING ERRCODE = '42501';
                END IF;
                IF v_new_is_active IS DISTINCT FROM true THEN
                    RAISE EXCEPTION 'Organization owner membership cannot be deactivated (READ-03)'
                        USING ERRCODE = '42501';
                END IF;
                IF NEW.role_id IS NULL THEN
                    RAISE EXCEPTION 'Organization owner membership requires an active tenant ORG_ADMIN role (role_id cannot be NULL)'
                        USING ERRCODE = '42501';
                END IF;
                IF NEW.role_id IS DISTINCT FROM OLD.role_id THEN
                    RAISE EXCEPTION 'Organization owner role cannot be modified (READ-03)'
                        USING ERRCODE = '42501';
                END IF;
                -- Benign update on existing owner row (department_id, auth_version, updated_at)
                RETURN NEW;
            ELSE
                IF v_new_is_owner THEN
                    RAISE EXCEPTION 'Organization owner status cannot be granted via membership update (READ-03)'
                        USING ERRCODE = '42501';
                END IF;
                -- U2-P1-02: Benign update on existing non-owner membership (including ORG_ADMIN)
                -- when organization_id, user_id, is_owner, and role_id are all unchanged.
                IF NEW.role_id IS NOT DISTINCT FROM OLD.role_id THEN
                    RETURN NEW;
                END IF;
                -- Non-owner clearing role_id to NULL is allowed
                IF NEW.role_id IS NULL THEN
                    RETURN NEW;
                END IF;
            END IF;
        END IF;

        -- U2-P0-02: INSERT path — validate owner provenance BEFORE any NULL role_id early return
        IF TG_OP = 'INSERT' THEN
            v_new_is_owner := coalesce((pg_catalog.to_jsonb(NEW)->>'is_owner')::BOOLEAN, false);
            IF v_new_is_owner THEN
                IF NEW.role_id IS NULL THEN
                    RAISE EXCEPTION 'Organization owner membership requires an active tenant ORG_ADMIN role (role_id cannot be NULL)'
                        USING ERRCODE = '42501';
                END IF;
                IF v_actor_role <> 'service_role' THEN
                    RAISE EXCEPTION 'Only trusted onboarding may create an organization owner membership'
                        USING ERRCODE = '42501';
                END IF;
                IF NOT EXISTS (
                    SELECT 1 FROM private.rpc_onboarding_owner_claims oc
                    WHERE oc.txid = v_txid
                      AND oc.organization_id = NEW.organization_id
                      AND oc.owner_user_id = NEW.user_id
                      AND oc.target_role_id = NEW.role_id
                      AND oc.rpc_name = 'provision_organization_from_onboarding_invitation'
                      AND oc.om_consumed = false
                      AND oc.ur_consumed = false
                ) THEN
                    RAISE EXCEPTION 'Only trusted onboarding provisioning with a valid transaction claim may create an organization owner membership'
                        USING ERRCODE = '42501';
                END IF;
            ELSIF NEW.role_id IS NULL THEN
                -- Non-owner membership with NULL role_id allowed (e.g., pending assignment)
                RETURN NEW;
            END IF;
        END IF;

    ELSIF TG_TABLE_NAME = 'user_roles' THEN
        IF TG_OP = 'DELETE' THEN
            SELECT EXISTS (
                SELECT 1 FROM public.organization_members om
                WHERE om.organization_id = OLD.organization_id
                  AND om.user_id = OLD.user_id
                  AND om.is_owner = true
            ) INTO v_is_existing_owner;
            IF v_is_existing_owner THEN
                RAISE EXCEPTION 'Organization owner role assignment cannot be deleted (READ-03)'
                    USING ERRCODE = '42501';
            END IF;
            RETURN OLD;
        END IF;

        IF TG_OP = 'UPDATE' THEN
            IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
                RAISE EXCEPTION 'Organization administrators cannot move assignments across organizations (organization_id is immutable on user_roles)'
                    USING ERRCODE = '42501';
            END IF;
            IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
                RAISE EXCEPTION 'user_id is immutable on user_roles; role reassignment to another user is prohibited'
                    USING ERRCODE = '42501';
            END IF;

            SELECT EXISTS (
                SELECT 1 FROM public.organization_members om
                WHERE om.organization_id = OLD.organization_id
                  AND om.user_id = OLD.user_id
                  AND om.is_owner = true
            ) INTO v_is_existing_owner;
            IF v_is_existing_owner AND NEW.role_id IS DISTINCT FROM OLD.role_id THEN
                RAISE EXCEPTION 'Organization owner role assignment or identity cannot be modified (READ-03)'
                    USING ERRCODE = '42501';
            END IF;

            -- Benign metadata update on user_roles when org, user, and role are unchanged
            IF NEW.role_id IS NOT DISTINCT FROM OLD.role_id THEN
                RETURN NEW;
            END IF;
        END IF;
    END IF;

    SELECT r.* INTO v_role
    FROM public.roles r
    WHERE r.id = NEW.role_id
    FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Assigned role does not exist' USING ERRCODE = '23503';
    END IF;

    v_code := public.normalize_organization_role_code(v_role.code);

    -- Platform SuperAdmin codes are unconditionally blocked on tenant tables (even with any claim)
    IF v_code IN ('SUPERADMIN', 'PLATFORMSUPERADMIN') THEN
        RAISE EXCEPTION 'Protected role codes cannot be assigned: Platform SuperAdmin roles are forbidden on organization tables'
            USING ERRCODE = '42501';
    END IF;

    -- Tenant-scoped ORG_ADMIN family: permitted ONLY via:
    --   Path A: Transaction-bound initial onboarding claim (TG_OP = 'INSERT' ONLY)
    --   Path B: Transaction-bound, single-path RPC promotion claim (one-time consumed)
    -- Direct unclaimed service_role INSERT or UPDATE is UNCONDITIONALLY REJECTED (V7-CHAL-05).
    IF v_code IN ('ORGADMIN', 'ORGANIZATIONADMIN', 'TENANTADMIN', 'ADMIN') THEN
        IF v_role.role_type = 'CUSTOM'
           AND v_role.organization_id = NEW.organization_id
           AND v_role.is_active = true
           AND EXISTS (
               SELECT 1 FROM public.profiles p
               WHERE p.id = NEW.user_id AND p.is_active = true AND p.is_super_admin = false
           ) THEN

            -- Path A: Initial Owner Onboarding ONLY (TG_OP = 'INSERT' + rpc_onboarding_owner_claims)
            IF TG_OP = 'INSERT' AND v_code IN ('ORGADMIN', 'ORGANIZATIONADMIN') THEN
                IF TG_TABLE_NAME = 'organization_members' THEN
                    IF v_new_is_owner THEN
                        UPDATE private.rpc_onboarding_owner_claims oc
                        SET om_consumed = true
                        WHERE oc.txid = v_txid
                          AND oc.organization_id = NEW.organization_id
                          AND oc.owner_user_id = NEW.user_id
                          AND oc.target_role_id = NEW.role_id
                          AND oc.rpc_name = 'provision_organization_from_onboarding_invitation'
                          AND oc.om_consumed = false
                          AND oc.ur_consumed = false;
                        v_claim_consumed := FOUND;
                    END IF;
                ELSIF TG_TABLE_NAME = 'user_roles' THEN
                    IF EXISTS (
                        SELECT 1 FROM public.organization_members om
                        WHERE om.organization_id = NEW.organization_id
                          AND om.user_id = NEW.user_id
                          AND om.role_id = NEW.role_id
                          AND om.is_owner = true
                          AND om.is_active = true
                    ) THEN
                        UPDATE private.rpc_onboarding_owner_claims oc
                        SET ur_consumed = true
                        WHERE oc.txid = v_txid
                          AND oc.organization_id = NEW.organization_id
                          AND oc.owner_user_id = NEW.user_id
                          AND oc.target_role_id = NEW.role_id
                          AND oc.rpc_name = 'provision_organization_from_onboarding_invitation'
                          AND oc.om_consumed = true
                          AND oc.ur_consumed = false;
                        v_claim_consumed := FOUND;
                    END IF;
                END IF;

                IF v_claim_consumed THEN
                    RETURN NEW;
                END IF;
            END IF;

            -- Path B: Kernel-verified, RPC-provenance-bound, one-time-consumed promotion claim
            IF TG_TABLE_NAME = 'organization_members' THEN
                UPDATE private.rpc_role_promotion_claims c
                SET om_consumed = true
                WHERE c.txid = v_txid
                  AND c.organization_id = NEW.organization_id
                  AND c.target_user_id = NEW.user_id
                  AND c.target_role_id = NEW.role_id
                  AND c.rpc_name = v_allowed_promo_rpc
                  AND c.actor_user_id <> NEW.user_id
                  AND c.om_consumed = false
                  AND c.ur_consumed = false;
                v_claim_consumed := FOUND;
            ELSIF TG_TABLE_NAME = 'user_roles' THEN
                IF EXISTS (
                    SELECT 1 FROM public.organization_members om
                    WHERE om.organization_id = NEW.organization_id
                      AND om.user_id = NEW.user_id
                      AND om.role_id = NEW.role_id
                      AND om.is_active = true
                ) THEN
                    UPDATE private.rpc_role_promotion_claims c
                    SET ur_consumed = true
                    WHERE c.txid = v_txid
                      AND c.organization_id = NEW.organization_id
                      AND c.target_user_id = NEW.user_id
                      AND c.target_role_id = NEW.role_id
                      AND c.rpc_name = v_allowed_promo_rpc
                      AND c.actor_user_id <> NEW.user_id
                      AND c.om_consumed = true
                      AND c.ur_consumed = false;
                    v_claim_consumed := FOUND;
                END IF;
            END IF;

            IF v_claim_consumed THEN
                RETURN NEW;
            END IF;
        END IF;

        RAISE EXCEPTION 'Protected role codes cannot be assigned through organization role management'
            USING ERRCODE = '42501';
    END IF;

    -- U2-P0-02: Block creating or updating is_owner = true with a non-ORG_ADMIN role (e.g. EMPLOYEE)
    IF TG_TABLE_NAME = 'organization_members' AND v_new_is_owner THEN
        RAISE EXCEPTION 'Organization owner membership must retain the tenant ORG_ADMIN role'
            USING ERRCODE = '42501';
    END IF;

    -- Standard custom role checks
    IF v_role.role_type <> 'CUSTOM'
       OR v_role.organization_id IS DISTINCT FROM NEW.organization_id
       OR NOT v_role.is_active THEN
        RAISE EXCEPTION 'Role must be active, custom, and scoped to the assignment organization'
            USING ERRCODE = '23514';
    END IF;

    IF TG_TABLE_NAME = 'user_roles'
       AND NOT EXISTS (
           SELECT 1 FROM public.organization_members om
           WHERE om.organization_id = NEW.organization_id
             AND om.user_id = NEW.user_id
             AND om.is_active = true
       ) THEN
        RAISE EXCEPTION 'User role assignment requires active membership in the same organization'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_organization_role_assignment() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_organization_role_assignment() FROM PUBLIC, anon, authenticated, service_role;

-- U2-P0-02: Single-owner-per-organization database-level uniqueness invariant
-- Confirmed by Canonical Architecture Rev 1.2 (§4.1/§4.2, CAN-REV-T17: sole is_owner = true).
CREATE UNIQUE INDEX IF NOT EXISTS uq_organization_members_single_owner
    ON public.organization_members (organization_id)
    WHERE is_owner = true;

-- Rebind triggers to include DELETE for READ-03 owner invariant protection
DROP TRIGGER IF EXISTS trg_phase31b_organization_member_role_assignment ON public.organization_members;
CREATE TRIGGER trg_phase31b_organization_member_role_assignment
    BEFORE INSERT OR UPDATE OR DELETE ON public.organization_members
    FOR EACH ROW EXECUTE FUNCTION public.enforce_organization_role_assignment();

DROP TRIGGER IF EXISTS trg_phase31b_user_role_assignment ON public.user_roles;
CREATE TRIGGER trg_phase31b_user_role_assignment
    BEFORE INSERT OR UPDATE OR DELETE ON public.user_roles
    FOR EACH ROW EXECUTE FUNCTION public.enforce_organization_role_assignment();

-- ------------------------------------------------------------------------------
-- 5. PAIRED ONBOARDING PROVISIONER: public.provision_organization_from_onboarding_invitation()
--    - Hardened to OWNER TO postgres, SET search_path = pg_catalog
--    - Inserts & cleans up transaction-bound private.rpc_onboarding_owner_claims
--    - Populates public.organization_permissions for licensed modules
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

    -- 1. Insert Organization
    INSERT INTO public.organizations (
        name, code, slug, legal_name, tax_id, industry, domain, sector, tier,
        status, start_date, end_date, currency, timezone, country_code,
        default_pay_frequency, supported_work_modes, statutory_ids, settings, modules,
        primary_contact_id, created_by
    ) VALUES (
        pg_catalog.btrim(p_organization->>'name'), v_code,
        coalesce(nullif(pg_catalog.btrim(p_organization->>'slug'), ''), pg_catalog.lower(pg_catalog.regexp_replace(v_code, '[^a-z0-9]+', '-', 'g'))),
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
-- 6. public.rpc_assign_user_role() — Phase 1 (v1, Pre-Delegation)
--    - READ-01 fixed (coalesce without invalid pg_catalog. qualification)
--    - READ-02 enforced (SuperAdmin support-session write authorization DISABLED)
--    - READ-03 enforced (organization owner target role modification BLOCKED)
--    - PO-DEC-05 / PO-DEC-05b preserved UNRESOLVED (fail-closed default)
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
    -- 1. Direct client execution guard
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged RPC is prohibited' USING ERRCODE = '42501';
    END IF;

    -- 2. Verify active actor profile
    SELECT p.is_super_admin, coalesce(p.full_name, p.email), p.email,
           CASE WHEN p.is_super_admin THEN 'SUPER_ADMIN'
                WHEN p.is_organization_admin THEN 'ADMIN' ELSE 'USER' END
    INTO v_actor_is_super, v_actor_name, v_actor_email, v_actor_type
    FROM public.profiles p WHERE p.id = p_actor_id AND p.is_active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Actor not found or inactive' USING ERRCODE = '42501'; END IF;

    -- READ-02: Operational SuperAdmin support-session write authorization remains DISABLED.
    IF v_actor_is_super THEN
        RAISE EXCEPTION 'Operational SuperAdmin support-session write authorization is disabled (READ-02)'
            USING ERRCODE = '42501';
    END IF;

    -- 3. Self-assignment prohibition at database boundary
    IF p_actor_id = p_target_user_id THEN
        RAISE EXCEPTION 'Users cannot assign roles to themselves' USING ERRCODE = '42501';
    END IF;

    -- 4. Pre-read actor & target memberships + active department lineages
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

    -- L1: Organization FOR SHARE
    PERFORM 1 FROM public.organizations o
    WHERE o.id = p_organization_id AND o.status = 'Active'
      AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp()) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Organization inactive or expired' USING ERRCODE = '42501'; END IF;

    -- L2: Departments FOR SHARE (ascending UUID)
    IF pg_catalog.cardinality(v_dept_ids_to_lock) > 0 THEN
        PERFORM 1 FROM public.departments d
        WHERE d.organization_id = p_organization_id AND d.id = ANY(v_dept_ids_to_lock)
        ORDER BY d.id ASC FOR SHARE;
    END IF;

    -- L3: Roles FOR SHARE (ascending UUID)
    PERFORM 1 FROM public.roles r
    WHERE r.id = ANY(v_role_ids_to_lock)
      AND (r.organization_id = p_organization_id OR (r.role_type = 'SYSTEM' AND r.organization_id IS NULL))
    ORDER BY r.id ASC FOR SHARE;

    -- L4: Lock actor (FOR SHARE) and target (FOR UPDATE) in ascending user_id order
    IF p_actor_id < p_target_user_id THEN
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_target_user_id FOR UPDATE;
        PERFORM 1 FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
    END IF;

    -- L5b: Lock target user_roles FOR UPDATE
    PERFORM 1 FROM public.user_roles ur
    WHERE ur.organization_id = p_organization_id AND ur.user_id = p_target_user_id
    FOR UPDATE;

    -- Post-lock actor & target context + active ancestor-lineage drift checks (40001)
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

    -- READ-03: Organization owner role cannot be modified through rpc_assign_user_role
    IF v_cur_target_is_owner THEN
        RAISE EXCEPTION 'Organization owner role cannot be modified through rpc_assign_user_role (READ-03)'
            USING ERRCODE = '42501';
    END IF;

    v_postlock_target_lin := private.get_valid_active_department_lineage(p_organization_id, v_cur_target_dept_id);
    IF v_postlock_target_lin IS NULL OR v_postlock_target_lin IS DISTINCT FROM v_target_dept_lineage THEN
        RAISE EXCEPTION 'Concurrent target department deactivation or lineage drift; retry transaction' USING ERRCODE = '40001';
    END IF;

    -- Post-lock authoritative permission check
    v_actor_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
    IF NOT ('UserRole.Add' = ANY(v_actor_perms) OR 'UserRole.Edit' = ANY(v_actor_perms)) THEN
        RAISE EXCEPTION 'Forbidden: missing UserRole.Add/Edit' USING ERRCODE = '42501';
    END IF;

    -- Reject SYSTEM / SUPERADMIN / cross-org / inactive target roles unconditionally
    IF NOT EXISTS (
        SELECT 1 FROM public.roles r
        WHERE r.id = p_role_id AND r.organization_id = p_organization_id
          AND r.role_type = 'CUSTOM' AND r.is_active = true
          AND public.normalize_organization_role_code(r.code) NOT IN ('SUPERADMIN', 'PLATFORMSUPERADMIN')
    ) THEN
        RAISE EXCEPTION 'Target role is invalid, inactive, cross-org, or platform-reserved' USING ERRCODE = '23514';
    END IF;

    -- PO-DEC-05 FAIL-CLOSED DEFAULT (UNRESOLVED): blocks admin-role assignment in general RPC.
    IF NOT private.is_assignable_organization_role(p_role_id, p_organization_id) THEN
        RAISE EXCEPTION 'Role assignment blocked pending PO-DEC-05 / admin-role policy' USING ERRCODE = '23514';
    END IF;

    -- Idempotency check
    SELECT ur.role_id INTO v_old_role_id
    FROM public.user_roles ur WHERE ur.organization_id = p_organization_id AND ur.user_id = p_target_user_id LIMIT 1;
    IF v_old_role_id = p_role_id THEN
        RETURN pg_catalog.jsonb_build_object('success', true, 'changed', false, 'userId', p_target_user_id, 'roleId', p_role_id);
    END IF;

    v_audit_action := CASE WHEN v_old_role_id IS NULL THEN 'CREATE'::public.audit_action ELSE 'UPDATE'::public.audit_action END;
    v_event_code   := CASE WHEN v_old_role_id IS NULL THEN 'USER_ROLE_ASSIGNED' ELSE 'USER_ROLE_UPDATED' END;

    INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name)
    VALUES (v_txid, 'user_roles', 'rpc_assign_user_role') ON CONFLICT (txid, table_name) DO NOTHING;

    -- WRITE 1 (organization_members FIRST)
    UPDATE public.organization_members
    SET role_id = p_role_id, auth_version = auth_version + 1, updated_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id AND user_id = p_target_user_id;

    -- WRITE 2 (user_roles SECOND)
    INSERT INTO public.user_roles (organization_id, user_id, role_id, assigned_by)
    VALUES (p_organization_id, p_target_user_id, p_role_id, p_actor_id)
    ON CONFLICT (organization_id, user_id) DO UPDATE
        SET role_id = EXCLUDED.role_id,
            assigned_by = EXCLUDED.assigned_by,
            assigned_at = pg_catalog.clock_timestamp();

    DELETE FROM private.rpc_audit_claims WHERE txid = v_txid AND table_name = 'user_roles';

    -- Final cross-table consistency verification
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

COMMIT;
