# Scenario import and export

The Mockifyer dashboard can back up and restore an entire **scenario** (all recorded mocks for that scenario, plus optional per-scenario settings) as a single JSON file. This is useful for sharing setups between machines, CI fixtures, or disaster recovery.

## Where to use it

In the dashboard UI: **Settings → Import / export scenario**.

You can also call the HTTP API directly (same host as the dashboard, under `/api`).

## Export

### UI

1. Choose the scenario in **Export scenario**.
2. Click **Download JSON**. The browser saves a file such as `mockifyer-scenario-my-scenario-2026-05-12.json`.

### API

`GET /api/scenario-config/export?scenario=<name>`

- Omit `scenario` to export the **currently active** scenario (from `scenario-config.json` or Redis active scenario, depending on how the dashboard is configured).

**Response:** JSON object (the “bundle”) with:

| Field | Meaning |
| --- | --- |
| `formatVersion` | Always `1` for this document. |
| `exportedAt` | ISO timestamp when the export was generated. |
| `sourceScenario` | Scenario name that was exported. |
| `dashboardProvider` | `filesystem`, `sqlite`, or `redis` — informational only. |
| `mocks` | Array of `{ "relativePath": "...", "data": { ... } }` entries. Each `data` is a full Mockifyer mock document (`request`, `response`, `timestamp`, etc.). |
| `dateManipulation` | Effective date override for that scenario, or `null` if none. |
| `proxyConfig` | `{ recordOnMiss, allowUpstream }` when the dashboard uses Redis and values exist; otherwise `null` (filesystem-only dashboards do not store proxy config in this bundle). |
| `domainPathRules` | Domain-path allowlist map (`host` / `host/path` → `{ recordResponses, autoMock? }`), or `null` if none. Older bundles may omit this field. |

**Filesystem / sqlite:** mock files are read recursively from the scenario folder. `date-config.json` and `domain-path-rules.json` in that folder are **not** included as mocks; date effect is merged into `dateManipulation`, and path rules are exported as `domainPathRules` (including legacy fallback to a root `date-config.json` when no per-scenario date file exists).

**Redis:** mocks are read from the Redis index for that scenario; date, proxy, and domain-path rules come from the same Redis/file keys the dashboard uses elsewhere (effective rules = file ∪ store).

## Import

### UI

1. Click **Choose file…** and pick a bundle JSON (from an export or hand-built with `formatVersion: 1`).
2. Set **Target scenario name** (defaults to `sourceScenario` from the file when present).
3. Options:
   - **Replace existing mocks** — removes all mock entries for the target scenario before writing (filesystem: deletes `.json` mocks under the scenario folder except `date-config.json` and `domain-path-rules.json`; Redis: clears the scenario index). Then every mock in the file is written. Domain-path rules are restored from `domainPathRules` when that field is present; older bundles without the field leave existing rules intact.
   - **Apply date settings from file** — only runs if the JSON actually contains a `dateManipulation` field. If unchecked, existing date behavior for the target scenario is left unchanged.
   - **Apply proxy settings from file** — only applies when the bundle includes `proxyConfig` **and** the dashboard runs with the Redis provider (same as the Proxy settings UI).
4. Click **Import into scenario**.

If the target scenario does not exist yet, the server creates an empty scenario first (same idea as **Create New Scenario**), then applies the bundle.

### API

`POST /api/scenario-config/import`

**Content-Type:** `application/json`

The body can be either:

1. **Flat:** the export object plus control fields on the same object, or  
2. **Wrapped:** `{ "bundle": { ...export }, "targetScenario": "...", ... }`

Control fields (optional unless noted):

| Field | Default | Meaning |
| --- | --- | --- |
| `targetScenario` | `sourceScenario` from bundle | Scenario to write into (letters, numbers, `-`, `_` only). |
| `replaceExistingMocks` | `false` | When `true`, clear mocks in the target before import. |
| `applyDateConfig` | `true` | When `false`, skip updating date manipulation even if the bundle has `dateManipulation`. |
| `applyProxyConfig` | `true` | When `false`, skip proxy updates even if the bundle has `proxyConfig`. |

**Success response** (abridged):

