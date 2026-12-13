/**
 * Native (iOS/Android) client ID resolution.
 *
 * Precedence (hosted / Expo APK demos):
 * 1) `config.clientId` (explicit option from `setupMockifyerForReactNative` / config)
 * 2) `EXPO_PUBLIC_MOCKIFYER_CLIENT_ID` (static access — Expo inlines only this form)
 * 3) `MOCKIFYER_CLIENT_ID` and the rest of the shared build-metadata fallbacks
 *
 * Launch-argument lanes are applied later in setup (E2E) and still win when present.
 */

import type { MockifyerConfig } from '../types';
import { ENV_VARS } from '../types';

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
 * Expo only inlines `EXPO_PUBLIC_*` when accessed as a static `process.env.EXPO_PUBLIC_…` member.
 * Do not refactor this to a dynamic key or shared env-map lookup.
 */
function readExpoPublicClientId(): string | undefined {
  if (typeof process === 'undefined' || !process.env) {
    return undefined;
  }
  return firstNonEmpty(process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID);
}

/**
 * Lane id only when set via explicit sources (no build-metadata fallback).
 * Used with strict dashboard proxy so traffic stays direct until the app selects a lane.
 */
export function resolveExplicitClientIdOnly(
  config: Pick<MockifyerConfig, 'clientId'>
): string | undefined {
  const env = typeof process !== 'undefined' ? process.env : undefined;
  return firstNonEmpty(
    config.clientId,
    readExpoPublicClientId(),
    env?.[ENV_VARS.MOCK_CLIENT_ID]
  );
}

/**
 * Resolve the logical client lane id for React Native / Expo native builds.
 */
export function resolveClientId(config: MockifyerConfig): string {
  const env = typeof process !== 'undefined' ? process.env : (undefined as any);

  const explicit = firstNonEmpty(
    config.clientId,
    readExpoPublicClientId(),
    env?.[ENV_VARS.MOCK_CLIENT_ID]
  );
  if (explicit) {
    return explicit;
  }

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
