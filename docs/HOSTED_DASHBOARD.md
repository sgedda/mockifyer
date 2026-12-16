# Connect a deployed web app to a hosted Mockifyer dashboard

This guide covers a **static browser / Expo web** build (no Metro, no Node) talking to a **remote** Mockifyer dashboard over HTTPS so visitors can switch **per-client** scenarios live.

> Not a production SLA. Use demo mode + CORS allow-list + rate limits when the dashboard is reachable from the public internet.

## How it already works

1. The app calls `setupMockifyerForWeb({ proxyBaseUrl, clientId })` (or meta / `mockifyer.config.json` / env — see below).
2. HTTP goes to the dashboard `POST /api/proxy` with the lane id in the JSON body and the `X-Mockifyer-Client-Id` header.
3. The dashboard resolves the scenario **per request**: explicit body override (`scenario` + `clientBodyScenarioOverride`) → Redis/SQLite `client_scenario:{clientId}` (lane wins over an implicit body scenario) → (optional) global.
4. Changing the lane scenario in the dashboard UI immediately affects the next app request for that `clientId`. There is no WebSocket and the app does not poll for scenario.

Relevant code:

- `packages/mockifyer-fetch/src/web.ts` — browser setup
- `packages/mockifyer-core/src/utils/perform-dashboard-proxy-request.browser.ts` — proxy POST
- `packages/mockifyer-core/src/utils/network-log-browser.ts` — optional `POST /api/network-events`
- `packages/mockifyer-dashboard/src/routes/proxy.ts` + `client-lanes.ts` — lane isolation

## App config (consumer)

```ts
import { setupMockifyerForWeb } from '@sgedda/mockifyer-fetch/web';

await setupMockifyerForWeb({
  // Remote dashboard origin (HTTPS in production demos)
  proxyBaseUrl: 'https://dashboard.example.com',
  // Unique per visitor / session so people do not share a lane
  clientId: crypto.randomUUID(),
  // Optional: pin a virtual API origin for relative fetch('/api/…') so fixtures /
  // domain-path rules match a fixed host even when the demo is on another domain
  // baseUrl: 'https://resfeber.app',
  // relativeUrlBase: 'https://resfeber.app', // alias for baseUrl
  // On miss, keep the relative URL (page origin) instead of calling production:
  // relativeUrlPassthrough: 'same-origin',
  // Optional: ship seed fixtures; dashboard proxy is still used when proxyBaseUrl is set
  // mocks: { default: [...], error: [...] },
  networkLog: { enabled: true, captureBodies: true },
  failOnMissingMock: false,
});
```

### Runtime config (web) — Expo exports note

babel-preset-expo does **not** inline `EXPO_PUBLIC_*` for files under `node_modules`. In **exported** Expo web builds, env reads inside `@sgedda/mockifyer-*` are undefined (Metro only injects `process.env` in **dev**). Prefer an explicit option, HTML meta, or `mockifyer.config.json`.

**Dashboard URL precedence:** explicit `proxyBaseUrl` → `<meta name="mockifyer-dashboard-url">` → `mockifyer.config.json` → `localStorage['mockifyer-dashboard-url']` → `process.env` (`EXPO_PUBLIC_*` / `MOCKIFYER_*`). There is **no** query-param source for the dashboard URL (security).

**Client id precedence:** explicit `clientId` → `?mockifyerClientId=` → `<meta name="mockifyer-client-id">` → `mockifyer.config.json` → `localStorage['mockifyer-client-id']` → `process.env` → build-metadata defaults.

**Relative API base precedence:** explicit `baseUrl` / `relativeUrlBase` / `config.baseUrl` → `<meta name="mockifyer-relative-base-url">` → `mockifyer.config.json` (`baseUrl` / `relativeBaseUrl`) → `localStorage['mockifyer-relative-base-url']` → `process.env` (`EXPO_PUBLIC_MOCKIFYER_RELATIVE_BASE_URL` / `MOCKIFYER_RELATIVE_BASE_URL` / `…_BASE_URL`).

**Skip `mockifyer.config.json` fetch:** when explicit options or meta tags already supply the dashboard URL **and** a client id (or `?mockifyerClientId=`), setup skips the network fetch. That avoids a pointless 404 and up to ~800 ms of startup delay. Prefer `<meta name="mockifyer-relative-base-url">` (or an explicit `baseUrl`) when you skip the config file fetch.

