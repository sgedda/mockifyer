/**
 * Browser / Expo-web runtime config for dashboard URL and client id.
 *
 * Why this exists: babel-preset-expo's `EXPO_PUBLIC_*` inline plugin is gated
 * off for files under `node_modules` (`getInlineEnvVarsEnabled` → `!isNodeModule`).
 * In exported (production) Expo web builds, `process.env.EXPO_PUBLIC_*` inside
 * `@sgedda/mockifyer-*` is never rewritten — only Metro's dev serializer injects
 * a `process.env` object. Apps must supply config via an explicit setup option,
 * HTML meta tags, same-origin `mockifyer.config.json`, or localStorage.
 *
 * There is intentionally **no** query-param override for the dashboard URL: a
 * crafted link could otherwise send visitor traffic through an attacker's proxy.
 */

export const MOCKIFYER_META_DASHBOARD_URL = 'mockifyer-dashboard-url';
export const MOCKIFYER_META_CLIENT_ID = 'mockifyer-client-id';
/** Optional override for the config file URL (must stay same-origin). */
export const MOCKIFYER_META_CONFIG_URL = 'mockifyer-config-url';
/**
 * Virtual API origin for relative `fetch('/api/…')` before proxying / key generation.
 * Same role as setup `baseUrl` / `relativeUrlBase`.
 */
export const MOCKIFYER_META_RELATIVE_BASE_URL = 'mockifyer-relative-base-url';
/**
 * One-shot lane scenario for web init (`proxyStartScenario`).
 * Unlike pinning `proxy.scenario`, this only PUTs the client lane once per page load.
 */
export const MOCKIFYER_META_START_SCENARIO = 'mockifyer-start-scenario';
/** Default URL query param for {@link resolveWebProxyStartScenario}. */
export const MOCKIFYER_QUERY_START_SCENARIO = 'mockifyerScenario';

/** Persisted by the in-app dev menu (and readable on later loads). */
export const MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL = 'mockifyer-dashboard-url';
/** Same key as {@link import('./client-id.web').saveClientIdToLocalStorage}. */
export const MOCKIFYER_LOCALSTORAGE_CLIENT_ID = 'mockifyer-client-id';
/** Optional persisted virtual API origin for relative fetch URLs. */
export const MOCKIFYER_LOCALSTORAGE_RELATIVE_BASE_URL = 'mockifyer-relative-base-url';

/**
 * Default config filename. Resolved against `document.baseURI` / `<base href>`
 * so Expo apps exported under a subpath (e.g. `/app/`) load `/app/mockifyer.config.json`.
 */
export const MOCKIFYER_WEB_CONFIG_FILENAME = 'mockifyer.config.json';

/** @deprecated Prefer {@link MOCKIFYER_WEB_CONFIG_FILENAME} + baseURI resolution. */
export const MOCKIFYER_WEB_CONFIG_PATH = MOCKIFYER_WEB_CONFIG_FILENAME;

/** Bound the optional config.json fetch so setup cannot hang on a slow host. */
export const MOCKIFYER_WEB_CONFIG_FETCH_TIMEOUT_MS = 800;

export interface MockifyerWebConfigFile {
  /** Dashboard / proxy origin (e.g. `https://dashboard.example`). */
  dashboardUrl?: string;
  /** Alias for {@link dashboardUrl}. */
  proxyUrl?: string;
  /** Client lane id. */
  clientId?: string;
  /**
   * Virtual API origin for relative fetch URLs (e.g. `https://api.example.com`).
   * Alias field: {@link relativeBaseUrl}.
   */
  baseUrl?: string;
  /** Alias for {@link baseUrl}. */
  relativeBaseUrl?: string;
}

export interface EnsureWebRuntimeConfigOptions {
  timeoutMs?: number;
  /** Override fetch (tests). Defaults to `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
  /**
   * Absolute or relative config URL. Overrides meta `mockifyer-config-url` and the
   * default filename. Must resolve same-origin or the fetch is skipped.
   */
  configUrl?: string;
  /** @deprecated Use {@link configUrl}. */
  configPath?: string;
  /**
   * When true, do not network-fetch (caller already has dashboard URL + client id
   * from explicit options / meta / query). Marks the cache as empty so later
   * resolvers do not wait on a load.
   */
  skipFetch?: boolean;
}

