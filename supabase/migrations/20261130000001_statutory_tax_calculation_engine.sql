-- ==============================================================================
-- JK-PAYROLL (PAYPULSE) — MULTI-TENANT STATUTORY & TAX CALCULATION ENGINE
-- Migration: 20261130000001_statutory_tax_calculation_engine.sql
--
-- Scope:
--   1. public.statutory_rules (system defaults + org-owned versioned rules)
--   2. public.statutory_brackets (ordered, non-overlapping brackets per rule)
--   3. public.statutory_employee_eligibility (org-level employment type overrides)
--   4. public.payslip_statutory_lines (immutable finalized calculation snapshots)
--   5. Integrity triggers (effective-date overlap, bracket validation, tenant
--      immutability, finalized payslip snapshot immutability)
--   6. Row-Level Security (ENABLE + FORCE RLS) on all 4 tables
--   7. Canonical audit_event_catalog registration (reusing WP3 audit system)
--   8. Transaction-safe SECURITY DEFINER RPCs for copy-on-write customization,
--      versioned rule/bracket updates, eligibility upsert, and snapshot
--      finalization (strictly service_role executable, atomic WP3 audit)
--
-- Architectural Dependencies Documented:
--   - Canonical public.payslips table does not yet exist; payslip_statutory_lines
--     stores payslip_id UUID NOT NULL without a speculative FK until payslips is
--     introduced in a future payroll phase. Optional payroll_run_id FK references
--     public.payroll_runs(id) ON DELETE RESTRICT.
--   - Canonical employment_types table does not yet exist; employment_type uses
--     validated uppercase-snake VARCHAR(64) identifiers.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. REGISTER STATUTORY AUDIT EVENT CODES IN CANONICAL AUDIT CATALOG
-- ------------------------------------------------------------------------------
INSERT INTO public.audit_event_catalog (event_code, category, default_action, description) VALUES
    ('STATUTORY_RULE_CUSTOMIZED',     'ORGANIZATION', 'CREATE', 'System statutory rule cloned into organization customization via copy-on-write'),
    ('STATUTORY_RULE_CREATED',        'ORGANIZATION', 'CREATE', 'Organization-owned statutory rule created'),
    ('STATUTORY_RULE_UPDATED',        'ORGANIZATION', 'UPDATE', 'Unfinalized organization statutory rule updated in place'),
    ('STATUTORY_RULE_VERSIONED',      'ORGANIZATION', 'CREATE', 'New effective-dated version created for finalized statutory rule'),
    ('STATUTORY_RULE_STATUS_CHANGED', 'ORGANIZATION', 'UPDATE', 'Organization statutory rule activation status toggled'),
    ('STATUTORY_BRACKETS_UPDATED',    'ORGANIZATION', 'UPDATE', 'Statutory rule brackets replaced atomically'),
    ('STATUTORY_BRACKETS_IMPORTED',   'ORGANIZATION', 'UPDATE', 'Statutory rule brackets imported atomically via CSV'),
    ('STATUTORY_ELIGIBILITY_UPDATED', 'ORGANIZATION', 'UPDATE', 'Organization employment-type statutory eligibility updated'),
    ('STATUTORY_LINES_FINALIZED',     'ORGANIZATION', 'CREATE', 'Payslip statutory calculation lines persisted and finalized immutably')
