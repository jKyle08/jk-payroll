-- ==============================================================================
-- JK-PAYROLL (PAYPULSE) — MODULE 2.1: DEPARTMENT SECURITY, LIFECYCLE & WP3 FIX
-- Migration: 20261201000001_remediate_module2_1_department_security_and_lifecycle.sql
--
-- Scope (Strictly Authorized Module 2.1 Findings — Forward-Only):
--   F-01: Independent actor & granular permission verification (Department.Add /
--         Department.Edit via public.get_user_effective_permissions) inside
--         public.rpc_execute_audited_department_mutation(), preserving PO-DEC-08.
--   F-03: Database trigger trg_validate_member_department_active_lineage on
--         public.organization_members blocking new/changed assignments to
--         inactive departments or departments with inactive ancestors while
--         preserving existing historical references on unrelated updates.
--   F-05: Full active-lineage validation via private.get_valid_active_department_lineage()
--         on department INSERT, reparenting, and reactivation.
--   F-06: Direct DML protection in public.fn_sync_department_hierarchy() preventing
--         authenticated direct UPDATEs from forging depth/tree_path/auth_version
--         or mutating is_active outside the authorized lifecycle RPC.
--   F-07: Restore exact authoritative WP3 public.record_audit_log() from
--         20261129000003 (om.is_active = true in actor-role join and UTC
--         timezone('utc', clock_timestamp()) for created_at) with minimal 0c
--         row-scoped one-time department claim check.
--   F-08: SQL aggregation RPC public.rpc_get_department_member_counts() to
--         compute accurate, bounded, org-scoped active member counts via GROUP BY.
--   F-12: REVOKE DELETE & TRUNCATE on public.departments from PUBLIC, anon,
--         authenticated, service_role + BEFORE TRUNCATE trigger blocking TRUNCATE.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. F-12: REVOKE RESIDUAL DELETE / TRUNCATE PRIVILEGES & BLOCK TRUNCATE
-- ------------------------------------------------------------------------------
REVOKE DELETE, TRUNCATE ON TABLE public.departments FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_prevent_department_truncate()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    RAISE EXCEPTION 'Truncating public.departments is prohibited under ADR-012.'
        USING ERRCODE = '42501';
END;
$$;

ALTER FUNCTION public.fn_prevent_department_truncate() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_prevent_department_truncate() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_department_truncate ON public.departments;
CREATE TRIGGER trg_prevent_department_truncate
    BEFORE TRUNCATE ON public.departments
    FOR EACH STATEMENT
    EXECUTE FUNCTION public.fn_prevent_department_truncate();

-- ------------------------------------------------------------------------------
-- 2. F-05 & F-06: HARDEN public.fn_sync_department_hierarchy()
--    - Fires on ALL INSERT / UPDATE on public.departments
--    - Blocks direct authenticated DML from forging depth, tree_path, auth_version,
--      or mutating is_active / deactivated_* outside the authorized lifecycle RPC
--    - Enforces full active ancestor lineage via private.get_valid_active_department_lineage()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_sync_department_hierarchy()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_parent_org_id UUID;
    v_parent_depth  INTEGER;
    v_parent_path   TEXT;
    v_cycle_found   BOOLEAN := false;
    v_lineage       UUID[];
    v_is_direct_jwt BOOLEAN := coalesce(auth.role(), '') IN ('anon', 'authenticated');
