/**
 * Opt-in React Native / Expo in-app Mockifyer controls for **hosted dashboard client lanes**.
 *
 * ```ts
 * import { MockifyerDevMenu } from '@sgedda/mockifyer-fetch/dev-menu';
 * ```
 *
 * Keep this import off Node / web entry points so `react-native` stays out of those bundles.
 */

export { MockifyerDevMenu } from './MockifyerDevMenu';
export { registerMockifyerDevMenuItem } from './register-dev-menu-item';
export {
  DEMO_MODE_FORBIDDEN_HINT,
  DevMenuApiError,
  loadLaneDevMenuSnapshot,
  resolveDevMenuClientId,
  resolveDevMenuDashboardBaseUrl,
  setLaneFixedDate,
  setLaneScenario,
} from './api';
export type { DevMenuApiOptions, LaneDevMenuSnapshot } from './api';
export { clientLaneSettingsUrl, dateConfigUrl, CLIENT_LANES_SECTION_ID } from './urls';
export { shouldShowDashboardUrlUi } from './dashboard-url-visibility';
export {
  REAL_DATA_BADGE_LABEL,
  DEFAULT_SCENARIO_BADGE_ACTIVE_COLORS,
  DEFAULT_SCENARIO_BADGE_REAL_DATA_COLORS,
  formatCompactSimulatedDate,
  formatScenarioBadgeLabel,
  resolveEffectiveClientScenario,
  resolveScenarioBadgeColors,
  resolveSimulatedBadgeDateIso,
} from './scenario-badge-label';
export type {
  ResolvedScenarioBadgeColors,
  ScenarioBadgeColors,
} from './scenario-badge-label';
export { toIsoFixedDate, shiftCalendarDays } from './to-iso-fixed-date';
export type {
  MockifyerDevMenuBadgeGesture,
  MockifyerDevMenuBadgePosition,
  MockifyerDevMenuExtraItem,
  MockifyerDevMenuHandle,
  MockifyerDevMenuProps,
  MockifyerDevMenuScenarioBadgeColors,
} from './types';
