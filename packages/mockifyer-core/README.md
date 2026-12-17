# @sgedda/mockifyer-core

Core utilities and types for Mockifyer — HTTP mock record & replay for Node.js and React Native.

## Quick Start

Get an 'aha' moment within 2 minutes:

```bash
# 1. Initialize (detects axios/fetch/React Native, writes minimal config)
npx -p @sgedda/mockifyer-core mockifyer init

# 2. Try the demo (self-contained record/replay in ~10 seconds)
npx -p @sgedda/mockifyer-core mockifyer try
# keeps ./mockifyer-try/ (mock-data, replay.mjs, README). Use --clean for a temp dir.

# 3. Browse/activate mocks (requires separate dashboard package)
npx @sgedda/mockifyer-dashboard --path ./mockifyer-try/mock-data
```

Or after installing core:

```bash
npm install @sgedda/mockifyer-core
npx mockifyer init
npx mockifyer try
```

**What you'll see:**
- `init` detects your HTTP client and prints setup code with **selective recording** defaults
- `try` records one local request into a visible `./mockifyer-try/` folder, then replays it with the network blocked; edit the JSON and run `node mockifyer-try/replay.mjs`
- `mockifyer-dashboard --path ./mockifyer-try/mock-data` lets you browse that demo's mocks (and activate stubs in a real app)

**Selective recording by default:**
- In a real app, requests land as request-only stubs in `_scratch/` and keep hitting the live API
- Use the dashboard to activate mocks (untick "Always use live API") or add domain-path rules
- The `try` demo intentionally saves one full response so offline replay works immediately; it does not mean Mockifyer auto-records all responses

## Overview

`@sgedda/mockifyer-core` provides the foundation for recording and replaying HTTP requests as JSON mocks. It includes:

- Mock storage and retrieval (filesystem, Redis, SQLite)
- Scenario management and switching
- GraphQL query normalization and matching
- Date/time manipulation for deterministic tests
- Request/response interception utilities
- TypeScript types and interfaces
- Optional stream timelines on `StoredResponse.stream` (SSE / chunked) with replay helpers

### Streaming (`StoredResponse.stream`)

```typescript
import {
  createReplayReadableStream,
  detectStreamKind,
  summarizeStoredStream,
} from '@sgedda/mockifyer-core';

// Optional field on StoredResponse — `data` stays the concatenated body:
// stream?: { kind: 'sse' | 'bytes'; chunks: { offsetMs; data }[]; firstChunkDelayMs?; truncated? }
```

Config knobs (used by `@sgedda/mockifyer-fetch`): `streamReplay`, `streamRecordMaxBytes`, `streamRecordMaxDurationMs`. Drift checks for stream mocks read with the same caps instead of hanging on open SSE.

Most users should install **[@sgedda/mockifyer-axios](https://www.npmjs.com/package/@sgedda/mockifyer-axios)** or **[@sgedda/mockifyer-fetch](https://www.npmjs.com/package/@sgedda/mockifyer-fetch)** instead, which wrap this core package with HTTP client-specific integrations.

## Installation

```bash
npm install @sgedda/mockifyer-core
```

## Quick Start

```typescript
import { setupMockifyer } from '@sgedda/mockifyer-core';

setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: false, // Set to true to record new mocks
  scenario: 'default',
});
```

## Atlas (HAR + Playwright)

Generate interactive Atlas HTML from a DevTools HAR or from Playwright dashboard traffic:

- **[Atlas in 5 minutes](../../docs/ATLAS_IN_5_MINUTES.md)** — export a HAR (Chrome/Edge/Firefox/Safari, Charles/Proxyman, or Playwright `recordHar`), then `mockifyer-atlas-har --har …` (secrets redacted by default; `--no-redact` to keep them) or the Playwright reporter
- Package entry: `@sgedda/mockifyer-core/playwright` (optional peers `@playwright/test`, `typescript` for code scan only)

### `mockifyer-atlas-har` import options

| Flag | Meaning |
|------|---------|
| `--include <pattern>` | Whitelist URL (glob or `/regex/`; repeatable) |
| `--exclude <pattern>` | Drop URL (glob or `/regex/`; repeatable) |
| `--include-all` | Keep every entry (then apply `--exclude`) |
| `--no-dedupe` | Keep page + service-worker duplicates (default dedupes, preferring a response body) |
| `-s, --scenario` | Fallback step label when HAR pages/comments are absent |

Per-entry labels prefer `entry.comment`, then `pages[].title` via `pageref`, then `-s`.

## Documentation

Full documentation is available at **[mockifyer.dev](https://mockifyer.dev)**:

- [Getting Started](https://mockifyer.dev/getting-started)
- [Configuration Reference](https://mockifyer.dev/config-reference)
- [E2E Tutorial](https://mockifyer.dev/e2e-tutorial)
- [Features](https://mockifyer.dev/features)

## Related Packages

- **[@sgedda/mockifyer-axios](https://www.npmjs.com/package/@sgedda/mockifyer-axios)** — Record and replay axios HTTP calls
- **[@sgedda/mockifyer-fetch](https://www.npmjs.com/package/@sgedda/mockifyer-fetch)** — Record and replay fetch (node-fetch, undici, React Native)
- **[@sgedda/mockifyer-dashboard](https://www.npmjs.com/package/@sgedda/mockifyer-dashboard)** — Local UI and CLI for browsing and editing mocks

## License

MIT

## Repository

[https://github.com/sgedda/mockifyer](https://github.com/sgedda/mockifyer)