BEGIN
    -- 1. Organization ownership is strictly immutable after creation
    IF TG_OP = 'UPDATE' AND NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
        RAISE EXCEPTION 'Organization ownership of a department is immutable and cannot be changed'
            USING ERRCODE = '42501';
    END IF;

    -- 2. F-06: Protect derived hierarchy metadata & lifecycle fields from direct client DML
    IF TG_OP = 'UPDATE' AND v_is_direct_jwt THEN
        IF NEW.is_active IS DISTINCT FROM OLD.is_active
           OR NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
           OR NEW.deactivated_by IS DISTINCT FROM OLD.deactivated_by
           OR NEW.deactivation_reason IS DISTINCT FROM OLD.deactivation_reason
           OR NEW.auth_version IS DISTINCT FROM OLD.auth_version THEN
            RAISE EXCEPTION 'Department lifecycle status and auth_version must be updated via the authorized department lifecycle RPC'
                USING ERRCODE = '42501';
        END IF;

        IF (NEW.parent_department_id IS NOT DISTINCT FROM OLD.parent_department_id
            AND pg_catalog.upper(pg_catalog.btrim(NEW.code)) IS NOT DISTINCT FROM OLD.code)
           AND (NEW.depth IS DISTINCT FROM OLD.depth OR NEW.tree_path IS DISTINCT FROM OLD.tree_path) THEN
            RAISE EXCEPTION 'Derived hierarchy fields depth and tree_path cannot be modified directly'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    -- 3. Normalize code
    NEW.code := pg_catalog.upper(pg_catalog.btrim(NEW.code));

    -- 4. Skip hierarchy recomputation on non-hierarchy updates from trusted RPC (e.g. descendant cascade or auth_version bump)
    IF TG_OP = 'UPDATE'
       AND NOT v_is_direct_jwt
       AND NEW.parent_department_id IS NOT DISTINCT FROM OLD.parent_department_id
       AND NEW.code IS NOT DISTINCT FROM OLD.code
       AND NOT (NEW.is_active = true AND OLD.is_active = false) THEN
        RETURN NEW;
    END IF;

    -- 5. Root vs child hierarchy validation
    IF NEW.parent_department_id IS NULL THEN
        NEW.depth := 0;
        NEW.tree_path := pg_catalog.lower(NEW.code);
    ELSE
        -- Direct self-parent check
        IF NEW.id IS NOT NULL AND NEW.parent_department_id = NEW.id THEN
            RAISE EXCEPTION 'Cyclic hierarchy detected: a department cannot be its own parent'
                USING ERRCODE = '22023';
        END IF;

        SELECT d.organization_id, d.depth, d.tree_path
          INTO v_parent_org_id, v_parent_depth, v_parent_path
          FROM public.departments d
         WHERE d.id = NEW.parent_department_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Parent department % does not exist', NEW.parent_department_id
                USING ERRCODE = '23503';
        END IF;

        IF v_parent_org_id <> NEW.organization_id THEN
            RAISE EXCEPTION 'Parent department must belong to the same organization'
                USING ERRCODE = '42501';
        END IF;

        -- F-05: Full active ancestor lineage required on INSERT, reparenting, or reactivation
        IF (
            TG_OP = 'INSERT'
            OR (TG_OP = 'UPDATE' AND NEW.parent_department_id IS DISTINCT FROM OLD.parent_department_id)
            OR (TG_OP = 'UPDATE' AND NEW.is_active = true AND OLD.is_active = false)
        ) THEN
            v_lineage := private.get_valid_active_department_lineage(NEW.organization_id, NEW.parent_department_id);
            IF v_lineage IS NULL THEN
                RAISE EXCEPTION 'Parent department and its entire ancestor lineage must be active for new assignments, reparenting, or reactivation'
                    USING ERRCODE = '22023';
            END IF;
        END IF;

        -- Indirect cycle detection using recursive CTE ancestor walk (no string-prefix matching)
        IF TG_OP = 'UPDATE' AND NEW.parent_department_id IS DISTINCT FROM OLD.parent_department_id THEN
            WITH RECURSIVE anc(id, parent_id, visited) AS (
                SELECT d.id, d.parent_department_id, ARRAY[d.id]
                FROM public.departments d
                WHERE d.id = NEW.parent_department_id
                  AND d.organization_id = NEW.organization_id
                UNION ALL
                SELECT p.id, p.parent_department_id, a.visited || p.id
                FROM public.departments p
                INNER JOIN anc a ON a.parent_id = p.id
                WHERE p.organization_id = NEW.organization_id
                  AND NOT (p.id = ANY(a.visited))
            )
            SELECT EXISTS (SELECT 1 FROM anc WHERE id = NEW.id)
              INTO v_cycle_found;

            IF v_cycle_found THEN
                RAISE EXCEPTION 'Cyclic hierarchy detected: cannot move department under its own descendant'
                    USING ERRCODE = '22023';
            END IF;
        END IF;

        NEW.depth := COALESCE(v_parent_depth, 0) + 1;
        NEW.tree_path := COALESCE(v_parent_path, '') || '/' || pg_catalog.lower(NEW.code);
    END IF;

    NEW.updated_at := pg_catalog.clock_timestamp();
    RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_sync_department_hierarchy() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_sync_department_hierarchy() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_department_hierarchy ON public.departments;
