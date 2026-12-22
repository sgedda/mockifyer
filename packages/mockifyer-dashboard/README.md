# Mockifyer Dashboard

Standalone CLI dashboard for viewing and managing Mockifyer mock data.

## Installation

```bash
npm install -g @sgedda/mockifyer-dashboard
```

Or use with `npx` (no installation required):

```bash
npx @sgedda/mockifyer-dashboard
```

## Usage

### Basic Usage

```bash
# Auto-detect mock data path
npx mockifyer-dashboard

# Explicit path
npx mockifyer-dashboard --path ./mock-data

# Custom port
npx mockifyer-dashboard --port 8080

# Don't open browser automatically
npx mockifyer-dashboard --no-open

# Serve under a URL prefix (e.g. /dashboard) — must match frontend build (see below)
npx mockifyer-dashboard --base /dashboard
```

### Options

- `-p, --path <path>` - Path to mock data directory (default: auto-detected)
- `--port <port>` - Port to run dashboard on (default: 3002)
- `--host <host>` - Host to bind to (default: localhost)
- `--no-open` - Don't open browser automatically
- `--base <path>` - Mount the app under this URL path (default: `/`). With the default **portable** UI build (`./`), the UI infers the mount for routing and `/api` from script URLs. If you built with a **fixed** `VITE_MOCKIFYER_DASHBOARD_BASE` (absolute path), that mount must match.
- `--provider <provider>` - Storage backend: `filesystem` (default), `sqlite`, or `redis`. The HTTP proxy at `/api/proxy` requires `redis` or `sqlite` (central store).
- `--redis-url <url>` - Redis URL when using `--provider redis` (or `MOCKIFYER_REDIS_URL`).
- `--key-prefix <prefix>` - Redis key prefix (or `MOCKIFYER_REDIS_KEY_PREFIX`; default `mockifyer:v1`).
- `--redis-mirror-disk` - With `redis`: after recording from upstream, also write `mock-data/<scenario>/redis/<hash>.json` for version control (see env below).
- `--redis-disk-fallback` - With `redis`: if Redis has no mock, scan JSON under `mock-data/<scenario>/` before calling upstream.
- `--redis-disk-dual` - Shorthand for both `--redis-mirror-disk` and `--redis-disk-fallback`.
- `--demo` - Hosted demo mode: anyone may edit mocks and switch scenarios; proxy does not record new mocks; `proxy-config` stays blocked; domain-path / scenario import may only **add or tighten** `allowUpstream:false` blocks (removals and false→true flips are refused while the rest of the request still applies); Settings → **Reset demo data** restores the startup snapshot (`MOCKIFYER_DASHBOARD_DEMO_MODE`).
- `--cors-origins <list>` - Comma-separated browser Origins allowed for CORS (`MOCKIFYER_DASHBOARD_CORS_ORIGINS`). Default: `*` when unset.
- `--client-lane-ttl <seconds>` - TTL for client lane scenario keys (`MOCKIFYER_CLIENT_LANE_TTL_SEC`). Demo default: `7200`.
- `--rate-limit-rpm <n>` - Max `/api` requests per IP per minute (`MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM`). Demo default: `120`.
- `--proxy-allowed-hosts <hosts>` - Comma-separated hostnames allowed for `/api/proxy` **real** upstream fetches (`MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS`). Exact match or leading `*.` for subdomains. Mock replay is not gated. In `--demo` with no list configured, all upstream fetches are refused.
- `--seed-dir <path>` - With `--provider redis`: seed scenarios from this directory before the server listens (`MOCKIFYER_SEED_DIR`). Accepts `formatVersion: 1` JSON bundles and/or filesystem scenario folders. Unset = skip seeding; missing path or invalid JSON fails startup.
- `--seed-mode <mode>` - Seed strategy: `merge` (default), `replace`, or `if-empty` (`MOCKIFYER_SEED_MODE`).

### Git ↔ Redis scenario sync

