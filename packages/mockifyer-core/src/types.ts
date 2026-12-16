/**
 * When Mockifyer applies mock lookup / recording to an outbound HTTP request.
 *
 * - **`always`** — Every request (default; historical behavior).
 * - **`client_id_header`** — When the outbound request includes a non-empty `X-Mockifyer-Client-Id`, or the current inbound request already carried that header (so a service's own downstream calls can be logged/mocked). This does not start an inline trace by itself.
 * - **`off`** — Never; passthrough with no mock lookup and no recording.
 */
export type MockifyerActivationMode = 'always' | 'client_id_header' | 'off';

/**
 * Whether `setupMockifyerForReactNative` patches `fetch` at startup (activation gate, not per-request {@link MockifyerActivationMode}).
 *
 * - **`off`** — never activate; launch arguments do **not** override (use for production builds that ship Mockifyer code but must not run it).
 * - **`on`** — always activate when the helper is called (starts enabled).
 * - **`launch_client`** — activate only when the Maestro/native launch client lane id (default key `mockifyerClientId`) or launch `scenario` is non-empty.
 * - **`manual`** — activate but start disabled; user must call `enableMockifyer()` to turn it on (perfect for GUI toggle). A launch `scenario` still starts the runtime toggle enabled.
 *
 * Resolution: optional config **`runtimeMode`**, then env **`MOCKIFYER_MODE`**, else **`on`**. Set **`launch_client`** explicitly for E2E-only activation (`resolveMockifyerRuntimeMode` in `@sgedda/mockifyer-core`).
 */
export type MockifyerRuntimeMode = 'off' | 'on' | 'launch_client' | 'manual';

/**
 * Hybrid/filesystem domain-path traffic policy (see `domain-path-rules.json`).
 *
 * - **`allowlist`** (default) — record/replay only when a matching rule enables flags.
 *   While **`recordMode` is off**, discovery does **not** persist new keys (avoids poisoning
 *   the file with `recordResponses: false`). While recording, discovery writes
 *   `recordResponses: true` (replay/`autoMock` stays opt-in unless already enabled).
 * - **`record_all`** — record/replay by default; discovery writes keys on; flip paths off to exclude.
 * - **`off`** — no discover/gate (legacy ungated `recordMode`).
 */
export type DomainPathRulesMode = 'allowlist' | 'record_all' | 'off';

/**
 * Exclude **recording** only (mock replay unchanged) when an outbound URL matches the host hierarchy and optional pathname prefix.
 *
 * - **`host`**: **`example.com`** matches that host plus any subdomain (**`*.example.com`**). **`staging.example.com`** matches only **`staging.example.com`** and its subdomains, not **`api.example.com`**.
 * - **`pathPrefix`**: when set (e.g. **`/billing`**), exclusion applies only when the URL pathname equals that segment or begins with **`/billing/`**. Omit to exclude the entire host subtree from recording.
 *
 * Prefer {@link MockifyerConfig.recordingExclusions}; env **`MOCKIFYER_RECORDING_EXCLUSIONS`** / **`MOCKIFYER_RECORDING_EXCLUSION_HOSTS`** also apply when set ({@link parseRecordingExclusionsEnv}).
 */
export interface RecordingExclusion {
  /** Host name only (optionally pasted with `https://` — sanitized). No port segment. */
  host: string;
  /** Restrict exclusion to URLs under this pathname (leading `/` normalized). Omit = whole host subtree. */
  pathPrefix?: string;
}

