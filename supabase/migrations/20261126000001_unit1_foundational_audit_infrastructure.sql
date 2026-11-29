-- ==============================================================================
-- JK-PAYROLL / PAYPULSE: UNIT 1 — FOUNDATIONAL ADDITIVE AUDIT INFRASTRUCTURE
-- Migration: 20261126000001_unit1_foundational_audit_infrastructure.sql
-- Scope:
--   1. ALTER DEFAULT PRIVILEGES hardening on public & private schemas
--   2. Private helper table private.rpc_audit_claims (UNLOGGED, owner-only)
--   3. Additive auth_version & user_permissions override columns
--   4. public.audit_event_catalog (table, RLS, grants, canonical seed)
--   5. public.auth_invalidation_outbox (table, indexes, RLS, grants)
--   6. public.support_access_sessions (SCHEMA ONLY — READ-02: operational
--      SuperAdmin support access and writes remain STRICTLY DISABLED)
--   7. Additive public.audit_logs columns (event_code, support_session_id),
--      direct authenticated INSERT revocation, and BEFORE TRUNCATE immutability
--   8. public.rpc_record_application_audit_event() (READ-01 fixed, V7-CHAL-06
--      nil-UUID 22023 guard, READ-02 disabled support-session authorization)
--
-- Deferred (Gate 4):
--   - organization_statutory_registrations.organization_id & composite FK
--   - fn_sync_stat_reg_organization_id()
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. DEFAULT PRIVILEGES & PRIVATE SCHEMA SAFETY
-- ------------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA private
    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. PRIVATE UNFORGEABLE TRANSACTION-SCOPED AUDIT CLAIM TABLE
-- ------------------------------------------------------------------------------
CREATE UNLOGGED TABLE IF NOT EXISTS private.rpc_audit_claims (
    txid        xid8 NOT NULL,
    table_name  TEXT NOT NULL,
    rpc_name    TEXT NOT NULL,
    claimed_at  TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (txid, table_name)
);

REVOKE ALL ON TABLE private.rpc_audit_claims FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. ADDITIVE VERSION & OVERRIDE COLUMNS (BACKWARD-COMPATIBLE DEFAULTS)
-- ------------------------------------------------------------------------------
ALTER TABLE public.organizations
    ADD COLUMN IF NOT EXISTS auth_version INT NOT NULL DEFAULT 1;

ALTER TABLE public.departments
    ADD COLUMN IF NOT EXISTS auth_version INT NOT NULL DEFAULT 1;

ALTER TABLE public.roles
    ADD COLUMN IF NOT EXISTS auth_version INT NOT NULL DEFAULT 1;

ALTER TABLE public.organization_members
    ADD COLUMN IF NOT EXISTS auth_version INT NOT NULL DEFAULT 1;

ALTER TABLE public.user_permissions
    ADD COLUMN IF NOT EXISTS effect VARCHAR(8) NOT NULL DEFAULT 'GRANT',
    ADD COLUMN IF NOT EXISTS reason TEXT,
    ADD COLUMN IF NOT EXISTS created_by UUID;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_user_permissions_effect'
          AND conrelid = 'public.user_permissions'::regclass
    ) THEN
        ALTER TABLE public.user_permissions
            ADD CONSTRAINT chk_user_permissions_effect CHECK (effect IN ('GRANT', 'DENY'));
    END IF;
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. PUBLIC.AUDIT_EVENT_CATALOG
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_event_catalog (
    event_code      VARCHAR(64) PRIMARY KEY,
    category        VARCHAR(32) NOT NULL CHECK (
        category IN ('RBAC', 'SUPPORT', 'DELEGATION', 'DEPARTMENT', 'ORGANIZATION', 'SYSTEM')
    ),
    default_action  public.audit_action NOT NULL,
    description     TEXT NOT NULL,
    is_active       BOOLEAN NOT NULL DEFAULT true
);

ALTER TABLE public.audit_event_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_event_catalog FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_event_catalog_select_policy ON public.audit_event_catalog;
CREATE POLICY audit_event_catalog_select_policy ON public.audit_event_catalog
    FOR SELECT
    TO authenticated
    USING (true);

REVOKE ALL ON TABLE public.audit_event_catalog FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.audit_event_catalog FROM authenticated;
GRANT SELECT ON TABLE public.audit_event_catalog TO authenticated, service_role;

