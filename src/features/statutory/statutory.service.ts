// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY ADMINISTRATION & CALCULATION SERVICE
// File: src/features/statutory/statutory.service.ts
// Orchestrates PostgreSQL repository, validation, copy-on-write, versioning,
// CSV import/export, eligibility management, and deterministic calculations.
// ==============================================================================

import {
  CalculationMethod,
  CANONICAL_EMPLOYMENT_TYPES,
  mapOrganizationSectorToStatutorySector,
  StatutoryBracketInput,
  StatutoryCalculationInput,
  StatutoryCalculationResult,
  StatutoryDomainError,
  StatutoryRule,
  StatutorySector,
} from './types.js';
import {
  exportBracketsToCsv,
  generateBracketCsvTemplate,
  parseAndValidateBracketCsv,
  validateBracketSet,
  validateRuleConfiguration,
} from './statutory-validation.js';
import { calculateStatutoryDeductions } from './statutory-calculation.service.js';
import {
  StatutoryRepository,
  SupabaseStatutoryRepository,
} from './statutory.repository.js';

export interface AuditActorContext {
  organizationId: string;
  actorId: string;
  clientIp?: string | null;
  userAgent?: string | null;
}

export class StatutoryService {
  private repo: StatutoryRepository;

  constructor(repo?: StatutoryRepository) {
    this.repo = repo ?? new SupabaseStatutoryRepository();
  }

  /** Allows swapping the repository adapter in tests (e.g., PGlite PostgreSQL adapter). */
  setRepository(repo: StatutoryRepository): void {
    this.repo = repo;
  }

  getRepository(): StatutoryRepository {
    return this.repo;
  }

  async listRules(
    organizationId: string,
    filters?: {
      countryCode?: string;
      sector?: StatutorySector;
      code?: string;
      calculationMethod?: CalculationMethod;
      status?: 'ALL' | 'ACTIVE' | 'INACTIVE' | 'SCHEDULED' | 'HISTORICAL';
      effectiveDate?: string;
    }
  ): Promise<StatutoryRule[]> {
    const rules = await this.repo.listRulesForOrganization(organizationId, {
      countryCode: filters?.countryCode,
      sector: filters?.sector,
      code: filters?.code,
      calculationMethod: filters?.calculationMethod,
    });

    const refDate = filters?.effectiveDate ?? new Date().toISOString().slice(0, 10);

    return rules.filter((r) => {
      if (!filters?.status || filters.status === 'ALL') return true;
      if (filters.status === 'INACTIVE') return !r.isActive;
      if (filters.status === 'SCHEDULED') return r.isActive && r.effectiveFrom > refDate;
      if (filters.status === 'HISTORICAL') return r.effectiveTo !== null && r.effectiveTo < refDate;
      // ACTIVE
      return (
        r.isActive &&
        r.effectiveFrom <= refDate &&
        (r.effectiveTo === null || r.effectiveTo >= refDate)
      );
    });
  }

  async getRuleDetail(organizationId: string, ruleId: string): Promise<StatutoryRule> {
    const rule = await this.repo.getRuleById(organizationId, ruleId);
    if (!rule) {
      throw new StatutoryDomainError('NOT_FOUND', `Statutory rule ${ruleId} not found`, {
        statusCode: 404,
      });
    }
    return rule;
  }

  async getRuleHistory(organizationId: string, ruleId: string): Promise<StatutoryRule[]> {
    const rule = await this.getRuleDetail(organizationId, ruleId);
    return this.repo.getRuleVersionHistory(
      organizationId,
      rule.code,
      rule.countryCode,
      rule.sector
    );
  }

