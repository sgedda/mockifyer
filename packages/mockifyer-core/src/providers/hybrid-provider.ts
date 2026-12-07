import { MockData, StoredRequest } from '../types';
import { CachedMockData, generateRequestKey } from '../utils/mock-matcher';
import { containsMockifyerSyncEndpointMarker } from '../utils/url-exclusion';
import { DatabaseProvider, DatabaseProviderConfig, SaveMockOptions } from './types';
import { ExpoFileSystemProvider } from './expo-filesystem-provider';
import { getScenarioLaunchOverride } from '../utils/scenario';
import { tryGetScenarioFromLaunchArguments } from '../utils/launch-arguments-scenario';
import type { PoolResponseItem } from '../types/fixture-pool';

/**
 * Hybrid Provider for React Native/Expo applications
 * 
 * Saves mock data to BOTH:
 * 1. Device filesystem (via ExpoFileSystemProvider) - for app access
 * 2. Project folder (via Metro HTTP endpoint) - for version control
 * 
 * This eliminates the need for polling-based sync - files are immediately
 * available in the project folder when saved.
 * 
 * @example
 * ```typescript
 * const provider = new HybridProvider({
 *   path: 'mock-data',
 *   metroPort: 8081, // Optional, defaults to 8081
 * });
 * await provider.initialize();
 * ```
 */
export class HybridProvider implements DatabaseProvider {
  private deviceProvider: ExpoFileSystemProvider;
  private metroPort: number;
  private metroUrl: string;

  constructor(config: DatabaseProviderConfig) {
    if (!config.path) {
      throw new Error('HybridProvider requires a path in config');
    }
    
    // Pass watch options to ExpoFileSystemProvider
    const deviceProviderConfig: DatabaseProviderConfig = {
      ...config,
      options: {
        ...config.options,
        // Watch options are passed through to ExpoFileSystemProvider
      },
    };
    
    this.deviceProvider = new ExpoFileSystemProvider(deviceProviderConfig);
    this.metroPort = config.metroPort || config.options?.metroPort || 8081;
    this.metroUrl = `http://localhost:${this.metroPort}`;
  }

  async initialize(): Promise<void> {
    await this.deviceProvider.initialize();
  }

  /**
   * Save mock data to both device and project folder
   * When `options.relativePath` is set (Metro project→device sync), only updates device; skips POST to Metro.
   */
  async save(mockData: MockData, options?: SaveMockOptions): Promise<void> {
    // CRITICAL: Never save Mockifyer sync endpoint requests to prevent infinite loops
    const url = mockData.request.url || '';
    if (containsMockifyerSyncEndpointMarker(url)) {
      return;
    }
    
    // CRITICAL: Check response data for Metro rejection messages FIRST (most common case)
    try {
      const responseDataStr = typeof mockData.response?.data === 'string'
        ? mockData.response.data
        : JSON.stringify(mockData.response?.data || {});
      const responseDataObj = mockData.response?.data;
      
      // Check for Metro rejection message
      const hasRejectionMessage = responseDataStr.includes('Cannot save Mockifyer sync endpoint');
      const hasRejectionInObject = responseDataObj && 
        typeof responseDataObj === 'object' &&
        'error' in responseDataObj &&
        typeof responseDataObj.error === 'string' &&
        responseDataObj.error.includes('Cannot save Mockifyer sync endpoint');
      
      if (hasRejectionMessage || hasRejectionInObject) {
        return;
      }
      
      // Check for sync endpoint URLs in response data
      if (containsMockifyerSyncEndpointMarker(responseDataStr)) {
        return;
      }
    } catch (e) {
      // Ignore JSON stringify errors
      console.warn(`[HybridProvider] Error checking response data:`, e);
    }
    
    // Save to device first (primary storage)
    try {
      await this.deviceProvider.save(mockData, options);
    } catch (error) {
      console.error(`[HybridProvider] Error saving to device filesystem:`, error);
      throw error; // Re-throw device save errors
    }

    // Sync back to project folder only when this save originated on device (not Metro pull).
    // Not awaited: the device copy is what replay reads, so the app response must not wait on Metro.
    if (!options?.relativePath) {
      this.saveToProjectFolder(mockData).catch((error) => {
        console.warn('[HybridProvider] Failed to save to project folder via Metro:', error);
      });
    }
  }

