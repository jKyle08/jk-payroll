// ==============================================================================
// PAYPULSE: P5.6B.15B.3 (WP-M6) — SYNTHETIC DEV SEED OWNERSHIP & SAFETY TESTS
// File: tests/p5-6b-15b-3-seed-dev-synthetic.test.ts
// ==============================================================================

import { describe, expect, it, vi } from 'vitest';
import {
  FIXTURE_IDS,
  FIXTURE_TAG,
  REQUIRED_EMPLOYEE_ACTION_KEYS,
  seedSyntheticDevelopmentDataset,
} from '../scripts/seed-dev-synthetic.js';

interface MockDbState {
  modules: any[];
  module_actions: any[];
  organizations: any[];
  departments: any[];
  roles: any[];
  organization_modules: any[];
  department_modules: any[];
  role_permissions: any[];
  profiles: any[];
  organization_members: any[];
  user_roles: any[];
  authUsers: any[];
}

function makeDefaultCatalog(): Pick<MockDbState, 'modules' | 'module_actions'> {
  const modules = [
    { id: 'mod-profile', code: 'Profile', is_active: true },
    { id: 'mod-dept', code: 'Department', is_active: true },
    { id: 'mod-leave-type', code: 'TypeOfLeave', is_active: true },
    { id: 'mod-leave-req', code: 'RequestForLeave', is_active: true },
    { id: 'mod-admin-dash', code: 'AdminDashboard', is_active: true },
    { id: 'mod-super-dash', code: 'SuperAdminDashboard', is_active: true },
  ];
  const module_actions = [
    { id: 'act-profile-view', module_id: 'mod-profile', full_key: 'Profile.View' },
    { id: 'act-dept-view', module_id: 'mod-dept', full_key: 'Department.View' },
    { id: 'act-leave-type-view', module_id: 'mod-leave-type', full_key: 'TypeOfLeave.View' },
    { id: 'act-leave-req-view', module_id: 'mod-leave-req', full_key: 'RequestForLeave.View' },
    { id: 'act-leave-req-add', module_id: 'mod-leave-req', full_key: 'RequestForLeave.Add' },
    { id: 'act-admin-dash-view', module_id: 'mod-admin-dash', full_key: 'AdminDashboard.View' },
    { id: 'act-super-dash-view', module_id: 'mod-super-dash', full_key: 'SuperAdminDashboard.View' },
  ];
  return { modules, module_actions };
}

