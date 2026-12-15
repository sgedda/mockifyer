import fs from 'fs';
import path from 'path';
import type { DomainPathRulesMap, MockData } from '@sgedda/mockifyer-core';
import {
  DOMAIN_PATH_RULES_FILENAME,
  getScenarioFolderPath,
  SCENARIO_META_FILENAME,
  OVERRIDE_SETS_DIR_NAME,
  parseDomainPathRules,
} from '@sgedda/mockifyer-core';
import { getAllJsonFiles } from './json-files';
import { createDashboardMockStore, toDashboardRedisStoreConfig } from './create-dashboard-mock-store';
import { isCentralizedDashboardProvider, type CentralizedDashboardProvider } from './dashboard-provider';
import {
  readDomainPathRulesFile,
  writeDomainPathRulesFile,
} from './domain-path-rules-store';
import {
  mergeDomainPathRulesForDemoMode,
  resolveDemoProxyAllowUpstream,
} from './demo-upstream-harden';
import { RedisMockStore } from './redis-mock-store';

const DATE_CONFIG_BASENAME = 'date-config.json';

/** Scenario-folder JSON that is not recorded request/response traffic. */
const PRESERVED_SCENARIO_JSON = new Set([
  DATE_CONFIG_BASENAME,
  SCENARIO_META_FILENAME,
  DOMAIN_PATH_RULES_FILENAME,
]);

function isRecordedMockJson(raw: string): boolean {
  try {
    const data = JSON.parse(raw) as { request?: unknown; response?: unknown };
    return Boolean(data && typeof data === 'object' && data.request && data.response);
  } catch {
    return false;
  }
}

/** JSON bundle written by GET /api/scenario-config/export and consumed by POST /api/scenario-config/import */
export const SCENARIO_BUNDLE_FORMAT_VERSION = 1 as const;

export interface ScenarioBundleMockEntry {
  /** Relative path under the scenario folder (filesystem) or pseudo-path e.g. redis/<sha256>.json */
  relativePath: string;
  data: MockData;
}

export interface ScenarioExportBundle {
  formatVersion: typeof SCENARIO_BUNDLE_FORMAT_VERSION;
  exportedAt: string;
  sourceScenario: string;
  /** Dashboard storage at export time (informational) */
  dashboardProvider: 'filesystem' | 'sqlite' | 'redis';
  mocks: ScenarioBundleMockEntry[];
  /** Effective date manipulation for the scenario; null means none */
  dateManipulation: Record<string, unknown> | null;
  /** Proxy dashboard settings (Redis-backed dashboard only); null if unset */
  proxyConfig: {
    recordOnMiss: boolean;
    allowUpstream: boolean;
    recordResponses: boolean;
  } | null;
  /**
   * Domain-path allowlist for the scenario (`domain-path-rules.json` / Redis `path_rules`).
   * `null` means no rules. Omitted in older bundles — importers must not wipe target rules then.
   */
  domainPathRules?: DomainPathRulesMap | null;
}

function loadMergedDateConfig(mockDataPath: string, scenario: string): {
  dateManipulation: Record<string, unknown> | null;
  source: 'scenario' | 'legacy' | 'none';
} {
  const scenarioFolder = getScenarioFolderPath(mockDataPath, scenario);
  const scenarioPath = path.join(scenarioFolder, DATE_CONFIG_BASENAME);
  if (fs.existsSync(scenarioPath)) {
    try {
      const fileContent = fs.readFileSync(scenarioPath, 'utf-8');
      const config = JSON.parse(fileContent) as { dateManipulation?: unknown };
      const dm = config.dateManipulation ?? null;
      return {
        dateManipulation: dm !== null && typeof dm === 'object' ? (dm as Record<string, unknown>) : null,
        source: 'scenario',
      };
    } catch {
      return { dateManipulation: null, source: 'none' };
    }
  }

  const legacyPath = path.join(mockDataPath, DATE_CONFIG_BASENAME);
  if (fs.existsSync(legacyPath)) {
    try {
      const fileContent = fs.readFileSync(legacyPath, 'utf-8');
      const config = JSON.parse(fileContent) as { dateManipulation?: unknown };
      const dm = config.dateManipulation ?? null;
      return {
        dateManipulation: dm !== null && typeof dm === 'object' ? (dm as Record<string, unknown>) : null,
        source: 'legacy',
      };
    } catch {
      return { dateManipulation: null, source: 'none' };
    }
  }

  return { dateManipulation: null, source: 'none' };
}