INSERT INTO public.audit_event_catalog (event_code, category, default_action, description) VALUES
    ('ROLE_PERMISSIONS_UPDATED',       'RBAC',         'UPDATE', 'Role permission matrix updated via rpc_update_role_permissions'),
    ('USER_ROLE_ASSIGNED',             'RBAC',         'CREATE', 'Initial role assigned to member via rpc_assign_user_role'),
    ('USER_ROLE_UPDATED',              'RBAC',         'UPDATE', 'Existing member role replaced via rpc_assign_user_role'),
    ('USER_ROLE_REVOKED',              'RBAC',         'DELETE', 'Member role revoked via rpc_revoke_user_role'),
    ('USER_PERMISSION_OVERRIDDEN',     'RBAC',         'UPDATE', 'Direct user GRANT/DENY override mutated'),
    ('DEPARTMENT_DEACTIVATED',         'DEPARTMENT',   'UPDATE', 'Department subtree deactivated via ADR-012'),
    ('DEPARTMENT_REACTIVATED',         'DEPARTMENT',   'UPDATE', 'Department reactivated'),
    ('DEPARTMENT_REPARENTED',          'DEPARTMENT',   'UPDATE', 'Department moved in hierarchy'),
    ('DEPARTMENT_PERMISSIONS_UPDATED', 'DEPARTMENT',   'UPDATE', 'Department permission restrictions updated'),
    ('ORG_ENTITLEMENTS_UPDATED',       'ORGANIZATION', 'UPDATE', 'Organization module/action entitlements updated'),
    ('DELEGATION_CREATED',             'DELEGATION',   'CREATE', 'Temporary role delegation created (ADR-013)'),
    ('DELEGATION_RENEWED',             'DELEGATION',   'CREATE', 'Temporary role delegation renewed'),
    ('DELEGATION_REVOKED',             'DELEGATION',   'UPDATE', 'Temporary role delegation revoked early'),
    ('DELEGATION_EXPIRED',             'DELEGATION',   'UPDATE', 'Temporary role delegation expired'),
    ('SUPPORT_SESSION_CREATED',        'SUPPORT',      'CREATE', 'Approved <=4h SuperAdmin support session created'),
    ('SUPPORT_SESSION_BREAK_GLASS',    'SUPPORT',      'CREATE', 'Break-glass <=4h SuperAdmin support session created'),
    ('SUPPORT_SESSION_REVOKED',        'SUPPORT',      'UPDATE', 'SuperAdmin support session revoked early'),
    ('APPLICATION_AUDIT_EVENT',        'SYSTEM',       'CREATE', 'Application-level audited action recorded via rpc_record_application_audit_event'),
    ('PLATFORM_SECURITY_EVENT',        'SYSTEM',       'CREATE', 'Platform-level security or governance event with NULL organization_id'),
    ('DIRECT_DML_MUTATION',            'SYSTEM',       'UPDATE', 'Trigger-captured non-RPC DML mutation')
