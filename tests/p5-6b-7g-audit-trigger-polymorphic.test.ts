import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/20261204000002_fix_record_audit_log_polymorphic_check.sql'
);

describe('P5.6B.7G (G-A/G-B) — polymorphic public.record_audit_log() migration', () => {
  const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
  const executableSql = sql
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n');

  it('contains zero direct table-specific NEW.<field> or OLD.<field> references', () => {
    expect(executableSql).not.toMatch(/\b(NEW|OLD)\.[a-z_][a-z0-9_]*\b/i);
  });

  it('uses polymorphic JSONB comparisons for is_active, role_id, department_id, and is_owner', () => {
    for (const field of ['is_active', 'role_id', 'department_id', 'is_owner']) {
      expect(executableSql).toContain(`(v_claim_row->>'${field}') IS NOT DISTINCT FROM (v_claim_old_row->>'${field}')`);
    }
  });

  it('preserves SECURITY DEFINER, SET search_path = pg_catalog, ownership, grants, and READ-01 compliance', () => {
    expect(executableSql).toContain('CREATE OR REPLACE FUNCTION public.record_audit_log()');
    expect(executableSql).toContain('SECURITY DEFINER');
    expect(executableSql).toContain('SET search_path = pg_catalog');
    expect(executableSql).toContain('ALTER FUNCTION public.record_audit_log() OWNER TO postgres;');
    expect(executableSql).toContain('REVOKE ALL ON FUNCTION public.record_audit_log() FROM PUBLIC, anon, authenticated;');
    expect(executableSql).not.toMatch(/\bpg_temp\b/i);
    expect(executableSql).not.toMatch(
      /\bpg_catalog\.(coalesce|nullif|greatest|least|trim|substring|extract|position|overlay|cast|exists|any|all|some|case|row|array|values)\s*\(/i
    );
  });
});
