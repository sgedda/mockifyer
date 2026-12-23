# Using Mockifyer with React Native and Expo

Mockifyer works with **Expo** and **React Native** via `@sgedda/mockifyer-fetch` (patches `global.fetch`) and `@sgedda/mockifyer-core` providers.

**Expo web / React Native web:** Metro picks up the browser entry of `@sgedda/mockifyer-fetch` automatically (tested with `npx expo export --platform web`). Web builds use the memory provider with preloaded fixtures, or the dashboard proxy. See [docs/BROWSER_USAGE.md](./docs/BROWSER_USAGE.md) and `example-projects/expo-web-demo`.

## Recommended: `setupMockifyerForReactNative`

Use **`setupMockifyerForReactNative`** from `@sgedda/mockifyer-fetch` (same entry as `setupMockifyer` path-wise; you can import from `@sgedda/mockifyer-fetch` or `@sgedda/mockifyer-fetch/react-native` depending on your bundler resolution).

| Mode | Provider | Behavior |
|------|----------|----------|
| **Development** (`isDev: true`) | **Hybrid** | Writes mocks to the **device** (Expo FileSystem) **and** to the **project** `mock-data` folder via Metro HTTP endpoints. |
| **Production** (`isDev: false`) | **Memory** | Loads mocks from a **bundled** module (e.g. `assets/mock-data.ts`). |

- **`MOCKIFYER_MODE`** (preferred) — when `setupMockifyerForReactNative` may patch `fetch`:
  - **`on`** — always activate (**default when unset**); starts enabled
  - **`manual`** (aliases: `gui`, `toggle`) — activate but **start disabled**; call `enableMockifyer()` from a GUI switch (pair with **`persistRuntimeEnabled: true`** so the choice survives app restart). A native launch **`scenario`** argument still starts the runtime toggle **enabled** for that E2E session (client must already be activated)
  - **`launch_client`** (aliases: `e2e`, `maestro`) — activate only when Maestro/native launch **`mockifyerClientId`** or **`scenario`** is non-empty
  - **`off`** (aliases: `disabled`) — never activate (launch args ignored — use in store builds that must not run mocks)
- **`isDev` / `__DEV__` alone does not enable** Mockifyer (use **`MOCKIFYER_MODE`** or a launch-arg lane).
- **Runtime toggle** (when status is `active`): `instance.enableMockifyer()` / `disableMockifyer()` / `isMockifyerEnabled()` — completely bypasses mocks, dashboard, and Redis while disabled. See **[docs/RUNTIME_TOGGLE.md](./docs/RUNTIME_TOGGLE.md)**.
- **Launch `scenario`**: auto-applied when present on `react-native-launch-arguments` (opt out with `useLaunchArgumentsScenario: false`). Activates Mockifyer (unless mode is **`off`**), forces the runtime toggle **on** for that session, and is sent as the scenario on every dashboard proxy request — no lane has to be mapped in the dashboard. An explicit `proxyScenario` still wins.
- **Direct upstream `fetch`** (not the dashboard proxy POST) automatically adds **`X-Mockifyer-Client-Id`** / **`X-Mockifyer-Device-Id`** when missing, whenever Mockifyer has a resolved `clientId` / `deviceId` (same lane the library uses). Caller headers win if already set.
- **Return value:** `setupMockifyerForReactNative` resolves to **`{ status, instance }`**. Use **`status`** instead of treating “no instance” as permanently disabled:
  - **`not_activated`** — nothing patched this run; you can still activate on a **later** launch with env or launch args.
  - **`active`** — `global.fetch` patched; **`instance`** is the Mockifyer handle (may still be runtime-disabled under `manual` until `enableMockifyer()`).
  - **`failed_no_bundled_mocks`** — activation was requested but the release bundle had no mock data module.
