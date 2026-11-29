// ==============================================================================
// PAYPULSE: SYSTEM STATE FEATURE BARREL EXPORTS
// File: src/features/system-state/index.ts
// ==============================================================================

export {
  MaintenancePage,
  UnauthorizedPage,
  StatusLayout,
  type MaintenancePageProps,
  type StatusLayoutProps,
} from '../../client/components/ui/StatusPages.js';
export {
  NoModulesAvailablePage,
  type NoModulesAvailablePageProps,
} from './components/NoModulesAvailablePage.js';
export {
  UnderDevelopmentPage,
  type UnderDevelopmentPageProps,
} from './components/UnderDevelopmentPage.js';
export { SystemStateSkeleton, SystemStateErrorView } from './components/SystemStateSkeleton.js';
export {
  SystemAvailabilityGuard,
  type SystemAvailabilityGuardProps,
} from './components/SystemAvailabilityGuard.js';
export {
  SystemAvailabilityProvider,
  useSystemAvailability,
  type SystemAvailabilityContextValue,
} from './hooks/useSystemAvailability.js';
export {
  resolveSystemState,
  type ResolveSystemStateInput,
  type ResolvedSystemState,
} from './resolveSystemState.js';
export {
  fetchSystemAvailability,
  fetchPublicSystemStatus,
} from './services/systemAvailability.client.js';
export * from './types.js';