function parseRedisHashFromFilename(relativeName: string): string | null {
  if (!relativeName.startsWith('redis/')) return null;
  if (!relativeName.endsWith('.json')) return null;
  const hash = relativeName.slice('redis/'.length, -'.json'.length);
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return null;
  return hash;
}

function resolveMockFilePath(scenarioPath: string, relativeName: string): string | null {
  if (!relativeName.endsWith('.json')) return null;
  const resolved = path.resolve(scenarioPath, relativeName);
  const root = path.resolve(scenarioPath);
  if (!resolved.startsWith(root + path.sep) && resolved !== root) return null;
  return resolved;
}

interface FilesystemMockWrite {
  filePath: string;
  data: MockData;
}

function prepareFilesystemMockWrites(
  scenarioPath: string,
  mocks: ScenarioBundleMockEntry[]
): FilesystemMockWrite[] {
  return mocks.map(({ relativePath, data }) => {
    const filePath = resolveMockFilePath(scenarioPath, relativePath);
    if (!filePath) {
      throw new Error(`Invalid mock path in bundle: ${relativePath}`);
    }
    return { filePath, data };
  });
}

function domainPathRulesForBundle(rules: DomainPathRulesMap): DomainPathRulesMap | null {
  return Object.keys(rules).length === 0 ? null : rules;
}

export function buildFilesystemScenarioBundle(
  mockDataPath: string,
  scenario: string,
  dashboardProvider: 'filesystem' | 'sqlite'
): ScenarioExportBundle {
  const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
  const mocks: ScenarioBundleMockEntry[] = [];

  if (fs.existsSync(scenarioPath)) {
    for (const filePath of getAllJsonFiles(scenarioPath)) {
      const rel = path.relative(scenarioPath, filePath);
      if (rel === DATE_CONFIG_BASENAME || rel === DOMAIN_PATH_RULES_FILENAME) continue;
      let raw: string;
      try {
        raw = fs.readFileSync(filePath, 'utf-8');
      } catch {
        continue;
      }
      try {
        const data = JSON.parse(raw) as MockData;
        if (!data || typeof data !== 'object' || !data.request || !data.response) continue;
        mocks.push({ relativePath: rel.split(path.sep).join('/'), data });
      } catch {
        continue;
      }
    }
  }

  const { dateManipulation } = loadMergedDateConfig(mockDataPath, scenario);
  const domainPathRules = domainPathRulesForBundle(readDomainPathRulesFile(mockDataPath, scenario));

  return {
    formatVersion: SCENARIO_BUNDLE_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    sourceScenario: scenario,
    dashboardProvider,
    mocks,
    dateManipulation,
    proxyConfig: null,
    domainPathRules,
  };
}

export async function buildRedisScenarioBundle(
  mockDataPath: string,
  scenario: string,
  redisUrl: string,
  keyPrefix?: string,
  provider: CentralizedDashboardProvider = 'redis',
  redisCluster?: boolean
): Promise<ScenarioExportBundle> {
  const store = createDashboardMockStore(
    toDashboardRedisStoreConfig({ provider, redisUrl, keyPrefix, redisCluster }),
    mockDataPath
  );
  try {
    const items = await store.list(scenario);
    const mocks: ScenarioBundleMockEntry[] = items.map(({ hash, mockData }) => ({
      relativePath: `redis/${hash}.json`,
      data: mockData,
    }));

    const redisDoc = await store.getDateConfig(scenario);
    const dateManipulation =
      redisDoc?.dateManipulation !== undefined && redisDoc?.dateManipulation !== null
        ? (redisDoc.dateManipulation as Record<string, unknown>)
        : null;

    const p = await store.getProxyConfig(scenario);
    const proxyConfig =
      p !== null
        ? {
            recordOnMiss: p.recordOnMiss,
            allowUpstream: p.allowUpstream,
            recordResponses: p.recordResponses === true,
          }
        : null;

    // Match dashboard GET: effective allowlist is file ∪ store (redis/sqlite wins on key clash).
    const fromStore = await store.getDomainPathRules(scenario);
    const fromFile = readDomainPathRulesFile(mockDataPath, scenario);
    const domainPathRules = domainPathRulesForBundle({ ...fromFile, ...fromStore });

    return {
      formatVersion: SCENARIO_BUNDLE_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      sourceScenario: scenario,
      dashboardProvider: provider,
      mocks,
      dateManipulation,
      proxyConfig,
      domainPathRules,
    };
  } finally {
    await store.close().catch(() => undefined);
  }
}