export interface MockifyerConfig {
  mockDataPath: string;
  /**
   * Optional logical client lane identifier used for scenario isolation.
   *
   * Preferred: set `process.env.MOCKIFYER_CLIENT_ID` in dev/CI (env should win at startup).
   * Fallback: set this field directly when env injection is not convenient.
   * After `setupMockifyer`, you can call `setClientId(lane)` on the returned client to switch lanes at runtime
   * (mockifyer-fetch and mockifyer-axios). Startup resolution is unchanged if you never call it.
   */
  clientId?: string;
  /**
   * Optional per-install/per-device identifier for observability in shared stores (e.g. dashboard + Redis proxy).
   *
   * This is NOT used for scenario isolation; it is intended to help the dashboard answer
   * "which devices are currently using this lane?".
   *
   * Recommended: a UUID/ULID persisted on the client device.
   */
  deviceId?: string;
  /**
   * When true, read `clientId` from native launch arguments (optional peer `react-native-launch-arguments`).
   * Maestro: `launchApp.arguments.mockifyerClientId`. See {@link launchArgumentClientIdKey}.
   * If a non-empty value is read, it **takes precedence** over `MOCKIFYER_CLIENT_ID` and `config.clientId`.
   * If the flag is on but the argument is missing, resolution falls back to `resolveClientId` (env, `config.clientId`, then defaults).
   */
  useLaunchArgumentsClientId?: boolean;
  /**
   * Default: `mockifyerClientId` (same as `MOCKIFYER_LAUNCH_ARGUMENT_CLIENT_ID_KEY` export).
   */
  launchArgumentClientIdKey?: string;
  /** When true, records real API responses to mock data files. When false, uses existing mock data. */
  recordMode?: boolean;
  /**
   * Selective response recording: controls which URLs save full response bodies vs request-only stubs.
   * 
   * - **`false`** or **omitted**: request-only stubs for all URLs (default)
   * - **`true`**: full response bodies for all URLs
   * - **`Array<string | RegExp>`**: selective allowlist:
   *   - **String patterns** match:
   *     - Host: `"api.example.com"` (exact) or `"*.example.com"` (wildcard subdomain)
   *     - Host + path: `"api.example.com/v1/*"` (glob)
   *   - **RegExp**: matches the full URL
   * 
   * URLs matching the allowlist save full responses AND replay immediately (no `alwaysUseRealApi`).
   * Non-matching requests save request-only stubs into `_scratch` (same as today).
   * 
   * Env **`MOCKIFYER_RECORD_RESPONSES=true`** captures everything (global override).
   * Env **`MOCKIFYER_RECORD_RESPONSES_FOR=host1,host2`** sets a comma-separated allowlist.
   * Precedence: env boolean → env list → config array → config boolean → default (false).
   * 
   * Domain-path rule `recordResponses` is a separate gate (whether the path may record at all).
   * 
   * Example:
   * ```typescript
   * recordResponses: ['api.example.com', '*.staging.com', /\/v2\/users/]
   * ```
   */
  recordResponses?: boolean | Array<string | RegExp>;
  /** When true, throws an error if no mock data is found for a request. 
   * Note: This is automatically set to false when recordMode is true, as real API calls are needed for recording. */
  failOnMissingMock?: boolean;
  /**
   * When Mockifyer runs for each outbound HTTP call (mock replay, request limits, recording).
   *
   * | Mode | Behavior |
   * |------|----------|
   * | `always` (default) | All requests use Mockifyer (still subject to `excludedUrls` and internal bypasses). |
   * | `client_id_header` | If the outbound request has a **non-empty** `X-Mockifyer-Client-Id`, **or** the active inbound request already carried that header (downstream hops inherit activation). The service's own `clientId` / `proxy.baseUrl` never activates it; requests without the header go out untouched (no `X-Mockifyer-*` headers). Activation alone does not turn on inline trace. |
   * | `off` | Mockifyer does not intercept; plain HTTP. |
   *
   * Env **`MOCKIFYER_ACTIVATION_MODE`** overrides this when set to `always`, `client_id_header`, or `off`.
   */
  activationMode?: MockifyerActivationMode;
  useGlobalAxios?: boolean;
  /** When true and httpClientType is 'fetch', patches the global fetch function to use Mockifyer */
  useGlobalFetch?: boolean;
  /**
   * React Native / `setupMockifyerForReactNative`: when Mockifyer may patch `fetch` at startup.
   * Prefer **`MOCKIFYER_MODE`** env; this field overrides env when set.
   * Use **`runtimeMode: 'manual'`** to patch but start disabled (enable via GUI).
   */
  runtimeMode?: MockifyerRuntimeMode;
  /**
   * When true, Mockifyer starts disabled at runtime (all requests bypass).
   * Use `enableMockifyer()` to turn it on. When false (default), Mockifyer starts enabled.
   * 
   * **Prefer `runtimeMode: 'manual'`** for the same behavior with clearer intent.
   * This option remains for backwards compatibility.
   */
  startDisabled?: boolean;
  /**
   * Persist {@link enableMockifyer} / {@link disableMockifyer} across app restarts.
   *
   * - **`true`** — use AsyncStorage (React Native) or `localStorage` (web) when available
   * - **custom storage** — any `{ getItem, setItem }` (e.g. your own AsyncStorage wrapper)
   *
   * With **`runtimeMode: 'manual'`**, first launch starts disabled; after the user enables once,
   * the next launch restores **enabled**. Pair with {@link initialRuntimeEnabled} when you load
   * storage yourself before `setupMockifyer` (sync APIs).
   */
  persistRuntimeEnabled?:
    | boolean
    | {
        getItem(key: string): Promise<string | null> | string | null;
        setItem(key: string, value: string): Promise<void> | void;
      };
  /**
   * Explicit initial runtime enable state (overrides `startDisabled` / `runtimeMode: 'manual'`).
   * Set after loading persisted preference in async setup (see `setupMockifyerForReactNative`).
   */
  initialRuntimeEnabled?: boolean;
  /** Optional title for the startup configuration log block (see `logMockifyerInitSummary`). */
  initLog?: { headline?: string };
  recordSameEndpoints?: boolean; // When false, don't record the same endpoint again
  /**
   * When true (and {@link MockifyerConfig.recordMode} is on), newly recorded mocks are saved with
   * {@link MockData.alwaysUseRealApi} so they stay on the live API until activated in the dashboard.
   * Env **`MOCKIFYER_RECORD_NEW_AS_PASSTHROUGH`** overrides this field when set.
   */
  recordNewMocksAsPassthrough?: boolean;
  /**
   * When true, existing passthrough recordings (`alwaysUseRealApi`) are updated in place on each
   * real API response instead of skipping save. Env **`MOCKIFYER_REFRESH_PASSTHROUGH_RECORDINGS`** overrides.
   */
  refreshPassthroughRecordings?: boolean;
  /**
   * Query-aware similar matching. 
   * - `true` (default): query-aware strict matching (new behavior)
   * - `{ queryParams: 'strict' }`: same as true
   * - `{ queryParams: 'ignore' }`: legacy path-only matching (escape hatch)
   * - `false`: disable similar matching
   */
  useSimilarMatch?: boolean | { queryParams: 'strict' | 'ignore' };
  useSimilarMatchCheckResponse?: boolean; // When true, check response data when using similar match
  similarMatchRequiredParams?: string[]; // Query parameters that must match for similar match to be used (e.g., ['season', 'league']). If not set, all query params are ignored by default.
  similarMatchIgnoreAllQueryParams?: boolean; // When true, explicitly ignore all query parameters when matching (matches on path and method only). This is the default behavior when similarMatchRequiredParams is not set, but this flag makes it explicit.
  dateManipulation?: {
    // Fixed date to use instead of current date
    fixedDate?: string | Date;
    // Offset in milliseconds from current date
    offset?: number;
    // Optional timezone for date operations
    timezone?: string;
  };
  /**
   * When true (default), Mockifyer will NOT read date overrides from `date-config.json` on disk.
   *
   * This prevents accidental fixed-date overrides from local files when running with Redis/proxy.
   * Set to `false` only if you explicitly want the legacy file-based date config fallback.
   */
  disableDateConfigFileFallback?: boolean;
  /**
   * Default scenario name before file-based defaults (see **`getCurrentScenario`** precedence table in docs).
   * Same precedence as **`scenarios.default`**; **`defaultScenario`** wins when both are set.
   *
   * @example use when you prefer a flat config field rather than **`scenarios: { default: 'staging' }`**.
   */
  defaultScenario?: string;
  scenarios?: {
    default?: string;
    [key: string]: string | undefined;
  };
  /**
   * When true (or **`MOCKIFYER_STRICT_SCENARIO=true`**), and **`proxy.baseUrl`** is set, outbound traffic is not routed
   * through Mockifyer until **`clientId`** (lane) or **`proxy.scenario`** is explicitly set — passthrough plain HTTP otherwise.
   * When combined with {@link intendedProxyBaseUrl} (dashboard proxy intended but unavailable), local hybrid/filesystem
   * recording is blocked.
   * See **`isExplicitProxyScenarioContext`** / **`resolveStrictScenarioResolution`** in **`@sgedda/mockifyer-core`**.
   */
  strictScenarioResolution?: boolean;
  /**
   * Set when init intended dashboard/Redis proxy but the proxy is not active (e.g. health check failed).
   * With {@link strictScenarioResolution}, blocks local filesystem/hybrid/Metro mock saves.
   */
  intendedProxyBaseUrl?: string;
  requestMatching?: {
    headers?: string[];
    /**
     * Query parameters to ignore when matching requests.
     * Accepts:
     * - Exact parameter names (case-insensitive): `'utm_source'`
     * - RegExp objects: `/^utm_/i`
     * - String regex form: `"/^utm_/i"` (parsed into RegExp)
     */
    ignoreQueryParams?: Array<string | RegExp>;
    /**
     * When true, strip origin (protocol + host + port) from URLs before generating request keys.
     * Same-origin and relative requests match by path + query regardless of origin.
     * Useful for browser/web environments where recordings made against one origin should replay on another.
     * Default false: full URL including origin is used (backward compatible).
     */
    originRelative?: boolean;
  };
  // HTTP client configuration
  baseUrl?: string;
  /**
   * Where relative URLs go on a mock miss after {@link baseUrl} rewrites the match key.
   *
   * - `'base'` (default): match key **and** network target use the resolved absolute URL
   *   (fully backward compatible).
   * - `'same-origin'`: match key still uses `baseUrl` (fixtures recorded against a remote host
   *   keep matching), but on a miss the real request keeps the original relative URL so a
   *   browser / Expo web demo hits its own origin (e.g. Cloudflare Pages functions) instead of
   *   production. In Node and React Native native (no page origin), falls back to `'base'`.
   *
   * Absolute URLs are unaffected. With a dashboard proxy, `'same-origin'` also asks the proxy
   * not to upstream the remote host — the client performs the same-origin fetch itself.
   */
  relativeUrlPassthrough?: 'same-origin' | 'base';
  defaultHeaders?: Record<string, string>;
  axiosInstance?: any;
  /** Headers to anonymize when saving mock data (defaults to common API key headers). Set to empty array to disable. */
  anonymizeHeaders?: string[];
  /** Query parameters to anonymize when saving mock data (defaults to common API key params). Set to empty array to disable. */
  anonymizeQueryParams?: string[];
  /** URLs or URL patterns to fully bypass Mockifyer (no proxy, mock lookup, or recording).
   * Supports partial matches (e.g., 'login.microsoftonline.com' matches any URL containing that string).
   * Defaults include Mockifyer Metro internals (save/clear/sync/scenario-config) and Resend.
   * Set to empty array to disable all exclusions. */
  excludedUrls?: string[];
  /**
   * URLs or URL patterns that bypass mocking/recording but still receive correlation headers
   * (X-Mockifyer-Request-Id, X-Mockifyer-Client-Id) for parent-child trace linking.
   * Useful for browser-to-function-to-API hops where the middle function should passthrough
   * but still appear in the trace.
   * Supports partial matches like excludedUrls.
   */
  passthroughUrls?: string[];
  /**
   * Host-based (optional path-prefix) rules that turn off **recording** only.
   *
   * Requests still replay from existing mocks where applicable and still hit the real API on miss; responses are simply not persisted when they match any rule ({@link shouldExcludeRecording}).
   *
   * Combined with **`MOCKIFYER_RECORDING_EXCLUSIONS`** (JSON) and **`MOCKIFYER_RECORDING_EXCLUSION_HOSTS`** when those env vars are set.
   *
   * @see {@link RecordingExclusion}
   */
  recordingExclusions?: RecordingExclusion[];
  /**
   * Domain-path rules mode for Hybrid/filesystem record + replay gating.
   * Env **`MOCKIFYER_DOMAIN_PATH_RULES_MODE`** overrides when set. Default **`allowlist`**.
   */
  domainPathRulesMode?: DomainPathRulesMode;
  /**
   * Optional HTTP proxy mode for environments that can't access the database provider directly (e.g. React Native + Redis).
   * When set, network requests can be routed through a proxy service (e.g. mockifyer-dashboard) which serves mocks and/or forwards upstream.
   */
  proxy?: {
    /** Base URL for the proxy service (e.g. `http://localhost:3002`) */
    baseUrl: string;
    /** Optional scenario override for the proxy lookup */
    scenario?: string;
    /**
     * Dashboard proxy: when **`true`**, JSON body to **`/api/proxy`** includes **`"record": true`** (persist on miss when the server allows).
     * When **`false`**, sends **`"record": false`** (never persist on that client).
     * When **omitted** (fetch SDK), the **`record`** field is **omitted** so the dashboard uses **per-scenario** `proxyConfig.recordOnMiss` (Redis default: record on miss).
     * Optional env **`MOCKIFYER_PROXY_RECORD_ON_MISS`** applies when this field is omitted and **`proxy.baseUrl`** is set (see **`parseProxyRecordOnMissEnv`**).
     */
    recordOnMiss?: boolean;
    /**
     * Selective response recording for dashboard proxy.
     * 
     * - **`false`** or **omitted**: request-only stubs for all URLs (default)
     * - **`true`**: full response bodies for all URLs
     * - **`Array<string | RegExp>`**: selective allowlist (same as top-level `recordResponses`)
     * 
     * Env **`MOCKIFYER_RECORD_RESPONSES`** / **`MOCKIFYER_RECORD_RESPONSES_FOR`** override.
     * (Also gates local filesystem/hybrid body capture via `resolveLocalRecordResponses`.)
     */
    recordResponses?: boolean | Array<string | RegExp>;
    /**
     * When true (default when `baseUrl` is set), dashboard Redis proxy does not fall back to global
     * `active_scenario` if `clientId` is set but `client_scenario:{clientId}` is missing — upstream passthrough only.
     * Override via **`MOCKIFYER_STRICT_LANE_SCENARIO`** env (wins over this field).
     */
    strictLaneScenario?: boolean;
    /**
     * When the dashboard proxy records a response to Redis, also persist the same mock on this client
     * (filesystem, hybrid/expo scenario folder, or Metro `mockifyer-save` when using in-memory + strict proxy).
     * Env **`MOCKIFYER_PROXY_MIRROR_TO_CLIENT`** (`true`/`1`) enables when this field is omitted.
     */
    mirrorRecordedMocksToClient?: boolean;
    /**
     * When true, dashboard `/api/proxy` upstream `fetch` skips TLS certificate verification
     * (`rejectUnauthorized: false`), matching axios `httpsAgent` usage for internal CAs.
     * Env **`MOCKIFYER_UPSTREAM_TLS_INSECURE`** (`true`/`1`) overrides when set.
     */
    upstreamTlsInsecure?: boolean;
  };
  /**
   * Best-effort traffic log to mockifyer-dashboard (`POST /api/network-events`).
   * Uses `proxy.baseUrl` when `dashboardBaseUrl` is omitted. Env **`MOCKIFYER_DASHBOARD_URL`** overrides.
   */
  networkLog?: {
    /** When false, disables SDK-side network log POSTs (dashboard proxy may still log). */
    enabled?: boolean;
    dashboardBaseUrl?: string;
    /** When true, include truncated request/response body previews in events. */
    captureBodies?: boolean;
    /**
     * When true (default) and {@link captureBodies} is on, oversized bodies are written
     * async to `atlas-html/bodies/` (Node or Metro) so Atlas can offer “Download full”.
     */
    spillBodies?: boolean;
    /**
     * When true, stamp `X-Mockifyer-Include-Trace: 1` on outbound hops so downstream
     * Mockifyer services return nested `mockifyerTrace` hops. Child hops are
     * re-emitted into the network log / Metro Atlas stream with `parentRequestId`.
     *
     * Also turns on automatically while an Atlas `t` capture session is active
     * (response bodies stay opt-in — see {@link includeTraceBodies}). Set `false` to keep it off
     * even during capture. HAL/auth unwrap peels legacy envelopes so login stays safe.
     * Nested hops include outbound headers and the request body so the live stream can re-call them.
     */
    includeTraceHeader?: boolean;
    /**
     * When true with include-trace (config or Atlas `t`), also request response body previews on
     * nested hops (`X-Mockifyer-Include-Trace-Bodies: 1`). Off by default — heavier payloads.
     * Request bodies are included whenever include-trace is on (needed to replay the hop).
     */
    includeTraceBodies?: boolean;
    /**
     * Additional query param names to redact in network log events (case-insensitive).
     * Combined with defaults: key, api_key, apikey, token, access_token, password, secret, signature.
     */
    extraRedactQueryParams?: string[];
    /**
     * When true, emit verbose `[Mockifyer-NetworkLog]` / `[Worker Fetch]` console diagnostics.
     * Off by default — no console noise in production.
     */
    debug?: boolean;
    /** In-process ring buffer for crash forensics (works without dashboard URL). */
    flightRecorder?: {
      enabled?: boolean;
      maxEvents?: number;
      maxIncidents?: number;
    };
    /** App crash / ErrorBoundary incidents posted to dashboard network log. */
    incidents?: {
      enabled?: boolean;
      postToDashboard?: boolean;
    };
  };
  /**
   * CMS / surface atlas + usage annotations on the network trace spine.
   * Env **`MOCKIFYER_ATLAS`**: `off` \| `live` \| `session` (wins over this field).
   *
   * Prefer trace-first: {@link setAtlasUsageContext} / {@link useMockifyerScreenSession}
   * auto-tags outbound hops; {@link recordUsage} / CMS {@link capturePresentation} attach
   * after-the-fact by `requestId`. See Network dashboard "used by".
   */
  atlas?: {
    /** When false, all atlas capture is a no-op. */
    enabled?: boolean;
    /** `off` (default) \| `live` (stream to dashboard) \| `session` (bounded run). */
    mode?: 'off' | 'live' | 'session';
    /** Dashboard origin for `POST /api/atlas/events`. Falls back to networkLog / proxy / `MOCKIFYER_DASHBOARD_URL`. */
    dashboardBaseUrl?: string;
    /** How much of component props to store: `sample` (default) \| `schema` \| `full` \| `off`. */
    captureValues?: 'off' | 'sample' | 'schema' | 'full';
    /** Max UTF-8 bytes for serialized props snapshots (default 8192). */
    maxShownBytes?: number;
    /**
     * Directory for self-contained Atlas auto-doc HTML written on capture (Node).
     * Env **`MOCKIFYER_ATLAS_HTML_PATH`** wins when set.
     * When atlas is enabled and this is unset, Node defaults to `{mockDataPath}/atlas-html`.
     * Open `{path}/index.html` in VS Code / a browser.
     */
    htmlOutputPath?: string;
    /** Opt-in screen screenshots — requires {@link registerAtlasScreenshotCapturer}. Default false. */
    captureScreenshots?: boolean;
    /** Delay after paint before screenshot (default 600). Avoids skeleton frames. */
    screenshotSettleMs?: number;
    /**
     * When to write PNGs under `atlas-html/screenshots/`.
     * - `on-flush` (default): buffer in memory; write on Dev Menu render / crash export
     * - `immediate`: write as soon as captured
     */
    screenshotPersist?: 'immediate' | 'on-flush';
  };
  /**
   * Optional storage backend for mocks. Defaults to filesystem under `mockDataPath`.
   * Use `redis` with `mockifyer-fetch` (Node) for a shared Redis-backed store; requires `ioredis`.
   * `mockifyer-axios` currently supports filesystem only for mock lookup.
   */
  databaseProvider?: {
    /** Provider: filesystem (default), sqlite, memory, expo-filesystem, hybrid, or redis (Node + fetch). */
    type?: 'filesystem' | 'sqlite' | 'memory' | 'expo-filesystem' | 'hybrid' | 'redis';
    /**
     * Path or connection URL: mock directory, SQLite file, or Redis URL (e.g. `redis://127.0.0.1:6379`).
     * For Redis, defaults to `MOCKIFYER_REDIS_URL` or `redis://127.0.0.1:6379`.
     */
    path?: string;
    /** Additional provider-specific options (e.g., metroPort for hybrid provider, getClientId for live lane updates with redis) */
    options?: Record<string, any>;
  };
  /** Test generation configuration */
  generateTests?: {
    /** Enable automatic test generation when mocks are saved */
    enabled?: boolean;
    /** Test framework to use: 'jest' (default), 'vitest', or 'mocha' */
    framework?: 'jest' | 'vitest' | 'mocha';
    /** Output path for generated tests (default: './tests/generated') */
    outputPath?: string;
    /** Test file naming pattern with placeholders: {endpoint}, {method}, {scenario} (default: '{endpoint}.test.ts') */
    testPattern?: string;
    /** Include setup code in generated tests (default: true) */
    includeSetup?: boolean;
    /** Group tests by: 'endpoint', 'scenario', or 'file' (default: 'file') */
    groupBy?: 'endpoint' | 'scenario' | 'file';
    /** If true, only generate one test per endpoint (method + pathname), ignoring query parameters (default: false) */
    uniqueTestsPerEndpoint?: boolean;
  };
  /** Logging configuration
   * - 'none': No logs (errors still logged)
   * - 'error': Only errors
   * - 'warn': Errors and warnings
   * - 'info': Errors, warnings, and info messages (default)
   * - 'debug': All logs including debug messages
   */
  logging?: 'none' | 'error' | 'warn' | 'info' | 'debug';
  /**
   * How to replay mocks that include {@link StoredResponse.stream} chunk timing.
   * - `original` — emit chunks with recorded inter-chunk delays
   * - `accelerated` (default) — compress the timeline so total wait stays bounded
   * - `immediate` — emit all chunks with no delay
   *
   * Mocks without `stream` are unchanged (single flat body).
   */
  streamReplay?: StreamReplayMode;
  /**
   * Max UTF-8 bytes to capture when recording a streaming response (SSE / chunked).
   * Default: 1_000_000 (1 MiB). When the cap is hit the recording is marked `truncated`.
   */
  streamRecordMaxBytes?: number;
  /**
   * Max wall-clock ms to capture when recording a streaming response.
   * Default: 30_000. When the cap is hit the recording is marked `truncated`.
   */
  streamRecordMaxDurationMs?: number;
}