ON CONFLICT (event_code) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 2. PUBLIC.STATUTORY_RULES
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.statutory_rules (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    parent_system_rule_id UUID NULL REFERENCES public.statutory_rules(id) ON DELETE RESTRICT,
    previous_version_id   UUID NULL REFERENCES public.statutory_rules(id) ON DELETE RESTRICT,
    version_number        INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
    code                  VARCHAR(64) NOT NULL CHECK (code ~ '^[A-Z0-9_]{2,64}$'),
    name                  VARCHAR(150) NOT NULL CHECK (length(trim(name)) > 0),
    description           TEXT NULL,
    country_code          VARCHAR(2) NOT NULL REFERENCES public.countries(code) ON DELETE RESTRICT,
    sector                VARCHAR(16) NOT NULL CHECK (sector IN ('PRIVATE', 'GOVERNMENT', 'ALL')),
    contribution_mode     VARCHAR(16) NOT NULL DEFAULT 'SHARED'
                          CHECK (contribution_mode IN ('EMPLOYEE_ONLY', 'EMPLOYER_ONLY', 'SHARED')),
    calculation_method    VARCHAR(32) NOT NULL
                          CHECK (calculation_method IN ('PERCENTAGE_CAPPED', 'BRACKET_MSC', 'PROGRESSIVE_TAX', 'FLAT_AMOUNT')),
    salary_base_type      VARCHAR(32) NOT NULL
                          CHECK (salary_base_type IN ('BASIC_PAY', 'GROSS_COMPENSATION', 'TAXABLE_INCOME')),
    deduction_schedule    VARCHAR(32) NOT NULL DEFAULT 'SPLIT_EQUAL'
                          CHECK (deduction_schedule IN ('SPLIT_EQUAL', 'FIRST_CUTOFF', 'SECOND_CUTOFF', 'ACTUAL_ACCUMULATED')),
    period_type           VARCHAR(24) NOT NULL DEFAULT 'MONTHLY'
                          CHECK (period_type IN ('MONTHLY', 'SEMI_MONTHLY', 'WEEKLY', 'DAILY', 'ANNUAL', 'PER_CUTOFF')),
    computation_order     INTEGER NOT NULL CHECK (computation_order >= 0 AND computation_order <= 10000),
    is_tax_deductible     BOOLEAN NOT NULL DEFAULT FALSE,
    floor_amount          NUMERIC(18, 4) NULL CHECK (floor_amount IS NULL OR floor_amount >= 0),
    ceiling_amount        NUMERIC(18, 4) NULL CHECK (ceiling_amount IS NULL OR ceiling_amount >= 0),
    ee_rate               NUMERIC(10, 6) NOT NULL DEFAULT 0 CHECK (ee_rate >= 0 AND ee_rate <= 1),
    ee_fixed              NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (ee_fixed >= 0),
    er_rate               NUMERIC(10, 6) NOT NULL DEFAULT 0 CHECK (er_rate >= 0 AND er_rate <= 1),
    er_fixed              NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (er_fixed >= 0),
    flat_ee_amount        NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (flat_ee_amount >= 0),
    flat_er_amount        NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (flat_er_amount >= 0),
    rounding_precision    SMALLINT NOT NULL DEFAULT 2 CHECK (rounding_precision BETWEEN 0 AND 6),
    rounding_mode         VARCHAR(16) NOT NULL DEFAULT 'HALF_UP'
                          CHECK (rounding_mode IN ('HALF_UP', 'HALF_EVEN', 'DOWN', 'UP')),
    effective_from        DATE NOT NULL,
    effective_to          DATE NULL,
    is_active             BOOLEAN NOT NULL DEFAULT TRUE,
    source_reference      TEXT NULL,
    source_url            TEXT NULL,
    source_effective_date DATE NULL,
    verified_at           DATE NULL,
    created_by            UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    updated_by            UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT chk_statutory_rules_effective_range
        CHECK (effective_to IS NULL OR effective_to >= effective_from),
    CONSTRAINT chk_statutory_rules_floor_ceiling
        CHECK (floor_amount IS NULL OR ceiling_amount IS NULL OR ceiling_amount >= floor_amount),
    CONSTRAINT chk_statutory_rules_parent_org_only
        CHECK (parent_system_rule_id IS NULL OR organization_id IS NOT NULL),
    CONSTRAINT chk_statutory_rules_contrib_mode_consistency
        CHECK (
            (contribution_mode = 'EMPLOYEE_ONLY' AND er_rate = 0 AND er_fixed = 0 AND flat_er_amount = 0)
            OR (contribution_mode = 'EMPLOYER_ONLY' AND ee_rate = 0 AND ee_fixed = 0 AND flat_ee_amount = 0)
            OR (contribution_mode = 'SHARED')
        ),
    CONSTRAINT chk_statutory_rules_tax_deductible_sanity
        CHECK (
            (is_tax_deductible = FALSE)
            OR (salary_base_type <> 'TAXABLE_INCOME' AND contribution_mode <> 'EMPLOYER_ONLY')
        )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_statutory_rules_identity
    ON public.statutory_rules (organization_id, country_code, sector, code, effective_from)
    NULLS NOT DISTINCT;

CREATE INDEX IF NOT EXISTS idx_statutory_rules_lookup
    ON public.statutory_rules (organization_id, country_code, sector, code, is_active, effective_from, effective_to);

CREATE INDEX IF NOT EXISTS idx_statutory_rules_parent
    ON public.statutory_rules (parent_system_rule_id)
    WHERE parent_system_rule_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 3. PUBLIC.STATUTORY_BRACKETS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.statutory_brackets (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_id       UUID NOT NULL REFERENCES public.statutory_rules(id) ON DELETE CASCADE,
    sort_order    INTEGER NOT NULL CHECK (sort_order >= 1),
    min_amount    NUMERIC(18, 4) NOT NULL CHECK (min_amount >= 0),
    max_amount    NUMERIC(18, 4) NULL CHECK (max_amount IS NULL OR max_amount >= min_amount),
    credited_base NUMERIC(18, 4) NULL CHECK (credited_base IS NULL OR credited_base >= 0),
    ee_rate       NUMERIC(10, 6) NOT NULL DEFAULT 0 CHECK (ee_rate >= 0 AND ee_rate <= 1),
    ee_fixed      NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (ee_fixed >= 0),
    er_rate       NUMERIC(10, 6) NOT NULL DEFAULT 0 CHECK (er_rate >= 0 AND er_rate <= 1),
    er_fixed      NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (er_fixed >= 0),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT uq_statutory_brackets_rule_sort UNIQUE (rule_id, sort_order)
);

CREATE INDEX IF NOT EXISTS idx_statutory_brackets_rule
    ON public.statutory_brackets (rule_id, sort_order);

-- ------------------------------------------------------------------------------
-- 4. PUBLIC.STATUTORY_EMPLOYEE_ELIGIBILITY
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.statutory_employee_eligibility (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    rule_code       VARCHAR(64) NOT NULL CHECK (rule_code ~ '^[A-Z0-9_]{2,64}$'),
    employment_type VARCHAR(64) NOT NULL CHECK (employment_type ~ '^[A-Z][A-Z0-9_]{1,63}$'),
    apply_ee_share  BOOLEAN NOT NULL DEFAULT TRUE,
    apply_er_share  BOOLEAN NOT NULL DEFAULT TRUE,
    notes           TEXT NULL,
    created_by      UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    updated_by      UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT uq_statutory_eligibility_org_rule_emp
        UNIQUE (organization_id, rule_code, employment_type)
);

CREATE INDEX IF NOT EXISTS idx_statutory_eligibility_org
    ON public.statutory_employee_eligibility (organization_id, rule_code);

-- ------------------------------------------------------------------------------
-- 5. PUBLIC.PAYSLIP_STATUTORY_LINES
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payslip_statutory_lines (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    payslip_id               UUID NOT NULL,
    payroll_run_id           UUID NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
    employee_id              UUID NULL,
    payroll_period_key       VARCHAR(32) NULL,
    cutoff_number            SMALLINT NULL CHECK (cutoff_number IS NULL OR cutoff_number IN (1, 2)),
    rule_id                  UUID NOT NULL REFERENCES public.statutory_rules(id) ON DELETE RESTRICT,
    rule_code                VARCHAR(64) NOT NULL CHECK (rule_code ~ '^[A-Z0-9_]{2,64}$'),
    rule_name                VARCHAR(150) NOT NULL,
    computation_base         NUMERIC(18, 4) NOT NULL CHECK (computation_base >= 0),
    ee_amount                NUMERIC(18, 4) NOT NULL CHECK (ee_amount >= 0),
    er_amount                NUMERIC(18, 4) NOT NULL CHECK (er_amount >= 0),
    applied_bracket_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_finalized             BOOLEAN NOT NULL DEFAULT FALSE,
    finalized_at             TIMESTAMPTZ NULL,
    created_by               UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT uq_payslip_statutory_line_unique
        UNIQUE (organization_id, payslip_id, rule_id)
);

CREATE INDEX IF NOT EXISTS idx_payslip_statutory_lines_org_payslip
    ON public.payslip_statutory_lines (organization_id, payslip_id);

CREATE INDEX IF NOT EXISTS idx_payslip_statutory_lines_rule_finalized
    ON public.payslip_statutory_lines (rule_id, is_finalized)
    WHERE is_finalized = TRUE;

CREATE INDEX IF NOT EXISTS idx_payslip_statutory_lines_prior_cutoff
    ON public.payslip_statutory_lines (organization_id, employee_id, payroll_period_key, cutoff_number)
    WHERE employee_id IS NOT NULL AND payroll_period_key IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 6. INTEGRITY & IMMUTABILITY TRIGGERS
-- ------------------------------------------------------------------------------

-- 6.1 statutory_rules validation & finalized-version protection
CREATE OR REPLACE FUNCTION public.fn_validate_statutory_rule()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_has_finalized BOOLEAN := FALSE;
    v_parent_org_id UUID;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        -- Prevent tenant reassignment
        IF OLD.organization_id IS DISTINCT FROM NEW.organization_id THEN
            RAISE EXCEPTION 'statutory_rules.organization_id is immutable'
                USING ERRCODE = '42501';
        END IF;

        -- Prevent overwriting a rule referenced by finalized payslips
        -- Exception: closing effective_to (setting/shortening end date) when creating a new version
        SELECT EXISTS (
            SELECT 1 FROM public.payslip_statutory_lines psl
            WHERE psl.rule_id = OLD.id
              AND psl.is_finalized = TRUE
        ) INTO v_has_finalized;

        IF v_has_finalized THEN
            IF OLD.code IS DISTINCT FROM NEW.code
               OR OLD.name IS DISTINCT FROM NEW.name
               OR OLD.country_code IS DISTINCT FROM NEW.country_code
               OR OLD.sector IS DISTINCT FROM NEW.sector
               OR OLD.contribution_mode IS DISTINCT FROM NEW.contribution_mode
               OR OLD.calculation_method IS DISTINCT FROM NEW.calculation_method
               OR OLD.salary_base_type IS DISTINCT FROM NEW.salary_base_type
               OR OLD.deduction_schedule IS DISTINCT FROM NEW.deduction_schedule
               OR OLD.period_type IS DISTINCT FROM NEW.period_type
               OR OLD.computation_order IS DISTINCT FROM NEW.computation_order
               OR OLD.is_tax_deductible IS DISTINCT FROM NEW.is_tax_deductible
               OR OLD.floor_amount IS DISTINCT FROM NEW.floor_amount
               OR OLD.ceiling_amount IS DISTINCT FROM NEW.ceiling_amount
               OR OLD.ee_rate IS DISTINCT FROM NEW.ee_rate
               OR OLD.ee_fixed IS DISTINCT FROM NEW.ee_fixed
               OR OLD.er_rate IS DISTINCT FROM NEW.er_rate
               OR OLD.er_fixed IS DISTINCT FROM NEW.er_fixed
               OR OLD.flat_ee_amount IS DISTINCT FROM NEW.flat_ee_amount
               OR OLD.flat_er_amount IS DISTINCT FROM NEW.flat_er_amount
               OR OLD.rounding_precision IS DISTINCT FROM NEW.rounding_precision
               OR OLD.rounding_mode IS DISTINCT FROM NEW.rounding_mode
               OR OLD.effective_from IS DISTINCT FROM NEW.effective_from
            THEN
                RAISE EXCEPTION 'Cannot mutate statutory rule % because it is referenced by finalized payslip statutory lines; create a new effective-dated version instead', OLD.id
                    USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    -- Validate parent_system_rule_id points to a system default rule
    IF NEW.parent_system_rule_id IS NOT NULL THEN
        SELECT organization_id INTO v_parent_org_id
        FROM public.statutory_rules
        WHERE id = NEW.parent_system_rule_id;

        IF NOT FOUND OR v_parent_org_id IS NOT NULL THEN
            RAISE EXCEPTION 'parent_system_rule_id must reference a system default rule (organization_id IS NULL)'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    -- Prevent overlapping active effective periods for same (org, country, sector, code)
    IF NEW.is_active = TRUE THEN
        IF EXISTS (
            SELECT 1
            FROM public.statutory_rules r
            WHERE r.id <> NEW.id
              AND r.organization_id IS NOT DISTINCT FROM NEW.organization_id
              AND r.country_code = NEW.country_code
              AND r.sector = NEW.sector
              AND r.code = NEW.code
              AND r.is_active = TRUE
              AND r.effective_from <= COALESCE(NEW.effective_to, '9999-12-31'::DATE)
              AND COALESCE(r.effective_to, '9999-12-31'::DATE) >= NEW.effective_from
        ) THEN
            RAISE EXCEPTION 'Overlapping active effective period detected for statutory rule % (% / %)',
                NEW.code, NEW.country_code, NEW.sector
                USING ERRCODE = '23P01';
        END IF;
    END IF;

    NEW.updated_at := pg_catalog.clock_timestamp();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_statutory_rule ON public.statutory_rules;
CREATE TRIGGER trg_validate_statutory_rule
    BEFORE INSERT OR UPDATE ON public.statutory_rules
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_validate_statutory_rule();

-- 6.2 statutory_brackets validation (method compatibility, contribution mode, finalized lock, overlap)
CREATE OR REPLACE FUNCTION public.fn_validate_statutory_bracket()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_rule RECORD;
    v_has_finalized BOOLEAN := FALSE;
    v_target_rule_id UUID;
BEGIN
    v_target_rule_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.rule_id ELSE NEW.rule_id END;

    SELECT id, calculation_method, contribution_mode
    INTO v_rule
    FROM public.statutory_rules
    WHERE id = v_target_rule_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Parent statutory rule % does not exist', v_target_rule_id
            USING ERRCODE = '23503';
    END IF;

    -- Block mutation/deletion if parent rule is used by finalized payslips
    SELECT EXISTS (
        SELECT 1 FROM public.payslip_statutory_lines psl
        WHERE psl.rule_id = v_target_rule_id
          AND psl.is_finalized = TRUE
    ) INTO v_has_finalized;

    IF v_has_finalized THEN
        RAISE EXCEPTION 'Cannot modify brackets of statutory rule % because it is referenced by finalized payslip statutory lines', v_target_rule_id
            USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    -- Only BRACKET_MSC and PROGRESSIVE_TAX may have brackets
    IF v_rule.calculation_method NOT IN ('BRACKET_MSC', 'PROGRESSIVE_TAX') THEN
        RAISE EXCEPTION 'Brackets are not permitted for calculation_method %', v_rule.calculation_method
            USING ERRCODE = '23514';
    END IF;

    -- BRACKET_MSC requires positive credited_base
    IF v_rule.calculation_method = 'BRACKET_MSC' AND (NEW.credited_base IS NULL OR NEW.credited_base <= 0) THEN
        RAISE EXCEPTION 'BRACKET_MSC brackets require a positive credited_base'
            USING ERRCODE = '23514';
    END IF;

    -- Contribution mode enforcement
    IF v_rule.contribution_mode = 'EMPLOYEE_ONLY' AND (NEW.er_rate <> 0 OR NEW.er_fixed <> 0) THEN
        RAISE EXCEPTION 'EMPLOYEE_ONLY rule brackets must have er_rate = 0 and er_fixed = 0'
            USING ERRCODE = '23514';
    END IF;

    IF v_rule.contribution_mode = 'EMPLOYER_ONLY' AND (NEW.ee_rate <> 0 OR NEW.ee_fixed <> 0) THEN
        RAISE EXCEPTION 'EMPLOYER_ONLY rule brackets must have ee_rate = 0 and ee_fixed = 0'
            USING ERRCODE = '23514';
    END IF;

    -- Non-overlapping bracket validation:
    --   BRACKET_MSC: closed intervals [min_amount, max_amount] (or [min_amount, +inf))
    --   PROGRESSIVE_TAX: half-open intervals [min_amount, max_amount) (or [min_amount, +inf))
    IF v_rule.calculation_method = 'BRACKET_MSC' THEN
        IF EXISTS (
            SELECT 1
            FROM public.statutory_brackets b
            WHERE b.rule_id = NEW.rule_id
              AND b.id <> NEW.id
              AND (
                  (b.max_amount IS NULL AND NEW.max_amount IS NULL)
                  OR (b.max_amount IS NULL AND (NEW.max_amount IS NULL OR NEW.max_amount >= b.min_amount))
                  OR (NEW.max_amount IS NULL AND b.max_amount >= NEW.min_amount)
                  OR (b.max_amount IS NOT NULL AND NEW.max_amount IS NOT NULL
                      AND NEW.min_amount <= b.max_amount AND NEW.max_amount >= b.min_amount)
              )
        ) THEN
            RAISE EXCEPTION 'Overlapping BRACKET_MSC range [%, %] for rule %', NEW.min_amount, NEW.max_amount, NEW.rule_id
                USING ERRCODE = '23P01';
        END IF;
    ELSIF v_rule.calculation_method = 'PROGRESSIVE_TAX' THEN
        IF NEW.max_amount IS NOT NULL AND NEW.max_amount <= NEW.min_amount THEN
            RAISE EXCEPTION 'PROGRESSIVE_TAX bracket max_amount (%) must be strictly greater than min_amount (%)', NEW.max_amount, NEW.min_amount
                USING ERRCODE = '23514';
        END IF;
        IF EXISTS (
            SELECT 1
            FROM public.statutory_brackets b
            WHERE b.rule_id = NEW.rule_id
              AND b.id <> NEW.id
              AND (
                  (b.max_amount IS NULL AND NEW.max_amount IS NULL)
                  OR (b.max_amount IS NULL AND NEW.max_amount > b.min_amount)
                  OR (NEW.max_amount IS NULL AND b.max_amount > NEW.min_amount)
                  OR (b.max_amount IS NOT NULL AND NEW.max_amount IS NOT NULL
                      AND NEW.min_amount < b.max_amount AND NEW.max_amount > b.min_amount)
              )
        ) THEN
            RAISE EXCEPTION 'Overlapping PROGRESSIVE_TAX range [%, %) for rule %', NEW.min_amount, NEW.max_amount, NEW.rule_id
                USING ERRCODE = '23P01';
        END IF;
    END IF;

    NEW.updated_at := pg_catalog.clock_timestamp();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_statutory_bracket ON public.statutory_brackets;
CREATE TRIGGER trg_validate_statutory_bracket
    BEFORE INSERT OR UPDATE OR DELETE ON public.statutory_brackets
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_validate_statutory_bracket();

-- 6.3 statutory_employee_eligibility tenant immutability
CREATE OR REPLACE FUNCTION public.fn_validate_statutory_eligibility()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.organization_id IS DISTINCT FROM NEW.organization_id THEN
        RAISE EXCEPTION 'statutory_employee_eligibility.organization_id is immutable'
            USING ERRCODE = '42501';
    END IF;
    NEW.updated_at := pg_catalog.clock_timestamp();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_statutory_eligibility ON public.statutory_employee_eligibility;
CREATE TRIGGER trg_validate_statutory_eligibility
    BEFORE INSERT OR UPDATE ON public.statutory_employee_eligibility
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_validate_statutory_eligibility();

-- 6.4 payslip_statutory_lines tenant integrity & finalized immutability
CREATE OR REPLACE FUNCTION public.fn_validate_payslip_statutory_line_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_rule_org_id UUID;
    v_run_org_id  UUID;
BEGIN
    SELECT organization_id INTO v_rule_org_id
    FROM public.statutory_rules
    WHERE id = NEW.rule_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced statutory rule % does not exist', NEW.rule_id
            USING ERRCODE = '23503';
    END IF;

    IF v_rule_org_id IS NOT NULL AND v_rule_org_id <> NEW.organization_id THEN
        RAISE EXCEPTION 'Cross-tenant statutory rule % cannot be attached to organization % payslip line',
            NEW.rule_id, NEW.organization_id
            USING ERRCODE = '42501';
    END IF;

    IF NEW.payroll_run_id IS NOT NULL THEN
        SELECT organization_id INTO v_run_org_id
        FROM public.payroll_runs
        WHERE id = NEW.payroll_run_id;

        IF NOT FOUND OR v_run_org_id <> NEW.organization_id THEN
            RAISE EXCEPTION 'Cross-tenant or missing payroll_run % for organization %',
                NEW.payroll_run_id, NEW.organization_id
                USING ERRCODE = '42501';
        END IF;
    END IF;

    IF NEW.is_finalized = TRUE AND NEW.finalized_at IS NULL THEN
        NEW.finalized_at := pg_catalog.clock_timestamp();
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_payslip_statutory_line_tenant ON public.payslip_statutory_lines;
CREATE TRIGGER trg_validate_payslip_statutory_line_tenant
    BEFORE INSERT ON public.payslip_statutory_lines
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_validate_payslip_statutory_line_tenant();

CREATE OR REPLACE FUNCTION public.fn_protect_finalized_payslip_statutory_lines()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF OLD.is_finalized = TRUE THEN
        RAISE EXCEPTION 'Finalized payslip statutory line % is immutable and cannot be modified or deleted', OLD.id
            USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.organization_id IS DISTINCT FROM NEW.organization_id
           OR OLD.payslip_id IS DISTINCT FROM NEW.payslip_id
           OR OLD.rule_id IS DISTINCT FROM NEW.rule_id
        THEN
            RAISE EXCEPTION 'Identity fields on payslip_statutory_lines are immutable'
                USING ERRCODE = '42501';
        END IF;

        IF NEW.is_finalized = TRUE AND NEW.finalized_at IS NULL THEN
            NEW.finalized_at := pg_catalog.clock_timestamp();
        END IF;
        RETURN NEW;
    END IF;

    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_finalized_payslip_statutory_lines ON public.payslip_statutory_lines;
CREATE TRIGGER trg_protect_finalized_payslip_statutory_lines
    BEFORE UPDATE OR DELETE ON public.payslip_statutory_lines
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_protect_finalized_payslip_statutory_lines();

-- ------------------------------------------------------------------------------
-- 7. ROW-LEVEL SECURITY (ENABLE + FORCE RLS) & LEAST-PRIVILEGE GRANTS
-- ------------------------------------------------------------------------------
ALTER TABLE public.statutory_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.statutory_rules FORCE ROW LEVEL SECURITY;

ALTER TABLE public.statutory_brackets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.statutory_brackets FORCE ROW LEVEL SECURITY;

ALTER TABLE public.statutory_employee_eligibility ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.statutory_employee_eligibility FORCE ROW LEVEL SECURITY;

ALTER TABLE public.payslip_statutory_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payslip_statutory_lines FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.statutory_rules FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.statutory_brackets FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.statutory_employee_eligibility FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.payslip_statutory_lines FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.statutory_rules TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.statutory_brackets TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.statutory_employee_eligibility TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.payslip_statutory_lines TO authenticated, service_role;

-- 7.1 statutory_rules RLS
DROP POLICY IF EXISTS statutory_rules_select_policy ON public.statutory_rules;
CREATE POLICY statutory_rules_select_policy ON public.statutory_rules
    FOR SELECT TO authenticated
    USING (
        (organization_id IS NULL AND (is_active = TRUE OR private.is_super_admin()))
        OR (organization_id IS NOT NULL AND private.is_organization_member(organization_id))
    );

DROP POLICY IF EXISTS statutory_rules_insert_policy ON public.statutory_rules;
CREATE POLICY statutory_rules_insert_policy ON public.statutory_rules
    FOR INSERT TO authenticated
    WITH CHECK (
        (organization_id IS NULL AND private.is_super_admin())
        OR (organization_id IS NOT NULL AND private.is_organization_admin(organization_id))
    );

DROP POLICY IF EXISTS statutory_rules_update_policy ON public.statutory_rules;
CREATE POLICY statutory_rules_update_policy ON public.statutory_rules
    FOR UPDATE TO authenticated
    USING (
        (organization_id IS NULL AND private.is_super_admin())
        OR (organization_id IS NOT NULL AND private.is_organization_admin(organization_id))
    )
    WITH CHECK (
        (organization_id IS NULL AND private.is_super_admin())
        OR (organization_id IS NOT NULL AND private.is_organization_admin(organization_id))
    );

DROP POLICY IF EXISTS statutory_rules_delete_policy ON public.statutory_rules;
CREATE POLICY statutory_rules_delete_policy ON public.statutory_rules
    FOR DELETE TO authenticated
    USING (
        (organization_id IS NULL AND private.is_super_admin())
        OR (organization_id IS NOT NULL AND private.is_organization_admin(organization_id))
    );

-- 7.2 statutory_brackets RLS (governed strictly by parent rule ownership)
DROP POLICY IF EXISTS statutory_brackets_select_policy ON public.statutory_brackets;
CREATE POLICY statutory_brackets_select_policy ON public.statutory_brackets
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.statutory_rules r
            WHERE r.id = rule_id
              AND (
                  (r.organization_id IS NULL AND (r.is_active = TRUE OR private.is_super_admin()))
                  OR (r.organization_id IS NOT NULL AND private.is_organization_member(r.organization_id))
              )
        )
    );

