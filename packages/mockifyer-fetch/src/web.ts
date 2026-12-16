/**
 * First-class browser / Expo web setup for `@sgedda/mockifyer-fetch`.
 *
 * This module must never import Node built-ins (`fs`, `path`, …). Bundlers resolve
 * `@sgedda/mockifyer-fetch/web` (or the package `browser` condition) here.
 */

import type {
  MockData,
  MockifyerConfig,
  HTTPClient,
  MockifyerRuntimeMode,
} from '@sgedda/mockifyer-core';
import {
  MemoryProvider,
  setScenarioLaunchOverride,
  resetScenario,
  initializeScenario,
  initializeDateManipulation,
  scheduleRuntimeDateSyncFromConfig,
  getCurrentScenario,
  resolveMockifyerRuntimeMode,
  resolveClientId,
  ensureWebRuntimeConfigLoaded,
  resolveWebDashboardUrl,
  resolveWebClientIdFromRuntimeSources,
  resolveWebRelativeBaseUrl,
  resolveWebProxyStartScenario,
  shouldSkipWebRuntimeConfigFetch,
} from '@sgedda/mockifyer-core';

import { MockifyerClass } from './mockifyer-class';
import { nodeCapabilities } from './node-capabilities.browser';
import { applyProxyStartScenario } from './utils/apply-proxy-start-scenario';
import { bodyInitForFetchResponse } from './utils/fetch-response-body';
import { resolvePatchedFetchRequest } from './utils/resolve-patched-fetch-request';

export interface MockifyerWebInstance extends HTTPClient {
  reloadMockData: (syncFromProject?: boolean) => Promise<void>;
  clearStaleCacheEntries: () => number;
  clearAllMocks: () => Promise<void>;
  setClientId: (lane: string) => void;
  getClientId: () => string | undefined;
  setRecordMode: (enabled: boolean) => void;
  isRecordMode: () => boolean;
  setRecordResponses: (enabled: boolean) => void;
  isRecordResponses: () => boolean;
  enableMockifyer: () => void;
  disableMockifyer: () => void;
  isMockifyerEnabled: () => boolean;
  /** Switch the active in-memory scenario (and launch-override used by getCurrentScenario). */
  setScenario: (scenario: string) => void;
  getScenario: () => string;
  getMemoryProvider: () => MemoryProvider;
}

export type SetupMockifyerForWebStatus = 'not_activated' | 'active';

export type SetupMockifyerForWebResult =
  | { readonly status: 'not_activated'; readonly instance: null }
  | { readonly status: 'active'; readonly instance: MockifyerWebInstance };

/**
 * Flat fixture list, or scenario-keyed sets (`{ default: [...], error: [...] }`).
 */
export type WebMockFixtures = MockData[] | Record<string, MockData[]>;

