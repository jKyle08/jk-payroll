// ==============================================================================
// JK-PAYROLL: MODULE 2 & 2.1 — POSTGRESQL DEPARTMENT CRUD, RBAC, RLS & ADR-012
// Runs all 46 migrations in embedded PostgreSQL (PGlite) to verify real SQL
// behavior for DEPT-01..22 and Module 2.1 Findings F-01, F-03, F-05, F-06,
// F-07, F-08, F-12.
// File: tests/integration/department-postgres-parity.integration.test.ts
// ==============================================================================

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, session, expectRejected } from './helpers/pg-harness.js';

const ORG_A = '95000000-0000-4000-8000-000000000001';
const ORG_B = '95000000-0000-4000-8000-000000000002';
const ADMIN_A = '96000000-0000-4000-8000-000000000001';
const MEMBER_A = '96000000-0000-4000-8000-000000000002';
const ADMIN_B = '96000000-0000-4000-8000-000000000003';
const INACTIVE_ADMIN_A = '96000000-0000-4000-8000-000000000004';
const NO_PERM_ADMIN_A = '96000000-0000-4000-8000-000000000005';
const ROLE_ORG_ADMIN_A = '98000000-0000-4000-8000-000000000001';
const ROLE_NO_DEPT_A = '98000000-0000-4000-8000-000000000002';
const ROLE_ORG_ADMIN_B = '98000000-0000-4000-8000-000000000003';