CREATE TRIGGER trg_sync_department_hierarchy
    BEFORE INSERT OR UPDATE ON public.departments
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_sync_department_hierarchy();

-- ------------------------------------------------------------------------------
-- 3. F-03: DATABASE ENFORCEMENT BLOCKING NEW/CHANGED ASSIGNMENT TO INACTIVE
--    DEPARTMENTS OR DEPARTMENTS WITH INACTIVE ANCESTORS
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_validate_member_department_active_lineage()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_lineage UUID[];
BEGIN
    -- NULL department_id is permitted (ADR-004 org-level admin without operational department)
    IF NEW.department_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- Preserve historical references during unrelated membership updates (e.g. role, is_active, auth_version)
    IF TG_OP = 'UPDATE'
       AND NEW.department_id IS NOT DISTINCT FROM OLD.department_id
       AND NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id THEN
        RETURN NEW;
    END IF;

    -- New or changed assignment must target an active department with a complete active ancestor lineage
    v_lineage := private.get_valid_active_department_lineage(NEW.organization_id, NEW.department_id);
    IF v_lineage IS NULL THEN
        RAISE EXCEPTION 'Cannot assign member to an inactive department, a department with an inactive ancestor, or a department outside this organization'
            USING ERRCODE = '22023';
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_validate_member_department_active_lineage() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_validate_member_department_active_lineage() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_member_department_active_lineage ON public.organization_members;
CREATE TRIGGER trg_validate_member_department_active_lineage
    BEFORE INSERT OR UPDATE OF department_id, organization_id ON public.organization_members
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_validate_member_department_active_lineage();

