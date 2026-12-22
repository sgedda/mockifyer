import fs from 'fs';
import path from 'path';
import {
  SCENARIO_BUNDLE_FORMAT_VERSION,
  assertValidImportBundle,
  buildFilesystemScenarioBundle,
  type ScenarioExportBundle,
} from './scenario-bundle';

/** Top-level JSON that is not a scenario bundle (e.g. root scenario-config.json). */
const NON_BUNDLE_BASENAMES = new Set([
  'scenario-config.json',
  'date-config.json',
  'domain-path-rules.json',
  'mockifyer.drift.json',
]);

/** Directories under mock-data that are not scenarios (match listScenarios exclusions + atlas). */
const NON_SCENARIO_DIR_NAMES = new Set([
  'node_modules',
  'pool',
  'atlas-html',
  'lost+found',
]);

const SCENARIO_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

export interface DiscoveredScenarioSource {
  /** Scenario name used as import target / output filename stem. */
  name: string;
  kind: 'bundle-file' | 'scenario-folder';
  /** Absolute path to the `.json` bundle file or scenario folder. */
  path: string;
  bundle: ScenarioExportBundle;
}

/**
 * Pretty-print a scenario bundle for git: stable field order, mocks sorted by
 * `relativePath`, no volatile `exportedAt`. Round-trips with import / `--seed-dir`.
 */
export function normalizeBundleForGit(bundle: ScenarioExportBundle): Record<string, unknown> {
  const mocks = [...bundle.mocks]
    .map((entry) => ({
      relativePath: entry.relativePath.split(path.sep).join('/'),
      data: entry.data,
    }))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'en'));

  const out: Record<string, unknown> = {
    formatVersion: SCENARIO_BUNDLE_FORMAT_VERSION,
    sourceScenario: bundle.sourceScenario,
    dashboardProvider: bundle.dashboardProvider,
    mocks,
    dateManipulation: bundle.dateManipulation ?? null,
    proxyConfig: bundle.proxyConfig ?? null,
  };

  if (bundle.domainPathRules !== undefined) {
    out.domainPathRules = bundle.domainPathRules;
  }

  return out;
}

/** Deterministic, git-diffable JSON (trailing newline). */
export function serializeScenarioBundleForGit(bundle: ScenarioExportBundle): string {
  return `${JSON.stringify(normalizeBundleForGit(bundle), null, 2)}\n`;
}

function isScenarioBundleJson(value: unknown): boolean {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    (value as { formatVersion?: unknown }).formatVersion === SCENARIO_BUNDLE_FORMAT_VERSION
  );
}

function scenarioNameFromBasename(basename: string): string {
  return basename.replace(/\.json$/i, '');
}

/**
 * Load one scenario source: a formatVersion-1 bundle file, or a filesystem scenario folder.
 */
export function loadScenarioSourceFromPath(
  sourcePath: string,
  options?: { scenarioName?: string }
): DiscoveredScenarioSource {
  const resolved = path.resolve(sourcePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Scenario path does not exist: ${resolved}`);
  }

  const stat = fs.statSync(resolved);
  if (stat.isFile()) {
    if (!resolved.toLowerCase().endsWith('.json')) {
      throw new Error(`Expected a .json scenario bundle file: ${resolved}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(resolved, 'utf-8'));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid JSON in scenario bundle ${resolved}: ${message}`);
    }
    if (!isScenarioBundleJson(parsed)) {
      throw new Error(
        `File is not a Mockifyer scenario bundle (expected formatVersion: ${SCENARIO_BUNDLE_FORMAT_VERSION}): ${resolved}`
      );
    }
    const bundle = assertValidImportBundle(parsed);
    const name =
      options?.scenarioName?.trim() ||
      (bundle.sourceScenario && bundle.sourceScenario !== 'unknown'
        ? bundle.sourceScenario
        : scenarioNameFromBasename(path.basename(resolved)));
    return {
      name,
      kind: 'bundle-file',
      path: resolved,
      bundle: { ...bundle, sourceScenario: name },
    };
  }

  if (stat.isDirectory()) {
    const name = options?.scenarioName?.trim() || path.basename(resolved);
    const parent = path.dirname(resolved);
    const bundle = buildFilesystemScenarioBundle(parent, name, 'filesystem');
    return {
      name,
      kind: 'scenario-folder',
      path: resolved,
      bundle: { ...bundle, sourceScenario: name },
    };
  }

  throw new Error(`Scenario path is neither a file nor a directory: ${resolved}`);
}

/**
 * Discover scenario bundles and/or filesystem scenario folders under a seed/sync directory.
 *
 * Supports:
 * - `<dir>/<scenario>.json` — export bundle (`formatVersion: 1`)
 * - `<dir>/<scenario>/**` — standard mock-data scenario folder
 *
 * Non-bundle JSON at the top level (e.g. `scenario-config.json`) is skipped.
 * Invalid JSON fails fast with a clear error.
 */
export function discoverScenarioSources(
  dir: string,
  options?: { scenario?: string }
): DiscoveredScenarioSource[] {
  const resolved = path.resolve(dir);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Seed/sync directory does not exist: ${resolved}`);
  }
  if (!fs.statSync(resolved).isDirectory()) {
    throw new Error(`Seed/sync path is not a directory: ${resolved}`);
  }

  const filter = options?.scenario?.trim();
  const byName = new Map<string, DiscoveredScenarioSource>();

  for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;

    if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
      if (NON_BUNDLE_BASENAMES.has(entry.name.toLowerCase())) {
        continue;
      }
      const filePath = path.join(resolved, entry.name);
      let parsed: unknown;
      try {
        parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Invalid JSON in ${filePath}: ${message}`);
      }
      if (!isScenarioBundleJson(parsed)) {
        continue;
      }
      const source = loadScenarioSourceFromPath(filePath);
      if (filter && source.name !== filter) continue;
      if (byName.has(source.name)) {
        throw new Error(
          `Duplicate scenario "${source.name}" in ${resolved}: both a bundle file and another source`
        );
      }
      byName.set(source.name, source);
      continue;
    }

    if (entry.isDirectory()) {
      if (NON_SCENARIO_DIR_NAMES.has(entry.name.toLowerCase()) || NON_SCENARIO_DIR_NAMES.has(entry.name)) {
        continue;
      }
      if (!SCENARIO_NAME_PATTERN.test(entry.name)) {
        continue;
      }
      const folderPath = path.join(resolved, entry.name);
      if (filter && entry.name !== filter) continue;
      const source = loadScenarioSourceFromPath(folderPath, { scenarioName: entry.name });
      const existing = byName.get(source.name);
      if (existing) {
        throw new Error(
          `Duplicate scenario "${source.name}" in ${resolved}: ${existing.path} and ${folderPath}`
        );
      }
      byName.set(source.name, source);
    }
  }

  const sources = Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  if (filter && sources.length === 0) {
    throw new Error(`Scenario "${filter}" not found under ${resolved}`);
  }
  return sources;
}

export function writeScenarioBundleFile(
  outDir: string,
  bundle: ScenarioExportBundle,
  scenarioName?: string
): string {
  const name = (scenarioName ?? bundle.sourceScenario).trim();
  if (!name) {
    throw new Error('Cannot write scenario bundle without a scenario name');
  }
  fs.mkdirSync(outDir, { recursive: true });
  const filePath = path.join(outDir, `${name}.json`);
  fs.writeFileSync(
    filePath,
    serializeScenarioBundleForGit({ ...bundle, sourceScenario: name }),
    'utf-8'
  );
  return filePath;
}
