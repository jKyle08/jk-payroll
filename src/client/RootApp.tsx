import React from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { DashboardLayout } from './layouts/DashboardLayout.js';
import { useAuth } from '../features/auth/hooks/use-auth.js';
import { LoginPage } from '../features/auth/components/LoginPage.js';
import { UnauthorizedPage, MaintenancePage } from './components/ui/StatusPages.js';
import { saveCurrentRoute } from './core/auth/RouteRestoration.js';
import { getTabId } from './core/persistence/TabIdentity.js';
import {
  OrganizationMain,
  OrganizationFormPage,
} from '../features/organizations/index.js';
import { OrganizationMembersMain } from '../features/organization-members/index.js';
import { StandaloneOnboardPage } from './pages/onboarding/StandaloneOnboardPage.js';
import { InvitationRegistrationPage } from '../features/auth/components/InvitationRegistrationPage.js';
import { TokenOnboardPage } from './pages/onboarding/TokenOnboardPage.js';
import { NewOrganizationPage } from './pages/organizations/NewOrganizationPage.js';
import {
  DepartmentMain,
  DepartmentFormPage,
} from '../features/departments/index.js';
import {
  RoleMain,
  RoleFormPage,
  UserRoleMain,
  UserRoleFormPage,
} from '../features/roles/index.js';
import { AuditLogMain } from '../features/audit-logs/index.js';
import {
  RolePermissionMatrixMain,
  UserPermissionOverridesMain,
} from '../features/access-control/index.js';
import { StatutoryTablesMain } from '../features/statutory/components/StatutoryTablesMain.js';
import { SuperAdminDashboard, AdminDashboard } from '../features/dashboard/index.js';
import {
  SystemAvailabilityProvider,
  SystemAvailabilityGuard,
  useSystemAvailability,
  NoModulesAvailablePage,
  UnderDevelopmentPage,
  SystemStateSkeleton,
  SystemStateErrorView,
} from '../features/system-state/index.js';
import { evaluatePermission } from '../features/access-control/hooks/use-permission.js';
import { PERMISSIONS } from '../shared/constants/permissions.js';
import { ToastContainer, Button } from './components/ui/index.js';
import { ThemeProvider } from './core/theme/ThemeContext.js';

const DepartmentCreatePage: React.FC = () => {
  const navigate = useNavigate();
  return (
    <DepartmentFormPage
      mode="create"
      onSave={async () => { navigate('/admin/departments'); }}
      onCancel={() => { navigate('/admin/departments'); }}
    />
  );
};

const DepartmentEditPage: React.FC = () => {
  const navigate = useNavigate();
  return (
    <DepartmentFormPage
      mode="edit"
      onSave={async () => { navigate('/admin/departments'); }}
      onCancel={() => { navigate('/admin/departments'); }}
    />
  );
};

/**
 * Route protection wrapper requiring active session
 */
const ProtectedDashboardLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading: isAuthLoading, authState, user, retrySessionRecovery } = useAuth();
  const { availability, isLoading, error, refetch } = useSystemAvailability();
  const location = useLocation();

  if (isAuthLoading) {
    return <SystemStateSkeleton fullScreen />;
  }

  if (authState === 'temporarily_unavailable' && !isAuthenticated) {
    return (
      <SystemStateErrorView
        fullScreen
        message="Authentication service is temporarily unavailable. Please try again."
        onRetry={() => {
          void retrySessionRecovery();
        }}
      />
    );
  }

  if (!isAuthenticated) {
    saveCurrentRoute({
      tabId: getTabId(),
      userId: user?.userId,
      tenantId: user?.tenantId,
      customPath: `${location.pathname}${location.search}`,
      reason: 'unauthenticated_route_access',
    });
    return <Navigate to="/login" replace />;
  }

  // Never flash NO_MODULES or protected content while availability is being verified
  if (isLoading && !availability) {
    return <SystemStateSkeleton fullScreen />;
  }

  // Never confuse an API failure with NO_MODULES
  if (error && !availability) {
    return <SystemStateErrorView fullScreen message={error.message} onRetry={refetch} />;
  }

  // Global platform maintenance: do not expose protected application chrome or content
  if (availability?.globalMaintenance.active) {
    return (
      <MaintenancePage
        fullScreen
        scope="platform"
        announcement={availability.globalMaintenance.announcement}
        expectedRestoration={availability.globalMaintenance.expectedRestoration}
        supportContact={availability.globalMaintenance.supportContact ?? availability.supportContact}
        onRetry={refetch}
      />
    );
  }

  // Organization-level maintenance (non-SuperAdmin)
  if (!user?.isSuperAdmin && availability?.organizationMaintenance.active) {
    return (
      <MaintenancePage
        fullScreen
        scope="organization"
        affectedService={availability.organization?.name}
        announcement={availability.organizationMaintenance.announcement}
        expectedRestoration={availability.organizationMaintenance.expectedRestoration}
        supportContact={availability.organizationMaintenance.supportContact ?? availability.supportContact}
        onRetry={refetch}
      />
    );
  }

  // Organization has zero allocated modules (non-SuperAdmin)
  if (!user?.isSuperAdmin && availability?.organization && !availability.organization.hasAllocatedModules) {
    return (
      <NoModulesAvailablePage
        fullScreen
        organizationName={availability.organization.name}
        supportContact={availability.supportContact}
        onRetry={refetch}
      />
    );
  }

  return (
    <DashboardLayout
      initialUser={user ? {
        id: user.userId,
        fullName: user.fullName,
        email: user.email,
        initials: user.fullName ? user.fullName.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase() : 'AD',
        isActive: true,
        tenantId: user.tenantId,
        tenantName: user.tenantName,
        tenantCode: user.tenantCode,
        departmentName: user.departmentName || 'General',
        role: user.isSuperAdmin ? 'Super Admin' : user.isTenantAdmin ? 'Tenant Admin' : 'Staff',
      } : undefined}
      initialPermissions={user?.effectivePermissions || []}
      initialTenantCode={user?.tenantCode || 'APEX-HLTH'}
    >
      {children}
    </DashboardLayout>
  );
};

