import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  AtlasPlaywrightOptions,
  ResolvedAtlasPlaywrightConfig,
} from './types';

const CONFIG_BASENAMES = [
  'mockifyer.atlas.config.js',
  'mockifyer.atlas.config.cjs',
  'mockifyer.atlas.config.json',
] as const;

const DEFAULT_DASHBOARD_URL = 'http://127.0.0.1:3002';
const DEFAULT_TITLE = 'E2E Run';
const DEFAULT_OUTPUT_DIR = 'atlas-report';
const DEFAULT_LIMIT = 10_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((v) => String(v));
}

/**
 * Normalize a raw config object (from file or reporter options) into partial options.
 */
export function normalizeAtlasConfigInput(
  raw: unknown
): AtlasPlaywrightOptions {
  if (!isPlainObject(raw)) return {};
  const out: AtlasPlaywrightOptions = {};
  if (typeof raw.title === 'string') out.title = raw.title;
  if (typeof raw.app === 'string' && !out.title) out.title = raw.app;
  if (typeof raw.dashboardUrl === 'string') out.dashboardUrl = raw.dashboardUrl;
  if (typeof raw.scenario === 'string') out.scenario = raw.scenario;
  if (typeof raw.eventsFile === 'string') out.eventsFile = raw.eventsFile;
  if (typeof raw.outputDir === 'string') out.outputDir = raw.outputDir;
  if (typeof raw.limit === 'number' && Number.isFinite(raw.limit)) out.limit = raw.limit;
  if (typeof raw.skipCodeScan === 'boolean') out.skipCodeScan = raw.skipCodeScan;
  const codeScanDirs = asStringArray(raw.codeScanDirs);
  if (codeScanDirs) out.codeScanDirs = codeScanDirs;
  const ignorePaths = asStringArray(raw.ignorePaths);
  if (ignorePaths) out.ignorePaths = ignorePaths;
  const ignoreKeyPatterns = asStringArray(raw.ignoreKeyPatterns);
  if (ignoreKeyPatterns) out.ignoreKeyPatterns = ignoreKeyPatterns;
  if (typeof raw.writeTestMetadata === 'boolean') {
    out.writeTestMetadata = raw.writeTestMetadata;
  }
  if (typeof raw.failOnError === 'boolean') out.failOnError = raw.failOnError;
  if (typeof raw.configPath === 'string') out.configPath = raw.configPath;
  if (typeof raw.cwd === 'string') out.cwd = raw.cwd;
  return out;
}

/**
 * Find `mockifyer.atlas.config.(js|cjs|json)` starting at `startDir` and walking up.
 */
export function findAtlasConfigPath(startDir: string): string | undefined {
  let dir = path.resolve(startDir);
  for (;;) {
    for (const name of CONFIG_BASENAMES) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/**
 * Load and normalize a config file. Supports `.json`, `.js`, and `.cjs`
 * (CommonJS `module.exports` or `export default` via interop).
 */
export function loadAtlasConfigFile(configPath: string): AtlasPlaywrightOptions {
  const abs = path.resolve(configPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Atlas config not found: ${abs}`);
  }
  if (abs.endsWith('.json')) {
    const parsed = JSON.parse(fs.readFileSync(abs, 'utf8')) as unknown;
    return normalizeAtlasConfigInput(parsed);
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(abs) as unknown;
  const raw =
    isPlainObject(mod) && 'default' in mod && (mod as { default: unknown }).default != null
      ? (mod as { default: unknown }).default
      : mod;
  return normalizeAtlasConfigInput(raw);
}

function mergeOptions(
  ...layers: Array<AtlasPlaywrightOptions | undefined>
): AtlasPlaywrightOptions {
  const merged: AtlasPlaywrightOptions = {};
  for (const layer of layers) {
    if (!layer) continue;
    Object.assign(merged, normalizeAtlasConfigInput(layer));
  }
  return merged;
}

/**
 * Resolve reporter/helper options: defaults ← config file ← explicit options.
 */
export function resolveAtlasPlaywrightConfig(
  options: AtlasPlaywrightOptions = {}
): ResolvedAtlasPlaywrightConfig {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const explicitConfigPath = options.configPath?.trim();
  // Explicit path wins; otherwise walk upward from cwd for mockifyer.atlas.config.*.
  const pathToLoad = explicitConfigPath || findAtlasConfigPath(cwd);

  let fileConfig: AtlasPlaywrightOptions = {};
  if (pathToLoad) {
    fileConfig = loadAtlasConfigFile(pathToLoad);
  }

  const merged = mergeOptions(fileConfig, options);

  const codeScanDirs = (merged.codeScanDirs ?? []).map((d) =>
    path.isAbsolute(d) ? d : path.resolve(cwd, d)
  );
  const skipCodeScan =
    merged.skipCodeScan ?? (codeScanDirs.length === 0);

  const outputDirRaw = merged.outputDir ?? DEFAULT_OUTPUT_DIR;
  const outputDir = path.isAbsolute(outputDirRaw)
    ? outputDirRaw
    : path.resolve(cwd, outputDirRaw);

  const eventsFile = merged.eventsFile
    ? path.isAbsolute(merged.eventsFile)
      ? merged.eventsFile
      : path.resolve(cwd, merged.eventsFile)
    : undefined;

  return {
    title: merged.title?.trim() || DEFAULT_TITLE,
    dashboardUrl:
      merged.dashboardUrl?.trim() ||
      process.env.MOCKIFYER_DASHBOARD_URL?.trim() ||
      DEFAULT_DASHBOARD_URL,
    scenario:
      merged.scenario?.trim() ||
      process.env.MOCKIFYER_SCENARIO?.trim() ||
      process.env.BASE_SCENARIO?.trim() ||
      'default',
    eventsFile,
    outputDir,
    limit: merged.limit ?? DEFAULT_LIMIT,
    skipCodeScan,
    codeScanDirs,
    ignorePaths: merged.ignorePaths ?? [],
    ignoreKeyPatterns: merged.ignoreKeyPatterns ?? [],
    writeTestMetadata: merged.writeTestMetadata ?? false,
    failOnError: merged.failOnError ?? false,
    cwd,
    configPath: pathToLoad,
  };
}

/** Defaults used when no config file or options are provided (for tests/docs). */
export const ATLAS_PLAYWRIGHT_DEFAULTS = {
  title: DEFAULT_TITLE,
  dashboardUrl: DEFAULT_DASHBOARD_URL,
  outputDir: DEFAULT_OUTPUT_DIR,
  limit: DEFAULT_LIMIT,
} as const;
