import { Platform } from 'react-native';

export type MockifyerBackend = 'hybrid' | 'redis';

/** Trim; empty string is treated as unset. */
export function nonemptyEnv(value: string | undefined): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * Dynamic lookup for non-EXPO_PUBLIC keys (METRO_PORT, MOCKIFYER_*).
 * Do not use this for EXPO_PUBLIC_* — Expo only inlines static
 * `process.env.EXPO_PUBLIC_X` via expo/virtual/env on native.
 */
export function readEnv(key: string): string | undefined {
  if (typeof process === 'undefined' || !process.env) {
    return undefined;
  }
  return nonemptyEnv(process.env[key]);
}

export function defaultDashboardOrigin(): string {
  return Platform.OS === 'android' ? 'http://10.0.2.2:3002' : 'http://localhost:3002';
}

export function resolveDashboardBaseUrl(): string {
  return (
    nonemptyEnv(process.env.EXPO_PUBLIC_MOCKIFYER_PROXY_URL) ??
    nonemptyEnv(process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL) ??
    defaultDashboardOrigin()
  );
}

export function resolveMetroOrigin(): string {
  const port = readEnv('METRO_PORT') ?? '8081';
  return Platform.OS === 'android' ? `http://10.0.2.2:${port}` : `http://localhost:${port}`;
}

export function resolveDefaultClientId(): string {
  return (
    nonemptyEnv(process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID) ??
    readEnv('MOCKIFYER_CLIENT_ID') ??
    'wanderweird-demo'
  );
}

export function resolveBackend(): MockifyerBackend {
  const raw = nonemptyEnv(process.env.EXPO_PUBLIC_MOCKIFYER_BACKEND)?.toLowerCase();
  if (raw === 'redis' || raw === 'proxy' || raw === 'dashboard') {
    return 'redis';
  }
  return 'hybrid';
}