export interface ShouldSkipWebRuntimeConfigFetchOptions {
  /** Setup `proxyBaseUrl` / `proxy.baseUrl` when already known. */
  explicitDashboardUrl?: string | null;
  /** Setup `clientId` when already known. */
  explicitClientId?: string | null;
}

let cachedConfigFile: MockifyerWebConfigFile | null | undefined;
let loadPromise: Promise<MockifyerWebConfigFile | null> | null = null;

/**
 * Reset in-memory config.json cache (unit tests only).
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

function isDevRuntime(): boolean {
  try {
    return typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production';
  } catch {
    return false;
  }
}

function debugNoConfig(message: string): void {
  if (!isDevRuntime()) {
    return;
  }
  try {
    console.debug(`[Mockifyer] ${message}`);
  } catch {
    // ignore
  }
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

function readQueryClientId(): string | undefined {
  if (typeof window === 'undefined' || !window.location) {
    return undefined;
  }
  try {
    return firstNonEmpty(
      new URLSearchParams(window.location.search).get('mockifyerClientId') ?? undefined
    );
  } catch {
    return undefined;
  }
}

function readQueryParam(name: string): string | undefined {
  if (!name || typeof window === 'undefined' || !window.location) {
    return undefined;
  }
  try {
    return firstNonEmpty(new URLSearchParams(window.location.search).get(name) ?? undefined);
  } catch {
    return undefined;
  }
}

/**
 * Document base used to resolve relative `mockifyer.config.json` (Expo subpath exports).
 */
export function getWebDocumentBaseHref(): string {
  if (typeof document !== 'undefined') {
    try {
      const baseEl =
        typeof document.querySelector === 'function'
          ? document.querySelector('base[href]')
          : null;
      const fromBaseTag = baseEl?.getAttribute('href');
      if (fromBaseTag && fromBaseTag.trim()) {
        const page =
          typeof window !== 'undefined' && window.location?.href
            ? window.location.href
            : document.baseURI || 'http://localhost/';
        return new URL(fromBaseTag.trim(), page).href;
      }
      if (typeof document.baseURI === 'string' && document.baseURI) {
        return document.baseURI;
      }
    } catch {
      // fall through
    }
  }
  if (typeof window !== 'undefined' && window.location?.href) {
    return window.location.href;
  }
  return 'http://localhost/';
}

function getPageOrigin(): string | undefined {
  try {
    if (typeof window !== 'undefined' && window.location?.href) {
      return new URL(window.location.href).origin;
    }
    if (typeof document !== 'undefined' && document.baseURI) {
      return new URL(document.baseURI).origin;
    }
  } catch {
    // ignore
  }
  return undefined;
}

/**
 * Resolve the config.json URL against the document base (or an explicit / meta override).
 * Returns `undefined` when the result would be cross-origin.
 */
export function resolveWebConfigFetchUrl(explicitConfigUrl?: string | null): string | undefined {
  const override = firstNonEmpty(
    explicitConfigUrl ?? undefined,
    readDocumentMeta(MOCKIFYER_META_CONFIG_URL)
  );
  const relativeOrAbsolute = override || MOCKIFYER_WEB_CONFIG_FILENAME;

  try {
    const resolved = new URL(relativeOrAbsolute, getWebDocumentBaseHref());
    const pageOrigin = getPageOrigin();
    if (pageOrigin && resolved.origin !== pageOrigin) {
      debugNoConfig(
        `mockifyer config URL is cross-origin (${resolved.origin}); skipping fetch (same-origin only)`
      );
      return undefined;
    }
    return resolved.href;
  } catch {
    return undefined;
  }
}

/**
 * True when dashboard URL and client id are already available from explicit options,
 * meta tags, or `?mockifyerClientId=` — so a config.json round-trip is unnecessary.
 */
