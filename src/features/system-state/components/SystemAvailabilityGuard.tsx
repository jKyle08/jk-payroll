// ==============================================================================
// PAYPULSE: CENTRALIZED SYSTEM AVAILABILITY ROUTE GUARD
// File: src/features/system-state/components/SystemAvailabilityGuard.tsx
// ==============================================================================

import React from 'react';
import { useAuth } from '../../auth/hooks/use-auth.js';
import { MaintenancePage, UnauthorizedPage } from '../../../client/components/ui/StatusPages.js';
import { useSystemAvailability } from '../hooks/useSystemAvailability.js';
import { resolveSystemState } from '../resolveSystemState.js';
import { NoModulesAvailablePage } from './NoModulesAvailablePage.js';
import { UnderDevelopmentPage } from './UnderDevelopmentPage.js';
import { SystemStateErrorView, SystemStateSkeleton } from './SystemStateSkeleton.js';

export interface SystemAvailabilityGuardProps {
  moduleCode?: string;
  requiredPermission?: string;
  superAdminOnly?: boolean;
  excludeSuperAdmin?: boolean;
  children: React.ReactNode;
}

export const SystemAvailabilityGuard: React.FC<SystemAvailabilityGuardProps> = ({
  moduleCode,
  requiredPermission,
  superAdminOnly = false,
  excludeSuperAdmin = false,
  children,
}) => {
  const { isAuthenticated, user } = useAuth();
  const { availability, isLoading, error, refetch } = useSystemAvailability();

  const resolved = resolveSystemState({
    isAuthenticated,
    isSuperAdmin: user?.isSuperAdmin === true,
    effectivePermissions: user?.effectivePermissions || [],
    isLoading,
    error,
    availability,
    moduleCode,
    requiredPermission,
    superAdminOnly,
    excludeSuperAdmin,
  });

  switch (resolved.state) {
    case 'LOADING':
      return <SystemStateSkeleton />;
    case 'ERROR':
      return <SystemStateErrorView message={error?.message} onRetry={refetch} />;
    case 'MAINTENANCE':
      return (
        <MaintenancePage
          scope={resolved.maintenance?.scope ?? 'platform'}
          affectedService={resolved.maintenance?.affectedService}
          announcement={resolved.maintenance?.announcement}
          expectedRestoration={resolved.maintenance?.expectedRestoration}
          supportContact={resolved.supportContact}
          onRetry={refetch}
        />
      );
    case 'NO_MODULES':
      return (
        <NoModulesAvailablePage
          organizationName={resolved.organizationName}
          supportContact={resolved.supportContact}
          onRetry={refetch}
        />
      );
    case 'UNAUTHORIZED':
      return <UnauthorizedPage />;
    case 'UNDER_DEVELOPMENT':
      return (
        <UnderDevelopmentPage
          featureName={resolved.featureName}
          announcement={resolved.announcement}
        />
      );
    case 'AVAILABLE':
    default:
      return <>{children}</>;
  }
};

export default SystemAvailabilityGuard;