function createMockSupabase(initial?: Partial<MockDbState>) {
  const catalog = makeDefaultCatalog();
  const state: MockDbState = {
    modules: initial?.modules ?? catalog.modules,
    module_actions: initial?.module_actions ?? catalog.module_actions,
    organizations: initial?.organizations ?? [],
    departments: initial?.departments ?? [],
    roles: initial?.roles ?? [],
    organization_modules: initial?.organization_modules ?? [],
    department_modules: initial?.department_modules ?? [],
    role_permissions: initial?.role_permissions ?? [],
    profiles: initial?.profiles ?? [],
    organization_members: initial?.organization_members ?? [],
    user_roles: initial?.user_roles ?? [],
    authUsers: initial?.authUsers ?? [],
  };

  let nextUserCounter = 1;
  let writeCount = 0;

  const updateUserById = vi.fn(async () => ({ data: { user: null }, error: null }));
  const createUser = vi.fn(async (payload: any) => {
    writeCount += 1;
    const user = {
      id: `auth-user-${nextUserCounter++}`,
      email: payload.email,
      password: payload.password,
      email_confirm: payload.email_confirm,
      app_metadata: { ...(payload.app_metadata ?? {}) },
      user_metadata: { ...(payload.user_metadata ?? {}) },
    };
    state.authUsers.push(user);
    return { data: { user }, error: null };
  });
  const listUsers = vi.fn(async () => ({ data: { users: [...state.authUsers] }, error: null }));

  function parseOrClause(orExpr: string, row: any): boolean {
    const clauses = orExpr.split(/,(?=[a-zA-Z0-9_]+\.)/);
    return clauses.some((clause) => {
      const m = clause.match(/^([a-zA-Z0-9_]+)\.in\.\(([^)]*)\)$/);
      if (!m) return false;
      const [, col, rawList] = m;
      const vals = rawList.split(',').filter(Boolean);
      return vals.includes(String(row[col] ?? ''));
    });
  }

  function from(table: keyof Omit<MockDbState, 'authUsers'>) {
    const filters: Array<(row: any) => boolean> = [];
    let mode: 'select' | 'delete' = 'select';

    const builder: any = {
      select() {
        mode = 'select';
        return builder;
      },
      delete() {
        mode = 'delete';
        return builder;
      },
      eq(col: string, val: any) {
        filters.push((row) => row[col] === val);
        return builder;
      },
      in(col: string, vals: any[]) {
        filters.push((row) => vals.includes(row[col]));
        return builder;
      },
      or(expr: string) {
        filters.push((row) => parseOrClause(expr, row));
        return builder;
      },
      async upsert(rows: any | any[], opts?: { onConflict?: string }) {
        writeCount += 1;
        const list = Array.isArray(rows) ? rows : [rows];
        const conflictCols = (opts?.onConflict || 'id').split(',').map((c) => c.trim());
        const tbl = state[table];
        for (const item of list) {
          const idx = tbl.findIndex((existing) =>
            conflictCols.every((c) => existing[c] === item[c])
          );
          if (idx >= 0) {
            tbl[idx] = { ...tbl[idx], ...item };
          } else {
            tbl.push({ ...item });
          }
        }
        return { data: list, error: null };
      },
      then(resolve: any) {
        const tbl = state[table];
        if (mode === 'delete') {
          writeCount += 1;
          const remaining = tbl.filter((row) => !filters.every((fn) => fn(row)));
          state[table] = remaining;
          return Promise.resolve({ data: null, error: null }).then(resolve);
        }
        const matched = tbl.filter((row) => filters.every((fn) => fn(row)));
        return Promise.resolve({ data: matched, error: null }).then(resolve);
      },
    };
    return builder;
  }

  return {
    state,
    getWriteCount: () => writeCount,
    spies: { createUser, updateUserById, listUsers },
    client: {
      from,
      auth: { admin: { listUsers, createUser, updateUserById } },
    },
  };
}

const VALID_ENV_CONFIG = {
  PAYPULSE_ENV: 'development' as const,
  NODE_ENV: 'development',
  SUPABASE_URL: 'https://mdonkcclybalmvathrez.supabase.co',
};

const VALID_RAW_ENV: NodeJS.ProcessEnv = {
  SEED_TARGET_PROJECT_REF: 'mdonkcclybalmvathrez',
  DEV_TEST_USER_A_PASSWORD: 'StrongSyntheticPasswordA!2026#XYZ',
  DEV_TEST_USER_B_PASSWORD: 'StrongSyntheticPasswordB!2026#UVW',
};