export interface StoredRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  data?: any;
  queryParams?: Record<string, string>;
}

/** Kind of recorded HTTP response stream. */
export type StreamKind = 'sse' | 'bytes';

/**
 * How {@link StoredResponse.stream} chunks are paced on replay.
 * @see MockifyerConfig.streamReplay
 */
export type StreamReplayMode = 'original' | 'accelerated' | 'immediate';

/** One recorded body chunk with time since the first chunk (or stream start). */
export interface StoredStreamChunk {
  /** Milliseconds after the first chunk (first chunk is typically 0). */
  offsetMs: number;
  /** UTF-8 text of this chunk. */
  data: string;
}

/**
 * Optional chunk timeline for SSE / chunked responses.
 * {@link StoredResponse.data} remains the concatenated body for backward compatibility.
 */
export interface StoredResponseStream {
  kind: StreamKind;
  chunks: StoredStreamChunk[];
  /** Delay from response headers received until the first chunk (ms). */
  firstChunkDelayMs?: number;
  /** True when recording stopped due to byte/duration cap while the upstream stream was still open. */
  truncated?: boolean;
}

export interface StoredResponse {
  status: number;
  /**
   * Response payload. Prefer `data`; some recorded fixtures use {@link body} instead.
   * Optional so body-only fixtures type-check. Runtime normalizes `body` → `data` when serving.
   * Request-only stubs typically set `data: null` with `status: 0`.
   */
  data?: any;
  /**
   * Alternate recorded payload field (same semantics as {@link data}).
   * Accepted for fixtures that were recorded with `response.body` instead of `response.data`.
   */
  body?: any;
  headers: Record<string, string>;
  /**
   * Optional recorded stream timeline. When present, fetch replay can emit a real
   * `ReadableStream` paced by {@link MockifyerConfig.streamReplay}.
   * Omitting this field preserves legacy flat-body behaviour.
   */
  stream?: StoredResponseStream;
}

