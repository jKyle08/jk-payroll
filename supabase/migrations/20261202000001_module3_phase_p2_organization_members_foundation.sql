-- ==============================================================================
-- JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P2: ORGANIZATION MEMBERS FOUNDATION
-- Migration: 20261202000001_module3_phase_p2_organization_members_foundation.sql
--
-- Scope (Strictly Authorized Module 3 Phase P2 Only — Forward-Only):
--   1. Non-destructive preflight verification of organization_members integrity
--      (duplicate (organization_id, user_id), missing profile references,
--      cross-organization department references).
--   2. Reconcile public.organization_members schema & invariants:
--      - Additive lifecycle audit metadata columns:
--        deactivated_at, deactivated_by, deactivation_reason (preserving
--        is_active BOOLEAN as the sole approved lifecycle state; no enum).
--      - Composite unique key uq_organization_members_org_id (organization_id, id).
--      - Profile referential integrity fk_org_members_profile (user_id -> profiles.id).
--      - Active/inactive lookup index idx_org_members_org_active.
--   3. Lifecycle Permission Catalog & Audit Event Catalog:
--      - Seed module 'OrganizationMember' (Administration) and ONLY the two
--        approved lifecycle actions:
--          * OrganizationMember.Deactivate
--          * OrganizationMember.Reactivate
--      - Strictly NO OrganizationMember.View / Add / Edit.
--      - Strictly ZERO automatic default grants to roles, users, orgs, or depts.
--      - Seed audit_event_catalog entries:
--          * ORGANIZATION_MEMBER_DEACTIVATED
--          * ORGANIZATION_MEMBER_REACTIVATED
--   4. Physical Deletion, Truncation & Direct-DML Lifecycle Protections:
--      - REVOKE DELETE, TRUNCATE on public.organization_members from PUBLIC,
--        anon, authenticated, service_role.
--      - RLS org_members_delete_policy USING (false).
--      - BEFORE DELETE trigger trg_prevent_org_member_physical_delete (blocks
--        physical deletion while parent organization exists -> SQLSTATE 42501).
--      - BEFORE TRUNCATE trigger trg_prevent_org_member_truncate (SQLSTATE 42501).
--      - BEFORE UPDATE trigger trg_guard_organization_member_lifecycle blocking
--        direct anon/authenticated/service_role DML mutations of is_active,
--        auth_version, deactivated_at, deactivated_by, deactivation_reason
--        outside authorized postgres-owned SECURITY DEFINER RPCs (SQLSTATE 42501).
--   5. WP3 Atomic Audit Integration on public.organization_members:
--      - Attach AFTER INSERT OR UPDATE OR DELETE trigger
--        trg_audit_organization_members -> public.record_audit_log('ORGANIZATION_MEMBERS').
--      - Extend public.record_audit_log() with minimal 0d row-scoped, one-time-
--        consumed claim check for organization_members lifecycle RPCs while
--        preserving verbatim WP3 (20261129000003) & Module 2.1 (20261201000001)
--        claim semantics (0a user_roles, 0b organizations, 0c departments,
--        om.is_active = true actor-role join, UTC clock_timestamp()) and
--        suppressing duplicate trigger rows for untouched WP2 / Module 2.1 /
--        onboarding RPCs without modifying WP2.
--   6. Dedicated Organization Member Lifecycle RPCs (PO-DEC-08 Option A):
--      - public.rpc_deactivate_organization_member(UUID, UUID, UUID, TEXT, INET, TEXT)
--      - public.rpc_reactivate_organization_member(UUID, UUID, UUID, INET, TEXT)
--      Both enforce:
--        * service_role-only execution (anon/authenticated rejected 42501)
--        * Active non-SuperAdmin actor & same-org active membership
--        * Effective permission check via get_user_effective_permissions()
--          pre-lock AND post-lock (respecting explicit DENY & dept boundaries)
--        * Owner protection & owner-only ORG_ADMIN deactivation/reactivation
--        * Canonical lock order (L1->L2->L3->L4->L5b->L6) & post-lock drift checks
--        * Anti-enumeration cross-org handling
--        * Idempotent no-op outcomes (ALREADY_INACTIVE / ALREADY_ACTIVE)
--        * Atomic auth_version++ + auth_invalidation_outbox + WP3 audit event
--        * Global profile & multi-organization membership independence
--   7. Narrow Invitation Acceptance Hardening:
--      - Harden public.provision_organization_member_from_invitation(TEXT, UUID, TEXT)
--        to enforce full active ancestor department lineage via
--        private.get_valid_active_department_lineage(), reject Platform SuperAdmin
--        profiles, lock org/profile rows, and pin SET search_path = pg_catalog
--        while preserving manual invitation links and multi-org compatibility.
--
-- Explicitly Preserved (Untouched):
--   - public.rpc_assign_organization_admin() (WP2)
--   - public.rpc_assign_user_role() (Unit 2)
--   - public.provision_organization_from_onboarding_invitation() (WP3-ACC-02)
--   - public.rpc_execute_audited_organization_mutation() (Org Settings)
--   - public.rpc_execute_audited_department_mutation() (Module 2.1)
--   - Historical migrations (immutable)
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. NON-DESTRUCTIVE PREFLIGHT CHECKS
-- ------------------------------------------------------------------------------
DO $$
DECLARE
    v_dup_count        BIGINT;
    v_orphan_prof      BIGINT;
    v_cross_org_dept   BIGINT;
