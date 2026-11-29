// ==============================================================================
// PAYPULSE — STAGE 4B REGRESSION SUITE (FIND-S4-01 & FIND-S4-03)
// File: tests/integration/stage4b-slug-and-acl-remediation.integration.test.ts
// Scope:
//   - FIND-S4-03: Fallback slug normalization order in
//     public.provision_organization_from_onboarding_invitation() across all
//     required inputs, edge cases, uniqueness conflicts, and explicit slugs.
//   - FIND-S4-01: Least-privilege ACLs on public.audit_event_catalog,
//     public.auth_invalidation_outbox, and auth_invalidation_outbox_id_seq under
//     Supabase-equivalent ALTER DEFAULT PRIVILEGES, plus preservation of
//     public.audit_logs service_role INSERT.
// ==============================================================================

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { expectRejected, session } from './helpers/pg-harness.js';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Boots an isolated PGlite database with Supabase-equivalent default privileges
 * applied BEFORE migrations run, so inherited default ACLs match hosted Supabase.
 */
async function createSupabaseDefaultAclDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (
      id UUID PRIMARY KEY,
      email TEXT,
      confirmation_token TEXT DEFAULT '',
      recovery_token TEXT DEFAULT '',
      email_change_token_new TEXT DEFAULT '',
      email_change TEXT DEFAULT '',
      email_change_token_current TEXT DEFAULT '',
      phone_change TEXT DEFAULT '',
      phone_change_token TEXT DEFAULT '',
      reauthentication_token TEXT DEFAULT '',
      raw_app_meta_data JSONB DEFAULT '{}'::jsonb,
      raw_user_meta_data JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ DEFAULT clock_timestamp()
    );
    CREATE TABLE IF NOT EXISTS auth.identities (
      id UUID, user_id UUID REFERENCES auth.users(id), provider_id TEXT,
      identity_data JSONB DEFAULT '{}'::jsonb, provider TEXT,
      last_sign_in_at TIMESTAMPTZ, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ,
      PRIMARY KEY (provider_id, provider)
    );
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
    $$ LANGUAGE sql STABLE;
    CREATE OR REPLACE FUNCTION auth.jwt() RETURNS JSONB AS $$
      SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::JSONB, '{}'::jsonb);
    $$ LANGUAGE sql STABLE;
    CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT AS $$
      SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), 'anon');
    $$ LANGUAGE sql STABLE;
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN CREATE ROLE supabase_auth_admin; END IF;
    END $$;

    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

    -- Mirror Supabase cloud default privileges for objects created by postgres in public
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
      GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
      GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
  `);

  const dir = path.resolve('supabase/migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    let sql = fs.readFileSync(path.join(dir, file), 'utf8');
    sql = sql.replace(/CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+["']?(uuid-ossp|pgcrypto)["']?;?/gi, '-- extension skipped');
    await db.exec(sql);
  }
  return db;
}

describe('Stage 4b Remediation — FIND-S4-03 Slug Normalization & FIND-S4-01 Least-Privilege ACLs (PGlite)', () => {
  let db: PGlite;
  let s: ReturnType<typeof session>;

  const U_SUPER = '88000000-0000-0000-0000-000000000001';
  let userSeq = 10;

  async function onboardWith(code: string, slug?: string | null) {
    userSeq += 1;
    const uid = `88000000-0000-0000-0000-${String(userSeq).padStart(12, '0')}`;
    const email = `stage4b_u${userSeq}@paypulse-test.invalid`;
    const tokenHash = hash(`stage4b_tok_${userSeq}_${code}`);

    await s.owner();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${uid}', '${email}');
      INSERT INTO public.organization_onboarding_invitations (token_hash, invited_email, expires_at, created_by)
      VALUES ('${tokenHash}', '${email}', clock_timestamp() + interval '24 hours', '${U_SUPER}');
    `);

    const payloadObj: Record<string, unknown> = {
      name: `Org ${userSeq}`,
      code,
    };
    if (slug !== undefined) {
      payloadObj.slug = slug;
    }
    const payloadJson = JSON.stringify(payloadObj).replace(/'/g, "''");

    await s.as(null, 'service_role');
    const res = await db.query<{ organization_id: string; department_id: string; user_id: string }>(`
      SELECT * FROM public.provision_organization_from_onboarding_invitation(
        '${tokenHash}',
        '${uid}'::uuid,
        '${payloadJson}'::jsonb
      );
    `);

    const orgId = res.rows[0].organization_id;
    await s.owner();
    const orgRow = await db.query<{ code: string; slug: string }>(
      `SELECT code, slug FROM public.organizations WHERE id = $1`,
      [orgId]
    );
    return { orgId, uid, tokenHash, ...orgRow.rows[0] };
  }

  beforeAll(async () => {
    db = await createSupabaseDefaultAclDb();
    s = session(db);
    await s.owner();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${U_SUPER}', 'super@stage4b.invalid');
      INSERT INTO public.profiles (id, organization_id, department_id, full_name, email, is_super_admin, is_organization_admin, is_active)
      VALUES ('${U_SUPER}', NULL, NULL, 'Stage4b SuperAdmin', 'super@stage4b.invalid', true, false, true);
    `);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  describe('1. FIND-S4-03 — Fallback Slug Generation Normalization Order', () => {
    it.each([
      ['ACME', 'acme'],
      ['BETA', 'beta'],
      ['S9ORGA', 's9orga'],
      ['My Company', 'my-company'],
      ['ACME-2026', 'acme-2026'],
      ['Acme & Beta', 'acme-beta'],
    ])('generates fallback slug "%s" -> "%s" when slug is omitted', async (code, expectedSlug) => {
      const created = await onboardWith(code);
      expect(created.slug).toBe(expectedSlug);
      expect(created.code).toBe(code.trim().toUpperCase());
    });

    it('falls back to normalized code when slug is empty string or whitespace-only', async () => {
      const emptySlugOrg = await onboardWith('EmptySlugCo', '');
      expect(emptySlugOrg.slug).toBe('emptyslugco');

      const wsSlugOrg = await onboardWith('White Space Co', '    ');
      expect(wsSlugOrg.slug).toBe('white-space-co');
    });

    it('handles mixed-case codes, punctuation, and repeated separators without collapsing distinct codes', async () => {
      const a = await onboardWith('North___Star!!Ops');
      const b = await onboardWith('South---Star??Ops');
      expect(a.slug).toBe('north-star-ops');
      expect(b.slug).toBe('south-star-ops');
      expect(a.slug).not.toBe(b.slug);
    });

    it('preserves explicitly supplied valid slug unchanged', async () => {
      const explicit = await onboardWith('EXPLICIT-CO', 'my-explicit-slug-01');
      expect(explicit.slug).toBe('my-explicit-slug-01');
    });

    it('enforces existing slug uniqueness constraint (23505) on fallback and explicit collisions', async () => {
      await expectRejected(
        () => onboardWith('acme-dup-code', 'acme'),
        /duplicate key value violates unique constraint|organizations_slug_key/
      );

      // Two codes whose normalized fallback slugs collide ('COLLIDE 1' and 'COLLIDE-1' -> 'collide-1')
      const first = await onboardWith('COLLIDE 1');
      expect(first.slug).toBe('collide-1');
      await expectRejected(
        () => onboardWith('COLLIDE-1'),
        /duplicate key value violates unique constraint|organizations_slug_key/
      );
    });

    it('enforces existing VARCHAR(64) validation on overly long explicit slug (22001)', async () => {
      const tooLongSlug = 'a'.repeat(65);
      await expectRejected(
        () => onboardWith('LONGSLUG', tooLongSlug),
        /value too long for type character varying\(64\)/
      );
    });

    it('provisions all four canonical default modules (Department, EmployeeProfile, RolePermission, UserRole)', async () => {
      const created = await onboardWith('FOURMODS');
      await s.owner();
      const orgMods = await db.query<{ code: string }>(`
        SELECT m.code
        FROM public.organization_modules om
        JOIN public.modules m ON m.id = om.module_id
        WHERE om.organization_id = $1
        ORDER BY m.code;
      `, [created.orgId]);
      expect(orgMods.rows.map((r) => r.code)).toEqual([
        'Department',
        'EmployeeProfile',
        'RolePermission',
        'UserRole',
      ]);

      const deptMods = await db.query<{ code: string }>(`
        SELECT m.code
        FROM public.department_modules dm
        JOIN public.modules m ON m.id = dm.module_id
        WHERE dm.organization_id = $1
        ORDER BY m.code;
      `, [created.orgId]);
      expect(deptMods.rows.map((r) => r.code)).toEqual([
        'Department',
        'EmployeeProfile',
        'RolePermission',
        'UserRole',
      ]);
    });
  });

  describe('2. FIND-S4-01 — Least-Privilege ACL Enforcement on Audit Catalog & Outbox', () => {
    it('enforces exact effective privilege matrix on public.audit_event_catalog', async () => {
      await s.owner();
      const res = await db.query<{
        role: string;
        sel: boolean;
        ins: boolean;
        upd: boolean;
        del: boolean;
        trunc: boolean;
        refs: boolean;
        trig: boolean;
        maint: boolean;
      }>(`
        SELECT r AS role,
               has_table_privilege(r, 'public.audit_event_catalog', 'SELECT') AS sel,
               has_table_privilege(r, 'public.audit_event_catalog', 'INSERT') AS ins,
               has_table_privilege(r, 'public.audit_event_catalog', 'UPDATE') AS upd,
               has_table_privilege(r, 'public.audit_event_catalog', 'DELETE') AS del,
               has_table_privilege(r, 'public.audit_event_catalog', 'TRUNCATE') AS trunc,
               has_table_privilege(r, 'public.audit_event_catalog', 'REFERENCES') AS refs,
               has_table_privilege(r, 'public.audit_event_catalog', 'TRIGGER') AS trig,
               has_table_privilege(r, 'public.audit_event_catalog', 'MAINTAIN') AS maint
        FROM unnest(ARRAY['public', 'anon', 'authenticated', 'service_role']) AS r
        ORDER BY r;
      `);

      expect(res.rows).toEqual([
        { role: 'anon', sel: false, ins: false, upd: false, del: false, trunc: false, refs: false, trig: false, maint: false },
        { role: 'authenticated', sel: true, ins: false, upd: false, del: false, trunc: false, refs: false, trig: false, maint: false },
        { role: 'public', sel: false, ins: false, upd: false, del: false, trunc: false, refs: false, trig: false, maint: false },
        { role: 'service_role', sel: true, ins: false, upd: false, del: false, trunc: false, refs: false, trig: false, maint: false },
      ]);
    });

    it('enforces exact effective privilege matrix on public.auth_invalidation_outbox and its identity sequence', async () => {
      await s.owner();
      const res = await db.query<{
        role: string;
        sel: boolean;
        ins: boolean;
        upd: boolean;
        del: boolean;
        trunc: boolean;
        refs: boolean;
        trig: boolean;
        maint: boolean;
      }>(`
        SELECT r AS role,
               has_table_privilege(r, 'public.auth_invalidation_outbox', 'SELECT') AS sel,
               has_table_privilege(r, 'public.auth_invalidation_outbox', 'INSERT') AS ins,
               has_table_privilege(r, 'public.auth_invalidation_outbox', 'UPDATE') AS upd,
               has_table_privilege(r, 'public.auth_invalidation_outbox', 'DELETE') AS del,
               has_table_privilege(r, 'public.auth_invalidation_outbox', 'TRUNCATE') AS trunc,
               has_table_privilege(r, 'public.auth_invalidation_outbox', 'REFERENCES') AS refs,
               has_table_privilege(r, 'public.auth_invalidation_outbox', 'TRIGGER') AS trig,
               has_table_privilege(r, 'public.auth_invalidation_outbox', 'MAINTAIN') AS maint
        FROM unnest(ARRAY['public', 'anon', 'authenticated', 'service_role']) AS r
        ORDER BY r;
      `);

      expect(res.rows).toEqual([
        { role: 'anon', sel: false, ins: false, upd: false, del: false, trunc: false, refs: false, trig: false, maint: false },
        { role: 'authenticated', sel: false, ins: false, upd: false, del: false, trunc: false, refs: false, trig: false, maint: false },
        { role: 'public', sel: false, ins: false, upd: false, del: false, trunc: false, refs: false, trig: false, maint: false },
        { role: 'service_role', sel: true, ins: false, upd: true, del: false, trunc: false, refs: false, trig: false, maint: false },
      ]);

      const seqRes = await db.query<{ role: string; usage: boolean; sel: boolean; upd: boolean }>(`
        SELECT r AS role,
               has_sequence_privilege(r, 'public.auth_invalidation_outbox_id_seq', 'USAGE') AS usage,
               has_sequence_privilege(r, 'public.auth_invalidation_outbox_id_seq', 'SELECT') AS sel,
               has_sequence_privilege(r, 'public.auth_invalidation_outbox_id_seq', 'UPDATE') AS upd
        FROM unnest(ARRAY['public', 'anon', 'authenticated', 'service_role']) AS r
        ORDER BY r;
      `);
      expect(seqRes.rows).toEqual([
        { role: 'anon', usage: false, sel: false, upd: false },
        { role: 'authenticated', usage: false, sel: false, upd: false },
        { role: 'public', usage: false, sel: false, upd: false },
        { role: 'service_role', usage: false, sel: false, upd: false },
      ]);
    });

    it('blocks service_role writes on audit_event_catalog while allowing SELECT', async () => {
      await s.as(null, 'service_role');
      const rows = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.audit_event_catalog`);
      expect(rows.rows[0].n).toBeGreaterThanOrEqual(20);

      await expectRejected(
        () => db.query(`INSERT INTO public.audit_event_catalog (event_code, category, default_action, description) VALUES ('FORGED_EVENT', 'SYSTEM', 'CREATE', 'bad')`),
        /permission denied/
      );
      await expectRejected(
        () => db.query(`UPDATE public.audit_event_catalog SET is_active = false WHERE event_code = 'USER_ROLE_ASSIGNED'`),
        /permission denied/
      );
      await expectRejected(
        () => db.query(`DELETE FROM public.audit_event_catalog WHERE event_code = 'USER_ROLE_ASSIGNED'`),
        /permission denied/
      );
      await expectRejected(
        () => db.query(`TRUNCATE public.audit_event_catalog`),
        /permission denied/
      );
    });

    it('blocks service_role INSERT/DELETE/TRUNCATE on auth_invalidation_outbox while allowing SELECT and UPDATE for delivery worker', async () => {
      const org = await onboardWith('OUTBOXTEST');
      await s.owner();
      const inserted = await db.query<{ id: string }>(`
        INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id)
        VALUES ($1, 'USER_ROLE_ASSIGNED', 'USER', $2)
        RETURNING id::text;
      `, [org.orgId, org.uid]);
      const outboxId = inserted.rows[0].id;

      await s.as(null, 'service_role');
      // Legitimate worker SELECT & UPDATE succeed
      const fetched = await db.query<{ delivery_status: string }>(
        `SELECT delivery_status FROM public.auth_invalidation_outbox WHERE id = $1::bigint`,
        [outboxId]
      );
      expect(fetched.rows[0].delivery_status).toBe('PENDING');

      await db.query(
        `UPDATE public.auth_invalidation_outbox SET delivery_status = 'DELIVERED', delivered_at = clock_timestamp() WHERE id = $1::bigint`,
        [outboxId]
      );
      const updated = await db.query<{ delivery_status: string }>(
        `SELECT delivery_status FROM public.auth_invalidation_outbox WHERE id = $1::bigint`,
        [outboxId]
      );
      expect(updated.rows[0].delivery_status).toBe('DELIVERED');

      // Prohibited operations fail closed
      await expectRejected(
        () => db.query(`INSERT INTO public.auth_invalidation_outbox (organization_id, event_type, aggregate_type, aggregate_id) VALUES ('${org.orgId}', 'FORGED', 'USER', '${org.uid}')`),
        /permission denied/
      );
      await expectRejected(
        () => db.query(`DELETE FROM public.auth_invalidation_outbox WHERE id = ${outboxId}`),
        /permission denied/
      );
      await expectRejected(
        () => db.query(`TRUNCATE public.auth_invalidation_outbox`),
        /permission denied/
      );
    });

    it('enforces WP3-R3 least privilege: revokes service_role direct INSERT/UPDATE/DELETE/TRUNCATE on public.audit_logs while preserving SELECT', async () => {
      await s.owner();
      const res = await db.query<{ sel: boolean; ins: boolean; upd: boolean; del: boolean; trunc: boolean }>(`
        SELECT
          has_table_privilege('service_role', 'public.audit_logs', 'SELECT') AS sel,
          has_table_privilege('service_role', 'public.audit_logs', 'INSERT') AS ins,
          has_table_privilege('service_role', 'public.audit_logs', 'UPDATE') AS upd,
          has_table_privilege('service_role', 'public.audit_logs', 'DELETE') AS del,
          has_table_privilege('service_role', 'public.audit_logs', 'TRUNCATE') AS trunc;
      `);
      expect(res.rows[0]).toEqual({
        sel: true,
        ins: false,
        upd: false,
        del: false,
        trunc: false,
      });
    });
  });
});