/**
 * When serving a mock, rewrite these response paths to a date derived from the
 * manipulated current date (see `getCurrentDate` in mockifyer-core) plus optional offsets.
 */
export interface MockResponseDateOverride {
  /** Dot-separated path from `response.data` root. Use numeric segments for array indices (e.g. `items.0.expiresAt`). */
  path: string;
  /**
   * Which instant to offset from.
   *
   * - `now` (default): use the manipulated "current" date (`getCurrentDate`) when configured, else real time.
   * - `response`: **DEPRECATED.** Older recordings may still have this value persisted on disk/Redis.
   *   Since core 1.8.20, `base: 'response'` is treated identically to `base: 'now'` to avoid drift caused
   *   by stale recorded timestamps (e.g. the recorded value being "frozen" at an earlier fixed date).
   *   The original recorded value is NEVER used as the offset base anymore.
   */
  base?: 'now' | 'response';
  /** Milliseconds added to manipulated now (default 0). */
  offsetMs?: number;
  /** Optional day/hour/minute offsets (combined with offsetMs). */
  offsetDays?: number;
  offsetHours?: number;
  offsetMinutes?: number;
  /**
   * How to encode the value. If omitted, inferred from the existing value (ISO-like string vs unix s/ms).
   *
   * - `unix-ms` / `unix-s` always write a number (explicit encoding wins over a string original).
   * - `iso` writes a string. When the original field is an ISO-like string, the original shape is
   *   preserved (date-only, naive, offset, or `Z`) instead of rewriting via `Date#toISOString()`.
   * - When the path is a GraphQL/JSON object, date-like children are rewritten in place so
   *   `__typename` and sibling fields stay intact.
   */
  format?: 'iso' | 'unix-ms' | 'unix-s';
}