  /**
   * Save mock data to project folder via Metro HTTP endpoint
   */
  private async saveToProjectFolder(mockData: MockData): Promise<void> {
    // CRITICAL: Never attempt to save sync endpoint requests to project folder
    // This prevents infinite loops when Metro rejects the save
    const url = mockData.request?.url || '';
    if (containsMockifyerSyncEndpointMarker(url)) {
      console.warn('[HybridProvider] ⚠️ BLOCKING saveToProjectFolder - request URL is a sync endpoint:', url);
      return;
    }
    
    // CRITICAL: Also check response data for Metro rejection messages
    // If Metro already rejected this, don't try again
    try {
      const responseDataStr = typeof mockData.response?.data === 'string'
        ? mockData.response.data
        : JSON.stringify(mockData.response?.data || {});
      const responseDataObj = mockData.response?.data;
      
      const hasRejectionMessage = responseDataStr.includes('Cannot save Mockifyer sync endpoint');
      const hasRejectionInObject = responseDataObj && 
        typeof responseDataObj === 'object' &&
        'error' in responseDataObj &&
        typeof responseDataObj.error === 'string' &&
        responseDataObj.error.includes('Cannot save Mockifyer sync endpoint');
      
      if (hasRejectionMessage || hasRejectionInObject) {
        console.warn('[HybridProvider] ⚠️ BLOCKING saveToProjectFolder - response contains Metro rejection message');
        return;
      }
    } catch (e) {
      // Ignore errors
    }
    
    // React Native has global fetch available
    if (typeof fetch === 'undefined') {
      throw new Error('fetch is not available. This provider requires React Native environment.');
    }
    
    // CRITICAL: Check if mockData contains nested Mockifyer sync requests to prevent loops
    const mockDataStr = JSON.stringify(mockData);
    if (containsMockifyerSyncEndpointMarker(mockDataStr)) {
      console.warn('[HybridProvider] ⚠️ BLOCKING saveToProjectFolder - mockData contains nested Mockifyer sync requests');
      return;
    }
    
    // CRITICAL: Use original fetch to completely bypass Mockifyer interception
    // Get the true original fetch (before any Mockifyer patching)
    // This ensures the request and response never go through Mockifyer's interceptors
    const originalFetch = (global as any).__mockifyer_original_fetch;
    
    if (!originalFetch) {
      // Fallback: if original fetch not stored, try to get it from global
      // But warn that this might not bypass Mockifyer if global fetch is patched
      const fallbackFetch = typeof fetch !== 'undefined' ? fetch : undefined;
      if (!fallbackFetch) {
        throw new Error('Original fetch not available. Cannot save to project folder.');
      }
      console.warn('[HybridProvider] ⚠️ Using fallback fetch - original fetch not stored. This may not bypass Mockifyer.');
    }
    
    const fetchFn = originalFetch || (typeof fetch !== 'undefined' ? fetch : undefined);
    if (!fetchFn) {
      throw new Error('Fetch function not available. Cannot save to project folder.');
    }
    
    
    // CRITICAL: Use originalFetch directly - this returns a native Response object
    // Native Response objects do NOT go through axios interceptors, so they're completely bypassed
    const scenarioQuery = this.launchScenarioQuery();
    const saveUrl = scenarioQuery
      ? `${this.metroUrl}/mockifyer-save?${scenarioQuery}`
      : `${this.metroUrl}/mockifyer-save`;
    const response = await fetchFn(saveUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: mockDataStr,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => response.statusText);
      throw new Error(`Metro endpoint returned ${response.status}: ${errorText}`);
    }