```bash
# Pull live Redis scenarios into git-friendly JSON
npx mockifyer-dashboard scenarios pull --from http://localhost:3002 --out ./scenarios --all

# Push committed scenarios (bundles and/or folders) to the dashboard
npx mockifyer-dashboard scenarios push --from ./scenarios --to http://localhost:3002 --all

# Auto-seed Redis on dashboard start (CI / deploy)
npx mockifyer-dashboard --provider redis --redis-url redis://127.0.0.1:6379 \
  --seed-dir ./scenarios --seed-mode merge
```

See [SCENARIO_IMPORT_EXPORT.md](./SCENARIO_IMPORT_EXPORT.md) for the full GitOps workflow, seed modes, and auth flags.

Open the UI scoped to one visitor lane: `/settings?clientId=<lane-id>#client-lanes`.

See [docs/HOSTED_DASHBOARD.md](../../docs/HOSTED_DASHBOARD.md) for connecting a deployed static web app to a hosted dashboard.

### Environment Variables

- `MOCKIFYER_PATH` - Path to mock data directory
- `MOCKIFYER_DB_PROVIDER` - Database provider type (`filesystem`, `sqlite`, `redis`)
- `MOCKIFYER_DASHBOARD_BASE` - Same as `--base` (e.g. `/dashboard`) for the standalone server
- `MOCKIFYER_REDIS_URL` - Redis connection URL when using `redis` provider
- `MOCKIFYER_REDIS_CLUSTER` - If `true`/`1`: use Redis Cluster client. If unset, cluster mode is auto-detected once per process via `CLUSTER SLOTS` (fixes `MOVED` errors on managed cluster Redis).
- `MOCKIFYER_REDIS_CLUSTER_NAT_MAP` - If `true`/`1`: remap all cluster node addresses to your `MOCKIFYER_REDIS_URL` host (fixes `ClusterAllFailedError` on Azure/AWS when internal node IPs are unreachable). Auto-enabled when cluster announces private IPs to a non-loopback endpoint.
- `MOCKIFYER_REDIS_TLS_SERVERNAME` - TLS SNI hostname when connecting by IP or when the cert CN differs from the URL host.
- `MOCKIFYER_REDIS_KEY_PREFIX` - Redis key prefix (default `mockifyer:v1`)
- `MOCKIFYER_REDIS_MIRROR_DISK` - If `true`/`1`: same as `--redis-mirror-disk` (can combine with CLI / `createServer` config)
- `MOCKIFYER_REDIS_DISK_READ_FALLBACK` - If `true`/`1`: same as `--redis-disk-fallback`
- `MOCKIFYER_SEED_DIR` - Same as `--seed-dir` (Redis only): seed from this directory on startup
- `MOCKIFYER_SEED_MODE` - Same as `--seed-mode`: `merge` (default), `replace`, or `if-empty`
- `MOCKIFYER_DASHBOARD_AUTH_USER` / `MOCKIFYER_DASHBOARD_AUTH_PASSWORD` - Optional Basic auth for `scenarios pull` / `push` (also `--user` / `--password` / `--token` / `--authorization`)
- `MOCKIFYER_NETWORK_LOG_MAX_LIST_BYTES` - Maximum bytes for network log body previews (default varies by storage; ~200KB for filesystem, ~50KB for Redis/SQLite)
- `MOCKIFYER_DASHBOARD_DEMO_MODE` - `true`/`1` for hosted demo mode (see `--demo`): editable mocks/scenarios, proxy recording off, rate limit + CORS + lane TTL defaults, manual `POST /api/demo/reset` (and Settings **Reset demo data**) restores the process-start baseline. No automatic timed reset. Upstream harden: scenario import / domain-path-rules can add `allowUpstream:false` rules and keep existing blocks; they cannot remove a block, set `allowUpstream:true`, or flip scenario `allowUpstream` from false→true (loosening is stripped with a clear message; other import fields still apply).
- `MOCKIFYER_DASHBOARD_CORS_ORIGINS` - Comma-separated Origins (exact match). Unset → allow `*`
- `MOCKIFYER_CLIENT_LANE_TTL_SEC` - Expiry for `client_scenario:{clientId}` keys
- `MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM` - Per-IP rate limit for `/api/*`
- `MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS` - Comma-separated upstream host allow-list for `/api/proxy` (exact or `*.example.com`). When set (or in demo mode), private/loopback/link-local/metadata targets are blocked after DNS resolution; redirects are validated per hop. Unset outside demo → open proxy for local dev. Demo with unset list → refuse all upstreams (mocks still served).