/**
 * How a field override combines with the existing value at `path`.
 * - **`replace`** (default) — set `value` at the path.
 * - **`extend`** — if existing is an array, append item(s); if an object, shallow-merge keys; otherwise replace.
 * - **`remove`** — delete the path (array index splice or object key delete). `value` is ignored.
 */
export type MockResponseFieldOverrideMode = 'replace' | 'extend' | 'remove';

/**
 * When serving a mock, replace values at dot-paths under `response.data` without mutating the stored body.
 * Applied at replay before {@link MockResponseDateOverride}.
 */
export interface MockResponseFieldOverride {
  /** Dot-separated path from `response.data` root (e.g. `bookings.0.status`). */
  path: string;
  /** Value to set or extend with. Ignored when {@link mode} is `remove`. */
  value?: unknown;
  /**
   * Default `replace`. Use `extend` to append to arrays or merge into objects.
   * Use `remove` to delete an array index or object key at `path`.
   */
  mode?: MockResponseFieldOverrideMode;
}

export interface CopyArrayItemParams {
  /** Dot path to the array from `response.data` root (e.g. `bookings` or `data.bookings`). */
  arrayPath: string;
  /** Index of the existing item to clone. */
  fromIndex: number;
  /** Fields to merge onto the clone (keys are dot-paths relative to the item root). */
  itemOverrides?: Record<string, unknown>;
  /** Where to insert the clone. Default `append`. */
  insertAt?: 'append' | 'prepend' | number;
}