export function assertValidImportBundle(body: unknown): ScenarioExportBundle {
  if (!body || typeof body !== 'object') {
    throw new Error('Import body must be a JSON object');
  }
  const o = body as Record<string, unknown>;
  if (o.formatVersion !== SCENARIO_BUNDLE_FORMAT_VERSION) {
    throw new Error(`Unsupported or missing formatVersion (expected ${SCENARIO_BUNDLE_FORMAT_VERSION})`);
  }
  if (!Array.isArray(o.mocks)) {
    throw new Error('Bundle must contain a mocks array');
  }
  const mocks: ScenarioBundleMockEntry[] = [];
  for (const item of o.mocks) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    if (typeof e.relativePath !== 'string' || !e.relativePath.trim()) {
      throw new Error('Each mock entry must have a non-empty relativePath string');
    }
    if (!e.data || typeof e.data !== 'object') {
      throw new Error(`Mock "${e.relativePath}" must include a data object`);
    }
    const data = e.data as Record<string, unknown>;
    if (!data.request || !data.response) {
      throw new Error(`Mock "${e.relativePath}" data must include request and response`);
    }
    mocks.push({ relativePath: e.relativePath.trim().split('\\').join('/'), data: e.data as MockData });
  }

  let dateManipulation: Record<string, unknown> | null = null;
  if (Object.prototype.hasOwnProperty.call(o, 'dateManipulation')) {
    if (o.dateManipulation === null) {
      dateManipulation = null;
    } else if (typeof o.dateManipulation === 'object' && o.dateManipulation !== null) {
      dateManipulation = o.dateManipulation as Record<string, unknown>;
    } else {
      throw new Error('dateManipulation must be null or an object when provided');
    }
  }

  let proxyConfig: ScenarioExportBundle['proxyConfig'] = null;
  if (Object.prototype.hasOwnProperty.call(o, 'proxyConfig')) {
    if (o.proxyConfig === null) {
      proxyConfig = null;
    } else if (o.proxyConfig && typeof o.proxyConfig === 'object') {
      const p = o.proxyConfig as Record<string, unknown>;
      proxyConfig = {
        recordOnMiss: p.recordOnMiss !== false,
        allowUpstream: p.allowUpstream !== false,
        recordResponses: p.recordResponses === true,
      };
    } else {
      throw new Error('proxyConfig must be null or an object when provided');
    }
  }

  let domainPathRules: DomainPathRulesMap | null | undefined;
  if (Object.prototype.hasOwnProperty.call(o, 'domainPathRules')) {
    if (o.domainPathRules === null) {
      domainPathRules = null;
    } else if (typeof o.domainPathRules === 'object' && o.domainPathRules !== null && !Array.isArray(o.domainPathRules)) {
      domainPathRules = parseDomainPathRules(o.domainPathRules);
    } else {
      throw new Error('domainPathRules must be null or an object when provided');
    }
  }

  return {
    formatVersion: SCENARIO_BUNDLE_FORMAT_VERSION,
    exportedAt: typeof o.exportedAt === 'string' ? o.exportedAt : new Date().toISOString(),
    sourceScenario: typeof o.sourceScenario === 'string' ? o.sourceScenario : 'unknown',
    dashboardProvider:
      o.dashboardProvider === 'redis' || o.dashboardProvider === 'filesystem' || o.dashboardProvider === 'sqlite'
        ? (o.dashboardProvider as ScenarioExportBundle['dashboardProvider'])
        : 'filesystem',
    mocks,
    dateManipulation,
    proxyConfig,
    domainPathRules,
  };
}