### Subpath / embedding (e.g. `/dashboard`)

The default UI build uses a **portable** Vite base (`./`): the same `public/` works at **`/`** or when mounted under **`/dashboard`** (no extra build for that path). The built `index.html` loads JS/CSS from **`/<mount>/assets/*`** (not `./assets/*` on the current page), so a host SPA fallback cannot serve `index.html` as JavaScript on `/mockifyer/overrides/`. The app infers the mount for React Router and `/api` from the page URL.

**Host `package.json`:** look for `@sgedda/mockifyer-dashboard`. A published copy older than this package’s `version` will not include the Overrides embed fix. Point at the published version, a `file:` path to `packages/mockifyer-dashboard`, or reinstall after publishing — then **restart** the host process. The sidebar footer shows the real dashboard version (not a hardcoded `1.2.0`).

```json
{
  "dependencies": {
    "@sgedda/mockifyer-dashboard": "1.5.36"
  }
}
```

Prefer `app.use('/mockifyer', createServer(publicDir, mockDataPath, config))` rather than `express.static` + a catch-all `sendFile(index.html)` for `/mockifyer/*`. If the host must SPA-fallback, keep **`/mockifyer/assets/`** and **`/mockifyer/api/`** out of that catch-all.

**Optional:** root-absolute assets — `VITE_MOCKIFYER_DASHBOARD_BASE=/ npm run build`. Fixed subpath in the bundle — e.g. `VITE_MOCKIFYER_DASHBOARD_BASE=/dashboard/ npm run build` (mount Express at the same path).

**Standalone CLI** under a prefix:

```bash
npx mockifyer-dashboard --base /dashboard
```

**Embed** in another Express app:

```ts
import { createServer, getDashboardJsonBodyLimit } from '@sgedda/mockifyer-dashboard'

app.use(
  '/dashboard',
  createServer(publicDir, mockDataPath, {
    provider: 'redis',
    redisUrl: process.env.MOCKIFYER_REDIS_URL,
    redisDiskMirror: { mirrorWrites: true, readFallback: true },
  })
)
```

Use the **`public/`** shipped with `npm install @sgedda/mockifyer-dashboard` (default portable build) unless you chose a fixed `VITE_*` base above.

**413 on scenario import when embedding:** your host app’s `express.json()` runs **before** the mounted dashboard and still defaults to ~**100kb**. The dashboard’s own **50mb** limit never applies to that first parse. Either mount the dashboard **before** `app.use(express.json())`, or give the host the same limit, for example:

```ts
import express from 'express'
import { createServer, getDashboardJsonBodyLimit } from '@sgedda/mockifyer-dashboard'

const app = express()
app.use(express.json({ limit: getDashboardJsonBodyLimit() }))
app.use('/mockifyer', createServer(publicDir, mockDataPath, config))
```

## Features

- 📁 **Browse Mock Files** - View all mock files with search and filtering
- ✏️ **Edit Mock Data** - Edit response data with JSON editor
- 📊 **Statistics** - View mock file statistics, usage, and service hops
- 🔗 **Hops** - Multi-service request chains recorded in the active scenario
- 📉 **Drift** - Dashboard **`/drift`** tab to run checks, accept, snooze, and accept-all-warnings (see [Drift Check](../../docs/DRIFT_CHECK.md))
- 🔍 **Search** - Search by filename, endpoint, or method
- 💾 **Save Changes** - Save edited mock data back to files
- 🗑️ **Delete Mocks** - Delete unwanted mock files

