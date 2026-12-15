/**
 * Optional custom row in the Mockifyer in-app dev menu.
 * Provide `onPress` for a button, or `value` + `onValueChange` for a toggle.
 */
export interface MockifyerDevMenuExtraItem {
  /** Stable key when the label is not unique. */
  id?: string;
  label: string;
  hint?: string;
  disabled?: boolean;
  /** Button action (ignored when `onValueChange` is set). */
  onPress?: () => void | Promise<void>;
  /** Toggle value — when set with `onValueChange`, renders a Switch. */
  value?: boolean;
  onValueChange?: (next: boolean) => void | Promise<void>;
}

export type MockifyerDevMenuBadgeGesture = 'tap' | 'longPress';

export type MockifyerDevMenuBadgePosition =
  | 'bottom-right'
  | 'bottom-left'
  | 'top-right'
  | 'top-left';

/** Optional color overrides for the floating scenario badge. */
export interface MockifyerDevMenuScenarioBadgeColors {
  backgroundColor?: string;
  textColor?: string;
  borderColor?: string;
}

/**
 * Imperative handle for {@link MockifyerDevMenu} (`ref.open()` / `close()` / `refresh()`).
 */
export interface MockifyerDevMenuHandle {
  open: () => void;
  close: () => void;
  toggle: () => void;
  refresh: () => Promise<void>;
}

export interface MockifyerDevMenuProps {
  /**
   * Hosted dashboard origin (same as `proxyBaseUrl` / `dashboardBaseUrl` in setup).
   * Falls back to `<meta name="mockifyer-dashboard-url">`, `/mockifyer.config.json`,
   * `localStorage['mockifyer-dashboard-url']`, then env (`EXPO_PUBLIC_*` / `MOCKIFYER_*`).
   * Env alone is not enough in Expo **production web exports** (`EXPO_PUBLIC_*` is not
   * inlined for `node_modules`). There is no query-param fallback for the dashboard URL.
   */
  dashboardBaseUrl?: string;
  /** Alias for {@link dashboardBaseUrl}. */
  proxyBaseUrl?: string;
  /**
   * Client lane id. Falls back to `getClientId()`, `?mockifyerClientId=`,
   * `<meta name="mockifyer-client-id">`, `/mockifyer.config.json`, localStorage, then env.
   */
  clientId?: string;
  /** Optional accessor used when `clientId` prop is omitted. */
  getClientId?: () => string | undefined;
  /** Optional writer after the user changes the lane id field. */
  setClientId?: (lane: string) => void;
  /** Show the floating badge (default `true`). Hide and use `ref.open()` instead. */
  badgeVisible?: boolean;
  /** Badge open gesture (default `longPress`). */
  badgeGesture?: MockifyerDevMenuBadgeGesture;
  /** Short badge label (default `M`). */
  badgeLabel?: string;
  badgePosition?: MockifyerDevMenuBadgePosition;
  /** Start with the panel open. */
  initiallyOpen?: boolean;
  /** App-specific settings rows appended below Mockifyer controls. */
  extraItems?: MockifyerDevMenuExtraItem[];
  /**
   * When `true`, hide the dashboard deep-link footer text and the
   * “Open lane settings” button (useful for public demos). Default `false`
   * keeps today’s behaviour. The panel still uses `dashboardBaseUrl` for API
   * calls; only rendered / linked URL UI is suppressed.
   */
  hideDashboardUrl?: boolean;
  /**
   * Opt-in floating pill showing the effective scenario for this client
   * (lane assignment when set, else global when fallback applies, else
   * “Real data”). When a simulated clock is active and differs from wall
   * time, appends a compact date (e.g. `jetlag · 19 Jan 2027 05:40`).
   * Default `false` — existing apps are unchanged. Tap opens the Dev Menu.
   * Polls the dashboard while mounted so the label stays fresh.
   */
  showScenarioBadge?: boolean;
  /**
   * Corner for the scenario badge (default `top-left`, safe-area inset).
   * Prefer a different corner from {@link badgePosition} so the two do not overlap.
   */
  scenarioBadgePosition?: MockifyerDevMenuBadgePosition;
  /**
   * Optional color overrides when a scenario is active (default: bright amber
   * background + dark text).
   */
  scenarioBadgeActiveColors?: MockifyerDevMenuScenarioBadgeColors;
  /**
   * Optional color overrides for “Real data” (default: calm deep green + light text).
   */
  scenarioBadgeRealDataColors?: MockifyerDevMenuScenarioBadgeColors;
  onOpenChange?: (open: boolean) => void;
  /** Optional test id prefix (badge uses `${testID}-badge`, panel `${testID}-panel`). */
  testID?: string;
}
