-- ==============================================================================
-- JK-PAYROLL (PAYPULSE) — MODULE 2: DEPARTMENT MANAGEMENT CRUD & ADR-012 LIFECYCLE
-- Migration: 20261130000004_remediate_department_crud_and_adr012_lifecycle.sql
--
-- Scope (Strictly Department Management & ADR-012 Lifecycle — Forward-Only):
--   1. Additive lifecycle audit columns on public.departments:
--      deactivated_at, deactivated_by, deactivation_reason.
--   2. Tenant-safe composite unique & foreign-key constraints:
--      - uq_departments_org_id UNIQUE (organization_id, id)
--      - chk_departments_no_self_parent CHECK (parent_department_id IS NULL OR parent_department_id <> id)
--      - fk_departments_org_parent FOREIGN KEY (organization_id, parent_department_id)
--        REFERENCES public.departments(organization_id, id) ON DELETE RESTRICT
--      - fk_org_members_org_department FOREIGN KEY (organization_id, department_id)
--        REFERENCES public.departments(organization_id, id) ON DELETE RESTRICT
--   3. Physical deletion prohibition (ADR-012):
--      - REVOKE DELETE ON TABLE public.departments FROM PUBLIC, anon, authenticated
--      - RLS departments_delete_policy USING (false)
--      - BEFORE DELETE trigger trg_prevent_department_physical_delete blocking
--        direct physical deletion while parent organization exists (SQLSTATE 42501)
--   4. Hardened hierarchy trigger public.fn_sync_department_hierarchy():
--      - Immutability of organization_id on UPDATE
--      - Same-organization parent enforcement
--      - Active parent requirement on INSERT / reparenting / reactivation
--      - Recursive CTE ancestor walk cycle detection (zero string-prefix matching)
--      - Fixed search_path = pg_catalog, OWNER TO postgres
--   5. Hardened RLS policies on public.departments using private.* helpers:
--      - Org Admins and members can read active & inactive departments in their own
--        organization (preserving historical visibility); cross-tenant denied.
--      - INSERT/UPDATE restricted to SuperAdmin or owning Org Admin; organization_id
--        immutable; DELETE denied.
--   6. WP3 Atomic Audit Integration:
--      - Add target_entity_id UUID to private.rpc_audit_claims
--      - Extend public.record_audit_log() with 0c row-scoped one-time-consumed
--        claim check for public.departments (rpc_execute_audited_department_mutation),
--        strictly preserving 0a (user_roles), 0b (organizations), and unclaimed DML.
--      - Install public.rpc_execute_audited_department_mutation() supporting
--        CREATE_DEPT, UPDATE_DEPT, DEACTIVATE_DEPT, REACTIVATE_DEPT with row locking,
--        descendant tree_path/depth cascade, ADR-012 auth_version invalidation, and
--        atomic public.rpc_record_application_audit_event() in one transaction.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. ADDITIVE LIFECYCLE COLUMNS ON public.departments
-- ------------------------------------------------------------------------------
ALTER TABLE public.departments
    ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deactivated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS deactivation_reason TEXT;

-- ------------------------------------------------------------------------------
-- 2. COMPOSITE TENANT CONSTRAINTS & REFERENTIAL INTEGRITY (ON DELETE RESTRICT)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.departments'::regclass
          AND conname = 'uq_departments_org_id'
    ) THEN
        ALTER TABLE public.departments
            ADD CONSTRAINT uq_departments_org_id UNIQUE (organization_id, id);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.departments'::regclass
          AND conname = 'chk_departments_no_self_parent'
    ) THEN
        ALTER TABLE public.departments
            ADD CONSTRAINT chk_departments_no_self_parent
            CHECK (parent_department_id IS NULL OR parent_department_id <> id);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.departments'::regclass
          AND conname = 'fk_departments_org_parent'
    ) THEN
        ALTER TABLE public.departments
            ADD CONSTRAINT fk_departments_org_parent
            FOREIGN KEY (organization_id, parent_department_id)
            REFERENCES public.departments (organization_id, id)
            ON DELETE RESTRICT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.organization_members'::regclass
          AND conname = 'fk_org_members_org_department'
    ) THEN
        ALTER TABLE public.organization_members
            ADD CONSTRAINT fk_org_members_org_department
            FOREIGN KEY (organization_id, department_id)
            REFERENCES public.departments (organization_id, id)
            ON DELETE RESTRICT;
    END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_org_members_org_dept_active
    ON public.organization_members (organization_id, department_id)
    WHERE is_active = true AND department_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 3. ADR-012 PHYSICAL DELETION PROHIBITION (PRIVILEGES, RLS & TRIGGER)