DROP POLICY IF EXISTS statutory_brackets_insert_policy ON public.statutory_brackets;
CREATE POLICY statutory_brackets_insert_policy ON public.statutory_brackets
    FOR INSERT TO authenticated
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.statutory_rules r
            WHERE r.id = rule_id
              AND (
                  (r.organization_id IS NULL AND private.is_super_admin())
                  OR (r.organization_id IS NOT NULL AND private.is_organization_admin(r.organization_id))
              )
        )
    );

DROP POLICY IF EXISTS statutory_brackets_update_policy ON public.statutory_brackets;
CREATE POLICY statutory_brackets_update_policy ON public.statutory_brackets
    FOR UPDATE TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.statutory_rules r
            WHERE r.id = rule_id
              AND (
                  (r.organization_id IS NULL AND private.is_super_admin())
                  OR (r.organization_id IS NOT NULL AND private.is_organization_admin(r.organization_id))
              )
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.statutory_rules r
            WHERE r.id = rule_id
              AND (
                  (r.organization_id IS NULL AND private.is_super_admin())
                  OR (r.organization_id IS NOT NULL AND private.is_organization_admin(r.organization_id))
              )
        )
    );

DROP POLICY IF EXISTS statutory_brackets_delete_policy ON public.statutory_brackets;
CREATE POLICY statutory_brackets_delete_policy ON public.statutory_brackets
    FOR DELETE TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.statutory_rules r
            WHERE r.id = rule_id
              AND (
                  (r.organization_id IS NULL AND private.is_super_admin())
                  OR (r.organization_id IS NOT NULL AND private.is_organization_admin(r.organization_id))
              )
        )
    );