- **`METRO_PORT`** (optional) must match the Metro bundler port (default **8081**) so Hybrid can reach sync/save endpoints.
- After init in dev, **`reloadMockData(true)`** runs once to **pull** project `mock-data` onto the device (see sync below).
- **Domain-path rules (Hybrid/filesystem):** by default (`MOCKIFYER_DOMAIN_PATH_RULES_MODE=allowlist` or unset), traffic **discovers** host/path keys into `mock-data/<scenario>/domain-path-rules.json` with record/replay **off**. Flip `recordResponses` / `autoMock` to `true` for paths you want (or use the dashboard domain tree). Use **`record_all`** to discover with both flags on (then disable noisy paths), or **`off`** for legacy ungated `recordMode`. Numeric/UUID path segments collapse to `:id`. Metro: `GET/POST /mockifyer-domain-path-rules` (GET hydrates project rules onto the device at startup via `reloadMockData`). Rules support **`allowUpstream`** (`false` blocks upstream with 412; see README.md).
- **Streaming (SSE / chunked):** when `ReadableStream` is available, Mockifyer can record a chunk timeline and replay it with `streamReplay` (`accelerated` default, or `original` / `immediate`). If `ReadableStream` is missing (typical on some React Native runtimes), it falls back to flat bodies without crashing. Direct `fetch` recording tees the live stream; dashboard proxy recording stores chunks and the client rebuilds the stream on mock-hit. Details: [Streaming responses (SSE / chunked)](./packages/mockifyer-fetch/README.md#streaming-responses-sse--chunked).

Example (local dev: unset or **`MOCKIFYER_MODE=on`**; GUI opt-in: **`MOCKIFYER_MODE=manual`** + persist; E2E-only: **`MOCKIFYER_MODE=launch_client`** + **`mockifyerClientId`** from Maestro):

```typescript
import {
  setupMockifyerForReactNative,
  isMockifyerReactNativeActive,
} from '@sgedda/mockifyer-fetch';

export async function initializeMockifyer() {
  const recordMode = __DEV__ && process.env.MOCKIFYER_RECORD === 'true';

  const result = await setupMockifyerForReactNative({
    isDev: __DEV__,
    mockDataPath: 'mock-data',
    bundledDataPath: './assets/mock-data',
    recordMode,
    // Optional GUI toggle (starts off; enableMockifyer persists across restarts):
    // runtimeMode: 'manual',
    // persistRuntimeEnabled: true,
    config: {
      logging: 'info',
    },
  });

  if (isMockifyerReactNativeActive(result)) {
    // result.instance.enableMockifyer() / disableMockifyer() / isMockifyerEnabled()
  }
  return result;
}
```

In **`App`** / root layout, **`await initializeMockifyer()`** before other network-heavy setup so interception is active early.

### Default scenario from launch arguments (E2E / Detox)

To force a scenario **above** `MOCKIFYER_SCENARIO`, `config.scenarios.default`, Metro's `/mockifyer-scenario-config`, and `scenario-config.json`, use either:

1. **Auto-detect** — when `react-native-launch-arguments` is installed and `LaunchArguments.value().scenario` is non-empty, it is applied automatically (and the runtime toggle starts **enabled**). Opt out with **`useLaunchArgumentsScenario: false`**. Explicit **`useLaunchArgumentsScenario: true`** is still supported.

2. **`setScenarioLaunchOverride('my-scenario', { fromLaunchArguments: true })`** from `@sgedda/mockifyer-core` — call before setup if you read launch args yourself. Pass **`fromLaunchArguments: true`** so `runtimeMode: 'manual'` still starts enabled for E2E.

3. **`defaultScenario: 'smoke'`** on `setupMockifyerForReactNative` — same scenario priority when launch args did not supply a scenario. Does **not** force the runtime toggle on (app config only).

With Hybrid, the launch scenario also applies on the Metro side. Project → device sync pulls `mock-data/<scenario>/`, and new recordings and clears go to that same folder, not to the `scenario-config.json` scenario. The device logs `[ExpoFileSystemProvider] Using launch-argument scenario: <name>` (visible in the Metro console).

Clear with `setScenarioLaunchOverride(null)`.

### Preset: **`initMockifyerForReactNativeDashboard`**

When using **mockifyer-dashboard** with **`--provider redis`**, you can resolve **`proxyBaseUrl`** from code or env with a single entrypoint (order: **`proxyBaseUrl`** → **`dashboardBaseUrl`** → **`MOCKIFYER_PROXY_URL`**):

```typescript
import {
  initMockifyerForReactNativeDashboard,
  isMockifyerReactNativeActive,
} from '@sgedda/mockifyer-fetch';

export async function initializeMockifyer() {
  const result = await initMockifyerForReactNativeDashboard({
    isDev: __DEV__,
    mockDataPath: 'mock-data',
    bundledDataPath: './assets/mock-data',
    dashboardBaseUrl: 'http://localhost:3002',
    recordMode: __DEV__ && process.env.MOCKIFYER_RECORD === 'true',
    config: { logging: 'info' },
  });

  if (isMockifyerReactNativeActive(result)) {
    /* result.instance */
  }
  return result;
}
```

Node / Jest / server apps use **`await initMockifyerForDashboardProxy(...)`** (`dashboardBaseUrl`, **`skipDashboardRedisHealthCheck`**, etc.) — same **`/api/health`** idea as RN strict proxy vs Hybrid.

On an **Android emulator**, use `http://10.0.2.2:3002` (or your dashboard port) as `dashboardBaseUrl` / `proxyBaseUrl`. The app's **API** base URL may also be `http://10.0.2.2:…`. The dashboard proxy runs on the host and rewrites those emulator loopback hosts to `127.0.0.1` before calling upstream — no extra Express middleware is required. Physical devices should keep using the Mac's LAN IP for both dashboard and API.

---

## Metro sync middleware (required for Hybrid)

Hybrid saves to the repo through Metro. Add **`createMockSyncMiddleware`** from `@sgedda/mockifyer-fetch` (compiled **`dist/metro-sync-middleware.js`**) in **`metro.config.js`** — see **`example-projects/react-native-expo-example`** or **`example-projects/capp-react-native`** for patterns.

Typical responsibilities:

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/mockifyer-save` | Device → project folder (JSON mock file) |
| `GET` | `/mockifyer-sync-to-device-manifest` | List mock files + mtimes for current scenario |
| `GET` | `/mockifyer-sync-to-device-file?path=…` | Single mock file (avoids huge all-in-one JSON) |
| `GET` | `/mockifyer-sync-to-device` | Legacy: all files in one response (large trees may fail) |
| `GET` | `/mockifyer-scenario-config` | Current scenario for the app |
| `POST` | `/mockifyer-clear` | Clear project mocks (optional) |

Middleware resolves **`projectRoot`** and **`mockDataPath`** (e.g. `./mock-data`). **Scenario resolution:** when a launch scenario is active (native `scenario` launch argument or `setScenarioLaunchOverride`), Hybrid adds `?scenario=<name>` to the manifest/file sync, `POST /mockifyer-save` and `POST /mockifyer-clear`, so Metro reads and writes that folder. Otherwise Metro uses `MOCKIFYER_SCENARIO` / `mock-data/scenario-config.json`. An explicit `scenario` has to be a single safe folder name. Otherwise save/clear return **400** (`Invalid scenario name`). Requires `@sgedda/mockifyer-core` ≥ 1.10.204 and `@sgedda/mockifyer-fetch` ≥ 1.8.111.

**Build step:** if Metro `require`s `dist/metro-sync-middleware.js`, run **`npm run build`** in **`packages/mockifyer-fetch`** (and **`packages/mockifyer-core`**) so `dist/` exists, or use a project `metro.config.js` that builds those packages when missing.

**Project → device:** when **`status === 'active'`**, call **`instance.reloadMockData(true)`** (or rely on the initial sync inside `setupMockifyerForReactNative`). Uses manifest + per-file downloads over `http://localhost:${metroPort}` (simulator) — ensure Metro is running.

**Dashboard vs Metro:** **[`mockifyer-dashboard`](./packages/mockifyer-dashboard)** is a **separate** Express app (e.g. port **3002**) for browsing/editing mocks. Sync endpoints for the app run on **Metro**, not the dashboard, unless you mount the same middleware on Express yourself.

### Atlas capture from Metro terminal

The Metro terminal includes an **Atlas capture** feature (press **`t`** key) for recording network traffic and debugging React Native apps:

- **`t` key**: Start/stop Atlas capture
  - **Start**: Clears the hop buffer, signals the app to enable Mockifyer if it was runtime-disabled, and opens the live stream page `/mockifyer-atlas-live` in your browser
  - **Stop**: Ends the capture session and restores the previous runtime-enabled state
  - The live page includes a **Render** button that writes full Atlas HTML documentation to `mock-data/atlas-html/`
- **Capture only runs when started**: Network events are buffered only while Atlas capture is active (not during normal dev)
- **Live stream page**: Real-time hop visualization at `http://localhost:${METRO_PORT}/mockifyer-atlas-live` with expand/collapse for request/response bodies
- **Include trace header**: Atlas capture automatically adds `X-Mockifyer-Include-Trace: 1` to outbound requests when enabled. Opt out with `networkLog.includeTraceHeader: false` in the `syncMiddleware` config.
- **Metro blockList**: The middleware automatically adds Atlas HTML directories to Metro's `blockList` so they don't trigger bundle rebuilds

**Configuration options** on `createMockSyncMiddleware`:

- **`atlasKey`**: Metro terminal key for capture (default `"t"`; set to `false` to disable the feature)
- **`dashboardKey`**: Optional Metro terminal key to open the dashboard in the browser (e.g. `"d"`)
- **`dashboardUrl`** / **`MOCKIFYER_DASHBOARD_URL`**: Dashboard base URL for opening in the browser and pulling nested hops from multi-service traces

**Metro blockList example** (to prevent rebuild loops):

```javascript
// metro.config.js
const { getDefaultConfig } = require('expo/metro-config');
const { createMockSyncMiddleware } = require('@sgedda/mockifyer-fetch');

const config = getDefaultConfig(__dirname);

config.server = {
  ...config.server,
  enhanceMiddleware: (middleware, metroServer) => {
    return createMockSyncMiddleware({ 
      atlasKey: 't',
      dashboardKey: 'd',
      dashboardUrl: process.env.MOCKIFYER_DASHBOARD_URL || 'http://localhost:3002'
    })(middleware);
  },
};

module.exports = config;
```

---

## Storage providers (manual / advanced)

You can use **`setupMockifyer`** with an explicit ` databaseProvider` instead of the helper:

1. **`hybrid`** — device + project (needs Metro middleware).
2. **`expo-filesystem`** — device only; mocks stay under the app **document directory** (no automatic sync to repo).
3. **`memory`** — in-memory; use for tests or production bundles with preloaded data.

```bash
npm install @sgedda/mockifyer-fetch
npx expo install expo-file-system
```

```typescript
import { setupMockifyer } from '@sgedda/mockifyer-fetch';

setupMockifyer({
  mockDataPath: 'mock-data',
  databaseProvider: {
    type: 'expo-filesystem',
    path: 'mock-data',
  },
  recordMode: true,
  useGlobalFetch: true,
});
```

---

## Where files live (Expo FileSystem / Hybrid device side)

On device, mocks are under the **document directory**, e.g.:

`FileSystem.documentDirectory` + `mock-data/<scenario>/...`

iOS Simulator example:

`…/Documents/mock-data/default/<host>/…/*.json`

The **project** copy (Hybrid + Metro) mirrors the same **relative paths** inside `mock-data/<scenario>/`.

Listing files in app code depends on your **expo-file-system** API (legacy `readDirectoryAsync` vs newer **`File`/`Directory`** APIs). The `ExpoFileSystemProvider` in core uses the modern API where available.

---

## Production: bundled mocks

1. Record / edit mocks in dev (Hybrid or filesystem).
2. Generate a static TS/JS module (e.g. `generateStaticDataFile` / build scripts in **`@sgedda/mockifyer-core`** `build-utils`).
3. Release build: `setupMockifyerForReactNative` with `isDev: false` loads **`bundledDataPath`** into **Memory** provider.

---

## Environment variables (React Native)

Typical:

```bash
MOCKIFYER_MODE=on        # or: manual | launch_client | off (see table above)
MOCKIFYER_RECORD=true    # recording mode when supported
MOCKIFYER_SCENARIO=default
METRO_PORT=8081          # if not default
```

Use **`app.config` / Babel** / **metro `transform-inline-environment-variables`** for vars that must appear in the JS bundle (see example projects).

For GUI opt-in that survives restart: `MOCKIFYER_MODE=manual` plus `persistRuntimeEnabled: true` (needs `@react-native-async-storage/async-storage`).

---

## Optional: `mockifyer-dashboard`

Run **`npx mockifyer-dashboard`** (or the package binary) to open a local UI for the same **filesystem** `mock-data` tree. It does **not** replace Metro for in-app sync; it complements editing and scenario switching from the desktop.

---

## Maestro E2E: `clientId` from launch arguments

Setup can use **`setupMockifyerForReactNative`** (`@sgedda/mockifyer-fetch`) or **`setupMockifyer`** with **`@sgedda/mockifyer-axios`**: set **`useLaunchArgumentsClientId: true`** on config (and optional **`launchArgumentClientIdKey`**). Install optional peer **`react-native-launch-arguments`**.

```typescript
const e2eResult = await setupMockifyerForReactNative({
  isDev: __DEV__,
  mockDataPath: 'mock-data',
  useLaunchArgumentsClientId: true,
  // default launchArgumentClientIdKey: 'mockifyerClientId'
  proxyBaseUrl: process.env.MOCKIFYER_PROXY_URL, // optional: strict Redis proxy
});
// e2eResult.status — 'not_activated' | 'active' | 'failed_no_bundled_mocks'
```

Or with **Axios**:

```typescript
import { setupMockifyer } from '@sgedda/mockifyer-axios';

setupMockifyer({
  mockDataPath: './mock-data',
  useLaunchArgumentsClientId: true,
  useGlobalAxios: true,
});
```

Or read the lane manually (from **`@sgedda/mockifyer-core`** or **`@sgedda/mockifyer-fetch/react-native`**, which re-exports the same helpers):

```typescript
import {
  tryGetClientIdFromLaunchArguments,
  MOCKIFYER_LAUNCH_ARGUMENT_CLIENT_ID_KEY,
} from '@sgedda/mockifyer-core';

setupMockifyer({
  mockDataPath: 'mock-data',
  clientId: tryGetClientIdFromLaunchArguments(MOCKIFYER_LAUNCH_ARGUMENT_CLIENT_ID_KEY),
  useGlobalFetch: true,
});
```

See **`example-projects/maestro-login-flow`** for a minimal **`login.yaml`** (replace `appId` and accessibility `id`s for your app).

To pick a scenario instead of a client lane, launch with `arguments: { scenario: ${SCENARIO} }`. See `example-projects/wanderweird-travel/apps/mobile/.maestro/launch-scenario.yaml` (run with `maestro test .maestro/launch-scenario.yaml -e SCENARIO=guide-demo-2 -e TEMPERATURE=99`). The key is `scenario`, not `mockScenario`.

---

## Summary

| Goal | Approach |
|------|----------|
| Maestro E2E + dashboard scenario | **`useLaunchArgumentsClientId`** + optional **`react-native-launch-arguments`**; scenario via Redis/client lanes. Launch `scenario` sets the scenario without a lane mapping and overrides the lane's scenario when both are passed. |
| Best Expo dev UX | **`setupMockifyerForReactNative`** + **Metro `createMockSyncMiddleware`** + **`MOCKIFYER_MODE`** / `MOCKIFYER_RECORD` as needed |
| Device-only, no repo sync | **`expo-filesystem`** provider |
| Production / store build | **Memory** + **bundled** mock module |
| Edit mocks visually | **mockifyer-dashboard** (optional; separate server) |

For **`recordMode`**, **`similarMatch`**, **GraphQL** matching, and **fail-on-missing-mock**, use the same `MockifyerConfig` options as in **`@sgedda/mockifyer-fetch`** README / types.
