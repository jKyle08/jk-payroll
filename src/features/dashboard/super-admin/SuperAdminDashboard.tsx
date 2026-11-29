// ==============================================================================
// PAYPULSE: SUPER ADMIN DASHBOARD — "Platform Overview"
// Platform-wide monitoring. Rendered only for the Platform Super Admin (route guard) and
// backed exclusively by /api/super-admin/dashboard/* (backend requireSuperAdmin).
// File: src/features/dashboard/super-admin/SuperAdminDashboard.tsx
// ==============================================================================

import React, { useState } from 'react';
import { Building2, KeyRound, Shield, Users2, Plus } from 'lucide-react';
import { useAuth } from '../../auth/hooks/use-auth.js';
import { DEFAULT_DASHBOARD_PERIOD, type DashboardPeriodDays } from '../types.js';
import { usePlatformDashboard } from '../hooks/useDashboardData.js';
import { DashboardHeader } from '../components/DashboardHeader.js';
import { DashboardQuickActions, type DashboardAction } from '../components/DashboardQuickActions.js';
import { PlatformKpiSection } from './components/PlatformKpiSection.js';
import { PlatformOrganizationsSection } from './components/PlatformOrganizationsSection.js';
import { PlatformActivitySection, PlatformAnalyticsSection } from './components/PlatformAnalyticsSection.js';

const ICON = 'w-4 h-4';
// Only destinations that exist as routes today (Platform Super Admin is authorized for all).
const PLATFORM_SHORTCUTS: DashboardAction[] = [
  { id: 'new-org', label: 'New Organization', description: 'Provision a client organization', path: '/organizations/new', icon: <Plus className={ICON} /> },
  { id: 'orgs', label: 'Organization Management', description: 'Directory, modules, lifecycle', path: '/organizations', icon: <Building2 className={ICON} /> },
  { id: 'roles', label: 'Role Management', description: 'Roles and permission templates', path: '/admin/roles', icon: <Shield className={ICON} /> },
  { id: 'depts', label: 'Department Management', description: 'Hierarchy and module allocation', path: '/admin/departments', icon: <Users2 className={ICON} /> },
  { id: 'user-roles', label: 'User Role Assignment', description: 'Assign roles to users', path: '/admin/user-roles', icon: <KeyRound className={ICON} /> },
];

export const SuperAdminDashboard: React.FC = () => {
  const { user } = useAuth();
  const [days, setDays] = useState<DashboardPeriodDays>(DEFAULT_DASHBOARD_PERIOD);
  const [refreshToken, setRefreshToken] = useState(0);
  const [orgPage, setOrgPage] = useState(1);
  const [orgPageSize, setOrgPageSize] = useState(5);
  const [activityOffset, setActivityOffset] = useState(0);

  const data = usePlatformDashboard(
    days,
    refreshToken,
    { limit: orgPageSize, offset: (orgPage - 1) * orgPageSize },
    { limit: 8, offset: activityOffset }
  );
  const isRefreshing = Object.values(data).some((q) => q.isFetching);
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  return (
    <div className="space-y-6 pb-12 text-[#111827] dark:text-[#F8FAFC] font-sans" data-testid="super-admin-dashboard">
      <DashboardHeader
        breadcrumb="Platform Overview"
        title="Platform Overview"
        subtitle="Monitor organizations, users, modules, and platform-wide activity."
        identity={
          <>
            <span>
              Signed in as <strong className="font-semibold text-[#111827] dark:text-[#F8FAFC]">{user?.fullName ?? 'Platform Administrator'}</strong>
            </span>
            <span className="text-[#CBD5E1] dark:text-white/20">•</span>
            <span>{today}</span>
          </>
        }
        days={days}
        onDaysChange={setDays}
        onRefresh={() => setRefreshToken((n) => n + 1)}
        isRefreshing={isRefreshing}
      />

      <PlatformKpiSection query={data.summary} />

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <div className="xl:col-span-2 space-y-6 min-w-0">
          <PlatformOrganizationsSection
            query={data.organizations}
            page={orgPage}
            pageSize={orgPageSize}
            onPageChange={setOrgPage}
            onPageSizeChange={(size) => {
              setOrgPageSize(size);
              setOrgPage(1);
            }}
          />
          <PlatformAnalyticsSection query={data.analytics} />
        </div>
        <div className="space-y-6 min-w-0">
          <DashboardQuickActions title="Platform Shortcuts" actions={PLATFORM_SHORTCUTS} />
          <PlatformActivitySection query={data.activity} onPageChange={setActivityOffset} />
        </div>
      </div>
    </div>
  );
};

export default SuperAdminDashboard;