export interface MockData {
  request: StoredRequest;
  response: StoredResponse;
  timestamp: string;
  duration?: number; // Request duration in milliseconds
  scenario?: string;
  sessionId?: string; // Unique identifier for grouping related requests
  /** Unique id for this outbound hop (see request correlation headers). */
  requestId?: string;
  /** Id of the outbound request that triggered this hop (most recent caller). */
  parentRequestId?: string;
  /**
   * Every caller seen for this recording, oldest first (includes {@link parentRequestId}).
   * A shared downstream hop (e.g. one REST call made by several GraphQL operations) is
   * stored once per request key, so it needs more than one parent to nest under each caller.
   */
  parentRequestIds?: string[];
  /** Optional: when serving this mock, replace dates at the given paths relative to manipulated current date. */
  responseDateOverrides?: MockResponseDateOverride[];
  /** Optional: when serving this mock, replace field values at the given paths (overlay on stored body). */
  responseFieldOverrides?: MockResponseFieldOverride[];
  /**
   * Optional: override the HTTP status code when serving this mock (e.g. 500 for error simulation, 429 for rate limiting).
   * When set, replaces `response.status` at replay time without mutating the stored mock.
   */
  statusOverride?: number;
  /**
   * Optional: delay in milliseconds before returning the mock response (simulates slow network or processing).
   * Applied before status override and response body preparation.
   */
  responseDelayMs?: number;
  /**
   * When true, this recording is never served as a mock: the real API is always called when Mockifyer is enabled.
   * The file is still kept (e.g. for documentation or for updating while recording).
   * New recordings default this to **true** (store the body, keep calling live) until disabled in the dashboard; see **`MOCKIFYER_RECORD_DEFAULT_ALWAYS_USE_REAL_API`**.
   */
  alwaysUseRealApi?: boolean;
  /**
   * When true, the next outbound request fetches upstream, updates the stored response body, clears this flag,
   * and returns the live response (with {@link responseDateOverrides} applied when configured).
   */
  refreshOnNextRequest?: boolean;
  /**
   * When true, every request fetches upstream, updates the stored response body, and returns the live response
   * (with {@link responseDateOverrides} applied when configured). The mock remains active (not passthrough).
   */
  alwaysRefreshFromLive?: boolean;
  /**
   * Request registered in the corpus without a captured response yet.
   * Implies live API until a response is stored and {@link alwaysUseRealApi} is cleared.
   */
  responsePending?: boolean;
  /**
   * Request-only placeholder so hops UI can show a `parentRequestId` that was never
   * recorded (ALS gap / concurrent race). Storage URL is always synthetic
   * (`mockifyer://inbound-parent/…`); see {@link inboundParentDisplay}.
   */
  inboundParentStub?: boolean;
  /** Real inbound method/url for hops display when {@link inboundParentStub} is set. */
  inboundParentDisplay?: { method: string; url: string };
}

