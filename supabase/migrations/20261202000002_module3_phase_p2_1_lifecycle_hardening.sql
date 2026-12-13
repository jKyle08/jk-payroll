-- ==============================================================================
-- JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P2.1: LIFECYCLE AUTHORIZATION
-- HARDENING & ACCEPTANCE REMEDIATION
-- Migration: 20261202000002_module3_phase_p2_1_lifecycle_hardening.sql
--
-- Scope (Strictly Authorized P2.1 Remediation Only — Forward-Only):
--   1. P2.1-A (P2-REV-01): Transaction-bound, row-scoped, operation-scoped,
--      one-time-consumed lifecycle claim table private.rpc_member_lifecycle_claims
--      (REVOKE ALL from PUBLIC, anon, authenticated, service_role) +
--      private.consume_member_lifecycle_claim() + hardened
--      public.fn_guard_organization_member_lifecycle() preserving direct-DML
--      rejection for anon/authenticated/service_role while enforcing strict
--      one-time claim consumption and rejecting claim reuse, cross-row use,
--      or cross-operation use (DEACTIVATE vs REACTIVATE).
--   2. P2.1-B (P2-REV-02): Mandatory non-null p_organization_id on BOTH
--      public.rpc_deactivate_organization_member() and
--      public.rpc_reactivate_organization_member() (default removed; NULL and
--      nil-UUID rejected with SQLSTATE 22023; uniform P0002 for nonexistent
--      and cross-organization membership IDs; zero cross-tenant oracle).
--   3. P2.1-C (P2-REV-03): Complete L3 role-lock set combining both
--      organization_members.role_id and user_roles.role_id for actor and
--      target in ascending UUID order (L1->L2->L3->L4->L5b->L6).
--
-- Confirmed Product Owner Policies Preserved:
--   - Organization Owner is always an ORG_ADMIN with NO owner permission bypass.
--   - Zero automatic/default permission grants; explicit assignment only.
--   - Zero edits to historical migrations (including 20261201000001 and 20261202000001).
--   - Zero changes to public.record_audit_log() (Module 2.1 / WP3 preserved).
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. P2.1-A: PRIVATE UNFORGEABLE TRANSACTION-BOUND LIFECYCLE CLAIM TABLE
-- ------------------------------------------------------------------------------
CREATE UNLOGGED TABLE IF NOT EXISTS private.rpc_member_lifecycle_claims (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    txid            xid8 NOT NULL,
    organization_id UUID NOT NULL,
    membership_id   UUID NOT NULL,
    target_user_id  UUID NOT NULL,
    actor_id        UUID NOT NULL,
    operation       TEXT NOT NULL CHECK (operation IN ('DEACTIVATE', 'REACTIVATE')),
    rpc_name        TEXT NOT NULL CHECK (
        rpc_name IN ('rpc_deactivate_organization_member', 'rpc_reactivate_organization_member')
    ),
    consumed        BOOLEAN NOT NULL DEFAULT false,
    claimed_at      TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_rpc_member_lifecycle_claims_lookup
    ON private.rpc_member_lifecycle_claims (txid, organization_id, membership_id, operation)
    WHERE consumed = false;

REVOKE ALL ON TABLE private.rpc_member_lifecycle_claims
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE private.rpc_member_lifecycle_claims_id_seq
    FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. P2.1-A: INTERNAL ONE-TIME CLAIM CONSUMER HELPER
--    Returns:
--      'CONSUMED'        -> matching unconsumed claim atomically consumed
--      'CLAIM_MISMATCH'  -> transaction holds lifecycle claim(s), but none
--                           matches (membership_id, organization_id, user_id,
--                           operation, consumed = false) -> caller MUST reject
--      'NO_TX_CLAIMS'    -> no lifecycle claims exist in this transaction
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.consume_member_lifecycle_claim(
    p_txid            xid8,
    p_organization_id UUID,
    p_membership_id   UUID,
    p_target_user_id  UUID,
    p_operation       TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_has_any_tx_claim BOOLEAN := false;
BEGIN
    IF p_operation NOT IN ('DEACTIVATE', 'REACTIVATE') THEN
        RETURN 'CLAIM_MISMATCH';
    END IF;

    WITH matched_claim AS (
        SELECT c.id
        FROM private.rpc_member_lifecycle_claims c
        WHERE c.txid = p_txid
          AND c.organization_id = p_organization_id
          AND c.membership_id = p_membership_id
          AND c.target_user_id = p_target_user_id
          AND c.operation = p_operation
          AND c.consumed = false
          AND (
              (p_operation = 'DEACTIVATE' AND c.rpc_name = 'rpc_deactivate_organization_member')
              OR (p_operation = 'REACTIVATE' AND c.rpc_name = 'rpc_reactivate_organization_member')
          )
        ORDER BY c.id ASC
        LIMIT 1
        FOR UPDATE
    )
    UPDATE private.rpc_member_lifecycle_claims c
       SET consumed = true
      FROM matched_claim m
     WHERE c.id = m.id;

    IF FOUND THEN
        RETURN 'CONSUMED';
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM private.rpc_member_lifecycle_claims c
        WHERE c.txid = p_txid
    ) INTO v_has_any_tx_claim;

    IF v_has_any_tx_claim THEN
        RETURN 'CLAIM_MISMATCH';
    END IF;

    RETURN 'NO_TX_CLAIMS';
END;
$$;

ALTER FUNCTION private.consume_member_lifecycle_claim(xid8, UUID, UUID, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.consume_member_lifecycle_claim(xid8, UUID, UUID, UUID, TEXT)
    FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. P2.1-A: HARDENED LIFECYCLE TRIGGER GUARD
--    - Remains SECURITY INVOKER so current_user reflects the direct caller:
--      anon, authenticated, and service_role direct DML are ALWAYS rejected
--      with SQLSTATE 42501.
--    - For any is_active / deactivated_* transition inside a postgres-owned
--      context, invokes private.consume_member_lifecycle_claim() so:
--        * Authorized lifecycle RPCs MUST present and consume an exact
--          (txid, organization_id, membership_id, target_user_id, operation)
--          one-time claim.
--        * Claim reuse, cross-membership use, or cross-operation use
--          (DEACTIVATE vs REACTIVATE) is unconditionally rejected (42501).
--        * Non-superuser/non-owner sessions without a claim are rejected (42501).
--        * Direct postgres superuser maintenance (session_user = 'postgres'
--          AND current_user = 'postgres' with zero tx claims) remains
--          compatible with historical superuser test fixtures.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guard_organization_member_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    v_is_direct_app_caller BOOLEAN := (
        coalesce(auth.role(), '') IN ('anon', 'authenticated')
        OR current_user IN ('anon', 'authenticated', 'service_role')
    );
    v_txid                 xid8 := pg_catalog.pg_current_xact_id();
    v_operation            TEXT;
    v_claim_status         TEXT;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        -- 1. Unconditionally block direct anon/authenticated/service_role DML
        --    on lifecycle fields and auth_version.
        IF v_is_direct_app_caller THEN
            IF NEW.is_active IS DISTINCT FROM OLD.is_active
               OR NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
               OR NEW.deactivated_by IS DISTINCT FROM OLD.deactivated_by
               OR NEW.deactivation_reason IS DISTINCT FROM OLD.deactivation_reason THEN
                RAISE EXCEPTION 'Organization membership lifecycle state must be updated via the authorized membership lifecycle RPCs'
                    USING ERRCODE = '42501';
            END IF;

            IF NEW.auth_version IS DISTINCT FROM OLD.auth_version THEN
                RAISE EXCEPTION 'Organization membership auth_version cannot be modified directly'
                    USING ERRCODE = '42501';
            END IF;

            RETURN NEW;
        END IF;

        -- 2. Enforce row-scoped, operation-scoped, one-time-consumed lifecycle claims
        --    whenever is_active or deactivation metadata changes.
        IF NEW.is_active IS DISTINCT FROM OLD.is_active
           OR NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
           OR NEW.deactivated_by IS DISTINCT FROM OLD.deactivated_by
           OR NEW.deactivation_reason IS DISTINCT FROM OLD.deactivation_reason THEN

            IF OLD.is_active = true AND NEW.is_active = false THEN
                v_operation := 'DEACTIVATE';
            ELSIF OLD.is_active = false AND NEW.is_active = true THEN
                v_operation := 'REACTIVATE';
            ELSE
                v_operation := 'INVALID';
            END IF;

            v_claim_status := private.consume_member_lifecycle_claim(
                v_txid,
                NEW.organization_id,
                NEW.id,
                NEW.user_id,
                v_operation
            );

            IF v_claim_status = 'CONSUMED' THEN
                RETURN NEW;
            ELSIF v_claim_status = 'CLAIM_MISMATCH' THEN
                RAISE EXCEPTION 'Forbidden: lifecycle authorization claim is already consumed, mismatched, or invalid for this membership/operation'
                    USING ERRCODE = '42501';
            ELSIF NOT (current_user = 'postgres' AND session_user = 'postgres') THEN
                RAISE EXCEPTION 'Forbidden: organization membership lifecycle state requires a valid transaction-bound lifecycle claim'
                    USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_guard_organization_member_lifecycle() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_guard_organization_member_lifecycle() FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. P2.1-A / P2.1-B / P2.1-C: HARDEN rpc_deactivate_organization_member()
--    - Mandatory non-null p_organization_id (DEFAULT NULL removed)
--    - Uniform P0002 for nonexistent and cross-organization membership IDs
--    - Complete L3 role-lock set (organization_members.role_id UNION user_roles.role_id)
--    - Transaction-bound, row-scoped, operation-scoped one-time lifecycle claim
--      minted, verified consumed, and cleaned up inside the transaction
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_deactivate_organization_member(UUID, UUID, UUID, TEXT, INET, TEXT);

CREATE FUNCTION public.rpc_deactivate_organization_member(
    p_membership_id   UUID,
    p_actor_id        UUID,
    p_organization_id UUID,
    p_reason          TEXT DEFAULT NULL,
    p_client_ip       INET DEFAULT NULL,
    p_user_agent      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_nil_uuid              CONSTANT UUID := '00000000-0000-0000-0000-000000000000'::UUID;
    v_txid                  xid8 := pg_catalog.pg_current_xact_id();
    v_reason                TEXT;
    v_actor_is_super        BOOLEAN := false;
    v_actor_om              public.organization_members%ROWTYPE;
    v_target_om             public.organization_members%ROWTYPE;
    v_cur_actor_prof_act    BOOLEAN;
    v_cur_actor_prof_sup    BOOLEAN;
    v_cur_actor_om          public.organization_members%ROWTYPE;
    v_cur_target_om         public.organization_members%ROWTYPE;
    v_updated               public.organization_members%ROWTYPE;
    v_effective_perms       TEXT[];
    v_postlock_perms        TEXT[];
    v_actor_dept_lineage    UUID[] := ARRAY[]::UUID[];
    v_target_dept_lineage   UUID[] := ARRAY[]::UUID[];
    v_dept_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_role_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_target_is_org_admin   BOOLEAN := false;
    v_lifecycle_claim_id    BIGINT;
    v_lifecycle_consumed    BOOLEAN := false;
    v_audit_claim_id        BIGINT;
    v_audit_id              UUID;
BEGIN
    -- 1. PO-DEC-08 defense-in-depth invocation guard
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of rpc_deactivate_organization_member is prohibited'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Mandatory parameter validation (P2.1-B: non-null p_organization_id required)
    IF p_membership_id IS NULL OR p_actor_id IS NULL OR p_organization_id IS NULL
       OR p_membership_id = v_nil_uuid OR p_actor_id = v_nil_uuid OR p_organization_id = v_nil_uuid THEN
        RAISE EXCEPTION 'Valid membership ID, actor ID, and organization ID are required'
            USING ERRCODE = '22023';
    END IF;

    v_reason := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
    IF v_reason IS NOT NULL AND pg_catalog.char_length(v_reason) > 500 THEN
        RAISE EXCEPTION 'Deactivation reason must not exceed 500 characters'
            USING ERRCODE = '22023';
    END IF;

    -- 3. Pre-lock actor profile verification (active, non-SuperAdmin)
    SELECT p.is_super_admin
      INTO v_actor_is_super
      FROM public.profiles p
     WHERE p.id = p_actor_id
       AND p.is_active = true;

    IF NOT FOUND OR coalesce(v_actor_is_super, false) THEN
        RAISE EXCEPTION 'Forbidden: active non-SuperAdmin actor is required'
            USING ERRCODE = '42501';
    END IF;

    -- 4. Validate actor membership & explicit permission in p_organization_id FIRST
    --    (prevents cross-tenant existence enumeration; no owner bypass)
    SELECT *
      INTO v_actor_om
      FROM public.organization_members om
     WHERE om.organization_id = p_organization_id
       AND om.user_id = p_actor_id
       AND om.is_active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Forbidden: actor is not an active member of the organization'
            USING ERRCODE = '42501';
    END IF;

    v_effective_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
    IF v_effective_perms IS NULL OR NOT ('OrganizationMember.Deactivate' = ANY(v_effective_perms)) THEN
        RAISE EXCEPTION 'Forbidden: actor lacks OrganizationMember.Deactivate permission'
            USING ERRCODE = '42501';
    END IF;

    -- 5. Resolve target membership strictly within p_organization_id
    --    (nonexistent AND cross-org membership IDs return identical P0002)
    SELECT *
      INTO v_target_om
      FROM public.organization_members om
     WHERE om.id = p_membership_id
       AND om.organization_id = p_organization_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization membership not found'
            USING ERRCODE = 'P0002';
    END IF;

    -- 6. Self-deactivation, owner protection & owner-only ORG_ADMIN boundary
    IF v_target_om.user_id = p_actor_id THEN
        RAISE EXCEPTION 'Forbidden: actors cannot deactivate their own organization membership'
            USING ERRCODE = '42501';
    END IF;

    IF v_target_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: organization owner membership cannot be deactivated'
            USING ERRCODE = '42501';
    END IF;

    v_target_is_org_admin := private.is_member_org_admin_role(
        p_organization_id, v_target_om.user_id, v_target_om.role_id
    );
    IF v_target_is_org_admin AND NOT v_actor_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: only the organization owner may deactivate an Organization Admin membership'
            USING ERRCODE = '42501';
    END IF;

    -- 7. Prepare canonical lock sets (P2.1-C: roles from BOTH organization_members & user_roles)
    v_actor_dept_lineage := coalesce(
        private.get_valid_active_department_lineage(p_organization_id, v_actor_om.department_id),
        ARRAY[]::UUID[]
    );
    v_target_dept_lineage := coalesce(
        private.get_valid_active_department_lineage(p_organization_id, v_target_om.department_id),
        ARRAY[]::UUID[]
    );

    v_dept_ids_to_lock := ARRAY(
        SELECT DISTINCT d_id
        FROM pg_catalog.unnest(
            v_actor_dept_lineage
            || v_target_dept_lineage
            || CASE WHEN v_actor_om.department_id IS NOT NULL THEN ARRAY[v_actor_om.department_id] ELSE ARRAY[]::UUID[] END
            || CASE WHEN v_target_om.department_id IS NOT NULL THEN ARRAY[v_target_om.department_id] ELSE ARRAY[]::UUID[] END
        ) d_id
        ORDER BY 1
    );

    v_role_ids_to_lock := ARRAY(
        SELECT DISTINCT r_id
        FROM (
            SELECT v_actor_om.role_id AS r_id WHERE v_actor_om.role_id IS NOT NULL
            UNION ALL
            SELECT v_target_om.role_id AS r_id WHERE v_target_om.role_id IS NOT NULL
            UNION ALL
            SELECT ur.role_id AS r_id
            FROM public.user_roles ur
            WHERE ur.organization_id = p_organization_id
              AND ur.user_id IN (p_actor_id, v_target_om.user_id)
              AND ur.role_id IS NOT NULL
        ) roles_union
        ORDER BY r_id ASC
    );

    -- 8. Canonical Lock Order (L1 -> L2 -> L3 -> L4 -> L5b -> L6)
    -- L1: Organization FOR SHARE
    PERFORM 1
      FROM public.organizations o
     WHERE o.id = p_organization_id
       AND o.status = 'Active'
       AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp())
       FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization is inactive or expired'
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

    -- L3: Roles FOR SHARE (ascending UUID; covers organization_members & user_roles)
    IF pg_catalog.cardinality(v_role_ids_to_lock) > 0 THEN
        PERFORM 1
          FROM public.roles r
         WHERE r.id = ANY(v_role_ids_to_lock)
         ORDER BY r.id ASC
           FOR SHARE;
    END IF;

    -- L4: organization_members in ascending user_id order (actor FOR SHARE, target FOR UPDATE)
    IF p_actor_id < v_target_om.user_id THEN
        PERFORM 1 FROM public.organization_members om
         WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
        PERFORM 1 FROM public.organization_members om
         WHERE om.id = p_membership_id AND om.organization_id = p_organization_id FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.organization_members om
         WHERE om.id = p_membership_id AND om.organization_id = p_organization_id FOR UPDATE;
        PERFORM 1 FROM public.organization_members om
         WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
    END IF;

    -- L5b: user_roles FOR SHARE in ascending user_id order
    PERFORM 1
      FROM public.user_roles ur
     WHERE ur.organization_id = p_organization_id
       AND ur.user_id IN (p_actor_id, v_target_om.user_id)
     ORDER BY ur.user_id ASC
       FOR SHARE;

    -- L6: profiles FOR SHARE in ascending id order
    PERFORM 1
      FROM public.profiles p
     WHERE p.id IN (p_actor_id, v_target_om.user_id)
     ORDER BY p.id ASC
       FOR SHARE;

    -- 9. Post-lock revalidation (detect concurrent drift or stale authorization)
    SELECT p.is_active, p.is_super_admin
      INTO v_cur_actor_prof_act, v_cur_actor_prof_sup
      FROM public.profiles p
     WHERE p.id = p_actor_id;

    IF NOT FOUND OR NOT coalesce(v_cur_actor_prof_act, false) THEN
        RAISE EXCEPTION 'Concurrent actor profile deactivation detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;
    IF coalesce(v_cur_actor_prof_sup, false) THEN
        RAISE EXCEPTION 'Forbidden: Platform SuperAdmin accounts cannot perform organization member lifecycle mutations'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
      INTO v_cur_actor_om
      FROM public.organization_members om
     WHERE om.organization_id = p_organization_id
       AND om.user_id = p_actor_id;

    IF NOT FOUND OR NOT v_cur_actor_om.is_active
       OR v_cur_actor_om.is_owner IS DISTINCT FROM v_actor_om.is_owner
       OR v_cur_actor_om.role_id IS DISTINCT FROM v_actor_om.role_id
       OR v_cur_actor_om.department_id IS DISTINCT FROM v_actor_om.department_id THEN
        RAISE EXCEPTION 'Concurrent actor membership drift detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;

    v_postlock_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
    IF v_postlock_perms IS NULL OR NOT ('OrganizationMember.Deactivate' = ANY(v_postlock_perms)) THEN
        RAISE EXCEPTION 'Forbidden: actor authorization stale or revoked after lock acquisition'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
      INTO v_cur_target_om
      FROM public.organization_members om
     WHERE om.id = p_membership_id
       AND om.organization_id = p_organization_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization membership not found'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_cur_target_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: organization owner membership cannot be deactivated'
            USING ERRCODE = '42501';
    END IF;

    v_target_is_org_admin := private.is_member_org_admin_role(
        p_organization_id, v_cur_target_om.user_id, v_cur_target_om.role_id
    );
    IF v_target_is_org_admin AND NOT v_cur_actor_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: only the organization owner may deactivate an Organization Admin membership'
            USING ERRCODE = '42501';
    END IF;

    -- 10. Idempotent already-inactive handling (zero duplicate audit/outbox events)
    IF NOT v_cur_target_om.is_active THEN
        RETURN pg_catalog.jsonb_build_object(
            'success', true,
            'changed', false,
            'outcome', 'ALREADY_INACTIVE',
            'membershipId', v_cur_target_om.id,
            'organizationId', p_organization_id,
            'userId', v_cur_target_om.user_id,
            'isActive', false,
            'authVersion', v_cur_target_om.auth_version,
            'auditId', NULL
        );
    END IF;

    -- 11. Mint transaction-bound, row-scoped, operation-scoped one-time claims
    INSERT INTO private.rpc_member_lifecycle_claims (
        txid, organization_id, membership_id, target_user_id, actor_id, operation, rpc_name, consumed
    ) VALUES (
        v_txid,
        p_organization_id,
        v_cur_target_om.id,
        v_cur_target_om.user_id,
        p_actor_id,
        'DEACTIVATE',
        'rpc_deactivate_organization_member',
        false
    )
    RETURNING id INTO v_lifecycle_claim_id;

    INSERT INTO private.rpc_audit_claims (
        txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
    ) VALUES (
        v_txid,
        'organization_members',
        'rpc_deactivate_organization_member',
        p_organization_id,
        v_cur_target_om.user_id,
        v_cur_target_om.id,
        'UPDATE',
        false
    )
    RETURNING id INTO v_audit_claim_id;

    -- 12. Deactivate membership ONLY (never mutates profiles.is_active or other orgs)
    UPDATE public.organization_members
       SET is_active           = false,
           deactivated_at      = pg_catalog.clock_timestamp(),
           deactivated_by      = p_actor_id,
           deactivation_reason = v_reason,
           auth_version        = auth_version + 1,
           updated_at          = pg_catalog.clock_timestamp()
     WHERE id = v_cur_target_om.id
       AND organization_id = p_organization_id
       AND is_owner = false
    RETURNING * INTO v_updated;

    -- Verify lifecycle claim was actually consumed exactly once, then clean up
    SELECT c.consumed
      INTO v_lifecycle_consumed
      FROM private.rpc_member_lifecycle_claims c
     WHERE c.id = v_lifecycle_claim_id;

    IF NOT coalesce(v_lifecycle_consumed, false) THEN
        RAISE EXCEPTION 'Lifecycle authorization claim consumption invariant violated'
            USING ERRCODE = '42501';
    END IF;

    DELETE FROM private.rpc_member_lifecycle_claims
     WHERE id = v_lifecycle_claim_id;

    DELETE FROM private.rpc_audit_claims
     WHERE id = v_audit_claim_id;

    -- 13. Enqueue transactional organization-specific auth invalidation outbox event
    INSERT INTO public.auth_invalidation_outbox (
        organization_id, event_type, aggregate_type, aggregate_id, payload
    ) VALUES (
        p_organization_id,
        'ORGANIZATION_MEMBER_DEACTIVATED',
        'USER',
        v_updated.user_id,
        pg_catalog.jsonb_build_object(
            'membership_id', v_updated.id,
            'organization_id', p_organization_id,
            'user_id', v_updated.user_id,
            'is_active', false,
            'auth_version', v_updated.auth_version
        )
    );

    -- 14. Record canonical WP3 audit event atomically in the same transaction
    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id => p_organization_id,
        p_actor_id        => p_actor_id,
        p_module_id       => 'OrganizationMember',
        p_entity_type     => 'organization_members',
        p_entity_id       => v_updated.id::TEXT,
        p_action          => 'UPDATE'::public.audit_action,
        p_event_code      => 'ORGANIZATION_MEMBER_DEACTIVATED',
        p_old_values      => pg_catalog.jsonb_build_object(
            'membership_id', v_cur_target_om.id,
            'user_id', v_cur_target_om.user_id,
            'is_active', true,
            'auth_version', v_cur_target_om.auth_version
        ),
        p_new_values      => pg_catalog.jsonb_build_object(
            'membership_id', v_updated.id,
            'user_id', v_updated.user_id,
            'is_active', false,
            'auth_version', v_updated.auth_version,
            'operation', 'DEACTIVATE_ORGANIZATION_MEMBER',
            'outcome', 'DEACTIVATED',
            'reason', v_reason
        ),
        p_client_ip       => p_client_ip,
        p_user_agent      => p_user_agent
    );

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'changed', true,
        'outcome', 'DEACTIVATED',
        'membershipId', v_updated.id,
        'organizationId', p_organization_id,
        'userId', v_updated.user_id,
        'isActive', false,
        'authVersion', v_updated.auth_version,
        'auditId', v_audit_id
    );
