/**
 * Browser / Expo-web runtime config for dashboard URL and client id.
 *
 * Why this exists: babel-preset-expo's `EXPO_PUBLIC_*` inline plugin is gated
 * off for files under `node_modules` (`getInlineEnvVarsEnabled` → `!isNodeModule`).
 * In exported (production) Expo web builds, `process.env.EXPO_PUBLIC_*` inside
 * `@sgedda/mockifyer-*` is never rewritten — only Metro's dev serializer injects
 * a `process.env` object. Apps must supply config via an explicit setup option,
 * HTML meta tags, same-origin `/mockifyer.config.json`, or localStorage.
 *
 * There is intentionally **no** query-param override for the dashboard URL: a
 * crafted link could otherwise send visitor traffic through an attacker's proxy.
 */

export const MOCKIFYER_META_DASHBOARD_URL = 'mockifyer-dashboard-url';
export const MOCKIFYER_META_CLIENT_ID = 'mockifyer-client-id';

/** Persisted by the in-app dev menu (and readable on later loads). */
export const MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL = 'mockifyer-dashboard-url';
/** Same key as {@link import('./client-id.web').saveClientIdToLocalStorage}. */
export const MOCKIFYER_LOCALSTORAGE_CLIENT_ID = 'mockifyer-client-id';

export const MOCKIFYER_WEB_CONFIG_PATH = '/mockifyer.config.json';

/** Bound the optional config.json fetch so setup cannot hang on a slow host. */
export const MOCKIFYER_WEB_CONFIG_FETCH_TIMEOUT_MS = 800;

export interface MockifyerWebConfigFile {
  /** Dashboard / proxy origin (e.g. `https://dashboard.example`). */
  dashboardUrl?: string;
  /** Alias for {@link dashboardUrl}. */
  proxyUrl?: string;
  /** Client lane id. */
  clientId?: string;
}

export interface EnsureWebRuntimeConfigOptions {
  timeoutMs?: number;
  /** Override fetch (tests). Defaults to `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
  /** Override config path (tests). */
  configPath?: string;
}

let cachedConfigFile: MockifyerWebConfigFile | null | undefined;
let loadPromise: Promise<MockifyerWebConfigFile | null> | null = null;

/**
 * Reset in-memory `/mockifyer.config.json` cache (unit tests only).
 */
export function resetWebRuntimeConfigCacheForTests(): void {
  cachedConfigFile = undefined;
  loadPromise = null;
}

function firstNonEmpty(...values: Array<string | undefined | null>): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

/**
 * Strip trailing slashes from a dashboard origin.
 */
export function normalizeDashboardOrigin(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Read `<meta name="…" content="…">` from the document (browser only).
 */
export function readDocumentMeta(name: string): string | undefined {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') {
    return undefined;
  }
  try {
    const el = document.querySelector(`meta[name="${name}"]`);
    const content = el?.getAttribute('content');
    return firstNonEmpty(content ?? undefined);
  } catch {
    return undefined;
  }
}

/**
 * Safe localStorage get (browser only).
 */
export function readWebLocalStorage(key: string): string | undefined {
  if (typeof window === 'undefined' || !window.localStorage) {
    return undefined;
  }
  try {
    return firstNonEmpty(window.localStorage.getItem(key) ?? undefined);
  } catch {
    return undefined;
  }
}

/**
 * Persist dashboard origin for later visits (dev menu / tooling).
 */
export function saveWebDashboardUrlToLocalStorage(url: string): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  const normalized = normalizeDashboardOrigin(url);
  if (!normalized) {
    return;
  }
  try {
    window.localStorage.setItem(MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL, normalized);
  } catch {
    // ignore quota / private mode
  }
}

function parseWebConfigJson(raw: unknown): MockifyerWebConfigFile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const dashboardUrl = firstNonEmpty(
    typeof record.dashboardUrl === 'string' ? record.dashboardUrl : undefined,
    typeof record.proxyUrl === 'string' ? record.proxyUrl : undefined
  );
  const clientId =
    typeof record.clientId === 'string' ? firstNonEmpty(record.clientId) : undefined;
  if (!dashboardUrl && !clientId) {
    return null;
  }
  return {
    ...(dashboardUrl ? { dashboardUrl, proxyUrl: dashboardUrl } : {}),
    ...(clientId ? { clientId } : {}),
  };
}

/**
 * Cached snapshot of `/mockifyer.config.json` (null if missing / failed / not loaded).
 */
export function getCachedWebRuntimeConfig(): MockifyerWebConfigFile | null {
  return cachedConfigFile ?? null;
}

/**
 * Fetch same-origin `/mockifyer.config.json` once. Tolerates 404 and network errors.
 * Bounded by {@link MOCKIFYER_WEB_CONFIG_FETCH_TIMEOUT_MS} so setup is not stalled.
 */
