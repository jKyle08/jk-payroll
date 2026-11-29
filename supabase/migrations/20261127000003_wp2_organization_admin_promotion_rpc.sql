-- ==============================================================================
-- JK-PAYROLL / PAYPULSE: WP-2 — DEDICATED ORGANIZATION ADMIN PROMOTION WORKFLOW
-- Migration: 20261127000003_wp2_organization_admin_promotion_rpc.sql
--
-- Scope (Authorized WP-2 Only — PO-DEC-05 Option A & PO-DEC-05b):
--   1. Seed canonical 'ORGANIZATION_ADMIN_ASSIGNED' event in
--      public.audit_event_catalog (idempotent ON CONFLICT DO NOTHING).
--   2. Create dedicated owner-only SECURITY DEFINER RPC:
--      public.rpc_assign_organization_admin(UUID, UUID, UUID, UUID, INET DEFAULT NULL)
--      - Enforces PO-DEC-05 Option A & PO-DEC-05b in PostgreSQL:
--        * Rejects direct client (anon/authenticated) invocation (42501).
--        * Actor must be an active, non-SuperAdmin, verified organization owner
--          (organization_members.is_owner = true, is_active = true).
--        * Rejects ORG_ADMIN, regular member, non-member, inactive actor,
--          Platform SuperAdmin actor, and self-promotion (42501).
--        * Target must be an active, non-owner, non-SuperAdmin member of the
--          same active/unexpired organization with a valid active department
--          lineage.
--        * Target role must be an active, tenant-owned CUSTOM ORG_ADMIN role
--          (normalize_organization_role_code IN ('ORGADMIN', 'ORGANIZATIONADMIN')).
--        * Acquires strict deadlock-free lock order (Lock Matrix §4.3 Row 4):
--          L1 organizations FOR SHARE -> L2 departments FOR SHARE ->
--          L3 roles FOR SHARE -> L4 organization_members ascending user_id
--          (owner FOR SHARE, target FOR UPDATE) -> L5b target user_roles FOR UPDATE.
--        * Performs post-lock context & lineage drift checks (SQLSTATE 40001).
--        * Uses transaction-bound private.rpc_role_promotion_claims
--          (rpc_name = 'rpc_assign_organization_admin') and
--          private.rpc_audit_claims, consumed atomically by
--          public.enforce_organization_role_assignment() and cleaned up before commit.
--        * Never sets is_owner = true, never transfers ownership, never
--          modifies the owner's membership or role.
--        * Enqueues public.auth_invalidation_outbox and writes an immutable
--          public.audit_logs record atomically within the same transaction.
--        * Applies READ-01 (standard SQL coalesce without pg_catalog.) and
--          preserves READ-02 (SuperAdmin support-session writes disabled).
--
-- Explicitly Preserved (Unchanged):
--   - public.enforce_organization_role_assignment() & owner-protection triggers
--   - public.rpc_assign_user_role() (permanently rejects ORG_ADMIN; Option B rejected)
--   - public.audit_logs immutability & WP-1 RLS policies
--   - public.support_access_sessions READ-02 lockdown
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. SEED CANONICAL AUDIT EVENT CATALOG ENTRY FOR ORG_ADMIN PROMOTION
-- ------------------------------------------------------------------------------
INSERT INTO public.audit_event_catalog (event_code, category, default_action, description)
VALUES (
    'ORGANIZATION_ADMIN_ASSIGNED',
    'RBAC',
    'UPDATE',
    'Existing active organization member promoted to ORG_ADMIN by verified organization owner via rpc_assign_organization_admin'
)
ON CONFLICT (event_code) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 2. DEDICATED OWNER-ONLY RPC: public.rpc_assign_organization_admin()
--    Phase 1 (v1, Pre-Delegation; Reconciled with Lock Matrix §4.3 Row 4,
--    PO-DEC-05 Option A, PO-DEC-05b, READ-01, READ-02, READ-03)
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
    -- PO-DEC-05b (APPROVED 2026-11-27): Verified owner may promote an eligible
    -- active same-org non-owner, non-SuperAdmin member to ORG_ADMIN.
    v_allow_nonowner_target CONSTANT BOOLEAN := true;
