import * as crypto from 'crypto';
import {
  buildNetworkEvent,
  NETWORK_LOG_DEFAULT_MAX_EVENTS,
  NETWORK_LOG_DEFAULT_TTL_SEC,
  NETWORK_LOG_STORE_MAX_EVENT_BYTES,
  NETWORK_LOG_STORE_MAX_LIST_BYTES,
  parseNetworkLogIntEnv,
  ResilientIoRedisClient,
  type NetworkEvent,
} from '@sgedda/mockifyer-core';
import type { DashboardContextConfig } from './dashboard-context';
import {
  buildDashboardRedisClientOptions,
  resolveDashboardSqlitePath,
} from './create-dashboard-mock-store';
import { createSharedStoreCache } from './shared-store-cache';

/**
 * Keep authorization and the request body preview so the live stream can rebuild curl.
 * Response body previews, refs, and truncation flags are stored only when the scenario
 * enables `captureBodies`. A preview already on the incoming hop is not enough — the
 * filesystem ring used to keep it, so turning Bodies off still showed the payload.
 * Query secrets in the URL are still masked by {@link buildNetworkEvent}.
 * Request headers are never truncated. Over the ring budget, body previews shrink
 * and response headers are dropped first.
 */
function buildStoredNetworkEvent(
  partial: Omit<NetworkEvent, 'id' | 'timestamp' | 'scenario'> & {
    id?: string;
    timestamp?: string;
    scenario: string;
  },
  captureBodiesConfig: boolean
): NetworkEvent {
  const responseBody = captureBodiesConfig
    ? {}
    : {
        responseBodyPreview: undefined,
        responseBodyRef: undefined,
        responseBodyTruncated: undefined,
      };
  return buildNetworkEvent(
    { ...partial, ...responseBody },
    {
      captureBodies: captureBodiesConfig || Boolean(partial.requestBodyPreview),
      redactSensitiveHeaders: false,
      maxEventBytes: NETWORK_LOG_STORE_MAX_EVENT_BYTES,
    }
  );
}

/** Newest-first trim by count and approximate JSON payload bytes. */
function trimNewestFirst(
  events: NetworkEvent[],
  maxCount: number,
  maxBytes: number
): NetworkEvent[] {
  const kept: NetworkEvent[] = [];
  let used = 0;
  for (const event of events) {
    if (kept.length >= maxCount) break;
    const size = Buffer.byteLength(JSON.stringify(event), 'utf8');
    if (kept.length > 0 && used + size > maxBytes) break;
    kept.push(event);
    used += size;
  }
  return kept;
}

/** How many oldest rows one append may drop. Traffic drains a full list across requests. */
const REDIS_LIST_TRIM_POPS_PER_APPEND = 64;

/**
 * `LRANGE` on an `LPUSH` list is newest-first. `RPUSH` those payloads in the
 * same order so index 0 stays the newest hop.
 *
 * Pushing from the tail reverses the list. A limited read then returns the
 * oldest hops, and the next `LTRIM` / `RPOP` drops the recent ones.
 */
export function payloadsForRedisRpushNewestFirst(keptNewestFirst: readonly string[]): readonly string[] {
  return keptNewestFirst;
}

/**
 * Drop oldest list entries until Redis `MEMORY USAGE` is within `maxBytes`.
 * No-op when the command is unavailable. Existing fat rows shrink on the next appends.
 */
async function trimRedisListToByteBudget(
  redis: {
    call: (command: string, ...args: string[]) => Promise<unknown>;
    rpop: (key: string) => Promise<string | null>;
  },
  listKey: string,
  maxBytes: number,
  maxPops: number
): Promise<void> {
  if (maxBytes <= 0 || maxPops <= 0) return;
  for (let i = 0; i < maxPops; i++) {
    let usage: unknown;
    try {
      usage = await redis.call('MEMORY', 'USAGE', listKey);
    } catch {
      return;
    }
    const bytes = typeof usage === 'number' ? usage : Number(usage);
    if (!Number.isFinite(bytes) || bytes <= maxBytes) return;
    const removed = await redis.rpop(listKey);
    if (removed == null) return;
  }
}

export interface NetworkLogScenarioConfig {
  enabled: boolean;
  captureBodies: boolean;
  updatedAt: string;
}

