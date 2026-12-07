import { MockData, StoredRequest } from '../types';
import { mockPassesThroughToRealApi } from '../utils/mock-passthrough';
import { mockShouldBeIncludedInRequestMatch } from '../utils/mock-replay-mode';
import { CachedMockData, generateRequestKey, filterIgnoredQueryParams } from '../utils/mock-matcher';
import { DatabaseProvider, DatabaseProviderConfig, SaveMockOptions } from './types';

/** Default scenario bucket when none is specified for in-memory fixtures. */
export const MEMORY_PROVIDER_DEFAULT_SCENARIO = 'default';

/**
 * Options accepted under `databaseProvider.options` for {@link MemoryProvider}.
 */
export interface MemoryProviderOptions {
  /**
   * Fixtures for the active / default scenario.
   * Equivalent to seeding `scenarioFixtures[defaultScenario]`.
   */
  fixtures?: MockData[];
  /**
   * Scenario-keyed fixture sets (e.g. `{ default: [...], error: [...] }`).
   * Used by browser / Expo web preload and production RN bundles.
   */
  scenarioFixtures?: Record<string, MockData[]>;
  /**
   * Initial active scenario for lookups and bare {@link MemoryProvider.seed} calls.
   * Defaults to {@link MEMORY_PROVIDER_DEFAULT_SCENARIO}.
   */
  defaultScenario?: string;
}

/**
 * In-memory provider for React Native/Expo, browser, and other environments without filesystem access.
 * Stores mock data in memory — data is lost when the app restarts.
 *
 * Supports preloading fixtures via:
 * - `config.options.fixtures` array (loaded into the default/active scenario)
 * - `config.options.scenarioFixtures` map of scenario → fixtures
 * - `seed(fixtures, scenario?)` / `seedScenario(scenario, fixtures)` after construction
 */
export class MemoryProvider implements DatabaseProvider {
  /** scenario → (requestKey → mock) */
  private readonly scenarioStores: Map<string, Map<string, MockData>> = new Map();
  private activeScenario: string = MEMORY_PROVIDER_DEFAULT_SCENARIO;
  private mockCounter: number = 0;

  constructor(config: DatabaseProviderConfig) {
    const options = (config.options ?? {}) as MemoryProviderOptions;
    const defaultScenario = options.defaultScenario?.trim();
    if (defaultScenario) {
      this.activeScenario = defaultScenario;
    }

    if (options.scenarioFixtures && typeof options.scenarioFixtures === 'object') {
      for (const [scenario, fixtures] of Object.entries(options.scenarioFixtures)) {
        if (!Array.isArray(fixtures)) {
          continue;
        }
        this.seed(fixtures, scenario);
      }
    }

    if (Array.isArray(options.fixtures) && options.fixtures.length > 0) {
      this.seed(options.fixtures, this.activeScenario);
      console.log(
        `[Mockifyer] MemoryProvider preloaded ${options.fixtures.length} fixtures into scenario "${this.activeScenario}"`
      );
    }
  }

  initialize(): void {
    console.log(
      `[Mockifyer] MemoryProvider initialized (in-memory storage, scenario="${this.activeScenario}", ${this.size()} mocks loaded)`
    );
  }

  /**
   * Set the scenario used for {@link findExactMatch} / {@link save} when no explicit scenario is given.
   */
  setActiveScenario(scenario: string): void {
    const trimmed = String(scenario ?? '').trim();
    this.activeScenario = trimmed || MEMORY_PROVIDER_DEFAULT_SCENARIO;
  }

  /** Currently active scenario for lookups and default seeds. */
  getActiveScenario(): string {
    return this.activeScenario;
  }

  /** Scenario names that currently hold at least one fixture (plus the active scenario). */
  listScenarios(): string[] {
    const names = new Set<string>([this.activeScenario]);
    for (const [name, store] of this.scenarioStores.entries()) {
      if (store.size > 0) {
        names.add(name);
      }
    }
    return Array.from(names).sort();
  }

  private storeFor(scenario: string): Map<string, MockData> {
    const key = scenario.trim() || MEMORY_PROVIDER_DEFAULT_SCENARIO;
    let store = this.scenarioStores.get(key);
    if (!store) {
      store = new Map();
      this.scenarioStores.set(key, store);
    }
    return store;
  }

