-- ==============================================================================
-- JK-PAYROLL / PAYPULSE: FORWARD MIGRATION — DASHBOARD MODULES REGISTRATION
-- Migration: 20261203000001_register_dashboard_modules.sql (re-timestamped from 20261128000001 per P5.6B.2F PO Option 1)
-- Description:
--   1. Idempotently registers AdminDashboard (organization-level, multi-department
--      allocatable) and its AdminDashboard.View action.
--   2. Idempotently registers SuperAdminDashboard (platform-only, zero actions).
--   3. Enforces at the database layer that SuperAdminDashboard can never be
--      inserted into public.organization_modules or public.department_modules.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. REGISTER DASHBOARD MODULES
-- ------------------------------------------------------------------------------
INSERT INTO public.modules (id, code, name, category, description, is_active)
VALUES
    (
        'a0000000-0000-0000-0000-000000000022',
        'AdminDashboard',
        'Admin Dashboard',
        'Administration',
        'Organization-level operational overview (workforce, departments, payroll status, activity)',
        true
    ),
    (
        'a0000000-0000-0000-0000-000000000023',
        'SuperAdminDashboard',
        'Super Admin Dashboard',
        'Platform',
        'Platform-wide monitoring overview. Restricted exclusively to the Platform Super Admin.',
        true
    )
ON CONFLICT (code) DO UPDATE
SET
    name = EXCLUDED.name,
    category = EXCLUDED.category,
    description = EXCLUDED.description,
    is_active = EXCLUDED.is_active;

-- ------------------------------------------------------------------------------
-- 2. REGISTER ADMIN DASHBOARD ACTION (SuperAdminDashboard intentionally has none)
-- ------------------------------------------------------------------------------
INSERT INTO public.module_actions (id, module_id, action, full_key)
VALUES
    (
        'b0000000-0000-0000-0000-000000000221',
        (SELECT id FROM public.modules WHERE code = 'AdminDashboard'),
        'View',
        'AdminDashboard.View'
    )
ON CONFLICT (full_key) DO UPDATE
SET
    action = EXCLUDED.action,
    module_id = EXCLUDED.module_id;

-- ------------------------------------------------------------------------------
-- 3. PLATFORM-ONLY MODULE ALLOCATION GUARD
--    Prevents SuperAdminDashboard from ever being allocated to an organization
--    or department at the database layer.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.fn_prevent_platform_only_module_allocation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_code VARCHAR(64);
BEGIN
    SELECT code INTO v_code FROM public.modules WHERE id = NEW.module_id;
    IF v_code = 'SuperAdminDashboard' THEN
        RAISE EXCEPTION 'Module % is platform-restricted and cannot be allocated to organizations or departments', v_code
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_platform_module_org_alloc ON public.organization_modules;
CREATE TRIGGER trg_block_platform_module_org_alloc
    BEFORE INSERT OR UPDATE OF module_id ON public.organization_modules
    FOR EACH ROW
    EXECUTE FUNCTION private.fn_prevent_platform_only_module_allocation();

DROP TRIGGER IF EXISTS trg_block_platform_module_dept_alloc ON public.department_modules;
CREATE TRIGGER trg_block_platform_module_dept_alloc
    BEFORE INSERT OR UPDATE OF module_id ON public.department_modules
    FOR EACH ROW
    EXECUTE FUNCTION private.fn_prevent_platform_only_module_allocation();

COMMIT;
