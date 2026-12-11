# Atlas in 5 minutes

Build an interactive [Mockifyer Atlas](https://mockifyer.dev/atlas/wanderweird) from captured HTTP traffic — no CI required.

**Claims to keep straight**

- Mockifyer is a **local / test** recording and mock tool. Do not describe it as something you run in production traffic paths.
- Recording is **selective**: request stubs are saved by default; the live API keeps being called until you activate a mock in the dashboard (or equivalent). It does **not** auto-record full responses for every call.
- When Atlas links tests to requests (Tests tab), those links are **time-window approximate** — Playwright results do not carry per-hop test ids.

## 1. Export a HAR (≈1 min)

In Chrome (or Edge) DevTools → **Network** → reproduce the flow → right-click the request list → **Save all as HAR with content**.

Or export a HAR from Proxyman / Charles / a prior Atlas folder (`atlas.har`).

A tiny checked-in sample lives at [`tests/fixtures/atlas-sample.har`](../tests/fixtures/atlas-sample.har) (no real secrets).

## 2. Turn the HAR into Atlas HTML (≈1 min)

`mockifyer-atlas-har` bridges Atlas ↔ HAR. With `--har` it **imports** a HAR and writes interactive HTML:

```bash
npx -p @sgedda/mockifyer-core mockifyer-atlas-har \
  --har ./tests/fixtures/atlas-sample.har \
  --atlas-dir ./atlas-out \
  --title "Sample App"
```

Open `./atlas-out/index.html` in a browser.

Useful flags (from the CLI `--help`):

| Flag | Meaning |
|------|---------|
| `--har <path>` | Input HAR 1.2 |
| `--atlas-dir <path>` | Output directory (default `./atlas-report`) |
| `--title <name>` | Atlas title |
| `-s, --scenario <name>` | Scenario field on imported hops |

The same binary can also **export** HAR from an existing Atlas folder (`--dir`) or hop dump (`--events` / `-o`).

## 3. Next step: Playwright reporter (CI or local suite)

When the app already records into a Mockifyer dashboard during Playwright runs, add one reporter line:

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  reporter: [
    ['list'],
    ['@sgedda/mockifyer-core/playwright'],
  ],
});
```

Defaults: dashboard `MOCKIFYER_DASHBOARD_URL` or `http://127.0.0.1:3002`, output `./atlas-report`.

Optional `mockifyer.atlas.config.js` next to the Playwright config:

```js
module.exports = {
  title: 'My App E2E',
  outputDir: './atlas-report',
  scenario: 'default',
  // codeScanDirs: ['./src'],
  // ignorePaths: ['/healthz'],
  // ignoreKeyPatterns: ['sessionid'],
  // writeTestMetadata: true, // test-videos.json; links are approximate
};
```

Or call the helper from `globalTeardown` / mid-suite:

```ts
import {
  createAtlasGlobalTeardown,
  generateAtlasReport,
} from '@sgedda/mockifyer-core/playwright';

export default createAtlasGlobalTeardown({ title: 'My App E2E' });

// mid-suite / custom scripts:
// await generateAtlasReport({ eventsFile: './events.json', outputDir: './atlas-report' });
```

Package entry: **`@sgedda/mockifyer-core/playwright`** (Node-only subpath; not on the React Native barrel). `@playwright/test` is an optional peer dependency.