export function shouldSkipWebRuntimeConfigFetch(
  options: ShouldSkipWebRuntimeConfigFetchOptions = {}
): boolean {
  const dashboardReady = Boolean(
    firstNonEmpty(options.explicitDashboardUrl ?? undefined) ||
      readDocumentMeta(MOCKIFYER_META_DASHBOARD_URL)
  );
  if (!dashboardReady) {
    return false;
  }
  const clientReady = Boolean(
    firstNonEmpty(options.explicitClientId ?? undefined) ||
      readDocumentMeta(MOCKIFYER_META_CLIENT_ID) ||
      readQueryClientId()
  );
  return clientReady;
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
  const relativeBaseUrl = firstNonEmpty(
    typeof record.baseUrl === 'string' ? record.baseUrl : undefined,
    typeof record.relativeBaseUrl === 'string' ? record.relativeBaseUrl : undefined
  );
  if (!dashboardUrl && !clientId && !relativeBaseUrl) {
    return null;
  }
  return {
    ...(dashboardUrl ? { dashboardUrl, proxyUrl: dashboardUrl } : {}),
    ...(clientId ? { clientId } : {}),
    ...(relativeBaseUrl ? { baseUrl: relativeBaseUrl, relativeBaseUrl } : {}),
  };
}

function looksLikeHtml(text: string, contentType: string): boolean {
  if (/text\/html/i.test(contentType)) {
    return true;
  }
  const trimmed = text.trimStart();
  return (
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<HTML')
  );
}

/**
 * Cached snapshot of config.json (null if missing / failed / skipped / not loaded).
 */
export function getCachedWebRuntimeConfig(): MockifyerWebConfigFile | null {
  return cachedConfigFile ?? null;
}

/**
 * Fetch same-origin `mockifyer.config.json` once (unless {@link skipFetch}).
 * Tolerates 404, network errors, and SPA HTML fallbacks. Bounded by
 * {@link MOCKIFYER_WEB_CONFIG_FETCH_TIMEOUT_MS}.
 */
