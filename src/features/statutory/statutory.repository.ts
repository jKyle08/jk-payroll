// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY ENGINE — AUTHORITATIVE POSTGRESQL REPOSITORY
// File: src/features/statutory/statutory.repository.ts
// PostgreSQL is the sole authoritative persistence layer. Zero in-memory fallback.
// ==============================================================================

import { getSupabaseClient } from '../../server/db/supabase.js';
import {
  CalculationMethod,
  ContributionMode,
  DeductionSchedule,
  PeriodType,
  PriorCutoffStatutoryLine,
  SalaryBaseType,
  StatutoryBracket,
  StatutoryBracketInput,
  StatutoryDomainError,
  StatutoryEligibility,
  StatutoryRule,
  StatutorySector,
} from './types.js';
import type { RoundingMode } from '../../shared/utils/decimal.js';

export interface OrganizationStatutoryContext {
  organizationId: string;
  countryCode: string;
  orgSector: string;
  currency: string;
}

export interface StatutoryRepository {
  getOrganizationContext(organizationId: string): Promise<OrganizationStatutoryContext | null>;
  listRulesForOrganization(organizationId: string, filters?: {
    countryCode?: string;
    sector?: StatutorySector;
    code?: string;
    calculationMethod?: CalculationMethod;
  }): Promise<StatutoryRule[]>;
  getRuleById(organizationId: string, ruleId: string): Promise<StatutoryRule | null>;
  getRuleVersionHistory(organizationId: string, ruleCode: string, countryCode: string, sector: StatutorySector): Promise<StatutoryRule[]>;
  listEligibility(organizationId: string): Promise<StatutoryEligibility[]>;
  listPriorCutoffLines(
    organizationId: string,
    employeeId: string,
    payrollPeriodKey: string
  ): Promise<PriorCutoffStatutoryLine[]>;
  createOrganizationRule(params: {
    organizationId: string;
    payload: Record<string, unknown>;
    brackets: StatutoryBracketInput[] | null;
    actorId: string;
    clientIp?: string | null;
    userAgent?: string | null;
  }): Promise<{ ruleId: string; versionNumber: number; auditId: string }>;
  customizeSystemRule(params: {
    organizationId: string;
    systemRuleId: string;
    actorId: string;
    clientIp?: string | null;
    userAgent?: string | null;
  }): Promise<{ ruleId: string; parentSystemRuleId: string; versionNumber: number; auditId: string }>;
  saveRuleWithBrackets(params: {
    organizationId: string;
    ruleId: string;
    rulePayload: Record<string, unknown>;
    brackets: StatutoryBracketInput[] | null;
    actorId: string;
    isCsvImport?: boolean;
    clientIp?: string | null;
    userAgent?: string | null;
  }): Promise<{ ruleId: string; previousRuleId: string | null; versionNumber: number; mode: string; auditId: string }>;
  setRuleStatus(params: {
    organizationId: string;
    ruleId: string;
    isActive: boolean;
    actorId: string;
    clientIp?: string | null;
    userAgent?: string | null;
  }): Promise<{ ruleId: string; isActive: boolean; auditId: string }>;
  upsertEligibility(params: {
    organizationId: string;
    ruleCode: string;
    employmentType: string;
    applyEeShare: boolean;
    applyErShare: boolean;
    notes: string | null;
    actorId: string;
    clientIp?: string | null;
    userAgent?: string | null;
  }): Promise<{ id: string; auditId: string }>;
  finalizePayslipStatutoryLines(params: {
    organizationId: string;
    payslipId: string;
    payrollRunId: string | null;
    employeeId: string | null;
    payrollPeriodKey: string | null;
    cutoffNumber: 1 | 2 | null;
    lines: Array<{
      rule_id: string;
      rule_code: string;
      rule_name: string;
      computation_base: number;
      ee_amount: number;
      er_amount: number;
      applied_bracket_snapshot: unknown;
    }>;
    actorId: string;
    clientIp?: string | null;
    userAgent?: string | null;
  }): Promise<{ payslipId: string; lineCount: number; auditId: string }>;
}

