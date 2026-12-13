// ==============================================================================
// PAYPULSE: NO MODULES AVAILABLE PAGE
// Displayed ONLY when the authenticated organization has zero allocated modules.
// Never shown for permission denials, loading states, or API failures.
// File: src/features/system-state/components/NoModulesAvailablePage.tsx
// ==============================================================================

import React from 'react';
import { PackageX, Home, Mail, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { StatusLayout } from '../../../client/components/ui/StatusPages.js';
import { Button } from '../../../client/components/ui/Button.js';

export interface NoModulesAvailablePageProps {
  organizationName?: string | null;
  /** Rendered ONLY when an actual support/admin contact is configured. */
  supportContact?: string | null;
  onRetry?: () => void;
  fullScreen?: boolean;
}

export const NoModulesAvailablePage: React.FC<NoModulesAvailablePageProps> = ({
  organizationName,
  supportContact,
  onRetry,
  fullScreen = false,
}) => {
  let navigate: ((to: string) => void) | undefined;
  try {
    navigate = useNavigate();
  } catch {
    navigate = undefined;
  }

  const contactHref = supportContact
    ? supportContact.includes('@') && !supportContact.startsWith('mailto:') && !supportContact.startsWith('http')
      ? `mailto:${supportContact}`
      : supportContact
    : null;

  return (
    <StatusLayout
      fullScreen={fullScreen}
      testId="no-modules-available-page"
      icon={<PackageX className="w-7 h-7" />}
      code="MODULE ALLOCATION"
      title="No Modules Available"
      description="Your organization does not currently have any modules enabled. Please contact your Platform Administrator to configure your organization's available modules."
      details={
        organizationName ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6B7280] dark:text-[#94A3B8]">Organization</span>
            <span className="font-semibold text-[#111827] dark:text-[#F8FAFC] truncate">
              {organizationName}
            </span>
          </div>
        ) : undefined
      }
      actions={
        <>
          {onRetry && (
            <Button type="button" variant="primary" size="md" onClick={onRetry}>
              <RefreshCw className="w-4 h-4 mr-1.5" /> Refresh Status
            </Button>
          )}
          {navigate && (
            <Button
              type="button"
              variant={onRetry ? 'secondary' : 'primary'}
              size="md"
              onClick={() => navigate('/')}
            >
              <Home className="w-4 h-4 mr-1.5" /> Return to Home
            </Button>
          )}
          {contactHref && (
            <a
              href={contactHref}
              className="inline-flex items-center justify-center h-9 px-3.5 rounded-lg text-xs font-semibold bg-white dark:bg-[#181D2A] hover:bg-[#F8FAFC] dark:hover:bg-[#202637] text-[#334155] dark:text-[#F8FAFC] border border-[#E2E8F0] dark:border-white/10 transition-colors"
            >
              <Mail className="w-3.5 h-3.5 mr-1.5" /> Contact Administrator
            </a>
          )}
        </>
      }
    />
  );
};

export default NoModulesAvailablePage;
