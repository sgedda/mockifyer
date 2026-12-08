import * as crypto from 'crypto';
import { MockData, StoredRequest } from '../types';
import { mockPassesThroughToRealApi } from '../utils/mock-passthrough';
import { mockShouldBeIncludedInRequestMatch } from '../utils/mock-replay-mode';
import { CachedMockData, generateRequestKey, filterIgnoredQueryParams } from '../utils/mock-matcher';
import { DatabaseProvider, DatabaseProviderConfig, SaveMockOptions } from './types';
import { getCurrentScenario, getScratchScenarioTtlSec, isScratchScenario } from '../utils/scenario';
import {
  buildMockPathCardinalitySegment,
  evaluateRedisMockWriteLimits,
  formatRedisMockWriteSkipMessage,
  getMaxMocksPerPathFromEnv,
  getMaxRequestsPerScenarioFromEnv,
  redisPathIndexKey,
} from '../utils/redis-mock-write-limits';
import { logger } from '../utils/logger';
import { resolveIoRedisClient } from '../utils/create-io-redis-client';
import { redisDel, redisMget } from '../utils/redis-cluster-ops';

function hashRequestKey(requestKey: string): string {
  return crypto.createHash('sha256').update(requestKey).digest('hex');
}

/**
 * Node-only: stores mocks in Redis. Keys are hashed (SHA-256) request keys; values are JSON {@link MockData}.
 * Requires optional dependency `ioredis` (`npm install ioredis`).
 *
 * - `config.path`: Redis URL (default `redis://127.0.0.1:6379` or `MOCKIFYER_REDIS_URL`)
 * - `config.options.mockDataPath`: same as main Mockifyer `mockDataPath` (for scenario isolation)
 * - `config.options.keyPrefix`: Redis key prefix (default `mockifyer:v1`)
 * - `config.options.getClientId`: optional live getter for the logical lane (mockifyer-fetch wires this when the lane can change at runtime)
 */
export class RedisProvider implements DatabaseProvider {
  /** ioredis client (optional peer dependency), resolved lazily for cluster auto-detect. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly clientPromise: Promise<any>;

  private readonly mockDataPath: string;

  private readonly keyPrefix: string;

  private readonly redisUrl: string;
  private readonly activeScenarioKey: string;
  private readonly useCentralizedScenario: boolean;
  /** When set (e.g. by mockifyer-fetch), called on each scenario/key resolution so lane can change at runtime. */
  private readonly getClientId?: () => string | undefined;
  /** Snapshot from `options.clientId` when no getter is provided. */
  private readonly staticClientId?: string;