/**
 * Route protection wrapper requiring active session but without Dashboard Chrome (Sidebar/Topbar)
 */
const ProtectedOnboardingRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading: isAuthLoading, authState, user, retrySessionRecovery } = useAuth();
  const location = useLocation();

  if (isAuthLoading) {
    return <SystemStateSkeleton fullScreen />;
  }

  if (authState === 'temporarily_unavailable' && !isAuthenticated) {
    return (
      <SystemStateErrorView
        fullScreen
        message="Authentication service is temporarily unavailable. Please try again."
        onRetry={() => {
          void retrySessionRecovery();
        }}
      />
    );
  }

  if (!isAuthenticated) {
    saveCurrentRoute({
      tabId: getTabId(),
      userId: user?.userId,
      tenantId: user?.tenantId,
      customPath: `${location.pathname}${location.search}`,
      reason: 'unauthenticated_route_access',
    });
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
};

/**
 * Resolves the default landing route for an authenticated user based on actual authorization.
 */
const DashboardHomeRedirect: React.FC = () => {
  const { isAuthenticated, isLoading: isAuthLoading, authState, user, retrySessionRecovery } = useAuth();
  if (isAuthLoading) return <SystemStateSkeleton fullScreen />;
  if (authState === 'temporarily_unavailable' && !isAuthenticated) {
    return (
      <SystemStateErrorView
        fullScreen
        message="Authentication service is temporarily unavailable. Please try again."
        onRetry={() => {
          void retrySessionRecovery();
        }}
      />
    );
  }
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (user?.isSuperAdmin === true) return <Navigate to="/super-admin/dashboard" replace />;
  if (evaluatePermission(user?.effectivePermissions || [], PERMISSIONS.ADMIN_DASHBOARD.VIEW)) {
    return <Navigate to="/admin/dashboard" replace />;
  }
  return <Navigate to="/organizations" replace />;
};

