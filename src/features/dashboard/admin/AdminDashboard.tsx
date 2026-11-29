// ==============================================================================
// PAYPULSE: ADMIN DASHBOARD — "Organization Overview"
// Organization-level operational overview scoped to the user's organization & department
// boundaries. Every section and quick action is gated by actual permissions; backend endpoints
// independently enforce the same permissions and return 403 if queried directly without rights.
// File: src/features/dashboard/admin/AdminDashboard.tsx
// ==============================================================================

import React, { useMemo, useState } from 'react';
import { Building, Building2, FileCheck2, KeyRound, Plus, Shield } from 'lucide-react';
import { useAuth } from '../../auth/hooks/use-auth.js';
import { usePermission } from '../../access-control/hooks/use-permission.js';
import { PERMISSIONS } from '../../../shared/constants/permissions.js';
import { DEFAULT_DASHBOARD_PERIOD, type DashboardPeriodDays } from '../types.js';
import { useAdminDashboard, type AdminSectionHints } from '../hooks/useDashboardData.js';
import { DashboardHeader } from '../components/DashboardHeader.js';
import { DashboardQuickActions, type DashboardAction } from '../components/DashboardQuickActions.js';
import { AdminKpiSection } from './components/AdminKpiSection.js';
import { AdminWorkforceSection } from './components/AdminWorkforceSection.js';
import { AdminDepartmentsSection } from './components/AdminDepartmentsSection.js';
import { AdminActivitySection, AdminPayrollSection } from './components/AdminPayrollAndActivity.js';

const ICON = 'w-4 h-4';

