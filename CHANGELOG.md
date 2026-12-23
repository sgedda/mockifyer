# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [core 1.16.0 / fetch 1.14.0] - 2026-12-13

Minor release. Versions follow honest semver (behavior changes = minor).

### @sgedda/mockifyer-core 1.16.0

#### Added
- New web helper `resolveWebProxyStartScenario` resolves a one-shot start scenario for a hosted-dashboard client lane. Precedence: explicit value (`proxyStartScenario`), then the URL query (`?mockifyerScenario=` by default), then `<meta name="mockifyer-start-scenario">`. It returns `undefined` when none is set. The query param can be renamed, or skipped with `queryParam: false`. New exported constants: `MOCKIFYER_META_START_SCENARIO` (`mockifyer-start-scenario`) and `MOCKIFYER_QUERY_START_SCENARIO` (`mockifyerScenario`). [#661](https://github.com/sgedda/mockifyer/pull/661)

#### Documentation
- `docs/HOSTED_DASHBOARD.md` documents the start scenario sources (`proxyStartScenario`, `?mockifyerScenario=`, `<meta name="mockifyer-start-scenario">`) and notes that it is not a per-request pin. [#661](https://github.com/sgedda/mockifyer/pull/661)

### @sgedda/mockifyer-fetch 1.14.0

Depends on @sgedda/mockifyer-core ^1.16.0.

#### Added
- `setupMockifyerForWeb` accepts a new `proxyStartScenario` option that sets the client lane's scenario once during setup. The same value can come from `?mockifyerScenario=` in the page URL or from `<meta name="mockifyer-start-scenario" content="…">`. Precedence: explicit option, then query, then meta. The query param can be renamed with `proxyStartScenarioQueryParam`, or ignored with `proxyStartScenarioQueryParam: false`. When a start scenario is found, setup sends one `PUT /api/client-lanes/:clientId/scenario` to the dashboard and waits for it before returning. Later proxy requests don't send `scenario`, so switching the lane from the dashboard or the in-app dev menu still works afterwards. This differs from `proxyScenario` / `proxy.scenario`, which send a scenario on every proxy request and override lane changes. If no start scenario is set, nothing changes. If the lane request fails, or the dashboard URL or client id is missing, a warning is logged and setup continues. [#661](https://github.com/sgedda/mockifyer/pull/661)

#### Documentation
- The @sgedda/mockifyer-fetch README has a new "Start scenario (one-shot lane seed)" section. [#661](https://github.com/sgedda/mockifyer/pull/661)

### mockifyer.dev (site, not a package release)
- On mobile mockifyer.dev, the page behind the open hamburger menu no longer scrolls. The scroll position is restored when the menu closes, and the menu also closes on Escape, a backdrop tap or navigation. [#637](https://github.com/sgedda/mockifyer/pull/637)

### Repo / tooling
- The version bump in #662 (core 1.15.0 → 1.16.0, fetch 1.13.0 → 1.14.0) is release housekeeping only. @sgedda/mockifyer-axios stays at 1.13.0 and @sgedda/mockifyer-dashboard at 1.6.0. [#662](https://github.com/sgedda/mockifyer/pull/662)

## [core 1.15.0 / fetch 1.13.0 / axios 1.13.0 / dashboard 1.6.0] - 2026-12-13

Batched minor release. Versions follow honest semver (behavior changes = minor).

### @sgedda/mockifyer-core 1.15.0

#### Added
- The dashboard proxy envelope can now carry `requestMatching.ignoreQueryParams`, so the dashboard looks up mocks with the same ignore rules as local providers. `RegExp` patterns are sent as `"/pattern/flags"` strings. New helpers for this are exported: `buildProxyRequestMatching`, `parseProxyRequestMatching`, `serializeIgnoreQueryParamPattern` and `serializeIgnoreQueryParamsForProxy`. When no ignore list is sent, lookup stays an exact URL hash as before. [#653](https://github.com/sgedda/mockifyer/pull/653)
- New web resolver `resolveWebRelativeBaseUrl` for the virtual API origin used by relative `fetch` URLs. Precedence: explicit `baseUrl` / `relativeUrlBase` / `config.baseUrl`, then `<meta name="mockifyer-relative-base-url">`, then `mockifyer.config.json` (`baseUrl` or `relativeBaseUrl`), then `localStorage['mockifyer-relative-base-url']`, then env (`EXPO_PUBLIC_MOCKIFYER_RELATIVE_BASE_URL`, `MOCKIFYER_RELATIVE_BASE_URL` and the `…_BASE_URL` variants). New `isRelativeRequestUrl` helper. [#653](https://github.com/sgedda/mockifyer/pull/653)

#### Changed
- ⚠️ Behavior change: `mockifyer try` now keeps a visible `./mockifyer-try/` folder by default, containing `mock-data/`, a `replay.mjs` script that replays the saved `/hello` mock offline, and a short README. Before, it wrote to a hidden `.mockifyer-try-demo/` folder and deleted it at the end unless `--keep` was passed. `--keep` is now a no-op kept for compatibility, and `--clean` gives the old temporary, deleted-at-the-end behaviour. If `mockifyer-try/` already holds other files, the demo uses `mockifyer-try-2` and so on instead of overwriting it. The command prints the folder path, the replay command and the dashboard command for the demo mocks. [#656](https://github.com/sgedda/mockifyer/pull/656)

#### Documentation
- `docs/HOSTED_DASHBOARD.md` documents the relative API base precedence and proxy `requestMatching.ignoreQueryParams`. [#653](https://github.com/sgedda/mockifyer/pull/653)
- The core README and the `mockifyer` CLI help describe the new `mockifyer try` folder and `--clean`. [#656](https://github.com/sgedda/mockifyer/pull/656)

#### Fixed
- `node mockifyer-try/replay.mjs`, written by `mockifyer try`, now works in an empty folder where only `@sgedda/mockifyer-core` was run with `npx`. Before, it needed `@sgedda/mockifyer-fetch` and failed when that package was not installed. The script now keeps the path to the core package that ran `mockifyer try`. It still uses `setupMockifyer` from `@sgedda/mockifyer-fetch` when that package can be found, and otherwise replays the saved mock with core's `FilesystemProvider`. [#658](https://github.com/sgedda/mockifyer/pull/658)

### @sgedda/mockifyer-fetch 1.13.0

#### Fixed
- When the client sends requests through the dashboard `POST /api/proxy`, `requestMatching.ignoreQueryParams` is now forwarded on the proxy request. Before, the dashboard hashed the raw URL, so a mock recorded with different ignored values (for example other `lat`/`lon` coordinates) could be missed. Needs dashboard 1.6.0. [#653](https://github.com/sgedda/mockifyer/pull/653)
- `setupMockifyerForWeb` now also resolves the relative URL base from `<meta name="mockifyer-relative-base-url">`, `mockifyer.config.json`, `localStorage` or env when no explicit `baseUrl` / `relativeUrlBase` is set. Relative calls such as `fetch('/api/weather')` are then rewritten to an absolute URL before they reach the dashboard proxy, which otherwise rejects them as `invalid_url`. An explicit option still wins. [#653](https://github.com/sgedda/mockifyer/pull/653)
- If a relative URL is sent to the dashboard proxy and no relative base is configured, a one-time warning is logged in non-production builds. [#653](https://github.com/sgedda/mockifyer/pull/653)

### @sgedda/mockifyer-axios 1.13.0

#### Fixed
- When axios requests go through the dashboard `POST /api/proxy`, `requestMatching.ignoreQueryParams` is now forwarded on the proxy request, both from the axios HTTP client and from the global dashboard proxy adapter. Before, the dashboard hashed the raw URL, so a mock recorded with different ignored values could be missed. Needs dashboard 1.6.0. [#653](https://github.com/sgedda/mockifyer/pull/653)

### @sgedda/mockifyer-dashboard 1.6.0

First dashboard release since 1.5.100.

#### Added
- Hosted demo mode (`--demo` or `MOCKIFYER_DASHBOARD_DEMO_MODE`). Mock catalog, scenario import and global scenario writes are blocked, while per-lane scenario and lane date selection stay allowed. The proxy replays mocks but does not record new ones from visitor traffic. [#638](https://github.com/sgedda/mockifyer/pull/638)
- CORS allow-list with `--cors-origins` / `MOCKIFYER_DASHBOARD_CORS_ORIGINS`. Unset keeps the previous `*` default. [#638](https://github.com/sgedda/mockifyer/pull/638)
- Client lane TTL with `--client-lane-ttl` / `MOCKIFYER_CLIENT_LANE_TTL_SEC`. Demo default is 7200 seconds. [#638](https://github.com/sgedda/mockifyer/pull/638)
- Per-IP rate limit for `/api/*` with `--rate-limit-rpm` / `MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM`. Demo default is 120 requests per minute. [#638](https://github.com/sgedda/mockifyer/pull/638)
- `/settings?clientId=<lane-id>#client-lanes` opens Settings → Client lanes scoped to one lane. [#638](https://github.com/sgedda/mockifyer/pull/638)
- Date Config can be scoped to a lane with `/date-config?clientId=<lane>`. In demo mode, global Date Config is read-only while lane dates stay editable. [#640](https://github.com/sgedda/mockifyer/pull/640)
- New dashboard-only Docker image at `packages/mockifyer-dashboard/Dockerfile` (sqlite, `--host 0.0.0.0`, port from `$PORT`, demo mode on). [#644](https://github.com/sgedda/mockifyer/pull/644)

#### Changed
- 🔒 Security: `/api/proxy` real upstream fetches can now be restricted with an allow-list (`MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS` or `--proxy-allowed-hosts`). Mock replay is not gated. When demo mode is on or an allow-list is set, private, loopback, link-local and metadata targets are blocked after DNS lookup, and each redirect hop is checked. [#646](https://github.com/sgedda/mockifyer/pull/646)
- ⚠️ Behavior change: in demo mode with no allow-list configured, `/api/proxy` refuses all real upstream fetches and only serves mocks. [#646](https://github.com/sgedda/mockifyer/pull/646)
- ⚠️ Behavior change: on `POST /api/proxy`, a mapped client lane now wins over a body `scenario` unless the client marks it as an explicit override (`clientBodyScenarioOverride`). Clients without lanes behave as before. [#650](https://github.com/sgedda/mockifyer/pull/650)
- ⚠️ Behavior change: `GET /api/date-config` now prefers `clientId` over `?scenario=` when both are present. [#650](https://github.com/sgedda/mockifyer/pull/650)
- The Docker image no longer declares `VOLUME ["/data"]`, which Railway rejected. Mount a volume at `/data` to persist data. [#645](https://github.com/sgedda/mockifyer/pull/645)

#### Fixed
- `/api/proxy` now applies `requestMatching.ignoreQueryParams` sent by the client, for the resolved lane or global scenario, including the disk fallback. If several fixtures match, the newest is used. Requests without `requestMatching` keep exact URL hashing. [#653](https://github.com/sgedda/mockifyer/pull/653)
- The Network page now shows client lane traffic: the lane's resolved scenario with `?clientId=`, or the header scenario merged with all active lane scenarios without it. Each event shows its scenario and lane. [#650](https://github.com/sgedda/mockifyer/pull/650)
- The Docker entrypoint no longer double-wraps a full start command, and `MOCKIFYER_DASHBOARD_DEMO_MODE=false` now turns demo mode off in the image. [#645](https://github.com/sgedda/mockifyer/pull/645)
- In demo mode, `/api/proxy` no longer writes to the shared mock catalog. Before, a `recordResponses` setting from the client, a path rule or the scenario proxy config could turn recording back on, and mocks set to always refresh from live were overwritten with the live body. Demo mode still returns the live upstream body to the caller when upstream is allowed. Outside demo mode, recording is unchanged. [#651](https://github.com/sgedda/mockifyer/pull/651)

#### Documentation
- The dashboard README documents the new demo, CORS, lane TTL, rate limit and proxy allow-list options, and proxy `requestMatching`. [#638](https://github.com/sgedda/mockifyer/pull/638), [#653](https://github.com/sgedda/mockifyer/pull/653)

### Already released in core 1.14.1 / fetch 1.12.1 (13 Dec 2026)

Listed here for completeness; see the release pages: [core 1.14.1](https://github.com/sgedda/mockifyer/releases/tag/core-v1.14.1) and [fetch 1.12.1](https://github.com/sgedda/mockifyer/releases/tag/fetch-v1.12.1).

#### @sgedda/mockifyer-core 1.14.1
- Web runtime config: in exported Expo web builds, `EXPO_PUBLIC_*` is not inlined inside `node_modules`, so the dashboard URL and client id can now come from `<meta name="mockifyer-dashboard-url">` / `<meta name="mockifyer-client-id">`, a same-origin `mockifyer.config.json`, or `localStorage`, besides explicit options. The client id can still come from `?mockifyerClientId=`. There is no query param for the dashboard URL. [#649](https://github.com/sgedda/mockifyer/pull/649)
- ⚠️ Behavior change: on web, an explicit `clientId` now wins over `?mockifyerClientId=` and env. Before, env vars were checked first. [#649](https://github.com/sgedda/mockifyer/pull/649)
- Proxy envelopes now set `clientBodyScenarioOverride` when the SDK sends a scenario on purpose. [#650](https://github.com/sgedda/mockifyer/pull/650)

#### @sgedda/mockifyer-fetch 1.12.1
- `setupMockifyerForWeb` and the web Dev Menu resolve the dashboard URL and client id from the web runtime config sources above. The `mockifyer.config.json` fetch is skipped when explicit options or meta tags already supply both, is resolved against `document.baseURI` / `<base href>`, and treats an HTML response as no config. [#649](https://github.com/sgedda/mockifyer/pull/649)
- `setupMockifyerForWeb` only sends `proxy.scenario` when the caller set one, so it no longer overrides the client lane. [#649](https://github.com/sgedda/mockifyer/pull/649), [#650](https://github.com/sgedda/mockifyer/pull/650)

### mockifyer.dev (site, not a package release)
- Static prerender now writes full page bodies with internal links for sitemap routes that were nearly empty (`/`, `/features`, `/packages`, `/dashboard`, `/config-reference`, `/contact`, `/guides/resfeber-e2e`), and the production build now fails if prerendered pages are too thin. [#654](https://github.com/sgedda/mockifyer/pull/654)
- New `/about` page, and a "Built by" credit in the site footer. [#655](https://github.com/sgedda/mockifyer/pull/655)
- The `/about` page shows Sebastian Gedda's portrait next to the bio, and the Person structured data includes the photo. [#659](https://github.com/sgedda/mockifyer/pull/659)
- The `/about` page links Sebastian's Medium profile, also listed in the Person structured data. [#660](https://github.com/sgedda/mockifyer/pull/660)

### Repo / tooling
- No CI or tooling changes in this batch. The version bump in #652 (core 1.14.1, fetch 1.12.1) is release housekeeping only. [#652](https://github.com/sgedda/mockifyer/pull/652)

## [core 1.14.0 / fetch 1.12.0] - 2026-12-12

Batched minor release. Versions follow honest semver (behavior changes = minor).

### @sgedda/mockifyer-core 1.14.0

#### Added
- New Node-only entry `@sgedda/mockifyer-core/playwright` with a Playwright reporter that builds an Atlas report when the run ends. Add it with `reporter: [['list'], ['@sgedda/mockifyer-core/playwright']]`. The reporter is exported as `MockifyerAtlasReporter` (also the default export). It reads traffic from your running Mockifyer dashboard (default `http://127.0.0.1:3002`) or an events file, so Mockifyer still has to be set up in your app. The report goes to `atlas-report` by default. Helpers `generateAtlasReport` and `createAtlasGlobalTeardown` are exported too. Options such as title, dashboard URL, output dir, `codeScanDirs` and scrub patterns can go in an optional `mockifyer.atlas.config.js` (`.cjs` and `.json` also work). Report errors only warn unless `failOnError` is set. `@playwright/test` (>=1.40) is an optional peer dependency. [#632](https://github.com/sgedda/mockifyer/pull/632)
- `mockifyer-atlas-har --har <file>` turns a HAR export (browser DevTools, Proxyman, Charles or Playwright `recordHar`) into Atlas HTML, so no CI run is needed. By default it keeps only API-like traffic (`fetch`/`xhr`, or JSON/XML responses) and drops documents, scripts, styles, images and fonts. Use `--include-all`, `--include`, `--exclude` or `--keep-html-api` to change that. The existing Atlas to HAR export is unchanged. The HAR filter helpers are also exported from the main entry. [#632](https://github.com/sgedda/mockifyer/pull/632)
- HAR import redacts secrets by default: header values for `Authorization`, `Cookie`, `Set-Cookie`, API-key style headers and anything named like a token, secret, API key or session are replaced with `<redacted>`, as are secret query params (for example `token`, `access_token`, `api_key`, `password`, `signature`) and credentials in URLs. HAR cookie arrays are never copied. Use `--no-redact` to keep everything as exported. [#633](https://github.com/sgedda/mockifyer/pull/633)
- New `passthroughUrls` config option. Matching URLs skip mocking and recording but still get the `x-mockifyer-request-id` and `x-mockifyer-client-id` correlation headers, so a middle hop such as a Pages Function still shows up in the trace. The passthrough behaviour itself is implemented in `@sgedda/mockifyer-fetch`. [#615](https://github.com/sgedda/mockifyer/pull/615)
- Fixtures that store the response payload in `response.body` instead of `response.data` are now served, and `StoredResponse.data` is optional so those fixtures type-check. [#615](https://github.com/sgedda/mockifyer/pull/615)
- New `networkLog.debug` option for verbose network log diagnostics. It is off by default. [#615](https://github.com/sgedda/mockifyer/pull/615)

#### Changed
- Atlas pages generated by core have a more compact header and a shorter intro line, so the Architecture tab sits higher on first load. This is a layout change only. [#635](https://github.com/sgedda/mockifyer/pull/635)

#### Documentation
- New guide `docs/ATLAS_IN_5_MINUTES.md`. [#632](https://github.com/sgedda/mockifyer/pull/632), [#633](https://github.com/sgedda/mockifyer/pull/633)

#### Known limitations
- HAR redaction covers headers, URLs and query params. Request and response body previews are not redacted. [#633](https://github.com/sgedda/mockifyer/pull/633)
- The Playwright reporter only builds the Atlas HTML. Traffic still has to be captured by Mockifyer in your app and a running dashboard (or an events file). [#632](https://github.com/sgedda/mockifyer/pull/632)

### @sgedda/mockifyer-fetch 1.12.0

#### Added
- Cloudflare Pages Functions can now run Mockifyer with parent-linked traces. Wrap the middleware with `withMockifyerPages` from `@sgedda/mockifyer-fetch/worker`, and the browser, function and upstream API hops link up in the dashboard trace. The worker build uses a static `node:async_hooks` import so it works in bundled Workers. `nodejs_compat` is required for correlation. Network events from the function are kept alive with `ctx.waitUntil` so they reach the dashboard. [#615](https://github.com/sgedda/mockifyer/pull/615)
- `passthroughUrls` lets a hop pass through unmocked while still being traced, which suits the function in a browser, function and API chain. [#615](https://github.com/sgedda/mockifyer/pull/615)
- `setupMockifyerForWeb` and the worker wrappers now accept `passthroughUrls`, `requestMatching`, `networkLog` and `clientId` at the top level of the options. Top-level values win over the same keys in `config`. [#615](https://github.com/sgedda/mockifyer/pull/615)
- The worker options accept `mocks` as a flat `MockData[]` or as a map of scenario name to fixtures. [#615](https://github.com/sgedda/mockifyer/pull/615)

#### Changed
- ⚠️ Behavior change: newly recorded fixtures no longer store the `x-mockifyer-*` correlation headers in the request headers. Hop records keep them for Atlas. Existing fixtures are not rewritten. [#615](https://github.com/sgedda/mockifyer/pull/615)
- ⚠️ Behavior change: query params listed in `requestMatching.ignoreQueryParams` are now removed from the URL and query params saved in newly recorded fixtures, so ignored values such as tokens are not written to disk. [#615](https://github.com/sgedda/mockifyer/pull/615)
- ⚠️ Packaging change: the `workerd` export condition of `@sgedda/mockifyer-fetch/worker` now points at `dist/worker.mjs` (an ESM build) instead of `dist/worker.js`. [#615](https://github.com/sgedda/mockifyer/pull/615)

#### Fixed
- An inbound `x-mockifyer-client-id` in a Worker or Pages Function is now passed on to outbound calls, so client lanes stay linked across hops. [#615](https://github.com/sgedda/mockifyer/pull/615)

#### Migration
- No action is needed for existing fixtures. The two recording changes apply when new fixtures are recorded. If you build for Cloudflare Workers, check that your bundler resolves the `workerd` condition to the new `dist/worker.mjs`. [#615](https://github.com/sgedda/mockifyer/pull/615)

#### Documentation
- The fetch README has a Pages Functions middleware example, a production tree-shaking pattern, and sections on `passthroughUrls` and `ignoreQueryParams`. [#615](https://github.com/sgedda/mockifyer/pull/615)

### Atlas and mockifyer.dev (site, not a package release)
- New guide [How Atlas works](https://mockifyer.dev/guides/how-atlas-works): two paths (Playwright reporter, or HAR export plus the CLI), with filters and redaction. [#633](https://github.com/sgedda/mockifyer/pull/633)
- The WanderWeird example Atlas on mockifyer.dev now follows the latest published run, with archived runs, history, run-to-run diffs (including field-level API shape and GraphQL selection changes), a request/response review page, and a Tests tab. [#621](https://github.com/sgedda/mockifyer/pull/621), [#626](https://github.com/sgedda/mockifyer/pull/626), [#627](https://github.com/sgedda/mockifyer/pull/627), [#628](https://github.com/sgedda/mockifyer/pull/628), [#629](https://github.com/sgedda/mockifyer/pull/629), [#631](https://github.com/sgedda/mockifyer/pull/631), [#635](https://github.com/sgedda/mockifyer/pull/635)
- A Resfeber Atlas is published at `/atlas/resfeber/`. [#617](https://github.com/sgedda/mockifyer/pull/617)
- mockifyer.dev pages are now prerendered at build time for search engines. [#634](https://github.com/sgedda/mockifyer/pull/634)

## [core 1.13.0 / fetch 1.11.0 / axios 1.12.0] - 2026-12-08

Batched minor release. Versions follow honest semver (behavior changes = minor).

### @sgedda/mockifyer-core 1.13.0

#### Fixed
- `RegExp` entries in `requestMatching.ignoreQueryParams` that use the `g` or `y` flag (including `"/pattern/flags"` strings) are now stateless: `lastIndex` is reset before each check. In 1.12.0 these patterns could skip every other param. [#607](https://github.com/sgedda/mockifyer/pull/607)
- Browser dashboard reports are now sent without `keepalive` when the event body is 60 KiB or larger. In 1.12.0 every report used `keepalive: true`, and browsers drop keepalive bodies over about 64 KiB, so events with large bodies (for example with `networkLog.captureBodies` on) could be lost. Smaller reports still use `keepalive`. [#607](https://github.com/sgedda/mockifyer/pull/607)

#### Known limitations
- In browser in-memory mode, misses are not reported to the dashboard (by design: there is no dashboard proxy path). [#603](https://github.com/sgedda/mockifyer/pull/603)
- Browser reporting only happens when `networkLog.dashboardBaseUrl` or `proxy.baseUrl` is configured. With no dashboard URL it stays inert. [#603](https://github.com/sgedda/mockifyer/pull/603)

### @sgedda/mockifyer-fetch 1.11.0

#### Changed
- ⚠️ Behavior change: without a core database provider (the disk/file-scan path), `useSimilarMatch: true` is now query-aware, like the core providers since 1.12.0. Same-path candidates with conflicting query values are skipped, and the rest are ranked by how many query params match, then by newest. `requestMatching.ignoreQueryParams` is applied before this check. Set `useSimilarMatch: { queryParams: 'ignore' }` for the old path-only behaviour. **Migration**: If you use `useSimilarMatch: true` without a core database provider and rely on a same-path fixture whose query values differ from the request, set `useSimilarMatch: { queryParams: 'ignore' }` to keep the old path-only behaviour. [#607](https://github.com/sgedda/mockifyer/pull/607)

#### Fixed
- The Node global `fetch` patch (`useGlobalFetch: true`) now passes the `AbortSignal` from `init.signal`, or from a `Request` object, to the mock handler. Aborting during `responseDelayMs` now clears the delay and rejects with an `AbortError`. In 1.10.0 this only worked in `@sgedda/mockifyer-fetch/web` and in axios. [#607](https://github.com/sgedda/mockifyer/pull/607)
- The legacy `similarMatchIgnoreAllQueryParams` option now maps to `useSimilarMatch: { queryParams: 'ignore' }` in the file-scan path, so query params are still ignored there and the last path segment still works as a wildcard (for example, `/api/users/1` can match a fixture for `/api/users/2`). [#607](https://github.com/sgedda/mockifyer/pull/607), [#610](https://github.com/sgedda/mockifyer/pull/610)

#### Docs
- The fetch README's browser requirements now say that network log reporting to the dashboard works for mock hits in browser, and that misses are not reported in browser in-memory mode. [#607](https://github.com/sgedda/mockifyer/pull/607)

#### Known limitations
- In browser in-memory mode, misses are not reported to the dashboard (by design: there is no dashboard proxy path). [#603](https://github.com/sgedda/mockifyer/pull/603)
- Browser reporting only happens when `networkLog.dashboardBaseUrl` or `proxy.baseUrl` is configured. With no dashboard URL it stays inert. [#603](https://github.com/sgedda/mockifyer/pull/603)

### @sgedda/mockifyer-axios 1.12.0

#### Changed
- ⚠️ Behavior change: the axios file-scan similar-match path is now query-aware, like the core providers since 1.12.0. Same-path candidates with conflicting query values are skipped, and the rest are ranked by how many query params match, then by newest. `requestMatching.ignoreQueryParams` is applied before this check. `useSimilarMatch: { queryParams: 'ignore' }` is now honored here and keeps the old path-only behaviour. **Migration**: If you use `useSimilarMatch: true` and rely on a same-path fixture whose query values differ from the request, set `useSimilarMatch: { queryParams: 'ignore' }` to keep the old path-only behaviour. [#607](https://github.com/sgedda/mockifyer/pull/607)

#### Fixed
- The legacy `similarMatchIgnoreAllQueryParams` option now maps to `useSimilarMatch: { queryParams: 'ignore' }` in the file-scan path, so it keeps path-only similar matching. [#607](https://github.com/sgedda/mockifyer/pull/607)

## [core 1.12.0 / fetch 1.10.0 / axios 1.11.0] - 2026-12-08

Batched release. Versions follow honest semver (features = minor).

### @sgedda/mockifyer-core 1.12.0

#### Added
- Browser / Expo web builds now report mocked requests to the dashboard Network tab. The browser barrel's `emitMockifyerNetworkEvent` was a no-op; it now POSTs events to `${dashboardBaseUrl}/api/network-events`, using the unpatched fetch and running after the response so the caller isn't delayed. Events include a duration, and request/response body previews when `networkLog.captureBodies` is on. Only active when `networkLog.dashboardBaseUrl` or `proxy.baseUrl` is set. [#603](https://github.com/sgedda/mockifyer/pull/603)
- 🔒 **Security**: New `networkLog.extraRedactQueryParams` option: extra query param names to redact in network log events (case-insensitive), on top of the defaults. [#603](https://github.com/sgedda/mockifyer/pull/603)
- `requestMatching.ignoreQueryParams` now works: listed params are left out of the request key, so a fixture recorded as `GET /api?user=123` also matches `GET /api?user=123&timestamp=xyz`. It accepts exact names (case-insensitive), RegExp objects (`/^utm_/i`) and string regex form (`"/^utm_/i"`). It was typed before but never read. Works with all core providers. [#601](https://github.com/sgedda/mockifyer/pull/601)
- Opt-in `requestMatching.originRelative: true` strips the origin (protocol + host + port) before building request keys, so a fixture recorded against one origin (for example `http://localhost:3000`) replays on another. Default `false` keeps the full URL. [#601](https://github.com/sgedda/mockifyer/pull/601)
- AI instructions (`ai/mockifyer/INSTRUCTIONS.md`) describe query-aware similar matching, `requestMatching.ignoreQueryParams` and `requestMatching.originRelative`. [#601](https://github.com/sgedda/mockifyer/pull/601)

#### Fixed
- 🔒 **Security**: Stricter default redaction in network log events. Query params: added `key`, `signature`, `marker` and `x-goog-api-key`. Headers: added `x-goog-api-key`, `key`, `apikey`, `api_key`, `token`, `access_token`, `secret`, `signature` and `marker`. [#603](https://github.com/sgedda/mockifyer/pull/603)
- ⚠️ **Breaking behavior change**: `useSimilarMatch` is now query-aware by default (memory, filesystem, Redis, SQLite and Expo filesystem providers). Candidates for the same path and method are dropped when a query param has a different value in the request and the fixture, and the remaining candidates are ranked by how many query params match, then by newest. `requestMatching.ignoreQueryParams` is applied before this conflict check. **Migration**: set `useSimilarMatch: { queryParams: 'ignore' }` for the old path-only behaviour, or list the noisy params in `requestMatching.ignoreQueryParams`. [#601](https://github.com/sgedda/mockifyer/pull/601)

#### Known limitations
- In browser in-memory mode, misses are not reported to the dashboard (by design: there is no dashboard proxy path). [#603](https://github.com/sgedda/mockifyer/pull/603)
- Browser reporting only happens when `networkLog.dashboardBaseUrl` or `proxy.baseUrl` is configured. With no dashboard URL it stays inert. [#603](https://github.com/sgedda/mockifyer/pull/603)
- `RegExp` entries in `requestMatching.ignoreQueryParams` that use the `g` or `y` flag keep `lastIndex` state between checks, so they can skip every other param. Use patterns without those flags for now. [#601](https://github.com/sgedda/mockifyer/pull/601)
- Browser dashboard reports are sent with `keepalive: true`, and browsers drop keepalive request bodies larger than about 64 KiB. With `networkLog.captureBodies` on, events with large bodies may never reach the Network tab. [#603](https://github.com/sgedda/mockifyer/pull/603)
- A follow-up patch release will address these gaps.

### @sgedda/mockifyer-fetch 1.10.0

#### Added
- Browser / Expo web: mocked requests now show up in the dashboard Network tab, including durations (measured from the start of the request, so fixture `responseDelayMs` counts toward it). Needs core 1.12.0, where the browser emitter lives. Set `networkLog.dashboardBaseUrl` (or `proxy.baseUrl`) in dev/test. [#603](https://github.com/sgedda/mockifyer/pull/603)
- 🔒 **Security**: Supports the new `networkLog.extraRedactQueryParams` option from core 1.12.0 for extra query param names to redact. [#603](https://github.com/sgedda/mockifyer/pull/603)
- `requestMatching.ignoreQueryParams` (exact names, RegExp or `"/pattern/flags"` strings) and opt-in `requestMatching.originRelative` are now passed to request-key generation and provider lookups. [#601](https://github.com/sgedda/mockifyer/pull/601)
- New "Network Log & Dashboard Reporting" section in the fetch README: configuration, redaction defaults, `extraRedactQueryParams`, browser-specific notes (set the dashboard URL in dev/test only, don't hardcode fallback URLs) and a `setupMockifyerForWeb` example. [#603](https://github.com/sgedda/mockifyer/pull/603)

#### Fixed
- `AbortSignal` is respected during `responseDelayMs`: the delay is cleared and the mocked request rejects with an `AbortError` (`Error` with `name: 'AbortError'`). Previously the delayed mock still completed after abort. [#601](https://github.com/sgedda/mockifyer/pull/601)
- `@sgedda/mockifyer-fetch/web`: the patched `window.fetch` reads the `AbortSignal` from `init.signal` or from a `Request` object, rejects straight away if it is already aborted, and rejects with a `DOMException` `AbortError` if it aborts while the request is in flight. [#601](https://github.com/sgedda/mockifyer/pull/601)
- ⚠️ **Breaking behavior change**: With a database provider (memory, filesystem, Redis, SQLite, Expo filesystem, hybrid), `useSimilarMatch: true` is now query-aware: candidates with conflicting query values are dropped and the best query match wins (logic in core 1.12.0). **Migration**: set `useSimilarMatch: { queryParams: 'ignore' }` to keep the old path-only behaviour. [#601](https://github.com/sgedda/mockifyer/pull/601)

#### Known limitations
- In browser in-memory mode, misses are not reported to the dashboard (by design: there is no dashboard proxy path). [#603](https://github.com/sgedda/mockifyer/pull/603)
- Browser reporting only happens when `networkLog.dashboardBaseUrl` or `proxy.baseUrl` is configured. With no dashboard URL it stays inert. [#603](https://github.com/sgedda/mockifyer/pull/603)
- The abort-during-delay fix doesn't apply to the Node global `fetch` patch yet, because `init.signal` isn't passed through to the interceptor. It works in `@sgedda/mockifyer-fetch/web` and in axios. [#601](https://github.com/sgedda/mockifyer/pull/601)
- Without a core database provider, `useSimilarMatch` still matches on path only, and query-aware matching doesn't apply. [#601](https://github.com/sgedda/mockifyer/pull/601)
- A follow-up patch release will address these gaps.

### @sgedda/mockifyer-axios 1.11.0

#### Added
- `requestMatching.ignoreQueryParams` (exact names, RegExp or `"/pattern/flags"` strings) and opt-in `requestMatching.originRelative` are now applied when generating request keys for exact matching. [#601](https://github.com/sgedda/mockifyer/pull/601)

#### Fixed
- `AbortSignal` is respected during `responseDelayMs`: the delay is cleared and the mocked request rejects with axios `CanceledError` (or an error with `code: 'ERR_CANCELED'` if `CanceledError` isn't available). [#601](https://github.com/sgedda/mockifyer/pull/601)

#### Known limitations
- The axios file-scan similar-match path still matches on path only. Query-aware `useSimilarMatch` applies only when a core database provider is used. [#601](https://github.com/sgedda/mockifyer/pull/601)
- A follow-up patch release will address these gaps.

## [core 1.11.0 / fetch 1.9.0 / dashboard 1.5.100] - 2026-12-07

Batched release. Versions follow honest semver (features = minor).

### @sgedda/mockifyer-core 1.11.0

#### Added
- Scenario-keyed memory fixtures for browser/web: `fixtures` / `scenarioFixtures`, plus `seed`, `seedScenario`, and `setActiveScenario` on `MemoryProvider`. Browser scenario overrides (`setScenarioLaunchOverride`, `MOCKIFYER_SCENARIO`) now work in the browser barrel. Used by `setupMockifyerForWeb` in fetch 1.9.0. [#598](https://github.com/sgedda/mockifyer/pull/598)
- Hybrid and Expo filesystem providers honor a native/Maestro launch-argument scenario, and Hybrid asks Metro for that scenario's files instead of always using `scenario-config.json`. [#593](https://github.com/sgedda/mockifyer/pull/593)
- npm package keywords expanded for search / assistant discovery. [#577](https://github.com/sgedda/mockifyer/pull/577)

#### Fixed
- ⚠️ **Breaking behavior change**: Drift accept and snooze no longer overwrite a different host that shares the same path. A path-only request that hits more than one origin is refused (`ambiguous`); pass the mock's full URL. Dashboard accept/snooze and accept-all now send that URL. [#559](https://github.com/sgedda/mockifyer/pull/559)
- ⚠️ **Breaking behavior change**: In the browser/web stub of `applyOutboundRequestCorrelation`, an inbound `x-mockifyer-request-id` is no longer comma-joined with a newly generated id. Existing values are removed case-insensitively and moved to `x-mockifyer-parent-request-id` unless a parent is already set. The Node implementation was already correct. [#599](https://github.com/sgedda/mockifyer/pull/599)
- 🔒 **Security**: When a launch-argument scenario is active, Hybrid save and clear target that folder. Metro rejects unsafe scenario names with 400 instead of falling through to another scenario. [#594](https://github.com/sgedda/mockifyer/pull/594)
- Atlas Live promotes hops whose parent is missing from the buffer to top-level rows (with a "parent not captured" hint) and re-nests them if the parent arrives later. Expo web no longer stays on "Waiting for hops…" when only backend hops are streamed. [#588](https://github.com/sgedda/mockifyer/pull/588)
- Metro `"browser"` remaps for Atlas/setup stubs (`atlas-screenshot`, `atlas-doc-html`, `network-body-spill`, `scenario`) now export the full function surface as no-ops, so `configureAtlas` no longer throws `undefined is not a function` on React Native / Expo. The `crypto-digest` remap was dropped because the real module is already cross-platform. [#589](https://github.com/sgedda/mockifyer/pull/589)

### @sgedda/mockifyer-fetch 1.9.0

#### Added
- **New entry point**: `@sgedda/mockifyer-fetch/web` and `setupMockifyerForWeb()` for Expo web / browser apps: scenario-keyed fixture preload, `window.fetch` patching (HMR-safe via `__mockifyer_original_fetch`), and no Node `fs`/`path` in the web graph. [#598](https://github.com/sgedda/mockifyer/pull/598)
- **New entry point**: `@sgedda/mockifyer-fetch/worker` for Cloudflare Workers and Pages Functions: `withMockifyer()` / `withMockifyerPages()`, inbound correlation headers, and recording sinks (HTTP POST and Cloudflare KV) via `ctx.waitUntil`. [#599](https://github.com/sgedda/mockifyer/pull/599)
- React Native: `configureMetroForMockifyer` resolves the RN core entry more reliably in a monorepo, and the package `react-native` field identity-maps browser remaps so `setupMockifyerForReactNative` can use the hybrid provider. Metro sync can request a launch-argument scenario. [#593](https://github.com/sgedda/mockifyer/pull/593)
- Browser / Expo-web usage documentation in the fetch README and `docs/BROWSER_USAGE.md`. [#598](https://github.com/sgedda/mockifyer/pull/598)
- Cloudflare Workers / Pages Functions usage, HTTP and KV sink examples, and wrangler binding notes in the fetch README. [#599](https://github.com/sgedda/mockifyer/pull/599)
- npm package keywords expanded for search / assistant discovery. [#577](https://github.com/sgedda/mockifyer/pull/577)

#### Fixed
- Live refresh of SSE / streaming responses no longer runs the JSON capture path. Callers keep the live stream, and the mock is persisted with the concatenated body plus `response.stream` instead of being overwritten as `"data": {}`. [#574](https://github.com/sgedda/mockifyer/pull/574)
- 🔒 **Security**: `POST /mockifyer-save` and `POST /mockifyer-clear` honor `?scenario=` from a launch-argument override, and reject names that escape `mock-data`. Without a launch scenario, Metro still uses env / `scenario-config.json`. [#594](https://github.com/sgedda/mockifyer/pull/594)
- ⚠️ **Breaking behavior change**: Browser/web correlation: an inbound `x-mockifyer-request-id` is now treated as the parent id instead of being comma-joined with a new request id (fix lives in core 1.11.0). [#599](https://github.com/sgedda/mockifyer/pull/599)

#### Known limitations
- KV preload on Worker startup is still stubbed: `preloadMocksFromKv()` logs the intended prefix and returns an empty array; `KV list()` is not called. Recordings can still be written to KV. [#599](https://github.com/sgedda/mockifyer/pull/599)
- Worker/Pages entry was checked in `wrangler dev` only. It has not been tested on a deployed Worker, a deployed Pages Function, or a real KV binding (miniflare / wrangler). An R2 sink is not implemented. [#599](https://github.com/sgedda/mockifyer/pull/599)
- Full request-correlation in the Worker entry needs `nodejs_compat` in `wrangler.toml`; without it, Mockifyer logs a warning and degrades gracefully. [#599](https://github.com/sgedda/mockifyer/pull/599)
- Browser/web setup cannot record to local disk (memory only). Use dashboard `proxyBaseUrl` / `proxy` to record, or preload fixtures for replay. Redis / SQLite / filesystem providers are not available on web. Atlas, body spill, and inbound correlation stay no-ops on the browser barrel. [#598](https://github.com/sgedda/mockifyer/pull/598)

### @sgedda/mockifyer-dashboard 1.5.100

#### Fixed
- Drift accept and snooze now send the full mock URL to avoid overwriting a different host that shares the same path (coordinates with core 1.11.0 drift fix). [#559](https://github.com/sgedda/mockifyer/pull/559)

#### Changed
- Dashboard README notes updated for docs consolidation. [#583](https://github.com/sgedda/mockifyer/pull/583)
- npm package keywords expanded for search / assistant discovery. [#577](https://github.com/sgedda/mockifyer/pull/577)

## [1.10.195] - 2026-11-14

### Added
- **Core**: `mockifyer init` command for interactive project setup
- **Core**: `mockifyer try` command for quick testing without configuration
- **Core**: Post-record notice system for improved user feedback

## [1.10.194 / 1.5.97] - 2026-11-13

### Added
- **Dashboard**: Drift detection tab with configuration, execution, and review workflow
- **Core**: `./utils/drift` export for programmatic drift detection API
- **Core**: `mockifyer-drift-check` CLI tool for CI/CD integration

## [1.4.0] - 2025-11-23

### Added
- Extracted mock matching logic into isolated, testable utility functions (`src/utils/mock-matcher.ts`)
- Comprehensive unit tests for mock matching logic (27 test cases)
- `generateRequestKey()` utility function for creating unique request identifiers
- `isExactMatch()` utility function for exact request matching
- `isSimilarPathMatch()` utility function for path-based matching
- `doRequiredParamsMatch()` utility function for required parameter validation
- `findBestMatchingMock()` utility function for finding best matching mock

### Fixed
- Fixed infinite loop issue when `useSimilarMatchCheckResponse` was enabled
- Added request processing guards to prevent duplicate processing
- Added response saving guards to prevent duplicate saves
- API key anonymization in query parameters (previously only headers were anonymized)

### Changed
- Refactored `findBestMatchingMock` to use isolated utility functions
- Improved code maintainability and testability

## [Unreleased]

### Added
- `similarMatchIgnoreAllQueryParams` configuration option to explicitly ignore all query parameters when using similar matching
- Auto-enable `useSimilarMatch` when `similarMatchRequiredParams` or `similarMatchIgnoreAllQueryParams` is set
- Conflict resolution: `similarMatchIgnoreAllQueryParams` takes precedence over `similarMatchRequiredParams` when both are set (with warning)
- Date manipulation documentation in README.md
- New example file `examples/date-example.ts` showing date manipulation features
- Mock data example for API testing

### Changed
- Improved documentation for similar matching options in config-reference.html
- Clarified default behavior: when neither `similarMatchRequiredParams` nor `similarMatchIgnoreAllQueryParams` is set, all query params are ignored by default

## [1.0.0] - 2024-03-16

### Added
- Initial release
- Basic API mocking functionality
- Date manipulation utilities
- Timezone support
- Environment variable configuration
- Automatic request interception
- Mock data storage and replay 