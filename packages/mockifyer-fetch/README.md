# @sgedda/mockifyer-fetch

HTTP mock record/replay for `fetch` API with in-memory provider support for browser and Expo web.

## Installation

```bash
npm install @sgedda/mockifyer-fetch @sgedda/mockifyer-core
```

## Node.js Usage

```typescript
import { setupMockifyer } from '@sgedda/mockifyer-fetch';

const mockifyer = setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: false,
  useGlobalFetch: true
});

// Your fetch calls are now mocked
const response = await fetch('https://api.example.com/data');
```

## Streaming responses (SSE / chunked)

When a live response is `text/event-stream` or chunked without `Content-Length`, Mockifyer can record a chunk timeline on `response.stream` while keeping `response.data` as the concatenated body (backward compatible).

```typescript
setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: true,
  recordResponses: true,
  useGlobalFetch: true,
  // 'accelerated' (default) | 'original' | 'immediate'
  streamReplay: 'accelerated',
  streamRecordMaxBytes: 1_000_000,
  streamRecordMaxDurationMs: 30_000,
});
```

- **Record:** the fetch body is teed — your caller still gets the live `ReadableStream` without extra buffering; recording respects the byte/duration caps and sets `truncated` when a cap is hit.
- **Replay:** mocks with `stream` rebuild a real `ReadableStream` paced by `streamReplay`. Mocks without `stream` behave exactly as before.
- **Proxy (phase 1):** dashboard `/api/proxy` still returns a JSON envelope; the client rebuilds the stream from stored chunks on mock-hit.
- **React Native:** if `ReadableStream` is unavailable, Mockifyer falls back to flat bodies (no crash).

Axios `responseType: 'stream'` and `EventSource` patching are not included in this release.

## Network Log & Dashboard Reporting

Mockifyer automatically reports network events to the dashboard for observability. This works in **all environments** including browsers, Node.js, and React Native.

### Configuration

```typescript
setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: false,
  useGlobalFetch: true,
  networkLog: {
    enabled: true,
    dashboardBaseUrl: process.env.MOCKIFYER_DASHBOARD_URL, // Set in dev/test only
    captureBodies: true,
    // Additional query params to redact (case-insensitive)
    // Defaults already include: key, api_key, apikey, token, access_token, password, secret, signature
    extraRedactQueryParams: ['customSecret', 'privateKey'],
  },
});
```

### Security & Privacy

- **Headers**: Sensitive headers (authorization, cookie, api keys) are automatically redacted
- **Query params**: Common secret params (key, api_key, token, access_token, password, secret, signature) are redacted by default
- **Request/response bodies**: Not sent unless `captureBodies: true`
- **Custom redaction**: Add extra query param names via `extraRedactQueryParams`
- **Original fetch**: Dashboard POSTs use the original unpatched fetch to avoid recursion
- **Error swallowing**: Dashboard POST failures are silently ignored to never break your app

### Browser-Specific Notes