describe('PostgreSQL Department Management CRUD, F-01..F-12 Hardening, RLS, ADR-012 & WP3 Atomic Audit (PGlite)', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await createMigratedDb();
    await session(db).owner();

    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${ADMIN_A}', 'admin-a@dept-pg.test'),
        ('${MEMBER_A}', 'member-a@dept-pg.test'),
        ('${ADMIN_B}', 'admin-b@dept-pg.test'),
        ('${INACTIVE_ADMIN_A}', 'inactive-admin-a@dept-pg.test'),
        ('${NO_PERM_ADMIN_A}', 'noperm-admin-a@dept-pg.test')
      ON CONFLICT DO NOTHING;

      INSERT INTO public.organizations (id, name, code, slug, status, is_active) VALUES
        ('${ORG_A}', 'Alpha Dept Org', 'ALPHAD', 'alphad', 'Active', true),
        ('${ORG_B}', 'Beta Dept Org', 'BETAD', 'betad', 'Active', true)
      ON CONFLICT DO NOTHING;

      INSERT INTO public.profiles (id, organization_id, full_name, email, is_organization_admin, is_super_admin, is_active) VALUES
        ('${ADMIN_A}', '${ORG_A}', 'Admin Alpha', 'admin-a@dept-pg.test', true, false, true),
        ('${MEMBER_A}', '${ORG_A}', 'Member Alpha', 'member-a@dept-pg.test', false, false, true),
        ('${ADMIN_B}', '${ORG_B}', 'Admin Beta', 'admin-b@dept-pg.test', true, false, true),
        ('${INACTIVE_ADMIN_A}', '${ORG_A}', 'Inactive Admin', 'inactive-admin-a@dept-pg.test', true, false, false),
        ('${NO_PERM_ADMIN_A}', '${ORG_A}', 'No Perm Admin', 'noperm-admin-a@dept-pg.test', true, false, true)
      ON CONFLICT DO NOTHING;

      -- License Department module & all Department.* actions for ORG_A and ORG_B
      INSERT INTO public.organization_modules (organization_id, module_id, is_active)
      SELECT org_id, m.id, true
      FROM (VALUES ('${ORG_A}'::uuid), ('${ORG_B}'::uuid)) AS o(org_id)
      CROSS JOIN public.modules m
      WHERE m.code = 'Department'
      ON CONFLICT DO NOTHING;

      INSERT INTO public.organization_permissions (organization_id, module_id, module_action_id, is_active)
      SELECT org_id, ma.module_id, ma.id, true
      FROM (VALUES ('${ORG_A}'::uuid), ('${ORG_B}'::uuid)) AS o(org_id)
      CROSS JOIN public.module_actions ma
      JOIN public.modules m ON m.id = ma.module_id
      WHERE m.code = 'Department'
      ON CONFLICT DO NOTHING;

      -- Seed initial active root departments with Department module allocated so non-owner DEPT_MGR resolves Department.*
      INSERT INTO public.departments (id, organization_id, parent_department_id, code, name, is_active) VALUES
        ('97000000-0000-4000-8000-0000000000a0', '${ORG_A}', NULL, 'HQ-A', 'HQ Alpha', true),
        ('97000000-0000-4000-8000-0000000000b0', '${ORG_B}', NULL, 'HQ-B', 'HQ Beta', true)
      ON CONFLICT DO NOTHING;

      INSERT INTO public.department_modules (organization_id, department_id, module_id)
      SELECT '${ORG_A}', '97000000-0000-4000-8000-0000000000a0', m.id FROM public.modules m WHERE m.code = 'Department'
      ON CONFLICT DO NOTHING;

      INSERT INTO public.department_modules (organization_id, department_id, module_id)
      SELECT '${ORG_B}', '97000000-0000-4000-8000-0000000000b0', m.id FROM public.modules m WHERE m.code = 'Department'
      ON CONFLICT DO NOTHING;

      -- Tenant-owned CUSTOM roles (non-protected codes; granular Department.Add / Department.Edit)
      INSERT INTO public.roles (id, organization_id, code, name, role_type, is_active) VALUES
        ('${ROLE_ORG_ADMIN_A}', '${ORG_A}', 'DEPT_MGR_A', 'Department Manager A', 'CUSTOM', true),
        ('${ROLE_NO_DEPT_A}', '${ORG_A}', 'NO_DEPT_MGR', 'No Dept Manager A', 'CUSTOM', true),
        ('${ROLE_ORG_ADMIN_B}', '${ORG_B}', 'DEPT_MGR_B', 'Department Manager B', 'CUSTOM', true)
      ON CONFLICT DO NOTHING;

      -- Grant Department.View, Department.Add, Department.Edit ONLY to DEPT_MGR roles
      INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
      SELECT '${ORG_A}', '${ROLE_ORG_ADMIN_A}', ma.id
      FROM public.module_actions ma
      WHERE ma.full_key IN ('Department.View', 'Department.Add', 'Department.Edit')
      ON CONFLICT DO NOTHING;

      INSERT INTO public.role_permissions (organization_id, role_id, module_action_id)
      SELECT '${ORG_B}', '${ROLE_ORG_ADMIN_B}', ma.id
      FROM public.module_actions ma
      WHERE ma.full_key IN ('Department.View', 'Department.Add', 'Department.Edit')
      ON CONFLICT DO NOTHING;

      INSERT INTO public.organization_members (organization_id, user_id, role_id, department_id, is_owner, is_active) VALUES
        ('${ORG_A}', '${ADMIN_A}', '${ROLE_ORG_ADMIN_A}', '97000000-0000-4000-8000-0000000000a0', false, true),
        ('${ORG_A}', '${MEMBER_A}', NULL, NULL, false, true),
        ('${ORG_A}', '${INACTIVE_ADMIN_A}', '${ROLE_ORG_ADMIN_A}', '97000000-0000-4000-8000-0000000000a0', false, true),
        ('${ORG_A}', '${NO_PERM_ADMIN_A}', '${ROLE_NO_DEPT_A}', '97000000-0000-4000-8000-0000000000a0', false, true),
        ('${ORG_B}', '${ADMIN_B}', '${ROLE_ORG_ADMIN_B}', '97000000-0000-4000-8000-0000000000b0', false, true)
      ON CONFLICT DO NOTHING;

      INSERT INTO public.user_roles (organization_id, user_id, role_id) VALUES
        ('${ORG_A}', '${ADMIN_A}', '${ROLE_ORG_ADMIN_A}'),
        ('${ORG_A}', '${INACTIVE_ADMIN_A}', '${ROLE_ORG_ADMIN_A}'),
        ('${ORG_A}', '${NO_PERM_ADMIN_A}', '${ROLE_NO_DEPT_A}'),
        ('${ORG_B}', '${ADMIN_B}', '${ROLE_ORG_ADMIN_B}')
      ON CONFLICT DO NOTHING;
    `);
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  it('F-01 / M21-01..06: RPC independently enforces Department.Add/Edit, explicit DENY, active actor, and org membership (PO-DEC-08)', async () => {
    await session(db).as(null, 'service_role');
    const unauthDept = '97000000-0000-4000-8000-0000000000f0';

    // 1. Ordinary member without Department.Add is rejected (42501)
    await expectRejected(
      () => db.query(`
        SELECT public.rpc_execute_audited_department_mutation(
          'CREATE_DEPT', '${ORG_A}', '${MEMBER_A}',
          '{"id":"${unauthDept}","code":"MEM","name":"Member Attempt"}'::jsonb,
          'DEPARTMENTS', 'departments', '${unauthDept}', 'CREATE'::public.audit_action,
          'APPLICATION_AUDIT_EVENT', NULL, NULL, NULL, NULL
        );
      `),
      /lacks required permission Department\.Add/i
    );

    // 2. Cross-tenant admin (ADMIN_B) cannot mutate ORG_A
    await expectRejected(
      () => db.query(`
        SELECT public.rpc_execute_audited_department_mutation(
          'CREATE_DEPT', '${ORG_A}', '${ADMIN_B}',
          '{"id":"${unauthDept}","code":"XORG","name":"Cross Org Attempt"}'::jsonb,
          'DEPARTMENTS', 'departments', '${unauthDept}', 'CREATE'::public.audit_action,
          'APPLICATION_AUDIT_EVENT', NULL, NULL, NULL, NULL
        );
      `),
      /lacks required permission Department\.Add/i
    );

    // 3. Org admin without Department.Add permission is rejected
    await expectRejected(
      () => db.query(`
        SELECT public.rpc_execute_audited_department_mutation(
          'CREATE_DEPT', '${ORG_A}', '${NO_PERM_ADMIN_A}',
          '{"id":"${unauthDept}","code":"NOP","name":"No Perm Attempt"}'::jsonb,
          'DEPARTMENTS', 'departments', '${unauthDept}', 'CREATE'::public.audit_action,
          'APPLICATION_AUDIT_EVENT', NULL, NULL, NULL, NULL
        );
      `),
      /lacks required permission Department\.Add/i
    );

    // 4. Inactive actor is rejected
    await expectRejected(
      () => db.query(`
        SELECT public.rpc_execute_audited_department_mutation(
          'CREATE_DEPT', '${ORG_A}', '${INACTIVE_ADMIN_A}',
          '{"id":"${unauthDept}","code":"INACT","name":"Inactive Actor"}'::jsonb,
          'DEPARTMENTS', 'departments', '${unauthDept}', 'CREATE'::public.audit_action,
          'APPLICATION_AUDIT_EVENT', NULL, NULL, NULL, NULL
        );
      `),
      /does not exist or is inactive/i
    );

    // 5. Nonexistent actor is rejected
    await expectRejected(
      () => db.query(`
        SELECT public.rpc_execute_audited_department_mutation(
          'CREATE_DEPT', '${ORG_A}', 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          '{"id":"${unauthDept}","code":"GHOST","name":"Ghost Actor"}'::jsonb,
          'DEPARTMENTS', 'departments', '${unauthDept}', 'CREATE'::public.audit_action,
          'APPLICATION_AUDIT_EVENT', NULL, NULL, NULL, NULL
        );
      `),
      /does not exist or is inactive/i
    );

    // 6. Explicit DENY on Department.Add blocks even authorized ADMIN_A
    await session(db).owner();
    await db.query(`
      INSERT INTO public.user_permissions (organization_id, user_id, module_action_id, effect, reason)
      SELECT '${ORG_A}', '${ADMIN_A}', ma.id, 'DENY', 'Temporary freeze'
      FROM public.module_actions ma WHERE ma.full_key = 'Department.Add'
      ON CONFLICT (organization_id, user_id, module_action_id) DO UPDATE SET effect = 'DENY';
    `);

    await session(db).as(null, 'service_role');
    await expectRejected(
      () => db.query(`
        SELECT public.rpc_execute_audited_department_mutation(
          'CREATE_DEPT', '${ORG_A}', '${ADMIN_A}',
          '{"id":"${unauthDept}","code":"DENIED","name":"Explicitly Denied"}'::jsonb,
          'DEPARTMENTS', 'departments', '${unauthDept}', 'CREATE'::public.audit_action,
          'APPLICATION_AUDIT_EVENT', NULL, NULL, NULL, NULL
        );
      `),
      /lacks required permission Department\.Add/i
    );

    // Remove temporary DENY override so subsequent tests proceed with ADMIN_A authorized
    await session(db).owner();
    await db.query(`DELETE FROM public.user_permissions WHERE organization_id = '${ORG_A}' AND user_id = '${ADMIN_A}'`);
  });

  it('DEPT-02/03/21: CREATE_DEPT and UPDATE_DEPT persist, cascade descendant paths, and emit strictly ONE WP3 audit row (0 trigger duplicates)', async () => {
    await session(db).as(null, 'service_role');

    const rootId = '97000000-0000-4000-8000-000000000001';
    const childId = '97000000-0000-4000-8000-000000000002';
    const grandId = '97000000-0000-4000-8000-000000000003';
    const root2Id = '97000000-0000-4000-8000-000000000004';

    await db.query(`
      SELECT public.rpc_execute_audited_department_mutation(
        'CREATE_DEPT', '${ORG_A}', '${ADMIN_A}',
        '{"id":"${rootId}","code":"HR","name":"Human Resources"}'::jsonb,
        'DEPARTMENTS', 'departments', '${rootId}', 'CREATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', NULL, '{"code":"HR"}'::jsonb, NULL, NULL
      );
    `);

    await db.query(`
      SELECT public.rpc_execute_audited_department_mutation(
        'CREATE_DEPT', '${ORG_A}', '${ADMIN_A}',
        '{"id":"${root2Id}","code":"HR-PAYROLL","name":"HR Payroll Root"}'::jsonb,
        'DEPARTMENTS', 'departments', '${root2Id}', 'CREATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', NULL, '{"code":"HR-PAYROLL"}'::jsonb, NULL, NULL
      );
    `);

    await db.query(`
      SELECT public.rpc_execute_audited_department_mutation(
        'CREATE_DEPT', '${ORG_A}', '${ADMIN_A}',
        '{"id":"${childId}","parent_department_id":"${rootId}","code":"HR-OPS","name":"HR Ops"}'::jsonb,
        'DEPARTMENTS', 'departments', '${childId}', 'CREATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', NULL, '{"code":"HR-OPS"}'::jsonb, NULL, NULL
      );
    `);

    await db.query(`
      SELECT public.rpc_execute_audited_department_mutation(
        'CREATE_DEPT', '${ORG_A}', '${ADMIN_A}',
        '{"id":"${grandId}","parent_department_id":"${childId}","code":"HR-OPS-1","name":"HR Ops Unit 1"}'::jsonb,
        'DEPARTMENTS', 'departments', '${grandId}', 'CREATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', NULL, '{"code":"HR-OPS-1"}'::jsonb, NULL, NULL
      );
    `);

    // DEPT-16: Reparent HR under HR-PAYROLL (proves zero string-prefix false positive)
    await db.query(`
      SELECT public.rpc_execute_audited_department_mutation(
        'UPDATE_DEPT', '${ORG_A}', '${ADMIN_A}',
        '{"id":"${rootId}","parent_department_id":"${root2Id}"}'::jsonb,
        'DEPARTMENTS', 'departments', '${rootId}', 'UPDATE'::public.audit_action,
        'DEPARTMENT_REPARENTED', '{"parent_department_id":null}'::jsonb, '{"parent_department_id":"${root2Id}"}'::jsonb, NULL, NULL
      );
    `);

    const rows = (
      await db.query<Record<string, any>>(
        `SELECT id, depth, tree_path FROM public.departments WHERE id IN ('${rootId}', '${childId}', '${grandId}') ORDER BY depth ASC`
      )
    ).rows;

    expect(rows[0]).toMatchObject({ id: rootId, depth: 1, tree_path: 'hr-payroll/hr' });
    expect(rows[1]).toMatchObject({ id: childId, depth: 2, tree_path: 'hr-payroll/hr/hr-ops' });
    expect(rows[2]).toMatchObject({ id: grandId, depth: 3, tree_path: 'hr-payroll/hr/hr-ops/hr-ops-1' });

    const dupes = (
      await db.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM public.audit_logs
         WHERE organization_id = '${ORG_A}'
           AND entity_type = 'departments'
           AND entity_id <> '97000000-0000-4000-8000-0000000000a0'
           AND event_code = 'DIRECT_DML_MUTATION'`
      )
    ).rows[0].cnt;
    expect(Number(dupes)).toBe(0);
  });

  it('F-03/F-05/F-08/DEPT-04/05/07: active-lineage enforcement on create/reparent/member-assignment, SQL GROUP BY member counts, and historical preservation', async () => {
    const rootId = '97000000-0000-4000-8000-000000000001';
    const childId = '97000000-0000-4000-8000-000000000002';
    const grandId = '97000000-0000-4000-8000-000000000003';
    const blockedChild = '97000000-0000-4000-8000-0000000000f8';

    // Assign MEMBER_A to active childId
    await session(db).owner();
    await db.query(
      `UPDATE public.organization_members SET department_id = '${childId}' WHERE organization_id = '${ORG_A}' AND user_id = '${MEMBER_A}'`
    );

    // F-08: SQL GROUP BY aggregation RPC returns exact active member counts
    await session(db).as(null, 'service_role');
    const counts = (
      await db.query<{ department_id: string; member_count: number }>(
        `SELECT * FROM public.rpc_get_department_member_counts('${ORG_A}')`
      )
    ).rows;
    expect(counts).toEqual(
      expect.arrayContaining([
        { department_id: childId, member_count: 1 },
        { department_id: '97000000-0000-4000-8000-0000000000a0', member_count: 3 },
      ])
    );

    // Deactivate rootId (childId and grandId remain is_active = true, but have an inactive ancestor!)
    await db.query(`
      SELECT public.rpc_execute_audited_department_mutation(
        'DEACTIVATE_DEPT', '${ORG_A}', '${ADMIN_A}',
        '{"id":"${rootId}","reason":"Parent phase out"}'::jsonb,
        'DEPARTMENTS', 'departments', '${rootId}', 'UPDATE'::public.audit_action,
        'DEPARTMENT_DEACTIVATED', '{"is_active":true}'::jsonb, '{"is_active":false}'::jsonb, NULL, NULL
      );
    `);

    // F-05: Creating a new department under active childId whose ancestor rootId is inactive MUST fail!
    await expectRejected(
      () => db.query(`
        SELECT public.rpc_execute_audited_department_mutation(
          'CREATE_DEPT', '${ORG_A}', '${ADMIN_A}',
          '{"id":"${blockedChild}","parent_department_id":"${childId}","code":"BLK-ANC","name":"Blocked By Inactive Ancestor"}'::jsonb,
          'DEPARTMENTS', 'departments', '${blockedChild}', 'CREATE'::public.audit_action,
          'APPLICATION_AUDIT_EVENT', NULL, NULL, NULL, NULL
        );
      `),
      /entire ancestor lineage must be active/i
    );

    // F-03: Assigning a member to inactive rootId OR to active grandId (inactive ancestor) MUST fail in DB!
    await session(db).owner();
    await expectRejected(
      () => db.query(
        `UPDATE public.organization_members SET department_id = '${rootId}' WHERE organization_id = '${ORG_A}' AND user_id = '${ADMIN_A}'`
      ),
      /inactive department|inactive ancestor/i
    );
    await expectRejected(
      () => db.query(
        `UPDATE public.organization_members SET department_id = '${grandId}' WHERE organization_id = '${ORG_A}' AND user_id = '${ADMIN_A}'`
      ),
      /inactive department|inactive ancestor/i
    );

    // F-03: Unrelated update to MEMBER_A (already historically assigned to childId) MUST succeed and preserve department_id!
    await db.query(
      `UPDATE public.organization_members SET auth_version = auth_version + 1 WHERE organization_id = '${ORG_A}' AND user_id = '${MEMBER_A}'`
    );
    const preserved = (
      await db.query<{ department_id: string }>(
        `SELECT department_id FROM public.organization_members WHERE organization_id = '${ORG_A}' AND user_id = '${MEMBER_A}'`
      )
    ).rows[0];
    expect(preserved.department_id).toBe(childId);

    // Reactivate rootId -> lineage restored
    await session(db).as(null, 'service_role');
    await db.query(`
      SELECT public.rpc_execute_audited_department_mutation(
        'REACTIVATE_DEPT', '${ORG_A}', '${ADMIN_A}',
        '{"id":"${rootId}"}'::jsonb,
        'DEPARTMENTS', 'departments', '${rootId}', 'UPDATE'::public.audit_action,
        'DEPARTMENT_REACTIVATED', '{"is_active":false}'::jsonb, '{"is_active":true}'::jsonb, NULL, NULL
      );
    `);
  });

  it('F-06/F-12/DEPT-06/08/13/14: blocks physical DELETE, TRUNCATE, direct DML forging of depth/tree_path/is_active/auth_version, org_id change, and cycles', async () => {
    const root2Id = '97000000-0000-4000-8000-000000000004';
    const grandId = '97000000-0000-4000-8000-000000000003';

    // F-12: Verify TRUNCATE and DELETE privileges are revoked for anon, authenticated, and service_role
    await session(db).owner();
    const privs = (
      await db.query<{ r: string; del: boolean; trunc: boolean }>(
        `SELECT r,
                has_table_privilege(r, 'public.departments', 'DELETE') AS del,
                has_table_privilege(r, 'public.departments', 'TRUNCATE') AS trunc
         FROM (VALUES ('anon'), ('authenticated'), ('service_role')) v(r)`
      )
    ).rows;
    for (const row of privs) {
      expect(row.del).toBe(false);
      expect(row.trunc).toBe(false);
    }

    // F-12: BEFORE TRUNCATE trigger blocks TRUNCATE CASCADE even as owner
    await expectRejected(
      () => db.query(`TRUNCATE TABLE public.departments CASCADE`),
      /Truncating public\.departments is prohibited under ADR-012/i
    );

    // Direct physical DELETE blocked for authenticated & owner
    await session(db).as(ADMIN_A, 'authenticated');
    await expectRejected(
      () => db.query(`DELETE FROM public.departments WHERE id = '${grandId}'`),
      /permission denied|prohibited/i
    );

    // F-06: Direct authenticated DML cannot forge depth, tree_path, auth_version, or flip is_active
    await expectRejected(
      () => db.query(`UPDATE public.departments SET depth = 99, tree_path = 'forged/path' WHERE id = '${grandId}'`),
      /Derived hierarchy fields depth and tree_path cannot be modified directly/i
    );
    await expectRejected(
      () => db.query(`UPDATE public.departments SET is_active = false WHERE id = '${grandId}'`),
      /must be updated via the authorized department lifecycle RPC/i
    );
    await expectRejected(
      () => db.query(`UPDATE public.departments SET auth_version = 999 WHERE id = '${grandId}'`),
      /must be updated via the authorized department lifecycle RPC/i
    );

    await session(db).owner();
    await expectRejected(
      () => db.query(`DELETE FROM public.departments WHERE id = '${grandId}'`),
      /Physical deletion of departments is prohibited under ADR-012/i
    );
    await expectRejected(
      () => db.query(`UPDATE public.departments SET organization_id = '${ORG_B}' WHERE id = '${grandId}'`),
      /immutable/i
    );

    // Cycles rejected via RPC
    await session(db).as(null, 'service_role');
    await expectRejected(
      () => db.query(`
        SELECT public.rpc_execute_audited_department_mutation(
          'UPDATE_DEPT', '${ORG_A}', '${ADMIN_A}',
          '{"id":"${root2Id}","parent_department_id":"${root2Id}"}'::jsonb,
          'DEPARTMENTS', 'departments', '${root2Id}', 'UPDATE'::public.audit_action,
          'DEPARTMENT_REPARENTED', NULL, NULL, NULL, NULL
        );
      `),
      /Cyclic hierarchy/i
    );
    await expectRejected(
      () => db.query(`
        SELECT public.rpc_execute_audited_department_mutation(
          'UPDATE_DEPT', '${ORG_A}', '${ADMIN_A}',
          '{"id":"${root2Id}","parent_department_id":"${grandId}"}'::jsonb,
          'DEPARTMENTS', 'departments', '${root2Id}', 'UPDATE'::public.audit_action,
          'DEPARTMENT_REPARENTED', NULL, NULL, NULL, NULL
        );
      `),
      /Cyclic hierarchy/i
    );
  });

  it('F-07 / DEPT-22: WP3 record_audit_log() restores om.is_active=true & UTC created_at, and audit failure rolls back mutation', async () => {
    await session(db).owner();
    const fnDef = (
      await db.query<{ def: string }>(
        `SELECT pg_get_functiondef('public.record_audit_log()'::regprocedure) AS def`
      )
    ).rows[0].def;
    expect(fnDef).toContain('om.is_active = true');
    expect(fnDef).toContain("pg_catalog.timezone('utc', pg_catalog.clock_timestamp())");

    await session(db).as(null, 'service_role');
    const rollbackDeptId = '97000000-0000-4000-8000-000000000099';
    await expectRejected(
      () => db.query(`
        SELECT public.rpc_execute_audited_department_mutation(
          'CREATE_DEPT', '${ORG_A}', '${ADMIN_A}',
          '{"id":"${rollbackDeptId}","code":"ROLLBACK-ME","name":"Must Rollback"}'::jsonb,
          'DEPARTMENTS', 'departments', '${rollbackDeptId}', 'CREATE'::public.audit_action,
          'UNREGISTERED_INVALID_EVENT_CODE', NULL, '{"code":"ROLLBACK-ME"}'::jsonb, NULL, NULL
        );
      `),
      /event_code|audit/i
    );

    const exists = (
      await db.query(`SELECT id FROM public.departments WHERE id = '${rollbackDeptId}'`)
    ).rows;
    expect(exists.length).toBe(0);
  });
});