-- 7.3 statutory_employee_eligibility RLS
DROP POLICY IF EXISTS statutory_eligibility_select_policy ON public.statutory_employee_eligibility;
CREATE POLICY statutory_eligibility_select_policy ON public.statutory_employee_eligibility
    FOR SELECT TO authenticated
    USING (private.is_organization_member(organization_id));

DROP POLICY IF EXISTS statutory_eligibility_insert_policy ON public.statutory_employee_eligibility;
CREATE POLICY statutory_eligibility_insert_policy ON public.statutory_employee_eligibility
    FOR INSERT TO authenticated
    WITH CHECK (private.is_organization_admin(organization_id));

DROP POLICY IF EXISTS statutory_eligibility_update_policy ON public.statutory_employee_eligibility;
CREATE POLICY statutory_eligibility_update_policy ON public.statutory_employee_eligibility
    FOR UPDATE TO authenticated
    USING (private.is_organization_admin(organization_id))
    WITH CHECK (private.is_organization_admin(organization_id));

DROP POLICY IF EXISTS statutory_eligibility_delete_policy ON public.statutory_employee_eligibility;
CREATE POLICY statutory_eligibility_delete_policy ON public.statutory_employee_eligibility
    FOR DELETE TO authenticated
    USING (private.is_organization_admin(organization_id));

-- 7.4 payslip_statutory_lines RLS (restricted to payroll/org admin scope, NOT all employees)
DROP POLICY IF EXISTS payslip_statutory_lines_select_policy ON public.payslip_statutory_lines;
CREATE POLICY payslip_statutory_lines_select_policy ON public.payslip_statutory_lines
    FOR SELECT TO authenticated
    USING (
        private.is_super_admin()
        OR private.is_organization_admin(organization_id)
    );

DROP POLICY IF EXISTS payslip_statutory_lines_insert_policy ON public.payslip_statutory_lines;
CREATE POLICY payslip_statutory_lines_insert_policy ON public.payslip_statutory_lines
    FOR INSERT TO authenticated
    WITH CHECK (
        private.is_super_admin()
        OR private.is_organization_admin(organization_id)
    );

DROP POLICY IF EXISTS payslip_statutory_lines_update_policy ON public.payslip_statutory_lines;
CREATE POLICY payslip_statutory_lines_update_policy ON public.payslip_statutory_lines
    FOR UPDATE TO authenticated
    USING (
        (private.is_super_admin() OR private.is_organization_admin(organization_id))
        AND is_finalized = FALSE
    )
    WITH CHECK (
        private.is_super_admin()
        OR private.is_organization_admin(organization_id)
    );

DROP POLICY IF EXISTS payslip_statutory_lines_delete_policy ON public.payslip_statutory_lines;
CREATE POLICY payslip_statutory_lines_delete_policy ON public.payslip_statutory_lines
    FOR DELETE TO authenticated
    USING (
        (private.is_super_admin() OR private.is_organization_admin(organization_id))
        AND is_finalized = FALSE
    );

-- ------------------------------------------------------------------------------
-- 8. TRANSACTION-SAFE SECURITY DEFINER RPCS (ATOMIC MUTATION + WP3 AUDIT)
-- ------------------------------------------------------------------------------

