import fs from 'fs';
import path from 'path';
import { applyScenarioImport } from './scenario-bundle';
import { createDashboardMockStore } from './create-dashboard-mock-store';
import { discoverScenarioSources, type DiscoveredScenarioSource } from './scenario-sync';
import type { DashboardContextConfig } from './dashboard-context';

export const SEED_MODES = ['merge', 'replace', 'if-empty'] as const;
export type SeedMode = (typeof SEED_MODES)[number];

/** Default seed mode: non-destructive merge (overwrite same mock paths/hashes; keep others). */
export const DEFAULT_SEED_MODE: SeedMode = 'merge';

export const SEED_DIR_ENV = 'MOCKIFYER_SEED_DIR';
export const SEED_MODE_ENV = 'MOCKIFYER_SEED_MODE';

export interface SeedScenariosOptions {
  seedDir: string;
  mockDataPath: string;
  /** Must be redis (or sqlite for tests sharing the centralized store path). */
  provider: 'redis' | 'sqlite';
  redisUrl?: string;
  keyPrefix?: string;
  redisCluster?: boolean;
  /**
   * - `merge` (default): write bundle mocks without clearing the scenario first
   * - `replace`: clear scenario mocks, then write the bundle
   * - `if-empty`: skip scenarios that already have one or more mocks in the store
   */
  mode?: SeedMode;
  /** Optional logger (defaults to console.log / console.warn). */
  log?: (message: string) => void;
  warn?: (message: string) => void;
}

export interface SeededScenarioResult {
  name: string;
  kind: DiscoveredScenarioSource['kind'];
  mocksInBundle: number;
  mocksWritten: number;
  skipped: boolean;
  skipReason?: string;
}

export interface SeedScenariosResult {
  seedDir: string;
  mode: SeedMode;
  scenarios: SeededScenarioResult[];
  totalMocksWritten: number;
  skippedCount: number;
}

export function parseSeedMode(raw: string | undefined | null): SeedMode {
  if (raw == null || String(raw).trim() === '') {
    return DEFAULT_SEED_MODE;
  }
  const normalized = String(raw).trim().toLowerCase();
  if ((SEED_MODES as readonly string[]).includes(normalized)) {
    return normalized as SeedMode;
  }
  throw new Error(
    `Invalid seed mode "${raw}". Expected one of: ${SEED_MODES.join(', ')} (default: ${DEFAULT_SEED_MODE})`
  );
}

/**
 * Resolve seed directory from CLI option or {@link SEED_DIR_ENV}.
 * Returns `null` when unset (startup should skip seeding).
 */
export function resolveSeedDir(cliValue?: string | null): string | null {
  const fromCli = cliValue?.trim();
  if (fromCli) return path.resolve(fromCli);
  const fromEnv = process.env[SEED_DIR_ENV]?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return null;
}

export function resolveSeedMode(cliValue?: string | null): SeedMode {
  if (cliValue != null && String(cliValue).trim() !== '') {
    return parseSeedMode(cliValue);
  }
  return parseSeedMode(process.env[SEED_MODE_ENV]);
}

async function countMocksInStore(
  config: Pick<DashboardContextConfig, 'provider' | 'redisUrl' | 'keyPrefix' | 'redisCluster'>,
  mockDataPath: string,
  scenario: string
): Promise<number> {
  if (config.provider !== 'redis' && config.provider !== 'sqlite') {
    return 0;
  }
  const store = createDashboardMockStore(config, mockDataPath);
  try {
    const items = await store.list(scenario);
    return items.length;
  } finally {
    await store.close().catch(() => undefined);
  }
}

/**
 * Seed Redis/SQLite from committed scenario bundles and/or filesystem scenario folders.
 * Fails fast if `seedDir` is missing or contains invalid JSON.
 */
export async function seedScenariosFromDir(opts: SeedScenariosOptions): Promise<SeedScenariosResult> {
  const seedDir = path.resolve(opts.seedDir);
  const mode = opts.mode ?? DEFAULT_SEED_MODE;
  const log = opts.log ?? ((message: string) => console.log(message));
  const warn = opts.warn ?? ((message: string) => console.warn(message));

  if (!fs.existsSync(seedDir)) {
    throw new Error(`Seed directory does not exist: ${seedDir}`);
  }
  if (!fs.statSync(seedDir).isDirectory()) {
    throw new Error(`Seed path is not a directory: ${seedDir}`);
  }

  const sources = discoverScenarioSources(seedDir);
  if (sources.length === 0) {
    warn(`[Seed] No scenario bundles or folders found in ${seedDir}`);
    return {
      seedDir,
      mode,
      scenarios: [],
      totalMocksWritten: 0,
      skippedCount: 0,
    };
  }

  const results: SeededScenarioResult[] = [];
  let totalMocksWritten = 0;
  let skippedCount = 0;

  const storeConfig = {
    provider: opts.provider,
    redisUrl: opts.redisUrl,
    keyPrefix: opts.keyPrefix,
    redisCluster: opts.redisCluster,
  };

  for (const source of sources) {
    if (mode === 'if-empty') {
      const existing = await countMocksInStore(storeConfig, opts.mockDataPath, source.name);
      if (existing > 0) {
        skippedCount += 1;
        results.push({
          name: source.name,
          kind: source.kind,
          mocksInBundle: source.bundle.mocks.length,
          mocksWritten: 0,
          skipped: true,
          skipReason: `already has ${existing} mock(s)`,
        });
        continue;
      }
    }

    const replaceExistingMocks = mode === 'replace';
    const bundleHadDateKey = Object.prototype.hasOwnProperty.call(source.bundle, 'dateManipulation');
    const bundleHadProxyKey = Object.prototype.hasOwnProperty.call(source.bundle, 'proxyConfig');
    const bundleHadDomainPathRulesKey = Object.prototype.hasOwnProperty.call(
      source.bundle,
      'domainPathRules'
    );

    const applied = await applyScenarioImport({
      mockDataPath: opts.mockDataPath,
      targetScenario: source.name,
      bundle: source.bundle,
      replaceExistingMocks,
      applyDateConfig: true,
      bundleHadDateKey,
      applyProxyConfig: true,
      bundleHadProxyKey,
      applyDomainPathRules: true,
      bundleHadDomainPathRulesKey,
      provider: opts.provider,
      redisUrl: opts.redisUrl,
      keyPrefix: opts.keyPrefix,
      redisCluster: opts.redisCluster,
    });

    totalMocksWritten += applied.mocksWritten;
    results.push({
      name: source.name,
      kind: source.kind,
      mocksInBundle: source.bundle.mocks.length,
      mocksWritten: applied.mocksWritten,
      skipped: false,
    });
  }

  const seeded = results.filter((r) => !r.skipped);
  const summaryParts = seeded.map((r) => `${r.name} (${r.mocksWritten} mock${r.mocksWritten === 1 ? '' : 's'})`);
  log(
    `[Seed] mode=${mode} dir=${seedDir} — seeded ${seeded.length} scenario(s)` +
      (summaryParts.length > 0 ? `: ${summaryParts.join(', ')}` : '') +
      (skippedCount > 0 ? `; skipped ${skippedCount}` : '') +
      ` (total mocks written: ${totalMocksWritten})`
  );

  return {
    seedDir,
    mode,
    scenarios: results,
    totalMocksWritten,
    skippedCount,
  };
}
