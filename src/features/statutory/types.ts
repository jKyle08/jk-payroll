// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY & TAX CALCULATION ENGINE — DOMAIN TYPES
// File: src/features/statutory/types.ts
// ==============================================================================

import type { RoundingMode } from '../../shared/utils/decimal.js';

export type StatutorySector = 'PRIVATE' | 'GOVERNMENT' | 'ALL';
export type ContributionMode = 'EMPLOYEE_ONLY' | 'EMPLOYER_ONLY' | 'SHARED';
export type CalculationMethod =
  | 'PERCENTAGE_CAPPED'
  | 'BRACKET_MSC'
  | 'PROGRESSIVE_TAX'
  | 'FLAT_AMOUNT';
export type SalaryBaseType = 'BASIC_PAY' | 'GROSS_COMPENSATION' | 'TAXABLE_INCOME';
export type DeductionSchedule =
  | 'SPLIT_EQUAL'
  | 'FIRST_CUTOFF'
  | 'SECOND_CUTOFF'
  | 'ACTUAL_ACCUMULATED';
export type PeriodType =
  | 'MONTHLY'
  | 'SEMI_MONTHLY'
  | 'WEEKLY'
  | 'DAILY'
  | 'ANNUAL'
  | 'PER_CUTOFF';

export const CANONICAL_EMPLOYMENT_TYPES = [
  'REGULAR',
  'PROBATIONARY',
  'CONTRACTUAL',
  'PROJECT_BASED',
  'CASUAL',
  'GOV_PLANTILLA',
  'GOV_JO_COS',
  'GOV_CASUAL',
  'GOV_ELECTIVE',
] as const;

export type CanonicalEmploymentType = (typeof CANONICAL_EMPLOYMENT_TYPES)[number] | (string & {});

/**
 * Maps PayPulse organization_sector ('Private' | 'Public' | 'NonProfit')
 * to the statutory calculation sector ('PRIVATE' | 'GOVERNMENT').
 */
export function mapOrganizationSectorToStatutorySector(
  orgSector: string | null | undefined
): 'PRIVATE' | 'GOVERNMENT' {
  const normalized = (orgSector ?? '').trim().toUpperCase();
  if (normalized === 'PUBLIC' || normalized === 'GOVERNMENT') {
    return 'GOVERNMENT';
  }
  return 'PRIVATE';
}

export interface StatutoryBracket {
  id: string;
  ruleId: string;
  sortOrder: number;
  minAmount: number;
  maxAmount: number | null;
  creditedBase: number | null;
  eeRate: number;
  eeFixed: number;
  erRate: number;
  erFixed: number;
}

export interface StatutoryBracketInput {
  sortOrder: number;
  minAmount: number;
  maxAmount: number | null;
  creditedBase: number | null;
  eeRate: number;
  eeFixed: number;
  erRate: number;
  erFixed: number;
}

export interface StatutoryRule {
  id: string;
  organizationId: string | null;
  parentSystemRuleId: string | null;
  previousVersionId: string | null;
  versionNumber: number;
  code: string;
  name: string;
  description: string | null;
  countryCode: string;
  sector: StatutorySector;
  contributionMode: ContributionMode;
  calculationMethod: CalculationMethod;
  salaryBaseType: SalaryBaseType;
  deductionSchedule: DeductionSchedule;
  periodType: PeriodType;
  computationOrder: number;
  isTaxDeductible: boolean;
  floorAmount: number | null;
  ceilingAmount: number | null;
  eeRate: number;
  eeFixed: number;
  erRate: number;
  erFixed: number;
  flatEeAmount: number;
  flatErAmount: number;
  roundingPrecision: number;
  roundingMode: RoundingMode;
  effectiveFrom: string; // YYYY-MM-DD
  effectiveTo: string | null; // YYYY-MM-DD
  isActive: boolean;
  sourceReference: string | null;
  sourceUrl: string | null;
  sourceEffectiveDate: string | null;
  verifiedAt: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  brackets: StatutoryBracket[];
  isUsedInFinalizedPayslips?: boolean;
}