  async createOrganizationRule(
    ctx: AuditActorContext,
    input: {
      code: string;
      name: string;
      description?: string | null;
      countryCode: string;
      sector: StatutorySector;
      contributionMode: 'EMPLOYEE_ONLY' | 'EMPLOYER_ONLY' | 'SHARED';
      calculationMethod: CalculationMethod;
      salaryBaseType: 'BASIC_PAY' | 'GROSS_COMPENSATION' | 'TAXABLE_INCOME';
      deductionSchedule: 'SPLIT_EQUAL' | 'FIRST_CUTOFF' | 'SECOND_CUTOFF' | 'ACTUAL_ACCUMULATED';
      periodType: 'MONTHLY' | 'SEMI_MONTHLY' | 'WEEKLY' | 'DAILY' | 'ANNUAL' | 'PER_CUTOFF';
      computationOrder: number;
      isTaxDeductible: boolean;
      floorAmount?: number | null;
      ceilingAmount?: number | null;
      eeRate: number;
      eeFixed: number;
      erRate: number;
      erFixed: number;
      flatEeAmount: number;
      flatErAmount: number;
      roundingPrecision: number;
      roundingMode: 'HALF_UP' | 'HALF_EVEN' | 'DOWN' | 'UP';
      effectiveFrom: string;
      effectiveTo?: string | null;
      isActive: boolean;
      sourceReference?: string | null;
      sourceUrl?: string | null;
      sourceEffectiveDate?: string | null;
      verifiedAt?: string | null;
      brackets?: StatutoryBracketInput[];
    }
  ): Promise<StatutoryRule> {
    validateRuleConfiguration({
      code: input.code,
      calculationMethod: input.calculationMethod,
      contributionMode: input.contributionMode,
      salaryBaseType: input.salaryBaseType,
      isTaxDeductible: input.isTaxDeductible,
      floorAmount: input.floorAmount ?? null,
      ceilingAmount: input.ceilingAmount ?? null,
      eeRate: input.eeRate,
      eeFixed: input.eeFixed,
      erRate: input.erRate,
      erFixed: input.erFixed,
      flatEeAmount: input.flatEeAmount,
      flatErAmount: input.flatErAmount,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      brackets: input.brackets,
    });

    const result = await this.repo.createOrganizationRule({
      organizationId: ctx.organizationId,
      payload: {
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        country_code: input.countryCode,
        sector: input.sector,
        contribution_mode: input.contributionMode,
        calculation_method: input.calculationMethod,
        salary_base_type: input.salaryBaseType,
        deduction_schedule: input.deductionSchedule,
        period_type: input.periodType,
        computation_order: input.computationOrder,
        is_tax_deductible: input.isTaxDeductible,
        floor_amount: input.floorAmount ?? null,
        ceiling_amount: input.ceilingAmount ?? null,
        ee_rate: input.eeRate,
        ee_fixed: input.eeFixed,
        er_rate: input.erRate,
        er_fixed: input.erFixed,
        flat_ee_amount: input.flatEeAmount,
        flat_er_amount: input.flatErAmount,
        rounding_precision: input.roundingPrecision,
        rounding_mode: input.roundingMode,
        effective_from: input.effectiveFrom,
        effective_to: input.effectiveTo ?? null,
        is_active: input.isActive,
        source_reference: input.sourceReference ?? null,
        source_url: input.sourceUrl || null,
        source_effective_date: input.sourceEffectiveDate ?? null,
        verified_at: input.verifiedAt ?? null,
      },
      brackets: input.brackets ?? null,
      actorId: ctx.actorId,
      clientIp: ctx.clientIp,
      userAgent: ctx.userAgent,
    });

    return this.getRuleDetail(ctx.organizationId, result.ruleId);
  }

  async customizeSystemRule(
    ctx: AuditActorContext,
    systemRuleId: string
  ): Promise<StatutoryRule> {
    const existing = await this.getRuleDetail(ctx.organizationId, systemRuleId);
    if (existing.organizationId !== null) {
      throw new StatutoryDomainError(
        'ALREADY_CUSTOMIZED',
        'Only system default rules can be customized via copy-on-write',
        { statusCode: 400, ruleCode: existing.code }
      );
    }

    const res = await this.repo.customizeSystemRule({
      organizationId: ctx.organizationId,
      systemRuleId,
      actorId: ctx.actorId,
      clientIp: ctx.clientIp,
      userAgent: ctx.userAgent,
    });

    return this.getRuleDetail(ctx.organizationId, res.ruleId);
  }