BEGIN
    IF to_regclass('public.organizations') IS NULL
       OR to_regclass('public.profiles') IS NULL
       OR to_regclass('public.organization_members') IS NULL
       OR to_regclass('public.departments') IS NULL
       OR to_regclass('public.roles') IS NULL
       OR to_regclass('public.user_roles') IS NULL
       OR to_regclass('public.modules') IS NULL
       OR to_regclass('public.module_actions') IS NULL
       OR to_regclass('public.audit_event_catalog') IS NULL
       OR to_regclass('public.auth_invalidation_outbox') IS NULL
       OR to_regclass('private.rpc_audit_claims') IS NULL THEN
        RAISE EXCEPTION 'Module 3 P2 preflight failed: required foundation tables are missing'
            USING ERRCODE = '42P01';
    END IF;

    SELECT pg_catalog.count(*)
      INTO v_dup_count
      FROM (
          SELECT organization_id, user_id
          FROM public.organization_members
          GROUP BY organization_id, user_id
          HAVING pg_catalog.count(*) > 1
      ) d;
    IF v_dup_count > 0 THEN
        RAISE EXCEPTION 'Module 3 P2 preflight failed: % duplicate (organization_id, user_id) membership groups found; manual remediation required', v_dup_count
            USING ERRCODE = '23505';
    END IF;

    SELECT pg_catalog.count(*)
      INTO v_orphan_prof
      FROM public.organization_members om
      LEFT JOIN public.profiles p ON p.id = om.user_id
     WHERE p.id IS NULL;
    IF v_orphan_prof > 0 THEN
        RAISE EXCEPTION 'Module 3 P2 preflight failed: % organization_members rows lack a matching public.profiles record; manual remediation required', v_orphan_prof
            USING ERRCODE = '23503';
    END IF;

    SELECT pg_catalog.count(*)
      INTO v_cross_org_dept
      FROM public.organization_members om
      JOIN public.departments d ON d.id = om.department_id
     WHERE om.department_id IS NOT NULL
       AND d.organization_id <> om.organization_id;
    IF v_cross_org_dept > 0 THEN
        RAISE EXCEPTION 'Module 3 P2 preflight failed: % organization_members rows reference a department in another organization; manual remediation required', v_cross_org_dept
            USING ERRCODE = '23514';
    END IF;
END;
$$;

-- ------------------------------------------------------------------------------
-- 2. SCHEMA & INVARIANT RECONCILIATION ON public.organization_members
-- ------------------------------------------------------------------------------
ALTER TABLE public.organization_members
    ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deactivated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS deactivation_reason TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.organization_members'::regclass
          AND conname = 'uq_organization_members_org_id'
    ) THEN
        ALTER TABLE public.organization_members
            ADD CONSTRAINT uq_organization_members_org_id UNIQUE (organization_id, id);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.organization_members'::regclass
          AND conname = 'fk_org_members_profile'
    ) THEN
        ALTER TABLE public.organization_members
            ADD CONSTRAINT fk_org_members_profile
            FOREIGN KEY (user_id)
            REFERENCES public.profiles (id)
            ON DELETE RESTRICT;
    END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_org_members_org_active
    ON public.organization_members (organization_id, is_active, user_id);

-- ------------------------------------------------------------------------------
-- 3. LIFECYCLE PERMISSION CATALOG & AUDIT EVENT CATALOG (ZERO DEFAULT GRANTS)
-- ------------------------------------------------------------------------------
INSERT INTO public.modules (id, code, name, category, description, is_active)
VALUES (
    'a0000000-0000-0000-0000-000000000024',
    'OrganizationMember',
    'Organization Members',
    'Administration',
    'Organization membership lifecycle management (deactivation and reactivation)',
    true
)
ON CONFLICT (code) DO UPDATE
SET
    name        = EXCLUDED.name,
    category    = EXCLUDED.category,
    description = EXCLUDED.description,
    is_active   = EXCLUDED.is_active;

-- Seed ONLY the two approved lifecycle permission keys.
-- Prohibited keys (OrganizationMember.View / Add / Edit) are strictly NOT seeded.
-- Zero automatic grants are created in organization_modules, organization_permissions,
-- department_modules, role_permissions, or user_permissions.
INSERT INTO public.module_actions (id, module_id, action, full_key)
VALUES
    (
        'b0000000-0000-0000-0000-000000000241',
        (SELECT id FROM public.modules WHERE code = 'OrganizationMember'),
        'Deactivate',
        'OrganizationMember.Deactivate'
    ),
    (
        'b0000000-0000-0000-0000-000000000242',
        (SELECT id FROM public.modules WHERE code = 'OrganizationMember'),
        'Reactivate',
        'OrganizationMember.Reactivate'
    )
ON CONFLICT (full_key) DO UPDATE
SET
    action    = EXCLUDED.action,
    module_id = EXCLUDED.module_id;