**Proxy recording on upstream failure:** when recording is on and the upstream request fails (e.g. a timeout), `/api/proxy` still saves a request-only placeholder (`alwaysUseRealApi: true`). The hop shows up in **Hops**, you can open it in the editor, and **Use saved mock** captures the response on the next retry.

**Proxy `requestMatching`:** optional body field `requestMatching.ignoreQueryParams` (string names or `"/pattern/flags"`). When present, mock lookup for the resolved lane/global scenario uses the same ignore rules as local `@sgedda/mockifyer-core` matching, so e.g. weather mocks recorded at one `lat`/`lon` can still hit for other coordinates. Absent → exact URL hash (unchanged).

## Path Detection

The dashboard automatically detects your mock data path by:

1. Checking CLI `--path` argument
2. Checking `MOCKIFYER_PATH` environment variable
3. Walking up the directory tree looking for:
   - `./mock-data`
   - `./persisted/mock-data`
   - `./mock-data.db` (SQLite)
4. Defaulting to `./mock-data`

## Remote Access

The dashboard runs locally by default. To access from other machines:

```bash
npx mockifyer-dashboard --host 0.0.0.0
```

⚠️ **Note**: The dashboard reads files directly from the filesystem, so it must run on the same machine where your mock data files are located. For remote access, you would need to run the dashboard on the server and access it via network.

### Android emulator loopback (`10.0.2.2`)

When an Android emulator sends `/api/proxy` a target URL whose host is **`10.0.2.2`** (AVD) or **`10.0.3.2`** (Genymotion), the dashboard rewrites it to **`127.0.0.1`** before mock matching and the upstream fetch. Those aliases only mean "host machine" *inside* the emulator; fetching them from the dashboard process would time out (`UND_ERR_CONNECT_TIMEOUT`).

The emulator should still use `http://10.0.2.2:<dashboard-port>` to **reach** the dashboard. Physical devices should use the host's LAN IP instead.

## Network request trace API

Resolve a **multi-service call chain** from the network log (gateway → downstream services → external APIs). Each hop includes response data when **Bodies** capture is enabled in the Network tab.

**Lookup key** (use one):

| Parameter | Source |
|-----------|--------|
| `requestId` | `X-Mockifyer-Request-Id` on the hop (preferred) |
| `eventId` | Dashboard network log row `id` |

```bash
# 1) Call your entry service — read trace id from response header or JSON
curl -si 'http://localhost:4101/aggregate' | grep -i x-mockifyer-request-id

# 2) Fetch all Mockifyer hops (gateway → downstream services → external APIs)
curl -s 'http://localhost:3002/api/network-events/trace?requestId=THE_ID&scenario=default' | jq .

# Or trace from a network log row id
curl -s 'http://localhost:3002/api/network-events/trace?eventId=ev-...&scenario=default' | jq .
```

`setupMockifyer` auto-installs Node inbound capture: it assigns a trace id when missing and echoes **`X-Mockifyer-Request-Id`** on the HTTP response (disable echo with **`MOCKIFYER_ECHO_TRACE_ID=false`**; disable the whole patch with **`MOCKIFYER_AUTO_INBOUND_CORRELATION=false`**). Express apps can still mount **`createMockifyerCorrelationMiddleware()`** for explicit control. Dashboard **`/api/proxy`** also returns `requestId` in JSON and sets the same response header.

When a request fails, axios/fetch rejections and Express errors stamped by Mockifyer include **`error.mockifyerRequestId`** (and append `[mockifyerRequestId=…]` to the message) so you can open the same `/api/network-events/trace?requestId=…` lookup from logs without copying response headers. Mount **`createMockifyerErrorHandler()`** (optionally `{ sendJsonResponse: true }`) after routes to re-echo the header on error responses and optionally return `{ error, requestId }` JSON.

### Inline response trace (no Redis / no `/trace` poll)