-- 8.1 Copy-on-Write Customize System Default Rule
CREATE OR REPLACE FUNCTION public.rpc_customize_statutory_rule(
    p_organization_id UUID,
    p_system_rule_id  UUID,
    p_actor_id        UUID,
    p_client_ip       INET DEFAULT NULL,
    p_user_agent      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_sys        RECORD;
    v_new_id     UUID := gen_random_uuid();
    v_audit_id   UUID;
BEGIN
    IF p_organization_id IS NULL OR p_system_rule_id IS NULL OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'organization_id, system_rule_id, and actor_id are required'
            USING ERRCODE = '22023';
    END IF;

    -- Lock organization to serialize concurrent customizations
    PERFORM 1 FROM public.organizations WHERE id = p_organization_id AND status = 'Active' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active organization % not found', p_organization_id
            USING ERRCODE = 'P0002';
    END IF;

    -- Lock system default rule
    SELECT * INTO v_sys
    FROM public.statutory_rules
    WHERE id = p_system_rule_id
      AND organization_id IS NULL
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'System default statutory rule % not found', p_system_rule_id
            USING ERRCODE = 'P0002';
    END IF;

    -- Prevent duplicate customization for same effective period
    IF EXISTS (
        SELECT 1 FROM public.statutory_rules r
        WHERE r.organization_id = p_organization_id
          AND r.country_code = v_sys.country_code
          AND r.sector = v_sys.sector
          AND r.code = v_sys.code
          AND r.effective_from = v_sys.effective_from
    ) THEN
        RAISE EXCEPTION 'Organization already has a customized rule for % effective %',
            v_sys.code, v_sys.effective_from
            USING ERRCODE = '23505';
    END IF;

    -- Clone rule header
    INSERT INTO public.statutory_rules (
        id, organization_id, parent_system_rule_id, previous_version_id, version_number,
        code, name, description, country_code, sector, contribution_mode,
        calculation_method, salary_base_type, deduction_schedule, period_type,
        computation_order, is_tax_deductible, floor_amount, ceiling_amount,
        ee_rate, ee_fixed, er_rate, er_fixed, flat_ee_amount, flat_er_amount,
        rounding_precision, rounding_mode, effective_from, effective_to, is_active,
        source_reference, source_url, source_effective_date, verified_at,
        created_by, updated_by
    ) VALUES (
        v_new_id, p_organization_id, v_sys.id, NULL, 1,
        v_sys.code, v_sys.name, v_sys.description, v_sys.country_code, v_sys.sector, v_sys.contribution_mode,
        v_sys.calculation_method, v_sys.salary_base_type, v_sys.deduction_schedule, v_sys.period_type,
        v_sys.computation_order, v_sys.is_tax_deductible, v_sys.floor_amount, v_sys.ceiling_amount,
        v_sys.ee_rate, v_sys.ee_fixed, v_sys.er_rate, v_sys.er_fixed, v_sys.flat_ee_amount, v_sys.flat_er_amount,
        v_sys.rounding_precision, v_sys.rounding_mode, v_sys.effective_from, v_sys.effective_to, v_sys.is_active,
        v_sys.source_reference, v_sys.source_url, v_sys.source_effective_date, v_sys.verified_at,
        p_actor_id, p_actor_id
    );

    -- Clone all associated brackets atomically
    INSERT INTO public.statutory_brackets (
        rule_id, sort_order, min_amount, max_amount, credited_base,
        ee_rate, ee_fixed, er_rate, er_fixed
    )
    SELECT
        v_new_id, b.sort_order, b.min_amount, b.max_amount, b.credited_base,
        b.ee_rate, b.ee_fixed, b.er_rate, b.er_fixed
    FROM public.statutory_brackets b
    WHERE b.rule_id = v_sys.id
    ORDER BY b.sort_order ASC;

    -- Record canonical audit event atomically
    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id,
        p_actor_id,
        'STATUTORY',
        'statutory_rules',
        v_new_id::TEXT,
        'CREATE'::public.audit_action,
        'STATUTORY_RULE_CUSTOMIZED',
        NULL,
        pg_catalog.jsonb_build_object(
            'ruleId', v_new_id,
            'parentSystemRuleId', v_sys.id,
            'ruleCode', v_sys.code,
            'countryCode', v_sys.country_code,
            'sector', v_sys.sector,
            'versionNumber', 1,
            'effectiveFrom', v_sys.effective_from
        ),
        p_client_ip,
        p_user_agent
    );

    RETURN pg_catalog.jsonb_build_object(
        'ruleId', v_new_id,
        'parentSystemRuleId', v_sys.id,
        'versionNumber', 1,
        'auditId', v_audit_id
    );
END;
$$;