export const RootApp: React.FC = () => {
  return (
    <ThemeProvider>
      <SystemAvailabilityProvider>
      <Routes>
      {/* 1. Public Authentication Route */}
      <Route path="/login" element={<LoginPage />} />

      {/* 2. Standalone Client Onboarding Routes (No sidebar or dashboard chrome) */}
      <Route path="/onboard" element={<StandaloneOnboardPage />} />
      <Route path="/onboarding" element={<StandaloneOnboardPage />} />
      <Route path="/register" element={<InvitationRegistrationPage />} />
      <Route path="/onboarding/:token" element={<TokenOnboardPage />} />

      {/* 3. Root Entry: Navigate to authorized dashboard, otherwise /organizations or /login */}
      <Route path="/" element={<DashboardHomeRedirect />} />
      <Route path="/dashboard" element={<DashboardHomeRedirect />} />

      {/* 4. Distinct Dashboard Modules */}
      <Route
        path="/super-admin/dashboard"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="SuperAdminDashboard" superAdminOnly>
              <SuperAdminDashboard />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/dashboard"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard
              moduleCode="AdminDashboard"
              requiredPermission={PERMISSIONS.ADMIN_DASHBOARD.VIEW}
              excludeSuperAdmin
            >
              <AdminDashboard />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />

      {/* Organizations / Tenants */}
      <Route
        path="/organizations"
        element={
          <ProtectedDashboardLayout>
            <OrganizationMain />
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/organizations/new"
        element={
          <ProtectedOnboardingRoute>
            <NewOrganizationPage />
          </ProtectedOnboardingRoute>
        }
      />
      <Route
        path="/organizations/:id/edit"
        element={
          <ProtectedDashboardLayout>
            <OrganizationFormPage />
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/organizations"
        element={
          <ProtectedDashboardLayout>
            <OrganizationMain />
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/organization-members"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard>
              <OrganizationMembersMain />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />

      {/* Departments */}
      <Route
        path="/admin/departments"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="Department" requiredPermission={PERMISSIONS.DEPARTMENT.VIEW}>
              <DepartmentMain />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/departments/new"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="Department" requiredPermission={PERMISSIONS.DEPARTMENT.ADD}>
              <DepartmentCreatePage />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/departments/:id/edit"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="Department" requiredPermission={PERMISSIONS.DEPARTMENT.EDIT}>
              <DepartmentEditPage />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />

      {/* Roles & Permissions */}
      <Route
        path="/admin/roles"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="Role" requiredPermission={PERMISSIONS.ROLE.VIEW}>
              <RoleMain />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/roles/new"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="Role" requiredPermission={PERMISSIONS.ROLE.ADD}>
              <RoleFormPage />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/roles/assign"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="UserRole" requiredPermission={PERMISSIONS.USER_ROLE.ADD}>
              <UserRoleFormPage />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/roles/:id/edit"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="Role" requiredPermission={PERMISSIONS.ROLE.EDIT}>
              <RoleFormPage />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      {/* User Roles (Multiple Assigning of Users to Roles) */}
      <Route
        path="/admin/user-roles"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="UserRole" requiredPermission={PERMISSIONS.USER_ROLE.VIEW}>
              <UserRoleMain />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/user-roles/assign"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="UserRole" requiredPermission={PERMISSIONS.USER_ROLE.ADD}>
              <UserRoleFormPage />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/user-roles/new"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="UserRole" requiredPermission={PERMISSIONS.USER_ROLE.ADD}>
              <UserRoleFormPage />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/user-roles/:id/edit"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="UserRole" requiredPermission={PERMISSIONS.USER_ROLE.EDIT}>
              <UserRoleFormPage />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />

      {/* Audit Logs */}
      <Route
        path="/admin/audit-logs"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="AuditLogs">
              <AuditLogMain />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/audit"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="AuditLogs">
              <AuditLogMain />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />

      {/* Statutory & Tax Tables Configuration */}
      <Route
        path="/admin/statutory-tables"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="Organization" requiredPermission={PERMISSIONS.ORGANIZATION.VIEW}>
              <StatutoryTablesMain />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />

      {/* Role Permission Matrix & User Permission Overrides */}
      <Route
        path="/admin/permissions"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="RolePermission" requiredPermission={PERMISSIONS.ROLE_PERMISSION.VIEW}>
              <RolePermissionMatrixMain />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/admin/security/user-overrides"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="UserPermission" requiredPermission={PERMISSIONS.USER_PERMISSION.VIEW}>
              <UserPermissionOverridesMain />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />

      {/* Intentionally Unreleased Modules (Authorization enforced before Under Development) */}
      <Route
        path="/admin/profiles"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="EmployeeProfile" requiredPermission={PERMISSIONS.PROFILE.VIEW}>
              <UnderDevelopmentPage featureName="Staff Profiles" />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/payroll/compute"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="PayrollProcessing" requiredPermission={PERMISSIONS.PAYROLL_PROCESSING.VIEW}>
              <UnderDevelopmentPage featureName="Payroll Processing" />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/leaves/requests"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="RequestForLeave" requiredPermission={PERMISSIONS.REQUEST_FOR_LEAVE.VIEW}>
              <UnderDevelopmentPage featureName="Leave Requests Queue" />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/leaves/types"
        element={
          <ProtectedDashboardLayout>
            <SystemAvailabilityGuard moduleCode="TypeOfLeave" requiredPermission={PERMISSIONS.TYPE_OF_LEAVE.VIEW}>
              <UnderDevelopmentPage featureName="Leave Policies" />
            </SystemAvailabilityGuard>
          </ProtectedDashboardLayout>
        }
      />

      {/* Error & Gating Pages */}
      <Route
        path="/unauthorized"
        element={<UnauthorizedPage />}
      />
      <Route
        path="/401"
        element={<UnauthorizedPage />}
      />
      <Route
        path="/maintenance"
        element={
          <ProtectedDashboardLayout>
            <MaintenancePage />
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/no-modules"
        element={
          <ProtectedDashboardLayout>
            <NoModulesAvailablePage />
          </ProtectedDashboardLayout>
        }
      />
      <Route
        path="/under-development"
        element={
          <ProtectedDashboardLayout>
            <UnderDevelopmentPage />
          </ProtectedDashboardLayout>
        }
      />

      {/* 404 Fallback Route */}
      <Route
        path="*"
        element={
          <ProtectedDashboardLayout>
            <div className="flex flex-col items-center justify-center p-12 text-center">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                Page Not Found
              </h2>
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                The requested URL route could not be found within PayPulse.
              </p>
              <button
                type="button"
                onClick={() => window.history.back()}
                className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] active:bg-[#020617] text-white border border-[#0F172A] dark:bg-[#CBD5E1] dark:hover:bg-[#E2E8F0] dark:active:bg-[#94A3B8] dark:text-[#0F172A] dark:border-[#CBD5E1] px-4 py-2 text-sm font-semibold shadow-2xs transition-colors cursor-pointer"
              >
                Go Back
              </button>
            </div>
          </ProtectedDashboardLayout>
        }
      />
      </Routes>
      </SystemAvailabilityProvider>
      <ToastContainer />
    </ThemeProvider>
  );
};

export default RootApp;
