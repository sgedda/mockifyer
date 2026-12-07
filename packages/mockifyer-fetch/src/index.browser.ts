/**
 * Browser entry for mockifyer-fetch.
 * Avoids statically loading Node built-ins by not re-exporting the full main index barrel.
 */

import type {
  MockifyerConfig,
  MockData,
  StoredRequest,
  StoredResponse,
  HTTPClient,
  HTTPResponse,
  DatabaseProvider,
  DatabaseProviderConfig,
} from '@sgedda/mockifyer-core';

export type {
  MockifyerConfig,
  MockData,
  StoredRequest,
  StoredResponse,
  HTTPClient,
  HTTPResponse,
  DatabaseProvider,
  DatabaseProviderConfig,
};

export {
  MemoryProvider,
  createProvider,
  setScenarioLaunchOverride,
  getCurrentScenario,
  resetScenario,
  getScenarioLaunchOverride,
} from '@sgedda/mockifyer-core';

export { FetchHTTPClient } from './clients/fetch-client';
import { bodyInitForFetchResponse } from './utils/fetch-response-body';
export { bodyInitForFetchResponse };
export { resolvePatchedFetchRequest } from './utils/resolve-patched-fetch-request';

export {
  canUseDashboardRedisProxy,
  canUseDashboardCentralProxy,
} from './utils/dashboard-redis-health';

import { MockifyerClass } from './mockifyer-class';
import { nodeCapabilities } from './node-capabilities.browser';
import { resolvePatchedFetchRequest } from './utils/resolve-patched-fetch-request';

export {
  setupMockifyerForWeb,
  isMockifyerWebActive,
  type SetupMockifyerForWebOptions,
  type SetupMockifyerForWebResult,
  type MockifyerWebInstance,
  type WebMockFixtures,
} from './web';

export interface MockifyerInstance extends HTTPClient {
  reloadMockData: (syncFromProject?: boolean) => Promise<void>;
  clearStaleCacheEntries: () => number;
  clearAllMocks: () => Promise<void>;
  setClientId: (lane: string) => void;
  getClientId: () => string | undefined;
  setRecordMode: (enabled: boolean) => void;
  isRecordMode: () => boolean;
  setRecordResponses: (enabled: boolean) => void;
  isRecordResponses: () => boolean;
  enableMockifyer: () => void;
  disableMockifyer: () => void;
  isMockifyerEnabled: () => boolean;
}

/**
 * Setup Mockifyer for browser/web with in-memory provider.
 *
 * Prefer {@link setupMockifyerForWeb} when you need scenario-keyed fixtures,
 * `mocksUrl` preload, or an explicit web-oriented API.
 *
 * **Browser-specific constraints:**
 * - Only `memory` provider is supported (filesystem/redis/sqlite need Node.js)
 * - Preload fixtures via `databaseProvider.options.fixtures` or `scenarioFixtures`
 *
 * @example
 * ```ts
 * import { setupMockifyer } from '@sgedda/mockifyer-fetch';
 * import rates from './mock-data/api.frankfurter.dev/v1/latest.json';
 *
 * const mockifyer = setupMockifyer({
 *   mockDataPath: './mock-data',
 *   databaseProvider: {
 *     type: 'memory',
 *     options: {
 *       fixtures: [rates]
 *     }
 *   },
 *   recordMode: false,
 *   failOnMissingMock: true,
 *   useGlobalFetch: true
 * });
 * ```
 */
export function setupMockifyer(config: MockifyerConfig): MockifyerInstance {
  if (config.databaseProvider && config.databaseProvider.type && config.databaseProvider.type !== 'memory') {
    throw new Error(
      `[Mockifyer Browser] Provider '${config.databaseProvider.type}' requires Node.js (fs/path/crypto). ` +
        `Use databaseProvider: { type: 'memory', options: { fixtures: [...] } } in browser builds.`
    );
  }

  if (!config.databaseProvider) {
    console.warn(
      '[Mockifyer Browser] No databaseProvider configured. Falling back to memory provider. ' +
        'Preload fixtures via databaseProvider: { type: "memory", options: { fixtures: [...] } } ' +
        'or call setupMockifyerForWeb({ mocks: [...] }).'
    );
    config.databaseProvider = { type: 'memory', options: {} };
  }

  const mockifyer = new MockifyerClass(config, nodeCapabilities);
  const httpClient = mockifyer.getHTTPClient();

  if (config.useGlobalFetch) {
    const originalFetch = globalThis.fetch.bind(globalThis);
    (httpClient as { _originalFetch?: typeof fetch })._originalFetch = originalFetch;

    globalThis.fetch = async function (
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> {
      if (!mockifyer.isMockifyerEnabled()) {
        return originalFetch(input as RequestInfo, init);
      }

      const resolved = await resolvePatchedFetchRequest(input as RequestInfo | URL, init);
      const response = await httpClient.request({
        method: resolved.method,
        url: resolved.url,
        headers: resolved.headers,
        data: resolved.body,
      });

      return new Response(
        bodyInitForFetchResponse(response.status, response.data, {
          stream: response.mockifyerStoredStream,
          streamReplay: config.streamReplay,
        }),
        {
          status: response.status,
          statusText: response.statusText || '',
          headers: new Headers(response.headers || {}),
        }
      );
    };
  }

  const extendedClient = httpClient as MockifyerInstance;

  extendedClient.reloadMockData = (syncFromProject?: boolean) => mockifyer.reloadMockData(syncFromProject);
  extendedClient.clearStaleCacheEntries = () => mockifyer.clearStaleCacheEntries();
  extendedClient.clearAllMocks = () => mockifyer.clearAllMocks();
  extendedClient.setClientId = (lane: string) => mockifyer.setClientId(lane);
  extendedClient.getClientId = () => mockifyer.getClientId();
  extendedClient.setRecordMode = (enabled: boolean) => mockifyer.setRecordMode(enabled);
  extendedClient.isRecordMode = () => mockifyer.isRecordMode();
  extendedClient.setRecordResponses = (enabled: boolean) => mockifyer.setRecordResponses(enabled);
  extendedClient.isRecordResponses = () => mockifyer.isRecordResponses();
  extendedClient.enableMockifyer = () => mockifyer.enableMockifyer();
  extendedClient.disableMockifyer = () => mockifyer.disableMockifyer();
  extendedClient.isMockifyerEnabled = () => mockifyer.isMockifyerEnabled();

  return extendedClient;
}