export interface StatutoryEligibility {
  id: string;
  organizationId: string;
  ruleCode: string;
  employmentType: string;
  applyEeShare: boolean;
  applyErShare: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StatutoryEarningsInput {
  basicPay: number;
  taxableAllowances?: number;
  nonTaxableAllowances?: number;
  overtimePay?: number;
  holidayPay?: number;
  nightDifferential?: number;
  bonusesTaxable?: number;
  bonusesNonTaxable?: number;
  otherTaxableEarnings?: number;
  otherNonTaxableEarnings?: number;
}

export interface StatutoryEmployeeContext {
  employeeId: string;
  employmentType: string;
}

export interface PriorCutoffStatutoryLine {
  organizationId: string;
  employeeId: string;
  payrollPeriodKey: string;
  cutoffNumber: 1 | 2;
  ruleId: string;
  ruleCode: string;
  computationBase: number;
  eeAmount: number;
  erAmount: number;
  priorBasicPay?: number;
  priorGrossCompensation?: number;
  priorTaxableIncome?: number;
  isFinalized?: boolean;
}

export interface StatutoryCalculationInput {
  organizationId: string;
  payrollDate: string; // YYYY-MM-DD
  payrollPeriodKey?: string; // e.g. '2026-11'
  cutoffNumber: 1 | 2;
  countryCode: string;
  sector: 'PRIVATE' | 'GOVERNMENT';
  currency: string;
  employee: StatutoryEmployeeContext;
  earnings: StatutoryEarningsInput;
  priorCutoffStatutoryLines?: PriorCutoffStatutoryLine[];
  priorCutoffEarnings?: StatutoryEarningsInput;
}

export interface ProgressiveTaxBracketBreakdown {
  sortOrder: number;
  minAmount: number;
  maxAmount: number | null;
  taxableInBracket: number;
  eeFixed: number;
  eeRate: number;
  taxForBracket: number;
}

export interface AppliedBracketSnapshot {
  calculationMethod: CalculationMethod;
  contributionMode: ContributionMode;
  salaryBaseType: SalaryBaseType;
  deductionSchedule: DeductionSchedule;
  periodType: PeriodType;
  versionNumber: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  eeRate: number;
  eeFixed: number;
  erRate: number;
  erFixed: number;
  floorAmount: number | null;
  ceilingAmount: number | null;
  matchedBracket?: {
    id: string;
    sortOrder: number;
    minAmount: number;
    maxAmount: number | null;
    creditedBase: number | null;
    eeRate: number;
    eeFixed: number;
    erRate: number;
    erFixed: number;
  } | null;
  progressiveBreakdown?: ProgressiveTaxBracketBreakdown[];
  cutoffAdjustment?: {
    schedule: DeductionSchedule;
    cutoffNumber: 1 | 2;
    fullMonthlyEeAmount: number;
    fullMonthlyErAmount: number;
    priorCutoffEeAmount?: number;
    priorCutoffErAmount?: number;
    overDeductionAdjustmentEe?: number;
    overDeductionAdjustmentEr?: number;
  };
}

export interface StatutoryCalculationLine {
  ruleId: string;
  ruleCode: string;
  ruleName: string;
  calculationMethod: CalculationMethod;
  contributionMode: ContributionMode;
  salaryBaseType: SalaryBaseType;
  originalSalaryBase: number;
  adjustedCalculationBase: number;
  appliedBracket: AppliedBracketSnapshot;
  eeRate: number;
  eeFixed: number;
  erRate: number;
  erFixed: number;
  employeeAmount: number;
  employerAmount: number;
  cutoffSchedule: DeductionSchedule;
  effectiveRuleVersion: number;
  isTaxDeductible: boolean;
  eligibilityApplied: {
    applyEeShare: boolean;
    applyErShare: boolean;
    source: 'ORGANIZATION_OVERRIDE' | 'DEFAULT';
  };
  calculationExplanation: string;
}

export interface StatutoryCalculationWarning {
  code: string;
  ruleCode: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface StatutoryCalculationResult {
  organizationId: string;
  payrollDate: string;
  cutoffNumber: 1 | 2;
  currency: string;
  countryCode: string;
  sector: 'PRIVATE' | 'GOVERNMENT';
  employeeDeductions: StatutoryCalculationLine[];
  employerContributions: StatutoryCalculationLine[];
  allLines: StatutoryCalculationLine[];
  totalEmployeeDeductions: number;
  totalEmployerContributions: number;
  basicPay: number;
  grossCompensation: number;
  taxableIncomeBeforeStatutoryDeductions: number;
  taxDeductibleEmployeeContributions: number;
  netTaxableIncome: number;
  calculationWarnings: StatutoryCalculationWarning[];
  calculationMetadata: {
    resolvedRuleCount: number;
    executedRuleCodes: string[];
    computedAt: string;
  };
}

export class StatutoryDomainError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly ruleCode?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    options?: {
      statusCode?: number;
      ruleCode?: string;
      details?: Record<string, unknown>;
    }
  ) {
    super(message);
    this.name = 'StatutoryDomainError';
    this.code = code;
    this.statusCode = options?.statusCode ?? 400;
    this.ruleCode = options?.ruleCode;
    this.details = options?.details;
  }
}