function clearFilesystemScenarioMocks(scenarioPath: string): number {
  if (!fs.existsSync(scenarioPath)) return 0;
  let removed = 0;
  for (const filePath of getAllJsonFiles(scenarioPath)) {
    const rel = path.relative(scenarioPath, filePath).split(path.sep).join('/');
    const base = path.basename(filePath);
    if (PRESERVED_SCENARIO_JSON.has(base) || PRESERVED_SCENARIO_JSON.has(rel)) {
      continue;
    }
    let raw: string;
    try {
      raw = fs.readFileSync(filePath, 'utf-8');
    } catch {
      continue;
    }
    if (!isRecordedMockJson(raw)) {
      continue;
    }
    try {
      fs.unlinkSync(filePath);
      removed += 1;
    } catch {
      // best-effort
    }
  }
  return removed;
}

async function clearRedisScenarioMocks(
  store: RedisMockStore,
  scenario: string,
  mockDataPath: string
): Promise<number> {
  const removed = await store.clearAllMocksInScenario(scenario);

  const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
  const redisFolder = path.join(scenarioPath, 'redis');
  if (fs.existsSync(redisFolder)) {
    for (const filePath of getAllJsonFiles(redisFolder)) {
      const rel = path.relative(scenarioPath, filePath).split(path.sep).join('/');
      const base = path.basename(filePath);
      if (PRESERVED_SCENARIO_JSON.has(base) || PRESERVED_SCENARIO_JSON.has(rel)) {
        continue;
      }
      let raw: string;
      try {
        raw = fs.readFileSync(filePath, 'utf-8');
      } catch {
        continue;
      }
      if (!isRecordedMockJson(raw)) {
        continue;
      }
      try {
        fs.unlinkSync(filePath);
      } catch {
        // best-effort
      }
    }
  }
  return removed;
}

export interface ClearScenarioMocksOptions {
  mockDataPath: string;
  scenario: string;
  provider: 'filesystem' | 'sqlite' | 'redis';
  redisUrl?: string;
  keyPrefix?: string;
  redisCluster?: boolean;
}

/**
 * Deletes recorded mocks for a scenario. The scenario itself stays (empty folder /
 * Redis registry). Redis also drops the mock index and path-index sets so the next
 * list is not an MGET of leftover hashes. Date config, lock metadata, domain-path
 * rules, and proxy settings are left in place.
 */
export async function clearScenarioMocks(
  opts: ClearScenarioMocksOptions
): Promise<{ mocksRemoved: number }> {
  const { mockDataPath, scenario, provider, redisUrl, keyPrefix, redisCluster } = opts;

  if (isCentralizedDashboardProvider(provider)) {
    if (provider === 'redis' && !redisUrl) {
      throw new Error('Redis URL is required for redis provider');
    }
    const store = createDashboardMockStore(
      toDashboardRedisStoreConfig({ provider, redisUrl, keyPrefix, redisCluster }),
      mockDataPath
    );
    try {
      const mocksRemoved = await clearRedisScenarioMocks(store, scenario, mockDataPath);
      return { mocksRemoved };
    } finally {
      await store.close().catch(() => undefined);
    }
  }

  const scenarioFolder = getScenarioFolderPath(mockDataPath, scenario);
  return { mocksRemoved: clearFilesystemScenarioMocks(scenarioFolder) };
}

export interface DeleteEntireScenarioOptions extends ClearScenarioMocksOptions {}

/**
 * Ensures a scenario folder stays inside mockDataPath (no path traversal).
 */
function resolveScenarioFolderOrThrow(mockDataPath: string, scenario: string): string {
  const resolvedRoot = path.resolve(mockDataPath);
  const resolvedFolder = path.resolve(getScenarioFolderPath(mockDataPath, scenario));
  const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  if (resolvedFolder === resolvedRoot || !resolvedFolder.startsWith(rootWithSep)) {
    throw new Error(`Invalid scenario path for "${scenario}"`);
  }
  return resolvedFolder;
}

