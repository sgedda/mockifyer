import * as crypto from 'crypto';
import type {
  MockData,
  DomainPathRulesMap,
  OverrideSetDocument,
  OverrideSetSummary,
  MockOverrideGroup,
  MockOverrideGroupConfig,
} from '@sgedda/mockifyer-core';
import {
  assertNotReservedScenarioName,
  generateRequestKey,
  getCurrentScenario,
  getScratchScenarioTtlSec,
  isScratchScenario,
  buildMockPathCardinalitySegment,
  evaluateRedisMockWriteLimits,
  formatRedisMockWriteSkipMessage,
  getMaxMocksPerPathFromEnv,
  getMaxRequestsPerScenarioFromEnv,
  redisPathIndexKey,
  chunkArray,
  DEFAULT_OVERRIDE_SET_ID,
  createEmptyOverrideSetDocument,
  normalizeOverrideSetId,
  parseOverrideSetDocument,
  summarizeOverrideSetDocument,
  mockHasResponseFieldOverrides,
  mockHasResponseDateOverrides,
  normalizeDomainPathRule,
  parseDomainPathRules,
  OVERRIDE_GROUP_ID_PATTERN,
  normalizeMockOverrideGroup,
  validateMockOverrideGroup,
  emptyOverrideGroupConfig,
} from '@sgedda/mockifyer-core';
import type { MockKvBackend } from './mock-kv-backend';
import { RedisMockKvBackend } from './redis-mock-kv-backend';
import { SqliteMockKvBackend } from './sqlite-mock-kv-backend';
import { compileMockSearch } from './mock-search';
import { rewriteClonedMockJson } from './scenario-clone-replay-mode';
import {
  parseCatalogSidecarEntry,
  parseMockJsonForCatalog,
  serializeCatalogSidecarEntry,
} from './mock-json-catalog';

export interface RedisMockStoreConfig {
  /** When set, used directly (Redis or SQLite KV backend). */
  kv?: MockKvBackend;
  redisUrl?: string;
  /** SQLite database file path (dashboard `--provider sqlite`). */
  sqlitePath?: string;
  keyPrefix?: string;
  mockDataPath: string;
  /** ioredis options passthrough */
  redisOptions?: Record<string, unknown>;
  /**
   * When true: if the proxy request carries a non-empty **`clientId`** and no body **`scenario`** override,
   * require **`client_scenario:{clientId}`** in Redis. If missing, do not serve or record mocks (upstream passthrough only).
   *
   * Defaults to **`true`** when unset (no global scenario fallback for proxied lanes).
   * Set **`false`** or env **`MOCKIFYER_STRICT_LANE_SCENARIO=false`** to allow global/filesystem fallback.
   */
  strictLaneScenarioResolution?: boolean;
}

export interface RedisMockListItem {
  hash: string;
  mockData: MockData;
  redisKey: string;
  /** Original Redis string size (before catalog parse strips `response.data`). */
  rawByteLength?: number;
}

export interface RedisMockSearchItem extends RedisMockListItem {
  size: number;
}

/** How the dashboard proxy resolved the effective scenario name for Redis keys / date config / proxy settings. */
const TRUE_FLAGS = new Set(['1', 'true', 'yes', 'on']);
const FALSE_FLAGS = new Set(['0', 'false', 'no', 'off']);

/** `true`/`false` for recognised on/off strings, `undefined` when unset or unrecognised. */
function parseEnvFlag(raw: string | null | undefined): boolean | undefined {
  const value = String(raw ?? '').trim().toLowerCase();
  if (TRUE_FLAGS.has(value)) return true;
  if (FALSE_FLAGS.has(value)) return false;
  return undefined;
}

export type ScenarioResolutionSource =
  | 'body_override'
  | 'lane_redis'
  | 'global_redis'
  /** Strict lane mode, client id without a lane, and the opt-in lane global fallback is on. */
  | 'global_fallback'
  | 'filesystem_fallback';

/** Observation record for `/api/client-lanes` (“last seen resolved”; not continuous heartbeats). */
export interface LaneEffectiveObservation {
  lastEffectiveScenario: string;
  lastSeenAt: string;
  resolutionSource: ScenarioResolutionSource;
  clientBodyScenarioOverride: boolean;
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/** SADD in chunks so a large member list never hits `sadd(...members)` stack overflow. */
async function saddChunked(kv: MockKvBackend, key: string, members: string[]): Promise<void> {
  if (members.length === 0) return;
  for (const chunk of chunkArray(members)) {
    await kv.sadd(key, ...chunk);
  }
}

/** Drop index members whose mock values are gone (expired TTL, partial clear). */
async function pruneMissingIndexHashes(
  kv: MockKvBackend,
  indexKey: string,
  hashes: string[]
): Promise<void> {
  try {
    for (const chunk of chunkArray(hashes)) {
      await kv.srem(indexKey, ...chunk);
    }
  } catch {
    // best-effort; next list() will retry
  }
}

/** JSON keys written at the mock root by field/date override PATCH. */
export const RESPONSE_OVERRIDE_JSON_NEEDLES = ['"responseFieldOverrides"', '"responseDateOverrides"'] as const;

/** Cheap string probe so Overrides can skip JSON.parse of huge GraphQL bodies. */
export function rawJsonMightContainResponseOverrides(raw: string): boolean {
  return (
    raw.includes(RESPONSE_OVERRIDE_JSON_NEEDLES[0]) || raw.includes(RESPONSE_OVERRIDE_JSON_NEEDLES[1])
  );
}

export function mockHasListedResponseOverrides(mockData: MockData): boolean {
  return mockHasResponseFieldOverrides(mockData) || mockHasResponseDateOverrides(mockData);
}

/** Keep replay/overrides intact; only rewrite the stored scenario label. */
function applyScenarioRenameToMockJson(raw: string, fromScenario: string, toScenario: string): string {
  try {
    const parsed = JSON.parse(raw) as { scenario?: unknown };
    if (parsed && typeof parsed === 'object' && parsed.scenario === fromScenario) {
      parsed.scenario = toScenario;
      return JSON.stringify(parsed);
    }
  } catch {
    // leave raw
  }
  return raw;
}

/** Probe head+tail instead of pulling multi-MB values for mocks with no overlays. */
const OVERRIDE_PROBE_TAIL_BYTES = 16_384;
const OVERRIDE_PROBE_HEAD_BYTES = 4_096;
/** Small MGET/GETRANGE batches so a large scenario cannot pin the event loop. */
const OVERRIDE_SCAN_CHUNK_SIZE = 32;
/** Body-search fallback: larger than override probes so Redis search is fewer round-trips. */
const SEARCH_BODY_MGET_CHUNK = 128;
/** Yield between catalog JSON.parse batches so GET /mocks/:id is not blocked. */
const CATALOG_PARSE_YIELD_EVERY = 64;
/** Reuse stripped catalog rows across list/stats while the dashboard is idle. */
const CATALOG_CACHE_TTL_MS = 8_000;

export class RedisMockStore {
  private readonly kv: MockKvBackend;
  private readonly mockDataPath: string;
  private readonly keyPrefix: string;
  private readonly activeScenarioKey: string;
  private readonly useCentralizedScenario: boolean;
  private readonly laneNoteHashKey: string;
  private readonly laneLastSeenZSetKey: string;
  private readonly laneDeviceLastSeenZSetPrefix: string;
  private readonly scenarioRegistrySetKey: string;
  /** Stable index of configured lane ids (avoids relying on SCAN alone). */
  private readonly clientLaneIdsSetKey: string;
  private readonly proxyConfigPrefix: string;
  private readonly strictLaneScenarioResolution: boolean;
  private readonly laneGlobalFallbackKey: string;
  private readonly laneGlobalFallbackDefault: boolean;
  private static readonly EFFECTIVE_TTL_SEC = 60 * 60 * 24 * 14;
  private readonly catalogCache = new Map<string, { expiresAt: number; items: RedisMockListItem[] }>();

  constructor(config: RedisMockStoreConfig) {
    if (config.kv) {
      this.kv = config.kv;
    } else if (config.sqlitePath) {
      this.kv = new SqliteMockKvBackend(config.sqlitePath);
    } else {
      const redisUrl = config.redisUrl || process.env.MOCKIFYER_REDIS_URL || '';
      if (!redisUrl) {
        throw new Error('Redis mock store requires redisUrl or MOCKIFYER_REDIS_URL');
      }
      this.kv = new RedisMockKvBackend(redisUrl, config.redisOptions);
    }

    this.mockDataPath = config.mockDataPath;
    this.keyPrefix = config.keyPrefix || 'mockifyer:v1';
    this.activeScenarioKey = `${this.keyPrefix}:active_scenario`;
    this.laneNoteHashKey = `${this.keyPrefix}:client_lane_notes`;
    this.laneLastSeenZSetKey = `${this.keyPrefix}:client_lane_last_seen`;
    this.laneDeviceLastSeenZSetPrefix = `${this.keyPrefix}:client_lane_devices:`;
    this.scenarioRegistrySetKey = `${this.keyPrefix}:scenarios`;
    this.clientLaneIdsSetKey = `${this.keyPrefix}:client_lane_ids`;
    this.proxyConfigPrefix = `${this.keyPrefix}:proxy_config:`;
    this.laneGlobalFallbackKey = `${this.keyPrefix}:lane_global_fallback`;
    this.laneGlobalFallbackDefault = parseEnvFlag(process.env.MOCKIFYER_LANE_GLOBAL_FALLBACK) ?? false;
    this.useCentralizedScenario = true;

    this.strictLaneScenarioResolution =
      config.strictLaneScenarioResolution ?? parseEnvFlag(process.env.MOCKIFYER_STRICT_LANE_SCENARIO) ?? true;


  }

  /**
   * Same scenario segment used for Redis mock keys ({@link dataKey}). Use when loading scenario-scoped files
   * on disk (e.g. date-config.json) so they align with Redis active scenario and client lanes.
   */
  async getResolvedScenario(scenarioFromClient?: string, clientId?: string): Promise<string> {
    return this.scenarioKey(scenarioFromClient, clientId);
  }