BEGIN
    -- 1. Defense-in-depth invocation guard (blocks direct PostgREST anon/authenticated calls)
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged RPC is prohibited'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Required parameter validation
    IF p_organization_id IS NULL
       OR p_target_user_id IS NULL
       OR p_role_id IS NULL
       OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'Organization ID, target user ID, role ID, and actor ID are required'
            USING ERRCODE = '22023';
    END IF;

    -- 3. Verify active non-SuperAdmin actor profile (READ-02: SuperAdmin support writes disabled)
    SELECT p.is_super_admin, coalesce(p.full_name, p.email), p.email
    INTO v_actor_is_super, v_actor_name, v_actor_email
    FROM public.profiles p
    WHERE p.id = p_actor_id
      AND p.is_active = true;
    IF NOT FOUND OR v_actor_is_super THEN
        RAISE EXCEPTION 'Only an active organization owner may invoke rpc_assign_organization_admin'
            USING ERRCODE = '42501';
    END IF;

    -- 4. Self-promotion prohibition at database boundary
    IF p_actor_id = p_target_user_id THEN
        RAISE EXCEPTION 'Users cannot assign roles to themselves'
            USING ERRCODE = '42501';
    END IF;

    -- 5. Verify actor's active organization owner membership from trusted database state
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

    -- 6. Verify target profile exists, is active, and is NOT a Platform SuperAdmin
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

    -- 7. Verify target is an active, non-owner member of the same organization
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

    -- 8. Validate active department lineages for owner and target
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

    -- 9. Strict Lock Order (Lock Matrix §4.3 Row 4)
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

    -- 10. Post-lock actor & target context + lineage drift checks (SQLSTATE 40001)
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

    -- 11. Validate target role is strictly an active, tenant-owned CUSTOM ORG_ADMIN role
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

    -- 12. Idempotency & membership-role consistency check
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

    -- Resolve actor role/department display metadata for audit attribution
    SELECT r.name INTO v_actor_role_name FROM public.roles r WHERE r.id = v_cur_role_id;
    SELECT d.name INTO v_actor_dept_name FROM public.departments d WHERE d.id = v_cur_dept_id;

    -- 13. Transaction-bound audit & promotion claims (consumed one-time by trigger)
    INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name)
    VALUES (v_txid, 'user_roles', 'rpc_assign_organization_admin')
    ON CONFLICT (txid, table_name) DO NOTHING;

    INSERT INTO private.rpc_role_promotion_claims (
        txid, organization_id, actor_user_id, target_user_id, target_role_id, rpc_name
    ) VALUES (
        v_txid, p_organization_id, p_actor_id, p_target_user_id, p_role_id, 'rpc_assign_organization_admin'
    );

    -- WRITE 1: organization_members FIRST (consumes om_consumed; never mutates is_owner)
    UPDATE public.organization_members
    SET role_id = p_role_id,
        auth_version = auth_version + 1,
        updated_at = pg_catalog.clock_timestamp()
    WHERE organization_id = p_organization_id
      AND user_id = p_target_user_id
      AND is_owner = false;

    -- WRITE 2: user_roles SECOND (consumes ur_consumed exactly once; UPDATE-then-INSERT
    -- avoids PostgreSQL firing both BEFORE INSERT and BEFORE UPDATE on ON CONFLICT DO UPDATE)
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

    -- Clean up consumed transaction-bound claims
    DELETE FROM private.rpc_role_promotion_claims
    WHERE txid = v_txid
      AND organization_id = p_organization_id
      AND target_user_id = p_target_user_id
      AND target_role_id = p_role_id;

    DELETE FROM private.rpc_audit_claims
    WHERE txid = v_txid
      AND table_name = 'user_roles';

    -- 14. Final cross-table consistency & non-ownership invariant verification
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

    -- 15. Enqueue auth invalidation outbox event
    INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
    VALUES (p_organization_id, 'ORGANIZATION_ADMIN_ASSIGNED', 'USER', p_target_user_id);

    -- 16. Write immutable audit log record atomically within the same transaction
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

COMMIT;
