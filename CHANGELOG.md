# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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