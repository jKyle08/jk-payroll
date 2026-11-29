// ==============================================================================
// PAYPULSE: SYSTEM STATE SKELETON & ERROR FALLBACK
// Prevents premature flashing of NoModulesAvailablePage or restricted content while
// module availability and permissions are being resolved.
// File: src/features/system-state/components/SystemStateSkeleton.tsx
// ==============================================================================

import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Skeleton } from '../../../client/components/ui/Skeleton.js';
import { StatusLayout } from '../../../client/components/ui/StatusPages.js';
import { Button } from '../../../client/components/ui/Button.js';

export const SystemStateSkeleton: React.FC<{ fullScreen?: boolean }> = ({ fullScreen = false }) => (
  <div
    role="status"
    aria-label="Checking module availability"
    data-testid="system-state-skeleton"
    className={`flex items-center justify-center px-4 py-8 ${
      fullScreen ? 'min-h-screen bg-[#FBFBFC] dark:bg-[#0B0E14]' : 'min-h-[60vh]'
    }`}
  >
    <div className="max-w-md w-full bg-white dark:bg-[#181D2A] border border-[#E5E7EB] dark:border-white/10 rounded-2xl p-7 sm:p-8 flex flex-col items-center">
      <Skeleton className="w-14 h-14 rounded-xl mb-4" />
      <Skeleton className="h-3 w-28 mb-2" />
      <Skeleton className="h-6 w-48 mb-3" />
      <Skeleton className="h-3.5 w-full mb-1.5" />
      <Skeleton className="h-3.5 w-5/6 mb-6" />
      <div className="flex items-center gap-2.5">
        <Skeleton className="h-9 w-32 rounded-lg" />
        <Skeleton className="h-9 w-24 rounded-lg" />
      </div>
    </div>
  </div>
);

export const SystemStateErrorView: React.FC<{
  message?: string;
  onRetry: () => void;
  fullScreen?: boolean;
}> = ({ message, onRetry, fullScreen = false }) => (
  <StatusLayout
    fullScreen={fullScreen}
    testId="system-state-error"
    icon={<AlertCircle className="w-7 h-7" />}
    code="CONNECTION ERROR"
    title="Unable to Verify Availability"
    description={
      message ||
      'We could not verify your organization module availability right now. Please try again.'
    }
    actions={
      <Button type="button" variant="primary" size="md" onClick={onRetry}>
        <RefreshCw className="w-4 h-4 mr-1.5" /> Retry
      </Button>
    }
  />
);