export interface NetworkLogListOptions {
  scenario: string;
  clientId?: string;
  limit?: number;
  /** ISO-8601 timestamp — return events strictly after this instant. */
  since?: string;
  /**
   * Extra scenario buckets to merge into the result (newest-first, deduped by id).
   * Used so the Network page can show client-lane traffic alongside the header scenario.
   */
  additionalScenarios?: string[];
}

export interface NetworkLogStore {
  getConfig(scenario: string): Promise<NetworkLogScenarioConfig>;
  setConfig(scenario: string, patch: Partial<Pick<NetworkLogScenarioConfig, 'enabled' | 'captureBodies'>>): Promise<NetworkLogScenarioConfig>;
  append(scenario: string, partial: Omit<NetworkEvent, 'id' | 'timestamp' | 'scenario'> & { id?: string; timestamp?: string }): Promise<NetworkEvent | null>;
  list(options: NetworkLogListOptions): Promise<{ events: NetworkEvent[]; ephemeral: boolean }>;
  clear(options: { scenario: string; clientId?: string }): Promise<number>;
  close(): Promise<void>;
}

function defaultConfig(): NetworkLogScenarioConfig {
  return {
    enabled: true,
    captureBodies: false,
    updatedAt: new Date().toISOString(),
  };
}

function maxEvents(): number {
  return parseNetworkLogIntEnv(process.env.MOCKIFYER_NETWORK_LOG_MAX_EVENTS, NETWORK_LOG_DEFAULT_MAX_EVENTS);
}

function ttlSec(): number {
  return parseNetworkLogIntEnv(process.env.MOCKIFYER_NETWORK_LOG_TTL_SEC, NETWORK_LOG_DEFAULT_TTL_SEC);
}

function maxListBytes(): number {
  return parseNetworkLogIntEnv(
    process.env.MOCKIFYER_NETWORK_LOG_MAX_LIST_BYTES,
    NETWORK_LOG_STORE_MAX_LIST_BYTES
  );
}

function filterSince(events: NetworkEvent[], since?: string): NetworkEvent[] {
  if (!since) return events;
  const sinceMs = Date.parse(since);
  if (!Number.isFinite(sinceMs)) return events;
  return events.filter((e) => Date.parse(e.timestamp) > sinceMs);
}

function filterClient(events: NetworkEvent[], clientId?: string): NetworkEvent[] {
  if (!clientId?.trim()) return events;
  const lane = clientId.trim();
  return events.filter((e) => (e.clientId ?? '') === lane);
}

function mergeNetworkEventBatches(
  batches: NetworkEvent[][],
  options: { clientId?: string; since?: string; limit: number }
): NetworkEvent[] {
  const byId = new Map<string, NetworkEvent>();
  for (const batch of batches) {
    for (const event of batch) {
      if (!byId.has(event.id)) {
        byId.set(event.id, event);
      }
    }
  }
  let events = [...byId.values()];
  events.sort((a, b) => {
    const delta = Date.parse(b.timestamp) - Date.parse(a.timestamp);
    if (delta !== 0) return delta;
    return b.id.localeCompare(a.id);
  });
  events = filterClient(events, options.clientId);
  events = filterSince(events, options.since);
  return events.slice(0, options.limit);
}