  /**
   * Dashboard `/api/proxy` resolution:
   * 1. Body **`scenario`** when the client explicitly opted in (`clientBodyScenarioOverride`),
   *    or when there is no mapped lane for this clientId (back-compat for clients without lanes)
   * 2. Else **`client_scenario:{clientId}`** when a lane exists (lane wins over an *implicit*
   *    body scenario such as a web client defaulting to `"default"`)
   * 3. (**strict:** stop if lane missing) → **`active_scenario`** → filesystem **`getCurrentScenario`**.
   */
  async resolveProxyScenario(
    scenarioOverride?: string,
    clientId?: string,
    options?: { strictLaneScenario?: boolean; clientBodyScenarioOverride?: boolean }
  ): Promise<{
    scenario: string | null;
    resolutionSource: ScenarioResolutionSource;
    hadBodyScenarioOverride: boolean;
  }> {
    const strictLane =
      typeof options?.strictLaneScenario === 'boolean'
        ? options.strictLaneScenario
        : this.strictLaneScenarioResolution;
    const bodyScenario =
      typeof scenarioOverride === 'string' && scenarioOverride.trim() !== ''
        ? scenarioOverride.trim()
        : undefined;
    const laneId = typeof clientId === 'string' ? clientId.trim() : '';
    const explicitBodyOverride = options?.clientBodyScenarioOverride === true && Boolean(bodyScenario);

    // 1) Explicit body override always wins (SDK sets clientBodyScenarioOverride when pinning).
    if (explicitBodyOverride) {
      return {
        scenario: bodyScenario!,
        resolutionSource: 'body_override',
        hadBodyScenarioOverride: true,
      };
    }

    if (this.useCentralizedScenario && laneId) {
      const perClientKey = `${this.keyPrefix}:client_scenario:${laneId}`;
      const perClientScenario = await this.kv.get(perClientKey);
      if (typeof perClientScenario === 'string' && perClientScenario.trim()) {
        // 2) Mapped lane beats an implicit body scenario (e.g. web defaulting to "default").
        return {
          scenario: perClientScenario.trim(),
          resolutionSource: 'lane_redis',
          hadBodyScenarioOverride: false,
        };
      }
      if (strictLane) {
        if (!(await this.getLaneGlobalFallback())) {
          return { scenario: null, resolutionSource: 'lane_redis', hadBodyScenarioOverride: false };
        }
        const globalScenario = await this.kv.get(this.activeScenarioKey);
        return {
          scenario:
            typeof globalScenario === 'string' && globalScenario.trim()
              ? globalScenario.trim()
              : getCurrentScenario(this.mockDataPath),
          resolutionSource: 'global_fallback',
          hadBodyScenarioOverride: false,
        };
      }
    }

    // 3) Body scenario for clients without a mapped lane (back-compat).
    if (bodyScenario) {
      return {
        scenario: bodyScenario,
        resolutionSource: 'body_override',
        hadBodyScenarioOverride: true,
      };
    }

    if (this.useCentralizedScenario) {
      const centralizedScenario = await this.kv.get(this.activeScenarioKey);
      if (typeof centralizedScenario === 'string' && centralizedScenario.trim()) {
        return {
          scenario: centralizedScenario.trim(),
          resolutionSource: 'global_redis',
          hadBodyScenarioOverride: false,
        };
      }
    }

    const fsScenario = getCurrentScenario(this.mockDataPath);
    return {
      scenario: fsScenario,
      resolutionSource: 'filesystem_fallback',
      hadBodyScenarioOverride: false,
    };
  }

  private async scenarioKey(scenarioOverride?: string, clientId?: string): Promise<string> {
    if (scenarioOverride) return scenarioOverride;
    if (this.useCentralizedScenario) {
      if (clientId && clientId.trim()) {
        const perClientKey = `${this.keyPrefix}:client_scenario:${clientId.trim()}`;
        const perClientScenario = await this.kv.get(perClientKey);
        if (typeof perClientScenario === 'string' && perClientScenario.trim()) {
          return perClientScenario.trim();
        }
      }
      const centralizedScenario = await this.kv.get(this.activeScenarioKey);
      if (typeof centralizedScenario === 'string' && centralizedScenario.trim()) {
        return centralizedScenario.trim();
      }
    }
    return getCurrentScenario(this.mockDataPath);
  }

  private async indexKey(scenarioOverride?: string, clientId?: string): Promise<string> {
    return `${this.keyPrefix}:index:${await this.scenarioKey(scenarioOverride, clientId)}`;
  }

  private async dataKey(hash: string, scenarioOverride?: string, clientId?: string): Promise<string> {
    return `${this.keyPrefix}:mock:${await this.scenarioKey(scenarioOverride, clientId)}:${hash}`;
  }

  async getActiveScenario(): Promise<string> {
    return this.scenarioKey();
  }

  /**
   * Opt-in for strict lane mode (#484): a client that sends a client id but has no lane follows the
   * global scenario instead of going to the live API. Stored setting wins over
   * `MOCKIFYER_LANE_GLOBAL_FALLBACK`; off by default.
   */
  async getLaneGlobalFallback(): Promise<boolean> {
    const stored = parseEnvFlag(await this.kv.get(this.laneGlobalFallbackKey));
    return stored ?? this.laneGlobalFallbackDefault;
  }

  async setLaneGlobalFallback(enabled: boolean): Promise<void> {
    await this.kv.set(this.laneGlobalFallbackKey, enabled ? 'true' : 'false');
  }

  async setActiveScenario(scenario: string): Promise<void> {
    assertNotReservedScenarioName(scenario, { allowScratch: true });
    await this.kv.set(this.activeScenarioKey, scenario);
    // Best-effort registry so scenarios appear even with no mocks yet.
    await this.ensureScenarioRegistered(scenario);
  }

  /** Keep an empty scenario in the picker after mocks are deleted. */
  async ensureScenarioRegistered(scenario: string): Promise<void> {
    const name = scenario.trim();
    if (!name) return;
    await this.kv.sadd(this.scenarioRegistrySetKey, name).catch(() => undefined);
  }

  async ping(): Promise<void> {
    await this.kv.ping();
  }

  private invalidateCatalogCache(scenarioName?: string): void {
    if (!scenarioName) {
      this.catalogCache.clear();
      return;
    }
    this.catalogCache.delete(scenarioName.trim());
  }

  private listCatalogSidecarKey(scenarioName: string): string {
    return `${this.keyPrefix}:list_catalog:${scenarioName}`;
  }

  private mockDataKeyInScenario(hash: string, scenarioName: string): string {
    return `${this.keyPrefix}:mock:${scenarioName}:${hash}`;
  }

  /**
   * Load every mock in a scenario index.
   * Fetches values via {@link MockKvBackend.mget} with an array (never `mget(...keys)`),
   * so large Redis indexes do not throw `RangeError: Maximum call stack size exceeded`.
   * Missing values (expired/deleted bodies) are dropped from the index in the background
   * so a "cleared" scenario does not keep MGET-ing ghost hashes on every list.
   */
  async list(scenario?: string, clientId?: string): Promise<RedisMockListItem[]> {
    return this.listInternal(scenario, clientId, { stripResponseBodies: false, useCache: false });
  }

  /**
   * Dashboard mocks/stats listing: prefer the Redis catalog HASH (no MGET of bodies).
   * Falls back to stripped parse + sidecar backfill when the HASH is missing or incomplete.
   */
  async listCatalog(scenario?: string, clientId?: string): Promise<RedisMockListItem[]> {
    const scenarioName = scenario?.trim() || (await this.scenarioKey(undefined, clientId));
    const cached = this.catalogCache.get(scenarioName);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.items;
    }

    const indexKey = `${this.keyPrefix}:index:${scenarioName}`;
    const hashes: string[] = await this.kv.smembers(indexKey);
    if (hashes.length === 0) {
      await this.dropCatalogSidecar(scenarioName);
      this.catalogCache.set(scenarioName, { expiresAt: Date.now() + CATALOG_CACHE_TTL_MS, items: [] });
      return [];
    }

    if (isScratchScenario(scenarioName)) {
      return this.listInternal(scenario, clientId, { stripResponseBodies: true, useCache: true });
    }

    const sidecar = await this.loadCatalogSidecar(scenarioName);
    const hashSet = new Set(hashes);
    const extraFields = Object.keys(sidecar).filter((hash) => !hashSet.has(hash));
    if (extraFields.length > 0) {
      await this.removeCatalogSidecarFields(scenarioName, extraFields);
    }

    const missingHashes = hashes.filter((hash) => !sidecar.has(hash));
    const fetched = missingHashes.length > 0
      ? await this.mgetStrippedCatalogItems(missingHashes, scenarioName, indexKey)
      : [];
    if (fetched.length > 0) {
      await this.writeCatalogSidecarItems(scenarioName, fetched);
    }

    const byHash = new Map<string, RedisMockListItem>();
    for (const [hash, item] of sidecar) {
      if (hashSet.has(hash)) byHash.set(hash, item);
    }
    for (const item of fetched) {
      byHash.set(item.hash, item);
    }

    const items = hashes
      .map((hash) => byHash.get(hash))
      .filter((item): item is RedisMockListItem => item != null);
    this.catalogCache.set(scenarioName, {
      expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
      items,
    });
    return items;
  }

  private async loadCatalogSidecar(scenarioName: string): Promise<Map<string, RedisMockListItem>> {
    const out = new Map<string, RedisMockListItem>();
    try {
      const rawFields = await this.kv.hgetall(this.listCatalogSidecarKey(scenarioName));
      for (const [hash, raw] of Object.entries(rawFields)) {
        const parsed = parseCatalogSidecarEntry(raw);
        if (!parsed) continue;
        out.set(hash, {
          hash,
          mockData: parsed.mockData,
          redisKey: this.mockDataKeyInScenario(hash, scenarioName),
          rawByteLength: parsed.rawByteLength,
        });
      }
    } catch (error) {
      console.warn('[RedisMockStore] catalog sidecar read failed:', error);
    }
    return out;
  }

  private async writeCatalogSidecarItems(
    scenarioName: string,
    items: RedisMockListItem[]
  ): Promise<void> {
    if (items.length === 0) return;
    const fields: Record<string, string> = {};
    for (const item of items) {
      fields[item.hash] = serializeCatalogSidecarEntry({
        mockData: item.mockData,
        rawByteLength: item.rawByteLength ?? 0,
      });
    }
    try {
      await this.kv.hsetMany(this.listCatalogSidecarKey(scenarioName), fields);
    } catch (error) {
      console.warn('[RedisMockStore] catalog sidecar write failed:', error);
    }
  }

  private async upsertCatalogSidecarItem(
    scenarioName: string,
    hash: string,
    mockData: MockData,
    rawByteLength: number
  ): Promise<void> {
    try {
      await this.kv.hset(
        this.listCatalogSidecarKey(scenarioName),
        hash,
        serializeCatalogSidecarEntry({ mockData, rawByteLength })
      );
    } catch (error) {
      console.warn('[RedisMockStore] catalog sidecar upsert failed:', error);
    }
  }

  private async removeCatalogSidecarFields(scenarioName: string, hashes: string[]): Promise<void> {
    if (hashes.length === 0) return;
    try {
      for (const chunk of chunkArray(hashes)) {
        await this.kv.hdel(this.listCatalogSidecarKey(scenarioName), ...chunk);
      }
    } catch (error) {
      console.warn('[RedisMockStore] catalog sidecar prune failed:', error);
    }
  }

  private async dropCatalogSidecar(scenarioName: string): Promise<void> {
    try {
      await this.kv.del(this.listCatalogSidecarKey(scenarioName));
    } catch {
      // best-effort
    }
  }