-- ------------------------------------------------------------------------------
-- 4. F-07: RESTORE EXACT AUTHORITATIVE WP3 public.record_audit_log()
--    Baseline: 20261129000003_wp3_production_gating_qualifications_remediation.sql
--    Exact restorations:
--      - AND om.is_active = true in actor-role join
--      - pg_catalog.timezone('utc', pg_catalog.clock_timestamp()) for created_at
--      - Preserves 0a (user_roles), 0b (organizations), and minimal 0c (departments)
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
-- 5. F-01: HARDEN public.rpc_execute_audited_department_mutation()
--    Independently verifies actor existence, active status, organization
--    membership, and granular effective permission (Department.Add / Department.Edit)
--    via public.get_user_effective_permissions() while preserving PO-DEC-08.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_execute_audited_department_mutation(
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
    v_txid                 xid8 := pg_catalog.pg_current_xact_id();
    v_actor_is_super_admin BOOLEAN := false;
    v_required_perm        TEXT;
    v_effective_perms      TEXT[];
    v_dept_id              UUID;
    v_parent_id            UUID;
    v_head_user_id         UUID;
    v_code                 TEXT;
    v_name                 TEXT;
    v_description          TEXT;
    v_is_active            BOOLEAN;
    v_reason               TEXT;
    v_existing             public.departments%ROWTYPE;
    v_result_row           public.departments%ROWTYPE;
    v_audit_id             UUID;
    v_desc_rec             RECORD;
    v_affected_ids         UUID[];
    v_parent_changed       BOOLEAN := false;
    v_code_changed         BOOLEAN := false;
    v_head_valid           BOOLEAN := false;
BEGIN
    -- 1. Defense-in-depth invocation guard (blocks direct PostgREST anon/authenticated calls)
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged department mutation RPC is prohibited'
            USING ERRCODE = '42501';
    END IF;

    IF p_operation IS NULL OR p_operation NOT IN ('CREATE_DEPT', 'UPDATE_DEPT', 'DEACTIVATE_DEPT', 'REACTIVATE_DEPT') THEN
        RAISE EXCEPTION 'Unsupported department mutation operation: %', coalesce(p_operation, 'NULL')
            USING ERRCODE = '22023';
    END IF;

    IF p_organization_id IS NULL THEN
        RAISE EXCEPTION 'Organization ID is required'
            USING ERRCODE = '22023';
    END IF;

    -- 2. F-01 (PO-DEC-08): Independent actor & granular permission verification
    IF p_actor_id IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: Actor identity is required for department mutations'
            USING ERRCODE = '42501';
    END IF;

    SELECT p.is_super_admin
      INTO v_actor_is_super_admin
      FROM public.profiles p
     WHERE p.id = p_actor_id
       AND p.is_active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Unauthorized: Actor does not exist or is inactive'
            USING ERRCODE = '42501';
    END IF;

    v_required_perm := CASE
        WHEN p_operation = 'CREATE_DEPT' THEN 'Department.Add'
        ELSE 'Department.Edit'
    END;

    -- Lock ordering L1: organizations FOR SHARE
    PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization not found'
            USING ERRCODE = 'P0002';
    END IF;

    -- Non-SuperAdmin actors MUST hold the required effective permission in p_organization_id
    -- (get_user_effective_permissions enforces active org, active membership, role/user grants,
    -- explicit DENY precedence, and ADR-004/ADR-012 administrative recovery).
    IF NOT coalesce(v_actor_is_super_admin, false) THEN
        v_effective_perms := public.get_user_effective_permissions(p_organization_id, p_actor_id);
        IF v_effective_perms IS NULL OR NOT (v_required_perm = ANY(v_effective_perms)) THEN
            RAISE EXCEPTION 'Forbidden: Actor lacks required permission % in organization', v_required_perm
                USING ERRCODE = '42501';
        END IF;
    END IF;

    -- 3. Lock ordering L2: serialize department hierarchy/lifecycle mutations within organization
    PERFORM 1
      FROM public.departments d
     WHERE d.organization_id = p_organization_id
     ORDER BY d.id ASC
       FOR UPDATE;

    -- 4. Execute operation
    IF p_operation = 'CREATE_DEPT' THEN
        v_dept_id := coalesce(nullif(pg_catalog.btrim(p_payload->>'id'), '')::UUID, pg_catalog.gen_random_uuid());
        v_parent_id := nullif(pg_catalog.btrim(p_payload->>'parent_department_id'), '')::UUID;
        v_head_user_id := nullif(pg_catalog.btrim(p_payload->>'head_user_id'), '')::UUID;
        v_code := pg_catalog.upper(pg_catalog.btrim(coalesce(p_payload->>'code', '')));
        v_name := pg_catalog.btrim(coalesce(p_payload->>'name', ''));
        v_description := nullif(pg_catalog.btrim(coalesce(p_payload->>'description', '')), '');
        v_is_active := coalesce((p_payload->>'is_active')::BOOLEAN, true);

        IF v_code = '' OR pg_catalog.char_length(v_code) < 2 THEN
            RAISE EXCEPTION 'Department code must be at least 2 characters' USING ERRCODE = '22023';
        END IF;
        IF v_name = '' OR pg_catalog.char_length(v_name) < 2 THEN
            RAISE EXCEPTION 'Department name must be at least 2 characters' USING ERRCODE = '22023';
        END IF;

        IF v_head_user_id IS NOT NULL THEN
            SELECT EXISTS (
                SELECT 1 FROM public.organization_members om
                WHERE om.organization_id = p_organization_id
                  AND om.user_id = v_head_user_id
                  AND om.is_active = true
                UNION ALL
                SELECT 1 FROM public.profiles p
                WHERE p.id = v_head_user_id
                  AND p.organization_id = p_organization_id
                  AND p.is_active = true
            ) INTO v_head_valid;

            IF NOT v_head_valid THEN
                RAISE EXCEPTION 'Department head user does not belong to this organization'
                    USING ERRCODE = '42501';
            END IF;
        END IF;

        INSERT INTO private.rpc_audit_claims (
            txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
        ) VALUES (
            v_txid, 'departments', 'rpc_execute_audited_department_mutation',
            p_organization_id, NULL, v_dept_id, 'INSERT', false
        );

        INSERT INTO public.departments (
            id, organization_id, parent_department_id, code, name, description,
            head_user_id, is_active, created_by, updated_by
        ) VALUES (
            v_dept_id, p_organization_id, v_parent_id, v_code, v_name, v_description,
            v_head_user_id, v_is_active, p_actor_id, p_actor_id
        )
        RETURNING * INTO v_result_row;

    ELSIF p_operation = 'UPDATE_DEPT' THEN
        v_dept_id := nullif(pg_catalog.btrim(p_payload->>'id'), '')::UUID;
        IF v_dept_id IS NULL THEN
            RAISE EXCEPTION 'Department ID is required' USING ERRCODE = '22023';
        END IF;

        SELECT * INTO v_existing
          FROM public.departments d
         WHERE d.id = v_dept_id
           AND d.organization_id = p_organization_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Department not found in organization' USING ERRCODE = 'P0002';
        END IF;

        IF (p_payload ? 'organization_id')
           AND nullif(pg_catalog.btrim(p_payload->>'organization_id'), '') IS NOT NULL
           AND (p_payload->>'organization_id')::UUID <> p_organization_id THEN
            RAISE EXCEPTION 'Organization ownership of a department is immutable and cannot be changed'
                USING ERRCODE = '42501';
        END IF;

        v_parent_id := CASE
            WHEN p_payload ? 'parent_department_id' THEN nullif(pg_catalog.btrim(p_payload->>'parent_department_id'), '')::UUID
            ELSE v_existing.parent_department_id
        END;
        v_code := CASE
            WHEN p_payload ? 'code' AND nullif(pg_catalog.btrim(p_payload->>'code'), '') IS NOT NULL
                THEN pg_catalog.upper(pg_catalog.btrim(p_payload->>'code'))
            ELSE v_existing.code
        END;
        v_name := CASE
            WHEN p_payload ? 'name' AND nullif(pg_catalog.btrim(p_payload->>'name'), '') IS NOT NULL
                THEN pg_catalog.btrim(p_payload->>'name')
            ELSE v_existing.name
        END;
        v_description := CASE
            WHEN p_payload ? 'description' THEN nullif(pg_catalog.btrim(coalesce(p_payload->>'description', '')), '')
            ELSE v_existing.description
        END;
        v_head_user_id := CASE
            WHEN p_payload ? 'head_user_id' THEN nullif(pg_catalog.btrim(p_payload->>'head_user_id'), '')::UUID
            ELSE v_existing.head_user_id
        END;

        IF v_head_user_id IS NOT NULL AND v_head_user_id IS DISTINCT FROM v_existing.head_user_id THEN
            SELECT EXISTS (
                SELECT 1 FROM public.organization_members om
                WHERE om.organization_id = p_organization_id
                  AND om.user_id = v_head_user_id
                  AND om.is_active = true
                UNION ALL
                SELECT 1 FROM public.profiles p
                WHERE p.id = v_head_user_id
                  AND p.organization_id = p_organization_id
                  AND p.is_active = true
            ) INTO v_head_valid;

            IF NOT v_head_valid THEN
                RAISE EXCEPTION 'Department head user does not belong to this organization'
                    USING ERRCODE = '42501';
            END IF;
        END IF;

        v_parent_changed := (v_parent_id IS DISTINCT FROM v_existing.parent_department_id);
        v_code_changed := (v_code IS DISTINCT FROM v_existing.code);

        INSERT INTO private.rpc_audit_claims (
            txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
        ) VALUES (
            v_txid, 'departments', 'rpc_execute_audited_department_mutation',
            p_organization_id, NULL, v_dept_id, 'UPDATE', false
        );

        UPDATE public.departments
        SET
            parent_department_id = v_parent_id,
            code                 = v_code,
            name                 = v_name,
            description          = v_description,
            head_user_id         = v_head_user_id,
            auth_version         = CASE WHEN v_parent_changed THEN auth_version + 1 ELSE auth_version END,
            updated_by           = p_actor_id,
            updated_at           = pg_catalog.clock_timestamp()
        WHERE id = v_dept_id
          AND organization_id = p_organization_id
        RETURNING * INTO v_result_row;

        IF v_parent_changed OR v_code_changed THEN
            FOR v_desc_rec IN
                WITH RECURSIVE subtree(id, parent_id, code, level_num, calc_depth, calc_path, visited) AS (
                    SELECT
                        c.id,
                        c.parent_department_id,
                        c.code,
                        1,
                        v_result_row.depth + 1,
                        v_result_row.tree_path || '/' || pg_catalog.lower(c.code),
                        ARRAY[v_result_row.id, c.id]
                    FROM public.departments c
                    WHERE c.parent_department_id = v_dept_id
                      AND c.organization_id = p_organization_id
                    UNION ALL
                    SELECT
                        c.id,
                        c.parent_department_id,
                        c.code,
                        s.level_num + 1,
                        s.calc_depth + 1,
                        s.calc_path || '/' || pg_catalog.lower(c.code),
                        s.visited || c.id
                    FROM public.departments c
                    INNER JOIN subtree s ON c.parent_department_id = s.id
                    WHERE c.organization_id = p_organization_id
                      AND NOT (c.id = ANY(s.visited))
                )
                SELECT id, calc_depth, calc_path
                FROM subtree
                ORDER BY level_num ASC, id ASC
            LOOP
                INSERT INTO private.rpc_audit_claims (
                    txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
                ) VALUES (
                    v_txid, 'departments', 'rpc_execute_audited_department_mutation',
                    p_organization_id, NULL, v_desc_rec.id, 'UPDATE', false
                );

                UPDATE public.departments
                SET
                    depth        = v_desc_rec.calc_depth,
                    tree_path    = v_desc_rec.calc_path,
                    auth_version = CASE WHEN v_parent_changed THEN auth_version + 1 ELSE auth_version END,
                    updated_at   = pg_catalog.clock_timestamp()
                WHERE id = v_desc_rec.id
                  AND organization_id = p_organization_id;
            END LOOP;
        END IF;

    ELSIF p_operation = 'DEACTIVATE_DEPT' THEN
        v_dept_id := nullif(pg_catalog.btrim(p_payload->>'id'), '')::UUID;
        v_reason := nullif(pg_catalog.btrim(coalesce(p_payload->>'reason', '')), '');
        IF v_dept_id IS NULL THEN
            RAISE EXCEPTION 'Department ID is required' USING ERRCODE = '22023';
        END IF;

        SELECT * INTO v_existing
          FROM public.departments d
         WHERE d.id = v_dept_id
           AND d.organization_id = p_organization_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Department not found in organization' USING ERRCODE = 'P0002';
        END IF;

        IF NOT v_existing.is_active THEN
            RAISE EXCEPTION 'Department is already inactive' USING ERRCODE = '22023';
        END IF;

        WITH RECURSIVE subtree(id, visited) AS (
            SELECT d.id, ARRAY[d.id]
            FROM public.departments d
            WHERE d.id = v_dept_id
              AND d.organization_id = p_organization_id
            UNION ALL
            SELECT c.id, s.visited || c.id
            FROM public.departments c
            INNER JOIN subtree s ON c.parent_department_id = s.id
            WHERE c.organization_id = p_organization_id
              AND NOT (c.id = ANY(s.visited))
        )
        SELECT pg_catalog.array_agg(id) INTO v_affected_ids FROM subtree;

        INSERT INTO private.rpc_audit_claims (
            txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
        ) VALUES (
            v_txid, 'departments', 'rpc_execute_audited_department_mutation',
            p_organization_id, NULL, v_dept_id, 'UPDATE', false
        );

        UPDATE public.departments
        SET
            is_active           = false,
            deactivated_at      = pg_catalog.clock_timestamp(),
            deactivated_by      = p_actor_id,
            deactivation_reason = v_reason,
            auth_version        = auth_version + 1,
            updated_by          = p_actor_id,
            updated_at          = pg_catalog.clock_timestamp()
        WHERE id = v_dept_id
          AND organization_id = p_organization_id
        RETURNING * INTO v_result_row;

        FOR v_desc_rec IN
            SELECT id FROM public.departments
            WHERE organization_id = p_organization_id
              AND id = ANY(v_affected_ids)
              AND id <> v_dept_id
            ORDER BY id ASC
        LOOP
            INSERT INTO private.rpc_audit_claims (
                txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
            ) VALUES (
                v_txid, 'departments', 'rpc_execute_audited_department_mutation',
                p_organization_id, NULL, v_desc_rec.id, 'UPDATE', false
            );

            UPDATE public.departments
            SET auth_version = auth_version + 1
            WHERE id = v_desc_rec.id
              AND organization_id = p_organization_id;
        END LOOP;

        UPDATE public.organization_members
        SET auth_version = auth_version + 1
        WHERE organization_id = p_organization_id
          AND department_id = ANY(v_affected_ids);

    ELSIF p_operation = 'REACTIVATE_DEPT' THEN
        v_dept_id := nullif(pg_catalog.btrim(p_payload->>'id'), '')::UUID;
        IF v_dept_id IS NULL THEN
            RAISE EXCEPTION 'Department ID is required' USING ERRCODE = '22023';
        END IF;

        SELECT * INTO v_existing
          FROM public.departments d
         WHERE d.id = v_dept_id
           AND d.organization_id = p_organization_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Department not found in organization' USING ERRCODE = 'P0002';
        END IF;

        IF v_existing.is_active THEN
            RAISE EXCEPTION 'Department is already active' USING ERRCODE = '22023';
        END IF;

        WITH RECURSIVE active_subtree(id, visited) AS (
            SELECT d.id, ARRAY[d.id]
            FROM public.departments d
            WHERE d.id = v_dept_id
              AND d.organization_id = p_organization_id
            UNION ALL
            SELECT c.id, s.visited || c.id
            FROM public.departments c
            INNER JOIN active_subtree s ON c.parent_department_id = s.id
            WHERE c.organization_id = p_organization_id
              AND c.is_active = true
              AND NOT (c.id = ANY(s.visited))
        )
        SELECT pg_catalog.array_agg(id) INTO v_affected_ids FROM active_subtree;

        INSERT INTO private.rpc_audit_claims (
            txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
        ) VALUES (
            v_txid, 'departments', 'rpc_execute_audited_department_mutation',
            p_organization_id, NULL, v_dept_id, 'UPDATE', false
        );

        UPDATE public.departments
        SET
            is_active           = true,
            deactivated_at      = NULL,
            deactivated_by      = NULL,
            deactivation_reason = NULL,
            auth_version        = auth_version + 1,
            updated_by          = p_actor_id,
            updated_at          = pg_catalog.clock_timestamp()
        WHERE id = v_dept_id
          AND organization_id = p_organization_id
        RETURNING * INTO v_result_row;

        FOR v_desc_rec IN
            SELECT id FROM public.departments
            WHERE organization_id = p_organization_id
              AND id = ANY(v_affected_ids)
              AND id <> v_dept_id
            ORDER BY id ASC
        LOOP
            INSERT INTO private.rpc_audit_claims (
                txid, table_name, rpc_name, organization_id, target_user_id, target_entity_id, expected_op, consumed
            ) VALUES (
                v_txid, 'departments', 'rpc_execute_audited_department_mutation',
                p_organization_id, NULL, v_desc_rec.id, 'UPDATE', false
            );

            UPDATE public.departments
            SET auth_version = auth_version + 1
            WHERE id = v_desc_rec.id
              AND organization_id = p_organization_id;
        END LOOP;

        UPDATE public.organization_members
        SET auth_version = auth_version + 1
        WHERE organization_id = p_organization_id
          AND department_id = ANY(v_affected_ids);
    END IF;

    -- 5. Record canonical WP3 audit event atomically in the exact same transaction
    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id => p_organization_id,
        p_actor_id        => p_actor_id,
        p_module_id       => coalesce(nullif(pg_catalog.btrim(p_audit_module), ''), 'DEPARTMENTS'),
        p_entity_type     => coalesce(nullif(pg_catalog.btrim(p_entity_type), ''), 'departments'),
        p_entity_id       => coalesce(nullif(pg_catalog.btrim(p_entity_id), ''), v_result_row.id::TEXT),
        p_action          => p_audit_action,
        p_event_code      => coalesce(nullif(pg_catalog.btrim(p_event_code), ''), 'APPLICATION_AUDIT_EVENT'),
        p_old_values      => p_old_values,
        p_new_values      => p_new_values,
        p_client_ip       => p_client_ip,
        p_user_agent      => p_user_agent
    );

    DELETE FROM private.rpc_audit_claims
    WHERE txid = v_txid
      AND table_name = 'departments'
      AND rpc_name = 'rpc_execute_audited_department_mutation'
      AND organization_id = p_organization_id;

    RETURN pg_catalog.jsonb_build_object(
        'auditId', v_audit_id,
        'department', pg_catalog.to_jsonb(v_result_row)
    );