```json
{
  "success": true,
  "message": "Imported 42 mock(s) into \"my-scenario\"",
  "targetScenario": "my-scenario",
  "scenarios": ["default", "my-scenario"],
  "mocksWritten": 42,
  "dateConfigApplied": true,
  "proxyConfigApplied": false
}
```

**Errors:** `400` for validation issues (bad `formatVersion`, invalid paths, etc.); `500` for unexpected server errors. The JSON body includes `error` and often `details`.

## Merge vs replace

- **`replaceExistingMocks: false` (default):** Existing mocks are not bulk-deleted. Each entry in `mocks` is written to its `relativePath` under the target scenario (filesystem) or by hash (Redis). Same path or hash as an existing mock **overwrites** that mock.
- **`replaceExistingMocks: true`:** All mocks for the target scenario are removed first, then the bundle’s mocks are written. Use this when you want the target scenario to match the file exactly.

Date and proxy behavior follow the `applyDateConfig` / `applyProxyConfig` flags and whether the corresponding keys exist in the JSON.

## Clear mocks (keep the empty scenario)

Use this when you want the scenario name to stay in the picker with no recorded traffic. Date settings, lock metadata, domain-path rules, and Redis proxy settings are left in place.

### UI

**Settings → Scenarios → Clear mocks** (current scenario). Confirm the dialog. Locked scenarios must be unlocked first.

### API

`POST /api/scenario-config/clear-mocks`

```json
{ "scenario": "staging" }
```

**Success:**

```json
{
  "success": true,
  "scenario": "staging",
  "mocksRemoved": 42,
  "message": "Removed 42 mocks from \"staging\". The scenario is still available (empty)."
}
```

**Errors:** `400` invalid scenario name; `423` if the scenario is locked; `500` unexpected server errors.

This does **not** delete the scenario folder or Redis registry entry. Create an empty scenario from **Settings → Create New Scenario** (leave “Derive from” as None) if you want a new empty name instead of clearing an existing one.

## Delete scenario

Use this when you want the scenario gone from the picker, not just emptied.

### UI

**Settings → Scenarios → Delete scenario.** Pick a name, confirm the dialog. Locked scenarios must be unlocked first. `default` and `_scratch` (temporary unscoped) cannot be deleted. If you delete the currently active scenario, the dashboard switches to `default`.

### API

`POST /api/scenario-config/delete`

```json
{ "scenario": "staging" }
```

**Success:**

```json
{
  "success": true,
  "scenario": "staging",
  "currentScenario": "default",
  "scenarios": ["_scratch", "default"],
  "mocksRemoved": 42,
  "lanesUnassigned": 1,
  "message": "Scenario \"staging\" deleted. Switched to \"default\"."
}
```

**Errors:** `400` invalid name, default, scratch, or fixture pool; `404` unknown scenario; `423` if the scenario is locked; `500` unexpected server errors.

Filesystem: removes the scenario folder. Redis/SQLite: drops mocks, date/proxy/lock keys, override groups/sets, and the registry entry, and unassigns client lanes that pointed at the scenario.

## Rename scenario

Use this when you want to keep the recordings and settings but change the scenario name.

### UI

**Settings → Scenarios → Rename scenario.** Pick the current name, enter the new name, confirm. Locked scenarios must be unlocked first. `default` and `_scratch` cannot be renamed (or used as the new name). If you rename the currently active scenario, the dashboard switches to the new name. Client lanes that pointed at the old name are remapped.

### API

`POST /api/scenario-config/rename`

```json
{ "scenario": "staging", "newName": "staging-v2" }
```

**Success:**

```json
{
  "success": true,
  "scenario": "staging",
  "newName": "staging-v2",
  "currentScenario": "staging-v2",
  "scenarios": ["_scratch", "default", "staging-v2"],
  "mocksMoved": 42,
  "lanesRemapped": 1,
  "message": "Scenario \"staging\" renamed to \"staging-v2\"."
}
```

**Errors:** `400` invalid names, default, scratch, fixture pool, or same name; `404` unknown source scenario; `409` destination already exists (including case-insensitive clash); `423` if the source is locked; `500` unexpected server errors.

Filesystem: renames the scenario folder and rewrites `scenario` inside mock JSON. Redis/SQLite: copies mocks (replay modes kept), date/proxy/lock, domain rules, override groups/sets, remaps lanes, then deletes the old name.