**Base path / config URL:** the default file name is resolved against `document.baseURI` / `<base href>` (so an Expo export under `/app/` loads `/app/mockifyer.config.json`). Override with `<meta name="mockifyer-config-url">` or a same-origin `configUrl` option. Cross-origin URLs are rejected.

**SPA HTML fallback:** a `200` response with `text/html` (or an HTML body) is treated as “no config” with one `console.debug` in non-production — not a silent parse failure.

| Source | Purpose |
|--------|---------|
| `proxyBaseUrl` / `proxy.baseUrl` | Dashboard origin (explicit) |
| `<meta name="mockifyer-dashboard-url">` | Dashboard origin in the HTML shell |
| `mockifyer.config.json` | Same-origin JSON (`dashboardUrl` / `clientId`); baseURI-relative |
| `<meta name="mockifyer-config-url">` | Optional same-origin override for the config file URL |
| `localStorage['mockifyer-dashboard-url']` | Persisted by the in-app dev menu |
| `EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL` / `…_PROXY_URL` / `MOCKIFYER_DASHBOARD_URL` | Metro **dev** env fallback |
| `clientId` / meta / config.json / `?mockifyerClientId=` | Lane id |
| `proxyStartScenario` / `?mockifyerScenario=` / `<meta name="mockifyer-start-scenario">` | One-shot lane scenario at web init (not a per-request pin) |
| `baseUrl` / `relativeUrlBase` / `config.baseUrl` | Virtual API origin for relative `fetch` URLs (off when unset) |
| `relativeUrlPassthrough` | `'base'` (default) or `'same-origin'` — see below |
| `<meta name="mockifyer-relative-base-url">` | Same virtual API origin in the HTML shell |
| `mockifyer.config.json` `baseUrl` / `relativeBaseUrl` | Same-origin JSON field for the virtual API origin |
| `localStorage['mockifyer-relative-base-url']` | Persisted virtual API origin |

Give each visitor their own `clientId` (UUID in `sessionStorage` is a common pattern). Open the dashboard with the same id:

```
https://dashboard.example.com/settings?clientId=<that-id>#client-lanes
```

## Host the dashboard

Requirements:

- **Provider `redis` or `sqlite`** — filesystem alone cannot run `/api/proxy` or client lanes.
- Seed mock scenarios under `MOCKIFYER_PATH` (or mirror disk into Redis).
- Bind `0.0.0.0` and put TLS in front (Railway, Fly, Render, Cloudflare Tunnel, etc.).

Example (sqlite + demo hardening):

```bash
npx @sgedda/mockifyer-dashboard \
  --provider sqlite \
  --path ./mock-data \
  --host 0.0.0.0 \
  --port 3002 \
  --demo \
  --cors-origins https://app.example.com,http://localhost:8081 \
  --client-lane-ttl 7200 \
  --rate-limit-rpm 120
```

### Env vars

| Variable | Meaning |
|----------|---------|
| `MOCKIFYER_DASHBOARD_DEMO_MODE=true` | Editable mocks/scenarios for anyone; proxy does not record; rate limit / CORS / lane TTL apply. Domain-path / scenario import may only add or tighten `allowUpstream:false` blocks (cannot remove blocks or flip allowUpstream false→true; replace import keeps existing blocks). Settings → Reset demo data (or `POST /api/demo/reset`) restores the startup snapshot. Set `false` to disable (Docker image default is `true`; entrypoint only adds `--demo` when truthy) |
| `MOCKIFYER_DASHBOARD_CORS_ORIGINS` | Comma-separated Origins (exact). Unset → `*` |
| `MOCKIFYER_CLIENT_LANE_TTL_SEC` | Expiry for `client_scenario:{id}` (demo default 7200) |
| `MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM` | Per-IP `/api` limit (demo default 120) |
| `MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS` | Comma-separated upstream hosts for `/api/proxy` (exact or `*.suffix`). Demo with unset list refuses all real upstream fetches (mocks still work). Also blocks private/loopback/metadata IPs when set or in demo mode |
| `MOCKIFYER_REDIS_URL` | When `--provider redis` |
| `MOCKIFYER_PATH` | Mock data / sqlite folder |