export async function ensureWebRuntimeConfigLoaded(
  options: EnsureWebRuntimeConfigOptions = {}
): Promise<MockifyerWebConfigFile | null> {
  if (cachedConfigFile !== undefined) {
    return cachedConfigFile;
  }
  if (loadPromise) {
    return loadPromise;
  }

  const timeoutMs = options.timeoutMs ?? MOCKIFYER_WEB_CONFIG_FETCH_TIMEOUT_MS;
  const configPath = options.configPath ?? MOCKIFYER_WEB_CONFIG_PATH;
  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);

  if (!fetchImpl) {
    cachedConfigFile = null;
    return null;
  }

  loadPromise = (async () => {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timer =
      controller && timeoutMs > 0
        ? setTimeout(() => {
            try {
              controller.abort();
            } catch {
              // ignore
            }
          }, timeoutMs)
        : undefined;

    try {
      const response = await fetchImpl(configPath, {
        method: 'GET',
        credentials: 'same-origin',
        signal: controller?.signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        cachedConfigFile = null;
        return null;
      }
      const json: unknown = await response.json();
      cachedConfigFile = parseWebConfigJson(json);
      return cachedConfigFile;
    } catch {
      cachedConfigFile = null;
      return null;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  })();

  try {
    return await loadPromise;
  } finally {
    loadPromise = null;
  }
}

/**
 * Env fallback for dashboard URL (works in Metro **dev**; not inlined inside
 * `node_modules` for Expo production web exports).
 */
export function readDashboardUrlFromProcessEnv(): string | undefined {
  if (typeof process === 'undefined' || !process.env) {
    return undefined;
  }
  // Static EXPO_PUBLIC_* member access — required when Metro does inline app code.
  return firstNonEmpty(
    process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL,
    process.env.EXPO_PUBLIC_MOCKIFYER_PROXY_URL,
    process.env.MOCKIFYER_DASHBOARD_URL,
    process.env.MOCKIFYER_PROXY_URL
  );
}

/**
 * Env fallback for client id (dev / inlined app code only in Expo exports).
 */
export function readClientIdFromProcessEnv(): string | undefined {
  if (typeof process === 'undefined' || !process.env) {
    return undefined;
  }
  // Prefer MOCKIFYER_CLIENT_ID over EXPO_PUBLIC_* (matches historical web precedence).
  return firstNonEmpty(
    process.env.MOCKIFYER_CLIENT_ID,
    process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID
  );
}

/**
 * Resolve dashboard / proxy origin for web.
 *
 * Precedence:
 * 1. `explicit` (setup `proxyBaseUrl` / prop)
 * 2. `<meta name="mockifyer-dashboard-url">`
 * 3. Cached `/mockifyer.config.json` (`dashboardUrl` / `proxyUrl`)
 * 4. `localStorage['mockifyer-dashboard-url']`
 * 5. `process.env` (`EXPO_PUBLIC_*` / `MOCKIFYER_*`) — useful in Metro dev
 *
 * No query-param source (security).
 */
export function resolveWebDashboardUrl(explicit?: string | null): string | undefined {
  const fromExplicit = firstNonEmpty(explicit ?? undefined);
  if (fromExplicit) {
    return normalizeDashboardOrigin(fromExplicit);
  }

  const fromMeta = readDocumentMeta(MOCKIFYER_META_DASHBOARD_URL);
  if (fromMeta) {
    return normalizeDashboardOrigin(fromMeta);
  }

  const fromFile = firstNonEmpty(
    getCachedWebRuntimeConfig()?.dashboardUrl,
    getCachedWebRuntimeConfig()?.proxyUrl
  );
  if (fromFile) {
    return normalizeDashboardOrigin(fromFile);
  }

  const fromStorage = readWebLocalStorage(MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL);
  if (fromStorage) {
    return normalizeDashboardOrigin(fromStorage);
  }

  const fromEnv = readDashboardUrlFromProcessEnv();
  if (fromEnv) {
    return normalizeDashboardOrigin(fromEnv);
  }

  return undefined;
}

/**
 * Runtime (non-fallback) client id sources for web, excluding build-metadata defaults.
 *
 * Precedence when composing with an explicit option:
 * 1. explicit (caller)
 * 2. `?mockifyerClientId=` (kept as a runtime override; no dashboard URL query param)
 * 3. `<meta name="mockifyer-client-id">`
 * 4. Cached `/mockifyer.config.json` `clientId`
 * 5. `localStorage['mockifyer-client-id']`
 * 6. `process.env` (`EXPO_PUBLIC_MOCKIFYER_CLIENT_ID` / `MOCKIFYER_CLIENT_ID`)
 */
export function resolveWebClientIdFromRuntimeSources(
  explicit?: string | null
): string | undefined {
  const fromExplicit = firstNonEmpty(explicit ?? undefined);
  if (fromExplicit) {
    return fromExplicit;
  }

  if (typeof window !== 'undefined' && window.location) {
    try {
      const fromQuery = firstNonEmpty(
        new URLSearchParams(window.location.search).get('mockifyerClientId') ?? undefined
      );
      if (fromQuery) {
        return fromQuery;
      }
    } catch {
      // ignore
    }
  }

  const fromMeta = readDocumentMeta(MOCKIFYER_META_CLIENT_ID);
  if (fromMeta) {
    return fromMeta;
  }

  const fromFile = firstNonEmpty(getCachedWebRuntimeConfig()?.clientId);
  if (fromFile) {
    return fromFile;
  }

  const fromStorage = readWebLocalStorage(MOCKIFYER_LOCALSTORAGE_CLIENT_ID);
  if (fromStorage) {
    return fromStorage;
  }

  return readClientIdFromProcessEnv();
}