INSERT INTO public.audit_event_catalog (event_code, category, default_action, description)
VALUES
    (
        'ORGANIZATION_MEMBER_DEACTIVATED',
        'ORGANIZATION',
        'UPDATE',
        'Organization membership deactivated via rpc_deactivate_organization_member'
    ),
    (
        'ORGANIZATION_MEMBER_REACTIVATED',
        'ORGANIZATION',
        'UPDATE',
        'Organization membership reactivated via rpc_reactivate_organization_member'
    )
ON CONFLICT (event_code) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 4. PHYSICAL DELETION, TRUNCATION & DIRECT-DML LIFECYCLE PROTECTIONS
-- ------------------------------------------------------------------------------
REVOKE ALL ON TABLE public.organization_members FROM PUBLIC, anon;
REVOKE DELETE, TRUNCATE ON TABLE public.organization_members FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_members_delete_policy ON public.organization_members;
CREATE POLICY org_members_delete_policy ON public.organization_members
    FOR DELETE
    TO authenticated
    USING (false);

-- 4a. Prevent physical DELETE of memberships while parent organization exists
CREATE OR REPLACE FUNCTION public.fn_prevent_org_member_physical_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = OLD.organization_id) THEN
        RAISE EXCEPTION 'Physical deletion of organization memberships is prohibited. Deactivate the membership instead.'
            USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
END;
$$;

ALTER FUNCTION public.fn_prevent_org_member_physical_delete() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_prevent_org_member_physical_delete() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_prevent_org_member_physical_delete ON public.organization_members;
CREATE TRIGGER trg_prevent_org_member_physical_delete
    BEFORE DELETE ON public.organization_members
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_prevent_org_member_physical_delete();

-- 4b. Prevent TRUNCATE on public.organization_members
CREATE OR REPLACE FUNCTION public.fn_prevent_org_member_truncate()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    RAISE EXCEPTION 'Truncating public.organization_members is prohibited.'
        USING ERRCODE = '42501';
END;
$$;

ALTER FUNCTION public.fn_prevent_org_member_truncate() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_prevent_org_member_truncate() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_prevent_org_member_truncate ON public.organization_members;
CREATE TRIGGER trg_prevent_org_member_truncate
    BEFORE TRUNCATE ON public.organization_members
    FOR EACH STATEMENT
    EXECUTE FUNCTION public.fn_prevent_org_member_truncate();

-- 4c. Block direct anon/authenticated/service_role DML mutations of lifecycle
--     fields (is_active, deactivated_*, auth_version) outside authorized
--     postgres-owned SECURITY DEFINER lifecycle RPCs.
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
BEGIN
    IF TG_OP = 'UPDATE' AND v_is_direct_app_caller THEN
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
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_guard_organization_member_lifecycle() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_guard_organization_member_lifecycle() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_guard_organization_member_lifecycle ON public.organization_members;
CREATE TRIGGER trg_guard_organization_member_lifecycle
    BEFORE UPDATE ON public.organization_members
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_organization_member_lifecycle();

-- ------------------------------------------------------------------------------
-- 5. WP3 ATOMIC AUDIT INTEGRATION FOR public.organization_members
--    Preserves verbatim authoritative WP3 (20261129000003) & Module 2.1
--    (20261201000001) record_audit_log() semantics (0a user_roles, 0b
--    organizations, 0c departments, om.is_active = true actor-role join,
--    UTC clock_timestamp()) and adds 0d row-scoped one-time claim suppression
--    for organization_members.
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
                          AND NEW.is_active IS NOT DISTINCT FROM OLD.is_active
                          AND NEW.role_id IS NOT DISTINCT FROM OLD.role_id
                          AND NEW.department_id IS NOT DISTINCT FROM OLD.department_id
                          AND NEW.is_owner IS NOT DISTINCT FROM OLD.is_owner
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

DROP TRIGGER IF EXISTS trg_audit_organization_members ON public.organization_members;
CREATE TRIGGER trg_audit_organization_members
    AFTER INSERT OR UPDATE OR DELETE ON public.organization_members
    FOR EACH ROW
    EXECUTE FUNCTION public.record_audit_log('ORGANIZATION_MEMBERS');

-- ------------------------------------------------------------------------------
-- 6. INTERNAL HELPER: CHECK WHETHER A MEMBER HOLDS ORG_ADMIN AUTHORITY
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.is_member_org_admin_role(
    p_organization_id UUID,
    p_user_id         UUID,
    p_member_role_id  UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.user_roles ur
        JOIN public.roles r ON r.id = ur.role_id
        WHERE ur.organization_id = p_organization_id
          AND ur.user_id = p_user_id
          AND r.is_active = true
          AND public.normalize_organization_role_code(r.code)
              IN ('ORGADMIN', 'ORGANIZATIONADMIN', 'TENANTADMIN', 'ADMIN')
    )
    OR (
        p_member_role_id IS NOT NULL
        AND EXISTS (
            SELECT 1
            FROM public.roles r
            WHERE r.id = p_member_role_id
              AND r.is_active = true
              AND public.normalize_organization_role_code(r.code)
                  IN ('ORGADMIN', 'ORGANIZATIONADMIN', 'TENANTADMIN', 'ADMIN')
        )
    );
$$;

