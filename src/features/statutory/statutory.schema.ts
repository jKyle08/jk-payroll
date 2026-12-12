// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY & TAX ENGINE — REQUEST VALIDATION SCHEMAS
// File: src/features/statutory/statutory.schema.ts
// ==============================================================================

import { z } from 'zod';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const upperCodeRegex = /^[A-Z0-9_]{2,64}$/;
const empTypeRegex = /^[A-Z][A-Z0-9_]{1,63}$/;

export const statutorySectorSchema = z.enum(['PRIVATE', 'GOVERNMENT', 'ALL']);
export const contributionModeSchema = z.enum(['EMPLOYEE_ONLY', 'EMPLOYER_ONLY', 'SHARED']);
export const calculationMethodSchema = z.enum([
  'PERCENTAGE_CAPPED',
  'BRACKET_MSC',
  'PROGRESSIVE_TAX',
  'FLAT_AMOUNT',
]);
export const salaryBaseTypeSchema = z.enum([
  'BASIC_PAY',
  'GROSS_COMPENSATION',
  'TAXABLE_INCOME',
]);
export const deductionScheduleSchema = z.enum([
  'SPLIT_EQUAL',
  'FIRST_CUTOFF',
  'SECOND_CUTOFF',
  'ACTUAL_ACCUMULATED',
]);
export const periodTypeSchema = z.enum([
  'MONTHLY',
  'SEMI_MONTHLY',
  'WEEKLY',
  'DAILY',
  'ANNUAL',
  'PER_CUTOFF',
]);
export const roundingModeSchema = z.enum(['HALF_UP', 'HALF_EVEN', 'DOWN', 'UP']);

export const statutoryBracketInputSchema = z.object({
  sortOrder: z.number().int().min(1),
  minAmount: z.number().finite().min(0),
  maxAmount: z.number().finite().min(0).nullable(),
  creditedBase: z.number().finite().min(0).nullable(),
  eeRate: z.number().finite().min(0).max(1).default(0),
  eeFixed: z.number().finite().min(0).default(0),
  erRate: z.number().finite().min(0).max(1).default(0),
  erFixed: z.number().finite().min(0).default(0),
}).strict();

export const listStatutoryRulesQuerySchema = z.object({
  countryCode: z.string().trim().length(2).optional(),
  sector: statutorySectorSchema.optional(),
  code: z.string().trim().max(64).optional(),
  calculationMethod: calculationMethodSchema.optional(),
  status: z.enum(['ALL', 'ACTIVE', 'INACTIVE', 'SCHEDULED', 'HISTORICAL']).optional(),
  effectiveDate: z.string().regex(isoDateRegex).optional(),
  includeInactive: z.enum(['true', 'false']).optional(),
});

export const createStatutoryRuleSchema = z.object({
  code: z.string().trim().toUpperCase().regex(upperCodeRegex, 'Rule code must be 2-64 uppercase letters, digits, or underscores'),
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(1000).nullable().optional(),
  countryCode: z.string().trim().toUpperCase().length(2),
  sector: statutorySectorSchema,
  contributionMode: contributionModeSchema.default('SHARED'),
  calculationMethod: calculationMethodSchema,
  salaryBaseType: salaryBaseTypeSchema,
  deductionSchedule: deductionScheduleSchema.default('SPLIT_EQUAL'),
  periodType: periodTypeSchema.default('MONTHLY'),
  computationOrder: z.number().int().min(0).max(10000),
  isTaxDeductible: z.boolean().default(false),
  floorAmount: z.number().finite().min(0).nullable().optional(),
  ceilingAmount: z.number().finite().min(0).nullable().optional(),
  eeRate: z.number().finite().min(0).max(1).default(0),
  eeFixed: z.number().finite().min(0).default(0),
  erRate: z.number().finite().min(0).max(1).default(0),
  erFixed: z.number().finite().min(0).default(0),
  flatEeAmount: z.number().finite().min(0).default(0),
  flatErAmount: z.number().finite().min(0).default(0),
  roundingPrecision: z.number().int().min(0).max(6).default(2),
  roundingMode: roundingModeSchema.default('HALF_UP'),
  effectiveFrom: z.string().regex(isoDateRegex),
  effectiveTo: z.string().regex(isoDateRegex).nullable().optional(),
  isActive: z.boolean().default(true),
  sourceReference: z.string().trim().max(500).nullable().optional(),
  sourceUrl: z.string().trim().url().nullable().optional().or(z.literal('')),
  sourceEffectiveDate: z.string().regex(isoDateRegex).nullable().optional(),
  verifiedAt: z.string().regex(isoDateRegex).nullable().optional(),
  brackets: z.array(statutoryBracketInputSchema).optional(),
}).strict();