ON CONFLICT (event_code) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 5. PUBLIC.AUTH_INVALIDATION_OUTBOX
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.auth_invalidation_outbox (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id     UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    event_type          VARCHAR(64) NOT NULL,
    aggregate_type      VARCHAR(32) NOT NULL CHECK (
        aggregate_type IN ('ORGANIZATION', 'DEPARTMENT', 'ROLE', 'USER', 'SUPPORT_SESSION')
    ),
    aggregate_id        UUID NOT NULL,
    payload             JSONB NOT NULL DEFAULT '{}'::jsonb,
    delivery_status     VARCHAR(16) NOT NULL DEFAULT 'PENDING' CHECK (
        delivery_status IN ('PENDING', 'DELIVERED', 'FAILED', 'DEAD_LETTER')
    ),
    retry_count         INT NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    last_attempt_at     TIMESTAMPTZ,
    delivered_at        TIMESTAMPTZ,
    last_error          TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_auth_outbox_pending
    ON public.auth_invalidation_outbox (created_at ASC)
    WHERE delivery_status IN ('PENDING', 'FAILED');

CREATE INDEX IF NOT EXISTS idx_auth_outbox_org_created
    ON public.auth_invalidation_outbox (organization_id, created_at DESC);

ALTER TABLE public.auth_invalidation_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_invalidation_outbox FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.auth_invalidation_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE public.auth_invalidation_outbox TO service_role;

-- ------------------------------------------------------------------------------
-- 6. PUBLIC.SUPPORT_ACCESS_SESSIONS (SCHEMA ONLY — READ-02 DISABLED)
-- ------------------------------------------------------------------------------
-- Operational SuperAdmin support access and write operations remain DISABLED.
-- No support-session creation, activation, or authorization RPCs are installed.
-- All non-owner privileges are strictly revoked.
CREATE TABLE IF NOT EXISTS public.support_access_sessions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    super_admin_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    approved_by_user_id UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
    ticket_ref          VARCHAR(128) NOT NULL CHECK (pg_catalog.btrim(ticket_ref) <> ''),
    reason              TEXT NOT NULL CHECK (pg_catalog.btrim(reason) <> ''),
    allowed_action_ids  UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    valid_from          TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    valid_until         TIMESTAMPTZ NOT NULL,
    revoked_at          TIMESTAMPTZ,
    revoked_by          UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    CONSTRAINT chk_support_session_window CHECK (
        valid_until > valid_from
        AND valid_until <= valid_from + INTERVAL '4 hours'
    ),
    CONSTRAINT chk_support_session_approver_distinct CHECK (
        approved_by_user_id IS NULL OR approved_by_user_id <> super_admin_user_id
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_support_session_one_active
    ON public.support_access_sessions (organization_id, super_admin_user_id)
    WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_support_sessions_org_valid
    ON public.support_access_sessions (organization_id, valid_until DESC);

ALTER TABLE public.support_access_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_access_sessions FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.support_access_sessions FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 7. ADDITIVE PUBLIC.AUDIT_LOGS SCHEMA CHANGES & IMMUTABILITY HARDENING
-- ------------------------------------------------------------------------------
ALTER TABLE public.audit_logs
    ADD COLUMN IF NOT EXISTS event_code VARCHAR(64) REFERENCES public.audit_event_catalog(event_code) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS support_session_id UUID REFERENCES public.support_access_sessions(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_audit_logs_event_code
    ON public.audit_logs (event_code)
    WHERE event_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_audit_logs_support_session
    ON public.audit_logs (support_session_id)
    WHERE support_session_id IS NOT NULL;

-- Close direct authenticated INSERT forgery (service_role insert remains until Unit 2 lockdown)
DROP POLICY IF EXISTS audit_logs_insert_policy ON public.audit_logs;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM PUBLIC, anon, authenticated;

-- Prevent TRUNCATE on append-only audit_logs
DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_no_truncate
    BEFORE TRUNCATE ON public.audit_logs
    FOR EACH STATEMENT
    EXECUTE FUNCTION public.enforce_audit_log_immutability();

-- ------------------------------------------------------------------------------
-- 8. PUBLIC.RPC_RECORD_APPLICATION_AUDIT_EVENT() (READ-01 & V7-CHAL-06)
-- ------------------------------------------------------------------------------
-- READ-01: Invalid pg_catalog.coalesce(...) replaced with standard SQL coalesce(...).
-- V7-CHAL-06: Sentinel nil UUID rejected with SQLSTATE 22023; platform events pass NULL.
-- READ-02: Operational support-session lookup/authorization remains DISABLED
--          (v_support_sid remains NULL until READ-02 is resolved).
CREATE OR REPLACE FUNCTION public.rpc_record_application_audit_event(
    p_organization_id UUID,
    p_actor_id        UUID,
    p_module_id       TEXT,
    p_entity_type     TEXT,
    p_entity_id       TEXT,
    p_action          public.audit_action,
    p_event_code      VARCHAR(64),
    p_old_values      JSONB DEFAULT NULL,
    p_new_values      JSONB DEFAULT NULL,
    p_client_ip       INET DEFAULT NULL,
    p_user_agent      TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_audit_id       UUID;
    v_actor_name     TEXT := 'System / Automated';
    v_actor_email    TEXT := NULL;
    v_actor_type     TEXT := 'SYSTEM';
    v_actor_role     TEXT := NULL;
    v_actor_dept     TEXT := NULL;
    v_actor_is_super BOOLEAN := false;
    v_support_sid    UUID := NULL;
    v_old_clean      JSONB := p_old_values;
    v_new_clean      JSONB := p_new_values;
BEGIN
    -- 1. Defense-in-depth invocation guard (blocks direct PostgREST anon/authenticated calls)
    IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'Direct client execution of privileged audit RPC is prohibited'
            USING ERRCODE = '42501';
    END IF;

    -- 2. Reject sentinel nil UUID (V7-CHAL-06: platform-level events MUST pass NULL)
    IF p_organization_id = '00000000-0000-0000-0000-000000000000'::UUID THEN
        RAISE EXCEPTION 'Sentinel nil UUID is prohibited for organization_id; pass NULL for platform-level events'
            USING ERRCODE = '22023';
    END IF;

    -- 3. Validate required parameters and active audit_event_catalog entry
    IF p_module_id IS NULL OR pg_catalog.btrim(p_module_id) = ''
       OR p_entity_type IS NULL OR pg_catalog.btrim(p_entity_type) = ''
       OR p_entity_id IS NULL OR pg_catalog.btrim(p_entity_id) = ''
       OR p_action IS NULL OR p_event_code IS NULL THEN
        RAISE EXCEPTION 'Missing required audit event parameters' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.audit_event_catalog c
        WHERE c.event_code = p_event_code AND c.is_active = true
    ) THEN
        RAISE EXCEPTION 'Invalid or inactive audit event_code: %', p_event_code USING ERRCODE = '23503';
    END IF;

    -- 4. Verify non-NULL organization_id exists
    IF p_organization_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id
    ) THEN
        RAISE EXCEPTION 'Unknown organization_id for audit event: %', p_organization_id USING ERRCODE = '23503';
    END IF;

    -- 5. Redact sensitive statutory ciphertext/plaintext and require non-NULL org for statutory registrations
    IF p_entity_type = 'organization_statutory_registrations' THEN
        v_old_clean := CASE WHEN v_old_clean IS NOT NULL THEN v_old_clean - 'encrypted_value' ELSE NULL END;
        v_new_clean := CASE WHEN v_new_clean IS NOT NULL THEN v_new_clean - 'encrypted_value' ELSE NULL END;
        IF p_organization_id IS NULL THEN
            RAISE EXCEPTION 'Statutory registration audit event requires organization_id' USING ERRCODE = '23502';
        END IF;
    END IF;

    -- 6. Resolve actor strictly from authoritative public.profiles
    IF p_actor_id IS NOT NULL THEN
        SELECT
            p.is_super_admin,
            coalesce(p.full_name, pg_catalog.split_part(p.email, '@', 1)),
            p.email,
            CASE WHEN p.is_super_admin THEN 'SUPER_ADMIN'
                 WHEN p.is_organization_admin THEN 'ADMIN'
                 ELSE 'USER' END,
            r.name,
            d.name
        INTO v_actor_is_super, v_actor_name, v_actor_email, v_actor_type, v_actor_role, v_actor_dept
        FROM public.profiles p
        LEFT JOIN public.organization_members om
            ON om.user_id = p.id AND om.organization_id = p_organization_id AND om.is_active = true
        LEFT JOIN public.roles r ON r.id = om.role_id
        LEFT JOIN public.departments d ON d.id = om.department_id
        WHERE p.id = p_actor_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Unknown audit actor_id: %', p_actor_id USING ERRCODE = '23503';
        END IF;

        -- READ-02: Operational support-session authorization/attribution remains DISABLED.
        -- v_support_sid intentionally remains NULL until the same locked session is
        -- validated, used for authorization, and bound to audit attribution.
        v_support_sid := NULL;
    END IF;

    INSERT INTO public.audit_logs (
        organization_id, actor_id, actor_name, actor_email, actor_type,
        actor_role_name, actor_department_name, module_id, entity_type, entity_id,
        action, event_code, support_session_id, old_values, new_values,
        ip_address, user_agent, created_at
    ) VALUES (
        p_organization_id, p_actor_id, v_actor_name, v_actor_email, v_actor_type,
        v_actor_role, v_actor_dept, p_module_id, p_entity_type, p_entity_id,
        p_action, p_event_code, v_support_sid, v_old_clean, v_new_clean,
        p_client_ip, p_user_agent, pg_catalog.timezone('utc', pg_catalog.clock_timestamp())
    )
    RETURNING id INTO v_audit_id;

    RETURN v_audit_id;
END;
$$;

ALTER FUNCTION public.rpc_record_application_audit_event(UUID, UUID, TEXT, TEXT, TEXT, public.audit_action, VARCHAR, JSONB, JSONB, INET, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_record_application_audit_event(UUID, UUID, TEXT, TEXT, TEXT, public.audit_action, VARCHAR, JSONB, JSONB, INET, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_record_application_audit_event(UUID, UUID, TEXT, TEXT, TEXT, public.audit_action, VARCHAR, JSONB, JSONB, INET, TEXT) TO service_role;

COMMIT;