END;
$$;

ALTER FUNCTION public.rpc_deactivate_organization_member(UUID, UUID, UUID, TEXT, INET, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_deactivate_organization_member(UUID, UUID, UUID, TEXT, INET, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_deactivate_organization_member(UUID, UUID, UUID, TEXT, INET, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 5. P2.1-A / P2.1-B / P2.1-C: HARDEN rpc_reactivate_organization_member()
--    - Mandatory non-null p_organization_id (DEFAULT NULL removed)
--    - Uniform P0002 for nonexistent and cross-organization membership IDs
--    - Complete L3 role-lock set (organization_members.role_id UNION user_roles.role_id)
--    - Transaction-bound, row-scoped, operation-scoped one-time lifecycle claim
--      minted, verified consumed, and cleaned up inside the transaction
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_reactivate_organization_member(UUID, UUID, UUID, INET, TEXT);

CREATE FUNCTION public.rpc_reactivate_organization_member(
    p_membership_id   UUID,
    p_actor_id        UUID,
    p_organization_id UUID,
    p_client_ip       INET DEFAULT NULL,
    p_user_agent      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_nil_uuid              CONSTANT UUID := '00000000-0000-0000-0000-000000000000'::UUID;
    v_txid                  xid8 := pg_catalog.pg_current_xact_id();
    v_actor_is_super        BOOLEAN := false;
    v_actor_om              public.organization_members%ROWTYPE;
    v_target_om             public.organization_members%ROWTYPE;
    v_cur_actor_prof_act    BOOLEAN;
    v_cur_actor_prof_sup    BOOLEAN;
    v_cur_target_prof_act   BOOLEAN;
    v_cur_target_prof_sup   BOOLEAN;
    v_cur_actor_om          public.organization_members%ROWTYPE;
    v_cur_target_om         public.organization_members%ROWTYPE;
    v_updated               public.organization_members%ROWTYPE;
    v_effective_perms       TEXT[];
    v_postlock_perms        TEXT[];
    v_actor_dept_lineage    UUID[] := ARRAY[]::UUID[];
    v_target_dept_lineage   UUID[] := ARRAY[]::UUID[];
    v_postlock_target_lin   UUID[];
    v_dept_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_role_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_target_is_org_admin   BOOLEAN := false;
    v_lifecycle_claim_id    BIGINT;
    v_lifecycle_consumed    BOOLEAN := false;
    v_audit_claim_id        BIGINT;
    v_audit_id              UUID;
BEGIN
    -- 1. PO-DEC-08 defense-in-depth invocation guard
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of rpc_reactivate_organization_member is prohibited'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Mandatory parameter validation (P2.1-B: non-null p_organization_id required)
    IF p_membership_id IS NULL OR p_actor_id IS NULL OR p_organization_id IS NULL
       OR p_membership_id = v_nil_uuid OR p_actor_id = v_nil_uuid OR p_organization_id = v_nil_uuid THEN
        RAISE EXCEPTION 'Valid membership ID, actor ID, and organization ID are required'
            USING ERRCODE = '22023';
    END IF;

    -- 3. Pre-lock actor profile verification (active, non-SuperAdmin)
    SELECT p.is_super_admin
      INTO v_actor_is_super
      FROM public.profiles p
     WHERE p.id = p_actor_id
       AND p.is_active = true;

    IF NOT FOUND OR coalesce(v_actor_is_super, false) THEN
        RAISE EXCEPTION 'Forbidden: active non-SuperAdmin actor is required'
            USING ERRCODE = '42501';
    END IF;

    -- 4. Validate actor membership & explicit permission in p_organization_id FIRST
    --    (prevents cross-tenant existence enumeration; no owner bypass)
    SELECT *
      INTO v_actor_om
      FROM public.organization_members om
     WHERE om.organization_id = p_organization_id
       AND om.user_id = p_actor_id
       AND om.is_active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Forbidden: actor is not an active member of the organization'
            USING ERRCODE = '42501';
    END IF;

    v_effective_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
    IF v_effective_perms IS NULL OR NOT ('OrganizationMember.Reactivate' = ANY(v_effective_perms)) THEN
        RAISE EXCEPTION 'Forbidden: actor lacks OrganizationMember.Reactivate permission'
            USING ERRCODE = '42501';
    END IF;

    -- 5. Resolve target membership strictly within p_organization_id
    --    (nonexistent AND cross-org membership IDs return identical P0002)
    SELECT *
      INTO v_target_om
      FROM public.organization_members om
     WHERE om.id = p_membership_id
       AND om.organization_id = p_organization_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization membership not found'
            USING ERRCODE = 'P0002';
    END IF;

    -- 6. Owner-only ORG_ADMIN boundary
    v_target_is_org_admin := private.is_member_org_admin_role(
        p_organization_id, v_target_om.user_id, v_target_om.role_id
    );
    IF v_target_is_org_admin AND NOT v_actor_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: only the organization owner may reactivate an Organization Admin membership'
            USING ERRCODE = '42501';
    END IF;

    -- 7. Prepare canonical lock sets (P2.1-C: roles from BOTH organization_members & user_roles)
    v_actor_dept_lineage := coalesce(
        private.get_valid_active_department_lineage(p_organization_id, v_actor_om.department_id),
        ARRAY[]::UUID[]
    );
    v_target_dept_lineage := coalesce(
        private.get_valid_active_department_lineage(p_organization_id, v_target_om.department_id),
        ARRAY[]::UUID[]
    );

    v_dept_ids_to_lock := ARRAY(
        SELECT DISTINCT d_id
        FROM pg_catalog.unnest(
            v_actor_dept_lineage
            || v_target_dept_lineage
            || CASE WHEN v_actor_om.department_id IS NOT NULL THEN ARRAY[v_actor_om.department_id] ELSE ARRAY[]::UUID[] END
            || CASE WHEN v_target_om.department_id IS NOT NULL THEN ARRAY[v_target_om.department_id] ELSE ARRAY[]::UUID[] END
        ) d_id
        ORDER BY 1
    );

    v_role_ids_to_lock := ARRAY(
        SELECT DISTINCT r_id
        FROM (
            SELECT v_actor_om.role_id AS r_id WHERE v_actor_om.role_id IS NOT NULL
            UNION ALL
            SELECT v_target_om.role_id AS r_id WHERE v_target_om.role_id IS NOT NULL
            UNION ALL
            SELECT ur.role_id AS r_id
            FROM public.user_roles ur
            WHERE ur.organization_id = p_organization_id
              AND ur.user_id IN (p_actor_id, v_target_om.user_id)
              AND ur.role_id IS NOT NULL
        ) roles_union
        ORDER BY r_id ASC
    );

    -- 8. Canonical Lock Order (L1 -> L2 -> L3 -> L4 -> L5b -> L6)
    -- L1: Organization FOR SHARE (must be active & non-expired)
    PERFORM 1
      FROM public.organizations o
     WHERE o.id = p_organization_id
       AND o.status = 'Active'
       AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp())
       FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cannot reactivate membership into an inactive or expired organization'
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

    -- L3: Roles FOR SHARE (ascending UUID; covers organization_members & user_roles)
    IF pg_catalog.cardinality(v_role_ids_to_lock) > 0 THEN
        PERFORM 1
          FROM public.roles r
         WHERE r.id = ANY(v_role_ids_to_lock)
         ORDER BY r.id ASC
           FOR SHARE;
    END IF;

    -- L4: organization_members in ascending user_id order (actor FOR SHARE, target FOR UPDATE)
    IF p_actor_id = v_target_om.user_id THEN
        PERFORM 1 FROM public.organization_members om
         WHERE om.id = p_membership_id AND om.organization_id = p_organization_id FOR UPDATE;
    ELSIF p_actor_id < v_target_om.user_id THEN
        PERFORM 1 FROM public.organization_members om
         WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
        PERFORM 1 FROM public.organization_members om
         WHERE om.id = p_membership_id AND om.organization_id = p_organization_id FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.organization_members om
         WHERE om.id = p_membership_id AND om.organization_id = p_organization_id FOR UPDATE;
        PERFORM 1 FROM public.organization_members om
         WHERE om.organization_id = p_organization_id AND om.user_id = p_actor_id FOR SHARE;
    END IF;

    -- L5b: user_roles FOR SHARE in ascending user_id order
    PERFORM 1
      FROM public.user_roles ur
     WHERE ur.organization_id = p_organization_id
       AND ur.user_id IN (p_actor_id, v_target_om.user_id)
     ORDER BY ur.user_id ASC
       FOR SHARE;

    -- L6: profiles FOR SHARE in ascending id order
    PERFORM 1
      FROM public.profiles p
     WHERE p.id IN (p_actor_id, v_target_om.user_id)
     ORDER BY p.id ASC
       FOR SHARE;

    -- 9. Post-lock revalidation (actor, target profile, target membership, dept lineage)
    SELECT p.is_active, p.is_super_admin
      INTO v_cur_actor_prof_act, v_cur_actor_prof_sup
      FROM public.profiles p
     WHERE p.id = p_actor_id;

    IF NOT FOUND OR NOT coalesce(v_cur_actor_prof_act, false) THEN
        RAISE EXCEPTION 'Concurrent actor profile deactivation detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;
    IF coalesce(v_cur_actor_prof_sup, false) THEN
        RAISE EXCEPTION 'Forbidden: Platform SuperAdmin accounts cannot perform organization member lifecycle mutations'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
      INTO v_cur_actor_om
      FROM public.organization_members om
     WHERE om.organization_id = p_organization_id
       AND om.user_id = p_actor_id;

    IF NOT FOUND OR NOT v_cur_actor_om.is_active
       OR v_cur_actor_om.is_owner IS DISTINCT FROM v_actor_om.is_owner
       OR v_cur_actor_om.role_id IS DISTINCT FROM v_actor_om.role_id
       OR v_cur_actor_om.department_id IS DISTINCT FROM v_actor_om.department_id THEN
        RAISE EXCEPTION 'Concurrent actor membership drift detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;

    v_postlock_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
    IF v_postlock_perms IS NULL OR NOT ('OrganizationMember.Reactivate' = ANY(v_postlock_perms)) THEN
        RAISE EXCEPTION 'Forbidden: actor authorization stale or revoked after lock acquisition'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
      INTO v_cur_target_om
      FROM public.organization_members om
     WHERE om.id = p_membership_id
       AND om.organization_id = p_organization_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization membership not found'
            USING ERRCODE = 'P0002';
    END IF;

    v_target_is_org_admin := private.is_member_org_admin_role(
        p_organization_id, v_cur_target_om.user_id, v_cur_target_om.role_id
    );
    IF v_target_is_org_admin AND NOT v_cur_actor_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: only the organization owner may reactivate an Organization Admin membership'
            USING ERRCODE = '42501';
    END IF;

    -- Target global profile MUST be active and non-SuperAdmin (never auto-reactivate profile)
    SELECT p.is_active, p.is_super_admin
      INTO v_cur_target_prof_act, v_cur_target_prof_sup
      FROM public.profiles p
     WHERE p.id = v_cur_target_om.user_id;

    IF NOT FOUND OR NOT coalesce(v_cur_target_prof_act, false) THEN
        RAISE EXCEPTION 'Cannot reactivate membership for an inactive global profile'
            USING ERRCODE = '23514';
    END IF;
    IF coalesce(v_cur_target_prof_sup, false) THEN
        RAISE EXCEPTION 'Forbidden: Platform SuperAdmin accounts cannot hold active tenant memberships'
            USING ERRCODE = '42501';
    END IF;

    -- Validate assigned department ownership & active ancestor lineage (ADR-012)
    IF v_cur_target_om.department_id IS NOT NULL THEN
        v_postlock_target_lin := private.get_valid_active_department_lineage(
            p_organization_id, v_cur_target_om.department_id
        );
        IF v_postlock_target_lin IS NULL THEN
            RAISE EXCEPTION 'Cannot reactivate membership while assigned department or its ancestor lineage is inactive'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    -- 10. Idempotent already-active handling (zero duplicate audit/outbox events)
    IF v_cur_target_om.is_active THEN
        RETURN pg_catalog.jsonb_build_object(
            'success', true,
            'changed', false,
            'outcome', 'ALREADY_ACTIVE',
            'membershipId', v_cur_target_om.id,
            'organizationId', p_organization_id,
            'userId', v_cur_target_om.user_id,
            'isActive', true,
            'authVersion', v_cur_target_om.auth_version,
            'auditId', NULL
        );
    END IF;

    -- 11. Mint transaction-bound, row-scoped, operation-scoped one-time claims
    INSERT INTO private.rpc_member_lifecycle_claims (
        txid, organization_id, membership_id, target_user_id, actor_id, operation, rpc_name, consumed
    ) VALUES (
        v_txid,
        p_organization_id,
        v_cur_target_om.id,
        v_cur_target_om.user_id,
        p_actor_id,
        'REACTIVATE',
        'rpc_reactivate_organization_member',
        false
    )
    RETURNING id INTO v_lifecycle_claim_id;

    INSERT INTO private.rpc_audit_claims (
        txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
    ) VALUES (
        v_txid,
        'organization_members',
        'rpc_reactivate_organization_member',
        p_organization_id,
        v_cur_target_om.user_id,
        v_cur_target_om.id,
        'UPDATE',
        false
    )
    RETURNING id INTO v_audit_claim_id;

    -- 12. Reactivate existing membership row (preserving exact identity)
    UPDATE public.organization_members
       SET is_active           = true,
           deactivated_at      = NULL,
           deactivated_by      = NULL,
           deactivation_reason = NULL,
           auth_version        = auth_version + 1,
           updated_at          = pg_catalog.clock_timestamp()
     WHERE id = v_cur_target_om.id
       AND organization_id = p_organization_id
    RETURNING * INTO v_updated;

    -- Verify lifecycle claim was actually consumed exactly once, then clean up
    SELECT c.consumed
      INTO v_lifecycle_consumed
      FROM private.rpc_member_lifecycle_claims c
     WHERE c.id = v_lifecycle_claim_id;

    IF NOT coalesce(v_lifecycle_consumed, false) THEN
        RAISE EXCEPTION 'Lifecycle authorization claim consumption invariant violated'
            USING ERRCODE = '42501';
    END IF;

    DELETE FROM private.rpc_member_lifecycle_claims
     WHERE id = v_lifecycle_claim_id;

    DELETE FROM private.rpc_audit_claims
     WHERE id = v_audit_claim_id;

    -- 13. Enqueue transactional organization-specific auth invalidation outbox event
    INSERT INTO public.auth_invalidation_outbox (
        organization_id, event_type, aggregate_type, aggregate_id, payload
    ) VALUES (
        p_organization_id,
        'ORGANIZATION_MEMBER_REACTIVATED',
        'USER',
        v_updated.user_id,
        pg_catalog.jsonb_build_object(
            'membership_id', v_updated.id,
            'organization_id', p_organization_id,
            'user_id', v_updated.user_id,
            'is_active', true,
            'auth_version', v_updated.auth_version
        )
    );

    -- 14. Record canonical WP3 audit event atomically in the same transaction
    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id => p_organization_id,
        p_actor_id        => p_actor_id,
        p_module_id       => 'OrganizationMember',
        p_entity_type     => 'organization_members',
        p_entity_id       => v_updated.id::TEXT,
        p_action          => 'UPDATE'::public.audit_action,
        p_event_code      => 'ORGANIZATION_MEMBER_REACTIVATED',
        p_old_values      => pg_catalog.jsonb_build_object(
            'membership_id', v_cur_target_om.id,
            'user_id', v_cur_target_om.user_id,
            'is_active', false,
            'auth_version', v_cur_target_om.auth_version
        ),
        p_new_values      => pg_catalog.jsonb_build_object(
            'membership_id', v_updated.id,
            'user_id', v_updated.user_id,
            'is_active', true,
            'auth_version', v_updated.auth_version,
            'operation', 'REACTIVATE_ORGANIZATION_MEMBER',
            'outcome', 'REACTIVATED'
        ),
        p_client_ip       => p_client_ip,
        p_user_agent      => p_user_agent
    );

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'changed', true,
        'outcome', 'REACTIVATED',
        'membershipId', v_updated.id,
        'organizationId', p_organization_id,
        'userId', v_updated.user_id,
        'isActive', true,
        'authVersion', v_updated.auth_version,
        'auditId', v_audit_id
    );
END;
$$;

ALTER FUNCTION public.rpc_reactivate_organization_member(UUID, UUID, UUID, INET, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_reactivate_organization_member(UUID, UUID, UUID, INET, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_reactivate_organization_member(UUID, UUID, UUID, INET, TEXT) TO service_role;

COMMIT;