  async updateOrganizationRule(
    ctx: AuditActorContext,
    ruleId: string,
    patch: Record<string, unknown>
  ): Promise<{ rule: StatutoryRule; mode: string; previousRuleId: string | null }> {
    const existing = await this.getRuleDetail(ctx.organizationId, ruleId);
    if (existing.organizationId === null) {
      throw new StatutoryDomainError(
        'SYSTEM_DEFAULT_READONLY',
        'System default statutory rules are read-only; customize the rule for your organization first',
        { statusCode: 403, ruleCode: existing.code }
      );
    }

    const mergedMethod = (patch.calculationMethod as CalculationMethod | undefined) ?? existing.calculationMethod;
    const mergedMode = (patch.contributionMode as 'EMPLOYEE_ONLY' | 'EMPLOYER_ONLY' | 'SHARED' | undefined) ?? existing.contributionMode;
    const mergedBrackets = (patch.brackets as StatutoryBracketInput[] | undefined) ?? existing.brackets;

    validateRuleConfiguration({
      code: existing.code,
      calculationMethod: mergedMethod,
      contributionMode: mergedMode,
      salaryBaseType: (patch.salaryBaseType as string | undefined) ?? existing.salaryBaseType,
      isTaxDeductible: (patch.isTaxDeductible as boolean | undefined) ?? existing.isTaxDeductible,
      floorAmount: patch.floorAmount !== undefined ? (patch.floorAmount as number | null) : existing.floorAmount,
      ceilingAmount: patch.ceilingAmount !== undefined ? (patch.ceilingAmount as number | null) : existing.ceilingAmount,
      eeRate: (patch.eeRate as number | undefined) ?? existing.eeRate,
      eeFixed: (patch.eeFixed as number | undefined) ?? existing.eeFixed,
      erRate: (patch.erRate as number | undefined) ?? existing.erRate,
      erFixed: (patch.erFixed as number | undefined) ?? existing.erFixed,
      flatEeAmount: (patch.flatEeAmount as number | undefined) ?? existing.flatEeAmount,
      flatErAmount: (patch.flatErAmount as number | undefined) ?? existing.flatErAmount,
      effectiveFrom: (patch.newEffectiveFrom as string | undefined) ?? (patch.effectiveFrom as string | undefined) ?? existing.effectiveFrom,
      effectiveTo: patch.effectiveTo !== undefined ? (patch.effectiveTo as string | null) : existing.effectiveTo,
      brackets: mergedBrackets,
    });

    const dbPayload: Record<string, unknown> = {};
    const fieldMap: Record<string, string> = {
      name: 'name',
      description: 'description',
      sector: 'sector',
      contributionMode: 'contribution_mode',
      calculationMethod: 'calculation_method',
      salaryBaseType: 'salary_base_type',
      deductionSchedule: 'deduction_schedule',
      periodType: 'period_type',
      computationOrder: 'computation_order',
      isTaxDeductible: 'is_tax_deductible',
      floorAmount: 'floor_amount',
      ceilingAmount: 'ceiling_amount',
      eeRate: 'ee_rate',
      eeFixed: 'ee_fixed',
      erRate: 'er_rate',
      erFixed: 'er_fixed',
      flatEeAmount: 'flat_ee_amount',
      flatErAmount: 'flat_er_amount',
      roundingPrecision: 'rounding_precision',
      roundingMode: 'rounding_mode',
      effectiveFrom: 'effective_from',
      newEffectiveFrom: 'new_effective_from',
      effectiveTo: 'effective_to',
      isActive: 'is_active',
      sourceReference: 'source_reference',
      sourceUrl: 'source_url',
      sourceEffectiveDate: 'source_effective_date',
      verifiedAt: 'verified_at',
    };

    for (const [camel, snake] of Object.entries(fieldMap)) {
      if (patch[camel] !== undefined) {
        dbPayload[snake] = patch[camel];
      }
    }

    const res = await this.repo.saveRuleWithBrackets({
      organizationId: ctx.organizationId,
      ruleId,
      rulePayload: dbPayload,
      brackets: patch.brackets !== undefined ? (patch.brackets as StatutoryBracketInput[]) : null,
      actorId: ctx.actorId,
      isCsvImport: false,
      clientIp: ctx.clientIp,
      userAgent: ctx.userAgent,
    });

    const rule = await this.getRuleDetail(ctx.organizationId, res.ruleId);
    return { rule, mode: res.mode, previousRuleId: res.previousRuleId };
  }

