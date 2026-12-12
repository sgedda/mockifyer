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
   * Falls back to `EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL` / `EXPO_PUBLIC_MOCKIFYER_PROXY_URL`
   * / `MOCKIFYER_DASHBOARD_URL` / `MOCKIFYER_PROXY_URL` when unset.
   */
  dashboardBaseUrl?: string;
  /** Alias for {@link dashboardBaseUrl}. */
  proxyBaseUrl?: string;
  /**
   * Client lane id. Falls back to `getClientId()`, then
   * `EXPO_PUBLIC_MOCKIFYER_CLIENT_ID` / `MOCKIFYER_CLIENT_ID`.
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
  onOpenChange?: (open: boolean) => void;
  /** Optional test id prefix (badge uses `${testID}-badge`, panel `${testID}-panel`). */
  testID?: string;
}
