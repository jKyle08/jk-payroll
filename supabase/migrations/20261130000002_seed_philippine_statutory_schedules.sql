-- ==============================================================================
-- JK-PAYROLL (PAYPULSE) — PHILIPPINE STATUTORY & TAX SYSTEM DEFAULT SCHEDULES
-- Migration: 20261130000002_seed_philippine_statutory_schedules.sql
--
-- Authoritative Sources Verified (2026-11-29):
--   1. SSS (PRIVATE): SSS Circular No. 2024-006 (RA 11199), effective 2025-01-01
--      - 15% total (5% EE + 10% ER), MSC PHP 5,000..35,000 (61 brackets in PHP 500 steps)
--      - Employees' Compensation (EC, ER-only): PHP 10 (< PHP 15,000 MSC), PHP 30 (>= PHP 15,000 MSC)
--      - Source: https://www.sss.gov.ph
--   2. GSIS (GOVERNMENT): Republic Act No. 8291 (GSIS Act of 1997), Sec. 11 RIRR, effective 1997-06-24
--      - 9% EE + 12% ER on actual monthly basic salary (no ceiling)
--      - Source: https://www.gsis.gov.ph
--   3. PhilHealth (ALL): RA 11223 (UHC Act) CY 2024-2025 Premium Schedule, effective 2024-01-01
--      - 5% total (2.5% EE + 2.5% ER), floor PHP 10,000, ceiling PHP 100,000 on Basic Pay
--      - Source: https://www.philhealth.gov.ph
--   4. Pag-IBIG / HDMF (ALL): Pag-IBIG Fund Circular No. 460 (RA 9679), effective 2024-02-01
--      - 2% EE + 2% ER capped at Maximum Fund Salary (MFS) PHP 10,000 (max PHP 200 EE / PHP 200 ER)
--      - Source: https://www.pagibigfund.gov.ph
--   5. BIR Withholding Tax (ALL): RA 10963 (TRAIN Law), RR No. 11-2018 & RMC No. 1-2023 Annex E,
--      effective 2023-01-01 (Monthly Revised Withholding Tax Table: 0%, 15%, 20%, 25%, 30%, 35%)
--      - Source: https://www.bir.gov.ph
--
-- Idempotency Guarantees:
--   - Uses stable deterministic UUIDs and ON CONFLICT DO NOTHING.
--   - Never duplicates rules or brackets on repeated runs.
--   - Never overwrites organization customizations (organization_id IS NOT NULL).
--   - Never modifies historical versions or finalized payslip snapshots.
-- ==============================================================================

BEGIN;

-- Ensure PH country exists (idempotent guard)
INSERT INTO public.countries (code, name, is_active)
VALUES ('PH', 'Philippines', true)
ON CONFLICT (code) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 1. PH PRIVATE — SSS (Circular No. 2024-006, effective 2025-01-01)
-- ------------------------------------------------------------------------------
INSERT INTO public.statutory_rules (
    id, organization_id, parent_system_rule_id, previous_version_id, version_number,
    code, name, description, country_code, sector, contribution_mode,
    calculation_method, salary_base_type, deduction_schedule, period_type,
    computation_order, is_tax_deductible, floor_amount, ceiling_amount,
    ee_rate, ee_fixed, er_rate, er_fixed, flat_ee_amount, flat_er_amount,
    rounding_precision, rounding_mode, effective_from, effective_to, is_active,
    source_reference, source_url, source_effective_date, verified_at
) VALUES (
    'b1000000-0000-0000-0000-000000000001',
    NULL, NULL, NULL, 1,
    'SSS',
    'Social Security System (SSS)',
    'Philippine private-sector social security contribution (15% total: 5% EE + 10% ER on MSC PHP 5,000 to PHP 35,000, plus ER-only EC levy PHP 10/PHP 30).',
    'PH', 'PRIVATE', 'SHARED',
    'BRACKET_MSC', 'GROSS_COMPENSATION', 'SPLIT_EQUAL', 'MONTHLY',
    10, TRUE, NULL, NULL,
    0, 0, 0, 0, 0, 0,
    2, 'HALF_UP', '2025-01-01', NULL, TRUE,
    'SSS Circular No. 2024-006 (RA 11199 — Social Security Act of 2018)',
    'https://www.sss.gov.ph',
    '2025-01-01',
    '2026-11-29'
)
ON CONFLICT (organization_id, country_code, sector, code, effective_from) DO NOTHING;