function removeFilesystemScenarioFolder(mockDataPath: string, scenario: string): boolean {
  const scenarioFolder = resolveScenarioFolderOrThrow(mockDataPath, scenario);
  if (!fs.existsSync(scenarioFolder)) {
    return false;
  }
  fs.rmSync(scenarioFolder, { recursive: true, force: true });
  return true;
}

/**
 * Deletes a scenario completely: mocks, folder / Redis registry, date config, lock,
 * domain-path rules, override groups/sets, and proxy settings. Client lanes that
 * pointed at the scenario are unassigned.
 */
export async function deleteEntireScenario(
  opts: DeleteEntireScenarioOptions
): Promise<{ mocksRemoved: number; lanesUnassigned: number; folderRemoved: boolean }> {
  const { mockDataPath, scenario, provider, redisUrl, keyPrefix, redisCluster } = opts;

  if (isCentralizedDashboardProvider(provider)) {
    if (provider === 'redis' && !redisUrl) {
      throw new Error('Redis URL is required for redis provider');
    }
    const store = createDashboardMockStore(
      toDashboardRedisStoreConfig({ provider, redisUrl, keyPrefix, redisCluster }),
      mockDataPath
    );
    try {
      const result = await store.deleteEntireScenario(scenario);
      const folderRemoved = removeFilesystemScenarioFolder(mockDataPath, scenario);
      return { ...result, folderRemoved };
    } finally {
      await store.close().catch(() => undefined);
    }
  }

  const mocksRemoved = clearFilesystemScenarioMocks(getScenarioFolderPath(mockDataPath, scenario));
  const folderRemoved = removeFilesystemScenarioFolder(mockDataPath, scenario);
  return { mocksRemoved, lanesUnassigned: 0, folderRemoved };
}

export interface RenameEntireScenarioOptions extends ClearScenarioMocksOptions {
  newName: string;
}

function rewriteScenarioFieldInFolder(scenarioFolder: string, fromScenario: string, toScenario: string): number {
  if (!fs.existsSync(scenarioFolder)) return 0;
  let rewritten = 0;
  for (const filePath of getAllJsonFiles(scenarioFolder)) {
    let raw: string;
    try {
      raw = fs.readFileSync(filePath, 'utf-8');
    } catch {
      continue;
    }
    if (!isRecordedMockJson(raw)) continue;
    try {
      const data = JSON.parse(raw) as { scenario?: unknown };
      if (data.scenario !== fromScenario) continue;
      data.scenario = toScenario;
      fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
      rewritten += 1;
    } catch {
      // skip unreadable mock
    }
  }
  return rewritten;
}

function renameFilesystemScenarioFolder(mockDataPath: string, fromScenario: string, toScenario: string): boolean {
  const fromFolder = resolveScenarioFolderOrThrow(mockDataPath, fromScenario);
  const toFolder = resolveScenarioFolderOrThrow(mockDataPath, toScenario);
  if (!fs.existsSync(fromFolder)) {
    return false;
  }
  if (fromFolder === toFolder) {
    return true;
  }
  const caseOnlyChange = fromFolder.toLowerCase() === toFolder.toLowerCase();
  if (!caseOnlyChange && fs.existsSync(toFolder)) {
    throw new Error(`Scenario "${toScenario}" already exists`);
  }
  if (caseOnlyChange) {
    const tempFolder = `${fromFolder}__rename_tmp`;
    if (fs.existsSync(tempFolder)) {
      throw new Error(`Scenario "${toScenario}" already exists`);
    }
    fs.renameSync(fromFolder, tempFolder);
    fs.renameSync(tempFolder, toFolder);
    return true;
  }
  fs.renameSync(fromFolder, toFolder);
  return true;
}

/**
 * Renames a scenario in place. Replay modes, lock, date/proxy settings, and override
 * groups move with it. Client lanes that pointed at the old name are remapped.
 */
