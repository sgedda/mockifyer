# Connect a deployed web app to a hosted Mockifyer dashboard

This guide covers a **static browser / Expo web** build (no Metro, no Node) talking to a **remote** Mockifyer dashboard over HTTPS so visitors can switch **per-client** scenarios live.

> Not a production SLA. Use demo mode + CORS allow-list + rate limits when the dashboard is reachable from the public internet.

## How it already works

1. The app calls `setupMockifyerForWeb({ proxyBaseUrl, clientId })` (or env — see below).
2. HTTP goes to the dashboard `POST /api/proxy` with the lane id in the JSON body and the `X-Mockifyer-Client-Id` header.
3. The dashboard resolves the scenario **per request**: body `scenario` → Redis/SQLite `client_scenario:{clientId}` → (optional) global.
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
  // Optional: ship seed fixtures; proxy still used when baseUrl is set
  // mocks: { default: [...], error: [...] },
  networkLog: { enabled: true, captureBodies: true },
  failOnMissingMock: false,
});
```

### Env / URL options (web)

| Source | Purpose |
|--------|---------|
| `proxyBaseUrl` / `proxy.baseUrl` | Dashboard origin |
| `EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL` or `EXPO_PUBLIC_MOCKIFYER_PROXY_URL` | Same, baked into Expo web |
| `MOCKIFYER_DASHBOARD_URL` | Same when the bundler inlines it |
| `clientId` / `MOCKIFYER_CLIENT_ID` / `EXPO_PUBLIC_MOCKIFYER_CLIENT_ID` | Lane id |
| `?mockifyerClientId=` on the app URL | Runtime lane override (persisted to `localStorage`) |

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
| `MOCKIFYER_DASHBOARD_DEMO_MODE=true` | Read-only mocks; lane scenario (and lane date) still writable; proxy does not record |
| `MOCKIFYER_DASHBOARD_CORS_ORIGINS` | Comma-separated Origins (exact). Unset → `*` |
| `MOCKIFYER_CLIENT_LANE_TTL_SEC` | Expiry for `client_scenario:{id}` (demo default 7200) |
| `MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM` | Per-IP `/api` limit (demo default 120) |
| `MOCKIFYER_REDIS_URL` | When `--provider redis` |
| `MOCKIFYER_PATH` | Mock data / sqlite folder |

Railway / similar: run the dashboard process as a service, attach Redis (or use sqlite on a volume), set the env vars above, and point the web app’s `proxyBaseUrl` at the public HTTPS URL.

## Isolation model

- **Per visitor:** unique `clientId` → own lane scenario **and** optional lane date.
- **Expiry:** lane scenario keys TTL (refreshed on each proxy touch when TTL is configured).
- **Demo mode:** visitors cannot import/edit/delete mocks or change the global scenario / global Date Config via API; they may change **lane** scenario and **lane** date only (`PUT /api/client-lanes/:id/scenario` and `…/date`, or UI with `?clientId=`).
- **CORS:** allow only your static app origin(s).

Browser apps that call `getCurrentDate()` pick up the lane/scenario date after setup (poll) and on proxy responses — see [BROWSER_USAGE.md](./BROWSER_USAGE.md#time-travel-getcurrentdate-in-the-browser).

## Verify locally (two origins)

1. Terminal A — dashboard on `:3002` with sqlite + demo + CORS for the app origin.
2. Terminal B — static/Expo web app on another port with `proxyBaseUrl: 'http://127.0.0.1:3002'` and a fixed `clientId`.
3. Open `http://127.0.0.1:3002/settings?clientId=<id>#client-lanes`, set the lane scenario (and optional current date), reload/fetch in the app — responses and `getCurrentDate()` follow the lane.

See also [BROWSER_USAGE.md](./BROWSER_USAGE.md) and [MULTI_CLIENT_ISOLATION.md](../MULTI_CLIENT_ISOLATION.md).