When running in browsers with in-memory providers or preloaded mock data:
- **Configuration required**: Mock hits are reported ONLY when dashboard URL is configured
- Set `networkLog.dashboardBaseUrl` to your dashboard URL **in dev/test environments only**
- Do NOT hardcode a URL or use fallbacks (`|| 'http://localhost:3002'`) - that bakes URLs into production bundles
- Alternative: `proxy.baseUrl` (no env vars - Expo/Metro don't inline `process.env` dynamic lookups)
- No dashboard URL = no reporting (fully inert, no localhost default in production)
- Uses `fetch` for POSTs (works in all modern browsers, full CORS support)
- Reporting happens asynchronously on `setImmediate` / `setTimeout` to not delay responses

**⚠️ Common mistakes:**
- Forgetting to set dashboard URL in browser setups. Mocks will serve correctly, but no dashboard rows will appear.
- Using `process.env[varName]` - dynamic env lookups don't get inlined by Expo/Metro. Use config instead.

### Example with Dashboard

```typescript
import { setupMockifyerForWeb } from '@sgedda/mockifyer-fetch/web';
import defaultMocks from './fixtures/default.json';

await setupMockifyerForWeb({
  mocks: { default: defaultMocks },
  scenario: 'default',
  mode: 'on',
  useGlobalFetch: true,
  networkLog: {
    enabled: true,
    dashboardBaseUrl: 'http://localhost:3002',
    captureBodies: false, // Don't send bodies for security
    extraRedactQueryParams: ['appKey', 'sessionToken'],
  },
});

// Now all fetch calls (mock hits and misses) are reported to the dashboard
const response = await fetch('https://api.example.com/data?key=secret123');
// Dashboard will show this request with key=[REDACTED]
```

## Browser & Expo Web Usage

Use **`setupMockifyerForWeb`** (or the package `browser` entry) so Expo web / Vite never pull Node `fs`/`path`. Fixtures are preloaded into `MemoryProvider` (flat list or scenario-keyed map).

### Expo exports: `EXPO_PUBLIC_*` inside `@sgedda/mockifyer-*` is not inlined

babel-preset-expo’s env plugin is **gated off for `node_modules`** (`getInlineEnvVarsEnabled` → `!isNodeModule`). Metro’s serializer only injects a `process.env` object in **dev**. In **exported / production Expo web** builds, `process.env.EXPO_PUBLIC_*` reads inside `@sgedda/mockifyer-fetch` / `@sgedda/mockifyer-core` stay undefined — so dashboard URL and client id from env alone never reach the library.

Configure the hosted dashboard / lane with one of these (resolution order):

1. Explicit setup option (`proxyBaseUrl` / `clientId`)
2. HTML meta tags: `<meta name="mockifyer-dashboard-url" content="https://…">` and `<meta name="mockifyer-client-id" content="lane">`
3. Same-origin `mockifyer.config.json` (`{ "dashboardUrl": "https://…", "clientId": "lane" }` — fetched once, 404-tolerant, time-bounded)
4. `localStorage['mockifyer-dashboard-url']` / `localStorage['mockifyer-client-id']` (dev menu persists the dashboard URL)
5. `process.env` (`EXPO_PUBLIC_*` / `MOCKIFYER_*`) — still works in Metro **dev**
6. Existing client-id build-metadata defaults

**Skip fetch:** when an explicit option or meta tags already supply the dashboard URL *and* the client id (or `?mockifyerClientId=`), setup does **not** fetch `mockifyer.config.json`. That avoids a pointless 404 and up to ~800 ms of setup delay on sites that bake config into HTML.

**Base path:** the default config file is resolved against `document.baseURI` / `<base href>` (not a root-absolute `/mockifyer.config.json`), so Expo apps exported under a subpath like `/app/` load `/app/mockifyer.config.json`. Override with `<meta name="mockifyer-config-url" content="…">` or a same-origin `configUrl` option. Cross-origin URLs are rejected.

**SPA fallback:** if the config path returns `200` with `text/html` (common SPA rewrite), it is treated as “no config” with a single `console.debug` in non-production — not a silent JSON parse failure.

`?mockifyerClientId=` remains a client-id override. There is **no** query param for the dashboard URL (a crafted link must not redirect traffic through an attacker’s proxy).

### Start scenario (one-shot lane seed)

Use this when a shareable link should pick the visitor’s client-lane scenario **once per page load**, without pinning every proxy request (which would block live dashboard / dev-menu switching).

| Source | Name |
|--------|------|
| Setup option | `proxyStartScenario` |
| URL query (default) | `?mockifyerScenario=` |
| HTML meta | `<meta name="mockifyer-start-scenario" content="…">` |
| Custom query name | `proxyStartScenarioQueryParam` (default `mockifyerScenario`; `false` disables) |

Precedence: explicit option → query → meta. When set, `setupMockifyerForWeb` awaits `PUT /api/client-lanes/:clientId/scenario` **before** returning (and before the first proxied request). Later proxy bodies still omit `scenario`, so the lane stays under dashboard control. Failures log a warning and setup continues. This is **not** `proxyScenario` / `proxy.scenario` (those pin every request via `clientBodyScenarioOverride`).

```ts
await setupMockifyerForWeb({
  proxyBaseUrl: 'https://dashboard.example',
  clientId: 'demo-lane',
  // Or omit and rely on ?mockifyerScenario=heatwave / meta mockifyer-start-scenario
  proxyStartScenario: 'heatwave',
  mode: 'on',
});
```

```html
<meta name="mockifyer-dashboard-url" content="https://dashboard.example" />
<meta name="mockifyer-client-id" content="demo-lane" />
<meta name="mockifyer-start-scenario" content="heatwave" />
<!-- share: https://app.example/?mockifyerScenario=rainy-weekend -->
```

```html
<!-- index.html / Expo web template -->
<meta name="mockifyer-dashboard-url" content="https://dashboard.example" />
<meta name="mockifyer-client-id" content="demo-lane" />
<!-- Optional: when the export lives under a custom path -->
<!-- <meta name="mockifyer-config-url" content="assets/mockifyer.config.json" /> -->
```

```json
// public/mockifyer.config.json (copied into the web export; path follows <base href>)
{ "dashboardUrl": "https://dashboard.example", "clientId": "demo-lane" }
```

### Requirements

- Only the `memory` provider is supported (no filesystem/Redis/SQLite in browsers)
- Fixtures must be preloaded via `mocks`, `mocksUrl`, or `databaseProvider.options.fixtures` / `scenarioFixtures`
- Scenario selection matches RN semantics: `scenario` option, `instance.setScenario()`, or `MOCKIFYER_SCENARIO`
- Status override / delay on fixtures (`statusOverride`, `responseDelayMs`) work on replay
- **Network log reporting to dashboard works for mock hits in browser** when `networkLog.dashboardBaseUrl` is configured (misses are not reported in browser in-memory mode)

### Recommended: `setupMockifyerForWeb`

```typescript
import { setupMockifyerForWeb } from '@sgedda/mockifyer-fetch/web';
// Also available from '@sgedda/mockifyer-fetch' under the browser export condition
import defaultMocks from './fixtures/default.json';
import errorMocks from './fixtures/error.json';

const { status, instance } = await setupMockifyerForWeb({
  mocks: {
    default: defaultMocks, // MockData[]
    error: errorMocks,
  },
  scenario: 'default',       // or process.env.MOCKIFYER_SCENARIO
  mode: 'on',                // 'on' | 'off' | 'manual'
  failOnMissingMock: false,  // unmatched → real network
  useGlobalFetch: true,
});

if (status === 'active') {
  instance.setScenario('error'); // switches in-memory fixture set
}

const response = await fetch('https://api.example.com/users/1');
```

Load fixtures from a URL (fetched **before** `fetch` is patched):

```typescript
await setupMockifyerForWeb({
  mocksUrl: '/mock-data/bundle.json',
  scenario: 'default',
});
```

### Relative URL base + same-origin passthrough

When a static-hosted web demo (e.g. Cloudflare Pages) uses relative `fetch('/api/…')` but fixtures were recorded against a remote host, set `relativeUrlBase` / `baseUrl` for the **match key** and `relativeUrlPassthrough: 'same-origin'` so **misses** stay on the page origin:

```typescript
await setupMockifyerForWeb({
  relativeUrlBase: 'https://resfeber.app',
  relativeUrlPassthrough: 'same-origin', // default: 'base' (backward compatible)
  failOnMissingMock: false,
  mocks: { default: productionFixtures },
});

// Match key: https://resfeber.app/api/dish-photo?x=1
// Miss network: /api/dish-photo?x=1  → this demo's Pages functions
await fetch('/api/dish-photo?x=1');
```

| `relativeUrlPassthrough` | Match key | Network on miss |
|--------------------------|-----------|-----------------|
| `'base'` (default) | virtual absolute URL | virtual absolute URL |
| `'same-origin'` (browser / Expo web) | virtual absolute URL | original relative URL |
| `'same-origin'` (Node / RN native) | falls back to `'base'` | falls back to `'base'` |

Absolute URLs are unaffected. With a dashboard proxy, `'same-origin'` still looks up mocks against the virtual host but does **not** upstream that host — the client fetches the relative URL itself. See [HOSTED_DASHBOARD.md](../../docs/HOSTED_DASHBOARD.md).

### Low-level: `setupMockifyer` (browser entry)

```typescript
import { setupMockifyer } from '@sgedda/mockifyer-fetch';
import rates from './fixtures/api.frankfurter.dev/v1/latest.json';

const mockifyer = setupMockifyer({
  mockDataPath: './fixtures',
  databaseProvider: {
    type: 'memory',
    options: {
      fixtures: [rates],
      // or scenarioFixtures: { default: [rates], error: [...] }
    }
  },
  recordMode: false,
  failOnMissingMock: true,
  useGlobalFetch: true
});
```

### Expo Web Example

Prefer a meta tag or `mockifyer.config.json` for production exports (see above). Explicit options always win:

```javascript
// App.js (Expo SDK 50+/web PWA)
import { useEffect } from 'react';
import { setupMockifyerForWeb } from '@sgedda/mockifyer-fetch/web';
import frankfurterRates from './fixtures/frankfurter-rates.json';

export default function App() {
  useEffect(() => {
    void setupMockifyerForWeb({
      mocks: [frankfurterRates],
      scenario: 'default',
      mode: 'on',
      failOnMissingMock: true,
      useGlobalFetch: true,
      // Or rely on <meta name="mockifyer-dashboard-url"> / mockifyer.config.json
      // proxyBaseUrl: 'https://dashboard.example',
      networkLog: {
        // Optional; falls back to the same runtime dashboard URL sources
        dashboardBaseUrl: undefined,
      },
    });
  }, []);

  // ...
}
```

## In-app Dev Menu (`./dev-menu`)

Opt-in React Native / Expo panel for hosted dashboard **client lanes**. Import from a separate subpath so Node / web bundles never pull `react-native`:

```ts
import { MockifyerDevMenu } from '@sgedda/mockifyer-fetch/dev-menu';

<MockifyerDevMenu
  dashboardBaseUrl={dashboardBaseUrl}
  clientId={clientId}
  // Public demos: hide the footer deep-link URL and “Open lane settings” button.
  // Default is false (today’s behaviour). API calls still use dashboardBaseUrl.
  hideDashboardUrl
  // Opt-in floating pill: scenario name (amber) or “Real data” (calm green).
  // When a lane/scenario clock is simulated and differs from wall time, appends
  // a compact date (e.g. “jetlag-lisbon · 19 Jan 2027 05:40”).
  showScenarioBadge
  // Optional high-contrast overrides:
  // scenarioBadgeActiveColors={{ backgroundColor: '#E91E8C', textColor: '#fff' }}
/>
```

| Prop | Default | Purpose |
|------|---------|---------|
| `hideDashboardUrl` | `false` | Hide dashboard deep-link footer + “Open lane settings” |
| `showScenarioBadge` | `false` | Floating scenario / “Real data” pill (safe-area corner; polls while mounted) |
| `scenarioBadgePosition` | `top-left` | Corner for the scenario pill (`top-left` / `top-right` / `bottom-left` / `bottom-right`) |
| `scenarioBadgeActiveColors` | amber / dark text | Optional `{ backgroundColor, textColor, borderColor }` when a scenario is active |
| `scenarioBadgeRealDataColors` | deep green / light text | Optional colors for the “Real data” state |

See [HOSTED_DASHBOARD.md](../../docs/HOSTED_DASHBOARD.md#in-app-dev-menu) for the full prop table.

## Cloudflare Workers / Pages Functions Usage

Use **`@sgedda/mockifyer-fetch/worker`** for Cloudflare Workers and Pages Functions.

### Requirements

- **`nodejs_compat`** compatibility flag is **required** for AsyncLocalStorage-based correlation (automatic propagation of `x-mockifyer-request-id` and `x-mockifyer-client-id` from inbound requests to outbound fetch calls)
- **Bundling**: Works with both unbundled (`wrangler dev`) and bundled (`esbuild --conditions=workerd`) Workers — `node:async_hooks` is loaded safely
- Without `nodejs_compat`, the entry still works but logs a warning and correlation headers must be managed manually
- Uses `MemoryProvider` only (no filesystem access)
- Fixtures are preloaded into memory at startup

### Workers Handler

```typescript
import { withMockifyer } from '@sgedda/mockifyer-fetch/worker';
import defaultMocks from './fixtures/default.json';

export default withMockifyer(
  async (request, env, ctx) => {
    // Your Worker handler code
    const data = await fetch('https://api.example.com/data');
    return new Response(JSON.stringify(data), {
      headers: { 'content-type': 'application/json' },
    });
  },
  {
    mocks: { default: defaultMocks },
    scenario: 'default',
    mode: 'on',
    // Optional: dashboard proxy for recording
    proxyBaseUrl: env.MOCKIFYER_DASHBOARD_URL,
  }
);
```

### Pages Functions

```typescript
import { withMockifyerPages } from '@sgedda/mockifyer-fetch/worker';
import defaultMocks from './fixtures/default.json';

export const onRequest = withMockifyerPages(
  async (context) => {
    const data = await fetch('https://api.example.com/data');
    return new Response(JSON.stringify(data));
  },
  {
    mocks: { default: defaultMocks },
    scenario: 'default',
    mode: 'on',
  }
);
```

#### Minimal Middleware Pattern

For browser → Pages Function → upstream API flows where the function should **passthrough unmocked** but still appear in traces:

```typescript
// functions/_middleware.ts
import { withMockifyerPages } from '@sgedda/mockifyer-fetch/worker';
import mocks from '../fixtures/mocks.json';

export const onRequest = withMockifyerPages(
  (ctx) => ctx.next(), 
  { 
    mocks: { default: mocks }, 
    scenario: 'default',
    mode: 'on',
    // Mark function's /api/* routes as passthrough with correlation
    passthroughUrls: ['/api/'],
  }
);
```

Your function handlers stay on plain `fetch` — no app-specific glue. All hops (browser → function, function → API) link in the dashboard trace via `x-mockifyer-request-id` / `x-mockifyer-parent-request-id`.

#### Tree-Shaking for Production

To completely remove Mockifyer from production bundles (reduces from ~749 KB to ~49 B):

```typescript
// functions/_middleware.ts (tree-shaking friendly pattern)
let h;
export const onRequest = async (ctx) => {
  if (__MOCKIFYER_DEV__) {
    h ??= (await import('@sgedda/mockifyer-fetch/worker')).withMockifyerPages(
      c => c.next(),
      { 
        mocks: { default: (await import('../fixtures/mocks.json')).default },
        scenario: 'default',
        passthroughUrls: ['/api/'],
        requestMatching: { ignoreQueryParams: ['timestamp'] },
        networkLog: { dashboardBaseUrl: 'https://...' }
      }
    );
    return h(ctx);
  }
  return ctx.next();
};
```

**Build configuration** (esbuild or wrangler):

```javascript
// esbuild.config.js
export default {
  define: {
    __MOCKIFYER_DEV__: process.env.NODE_ENV === 'development' ? 'true' : 'false',
  },
};
```

```toml
# wrangler.toml (for wrangler build/deploy)
[env.production.define]
__MOCKIFYER_DEV__ = "false"

[env.development.define]
__MOCKIFYER_DEV__ = "true"
```

The dead code eliminates the entire Mockifyer import and setup in production builds.

### Enable nodejs_compat

Add to `wrangler.toml`:

```toml
compatibility_flags = ["nodejs_compat"]
```

### Configuration Options

#### `passthroughUrls`

URLs or URL patterns that bypass mocking/recording but still receive correlation headers for trace linking:

```typescript
{
  passthroughUrls: ['/api/', 'example.com/health'],
  // Browser → /api/users → upstream still links in traces
}
```

Useful for browser-to-function-to-API hops where the middle function should passthrough but still appear in the dashboard trace.

#### `requestMatching.ignoreQueryParams`

Query parameters to exclude from request matching and from persisted fixtures (secrets won't leak):

```typescript
{
  requestMatching: {
    ignoreQueryParams: ['apiKey', 'apikey', 'token', /^utm_/i]
  }
}
```

Accepts exact names (case-insensitive), `RegExp` objects, or string regex form `"/^utm_/i"`. Ignored params are:
- **Stripped before matching**: fixtures with `?city=NY&apiKey=secret` match `?city=NY&apiKey=different`
- **Not persisted**: recordings save `?city=NY` only (no `apiKey` in the fixture)

### Correlation Headers

When `nodejs_compat` is enabled, AsyncLocalStorage automatically propagates correlation headers:

- **Inbound**: Reads `x-mockifyer-request-id` and `x-mockifyer-client-id` from incoming requests
- **Outbound**: Automatically sets these headers on outbound `fetch()` calls within the handler
- **Parent-Child**: Inbound request IDs become `x-mockifyer-parent-request-id` on outbound requests

Without `nodejs_compat`, you can still forward headers manually:

```typescript
export default withMockifyer(
  async (request, env, ctx) => {
    const clientId = request.headers.get('x-mockifyer-client-id');
    const requestId = request.headers.get('x-mockifyer-request-id');
    
    await fetch('https://api.example.com/data', {
      headers: {
        'x-mockifyer-client-id': clientId,
        'x-mockifyer-parent-request-id': requestId,
      },
    });
    
    return new Response('ok');
  },
  { mocks: [...], scenario: 'default' }
);
```

### Recording Sinks

Mockifyer Workers supports recording mocks to external sinks via `ctx.waitUntil` for background processing.

#### HTTP Sink

POST recorded mocks to an HTTP endpoint (e.g., dashboard ingest or custom collector):

```typescript
export default withMockifyer(
  async (request, env, ctx) => {
    const data = await fetch('https://api.example.com/data');
    return new Response(JSON.stringify(data));
  },
  {
    mocks: [],
    scenario: 'default',
    mode: 'on',
    recordMode: true,
    sink: {
      type: 'http',
      url: env.MOCKIFYER_INGEST_URL,
      headers: { 'x-api-key': env.API_KEY },
    },
  }
);
```

Each recorded mock is POSTed as JSON in the standard `MockData` format:

```json
{
  "request": { "method": "GET", "url": "...", "headers": {}, "data": null },
  "response": { "status": 200, "headers": {}, "data": {...} },
  "timestamp": "2026-12-03T12:00:00.000Z"
}
```

#### KV Sink

Write recorded mocks to Cloudflare KV for replay:

```typescript
export default withMockifyer(
  async (request, env, ctx) => {
    const data = await fetch('https://api.example.com/data');
    return new Response(JSON.stringify(data));
  },
  {
    mocks: [],
    scenario: 'default',
    mode: 'on',
    recordMode: true,
    sink: {
      type: 'kv',
      binding: env.MOCKIFYER_KV,
      prefix: 'mockifyer/', // optional, defaults to 'mockifyer/'
    },
  }
);
```

Add KV binding to `wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "MOCKIFYER_KV"
id = "your-kv-namespace-id"
```

**KV Key Structure:** `${prefix}${scenario}/${hash}`

Example: `mockifyer/default/abc123`

**Preloading from KV:** On startup, the Worker preloads mocks from KV matching the current scenario into the `MemoryProvider` for replay. This allows recorded mocks to be reused across isolate restarts.

#### Background Processing

All sink writes go through `ctx.waitUntil()` to avoid blocking the response:

```typescript
// Mockifyer automatically calls:
ctx.waitUntil(sendToSink(mock));
```

If `nodejs_compat` is enabled and AsyncLocalStorage is available, the execution context is automatically captured and used. Otherwise, writes happen directly (not recommended for production).

### Limitations

- R2 sink is optional and not yet implemented (use KV or HTTP)
- KV preloading requires the KV `list()` API (available in production, may need setup for local dev)

### Fixture Format

Fixtures are JSON files with this structure:

```json
{
  "request": {
    "method": "GET",
    "url": "https://api.example.com/endpoint",
    "headers": {},
    "queryParams": {}
  },
  "response": {
    "status": 200,
    "headers": {
      "content-type": "application/json"
    },
    "data": {
      "result": "your mock data here"
    }
  },
  "timestamp": "2024-01-15T10:00:00.000Z"
}
```

### Bundler Configuration

Mockifyer uses package.json `browser` field mappings to automatically resolve browser-safe modules. Modern bundlers (Metro, Vite, webpack, esbuild) honor these mappings automatically.

**Metro (Expo)**:
- Works out of the box with `npx expo export --platform web`
- Uses the browser entry point automatically

**Vite**:
- Add `conditions: ['browser']` to your config if needed

**webpack**:
- The `browser` field is respected by default

### Browser Compatibility

- ✅ Chrome, Firefox, Safari, Edge (modern versions)
- ✅ Expo web (Metro bundler)
- ✅ Vite, webpack, esbuild (with `platform: 'browser'`)
- ❌ Node.js built-ins are not available (fs, path, crypto → Web Crypto)
- ❌ Redis, SQLite providers not supported (use `memory` only)

### Limitations in Browser

- **No local filesystem recording**. Record through the dashboard proxy or in Node.
- No Redis/SQLite support
- All fixtures must be preloaded at initialization
- Request correlation is simplified (header-only)
- No Atlas HTML generation
- No screenshot capture

**Dashboard proxy in the browser:** Set `proxy.baseUrl` (for example `http://localhost:3002`) in `setupMockifyer`. The browser build sends requests to the dashboard's `/api/proxy` using `fetch`, so you can record and replay through the dashboard without Node. `initMockifyerForDashboardProxy` and `initMockifyerForDashboardProxyClients` are not available in browser builds, so use `setupMockifyer` from the browser entry.

### See Also

- [@sgedda/mockifyer-core](../mockifyer-core/README.md) - Core types and providers
- [Full documentation](https://mockifyer.dev)
- [GitHub repository](https://github.com/sgedda/mockifyer)