export interface SetupMockifyerForWebOptions {
  /**
   * Preloaded fixtures: a flat `MockData[]` for one scenario, or a
   * `Record<scenarioName, MockData[]>` map.
   */
  mocks?: WebMockFixtures;
  /**
   * Fetch JSON fixtures before init. Accepts a single MockData, an array, or a
   * scenario-keyed object. Relative URLs resolve against `globalThis.location`.
   */
  mocksUrl?: string | string[];
  /**
   * Active scenario (same precedence role as RN `defaultScenario` /
   * `MOCKIFYER_SCENARIO` via {@link setScenarioLaunchOverride}).
   */
  scenario?: string;
  /**
   * Runtime mode: `on` (default) patches fetch; `off` skips activation;
   * `manual` patches but starts disabled.
   */
  mode?: MockifyerRuntimeMode | 'on' | 'off' | 'manual';
  /** Alias for {@link mode}. */
  runtimeMode?: MockifyerRuntimeMode | 'on' | 'off' | 'manual';
  /**
   * Local recording is not persisted in the browser. Prefer dashboard `proxy`
   * when you need to capture traffic from web. Default: `false`.
   */
  recordMode?: boolean;
  failOnMissingMock?: boolean;
  /** Patch `globalThis.fetch` / `window.fetch`. Default: `true`. */
  useGlobalFetch?: boolean;
  startDisabled?: boolean;
  mockDataPath?: string;
  /** Optional dashboard Redis/central proxy (record/replay via `/api/proxy`). */
  proxy?: MockifyerConfig['proxy'];
  proxyBaseUrl?: string;
  proxyScenario?: string;
  /**
   * One-shot client-lane scenario applied once during web init via
   * `PUT /api/client-lanes/:clientId/scenario` (before the first proxied request).
   *
   * Unlike {@link proxyScenario}, this does **not** put `scenario` on later proxy
   * bodies, so dashboard / in-app lane switches keep working after load.
   *
   * Also resolved from `?mockifyerScenario=` (see {@link proxyStartScenarioQueryParam})
   * and `<meta name="mockifyer-start-scenario">` when this option is omitted.
   */
  proxyStartScenario?: string;
  /**
   * URL query param name for {@link proxyStartScenario}.
   * Default: `mockifyerScenario`. Pass `false` to ignore the query string.
   */
  proxyStartScenarioQueryParam?: string | false;
  /** Top-level passthrough URLs (also accepted in config.passthroughUrls). */
  passthroughUrls?: string[];
  /** Top-level request matching options (also accepted in config.requestMatching). */
  requestMatching?: MockifyerConfig['requestMatching'];
  /** Top-level network log options (also accepted in config.networkLog). */
  networkLog?: MockifyerConfig['networkLog'];
  /**
   * Top-level client lane id (also accepted in config.clientId).
   * When both are set, the top-level value wins.
   */
  clientId?: string;
  /**
   * Virtual API origin used to resolve relative `fetch` URLs (e.g. `/api/weather`) before
   * mock matching and dashboard proxying. Maps to {@link MockifyerConfig.baseUrl}.
   * Unset = leave relative URLs as-is (same as today; browser page origin is not rewritten).
   * Alias: `relativeUrlBase`.
   *
   * Also resolved from `<meta name="mockifyer-relative-base-url">`, `mockifyer.config.json`,
   * `localStorage`, or env when this option is omitted (same precedence family as `proxyBaseUrl`).
   *
   * With `proxyBaseUrl` / `proxy.baseUrl`, the browser still only POSTs to the dashboard
   * `/api/proxy` — it does not send the request to this virtual origin directly.
   */
  baseUrl?: string;
  /**
   * Alias for {@link SetupMockifyerForWebOptions.baseUrl} — relative URL origin for web demos
   * hosted on a different domain than the fixtures were recorded against.
   */
  relativeUrlBase?: string;
  /**
   * Where relative URLs go on a mock miss after {@link baseUrl} / {@link relativeUrlBase} rewrites
   * the match key. Maps to {@link MockifyerConfig.relativeUrlPassthrough}.
   *
   * - `'base'` (default): match key and network target both use the resolved absolute URL.
   * - `'same-origin'`: fixtures still match against the virtual base, but misses keep the
   *   original relative URL (page origin). Use for static-hosted demos (e.g. Cloudflare Pages)
   *   whose fixtures were recorded against production.
   */
  relativeUrlPassthrough?: MockifyerConfig['relativeUrlPassthrough'];
  /** Extra Mockifyer config merged last (except provider / scenario wiring). Top-level options take precedence over config. */
  config?: Partial<MockifyerConfig>;
}

function isScenarioMap(value: WebMockFixtures): value is Record<string, MockData[]> {
  return !Array.isArray(value);
}

/**
 * Explicit-only relative-URL origin from setup options (before meta / config.json / env).
 * Precedence: top-level `baseUrl` → `relativeUrlBase` → `config.baseUrl`.
 */
function resolveExplicitWebRelativeUrlBase(
  options: Pick<SetupMockifyerForWebOptions, 'baseUrl' | 'relativeUrlBase' | 'config'>
): string | undefined {
  const candidates = [options.baseUrl, options.relativeUrlBase, options.config?.baseUrl];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

function normalizeLoadedJson(data: unknown): WebMockFixtures {
  if (Array.isArray(data)) {
    return data as MockData[];
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.mockData)) {
      return obj.mockData as MockData[];
    }
    if (obj.request && obj.response) {
      return [obj as unknown as MockData];
    }
    // Treat as scenario-keyed map when values look like arrays of mocks
    const values = Object.values(obj);
    if (values.length > 0 && values.every((v) => Array.isArray(v))) {
      return obj as Record<string, MockData[]>;
    }
  }
  throw new Error('[Mockifyer Web] mocksUrl JSON must be MockData, MockData[], or scenario map');
}

/**
 * Decide `proxy.recordOnMiss` for web setup.
 * - Explicit boolean on the proxy object wins.
 * - Otherwise set `true` when local/web recordMode is on.
 * - When recordMode is off, omit the field so the dashboard per-scenario toggle applies.
 */