  constructor(config: DatabaseProviderConfig) {
    this.redisUrl =
      config.path || (typeof process !== 'undefined' && process.env?.MOCKIFYER_REDIS_URL) || 'redis://127.0.0.1:6379';
    this.mockDataPath = (config.options?.mockDataPath as string) || '.';
    this.keyPrefix = (config.options?.keyPrefix as string) || 'mockifyer:v1';
    this.activeScenarioKey =
      (config.options?.activeScenarioKey as string) || `${this.keyPrefix}:active_scenario`;
    this.useCentralizedScenario = (config.options?.useCentralizedScenario as boolean) ?? true;
    const opts = config.options || {};
    this.getClientId = typeof opts.getClientId === 'function' ? (opts.getClientId as () => string | undefined) : undefined;
    this.staticClientId = (opts.clientId as string | undefined) || undefined;

    const maxRetries = (config.options?.maxRetriesPerRequest as number) ?? 3;
    const extraIo = (config.options?.redis as Record<string, unknown> | undefined) || {};
    this.clientPromise = resolveIoRedisClient(this.redisUrl, {
      maxRetriesPerRequest: maxRetries,
      ...extraIo,
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async redis(): Promise<any> {
    return this.clientPromise;
  }

  /** Current logical lane: live getter when configured, else static `options.clientId`. */
  private resolvedClientLane(): string | undefined {
    if (this.getClientId) {
      const v = this.getClientId();
      if (v != null && String(v).trim() !== '') {
        return String(v).trim();
      }
    }
    if (this.staticClientId != null && String(this.staticClientId).trim() !== '') {
      return String(this.staticClientId).trim();
    }
    return undefined;
  }

  private async scenarioKey(scenarioOverride?: string): Promise<string> {
    if (scenarioOverride) return scenarioOverride;
    const lane = this.resolvedClientLane();
    if (!this.useCentralizedScenario) return getCurrentScenario(this.mockDataPath, lane);

    // Per-client override (lane) takes precedence over centralized global scenario.
    if (lane) {
      const clientScenarioKey = `${this.keyPrefix}:client_scenario:${lane}`;
      const clientScenario = await (await this.redis()).get(clientScenarioKey);
      if (typeof clientScenario === 'string' && clientScenario.trim()) {
        return clientScenario.trim();
      }
    }

    const centralizedScenario = await (await this.redis()).get(this.activeScenarioKey);
    if (typeof centralizedScenario === 'string' && centralizedScenario.trim()) {
      return centralizedScenario.trim();
    }

    return getCurrentScenario(this.mockDataPath, lane);
  }

  private async indexKey(scenarioOverride?: string): Promise<string> {
    return `${this.keyPrefix}:index:${await this.scenarioKey(scenarioOverride)}`;
  }

  private async dataKey(hash: string, scenarioOverride?: string): Promise<string> {
    return `${this.keyPrefix}:mock:${await this.scenarioKey(scenarioOverride)}:${hash}`;
  }

  async initialize(): Promise<void> {
    await (await this.redis()).ping();
    const scenario = await this.scenarioKey();
    logger.info(`[RedisProvider] Connected; prefix=${this.keyPrefix} scenario=${scenario}`);
  }

  async save(mockData: MockData, _options?: SaveMockOptions): Promise<void> {
    const requestKey = generateRequestKey(mockData.request);
    const h = hashRequestKey(requestKey);
    const scenario = await this.scenarioKey();
    const key = `${this.keyPrefix}:mock:${scenario}:${h}`;
    const scenarioIndex = `${this.keyPrefix}:index:${scenario}`;
    const client = await this.redis();

    const hashAlreadyStored = (await client.exists(key)) === 1;
    const maxScenario = getMaxRequestsPerScenarioFromEnv();
    const maxPath = getMaxMocksPerPathFromEnv();
    const pathSegment = buildMockPathCardinalitySegment(
      mockData.request?.method,
      mockData.request?.url
    );
    const pathIndexKey =
      pathSegment != null ? redisPathIndexKey(this.keyPrefix, scenario, pathSegment) : null;

    let scenarioMockCount = 0;
    let pathMockCount = 0;
    let hashAlreadyOnPath = false;
    if (!hashAlreadyStored) {
      if (maxScenario != null) {
        scenarioMockCount = await client.scard(scenarioIndex);
      }
      if (maxPath != null && pathIndexKey) {
        pathMockCount = await client.scard(pathIndexKey);
        hashAlreadyOnPath = (await client.sismember(pathIndexKey, h)) === 1;
      }
      const decision = await evaluateRedisMockWriteLimits({
        hashAlreadyStored,
        scenarioMockCount,
        pathMockCount,
        hashAlreadyOnPath,
        maxScenario,
        maxPath: pathIndexKey ? maxPath : undefined,
        loadScenarioMembers:
          maxScenario != null ? () => client.smembers(scenarioIndex) : undefined,
        loadPathMembers:
          maxPath != null && pathIndexKey ? () => client.smembers(pathIndexKey) : undefined,
        membersAreLive: async (hashes: string[]) => {
          if (hashes.length === 0) return [];
          const keys = hashes.map((member: string) => `${this.keyPrefix}:mock:${scenario}:${member}`);
          const values = await redisMget(client, keys);
          return values.map((raw) => raw != null && raw !== '');
        },
        dropStale: async (kind, hashes) => {
          if (hashes.length === 0) return;
          if (kind === 'scenario') {
            await client.srem(scenarioIndex, ...hashes);
          } else if (pathIndexKey) {
            await client.srem(pathIndexKey, ...hashes);
          }
        },
      });
      if (!decision.allow) {
        logger.warn(
          formatRedisMockWriteSkipMessage(decision, {
            scenario,
            method: mockData.request?.method,
            url: mockData.request?.url,
          })
        );
        return;
      }
    }

    const payload = JSON.stringify(mockData);
    if (isScratchScenario(scenario)) {
      await client.set(key, payload, 'EX', getScratchScenarioTtlSec());
    } else {
      await client.set(key, payload);
    }
    await client.sadd(scenarioIndex, h);
    if (pathIndexKey) {
      await client.sadd(pathIndexKey, h);
    }
    logger.debug(`[RedisProvider] Saved mock ${h.slice(0, 12)}… (${payload.length} bytes)`);
  }

  async findExactMatch(
    _request: StoredRequest,
    requestKey: string,
    options?: { 
      includePassthroughMocks?: boolean;
      matchingConfig?: { ignoreQueryParams?: string[]; originRelative?: boolean };
    }
  ): Promise<CachedMockData | undefined> {
    const includePassthroughMocks = options?.includePassthroughMocks === true;
    const matchingConfig = options?.matchingConfig;
    
    // If we have matching config, we need to scan all mocks and regenerate keys
    if (matchingConfig && (matchingConfig.originRelative || matchingConfig.ignoreQueryParams)) {
      const scenarioIndex = await this.indexKey();
      const client = await this.redis();
      const members = await client.smembers(scenarioIndex);
      
      const matches: Array<{ mockData: MockData; h: string; dataKey: string }> = [];
      
      for (const h of members) {
        const dataKey = await this.dataKey(h);
        const raw = await client.get(dataKey);
        if (!raw) {
          continue;
        }
        
        const mockData = JSON.parse(raw) as MockData;
        // Regenerate the mock's key with the matching config
        const mockKey = generateRequestKey(mockData.request, matchingConfig);
        if (mockKey === requestKey) {
          const filename = `redis/${h}.json`;
          if (!mockShouldBeIncludedInRequestMatch(mockData, { includePassthroughMocks, filename })) {
            continue;
          }
          matches.push({ mockData, h, dataKey });
        }
      }
      
      // Return the newest match by timestamp
      if (matches.length === 0) {
        return undefined;
      }
      
      matches.sort((a, b) => {
        const timeA = new Date(a.mockData.timestamp).getTime();
        const timeB = new Date(b.mockData.timestamp).getTime();
        return timeB - timeA; // newest first
      });
      
      const newest = matches[0];
      return {
        mockData: newest.mockData,
        filename: `redis/${newest.h}.json`,
        filePath: `redis://${newest.dataKey}`,
      };
    }
    
    // No matching config, use direct hash lookup (backward compatible)
    const h = hashRequestKey(requestKey);
    const dataKey = await this.dataKey(h);
    const raw = await (await this.redis()).get(dataKey);
    if (!raw) {
      return undefined;
    }
    const mockData = JSON.parse(raw) as MockData;
    const filename = `redis/${h}.json`;
    if (!mockShouldBeIncludedInRequestMatch(mockData, { includePassthroughMocks, filename })) {
      return undefined;
    }
    return {
      mockData,
      filename,
      filePath: `redis://${dataKey}`,
    };
  }

  async findAllForSimilarMatch(
    request: StoredRequest,
    options?: { 
      ignoreQueryParams?: Array<string | RegExp>;
      queryParamsBehavior?: 'strict' | 'ignore';
    }
  ): Promise<CachedMockData[]> {
    const results: CachedMockData[] = [];
    const queryBehavior = options?.queryParamsBehavior || 'strict';
    
    try {
      const requestUrl = new URL(request.url);
      const requestPath = requestUrl.pathname;
      const requestMethod = (request.method || 'GET').toUpperCase();

      const scenarioIndex = await this.indexKey();
      const client = await this.redis();
      const members = await client.smembers(scenarioIndex);
      if (members.length === 0) {
        return [];
      }

      const keys = await Promise.all(members.map((h: string) => this.dataKey(h)));
      const values = await redisMget(client, keys);

      // Prepare request query params with filter applied BEFORE conflict check
      const rawRequestQueryParams = request.queryParams || {};
      const requestQueryParams = queryBehavior === 'ignore' 
        ? {} 
        : filterIgnoredQueryParams(rawRequestQueryParams, options?.ignoreQueryParams);

      for (let i = 0; i < members.length; i++) {
        const raw = values[i];
        if (!raw) continue;
        try {
          const mockData = JSON.parse(raw) as MockData;
          const mockUrl = new URL(mockData.request.url);
          const mockPath = mockUrl.pathname;
          const mockMethod = (mockData.request.method || 'GET').toUpperCase();
          if (mockPath === requestPath && mockMethod === requestMethod) {
            if (mockPassesThroughToRealApi(mockData)) {
              continue;
            }
            
            // Apply ignoreQueryParams filter BEFORE conflict check
            const rawMockQueryParams = mockData.request.queryParams || {};
            const mockQueryParams = queryBehavior === 'ignore' 
              ? {} 
              : filterIgnoredQueryParams(rawMockQueryParams, options?.ignoreQueryParams);
            
            // Calculate query param match score
            let matchingParams = 0;
            let conflictingParams = false;
            
            // Check for conflicting params (same key, different value)
            for (const [key, value] of Object.entries(requestQueryParams)) {
              if (key in mockQueryParams) {
                if (String(mockQueryParams[key]) === String(value)) {
                  matchingParams++;
                } else {
                  conflictingParams = true;
                  break;
                }
              }
            }
            
            // Skip candidates with conflicting query params
            if (!conflictingParams) {
              const h = members[i];
              results.push({
                mockData,
                filename: `redis/${h}.json`,
                filePath: `redis://${keys[i]}`,
                matchScore: matchingParams,
              } as CachedMockData & { matchScore: number });
            }
          }
        } catch {
          continue;
        }
      }
    } catch {
      return [];
    }

    // Sort by match score (descending), then by timestamp (newest first)
    return results.sort((a, b) => {
      const scoreA = (a as CachedMockData & { matchScore?: number }).matchScore || 0;
      const scoreB = (b as CachedMockData & { matchScore?: number }).matchScore || 0;
      
      if (scoreB !== scoreA) {
        return scoreB - scoreA;
      }
      
      const timeA = new Date(a.mockData.timestamp).getTime();
      const timeB = new Date(b.mockData.timestamp).getTime();
      return timeB - timeA;
    });
  }

  async exists(requestKey: string): Promise<boolean> {
    const h = hashRequestKey(requestKey);
    const dataKey = await this.dataKey(h);
    const n = await (await this.redis()).exists(dataKey);
    return n === 1;
  }

  async getAll(): Promise<MockData[]> {
    const scenarioIndex = await this.indexKey();
    const client = await this.redis();
    const members = await client.smembers(scenarioIndex);
    if (members.length === 0) {
      return [];
    }
    const keys = await Promise.all(members.map((h: string) => this.dataKey(h)));
    const values = await redisMget(client, keys);
    const out: MockData[] = [];
    for (const raw of values) {
      if (!raw) continue;
      try {
        out.push(JSON.parse(raw) as MockData);
      } catch {
        continue;
      }
    }
    return out.sort((a, b) => {
      const timeA = new Date(a.timestamp).getTime();
      const timeB = new Date(b.timestamp).getTime();
      return timeB - timeA;
    });
  }

  async close(): Promise<void> {
    await (await this.redis()).quit();
  }

  async clearAll(): Promise<void> {
    const scenario = await this.scenarioKey();
    const scenarioIndex = await this.indexKey(scenario);
    const client = await this.redis();
    const members = await client.smembers(scenarioIndex);
    if (members.length > 0) {
      const keys = await Promise.all(members.map((h: string) => this.dataKey(h, scenario)));
      await redisDel(client, keys);
    }
    await client.del(scenarioIndex);
    logger.info(`[RedisProvider] Cleared scenario ${scenario}`);
  }
}
