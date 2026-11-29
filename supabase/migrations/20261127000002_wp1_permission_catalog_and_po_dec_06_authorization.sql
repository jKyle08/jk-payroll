-- ==============================================================================
-- JK-PAYROLL / PAYPULSE: WP-1 FORWARD-ONLY MIGRATION
-- Migration: 20261127000002_wp1_permission_catalog_and_po_dec_06_authorization.sql
-- Policy Baseline: Stage 5 Governance Decisions (PO-DEC-06 & PO-DEC-07)
--
-- Scope (WP-1 ONLY):
--   1. Seed canonical AuditLogs module & AuditLogs.View action (PO-DEC-06).
--   2. Seed canonical PayrollProcessing.Approve action while preserving
--      PayrollProcessing.Edit and existing PayrollProcessing actions (PO-DEC-06).
--   3. Seed canonical Delegation module & Delegation.{View,Create,Edit,Revoke}
--      catalog entries ONLY (PO-DEC-07; zero delegation runtime behavior).
--   4. Align public.audit_logs SELECT RLS policy (audit_logs_select_policy) with
--      PO-DEC-06 via hardened helper private.can_view_audit_logs(UUID):
--        - Platform SuperAdmin: platform-wide access (including NULL org rows)
--        - Verified Organization Owner: organization-scoped access
--        - ORG_ADMIN & ordinary members: explicit AuditLogs.View via
--          public.get_user_effective_permissions() within organization scope
--        - No blanket is_organization_admin() bypass
--
-- Explicitly Preserved (Unchanged):
--   - Zero automatic grants in organization_modules, organization_permissions,
--     department_modules, role_permissions, or user_permissions
--   - No implicit .View expansion for Delegation.Create or Delegation.Revoke
--   - Existing audit_logs immutability trigger and REVOKE UPDATE/DELETE/TRUNCATE
--   - Existing service_role direct INSERT on public.audit_logs (WP-3 excluded)
--   - Existing READ-02 support_access_sessions lockdown
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. CANONICAL MODULE CATALOG ALIGNMENT (PO-DEC-06 & PO-DEC-07)
-- ------------------------------------------------------------------------------
INSERT INTO public.modules (id, code, name, category, description, is_active)
VALUES
    (
        'a0000000-0000-0000-0000-000000000020',
        'AuditLogs',
        'Audit Logs',
        'Administration',
        'Immutable security audit trail inspection and compliance reporting',
        true
    ),
    (
        'a0000000-0000-0000-0000-000000000021',
        'Delegation',
        'Permission Delegation',
        'Administration',
        'Time-bounded, revocable permission delegation management',
        true
    )
ON CONFLICT (code) DO UPDATE
SET
    name = EXCLUDED.name,
    category = EXCLUDED.category,
    description = EXCLUDED.description,
    is_active = EXCLUDED.is_active;

-- ------------------------------------------------------------------------------
-- 2. CANONICAL MODULE ACTIONS ALIGNMENT (PO-DEC-06 & PO-DEC-07)
-- ------------------------------------------------------------------------------
INSERT INTO public.module_actions (id, module_id, action, full_key)
VALUES
    -- AuditLogs (PO-DEC-06)
    (
        'b0000000-0000-0000-0000-000000000201',
        (SELECT id FROM public.modules WHERE code = 'AuditLogs'),
        'View',
        'AuditLogs.View'
    ),

    -- PayrollProcessing.Approve (PO-DEC-06; preserves existing PayrollProcessing.Edit)
    (
        '20000000-0000-0000-0000-000000000025',
        (SELECT id FROM public.modules WHERE code = 'PayrollProcessing'),
        'Approve',
        'PayrollProcessing.Approve'
    ),

    -- Delegation catalog entries ONLY (PO-DEC-07; Phase 8 runtime excluded)
    (
        'b0000000-0000-0000-0000-000000000211',
        (SELECT id FROM public.modules WHERE code = 'Delegation'),
        'View',
        'Delegation.View'
    ),
    (
        'b0000000-0000-0000-0000-000000000212',
        (SELECT id FROM public.modules WHERE code = 'Delegation'),
        'Create',
        'Delegation.Create'
    ),
    (
        'b0000000-0000-0000-0000-000000000213',
        (SELECT id FROM public.modules WHERE code = 'Delegation'),
        'Edit',
        'Delegation.Edit'
    ),
    (
        'b0000000-0000-0000-0000-000000000214',
        (SELECT id FROM public.modules WHERE code = 'Delegation'),
        'Revoke',
        'Delegation.Revoke'
    )
ON CONFLICT (full_key) DO UPDATE
SET
    action = EXCLUDED.action,
    module_id = EXCLUDED.module_id;

-- ------------------------------------------------------------------------------
-- 3. HARDENED AUDIT-LOG SELECT AUTHORIZATION HELPER (PO-DEC-06)
--    Non-recursive SECURITY DEFINER helper in unexposed private schema:
--    - Derives caller strictly from auth.uid() (no caller-supplied actor trust)
--    - Active Platform SuperAdmin: authorized platform-wide (including NULL org)
--    - Verified Organization Owner (active org, active profile, active is_owner):
--      authorized strictly for their own organization_id
--    - ORG_ADMIN & ordinary members: authorized strictly via explicit
--      'AuditLogs.View' resolved by public.get_user_effective_permissions()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.can_view_audit_logs(
    p_organization_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_uid UUID;
BEGIN
    -- 1. Active Platform SuperAdmin retains authorized platform-wide access
    --    (including platform-level rows where organization_id IS NULL).
    IF private.is_super_admin() THEN
        RETURN true;
    END IF;

    -- 2. Non-SuperAdmin principals can never read platform-level (NULL org) rows.
    IF p_organization_id IS NULL THEN
        RETURN false;
    END IF;

    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RETURN false;
    END IF;

    -- 3. Active, non-expired organization required for tenant-scoped access.
    IF NOT EXISTS (
        SELECT 1
        FROM public.organizations o
        WHERE o.id = p_organization_id
          AND o.status = 'Active'
          AND (o.end_date IS NULL OR o.end_date >= CURRENT_TIMESTAMP)
    ) THEN
        RETURN false;
    END IF;

    -- 4. Active non-SuperAdmin profile required.
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = v_uid
          AND p.is_active = true
          AND p.is_super_admin = false
    ) THEN
        RETURN false;
    END IF;

    -- 5. Verified active organization owner receives organization-scoped access.
    IF EXISTS (
        SELECT 1
        FROM public.organization_members om
        WHERE om.organization_id = p_organization_id
          AND om.user_id = v_uid
          AND om.is_active = true
          AND om.is_owner = true
    ) THEN
        RETURN true;
    END IF;

    -- 6. ORG_ADMIN and ordinary members require explicit AuditLogs.View under
    --    the authoritative cascading permission resolver (Tier 1/2/3/DENY).
    RETURN 'AuditLogs.View' = ANY(
        public.get_user_effective_permissions(p_organization_id, v_uid)
    );
END;
$$;

ALTER FUNCTION private.can_view_audit_logs(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.can_view_audit_logs(UUID) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.can_view_audit_logs(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. ALIGN public.audit_logs SELECT RLS POLICY WITH PO-DEC-06
-- ------------------------------------------------------------------------------
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_logs_select_policy ON public.audit_logs;
CREATE POLICY audit_logs_select_policy ON public.audit_logs
    FOR SELECT
    TO authenticated
    USING (private.can_view_audit_logs(organization_id));

COMMIT;