  /**
   * Preload mock fixtures into memory. Accepts the same JSON format as filesystem provider saves.
   *
   * @param fixtures - Mock payloads to store
   * @param scenario - Target scenario (defaults to the active scenario)
   *
   * @example
   * ```ts
   * import rates from './mock-data/default/api.frankfurter.dev/v1/latest.json';
   *
   * const provider = new MemoryProvider({ options: {} });
   * provider.seed([rates]);
   * provider.seed([errorRates], 'error');
   * ```
   */
  seed(fixtures: MockData[], scenario?: string): void {
    const targetScenario = (scenario?.trim() || this.activeScenario || MEMORY_PROVIDER_DEFAULT_SCENARIO);
    const store = this.storeFor(targetScenario);
    let loaded = 0;
    for (const mockData of fixtures) {
      if (!mockData || !mockData.request) {
        console.warn('[Mockifyer] MemoryProvider.seed: skipping invalid fixture (missing request)');
        continue;
      }
      const requestKey = generateRequestKey(mockData.request);
      store.set(requestKey, mockData);
      loaded++;
    }
    this.mockCounter += loaded;
    console.log(
      `[Mockifyer] MemoryProvider seeded ${loaded} fixtures into "${targetScenario}" (scenario total: ${store.size}, all: ${this.size()})`
    );
  }

  /**
   * Seed an entire scenario-keyed map (replaces fixtures for each named scenario; does not clear others).
   */
  seedScenarioMap(scenarioFixtures: Record<string, MockData[]>): void {
    for (const [scenario, fixtures] of Object.entries(scenarioFixtures)) {
      if (!Array.isArray(fixtures)) {
        continue;
      }
      const store = this.storeFor(scenario);
      this.mockCounter = Math.max(0, this.mockCounter - store.size);
      store.clear();
      this.seed(fixtures, scenario);
    }
  }

  /**
   * Convenience alias for `seed(fixtures, scenario)`.
   */
  seedScenario(scenario: string, fixtures: MockData[]): void {
    this.seed(fixtures, scenario);
  }

  save(mockData: MockData, options?: SaveMockOptions): void {
    const targetScenario =
      options?.scenario?.trim() || this.activeScenario || MEMORY_PROVIDER_DEFAULT_SCENARIO;
    const store = this.storeFor(targetScenario);
    const requestKey = generateRequestKey(mockData.request);
    store.set(requestKey, mockData);
    this.mockCounter++;
    console.log(
      `[Mockifyer] Saved mock to memory [${targetScenario}]: ${requestKey.substring(0, 100)}... (Total: ${this.mockCounter})`
    );
  }