-- 8.2 Save / Version Organization Statutory Rule + Atomic Brackets Replacement
CREATE OR REPLACE FUNCTION public.rpc_save_statutory_rule_with_brackets(
    p_organization_id UUID,
    p_rule_id         UUID,
    p_rule_payload    JSONB,
    p_brackets        JSONB,
    p_actor_id        UUID,
    p_is_csv_import   BOOLEAN DEFAULT FALSE,
    p_client_ip       INET DEFAULT NULL,
    p_user_agent      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_existing        RECORD;
    v_has_finalized   BOOLEAN := FALSE;
    v_target_rule_id  UUID;
    v_new_eff_from    DATE;
    v_version_num     INTEGER;
    v_mode            TEXT := 'IN_PLACE';
    v_event_code      VARCHAR(64);
    v_audit_action    public.audit_action;
    v_audit_id        UUID;
    v_bracket         JSONB;
    v_idx             INTEGER := 0;
BEGIN
    IF p_organization_id IS NULL OR p_rule_id IS NULL OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'organization_id, rule_id, and actor_id are required'
            USING ERRCODE = '22023';
    END IF;

    -- Lock existing organization-owned rule
    SELECT * INTO v_existing
    FROM public.statutory_rules
    WHERE id = p_rule_id
      AND organization_id = p_organization_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization-owned statutory rule % not found (system defaults cannot be edited directly)', p_rule_id
            USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.payslip_statutory_lines psl
        WHERE psl.rule_id = v_existing.id
          AND psl.is_finalized = TRUE
    ) INTO v_has_finalized;

    IF v_has_finalized THEN
        -- Must create a new effective-dated version
        v_new_eff_from := NULLIF(p_rule_payload->>'new_effective_from', '')::DATE;
        IF v_new_eff_from IS NULL THEN
            v_new_eff_from := NULLIF(p_rule_payload->>'effective_from', '')::DATE;
        END IF;

        IF v_new_eff_from IS NULL OR v_new_eff_from <= v_existing.effective_from THEN
            RAISE EXCEPTION 'Rule % has been used in finalized payslips; a new effective_from strictly after % is required',
                v_existing.id, v_existing.effective_from
                USING ERRCODE = '22023';
        END IF;

        -- Close previous version on the preceding day
        UPDATE public.statutory_rules
        SET effective_to = (v_new_eff_from - INTERVAL '1 day')::DATE,
            updated_by = p_actor_id,
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_existing.id;

        v_target_rule_id := gen_random_uuid();
        v_version_num := v_existing.version_number + 1;
        v_mode := 'NEW_VERSION';

        INSERT INTO public.statutory_rules (
            id, organization_id, parent_system_rule_id, previous_version_id, version_number,
            code, name, description, country_code, sector, contribution_mode,
            calculation_method, salary_base_type, deduction_schedule, period_type,
            computation_order, is_tax_deductible, floor_amount, ceiling_amount,
            ee_rate, ee_fixed, er_rate, er_fixed, flat_ee_amount, flat_er_amount,
            rounding_precision, rounding_mode, effective_from, effective_to, is_active,
            source_reference, source_url, source_effective_date, verified_at,
            created_by, updated_by
        ) VALUES (
            v_target_rule_id,
            p_organization_id,
            v_existing.parent_system_rule_id,
            v_existing.id,
            v_version_num,
            v_existing.code,
            COALESCE(NULLIF(p_rule_payload->>'name', ''), v_existing.name),
            CASE WHEN p_rule_payload ? 'description' THEN p_rule_payload->>'description' ELSE v_existing.description END,
            v_existing.country_code,
            COALESCE(NULLIF(p_rule_payload->>'sector', ''), v_existing.sector),
            COALESCE(NULLIF(p_rule_payload->>'contribution_mode', ''), v_existing.contribution_mode),
            COALESCE(NULLIF(p_rule_payload->>'calculation_method', ''), v_existing.calculation_method),
            COALESCE(NULLIF(p_rule_payload->>'salary_base_type', ''), v_existing.salary_base_type),
            COALESCE(NULLIF(p_rule_payload->>'deduction_schedule', ''), v_existing.deduction_schedule),
            COALESCE(NULLIF(p_rule_payload->>'period_type', ''), v_existing.period_type),
            COALESCE((p_rule_payload->>'computation_order')::INTEGER, v_existing.computation_order),
            COALESCE((p_rule_payload->>'is_tax_deductible')::BOOLEAN, v_existing.is_tax_deductible),
            CASE WHEN p_rule_payload ? 'floor_amount' THEN NULLIF(p_rule_payload->>'floor_amount', '')::NUMERIC ELSE v_existing.floor_amount END,
            CASE WHEN p_rule_payload ? 'ceiling_amount' THEN NULLIF(p_rule_payload->>'ceiling_amount', '')::NUMERIC ELSE v_existing.ceiling_amount END,
            COALESCE((p_rule_payload->>'ee_rate')::NUMERIC, v_existing.ee_rate),
            COALESCE((p_rule_payload->>'ee_fixed')::NUMERIC, v_existing.ee_fixed),
            COALESCE((p_rule_payload->>'er_rate')::NUMERIC, v_existing.er_rate),
            COALESCE((p_rule_payload->>'er_fixed')::NUMERIC, v_existing.er_fixed),
            COALESCE((p_rule_payload->>'flat_ee_amount')::NUMERIC, v_existing.flat_ee_amount),
            COALESCE((p_rule_payload->>'flat_er_amount')::NUMERIC, v_existing.flat_er_amount),
            COALESCE((p_rule_payload->>'rounding_precision')::SMALLINT, v_existing.rounding_precision),
            COALESCE(NULLIF(p_rule_payload->>'rounding_mode', ''), v_existing.rounding_mode),
            v_new_eff_from,
            CASE WHEN p_rule_payload ? 'effective_to' THEN NULLIF(p_rule_payload->>'effective_to', '')::DATE ELSE NULL END,
            COALESCE((p_rule_payload->>'is_active')::BOOLEAN, TRUE),
            CASE WHEN p_rule_payload ? 'source_reference' THEN p_rule_payload->>'source_reference' ELSE v_existing.source_reference END,
            CASE WHEN p_rule_payload ? 'source_url' THEN p_rule_payload->>'source_url' ELSE v_existing.source_url END,
            CASE WHEN p_rule_payload ? 'source_effective_date' THEN NULLIF(p_rule_payload->>'source_effective_date', '')::DATE ELSE v_existing.source_effective_date END,
            CASE WHEN p_rule_payload ? 'verified_at' THEN NULLIF(p_rule_payload->>'verified_at', '')::DATE ELSE v_existing.verified_at END,
            p_actor_id,
            p_actor_id
        );
    ELSE
        -- Update in place
        v_target_rule_id := v_existing.id;
        v_version_num := v_existing.version_number;

        UPDATE public.statutory_rules
        SET name                  = COALESCE(NULLIF(p_rule_payload->>'name', ''), name),
            description           = CASE WHEN p_rule_payload ? 'description' THEN p_rule_payload->>'description' ELSE description END,
            sector                = COALESCE(NULLIF(p_rule_payload->>'sector', ''), sector),
            contribution_mode     = COALESCE(NULLIF(p_rule_payload->>'contribution_mode', ''), contribution_mode),
            calculation_method    = COALESCE(NULLIF(p_rule_payload->>'calculation_method', ''), calculation_method),
            salary_base_type      = COALESCE(NULLIF(p_rule_payload->>'salary_base_type', ''), salary_base_type),
            deduction_schedule    = COALESCE(NULLIF(p_rule_payload->>'deduction_schedule', ''), deduction_schedule),
            period_type           = COALESCE(NULLIF(p_rule_payload->>'period_type', ''), period_type),
            computation_order     = COALESCE((p_rule_payload->>'computation_order')::INTEGER, computation_order),
            is_tax_deductible     = COALESCE((p_rule_payload->>'is_tax_deductible')::BOOLEAN, is_tax_deductible),
            floor_amount          = CASE WHEN p_rule_payload ? 'floor_amount' THEN NULLIF(p_rule_payload->>'floor_amount', '')::NUMERIC ELSE floor_amount END,
            ceiling_amount        = CASE WHEN p_rule_payload ? 'ceiling_amount' THEN NULLIF(p_rule_payload->>'ceiling_amount', '')::NUMERIC ELSE ceiling_amount END,
            ee_rate               = COALESCE((p_rule_payload->>'ee_rate')::NUMERIC, ee_rate),
            ee_fixed              = COALESCE((p_rule_payload->>'ee_fixed')::NUMERIC, ee_fixed),
            er_rate               = COALESCE((p_rule_payload->>'er_rate')::NUMERIC, er_rate),
            er_fixed              = COALESCE((p_rule_payload->>'er_fixed')::NUMERIC, er_fixed),
            flat_ee_amount        = COALESCE((p_rule_payload->>'flat_ee_amount')::NUMERIC, flat_ee_amount),
            flat_er_amount        = COALESCE((p_rule_payload->>'flat_er_amount')::NUMERIC, flat_er_amount),
            rounding_precision    = COALESCE((p_rule_payload->>'rounding_precision')::SMALLINT, rounding_precision),
            rounding_mode         = COALESCE(NULLIF(p_rule_payload->>'rounding_mode', ''), rounding_mode),
            effective_from        = COALESCE(NULLIF(p_rule_payload->>'effective_from', '')::DATE, effective_from),
            effective_to          = CASE WHEN p_rule_payload ? 'effective_to' THEN NULLIF(p_rule_payload->>'effective_to', '')::DATE ELSE effective_to END,
            is_active             = COALESCE((p_rule_payload->>'is_active')::BOOLEAN, is_active),
            source_reference      = CASE WHEN p_rule_payload ? 'source_reference' THEN p_rule_payload->>'source_reference' ELSE source_reference END,
            source_url            = CASE WHEN p_rule_payload ? 'source_url' THEN p_rule_payload->>'source_url' ELSE source_url END,
            source_effective_date = CASE WHEN p_rule_payload ? 'source_effective_date' THEN NULLIF(p_rule_payload->>'source_effective_date', '')::DATE ELSE source_effective_date END,
            verified_at           = CASE WHEN p_rule_payload ? 'verified_at' THEN NULLIF(p_rule_payload->>'verified_at', '')::DATE ELSE verified_at END,
            updated_by            = p_actor_id,
            updated_at            = pg_catalog.clock_timestamp()
        WHERE id = v_target_rule_id;
    END IF;

    -- Replace brackets atomically if p_brackets JSON array was supplied
    IF p_brackets IS NOT NULL THEN
        IF pg_catalog.jsonb_typeof(p_brackets) <> 'array' THEN
            RAISE EXCEPTION 'p_brackets must be a JSON array' USING ERRCODE = '22023';
        END IF;

        DELETE FROM public.statutory_brackets WHERE rule_id = v_target_rule_id;

        FOR v_bracket IN SELECT value FROM pg_catalog.jsonb_array_elements(p_brackets)
        LOOP
            v_idx := v_idx + 1;
            INSERT INTO public.statutory_brackets (
                rule_id, sort_order, min_amount, max_amount, credited_base,
                ee_rate, ee_fixed, er_rate, er_fixed
            ) VALUES (
                v_target_rule_id,
                COALESCE((v_bracket->>'sort_order')::INTEGER, v_idx),
                (v_bracket->>'min_amount')::NUMERIC,
                NULLIF(v_bracket->>'max_amount', '')::NUMERIC,
                NULLIF(v_bracket->>'credited_base', '')::NUMERIC,
                COALESCE((v_bracket->>'ee_rate')::NUMERIC, 0),
                COALESCE((v_bracket->>'ee_fixed')::NUMERIC, 0),
                COALESCE((v_bracket->>'er_rate')::NUMERIC, 0),
                COALESCE((v_bracket->>'er_fixed')::NUMERIC, 0)
            );
        END LOOP;
    ELSIF v_mode = 'NEW_VERSION' THEN
        -- Clone prior brackets into new version when caller did not supply replacement brackets
        INSERT INTO public.statutory_brackets (
            rule_id, sort_order, min_amount, max_amount, credited_base,
            ee_rate, ee_fixed, er_rate, er_fixed
        )
        SELECT
            v_target_rule_id, b.sort_order, b.min_amount, b.max_amount, b.credited_base,
            b.ee_rate, b.ee_fixed, b.er_rate, b.er_fixed
        FROM public.statutory_brackets b
        WHERE b.rule_id = v_existing.id
        ORDER BY b.sort_order ASC;
    END IF;

    IF v_mode = 'NEW_VERSION' THEN
        v_event_code := 'STATUTORY_RULE_VERSIONED';
        v_audit_action := 'CREATE'::public.audit_action;
    ELSIF p_is_csv_import THEN
        v_event_code := 'STATUTORY_BRACKETS_IMPORTED';
        v_audit_action := 'UPDATE'::public.audit_action;
    ELSIF p_brackets IS NOT NULL AND (p_rule_payload IS NULL OR p_rule_payload = '{}'::jsonb) THEN
        v_event_code := 'STATUTORY_BRACKETS_UPDATED';
        v_audit_action := 'UPDATE'::public.audit_action;
    ELSE
        v_event_code := 'STATUTORY_RULE_UPDATED';
        v_audit_action := 'UPDATE'::public.audit_action;
    END IF;

    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id,
        p_actor_id,
        'STATUTORY',
        'statutory_rules',
        v_target_rule_id::TEXT,
        v_audit_action,
        v_event_code,
        pg_catalog.jsonb_build_object(
            'ruleId', v_existing.id,
            'versionNumber', v_existing.version_number,
            'effectiveFrom', v_existing.effective_from,
            'effectiveTo', v_existing.effective_to
        ),
        pg_catalog.jsonb_build_object(
            'ruleId', v_target_rule_id,
            'ruleCode', v_existing.code,
            'versionNumber', v_version_num,
            'mode', v_mode,
            'bracketCount', v_idx,
            'isCsvImport', p_is_csv_import
        ),
        p_client_ip,
        p_user_agent
    );

    RETURN pg_catalog.jsonb_build_object(
        'ruleId', v_target_rule_id,
        'previousRuleId', CASE WHEN v_mode = 'NEW_VERSION' THEN v_existing.id ELSE NULL END,
        'versionNumber', v_version_num,
        'mode', v_mode,
        'auditId', v_audit_id
    );