export function resolveWebProxyRecordOnMiss(
  proxy: { recordOnMiss?: boolean },
  effectiveRecordMode: boolean
): { recordOnMiss?: boolean } {
  if (typeof proxy.recordOnMiss === 'boolean') {
    return { recordOnMiss: proxy.recordOnMiss };
  }
  return effectiveRecordMode ? { recordOnMiss: true } : {};
}

const ORIGINAL_FETCH_KEY = '__mockifyer_original_fetch';

/**
 * Resolve the real network `fetch`, never a Mockifyer wrapper.
 * Native browser fetch must keep a Window/`globalThis` receiver.
 */
function getOriginalFetch(): typeof fetch {
  const stored = (globalThis as { [ORIGINAL_FETCH_KEY]?: typeof fetch })[ORIGINAL_FETCH_KEY];
  if (typeof stored === 'function') {
    return stored;
  }
  return globalThis.fetch.bind(globalThis);
}

function rememberOriginalFetch(): typeof fetch {
  const g = globalThis as { [ORIGINAL_FETCH_KEY]?: typeof fetch };
  if (typeof g[ORIGINAL_FETCH_KEY] !== 'function') {
    g[ORIGINAL_FETCH_KEY] = globalThis.fetch.bind(globalThis);
  }
  return g[ORIGINAL_FETCH_KEY]!;
}

async function loadFixturesFromUrls(urls: string[]): Promise<WebMockFixtures[]> {
  const results: WebMockFixtures[] = [];
  const fetchToUse = getOriginalFetch();
  for (const url of urls) {
    const response = await fetchToUse(url);
    if (!response.ok) {
      throw new Error(
        `[Mockifyer Web] Failed to fetch fixtures from ${url}: HTTP ${response.status}`
      );
    }
    results.push(normalizeLoadedJson(await response.json()));
  }
  return results;
}

function applyFixturesToProvider(provider: MemoryProvider, fixtures: WebMockFixtures): void {
  if (isScenarioMap(fixtures)) {
    provider.seedScenarioMap(fixtures);
    return;
  }
  provider.seed(fixtures);
}

function attachInstanceMethods(
  httpClient: HTTPClient,
  mockifyer: MockifyerClass,
  provider: MemoryProvider
): MockifyerWebInstance {
  const extended = httpClient as MockifyerWebInstance;

  extended.reloadMockData = (syncFromProject?: boolean) => mockifyer.reloadMockData(syncFromProject);
  extended.clearStaleCacheEntries = () => mockifyer.clearStaleCacheEntries();
  extended.clearAllMocks = () => mockifyer.clearAllMocks();
  extended.setClientId = (lane: string) => mockifyer.setClientId(lane);
  extended.getClientId = () => mockifyer.getClientId();
  extended.setRecordMode = (enabled: boolean) => mockifyer.setRecordMode(enabled);
  extended.isRecordMode = () => mockifyer.isRecordMode();
  extended.setRecordResponses = (enabled: boolean) => mockifyer.setRecordResponses(enabled);
  extended.isRecordResponses = () => mockifyer.isRecordResponses();
  extended.enableMockifyer = () => mockifyer.enableMockifyer();
  extended.disableMockifyer = () => mockifyer.disableMockifyer();
  extended.isMockifyerEnabled = () => mockifyer.isMockifyerEnabled();
  extended.setScenario = (scenario: string) => {
    const trimmed = String(scenario ?? '').trim() || 'default';
    setScenarioLaunchOverride(trimmed);
    provider.setActiveScenario(trimmed);
  };
  extended.getScenario = () => provider.getActiveScenario();
  extended.getMemoryProvider = () => provider;

  return extended;
}