describe('P5.6B.15B.3 (WP-M6): Synthetic Development Seed Hardening', () => {
  it('1. creates the complete synthetic fixture cleanly on first run', async () => {
    const mock = createMockSupabase();
    const res = await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: VALID_RAW_ENV,
      log: () => {},
    });

    expect(res.projectRef).toBe('mdonkcclybalmvathrez');
    expect(res.createdAuthUsers).toHaveLength(2);
    expect(res.preservedAuthUsers).toHaveLength(0);
    expect(res.tenantModuleCount).toBe(5);
    expect(res.orgAdminActionCount).toBe(6);
    expect(res.employeeActionCount).toBe(REQUIRED_EMPLOYEE_ACTION_KEYS.length);
    expect(mock.state.organizations).toHaveLength(2);
    expect(mock.state.departments).toHaveLength(3);
    expect(mock.state.roles).toHaveLength(4);
    expect(mock.state.profiles).toHaveLength(2);
    expect(mock.state.organization_members).toHaveLength(2);
    expect(mock.state.user_roles).toHaveLength(2);
  });

  it('2. produces zero duplicate records on a second ordinary rerun', async () => {
    const mock = createMockSupabase();
    await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: VALID_RAW_ENV,
      log: () => {},
    });
    const second = await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: { SEED_TARGET_PROJECT_REF: 'mdonkcclybalmvathrez' }, // no passwords needed on rerun
      log: () => {},
    });

    expect(second.createdAuthUsers).toHaveLength(0);
    expect(second.preservedAuthUsers).toHaveLength(2);
    expect(mock.state.organizations).toHaveLength(2);
    expect(mock.state.departments).toHaveLength(3);
    expect(mock.state.roles).toHaveLength(4);
    expect(mock.state.organization_modules).toHaveLength(10);
    expect(mock.state.department_modules).toHaveLength(15);
    expect(mock.state.role_permissions).toHaveLength(22);
    expect(mock.state.profiles).toHaveLength(2);
  });

  it('3. safely updates existing verified fixture records in place', async () => {
    const mock = createMockSupabase();
    await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: VALID_RAW_ENV,
      log: () => {},
    });
    mock.state.organizations[0].name = 'Stale Fixture Org Name';

    await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: { SEED_TARGET_PROJECT_REF: 'mdonkcclybalmvathrez' },
      log: () => {},
    });

    expect(mock.state.organizations[0].name).toBe('PayPulse Test Organization A');
  });

  it('4. aborts safely with zero writes on unexpected organization ownership', async () => {
    const mock = createMockSupabase({
      organizations: [
        {
          id: FIXTURE_IDS.ORG_A,
          code: 'TEST_ORG_A',
          slug: 'test-org-a',
          name: 'Customer Org Without Marker',
          settings: {},
        },
      ],
    });

    await expect(
      seedSyntheticDevelopmentDataset({
        client: mock.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: VALID_RAW_ENV,
        log: () => {},
      })
    ).rejects.toThrow(/Ownership Violation.*organization/i);
    expect(mock.getWriteCount()).toBe(0);
  });

  it('4b. aborts safely with zero writes on foreign-UUID organization natural-key (code/slug) collision', async () => {
    const foreignCodeOrg = {
      id: '99999999-0000-4000-8000-000000000001',
      code: 'TEST_ORG_A',
      slug: 'unrelated-customer-slug',
      name: 'Foreign Customer Org (Code Collision)',
      settings: { testFixture: FIXTURE_TAG },
    };
    const mockCode = createMockSupabase({ organizations: [{ ...foreignCodeOrg }] });

    await expect(
      seedSyntheticDevelopmentDataset({
        client: mockCode.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: VALID_RAW_ENV,
        log: () => {},
      })
    ).rejects.toThrow(/Ownership Violation.*code\/slug collision.*99999999-0000-4000-8000-000000000001/i);
    expect(mockCode.getWriteCount()).toBe(0);
    expect(mockCode.state.organizations).toEqual([foreignCodeOrg]);
    expect(mockCode.state.departments).toHaveLength(0);
    expect(mockCode.state.roles).toHaveLength(0);
    expect(mockCode.state.profiles).toHaveLength(0);
    expect(mockCode.state.authUsers).toHaveLength(0);

    const foreignSlugOrg = {
      id: '99999999-0000-4000-8000-000000000002',
      code: 'UNRELATED_CODE',
      slug: 'test-org-b',
      name: 'Foreign Customer Org (Slug Collision)',
      settings: {},
    };
    const mockSlug = createMockSupabase({ organizations: [{ ...foreignSlugOrg }] });

    await expect(
      seedSyntheticDevelopmentDataset({
        client: mockSlug.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: VALID_RAW_ENV,
        log: () => {},
      })
    ).rejects.toThrow(/Ownership Violation.*code\/slug collision.*99999999-0000-4000-8000-000000000002/i);
    expect(mockSlug.getWriteCount()).toBe(0);
    expect(mockSlug.state.organizations).toEqual([foreignSlugOrg]);
    expect(mockSlug.state.departments).toHaveLength(0);
    expect(mockSlug.state.roles).toHaveLength(0);
    expect(mockSlug.state.profiles).toHaveLength(0);
    expect(mockSlug.state.authUsers).toHaveLength(0);
  });

  it('5. aborts safely with zero writes on unexpected department ownership', async () => {
    const mock = createMockSupabase({
      departments: [
        {
          id: FIXTURE_IDS.DEPT_A1,
          organization_id: FIXTURE_IDS.ORG_A,
          code: 'TEST_DEPARTMENT_A1',
          name: 'Unrelated Dept',
          description: 'No fixture marker here',
        },
      ],
    });

    await expect(
      seedSyntheticDevelopmentDataset({
        client: mock.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: VALID_RAW_ENV,
        log: () => {},
      })
    ).rejects.toThrow(/Ownership Violation.*department/i);
    expect(mock.getWriteCount()).toBe(0);
  });

  it('6. aborts safely with zero writes on unexpected role ownership', async () => {
    const mock = createMockSupabase({
      roles: [
        {
          id: FIXTURE_IDS.ROLE_A_EMPLOYEE,
          organization_id: FIXTURE_IDS.ORG_A,
          code: 'EMPLOYEE',
          role_type: 'CUSTOM',
          description: 'Customer managed role',
        },
      ],
    });

    await expect(
      seedSyntheticDevelopmentDataset({
        client: mock.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: VALID_RAW_ENV,
        log: () => {},
      })
    ).rejects.toThrow(/Ownership Violation.*role/i);
    expect(mock.getWriteCount()).toBe(0);
  });

  it('7. aborts safely without modifying Auth user when Auth metadata does not match fixture', async () => {
    const mock = createMockSupabase({
      authUsers: [
        {
          id: 'external-user-1',
          email: 'paypulse.test.user.a@example.com',
          password: 'OriginalExternalPassword123!',
          app_metadata: { fixture_tag: 'OTHER_TAG', organization_id: FIXTURE_IDS.ORG_A },
          user_metadata: { fixture_tag: 'OTHER_TAG' },
        },
      ],
    });

    await expect(
      seedSyntheticDevelopmentDataset({
        client: mock.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: VALID_RAW_ENV,
        log: () => {},
      })
    ).rejects.toThrow(/Ownership Violation.*existing Auth user/i);
    expect(mock.spies.updateUserById).not.toHaveBeenCalled();
    expect(mock.getWriteCount()).toBe(0);
  });

  it('8. preserves existing fixture passwords untouched during ordinary reruns', async () => {
    const mock = createMockSupabase();
    await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: VALID_RAW_ENV,
      log: () => {},
    });

    const originalPassA = mock.state.authUsers[0].password;
    const originalPassB = mock.state.authUsers[1].password;

    // Even if different passwords are present in env on rerun, ordinary seeding MUST NOT rotate them
    await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: {
        SEED_TARGET_PROJECT_REF: 'mdonkcclybalmvathrez',
        DEV_TEST_USER_A_PASSWORD: 'RotatedPasswordThatMustNotBeAppliedA!99',
        DEV_TEST_USER_B_PASSWORD: 'RotatedPasswordThatMustNotBeAppliedB!99',
      },
      log: () => {},
    });

    expect(mock.spies.updateUserById).not.toHaveBeenCalled();
    expect(mock.state.authUsers[0].password).toBe(originalPassA);
    expect(mock.state.authUsers[1].password).toBe(originalPassB);
  });

  it('9. aborts safely on unexpected profile or membership ownership', async () => {
    const mock = createMockSupabase({
      authUsers: [
        {
          id: 'auth-a',
          email: 'paypulse.test.user.a@example.com',
          app_metadata: { fixture_tag: FIXTURE_TAG, organization_id: FIXTURE_IDS.ORG_A },
          user_metadata: { fixture_tag: FIXTURE_TAG },
        },
      ],
      profiles: [
        {
          id: 'auth-a',
          email: 'paypulse.test.user.a@example.com',
          username: 'paypulse_test_user_a',
          organization_id: FIXTURE_IDS.ORG_A,
          is_super_admin: true,
          is_organization_admin: false,
        },
      ],
    });

    await expect(
      seedSyntheticDevelopmentDataset({
        client: mock.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: VALID_RAW_ENV,
        log: () => {},
      })
    ).rejects.toThrow(/Ownership Violation.*profile/i);
    expect(mock.getWriteCount()).toBe(0);

    // Also test unexpected membership ownership (e.g. is_owner = true)
    const mockMem = createMockSupabase({
      authUsers: [
        {
          id: 'auth-a',
          email: 'paypulse.test.user.a@example.com',
          app_metadata: { fixture_tag: FIXTURE_TAG, organization_id: FIXTURE_IDS.ORG_A },
          user_metadata: { fixture_tag: FIXTURE_TAG },
        },
      ],
      organization_members: [
        {
          organization_id: FIXTURE_IDS.ORG_A,
          user_id: 'auth-a',
          role_id: FIXTURE_IDS.ROLE_A_EMPLOYEE,
          is_owner: true,
        },
      ],
    });

    await expect(
      seedSyntheticDevelopmentDataset({
        client: mockMem.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: VALID_RAW_ENV,
        log: () => {},
      })
    ).rejects.toThrow(/Ownership Violation.*organization_members/i);
    expect(mockMem.getWriteCount()).toBe(0);
  });

  it('10 & 11. removes stale fixture-owned permissions while preserving unrelated roles and orgs', async () => {
    const mock = createMockSupabase();
    await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: VALID_RAW_ENV,
      log: () => {},
    });

    // Inject stale grant on fixture EMPLOYEE role + unrelated role grant + unrelated org module
    mock.state.role_permissions.push(
      {
        organization_id: FIXTURE_IDS.ORG_A,
        role_id: FIXTURE_IDS.ROLE_A_EMPLOYEE,
        module_action_id: 'act-admin-dash-view', // stale!
      },
      {
        organization_id: 'other-org-uuid',
        role_id: 'other-role-uuid',
        module_action_id: 'act-admin-dash-view', // unrelated — must be preserved!
      }
    );
    mock.state.organization_modules.push({
      organization_id: 'other-org-uuid',
      module_id: 'mod-super-dash', // unrelated — must be preserved!
    });

    const res = await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: { SEED_TARGET_PROJECT_REF: 'mdonkcclybalmvathrez' },
      log: () => {},
    });

    expect(res.staleRolePermissionsRemoved).toBe(1);
    const empAPerms = mock.state.role_permissions.filter(
      (r) => r.role_id === FIXTURE_IDS.ROLE_A_EMPLOYEE
    );
    expect(empAPerms).toHaveLength(REQUIRED_EMPLOYEE_ACTION_KEYS.length);
    expect(empAPerms.some((r) => r.module_action_id === 'act-admin-dash-view')).toBe(false);

    // Unrelated grants & modules preserved 100%
    expect(
      mock.state.role_permissions.some(
        (r) => r.organization_id === 'other-org-uuid' && r.role_id === 'other-role-uuid'
      )
    ).toBe(true);
    expect(
      mock.state.organization_modules.some(
        (m) => m.organization_id === 'other-org-uuid' && m.module_id === 'mod-super-dash'
      )
    ).toBe(true);
  });

  it('12. aborts safely when a required employee action is missing from catalog', async () => {
    const catalog = makeDefaultCatalog();
    const mock = createMockSupabase({
      module_actions: catalog.module_actions.filter((a) => a.full_key !== 'RequestForLeave.Add'),
    });

    await expect(
      seedSyntheticDevelopmentDataset({
        client: mock.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: VALID_RAW_ENV,
        log: () => {},
      })
    ).rejects.toThrow(/required employee module_actions missing.*RequestForLeave\.Add/i);
    expect(mock.getWriteCount()).toBe(0);
  });

  it('13. excludes platform-only SuperAdminDashboard and removes it if stale on fixture orgs/depts', async () => {
    const mock = createMockSupabase();
    await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: VALID_RAW_ENV,
      log: () => {},
    });

    mock.state.organization_modules.push({
      organization_id: FIXTURE_IDS.ORG_A,
      module_id: 'mod-super-dash',
    });
    mock.state.department_modules.push({
      organization_id: FIXTURE_IDS.ORG_A,
      department_id: FIXTURE_IDS.DEPT_A1,
      module_id: 'mod-super-dash',
    });

    const res = await seedSyntheticDevelopmentDataset({
      client: mock.client,
      envConfig: VALID_ENV_CONFIG,
      rawEnv: { SEED_TARGET_PROJECT_REF: 'mdonkcclybalmvathrez' },
      log: () => {},
    });

    expect(res.staleOrgModulesRemoved).toBe(1);
    expect(res.staleDeptModulesRemoved).toBe(1);
    expect(
      mock.state.organization_modules.some(
        (m) => m.organization_id === FIXTURE_IDS.ORG_A && m.module_id === 'mod-super-dash'
      )
    ).toBe(false);
    expect(
      mock.state.department_modules.some(
        (m) => m.department_id === FIXTURE_IDS.DEPT_A1 && m.module_id === 'mod-super-dash'
      )
    ).toBe(false);
  });

  it('14. rejects production project reference fsnfqnbixitmmjmeogml', async () => {
    const mock = createMockSupabase();
    await expect(
      seedSyntheticDevelopmentDataset({
        client: mock.client,
        envConfig: {
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: 'https://fsnfqnbixitmmjmeogml.supabase.co',
        },
        rawEnv: {
          ...VALID_RAW_ENV,
          SEED_TARGET_PROJECT_REF: 'fsnfqnbixitmmjmeogml',
        },
        log: () => {},
      })
    ).rejects.toThrow(/fsnfqnbixitmmjmeogml/i);
    expect(mock.getWriteCount()).toBe(0);
  });

  it('15. rejects missing, short, or duplicate passwords when creating new accounts', async () => {
    const mock = createMockSupabase();

    // Missing password
    await expect(
      seedSyntheticDevelopmentDataset({
        client: mock.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: { SEED_TARGET_PROJECT_REF: 'mdonkcclybalmvathrez' },
        log: () => {},
      })
    ).rejects.toThrow(/at least 24 characters/i);

    // Short password
    await expect(
      seedSyntheticDevelopmentDataset({
        client: mock.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: {
          SEED_TARGET_PROJECT_REF: 'mdonkcclybalmvathrez',
          DEV_TEST_USER_A_PASSWORD: 'short',
          DEV_TEST_USER_B_PASSWORD: 'StrongSyntheticPasswordB!2026#UVW',
        },
        log: () => {},
      })
    ).rejects.toThrow(/at least 24 characters/i);

    // Identical passwords
    await expect(
      seedSyntheticDevelopmentDataset({
        client: mock.client,
        envConfig: VALID_ENV_CONFIG,
        rawEnv: {
          SEED_TARGET_PROJECT_REF: 'mdonkcclybalmvathrez',
          DEV_TEST_USER_A_PASSWORD: 'SameStrongPasswordForBothUsers!2026',
          DEV_TEST_USER_B_PASSWORD: 'SameStrongPasswordForBothUsers!2026',
        },
        log: () => {},
      })
    ).rejects.toThrow(/must be distinct/i);

    expect(mock.getWriteCount()).toBe(0);
  });
});
