# WanderWeird Atlas (marketing showcase)

Static, scrubbed Atlas HTML generated **automatically from a Playwright E2E run** of
the WanderWeird demo (`observedRequests > 0`), not a code-only scan. Light mode only.

## Files

| File | Role |
|------|------|
| `index.html` | Provenance bar + **Changes since …** panel; iframes the interactive Atlas |
| `atlas.html` | Interactive Atlas from e2e teardown (events embedded) |
| `bodies-search.json` | Payload search corpus (fetched by `atlas.html`) |
| `snapshot.json` | Scrubbed machine-readable endpoint/host/edge summary for this run |
| `latest-diff.json` | Diff vs previous published snapshot |
| `changelog.json` | Last 14 run diffs (newest first) |
| `requests.json` | Scrubbed per-endpoint exchange snapshot (review UI + playground `calls`) |
| `history.html` | Run history list + snapshot compare |
| `review.html` | Request/response review (code-review style) |
| `playground.html` | Request playground: copy curl/fetch/HTTPie, offline replay, browser-live |
| `preview.jpg` | Cropped overview + diagram for the home page |
| `manifest.json` | Provenance + endpoint/request counts |

Served at `/atlas/wanderweird/` on mockifyer-web. Archived runs:
`/atlas/wanderweird/runs/<YYYY-MM-DD>-<runId>/` (from the orphan `atlas-history` branch).

## How it stays up to date (automatic)

1. Nightly / dispatched `e2e.yml` on `main` runs Playwright against WanderWeird.
2. `e2e/global-teardown.ts` builds `e2e/atlas-report/` via `scrubNetworkEvent` + `buildAtlasDocHtmlFiles`.
3. CI loads the previous Pages `snapshot.json` / `changelog.json` (if any), runs
   `prepare-public-wanderweird-atlas.mjs`, and writes the public package under
   `e2e/atlas-report/wanderweird/` (wrapper with changes panel, `atlas.html`, snapshot,
   latest-diff, changelog, requests, history/review UI, manifest).
4. `deploy-pages` publishes the **latest** package to GitHub Pages at
   `https://sgedda.github.io/mockifyer/atlas/wanderweird/`.
5. `archive-atlas-history` commits the exact scrubbed files (gzip for large assets) onto
   the orphan **`atlas-history`** branch under `wanderweird/runs/<date>-<runId>/`, plus
   deterministic `wanderweird/snapshot.json` and `wanderweird/index.json`. Identical
   content is recorded as `unchanged` without duplicating files. Main’s git history stays
   small (~0.13 MiB gzip/run ≈ **~50–60 MiB/year** compressed — under the 200 MiB budget).
6. **mockifyer.dev** fetches latest from Pages (~30 min cache) and archives from
   `raw.githubusercontent.com/.../atlas-history/...` (gunzip + content types). Falls back
   to this committed directory if remote is empty, failed, or unscubbed.
7. Playwright videos are **not** committed. CI creates a prerelease
   `atlas-run-<date>-<runId>` with scrubbed webm assets (ffmpeg frame OCR via tesseract;
   withhold on hit/failure). Archived Atlas pages show a **Test runs** panel with lazy
   `<video preload=none>`, download links, and approximate traffic↔test links.

Failed or empty e2e runs never replace the last good Pages copy (deploy is skipped or the
previous `/atlas/wanderweird/` is preserved). No nightly commits of Atlas HTML onto `main`.

Guide: `/guides/atlas-from-playwright`

## Manual fallback refresh (optional)

From the repo root (not required for production freshness):

```bash
# Preferred: after a local e2e run that wrote e2e/atlas-report/
cd e2e && npm test
node mockifyer-web/scripts/sync-wanderweird-atlas.mjs

# Or pull the latest GitHub Actions artifact (same pipeline as Pages /atlas/)
node mockifyer-web/scripts/sync-wanderweird-atlas.mjs --from-artifact
```

Sync regenerates the provenance wrapper + `atlas.html` + `bodies-search.json` +
`preview.jpg` into this folder (offline fallback / home-page preview). Requires `gh` for
`--from-artifact`, and Playwright in `mockifyer-web` for `preview.jpg`.

The prepare/sync scripts refuse sources with zero observed requests.