Railway / similar: run the dashboard process as a service, attach Redis (or use sqlite on a volume), set the env vars above, and point the web app’s `proxyBaseUrl` at the public HTTPS URL.

### Railway (Docker) — dashboard-only image

Do **not** point the hosted demo dashboard at the repo **root** `Dockerfile`. That image runs `packages/build-all.sh` and then `mockifyer-web`’s `npm install` (which triggers `postinstall` → full site build + Playwright/Puppeteer). Railway has timed out there (`DeadlineExceeded` after ~37 minutes on the final `RUN npm install`).

Use the slim dashboard Dockerfile instead (build context = monorepo root).

The image sets `MOCKIFYER_PATH=/data` and creates that directory, but it does **not** declare a Docker `VOLUME` (Railway rejects `VOLUME` in Dockerfiles — use a Railway Volume instead). Mount persistence yourself at `/data`:

- **Railway:** add a Volume on the service with mount path `/data`
- **Docker:** `-v <volume-or-host-path>:/data`

```bash
docker build -f packages/mockifyer-dashboard/Dockerfile -t mockifyer-dashboard .
docker run --rm -p 3002:3002 -e PORT=3002 \
  -e MOCKIFYER_DASHBOARD_CORS_ORIGINS=https://app.example.com \
  -e MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS=api.example.com,*.cdn.example.com \
  -v mockifyer-data:/data \
  mockifyer-dashboard
```

Default process (see `packages/mockifyer-dashboard/docker-entrypoint.sh`):

```text
node dist/cli.js --provider sqlite --path $MOCKIFYER_PATH --host 0.0.0.0 --port $PORT --no-open --demo
  [--cors-origins …] [--client-lane-ttl …] [--rate-limit-rpm …] [--proxy-allowed-hosts …]
  # optional flags are added when the matching env vars are set
```

`--demo` is added only when `MOCKIFYER_DASHBOARD_DEMO_MODE` is truthy (image default `true`). To run without demo mode (e.g. seeding mocks):

```bash
docker run --rm -e MOCKIFYER_DASHBOARD_DEMO_MODE=false -v mockifyer-data:/data mockifyer-dashboard
# or a custom start command — the entrypoint runs a full command as-is:
#   node dist/cli.js --provider sqlite --path /data --host 0.0.0.0 --port 3002 --no-open
```

Pass flag-only args as the container command to override the default CLI flags, or a full command (`node dist/cli.js …`) for seeding / one-off jobs (entrypoint will not wrap it again).

**Railway service settings**

| Setting | Value |
|---------|--------|
| Dockerfile path | `RAILWAY_DOCKERFILE_PATH=packages/mockifyer-dashboard/Dockerfile` **or** a service `railway.json` with `"build": { "builder": "DOCKERFILE", "dockerfilePath": "packages/mockifyer-dashboard/Dockerfile" }` |
| Root directory | Repository root (needed so `file:../mockifyer-core` resolves) |
| Volume | Add a Railway Volume mounted at `/data` (or set `MOCKIFYER_PATH` to your mount path) for sqlite persistence — the image does not declare `VOLUME` |
| Env | `MOCKIFYER_DASHBOARD_DEMO_MODE=true` (default in image; set `false` to turn `--demo` off), `MOCKIFYER_DASHBOARD_CORS_ORIGINS=…`, optional `MOCKIFYER_CLIENT_LANE_TTL_SEC`, `MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM`, `MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS` (omit to refuse all upstreams in demo; set to allow selected public hosts) |
| Health | `GET /api/health` |

The root `Dockerfile` remains for the **mockifyer.dev** (`mockifyer-web`) service; leave it unchanged for that deploy path.

### Why `npm install` can hang (CI + Docker)

**Proven (local timing + today’s `npm-publish` runs):**