END;
$$;

-- 8.3 Upsert Organization Employment-Type Eligibility + Atomic Audit
CREATE OR REPLACE FUNCTION public.rpc_upsert_statutory_eligibility(
    p_organization_id UUID,
    p_rule_code       VARCHAR,
    p_employment_type VARCHAR,
    p_apply_ee_share  BOOLEAN,
    p_apply_er_share  BOOLEAN,
    p_notes           TEXT,
    p_actor_id        UUID,
    p_client_ip       INET DEFAULT NULL,
    p_user_agent      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_existing RECORD;
    v_row_id   UUID;
    v_audit_id UUID;
BEGIN
    IF p_organization_id IS NULL OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'organization_id and actor_id are required' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_existing
    FROM public.statutory_employee_eligibility
    WHERE organization_id = p_organization_id
      AND rule_code = p_rule_code
      AND employment_type = p_employment_type
    FOR UPDATE;

    INSERT INTO public.statutory_employee_eligibility (
        organization_id, rule_code, employment_type, apply_ee_share, apply_er_share,
        notes, created_by, updated_by
    ) VALUES (
        p_organization_id, p_rule_code, p_employment_type, p_apply_ee_share, p_apply_er_share,
        p_notes, p_actor_id, p_actor_id
    )
    ON CONFLICT (organization_id, rule_code, employment_type) DO UPDATE SET
        apply_ee_share = EXCLUDED.apply_ee_share,
        apply_er_share = EXCLUDED.apply_er_share,
        notes          = EXCLUDED.notes,
        updated_by     = EXCLUDED.updated_by,
        updated_at     = pg_catalog.clock_timestamp()
    RETURNING id INTO v_row_id;

    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id,
        p_actor_id,
        'STATUTORY',
        'statutory_employee_eligibility',
        v_row_id::TEXT,
        'UPDATE'::public.audit_action,
        'STATUTORY_ELIGIBILITY_UPDATED',
        CASE WHEN v_existing.id IS NOT NULL THEN pg_catalog.jsonb_build_object(
            'applyEeShare', v_existing.apply_ee_share,
            'applyErShare', v_existing.apply_er_share
        ) ELSE NULL END,
        pg_catalog.jsonb_build_object(
            'ruleCode', p_rule_code,
            'employmentType', p_employment_type,
            'applyEeShare', p_apply_ee_share,
            'applyErShare', p_apply_er_share
        ),
        p_client_ip,
        p_user_agent
    );

    RETURN pg_catalog.jsonb_build_object(
        'id', v_row_id,
        'auditId', v_audit_id
    );
END;
$$;

-- 8.4 Finalize Payslip Statutory Lines Atomically (Immutable Snapshot)
CREATE OR REPLACE FUNCTION public.rpc_finalize_payslip_statutory_lines(
    p_organization_id    UUID,
    p_payslip_id         UUID,
    p_payroll_run_id     UUID,
    p_employee_id        UUID,
    p_payroll_period_key VARCHAR,
    p_cutoff_number      SMALLINT,
    p_lines              JSONB,
    p_actor_id           UUID,
    p_client_ip          INET DEFAULT NULL,
    p_user_agent         TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_line     JSONB;
    v_count    INTEGER := 0;
    v_audit_id UUID;
BEGIN
    IF p_organization_id IS NULL OR p_payslip_id IS NULL OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'organization_id, payslip_id, and actor_id are required' USING ERRCODE = '22023';
    END IF;

    IF p_lines IS NULL OR pg_catalog.jsonb_typeof(p_lines) <> 'array' THEN
        RAISE EXCEPTION 'p_lines must be a JSON array' USING ERRCODE = '22023';
    END IF;

    FOR v_line IN SELECT value FROM pg_catalog.jsonb_array_elements(p_lines)
    LOOP
        v_count := v_count + 1;
        INSERT INTO public.payslip_statutory_lines (
            organization_id, payslip_id, payroll_run_id, employee_id,
            payroll_period_key, cutoff_number, rule_id, rule_code, rule_name,
            computation_base, ee_amount, er_amount, applied_bracket_snapshot,
            is_finalized, finalized_at, created_by
        ) VALUES (
            p_organization_id,
            p_payslip_id,
            p_payroll_run_id,
            p_employee_id,
            p_payroll_period_key,
            p_cutoff_number,
            (v_line->>'rule_id')::UUID,
            v_line->>'rule_code',
            v_line->>'rule_name',
            (v_line->>'computation_base')::NUMERIC,
            (v_line->>'ee_amount')::NUMERIC,
            (v_line->>'er_amount')::NUMERIC,
            COALESCE(v_line->'applied_bracket_snapshot', '{}'::jsonb),
            TRUE,
            pg_catalog.clock_timestamp(),
            p_actor_id
        );
    END LOOP;

    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id,
        p_actor_id,
        'STATUTORY',
        'payslip_statutory_lines',
        p_payslip_id::TEXT,
        'CREATE'::public.audit_action,
        'STATUTORY_LINES_FINALIZED',
        NULL,
        pg_catalog.jsonb_build_object(
            'payslipId', p_payslip_id,
            'payrollRunId', p_payroll_run_id,
            'payrollPeriodKey', p_payroll_period_key,
            'cutoffNumber', p_cutoff_number,
            'lineCount', v_count
        ),
        p_client_ip,
        p_user_agent
    );

    RETURN pg_catalog.jsonb_build_object(
        'payslipId', p_payslip_id,
        'lineCount', v_count,
        'auditId', v_audit_id
    );
END;
$$;

