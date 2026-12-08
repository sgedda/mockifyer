import fs from 'fs';
import path from 'path';
import { MockData, StoredRequest } from '../types';
import { mockPassesThroughToRealApi } from '../utils/mock-passthrough';
import { mockShouldBeIncludedInRequestMatch } from '../utils/mock-replay-mode';
import { CachedMockData, generateRequestKey, filterIgnoredQueryParams } from '../utils/mock-matcher';
import { isMockRecordingSidecarDir } from '../utils/mock-recording-sidecars';
import { DatabaseProvider, DatabaseProviderConfig, SaveMockOptions } from './types';
import { getCurrentScenario, getScenarioFolderPath, ensureScenarioFolder, checkRequestLimit } from '../utils/scenario';
import { getCurrentDate } from '../utils/date';
import { getMockFilePath, formatDateStr } from '../utils/file-naming';
import { shouldExcludeUrl } from '../utils/url-exclusion';
import { ensureOverrideGroupRuntimeForScenarioPath } from '../utils/override-group-fs';
import { maybeLogPostRecordNotice } from '../utils/post-record-notice';

/**
 * Filesystem-based provider (current default implementation)
 * Stores mock data as JSON files in a directory
 * 
 * Note: This provider requires Node.js fs module and will not work in React Native.
 * For React Native, use ExpoFileSystemProvider instead.
 */
export class FilesystemProvider implements DatabaseProvider {
  private mockDataPath: string;
  private fsAvailable: boolean;
  private clientId?: string;

  constructor(config: DatabaseProviderConfig) {
    if (!config.path) {
      throw new Error('FilesystemProvider requires a path in config');
    }
    this.mockDataPath = config.path;
    const rawClient =
      typeof config.options?.clientId === 'string' ? config.options.clientId.trim() : '';
    this.clientId = rawClient || undefined;
    // Check if fs is available (will be false in React Native where fs is stubbed)
    this.fsAvailable = typeof fs !== 'undefined' && typeof fs.existsSync === 'function';
    
    if (!this.fsAvailable) {
      console.warn('[Mockifyer] FilesystemProvider: Node.js fs module is not available. ' +
        'This provider requires Node.js environment. For React Native, use ExpoFileSystemProvider.');
    }
  }

  initialize(): void {
    if (!this.fsAvailable) {
      throw new Error('FilesystemProvider requires Node.js fs module. ' +
        'For React Native, use ExpoFileSystemProvider instead.');
    }
    if (!fs.existsSync(this.mockDataPath)) {
      fs.mkdirSync(this.mockDataPath, { recursive: true });
    }
    // Ensure scenario folder exists
    const currentScenario = getCurrentScenario(this.mockDataPath);
    ensureScenarioFolder(this.mockDataPath, currentScenario);
  }

  /**
   * Scenario folder path used for mock files (lookup still uses active scenario via getScenarioPath).
   */
  private getScenarioPath(): string {
    const currentScenario = getCurrentScenario(this.mockDataPath, this.clientId);
    const scenarioPath = getScenarioFolderPath(this.mockDataPath, currentScenario);
    ensureOverrideGroupRuntimeForScenarioPath(scenarioPath, { clientId: this.clientId });
    return scenarioPath;
  }