export const updateStatutoryRuleSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  sector: statutorySectorSchema.optional(),
  contributionMode: contributionModeSchema.optional(),
  calculationMethod: calculationMethodSchema.optional(),
  salaryBaseType: salaryBaseTypeSchema.optional(),
  deductionSchedule: deductionScheduleSchema.optional(),
  periodType: periodTypeSchema.optional(),
  computationOrder: z.number().int().min(0).max(10000).optional(),
  isTaxDeductible: z.boolean().optional(),
  floorAmount: z.number().finite().min(0).nullable().optional(),
  ceilingAmount: z.number().finite().min(0).nullable().optional(),
  eeRate: z.number().finite().min(0).max(1).optional(),
  eeFixed: z.number().finite().min(0).optional(),
  erRate: z.number().finite().min(0).max(1).optional(),
  erFixed: z.number().finite().min(0).optional(),
  flatEeAmount: z.number().finite().min(0).optional(),
  flatErAmount: z.number().finite().min(0).optional(),
  roundingPrecision: z.number().int().min(0).max(6).optional(),
  roundingMode: roundingModeSchema.optional(),
  effectiveFrom: z.string().regex(isoDateRegex).optional(),
  newEffectiveFrom: z.string().regex(isoDateRegex).optional(),
  effectiveTo: z.string().regex(isoDateRegex).nullable().optional(),
  isActive: z.boolean().optional(),
  sourceReference: z.string().trim().max(500).nullable().optional(),
  sourceUrl: z.string().trim().url().nullable().optional().or(z.literal('')),
  sourceEffectiveDate: z.string().regex(isoDateRegex).nullable().optional(),
  verifiedAt: z.string().regex(isoDateRegex).nullable().optional(),
  brackets: z.array(statutoryBracketInputSchema).optional(),
}).strict();

export const replaceBracketsSchema = z.object({
  brackets: z.array(statutoryBracketInputSchema),
  newEffectiveFrom: z.string().regex(isoDateRegex).optional(),
}).strict();

export const csvBracketImportSchema = z.object({
  csv: z.string().min(1),
  dryRun: z.boolean().default(false),
  newEffectiveFrom: z.string().regex(isoDateRegex).optional(),
}).strict();

export const setRuleStatusSchema = z.object({
  isActive: z.boolean(),
}).strict();

export const upsertEligibilitySchema = z.object({
  ruleCode: z.string().trim().toUpperCase().regex(upperCodeRegex),
  employmentType: z.string().trim().toUpperCase().regex(empTypeRegex),
  applyEeShare: z.boolean(),
  applyErShare: z.boolean(),
  notes: z.string().trim().max(500).nullable().optional(),
}).strict();

export const calculateStatutorySchema = z.object({
  payrollDate: z.string().regex(isoDateRegex),
  payrollPeriodKey: z.string().trim().max(32).optional(),
  cutoffNumber: z.union([z.literal(1), z.literal(2)]),
  countryCode: z.string().trim().toUpperCase().length(2).optional(),
  sector: z.enum(['PRIVATE', 'GOVERNMENT']).optional(),
  currency: z.string().trim().toUpperCase().length(3).optional(),
  employee: z.object({
    employeeId: z.string().uuid(),
    employmentType: z.string().trim().toUpperCase().regex(empTypeRegex),
  }).strict(),
  earnings: z.object({
    basicPay: z.number().finite().min(0),
    taxableAllowances: z.number().finite().min(0).optional(),
    nonTaxableAllowances: z.number().finite().min(0).optional(),
    overtimePay: z.number().finite().min(0).optional(),
    holidayPay: z.number().finite().min(0).optional(),
    nightDifferential: z.number().finite().min(0).optional(),
    bonusesTaxable: z.number().finite().min(0).optional(),
    bonusesNonTaxable: z.number().finite().min(0).optional(),
    otherTaxableEarnings: z.number().finite().min(0).optional(),
    otherNonTaxableEarnings: z.number().finite().min(0).optional(),
  }).strict(),
  priorCutoffEarnings: z.object({
    basicPay: z.number().finite().min(0),
    taxableAllowances: z.number().finite().min(0).optional(),
    nonTaxableAllowances: z.number().finite().min(0).optional(),
    overtimePay: z.number().finite().min(0).optional(),
    holidayPay: z.number().finite().min(0).optional(),
    nightDifferential: z.number().finite().min(0).optional(),
    bonusesTaxable: z.number().finite().min(0).optional(),
    bonusesNonTaxable: z.number().finite().min(0).optional(),
    otherTaxableEarnings: z.number().finite().min(0).optional(),
    otherNonTaxableEarnings: z.number().finite().min(0).optional(),
  }).strict().optional(),
}).strict();
