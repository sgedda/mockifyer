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
| `preview.jpg` | Cropped overview + diagram for the home page |
| `manifest.json` | Provenance + endpoint/request counts |

Served at `/atlas/wanderweird/` on mockifyer-web.

## How it stays up to date (automatic)

1. Nightly / dispatched `e2e.yml` on `main` runs Playwright against WanderWeird.
2. `e2e/global-teardown.ts` builds `e2e/atlas-report/` via `scrubNetworkEvent` + `buildAtlasDocHtmlFiles`.
3. CI loads the previous Pages `snapshot.json` / `changelog.json` (if any), runs
   `prepare-public-wanderweird-atlas.mjs`, and writes the public package under
   `e2e/atlas-report/wanderweird/` (wrapper with changes panel, `atlas.html`, snapshot,
   latest-diff, changelog, manifest).
4. `deploy-pages` publishes that folder to GitHub Pages at
   `https://sgedda.github.io/mockifyer/atlas/wanderweird/`.
5. **mockifyer.dev** (Express) fetches that Pages package at runtime (~30 min cache) and
   falls back to this committed directory if remote is empty, failed, or unscubbed.

Failed or empty e2e runs never replace the last good Pages copy (deploy is skipped or the
previous `/atlas/wanderweird/` is preserved). No nightly git commits of the ~1 MB HTML.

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