-- ------------------------------------------------------------------------------
REVOKE DELETE ON TABLE public.departments FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_prevent_department_physical_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
    -- Allow cascade removal ONLY when the parent organization itself has already been deleted
    IF EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = OLD.organization_id) THEN
        RAISE EXCEPTION 'Physical deletion of departments is prohibited under ADR-012. Deactivate the department instead.'
            USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
END;
$$;

ALTER FUNCTION public.fn_prevent_department_physical_delete() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_prevent_department_physical_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_department_physical_delete ON public.departments;
CREATE TRIGGER trg_prevent_department_physical_delete
    BEFORE DELETE ON public.departments
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_prevent_department_physical_delete();

-- ------------------------------------------------------------------------------
-- 4. HARDENED HIERARCHY & IMMUTABILITY TRIGGER (NO STRING-PREFIX MATCHING)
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
    v_parent_active BOOLEAN;
    v_cycle_found   BOOLEAN := false;
    v_inactive_anc  BOOLEAN := false;
BEGIN
    -- 1. Organization ownership is strictly immutable after creation
    IF TG_OP = 'UPDATE' AND NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
        RAISE EXCEPTION 'Organization ownership of a department is immutable and cannot be changed'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Normalize code
    NEW.code := pg_catalog.upper(pg_catalog.btrim(NEW.code));

    -- 3. Root vs child hierarchy validation
    IF NEW.parent_department_id IS NULL THEN
        NEW.depth := 0;
        NEW.tree_path := pg_catalog.lower(NEW.code);
    ELSE
        -- Direct self-parent check
        IF NEW.id IS NOT NULL AND NEW.parent_department_id = NEW.id THEN
            RAISE EXCEPTION 'Cyclic hierarchy detected: a department cannot be its own parent'
                USING ERRCODE = '22023';
        END IF;

        SELECT d.organization_id, d.depth, d.tree_path, d.is_active
          INTO v_parent_org_id, v_parent_depth, v_parent_path, v_parent_active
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

        -- Active parent requirement on INSERT, reparenting, or reactivation
        IF (
            TG_OP = 'INSERT'
            OR (TG_OP = 'UPDATE' AND NEW.parent_department_id IS DISTINCT FROM OLD.parent_department_id)
            OR (TG_OP = 'UPDATE' AND NEW.is_active = true AND OLD.is_active = false)
        ) THEN
            IF NOT v_parent_active THEN
                RAISE EXCEPTION 'Parent department must be active for new assignments or reactivation'
                    USING ERRCODE = '22023';
            END IF;

            -- Verify entire ancestor chain is active when reactivating
            IF TG_OP = 'UPDATE' AND NEW.is_active = true AND OLD.is_active = false THEN
                WITH RECURSIVE anc(id, parent_id, is_active, visited) AS (
                    SELECT d.id, d.parent_department_id, d.is_active, ARRAY[d.id]
                    FROM public.departments d
                    WHERE d.id = NEW.parent_department_id
                      AND d.organization_id = NEW.organization_id
                    UNION ALL
                    SELECT p.id, p.parent_department_id, p.is_active, a.visited || p.id
                    FROM public.departments p
                    INNER JOIN anc a ON a.parent_id = p.id
                    WHERE p.organization_id = NEW.organization_id
                      AND NOT (p.id = ANY(a.visited))
                )
                SELECT EXISTS (SELECT 1 FROM anc WHERE is_active = false)
                  INTO v_inactive_anc;

                IF v_inactive_anc THEN
                    RAISE EXCEPTION 'Cannot reactivate department under an inactive parent. Reactivate parent department first or reparent to an active parent.'
                        USING ERRCODE = '22023';
                END IF;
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
    BEFORE INSERT OR UPDATE OF organization_id, parent_department_id, code, is_active ON public.departments
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_sync_department_hierarchy();

-- ------------------------------------------------------------------------------
-- 5. HARDENED RLS POLICIES ON public.departments (USING private.* HELPERS)
-- ------------------------------------------------------------------------------
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS departments_select_policy ON public.departments;
DROP POLICY IF EXISTS departments_insert_policy ON public.departments;
DROP POLICY IF EXISTS departments_update_policy ON public.departments;
DROP POLICY IF EXISTS departments_delete_policy ON public.departments;

-- SELECT: SuperAdmin OR same-organization user/member (includes inactive departments
-- so historical references and admin reactivation views remain readable; ordinary
-- selectors filter is_active = true explicitly).
CREATE POLICY departments_select_policy ON public.departments
    FOR SELECT TO authenticated
    USING (
        private.is_super_admin()
        OR organization_id = private.current_user_organization_id()
        OR private.is_organization_member(organization_id)
    );

-- INSERT: SuperAdmin OR owning Organization Admin (parent same-org & active check
-- is enforced atomically by BEFORE INSERT trigger fn_sync_department_hierarchy).
CREATE POLICY departments_insert_policy ON public.departments
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_super_admin()
        OR (
            organization_id = private.current_user_organization_id()
            AND private.is_organization_admin(organization_id)
        )
    );