function uniqueAdditionalScenarios(primary: string, additional?: string[]): string[] {
  const primaryKey = primary.trim() || 'default';
  const seen = new Set<string>([primaryKey]);
  const out: string[] = [];
  for (const raw of additional ?? []) {
    const key = (typeof raw === 'string' ? raw.trim() : '') || 'default';
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

class MemoryNetworkLogStore implements NetworkLogStore {
  private readonly buffers = new Map<string, NetworkEvent[]>();
  private readonly configs = new Map<string, NetworkLogScenarioConfig>();
  private readonly max = maxEvents();

  private bufferKey(scenario: string): string {
    return scenario.trim() || 'default';
  }

  async getConfig(scenario: string): Promise<NetworkLogScenarioConfig> {
    return this.configs.get(this.bufferKey(scenario)) ?? defaultConfig();
  }

  async setConfig(
    scenario: string,
    patch: Partial<Pick<NetworkLogScenarioConfig, 'enabled' | 'captureBodies'>>
  ): Promise<NetworkLogScenarioConfig> {
    const key = this.bufferKey(scenario);
    const prev = this.configs.get(key) ?? defaultConfig();
    const next: NetworkLogScenarioConfig = {
      enabled: patch.enabled ?? prev.enabled,
      captureBodies: patch.captureBodies ?? prev.captureBodies,
      updatedAt: new Date().toISOString(),
    };
    this.configs.set(key, next);
    return next;
  }

  async append(
    scenario: string,
    partial: Omit<NetworkEvent, 'id' | 'timestamp' | 'scenario'> & { id?: string; timestamp?: string }
  ): Promise<NetworkEvent | null> {
    const cfg = await this.getConfig(scenario);
    if (!cfg.enabled) return null;

    const event = buildStoredNetworkEvent(
      { ...partial, scenario: this.bufferKey(scenario) },
      cfg.captureBodies
    );

    const key = this.bufferKey(scenario);
    const buf = this.buffers.get(key) ?? [];
    buf.unshift(event);
    this.buffers.set(key, trimNewestFirst(buf, this.max, maxListBytes()));
    return event;
  }

  async list(options: NetworkLogListOptions): Promise<{ events: NetworkEvent[]; ephemeral: boolean }> {
    const limit = Math.min(Math.max(options.limit ?? 200, 1), this.max);
    const primary = this.bufferKey(options.scenario);
    const extras = uniqueAdditionalScenarios(primary, options.additionalScenarios);
    if (extras.length === 0) {
      // Preserve LIFO buffer order when listing a single scenario.
      let events = [...(this.buffers.get(primary) ?? [])];
      events = filterClient(events, options.clientId);
      events = filterSince(events, options.since);
      return { events: events.slice(0, limit), ephemeral: true };
    }
    const batches = [
      [...(this.buffers.get(primary) ?? [])],
      ...extras.map((sc) => [...(this.buffers.get(sc) ?? [])]),
    ];
    return {
      events: mergeNetworkEventBatches(batches, {
        clientId: options.clientId,
        since: options.since,
        limit,
      }),
      ephemeral: true,
    };
  }

  async clear(options: { scenario: string; clientId?: string }): Promise<number> {
    const key = this.bufferKey(options.scenario);
    const buf = this.buffers.get(key) ?? [];
    if (!options.clientId?.trim()) {
      const n = buf.length;
      this.buffers.set(key, []);
      return n;
    }
    const lane = options.clientId.trim();
    const kept = buf.filter((e) => (e.clientId ?? '') !== lane);
    const removed = buf.length - kept.length;
    this.buffers.set(key, kept);
    return removed;
  }

  async close(): Promise<void> {
    // no-op
  }
}

class RedisNetworkLogStore implements NetworkLogStore {
  private readonly holder: ResilientIoRedisClient;
  private readonly keyPrefix: string;
  private readonly max = maxEvents();
  private readonly ttl = ttlSec();

  constructor(redisUrl: string, keyPrefix?: string, redisOptions?: Record<string, unknown>) {
    this.keyPrefix = keyPrefix || 'mockifyer:v1';
    this.holder = new ResilientIoRedisClient(redisUrl, {
      maxRetriesPerRequest: 3,
      ...(redisOptions || {}),
    });
  }

  private eventsKey(scenario: string): string {
    return `${this.keyPrefix}:network_events:${scenario.trim() || 'default'}`;
  }

  private configKey(scenario: string): string {
    return `${this.keyPrefix}:network_log_config:${scenario.trim() || 'default'}`;
  }

  async getConfig(scenario: string): Promise<NetworkLogScenarioConfig> {
    const raw = await this.holder.run((redis) => redis.get(this.configKey(scenario)));
    if (!raw || typeof raw !== 'string') return defaultConfig();
    try {
      const o = JSON.parse(raw);
      return {
        enabled: o.enabled !== false,
        captureBodies: o.captureBodies === true,
        updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : new Date().toISOString(),
      };
    } catch {
      return defaultConfig();
    }
  }

  async setConfig(
    scenario: string,
    patch: Partial<Pick<NetworkLogScenarioConfig, 'enabled' | 'captureBodies'>>
  ): Promise<NetworkLogScenarioConfig> {
    const prev = await this.getConfig(scenario);
    const next: NetworkLogScenarioConfig = {
      enabled: patch.enabled ?? prev.enabled,
      captureBodies: patch.captureBodies ?? prev.captureBodies,
      updatedAt: new Date().toISOString(),
    };
    await this.holder.run((redis) => redis.set(this.configKey(scenario), JSON.stringify(next)));
    return next;
  }

  async append(
    scenario: string,
    partial: Omit<NetworkEvent, 'id' | 'timestamp' | 'scenario'> & { id?: string; timestamp?: string }
  ): Promise<NetworkEvent | null> {
    const cfg = await this.getConfig(scenario);
    if (!cfg.enabled) return null;

    const event = buildStoredNetworkEvent(
      { ...partial, scenario: scenario.trim() || 'default' },
      cfg.captureBodies
    );

    const listKey = this.eventsKey(scenario);
    const payload = JSON.stringify(event);
    const listBudget = maxListBytes();
    await this.holder.run(async (redis) => {
      await redis
        .multi()
        .lpush(listKey, payload)
        .ltrim(listKey, 0, this.max - 1)
        .expire(listKey, this.ttl)
        .exec();
      await trimRedisListToByteBudget(redis, listKey, listBudget, REDIS_LIST_TRIM_POPS_PER_APPEND);
    });

    return event;
  }

  private async loadScenarioEvents(scenario: string): Promise<NetworkEvent[]> {
    const raw: string[] = await this.holder.run((redis) =>
      redis.lrange(this.eventsKey(scenario), 0, this.max - 1)
    );
    const events: NetworkEvent[] = [];
    for (const line of raw) {
      try {
        events.push(JSON.parse(line) as NetworkEvent);
      } catch {
        // skip corrupt entries
      }
    }
    return events;
  }

  async list(options: NetworkLogListOptions): Promise<{ events: NetworkEvent[]; ephemeral: boolean }> {
    const limit = Math.min(Math.max(options.limit ?? 200, 1), this.max);
    const primary = options.scenario.trim() || 'default';
    const extras = uniqueAdditionalScenarios(primary, options.additionalScenarios);
    if (extras.length === 0) {
      let events = await this.loadScenarioEvents(primary);
      events = filterClient(events, options.clientId);
      events = filterSince(events, options.since);
      return { events: events.slice(0, limit), ephemeral: false };
    }
    const batches = await Promise.all([
      this.loadScenarioEvents(primary),
      ...extras.map((sc) => this.loadScenarioEvents(sc)),
    ]);
    return {
      events: mergeNetworkEventBatches(batches, {
        clientId: options.clientId,
        since: options.since,
        limit,
      }),
      ephemeral: false,
    };
  }

  async clear(options: { scenario: string; clientId?: string }): Promise<number> {
    const listKey = this.eventsKey(options.scenario);
    if (!options.clientId?.trim()) {
      return this.holder.run(async (redis) => {
        const len = await redis.llen(listKey);
        await redis.del(listKey);
        return typeof len === 'number' ? len : 0;
      });
    }

    const lane = options.clientId.trim();
    return this.holder.run(async (redis) => {
      const raw: string[] = await redis.lrange(listKey, 0, -1);
      const kept: string[] = [];
      let removed = 0;
      for (const line of raw) {
        try {
          const ev = JSON.parse(line) as NetworkEvent;
          if ((ev.clientId ?? '') === lane) {
            removed += 1;
          } else {
            kept.push(line);
          }
        } catch {
          kept.push(line);
        }
      }
      if (removed === 0) return 0;
      const pipe = redis.pipeline();
      pipe.del(listKey);
      if (kept.length > 0) {
        for (const line of payloadsForRedisRpushNewestFirst(kept)) {
          pipe.rpush(listKey, line);
        }
        pipe.expire(listKey, this.ttl);
      }
      await pipe.exec();
      return removed;
    });
  }

  async close(): Promise<void> {
    await this.holder.close();
  }
}

/** Process-wide ephemeral store for filesystem dashboard provider. */
const memorySingleton = new MemoryNetworkLogStore();

class SqliteNetworkLogStore implements NetworkLogStore {
  private readonly db: any;
  private readonly keyPrefix: string;
  private readonly max = maxEvents();
  private readonly ttl = ttlSec();

  constructor(dbPath: string, keyPrefix?: string) {
    let Database: any;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      Database = require(/* webpackIgnore: true */ 'better-sqlite3');
    } catch {
      throw new Error(
        "Network log SQLite store requires optional dependency 'better-sqlite3'. Install it in the dashboard package."
      );
    }
    this.keyPrefix = keyPrefix || 'mockifyer:v1';
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS network_log_config (
        scenario TEXT PRIMARY KEY NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS network_log_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scenario TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_network_log_scenario ON network_log_events(scenario, id DESC);
    `);
  }

  private eventsKey(scenario: string): string {
    return scenario.trim() || 'default';
  }

  async getConfig(scenario: string): Promise<NetworkLogScenarioConfig> {
    const row = this.db
      .prepare(`SELECT json FROM network_log_config WHERE scenario = ?`)
      .get(this.eventsKey(scenario)) as { json: string } | undefined;
    if (!row?.json) return defaultConfig();
    try {
      const o = JSON.parse(row.json);
      return {
        enabled: o.enabled !== false,
        captureBodies: o.captureBodies === true,
        updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : new Date().toISOString(),
      };
    } catch {
      return defaultConfig();
    }
  }

  async setConfig(
    scenario: string,
    patch: Partial<Pick<NetworkLogScenarioConfig, 'enabled' | 'captureBodies'>>
  ): Promise<NetworkLogScenarioConfig> {
    const prev = await this.getConfig(scenario);
    const next: NetworkLogScenarioConfig = {
      enabled: patch.enabled ?? prev.enabled,
      captureBodies: patch.captureBodies ?? prev.captureBodies,
      updatedAt: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO network_log_config (scenario, json) VALUES (?, ?)
         ON CONFLICT(scenario) DO UPDATE SET json = excluded.json`
      )
      .run(this.eventsKey(scenario), JSON.stringify(next));
    return next;
  }

  async append(
    scenario: string,
    partial: Omit<NetworkEvent, 'id' | 'timestamp' | 'scenario'> & { id?: string; timestamp?: string }
  ): Promise<NetworkEvent | null> {
    const cfg = await this.getConfig(scenario);
    if (!cfg.enabled) return null;

    const event = buildStoredNetworkEvent(
      { ...partial, scenario: this.eventsKey(scenario) },
      cfg.captureBodies
    );

    const now = Date.now();
    const minTs = now - this.ttl * 1000;
    const sc = this.eventsKey(scenario);
    const insert = this.db.prepare(
      `INSERT INTO network_log_events (scenario, payload, created_at) VALUES (?, ?, ?)`
    );
    const purge = this.db.prepare(
      `DELETE FROM network_log_events WHERE scenario = ? AND created_at < ?`
    );
    const trim = this.db.prepare(
      `DELETE FROM network_log_events WHERE scenario = ? AND id NOT IN (
         SELECT id FROM network_log_events WHERE scenario = ? ORDER BY id DESC LIMIT ?
       )`
    );
    const listBudget = maxListBytes();
    const oversized = this.db.prepare(
      `SELECT id, length(cast(payload as blob)) AS n
       FROM network_log_events WHERE scenario = ? ORDER BY id DESC`
    );
    const dropOne = this.db.prepare(`DELETE FROM network_log_events WHERE id = ?`);
    const run = this.db.transaction(() => {
      purge.run(sc, minTs);
      insert.run(sc, JSON.stringify(event), now);
      trim.run(sc, sc, this.max);
      const rows = oversized.all(sc) as Array<{ id: number; n: number }>;
      let used = 0;
      for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        const size = typeof row.n === 'number' ? row.n : 0;
        if (index > 0 && used + size > listBudget) {
          for (let drop = index; drop < rows.length; drop++) {
            dropOne.run(rows[drop].id);
          }
          break;
        }
        used += size;
      }
    });
    run();
    return event;
  }

  private loadScenarioEvents(scenario: string): NetworkEvent[] {
    const sc = this.eventsKey(scenario);
    const minTs = Date.now() - this.ttl * 1000;
    const rows = this.db
      .prepare(
        `SELECT payload FROM network_log_events
         WHERE scenario = ? AND created_at >= ?
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(sc, minTs, this.max) as Array<{ payload: string }>;

    const events: NetworkEvent[] = [];
    for (const row of rows) {
      try {
        events.push(JSON.parse(row.payload) as NetworkEvent);
      } catch {
        // skip
      }
    }
    return events;
  }

  async list(options: NetworkLogListOptions): Promise<{ events: NetworkEvent[]; ephemeral: boolean }> {
    const limit = Math.min(Math.max(options.limit ?? 200, 1), this.max);
    const primary = this.eventsKey(options.scenario);
    const extras = uniqueAdditionalScenarios(primary, options.additionalScenarios);
    if (extras.length === 0) {
      let events = this.loadScenarioEvents(primary);
      events = filterClient(events, options.clientId);
      events = filterSince(events, options.since);
      return { events: events.slice(0, limit), ephemeral: false };
    }
    const batches = [
      this.loadScenarioEvents(primary),
      ...extras.map((sc) => this.loadScenarioEvents(sc)),
    ];
    return {
      events: mergeNetworkEventBatches(batches, {
        clientId: options.clientId,
        since: options.since,
        limit,
      }),
      ephemeral: false,
    };
  }

  async clear(options: { scenario: string; clientId?: string }): Promise<number> {
    const sc = this.eventsKey(options.scenario);
    if (!options.clientId?.trim()) {
      const count = this.db
        .prepare(`SELECT COUNT(*) AS c FROM network_log_events WHERE scenario = ?`)
        .get(sc) as { c: number };
      this.db.prepare(`DELETE FROM network_log_events WHERE scenario = ?`).run(sc);
      return count?.c ?? 0;
    }

    const lane = options.clientId.trim();
    const rows = this.db
      .prepare(`SELECT id, payload FROM network_log_events WHERE scenario = ?`)
      .all(sc) as Array<{ id: number; payload: string }>;
    const del = this.db.prepare(`DELETE FROM network_log_events WHERE id = ?`);
    let removed = 0;
    const run = this.db.transaction(() => {
      for (const row of rows) {
        try {
          const ev = JSON.parse(row.payload) as NetworkEvent;
          if ((ev.clientId ?? '') === lane) {
            del.run(row.id);
            removed += 1;
          }
        } catch {
          // keep
        }
      }
    });
    run();
    return removed;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

const networkLogStoreCache = createSharedStoreCache<NetworkLogStore>();

/**
 * Process-wide network log store for the dashboard provider.
 * Redis/SQLite stores are cached per connection settings: the proxy logs every hop,
 * and opening a client per request adds a connect round trip to each proxied call.
 */
export function createNetworkLogStore(config: DashboardContextConfig): NetworkLogStore {
  if (config.provider === 'redis') {
    const redisUrl = config.redisUrl || process.env.MOCKIFYER_REDIS_URL || '';
    if (!redisUrl) {
      throw new Error('Redis provider requires redisUrl or MOCKIFYER_REDIS_URL');
    }
    const redisOptions = buildDashboardRedisClientOptions(config);
    const cluster = redisOptions?.cluster;
    const key = `redis:${redisUrl}:${cluster ?? 'auto'}:${config.keyPrefix || ''}`;
    return networkLogStoreCache.getOrCreate(
      key,
      () => new RedisNetworkLogStore(redisUrl, config.keyPrefix, redisOptions)
    );
  }
  if (config.provider === 'sqlite') {
    const dataPath = config.mockDataPath || process.env.MOCKIFYER_PATH || './mock-data';
    const dbPath = resolveDashboardSqlitePath(dataPath, config);
    return networkLogStoreCache.getOrCreate(
      `sqlite:${dbPath}:${config.keyPrefix || ''}`,
      () => new SqliteNetworkLogStore(dbPath, config.keyPrefix)
    );
  }
  return memorySingleton;
}

/** Close cached Redis/SQLite network log stores (tests / process shutdown). */
export async function closeCachedNetworkLogStores(): Promise<void> {
  await networkLogStoreCache.closeAll();
}

export function newRequestId(): string {
  return crypto.randomUUID();
}