  private async mgetStrippedCatalogItems(
    hashes: string[],
    scenarioName: string,
    indexKey: string
  ): Promise<RedisMockListItem[]> {
    const keys = hashes.map((hash) => this.mockDataKeyInScenario(hash, scenarioName));
    const values: Array<string | null> = await this.kv.mget(keys);
    const out: RedisMockListItem[] = [];
    const missingHashes: string[] = [];
    let parsed = 0;
    for (let i = 0; i < hashes.length; i++) {
      const raw = values[i];
      if (!raw) {
        missingHashes.push(hashes[i]);
        continue;
      }
      try {
        const parsedMock = parseMockJsonForCatalog(raw);
        out.push({
          hash: hashes[i],
          mockData: parsedMock.mockData,
          redisKey: keys[i],
          rawByteLength: parsedMock.rawByteLength,
        });
      } catch {
        continue;
      }
      parsed += 1;
      if (parsed % CATALOG_PARSE_YIELD_EVERY === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }
    if (missingHashes.length > 0) {
      void pruneMissingIndexHashes(this.kv, indexKey, missingHashes);
      void this.removeCatalogSidecarFields(scenarioName, missingHashes);
    }
    return out;
  }

  private async listInternal(
    scenario: string | undefined,
    clientId: string | undefined,
    options: { stripResponseBodies: boolean; useCache: boolean }
  ): Promise<RedisMockListItem[]> {
    const scenarioName = scenario?.trim() || (await this.scenarioKey(undefined, clientId));
    if (options.useCache) {
      const cached = this.catalogCache.get(scenarioName);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.items;
      }
    }

    const indexKey = await this.indexKey(scenario, clientId);
    const hashes: string[] = await this.kv.smembers(indexKey);
    if (hashes.length === 0) {
      if (options.useCache) {
        this.catalogCache.set(scenarioName, { expiresAt: Date.now() + CATALOG_CACHE_TTL_MS, items: [] });
      }
      return [];
    }

    const keys = await Promise.all(hashes.map((hash) => this.dataKey(hash, scenario, clientId)));
    const values: Array<string | null> = await this.kv.mget(keys);

    const out: RedisMockListItem[] = [];
    const missingHashes: string[] = [];
    let parsed = 0;
    for (let i = 0; i < hashes.length; i++) {
      const raw = values[i];
      if (!raw) {
        missingHashes.push(hashes[i]);
        continue;
      }
      try {
        if (options.stripResponseBodies) {
          const parsedMock = parseMockJsonForCatalog(raw);
          out.push({
            hash: hashes[i],
            mockData: parsedMock.mockData,
            redisKey: keys[i],
            rawByteLength: parsedMock.rawByteLength,
          });
        } else {
          const mockData = JSON.parse(raw) as MockData;
          out.push({
            hash: hashes[i],
            mockData,
            redisKey: keys[i],
            rawByteLength: Buffer.byteLength(raw),
          });
        }
      } catch {
        continue;
      }
      parsed += 1;
      if (options.stripResponseBodies && parsed % CATALOG_PARSE_YIELD_EVERY === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }
    if (missingHashes.length > 0) {
      void pruneMissingIndexHashes(this.kv, indexKey, missingHashes);
    }
    if (options.useCache) {
      this.catalogCache.set(scenarioName, {
        expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
        items: out,
      });
    }
    return out;
  }

  /**
   * Search catalog metadata first (Redis HASH). When the sidecar covers the scenario and
   * the query matches URLs / GraphQL `request.data` / ids, skip body MGET entirely.
   * Fall back to chunked body scan only for terms that live in `response.data`, or when
   * the sidecar is incomplete. Parses body matches with the catalog stripper so list rows
   * do not allocate multi-MB GraphQL payloads.
   */
  async search(
    scenario: string | undefined,
    tokens: string[],
    limit: number
  ): Promise<{ items: RedisMockSearchItem[]; truncated: boolean }> {
    if (tokens.length === 0 || limit <= 0) {
      return { items: [], truncated: false };
    }

    const matches = compileMockSearch(tokens);
    const scenarioName = await this.scenarioKey(scenario);
    const indexKey = `${this.keyPrefix}:index:${scenarioName}`;
    const hashes: string[] = await this.kv.smembers(indexKey);
    if (hashes.length === 0) return { items: [], truncated: false };

    const sidecar = isScratchScenario(scenarioName)
      ? new Map<string, RedisMockListItem>()
      : await this.loadCatalogSidecar(scenarioName);

    const items: RedisMockSearchItem[] = [];
    const pending: string[] = [];
    const missingHashes: string[] = [];
    let truncated = false;
    let sidecarComplete = !isScratchScenario(scenarioName);

    const pushHit = (item: RedisMockSearchItem): boolean => {
      items.push(item);
      if (items.length < limit) return false;
      truncated = true;
      return true;
    };

    for (const hash of hashes) {
      const sidecarItem = sidecar.get(hash);
      if (!sidecarItem) {
        sidecarComplete = false;
        pending.push(hash);
        continue;
      }
      const filename = `redis/${hash}.json`;
      if (
        matches(
          filename,
          serializeCatalogSidecarEntry({
            mockData: sidecarItem.mockData,
            rawByteLength: sidecarItem.rawByteLength ?? 0,
          })
        )
      ) {
        if (
          pushHit({
            hash: sidecarItem.hash,
            mockData: sidecarItem.mockData,
            redisKey: sidecarItem.redisKey,
            size: sidecarItem.rawByteLength ?? 0,
            rawByteLength: sidecarItem.rawByteLength,
          })
        ) {
          break;
        }
        continue;
      }
      pending.push(hash);
    }

    if (truncated || (sidecarComplete && items.length > 0)) {
      return { items, truncated };
    }

    const bodyHashes = truncated ? [] : pending;
    for (const chunk of chunkArray(bodyHashes, SEARCH_BODY_MGET_CHUNK)) {
      const keys = chunk.map((hash) => this.mockDataKeyInScenario(hash, scenarioName));
      const values: Array<string | null> = await this.kv.mget(keys);
      for (let i = 0; i < chunk.length; i++) {
        const raw = values[i];
        if (!raw) {
          missingHashes.push(chunk[i]);
          continue;
        }
        const filename = `redis/${chunk[i]}.json`;
        if (!matches(filename, raw)) continue;
        try {
          const parsedMock = parseMockJsonForCatalog(raw);
          if (
            pushHit({
              hash: chunk[i],
              mockData: parsedMock.mockData,
              redisKey: keys[i],
              size: parsedMock.rawByteLength,
              rawByteLength: parsedMock.rawByteLength,
            })
          ) {
            break;
          }
        } catch {
          continue;
        }
      }
      if (truncated) break;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    if (missingHashes.length > 0) {
      void pruneMissingIndexHashes(this.kv, indexKey, missingHashes);
    }
    return { items, truncated };
  }

  private overrideIndexKey(scenarioName: string): string {
    return `${this.keyPrefix}:override_index:${scenarioName}`;
  }

  private overrideIndexReadyKey(scenarioName: string): string {
    return `${this.keyPrefix}:override_index_ready:${scenarioName}`;
  }

  private async syncOverrideIndexMembership(
    scenarioName: string,
    hash: string,
    mockData: MockData
  ): Promise<void> {
    const indexKey = this.overrideIndexKey(scenarioName);
    try {
      if (mockHasListedResponseOverrides(mockData)) {
        await this.kv.sadd(indexKey, hash);
      } else {
        await this.kv.srem(indexKey, hash);
      }
    } catch (error) {
      console.warn('[RedisMockStore] override index update failed:', error);
    }
  }

  private async loadHashesAsListItems(
    hashes: string[],
    scenarioName: string
  ): Promise<RedisMockListItem[]> {
    if (hashes.length === 0) return [];
    const out: RedisMockListItem[] = [];
    for (const chunk of chunkArray(hashes, OVERRIDE_SCAN_CHUNK_SIZE)) {
      const keys = chunk.map((h) => `${this.keyPrefix}:mock:${scenarioName}:${h}`);
      const values: Array<string | null> = await this.kv.mget(keys);
      for (let i = 0; i < chunk.length; i++) {
        const raw = values[i];
        if (!raw) continue;
        try {
          const mockData = JSON.parse(raw) as MockData;
          if (!mockHasListedResponseOverrides(mockData)) continue;
          out.push({ hash: chunk[i], mockData, redisKey: keys[i] });
        } catch {
          continue;
        }
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    return out;
  }

  /**
   * Read head/tail of a Redis string without transferring the full GraphQL body.
   * Falls back to GET when {@link MockKvBackend.getrange} is unavailable.
   */
  private async probeMockRawForOverrides(key: string): Promise<string | null> {
    const getrange = this.kv.getrange?.bind(this.kv);
    if (!getrange) {
      const raw = await this.kv.get(key);
      if (!raw || !rawJsonMightContainResponseOverrides(raw)) return null;
      return raw;
    }
    const tail = await getrange(key, -OVERRIDE_PROBE_TAIL_BYTES, -1);
    if (tail && rawJsonMightContainResponseOverrides(tail)) {
      return this.kv.get(key);
    }
    if (!tail || tail.length < OVERRIDE_PROBE_TAIL_BYTES) {
      return null;
    }
    const head = await getrange(key, 0, OVERRIDE_PROBE_HEAD_BYTES - 1);
    if (head && rawJsonMightContainResponseOverrides(head)) {
      return this.kv.get(key);
    }
    return null;
  }

  private async backfillOverrideIndex(scenarioName: string): Promise<RedisMockListItem[]> {
    const indexKey = await this.indexKey(scenarioName);
    const hashes: string[] = await this.kv.smembers(indexKey);
    const matches: RedisMockListItem[] = [];
    const matchHashes: string[] = [];
    for (const chunk of chunkArray(hashes, OVERRIDE_SCAN_CHUNK_SIZE)) {
      const keys = chunk.map((h) => `${this.keyPrefix}:mock:${scenarioName}:${h}`);
      const values = await Promise.all(keys.map((key) => this.probeMockRawForOverrides(key)));
      for (let i = 0; i < chunk.length; i++) {
        const raw = values[i];
        if (!raw) continue;
        try {
          const mockData = JSON.parse(raw) as MockData;
          if (!mockHasListedResponseOverrides(mockData)) continue;
          matches.push({ hash: chunk[i], mockData, redisKey: keys[i] });
          matchHashes.push(chunk[i]);
        } catch {
          continue;
        }
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    if (matchHashes.length > 0) {
      await saddChunked(this.kv, this.overrideIndexKey(scenarioName), matchHashes);
    }
    await this.kv.set(this.overrideIndexReadyKey(scenarioName), '1');
    return matches;
  }

  /**
   * Mocks that have field or date overlays. Uses a Redis SET index when available;
   * otherwise probes head/tail of each value so Overrides does not JSON.parse every recording.
   */
  async listWithOverrides(scenario?: string, clientId?: string): Promise<RedisMockListItem[]> {
    const scenarioName = scenario?.trim() || (await this.scenarioKey(undefined, clientId));
    const ready = await this.kv.get(this.overrideIndexReadyKey(scenarioName));
    if (ready) {
      const hashes: string[] = await this.kv.smembers(this.overrideIndexKey(scenarioName));
      return this.loadHashesAsListItems(hashes, scenarioName);
    }
    return this.backfillOverrideIndex(scenarioName);
  }

  /**
   * Delete every mock in a scenario, including index members whose values are already gone.
   * Drops the scenario index set and per-path cardinality sets so a later list() is not
   * an MGET of ghost hashes. Date/proxy/lock keys are left in place.
   */
  async clearAllMocksInScenario(scenario: string): Promise<number> {
    const scenarioName = scenario.trim();
    if (!scenarioName) return 0;

    const indexKey = `${this.keyPrefix}:index:${scenarioName}`;
    const hashes: string[] = await this.kv.smembers(indexKey);
    const mockKeys = hashes.map((h) => `${this.keyPrefix}:mock:${scenarioName}:${h}`);
    const pathIndexKeys = await this.kv.scanKeys(`${this.keyPrefix}:path_index:${scenarioName}:*`);
    const toDelete = [
      ...mockKeys,
      indexKey,
      ...pathIndexKeys,
      this.overrideIndexKey(scenarioName),
      this.overrideIndexReadyKey(scenarioName),
      this.listCatalogSidecarKey(scenarioName),
    ];
    for (const chunk of chunkArray(toDelete)) {
      await this.kv.del(...chunk);
    }
    await this.ensureScenarioRegistered(scenarioName);
    this.invalidateCatalogCache(scenarioName);
    return hashes.length;
  }

  /**
   * Permanently remove a scenario: mocks, indexes, date/proxy/lock, domain rules,
   * override groups/sets, and registry membership. Unassigns client lanes that
   * pointed at this scenario. Does not change the global active_scenario key.
   */
  async deleteEntireScenario(scenario: string): Promise<{
    mocksRemoved: number;
    lanesUnassigned: number;
  }> {
    const scenarioName = scenario.trim();
    if (!scenarioName) {
      throw new Error('scenario is required');
    }

    const mocksRemoved = await this.clearAllMocksInScenario(scenarioName);

    const groups = await this.listOverrideGroups(scenarioName).catch(() => [] as MockOverrideGroup[]);
    for (const group of groups) {
      await this.deleteOverrideGroup(scenarioName, group.id).catch(() => undefined);
    }

    const overrideSetIds = await this.kv
      .smembers(this.overrideSetIdsRedisKey(scenarioName))
      .catch(() => [] as string[]);
    const overrideSetKeys = [...new Set([DEFAULT_OVERRIDE_SET_ID, ...overrideSetIds])].map((rawId) =>
      this.overrideSetRedisKey(scenarioName, String(rawId))
    );

    const leftoverGroupKeys = await this.kv
      .scanKeys(`${this.keyPrefix}:override_group:${scenarioName}:*`)
      .catch(() => [] as string[]);
    const leftoverSetKeys = await this.kv
      .scanKeys(`${this.keyPrefix}:override_set:${scenarioName}:*`)
      .catch(() => [] as string[]);

    const metadataKeys = [
      this.dateConfigRedisKey(scenarioName),
      this.proxyConfigRedisKey(scenarioName),
      this.domainPathRulesRedisKey(scenarioName),
      this.scenarioMetaRedisKey(scenarioName),
      this.overrideGroupIdsRedisKey(scenarioName),
      this.overrideGroupConfigRedisKey(scenarioName),
      this.overrideSetIdsRedisKey(scenarioName),
      ...overrideSetKeys,
      ...leftoverGroupKeys,
      ...leftoverSetKeys,
    ];
    for (const chunk of chunkArray(metadataKeys)) {
      await this.kv.del(...chunk);
    }

    let lanesUnassigned = 0;
    const lanes = await this.listClientLanes().catch(
      () => [] as Array<{ clientId: string; scenario: string }>
    );
    for (const lane of lanes) {
      if (lane.scenario !== scenarioName) continue;
      await this.setLaneScenario(lane.clientId, null).catch(() => undefined);
      lanesUnassigned += 1;
    }

    await this.kv.srem(this.scenarioRegistrySetKey, scenarioName).catch(() => undefined);
    this.invalidateCatalogCache(scenarioName);
    return { mocksRemoved, lanesUnassigned };
  }

  private async copyStringKey(fromKey: string, toKey: string): Promise<void> {
    const raw = await this.kv.get(fromKey).catch(() => null);
    if (raw == null || raw === '') return;
    await this.kv.set(toKey, raw);
  }

  private async copySetKey(fromKey: string, toKey: string): Promise<void> {
    const members = await this.kv.smembers(fromKey).catch(() => [] as string[]);
    if (members.length === 0) return;
    await saddChunked(this.kv, toKey, members);
  }

  /**
   * Move a scenario to a new name: mocks (replay modes kept), date/proxy/lock, domain rules,
   * override groups/sets, catalog, and path indexes. Lanes that pointed at the old name are
   * remapped. Does not change the global active_scenario key.
   */
  async renameEntireScenario(
    fromScenario: string,
    toScenario: string
  ): Promise<{ mocksMoved: number; lanesRemapped: number }> {
    const from = fromScenario.trim();
    const to = toScenario.trim();
    if (!from) throw new Error('fromScenario is required');
    if (!to) throw new Error('toScenario is required');
    if (from === to) throw new Error('fromScenario and toScenario must differ');

    const fromIndexKey = `${this.keyPrefix}:index:${from}`;
    const hashes: string[] = await this.kv.smembers(fromIndexKey).catch(() => [] as string[]);
    const fromKeys = hashes.map((hash) => this.mockDataKeyInScenario(hash, from));
    const values: Array<string | null> = fromKeys.length > 0 ? await this.kv.mget(fromKeys) : [];
    const destCatalogItems: RedisMockListItem[] = [];
    let mocksMoved = 0;
    const destIndexMembers: string[] = [];

    for (let i = 0; i < hashes.length; i++) {
      const raw = values[i];
      if (!raw) continue;
      const hash = hashes[i];
      const rewritten = applyScenarioRenameToMockJson(raw, from, to);
      const toKey = this.mockDataKeyInScenario(hash, to);
      await this.kv.set(toKey, rewritten);
      destIndexMembers.push(hash);
      mocksMoved += 1;
      try {
        const parsedMock = parseMockJsonForCatalog(rewritten);
        destCatalogItems.push({
          hash,
          mockData: parsedMock.mockData,
          redisKey: toKey,
          rawByteLength: parsedMock.rawByteLength,
        });
      } catch {
        // sidecar backfill on next listCatalog
      }
    }
    if (destIndexMembers.length > 0) {
      await saddChunked(this.kv, `${this.keyPrefix}:index:${to}`, destIndexMembers);
    }

    const fromPathPrefix = `${this.keyPrefix}:path_index:${from}:`;
    const pathIndexKeys = await this.kv.scanKeys(`${fromPathPrefix}*`).catch(() => [] as string[]);
    for (const key of pathIndexKeys) {
      const suffix = key.slice(fromPathPrefix.length);
      if (!suffix) continue;
      await this.copySetKey(key, `${this.keyPrefix}:path_index:${to}:${suffix}`);
    }

    await this.copySetKey(this.overrideIndexKey(from), this.overrideIndexKey(to));
    await this.copyStringKey(this.overrideIndexReadyKey(from), this.overrideIndexReadyKey(to));

    const catalogFields = await this.kv.hgetall(this.listCatalogSidecarKey(from)).catch(() => ({} as Record<string, string>));
    if (catalogFields && Object.keys(catalogFields).length > 0) {
      await this.kv.hsetMany(this.listCatalogSidecarKey(to), catalogFields).catch(() => undefined);
    } else {
      await this.writeCatalogSidecarItems(to, destCatalogItems);
    }

    await this.copyStringKey(this.dateConfigRedisKey(from), this.dateConfigRedisKey(to));
    await this.copyStringKey(this.proxyConfigRedisKey(from), this.proxyConfigRedisKey(to));
    await this.copyStringKey(this.domainPathRulesRedisKey(from), this.domainPathRulesRedisKey(to));
    await this.copyStringKey(this.scenarioMetaRedisKey(from), this.scenarioMetaRedisKey(to));

    const groups = await this.listOverrideGroups(from).catch(() => [] as MockOverrideGroup[]);
    for (const group of groups) {
      await this.putOverrideGroup(to, group).catch(() => undefined);
    }
    const groupConfig = await this.getOverrideGroupConfig(from).catch(() => null);
    if (groupConfig) {
      await this.setOverrideGroupConfig(to, groupConfig).catch(() => undefined);
    }

    const overrideSetIds = await this.kv.smembers(this.overrideSetIdsRedisKey(from)).catch(() => [] as string[]);
    const setIds = [...new Set([DEFAULT_OVERRIDE_SET_ID, ...overrideSetIds.map((id) => String(id))])];
    for (const rawId of setIds) {
      const doc = await this.getOverrideSet(from, rawId).catch(() => null);
      if (!doc) continue;
      await this.putOverrideSet(to, doc).catch(() => undefined);
    }

    await this.kv.sadd(this.scenarioRegistrySetKey, to).catch(() => undefined);
    this.invalidateCatalogCache(to);

    let lanesRemapped = 0;
    const lanes = await this.listClientLanes().catch(
      () => [] as Array<{ clientId: string; scenario: string }>
    );
    for (const lane of lanes) {
      if (lane.scenario !== from) continue;
      await this.setLaneScenario(lane.clientId, to).catch(() => undefined);
      lanesRemapped += 1;
    }

    await this.deleteEntireScenario(from);
    return { mocksMoved, lanesRemapped };
  }

  async getByHashWithMeta(
    hash: string,
    scenario?: string,
    clientId?: string
  ): Promise<{ mockData: MockData; rawByteLength: number } | null> {
    const dataKey = await this.dataKey(hash, scenario, clientId);
    const raw: string | null = await this.kv.get(dataKey);
    if (!raw) return null;
    return { mockData: JSON.parse(raw) as MockData, rawByteLength: Buffer.byteLength(raw) };
  }

  async getByHash(hash: string, scenario?: string, clientId?: string): Promise<MockData | null> {
    const rec = await this.getByHashWithMeta(hash, scenario, clientId);
    return rec?.mockData ?? null;
  }

  /**
   * Read a mock when the effective scenario name is already resolved (proxy path after {@link resolveProxyScenario}).
   */
  async getByHashInScenario(hash: string, scenarioName: string): Promise<MockData | null> {
    const id = scenarioName.trim();
    if (!id) return null;
    const key = `${this.keyPrefix}:mock:${id}:${hash}`;
    const raw: string | null = await this.kv.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as MockData;
  }

  /**
   * Find a mock by regenerating each fixture's request key with {@link matchingConfig}
   * (same algorithm as RedisProvider / MemoryProvider when `ignoreQueryParams` is set).
   * Used by `/api/proxy` when the client forwards `requestMatching` and the exact hash miss.
   */
  async findExactMatchWithConfigInScenario(
    requestKey: string,
    scenarioName: string,
    matchingConfig: { ignoreQueryParams?: Array<string | RegExp>; originRelative?: boolean }
  ): Promise<{ mockData: MockData; hash: string } | null> {
    const id = scenarioName.trim();
    if (!id) return null;
    if (!matchingConfig?.ignoreQueryParams?.length && !matchingConfig?.originRelative) {
      return null;
    }

    const items = await this.list(id);
    const matches: Array<{ mockData: MockData; hash: string }> = [];
    for (const item of items) {
      const mockData = item.mockData;
      if (!mockData?.request) {
        continue;
      }
      try {
        const mockKey = generateRequestKey(mockData.request, matchingConfig);
        if (mockKey === requestKey) {
          matches.push({ mockData, hash: item.hash });
        }
      } catch {
        continue;
      }
    }

    if (matches.length === 0) {
      return null;
    }

    matches.sort((a, b) => {
      const timeA = new Date(a.mockData.timestamp || 0).getTime();
      const timeB = new Date(b.mockData.timestamp || 0).getTime();
      return timeB - timeA;
    });
    return matches[0] ?? null;
  }

  /** Raw stored mock JSON for an already-resolved scenario (no JSON.parse). */
  async getRawByHashInScenario(hash: string, scenarioName: string): Promise<string | null> {
    const id = scenarioName.trim();
    if (!id) return null;
    return this.kv.get(this.mockDataKeyInScenario(hash, id));
  }

  /**
   * Overwrite an existing mock's JSON without a prior GET or re-index.
   * Used for replay-flag patches so GraphQL bodies are not re-serialized.
   */
  async replaceRawMockInScenario(
    hash: string,
    scenarioName: string,
    raw: string,
    compactMockData: MockData,
    options?: { invalidateCatalog?: boolean }
  ): Promise<void> {
    const id = scenarioName.trim();
    if (!id) throw new Error('scenarioName is required');
    const key = this.mockDataKeyInScenario(hash, id);
    if (isScratchScenario(id)) {
      await this.kv.set(key, raw, 'EX', getScratchScenarioTtlSec());
    } else {
      await this.kv.set(key, raw);
      await this.upsertCatalogSidecarItem(id, hash, compactMockData, Buffer.byteLength(raw));
    }
    if (options?.invalidateCatalog !== false) {
      this.invalidateCatalogCache(id);
    }
  }

  clearCatalogCache(scenarioName?: string): void {
    this.invalidateCatalogCache(scenarioName);
  }

  /** Compute the canonical hash for a stored mock. */
  static hashForMock(mockData: MockData): string {
    const requestKey = generateRequestKey(mockData.request);
    return sha256Hex(requestKey);
  }

  /**
   * Persist a mock hash. When {@link options.enforceWriteLimits} is true (default for
   * {@link setByHashInScenario}), new hashes respect scenario + per-path Redis caps.
   * @returns whether the mock was written (false when skipped by limits)
   */
  async setByHash(
    hash: string,
    mockData: MockData,
    scenario?: string,
    clientId?: string,
    options?: { enforceWriteLimits?: boolean }
  ): Promise<boolean> {
    const scenarioName = scenario?.trim() || (await this.scenarioKey(undefined, clientId));
    return this.writeMockInScenario(hash, mockData, scenarioName, {
      enforceWriteLimits: options?.enforceWriteLimits === true,
    });
  }

  /**
   * Write mock into a known resolved scenario segment (dashboard proxy — avoids recomputing {@link scenarioKey}).
   * Enforces Redis write limits by default (record-on-miss flood protection).
   */
  async setByHashInScenario(
    hash: string,
    mockData: MockData,
    scenarioName: string,
    options?: { enforceWriteLimits?: boolean }
  ): Promise<boolean> {
    const id = scenarioName.trim();
    if (!id) throw new Error('scenarioName is required');
    return this.writeMockInScenario(hash, mockData, id, {
      enforceWriteLimits: options?.enforceWriteLimits !== false,
    });
  }

  private async writeMockInScenario(
    hash: string,
    mockData: MockData,
    scenarioName: string,
    options: { enforceWriteLimits: boolean }
  ): Promise<boolean> {
    const key = `${this.keyPrefix}:mock:${scenarioName}:${hash}`;
    const indexKey = `${this.keyPrefix}:index:${scenarioName}`;
    const existing = await this.kv.get(key);
    const hashAlreadyStored = existing != null && existing !== '';

    const pathSegment = buildMockPathCardinalitySegment(
      mockData.request?.method,
      mockData.request?.url
    );
    const pathIndexKey =
      pathSegment != null ? redisPathIndexKey(this.keyPrefix, scenarioName, pathSegment) : null;

    if (options.enforceWriteLimits && !hashAlreadyStored) {
      const maxScenario = getMaxRequestsPerScenarioFromEnv();
      const maxPath = getMaxMocksPerPathFromEnv();
      let scenarioMockCount = 0;
      let pathMockCount = 0;
      let hashAlreadyOnPath = false;
      if (maxScenario != null) {
        scenarioMockCount = await this.kv.scard(indexKey);
      }
      if (maxPath != null && pathIndexKey) {
        pathMockCount = await this.kv.scard(pathIndexKey);
        hashAlreadyOnPath = await this.kv.sismember(pathIndexKey, hash);
      }
      const decision = await evaluateRedisMockWriteLimits({
        hashAlreadyStored,
        scenarioMockCount,
        pathMockCount,
        hashAlreadyOnPath,
        maxScenario,
        maxPath: pathIndexKey ? maxPath : undefined,
        loadScenarioMembers:
          maxScenario != null ? () => this.kv.smembers(indexKey) : undefined,
        loadPathMembers:
          maxPath != null && pathIndexKey ? () => this.kv.smembers(pathIndexKey) : undefined,
        membersAreLive: async (hashes) => {
          if (hashes.length === 0) return [];
          const keys = hashes.map((member) => `${this.keyPrefix}:mock:${scenarioName}:${member}`);
          const values = await this.kv.mget(keys);
          return values.map((raw) => raw != null && raw !== '');
        },
        dropStale: async (kind, hashes) => {
          if (hashes.length === 0) return;
          if (kind === 'scenario') {
            await this.kv.srem(indexKey, ...hashes);
          } else if (pathIndexKey) {
            await this.kv.srem(pathIndexKey, ...hashes);
          }
        },
      });
      if (!decision.allow) {
        console.warn(
          `[RedisMockStore] ${formatRedisMockWriteSkipMessage(decision, {
            scenario: scenarioName,
            method: mockData.request?.method,
            url: mockData.request?.url,
          })}`
        );
        return false;
      }
    }

    const payload = JSON.stringify(mockData);
    if (isScratchScenario(scenarioName)) {
      await this.kv.set(key, payload, 'EX', getScratchScenarioTtlSec());
    } else {
      await this.kv.set(key, payload);
      await this.upsertCatalogSidecarItem(scenarioName, hash, mockData, Buffer.byteLength(payload));
    }
    await this.kv.sadd(indexKey, hash);
    if (pathIndexKey) {
      await this.kv.sadd(pathIndexKey, hash);
    }
    await this.kv.sadd(this.scenarioRegistrySetKey, scenarioName).catch(() => undefined);
    await this.syncOverrideIndexMembership(scenarioName, hash, mockData);
    this.invalidateCatalogCache(scenarioName);
    return true;
  }

  async deleteByHash(hash: string, scenario?: string, clientId?: string): Promise<void> {
    const scenarioName = scenario?.trim() || (await this.scenarioKey(undefined, clientId));
    const dataKey = `${this.keyPrefix}:mock:${scenarioName}:${hash}`;
    const indexKey = `${this.keyPrefix}:index:${scenarioName}`;
    const raw = await this.kv.get(dataKey);
    if (raw) {
      try {
        const mockData = JSON.parse(raw) as MockData;
        const pathSegment = buildMockPathCardinalitySegment(
          mockData.request?.method,
          mockData.request?.url
        );
        if (pathSegment) {
          await this.kv.srem(redisPathIndexKey(this.keyPrefix, scenarioName, pathSegment), hash);
        }
      } catch {
        // ignore parse errors on delete
      }
    }
    await this.kv.del(dataKey);
    await this.kv.srem(indexKey, hash);
    await this.kv.srem(this.overrideIndexKey(scenarioName), hash).catch(() => undefined);
    await this.removeCatalogSidecarFields(scenarioName, [hash]);
    this.invalidateCatalogCache(scenarioName);
  }

  /** Redis key for JSON `{ dateManipulation, updatedAt }` per scenario (dashboard Date Config + proxy). */
  dateConfigRedisKey(scenario: string): string {
    const id = scenario.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'default';
    return `${this.keyPrefix}:date_config:${id}`;
  }

  async getDateConfig(scenario: string): Promise<{
    dateManipulation: Record<string, unknown> | null;
    updatedAt?: string;
  } | null> {
    const raw: string | null = await this.kv.get(this.dateConfigRedisKey(scenario));
    if (raw === null || raw === '') return null;
    try {
      const o = JSON.parse(raw) as Record<string, unknown>;
      const dm = o.dateManipulation;
      return {
        dateManipulation:
          dm !== undefined && dm !== null && typeof dm === 'object'
            ? (dm as Record<string, unknown>)
            : null,
        updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : undefined,
      };
    } catch {
      return null;
    }
  }

  async setDateConfig(
    scenario: string,
    payload: { dateManipulation: Record<string, unknown>; updatedAt: string }
  ): Promise<void> {
    await this.kv.set(this.dateConfigRedisKey(scenario), JSON.stringify(payload));
    await this.kv.sadd(this.scenarioRegistrySetKey, scenario).catch(() => undefined);
  }

  async deleteDateConfig(scenario: string): Promise<void> {
    await this.kv.del(this.dateConfigRedisKey(scenario));
  }

  /** Redis key for JSON `{ recordOnMiss, allowUpstream, updatedAt }` per scenario (proxy behavior). */
  proxyConfigRedisKey(scenario: string): string {
    const id = scenario.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'default';
    return `${this.proxyConfigPrefix}${id}`;
  }

  async getProxyConfig(scenario: string): Promise<{
    recordOnMiss: boolean;
    allowUpstream: boolean;
    recordResponses: boolean;
    updatedAt?: string;
  } | null> {
    const raw: string | null = await this.kv.get(this.proxyConfigRedisKey(scenario));
    if (raw === null || raw === '') return null;
    try {
      const o = JSON.parse(raw) as Record<string, unknown>;
      // Default to recording on cache miss unless explicitly disabled.
      const recordOnMiss = o.recordOnMiss !== false;
      const allowUpstream = o.allowUpstream !== false; // default true
      const recordResponses = o.recordResponses === true;
      return {
        recordOnMiss,
        allowUpstream,
        recordResponses,
        updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : undefined,
      };
    } catch {
      return null;
    }
  }

  async setProxyConfig(
    scenario: string,
    payload: {
      recordOnMiss: boolean;
      allowUpstream: boolean;
      recordResponses: boolean;
      updatedAt: string;
    }
  ): Promise<void> {
    await this.kv.set(this.proxyConfigRedisKey(scenario), JSON.stringify(payload));
    await this.kv.sadd(this.scenarioRegistrySetKey, scenario).catch(() => undefined);
  }

  /** Global (not per-scenario) starred request identities. */
  favoritesRedisKey(): string {
    return `${this.keyPrefix}:favorites`;
  }

  async getFavoritesJson(): Promise<string | null> {
    const raw = await this.kv.get(this.favoritesRedisKey());
    if (raw === null || raw === '') return null;
    return raw;
  }

  async setFavoritesJson(payload: string): Promise<void> {
    await this.kv.set(this.favoritesRedisKey(), payload);
  }

  async deleteProxyConfig(scenario: string): Promise<void> {
    await this.kv.del(this.proxyConfigRedisKey(scenario));
  }

  domainPathRulesRedisKey(scenario: string): string {
    const id = scenario.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'default';
    return `${this.keyPrefix}:path_rules:${id}`;
  }

  async getDomainPathRules(scenario: string): Promise<DomainPathRulesMap> {
    const raw: string | null = await this.kv.get(this.domainPathRulesRedisKey(scenario));
    if (raw === null || raw === '') return {};
    try {
      return parseDomainPathRules(JSON.parse(raw));
    } catch {
      return {};
    }
  }

  /** Replace the full domain-path rules document for a scenario. */
  async replaceDomainPathRules(scenario: string, rules: DomainPathRulesMap): Promise<void> {
    const key = this.domainPathRulesRedisKey(scenario);
    if (Object.keys(rules).length === 0) {
      await this.kv.del(key);
    } else {
      await this.kv.set(key, JSON.stringify(rules));
    }
    await this.kv.sadd(this.scenarioRegistrySetKey, scenario.trim()).catch(() => undefined);
  }

  async setDomainPathRule(
    scenario: string,
    domainPath: string,
    rule: { recordResponses: boolean; autoMock?: boolean; allowUpstream?: boolean } | null
  ): Promise<DomainPathRulesMap> {
    const normalized = domainPath.trim().replace(/^\/+|\/+$/g, '');
    const rules = await this.getDomainPathRules(scenario);
    if (rule === null) {
      delete rules[normalized];
    } else {
      rules[normalized] = normalizeDomainPathRule({
        ...rule,
        updatedAt: new Date().toISOString(),
      });
    }
    await this.replaceDomainPathRules(scenario, rules);
    return rules;
  }

  /**
   * Clone all Redis-stored mock data (and date config) from one scenario into another.
   *
   * Notes:
   * - Lane overrides are NOT copied; this is scenario->scenario only.
   * - Replay mode (Use saved mock / Live / Refresh) is reset to live API on the copy.
   *   Favorites are global request pins and must not carry replay settings into the new scenario.
   * - Existing destination scenario data is not deleted; caller should ensure it's new/empty.
   * - Domain-path rules (including `allowUpstream: false` blocks) are copied so a derived
   *   scenario keeps the source scenario's offline path policy.
   */
  async cloneScenario(fromScenario: string, toScenario: string): Promise<{
    mocksCopied: number;
    dateConfigCopied: boolean;
  }> {
    const from = fromScenario.trim();
    const to = toScenario.trim();
    if (!from) throw new Error('fromScenario is required');
    if (!to) throw new Error('toScenario is required');
    if (from === to) throw new Error('fromScenario and toScenario must differ');

    // Copy date config if present.
    let dateConfigCopied = false;
    const dateDoc = await this.getDateConfig(from);
    if (dateDoc !== null && dateDoc.dateManipulation !== null) {
      await this.setDateConfig(to, {
        dateManipulation: dateDoc.dateManipulation,
        updatedAt: new Date().toISOString(),
      });
      dateConfigCopied = true;
    }

    // Copy proxy config if present (best-effort).
    const proxyDoc = await this.getProxyConfig(from);
    if (proxyDoc !== null) {
      await this.setProxyConfig(to, {
        recordOnMiss: proxyDoc.recordOnMiss,
        allowUpstream: proxyDoc.allowUpstream,
        recordResponses: proxyDoc.recordResponses,
        updatedAt: new Date().toISOString(),
      }).catch(() => undefined);
    }

    // Path-level allowUpstream:false blocks live on a separate key from scenario proxy config.
    // Filesystem derive copies domain-path-rules.json with the scenario folder; Redis/SQLite
    // must copy the same document or the clone silently re-enables upstream for those paths.
    await this.copyStringKey(this.domainPathRulesRedisKey(from), this.domainPathRulesRedisKey(to));

    // Copy mocks by walking the index set.
    // Do not use MULTI: mock/index/registry keys hash to different Redis Cluster slots (CROSSSLOT).
    const fromIndexKey = await this.indexKey(from);
    const hashes: string[] = await this.kv.smembers(fromIndexKey);
    if (hashes.length === 0) {
      // Still ensure the destination scenario is discoverable.
      await this.kv.sadd(this.scenarioRegistrySetKey, to).catch(() => undefined);
      return { mocksCopied: 0, dateConfigCopied };
    }

    const fromKeys = await Promise.all(hashes.map((h) => this.dataKey(h, from)));
    const values: Array<string | null> = await this.kv.mget(fromKeys);

    const copiedHashes: string[] = [];
    const destCatalogItems: RedisMockListItem[] = [];
    for (let i = 0; i < hashes.length; i++) {
      const raw = values[i];
      if (!raw) continue;
      const hash = hashes[i];
      const rewritten = rewriteClonedMockJson(raw, { pretty: false }) ?? raw;
      const toKey = await this.dataKey(hash, to);
      await this.kv.set(toKey, rewritten);
      copiedHashes.push(hash);
      try {
        const parsedMock = parseMockJsonForCatalog(rewritten);
        destCatalogItems.push({
          hash,
          mockData: parsedMock.mockData,
          redisKey: toKey,
          rawByteLength: parsedMock.rawByteLength,
        });
      } catch {
        // sidecar backfill on next listCatalog
      }
    }
    if (copiedHashes.length > 0) {
      const toIndexKey = await this.indexKey(to);
      for (const chunk of chunkArray(copiedHashes)) {
        await this.kv.sadd(toIndexKey, ...chunk);
      }
    }
    await this.kv.sadd(this.scenarioRegistrySetKey, to).catch(() => undefined);
    await this.writeCatalogSidecarItems(to, destCatalogItems);
    this.invalidateCatalogCache(to);
    return { mocksCopied: copiedHashes.length, dateConfigCopied };
  }

  /**
   * Best-effort scenario discovery for dashboard UI.
   * Scans for `${keyPrefix}:index:*` keys and extracts the scenario suffix.
   */
  async listScenarios(): Promise<string[]> {
    const out = new Set<string>();

    // 1) Registry set (best-effort fast path).
    try {
      const members: string[] = await this.kv.smembers(this.scenarioRegistrySetKey);
      for (const s of members) {
        if (typeof s === 'string' && s.trim()) out.add(s.trim());
      }
    } catch {
      // ignore
    }

    // SCAN MATCH still walks the whole Redis keyspace. Skip when the registry is populated.
    if (out.size > 0) {
      return Array.from(out).sort();
    }

    // 2) Legacy discovery: scan index keys.
    {
      const pattern = `${this.keyPrefix}:index:*`;
      const keys = await this.kv.scanKeys(pattern);
      for (const k of keys) {
        const parts = k.split(':index:');
        if (parts.length === 2 && parts[1]) {
          out.add(parts[1]);
        }
      }
    }

    // 3) Date config keys can exist without any mocks/index.
    {
      const pattern = `${this.keyPrefix}:date_config:*`;
      const keys = await this.kv.scanKeys(pattern);
      for (const k of keys) {
        const parts = k.split(':date_config:');
        if (parts.length === 2 && parts[1]) {
          out.add(parts[1]);
        }
      }
    }

    return Array.from(out).sort();
  }

  async getLaneScenario(clientId: string): Promise<string | null> {
    const id = clientId.trim();
    if (!id) return null;
    const key = `${this.keyPrefix}:client_scenario:${id}`;
    const v = await this.kv.get(key);
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  }

  /**
   * Set or clear the scenario for a client lane.
   * @param ttlSec When &gt; 0, the lane scenario key expires after this many seconds
   *   (visitor isolation for hosted demos). Omit / 0 for a durable assignment.
   */
  async setLaneScenario(
    clientId: string,
    scenario: string | null,
    options?: { ttlSec?: number }
  ): Promise<void> {
    const id = clientId.trim();
    if (!id) throw new Error('clientId is required');
    const key = `${this.keyPrefix}:client_scenario:${id}`;
    if (scenario === null) {
      await this.kv.del(key);
      await this.kv.srem(this.clientLaneIdsSetKey, id);
      await this.setLaneDateConfig(id, null);
      return;
    }
    assertNotReservedScenarioName(scenario, { allowScratch: true });
    const ttlSec =
      typeof options?.ttlSec === 'number' && options.ttlSec > 0
        ? Math.floor(options.ttlSec)
        : 0;
    if (ttlSec > 0) {
      await this.kv.set(key, scenario, 'EX', ttlSec);
    } else {
      await this.kv.set(key, scenario);
    }
    await this.kv.sadd(this.clientLaneIdsSetKey, id);
    await this.kv.sadd(this.scenarioRegistrySetKey, scenario.trim()).catch(() => undefined);
  }

  /**
   * Refresh TTL on an existing lane scenario key (e.g. on each `/api/proxy` touch in demo mode).
   * No-op when the lane has no scenario or `ttlSec` is not positive.
   */
  async touchLaneScenarioTtl(clientId: string, ttlSec: number): Promise<void> {
    const id = clientId.trim();
    if (!id || !(ttlSec > 0)) return;
    const key = `${this.keyPrefix}:client_scenario:${id}`;
    const current = await this.kv.get(key);
    if (typeof current !== 'string' || !current.trim()) return;
    await this.kv.set(key, current.trim(), 'EX', Math.floor(ttlSec));
  }

  async getLaneOverrideGroup(clientId: string): Promise<string | null> {
    const id = clientId.trim();
    if (!id) return null;
    const key = `${this.keyPrefix}:client_override_group:${id}`;
    const v = await this.kv.get(key);
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  }

  async setLaneOverrideGroup(clientId: string, groupId: string | null): Promise<void> {
    const id = clientId.trim();
    if (!id) throw new Error('clientId is required');
    const key = `${this.keyPrefix}:client_override_group:${id}`;
    if (groupId === null || !String(groupId).trim()) {
      await this.kv.del(key);
      return;
    }
    await this.kv.set(key, String(groupId).trim());
    await this.kv.sadd(this.clientLaneIdsSetKey, id);
  }

  private laneDateConfigRedisKey(clientId: string): string {
    return `${this.keyPrefix}:client_date_config:${clientId.trim()}`;
  }

  /**
   * Per-lane date manipulation. When effective, the dashboard proxy uses this instead of the scenario date config.
   */
  async getLaneDateConfig(clientId: string): Promise<{
    dateManipulation: Record<string, unknown> | null;
    updatedAt?: string;
  } | null> {
    const id = clientId.trim();
    if (!id) return null;
    const raw: string | null = await this.kv.get(this.laneDateConfigRedisKey(id));
    if (raw === null || raw === '') return null;
    try {
      const o = JSON.parse(raw) as Record<string, unknown>;
      const dm = o.dateManipulation;
      return {
        dateManipulation:
          dm !== undefined && dm !== null && typeof dm === 'object'
            ? (dm as Record<string, unknown>)
            : null,
        updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : undefined,
      };
    } catch {
      return null;
    }
  }

  async setLaneDateConfig(
    clientId: string,
    payload: { dateManipulation: Record<string, unknown>; updatedAt: string } | null
  ): Promise<void> {
    const id = clientId.trim();
    if (!id) throw new Error('clientId is required');
    const key = this.laneDateConfigRedisKey(id);
    if (payload === null) {
      await this.kv.del(key);
      return;
    }
    await this.kv.set(key, JSON.stringify(payload));
    await this.kv.sadd(this.clientLaneIdsSetKey, id);
  }

  // --- Override groups (per scenario) + scenario default ---

  private overrideGroupRedisKey(scenario: string, groupId: string): string {
    return `${this.keyPrefix}:override_group:${scenario.trim()}:${groupId.trim()}`;
  }

  private overrideGroupIdsRedisKey(scenario: string): string {
    return `${this.keyPrefix}:override_groups:${scenario.trim()}`;
  }

  private overrideGroupConfigRedisKey(scenario: string): string {
    return `${this.keyPrefix}:override_group_config:${scenario.trim()}`;
  }

  private parseStoredOverrideGroup(raw: string): MockOverrideGroup | null {
    try {
      const parsed = JSON.parse(raw) as unknown;
      const err = validateMockOverrideGroup(parsed);
      if (err) return null;
      return normalizeMockOverrideGroup(parsed as MockOverrideGroup);
    } catch {
      return null;
    }
  }

  async listOverrideGroups(scenario: string): Promise<MockOverrideGroup[]> {
    const scenarioName = scenario.trim();
    if (!scenarioName) throw new Error('scenario is required');
    const ids = await this.kv.smembers(this.overrideGroupIdsRedisKey(scenarioName)).catch(() => [] as string[]);
    const groups: MockOverrideGroup[] = [];
    for (const rawId of ids) {
      const id = String(rawId || '').trim();
      if (!id || !OVERRIDE_GROUP_ID_PATTERN.test(id)) continue;
      const raw = await this.kv.get(this.overrideGroupRedisKey(scenarioName, id));
      if (!raw) continue;
      const group = this.parseStoredOverrideGroup(raw);
      if (group) groups.push(group);
    }
    return groups.sort((a, b) => a.id.localeCompare(b.id));
  }

  async getOverrideGroup(scenario: string, groupId: string): Promise<MockOverrideGroup | null> {
    const scenarioName = scenario.trim();
    const id = groupId.trim();
    if (!scenarioName || !id || !OVERRIDE_GROUP_ID_PATTERN.test(id)) return null;
    const raw = await this.kv.get(this.overrideGroupRedisKey(scenarioName, id));
    if (!raw) return null;
    return this.parseStoredOverrideGroup(raw);
  }

  async putOverrideGroup(scenario: string, group: MockOverrideGroup): Promise<MockOverrideGroup> {
    const scenarioName = scenario.trim();
    if (!scenarioName) throw new Error('scenario is required');
    const err = validateMockOverrideGroup(group);
    if (err) throw new Error(err);
    const next = normalizeMockOverrideGroup({
      ...group,
      updatedAt: new Date().toISOString(),
    });
    await this.kv.set(this.overrideGroupRedisKey(scenarioName, next.id), JSON.stringify(next));
    await this.kv.sadd(this.overrideGroupIdsRedisKey(scenarioName), next.id);
    await this.kv.sadd(this.scenarioRegistrySetKey, scenarioName).catch(() => undefined);
    return next;
  }

  async deleteOverrideGroup(scenario: string, groupId: string): Promise<boolean> {
    const scenarioName = scenario.trim();
    const id = groupId.trim();
    if (!scenarioName || !id || !OVERRIDE_GROUP_ID_PATTERN.test(id)) return false;
    const existing = await this.getOverrideGroup(scenarioName, id);
    await this.kv.del(this.overrideGroupRedisKey(scenarioName, id));
    await this.kv.srem(this.overrideGroupIdsRedisKey(scenarioName), id);
    const config = await this.getOverrideGroupConfig(scenarioName);
    if (config?.currentGroup === id) {
      await this.setOverrideGroupConfig(scenarioName, { currentGroup: null });
    }
    return existing != null;
  }

  /**
   * Scenario-default active override group. `null` means no config key (fall back to disk).
   */
  async getOverrideGroupConfig(scenario: string): Promise<MockOverrideGroupConfig | null> {
    const scenarioName = scenario.trim();
    if (!scenarioName) throw new Error('scenario is required');
    const raw = await this.kv.get(this.overrideGroupConfigRedisKey(scenarioName));
    if (raw == null || raw === '') return null;
    try {
      const parsed = JSON.parse(raw) as MockOverrideGroupConfig;
      const current =
        typeof parsed.currentGroup === 'string' && parsed.currentGroup.trim()
          ? parsed.currentGroup.trim()
          : null;
      return { currentGroup: current, updatedAt: parsed.updatedAt };
    } catch {
      return emptyOverrideGroupConfig();
    }
  }

  async setOverrideGroupConfig(
    scenario: string,
    config: MockOverrideGroupConfig
  ): Promise<MockOverrideGroupConfig> {
    const scenarioName = scenario.trim();
    if (!scenarioName) throw new Error('scenario is required');
    const next: MockOverrideGroupConfig = {
      currentGroup: config.currentGroup?.trim() || null,
      updatedAt: new Date().toISOString(),
    };
    await this.kv.set(this.overrideGroupConfigRedisKey(scenarioName), JSON.stringify(next));
    await this.kv.sadd(this.scenarioRegistrySetKey, scenarioName).catch(() => undefined);
    return next;
  }

  async listClientLanes(): Promise<
    Array<{
      clientId: string;
      scenario: string;
      note: string | null;
      overrideGroupId: string | null;
      fixedDate: string | null;
    }>
  > {
    const scenarioKeyPrefix = `${this.keyPrefix}:client_scenario:`;
    const registryIds = await this.kv.smembers(this.clientLaneIdsSetKey).catch(() => [] as string[]);

    // SCAN backfill for stores created before the lane-id index existed.
    const scannedKeys = await this.kv.scanKeys(`${scenarioKeyPrefix}*`);
    const scannedIds = scannedKeys
      .map((key) => key.slice(scenarioKeyPrefix.length))
      .filter((clientId) => Boolean(clientId));

    const missingFromRegistry = scannedIds.filter((id) => !registryIds.includes(id));
    if (missingFromRegistry.length > 0) {
      await saddChunked(this.kv, this.clientLaneIdsSetKey, missingFromRegistry).catch(() => undefined);
    }

    const allIds = [...new Set([...registryIds, ...scannedIds])].sort((a, b) => a.localeCompare(b));
    if (allIds.length === 0) return [];

    const keys = allIds.map((clientId) => `${scenarioKeyPrefix}${clientId}`);
    const values: Array<string | null> = await this.kv.mget(keys);
    const out: Array<{
      clientId: string;
      scenario: string;
      note: string | null;
      overrideGroupId: string | null;
      fixedDate: string | null;
    }> = [];
    for (let i = 0; i < allIds.length; i++) {
      const val = values[i];
      if (!val || !val.trim()) continue;
      const clientId = allIds[i];
      const note: string | null = await this.kv.hget(this.laneNoteHashKey, clientId);
      const overrideGroupId = await this.getLaneOverrideGroup(clientId);
      const laneDate = await this.getLaneDateConfig(clientId);
      const rawFixed = laneDate?.dateManipulation?.fixedDate;
      const fixedDate =
        typeof rawFixed === 'string' && rawFixed.trim() ? rawFixed.trim() : null;
      out.push({
        clientId,
        scenario: val.trim(),
        note: note && note.trim() ? note.trim() : null,
        overrideGroupId,
        fixedDate,
      });
    }
    return out;
  }

  async setLaneNote(clientId: string, note: string | null): Promise<void> {
    const id = clientId.trim();
    if (!id) throw new Error('clientId is required');
    if (note === null || note.trim() === '') {
      await this.kv.hdel(this.laneNoteHashKey, id);
      return;
    }
    await this.kv.hset(this.laneNoteHashKey, id, note.trim());
  }

  /**
   * Remove lane metadata (scenario override, note, discovery telemetry). Does not delete mock data.
   */
  async removeClientLane(clientId: string): Promise<void> {
    const id = clientId.trim();
    if (!id) throw new Error('clientId is required');
    await this.setLaneScenario(id, null);
    await this.setLaneOverrideGroup(id, null);
    await this.setLaneNote(id, null);
    await this.setLaneDateConfig(id, null);
    await this.setLaneOverrideSetId(id, null);
    await this.kv.zrem(this.laneLastSeenZSetKey, id).catch(() => undefined);
    await this.kv.del(this.laneDevicesZSetKey(id)).catch(() => undefined);
    const laneSeg = this.sanitizeObservationSegment(id, 120);
    await this.kv.del(`${this.keyPrefix}:lane_last_resolved:${laneSeg}`).catch(() => undefined);
  }


  // --- Override sets (per scenario) + lane attachment ---

  private overrideSetRedisKey(scenario: string, setId: string): string {
    return `${this.keyPrefix}:override_set:${scenario.trim()}:${normalizeOverrideSetId(setId)}`;
  }

  private overrideSetIdsRedisKey(scenario: string): string {
    return `${this.keyPrefix}:override_sets:${scenario.trim()}`;
  }

  private clientOverrideSetRedisKey(clientId: string): string {
    return `${this.keyPrefix}:client_override_set:${clientId.trim()}`;
  }

  async getLaneOverrideSetId(clientId: string): Promise<string | null> {
    const id = clientId.trim();
    if (!id) return null;
    const v = await this.kv.get(this.clientOverrideSetRedisKey(id));
    return typeof v === 'string' && v.trim() ? normalizeOverrideSetId(v) : null;
  }

  /**
   * Attach an override set to a client lane. `null` clears the key (runtime falls back to `default`).
   */
  async setLaneOverrideSetId(clientId: string, overrideSetId: string | null): Promise<void> {
    const id = clientId.trim();
    if (!id) throw new Error('clientId is required');
    const key = this.clientOverrideSetRedisKey(id);
    if (overrideSetId === null) {
      await this.kv.del(key);
      return;
    }
    const normalized = normalizeOverrideSetId(overrideSetId);
    await this.kv.set(key, normalized);
    await this.kv.sadd(this.clientLaneIdsSetKey, id);
  }

  async listOverrideSets(scenario: string): Promise<OverrideSetSummary[]> {
    const scenarioName = scenario.trim();
    if (!scenarioName) throw new Error('scenario is required');
    const ids = await this.kv.smembers(this.overrideSetIdsRedisKey(scenarioName)).catch(() => [] as string[]);
    const byId = new Map<string, OverrideSetSummary>();
    byId.set(DEFAULT_OVERRIDE_SET_ID, { id: DEFAULT_OVERRIDE_SET_ID, entryCount: 0 });
    const allIds = [...new Set([DEFAULT_OVERRIDE_SET_ID, ...ids.map((x) => String(x))])];
    for (const rawId of allIds) {
      try {
        const id = normalizeOverrideSetId(rawId);
        const doc = await this.getOverrideSet(scenarioName, id);
        byId.set(id, summarizeOverrideSetDocument(doc));
      } catch {
        // skip invalid
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
  }

  async getOverrideSet(scenario: string, setId?: string | null): Promise<OverrideSetDocument> {
    const scenarioName = scenario.trim();
    if (!scenarioName) throw new Error('scenario is required');
    const id = normalizeOverrideSetId(setId);
    const raw = await this.kv.get(this.overrideSetRedisKey(scenarioName, id));
    if (!raw) {
      return createEmptyOverrideSetDocument(id);
    }
    try {
      return parseOverrideSetDocument(JSON.parse(raw), id);
    } catch {
      return createEmptyOverrideSetDocument(id);
    }
  }

  async putOverrideSet(scenario: string, document: OverrideSetDocument): Promise<OverrideSetDocument> {
    const scenarioName = scenario.trim();
    if (!scenarioName) throw new Error('scenario is required');
    const id = normalizeOverrideSetId(document.id);
    const next: OverrideSetDocument = {
      ...document,
      id,
      updatedAt: new Date().toISOString(),
      entries: document.entries ?? {},
    };
    await this.kv.set(this.overrideSetRedisKey(scenarioName, id), JSON.stringify(next));
    await this.kv.sadd(this.overrideSetIdsRedisKey(scenarioName), id);
    await this.kv.sadd(this.scenarioRegistrySetKey, scenarioName).catch(() => undefined);
    return next;
  }

  async deleteOverrideSet(scenario: string, setId: string): Promise<void> {
    const scenarioName = scenario.trim();
    if (!scenarioName) throw new Error('scenario is required');
    const id = normalizeOverrideSetId(setId);
    if (id === DEFAULT_OVERRIDE_SET_ID) {
      await this.putOverrideSet(scenarioName, createEmptyOverrideSetDocument(id));
      return;
    }
    await this.kv.del(this.overrideSetRedisKey(scenarioName, id));
    await this.kv.srem(this.overrideSetIdsRedisKey(scenarioName), id);
  }

  private sanitizeObservationSegment(segment: string, maxLen: number): string {
    const raw = segment.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const s = raw || '_';
    return s.length <= maxLen ? s : s.slice(0, maxLen);
  }

  /**
   * Best-effort telemetry: last effective scenario used by `/api/proxy` (14d TTL).
   */
  async recordProxyEffectiveObservation(input: {
    clientId?: string | null;
    deviceId?: string | null;
    effectiveScenario: string;
    resolutionSource: ScenarioResolutionSource;
    clientBodyScenarioOverride: boolean;
  }): Promise<void> {
    const payload: LaneEffectiveObservation = {
      lastEffectiveScenario: input.effectiveScenario,
      lastSeenAt: new Date().toISOString(),
      resolutionSource: input.resolutionSource,
      clientBodyScenarioOverride: input.clientBodyScenarioOverride,
    };
    const ttl = RedisMockStore.EFFECTIVE_TTL_SEC;
    try {
      const lane = input.clientId && input.clientId.trim() ? input.clientId.trim() : '';
      if (lane) {
        const laneSeg = this.sanitizeObservationSegment(lane, 120);
        const laneRedisKey = `${this.keyPrefix}:lane_last_resolved:${laneSeg}`;
        await this.kv.set(laneRedisKey, JSON.stringify(payload), 'EX', ttl).catch(() => undefined);
      }
      const dev = input.deviceId && input.deviceId.trim() ? input.deviceId.trim() : '';
      if (lane && dev) {
        const laneSeg = this.sanitizeObservationSegment(lane, 120);
        const devSeg = this.sanitizeObservationSegment(dev, 120);
        const devKey = `${this.keyPrefix}:device_last_resolved:${laneSeg}:${devSeg}`;
        await this.kv.set(devKey, JSON.stringify(payload), 'EX', ttl).catch(() => undefined);
      }
    } catch {
      // best-effort
    }
  }

  /** Read aggregated last proxy resolution for a lane (configured vs drift lives in dashboard UI). */
  async readLaneLastResolved(clientId: string): Promise<LaneEffectiveObservation | null> {
    const laneSeg = this.sanitizeObservationSegment(clientId, 120);
    const laneRedisKey = `${this.keyPrefix}:lane_last_resolved:${laneSeg}`;
    const raw = await this.kv.get(laneRedisKey);
    if (!raw || typeof raw !== 'string') return null;
    try {
      const o = JSON.parse(raw) as LaneEffectiveObservation;
      if (!o.lastEffectiveScenario || !o.lastSeenAt) return null;
      return o;
    } catch {
      return null;
    }
  }

  /** Per-device sibling of {@link readLaneLastResolved}. */
  async readDeviceLastResolved(clientId: string, deviceId: string): Promise<LaneEffectiveObservation | null> {
    const laneSeg = this.sanitizeObservationSegment(clientId, 120);
    const devSeg = this.sanitizeObservationSegment(deviceId, 120);
    const devKey = `${this.keyPrefix}:device_last_resolved:${laneSeg}:${devSeg}`;
    const raw = await this.kv.get(devKey);
    if (!raw || typeof raw !== 'string') return null;
    try {
      const o = JSON.parse(raw) as LaneEffectiveObservation;
      if (!o.lastEffectiveScenario || !o.lastSeenAt) return null;
      return o;
    } catch {
      return null;
    }
  }

  /**
   * Best-effort lane discovery for UX (autocomplete / quick-add).
   *
   * Stores a "last seen" timestamp in a Redis sorted set keyed by clientId.
   * Entries are trimmed by TTL to prevent unbounded growth.
   */
  async recordLaneSeen(clientId: string, nowMs: number = Date.now(), ttlMs: number = 1000 * 60 * 60 * 24 * 14): Promise<void> {
    const id = clientId.trim();
    if (!id) return;
    await this.kv.zadd(this.laneLastSeenZSetKey, nowMs, id);
    const minScore = nowMs - ttlMs;
    await this.kv.zremrangebyscore(this.laneLastSeenZSetKey, 0, minScore);
  }

  private laneDevicesZSetKey(clientId: string): string {
    const id = clientId.trim();
    return `${this.laneDeviceLastSeenZSetPrefix}${id || 'default'}`;
  }

  /**
   * Record a device seen for a given lane (best-effort).
   *
   * Uses a sorted set per lane with score = lastSeenMs.
   */
  async recordLaneDeviceSeen(
    clientId: string,
    deviceId: string,
    nowMs: number = Date.now(),
    ttlMs: number = 1000 * 60 * 60 * 24 * 14
  ): Promise<void> {
    const lane = clientId.trim();
    const device = deviceId.trim();
    if (!lane || !device) return;
    const key = this.laneDevicesZSetKey(lane);
    await this.kv.zadd(key, nowMs, device);
    const minScore = nowMs - ttlMs;
    await this.kv.zremrangebyscore(key, 0, minScore);
  }

  /**
   * List recent devices seen for a given lane, newest first.
   */
  async listLaneDevices(
    clientId: string,
    limit: number = 25,
    ttlMs: number = 1000 * 60 * 60 * 24 * 14
  ): Promise<Array<{ deviceId: string; lastSeenMs: number }>> {
    const lane = clientId.trim();
    if (!lane) return [];
    const key = this.laneDevicesZSetKey(lane);
    const nowMs = Date.now();
    const minScore = nowMs - ttlMs;
    // members newest first with their lastSeen score
    const raw: string[] = await this.kv.zrevrangebyscore(key, nowMs, minScore, 'WITHSCORES', 'LIMIT', 0, limit);
    const out: Array<{ deviceId: string; lastSeenMs: number }> = [];
    for (let i = 0; i < raw.length; i += 2) {
      const deviceId = raw[i];
      const score = raw[i + 1];
      const lastSeenMs = typeof score === 'string' ? Number(score) : NaN;
      if (!deviceId || !Number.isFinite(lastSeenMs)) continue;
      out.push({ deviceId: deviceId.trim(), lastSeenMs });
    }
    return out.filter((d) => d.deviceId);
  }

  /**
   * Count devices seen recently for a given lane.
   */
  async countLaneDevices(clientId: string, ttlMs: number = 1000 * 60 * 60 * 24 * 14): Promise<number> {
    const lane = clientId.trim();
    if (!lane) return 0;
    const key = this.laneDevicesZSetKey(lane);
    const nowMs = Date.now();
    const minScore = nowMs - ttlMs;
    const n: number = await this.kv.zcount(key, minScore, nowMs);
    return typeof n === 'number' && Number.isFinite(n) ? n : 0;
  }

  /**
   * List discovered lanes seen recently, newest first.
   * This list includes lanes that might not have an explicit scenario override yet.
   */
  async listDiscoveredLanes(limit: number = 50, ttlMs: number = 1000 * 60 * 60 * 24 * 14): Promise<string[]> {
    const detailed = await this.listDiscoveredLanesDetailed(limit, ttlMs);
    return detailed.map((d) => d.clientId);
  }

  /** Discovered lanes with last-seen timestamps (newest first). */
  async listDiscoveredLanesDetailed(
    limit: number = 50,
    ttlMs: number = 1000 * 60 * 60 * 24 * 14
  ): Promise<Array<{ clientId: string; lastSeenMs: number }>> {
    const nowMs = Date.now();
    const minScore = nowMs - ttlMs;
    const raw: string[] = await this.kv.zrevrangebyscore(
      this.laneLastSeenZSetKey,
      nowMs,
      minScore,
      'WITHSCORES',
      'LIMIT',
      0,
      limit
    );
    const out: Array<{ clientId: string; lastSeenMs: number }> = [];
    for (let i = 0; i < raw.length; i += 2) {
      const clientId = raw[i]?.trim();
      const score = raw[i + 1];
      const lastSeenMs = typeof score === 'string' ? Number(score) : NaN;
      if (!clientId || !Number.isFinite(lastSeenMs)) continue;
      out.push({ clientId, lastSeenMs });
    }
    return out;
  }

  private scenarioMetaRedisKey(scenario: string): string {
    return `${this.keyPrefix}:scenario_meta:${scenario.trim()}`;
  }

  async getScenarioMetaJson(scenario: string): Promise<{ locked?: boolean; updatedAt?: string } | null> {
    const raw = await this.kv.get(this.scenarioMetaRedisKey(scenario));
    if (raw === null || raw === '') return null;
    try {
      return JSON.parse(raw) as { locked?: boolean; updatedAt?: string };
    } catch {
      return null;
    }
  }

  async isScenarioLocked(scenario: string): Promise<boolean> {
    const m = await this.getScenarioMetaJson(scenario);
    return m?.locked === true;
  }

  /** One MGET for scenario lock flags (avoids N Redis round-trips on Settings). */
  async getScenarioLocks(scenarios: string[]): Promise<Record<string, boolean>> {
    const unique = [...new Set(scenarios.map((name) => name.trim()).filter(Boolean))];
    const result: Record<string, boolean> = {};
    for (const name of unique) result[name] = false;
    if (unique.length === 0) return result;
    const values: Array<string | null> = await this.kv.mget(
      unique.map((name) => this.scenarioMetaRedisKey(name))
    );
    for (let i = 0; i < unique.length; i++) {
      const raw = values[i];
      if (!raw) continue;
      try {
        const meta = JSON.parse(raw) as { locked?: boolean };
        result[unique[i]] = meta?.locked === true;
      } catch {
        // leave false
      }
    }
    return result;
  }

  async setScenarioLocked(scenario: string, locked: boolean): Promise<void> {
    const prev = (await this.getScenarioMetaJson(scenario)) || {};
    const payload = {
      ...prev,
      locked: locked === true,
      updatedAt: new Date().toISOString(),
    };
    await this.kv.set(this.scenarioMetaRedisKey(scenario), JSON.stringify(payload));
  }

  async close(): Promise<void> {
    await this.kv.close();
  }
}
