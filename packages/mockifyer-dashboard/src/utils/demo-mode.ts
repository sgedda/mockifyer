/**
 * Hosted-demo hardening for mockifyer-dashboard.
 *
 * When demo mode is on:
 * - Anyone may edit mocks / scenarios (and related catalog UI APIs)
 * - Proxy may replay but must not record new mocks
 * - Proxy config (recording / upstream allow) stays blocked
 * - Optional CORS allow-list + request rate limits apply
 * - Manual DEMO_RESET_PATH restores a startup snapshot of mock data
 */

export const DEMO_MODE_ENV = 'MOCKIFYER_DASHBOARD_DEMO_MODE';
export const CLIENT_LANE_TTL_ENV = 'MOCKIFYER_CLIENT_LANE_TTL_SEC';
export const RATE_LIMIT_RPM_ENV = 'MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM';
export const CORS_ORIGINS_ENV = 'MOCKIFYER_DASHBOARD_CORS_ORIGINS';

/** Default visitor-lane TTL in demo mode (2 hours). */
export const DEFAULT_DEMO_CLIENT_LANE_TTL_SEC = 60 * 60 * 2;

/** Default API rate limit when demo mode is on and RPM env is unset. */
export const DEFAULT_DEMO_RATE_LIMIT_RPM = 120;

/** Mount-relative path for manual demo data reset. */
export const DEMO_RESET_PATH = '/api/demo/reset';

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
  /**
   * Hosted demo: editable mocks/scenarios; proxy recording stays off;
   * dangerous config mutations blocked. Env: DEMO_MODE_ENV.
   */
  demoMode: boolean;
  /**
   * TTL applied to `client_scenario:{clientId}` (and refreshed on proxy touch).
   * `0` / unset outside demo = durable. Demo default: DEFAULT_DEMO_CLIENT_LANE_TTL_SEC.
   */
  clientLaneTtlSec: number;
  /** Max requests per IP per minute for `/api/*` (0 = disabled). */
  rateLimitRpm: number;
  /**
   * Allowed browser Origins (exact match). Empty = reflect `*` (dev default).
   * Comma-separated via CORS_ORIGINS_ENV.
   */
  corsOrigins: string[];
}

export function resolveDashboardDemoOptions(input?: {
  demoMode?: boolean;
  clientLaneTtlSec?: number;
  rateLimitRpm?: number;
  corsOrigins?: string[] | string;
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

  return { demoMode, clientLaneTtlSec, rateLimitRpm, corsOrigins };
}

export function normalizeCorsOrigins(raw: string[] | string | null | undefined): string[] {
  if (raw == null) return [];
  const parts = Array.isArray(raw) ? raw : String(raw).split(',');
  return parts
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => s !== '*');
}

function pathStartsWith(normalized: string, prefix: string): boolean {
  return normalized === prefix || normalized.startsWith(`${prefix}/`);
}

/**
 * Routes that perform a server-side fetch of a stored or imported URL and may
 * persist the body. Demo mode must not expose these: scenario import can plant
 * any request URL, and these handlers do not use the proxy upstream allow-list.
 */
export function isDemoModeUpstreamFetchPath(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (m !== 'POST') return false;
  const normalized = path.replace(/\/+$/, '') || '/';
  if (normalized.endsWith('/refresh-from-live')) return true;
  return (
    normalized === '/api/drift/check' ||
    normalized === '/api/drift/accept' ||
    normalized === '/api/drift/accept-all-warnings'
  );
}

/**
 * Mutating routes allowed in demo mode.
 * Path is the Express mount-relative path (e.g. `/api/scenario-config/set`).
 *
 * Allowed: mock/scenario catalog edits, lanes, date config, overrides, favorites,
 * fixture pool, drift snooze/ignore-field, proxy/network ingest, domain-path-rules
 * (harden only — see demo-upstream-harden.ts), and manual demo reset.
 * Blocked: proxy-config (recording / scenario allowUpstream), network-events
 * config/clear, memory wipe, atlas admin deletes, and any route that fetches an
 * upstream URL and can write that body back (`refresh-from-live`, drift check/accept).
 *
 * Domain-path / import upstream policy: demo mode may only add or tighten
 * allowUpstream:false blocks; removals and false→true flips are refused while
 * the rest of the request still applies (see demo-upstream-harden.ts).
 */
export function isDemoModeAllowedMutation(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (m === 'OPTIONS' || m === 'GET' || m === 'HEAD') return true;

  const normalized = path.replace(/\/+$/, '') || '/';

  if (isDemoModeUpstreamFetchPath(m, normalized)) {
    return false;
  }

  if (m === 'POST' && normalized === DEMO_RESET_PATH) {
    return true;
  }

  if (m === 'POST' && pathStartsWith(normalized, '/api/proxy')) {
    if (pathStartsWith(normalized, '/api/proxy-config')) {
      return false;
    }
    return true;
  }

  if (m === 'POST' && normalized === '/api/network-events') {
    return true;
  }

  if (pathStartsWith(normalized, '/api/scenario-config')) {
    return true;
  }
  if (pathStartsWith(normalized, '/api/date-config')) {
    return true;
  }
  if (pathStartsWith(normalized, '/api/mocks')) {
    return true;
  }
  if (pathStartsWith(normalized, '/api/client-lanes')) {
    return true;
  }
  if (pathStartsWith(normalized, '/api/favorites')) {
    return true;
  }
  if (pathStartsWith(normalized, '/api/override-groups')) {
    return true;
  }
  if (pathStartsWith(normalized, '/api/override-sets')) {
    return true;
  }
  if (pathStartsWith(normalized, '/api/fixture-pool')) {
    return true;
  }
  if (pathStartsWith(normalized, '/api/drift')) {
    return true;
  }

  return false;
}

export const DEMO_MODE_BLOCKED_MESSAGE =
  'Dashboard is in demo mode: this action is blocked. You can edit mocks and scenarios; use Reset demo data to restore the baseline. Proxy recording and upstream/proxy settings stay locked.';

/** @deprecated Use DEMO_MODE_BLOCKED_MESSAGE */
export const DEMO_MODE_READONLY_MESSAGE = DEMO_MODE_BLOCKED_MESSAGE;