export async function renameEntireScenario(
  opts: RenameEntireScenarioOptions
): Promise<{ mocksMoved: number; lanesRemapped: number; folderRenamed: boolean }> {
  const { mockDataPath, scenario, newName, provider, redisUrl, keyPrefix, redisCluster } = opts;

  if (isCentralizedDashboardProvider(provider)) {
    if (provider === 'redis' && !redisUrl) {
      throw new Error('Redis URL is required for redis provider');
    }
    const store = createDashboardMockStore(
      toDashboardRedisStoreConfig({ provider, redisUrl, keyPrefix, redisCluster }),
      mockDataPath
    );
    try {
      const result = await store.renameEntireScenario(scenario, newName);
      let folderRenamed = false;
      try {
        folderRenamed = renameFilesystemScenarioFolder(mockDataPath, scenario, newName);
        if (folderRenamed) {
          rewriteScenarioFieldInFolder(getScenarioFolderPath(mockDataPath, newName), scenario, newName);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!message.includes('already exists')) {
          throw error;
        }
      }
      return { ...result, folderRenamed };
    } finally {
      await store.close().catch(() => undefined);
    }
  }

  const folderRenamed = renameFilesystemScenarioFolder(mockDataPath, scenario, newName);
  const destFolder = getScenarioFolderPath(mockDataPath, newName);
  const mocksMoved = rewriteScenarioFieldInFolder(destFolder, scenario, newName);
  return { mocksMoved, lanesRemapped: 0, folderRenamed };
}