    const result = await response.json() as { success: boolean; filename?: string; error?: string; skipped?: boolean; reason?: string };
    
    // CRITICAL: If Metro rejected the save (e.g., because it contains sync endpoints), don't throw
    // This prevents infinite loops when Metro correctly rejects problematic requests
    if (!result.success) {
      console.warn(`[HybridProvider] ⚠️ Metro rejected save: ${result.error || 'Unknown error'}`);
      // Don't throw - this is expected behavior when Metro rejects sync endpoint requests
      return;
    }
    
    // If file was skipped (already exists), that's fine
    if (result.skipped) {
      return;
    }
  }

  /**
   * Find exact match - delegate to device provider
   */
  async findExactMatch(
    request: StoredRequest,
    requestKey: string,
    options?: { includePassthroughMocks?: boolean }
  ): Promise<CachedMockData | undefined> {
    return this.deviceProvider.findExactMatch(request, requestKey, options);
  }

  /**
   * Find all for similar match - delegate to device provider
   */
  async findAllForSimilarMatch(
    request: StoredRequest,
    options?: { 
      ignoreQueryParams?: Array<string | RegExp>;
      queryParamsBehavior?: 'strict' | 'ignore';
    }
  ): Promise<CachedMockData[]> {
    return this.deviceProvider.findAllForSimilarMatch(request, options);
  }

  /**
   * Check if mock exists - delegate to device provider
   */
  async exists(requestKey: string): Promise<boolean> {
    return this.deviceProvider.exists(requestKey);
  }

  /**
   * Get all mocks - delegate to device provider
   */
  async getAll(): Promise<MockData[]> {
    return this.deviceProvider.getAll();
  }

  /**
   * Get the device mock data path
   */
  getMockDataPath(): string {
    return (this.deviceProvider as any).getMockDataPath();
  }

  /**
   * Load a promoted pool response from device storage for serve-time `$pool` refs.
   */
  async loadPoolResponseItem(id: string): Promise<PoolResponseItem | undefined> {
    return this.deviceProvider.loadPoolResponseItem(id);
  }

  /**
   * Clear all mocks from both device and project folder
   */
  async clearAll(): Promise<void> {
    // Clear device filesystem
    if (this.deviceProvider.clearAll) {
      await this.deviceProvider.clearAll();
    }
    
    // Also try to clear project folder via Metro endpoint
    try {
      // CRITICAL: Use original fetch to bypass Mockifyer interception and prevent infinite loops
      // Get the true original fetch (before any Mockifyer patching)
      const originalFetch = (global as any).__mockifyer_original_fetch || (typeof fetch !== 'undefined' ? fetch : undefined);
      
      if (!originalFetch) {
        console.warn('[HybridProvider] Original fetch not available. Skipping Metro clear.');
        return;
      }
      
      const scenarioQuery = this.launchScenarioQuery();
      const clearUrl = scenarioQuery
        ? `${this.metroUrl}/mockifyer-clear?${scenarioQuery}`
        : `${this.metroUrl}/mockifyer-clear`;
      const response = await originalFetch(clearUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      
      // Read the response body to ensure the request completes, but don't parse it
      // This prevents any potential response interception
      await response.text().catch(() => {});
      
      if (!response.ok) {
        console.warn(`[HybridProvider] Failed to clear project folder via Metro: ${response.status}`);
      }
    } catch (error) {
      console.warn('[HybridProvider] Failed to clear project folder via Metro:', error);
    }
  }

  /**
   * Reload mock files (clears cache so files are re-read)
   * Optionally syncs files from project folder to device first
   */
  async reload(syncFromProject: boolean = true): Promise<void> {
    // If syncFromProject is true, sync files from project folder to device first
    if (syncFromProject) {
      try {
        await this.syncFromProjectFolder();
      } catch (error) {
        console.warn('[HybridProvider] Failed to sync from project folder:', error);
        // Continue with reload even if sync fails
      }
    }
    
    // Then reload the device provider cache
    if (this.deviceProvider && typeof (this.deviceProvider as any).reload === 'function') {
      await (this.deviceProvider as any).reload();
    }
  }

  /**
   * Launch-argument / override scenario, when one is active.
   * Metro's scenario-config.json does not see native launch args, so every
   * project read and write must name this folder explicitly. Do not fall back
   * to the device scenario: that field defaults to `default` before Metro is
   * read, and sending it would override the project scenario.
   */
  private getLaunchScenarioName(): string | undefined {
    const fromOverride = getScenarioLaunchOverride();
    if (typeof fromOverride === 'string' && fromOverride.trim() !== '') {
      return fromOverride.trim();
    }
    const fromLaunch = tryGetScenarioFromLaunchArguments();
    if (typeof fromLaunch === 'string' && fromLaunch.trim() !== '') {
      return fromLaunch.trim();
    }
    return undefined;
  }

  /** `scenario=` query, or '' when Metro should use scenario-config.json. */
  private launchScenarioQuery(): string {
    const scenario = this.getLaunchScenarioName();
    return scenario ? `scenario=${encodeURIComponent(scenario)}` : '';
  }

  /**
   * Sync mock files from project folder to device via Metro endpoint
   */
  private async syncFromProjectFolder(): Promise<void> {
    try {
      const originalFetch = (global as any).__mockifyer_original_fetch || fetch;
      const scenarioQuery = this.launchScenarioQuery();

      // 1) Manifest only — one giant JSON with every mock often fails (memory / parse / timeout).
      const manifestUrl = scenarioQuery
        ? `${this.metroUrl}/mockifyer-sync-to-device-manifest?${scenarioQuery}`
        : `${this.metroUrl}/mockifyer-sync-to-device-manifest`;
      const manifestRes = await originalFetch(manifestUrl);
      if (!manifestRes.ok) {
        throw new Error(`Metro manifest returned ${manifestRes.status}: ${manifestRes.statusText}`);
      }

      const manifest = await manifestRes.json() as {
        success: boolean;
        files?: Array<{ filename: string; modificationTime: number }>;
        error?: string;
      };

      if (!manifest.success) {
        throw new Error(manifest.error || 'Unknown error loading sync manifest');
      }

      if (!manifest.files || manifest.files.length === 0) {
        return;
      }

      // 2) Fetch each file separately
      for (const entry of manifest.files) {
        try {
          const q = encodeURIComponent(entry.filename);
          const fileQuery = scenarioQuery
            ? `path=${q}&${scenarioQuery}`
            : `path=${q}`;
          const fileRes = await originalFetch(`${this.metroUrl}/mockifyer-sync-to-device-file?${fileQuery}`);
          if (!fileRes.ok) {
            console.warn(
              `[HybridProvider] Metro returned ${fileRes.status} for ${entry.filename}; skipping`
            );
            continue;
          }
          const filePayload = await fileRes.json() as {
            success: boolean;
            filename?: string;
            content?: MockData;
            error?: string;
          };
          if (!filePayload.success || !filePayload.content) {
            console.warn(
              `[HybridProvider] Skipping ${entry.filename}: ${filePayload.error || 'invalid payload'}`
            );
            continue;
          }
          await this.deviceProvider.save(filePayload.content, {
            relativePath: filePayload.filename || entry.filename,
          });
        } catch (error) {
          console.warn(`[HybridProvider] Failed to save ${entry.filename}:`, error);
        }
      }
    } catch (error: any) {
      console.warn('[HybridProvider] ⚠️ Failed to sync from project folder via Metro:', error.message);
      throw error;
    }
  }

  /**
   * Cleanup resources
   */
  close(): void {
    if (this.deviceProvider && typeof (this.deviceProvider as any).close === 'function') {
      (this.deviceProvider as any).close();
    }
  }
}

