// ==============================================================================
// PAYPULSE: UNDER DEVELOPMENT ("COMING SOON") PAGE
// Displayed for intentionally unreleased modules AFTER authentication & RBAC checks.
// File: src/features/system-state/components/UnderDevelopmentPage.tsx
// ==============================================================================

import React from 'react';
import { Compass, ArrowLeft, LayoutDashboard } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { StatusLayout } from '../../../client/components/ui/StatusPages.js';
import { Button } from '../../../client/components/ui/Button.js';

export interface UnderDevelopmentPageProps {
  featureName?: string | null;
  announcement?: string | null;
  fullScreen?: boolean;
}

export const UnderDevelopmentPage: React.FC<UnderDevelopmentPageProps> = ({
  featureName,
  announcement,
  fullScreen = false,
}) => {
  let navigate: ((to: string | number) => void) | undefined;
  try {
    navigate = useNavigate() as (to: string | number) => void;
  } catch {
    navigate = undefined;
  }

  return (
    <StatusLayout
      fullScreen={fullScreen}
      testId="under-development-page"
      icon={<Compass className="w-7 h-7" />}
      code="IN DEVELOPMENT"
      title="Coming Soon"
      description="This feature is currently being developed and is not yet available. We'll make it accessible once it is ready."
      details={
        featureName || announcement ? (
          <>
            {featureName && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#6B7280] dark:text-[#94A3B8]">Module</span>
                <span className="font-semibold text-[#111827] dark:text-[#F8FAFC] truncate">
                  {featureName}
                </span>
              </div>
            )}
            {announcement && (
              <p className="text-[#334155] dark:text-[#CBD5E1] leading-relaxed">{announcement}</p>
            )}
          </>
        ) : undefined
      }
      actions={
        navigate ? (
          <>
            <Button type="button" variant="primary" size="md" onClick={() => navigate('/dashboard')}>
              <LayoutDashboard className="w-4 h-4 mr-1.5" /> Return to Dashboard
            </Button>
            <Button type="button" variant="secondary" size="md" onClick={() => navigate(-1)}>
              <ArrowLeft className="w-4 h-4 mr-1.5" /> Go back
            </Button>
          </>
        ) : undefined
      }
    />
  );
};

export default UnderDevelopmentPage;
