// ==============================================================================
// PAYPULSE: SYSTEM STATUS & FALLBACK ERROR PAGES
// Design System: Balanced Glossy Graphite
// File: src/client/components/ui/StatusPages.tsx
// ==============================================================================

import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, Wrench, ArrowLeft, LogIn, RefreshCw, Mail, Clock, Layers } from 'lucide-react';
import { Button } from './Button.js';
import { authSessionManager } from '../../core/auth/AuthSessionManager.js';
import type { MaintenanceScope } from '../../../features/system-state/types.js';

export interface StatusLayoutProps {
  icon: React.ReactNode;
  code?: string;
  title: string;
  description: string;
  /** Optional restrained metadata block (announcement, restoration window, affected service). */
  details?: React.ReactNode;
  actions?: React.ReactNode;
  fullScreen?: boolean;
  testId?: string;
}

export const StatusLayout: React.FC<StatusLayoutProps> = ({
  icon,
  code,
  title,
  description,
  details,
  actions,
  fullScreen,
  testId,
}) => (
  <div
    data-testid={testId}
    role="region"
    aria-label={title}
    className={`flex items-center justify-center px-4 py-8 ${
      fullScreen ? 'min-h-screen bg-[#FBFBFC] dark:bg-[#0B0E14]' : 'min-h-[60vh]'
    }`}
  >
    <div className="relative max-w-md w-full text-center bg-white dark:bg-[#181D2A] dark:bg-gradient-to-b dark:from-[#202637] dark:to-[#161B27] border border-[#E5E7EB] dark:border-white/10 rounded-2xl shadow-sm dark:shadow-[0_20px_48px_-8px_rgba(0,0,0,0.8),inset_0_1px_0_0_rgba(255,255,255,0.15)] p-7 sm:p-8 before:absolute before:inset-x-0 before:top-0 before:h-[1px] before:bg-gradient-to-r before:from-transparent before:via-white/20 before:to-transparent before:pointer-events-none">
      <div
        aria-hidden="true"
        className="mx-auto w-14 h-14 rounded-xl bg-[#0F172A]/5 text-[#0F172A] dark:bg-white/[0.06] dark:text-[#CBD5E1] dark:border dark:border-white/10 flex items-center justify-center mb-4"
      >
        {icon}
      </div>
      {code && (
        <div className="font-mono text-[11px] font-bold uppercase tracking-widest text-[#6B7280] dark:text-[#64748B] mb-1">
          {code}
        </div>
      )}
      <h1 className="text-xl font-semibold tracking-tight text-[#111827] dark:text-[#F8FAFC]">
        {title}
      </h1>
      <p className="mt-2 text-sm text-[#475569] dark:text-[#94A3B8] leading-relaxed">
        {description}
      </p>
      {details && (
        <div className="mt-5 text-left rounded-xl bg-[#F8FAFC] dark:bg-[#121620] border border-[#E5E7EB] dark:border-white/10 p-3.5 space-y-2 text-xs text-[#475569] dark:text-[#94A3B8]">
          {details}
        </div>
      )}
      {actions && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">{actions}</div>
      )}
    </div>
  </div>
);

export const UnauthorizedPage: React.FC = () => {
  const navigate = useNavigate();
  const handleLogin = () => {
    authSessionManager.clearSession();
    window.location.href = '/login';
  };
  return (
    <StatusLayout
      fullScreen
      testId="unauthorized-page"
      icon={<ShieldAlert className="w-7 h-7" />}
      code="ACCESS DENIED"
      title="Unauthorized"
      description="Your session has expired or you do not have permission to access this resource."
      actions={
        <>
          <Button type="button" variant="primary" size="md" onClick={handleLogin}>
            <LogIn className="w-4 h-4 mr-1.5" /> Sign in
          </Button>
          <Button type="button" variant="secondary" size="md" onClick={() => navigate(-1)}>
            <ArrowLeft className="w-4 h-4 mr-1.5" /> Go back
          </Button>
        </>
      }
    />
  );
};

export interface MaintenancePageProps {
  scope?: MaintenanceScope;
  affectedService?: string | null;
  announcement?: string | null;
  /** Displayed ONLY when explicitly configured by operators. Never invented. */
  expectedRestoration?: string | null;
  /** Displayed ONLY when explicitly configured by operators. */
  supportContact?: string | null;
  fullScreen?: boolean;
  onRetry?: () => void;
}

const SCOPE_LABELS: Record<MaintenanceScope, string> = {
  platform: 'SYSTEM MAINTENANCE',
  organization: 'WORKSPACE MAINTENANCE',
  module: 'MODULE MAINTENANCE',
};

export const MaintenancePage: React.FC<MaintenancePageProps> = ({
  scope = 'platform',
  affectedService,
  announcement,
  expectedRestoration,
  supportContact,
  fullScreen = false,
  onRetry,
}) => {
  let navigate: ((to: string | number) => void) | undefined;
  try {
    navigate = useNavigate() as (to: string | number) => void;
  } catch {
    navigate = undefined;
  }

  const hasDetails = Boolean(affectedService || announcement || expectedRestoration);
  const contactHref = supportContact
    ? supportContact.includes('@') && !supportContact.startsWith('mailto:') && !supportContact.startsWith('http')
      ? `mailto:${supportContact}`
      : supportContact
    : null;

  return (
    <StatusLayout
      fullScreen={fullScreen}
      testId="maintenance-page"
      icon={<Wrench className="w-7 h-7" />}
      code={SCOPE_LABELS[scope]}
      title="We're Under Maintenance"
      description="This service is temporarily unavailable while we perform maintenance. Please try again later."
      details={
        hasDetails ? (
          <>
            {affectedService && (
              <div className="flex items-start gap-2">
                <Layers className="w-3.5 h-3.5 mt-0.5 text-[#64748B] flex-shrink-0" />
                <span>
                  <strong className="font-semibold text-[#111827] dark:text-[#F8FAFC]">Affected service:</strong>{' '}
                  {affectedService}
                </span>
              </div>
            )}
            {announcement && (
              <p className="text-[#334155] dark:text-[#CBD5E1] leading-relaxed">{announcement}</p>
            )}
            {expectedRestoration && (
              <div className="flex items-start gap-2">
                <Clock className="w-3.5 h-3.5 mt-0.5 text-[#64748B] flex-shrink-0" />
                <span>
                  <strong className="font-semibold text-[#111827] dark:text-[#F8FAFC]">Expected restoration:</strong>{' '}
                  {expectedRestoration}
                </span>
              </div>
            )}
          </>
        ) : undefined
      }
      actions={
        <>
          {onRetry && (
            <Button type="button" variant="primary" size="md" onClick={onRetry}>
              <RefreshCw className="w-4 h-4 mr-1.5" /> Check Again
            </Button>
          )}
          {scope === 'module' && navigate && (
            <Button type="button" variant={onRetry ? 'secondary' : 'primary'} size="md" onClick={() => navigate('/dashboard')}>
              Return to Dashboard
            </Button>
          )}
          {contactHref && (
            <a
              href={contactHref}
              className="inline-flex items-center justify-center h-9 px-3.5 rounded-lg text-xs font-semibold bg-white dark:bg-[#181D2A] hover:bg-[#F8FAFC] dark:hover:bg-[#202637] text-[#334155] dark:text-[#F8FAFC] border border-[#E2E8F0] dark:border-white/10 transition-colors"
            >
              <Mail className="w-3.5 h-3.5 mr-1.5" /> Contact Support
            </a>
          )}
        </>
      }
    />
  );
};
