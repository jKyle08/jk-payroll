// ==============================================================================
// JK-PAYROLL: MODULE 2 & 2.1 — DEPARTMENT CRUD, SECURITY & ADR-012 SUITE
// Covers DEPT-01..25 and Module 2.1 Findings F-01 through F-12
// File: tests/department-crud-security-and-lifecycle.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import { departmentService, DepartmentServiceError } from '../src/features/departments/department.service.js';
import { departmentController } from '../src/features/departments/department.controller.js';
import { userService } from '../src/features/users/user.service.js';
import { AuditPersistenceError } from '../src/features/audit-logs/audit-logs.service.js';
import { hasActiveDepartmentLineage } from '../src/features/departments/services/department.client.js';

const ORG_A = '00000000-0000-0000-0000-000000000001';
const ORG_B = '11111111-1111-4111-8111-111111111112';
const MOD_DEPT = 'a0000000-0000-0000-0000-000000000012';
const ACT_DEPT_ADD = 'b0000000-0000-0000-0000-000000000122';
const ACT_DEPT_EDIT = 'b0000000-0000-0000-0000-000000000123';

function makeRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('Module 2 & 2.1: Department CRUD, Granular RBAC, Lineage, Persistence & ADR-012', () => {
  const app = createApp();

  beforeEach(() => {
    vi.restoreAllMocks();
    departmentService.setPersistenceMode('auto');
    db.resetTestData();
    db.seedCatalog();
    db.tenants.set(ORG_B, {
      id: ORG_B,
      name: 'Beta Corp',
      code: 'BETA',
      isActive: true,
      status: 'Active',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  afterEach(() => {
    departmentService.setPersistenceMode('auto');
    vi.restoreAllMocks();
  });

  it('F-01 / M21-01..03: Express routes enforce granular Department.Add / Department.Edit and honor explicit DENY', async () => {
    const tenant = db.createTenant({ name: 'Perm Org', code: 'PERMORG', status: 'Active', isActive: true });
    const adminNoDeptMod = db.createProfile({
      id: 'c1000000-0000-4000-8000-000000000001',
      tenantId: tenant.id,
      fullName: 'Admin Without Dept Perm',
      email: 'admin-nodp@perm.test',
      isTenantAdmin: true,
      isSuperAdmin: false,
      isActive: true,
    });
    const adminToken = generateTestToken({ userId: adminNoDeptMod.id, tenantId: tenant.id, isTenantAdmin: true });

    // 1. Even an Org Admin WITHOUT Department.Add is denied (403)
    const deniedCreate = await request(app)
      .post('/api/departments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'DENY-1', name: 'Should Fail Without Perm' });
    expect(deniedCreate.status).toBe(403);
    expect(deniedCreate.body.requiredPermission).toBe('Department.Add');

    // 2. Enable Department module -> now admin holds Department.Add & Department.Edit
    db.setTenantModules(tenant.id, [MOD_DEPT]);
    const okCreate = await request(app)
      .post('/api/departments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'PERM-1', name: 'Permitted Dept' });
    expect(okCreate.status).toBe(201);
    const createdId = okCreate.body.data.id;

    // 3. Explicit DENY on Department.Edit blocks update & deactivate even for Org Admin
    db.userPermissions.push({
      tenantId: tenant.id,
      userId: adminNoDeptMod.id,
      moduleActionId: ACT_DEPT_EDIT,
      effect: 'DENY',
      grantedAt: new Date(),
    });

    const deniedEdit = await request(app)
      .put(`/api/departments/${createdId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Blocked Edit' });
    expect(deniedEdit.status).toBe(403);
    expect(deniedEdit.body.requiredPermission).toBe('Department.Edit');

    const deniedDeact = await request(app)
      .post(`/api/departments/${createdId}/deactivate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Blocked' });
    expect(deniedDeact.status).toBe(403);

    // 4. Ordinary member with explicit Department.Add grant in active dept can create
    const memberDept = db.createDepartment({ organizationId: tenant.id, code: 'OPS', name: 'Ops' });
    db.allocateDepartmentModules(tenant.id, memberDept.id, [MOD_DEPT]);
    const member = db.createProfile({
      id: 'c1000000-0000-4000-8000-000000000002',
      tenantId: tenant.id,
      departmentId: memberDept.id,
      fullName: 'Delegated Member',
      email: 'member@perm.test',
      isTenantAdmin: false,
      isSuperAdmin: false,
      isActive: true,
    });
    db.userPermissions.push({
      tenantId: tenant.id,
      userId: member.id,
      moduleActionId: ACT_DEPT_ADD,
      effect: 'GRANT',
      grantedAt: new Date(),
    });
    const memberToken = generateTestToken({ userId: member.id, tenantId: tenant.id });

    const memberCreate = await request(app)
      .post('/api/departments')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ code: 'MEM-OK', name: 'Member Granted Create' });
    expect(memberCreate.status).toBe(201);

    // But member without Department.Edit cannot edit
    const memberEdit = await request(app)
      .put(`/api/departments/${memberCreate.body.data.id}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ name: 'No Edit Perm' });
    expect(memberEdit.status).toBe(403);
  });

  it('DEPT-09/10: fails closed on missing tenant context and denies cross-tenant reads & mutations', async () => {
    const deptB = db.createDepartment({
      organizationId: ORG_B,
      code: 'BETA-HQ',
      name: 'Beta HQ',
      isActive: true,
    });

    await expect(
      departmentService.listDepartments({}, { isSuperAdmin: false, tenantId: undefined })
    ).rejects.toMatchObject({ statusCode: 403, code: 'MISSING_TENANT_CONTEXT' });

    await expect(
      departmentService.getDepartmentById(deptB.id, { isSuperAdmin: false, tenantId: undefined })
    ).rejects.toMatchObject({ statusCode: 403, code: 'MISSING_TENANT_CONTEXT' });

    await expect(
      departmentService.listDepartments(
        { organizationId: ORG_B },
        { isSuperAdmin: false, tenantId: ORG_A }
      )
    ).rejects.toMatchObject({ statusCode: 403, code: 'CROSS_TENANT_FORBIDDEN' });

    const crossRead = await departmentService.getDepartmentById(deptB.id, {
      isSuperAdmin: false,
      tenantId: ORG_A,
    });
    expect(crossRead).toBeUndefined();

    await expect(
      departmentService.updateDepartment(
        deptB.id,
        { name: 'Hijacked' },
        { isSuperAdmin: false, tenantId: ORG_A }
      )
    ).rejects.toMatchObject({ statusCode: 403, code: 'CROSS_TENANT_FORBIDDEN' });

    await expect(
      departmentService.deactivateDepartment(deptB.id, 'Hack', {
        isSuperAdmin: false,
        tenantId: ORG_A,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: 'CROSS_TENANT_FORBIDDEN' });

    await expect(
      departmentService.reactivateDepartment(deptB.id, {
        isSuperAdmin: false,
        tenantId: ORG_A,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: 'CROSS_TENANT_FORBIDDEN' });

    await expect(
      departmentService.createDepartment(
        {
          organizationId: ORG_A,
          parentDepartmentId: deptB.id,
          code: 'CROSS-P',
          name: 'Cross Parent Attempt',
        },
        { isSuperAdmin: false, tenantId: ORG_A }
      )
    ).rejects.toMatchObject({ statusCode: 403, code: 'CROSS_TENANT_PARENT_FORBIDDEN' });
  });

  it('DEPT-08 & F-10: organizationId is immutable and mixed field+isActive updates are rejected on ordinary update', async () => {
    const deptA = await departmentService.createDepartment(
      { organizationId: ORG_A, code: 'IMMUT-A', name: 'Immutable Org Dept' },
      { isSuperAdmin: false, tenantId: ORG_A }
    );

    await expect(
      departmentService.updateDepartment(
        deptA.id,
        { organizationId: ORG_B, name: 'Attempt Move Org' },
        { isSuperAdmin: false, tenantId: ORG_A }
      )
    ).rejects.toMatchObject({ statusCode: 403, code: 'ORGANIZATION_IMMUTABLE' });

    // F-10: Mixed or lifecycle toggle via ordinary PUT/PATCH is rejected cleanly (no 2-tx partial commit)
    await expect(
      departmentService.updateDepartment(
        deptA.id,
        { name: 'Rename And Deactivate', isActive: false },
        { isSuperAdmin: false, tenantId: ORG_A }
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'LIFECYCLE_USE_DEDICATED_ENDPOINT' });

    // Verify zero partial mutation occurred
    const unchanged = await departmentService.getDepartmentById(deptA.id, {
      isSuperAdmin: false,
      tenantId: ORG_A,
    });
    expect(unchanged?.name).toBe('Immutable Org Dept');
    expect(unchanged?.isActive).toBe(true);
  });

  it('DEPT-06/07: DELETE /api/departments/:id returns 405; deactivation/reactivation preserves ID', async () => {
    const dept = await departmentService.createDepartment(
      { organizationId: ORG_A, code: 'LIFE-01', name: 'Lifecycle Dept' },
      { isSuperAdmin: false, tenantId: ORG_A }
    );

    const req: any = {
      params: { id: dept.id },
      user: { userId: 'u-admin', isSuperAdmin: false, isOrganizationAdmin: true, tenantId: ORG_A },
    };
    const res = makeRes();
    await departmentController.deleteDepartment(req, res);

    expect(res.statusCode).toBe(405);
    expect(res.body.code).toBe('DEPARTMENT_PHYSICAL_DELETE_PROHIBITED');

    const deactRes = makeRes();
    await departmentController.deactivateDepartment({ ...req, body: { reason: 'Unit sunset' } }, deactRes);
    expect(deactRes.statusCode).toBe(200);
    expect(deactRes.body.data.id).toBe(dept.id);
    expect(deactRes.body.data.isActive).toBe(false);

    const reactRes = makeRes();
    await departmentController.reactivateDepartment(req, reactRes);
    expect(reactRes.statusCode).toBe(200);
    expect(reactRes.body.data.id).toBe(dept.id);
    expect(reactRes.body.data.isActive).toBe(true);
  });

  it('F-03/F-05/DEPT-13..17: enforces active ancestor lineage on create, reparent, user assignment, and status=Active listing; allows HR -> HR-PAYROLL & deep 8-level chains', async () => {
    const actor = { isSuperAdmin: false, tenantId: ORG_A };

    const hr = await departmentService.createDepartment(
      { organizationId: ORG_A, code: 'HRX', name: 'HR Sibling' },
      actor
    );
    const hrPayroll = await departmentService.createDepartment(
      { organizationId: ORG_A, code: 'HRX-PAYROLL', name: 'HR Payroll Sibling' },
      actor
    );

    // Prefix collision check: HRX under HRX-PAYROLL succeeds
    const movedHr = await departmentService.updateDepartment(
      hr.id,
      { parentDepartmentId: hrPayroll.id },
      actor
    );
    expect(movedHr.parentDepartmentId).toBe(hrPayroll.id);

    const grandChild = await departmentService.createDepartment(
      { organizationId: ORG_A, parentDepartmentId: hr.id, code: 'HRX-GC', name: 'Grandchild' },
      actor
    );

    // Self-parent and 3-level indirect cycle rejected
    await expect(
      departmentService.updateDepartment(hr.id, { parentDepartmentId: hr.id }, actor)
    ).rejects.toMatchObject({ statusCode: 400, code: 'SELF_PARENT_FORBIDDEN' });

    await expect(
      departmentService.updateDepartment(hrPayroll.id, { parentDepartmentId: grandChild.id }, actor)
    ).rejects.toMatchObject({ statusCode: 400, code: 'CYCLIC_HIERARCHY' });

    // Deactivate hrPayroll (root) -> hr and grandChild remain isActive=true, but have an INACTIVE ancestor!
    await departmentService.deactivateDepartment(hrPayroll.id, 'Root pause', actor);

    // F-05: Creating a child under active grandChild (inactive ancestor) is REJECTED
    await expect(
      departmentService.createDepartment(
        {
          organizationId: ORG_A,
          parentDepartmentId: grandChild.id,
          code: 'UNDER-INACT-ANC',
          name: 'Blocked Under Inactive Ancestor',
        },
        actor
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'INACTIVE_PARENT_DEPARTMENT' });

    // F-05: status='Active' list excludes departments with inactive ancestors
    const activeOnly = await departmentService.listDepartments({ status: 'Active' }, actor);
    expect(activeOnly.items.some((d) => d.id === grandChild.id)).toBe(false);
    expect(activeOnly.items.some((d) => d.id === hr.id)).toBe(false);

    // F-05: Client helper hasActiveDepartmentLineage returns false for grandChild
    const allDepts = (await departmentService.listDepartments({ status: 'All' }, actor)).items;
    expect(hasActiveDepartmentLineage(allDepts, grandChild.id)).toBe(false);

    // F-03: userService.createUser rejects assignment to inactive department OR active dept with inactive ancestor
    expect(() =>
      userService.createUser(
        {
          tenantId: ORG_A,
          departmentId: hrPayroll.id,
          fullName: 'Bad Assign 1',
          email: 'bad1@test.com',
        } as any,
        actor
      )
    ).toThrow(/inactive/i);

    expect(() =>
      userService.createUser(
        {
          tenantId: ORG_A,
          departmentId: grandChild.id,
          fullName: 'Bad Assign 2',
          email: 'bad2@test.com',
        } as any,
        actor
      )
    ).toThrow(/inactive ancestor/i);

    // Deep hierarchy (8 levels) not truncated
    let parentId: string | null = null;
    const chainIds: string[] = [];
    for (let i = 0; i < 8; i++) {
      const node = await departmentService.createDepartment(
        { organizationId: ORG_A, parentDepartmentId: parentId, code: `DEEP-${i}`, name: `Deep ${i}` },
        actor
      );
      chainIds.push(node.id);
      parentId = node.id;
    }
    expect((await departmentService.getDepartmentAncestors(ORG_A, chainIds[7])).length).toBe(8);
    expect((await departmentService.getDepartmentSubTree(ORG_A, chainIds[0])).length).toBe(8);
  });

  it('F-02/F-08/F-11: explicit postgres mode paginates via .range(), aggregates counts via SQL RPC, propagates DB errors, and fails closed on missing persisted RPC row', async () => {
    departmentService.setPersistenceMode('postgres');

    // 1. Live PG read error propagates (zero silent fallback)
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
      from: () => ({
        select: () => ({
          order: () => ({
            order: () => ({
              range: () => ({
                eq: async () => ({ data: null, error: { message: 'PG connection lost' } }),
              }),
            }),
          }),
        }),
      }),
    } as any);

    await expect(
      departmentService.listDepartments({}, { isSuperAdmin: false, tenantId: ORG_A })
    ).rejects.toBeInstanceOf(DepartmentServiceError);

    // 2. F-08: Multi-page PostgREST fetch (>1000 rows) + SQL GROUP BY rpc_get_department_member_counts
    const page1 = Array.from({ length: 1000 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      organization_id: ORG_A,
      parent_department_id: null,
      code: `P1-${i}`,
      name: `Page1 Dept ${i}`,
      depth: 0,
      tree_path: `p1-${i}`,
      is_active: true,
    }));
    const page2 = [
      {
        id: '00000000-0000-4000-8000-000000001001',
        organization_id: ORG_A,
        parent_department_id: null,
        code: 'P2-0',
        name: 'Page2 Dept 0',
        depth: 0,
        tree_path: 'p2-0',
        is_active: true,
      },
    ];
    const rangeCalls: Array<[number, number]> = [];
    const rpcMock = vi.fn().mockImplementation(async (fn: string) => {
      if (fn === 'rpc_get_department_member_counts') {
        return { data: [{ department_id: page2[0].id, member_count: 7 }], error: null };
      }
      // Malformed RPC response without persisted department row (for F-11 test below)
      return { data: { auditId: 'a1' }, error: null };
    });

    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
      from: (table: string) => {
        if (table === 'departments') {
          return {
            select: () => ({
              order: () => ({
                order: () => ({
                  range: (from: number, to: number) => {
                    rangeCalls.push([from, to]);
                    return {
                      eq: async () => ({ data: from === 0 ? page1 : page2, error: null }),
                    };
                  },
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            in: async () => ({ data: [], error: null }),
          }),
        };
      },
      rpc: rpcMock,
    } as any);

    const pagedResult = await departmentService.listDepartments({}, { isSuperAdmin: false, tenantId: ORG_A });
    expect(pagedResult.total).toBe(1001);
    expect(rangeCalls).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(rpcMock).toHaveBeenCalledWith('rpc_get_department_member_counts', { p_organization_id: ORG_A });
    expect(pagedResult.items.find((d) => d.id === page2[0].id)?.memberCount).toBe(7);

    // 3. F-11: Malformed RPC response lacking persisted department row fails closed (no in-memory fallthrough)
    const countBefore = db.departments.size;
    await expect(
      departmentService.createDepartment(
        { organizationId: ORG_A, code: 'NO-ROW', name: 'Missing Row' },
        { isSuperAdmin: false, tenantId: ORG_A }
      )
    ).rejects.toMatchObject({ statusCode: 500, code: 'PERSISTENCE_CONFIRMATION_MISSING' });
    expect(db.departments.size).toBe(countBefore);

    // 4. Audit RPC failure propagates AuditPersistenceError
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
      from: () => ({
        select: () => ({
          order: () => ({
            order: () => ({
              range: () => ({
                eq: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        }),
      }),
      rpc: vi.fn().mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Audit failed' } }),
    } as any);

    await expect(
      departmentService.createDepartment(
        { organizationId: ORG_A, code: 'FAIL-RPC', name: 'Should Rollback' },
        { isSuperAdmin: false, tenantId: ORG_A }
      )
    ).rejects.toBeInstanceOf(AuditPersistenceError);
  });

  it('F-04/F-12/DEPT-19/23: zero physical Delete UI/client paths, zero hardcoded DEFAULT_FACILITY_DEPARTMENTS fallback in UserRoleFormPage, and active-lineage filtering in selectors', () => {
    const deptDir = path.resolve(process.cwd(), 'src/features/departments/components');
    for (const file of [
      'DepartmentMain.tsx',
      'DepartmentTable.tsx',
      'DepartmentTableRow.tsx',
      'DepartmentDetailsPanel.tsx',
      'department-tree.tsx',
    ]) {
      const content = fs.readFileSync(path.join(deptDir, file), 'utf-8');
      expect(content).not.toContain('Delete Department');
      expect(content).not.toContain('Trash2');
    }

    // F-12: deleteDepartment removed from department.client.ts
    const clientSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/features/departments/services/department.client.ts'),
      'utf-8'
    );
    expect(clientSrc).not.toContain('export async function deleteDepartment');

    // F-05: MoveDepartmentModal & DepartmentFormPage use hasActiveDepartmentLineage
    expect(fs.readFileSync(path.join(deptDir, 'MoveDepartmentModal.tsx'), 'utf-8')).toContain(
      'hasActiveDepartmentLineage'
    );
    expect(fs.readFileSync(path.join(deptDir, 'DepartmentFormPage.tsx'), 'utf-8')).toContain(
      'hasActiveDepartmentLineage'
    );

    // F-04: UserRoleFormPage does NOT fall back to DEFAULT_FACILITY_DEPARTMENTS in operational state/effect
    const userRoleForm = fs.readFileSync(
      path.resolve(process.cwd(), 'src/features/roles/components/UserRoleFormPage.tsx'),
      'utf-8'
    );
    expect(userRoleForm).toContain('status=Active');
    expect(userRoleForm).not.toContain('DEFAULT_FACILITY_DEPARTMENTS[tenantId]');
    expect(userRoleForm).not.toContain('DEFAULT_FACILITY_DEPARTMENTS[DEFAULT_ORGANIZATIONS[0].id]');
    expect(userRoleForm).toContain('departmentsError');
  });
});
