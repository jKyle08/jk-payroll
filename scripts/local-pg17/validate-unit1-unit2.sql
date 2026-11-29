-- ==============================================================================
-- PAYPULSE — LOCAL POSTGRESQL 17 UNIT 1 & UNIT 2 SECURITY VALIDATION SUITE
-- File: scripts/local-pg17/validate-unit1-unit2.sql
-- Target: paypulse_local_validation ONLY (enforces local DB name guard)
-- ==============================================================================

\set ON_ERROR_STOP on

-- Safety guard: refuse to execute against any database other than paypulse_local_validation
DO $$
BEGIN
  IF current_database() <> 'paypulse_local_validation' THEN
    RAISE EXCEPTION 'SAFETY ABORT: Refusing to run validation against database "%". Expected "paypulse_local_validation".', current_database();
  END IF;
END;
$$;

-- Create temporary results table for structured PASS/FAIL + SQLSTATE capture
DROP TABLE IF EXISTS pg_temp.validation_results;
CREATE TEMP TABLE pg_temp.validation_results (
  seq        INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phase      TEXT NOT NULL,
  scenario   TEXT NOT NULL,
  check_name TEXT NOT NULL,
  status     TEXT NOT NULL,
  sqlstate   TEXT,
  detail     TEXT
);

-- Helper to record results
CREATE OR REPLACE FUNCTION pg_temp.rec(
  p_phase TEXT, p_scenario TEXT, p_check TEXT, p_ok BOOLEAN, p_sqlstate TEXT, p_detail TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO pg_temp.validation_results (phase, scenario, check_name, status, sqlstate, detail)
  VALUES (p_phase, p_scenario, p_check, CASE WHEN p_ok THEN 'PASS' ELSE 'FAIL' END, p_sqlstate, p_detail);
END;
$$;

-- Check default privileges catalog
SELECT pg_get_userbyid(defaclrole) AS role, n.nspname AS schema, defaclobjtype, defaclacl
FROM pg_default_acl d
LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace;

-- ==============================================================================
-- FIXTURE SEEDING (DISPOSABLE LOCAL VALIDATION DATA — NO PROD/DEV DATA)
-- ==============================================================================
DO $$
DECLARE
  v_org_a   UUID := '11000000-0000-0000-0000-00000000000a';
  v_org_b   UUID := '11000000-0000-0000-0000-00000000000b';
  v_d_root  UUID := '22000000-0000-0000-0000-000000000001';
  v_d_child UUID := '22000000-0000-0000-0000-000000000002';
  v_d_inact UUID := '22000000-0000-0000-0000-000000000003';
  v_d_under UUID := '22000000-0000-0000-0000-000000000004';

  v_u_super      UUID := '33000000-0000-0000-0000-000000000001';
  v_u_mgr        UUID := '33000000-0000-0000-0000-000000000003';
  v_u_target     UUID := '33000000-0000-0000-0000-000000000004';
  v_u_inanc      UUID := '33000000-0000-0000-0000-000000000005';
  v_u_onb1       UUID := '33000000-0000-0000-0000-000000000006';
  v_u_onb1_emp   UUID := '33000000-0000-0000-0000-000000000007';
  v_u_deptless   UUID := '33000000-0000-0000-0000-000000000010';
  v_u_deptgrant  UUID := '33000000-0000-0000-0000-000000000011';
  v_u_oadmin     UUID := '33000000-0000-0000-0000-000000000012';
  v_u_rogue      UUID := '33000000-0000-0000-0000-000000000013';

  v_r_oadmin UUID := '44000000-0000-0000-0000-000000000001';
  v_r_mgr    UUID := '44000000-0000-0000-0000-000000000002';
  v_r_staff  UUID := '44000000-0000-0000-0000-000000000003';
  v_r_clerk  UUID := '44000000-0000-0000-0000-000000000010';
  v_r_super  UUID;
BEGIN
  -- Clean previous disposable fixture run if re-run (bypassing owner trigger only for test orgs by skipping if exists)
  IF EXISTS (SELECT 1 FROM public.organizations WHERE id = v_org_a) THEN
    RAISE NOTICE 'Fixture ORG_A already exists; skipping re-seed.';
    RETURN;
  END IF;

  INSERT INTO auth.users (id, email) VALUES
    (v_u_super,     'super@localpg17.test'),
    (v_u_mgr,       'mgr@localpg17.test'),
    (v_u_target,    'target@localpg17.test'),
    (v_u_inanc,     'inanc@localpg17.test'),
    (v_u_onb1,      'onb1@localpg17.test'),
    (v_u_onb1_emp,  'onb1emp@localpg17.test'),
    (v_u_deptless,  'deptless@localpg17.test'),
    (v_u_deptgrant, 'deptgrant@localpg17.test'),
    (v_u_oadmin,    'oadmin@localpg17.test'),
    (v_u_rogue,     'rogue@localpg17.test')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.organizations (id, code, slug, name, status, start_date) VALUES
    (v_org_a, 'PG17A', 'pg17-a', 'PG17 Validation Org A', 'Active', now()),
    (v_org_b, 'PG17B', 'pg17-b', 'PG17 Validation Org B', 'Active', now());

  INSERT INTO public.departments (id, organization_id, parent_department_id, code, name, is_active) VALUES
    (v_d_root,  v_org_a, NULL,      'ROOT', 'Root Dept', true),
    (v_d_child, v_org_a, v_d_root,  'CHLD', 'Child Dept', true),
    (v_d_inact, v_org_a, v_d_root,  'INP',  'Inactive Parent', false),
    (v_d_under, v_org_a, v_d_inact, 'UI',   'Under Inactive', true);

  INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
    (v_u_super,     NULL,    NULL,      'Super Admin',       'super@localpg17.test',     true,  false, true),
    (v_u_mgr,       v_org_a, v_d_child, 'Role Manager',      'mgr@localpg17.test',       false, false, true),
    (v_u_target,    v_org_a, v_d_child, 'Target Staff',      'target@localpg17.test',    false, false, true),
    (v_u_inanc,     v_org_a, v_d_under, 'Inactive Anc User', 'inanc@localpg17.test',     false, false, true),
    (v_u_deptless,  v_org_a, NULL,      'Deptless Clerk',    'deptless@localpg17.test',  false, false, true),
    (v_u_deptgrant, v_org_a, NULL,      'Deptless Grant',    'deptgrant@localpg17.test', false, false, true),
    (v_u_oadmin,    v_org_a, NULL,      'Deptless OrgAdmin', 'oadmin@localpg17.test',    false, true,  true),
    (v_u_rogue,     v_org_a, NULL,      'Rogue Owner',       'rogue@localpg17.test',     false, false, true);

  INSERT INTO public.organization_modules (organization_id, module_id, is_active)
  SELECT v_org_a, m.id, true FROM public.modules m
  WHERE m.code IN ('Department', 'RolePermission', 'UserRole', 'PayrollProcessing')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active)
  SELECT v_org_a, ma.module_id, ma.id, true
  FROM public.module_actions ma
  JOIN public.modules m ON m.id = ma.module_id
  WHERE m.code IN ('Department', 'RolePermission', 'UserRole', 'PayrollProcessing')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.department_modules (organization_id, department_id, module_id)
  SELECT v_org_a, v_d_root, m.id FROM public.modules m
  WHERE m.code IN ('Department', 'RolePermission', 'UserRole')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
    (v_r_oadmin, v_org_a, 'ORG_ADMIN',     'Org Admin',      'CUSTOM', true),
    (v_r_mgr,    v_org_a, 'ROLE_MGR',      'Role Manager',   'CUSTOM', true),
    (v_r_staff,  v_org_a, 'STAFF_EMP',     'Staff Employee', 'CUSTOM', true),
    (v_r_clerk,  v_org_a, 'PAYROLL_CLERK', 'Payroll Clerk',  'CUSTOM', true);

  INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
  SELECT v_org_a, v_r_mgr, ma.id FROM public.module_actions ma
  WHERE ma.full_key IN ('UserRole.Add', 'UserRole.Edit', 'Department.View');

  INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
  SELECT v_org_a, v_r_staff, ma.id FROM public.module_actions ma
  WHERE ma.full_key IN ('Department.View');

  INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
  SELECT v_org_a, v_r_clerk, ma.id FROM public.module_actions ma
  WHERE ma.full_key IN ('PayrollProcessing.View');

  INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
  SELECT v_org_a, v_r_oadmin, ma.id FROM public.module_actions ma
  WHERE ma.full_key IN ('Department.View', 'Department.Edit', 'UserRole.Edit', 'PayrollProcessing.View');

  INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
    (v_org_a, v_u_mgr,       v_r_mgr,   v_d_child, false, true),
    (v_org_a, v_u_target,    v_r_staff, v_d_child, false, true),
    (v_org_a, v_u_inanc,     v_r_staff, v_d_under, false, true),
    (v_org_a, v_u_deptless,  v_r_clerk, NULL,      false, true),
    (v_org_a, v_u_deptgrant, NULL,      NULL,      false, true);

  INSERT INTO public.user_roles (organization_id, user_id, role_id) VALUES
    (v_org_a, v_u_mgr,      v_r_mgr),
    (v_org_a, v_u_target,   v_r_staff),
    (v_org_a, v_u_inanc,    v_r_staff),
    (v_org_a, v_u_deptless, v_r_clerk);

  INSERT INTO public.user_permissions (organization_id, user_id, module_action_id, effect)
  SELECT v_org_a, v_u_deptgrant, ma.id, 'GRANT' FROM public.module_actions ma
  WHERE ma.full_key = 'PayrollProcessing.View';

  -- Seed non-owner ORG_ADMIN via valid transaction-bound promotion claim
  INSERT INTO private.rpc_role_promotion_claims (txid, organization_id, actor_user_id, target_user_id, target_role_id, rpc_name)
  VALUES (pg_catalog.pg_current_xact_id(), v_org_a, v_u_super, v_u_oadmin, v_r_oadmin, 'rpc_assign_organization_admin');
  INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
  VALUES (v_org_a, v_u_oadmin, v_r_oadmin, NULL, false, true);
  INSERT INTO public.user_roles (organization_id, user_id, role_id)
  VALUES (v_org_a, v_u_oadmin, v_r_oadmin);
  DELETE FROM private.rpc_role_promotion_claims WHERE txid = pg_catalog.pg_current_xact_id();

  -- Seed onboarding invitation for v_u_onb1
  INSERT INTO public.organization_onboarding_invitations (token_hash, invited_email, expires_at, created_by)
  VALUES (repeat('f', 64), 'onb1@localpg17.test', now() + interval '24 hours', v_u_super);
