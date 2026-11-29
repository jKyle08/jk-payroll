// ==============================================================================
// PAYPULSE: ADMIN DASHBOARD — ORGANIZATION KPI ROW
// Only renders KPIs for sections the caller is authorized to view.
// File: src/features/dashboard/admin/components/AdminKpiSection.tsx
// ==============================================================================

import React from 'react';
import { Building, Coins, UserCheck, Users } from 'lucide-react';
import type { DashboardQueryState } from '../../hooks/useDashboardQuery.js';
import type { AdminSummary } from '../../types.js';
import type { AdminSectionHints } from '../../hooks/useDashboardData.js';
import { DashboardKpiCard } from '../../components/DashboardKpiCard.js';
import { formatDate, PERIOD_LABELS } from '../../components/format.js';

export interface AdminKpiSectionProps {
  query: DashboardQueryState<AdminSummary>;
  hints: AdminSectionHints;
}

export const AdminKpiSection: React.FC<AdminKpiSectionProps> = ({ query, hints }) => {
  const { data: s, isLoading, error, refetch } = query;
  const period = s ? PERIOD_LABELS[s.period.days].toLowerCase() : '';
  const shared = { isLoading, error, onRetry: refetch };

  const showWorkforce = s ? s.capabilities.workforce : hints.workforce;
  const showDepartments = s ? s.capabilities.departments : hints.departments;
  const showPayroll = s ? s.capabilities.payroll : hints.payroll;

  const cards: React.ReactNode[] = [];

  if (showWorkforce) {
    cards.push(
      <DashboardKpiCard
        key="total-employees"
        {...shared}
        label="Total Employees"
        icon={<Users className="w-5 h-5" />}
        value={s?.employees?.total}
        description={s?.employees ? `${s.employees.newInPeriod} joined in ${period}` : ''}
      />,
      <DashboardKpiCard
        key="active-employees"
        {...shared}
        label="Active Employees"
        icon={<UserCheck className="w-5 h-5" />}
        value={s?.employees?.active}
        description={s?.employees ? `${s.employees.inactive} inactive` : ''}
      />
    );
  }

  if (showDepartments) {
    cards.push(
      <DashboardKpiCard
        key="total-departments"
        {...shared}
        label="Departments"
        icon={<Building className="w-5 h-5" />}
        value={s?.departments?.total}
        description={s?.departments ? `${s.departments.active} active · ${s.departments.inactive} inactive` : ''}
      />
    );
  }

  if (showPayroll) {
    const payrollValue = s?.payroll ? (s.payroll.latestStatus ?? 'No runs') : undefined;
    const payrollDesc =
      s?.payroll?.latestPeriodStart && s?.payroll?.latestPeriodEnd
        ? `${formatDate(s.payroll.latestPeriodStart)} – ${formatDate(s.payroll.latestPeriodEnd)}`
        : 'No payroll runs recorded yet';
    cards.push(
      <DashboardKpiCard
        key="payroll-status"
        {...shared}
        label="Payroll Status"
        icon={<Coins className="w-5 h-5" />}
        value={payrollValue}
        description={s ? payrollDesc : ''}
      />
    );
  }

  if (cards.length === 0) return null;

  return (
    <section
      aria-label="Organization key metrics"
      className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
    >
      {cards}
    </section>
  );
};
