import type { Request } from 'express';

/** When using Redis: optional disk pairing for version-controlled fixtures under `mockDataPath`. */
export type RedisDiskMirrorConfigInput =
  | boolean
  | {
      /** Write `mockDataPath/<scenario>/redis/<hash>.json` when the proxy records from upstream. */
      mirrorWrites?: boolean;
      /** If Redis has no entry, scan scenario JSON on disk before calling upstream. */
      readFallback?: boolean;
    };

export interface RedisDiskMirrorResolved {
  mirrorWrites: boolean;
  readFallback: boolean;
}

export interface DashboardContextConfig {
  provider: 'filesystem' | 'sqlite' | 'redis';
  /** Set by {@link createServer} — used for SQLite paths and filesystem fallbacks. */
  mockDataPath?: string;
  redisUrl?: string;
  /** Force Redis Cluster client (also `MOCKIFYER_REDIS_CLUSTER` or auto-detect via CLUSTER SLOTS). */
  redisCluster?: boolean;
  keyPrefix?: string;
  /**
   * Redis + disk: mirror recorded mocks to the scenario folder and/or read from disk when Redis misses.
   * Also configurable via `MOCKIFYER_REDIS_MIRROR_DISK` and `MOCKIFYER_REDIS_DISK_READ_FALLBACK`.
   */
  redisDiskMirror?: RedisDiskMirrorConfigInput;
  /** Path to drift config file. Defaults to `mockifyer.drift.json` in the dashboard's working directory (matches CLI default). */
  driftConfigPath?: string;
  /**
   * Hosted demo mode: mocks/global scenario writes blocked; lane scenario selection allowed.
   * Env: `MOCKIFYER_DASHBOARD_DEMO_MODE=true`.
   */
  demoMode?: boolean;
  /**
   * Shared secret enabling demo-mode admin unlock (session cookie or Bearer).
   * Env: `MOCKIFYER_DASHBOARD_ADMIN_TOKEN`. Unset → no unlock.
   */
  adminToken?: string | null;
  /**
   * TTL for per-client lane scenario keys (`client_scenario:{id}`). Demo mode defaults to 2h.
   * Env: `MOCKIFYER_CLIENT_LANE_TTL_SEC`.
   */
  clientLaneTtlSec?: number;
  /**
   * Max `/api/*` requests per client IP per minute. Demo mode defaults to 120. `0` disables.
   * Env: `MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM`.
   */
  rateLimitRpm?: number;
  /**
   * Allowed browser Origins for CORS (exact). Empty / unset → `Access-Control-Allow-Origin: *`.
   * Env: `MOCKIFYER_DASHBOARD_CORS_ORIGINS` (comma-separated).
   */
  corsOrigins?: string[] | string;
  /**
   * Host allow-list for `/api/proxy` real upstream fetches (exact hostname or `*.suffix`).
   * Env: `MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS` (comma-separated).
   * When unset outside demo mode, upstream hosts are unrestricted (local dev).
   * When set (or in demo mode), private/loopback targets are also blocked.
   */
  proxyAllowedHosts?: string[] | string | null;
}

function envTruthy(key: string): boolean {
  const v = process.env[key]?.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

/**
 * Resolves Redis disk mirror flags: environment variables first, then explicit `config.redisDiskMirror`
 * (object fields override only when set to boolean).
 */
export function resolveRedisDiskMirrorOptions(config: DashboardContextConfig): RedisDiskMirrorResolved {
  let mirrorWrites = envTruthy('MOCKIFYER_REDIS_MIRROR_DISK');
  let readFallback = envTruthy('MOCKIFYER_REDIS_DISK_READ_FALLBACK');

  const raw = config.redisDiskMirror;
  if (raw === true) {
    mirrorWrites = true;
    readFallback = true;
  } else if (raw && typeof raw === 'object') {
    if (typeof raw.mirrorWrites === 'boolean') {
      mirrorWrites = raw.mirrorWrites;
    }
    if (typeof raw.readFallback === 'boolean') {
      readFallback = raw.readFallback;
    }
  }

  return { mirrorWrites, readFallback };
}

export interface DashboardContext {
  mockDataPath: string;
  config: DashboardContextConfig;
}

interface RequestWithDashboardContext extends Request {
  mockifyerDashboard?: DashboardContext;
}

/**
 * Attach mock-data path + provider config to the request.
 * Required when {@link createServer} is mounted on a parent app (`app.use('/mockifyer', …)`):
 * `req.app.locals` then refers to the host, not the dashboard sub-app.
 */
export function attachDashboardContext(req: Request, context: DashboardContext): void {
  (req as RequestWithDashboardContext).mockifyerDashboard = context;
}

export function getDashboardContext(req: Request): DashboardContext {
  const bound = (req as RequestWithDashboardContext).mockifyerDashboard;
  if (bound?.mockDataPath) {
    return bound;
  }
  const mockDataPath = (req.app.locals.mockDataPath as string | undefined) ?? process.cwd();
  const config = (req.app.locals.dashboardConfig as DashboardContextConfig | undefined) ?? {
    provider: 'filesystem',
  };
  return { mockDataPath, config };
}

