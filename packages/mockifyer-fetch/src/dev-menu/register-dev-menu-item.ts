import { DevSettings, Platform } from 'react-native';

/**
 * Register a React Native **Dev Menu** item (shake / Cmd+D) that opens the Mockifyer panel.
 * Uses built-in `DevSettings` only — no extra native modules.
 *
 * No-ops on web and when `DevSettings.addMenuItem` is unavailable (production builds).
 * There is no remove API; the returned disposer is a no-op for call-site symmetry.
 */
export function registerMockifyerDevMenuItem(
  open: () => void,
  label = 'Mockifyer Dev Menu'
): () => void {
  if (Platform.OS === 'web') {
    return () => undefined;
  }
  try {
    if (typeof DevSettings?.addMenuItem !== 'function') {
      return () => undefined;
    }
    DevSettings.addMenuItem(label, open);
  } catch {
    // Production / unsupported runtime
  }
  return () => undefined;
}