For **test/debug** traffic only, send **`X-Mockifyer-Include-Trace: 1`** (optional query: `?trace-mockifyer=true`). With correlation middleware (or Node inbound capture when `res.json`/`res.send` exist), the response body gets `mockifyerTrace` added alongside its existing fields:

```json
{
  "...": "original response fields",
  "mockifyerTrace": {
    "requestId": "...",
    "hopCount": 2,
    "hops": [{ "method": "GET", "url": "...", "status": 200, "source": "upstream" }],
    "incomplete": false
  }
}
```

**Note:** Object bodies keep their own fields and get `mockifyerTrace` added. Non-object responses (arrays, primitives) are wrapped as `{ data, mockifyerTrace }`.

Hops are collected **in-process** for that request (no dashboard Network storage required). Optional **`X-Mockifyer-Include-Trace-Bodies: 1`** adds truncated body previews. Do not send these headers on real consumer traffic.

### Response sidecar (production-safe trace lookup)

For normal app traffic, prefer reading trace ids from the **response sidecar** ([PR #333](https://github.com/sgedda/mockifyer/pull/333)) instead of wrapping JSON bodies:

```typescript
const res = await client.get('/api/foo');
res.data;                 // upstream payload — unchanged
res.mockifyerTrace;       // { requestId, parentRequestId? } when correlation headers or proxy envelope provide ids
```

Axios and fetch clients populate `mockifyerTrace` from `X-Mockifyer-*` response headers or dashboard `/api/proxy` JSON. Accidental `{ data, mockifyerTrace }` wrappers are stripped before `data` reaches app code or mock recordings.

Use `res.mockifyerTrace?.requestId` with `/api/network-events/trace?requestId=…` **after** the request completes — no need to opt into inline body wrapping or change parsers.

See [docs/architecture/debugging-and-incidents.md](../../docs/architecture/debugging-and-incidents.md) for crash forensics and soft-failure debugging direction.

`requestId` on `/trace` matches a logged hop **or** a virtual root id (only referenced as `parentRequestId` on downstream hops).

Response shape: `trace.hops[]` ordered **root-first** (caller → callee). Each hop has `method`, `url`, `status`, `source`, and optional `request` / `response` with `body` previews. `trace.incomplete` is `true` when a parent or child is outside the loaded log window.

Requires network logging (in-memory for filesystem provider; persistent for `redis` / `sqlite`). Multi-service linking requires Mockifyer correlation headers on outbound calls (automatic when using `setupMockifyer` in each service).

### Explain incident (crash forensics)

```bash
curl -s 'http://localhost:3002/api/network-events/explain?incidentId=EV_ID&scenario=default' | jq .
# Or by session: ?sessionId=sess-…&windowMs=60000
```

Returns `{ context: { incident, hops[], suspects[] }, narrative }`. Incidents are posted via `reportIncident()` / `MockifyerErrorBoundary` or appear as `kind: "incident"` rows in the Network tab.

## MCP (Cursor / Claude Desktop)

Use [`@sgedda/mockifyer-mcp`](../mockifyer-mcp) to expose dashboard APIs as MCP tools — including **`mockifyer_get_mock_ai_context`** for lightweight mock projections (avoids sending full response bodies to the AI).

1. Start the dashboard (`npx mockifyer-dashboard --path ./mock-data`).
2. Build the MCP server: `npm --prefix ../mockifyer-mcp run build`.
3. Add to Cursor MCP config — see [mockifyer-mcp README](../mockifyer-mcp/README.md).

## Development

```bash
# Run TypeScript directly (no build needed)
npm run dev

# Run TypeScript with auto-reload on file changes
npm run dev:watch

# Build compiled version
npm run build

# Run compiled version
npm start

# Watch TypeScript files and rebuild
npm run watch
```

### Running TypeScript Directly

You can run the dashboard directly from TypeScript without building:

```bash
# Development mode (TypeScript)
npm run dev

# With options
npm run dev -- --path ./mock-data --port 8080

# Auto-reload on changes
npm run dev:watch
```

This is useful for development as you can make changes and see them immediately without rebuilding.