-- UPDATE: SuperAdmin OR owning Organization Admin; organization_id immutability enforced by
-- both WITH CHECK and fn_sync_department_hierarchy trigger.
CREATE POLICY departments_update_policy ON public.departments
    FOR UPDATE TO authenticated
    USING (
        private.is_super_admin()
        OR (
            organization_id = private.current_user_organization_id()
            AND private.is_organization_admin(organization_id)
        )
    )
    WITH CHECK (
        private.is_super_admin()
        OR (
            organization_id = private.current_user_organization_id()
            AND private.is_organization_admin(organization_id)
        )
    );

-- DELETE: Strictly prohibited for application roles under ADR-012.
CREATE POLICY departments_delete_policy ON public.departments
    FOR DELETE TO authenticated
    USING (false);

-- ------------------------------------------------------------------------------
-- 6. WP3 ATOMIC AUDIT CLAIMS: EXTEND FOR DEPARTMENTS (PRESERVING 0a & 0b)
-- ------------------------------------------------------------------------------
ALTER TABLE private.rpc_audit_claims
    ADD COLUMN IF NOT EXISTS target_entity_id UUID;

CREATE INDEX IF NOT EXISTS idx_rpc_audit_claims_dept_lookup
    ON private.rpc_audit_claims (txid, table_name, organization_id, target_entity_id)
    WHERE consumed = false;

REVOKE ALL ON TABLE private.rpc_audit_claims FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE private.rpc_audit_claims_id_seq FROM PUBLIC, anon, authenticated, service_role;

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
        LEFT JOIN public.organization_members om ON om.user_id = u.id AND om.organization_id = v_org_id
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
        organization_id,
        actor_id,
        actor_name,
        actor_email,
        actor_type,
        actor_role_name,
        actor_department_name,
        module_id,
        entity_type,
        entity_id,
        action,
        event_code,
        old_values,
        new_values,
        ip_address,
        user_agent,
        created_at
    ) VALUES (
        v_org_id,
        v_actor_id,
        coalesce(v_actor_name, 'System / Automated'),
        v_actor_email,
        v_actor_type,
        v_actor_role_name,
        v_actor_department_name,
        v_module_id,
        TG_TABLE_NAME::TEXT,
        v_entity_id,
        v_action,
        'DIRECT_DML_MUTATION',
        v_old_values,
        v_new_values,
        v_ip,
        v_user_agent,
        pg_catalog.clock_timestamp()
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
-- 7. ATOMIC DEPARTMENT MUTATION + WP3 CANONICAL AUDIT RPC
--    Operations: CREATE_DEPT, UPDATE_DEPT, DEACTIVATE_DEPT, REACTIVATE_DEPT
--    Locking: L1 organizations FOR SHARE -> L2 departments ORDER BY id ASC FOR UPDATE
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
    v_txid            xid8 := pg_catalog.pg_current_xact_id();
    v_dept_id         UUID;
    v_parent_id       UUID;
    v_head_user_id    UUID;
    v_code            TEXT;
    v_name            TEXT;
    v_description     TEXT;
    v_is_active       BOOLEAN;
    v_reason          TEXT;
    v_existing        public.departments%ROWTYPE;
    v_result_row      public.departments%ROWTYPE;
    v_audit_id        UUID;
    v_desc_rec        RECORD;
    v_affected_ids    UUID[];
    v_parent_changed  BOOLEAN := false;
    v_code_changed    BOOLEAN := false;
    v_head_valid      BOOLEAN := false;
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

    -- 2. Lock ordering L1: organizations FOR SHARE
    PERFORM 1 FROM public.organizations o WHERE o.id = p_organization_id FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization not found'
            USING ERRCODE = 'P0002';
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

        -- Insert row-scoped one-time audit claim for INSERT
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

        -- Explicitly reject organization_id reassignment attempts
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

        -- Row-scoped claim for target department UPDATE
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

        -- Cascade depth & tree_path to all descendants in topological (parent-before-child) order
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

        -- Collect target + descendant subtree IDs for ADR-012 auth_version invalidation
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

        -- Claim target row UPDATE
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

        -- Bump auth_version on descendants (without mutating their own is_active flag)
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

        -- ADR-012: Invalidate cached permissions for members assigned to the affected subtree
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

        -- Collect target + active descendant subtree IDs for ADR-012 auth_version invalidation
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

        -- Claim target row UPDATE (fn_sync_department_hierarchy verifies parent & all ancestors are active)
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

        -- Bump auth_version on active descendants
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

    -- Clean up any unconsumed claims created by this RPC in this tx (defense-in-depth)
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

COMMIT;
