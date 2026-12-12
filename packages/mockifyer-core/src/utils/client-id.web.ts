/**
 * Web-specific client ID resolution.
 *
 * Precedence:
 * 1) Explicit `config.clientId` / setup option
 * 2) URL query `?mockifyerClientId=` (runtime override; dashboard URL has no query param)
 * 3) `<meta name="mockifyer-client-id">`
 * 4) Cached `/mockifyer.config.json` `clientId` (call {@link ensureWebRuntimeConfigLoaded} first)
 * 5) `localStorage['mockifyer-client-id']`
 * 6) `process.env` (`EXPO_PUBLIC_MOCKIFYER_CLIENT_ID` / `MOCKIFYER_CLIENT_ID`) — Metro **dev** only
 *    for values inside `node_modules` (Expo production web exports do not inline them)
 * 7) Build-metadata fallback (`MOCKIFYER_CLIENT_LANE` or computed)
 */

import type { MockifyerConfig } from '../types';
import { resolveWebClientIdFromRuntimeSources } from './web-runtime-config';

function sanitizeSegment(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function firstNonEmpty(...values: Array<string | undefined | null>): string | undefined {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

/**
 * Save client ID to localStorage for persistence.
 */
export function saveClientIdToLocalStorage(clientId: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;

  try {
    window.localStorage.setItem('mockifyer-client-id', clientId);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Lane id only when set via explicit / runtime sources (no build-metadata fallback).
 * Used with strict dashboard proxy so traffic stays direct until the app selects a lane.
 */
export function resolveExplicitClientIdOnly(
  config: Pick<MockifyerConfig, 'clientId'>
): string | undefined {
  return resolveWebClientIdFromRuntimeSources(config.clientId);
}

/**
 * Resolve the logical client lane id for web builds.
 *
 * Prefer awaiting {@link ensureWebRuntimeConfigLoaded} before calling so
 * `/mockifyer.config.json` can participate.
 */
export function resolveClientId(config: MockifyerConfig): string {
  const fromRuntime = resolveWebClientIdFromRuntimeSources(config.clientId);
  if (fromRuntime) {
    // Persist URL / meta / config picks so later visits keep the lane without the param.
    if (typeof window !== 'undefined' && window.location) {
      try {
        const fromQuery = new URLSearchParams(window.location.search)
          .get('mockifyerClientId')
          ?.trim();
        if (fromQuery && fromQuery === fromRuntime) {
          saveClientIdToLocalStorage(fromQuery);
        }
      } catch {
        // ignore
      }
    }
    return fromRuntime;
  }

  const env = typeof process !== 'undefined' ? process.env : undefined;

  const precomputedLane = firstNonEmpty(env?.MOCKIFYER_CLIENT_LANE);
  if (precomputedLane) {
    return precomputedLane;
  }

  const applicationId =
    firstNonEmpty(env?.MOCKIFYER_APPLICATION_ID, env?.APP_ID, env?.APPLICATION_ID) ?? 'app';
  const market = firstNonEmpty(env?.MOCKIFYER_MARKET, env?.MARKET) ?? 'default';
  const versionName =
    firstNonEmpty(env?.MOCKIFYER_VERSION_NAME, env?.VERSION_NAME, env?.APP_VERSION) ?? '0.0.0';
  const versionCode =
    firstNonEmpty(env?.MOCKIFYER_VERSION_CODE, env?.VERSION_CODE, env?.BUILD_NUMBER) ?? '0';

  const out = [
    sanitizeSegment(applicationId),
    sanitizeSegment(market),
    sanitizeSegment(versionName),
    sanitizeSegment(versionCode),
  ]
    .filter(Boolean)
    .join('-');

  return out || 'default';
}