1. `mockifyer-web` has `"postinstall": "npm run build"` — any plain `npm install` in that package runs frontend Vite build + SEO prerender + backend `tsc`.
2. `mockifyer-web` depends on `playwright` / `@playwright/test` and `puppeteer`; **puppeteer’s** `postinstall` downloads Chromium unless `PUPPETEER_SKIP_DOWNLOAD=1`.
3. `mockifyer-web` has **no** `package-lock.json`, so installs resolve the full tree every time.
4. `.github/workflows/npm-publish.yml` “Install dashboard dependencies (for tests)” used to run `npm --prefix mockifyer-web install` **without** `--ignore-scripts`. Run [48976398591](https://github.com/sgedda/mockifyer/actions/runs/48976398591) attempt 1 sat on that step ~2h16m before cancel; attempt 2 hung again. Same day as Playwright prerender (#634).
5. Local: `npm --prefix mockifyer-web install --ignore-scripts` ≈ **11s**. Same install **with** scripts still running after **180s** (frontend build + prerender), even with browser-download skips.

**Suspected (not fully timed without skips):** without `PUPPETEER_SKIP_*` / `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD`, Chromium download during puppeteer postinstall or browser prerender is what stretches Railway’s final `RUN npm install` toward the ~37m kill. Package installs for `mockifyer-core` / `mockifyer-dashboard` alone are fast (~1–2s with lockfiles) and are not the hang.

**Mitigation in this repo:** publish quality job uses `npm ci --ignore-scripts` (and `install --ignore-scripts` for web) plus skip-browser env vars. The dashboard Docker image never installs `mockifyer-web`.

## Isolation model

- **Per visitor:** unique `clientId` → own lane scenario **and** optional lane date.
- **Expiry:** lane scenario keys TTL (refreshed on each proxy touch when TTL is configured).
- **Demo mode:** visitors cannot import/edit/delete mocks or change the global scenario / global Date Config via API; they may change **lane** scenario and **lane** date only (`PUT /api/client-lanes/:id/scenario` and `…/date`, or UI with `?clientId=`).
- **CORS:** allow only your static app origin(s).

Browser apps that call `getCurrentDate()` pick up the lane/scenario date after setup (poll) and on proxy responses — see [BROWSER_USAGE.md](./BROWSER_USAGE.md#time-travel-getcurrentdate-in-the-browser).

## Start scenario from a link (web)

Shareable links can seed a visitor’s lane **once** without pinning `proxy.scenario` on every request:

- Setup: `proxyStartScenario: 'heatwave'`
- Query: `?mockifyerScenario=heatwave` (rename with `proxyStartScenarioQueryParam`, or disable with `false`)
- Meta: `<meta name="mockifyer-start-scenario" content="heatwave">`

`setupMockifyerForWeb` awaits `PUT /api/client-lanes/:clientId/scenario`, then leaves proxy bodies without `scenario` so dashboard / in-app switching still works. Do **not** use `proxyScenario` for this — that sets `clientBodyScenarioOverride` and blocks live lane changes. See `@sgedda/mockifyer-fetch` README.

## Verify locally (two origins)

1. Terminal A — dashboard on `:3002` with sqlite + demo + CORS for the app origin.
2. Terminal B — static/Expo web app on another port with `proxyBaseUrl: 'http://127.0.0.1:3002'` and a fixed `clientId`.
3. Open `http://127.0.0.1:3002/settings?clientId=<id>#client-lanes`, set the lane scenario (and optional current date), reload/fetch in the app — responses and `getCurrentDate()` follow the lane.

## React Native / native builds

Use the same hosted dashboard from an Expo / React Native **native** binary (e.g. a demo APK). Point `setupMockifyerForReactNative` at the dashboard and give the build a **fixed** lane id (do not generate a per-install UUID).

```ts
import { setupMockifyerForReactNative } from '@sgedda/mockifyer-fetch/react-native';

await setupMockifyerForReactNative({
  isDev: __DEV__,
  // HTTPS required on Android for cleartext restrictions
  proxyBaseUrl: 'https://dashboard.example.com',
  // Fixed lane per platform / build flavor (also via EXPO_PUBLIC_MOCKIFYER_CLIENT_ID)
  clientId: 'android-demo',
  // Resolve relative fetch('/api/…') against your API origin (off when unset)
  baseUrl: 'https://api.example.com',
  // relativeUrlBase: 'https://api.example.com', // alias for baseUrl
  skipDashboardRedisHealthCheck: true,
});
```

### Client id (native)

Precedence for native setup / Metro entry:

1. Top-level `clientId` (or `config.clientId`)
2. `EXPO_PUBLIC_MOCKIFYER_CLIENT_ID` — must be the static form `process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID` so Expo inlines it
3. Existing fallbacks (`MOCKIFYER_CLIENT_ID`, `MOCKIFYER_CLIENT_LANE`, build metadata)

E2E launch-argument lanes (`mockifyerClientId`) still win when present. The resolved id is sent as `X-Mockifyer-Client-Id` on dashboard `POST /api/proxy` and on Date Config polling (`GET /api/date-config`), so the lane’s scenario and date apply.

Use a **fixed id per platform or flavor** (e.g. `android-demo`, `ios-demo`) so the dashboard Client lanes UI can target that build. Real API fallback on miss remains fine; there is no fail-on-miss requirement for demos.

### Relative URL base (web and native)

Same option on `setupMockifyerForWeb` and `setupMockifyerForReactNative`: set `baseUrl` or `relativeUrlBase` (maps to `MockifyerConfig.baseUrl`) so calls like `fetch('/api/weather')` are rewritten to `https://api.example.com/api/weather` **before** mock matching, domain-path rules, and dashboard proxying. On web, the same value can come from `<meta name="mockifyer-relative-base-url">`, `mockifyer.config.json`, `localStorage`, or env (see precedence above).

| Environment | Unset (default) | When `baseUrl` is set |
|-------------|-----------------|------------------------|
| **Web / browser** | Relative URL strings stay path-only through the interceptor (no rewrite to `window.location.origin`). Apps that already absolute-ize against the page origin keep that host. With a dashboard proxy, a one-time **dev** warning explains that the proxy may reject relative URLs as `invalid_url`. | Relative paths rewrite to the virtual origin. With `proxyBaseUrl`, the browser still only `POST`s to the dashboard `/api/proxy` — it does **not** call the virtual origin directly. |
| **Native** | Relative paths pass through as-is (there is no page origin). | Same rewrite before match/proxy. |

Use this when a web demo is hosted on a different domain than the origin baked into fixtures (e.g. demo on `*.vercel.app`, fixtures for `https://resfeber.app`). Domain-path rules such as `allowUpstream: false` for that host then apply to the rewritten absolute URL.

### `relativeUrlPassthrough: 'same-origin'`

By default (`'base'`), the rewritten absolute URL is both the **mock key** and the **network target on miss**. That is wrong for a static-hosted demo whose Pages/functions live on the demo origin but whose fixtures were recorded against production:

```ts
await setupMockifyerForWeb({
  proxyBaseUrl: 'https://dashboard.example.com',
  clientId: crypto.randomUUID(),
  relativeUrlBase: 'https://resfeber.app',
  // Match fixtures against resfeber.app; on miss call /api/… on this page's origin
  relativeUrlPassthrough: 'same-origin',
  failOnMissingMock: false,
});
```

| Mode | Match key | Network on miss |
|------|-----------|-----------------|
| `'base'` (default) | `https://resfeber.app/api/…` | `https://resfeber.app/api/…` |
| `'same-origin'` (browser / Expo web) | `https://resfeber.app/api/…` | `/api/…` (page origin) |
| `'same-origin'` (Node / RN native) | falls back to `'base'` (no page origin) | same as `'base'` |

Absolute URLs are unchanged. With a dashboard proxy, `'same-origin'` still POSTs the virtual absolute URL for mock lookup, but asks the proxy **not** to upstream the remote host (`clientHandlesUpstream`); the browser then fetches the original relative URL itself. Request-only stub recording on miss still works.

### Proxy `requestMatching.ignoreQueryParams`

When the client uses dashboard `POST /api/proxy`, local-only matching options used to be ignored: Redis hashed the raw URL. Clients now forward:

```json
{
  "url": "https://resfeber.app/api/weather?lat=38.722&lon=-9.139",
  "method": "GET",
  "clientId": "…",
  "requestMatching": { "ignoreQueryParams": ["lat", "lon"] }
}
```

RegExp patterns are serialized as `"/pattern/flags"` (same form `parseStringRegex` already understands). The dashboard regenerates request keys with that list for lane and global scenario lookup, so a mock recorded at different coordinates still hits when those params are ignored. Absent `requestMatching` keeps exact-URL hashing (backward compatible).

### Android HTTPS

Android blocks cleartext HTTP by default. Use an **HTTPS** dashboard `proxyBaseUrl` for device/APK builds (local `http://10.0.2.2:3002` only works with a cleartext network-security config).

## In-app dev menu

For Expo / React Native apps pointed at a hosted dashboard, mount an opt-in floating panel to switch the **lane scenario**, set a **lane date**, open the dashboard Client lanes page, and refresh. The import is a separate subpath so Node / web bundles never pull `react-native`.

```ts
import React, { useRef } from 'react';
import {
  MockifyerDevMenu,
  registerMockifyerDevMenuItem,
  type MockifyerDevMenuHandle,
} from '@sgedda/mockifyer-fetch/dev-menu';

function AppRoot({ dashboardBaseUrl, clientId, instance }) {
  const menuRef = useRef<MockifyerDevMenuHandle>(null);

  React.useEffect(() => {
    // Optional: RN Dev Menu (shake / Cmd+D) — uses built-in DevSettings only.
    return registerMockifyerDevMenuItem(() => menuRef.current?.open());
  }, []);

  return (
    <>
      {/* your app */}
      <MockifyerDevMenu
        ref={menuRef}
        dashboardBaseUrl={dashboardBaseUrl} // same as proxyBaseUrl
        clientId={clientId}
        getClientId={() => instance?.getClientId()}
        setClientId={(id) => instance?.setClientId(id)}
        badgeGesture="longPress" // or "tap"; set badgeVisible={false} to hide
        // Public demos: hideDashboardUrl hides the footer URL + “Open lane settings”
        // showScenarioBadge // opt-in floating “heatwave” / “Real data” pill
        extraItems={[
          {
            label: 'My debug flag',
            value: false,
            onValueChange: (next) => {
              /* app-specific */
            },
          },
        ]}
      />
    </>
  );
}
```

### Props / open methods

| Prop / API | Purpose |
|------------|---------|
| `dashboardBaseUrl` / `proxyBaseUrl` | Dashboard origin (falls back to meta / `mockifyer.config.json` / localStorage / env) |
| `clientId` / `getClientId` / `setClientId` | Lane id (falls back to `EXPO_PUBLIC_MOCKIFYER_CLIENT_ID`) |
| `badgeVisible` / `badgeGesture` / `badgePosition` | Floating `M` badge (default: long-press, bottom-right) |
| `hideDashboardUrl` | When `true`, hide the dashboard deep-link footer and “Open lane settings” button (default `false`; API calls still use `dashboardBaseUrl`) |
| `showScenarioBadge` / `scenarioBadgePosition` | Opt-in floating pill with the effective scenario (or “Real data”); default off / `top-left`. Tap opens the menu. Appends a compact simulated date when lane/scenario date-config differs from wall time. |
| `scenarioBadgeActiveColors` / `scenarioBadgeRealDataColors` | Optional `{ backgroundColor, textColor, borderColor }` overrides (defaults: standout amber vs calm green) |
| `ref.open()` / `close()` / `refresh()` | Programmatic control |
| `extraItems` | App-specific buttons (`onPress`) or toggles (`value` + `onValueChange`) |
| `registerMockifyerDevMenuItem(open)` | Optional shake / RN Dev Menu entry (no extra native deps) |

The panel’s Scenarios section includes **Use real data (no scenario)**, which clears this client’s lane assignment via `PUT /api/client-lanes/:id/scenario` with `{ "scenario": null }` (same API as the dashboard; does not change the global scenario).

Hardware shake listeners that need a native module are **not** bundled — use the badge, `ref.open()`, or `registerMockifyerDevMenuItem`.

After a lane date change the menu calls `setRuntimeDateManipulation` and `syncRuntimeDateManipulationFromDashboard` so `getCurrentDate()` updates immediately (not only on the next 2.5s poll). Demo-mode **403** responses are shown as a short message: lane scenario/date writes stay allowed; other dashboard mutations do not.

See also [BROWSER_USAGE.md](./BROWSER_USAGE.md), [REACT_NATIVE.md](../REACT_NATIVE.md), and [MULTI_CLIENT_ISOLATION.md](../MULTI_CLIENT_ISOLATION.md).
