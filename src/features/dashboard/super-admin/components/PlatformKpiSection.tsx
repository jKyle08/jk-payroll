// ==============================================================================
// PAYPULSE: SUPER ADMIN — PLATFORM KPI ROW
// File: src/features/dashboard/super-admin/components/PlatformKpiSection.tsx
// ==============================================================================

import React from 'react';
import { Blocks, Building, Building2, CheckCircle2, UserCheck, Users } from 'lucide-react';
import type { DashboardQueryState } from '../../hooks/useDashboardQuery.js';
import type { PlatformSummary } from '../../types.js';
import { DashboardKpiCard } from '../../components/DashboardKpiCard.js';
import { PERIOD_LABELS } from '../../components/format.js';

export const PlatformKpiSection: React.FC<{ query: DashboardQueryState<PlatformSummary> }> = ({ query }) => {
  const { data: s, isLoading, error, refetch } = query;
  const period = s ? PERIOD_LABELS[s.period.days].toLowerCase() : '';
  const shared = { isLoading, error, onRetry: refetch };

  return (
    <section aria-label="Platform key metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
      <DashboardKpiCard
        {...shared}
        label="Total Organizations"
        icon={<Building2 className="w-5 h-5" />}
        value={s?.organizations.total}
        description={s ? `${s.organizations.createdInPeriod} created in ${period}` : ''}
      />
      <DashboardKpiCard
        {...shared}
        label="Active Organizations"
        icon={<CheckCircle2 className="w-5 h-5" />}
        value={s?.organizations.active}
        description={s ? `${s.organizations.inactive} inactive · ${s.organizations.onboarding} onboarding` : ''}
      />
      <DashboardKpiCard
        {...shared}
        label="Registered Users"
        icon={<Users className="w-5 h-5" />}
        value={s?.users.total}
        description={s ? `${s.users.createdInPeriod} joined in ${period}` : ''}
      />
      <DashboardKpiCard
        {...shared}
        label="Active Users"
        icon={<UserCheck className="w-5 h-5" />}
        value={s?.users.active}
        description={s ? `${s.users.inactive} inactive · ${s.users.platformAdministrators} platform admins` : ''}
      />
      <DashboardKpiCard
        {...shared}
        label="Departments"
        icon={<Building className="w-5 h-5" />}
        value={s?.departments.total}
        description={s ? `${s.departments.active} active` : ''}
      />
      <DashboardKpiCard
        {...shared}
        label="Module Allocations"
        icon={<Blocks className="w-5 h-5" />}
        value={s?.moduleAllocations.total}
        description={
          s ? `${s.moduleAllocations.distinctModules} modules across ${s.moduleAllocations.organizationsWithModules} organizations` : ''
        }
      />
    </section>
  );
};