## Paths and Redis

- **Filesystem:** `relativePath` is relative to the scenario directory (POSIX slashes). Paths are validated so imports cannot escape outside the scenario folder.
- **Redis:** Exports use synthetic paths `redis/<64-hex>.json` where the hex is the content hash. On import, that hash is reused when the path matches; otherwise a hash is derived from the mock payload so imports from filesystem-style bundles still work.

## GitOps: repo as source of truth ↔ Redis dashboard

When the dashboard runs with `--provider redis`, keep committed scenario bundles (or filesystem scenario folders) in git and sync them with the central store.

### Layout under a sync directory

Either (or both) work under the same folder:

```text
scenarios/
  staging.json              # formatVersion: 1 bundle (from pull / export)
  check-in/                 # standard mock-data scenario folder
    get-flights.json
    date-config.json        # optional
    domain-path-rules.json  # optional
```

Pulled files are **deterministic**: mocks sorted by `relativePath`, pretty-printed, **no `exportedAt`**, so `git diff` stays clean.

### Pull from the dashboard into git

```bash
# One scenario
npx mockifyer-dashboard scenarios pull \
  --from http://localhost:3002 \
  --out ./scenarios \
  --scenario staging

# Every scenario the dashboard knows about
npx mockifyer-dashboard scenarios pull \
  --from http://localhost:3002 \
  --out ./scenarios \
  --all
```

Then review with `git diff` / open a PR.

Optional auth (same env vars as other Mockifyer tools):

```bash
npx mockifyer-dashboard scenarios pull --from https://dashboard.example \
  --out ./scenarios --all \
  --user "$MOCKIFYER_DASHBOARD_AUTH_USER" \
  --password "$MOCKIFYER_DASHBOARD_AUTH_PASSWORD"
# or: --token <bearer>   /   --authorization "Bearer …"
```

### Push from git to the dashboard

```bash
# Merge (default): overwrite matching mocks; keep others
npx mockifyer-dashboard scenarios push \
  --from ./scenarios \
  --to http://localhost:3002 \
  --all

# Exact replace for one scenario
npx mockifyer-dashboard scenarios push \
  --from ./scenarios \
  --to http://localhost:3002 \
  --scenario staging \
  --replace

# Skip applying date / proxy fields from the bundle
npx mockifyer-dashboard scenarios push \
  --from ./scenarios --to http://localhost:3002 --scenario staging \
  --no-date-config --no-proxy-config
```

`push` reads the same bundle files **and** scenario folders that `--seed-dir` understands.

### Startup auto-seed (Redis)

When starting the dashboard with Redis, seed committed scenarios **before** the server listens:

```bash
npx mockifyer-dashboard \
  --provider redis \
  --redis-url redis://127.0.0.1:6379 \
  --path ./mock-data \
  --seed-dir ./scenarios \
  --seed-mode merge
```

| Flag / env | Meaning |
| --- | --- |
| `--seed-dir` / `MOCKIFYER_SEED_DIR` | Directory of bundles and/or scenario folders. **Unset = no seeding** (startup unchanged). Missing path or invalid JSON → **fail fast** with a clear error. |
| `--seed-mode` / `MOCKIFYER_SEED_MODE` | `merge` (default), `replace`, or `if-empty`. |

**Modes:**

- **`merge` (default)** — non-destructive: write each mock from the seed; existing mocks with other paths/hashes stay.
- **`replace`** — clear the scenario’s mocks first, then write the seed (scenario matches the files exactly).
- **`if-empty`** — seed a scenario only when the store currently has **zero** mocks for it.

Seed and `scenarios push` apply date, proxy, and domain-path settings only when the source actually contains them. A bundle that omits `dateManipulation` / `proxyConfig` / `domainPathRules` leaves the live values unchanged. Filesystem scenario folders never overwrite Redis proxy config (`recordOnMiss` / `allowUpstream`), because those settings are not stored in the folder.

Typical CI / deploy flow: merge PR → restart dashboard with `--seed-dir ./scenarios` (or `scenarios push` against a long-lived instance).

## Versioning

Only `formatVersion: 1` is supported today. Future versions may add fields; clients should preserve unknown fields if re-exporting.
