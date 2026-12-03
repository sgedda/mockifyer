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

## Browser & Expo Web Usage

Use **`setupMockifyerForWeb`** (or the package `browser` entry) so Expo web / Vite never pull Node `fs`/`path`. Fixtures are preloaded into `MemoryProvider` (flat list or scenario-keyed map).

### Requirements

- Only the `memory` provider is supported (no filesystem/Redis/SQLite in browsers)
- Fixtures must be preloaded via `mocks`, `mocksUrl`, or `databaseProvider.options.fixtures` / `scenarioFixtures`
- Scenario selection matches RN semantics: `scenario` option, `instance.setScenario()`, or `MOCKIFYER_SCENARIO`
- Status override / delay on fixtures (`statusOverride`, `responseDelayMs`) work on replay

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
    });
  }, []);

  // ...
}
```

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