export async function ensureWebRuntimeConfigLoaded(
  options: EnsureWebRuntimeConfigOptions = {}
): Promise<MockifyerWebConfigFile | null> {
  if (cachedConfigFile !== undefined) {
    return cachedConfigFile;
  }
  if (options.skipFetch) {
    cachedConfigFile = null;
    return null;
  }
  if (loadPromise) {
    return loadPromise;
  }

  const timeoutMs = options.timeoutMs ?? MOCKIFYER_WEB_CONFIG_FETCH_TIMEOUT_MS;
  const fetchUrl = resolveWebConfigFetchUrl(options.configUrl ?? options.configPath);
  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);

  if (!fetchImpl || !fetchUrl) {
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
      const response = await fetchImpl(fetchUrl, {
        method: 'GET',
        credentials: 'same-origin',
        signal: controller?.signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        cachedConfigFile = null;
        return null;
      }

      const contentType = response.headers?.get?.('content-type') ?? '';
      const text = await response.text();
      if (looksLikeHtml(text, contentType)) {
        debugNoConfig(
          'mockifyer.config.json returned HTML (SPA fallback); treating as no config'
        );
        cachedConfigFile = null;
        return null;
      }

      let json: unknown;
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        debugNoConfig('mockifyer.config.json was not valid JSON; treating as no config');
        cachedConfigFile = null;
        return null;
      }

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
 * Env fallback for relative API base URL (Metro **dev** only for Expo exports).
 */
export function readRelativeBaseUrlFromProcessEnv(): string | undefined {
  if (typeof process === 'undefined' || !process.env) {
    return undefined;
  }
  return firstNonEmpty(
    process.env.EXPO_PUBLIC_MOCKIFYER_RELATIVE_BASE_URL,
    process.env.EXPO_PUBLIC_MOCKIFYER_BASE_URL,
    process.env.MOCKIFYER_RELATIVE_BASE_URL,
    process.env.MOCKIFYER_BASE_URL
  );
}

/**
 * Strip trailing slashes from a virtual API origin used for relative URL resolution.
 */
export function normalizeRelativeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Resolve dashboard / proxy origin for web.
 *
 * Precedence:
 * 1. `explicit` (setup `proxyBaseUrl` / prop)
 * 2. `<meta name="mockifyer-dashboard-url">`
 * 3. Cached `mockifyer.config.json` (`dashboardUrl` / `proxyUrl`)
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
 * 4. Cached `mockifyer.config.json` `clientId`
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

  const fromQuery = readQueryClientId();
  if (fromQuery) {
    return fromQuery;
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

/**
 * Resolve virtual API origin for relative `fetch` / axios URLs on web.
 *
 * Precedence (same family as {@link resolveWebDashboardUrl}):
 * 1. `explicit` (setup `baseUrl` / `relativeUrlBase` / `config.baseUrl`)
 * 2. `<meta name="mockifyer-relative-base-url">`
 * 3. Cached `mockifyer.config.json` (`baseUrl` / `relativeBaseUrl`)
 * 4. `localStorage['mockifyer-relative-base-url']`
 * 5. `process.env` (`EXPO_PUBLIC_*` / `MOCKIFYER_*`) — useful in Metro dev
 */
export function resolveWebRelativeBaseUrl(explicit?: string | null): string | undefined {
  const fromExplicit = firstNonEmpty(explicit ?? undefined);
  if (fromExplicit) {
    return normalizeRelativeBaseUrl(fromExplicit);
  }

  const fromMeta = readDocumentMeta(MOCKIFYER_META_RELATIVE_BASE_URL);
  if (fromMeta) {
    return normalizeRelativeBaseUrl(fromMeta);
  }

  const fromFile = firstNonEmpty(
    getCachedWebRuntimeConfig()?.baseUrl,
    getCachedWebRuntimeConfig()?.relativeBaseUrl
  );
  if (fromFile) {
    return normalizeRelativeBaseUrl(fromFile);
  }

  const fromStorage = readWebLocalStorage(MOCKIFYER_LOCALSTORAGE_RELATIVE_BASE_URL);
  if (fromStorage) {
    return normalizeRelativeBaseUrl(fromStorage);
  }

  const fromEnv = readRelativeBaseUrlFromProcessEnv();
  if (fromEnv) {
    return normalizeRelativeBaseUrl(fromEnv);
  }

  return undefined;
}

export interface ResolveWebProxyStartScenarioOptions {
  /**
   * Explicit setup `proxyStartScenario` (wins over query / meta).
   */
  explicit?: string | null;
  /**
   * Query param name. Default {@link MOCKIFYER_QUERY_START_SCENARIO} (`mockifyerScenario`).
   * Pass `false` or `''` to skip reading the URL query.
   */
  queryParam?: string | false | null;
}

/**
 * Resolve a one-shot start scenario for web / hosted-dashboard lanes.
 *
 * Applied once at init via `PUT /api/client-lanes/:clientId/scenario` — not as
 * `proxy.scenario` on every request — so dashboard and in-app lane switches keep working.
 *
 * Precedence:
 * 1. `explicit` (`proxyStartScenario` setup option)
 * 2. URL query (`?mockifyerScenario=` by default)
 * 3. `<meta name="mockifyer-start-scenario">`
 */
export function resolveWebProxyStartScenario(
  options: ResolveWebProxyStartScenarioOptions | string | null | undefined = {}
): string | undefined {
  const normalized: ResolveWebProxyStartScenarioOptions =
    typeof options === 'string' || options == null
      ? { explicit: options }
      : options;

  const fromExplicit = firstNonEmpty(normalized.explicit ?? undefined);
  if (fromExplicit) {
    return fromExplicit;
  }

  const queryParamName =
    normalized.queryParam === false || normalized.queryParam === ''
      ? undefined
      : firstNonEmpty(normalized.queryParam ?? undefined) ?? MOCKIFYER_QUERY_START_SCENARIO;
  if (queryParamName) {
    const fromQuery = readQueryParam(queryParamName);
    if (fromQuery) {
      return fromQuery;
    }
  }

  return readDocumentMeta(MOCKIFYER_META_START_SCENARIO);
}
