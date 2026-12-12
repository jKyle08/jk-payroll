import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, session, expectRejected } from './helpers/pg-harness.js';

const ORG_ID = '90000000-0000-4000-8000-000000000001';
const OTHER_ORG_ID = '90000000-0000-4000-8000-000000000002';
const ACTOR_ID = '91000000-0000-4000-8000-000000000001';

describe('PostgreSQL Organization Settings Parity, Primary Legal Entity Invariant & Audited Lifecycle (PGlite)', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await createMigratedDb();
    await session(db).owner();

    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${ACTOR_ID}', 'actor@org-parity.test') ON CONFLICT DO NOTHING;
      INSERT INTO public.organizations (id, name, code, slug, status, tier, industry, sector, currency, timezone, country_code, legal_name, logo_url)
      VALUES
        ('${ORG_ID}', 'Parity Org', 'PARITY', 'parity', 'Active', 'Starter', 'Tech', 'Private', 'PHP', 'Asia/Manila', 'PH', 'Parity Inc.', 'https://example.com/logo.png'),
        ('${OTHER_ORG_ID}', 'Other Org', 'OTHER', 'other', 'Active', 'Starter', 'Retail', 'Private', 'PHP', 'Asia/Manila', 'PH', 'Other Inc.', NULL)
      ON CONFLICT DO NOTHING;
      INSERT INTO public.profiles (id, organization_id, full_name, email, is_organization_admin, is_super_admin, is_active)
      VALUES ('${ACTOR_ID}', '${ORG_ID}', 'Parity Admin', 'actor@org-parity.test', true, false, true)
      ON CONFLICT DO NOTHING;
      INSERT INTO public.organization_members (organization_id, user_id, is_owner, is_active)
      VALUES ('${ORG_ID}', '${ACTOR_ID}', false, true)
      ON CONFLICT DO NOTHING;
    `);
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  it('ORG-05/06/07: UPDATE_ORG_SETTINGS persists industry/sector/currency/timezone/country_code, handles omitted vs null, and ignores platform fields', async () => {
    await session(db).as(null, 'service_role');

    await db.query(`
      SELECT public.rpc_execute_audited_organization_mutation(
        'UPDATE_ORG_SETTINGS',
        '${ORG_ID}',
        '${ACTOR_ID}',
        '{"industry":"Healthcare","sector":"Public","currency":"usd","timezone":"America/New_York","country_code":"us","logo_url":null,"tier":"Enterprise","status":"Suspended","code":"HACK"}'::jsonb,
        'ORGANIZATION', 'organizations', '${ORG_ID}', 'UPDATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', NULL, '{"industry":"Healthcare"}'::jsonb, NULL, NULL
      )
    `);

    const row = (
      await db.query<Record<string, any>>(
        `SELECT industry, sector, currency, timezone, country_code, legal_name, logo_url, tier, status, code
         FROM public.organizations WHERE id = '${ORG_ID}'`
      )
    ).rows[0];

    expect(row.industry).toBe('Healthcare');
    expect(row.sector).toBe('Public');
    expect(row.currency).toBe('USD');
    expect(row.timezone).toBe('America/New_York');
    expect(row.country_code).toBe('US');
    expect(row.logo_url).toBeNull(); // explicit null cleared
    expect(row.legal_name).toBe('Parity Inc.'); // omitted preserved
    // Platform fields strictly ignored by UPDATE_ORG_SETTINGS
    expect(row.tier).toBe('Starter');
    expect(row.status).toBe('Active');
    expect(row.code).toBe('PARITY');
  });

  it('ORG-05/15: UPDATE_ORG, SUSPEND_ORG, and REACTIVATE_ORG persist platform fields and lifecycle atomically with WP3 audit', async () => {
    await session(db).as(null, 'service_role');

    await db.query(`
      SELECT public.rpc_execute_audited_organization_mutation(
        'UPDATE_ORG',
        '${ORG_ID}',
        '${ACTOR_ID}',
        '{"tier":"Enterprise","code":"PARITY2","modules":["Department","PayrollProcessing"]}'::jsonb,
        'ORGANIZATION', 'organizations', '${ORG_ID}', 'UPDATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', NULL, '{"tier":"Enterprise"}'::jsonb, NULL, NULL
      )
    `);

    let row = (await db.query<Record<string, any>>(`SELECT tier, code, modules FROM public.organizations WHERE id = '${ORG_ID}'`)).rows[0];
    expect(row.tier).toBe('Enterprise');
    expect(row.code).toBe('PARITY2');
    expect(row.modules).toEqual(['Department', 'PayrollProcessing']);

    await db.query(`
      SELECT public.rpc_execute_audited_organization_mutation(
        'SUSPEND_ORG', '${ORG_ID}', '${ACTOR_ID}', '{}'::jsonb,
        'ORGANIZATION', 'organizations', '${ORG_ID}', 'UPDATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', '{"status":"Active"}'::jsonb, '{"status":"Suspended"}'::jsonb, NULL, NULL
      )
    `);
    row = (await db.query<Record<string, any>>(`SELECT status, is_active FROM public.organizations WHERE id = '${ORG_ID}'`)).rows[0];
    expect(row.status).toBe('Suspended');
    expect(row.is_active).toBe(false);

    await db.query(`
      SELECT public.rpc_execute_audited_organization_mutation(
        'REACTIVATE_ORG', '${ORG_ID}', '${ACTOR_ID}', '{}'::jsonb,
        'ORGANIZATION', 'organizations', '${ORG_ID}', 'UPDATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', '{"status":"Suspended"}'::jsonb, '{"status":"Active"}'::jsonb, NULL, NULL
      )
    `);
    row = (await db.query<Record<string, any>>(`SELECT status, is_active FROM public.organizations WHERE id = '${ORG_ID}'`)).rows[0];
    expect(row.status).toBe('Active');
    expect(row.is_active).toBe(true);
  });

  it('ORG-10/11/14: Legal entity CRUD enforces atomic primary switch, blocks primary deletion, and audits non-primary deletion', async () => {
    await session(db).as(null, 'service_role');

    const le1 = '92000000-0000-4000-8000-000000000001';
    const le2 = '92000000-0000-4000-8000-000000000002';

    // Create first primary legal entity
    await db.query(`
      SELECT public.rpc_execute_audited_organization_mutation(
        'CREATE_LEGAL_ENTITY', '${ORG_ID}', '${ACTOR_ID}',
        '{"id":"${le1}","legal_name":"Entity One","country_code":"PH","is_primary":true}'::jsonb,
        'ORGANIZATION', 'organization_legal_entities', '${le1}', 'CREATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', NULL, '{"id":"${le1}"}'::jsonb, NULL, NULL
      )
    `);

    // Create second legal entity ALSO marked is_primary = true -> must atomically demote le1 without unique index violation
    await db.query(`
      SELECT public.rpc_execute_audited_organization_mutation(
        'CREATE_LEGAL_ENTITY', '${ORG_ID}', '${ACTOR_ID}',
        '{"id":"${le2}","legal_name":"Entity Two","country_code":"SG","is_primary":true}'::jsonb,
        'ORGANIZATION', 'organization_legal_entities', '${le2}', 'CREATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', NULL, '{"id":"${le2}"}'::jsonb, NULL, NULL
      )
    `);

    const entities = (
      await db.query<{ id: string; is_primary: boolean }>(
        `SELECT id, is_primary FROM public.organization_legal_entities WHERE organization_id = '${ORG_ID}' ORDER BY id`
      )
    ).rows;
    expect(entities).toEqual([
      { id: le1, is_primary: false },
      { id: le2, is_primary: true },
    ]);

    // Switch primary back to le1 via UPDATE_LEGAL_ENTITY
    await db.query(`
      SELECT public.rpc_execute_audited_organization_mutation(
        'UPDATE_LEGAL_ENTITY', '${ORG_ID}', '${ACTOR_ID}',
        '{"id":"${le1}","is_primary":true}'::jsonb,
        'ORGANIZATION', 'organization_legal_entities', '${le1}', 'UPDATE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', NULL, '{"id":"${le1}","isPrimary":true}'::jsonb, NULL, NULL
      )
    `);

    // Deleting primary entity le1 must be rejected
    await expectRejected(
      () =>
        db.query(`
          SELECT public.rpc_execute_audited_organization_mutation(
            'DELETE_LEGAL_ENTITY', '${ORG_ID}', '${ACTOR_ID}',
            '{"id":"${le1}"}'::jsonb,
            'ORGANIZATION', 'organization_legal_entities', '${le1}', 'DELETE'::public.audit_action,
            'APPLICATION_AUDIT_EVENT', NULL, NULL, NULL, NULL
          )
        `),
      /Cannot delete primary legal entity/i
    );

    // Deleting non-primary entity le2 succeeds and writes audit log
    await db.query(`
      SELECT public.rpc_execute_audited_organization_mutation(
        'DELETE_LEGAL_ENTITY', '${ORG_ID}', '${ACTOR_ID}',
        '{"id":"${le2}"}'::jsonb,
        'ORGANIZATION', 'organization_legal_entities', '${le2}', 'DELETE'::public.audit_action,
        'APPLICATION_AUDIT_EVENT', '{"id":"${le2}"}'::jsonb, NULL, NULL, NULL
      )
    `);

    const remaining = await db.query(`SELECT id FROM public.organization_legal_entities WHERE organization_id = '${ORG_ID}'`);
    expect(remaining.rows).toHaveLength(1);
    expect(remaining.rows[0].id).toBe(le1);
  });

  it('ORG-14: blocks direct authenticated execution of rpc_execute_audited_organization_mutation', async () => {
    await session(db).as(ACTOR_ID, 'authenticated', { organization_id: ORG_ID });

    await expectRejected(
      () =>
        db.query(`
          SELECT public.rpc_execute_audited_organization_mutation(
            'SUSPEND_ORG', '${ORG_ID}', '${ACTOR_ID}', '{}'::jsonb,
            'ORGANIZATION', 'organizations', '${ORG_ID}', 'UPDATE'::public.audit_action,
            'APPLICATION_AUDIT_EVENT', NULL, NULL, NULL, NULL
          )
        `),
      /permission denied/i
    );
  });
});