-- Seed all 61 official SSS 2025 MSC brackets (MSC 5,000 to 35,000 in 500 steps)
INSERT INTO public.statutory_brackets (
    rule_id, sort_order, min_amount, max_amount, credited_base,
    ee_rate, ee_fixed, er_rate, er_fixed
)
SELECT
    r.id AS rule_id,
    (idx + 1) AS sort_order,
    CASE WHEN idx = 0 THEN 0.00 ELSE (4750.00 + idx * 500.00) END AS min_amount,
    CASE WHEN idx = 60 THEN NULL ELSE (5249.99 + idx * 500.00) END AS max_amount,
    (5000.00 + idx * 500.00) AS credited_base,
    0.050000 AS ee_rate,
    0.0000 AS ee_fixed,
    0.100000 AS er_rate,
    CASE WHEN (5000 + idx * 500) < 15000 THEN 10.0000 ELSE 30.0000 END AS er_fixed
FROM public.statutory_rules r
CROSS JOIN generate_series(0, 60) AS idx
WHERE r.id = 'b1000000-0000-0000-0000-000000000001'
  AND r.organization_id IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM public.statutory_brackets existing
      WHERE existing.rule_id = r.id
        AND existing.sort_order = (idx + 1)
  )
ON CONFLICT (rule_id, sort_order) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 2. PH GOVERNMENT — GSIS (RA 8291, Sec. 11 RIRR)
-- ------------------------------------------------------------------------------
INSERT INTO public.statutory_rules (
    id, organization_id, parent_system_rule_id, previous_version_id, version_number,
    code, name, description, country_code, sector, contribution_mode,
    calculation_method, salary_base_type, deduction_schedule, period_type,
    computation_order, is_tax_deductible, floor_amount, ceiling_amount,
    ee_rate, ee_fixed, er_rate, er_fixed, flat_ee_amount, flat_er_amount,
    rounding_precision, rounding_mode, effective_from, effective_to, is_active,
    source_reference, source_url, source_effective_date, verified_at
) VALUES (
    'b1000000-0000-0000-0000-000000000002',
    NULL, NULL, NULL, 1,
    'GSIS',
    'Government Service Insurance System (GSIS)',
    'Philippine government-sector mandatory life and retirement premium (9% EE personal share + 12% ER agency share on actual monthly basic salary; no salary ceiling).',
    'PH', 'GOVERNMENT', 'SHARED',
    'PERCENTAGE_CAPPED', 'BASIC_PAY', 'SPLIT_EQUAL', 'MONTHLY',
    10, TRUE, NULL, NULL,
    0.090000, 0, 0.120000, 0, 0, 0,
    2, 'HALF_UP', '1997-06-24', NULL, TRUE,
    'Republic Act No. 8291 (The GSIS Act of 1997), Section 11 RIRR',
    'https://www.gsis.gov.ph',
    '1997-06-24',
    '2026-11-29'
)
ON CONFLICT (organization_id, country_code, sector, code, effective_from) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 3. PH ALL — PhilHealth (RA 11223 CY 2024-2025 Schedule, effective 2024-01-01)
-- ------------------------------------------------------------------------------
INSERT INTO public.statutory_rules (
    id, organization_id, parent_system_rule_id, previous_version_id, version_number,
    code, name, description, country_code, sector, contribution_mode,
    calculation_method, salary_base_type, deduction_schedule, period_type,
    computation_order, is_tax_deductible, floor_amount, ceiling_amount,
    ee_rate, ee_fixed, er_rate, er_fixed, flat_ee_amount, flat_er_amount,
    rounding_precision, rounding_mode, effective_from, effective_to, is_active,
    source_reference, source_url, source_effective_date, verified_at
) VALUES (
    'b1000000-0000-0000-0000-000000000003',
    NULL, NULL, NULL, 1,
    'PHILHEALTH',
    'PhilHealth Premium Contribution',
    'Philippine National Health Insurance Program (5% total: 2.5% EE + 2.5% ER on Monthly Basic Salary with PHP 10,000 floor and PHP 100,000 ceiling).',
    'PH', 'ALL', 'SHARED',
    'PERCENTAGE_CAPPED', 'BASIC_PAY', 'SPLIT_EQUAL', 'MONTHLY',
    20, TRUE, 10000.0000, 100000.0000,
    0.025000, 0, 0.025000, 0, 0, 0,
    2, 'HALF_UP', '2024-01-01', NULL, TRUE,
    'Republic Act No. 11223 (Universal Health Care Act) — PhilHealth CY 2024-2025 Contribution Schedule',
    'https://www.philhealth.gov.ph',
    '2024-01-01',
    '2026-11-29'
)
ON CONFLICT (organization_id, country_code, sector, code, effective_from) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 4. PH ALL — Pag-IBIG / HDMF (Circular No. 460, effective 2024-02-01)
-- ------------------------------------------------------------------------------
INSERT INTO public.statutory_rules (
    id, organization_id, parent_system_rule_id, previous_version_id, version_number,
    code, name, description, country_code, sector, contribution_mode,
    calculation_method, salary_base_type, deduction_schedule, period_type,
    computation_order, is_tax_deductible, floor_amount, ceiling_amount,
    ee_rate, ee_fixed, er_rate, er_fixed, flat_ee_amount, flat_er_amount,
    rounding_precision, rounding_mode, effective_from, effective_to, is_active,
    source_reference, source_url, source_effective_date, verified_at
) VALUES (
    'b1000000-0000-0000-0000-000000000004',
    NULL, NULL, NULL, 1,
    'PAGIBIG',
    'Pag-IBIG Fund (HDMF) Contribution',
    'Home Development Mutual Fund mandatory monthly savings (2% EE + 2% ER capped at Maximum Fund Salary of PHP 10,000 = PHP 200 max per share). Note: Circular No. 460 applies 1% EE for monthly compensation <= PHP 1,500.',
    'PH', 'ALL', 'SHARED',
    'PERCENTAGE_CAPPED', 'BASIC_PAY', 'SPLIT_EQUAL', 'MONTHLY',
    30, TRUE, 0.0000, 10000.0000,
    0.020000, 0, 0.020000, 0, 0, 0,
    2, 'HALF_UP', '2024-02-01', NULL, TRUE,
    'Pag-IBIG Fund Circular No. 460 (RA 9679 — Home Development Mutual Fund Law of 2009)',
    'https://www.pagibigfund.gov.ph',
    '2024-02-01',
    '2026-11-29'
)
ON CONFLICT (organization_id, country_code, sector, code, effective_from) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 5. PH ALL — BIR Revised Withholding Tax (TRAIN Law / RMC No. 1-2023, 2023-01-01)
-- ------------------------------------------------------------------------------
INSERT INTO public.statutory_rules (
    id, organization_id, parent_system_rule_id, previous_version_id, version_number,
    code, name, description, country_code, sector, contribution_mode,
    calculation_method, salary_base_type, deduction_schedule, period_type,
    computation_order, is_tax_deductible, floor_amount, ceiling_amount,
    ee_rate, ee_fixed, er_rate, er_fixed, flat_ee_amount, flat_er_amount,
    rounding_precision, rounding_mode, effective_from, effective_to, is_active,
    source_reference, source_url, source_effective_date, verified_at
) VALUES (
    'b1000000-0000-0000-0000-000000000005',
    NULL, NULL, NULL, 1,
    'BIR_WTAX',
    'BIR Withholding Tax on Compensation',
    'Philippine Bureau of Internal Revenue progressive monthly withholding tax table effective January 1, 2023 onwards under RA 10963 (TRAIN Law), Annex E.',
    'PH', 'ALL', 'EMPLOYEE_ONLY',
    'PROGRESSIVE_TAX', 'TAXABLE_INCOME', 'SPLIT_EQUAL', 'MONTHLY',
    90, FALSE, NULL, NULL,
    0, 0, 0, 0, 0, 0,
    2, 'HALF_UP', '2023-01-01', NULL, TRUE,
    'RA 10963 (TRAIN Law) / BIR RR No. 11-2018 & RMC No. 1-2023 (Annex E Monthly Table)',
    'https://www.bir.gov.ph',
    '2023-01-01',
    '2026-11-29'
)
ON CONFLICT (organization_id, country_code, sector, code, effective_from) DO NOTHING;

-- 6 marginal progressive monthly brackets (half-open [min_amount, max_amount))
INSERT INTO public.statutory_brackets (
    rule_id, sort_order, min_amount, max_amount, credited_base,
    ee_rate, ee_fixed, er_rate, er_fixed
)
SELECT r.id, v.sort_order, v.min_amount, v.max_amount, NULL, v.ee_rate, 0, 0, 0
FROM public.statutory_rules r
CROSS JOIN (
    VALUES
        (1,      0.0000,  20833.0000, 0.000000),
        (2,  20833.0000,  33333.0000, 0.150000),
        (3,  33333.0000,  66667.0000, 0.200000),
        (4,  66667.0000, 166667.0000, 0.250000),
        (5, 166667.0000, 666667.0000, 0.300000),
        (6, 666667.0000,        NULL, 0.350000)
) AS v(sort_order, min_amount, max_amount, ee_rate)
WHERE r.id = 'b1000000-0000-0000-0000-000000000005'
  AND r.organization_id IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM public.statutory_brackets existing
      WHERE existing.rule_id = r.id
        AND existing.sort_order = v.sort_order
  )
ON CONFLICT (rule_id, sort_order) DO NOTHING;

COMMIT;
