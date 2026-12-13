// ==============================================================================
// PAYPULSE — WP-1 API AUTHORIZATION & PAYROLL PERMISSION SEPARATION TEST SUITE
// File: tests/wp1-audit-and-payroll-authorization.test.ts
// Scope:
//   - PO-DEC-06 Audit Log API Authorization (S5-DEC-T06..T09):
//       * Platform SuperAdmin: platform-wide + PLATFORM filter + detail by ID
//       * Verified Organization Owner: own-org only; blocked from foreign org & PLATFORM
//       * Non-owner ORG_ADMIN without AuditLogs.View: HTTP 403 (blanket bypass removed)
//       * Non-owner ORG_ADMIN with explicit AuditLogs.View: HTTP 200 own-org only
//       * Ordinary member without/with AuditLogs.View: 403 / 200 own-org only
//       * Direct detail-ID cross-org & NULL-org blocking; immutability 405 guards
//   - PO-DEC-06 Payroll Edit vs. Approve Separation (S5-DEC-T10..T11):
//       * Edit-only user cannot approve (403); can pass Edit guard & View
//       * Approve-only user can approve (200) & View; cannot pass Edit guard (403) or compute (403)
//       * User without either permission denied (403)
//       * Department scope & cross-organization isolation enforced
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { authMiddleware, generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { requirePermission } from '../src/server/middleware/rbac.guard.js';
import { PERMISSIONS } from '../src/shared/constants/permissions.js';
import { auditLogsService, NIL_UUID } from '../src/features/audit-logs/audit-logs.service.js';
import * as supabaseModule from '../src/server/db/supabase.js';

const MOD_AUDIT_LOGS = 'a0000000-0000-0000-0000-000000000020';
const ACT_AUDIT_LOGS_VIEW = 'b0000000-0000-0000-0000-000000000201';
const MOD_PAYROLL = '10000000-0000-0000-0000-000000000003';
const ACT_PAYROLL_ADD = '20000000-0000-0000-0000-000000000022';
const ACT_PAYROLL_EDIT = '20000000-0000-0000-0000-000000000023';
const ACT_PAYROLL_APPROVE = '20000000-0000-0000-0000-000000000025';

describe('WP-1 — PO-DEC-06 Audit Authorization & Payroll Permission Separation', () => {
  const app = createApp({
    configureTestRoutes: (expressApp) => {
      // Probe route to verify PayrollProcessing.Edit guard independently
      expressApp.put(
        '/api/test/payroll-edit-probe',
        authMiddleware,
        requirePermission(PERMISSIONS.PAYROLL_PROCESSING.EDIT),
        (_req, res) => {
          res.status(200).json({ ok: true, action: 'PayrollProcessing.Edit' });
        }
      );
    },
  });

  let tenantA: any;
  let tenantB: any;
  let deptPayrollA: any;
  let deptNoPayrollA: any;
  let deptPayrollB: any;

  let superAdminToken: string;
  let ownerA: any;
  let ownerAToken: string;
  let nonOwnerOrgAdminA: any;
  let nonOwnerOrgAdminAToken: string;
  let memberA: any;
  let memberAToken: string;
  let ownerB: any;
  let ownerBToken: string;

  let payrollAdderA: any;
  let payrollAdderAToken: string;
  let payrollEditorA: any;
  let payrollEditorAToken: string;
  let payrollApproverA: any;
  let payrollApproverAToken: string;
  let payrollNoPermA: any;
  let payrollNoPermAToken: string;
  let payrollOutOfDeptA: any;
  let payrollOutOfDeptAToken: string;
  let payrollApproverB: any;
  let payrollApproverBToken: string;

  let logA: any;
  let logB: any;
  let logPlatform: any;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(async () => {
    db.resetTestData();
    db.seedCatalog();

    const mockSupabase = {
      from: vi.fn().mockImplementation((table: string) => ({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockImplementation((col: string, val: any) => ({
            maybeSingle: vi.fn().mockResolvedValue(
              table === 'audit_logs' && col === 'id'
                ? { data: db.getAuditLogById(val), error: null }
                : { data: null, error: null }
            ),
            order: vi.fn().mockReturnValue({
              range: vi.fn().mockResolvedValue({ data: null, count: 0, error: null }),
            }),
          })),
          is: vi.fn().mockImplementation(() => ({
            order: vi.fn().mockReturnValue({
              range: vi.fn().mockResolvedValue({ data: null, count: 0, error: null }),
            }),
          })),
          order: vi.fn().mockReturnValue({
            range: vi.fn().mockResolvedValue({ data: null, count: 0, error: null }),
          }),
        }),
        insert: vi.fn().mockResolvedValue({ data: null, error: null }),
      })),
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(mockSupabase as any);

    db.tenants.set(NIL_UUID, {
      id: NIL_UUID,
      name: 'System Root',
      code: 'ROOT',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const superAdmin = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000001',
      tenantId: NIL_UUID,
      fullName: 'Platform SuperAdmin',
      email: 'super@wp1.test',
      isSuperAdmin: true,
      isTenantAdmin: false,
      isActive: true,
    });
    superAdminToken = generateTestToken({
      userId: superAdmin.id,
      tenantId: NIL_UUID,
      isSuperAdmin: true,
    });

    tenantA = db.createTenant({ name: 'Alpha Payroll', code: 'ALPHAWP1', isActive: true, status: 'Active' });
    tenantB = db.createTenant({ name: 'Beta Payroll', code: 'BETAWP1', isActive: true, status: 'Active' });

    deptPayrollA = db.createDepartment({ organizationId: tenantA.id, code: 'PAY-A', name: 'Payroll A' });
    deptNoPayrollA = db.createDepartment({ organizationId: tenantA.id, code: 'OPS-A', name: 'General Ops A' });
    deptPayrollB = db.createDepartment({ organizationId: tenantB.id, code: 'PAY-B', name: 'Payroll B' });

    db.setTenantModules(tenantA.id, [MOD_AUDIT_LOGS, MOD_PAYROLL]);
    db.setTenantModules(tenantB.id, [MOD_AUDIT_LOGS, MOD_PAYROLL]);
    db.allocateDepartmentModules(tenantA.id, deptPayrollA.id, [MOD_AUDIT_LOGS, MOD_PAYROLL]);
    db.allocateDepartmentModules(tenantB.id, deptPayrollB.id, [MOD_AUDIT_LOGS, MOD_PAYROLL]);

    // Verified Organization Owner A (isOwner = true)
    ownerA = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000002',
      tenantId: tenantA.id,
      departmentId: deptPayrollA.id,
      fullName: 'Owner Alpha',
      email: 'owner@alpha.test',
      isTenantAdmin: true,
      isActive: true,
    });
    ownerAToken = generateTestToken({ userId: ownerA.id, tenantId: tenantA.id });

    // Non-owner ORG_ADMIN A (isTenantAdmin = true, isOwner = false!)
    nonOwnerOrgAdminA = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000003',
      tenantId: tenantA.id,
      departmentId: deptPayrollA.id,
      fullName: 'Promoted OrgAdmin Alpha',
      email: 'orgadmin@alpha.test',
      isTenantAdmin: true,
      isActive: true,
      syncMembership: false,
    });
    db.organizationMembers.set(`${tenantA.id}:${nonOwnerOrgAdminA.id}`, {
      id: 'c2000000-0000-0000-0000-000000000003',
      organizationId: tenantA.id,
      userId: nonOwnerOrgAdminA.id,
      departmentId: deptPayrollA.id,
      isOwner: false,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    nonOwnerOrgAdminAToken = generateTestToken({ userId: nonOwnerOrgAdminA.id, tenantId: tenantA.id });

    // Ordinary member A
    memberA = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000004',
      tenantId: tenantA.id,
      departmentId: deptPayrollA.id,
      fullName: 'Ordinary Member Alpha',
      email: 'member@alpha.test',
      isTenantAdmin: false,
      isActive: true,
    });
    memberAToken = generateTestToken({ userId: memberA.id, tenantId: tenantA.id });

    // Owner B
    ownerB = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000005',
      tenantId: tenantB.id,
      departmentId: deptPayrollB.id,
      fullName: 'Owner Beta',
      email: 'owner@beta.test',
      isTenantAdmin: true,
      isActive: true,
    });
    ownerBToken = generateTestToken({ userId: ownerB.id, tenantId: tenantB.id });

    // Payroll actors in Org A & Org B
    payrollAdderA = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000006',
      tenantId: tenantA.id,
      departmentId: deptPayrollA.id,
      fullName: 'Payroll Computer',
      isActive: true,
    });
    db.assignUserPermissions(tenantA.id, payrollAdderA.id, [ACT_PAYROLL_ADD]);
    payrollAdderAToken = generateTestToken({ userId: payrollAdderA.id, tenantId: tenantA.id });

    payrollEditorA = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000007',
      tenantId: tenantA.id,
      departmentId: deptPayrollA.id,
      fullName: 'Payroll Edit Only',
      isActive: true,
    });
    db.assignUserPermissions(tenantA.id, payrollEditorA.id, [ACT_PAYROLL_EDIT]);
    payrollEditorAToken = generateTestToken({ userId: payrollEditorA.id, tenantId: tenantA.id });

    payrollApproverA = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000008',
      tenantId: tenantA.id,
      departmentId: deptPayrollA.id,
      fullName: 'Payroll Approve Only',
      isActive: true,
    });
    db.assignUserPermissions(tenantA.id, payrollApproverA.id, [ACT_PAYROLL_APPROVE]);
    payrollApproverAToken = generateTestToken({ userId: payrollApproverA.id, tenantId: tenantA.id });

    payrollNoPermA = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000009',
      tenantId: tenantA.id,
      departmentId: deptPayrollA.id,
      fullName: 'Payroll No Perm',
      isActive: true,
    });
    payrollNoPermAToken = generateTestToken({ userId: payrollNoPermA.id, tenantId: tenantA.id });

    payrollOutOfDeptA = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000010',
      tenantId: tenantA.id,
      departmentId: deptNoPayrollA.id,
      fullName: 'Out Of Dept User',
      isActive: true,
    });
    // Force a direct permission row even though deptNoPayrollA lacks MOD_PAYROLL
    db.userPermissions.push({
      tenantId: tenantA.id,
      userId: payrollOutOfDeptA.id,
      moduleActionId: ACT_PAYROLL_APPROVE,
      grantedAt: new Date(),
    });
    payrollOutOfDeptAToken = generateTestToken({ userId: payrollOutOfDeptA.id, tenantId: tenantA.id });

    payrollApproverB = db.createProfile({
      id: 'c1000000-0000-0000-0000-000000000011',
      tenantId: tenantB.id,
      departmentId: deptPayrollB.id,
      fullName: 'Payroll Approver Beta',
      isActive: true,
    });
    db.assignUserPermissions(tenantB.id, payrollApproverB.id, [ACT_PAYROLL_APPROVE]);
    payrollApproverBToken = generateTestToken({ userId: payrollApproverB.id, tenantId: tenantB.id });

    // Seed audit logs
    logA = await auditLogsService.recordAuditLog({
      organizationId: tenantA.id,
      actor: null,
      module: 'DEPARTMENTS',
      entityType: 'departments',
      entityId: deptPayrollA.id,
      action: 'CREATE',
    });
    logB = await auditLogsService.recordAuditLog({
      organizationId: tenantB.id,
      actor: null,
      module: 'DEPARTMENTS',
      entityType: 'departments',
      entityId: deptPayrollB.id,
      action: 'CREATE',
    });
    logPlatform = await auditLogsService.recordAuditLog({
      organizationId: null,
      actor: null,
      module: 'PLATFORM',
      entityType: 'organizations',
      entityId: tenantA.id,
      action: 'CREATE',
    });
  });

  describe('1. PO-DEC-06 Audit Log API Authorization', () => {
    it('Non-owner ORG_ADMIN WITHOUT AuditLogs.View is denied (HTTP 403) on list, alias, and detail (S5-DEC-T07)', async () => {
      const listRes = await request(app)
        .get('/api/audit-logs')
        .set('Authorization', `Bearer ${nonOwnerOrgAdminAToken}`);
      expect(listRes.status).toBe(403);
      expect(listRes.body.code).toBe('AUDIT_LOG_ACCESS_FORBIDDEN');

      const aliasRes = await request(app)
        .get('/api/audits')
        .set('Authorization', `Bearer ${nonOwnerOrgAdminAToken}`);
      expect(aliasRes.status).toBe(403);

      const detailRes = await request(app)
        .get(`/api/audit-logs/${logA.id}`)
        .set('Authorization', `Bearer ${nonOwnerOrgAdminAToken}`);
      expect(detailRes.status).toBe(403);
    });

    it('Non-owner ORG_ADMIN WITH explicit AuditLogs.View can read own org logs and is blocked from Org B & PLATFORM', async () => {
      db.assignUserPermissions(tenantA.id, nonOwnerOrgAdminA.id, [ACT_AUDIT_LOGS_VIEW]);

      const listRes = await request(app)
        .get('/api/audit-logs')
        .set('Authorization', `Bearer ${nonOwnerOrgAdminAToken}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.every((l: any) => l.organization_id === tenantA.id)).toBe(true);

      const detailOwn = await request(app)
        .get(`/api/audit-logs/${logA.id}`)
        .set('Authorization', `Bearer ${nonOwnerOrgAdminAToken}`);
      expect(detailOwn.status).toBe(200);

      const detailForeign = await request(app)
        .get(`/api/audit-logs/${logB.id}`)
        .set('Authorization', `Bearer ${nonOwnerOrgAdminAToken}`);
      expect(detailForeign.status).toBe(403);

      const platRes = await request(app)
        .get('/api/audit-logs?organizationId=PLATFORM')
        .set('Authorization', `Bearer ${nonOwnerOrgAdminAToken}`);
      expect(platRes.status).toBe(403);
    });

    it('Verified Organization Owner reads own org logs; blocked from Org B detail and PLATFORM (S5-DEC-T08)', async () => {
      const ownRes = await request(app)
        .get('/api/audit-logs')
        .set('Authorization', `Bearer ${ownerAToken}`);
      expect(ownRes.status).toBe(200);
      expect(ownRes.body.data.length).toBeGreaterThan(0);
      expect(ownRes.body.data.every((l: any) => l.organization_id === tenantA.id)).toBe(true);

      // Query param override is forced to owner's own org (zero Org B records)
      const overrideRes = await request(app)
        .get(`/api/audit-logs?organizationId=${tenantB.id}`)
        .set('Authorization', `Bearer ${ownerAToken}`);
      expect(overrideRes.status).toBe(200);
      expect(overrideRes.body.data.every((l: any) => l.organization_id === tenantA.id)).toBe(true);

      const foreignDetail = await request(app)
        .get(`/api/audit-logs/${logB.id}`)
        .set('Authorization', `Bearer ${ownerAToken}`);
      expect(foreignDetail.status).toBe(403);

      const platList = await request(app)
        .get('/api/audit-logs?organizationId=PLATFORM')
        .set('Authorization', `Bearer ${ownerAToken}`);
      expect(platList.status).toBe(403);

      const platDetail = await request(app)
        .get(`/api/audit-logs/${logPlatform.id}`)
        .set('Authorization', `Bearer ${ownerAToken}`);
      expect(platDetail.status).toBe(403);
    });

    it('Platform SuperAdmin accesses platform-wide and PLATFORM logs; ordinary member without grant is 403 (S5-DEC-T09)', async () => {
      const saAll = await request(app)
        .get('/api/audit-logs')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(saAll.status).toBe(200);
      expect(saAll.body.data.some((l: any) => l.id === logA.id)).toBe(true);
      expect(saAll.body.data.some((l: any) => l.id === logB.id)).toBe(true);
      expect(saAll.body.data.some((l: any) => l.id === logPlatform.id)).toBe(true);

      const saPlat = await request(app)
        .get('/api/audit-logs?organizationId=PLATFORM')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(saPlat.status).toBe(200);
      expect(saPlat.body.data.every((l: any) => l.organization_id === null)).toBe(true);

      const memberDenied = await request(app)
        .get('/api/audit-logs')
        .set('Authorization', `Bearer ${memberAToken}`);
      expect(memberDenied.status).toBe(403);
    });

    it('Ordinary member WITH explicit AuditLogs.View receives own-org logs only', async () => {
      db.assignUserPermissions(tenantA.id, memberA.id, [ACT_AUDIT_LOGS_VIEW]);

      const res = await request(app)
        .get('/api/audit-logs')
        .set('Authorization', `Bearer ${memberAToken}`);
      expect(res.status).toBe(200);
      expect(res.body.data.every((l: any) => l.organization_id === tenantA.id)).toBe(true);

      const foreign = await request(app)
        .get(`/api/audit-logs/${logB.id}`)
        .set('Authorization', `Bearer ${memberAToken}`);
      expect(foreign.status).toBe(403);
    });

    it('Preserves HTTP 405 immutability guards for authorized callers', async () => {
      const postRes = await request(app)
        .post('/api/audit-logs')
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({ action: 'CREATE' });
      expect(postRes.status).toBe(405);

      const putRes = await request(app)
        .put(`/api/audit-logs/${logA.id}`)
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({ action: 'UPDATE' });
      expect(putRes.status).toBe(405);

      const delRes = await request(app)
        .delete(`/api/audit-logs/${logA.id}`)
        .set('Authorization', `Bearer ${ownerAToken}`);
      expect(delRes.status).toBe(405);
    });
  });

  describe('2. PO-DEC-06 Payroll Edit vs. Approve Permission Separation', () => {
    let batchId: string;

    beforeEach(async () => {
      const computeRes = await request(app)
        .post('/api/payroll/compute')
        .set('Authorization', `Bearer ${payrollAdderAToken}`)
        .send({ periodStart: '2026-11-01', periodEnd: '2026-11-15' });
      expect(computeRes.status).toBe(201);
      batchId = computeRes.body.batch.id;
    });

    it('Edit-only user can pass Edit & View guards but CANNOT approve payroll (HTTP 403; S5-DEC-T10)', async () => {
      const editRes = await request(app)
        .put('/api/test/payroll-edit-probe')
        .set('Authorization', `Bearer ${payrollEditorAToken}`);
      expect(editRes.status).toBe(200);

      const viewRes = await request(app)
        .get('/api/payroll/batches')
        .set('Authorization', `Bearer ${payrollEditorAToken}`);
      expect(viewRes.status).toBe(200);

      const approveRes = await request(app)
        .put(`/api/payroll/batches/${batchId}/approve`)
        .set('Authorization', `Bearer ${payrollEditorAToken}`);
      expect(approveRes.status).toBe(403);
      expect(approveRes.body.requiredPermission).toBe('PayrollProcessing.Approve');
    });

    it('Approve-only user CAN approve & view payroll but CANNOT edit or compute (HTTP 403; S5-DEC-T11)', async () => {
      const editRes = await request(app)
        .put('/api/test/payroll-edit-probe')
        .set('Authorization', `Bearer ${payrollApproverAToken}`);
      expect(editRes.status).toBe(403);
      expect(editRes.body.requiredPermission).toBe('PayrollProcessing.Edit');

      const computeRes = await request(app)
        .post('/api/payroll/compute')
        .set('Authorization', `Bearer ${payrollApproverAToken}`)
        .send({ periodStart: '2026-11-16', periodEnd: '2026-11-30' });
      expect(computeRes.status).toBe(403);

      const viewRes = await request(app)
        .get(`/api/payroll/batches/${batchId}`)
        .set('Authorization', `Bearer ${payrollApproverAToken}`);
      expect(viewRes.status).toBe(200);

      const approveRes = await request(app)
        .put(`/api/payroll/batches/${batchId}/approve`)
        .set('Authorization', `Bearer ${payrollApproverAToken}`);
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.batch.status).toBe('Approved');
    });

    it('User without Edit or Approve permission is denied on all payroll operations (HTTP 403)', async () => {
      const editRes = await request(app)
        .put('/api/test/payroll-edit-probe')
        .set('Authorization', `Bearer ${payrollNoPermAToken}`);
      expect(editRes.status).toBe(403);

      const approveRes = await request(app)
        .put(`/api/payroll/batches/${batchId}/approve`)
        .set('Authorization', `Bearer ${payrollNoPermAToken}`);
      expect(approveRes.status).toBe(403);

      const viewRes = await request(app)
        .get('/api/payroll/batches')
        .set('Authorization', `Bearer ${payrollNoPermAToken}`);
      expect(viewRes.status).toBe(403);
    });

    it('Department scope restriction blocks approval when user department lacks PayrollProcessing module', async () => {
      const res = await request(app)
        .put(`/api/payroll/batches/${batchId}/approve`)
        .set('Authorization', `Bearer ${payrollOutOfDeptAToken}`);
      expect(res.status).toBe(403);
    });

    it('Cross-organization approver cannot approve another organization batch', async () => {
      const res = await request(app)
        .put(`/api/payroll/batches/${batchId}/approve`)
        .set('Authorization', `Bearer ${payrollApproverBToken}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/not found/i);

      // Verify batch in Org A remains Computed (not Approved)
      const checkRes = await request(app)
        .get(`/api/payroll/batches/${batchId}`)
        .set('Authorization', `Bearer ${payrollApproverAToken}`);
      expect(checkRes.status).toBe(200);
      expect(checkRes.body.batch.status).toBe('Computed');
    });
  });
});