ALTER FUNCTION private.is_member_org_admin_role(UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.is_member_org_admin_role(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 7. LIFECYCLE RPC 1: public.rpc_deactivate_organization_member()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_deactivate_organization_member(
    p_membership_id   UUID,
    p_actor_id        UUID,
    p_organization_id UUID DEFAULT NULL,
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
    v_target_org_id         UUID;
    v_effective_perms       TEXT[];
    v_postlock_perms        TEXT[];
    v_actor_dept_lineage    UUID[] := ARRAY[]::UUID[];
    v_target_dept_lineage   UUID[] := ARRAY[]::UUID[];
    v_dept_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_role_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_target_is_org_admin   BOOLEAN := false;
    v_audit_claim_id        BIGINT;
    v_audit_id              UUID;
BEGIN
    -- 1. PO-DEC-08 defense-in-depth invocation guard
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of rpc_deactivate_organization_member is prohibited'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Parameter validation
    IF p_membership_id IS NULL OR p_actor_id IS NULL
       OR p_membership_id = v_nil_uuid OR p_actor_id = v_nil_uuid
       OR (p_organization_id IS NOT NULL AND p_organization_id = v_nil_uuid) THEN
        RAISE EXCEPTION 'Valid membership ID and actor ID are required'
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

    -- 4. Resolve target membership and enforce anti-enumeration tenant boundary
    SELECT *
      INTO v_target_om
      FROM public.organization_members om
     WHERE om.id = p_membership_id;

    IF p_organization_id IS NOT NULL THEN
        -- Validate actor authorization in p_organization_id BEFORE exposing target existence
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

        IF v_target_om.id IS NULL OR v_target_om.organization_id <> p_organization_id THEN
            RAISE EXCEPTION 'Organization membership not found'
                USING ERRCODE = 'P0002';
        END IF;

        v_target_org_id := p_organization_id;
    ELSE
        IF v_target_om.id IS NULL THEN
            RAISE EXCEPTION 'Organization membership not found'
                USING ERRCODE = 'P0002';
        END IF;

        v_target_org_id := v_target_om.organization_id;

        SELECT *
          INTO v_actor_om
          FROM public.organization_members om
         WHERE om.organization_id = v_target_org_id
           AND om.user_id = p_actor_id
           AND om.is_active = true;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Forbidden: actor is not authorized for this organization membership'
                USING ERRCODE = '42501';
        END IF;

        v_effective_perms := public.get_user_effective_permissions(v_target_org_id, p_actor_id);
        IF v_effective_perms IS NULL OR NOT ('OrganizationMember.Deactivate' = ANY(v_effective_perms)) THEN
            RAISE EXCEPTION 'Forbidden: actor lacks OrganizationMember.Deactivate permission'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    -- 5. Self-deactivation, owner protection & owner-only ORG_ADMIN boundary
    IF v_target_om.user_id = p_actor_id THEN
        RAISE EXCEPTION 'Forbidden: actors cannot deactivate their own organization membership'
            USING ERRCODE = '42501';
    END IF;

    IF v_target_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: organization owner membership cannot be deactivated'
            USING ERRCODE = '42501';
    END IF;

    v_target_is_org_admin := private.is_member_org_admin_role(
        v_target_org_id, v_target_om.user_id, v_target_om.role_id
    );
    IF v_target_is_org_admin AND NOT v_actor_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: only the organization owner may deactivate an Organization Admin membership'
            USING ERRCODE = '42501';
    END IF;

    -- 6. Prepare canonical lock sets
    v_actor_dept_lineage := coalesce(
        private.get_valid_active_department_lineage(v_target_org_id, v_actor_om.department_id),
        ARRAY[]::UUID[]
    );
    v_target_dept_lineage := coalesce(
        private.get_valid_active_department_lineage(v_target_org_id, v_target_om.department_id),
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
        FROM pg_catalog.unnest(
            CASE WHEN v_actor_om.role_id IS NOT NULL THEN ARRAY[v_actor_om.role_id] ELSE ARRAY[]::UUID[] END
            || CASE WHEN v_target_om.role_id IS NOT NULL THEN ARRAY[v_target_om.role_id] ELSE ARRAY[]::UUID[] END
        ) r_id
        ORDER BY 1
    );

    -- 7. Canonical Lock Order (L1 -> L2 -> L3 -> L4 -> L5b -> L6)
    -- L1: Organization FOR SHARE
    PERFORM 1
      FROM public.organizations o
     WHERE o.id = v_target_org_id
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
         WHERE d.organization_id = v_target_org_id
           AND d.id = ANY(v_dept_ids_to_lock)
         ORDER BY d.id ASC
           FOR SHARE;
    END IF;

    -- L3: Roles FOR SHARE (ascending UUID)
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
         WHERE om.organization_id = v_target_org_id AND om.user_id = p_actor_id FOR SHARE;
        PERFORM 1 FROM public.organization_members om
         WHERE om.id = p_membership_id AND om.organization_id = v_target_org_id FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.organization_members om
         WHERE om.id = p_membership_id AND om.organization_id = v_target_org_id FOR UPDATE;
        PERFORM 1 FROM public.organization_members om
         WHERE om.organization_id = v_target_org_id AND om.user_id = p_actor_id FOR SHARE;
    END IF;

    -- L5b: user_roles FOR SHARE in ascending user_id order
    PERFORM 1
      FROM public.user_roles ur
     WHERE ur.organization_id = v_target_org_id
       AND ur.user_id IN (p_actor_id, v_target_om.user_id)
     ORDER BY ur.user_id ASC
       FOR SHARE;

    -- L6: profiles FOR SHARE in ascending id order
    PERFORM 1
      FROM public.profiles p
     WHERE p.id IN (p_actor_id, v_target_om.user_id)
     ORDER BY p.id ASC
       FOR SHARE;

    -- 8. Post-lock revalidation (detect concurrent drift or stale authorization)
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
     WHERE om.organization_id = v_target_org_id
       AND om.user_id = p_actor_id;

    IF NOT FOUND OR NOT v_cur_actor_om.is_active
       OR v_cur_actor_om.is_owner IS DISTINCT FROM v_actor_om.is_owner
       OR v_cur_actor_om.role_id IS DISTINCT FROM v_actor_om.role_id
       OR v_cur_actor_om.department_id IS DISTINCT FROM v_actor_om.department_id THEN
        RAISE EXCEPTION 'Concurrent actor membership drift detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;

    v_postlock_perms := public.get_user_effective_permissions(v_target_org_id, p_actor_id);
    IF v_postlock_perms IS NULL OR NOT ('OrganizationMember.Deactivate' = ANY(v_postlock_perms)) THEN
        RAISE EXCEPTION 'Forbidden: actor authorization stale or revoked after lock acquisition'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
      INTO v_cur_target_om
      FROM public.organization_members om
     WHERE om.id = p_membership_id
       AND om.organization_id = v_target_org_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization membership not found'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_cur_target_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: organization owner membership cannot be deactivated'
            USING ERRCODE = '42501';
    END IF;

    v_target_is_org_admin := private.is_member_org_admin_role(
        v_target_org_id, v_cur_target_om.user_id, v_cur_target_om.role_id
    );
    IF v_target_is_org_admin AND NOT v_cur_actor_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: only the organization owner may deactivate an Organization Admin membership'
            USING ERRCODE = '42501';
    END IF;

    -- 9. Idempotent already-inactive handling (zero duplicate audit/outbox events)
    IF NOT v_cur_target_om.is_active THEN
        RETURN pg_catalog.jsonb_build_object(
            'success', true,
            'changed', false,
            'outcome', 'ALREADY_INACTIVE',
            'membershipId', v_cur_target_om.id,
            'organizationId', v_target_org_id,
            'userId', v_cur_target_om.user_id,
            'isActive', false,
            'authVersion', v_cur_target_om.auth_version,
            'auditId', NULL
        );
    END IF;

    -- 10. Row-scoped, operation-scoped, one-time WP3 audit claim
    INSERT INTO private.rpc_audit_claims (
        txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
    ) VALUES (
        v_txid,
        'organization_members',
        'rpc_deactivate_organization_member',
        v_target_org_id,
        v_cur_target_om.user_id,
        v_cur_target_om.id,
        'UPDATE',
        false
    )
    RETURNING id INTO v_audit_claim_id;

    -- 11. Deactivate membership ONLY (never mutates profiles.is_active or other orgs)
    UPDATE public.organization_members
       SET is_active           = false,
           deactivated_at      = pg_catalog.clock_timestamp(),
           deactivated_by      = p_actor_id,
           deactivation_reason = v_reason,
           auth_version        = auth_version + 1,
           updated_at          = pg_catalog.clock_timestamp()
     WHERE id = v_cur_target_om.id
       AND organization_id = v_target_org_id
       AND is_owner = false
    RETURNING * INTO v_updated;

    DELETE FROM private.rpc_audit_claims
     WHERE id = v_audit_claim_id;

    -- 12. Enqueue transactional organization-specific auth invalidation outbox event
    INSERT INTO public.auth_invalidation_outbox (
        organization_id, event_type, aggregate_type, aggregate_id, payload
    ) VALUES (
        v_target_org_id,
        'ORGANIZATION_MEMBER_DEACTIVATED',
        'USER',
        v_updated.user_id,
        pg_catalog.jsonb_build_object(
            'membership_id', v_updated.id,
            'organization_id', v_target_org_id,
            'user_id', v_updated.user_id,
            'is_active', false,
            'auth_version', v_updated.auth_version
        )
    );

    -- 13. Record canonical WP3 audit event atomically in the same transaction
    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id => v_target_org_id,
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
        'organizationId', v_target_org_id,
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
-- 8. LIFECYCLE RPC 2: public.rpc_reactivate_organization_member()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_reactivate_organization_member(
    p_membership_id   UUID,
    p_actor_id        UUID,
    p_organization_id UUID DEFAULT NULL,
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
    v_target_org_id         UUID;
    v_effective_perms       TEXT[];
    v_postlock_perms        TEXT[];
    v_actor_dept_lineage    UUID[] := ARRAY[]::UUID[];
    v_target_dept_lineage   UUID[] := ARRAY[]::UUID[];
    v_postlock_target_lin   UUID[];
    v_dept_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_role_ids_to_lock      UUID[] := ARRAY[]::UUID[];
    v_target_is_org_admin   BOOLEAN := false;
    v_audit_claim_id        BIGINT;
    v_audit_id              UUID;
BEGIN
    -- 1. PO-DEC-08 defense-in-depth invocation guard
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of rpc_reactivate_organization_member is prohibited'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Parameter validation
    IF p_membership_id IS NULL OR p_actor_id IS NULL
       OR p_membership_id = v_nil_uuid OR p_actor_id = v_nil_uuid
       OR (p_organization_id IS NOT NULL AND p_organization_id = v_nil_uuid) THEN
        RAISE EXCEPTION 'Valid membership ID and actor ID are required'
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

    -- 4. Resolve target membership and enforce anti-enumeration tenant boundary
    SELECT *
      INTO v_target_om
      FROM public.organization_members om
     WHERE om.id = p_membership_id;

    IF p_organization_id IS NOT NULL THEN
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

        IF v_target_om.id IS NULL OR v_target_om.organization_id <> p_organization_id THEN
            RAISE EXCEPTION 'Organization membership not found'
                USING ERRCODE = 'P0002';
        END IF;

        v_target_org_id := p_organization_id;
    ELSE
        IF v_target_om.id IS NULL THEN
            RAISE EXCEPTION 'Organization membership not found'
                USING ERRCODE = 'P0002';
        END IF;

        v_target_org_id := v_target_om.organization_id;

        SELECT *
          INTO v_actor_om
          FROM public.organization_members om
         WHERE om.organization_id = v_target_org_id
           AND om.user_id = p_actor_id
           AND om.is_active = true;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Forbidden: actor is not authorized for this organization membership'
                USING ERRCODE = '42501';
        END IF;

        v_effective_perms := public.get_user_effective_permissions(v_target_org_id, p_actor_id);
        IF v_effective_perms IS NULL OR NOT ('OrganizationMember.Reactivate' = ANY(v_effective_perms)) THEN
            RAISE EXCEPTION 'Forbidden: actor lacks OrganizationMember.Reactivate permission'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    -- 5. Owner-only ORG_ADMIN boundary
    v_target_is_org_admin := private.is_member_org_admin_role(
        v_target_org_id, v_target_om.user_id, v_target_om.role_id
    );
    IF v_target_is_org_admin AND NOT v_actor_om.is_owner THEN
        RAISE EXCEPTION 'Forbidden: only the organization owner may reactivate an Organization Admin membership'
            USING ERRCODE = '42501';
    END IF;

    -- 6. Prepare canonical lock sets
    v_actor_dept_lineage := coalesce(
        private.get_valid_active_department_lineage(v_target_org_id, v_actor_om.department_id),
        ARRAY[]::UUID[]
    );
    v_target_dept_lineage := coalesce(
        private.get_valid_active_department_lineage(v_target_org_id, v_target_om.department_id),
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
        FROM pg_catalog.unnest(
            CASE WHEN v_actor_om.role_id IS NOT NULL THEN ARRAY[v_actor_om.role_id] ELSE ARRAY[]::UUID[] END
            || CASE WHEN v_target_om.role_id IS NOT NULL THEN ARRAY[v_target_om.role_id] ELSE ARRAY[]::UUID[] END
        ) r_id
        ORDER BY 1
    );

    -- 7. Canonical Lock Order (L1 -> L2 -> L3 -> L4 -> L5b -> L6)
    -- L1: Organization FOR SHARE (must be active & non-expired)
    PERFORM 1
      FROM public.organizations o
     WHERE o.id = v_target_org_id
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
         WHERE d.organization_id = v_target_org_id
           AND d.id = ANY(v_dept_ids_to_lock)
         ORDER BY d.id ASC
           FOR SHARE;
    END IF;

    -- L3: Roles FOR SHARE (ascending UUID)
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
         WHERE om.id = p_membership_id AND om.organization_id = v_target_org_id FOR UPDATE;
    ELSIF p_actor_id < v_target_om.user_id THEN
        PERFORM 1 FROM public.organization_members om
         WHERE om.organization_id = v_target_org_id AND om.user_id = p_actor_id FOR SHARE;
        PERFORM 1 FROM public.organization_members om
         WHERE om.id = p_membership_id AND om.organization_id = v_target_org_id FOR UPDATE;
    ELSE
        PERFORM 1 FROM public.organization_members om
         WHERE om.id = p_membership_id AND om.organization_id = v_target_org_id FOR UPDATE;
        PERFORM 1 FROM public.organization_members om
         WHERE om.organization_id = v_target_org_id AND om.user_id = p_actor_id FOR SHARE;
    END IF;

    -- L5b: user_roles FOR SHARE in ascending user_id order
    PERFORM 1
      FROM public.user_roles ur
     WHERE ur.organization_id = v_target_org_id
       AND ur.user_id IN (p_actor_id, v_target_om.user_id)
     ORDER BY ur.user_id ASC
       FOR SHARE;

    -- L6: profiles FOR SHARE in ascending id order
    PERFORM 1
      FROM public.profiles p
     WHERE p.id IN (p_actor_id, v_target_om.user_id)
     ORDER BY p.id ASC
       FOR SHARE;

    -- 8. Post-lock revalidation (actor, target profile, target membership, dept lineage)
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
     WHERE om.organization_id = v_target_org_id
       AND om.user_id = p_actor_id;

    IF NOT FOUND OR NOT v_cur_actor_om.is_active
       OR v_cur_actor_om.is_owner IS DISTINCT FROM v_actor_om.is_owner
       OR v_cur_actor_om.role_id IS DISTINCT FROM v_actor_om.role_id
       OR v_cur_actor_om.department_id IS DISTINCT FROM v_actor_om.department_id THEN
        RAISE EXCEPTION 'Concurrent actor membership drift detected; retry transaction'
            USING ERRCODE = '40001';
    END IF;

    v_postlock_perms := public.get_user_effective_permissions(v_target_org_id, p_actor_id);
    IF v_postlock_perms IS NULL OR NOT ('OrganizationMember.Reactivate' = ANY(v_postlock_perms)) THEN
        RAISE EXCEPTION 'Forbidden: actor authorization stale or revoked after lock acquisition'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
      INTO v_cur_target_om
      FROM public.organization_members om
     WHERE om.id = p_membership_id
       AND om.organization_id = v_target_org_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization membership not found'
            USING ERRCODE = 'P0002';
    END IF;

    v_target_is_org_admin := private.is_member_org_admin_role(
        v_target_org_id, v_cur_target_om.user_id, v_cur_target_om.role_id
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
            v_target_org_id, v_cur_target_om.department_id
        );
        IF v_postlock_target_lin IS NULL THEN
            RAISE EXCEPTION 'Cannot reactivate membership while assigned department or its ancestor lineage is inactive'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    -- 9. Idempotent already-active handling (zero duplicate audit/outbox events)
    IF v_cur_target_om.is_active THEN
        RETURN pg_catalog.jsonb_build_object(
            'success', true,
            'changed', false,
            'outcome', 'ALREADY_ACTIVE',
            'membershipId', v_cur_target_om.id,
            'organizationId', v_target_org_id,
            'userId', v_cur_target_om.user_id,
            'isActive', true,
            'authVersion', v_cur_target_om.auth_version,
            'auditId', NULL
        );
    END IF;

    -- 10. Row-scoped, operation-scoped, one-time WP3 audit claim
    INSERT INTO private.rpc_audit_claims (
        txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
    ) VALUES (
        v_txid,
        'organization_members',
        'rpc_reactivate_organization_member',
        v_target_org_id,
        v_cur_target_om.user_id,
        v_cur_target_om.id,
        'UPDATE',
        false
    )
    RETURNING id INTO v_audit_claim_id;

    -- 11. Reactivate existing membership row (preserving exact identity)
    UPDATE public.organization_members
       SET is_active           = true,
           deactivated_at      = NULL,
           deactivated_by      = NULL,
           deactivation_reason = NULL,
           auth_version        = auth_version + 1,
           updated_at          = pg_catalog.clock_timestamp()
     WHERE id = v_cur_target_om.id
       AND organization_id = v_target_org_id
    RETURNING * INTO v_updated;

    DELETE FROM private.rpc_audit_claims
     WHERE id = v_audit_claim_id;

    -- 12. Enqueue transactional organization-specific auth invalidation outbox event
    INSERT INTO public.auth_invalidation_outbox (
        organization_id, event_type, aggregate_type, aggregate_id, payload
    ) VALUES (
        v_target_org_id,
        'ORGANIZATION_MEMBER_REACTIVATED',
        'USER',
        v_updated.user_id,
        pg_catalog.jsonb_build_object(
            'membership_id', v_updated.id,
            'organization_id', v_target_org_id,
            'user_id', v_updated.user_id,
            'is_active', true,
            'auth_version', v_updated.auth_version
        )
    );

    -- 13. Record canonical WP3 audit event atomically in the same transaction
    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id => v_target_org_id,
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
        'organizationId', v_target_org_id,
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

-- ------------------------------------------------------------------------------
-- 9. NARROW INVITATION ACCEPTANCE HARDENING (SECTION 9 COMPATIBILITY)
--    Preserves exact signature, manual invitation delivery, multi-org behavior,
--    and error strings while enforcing full active ancestor department lineage
--    (ADR-012), rejecting Platform SuperAdmin profiles, locking org/profile
--    rows, and pinning SET search_path = pg_catalog.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.provision_organization_member_from_invitation(
    p_token_hash TEXT,
    p_user_id    UUID,
    p_full_name  TEXT
)
RETURNS TABLE (organization_id UUID, department_id UUID, user_id UUID, role_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_inv              public.organization_member_invitations%ROWTYPE;
    v_email            TEXT;
    v_existing_profile public.profiles%ROWTYPE;
BEGIN
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of provision_organization_member_from_invitation is prohibited'
            USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_inv
      FROM public.organization_member_invitations i
     WHERE i.token_hash = p_token_hash
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid member invitation' USING ERRCODE = '42501';
    END IF;

    IF v_inv.redeemed_at IS NOT NULL THEN
        IF v_inv.redeemed_by = p_user_id THEN
            RETURN QUERY SELECT v_inv.organization_id, v_inv.department_id, p_user_id, v_inv.role_id;
            RETURN;
        END IF;
        RAISE EXCEPTION 'Member invitation has already been used' USING ERRCODE = '42501';
    END IF;

    IF v_inv.expires_at <= pg_catalog.clock_timestamp() THEN
        RAISE EXCEPTION 'Member invitation has expired' USING ERRCODE = '42501';
    END IF;

    SELECT pg_catalog.lower(u.email) INTO v_email
      FROM auth.users u
     WHERE u.id = p_user_id;
    IF v_email IS NULL OR v_email <> pg_catalog.lower(v_inv.invited_email) THEN
        RAISE EXCEPTION 'Account does not match the invited email' USING ERRCODE = '42501';
    END IF;

    PERFORM 1
      FROM public.organizations o
     WHERE o.id = v_inv.organization_id
       AND o.status = 'Active'
       AND (o.end_date IS NULL OR o.end_date >= pg_catalog.clock_timestamp())
       FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization is not eligible for membership' USING ERRCODE = '42501';
    END IF;

    -- Enforce full active ancestor department lineage (ADR-012)
    IF v_inv.department_id IS NOT NULL
       AND private.get_valid_active_department_lineage(v_inv.organization_id, v_inv.department_id) IS NULL THEN
        RAISE EXCEPTION 'Invited department is no longer eligible' USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM public.roles r
         WHERE r.id = v_inv.role_id
           AND r.organization_id = v_inv.organization_id
           AND r.role_type = 'CUSTOM'
           AND r.is_active = true
           AND pg_catalog.upper(r.code) NOT IN ('TENANT_ADMIN','ORGANIZATION_ADMIN','ORG_ADMIN','ADMIN','SUPER_ADMIN')
    ) THEN
        RAISE EXCEPTION 'Invited role is no longer eligible' USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.organization_members om
         WHERE om.organization_id = v_inv.organization_id
           AND om.user_id = p_user_id
    ) THEN
        RAISE EXCEPTION 'User already has a membership in this organization' USING ERRCODE = '23505';
    END IF;

    SELECT * INTO v_existing_profile
      FROM public.profiles p
     WHERE p.id = p_user_id
       FOR SHARE;
    IF FOUND THEN
        IF NOT v_existing_profile.is_active
           OR v_existing_profile.is_super_admin
           OR pg_catalog.lower(v_existing_profile.email) <> v_email THEN
            RAISE EXCEPTION 'Existing profile is inactive or identity does not match' USING ERRCODE = '42501';
        END IF;
    ELSE
        INSERT INTO public.profiles(
            id, organization_id, department_id, full_name, email,
            is_organization_admin, is_super_admin, is_active
        ) VALUES (
            p_user_id, v_inv.organization_id, v_inv.department_id,
            pg_catalog.btrim(p_full_name), v_email, false, false, true
        );
    END IF;

    INSERT INTO public.organization_members(
        organization_id, user_id, role_id, department_id, is_owner, is_active
    ) VALUES (
        v_inv.organization_id, p_user_id, v_inv.role_id, v_inv.department_id, false, true
    );

    INSERT INTO public.user_roles(organization_id, user_id, role_id, assigned_by)
    VALUES (v_inv.organization_id, p_user_id, v_inv.role_id, v_inv.created_by);

    UPDATE public.organization_member_invitations
       SET redeemed_at = pg_catalog.clock_timestamp(),
           redeemed_by = p_user_id
     WHERE id = v_inv.id;

    RETURN QUERY SELECT v_inv.organization_id, v_inv.department_id, p_user_id, v_inv.role_id;
END;
$$;

ALTER FUNCTION public.provision_organization_member_from_invitation(TEXT, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.provision_organization_member_from_invitation(TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_organization_member_from_invitation(TEXT, UUID, TEXT) TO service_role;

COMMIT;

-- ==============================================================================
-- NON-DESTRUCTIVE ROLLBACK CONSIDERATIONS (DO NOT EXECUTE AGAINST LIVE DATA):
--   To revert schema objects created by this migration in an empty/disposable
--   environment without touching existing membership data:
--     DROP TRIGGER IF EXISTS trg_audit_organization_members ON public.organization_members;
--     DROP TRIGGER IF EXISTS trg_guard_organization_member_lifecycle ON public.organization_members;
--     DROP TRIGGER IF EXISTS trg_prevent_org_member_truncate ON public.organization_members;
--     DROP TRIGGER IF EXISTS trg_prevent_org_member_physical_delete ON public.organization_members;
--     DROP FUNCTION IF EXISTS public.rpc_deactivate_organization_member(UUID, UUID, UUID, TEXT, INET, TEXT);
--     DROP FUNCTION IF EXISTS public.rpc_reactivate_organization_member(UUID, UUID, UUID, INET, TEXT);
--     DROP FUNCTION IF EXISTS private.is_member_org_admin_role(UUID, UUID, UUID);
--     DROP FUNCTION IF EXISTS public.fn_guard_organization_member_lifecycle();
--     DROP FUNCTION IF EXISTS public.fn_prevent_org_member_truncate();
--     DROP FUNCTION IF EXISTS public.fn_prevent_org_member_physical_delete();
--     Restore prior public.record_audit_log() from 20261201000001 and
--     public.provision_organization_member_from_invitation() from 20261121000019.
-- ==============================================================================