  async replaceBrackets(
    ctx: AuditActorContext,
    ruleId: string,
    brackets: StatutoryBracketInput[],
    newEffectiveFrom?: string
  ): Promise<{ rule: StatutoryRule; mode: string }> {
    const existing = await this.getRuleDetail(ctx.organizationId, ruleId);
    if (existing.organizationId === null) {
      throw new StatutoryDomainError(
        'SYSTEM_DEFAULT_READONLY',
        'System default rule brackets are read-only; customize the rule first',
        { statusCode: 403, ruleCode: existing.code }
      );
    }

    const issues = validateBracketSet(existing.calculationMethod, existing.contributionMode, brackets);
    if (issues.length > 0) {
      throw new StatutoryDomainError('INVALID_BRACKETS', issues[0].message, {
        statusCode: 400,
        ruleCode: existing.code,
        details: { issues },
      });
    }

    const res = await this.repo.saveRuleWithBrackets({
      organizationId: ctx.organizationId,
      ruleId,
      rulePayload: newEffectiveFrom ? { new_effective_from: newEffectiveFrom } : {},
      brackets,
      actorId: ctx.actorId,
      isCsvImport: false,
      clientIp: ctx.clientIp,
      userAgent: ctx.userAgent,
    });

    const rule = await this.getRuleDetail(ctx.organizationId, res.ruleId);
    return { rule, mode: res.mode };
  }

  async importBracketsCsv(
    ctx: AuditActorContext,
    ruleId: string,
    csvText: string,
    dryRun: boolean,
    newEffectiveFrom?: string
  ) {
    const existing = await this.getRuleDetail(ctx.organizationId, ruleId);
    if (existing.organizationId === null) {
      throw new StatutoryDomainError(
        'SYSTEM_DEFAULT_READONLY',
        'CSV import cannot modify system default rules; customize the rule first',
        { statusCode: 403, ruleCode: existing.code }
      );
    }

    const parsed = parseAndValidateBracketCsv(
      csvText,
      existing.calculationMethod,
      existing.contributionMode
    );

    if (dryRun || parsed.errors.length > 0) {
      return {
        valid: parsed.errors.length === 0,
        previewRows: parsed.rows,
        errors: parsed.errors,
        saved: false,
      };
    }

    const res = await this.repo.saveRuleWithBrackets({
      organizationId: ctx.organizationId,
      ruleId,
      rulePayload: newEffectiveFrom ? { new_effective_from: newEffectiveFrom } : {},
      brackets: parsed.rows,
      actorId: ctx.actorId,
      isCsvImport: true,
      clientIp: ctx.clientIp,
      userAgent: ctx.userAgent,
    });

    const rule = await this.getRuleDetail(ctx.organizationId, res.ruleId);
    return {
      valid: true,
      previewRows: parsed.rows,
      errors: [],
      saved: true,
      mode: res.mode,
      rule,
    };
  }

  async exportBracketsCsv(organizationId: string, ruleId: string): Promise<{ filename: string; csv: string }> {
    const rule = await this.getRuleDetail(organizationId, ruleId);
    const csv = exportBracketsToCsv(rule.brackets);
    return {
      filename: `${rule.countryCode}_${rule.sector}_${rule.code}_v${rule.versionNumber}_brackets.csv`,
      csv,
    };
  }

  getBracketCsvTemplate(): string {
    return generateBracketCsvTemplate();
  }

  async setRuleStatus(
    ctx: AuditActorContext,
    ruleId: string,
    isActive: boolean
  ): Promise<StatutoryRule> {
    const existing = await this.getRuleDetail(ctx.organizationId, ruleId);
    if (existing.organizationId === null) {
      throw new StatutoryDomainError(
        'SYSTEM_DEFAULT_READONLY',
        'System default rule status cannot be modified by an organization administrator',
        { statusCode: 403, ruleCode: existing.code }
      );
    }

    await this.repo.setRuleStatus({
      organizationId: ctx.organizationId,
      ruleId,
      isActive,
      actorId: ctx.actorId,
      clientIp: ctx.clientIp,
      userAgent: ctx.userAgent,
    });

    return this.getRuleDetail(ctx.organizationId, ruleId);
  }