END;
$$;

ALTER FUNCTION public.rpc_execute_audited_department_mutation(
    TEXT, UUID, UUID, JSONB, TEXT, TEXT, TEXT, public.audit_action, VARCHAR(64), JSONB, JSONB, INET, TEXT
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.rpc_execute_audited_department_mutation(
    TEXT, UUID, UUID, JSONB, TEXT, TEXT, TEXT, public.audit_action, VARCHAR(64), JSONB, JSONB, INET, TEXT
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_execute_audited_department_mutation(
    TEXT, UUID, UUID, JSONB, TEXT, TEXT, TEXT, public.audit_action, VARCHAR(64), JSONB, JSONB, INET, TEXT
) TO service_role;

-- ------------------------------------------------------------------------------
-- 6. F-08: SQL AGGREGATION RPC FOR BOUNDED, ACCURATE DEPARTMENT MEMBER COUNTS
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_get_department_member_counts(
    p_organization_id UUID DEFAULT NULL
)
RETURNS TABLE (
    department_id UUID,
    member_count  INT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of rpc_get_department_member_counts is prohibited'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
        om.department_id,
        pg_catalog.count(*)::INT AS member_count
    FROM public.organization_members om
    WHERE om.is_active = true
      AND om.department_id IS NOT NULL
      AND (p_organization_id IS NULL OR om.organization_id = p_organization_id)
    GROUP BY om.department_id;
END;
$$;

ALTER FUNCTION public.rpc_get_department_member_counts(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_get_department_member_counts(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_department_member_counts(UUID) TO service_role;

COMMIT;