function writeDateConfigFilesystem(scenarioFolder: string, dateManipulation: Record<string, unknown> | null): void {
  const configPath = path.join(scenarioFolder, DATE_CONFIG_BASENAME);
  const noManipulation =
    !dateManipulation ||
    (Object.keys(dateManipulation).length === 0 &&
      (dateManipulation as { fixedDate?: unknown }).fixedDate == null &&
      (dateManipulation as { offset?: unknown }).offset === undefined);

  if (!fs.existsSync(scenarioFolder)) {
    fs.mkdirSync(scenarioFolder, { recursive: true });
  }

  if (noManipulation) {
    const clearedPayload = {
      dateManipulation: {} as Record<string, unknown>,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(configPath, JSON.stringify(clearedPayload, null, 2), 'utf-8');
    return;
  }

  const payloadFs = {
    dateManipulation,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(configPath, JSON.stringify(payloadFs, null, 2), 'utf-8');
}

export interface ApplyScenarioImportOptions {
  mockDataPath: string;
  targetScenario: string;
  bundle: ScenarioExportBundle;
  replaceExistingMocks: boolean;
  applyDateConfig: boolean;
  bundleHadDateKey: boolean;
  applyProxyConfig: boolean;
  bundleHadProxyKey: boolean;
  applyDomainPathRules: boolean;
  bundleHadDomainPathRulesKey: boolean;
  provider: 'filesystem' | 'sqlite' | 'redis';
  redisUrl?: string;
  keyPrefix?: string;
  redisCluster?: boolean;
  /**
   * When true, domain-path / proxy allowUpstream changes may only add or tighten
   * blocks (see demo-upstream-harden.ts). Loosening is stripped and listed in
   * `demoUpstreamRejected`.
   */
  demoMode?: boolean;
}

export interface ApplyScenarioImportResult {
  mocksWritten: number;
  dateConfigApplied: boolean;
  proxyConfigApplied: boolean;
  domainPathRulesApplied: boolean;
  /** Demo mode: messages for stripped upstream-loosening changes. */
  demoUpstreamRejected?: string[];
}

const IMPORT_META_KEYS = new Set([
  'targetScenario',
  'replaceExistingMocks',
  'applyDateConfig',
  'applyProxyConfig',
  'applyDomainPathRules',
  'bundle',
]);

export interface ScenarioImportRequestMeta {
  targetScenario?: string;
  replaceExistingMocks: boolean;
  applyDateConfig: boolean;
  applyProxyConfig: boolean;
  applyDomainPathRules: boolean;
}

/**
 * Accepts either a raw export JSON (`formatVersion` + `mocks` + …) or `{ bundle: <export>, …meta }`.
 */
export function parseScenarioImportRequest(body: unknown): {
  meta: ScenarioImportRequestMeta;
  bundle: ScenarioExportBundle;
  bundleHadDateKey: boolean;
  bundleHadProxyKey: boolean;
  bundleHadDomainPathRulesKey: boolean;
} {
  if (!body || typeof body !== 'object') {
    throw new Error('Request body must be a JSON object');
  }
  const raw = body as Record<string, unknown>;
  const wrapped = raw.bundle !== undefined && raw.bundle !== null && typeof raw.bundle === 'object';
  const bundleSource = (wrapped ? raw.bundle : raw) as Record<string, unknown>;
  const pure: Record<string, unknown> = { ...bundleSource };
  for (const k of IMPORT_META_KEYS) {
    delete pure[k];
  }

  const bundleHadDateKey = Object.prototype.hasOwnProperty.call(pure, 'dateManipulation');
  const bundleHadProxyKey = Object.prototype.hasOwnProperty.call(pure, 'proxyConfig');
  const bundleHadDomainPathRulesKey = Object.prototype.hasOwnProperty.call(pure, 'domainPathRules');
  const bundle = assertValidImportBundle(pure);

  const meta: ScenarioImportRequestMeta = {
    targetScenario: typeof raw.targetScenario === 'string' ? raw.targetScenario : undefined,
    replaceExistingMocks: raw.replaceExistingMocks === true,
    applyDateConfig: raw.applyDateConfig !== false,
    applyProxyConfig: raw.applyProxyConfig !== false,
    applyDomainPathRules: raw.applyDomainPathRules !== false,
  };

  return { meta, bundle, bundleHadDateKey, bundleHadProxyKey, bundleHadDomainPathRulesKey };
}

async function applyDomainPathRulesToTarget(opts: {
  mockDataPath: string;
  targetScenario: string;
  rules: DomainPathRulesMap | null;
  store?: RedisMockStore;
}): Promise<void> {
  const rules = opts.rules ?? {};
  if (opts.store) {
    await opts.store.replaceDomainPathRules(opts.targetScenario, rules);
  }
  writeDomainPathRulesFile(opts.mockDataPath, opts.targetScenario, rules);
}

async function loadExistingDomainPathRules(opts: {
  mockDataPath: string;
  targetScenario: string;
  store?: RedisMockStore;
}): Promise<DomainPathRulesMap> {
  if (opts.store) {
    return (await opts.store.getDomainPathRules(opts.targetScenario)) ?? {};
  }
  return readDomainPathRulesFile(opts.mockDataPath, opts.targetScenario);
}

export async function applyScenarioImport(opts: ApplyScenarioImportOptions): Promise<ApplyScenarioImportResult> {
  const {
    mockDataPath,
    targetScenario,
    bundle,
    replaceExistingMocks,
    applyDateConfig,
    bundleHadDateKey,
    applyProxyConfig,
    bundleHadProxyKey,
    applyDomainPathRules,
    bundleHadDomainPathRulesKey,
    provider,
    redisUrl,
    keyPrefix,
    redisCluster,
    demoMode = false,
  } = opts;

  let mocksWritten = 0;
  let dateConfigApplied = false;
  let proxyConfigApplied = false;
  let domainPathRulesApplied = false;
  const demoUpstreamRejected: string[] = [];

  if (isCentralizedDashboardProvider(provider)) {
    if (provider === 'redis' && !redisUrl) {
      throw new Error('Redis URL is required for redis provider');
    }
    const store = createDashboardMockStore(
      toDashboardRedisStoreConfig({ provider, redisUrl, keyPrefix, redisCluster }),
      mockDataPath
    );
    try {
      if (replaceExistingMocks) {
        await clearRedisScenarioMocks(store, targetScenario, mockDataPath);
      }
      for (const { relativePath, data } of bundle.mocks) {
        const copy = { ...data, scenario: targetScenario } as MockData;
        const hashFromName = parseRedisHashFromFilename(relativePath);
        const hash = hashFromName ?? RedisMockStore.hashForMock(copy);
        await store.setByHash(hash, copy, targetScenario);
        mocksWritten++;
      }

      if (applyDateConfig && bundleHadDateKey) {
        const dm = bundle.dateManipulation;
        if (dm === null) {
          await store.deleteDateConfig(targetScenario);
        } else if (dm && typeof dm === 'object') {
          await store.setDateConfig(targetScenario, {
            dateManipulation: dm,
            updatedAt: new Date().toISOString(),
          });
        }
        dateConfigApplied = true;
      }

      if (applyProxyConfig && bundleHadProxyKey) {
        const pc = bundle.proxyConfig;
        if (demoMode) {
          const existing = await store.getProxyConfig(targetScenario);
          const decision = resolveDemoProxyAllowUpstream({
            existingAllowUpstream: existing?.allowUpstream,
            proposed: pc === null ? null : pc ? { allowUpstream: pc.allowUpstream } : undefined,
          });
          demoUpstreamRejected.push(...decision.rejected);
          if (pc === null) {
            if (decision.apply) {
              await store.deleteProxyConfig(targetScenario);
              proxyConfigApplied = true;
            }
          } else if (pc && decision.apply) {
            await store.setProxyConfig(targetScenario, {
              recordOnMiss: pc.recordOnMiss,
              allowUpstream: decision.allowUpstream,
              // Demo mode: never turn recording on via import
              recordResponses: false,
              updatedAt: new Date().toISOString(),
            });
            proxyConfigApplied = true;
          }
        } else if (pc === null) {
          await store.deleteProxyConfig(targetScenario);
          proxyConfigApplied = true;
        } else if (pc) {
          await store.setProxyConfig(targetScenario, {
            recordOnMiss: pc.recordOnMiss,
            allowUpstream: pc.allowUpstream,
            recordResponses: pc.recordResponses === true,
            updatedAt: new Date().toISOString(),
          });
          proxyConfigApplied = true;
        }
      }

      if (applyDomainPathRules && bundleHadDomainPathRulesKey) {
        let rulesToApply: DomainPathRulesMap | null = bundle.domainPathRules ?? null;
        if (demoMode) {
          const existing = await loadExistingDomainPathRules({
            mockDataPath,
            targetScenario,
            store,
          });
          const merged = mergeDomainPathRulesForDemoMode(existing, rulesToApply);
          demoUpstreamRejected.push(...merged.rejected);
          rulesToApply = merged.rules;
        }
        await applyDomainPathRulesToTarget({
          mockDataPath,
          targetScenario,
          rules: rulesToApply,
          store,
        });
        domainPathRulesApplied = true;
      }
    } finally {
      await store.close().catch(() => undefined);
    }
    return {
      mocksWritten,
      dateConfigApplied,
      proxyConfigApplied,
      domainPathRulesApplied,
      ...(demoUpstreamRejected.length > 0 ? { demoUpstreamRejected } : {}),
    };
  }

  const scenarioFolder = getScenarioFolderPath(mockDataPath, targetScenario);
  if (!fs.existsSync(mockDataPath)) {
    fs.mkdirSync(mockDataPath, { recursive: true });
  }
  if (!fs.existsSync(scenarioFolder)) {
    fs.mkdirSync(scenarioFolder, { recursive: true });
  }

  const mockWrites = prepareFilesystemMockWrites(scenarioFolder, bundle.mocks);

  if (replaceExistingMocks) {
    clearFilesystemScenarioMocks(scenarioFolder);
  }

  for (const { filePath, data } of mockWrites) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const copy = { ...data, scenario: targetScenario } as MockData;
    fs.writeFileSync(filePath, JSON.stringify(copy, null, 2), 'utf-8');
    mocksWritten++;
  }

  if (applyDateConfig && bundleHadDateKey) {
    writeDateConfigFilesystem(scenarioFolder, bundle.dateManipulation);
    dateConfigApplied = true;
  }

  if (applyDomainPathRules && bundleHadDomainPathRulesKey) {
    let rulesToApply: DomainPathRulesMap | null = bundle.domainPathRules ?? null;
    if (demoMode) {
      const existing = await loadExistingDomainPathRules({ mockDataPath, targetScenario });
      const merged = mergeDomainPathRulesForDemoMode(existing, rulesToApply);
      demoUpstreamRejected.push(...merged.rejected);
      rulesToApply = merged.rules;
    }
    await applyDomainPathRulesToTarget({
      mockDataPath,
      targetScenario,
      rules: rulesToApply,
    });
    domainPathRulesApplied = true;
  }

  return {
    mocksWritten,
    dateConfigApplied,
    proxyConfigApplied,
    domainPathRulesApplied,
    ...(demoUpstreamRejected.length > 0 ? { demoUpstreamRejected } : {}),
  };
}