export const AdminDashboard: React.FC = () => {
  const { user } = useAuth();
  const { hasPermission } = usePermission(user?.effectivePermissions || []);
  const [days, setDays] = useState<DashboardPeriodDays>(DEFAULT_DASHBOARD_PERIOD);
  const [refreshToken, setRefreshToken] = useState(0);
  const [activityOffset, setActivityOffset] = useState(0);

  const hints: AdminSectionHints = useMemo(
    () => ({
      workforce: hasPermission(PERMISSIONS.PROFILE.VIEW) || hasPermission('EmployeeProfile.View'),
      departments: hasPermission(PERMISSIONS.DEPARTMENT.VIEW),
      payroll: hasPermission(PERMISSIONS.PAYROLL_PROCESSING.VIEW),
      activity: Boolean(user?.isOrganizationOwner) || hasPermission(PERMISSIONS.AUDIT_LOGS.VIEW),
    }),
    [hasPermission, user?.isOrganizationOwner]
  );

  const data = useAdminDashboard(days, refreshToken, hints, { limit: 8, offset: activityOffset });
  const isRefreshing = Object.values(data).some((q) => q.isFetching);

  // Use authoritative server-returned capabilities once summary resolves, falling back to client hints during initial load.
  const caps = data.summary.data?.capabilities ?? hints;

  // Quick actions strictly filtered by actual permissions & existing routes, following New/Add/Assign conventions.
  const quickActions = useMemo<DashboardAction[]>(() => {
    const actions: DashboardAction[] = [];
    if (hasPermission(PERMISSIONS.DEPARTMENT.ADD)) {
      actions.push({
        id: 'new-department',
        label: 'New Department',
        description: 'Create an organizational unit',
        path: '/admin/departments/new',
        icon: <Plus className={ICON} />,
      });
    }
    if (hasPermission(PERMISSIONS.ROLE.ADD)) {
      actions.push({
        id: 'new-role',
        label: 'New Role',
        description: 'Define a custom access role',
        path: '/admin/roles/new',
        icon: <Shield className={ICON} />,
      });
    }
    if (hasPermission(PERMISSIONS.USER_ROLE.ADD)) {
      actions.push({
        id: 'assign-role',
        label: 'Assign User Role',
        description: 'Grant roles to organization members',
        path: '/admin/user-roles/assign',
        icon: <KeyRound className={ICON} />,
      });
    }
    if (hasPermission(PERMISSIONS.DEPARTMENT.VIEW)) {
      actions.push({
        id: 'manage-departments',
        label: 'Manage Departments',
        description: 'View hierarchy and department modules',
        path: '/admin/departments',
        icon: <Building className={ICON} />,
      });
    }
    if (user?.tenantId && (hasPermission(PERMISSIONS.ORGANIZATION.EDIT) || user.isTenantAdmin)) {
      actions.push({
        id: 'manage-organization',
        label: 'Manage Organization',
        description: 'Organization profile and settings',
        path: `/organizations/${encodeURIComponent(user.tenantId)}/edit`,
        icon: <Building2 className={ICON} />,
      });
    }
    if (caps.activity) {
      actions.push({
        id: 'audit-logs',
        label: 'View Audit Logs',
        description: 'Inspect organization audit trail',
        path: '/admin/audit-logs',
        icon: <FileCheck2 className={ICON} />,
      });
    }
    return actions;
  }, [hasPermission, user?.tenantId, user?.isTenantAdmin, caps.activity]);

  const orgName = data.summary.data?.organization.name ?? user?.tenantName ?? 'Organization';
  const orgCode = data.summary.data?.organization.code ?? user?.tenantCode;
  const scopeLabel = data.summary.data?.scope
    ? data.summary.data.scope.organizationWide
      ? 'Organization-wide scope'
      : `Department scope: ${data.summary.data.scope.departmentName ?? 'Assigned unit'}`
    : user?.departmentName
      ? `Department: ${user.departmentName}`
      : null;

  const hasAnySection = caps.workforce || caps.departments || caps.payroll || caps.activity;

  return (
    <div className="space-y-6 pb-12 text-[#111827] dark:text-[#F8FAFC] font-sans" data-testid="admin-dashboard">
      <DashboardHeader
        breadcrumb="Organization Overview"
        title="Organization Overview"
        subtitle="Monitor your organization's workforce, departments, and operational activities."
        identity={
          <>
            <span>
              <strong className="font-semibold text-[#111827] dark:text-[#F8FAFC]">{orgName}</strong>
              {orgCode && <span className="ml-1.5 font-mono text-[11px] text-[#6B7280] dark:text-[#94A3B8]">({orgCode})</span>}
            </span>
            {scopeLabel && (
              <>
                <span className="text-[#CBD5E1] dark:text-white/20">•</span>
                <span>{scopeLabel}</span>
              </>
            )}
          </>
        }
        days={days}
        onDaysChange={setDays}
        onRefresh={() => setRefreshToken((n) => n + 1)}
        isRefreshing={isRefreshing}
      />

      <AdminKpiSection query={data.summary} hints={hints} />

      {!hasAnySection && !data.summary.isLoading ? (
        <div className="p-8 rounded-2xl bg-white dark:bg-[#181D2A] border border-[#E5E7EB] dark:border-white/10 text-center">
          <p className="text-sm font-semibold text-[#111827] dark:text-[#F8FAFC]">No dashboard sections available</p>
          <p className="mt-1 text-xs text-[#6B7280] dark:text-[#94A3B8]">
            You have access to the Admin Dashboard, but no underlying workforce, department, payroll, or audit permissions are currently granted.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
          <div className="xl:col-span-2 space-y-6 min-w-0">
            {caps.departments && <AdminDepartmentsSection query={data.departments} />}
            {caps.workforce && <AdminWorkforceSection query={data.workforce} />}
          </div>
          <div className="space-y-6 min-w-0">
            <DashboardQuickActions title="Quick Actions" actions={quickActions} />
            {caps.payroll && <AdminPayrollSection query={data.payroll} />}
            {caps.activity && <AdminActivitySection query={data.activity} onPageChange={setActivityOffset} />}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminDashboard;
