/**
 * Options for the Playwright Atlas reporter / generateAtlasReport helper.
 * All fields are optional — sensible defaults keep the minimal setup to one
 * reporter line in playwright.config.
 */
export interface AtlasPlaywrightOptions {
  /**
   * Title shown in the Atlas doc map (`scenario` field on the empty map).
   * Default: `"E2E Run"`.
   */
  title?: string;

  /**
   * Dashboard base URL for `GET /api/network-events`.
   * Default: `process.env.MOCKIFYER_DASHBOARD_URL` or `http://127.0.0.1:3002`.
   */
  dashboardUrl?: string;

  /**
   * Scenario whose network log to read from the dashboard.
   * Default: `process.env.MOCKIFYER_SCENARIO` / `process.env.BASE_SCENARIO` / `"default"`.
   */
  scenario?: string;

  /**
   * Load events from a JSON file (array or `{ events: [] }`) instead of the dashboard.
   * When set, `dashboardUrl` is ignored.
   */
  eventsFile?: string;

  /**
   * Directory to write Atlas HTML (`index.html`, `atlas-events.json`, …).
   * Default: `./atlas-report` (resolved from `cwd`).
   */
  outputDir?: string;

  /**
   * Max newest events to fetch from the dashboard (store is newest-first).
   * Default: `10000`.
   */
  limit?: number;

  /**
   * Skip `scanCodeForEndpoints` (faster; observed traffic only).
   * Default: `false` when `codeScanDirs` is non-empty; `true` otherwise.
   */
  skipCodeScan?: boolean;

  /**
   * Source directories to scan for code-only endpoints.
   * Paths are resolved relative to `cwd` (or absolute).
   */
  codeScanDirs?: string[];

  /**
   * Drop events whose URL/path matches any of these substrings (case-insensitive)
   * before scrubbing / HTML generation. Useful for health checks and static assets.
   */
  ignorePaths?: string[];

  /**
   * Extra secret key-name patterns (substring match, case-insensitive) used when
   * scrubbing headers, query params, and JSON body keys. Merged with built-in defaults.
   */
  ignoreKeyPatterns?: string[];

  /**
   * When true, write `test-videos.json` (and inject a Tests tab when possible)
   * from Playwright suite results collected by the reporter.
   * Default: `false`. Test→request links are time-window approximate.
   */
  writeTestMetadata?: boolean;

  /**
   * When true, Atlas generation errors fail the Playwright run.
   * Default: `false` (warn and continue — matches WanderWeird teardown).
   */
  failOnError?: boolean;

  /**
   * Explicit path to `mockifyer.atlas.config.(js|cjs|json)`.
   * When omitted, the nearest config file is searched from `cwd` upward.
   */
  configPath?: string;

  /**
   * Working directory for relative paths and config discovery.
   * Default: `process.cwd()`.
   */
  cwd?: string;
}

export interface GenerateAtlasReportResult {
  outputDir: string;
  indexPath: string;
  indexUrl: string;
  eventCount: number;
  endpointCount: number;
  /** Absolute path to test-videos.json when written. */
  testMetadataPath?: string;
}

export interface ResolvedAtlasPlaywrightConfig extends Required<
  Pick<
    AtlasPlaywrightOptions,
    | 'title'
    | 'dashboardUrl'
    | 'scenario'
    | 'outputDir'
    | 'limit'
    | 'skipCodeScan'
    | 'codeScanDirs'
    | 'ignorePaths'
    | 'ignoreKeyPatterns'
    | 'writeTestMetadata'
    | 'failOnError'
    | 'cwd'
  >
> {
  eventsFile?: string;
  configPath?: string;
}

/** Minimal Playwright reporter surfaces we implement (optional peer). */
export interface PlaywrightTestEndInfo {
  title: string;
  describe?: string;
  project?: string;
  file?: string;
  status?: string;
  outcome?: string;
  durationMs?: number;
  startOffsetMs?: number;
  endOffsetMs?: number;
  appVideo?: string;
  dashboardVideo?: string;
}
