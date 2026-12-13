// ==============================================================================
// PAYPULSE — WP2 CORRECTIVE HARDENING & PO-DEC-08 OPTION A SAFEGUARDS SUITE
// File: tests/wp2-corrective-hardening.test.ts
// Scope:
//   - WP2-REV-04: Membership cache freshness (deactivation, removal, reassignment,
//     org switching, repeated requests, production & nonproduction behavior)
//   - WP2-REV-05: Live DB role listing after promotion, switchOrganization
//     isOrganizationOwner refresh, stale UI state prevention
//   - PO-DEC-08 Option A: Source-level / CI guards & behavioral enforcement of
//     the trusted-backend service-role boundary
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { CSRF_COOKIE_NAME, generateCsrfToken } from '../src/server/middleware/csrf.middleware.js';
import { validateUserOrganizationMembership } from '../src/features/organizations/organization-context.service.js';
import * as supabaseModule from '../src/server/db/supabase.js';
import { canPromoteMemberToOrgAdmin } from '../src/features/roles/components/UserRoleTableRow.js';

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

function walkFiles(dir: string, exts = ['.ts', '.tsx']): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

describe('WP2 Corrective Hardening & PO-DEC-08 Option A Safeguards', () => {
  const app = createApp();

  const ORG_A = 'e1000000-0000-0000-0000-00000000000a';
  const ORG_B = 'e1000000-0000-0000-0000-00000000000b';
  const DEPT_A = 'e2000000-0000-0000-0000-00000000000a';
  const DEPT_B = 'e2000000-0000-0000-0000-00000000000b';

  const U_OWNER_A = 'e3000000-0000-0000-0000-000000000001';
  const U_MEMBER_A = 'e3000000-0000-0000-0000-000000000002';

  const R_ORG_ADMIN_A = 'e4000000-0000-0000-0000-000000000001';
  const R_EMP_A = 'e4000000-0000-0000-0000-000000000002';
  const R_EMP_B = 'e4000000-0000-0000-0000-000000000003';

  beforeEach(() => {
    vi.restoreAllMocks();
    db.resetTestData();
    db.seedCatalog();

    db.createTenant({ id: ORG_A, name: 'Org A', code: 'ORGA', status: 'Active', isActive: true });
    db.createTenant({ id: ORG_B, name: 'Org B', code: 'ORGB', status: 'Active', isActive: true });
    db.createDepartment({ id: DEPT_A, tenantId: ORG_A, code: 'HQA', name: 'HQ A', parentDepartmentId: null });
    db.createDepartment({ id: DEPT_B, tenantId: ORG_B, code: 'HQB', name: 'HQ B', parentDepartmentId: null });

    db.roles.set(R_ORG_ADMIN_A, {
      id: R_ORG_ADMIN_A,
      organizationId: ORG_A,
      code: 'ORG_ADMIN',
      name: 'Organization Admin',
      roleType: 'CUSTOM',
      isDefault: false,
      isMutable: true,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.roles.set(R_EMP_A, {
      id: R_EMP_A,
      organizationId: ORG_A,
      code: 'EMPLOYEE',
      name: 'Employee',
      roleType: 'CUSTOM',
      isDefault: true,
      isMutable: false,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    db.roles.set(R_EMP_B, {
      id: R_EMP_B,
      organizationId: ORG_B,
      code: 'EMPLOYEE',
      name: 'Employee B',
      roleType: 'CUSTOM',
      isDefault: true,
      isMutable: false,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    db.createProfile({
      id: U_OWNER_A,
      tenantId: ORG_A,
      departmentId: DEPT_A,
      fullName: 'Owner A',
      email: 'owner-a@hardening.test',
      isSuperAdmin: false,
      isTenantAdmin: true,
      isActive: true,
      syncMembership: false,
    });
    db.createProfile({
      id: U_MEMBER_A,
      tenantId: ORG_A,
      departmentId: DEPT_A,
      fullName: 'Member A',
      email: 'member-a@hardening.test',
      isSuperAdmin: false,
      isTenantAdmin: false,
      isActive: true,
      syncMembership: false,
    });

    db.createOrganizationMember({
      organizationId: ORG_A,
      userId: U_OWNER_A,
      departmentId: DEPT_A,
      roleId: R_ORG_ADMIN_A,
      isOwner: true,
      isActive: true,
    });
    // U_OWNER_A is a regular non-owner member in ORG_B
    db.createOrganizationMember({
      organizationId: ORG_B,
      userId: U_OWNER_A,
      departmentId: DEPT_B,
      roleId: R_EMP_B,
      isOwner: false,
      isActive: true,
    });
    db.createOrganizationMember({
      organizationId: ORG_A,
      userId: U_MEMBER_A,
      departmentId: DEPT_A,
      roleId: R_EMP_A,
      isOwner: false,
      isActive: true,
    });
    db.assignUserRole({ tenantId: ORG_A, userId: U_MEMBER_A, roleId: R_EMP_A });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ============================================================================
  // 1. WP2-REV-04: Membership Cache Freshness
  // ============================================================================
  describe('1. WP2-REV-04 — Membership Cache Freshness (Live DB Authority)', () => {
    it('reflects membership deactivation, removal, and role reassignment immediately across repeated requests in live development mode (ignoring stale in-memory cache)', async () => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevVitest = process.env.VITEST;
      const prevWorker = process.env.VITEST_WORKER_ID;
      process.env.NODE_ENV = 'development';
      delete process.env.VITEST;
      delete process.env.VITEST_WORKER_ID;

      try {
        let currentRemoteMember: any = {
          id: 'mem-1',
          organization_id: ORG_A,
          user_id: U_OWNER_A,
          role_id: R_ORG_ADMIN_A,
          department_id: DEPT_A,
          is_owner: true,
          is_active: true,
          auth_version: 1,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        const maybeSingle = vi.fn().mockImplementation(async () => ({
          data: currentRemoteMember,
          error: null,
        }));
        const fromMock = vi.fn().mockReturnValue({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle,
        });
        vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ from: fromMock } as any);

        // Even though db.organizationMembers has an active owner row, live development mode MUST query PostgreSQL
        const r1 = await validateUserOrganizationMembership(ORG_A, U_OWNER_A);
        expect(r1.valid).toBe(true);
        expect(r1.member?.isOwner).toBe(true);

        // Deactivate in live DB -> immediately rejected without restarting server
        currentRemoteMember = { ...currentRemoteMember, is_active: false };
        const r2 = await validateUserOrganizationMembership(ORG_A, U_OWNER_A);
        expect(r2.valid).toBe(false);
        expect(r2.code).toBe('ORGANIZATION_ACCESS_DENIED');

        // Reassign role / non-owner in live DB -> immediately reflected
        currentRemoteMember = { ...currentRemoteMember, is_active: true, is_owner: false, role_id: R_EMP_A };
        const r3 = await validateUserOrganizationMembership(ORG_A, U_OWNER_A);
        expect(r3.valid).toBe(true);
        expect(r3.member?.isOwner).toBe(false);
        expect(r3.member?.roleId).toBe(R_EMP_A);

        // Remove membership completely in live DB -> immediately rejected
        currentRemoteMember = null;
        const r4 = await validateUserOrganizationMembership(ORG_A, U_OWNER_A);
        expect(r4.valid).toBe(false);
        expect(r4.code).toBe('ORGANIZATION_ACCESS_DENIED');

        expect(maybeSingle).toHaveBeenCalledTimes(4);
      } finally {
        process.env.NODE_ENV = prevNodeEnv;
        if (prevVitest !== undefined) process.env.VITEST = prevVitest;
        if (prevWorker !== undefined) process.env.VITEST_WORKER_ID = prevWorker;
      }
    });

    it('fails closed in production mode when Supabase lookup errors without falling back to in-memory cache', async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        vi.spyOn(supabaseModule, 'getSupabaseClient').mockImplementation(() => {
          throw new Error('DB connection lost');
        });
        const res = await validateUserOrganizationMembership(ORG_A, U_OWNER_A);
        expect(res.valid).toBe(false);
        expect(res.code).toBe('ORGANIZATION_ACCESS_DENIED');
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });
  });

  // ============================================================================
  // 2. WP2-REV-05: Role Listing & Organization-Owner UI State
  // ============================================================================
  describe('2. WP2-REV-05 — Live Role Listing & Organization Switching Owner Refresh', () => {
    it('GET /api/user-roles reads committed database state when live Supabase client is active', async () => {
      const ownerToken = generateTestToken({ userId: U_OWNER_A, tenantId: ORG_A, departmentId: DEPT_A, isTenantAdmin: true });

      const fromMock = vi.fn().mockImplementation((table: string) => {
        if (table === 'organizations') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockResolvedValue({ data: [{ id: ORG_A, name: 'Org A', code: 'ORGA' }], error: null }),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: ORG_A, name: 'Org A', code: 'ORGA', slug: 'org-a', status: 'Active', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
              error: null,
            }),
          };
        }
        if (table === 'organization_members') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: 'm1', organization_id: ORG_A, user_id: U_OWNER_A, role_id: R_ORG_ADMIN_A, department_id: DEPT_A, is_owner: true, is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
              error: null,
            }),
            then: (resolve: any) =>
              resolve({
                data: [{ organization_id: ORG_A, user_id: U_MEMBER_A, is_owner: false, is_active: true }],
                error: null,
              }),
          };
        }
        if (table === 'user_roles') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockResolvedValue({
              // Reflects committed promotion to R_ORG_ADMIN_A in live PostgreSQL (even though in-memory db still has R_EMP_A!)
              data: [{ id: 'ur-live-1', organization_id: ORG_A, user_id: U_MEMBER_A, role_id: R_ORG_ADMIN_A, assigned_at: new Date().toISOString() }],
              error: null,
            }),
          };
        }
        if (table === 'profiles') {
          return {
            select: vi.fn().mockReturnThis(),
            in: vi.fn().mockResolvedValue({
              data: [{ id: U_MEMBER_A, full_name: 'Member A', email: 'member-a@hardening.test', username: 'membera', is_super_admin: false, is_active: true }],
              error: null,
            }),
          };
        }
        if (table === 'roles') {
          return {
            select: vi.fn().mockReturnThis(),
            in: vi.fn().mockResolvedValue({
              data: [{ id: R_ORG_ADMIN_A, code: 'ORG_ADMIN', name: 'Organization Admin', description: 'Org Admin' }],
              error: null,
            }),
          };
        }
        return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockResolvedValue({ data: [], error: null }) };
      });

      vi.spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({ from: fromMock } as any);

      const res = await request(app)
        .get('/api/user-roles')
        .set('Authorization', `Bearer ${ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0]).toMatchObject({
        userId: U_MEMBER_A,
        roleId: R_ORG_ADMIN_A,
        roleCode: 'ORG_ADMIN',
        isOwner: false,
      });
    });

    it('POST /api/auth/switch-organization refreshes isOrganizationOwner between owner (Org A) and non-owner (Org B) contexts', async () => {
      const ownerAToken = generateTestToken({ userId: U_OWNER_A, tenantId: ORG_A, departmentId: DEPT_A, isTenantAdmin: true });

      const csrf = generateCsrfToken();

      // Switch to Org B where U_OWNER_A is NOT owner
      const toOrgB = await request(app)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${ownerAToken}`)
        .set('Cookie', `${CSRF_COOKIE_NAME}=${csrf}`)
        .set('x-csrf-token', csrf)
        .set('Origin', 'http://localhost:5173')
        .send({ organizationId: ORG_B });

      expect(toOrgB.status).toBe(200);
      expect(toOrgB.body.user.isOrganizationOwner).toBe(false);

      // Verify UI helper hides promote button under Org B switched user context
      expect(
        canPromoteMemberToOrgAdmin(
          {
            id: 'ur-b',
            tenantId: ORG_B,
            tenantName: 'Org B',
            tenantCode: 'ORGB',
            userId: U_MEMBER_A,
            userName: 'Member A',
            userEmail: 'member-a@hardening.test',
            roleId: R_EMP_B,
            roleName: 'Employee B',
            roleCode: 'EMPLOYEE',
            isOwner: false,
            isSuperAdmin: false,
            isActive: true,
            assignedAt: 'Nov 28, 2026',
          },
          toOrgB.body.user
        )
      ).toBe(false);

      // Direct API promotion attempt with Org B token must be rejected 403
      const promoteInB = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${toOrgB.body.token}`)
        .send({ targetUserId: U_MEMBER_A });
      expect(promoteInB.status).toBe(403);
      expect(promoteInB.body.code).toBe('ORGANIZATION_OWNER_REQUIRED');

      // Switch back to Org A where U_OWNER_A IS owner
      const backToOrgA = await request(app)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${toOrgB.body.token}`)
        .set('Cookie', `${CSRF_COOKIE_NAME}=${csrf}`)
        .set('x-csrf-token', csrf)
        .set('Origin', 'http://localhost:5173')
        .send({ organizationId: ORG_A });

      expect(backToOrgA.status).toBe(200);
      expect(backToOrgA.body.user.isOrganizationOwner).toBe(true);
    });
  });

  // ============================================================================
  // 3. PO-DEC-08 Option A — CI / Source-Level & Behavioral Trust-Boundary Guards
  // ============================================================================
  describe('3. PO-DEC-08 Option A — Trusted-Backend Service-Role Boundary Guards', () => {
    it('CI GUARD: frontend code never imports SUPABASE_SERVICE_ROLE_KEY or getSupabaseClient', () => {
      const frontendFiles = [
        ...walkFiles(path.resolve('src/client')),
        ...walkFiles(path.resolve('src/features')).filter(
          (f) =>
            f.includes(`${path.sep}components${path.sep}`) ||
            f.includes(`${path.sep}hooks${path.sep}`) ||
            f.endsWith('.client.ts')
        ),
      ];
      expect(frontendFiles.length).toBeGreaterThan(10);

      for (const file of frontendFiles) {
        const code = stripComments(fs.readFileSync(file, 'utf8'));
        expect(code, `Frontend file ${file} must not reference SUPABASE_SERVICE_ROLE_KEY`).not.toMatch(
          /SUPABASE_SERVICE_ROLE_KEY/
        );
        expect(code, `Frontend file ${file} must not import getSupabaseClient`).not.toMatch(
          /\bgetSupabaseClient\b/
        );
        expect(code, `Frontend file ${file} must not invoke rpc_assign_organization_admin`).not.toMatch(
          /\brpc_assign_organization_admin\b/
        );
      }
    });

    it('CI GUARD: rpc_assign_organization_admin is invoked ONLY from src/features/roles/role.service.ts', () => {
      const allSrcFiles = walkFiles(path.resolve('src'));
      const callers: string[] = [];

      for (const file of allSrcFiles) {
        const code = stripComments(fs.readFileSync(file, 'utf8'));
        if (/\brpc_assign_organization_admin\b/.test(code)) {
          callers.push(path.relative(process.cwd(), file).replace(/\\/g, '/'));
        }
      }

      expect(callers).toEqual(['src/features/roles/role.service.ts']);
    });

    it('CI GUARD: promote-org-admin route enforces requireOrganizationOwner and rejects actor/org substitution', async () => {
      const routesSource = fs.readFileSync(path.resolve('src/features/roles/user-role.routes.ts'), 'utf8');
      expect(routesSource).toMatch(/userRoleRoutes\.use\(authenticateJwt\)/);
      expect(routesSource).toMatch(/post\(\s*['"]\/promote-org-admin['"]\s*,\s*requireOrganizationOwner/);

      // Behavioral: owner of Org A cannot use X-Organization-Id: ORG_B to promote in Org B (where they are NOT owner)
      const ownerAToken = generateTestToken({ userId: U_OWNER_A, tenantId: ORG_A, departmentId: DEPT_A, isTenantAdmin: true });
      const crossOrgHeaderRes = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${ownerAToken}`)
        .set('X-Organization-Id', ORG_B)
        .send({ targetUserId: U_MEMBER_A });
      expect(crossOrgHeaderRes.status).toBe(403);
      // Cross-org X-Organization-Id header conflicts with ORG_A-bound JWT and is rejected fail-closed
      // before reaching requireOrganizationOwner (which is independently asserted at line 368 for Org B).
      expect(crossOrgHeaderRes.body.code).toBe('ORGANIZATION_CONTEXT_CONFLICT');

      // Behavioral: client cannot inject actorId or p_actor_id or organizationId in request body
      const spoofedActorRes = await request(app)
        .post('/api/user-roles/promote-org-admin')
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({ targetUserId: U_MEMBER_A, actorId: U_MEMBER_A, p_actor_id: U_MEMBER_A });
      expect(spoofedActorRes.status).toBe(400);
      expect(spoofedActorRes.body.code).toBe('VALIDATION_ERROR');
    });

    it('CI GUARD: SQL migrations never grant EXECUTE on rpc_assign_organization_admin to PUBLIC, anon, or authenticated', () => {
      const migDir = path.resolve('supabase/migrations');
      const migFiles = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
      const promoMigs = migFiles.filter((f) =>
        fs.readFileSync(path.join(migDir, f), 'utf8').includes('rpc_assign_organization_admin')
      );
      expect(promoMigs.length).toBeGreaterThanOrEqual(2);

      for (const file of promoMigs) {
        const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
        expect(sql, `${file} must not grant EXECUTE on rpc_assign_organization_admin to PUBLIC/anon/authenticated`).not.toMatch(
          /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.rpc_assign_organization_admin[^;]*\b(PUBLIC|anon|authenticated)\b/i
        );
      }
    });
  });
});