function patchGlobalFetch(
  mockifyer: MockifyerClass,
  httpClient: HTTPClient,
  config: MockifyerConfig
): void {
  const originalFetch = rememberOriginalFetch();
  (httpClient as { _originalFetch?: typeof fetch })._originalFetch = originalFetch;

  globalThis.fetch = async function mockifyerWebFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    if (!mockifyer.isMockifyerEnabled()) {
      return originalFetch(input as RequestInfo, init);
    }

    // Extract AbortSignal from init or Request object
    let signal: AbortSignal | undefined;
    if (init?.signal) {
      signal = init.signal;
    } else if (input instanceof Request && input.signal) {
      signal = input.signal;
    }

    // Check if already aborted
    if (signal?.aborted) {
      return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
    }

    const resolved = await resolvePatchedFetchRequest(input as RequestInfo | URL, init);
    
    // Create a promise that resolves with the response
    const responsePromise = httpClient.request({
      method: resolved.method,
      url: resolved.url,
      headers: resolved.headers,
      data: resolved.body,
      signal, // Pass AbortSignal through config
    });

    // If there's a signal, race against abort
    if (signal) {
      return Promise.race([
        responsePromise.then(response => 
          new Response(
            bodyInitForFetchResponse(response.status, response.data, {
              stream: response.mockifyerStoredStream,
              streamReplay: config.streamReplay,
            }),
            {
              status: response.status,
              statusText: response.statusText || '',
              headers: new Headers(response.headers || {}),
            }
          )
        ),
        new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          }, { once: true });
        })
      ]);
    }

    // No signal, just await the response
    const response = await responsePromise;
    return new Response(
      bodyInitForFetchResponse(response.status, response.data, {
        stream: response.mockifyerStoredStream,
        streamReplay: config.streamReplay,
      }),
      {
        status: response.status,
        statusText: response.statusText || '',
        headers: new Headers(response.headers || {}),
      }
    );
  };
}

/**
 * Setup Mockifyer for browser and Expo web.
 *
 * - Uses {@link MemoryProvider} only (no Node `fs` / `path`)
 * - Preloads fixtures from `mocks` and/or `mocksUrl`
 * - Selects scenario via `scenario` / `MOCKIFYER_SCENARIO` (same override semantics as RN)
 * - Patches `globalThis.fetch` for record/replay (local record needs dashboard proxy)
 *
 * @example
 * ```ts
 * import { setupMockifyerForWeb } from '@sgedda/mockifyer-fetch/web';
 * import defaultMocks from './fixtures/default.json';
 * import errorMocks from './fixtures/error.json';
 *
 * const { instance } = await setupMockifyerForWeb({
 *   mocks: { default: defaultMocks, error: errorMocks },
 *   scenario: 'default',
 *   mode: 'on',
 *   failOnMissingMock: false,
 * });
 *
 * instance?.setScenario('error');
 * ```
 */