// Environment variable names
export const ENV_VARS = {
  /** `off` \| `on` \| `launch_client` \| `manual` — RN startup gate; unset defaults to **`on`** via {@link MockifyerRuntimeMode}. */
  MOCK_RUNTIME_MODE: 'MOCKIFYER_MODE',
  MOCK_RECORD: 'MOCKIFYER_RECORD',
  MOCK_PATH: 'MOCKIFYER_PATH',
  MOCK_SCENARIO: 'MOCKIFYER_SCENARIO',
  /**
   * Positive integer — max mock files / Redis mock hashes per scenario.
   * Applies to filesystem {@link checkRequestLimit} and Redis mock writes.
   * Unset = no scenario cap.
   */
  MOCK_MAX_REQUESTS_PER_SCENARIO: 'MOCKIFYER_MAX_REQUESTS_PER_SCENARIO',
  /**
   * Positive integer — max distinct Redis mock hashes per METHOD+host+pathname
   * (default **200**). Set `0` / `off` / `false` / `no` to disable. Guards high-cardinality POSTs.
   */
  MOCK_MAX_MOCKS_PER_PATH: 'MOCKIFYER_MAX_MOCKS_PER_PATH',
  /**
   * Positive seconds — Redis TTL for mocks under the ephemeral `_scratch` scenario
   * (unset / unscoped traffic). Default **86400** (24h). Named scenarios (including `default`) stay durable.
   */
  MOCK_SCRATCH_SCENARIO_TTL_SEC: 'MOCKIFYER_SCRATCH_SCENARIO_TTL_SEC',
  MOCK_CLIENT_ID: 'MOCKIFYER_CLIENT_ID',
  /** Active override group id for this process (wins over scenario default; below explicit header/body). */
  MOCK_OVERRIDE_GROUP: 'MOCKIFYER_OVERRIDE_GROUP',
  MOCK_DATE: 'MOCKIFYER_DATE',
  MOCK_DATE_OFFSET: 'MOCKIFYER_DATE_OFFSET',
  MOCK_TIMEZONE: 'MOCKIFYER_TIMEZONE',
  MOCK_USE_SIMILAR_MATCH: 'MOCKIFYER_USE_SIMILAR_MATCH',
  MOCK_USE_SIMILAR_MATCH_CHECK_RESPONSE: 'MOCKIFYER_USE_SIMILAR_MATCH_CHECK_RESPONSE',
  /** `always` \| `client_id_header` \| `off` — see {@link MockifyerConfig.activationMode}. */
  MOCK_ACTIVATION_MODE: 'MOCKIFYER_ACTIVATION_MODE',
  /**
   * **`true|false`** — overrides {@link MockifyerConfig.strictScenarioResolution} when set.
   */
  MOCK_STRICT_SCENARIO: 'MOCKIFYER_STRICT_SCENARIO',
  /** Dashboard proxy: lane-only scenario (no global fallback) when `clientId` is set. */
  MOCK_STRICT_LANE_SCENARIO: 'MOCKIFYER_STRICT_LANE_SCENARIO',
  /**
   * **`true`** | **`false`** — sets `MockifyerConfig.proxy.recordOnMiss` when **`proxy.baseUrl`** is set and **`recordOnMiss`** is not already set in config.
   * Does not apply to React Native presets that always pass an explicit boolean for proxy recording.
   */
  MOCK_PROXY_RECORD_ON_MISS: 'MOCKIFYER_PROXY_RECORD_ON_MISS',
  /**
   * When not `false`, new recordings get **`alwaysUseRealApi: true`** (store body, keep using live API until disabled in the UI).
   */
  MOCK_RECORD_DEFAULT_ALWAYS_USE_REAL_API: 'MOCKIFYER_RECORD_DEFAULT_ALWAYS_USE_REAL_API',
  /** New recordings default to passthrough until activated in the dashboard. */
  MOCK_RECORD_NEW_AS_PASSTHROUGH: 'MOCKIFYER_RECORD_NEW_AS_PASSTHROUGH',
  /**
   * When `false`, persist request-only stubs (`responsePending`) instead of full responses
   * (dashboard proxy + local filesystem/hybrid saves).
   */
  MOCK_RECORD_RESPONSES: 'MOCKIFYER_RECORD_RESPONSES',
  /** Comma-separated list of hosts/patterns for selective response recording. */
  MOCK_RECORD_RESPONSES_FOR: 'MOCKIFYER_RECORD_RESPONSES_FOR',
  /** Overwrite passthrough recordings on each live API response. */
  MOCK_REFRESH_PASSTHROUGH_RECORDINGS: 'MOCKIFYER_REFRESH_PASSTHROUGH_RECORDINGS',
  /** Dashboard origin for optional SDK network log POSTs (`/api/network-events`). */
  MOCK_DASHBOARD_URL: 'MOCKIFYER_DASHBOARD_URL',
  /**
   * Metro hop stream for `mockifyer-atlas`: `on` \| `off` (auto when unset —
   * enabled if `METRO_PORT` is set or React Native is detected).
   */
  MOCK_METRO_STREAM: 'MOCKIFYER_METRO_STREAM',
  /** Optional Metro origin override for hop stream (default `http://localhost:$METRO_PORT`). */
  MOCK_METRO_URL: 'MOCKIFYER_METRO_URL',
  /** `off` \| `live` \| `session` — CMS/surface atlas capture (see {@link MockifyerConfig.atlas}). */
  MOCK_ATLAS: 'MOCKIFYER_ATLAS',
  /**
   * Directory for Atlas auto-doc HTML written on capture (Node).
   * See {@link MockifyerConfig.atlas.htmlOutputPath}; default `{mockDataPath}/atlas-html` when atlas is on.
   */
  MOCK_ATLAS_HTML_PATH: 'MOCKIFYER_ATLAS_HTML_PATH',
  /** When `false`, disables atlas screenshot capture even if config enables it. */
  MOCK_ATLAS_SCREENSHOTS: 'MOCKIFYER_ATLAS_SCREENSHOTS',
  /** JSON array of `{ host, pathPrefix? }` — adds {@link RecordingExclusion} entries for dashboard proxy + merged into client exclusions when unset in config (see core `parseRecordingExclusionsEnv`). */
  MOCK_RECORDING_EXCLUSIONS: 'MOCKIFYER_RECORDING_EXCLUSIONS',
  /** Comma-separated hostnames-only exclusion list (apex + subdomain tree each). */
  MOCK_RECORDING_EXCLUSION_HOSTS: 'MOCKIFYER_RECORDING_EXCLUSION_HOSTS',
  /**
   * When `true`, dashboard `/api/proxy` upstream HTTPS calls skip certificate verification.
   * Client SDKs send this in the proxy envelope; the dashboard process env is a fallback when omitted.
   */
  MOCK_UPSTREAM_TLS_INSECURE: 'MOCKIFYER_UPSTREAM_TLS_INSECURE',
  /**
   * When `false`, skip endpoint-slot resolution while `recordMode` is on (always fall through to live/legacy).
   * Default `true` — slots behave like mock hits during record.
   */
  MOCK_SLOTS_IN_RECORD: 'MOCKIFYER_SLOTS_IN_RECORD',
  /** Master switch for endpoint slots when a scenario manifest exists. Default on when manifest present. */
  MOCK_USE_ENDPOINT_SLOTS: 'MOCKIFYER_USE_ENDPOINT_SLOTS',
  /** When not `false`, reject/skip slot serve on entityType mismatch. */
  MOCK_SLOT_ENTITY_TYPE_STRICT: 'MOCKIFYER_SLOT_ENTITY_TYPE_STRICT',
  /**
   * When `false`, skip serve-time `$pool` resolution (debug: leave raw `$pool` nodes in the body).
   * Default on — resolve refs before field/date overrides.
   */
  MOCK_POOL_REFS: 'MOCKIFYER_POOL_REFS',
  /**
   * When `false` / `0` / `off` / `no`, skip installing Node inbound hop capture
   * ({@link installNodeInboundRequestCorrelationCapture}). Default on when `setupMockifyer` runs.
   */
  MOCK_AUTO_INBOUND_CORRELATION: 'MOCKIFYER_AUTO_INBOUND_CORRELATION',
  /**
   * When `false` / `0` / `off` / `no`, do not assign/echo `X-Mockifyer-Request-Id` on HTTP responses
   * from the Node inbound patch. Default on (echo enabled). Read per request.
   */
  MOCK_ECHO_TRACE_ID: 'MOCKIFYER_ECHO_TRACE_ID',
  /**
   * `allowlist` \| `record_all` \| `off` — Hybrid/filesystem domain-path gate.
   * Unset defaults to **`allowlist`**. See {@link MockifyerConfig.domainPathRulesMode}.
   */
  MOCK_DOMAIN_PATH_RULES_MODE: 'MOCKIFYER_DOMAIN_PATH_RULES_MODE',
} as const;
