# Atlas in 5 minutes

Build an interactive [Mockifyer Atlas](https://mockifyer.dev/atlas/wanderweird) from captured HTTP traffic — no CI required.

**Claims to keep straight**

- Mockifyer is a **local / test** recording and mock tool. Do not describe it as something you run in production traffic paths.
- Recording is **selective**: request stubs are saved by default; the live API keeps being called until you activate a mock in the dashboard (or equivalent). It does **not** auto-record full responses for every call.
- When Atlas links tests to requests (Tests tab), those links are **time-window approximate** — Playwright results do not carry per-hop test ids.

## 1. Export a HAR (≈1 min)

HAR files can contain **cookies, Authorization headers, API keys, and tokens**. Treat exports as sensitive; prefer the default redaction when importing into Atlas (`mockifyer-atlas-har` redacts secrets unless you pass `--no-redact`).

### Chrome or Edge (DevTools)

1. Open **DevTools** → **Network** tab.
2. Reproduce the flow you care about (reload if needed so requests appear).
3. Right-click anywhere in the **request list**.
4. Choose **Save all as HAR (with content)** (wording may be “Save all as HAR with content”).
5. Save the `.har` file somewhere convenient (e.g. `./my.har`).

### Firefox

1. Open **DevTools** → **Network**.
2. Reproduce the flow.
3. Click the gear / network settings control and use **Save All As HAR**, or right-click the request list → **Save All As HAR**.

### Safari

1. Enable the Develop menu (Safari → Settings → Advanced → “Show features for web developers”).
2. **Develop** → **Show Web Inspector** → **Network**.
3. Reproduce the flow, then use **Export** / HAR export from the Network panel (label varies by Safari version).

### Proxy tools (Charles / Proxyman)

Export a HAR (or HAR-compatible session) from Charles or Proxyman after capturing the app/browser traffic. Point `mockifyer-atlas-har --har` at that file the same way.

### Playwright `recordHar`

If you already drive a browser with Playwright, you can record a HAR during the run:

```ts
const context = await browser.newContext({
  recordHar: { path: './my.har', mode: 'full' },
});
// … tests …
await context.close(); // flushes the HAR
```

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

**Default import filter (API-only):** browser DevTools HARs also contain documents, JS, CSS, images, fonts, media, and websockets. Those are dropped unless you opt out. Chrome entries with `_resourceType` `fetch` / `xhr` are kept; when that field is missing (Firefox/Safari/other), the importer keeps JSON-ish / XML / SOAP responses and non-GET requests with a body. It prints a one-line summary, e.g. `Imported 34 of 212 entries (178 filtered: 90 image, 40 script, …) · secrets redacted`.

**Default secret redaction:** Authorization, Proxy-Authorization, Cookie, Set-Cookie, API-key-style headers, and sensitive query params (`token`, `access_token`, `api_key`, …) are replaced with `<redacted>`. HAR cookie arrays are dropped. Pass `--no-redact` only if you intentionally need raw values locally.

Useful flags (from the CLI `--help`):

| Flag | Meaning |
|------|---------|
| `--har <path>` | Input HAR 1.2 |
| `--atlas-dir <path>` | Output directory (default `./atlas-report`) |
| `--title <name>` | Atlas title |
| `-s, --scenario <name>` | Fallback scenario when an entry has no page/comment label |
| `--include-all` | Keep every HAR entry (no API filter) |
| `--include <pattern>` | Whitelist URL (glob or `/regex/`; repeatable — only matching kept) |
| `--exclude <pattern>` | Force-drop URL (glob or `/regex/`; repeatable; matches ignore `?query`) |
| `--keep-html-api` | Keep `text/html` from API-like hosts/paths (`api.`, `/api/`, …) |
| `--no-redact` | Keep Authorization/Cookie/API-key headers and secret query params |
| `--no-dedupe` | Keep page + service-worker duplicate requests (default: prefer entry with a response body) |

**Per-entry step labels:** when a HAR has `log.pages[]` and entries with `pageref`, Atlas uses each page’s `title` (or id) as the hop `scenario`. Plain `entry.comment` values (e.g. Playwright `test.step` names) are used the same way. `-s/--scenario` is only the fallback.

```bash
# Keep everything from the capture
npx -p @sgedda/mockifyer-core mockifyer-atlas-har --har ./capture.har --include-all

# Whitelist an API host, or drop static assets under --include-all
npx -p @sgedda/mockifyer-core mockifyer-atlas-har \
  --har ./capture.har \
  --include '*://api.example.com/*' \
  --exclude '*/healthz'

npx -p @sgedda/mockifyer-core mockifyer-atlas-har \
  --har ./capture.har \
  --include-all \
  --exclude '*.js' \
  --exclude '*.css' \
  --exclude '*.png'

# Multi-step HAR: labels come from pages/comments; -s is fallback only
npx -p @sgedda/mockifyer-core mockifyer-atlas-har \
  --har ./journey.har \
  --atlas-dir ./atlas-out \
  --scenario default

# Keep secrets from the HAR (default is to redact)
npx -p @sgedda/mockifyer-core mockifyer-atlas-har --har ./capture.har --no-redact
```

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