  findExactMatch(
    request: StoredRequest,
    requestKey: string,
    options?: { 
      includePassthroughMocks?: boolean;
      matchingConfig?: { ignoreQueryParams?: string[]; originRelative?: boolean };
    }
  ): CachedMockData | undefined {
    const includePassthroughMocks = options?.includePassthroughMocks === true;
    const matchingConfig = options?.matchingConfig;
    const store = this.storeFor(this.activeScenario);
    
    // If we have matching config (originRelative or ignoreQueryParams), we need to check all mocks
    // and regenerate their keys with the same config to see if they match
    if (matchingConfig && (matchingConfig.originRelative || matchingConfig.ignoreQueryParams)) {
      const matches: Array<{ mockData: MockData; storedKey: string }> = [];
      for (const [storedKey, mockData] of store.entries()) {
        // Regenerate the mock's key with the matching config
        const mockKey = generateRequestKey(mockData.request, matchingConfig);
        if (mockKey === requestKey) {
          const filename = `memory/${this.activeScenario}/${storedKey.substring(0, 64)}.json`;
          if (!mockShouldBeIncludedInRequestMatch(mockData, { includePassthroughMocks, filename })) {
            continue;
          }
          matches.push({ mockData, storedKey });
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
        filename: `memory/${this.activeScenario}/${newest.storedKey.substring(0, 64)}.json`,
        filePath: `memory://${this.activeScenario}`,
      };
    }
    
    // No matching config, use direct key lookup (backward compatible)
    const mockData = store.get(requestKey);

    if (!mockData) {
      return undefined;
    }

    const filename = `memory/${this.activeScenario}/${requestKey.substring(0, 64)}.json`;
    if (!mockShouldBeIncludedInRequestMatch(mockData, { includePassthroughMocks, filename })) {
      return undefined;
    }

    return {
      mockData,
      filename,
      filePath: `memory://${this.activeScenario}`,
    };
  }

  findAllForSimilarMatch(
    request: StoredRequest,
    options?: { 
      ignoreQueryParams?: Array<string | RegExp>;
      queryParamsBehavior?: 'strict' | 'ignore';
    }
  ): CachedMockData[] {
    const results: CachedMockData[] = [];
    const store = this.storeFor(this.activeScenario);
    const queryBehavior = options?.queryParamsBehavior || 'strict';

    try {
      const requestUrl = new URL(request.url);
      const requestPath = requestUrl.pathname;
      const requestMethod = (request.method || 'GET').toUpperCase();
      
      // Merge URL search params with request.queryParams
      const rawRequestQueryParams: Record<string, string> = {};
      if (requestUrl.search) {
        const urlParams = new URLSearchParams(requestUrl.search);
        for (const [key, value] of urlParams.entries()) {
          rawRequestQueryParams[key] = value;
        }
      }
      if (request.queryParams) {
        for (const [key, value] of Object.entries(request.queryParams)) {
          if (value !== undefined && value !== null) {
            rawRequestQueryParams[key] = String(value);
          }
        }
      }
      
      // Apply ignoreQueryParams filter BEFORE conflict check
      const requestQueryParams = queryBehavior === 'ignore' 
        ? {} 
        : filterIgnoredQueryParams(rawRequestQueryParams, options?.ignoreQueryParams);

      for (const [key, mockData] of store.entries()) {
        try {
          const mockUrl = new URL(mockData.request.url);
          const mockPath = mockUrl.pathname;
          const mockMethod = (mockData.request.method || 'GET').toUpperCase();

          if (mockPath === requestPath && mockMethod === requestMethod) {
            if (!mockPassesThroughToRealApi(mockData)) {
              // Merge mock URL search params with mock queryParams
              const rawMockQueryParams: Record<string, string> = {};
              if (mockUrl.search) {
                const urlParams = new URLSearchParams(mockUrl.search);
                for (const [key, value] of urlParams.entries()) {
                  rawMockQueryParams[key] = value;
                }
              }
              if (mockData.request.queryParams) {
                for (const [key, value] of Object.entries(mockData.request.queryParams)) {
                  if (value !== undefined && value !== null) {
                    rawMockQueryParams[key] = String(value);
                  }
                }
              }
              
              // Apply ignoreQueryParams filter BEFORE conflict check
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
              if (conflictingParams) {
                continue;
              }
              
              results.push({
                mockData,
                filename: `memory/${this.activeScenario}/${key.substring(0, 64)}.json`,
                filePath: `memory://${this.activeScenario}`,
                // Store match score for sorting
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

  exists(requestKey: string): boolean {
    return this.storeFor(this.activeScenario).has(requestKey);
  }

  getAll(): MockData[] {
    const store = this.storeFor(this.activeScenario);
    return Array.from(store.values()).sort((a, b) => {
      const timeA = new Date(a.timestamp).getTime();
      const timeB = new Date(b.timestamp).getTime();
      return timeB - timeA;
    });
  }

  /**
   * Clear mocks for the active scenario only.
   */
  clear(): void {
    const store = this.storeFor(this.activeScenario);
    this.mockCounter = Math.max(0, this.mockCounter - store.size);
    store.clear();
    console.log(`[Mockifyer] MemoryProvider cleared scenario "${this.activeScenario}"`);
  }

  /**
   * Clear every scenario store.
   */
  clearAll(): void {
    this.scenarioStores.clear();
    this.mockCounter = 0;
    console.log('[Mockifyer] MemoryProvider cleared all mocks');
  }

  /**
   * Total mocks across all scenarios.
   */
  size(): number {
    let total = 0;
    for (const store of this.scenarioStores.values()) {
      total += store.size;
    }
    return total;
  }

  /** Number of mocks in the active scenario. */
  sizeActive(): number {
    return this.storeFor(this.activeScenario).size;
  }
}