  async getEligibilityMatrix(organizationId: string) {
    const [orgCtx, rules, overrides] = await Promise.all([
      this.repo.getOrganizationContext(organizationId),
      this.repo.listRulesForOrganization(organizationId),
      this.repo.listEligibility(organizationId),
    ]);

    const countryCode = orgCtx?.countryCode ?? 'PH';
    const sector = mapOrganizationSectorToStatutorySector(orgCtx?.orgSector);

    // Distinct applicable rule codes for org's country & sector
    const ruleMap = new Map<string, StatutoryRule>();
    for (const r of rules) {
      if (r.countryCode !== countryCode) continue;
      if (r.sector !== sector && r.sector !== 'ALL') continue;
      if (!ruleMap.has(r.code) || r.organizationId === organizationId) {
        ruleMap.set(r.code, r);
      }
    }

    const applicableRules = Array.from(ruleMap.values()).sort(
      (a, b) => a.computationOrder - b.computationOrder
    );

    const employmentTypes = Array.from(
      new Set<string>([
        ...CANONICAL_EMPLOYMENT_TYPES,
        ...overrides.map((o) => o.employmentType),
      ])
    );

    return {
      organizationId,
      countryCode,
      sector,
      employmentTypes,
      rules: applicableRules.map((r) => ({
        code: r.code,
        name: r.name,
        sector: r.sector,
        contributionMode: r.contributionMode,
      })),
      overrides,
    };
  }

  async upsertEligibility(
    ctx: AuditActorContext,
    input: {
      ruleCode: string;
      employmentType: string;
      applyEeShare: boolean;
      applyErShare: boolean;
      notes?: string | null;
    }
  ) {
    const [orgCtx, rules] = await Promise.all([
      this.repo.getOrganizationContext(ctx.organizationId),
      this.repo.listRulesForOrganization(ctx.organizationId, { code: input.ruleCode }),
    ]);

    const countryCode = orgCtx?.countryCode ?? 'PH';
    const sector = mapOrganizationSectorToStatutorySector(orgCtx?.orgSector);

    const applicable = rules.some(
      (r) =>
        r.code === input.ruleCode &&
        r.countryCode === countryCode &&
        (r.sector === sector || r.sector === 'ALL')
    );

    if (!applicable) {
      throw new StatutoryDomainError(
        'RULE_NOT_APPLICABLE',
        `Rule code ${input.ruleCode} is not applicable to organization country ${countryCode} / sector ${sector}`,
        { statusCode: 400, ruleCode: input.ruleCode }
      );
    }

    await this.repo.upsertEligibility({
      organizationId: ctx.organizationId,
      ruleCode: input.ruleCode,
      employmentType: input.employmentType,
      applyEeShare: input.applyEeShare,
      applyErShare: input.applyErShare,
      notes: input.notes ?? null,
      actorId: ctx.actorId,
      clientIp: ctx.clientIp,
      userAgent: ctx.userAgent,
    });

    return this.getEligibilityMatrix(ctx.organizationId);
  }

  async calculateForEmployee(
    organizationId: string,
    input: Omit<StatutoryCalculationInput, 'organizationId' | 'countryCode' | 'sector' | 'currency'> & {
      countryCode?: string;
      sector?: 'PRIVATE' | 'GOVERNMENT';
      currency?: string;
    }
  ): Promise<StatutoryCalculationResult> {
    const orgCtx = await this.repo.getOrganizationContext(organizationId);
    if (!orgCtx) {
      throw new StatutoryDomainError('ORGANIZATION_NOT_FOUND', 'Organization not found', {
        statusCode: 404,
      });
    }

    const countryCode = (input.countryCode ?? orgCtx.countryCode).toUpperCase();
    const sector = input.sector ?? mapOrganizationSectorToStatutorySector(orgCtx.orgSector);
    const currency = (input.currency ?? orgCtx.currency).toUpperCase();
    const periodKey = input.payrollPeriodKey ?? input.payrollDate.slice(0, 7);

    const [candidateRules, overrides, priorLines] = await Promise.all([
      this.repo.listRulesForOrganization(organizationId, { countryCode }),
      this.repo.listEligibility(organizationId),
      input.cutoffNumber === 2
        ? this.repo.listPriorCutoffLines(organizationId, input.employee.employeeId, periodKey)
        : Promise.resolve([]),
    ]);

    return calculateStatutoryDeductions(
      {
        organizationId,
        payrollDate: input.payrollDate,
        payrollPeriodKey: periodKey,
        cutoffNumber: input.cutoffNumber,
        countryCode,
        sector,
        currency,
        employee: input.employee,
        earnings: input.earnings,
        priorCutoffEarnings: input.priorCutoffEarnings,
        priorCutoffStatutoryLines:
          input.priorCutoffStatutoryLines ?? (priorLines.length > 0 ? priorLines : undefined),
      },
      candidateRules,
      overrides
    );
  }
}

export const statutoryService = new StatutoryService();