-- 8.5 Create Organization-Owned Statutory Rule + Optional Brackets Atomically
CREATE OR REPLACE FUNCTION public.rpc_create_organization_statutory_rule(
    p_organization_id UUID,
    p_rule_payload    JSONB,
    p_brackets        JSONB,
    p_actor_id        UUID,
    p_client_ip       INET DEFAULT NULL,
    p_user_agent      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_new_id   UUID := gen_random_uuid();
    v_bracket  JSONB;
    v_idx      INTEGER := 0;
    v_audit_id UUID;
BEGIN
    IF p_organization_id IS NULL OR p_rule_payload IS NULL OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'organization_id, rule_payload, and actor_id are required' USING ERRCODE = '22023';
    END IF;

    PERFORM 1 FROM public.organizations WHERE id = p_organization_id AND status = 'Active' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active organization % not found', p_organization_id USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.statutory_rules (
        id, organization_id, parent_system_rule_id, previous_version_id, version_number,
        code, name, description, country_code, sector, contribution_mode,
        calculation_method, salary_base_type, deduction_schedule, period_type,
        computation_order, is_tax_deductible, floor_amount, ceiling_amount,
        ee_rate, ee_fixed, er_rate, er_fixed, flat_ee_amount, flat_er_amount,
        rounding_precision, rounding_mode, effective_from, effective_to, is_active,
        source_reference, source_url, source_effective_date, verified_at,
        created_by, updated_by
    ) VALUES (
        v_new_id,
        p_organization_id,
        NULL,
        NULL,
        1,
        UPPER(TRIM(p_rule_payload->>'code')),
        TRIM(p_rule_payload->>'name'),
        p_rule_payload->>'description',
        UPPER(TRIM(p_rule_payload->>'country_code')),
        UPPER(TRIM(p_rule_payload->>'sector')),
        COALESCE(NULLIF(UPPER(TRIM(p_rule_payload->>'contribution_mode')), ''), 'SHARED'),
        UPPER(TRIM(p_rule_payload->>'calculation_method')),
        UPPER(TRIM(p_rule_payload->>'salary_base_type')),
        COALESCE(NULLIF(UPPER(TRIM(p_rule_payload->>'deduction_schedule')), ''), 'SPLIT_EQUAL'),
        COALESCE(NULLIF(UPPER(TRIM(p_rule_payload->>'period_type')), ''), 'MONTHLY'),
        (p_rule_payload->>'computation_order')::INTEGER,
        COALESCE((p_rule_payload->>'is_tax_deductible')::BOOLEAN, FALSE),
        NULLIF(p_rule_payload->>'floor_amount', '')::NUMERIC,
        NULLIF(p_rule_payload->>'ceiling_amount', '')::NUMERIC,
        COALESCE((p_rule_payload->>'ee_rate')::NUMERIC, 0),
        COALESCE((p_rule_payload->>'ee_fixed')::NUMERIC, 0),
        COALESCE((p_rule_payload->>'er_rate')::NUMERIC, 0),
        COALESCE((p_rule_payload->>'er_fixed')::NUMERIC, 0),
        COALESCE((p_rule_payload->>'flat_ee_amount')::NUMERIC, 0),
        COALESCE((p_rule_payload->>'flat_er_amount')::NUMERIC, 0),
        COALESCE((p_rule_payload->>'rounding_precision')::SMALLINT, 2),
        COALESCE(NULLIF(UPPER(TRIM(p_rule_payload->>'rounding_mode')), ''), 'HALF_UP'),
        (p_rule_payload->>'effective_from')::DATE,
        NULLIF(p_rule_payload->>'effective_to', '')::DATE,
        COALESCE((p_rule_payload->>'is_active')::BOOLEAN, TRUE),
        p_rule_payload->>'source_reference',
        p_rule_payload->>'source_url',
        NULLIF(p_rule_payload->>'source_effective_date', '')::DATE,
        NULLIF(p_rule_payload->>'verified_at', '')::DATE,
        p_actor_id,
        p_actor_id
    );

    IF p_brackets IS NOT NULL AND pg_catalog.jsonb_typeof(p_brackets) = 'array' THEN
        FOR v_bracket IN SELECT value FROM pg_catalog.jsonb_array_elements(p_brackets)
        LOOP
            v_idx := v_idx + 1;
            INSERT INTO public.statutory_brackets (
                rule_id, sort_order, min_amount, max_amount, credited_base,
                ee_rate, ee_fixed, er_rate, er_fixed
            ) VALUES (
                v_new_id,
                COALESCE((v_bracket->>'sort_order')::INTEGER, v_idx),
                (v_bracket->>'min_amount')::NUMERIC,
                NULLIF(v_bracket->>'max_amount', '')::NUMERIC,
                NULLIF(v_bracket->>'credited_base', '')::NUMERIC,
                COALESCE((v_bracket->>'ee_rate')::NUMERIC, 0),
                COALESCE((v_bracket->>'ee_fixed')::NUMERIC, 0),
                COALESCE((v_bracket->>'er_rate')::NUMERIC, 0),
                COALESCE((v_bracket->>'er_fixed')::NUMERIC, 0)
            );
        END LOOP;
    END IF;

    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id,
        p_actor_id,
        'STATUTORY',
        'statutory_rules',
        v_new_id::TEXT,
        'CREATE'::public.audit_action,
        'STATUTORY_RULE_CREATED',
        NULL,
        pg_catalog.jsonb_build_object(
            'ruleId', v_new_id,
            'ruleCode', UPPER(TRIM(p_rule_payload->>'code')),
            'countryCode', UPPER(TRIM(p_rule_payload->>'country_code')),
            'sector', UPPER(TRIM(p_rule_payload->>'sector')),
            'bracketCount', v_idx
        ),
        p_client_ip,
        p_user_agent
    );

    RETURN pg_catalog.jsonb_build_object(
        'ruleId', v_new_id,
        'versionNumber', 1,
        'auditId', v_audit_id
    );
END;
$$;

-- 8.6 Activate / Deactivate Organization Statutory Rule Atomically
CREATE OR REPLACE FUNCTION public.rpc_set_statutory_rule_status(
    p_organization_id UUID,
    p_rule_id         UUID,
    p_is_active       BOOLEAN,
    p_actor_id        UUID,
    p_client_ip       INET DEFAULT NULL,
    p_user_agent      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_existing RECORD;
    v_audit_id UUID;
BEGIN
    SELECT * INTO v_existing
    FROM public.statutory_rules
    WHERE id = p_rule_id
      AND organization_id = p_organization_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Organization-owned statutory rule % not found', p_rule_id USING ERRCODE = '42501';
    END IF;

    UPDATE public.statutory_rules
    SET is_active = p_is_active,
        updated_by = p_actor_id,
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = v_existing.id;

    v_audit_id := public.rpc_record_application_audit_event(
        p_organization_id,
        p_actor_id,
        'STATUTORY',
        'statutory_rules',
        v_existing.id::TEXT,
        'UPDATE'::public.audit_action,
        'STATUTORY_RULE_STATUS_CHANGED',
        pg_catalog.jsonb_build_object('isActive', v_existing.is_active),
        pg_catalog.jsonb_build_object('isActive', p_is_active, 'ruleCode', v_existing.code),
        p_client_ip,
        p_user_agent
    );

    RETURN pg_catalog.jsonb_build_object(
        'ruleId', v_existing.id,
        'isActive', p_is_active,
        'auditId', v_audit_id
    );
END;
$$;

-- Revoke direct EXECUTE on SECURITY DEFINER trigger functions from PUBLIC, anon, authenticated (0 Security Advisor findings)
ALTER FUNCTION public.fn_validate_statutory_rule() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_validate_statutory_rule() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.fn_validate_statutory_bracket() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_validate_statutory_bracket() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.fn_validate_statutory_eligibility() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_validate_statutory_eligibility() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.fn_validate_payslip_statutory_line_tenant() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_validate_payslip_statutory_line_tenant() FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.fn_protect_finalized_payslip_statutory_lines() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_protect_finalized_payslip_statutory_lines() FROM PUBLIC, anon, authenticated;

-- Strict least-privilege ownership & EXECUTE grants (service_role only)
ALTER FUNCTION public.rpc_customize_statutory_rule(UUID, UUID, UUID, INET, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_customize_statutory_rule(UUID, UUID, UUID, INET, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_customize_statutory_rule(UUID, UUID, UUID, INET, TEXT) TO service_role;

ALTER FUNCTION public.rpc_save_statutory_rule_with_brackets(UUID, UUID, JSONB, JSONB, UUID, BOOLEAN, INET, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_save_statutory_rule_with_brackets(UUID, UUID, JSONB, JSONB, UUID, BOOLEAN, INET, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_save_statutory_rule_with_brackets(UUID, UUID, JSONB, JSONB, UUID, BOOLEAN, INET, TEXT) TO service_role;

ALTER FUNCTION public.rpc_upsert_statutory_eligibility(UUID, VARCHAR, VARCHAR, BOOLEAN, BOOLEAN, TEXT, UUID, INET, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_upsert_statutory_eligibility(UUID, VARCHAR, VARCHAR, BOOLEAN, BOOLEAN, TEXT, UUID, INET, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_upsert_statutory_eligibility(UUID, VARCHAR, VARCHAR, BOOLEAN, BOOLEAN, TEXT, UUID, INET, TEXT) TO service_role;

ALTER FUNCTION public.rpc_finalize_payslip_statutory_lines(UUID, UUID, UUID, UUID, VARCHAR, SMALLINT, JSONB, UUID, INET, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_finalize_payslip_statutory_lines(UUID, UUID, UUID, UUID, VARCHAR, SMALLINT, JSONB, UUID, INET, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_finalize_payslip_statutory_lines(UUID, UUID, UUID, UUID, VARCHAR, SMALLINT, JSONB, UUID, INET, TEXT) TO service_role;

ALTER FUNCTION public.rpc_create_organization_statutory_rule(UUID, JSONB, JSONB, UUID, INET, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_create_organization_statutory_rule(UUID, JSONB, JSONB, UUID, INET, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_organization_statutory_rule(UUID, JSONB, JSONB, UUID, INET, TEXT) TO service_role;

ALTER FUNCTION public.rpc_set_statutory_rule_status(UUID, UUID, BOOLEAN, UUID, INET, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rpc_set_statutory_rule_status(UUID, UUID, BOOLEAN, UUID, INET, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_set_statutory_rule_status(UUID, UUID, BOOLEAN, UUID, INET, TEXT) TO service_role;

COMMIT;