END;
$$;

-- ==============================================================================
-- PHASE E — UNIT 1 BEHAVIORAL & SECURITY VALIDATION
-- ==============================================================================
DO $$
DECLARE
  v_org_a   UUID := '11000000-0000-0000-0000-00000000000a';
  v_u_super UUID := '33000000-0000-0000-0000-000000000001';
  v_u_mgr   UUID := '33000000-0000-0000-0000-000000000003';
  v_id      UUID;
  v_row     RECORD;
  v_code    TEXT;
  v_msg     TEXT;
  v_cnt     INT;
BEGIN
  -- E1. Nil UUID rejected with 22023
  BEGIN
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    SET LOCAL ROLE service_role;
    PERFORM public.rpc_record_application_audit_event(
      '00000000-0000-0000-0000-000000000000'::uuid, v_u_super,
      'PLATFORM', 'system', 'sys-1', 'UPDATE'::public.audit_action, 'PLATFORM_SECURITY_EVENT'
    );
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 1', 'E1', 'Reject nil UUID organization_id', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 1', 'E1', 'Reject nil UUID organization_id', v_code = '22023', v_code, v_msg);
  END;

  -- E2. NULL organization_id accepted for platform event; support_session_id stays NULL; actor resolved from profiles
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  v_id := public.rpc_record_application_audit_event(
    NULL::uuid, v_u_super,
    'PLATFORM', 'system', 'sys-pg17', 'CREATE'::public.audit_action, 'PLATFORM_SECURITY_EVENT',
    NULL, '{"source":"pg17"}'::jsonb, '127.0.0.1'::inet, 'pg17-validator'
  );
  RESET ROLE;
  SELECT organization_id, actor_id, actor_name, actor_type, event_code, support_session_id
  INTO v_row FROM public.audit_logs WHERE id = v_id;
  PERFORM pg_temp.rec(
    'Unit 1', 'E2', 'Platform audit RPC attribution & NULL support_session_id',
    v_row.organization_id IS NULL AND v_row.actor_id = v_u_super AND v_row.actor_name = 'Super Admin'
      AND v_row.actor_type = 'SUPER_ADMIN' AND v_row.event_code = 'PLATFORM_SECURITY_EVENT' AND v_row.support_session_id IS NULL,
    '00000', format('id=%s actor=%s type=%s sid=%s', v_id, v_row.actor_name, v_row.actor_type, coalesce(v_row.support_session_id::text, 'NULL'))
  );

  -- E3. Invalid event_code rejected with 23503
  BEGIN
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    SET LOCAL ROLE service_role;
    PERFORM public.rpc_record_application_audit_event(
      v_org_a, v_u_mgr, 'RBAC', 'roles', 'r1', 'UPDATE'::public.audit_action, 'NON_EXISTENT_EVENT'
    );
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 1', 'E3', 'Reject unknown event_code', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 1', 'E3', 'Reject unknown event_code', v_code = '23503', v_code, v_msg);
  END;

  -- E4. Direct authenticated execution of rpc_record_application_audit_event blocked (42501)
  BEGIN
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    SET LOCAL ROLE authenticated;
    PERFORM public.rpc_record_application_audit_event(
      v_org_a, v_u_mgr, 'RBAC', 'roles', 'r1', 'UPDATE'::public.audit_action, 'APPLICATION_AUDIT_EVENT'
    );
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 1', 'E4', 'Block authenticated execution of audit RPC', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 1', 'E4', 'Block authenticated execution of audit RPC', v_code = '42501', v_code, v_msg);
  END;

  -- E5. Direct authenticated INSERT into audit_logs blocked (42501)
  BEGIN
    SET LOCAL ROLE authenticated;
    INSERT INTO public.audit_logs (organization_id, actor_name, actor_type, module_id, entity_type, entity_id, action)
    VALUES (v_org_a, 'Forged', 'USER', 'RBAC', 'roles', 'r1', 'CREATE');
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 1', 'E5', 'Block direct authenticated INSERT on audit_logs', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 1', 'E5', 'Block direct authenticated INSERT on audit_logs', v_code = '42501', v_code, v_msg);
  END;

  -- E6. Audit immutability: UPDATE, DELETE, and TRUNCATE rejected
  BEGIN
    UPDATE public.audit_logs SET actor_name = 'Tampered' WHERE id = v_id;
    PERFORM pg_temp.rec('Unit 1', 'E6a', 'Block UPDATE on audit_logs', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.rec('Unit 1', 'E6a', 'Block UPDATE on audit_logs', true, v_code, v_msg);
  END;

  BEGIN
    DELETE FROM public.audit_logs WHERE id = v_id;
    PERFORM pg_temp.rec('Unit 1', 'E6b', 'Block DELETE on audit_logs', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.rec('Unit 1', 'E6b', 'Block DELETE on audit_logs', true, v_code, v_msg);
  END;

  BEGIN
    TRUNCATE public.audit_logs;
    PERFORM pg_temp.rec('Unit 1', 'E6c', 'Block TRUNCATE on audit_logs', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.rec('Unit 1', 'E6c', 'Block TRUNCATE on audit_logs', true, v_code, v_msg);
  END;

  -- E7. Support access lockdown: service_role & authenticated blocked from support_access_sessions
  BEGIN
    SET LOCAL ROLE service_role;
    PERFORM * FROM public.support_access_sessions;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 1', 'E7', 'Block service_role access to support_access_sessions', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 1', 'E7', 'Block service_role access to support_access_sessions', v_code = '42501', v_code, v_msg);
  END;

  -- E8. user_permissions.effect CHECK constraint rejects invalid effect
  BEGIN
    INSERT INTO public.user_permissions (organization_id, user_id, module_action_id, effect)
    SELECT v_org_a, v_u_mgr, id, 'ALLOW' FROM public.module_actions WHERE full_key = 'Department.View';
    PERFORM pg_temp.rec('Unit 1', 'E8', 'chk_user_permissions_effect rejects invalid value', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.rec('Unit 1', 'E8', 'chk_user_permissions_effect rejects invalid value', v_code = '23514', v_code, v_msg);
  END;

  -- E9. Transaction rollback behavior: rolled-back audit RPC writes leave 0 rows
  BEGIN
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    SET LOCAL ROLE service_role;
    PERFORM public.rpc_record_application_audit_event(
      NULL::uuid, v_u_super, 'PLATFORM', 'rollback_test', 'rb-1', 'CREATE'::public.audit_action, 'PLATFORM_SECURITY_EVENT'
    );
    RAISE EXCEPTION 'INTENTIONAL_ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
  END;
  SELECT count(*) INTO v_cnt FROM public.audit_logs WHERE entity_type = 'rollback_test';
  PERFORM pg_temp.rec('Unit 1', 'E9', 'Audit RPC rolls back atomically with enclosing transaction', v_cnt = 0, '00000', format('rows_after_rollback=%s', v_cnt));
END;
$$;

-- ==============================================================================
-- PHASE F — UNIT 2 SECURITY SCENARIOS (A THROUGH H)
-- ==============================================================================
DO $$
DECLARE
  v_org_a       UUID := '11000000-0000-0000-0000-00000000000a';
  v_org_b       UUID := '11000000-0000-0000-0000-00000000000b';
  v_d_root      UUID := '22000000-0000-0000-0000-000000000001';
  v_d_child     UUID := '22000000-0000-0000-0000-000000000002';
  v_d_under     UUID := '22000000-0000-0000-0000-000000000004';
  v_u_super     UUID := '33000000-0000-0000-0000-000000000001';
  v_u_mgr       UUID := '33000000-0000-0000-0000-000000000003';
  v_u_target    UUID := '33000000-0000-0000-0000-000000000004';
  v_u_inanc     UUID := '33000000-0000-0000-0000-000000000005';
  v_u_onb1      UUID := '33000000-0000-0000-0000-000000000006';
  v_u_onb1_emp  UUID := '33000000-0000-0000-0000-000000000007';
  v_u_deptless  UUID := '33000000-0000-0000-0000-000000000010';
  v_u_deptgrant UUID := '33000000-0000-0000-0000-000000000011';
  v_u_oadmin    UUID := '33000000-0000-0000-0000-000000000012';
  v_u_rogue     UUID := '33000000-0000-0000-0000-000000000013';
  v_r_oadmin    UUID := '44000000-0000-0000-0000-000000000001';
  v_r_mgr       UUID := '44000000-0000-0000-0000-000000000002';
  v_r_clerk     UUID := '44000000-0000-0000-0000-000000000010';
  v_r_super     UUID;

  v_perms       TEXT[];
  v_lin         UUID[];
  v_onb_org     UUID;
  v_onb_dept    UUID;
  v_emp_role    UUID;
  v_custom_role UUID;
  v_res         JSONB;
  v_code        TEXT;
  v_msg         TEXT;
BEGIN
  -- Scenario A: Departmentless ordinary member & inactive-ancestor member fail closed
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  v_perms := public.get_user_effective_permissions(v_org_a, v_u_deptless);
  RESET ROLE;
  PERFORM pg_temp.rec('Unit 2', 'A1', 'Departmentless ordinary role member gets {}', v_perms = ARRAY[]::TEXT[], '00000', format('perms=%s', v_perms));

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  v_perms := public.get_user_effective_permissions(v_org_a, v_u_deptgrant);
  RESET ROLE;
  PERFORM pg_temp.rec('Unit 2', 'A2', 'Departmentless direct GRANT user gets {}', v_perms = ARRAY[]::TEXT[], '00000', format('perms=%s', v_perms));

  v_lin := private.get_valid_active_department_lineage(v_org_a, v_d_under);
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  v_perms := public.get_user_effective_permissions(v_org_a, v_u_inanc);
  RESET ROLE;
  PERFORM pg_temp.rec('Unit 2', 'A3', 'Inactive ancestor lineage returns NULL and resolver returns {}', v_lin IS NULL AND v_perms = ARRAY[]::TEXT[], '00000', format('lineage=%s perms=%s', coalesce(v_lin::text,'NULL'), v_perms));

  -- Scenario B: Departmentless ORG_ADMIN receives Administration recovery ONLY (no PayrollProcessing)
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  v_perms := public.get_user_effective_permissions(v_org_a, v_u_oadmin);
  RESET ROLE;
  PERFORM pg_temp.rec(
    'Unit 2', 'B', 'Departmentless ORG_ADMIN gets Administration recovery only, no PayrollProcessing',
    ('Department.Edit' = ANY(v_perms)) AND ('UserRole.Edit' = ANY(v_perms)) AND NOT ('PayrollProcessing.View' = ANY(v_perms)),
    '00000', format('perms=%s', v_perms)
  );

  -- Scenario C: Explicit DENY overrides grant & cannot be bypassed by departmentless recovery
  INSERT INTO public.user_permissions (organization_id, user_id, module_action_id, effect)
  SELECT v_org_a, v_u_oadmin, id, 'DENY' FROM public.module_actions WHERE full_key = 'Department.View';

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  v_perms := public.get_user_effective_permissions(v_org_a, v_u_oadmin);
  RESET ROLE;
  PERFORM pg_temp.rec(
    'Unit 2', 'C', 'Explicit DENY on Department.View overrides Department.View & Department.Edit even in recovery mode',
    NOT ('Department.View' = ANY(v_perms)) AND NOT ('Department.Edit' = ANY(v_perms)) AND ('UserRole.Edit' = ANY(v_perms)),
    '00000', format('perms=%s', v_perms)
  );
  DELETE FROM public.user_permissions WHERE organization_id = v_org_a AND user_id = v_u_oadmin;

  -- Scenario D: Owner claim enforcement (direct owner INSERT & NULL role_id blocked; onboarding path succeeds)
  BEGIN
    SET LOCAL ROLE service_role;
    INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
    VALUES (v_org_a, v_u_rogue, NULL, NULL, true, true);
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'D1', 'Block owner INSERT with NULL role_id', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'D1', 'Block owner INSERT with NULL role_id', v_msg ~* 'role_id cannot be NULL', v_code, v_msg);
  END;

  BEGIN
    SET LOCAL ROLE service_role;
    INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
    VALUES (v_org_a, v_u_rogue, v_r_clerk, NULL, true, true);
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'D2', 'Block direct owner INSERT without onboarding claim', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'D2', 'Block direct owner INSERT without onboarding claim', v_msg ~* 'valid transaction claim', v_code, v_msg);
  END;

  BEGIN
    SET LOCAL ROLE service_role;
    INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
    VALUES (v_org_a, v_u_rogue, v_r_oadmin, v_d_root, true, true);
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'D3', 'Block direct ORG_ADMIN owner INSERT without onboarding claim', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'D3', 'Block direct ORG_ADMIN owner INSERT without onboarding claim', v_msg ~* 'valid transaction claim|Protected role codes', v_code, v_msg);
  END;

  -- Permitted onboarding path succeeds & cleans up claim (idempotent on re-run)
  SELECT o.id, d.id INTO v_onb_org, v_onb_dept
  FROM public.organizations o
  JOIN public.departments d ON d.organization_id = o.id
  WHERE o.code = 'PG17ONB' LIMIT 1;

  IF v_onb_org IS NULL THEN
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    SET LOCAL ROLE service_role;
    SELECT organization_id, department_id INTO v_onb_org, v_onb_dept
    FROM public.provision_organization_from_onboarding_invitation(
      repeat('f', 64), v_u_onb1, '{"name":"PG17 Onboarded Co","code":"PG17ONB"}'::jsonb, 'HR', 'HR'
    );
    RESET ROLE;
  END IF;
  PERFORM pg_temp.rec(
    'Unit 2', 'D4', 'Permitted onboarding creates initial owner and cleans up claim',
    v_onb_org IS NOT NULL AND NOT EXISTS (SELECT 1 FROM private.rpc_onboarding_owner_claims),
    '00000', format('org=%s dept=%s', v_onb_org, v_onb_dept)
  );

  -- Scenario E (single-session check; multi-session race tested separately in test-concurrency.mjs):
  -- Even with a forged owner claim inside postgres session, second owner for v_onb_org MUST fail (trigger or uq_organization_members_single_owner)
  BEGIN
    INSERT INTO private.rpc_onboarding_owner_claims (txid, organization_id, owner_user_id, target_role_id, invitation_id, rpc_name)
    SELECT pg_catalog.pg_current_xact_id(), v_onb_org, v_u_rogue, r.id, gen_random_uuid(), 'provision_organization_from_onboarding_invitation'
    FROM public.roles r WHERE r.organization_id = v_onb_org AND r.code = 'ORG_ADMIN';
    INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
    SELECT v_onb_org, v_u_rogue, r.id, v_onb_dept, true, true
    FROM public.roles r WHERE r.organization_id = v_onb_org AND r.code = 'ORG_ADMIN';
    DELETE FROM private.rpc_onboarding_owner_claims WHERE txid = pg_catalog.pg_current_xact_id();
    PERFORM pg_temp.rec('Unit 2', 'E-single', 'Second owner rejected even with onboarding claim', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    DELETE FROM private.rpc_onboarding_owner_claims WHERE txid = pg_catalog.pg_current_xact_id();
    PERFORM pg_temp.rec('Unit 2', 'E-single', 'Second owner rejected even with onboarding claim', v_code IN ('23505', '42501', 'P0001'), v_code, v_msg);
  END;

  -- Scenario F: Newly provisioned owner receives UserRole permissions & can assign custom role; ordinary employee cannot
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  v_perms := public.get_user_effective_permissions(v_onb_org, v_u_onb1);
  RESET ROLE;
  PERFORM pg_temp.rec(
    'Unit 2', 'F1', 'Newly provisioned owner receives UserRole.Add & UserRole.Edit (not PayrollProcessing)',
    ('UserRole.Add' = ANY(v_perms)) AND ('UserRole.Edit' = ANY(v_perms)) AND NOT ('PayrollProcessing.View' = ANY(v_perms)),
    '00000', format('owner_perm_count=%s', array_length(v_perms, 1))
  );

  SELECT id INTO v_emp_role FROM public.roles WHERE organization_id = v_onb_org AND code = 'EMPLOYEE';
  SELECT id INTO v_custom_role FROM public.roles WHERE organization_id = v_onb_org AND code = 'PAYROLL_SPEC';
  IF v_custom_role IS NULL THEN
    INSERT INTO public.roles (organization_id, code, name, role_type, is_active)
    VALUES (v_onb_org, 'PAYROLL_SPEC', 'Payroll Specialist', 'CUSTOM', true) RETURNING id INTO v_custom_role;
  END IF;
  INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active)
  VALUES (v_u_onb1_emp, v_onb_org, v_onb_dept, 'Onb1 Emp', 'onb1emp@localpg17.test', false, false, true)
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active)
  VALUES (v_onb_org, v_u_onb1_emp, v_emp_role, v_onb_dept, false, true)
  ON CONFLICT (organization_id, user_id) DO NOTHING;
  INSERT INTO public.user_roles (organization_id, user_id, role_id)
  VALUES (v_onb_org, v_u_onb1_emp, v_emp_role)
  ON CONFLICT (organization_id, user_id) DO NOTHING;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  v_res := public.rpc_assign_user_role(v_onb_org, v_u_onb1_emp, v_custom_role, v_u_onb1);
  RESET ROLE;
  PERFORM pg_temp.rec('Unit 2', 'F2', 'Provisioned owner executes rpc_assign_user_role', (v_res->>'success')::boolean = true, '00000', v_res::text);

  BEGIN
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    SET LOCAL ROLE service_role;
    PERFORM public.rpc_assign_user_role(v_onb_org, v_u_onb1, v_emp_role, v_u_onb1_emp);
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'F3', 'Ordinary employee blocked from rpc_assign_user_role', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'F3', 'Ordinary employee blocked from rpc_assign_user_role', v_code = '42501', v_code, v_msg);
  END;

  -- Scenario G: Non-owner ORG_ADMIN benign updates succeed; identity/org/promotion blocked
  UPDATE public.organization_members SET department_id = v_d_root, auth_version = auth_version + 1, is_active = false
  WHERE organization_id = v_org_a AND user_id = v_u_oadmin;
  UPDATE public.organization_members SET is_active = true
  WHERE organization_id = v_org_a AND user_id = v_u_oadmin;
  PERFORM pg_temp.rec('Unit 2', 'G1', 'Permitted non-owner ORG_ADMIN membership updates succeed', true, '00000', 'department_id, auth_version, is_active toggled');

  BEGIN
    UPDATE public.organization_members SET user_id = v_u_rogue WHERE organization_id = v_org_a AND user_id = v_u_oadmin;
    PERFORM pg_temp.rec('Unit 2', 'G2', 'Block user_id change on organization_members', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.rec('Unit 2', 'G2', 'Block user_id change on organization_members', v_code = '42501', v_code, v_msg);
  END;

  BEGIN
    UPDATE public.organization_members SET organization_id = v_org_b WHERE organization_id = v_org_a AND user_id = v_u_oadmin;
    PERFORM pg_temp.rec('Unit 2', 'G3', 'Block organization_id change on organization_members', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.rec('Unit 2', 'G3', 'Block organization_id change on organization_members', v_code = '42501', v_code, v_msg);
  END;

  BEGIN
    UPDATE public.organization_members SET role_id = v_r_oadmin WHERE organization_id = v_org_a AND user_id = v_u_deptless;
    PERFORM pg_temp.rec('Unit 2', 'G4', 'Block unauthorized role promotion to ORG_ADMIN', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.rec('Unit 2', 'G4', 'Block unauthorized role promotion to ORG_ADMIN', v_code = '42501', v_code, v_msg);
  END;

  -- Scenario H: SuperAdmin assignment restrictions & PO-DEC-05 / PO-DEC-05b fail-closed
  SELECT id INTO v_r_super FROM public.roles WHERE code = 'SUPER_ADMIN' AND organization_id IS NULL LIMIT 1;
  BEGIN
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    SET LOCAL ROLE service_role;
    PERFORM public.rpc_assign_user_role(v_org_a, v_u_target, v_r_super, v_u_mgr);
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'H1', 'SuperAdmin role not assignable via rpc_assign_user_role', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'H1', 'SuperAdmin role not assignable via rpc_assign_user_role', v_code IN ('23514', '42501', '22023'), v_code, v_msg);
  END;

  BEGIN
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    SET LOCAL ROLE service_role;
    PERFORM public.rpc_assign_user_role(v_org_a, v_u_target, v_r_oadmin, v_u_mgr);
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'H2', 'PO-DEC-05 fail-closed: ORG_ADMIN assignment blocked', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'H2', 'PO-DEC-05 fail-closed: ORG_ADMIN assignment blocked', v_code IN ('23514', '42501') AND v_msg ~* 'PO-DEC-05', v_code, v_msg);
  END;

  BEGIN
    UPDATE public.organization_members SET is_owner = true WHERE organization_id = v_org_a AND user_id = v_u_oadmin;
    PERFORM pg_temp.rec('Unit 2', 'H3', 'PO-DEC-05b fail-closed: owner promotion via UPDATE blocked', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.rec('Unit 2', 'H3', 'PO-DEC-05b fail-closed: owner promotion via UPDATE blocked', v_code = '42501', v_code, v_msg);
  END;

  BEGIN
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    SET LOCAL ROLE service_role;
    PERFORM public.rpc_assign_user_role(v_org_a, v_u_target, v_r_mgr, v_u_super);
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'H4', 'READ-02 fail-closed: SuperAdmin support write blocked', false, '00000', 'Unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RESET ROLE;
    PERFORM pg_temp.rec('Unit 2', 'H4', 'READ-02 fail-closed: SuperAdmin support write blocked', v_code = '42501' AND v_msg ~* 'support-session write authorization is disabled', v_code, v_msg);
  END;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SET LOCAL ROLE service_role;
  v_perms := public.get_user_effective_permissions(v_org_a, v_u_super);
  RESET ROLE;
  PERFORM pg_temp.rec('Unit 2', 'H5', 'READ-02 fail-closed: SuperAdmin effective permissions in org = {}', v_perms = ARRAY[]::TEXT[], '00000', format('perms=%s', v_perms));
END;
$$;

-- Print full validation results table
SELECT seq, phase, scenario, status, sqlstate, check_name, detail
FROM pg_temp.validation_results
ORDER BY seq;

SELECT status, count(*) FROM pg_temp.validation_results GROUP BY status ORDER BY status;