export async function setupMockifyerForWeb(
  options: SetupMockifyerForWebOptions = {}
): Promise<SetupMockifyerForWebResult> {
  const {
    mocks,
    mocksUrl,
    scenario: scenarioOption,
    mode,
    runtimeMode,
    recordMode = false,
    failOnMissingMock = false,
    useGlobalFetch = true,
    startDisabled = false,
    mockDataPath = './mock-data',
    proxy,
    proxyBaseUrl,
    proxyScenario,
    proxyStartScenario,
    proxyStartScenarioQueryParam,
    config: userConfig = {},
  } = options;

  const explicitRelativeUrlBase = resolveExplicitWebRelativeUrlBase(options);

  const resolvedMode = resolveMockifyerRuntimeMode({
    configMode: (runtimeMode ?? mode ?? userConfig.runtimeMode) as MockifyerRuntimeMode | undefined,
  });

  if (resolvedMode === 'off') {
    return { status: 'not_activated', instance: null };
  }

  // Capture the real network fetch once (before any patch / mocksUrl load) for HMR re-init.
  if (useGlobalFetch || mocksUrl) {
    rememberOriginalFetch();
  }

  const envScenario =
    typeof process !== 'undefined' && process.env?.MOCKIFYER_SCENARIO
      ? String(process.env.MOCKIFYER_SCENARIO).trim()
      : '';
  const activeScenario =
    (scenarioOption && String(scenarioOption).trim()) ||
    envScenario ||
    userConfig.defaultScenario?.trim() ||
    'default';

  resetScenario();
  setScenarioLaunchOverride(activeScenario);

  const provider = new MemoryProvider({
    options: {
      defaultScenario: activeScenario,
    },
  });
  provider.initialize();
  provider.setActiveScenario(activeScenario);

  if (mocks) {
    applyFixturesToProvider(provider, mocks);
  }

  if (mocksUrl) {
    const urls = Array.isArray(mocksUrl) ? mocksUrl : [mocksUrl];
    // Load fixtures with the real network fetch before we patch globalThis.fetch
    const loaded = await loadFixturesFromUrls(urls);
    for (const batch of loaded) {
      applyFixturesToProvider(provider, batch);
    }
  }

  const effectiveRecordMode = recordMode || userConfig.recordMode === true;

  // Expo production web exports do not inline EXPO_PUBLIC_* inside node_modules.
  // Runtime sources: explicit → meta → same-origin mockifyer.config.json (baseURI-relative) →
  // localStorage → process.env (dev). Skip the config.json fetch when explicit/meta already
  // supply dashboard URL and client id (avoids a pointless 404 / up to ~800ms). Prefer meta
  // `mockifyer-relative-base-url` (or an explicit baseUrl) when the config fetch is skipped.
  const clientIdSeed = options.clientId ?? userConfig.clientId;
  const explicitDashboardForSkip =
    proxyBaseUrl ?? proxy?.baseUrl ?? userConfig.proxy?.baseUrl;
  await ensureWebRuntimeConfigLoaded({
    skipFetch: shouldSkipWebRuntimeConfigFetch({
      explicitDashboardUrl: explicitDashboardForSkip,
      explicitClientId: clientIdSeed,
    }),
  });
  const resolvedRelativeUrlBase = resolveWebRelativeBaseUrl(explicitRelativeUrlBase);
  const resolvedProxyBaseUrl = resolveWebDashboardUrl(proxyBaseUrl);
  // Only pin proxy.scenario when the caller explicitly set one (proxyScenario / proxy.scenario).
  // Do NOT fall back to the local memory scenario / 'default' — that body override beats the
  // client's Redis lane (`clientBodyScenarioOverride`), so live lane switches never reach the app.
  const explicitProxyScenario =
    (typeof proxyScenario === 'string' && proxyScenario.trim()) ||
    (typeof proxy?.scenario === 'string' && proxy.scenario.trim()) ||
    (typeof userConfig.proxy?.scenario === 'string' && userConfig.proxy.scenario.trim()) ||
    undefined;
  const resolvedProxy =
    proxy ??
    (resolvedProxyBaseUrl
      ? {
          baseUrl: resolvedProxyBaseUrl,
          ...(explicitProxyScenario ? { scenario: explicitProxyScenario } : {}),
        }
      : undefined) ??
    userConfig.proxy;

  if (effectiveRecordMode && !resolvedProxy) {
    console.warn(
      '[Mockifyer Web] recordMode=true without proxy: browser cannot persist to disk. ' +
        'Use proxyBaseUrl, a mockifyer-dashboard-url meta tag, mockifyer.config.json, ' +
        'or localStorage — EXPO_PUBLIC_* inside @sgedda/mockifyer-* is not inlined in Expo exports.'
    );
  }

  // Merge top-level options (passthroughUrls, requestMatching, networkLog, clientId) into config
  // Top-level takes precedence over config (`??` so explicit empty arrays/values win)
  // Prefer an explicit lane when strict proxy is on; otherwise allow build-metadata fallback.
  const strictProxy =
    Boolean(
      (proxy ?? (resolvedProxyBaseUrl ? { baseUrl: resolvedProxyBaseUrl } : undefined) ?? userConfig.proxy)
        ?.baseUrl
    ) &&
    (userConfig.strictScenarioResolution === true ||
      (typeof process !== 'undefined' &&
        /^(1|true|yes|on)$/i.test(String(process.env?.MOCKIFYER_STRICT_SCENARIO ?? '').trim())));
  const runtimeClientId = resolveWebClientIdFromRuntimeSources(clientIdSeed);
  const resolvedClientId = strictProxy
    ? runtimeClientId
    : runtimeClientId ??
      resolveClientId({
        mockDataPath,
        ...(clientIdSeed ? { clientId: clientIdSeed } : {}),
      } as MockifyerConfig);

  const resolvedRelativeUrlPassthrough =
    options.relativeUrlPassthrough ?? userConfig.relativeUrlPassthrough;

  const mergedUserConfig: Partial<MockifyerConfig> = {
    ...userConfig,
    passthroughUrls: options.passthroughUrls ?? userConfig.passthroughUrls,
    requestMatching: options.requestMatching !== undefined
      ? { ...(userConfig.requestMatching ?? {}), ...options.requestMatching }
      : userConfig.requestMatching,
    networkLog: options.networkLog !== undefined
      ? { ...(userConfig.networkLog ?? {}), ...options.networkLog }
      : userConfig.networkLog,
    clientId: resolvedClientId ?? clientIdSeed,
    ...(resolvedRelativeUrlBase ? { baseUrl: resolvedRelativeUrlBase } : {}),
    ...(resolvedRelativeUrlPassthrough
      ? { relativeUrlPassthrough: resolvedRelativeUrlPassthrough }
      : {}),
  };

  const config: MockifyerConfig = {
    mockDataPath,
    failOnMissingMock,
    useGlobalFetch,
    ...mergedUserConfig,
    // Keep memory provider + scenario wiring from web setup (must not be wiped)
    recordMode: Boolean(effectiveRecordMode && resolvedProxy),
    startDisabled: startDisabled || resolvedMode === 'manual',
    defaultScenario: activeScenario,
    runtimeMode: resolvedMode,
    databaseProvider: {
      type: 'memory',
      options: {
        defaultScenario: activeScenario,
        ...(mergedUserConfig.databaseProvider?.options || {}),
      },
    },
    // Memory fixtures are the source of truth on web — do not gate replay on disk allowlists
    // unless the caller explicitly opts into domain-path rules.
    domainPathRulesMode: mergedUserConfig.domainPathRulesMode ?? 'off',
    initLog: {
      headline:
        mergedUserConfig.initLog?.headline ??
        `Browser/Expo web · memory · scenario "${activeScenario}" · ${provider.size()} mock(s)`,
    },
  };

  // Only set proxy when we have one — do not wipe `config.proxy` from userConfig with undefined.
  if (resolvedProxy) {
    config.proxy = {
      ...resolvedProxy,
      ...resolveWebProxyRecordOnMiss(resolvedProxy, effectiveRecordMode),
    };
  }

  // One-shot lane seed (link / meta / option). Never becomes proxy.scenario.
  const startScenario = resolveWebProxyStartScenario({
    explicit: proxyStartScenario,
    queryParam: proxyStartScenarioQueryParam,
  });
  if (startScenario) {
    const startDashboardUrl =
      resolvedProxy?.baseUrl ??
      resolvedProxyBaseUrl ??
      (typeof userConfig.proxy?.baseUrl === 'string' ? userConfig.proxy.baseUrl : undefined);
    const startClientId =
      typeof config.clientId === 'string' && config.clientId.trim()
        ? config.clientId.trim()
        : undefined;
    if (startDashboardUrl && startClientId) {
      await applyProxyStartScenario({
        dashboardBaseUrl: startDashboardUrl,
        clientId: startClientId,
        scenario: startScenario,
        fetchImpl: getOriginalFetch(),
      });
    } else {
      console.warn(
        '[Mockifyer Web] proxyStartScenario is set but dashboard URL or clientId is missing; skipping lane PUT'
      );
    }
  }

  initializeScenario(config);
  initializeDateManipulation(config);
  scheduleRuntimeDateSyncFromConfig(config);

  // Construct MockifyerClass with browser capabilities (no Node fs/path).
  // Pass an already-seeded provider by assigning after construct via config fixtures is awkward
  // because createProvider builds a fresh MemoryProvider — seed again from provider state:
  const seededFixturesByScenario: Record<string, MockData[]> = {};
  for (const name of provider.listScenarios()) {
    provider.setActiveScenario(name);
    seededFixturesByScenario[name] = provider.getAll();
  }
  provider.setActiveScenario(activeScenario);

  config.databaseProvider = {
    type: 'memory',
    options: {
      defaultScenario: activeScenario,
      scenarioFixtures: seededFixturesByScenario,
    },
  };

  const mockifyer = new MockifyerClass(config, nodeCapabilities);
  const httpClient = mockifyer.getHTTPClient();

  // Re-bind setScenario onto the live provider created inside MockifyerClass
  const liveProvider = (mockifyer as unknown as { databaseProvider?: MemoryProvider }).databaseProvider;
  const memoryProvider =
    liveProvider instanceof MemoryProvider
      ? liveProvider
      : provider;

  memoryProvider.setActiveScenario(activeScenario);

  if (useGlobalFetch) {
    patchGlobalFetch(mockifyer, httpClient, config);
  }

  const instance = attachInstanceMethods(httpClient, mockifyer, memoryProvider);
  instance.setScenario(activeScenario);

  return { status: 'active', instance };
}

/**
 * Type guard for a successful {@link setupMockifyerForWeb} result.
 */
export function isMockifyerWebActive(
  result: SetupMockifyerForWebResult
): result is { readonly status: 'active'; readonly instance: MockifyerWebInstance } {
  return result.status === 'active';
}

export { MemoryProvider, setScenarioLaunchOverride, getCurrentScenario, resetScenario };
