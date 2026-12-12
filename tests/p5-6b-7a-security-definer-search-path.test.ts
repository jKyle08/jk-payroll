import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/20261204000001_harden_security_definer_search_paths.sql'
);

const HARDENED_FUNCTIONS = [
  'public.is_active_org_admin_for_user',
  'public.normalize_organization_role_code',
  'public.create_organization_onboarding_invitation',
  'public.create_organization_member_invitation',
  'public.enforce_member_invitation_role_eligibility',
  'public.fn_sync_organization_active_status',
  'public.prevent_assigned_role_identity_or_scope_change',
  'public.reject_superadmin_role_assignment',
  'public.reject_superadmin_role_code_with_assignments',
];

describe('P5.6B.7A (WP-A) — SECURITY DEFINER search_path hardening migration', () => {
  const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
  const executableSql = sql
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n');

  it('hardens all 7 SECURITY DEFINER functions plus 2 transitive SQL helpers to SET search_path = pg_catalog', () => {
    for (const fn of HARDENED_FUNCTIONS) {
      expect(executableSql).toContain(`CREATE OR REPLACE FUNCTION ${fn}`);
      expect(executableSql).toContain(`ALTER FUNCTION ${fn}`);
      expect(executableSql).toContain(`REVOKE ALL ON FUNCTION ${fn}`);
    }

    const searchPathMatches = executableSql.match(/SET\s+search_path\s*=\s*pg_catalog\b/gi) ?? [];
    expect(searchPathMatches.length).toBe(HARDENED_FUNCTIONS.length);
  });

  it('contains zero pg_temp references in executable SQL', () => {
    expect(executableSql).not.toMatch(/\bpg_temp\b/i);
  });

  it('complies with READ-01 (zero invalid pg_catalog.<keyword>( expressions)', () => {
    expect(executableSql).not.toMatch(
      /\bpg_catalog\.(coalesce|nullif|greatest|least|trim|substring|extract|position|overlay|cast|exists|any|all|some|case|row|array|values)\s*\(/i
    );
  });

  it('preserves service_role EXECUTE grants exclusively on the 2 invitation RPCs', () => {
    const grantMatches = executableSql.match(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+[^\n;]+/gi) ?? [];
    expect(grantMatches).toHaveLength(2);
    expect(grantMatches.join('\n')).toContain('public.create_organization_onboarding_invitation(UUID, TEXT, TEXT) TO service_role');
    expect(grantMatches.join('\n')).toContain('public.create_organization_member_invitation(UUID, UUID, TEXT, UUID, UUID, TEXT) TO service_role');
  });
});