function toNumber(v: unknown, fallback = 0): number {
  if (v === null || v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toDateOnly(v: unknown): string {
  if (!v) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

export function mapBracketRow(row: Record<string, unknown>): StatutoryBracket {
  return {
    id: String(row.id),
    ruleId: String(row.rule_id),
    sortOrder: toNumber(row.sort_order),
    minAmount: toNumber(row.min_amount),
    maxAmount: toNullableNumber(row.max_amount),
    creditedBase: toNullableNumber(row.credited_base),
    eeRate: toNumber(row.ee_rate),
    eeFixed: toNumber(row.ee_fixed),
    erRate: toNumber(row.er_rate),
    erFixed: toNumber(row.er_fixed),
  };
}

export function mapRuleRow(
  row: Record<string, unknown>,
  brackets: StatutoryBracket[],
  isUsedInFinalizedPayslips = false
): StatutoryRule {
  return {
    id: String(row.id),
    organizationId: row.organization_id ? String(row.organization_id) : null,
    parentSystemRuleId: row.parent_system_rule_id ? String(row.parent_system_rule_id) : null,
    previousVersionId: row.previous_version_id ? String(row.previous_version_id) : null,
    versionNumber: toNumber(row.version_number, 1),
    code: String(row.code),
    name: String(row.name),
    description: row.description ? String(row.description) : null,
    countryCode: String(row.country_code),
    sector: String(row.sector) as StatutorySector,
    contributionMode: String(row.contribution_mode) as ContributionMode,
    calculationMethod: String(row.calculation_method) as CalculationMethod,
    salaryBaseType: String(row.salary_base_type) as SalaryBaseType,
    deductionSchedule: String(row.deduction_schedule) as DeductionSchedule,
    periodType: String(row.period_type) as PeriodType,
    computationOrder: toNumber(row.computation_order),
    isTaxDeductible: Boolean(row.is_tax_deductible),
    floorAmount: toNullableNumber(row.floor_amount),
    ceilingAmount: toNullableNumber(row.ceiling_amount),
    eeRate: toNumber(row.ee_rate),
    eeFixed: toNumber(row.ee_fixed),
    erRate: toNumber(row.er_rate),
    erFixed: toNumber(row.er_fixed),
    flatEeAmount: toNumber(row.flat_ee_amount),
    flatErAmount: toNumber(row.flat_er_amount),
    roundingPrecision: toNumber(row.rounding_precision, 2),
    roundingMode: String(row.rounding_mode ?? 'HALF_UP') as RoundingMode,
    effectiveFrom: toDateOnly(row.effective_from),
    effectiveTo: row.effective_to ? toDateOnly(row.effective_to) : null,
    isActive: Boolean(row.is_active),
    sourceReference: row.source_reference ? String(row.source_reference) : null,
    sourceUrl: row.source_url ? String(row.source_url) : null,
    sourceEffectiveDate: row.source_effective_date ? toDateOnly(row.source_effective_date) : null,
    verifiedAt: row.verified_at ? toDateOnly(row.verified_at) : null,
    createdBy: row.created_by ? String(row.created_by) : null,
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : '',
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : '',
    brackets: [...brackets].sort((a, b) => a.sortOrder - b.sortOrder),
    isUsedInFinalizedPayslips,
  };
}

export function mapBracketsToDbJson(brackets: StatutoryBracketInput[] | null): unknown {
  if (brackets === null) return null;
  return brackets.map((b) => ({
    sort_order: b.sortOrder,
    min_amount: b.minAmount,
    max_amount: b.maxAmount,
    credited_base: b.creditedBase,
    ee_rate: b.eeRate,
    ee_fixed: b.eeFixed,
    er_rate: b.erRate,
    er_fixed: b.erFixed,
  }));
}

function mapPgError(error: { code?: string; message?: string }): StatutoryDomainError {
  const code = error.code ?? '';
  const msg = error.message ?? 'Database operation failed';
  if (code === '42501') {
    return new StatutoryDomainError('FORBIDDEN', msg, { statusCode: 403 });
  }
  if (code === 'P0002') {
    return new StatutoryDomainError('NOT_FOUND', msg, { statusCode: 404 });
  }
  if (code === '23505' || code === '23P01') {
    return new StatutoryDomainError('CONFLICT', msg, { statusCode: 409 });
  }
  if (code === '22023' || code === '23514' || code === '23503') {
    return new StatutoryDomainError('VALIDATION_ERROR', msg, { statusCode: 400 });
  }
  return new StatutoryDomainError('DATABASE_ERROR', 'Failed to persist statutory configuration', {
    statusCode: 500,
  });
}

export class SupabaseStatutoryRepository implements StatutoryRepository {
  async getOrganizationContext(organizationId: string): Promise<OrganizationStatutoryContext | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('organizations')
      .select('id, country_code, sector, currency')
      .eq('id', organizationId)
      .maybeSingle();

    if (error) throw mapPgError(error);
    if (!data) return null;
    return {
      organizationId: String(data.id),
      countryCode: String(data.country_code || 'PH').toUpperCase(),
      orgSector: String(data.sector || 'Private'),
      currency: String(data.currency || 'PHP').toUpperCase(),
    };
  }

  async listRulesForOrganization(
    organizationId: string,
    filters?: {
      countryCode?: string;
      sector?: StatutorySector;
      code?: string;
      calculationMethod?: CalculationMethod;
    }
  ): Promise<StatutoryRule[]> {
    const supabase = getSupabaseClient();
    let query = supabase
      .from('statutory_rules')
      .select('*')
      .or(`organization_id.is.null,organization_id.eq.${organizationId}`)
      .order('computation_order', { ascending: true })
      .order('code', { ascending: true })
      .order('effective_from', { ascending: false });

    if (filters?.countryCode) query = query.eq('country_code', filters.countryCode.toUpperCase());
    if (filters?.sector) query = query.eq('sector', filters.sector);
    if (filters?.code) query = query.eq('code', filters.code.toUpperCase());
    if (filters?.calculationMethod) query = query.eq('calculation_method', filters.calculationMethod);

    const { data: ruleRows, error } = await query;
    if (error) throw mapPgError(error);
    if (!ruleRows || ruleRows.length === 0) return [];

    const ruleIds = ruleRows.map((r: Record<string, unknown>) => String(r.id));

    const [{ data: bracketRows, error: brErr }, { data: finalizedRows, error: finErr }] =
      await Promise.all([
        supabase
          .from('statutory_brackets')
          .select('*')
          .in('rule_id', ruleIds)
          .order('sort_order', { ascending: true }),
        supabase
          .from('payslip_statutory_lines')
          .select('rule_id')
          .in('rule_id', ruleIds)
          .eq('is_finalized', true),
      ]);

    if (brErr) throw mapPgError(brErr);
    if (finErr) throw mapPgError(finErr);

    const bracketsByRule = new Map<string, StatutoryBracket[]>();
    for (const row of (bracketRows ?? []) as Record<string, unknown>[]) {
      const mapped = mapBracketRow(row);
      const list = bracketsByRule.get(mapped.ruleId) ?? [];
      list.push(mapped);
      bracketsByRule.set(mapped.ruleId, list);
    }

    const finalizedRuleIds = new Set<string>(
      ((finalizedRows ?? []) as Record<string, unknown>[]).map((r) => String(r.rule_id))
    );

    return (ruleRows as Record<string, unknown>[]).map((r) =>
      mapRuleRow(r, bracketsByRule.get(String(r.id)) ?? [], finalizedRuleIds.has(String(r.id)))
    );
  }

  async getRuleById(organizationId: string, ruleId: string): Promise<StatutoryRule | null> {
    const supabase = getSupabaseClient();
    const { data: row, error } = await supabase
      .from('statutory_rules')
      .select('*')
      .eq('id', ruleId)
      .or(`organization_id.is.null,organization_id.eq.${organizationId}`)
      .maybeSingle();

    if (error) throw mapPgError(error);
    if (!row) return null;

    const [{ data: bracketRows, error: brErr }, { data: finalizedRows, error: finErr }] =
      await Promise.all([
        supabase
          .from('statutory_brackets')
          .select('*')
          .eq('rule_id', ruleId)
          .order('sort_order', { ascending: true }),
        supabase
          .from('payslip_statutory_lines')
          .select('id')
          .eq('rule_id', ruleId)
          .eq('is_finalized', true)
          .limit(1),
      ]);

    if (brErr) throw mapPgError(brErr);
    if (finErr) throw mapPgError(finErr);

    return mapRuleRow(
      row as Record<string, unknown>,
      ((bracketRows ?? []) as Record<string, unknown>[]).map(mapBracketRow),
      Boolean(finalizedRows && finalizedRows.length > 0)
    );
  }

  async getRuleVersionHistory(
    organizationId: string,
    ruleCode: string,
    countryCode: string,
    sector: StatutorySector
  ): Promise<StatutoryRule[]> {
    const all = await this.listRulesForOrganization(organizationId, {
      code: ruleCode,
      countryCode,
      sector,
    });
    return all.sort((a, b) => {
      if (a.effectiveFrom !== b.effectiveFrom) {
        return b.effectiveFrom.localeCompare(a.effectiveFrom);
      }
      return b.versionNumber - a.versionNumber;
    });
  }

  async listEligibility(organizationId: string): Promise<StatutoryEligibility[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('statutory_employee_eligibility')
      .select('*')
      .eq('organization_id', organizationId)
      .order('rule_code', { ascending: true })
      .order('employment_type', { ascending: true });

    if (error) throw mapPgError(error);
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      ruleCode: String(r.rule_code),
      employmentType: String(r.employment_type),
      applyEeShare: Boolean(r.apply_ee_share),
      applyErShare: Boolean(r.apply_er_share),
      notes: r.notes ? String(r.notes) : null,
      createdAt: r.created_at ? new Date(String(r.created_at)).toISOString() : '',
      updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : '',
    }));
  }

  async listPriorCutoffLines(
    organizationId: string,
    employeeId: string,
    payrollPeriodKey: string
  ): Promise<PriorCutoffStatutoryLine[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('payslip_statutory_lines')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('employee_id', employeeId)
      .eq('payroll_period_key', payrollPeriodKey)
      .eq('cutoff_number', 1);

    if (error) throw mapPgError(error);
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      organizationId: String(r.organization_id),
      employeeId: String(r.employee_id),
      payrollPeriodKey: String(r.payroll_period_key),
      cutoffNumber: 1,
      ruleId: String(r.rule_id),
      ruleCode: String(r.rule_code),
      computationBase: toNumber(r.computation_base),
      eeAmount: toNumber(r.ee_amount),
      erAmount: toNumber(r.er_amount),
      isFinalized: Boolean(r.is_finalized),
    }));
  }

  async createOrganizationRule(params: {
    organizationId: string;
    payload: Record<string, unknown>;
    brackets: StatutoryBracketInput[] | null;
    actorId: string;
    clientIp?: string | null;
    userAgent?: string | null;
  }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rpc_create_organization_statutory_rule', {
      p_organization_id: params.organizationId,
      p_rule_payload: params.payload,
      p_brackets: mapBracketsToDbJson(params.brackets),
      p_actor_id: params.actorId,
      p_client_ip: params.clientIp ?? null,
      p_user_agent: params.userAgent ?? null,
    });
    if (error) throw mapPgError(error);
    return data as { ruleId: string; versionNumber: number; auditId: string };
  }

  async customizeSystemRule(params: {
    organizationId: string;
    systemRuleId: string;
    actorId: string;
    clientIp?: string | null;
    userAgent?: string | null;
  }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rpc_customize_statutory_rule', {
      p_organization_id: params.organizationId,
      p_system_rule_id: params.systemRuleId,
      p_actor_id: params.actorId,
      p_client_ip: params.clientIp ?? null,
      p_user_agent: params.userAgent ?? null,
    });
    if (error) throw mapPgError(error);
    return data as { ruleId: string; parentSystemRuleId: string; versionNumber: number; auditId: string };
  }

  async saveRuleWithBrackets(params: {
    organizationId: string;
    ruleId: string;
    rulePayload: Record<string, unknown>;
    brackets: StatutoryBracketInput[] | null;
    actorId: string;
    isCsvImport?: boolean;
    clientIp?: string | null;
    userAgent?: string | null;
  }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rpc_save_statutory_rule_with_brackets', {
      p_organization_id: params.organizationId,
      p_rule_id: params.ruleId,
      p_rule_payload: params.rulePayload,
      p_brackets: mapBracketsToDbJson(params.brackets),
      p_actor_id: params.actorId,
      p_is_csv_import: Boolean(params.isCsvImport),
      p_client_ip: params.clientIp ?? null,
      p_user_agent: params.userAgent ?? null,
    });
    if (error) throw mapPgError(error);
    return data as {
      ruleId: string;
      previousRuleId: string | null;
      versionNumber: number;
      mode: string;
      auditId: string;
    };
  }

  async setRuleStatus(params: {
    organizationId: string;
    ruleId: string;
    isActive: boolean;
    actorId: string;
    clientIp?: string | null;
    userAgent?: string | null;
  }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rpc_set_statutory_rule_status', {
      p_organization_id: params.organizationId,
      p_rule_id: params.ruleId,
      p_is_active: params.isActive,
      p_actor_id: params.actorId,
      p_client_ip: params.clientIp ?? null,
      p_user_agent: params.userAgent ?? null,
    });
    if (error) throw mapPgError(error);
    return data as { ruleId: string; isActive: boolean; auditId: string };
  }

  async upsertEligibility(params: {
    organizationId: string;
    ruleCode: string;
    employmentType: string;
    applyEeShare: boolean;
    applyErShare: boolean;
    notes: string | null;
    actorId: string;
    clientIp?: string | null;
    userAgent?: string | null;
  }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rpc_upsert_statutory_eligibility', {
      p_organization_id: params.organizationId,
      p_rule_code: params.ruleCode,
      p_employment_type: params.employmentType,
      p_apply_ee_share: params.applyEeShare,
      p_apply_er_share: params.applyErShare,
      p_notes: params.notes,
      p_actor_id: params.actorId,
      p_client_ip: params.clientIp ?? null,
      p_user_agent: params.userAgent ?? null,
    });
    if (error) throw mapPgError(error);
    return data as { id: string; auditId: string };
  }

  async finalizePayslipStatutoryLines(params: {
    organizationId: string;
    payslipId: string;
    payrollRunId: string | null;
    employeeId: string | null;
    payrollPeriodKey: string | null;
    cutoffNumber: 1 | 2 | null;
    lines: Array<{
      rule_id: string;
      rule_code: string;
      rule_name: string;
      computation_base: number;
      ee_amount: number;
      er_amount: number;
      applied_bracket_snapshot: unknown;
    }>;
    actorId: string;
    clientIp?: string | null;
    userAgent?: string | null;
  }) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rpc_finalize_payslip_statutory_lines', {
      p_organization_id: params.organizationId,
      p_payslip_id: params.payslipId,
      p_payroll_run_id: params.payrollRunId,
      p_employee_id: params.employeeId,
      p_payroll_period_key: params.payrollPeriodKey,
      p_cutoff_number: params.cutoffNumber,
      p_lines: params.lines,
      p_actor_id: params.actorId,
      p_client_ip: params.clientIp ?? null,
      p_user_agent: params.userAgent ?? null,
    });
    if (error) throw mapPgError(error);
    return data as { payslipId: string; lineCount: number; auditId: string };
  }
}
