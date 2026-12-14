/**
 * Hosted-demo hardening for mockifyer-dashboard.
 *
 * When demo mode is on:
 * - Mock catalog / scenario import / global scenario mutations are read-only
 * - Per-lane scenario (and optional lane date) selection stays writable
 * - Proxy may replay but must not record new mocks (including while admin-unlocked)
 * - Optional CORS allow-list + request rate limits apply (see cors / rate-limit utils)
 * - Optional admin unlock via {@link ADMIN_TOKEN_ENV} (dashboard edits only)
 */

import { normalizeAdminToken, ADMIN_TOKEN_ENV } from './admin-unlock';

export const DEMO_MODE_ENV = 'MOCKIFYER_DASHBOARD_DEMO_MODE';
export const CLIENT_LANE_TTL_ENV = 'MOCKIFYER_CLIENT_LANE_TTL_SEC';
export const RATE_LIMIT_RPM_ENV = 'MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM';
export const CORS_ORIGINS_ENV = 'MOCKIFYER_DASHBOARD_CORS_ORIGINS';
export { ADMIN_TOKEN_ENV };

/** Default visitor-lane TTL in demo mode (2 hours). */
export const DEFAULT_DEMO_CLIENT_LANE_TTL_SEC = 60 * 60 * 2;

/** Default API rate limit when demo mode is on and RPM env is unset. */
export const DEFAULT_DEMO_RATE_LIMIT_RPM = 120;

const TRUE_FLAGS = new Set(['1', 'true', 'yes', 'on']);

export function parseEnvTruthy(raw: string | null | undefined): boolean {
  return TRUE_FLAGS.has(String(raw ?? '').trim().toLowerCase());
}

export function parsePositiveIntEnv(
  raw: string | null | undefined,
  fallback: number
): number {
  const n = Number.parseInt(String(raw ?? '').trim(), 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return n;
}

export interface DashboardDemoOptions {
  /** When true, block mock/scenario writes; allow lane scenario selection + proxy replay. */
  demoMode: boolean;
  /**
   * TTL applied to `client_scenario:{clientId}` (and refreshed on proxy touch).
   * `0` / unset outside demo = durable. Demo default: {@link DEFAULT_DEMO_CLIENT_LANE_TTL_SEC}.
   */
  clientLaneTtlSec: number;
  /** Max requests per IP per minute for `/api/*` (0 = disabled). */
  rateLimitRpm: number;
  /**
   * Allowed browser Origins (exact match). Empty = reflect `*` (dev default).
   * Comma-separated via {@link CORS_ORIGINS_ENV}.
   */
  corsOrigins: string[];
  /**
   * Shared secret for demo-mode admin unlock (cookie session or `Authorization: Bearer`).
   * Env: {@link ADMIN_TOKEN_ENV}. Unset / empty → no unlock possible (visitor-locked demo).
   * Never expose this value via API or the frontend bundle.
   */
  adminToken: string | null;
}

export function resolveDashboardDemoOptions(input?: {
  demoMode?: boolean;
  clientLaneTtlSec?: number;
  rateLimitRpm?: number;
  corsOrigins?: string[] | string;
  adminToken?: string | null;
}): DashboardDemoOptions {
  const demoMode =
    typeof input?.demoMode === 'boolean'
      ? input.demoMode
      : parseEnvTruthy(process.env[DEMO_MODE_ENV]);

  const ttlFromEnv = process.env[CLIENT_LANE_TTL_ENV];
  let clientLaneTtlSec = 0;
  if (typeof input?.clientLaneTtlSec === 'number' && input.clientLaneTtlSec >= 0) {
    clientLaneTtlSec = Math.floor(input.clientLaneTtlSec);
  } else if (ttlFromEnv != null && String(ttlFromEnv).trim() !== '') {
    clientLaneTtlSec = parsePositiveIntEnv(ttlFromEnv, demoMode ? DEFAULT_DEMO_CLIENT_LANE_TTL_SEC : 0);
  } else if (demoMode) {
    clientLaneTtlSec = DEFAULT_DEMO_CLIENT_LANE_TTL_SEC;
  }

  const rpmFromEnv = process.env[RATE_LIMIT_RPM_ENV];
  let rateLimitRpm = 0;
  if (typeof input?.rateLimitRpm === 'number' && input.rateLimitRpm >= 0) {
    rateLimitRpm = Math.floor(input.rateLimitRpm);
  } else if (rpmFromEnv != null && String(rpmFromEnv).trim() !== '') {
    rateLimitRpm = parsePositiveIntEnv(rpmFromEnv, demoMode ? DEFAULT_DEMO_RATE_LIMIT_RPM : 0);
  } else if (demoMode) {
    rateLimitRpm = DEFAULT_DEMO_RATE_LIMIT_RPM;
  }

  const corsOrigins = normalizeCorsOrigins(
    input?.corsOrigins ?? process.env[CORS_ORIGINS_ENV]
  );

  const adminToken =
    input?.adminToken !== undefined
      ? normalizeAdminToken(input.adminToken)
      : normalizeAdminToken(process.env[ADMIN_TOKEN_ENV]);

  return { demoMode, clientLaneTtlSec, rateLimitRpm, corsOrigins, adminToken };
}

export function normalizeCorsOrigins(raw: string[] | string | null | undefined): string[] {
  if (raw == null) return [];
  const parts = Array.isArray(raw) ? raw : String(raw).split(',');
  return parts
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => s !== '*');
}

/**
 * Mutating routes still allowed in demo mode (lane scenario / date only).
 * Path is the Express mount-relative path (e.g. `/api/client-lanes/foo/scenario`).
 */
export function isDemoModeAllowedMutation(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (m === 'OPTIONS' || m === 'GET' || m === 'HEAD') return true;

  const normalized = path.replace(/\/+$/, '') || '/';

  // Proxy + network ingest (apps talk here cross-origin)
  if (m === 'POST' && (normalized === '/api/proxy' || normalized.startsWith('/api/proxy/'))) {
    return true;
  }
  if (
    m === 'POST' &&
    (normalized === '/api/network-events' || normalized.startsWith('/api/network-events/'))
  ) {
    return true;
  }

  // Per-lane scenario / date selection
  if (m === 'PUT' && /\/api\/client-lanes\/[^/]+\/scenario$/.test(normalized)) {
    return true;
  }
  if (m === 'PUT' && /\/api\/client-lanes\/[^/]+\/date$/.test(normalized)) {
    return true;
  }

  return false;
}

export const DEMO_MODE_READONLY_MESSAGE =
  'Dashboard is in demo mode: mocks and global scenario edits are read-only. Switch scenarios per client lane only.';