  save(mockData: MockData, options?: SaveMockOptions): void {
    if (!this.fsAvailable) {
      throw new Error('FilesystemProvider requires Node.js fs module. ' +
        'For React Native, use ExpoFileSystemProvider instead.');
    }
    
    const requestUrl = mockData?.request?.url || '';
    if (shouldExcludeUrl(requestUrl, undefined)) {
      console.log(`[FilesystemProvider] ⚠️ Skipping save - request URL is excluded: ${requestUrl}`);
      return;
    }
    
    const scenarioForSave = options?.scenario ?? getCurrentScenario(this.mockDataPath);
    const scenarioPath = getScenarioFolderPath(this.mockDataPath, scenarioForSave);
    ensureScenarioFolder(this.mockDataPath, scenarioForSave);
    
    if (!options?.relativePath) {
      const limitCheck = checkRequestLimit(this.mockDataPath);
      if (limitCheck.limitReached && limitCheck.error) {
        console.warn(`[Mockifyer] ⚠️ ${limitCheck.error.message}`);
        return;
      }
    }

    let dir: string;
    let filename: string;
    if (options?.relativePath) {
      const normalized = options.relativePath.replace(/\\/g, '/').replace(/^\//, '');
      const lastSlash = normalized.lastIndexOf('/');
      dir = lastSlash >= 0 ? normalized.slice(0, lastSlash) : '';
      filename = lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
    } else {
      const parts = getMockFilePath(mockData, formatDateStr(getCurrentDate()));
      dir = parts.dir;
      filename = parts.filename;
    }
    const filePath = path.join(scenarioPath, dir, filename);
    fs.mkdirSync(path.join(scenarioPath, dir), { recursive: true });

    fs.writeFileSync(filePath, JSON.stringify(mockData, null, 2));
    console.log(
      `[Mockifyer] Saved new mock to file: ${scenarioForSave}/${dir ? `${dir}/` : ''}${filename}`
    );

    maybeLogPostRecordNotice({
      method: mockData.request?.method || 'GET',
      url: mockData.request?.url || '',
      filePath: path.relative(process.cwd(), filePath),
      scenario: scenarioForSave,
    });
  }

  private getAllJsonFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    const results: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (isMockRecordingSidecarDir(entry.name)) {
          continue;
        }
        results.push(...this.getAllJsonFiles(fullPath));
      } else if (entry.name.endsWith('.json')) {
        results.push(fullPath);
      }
    }
    return results;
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
    if (!this.fsAvailable || !fs.existsSync(this.mockDataPath)) {
      return undefined;
    }

    const scenarioPath = this.getScenarioPath();
    if (!fs.existsSync(scenarioPath)) {
      return undefined;
    }

    const files = this.getAllJsonFiles(scenarioPath);

    for (const filePath of files) {
      try {
        const fileContent = fs.readFileSync(filePath, 'utf-8');
        const mockData: MockData = JSON.parse(fileContent);

        if (!mockData?.request || typeof mockData.request !== 'object') {
          continue;
        }

        // Regenerate the mock's key with the matching config to compare with the request key
        const mockKey = generateRequestKey(mockData.request, matchingConfig);
        if (mockKey === requestKey) {
          const filename = path.relative(scenarioPath, filePath);
          if (
            mockShouldBeIncludedInRequestMatch(mockData, {
              includePassthroughMocks,
              filename,
              scenarioPath,
            })
          ) {
            return { mockData, filename, filePath };
          }
          continue;
        }
      } catch (error) {
        console.warn(`[Mockifyer] Failed to load mock file ${filePath}:`, error);
      }
    }

    return undefined;
  }

  findAllForSimilarMatch(
    request: StoredRequest,
    options?: { 
      ignoreQueryParams?: Array<string | RegExp>;
      queryParamsBehavior?: 'strict' | 'ignore';
    }
  ): CachedMockData[] {
    if (!this.fsAvailable || !fs.existsSync(this.mockDataPath)) {
      return [];
    }

    const scenarioPath = this.getScenarioPath();
    if (!fs.existsSync(scenarioPath)) {
      return [];
    }

    const results: CachedMockData[] = [];
    const queryBehavior = options?.queryParamsBehavior || 'strict';

    for (const filePath of this.getAllJsonFiles(scenarioPath)) {
      try {
        const fileContent = fs.readFileSync(filePath, 'utf-8');
        const mockData: MockData = JSON.parse(fileContent);

        if (!mockData?.request || typeof mockData.request !== 'object') {
          continue;
        }

        try {
          const requestUrl = new URL(request.url);
          const mockUrl = new URL(mockData.request.url);
          if (mockUrl.pathname === requestUrl.pathname &&
              (mockData.request.method || 'GET').toUpperCase() === (request.method || 'GET').toUpperCase()) {
            if (!mockPassesThroughToRealApi(mockData)) {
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
              if (!conflictingParams) {
                results.push({ 
                  mockData, 
                  filename: path.relative(scenarioPath, filePath), 
                  filePath,
                  matchScore: matchingParams,
                } as CachedMockData & { matchScore: number });
              }
            }
          }
        } catch (e) {
          continue;
        }
      } catch (error) {
        console.warn(`[Mockifyer] Failed to load mock file ${filePath}:`, error);
      }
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
    return false;
  }

  getAll(): MockData[] {
    if (!this.fsAvailable || !fs.existsSync(this.mockDataPath)) {
      return [];
    }

    const scenarioPath = this.getScenarioPath();
    if (!fs.existsSync(scenarioPath)) {
      return [];
    }

    const files = this.getAllJsonFiles(scenarioPath);

    const results: MockData[] = [];

    for (const filePath of files) {
      try {
        const fileContent = fs.readFileSync(filePath, 'utf-8');
        const mockData: MockData = JSON.parse(fileContent);
        results.push(mockData);
      } catch (error) {
        console.warn(`[Mockifyer] Failed to load mock file ${filePath}:`, error);
      }
    }

    return results;
  }
}

