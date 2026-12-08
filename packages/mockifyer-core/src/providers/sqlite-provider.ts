import { MockData, StoredRequest } from '../types';
import { mockPassesThroughToRealApi } from '../utils/mock-passthrough';
import { mockShouldBeIncludedInRequestMatch } from '../utils/mock-replay-mode';
import { CachedMockData, generateRequestKey, filterIgnoredQueryParams } from '../utils/mock-matcher';
import { DatabaseProvider, DatabaseProviderConfig, SaveMockOptions } from './types';

/**
 * SQLite-based provider for storing mock data
 * Uses better-sqlite3 for synchronous operations (better performance)
 */
export class SQLiteProvider implements DatabaseProvider {
  private dbPath: string;
  private db: any; // better-sqlite3 Database instance
  private activeScenario: string = 'default';

  constructor(config: DatabaseProviderConfig) {
    if (!config.path) {
      throw new Error('SQLiteProvider requires a path in config');
    }
    this.dbPath = config.path;
    const defaultScenario = (config.options as any)?.defaultScenario?.trim();
    if (defaultScenario) {
      this.activeScenario = defaultScenario;
    }
  }

  initialize(): void {
    // Use require for synchronous initialization (better-sqlite3 is synchronous)
    // This will throw if better-sqlite3 is not installed
    let Database: any;
    try {
      // Optional peer: skip resolution when consumers bundle with webpack (e.g. Next.js instrumentation).
      Database = require(/* webpackIgnore: true */ 'better-sqlite3');
    } catch (e) {
      throw new Error(
        'better-sqlite3 is required for SQLiteProvider. Install it with: npm install better-sqlite3'
      );
    }
    
    // Open database connection
    this.db = new Database(this.dbPath);
    
    // Enable JSON1 extension for JSON operations
    this.db.pragma('journal_mode = WAL');
    
    // Create tables if they don't exist
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS mock_data (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_key TEXT UNIQUE NOT NULL,
        request_method TEXT NOT NULL,
        request_url TEXT NOT NULL,
        request_path TEXT,
        request_data TEXT,
        request_query_params TEXT,
        request_headers TEXT,
        response_status INTEGER NOT NULL,
        response_data TEXT NOT NULL,
        response_headers TEXT,
        timestamp TEXT NOT NULL,
        scenario TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      
      CREATE INDEX IF NOT EXISTS idx_request_key ON mock_data(request_key);
      CREATE INDEX IF NOT EXISTS idx_request_path_method ON mock_data(request_path, request_method);
      CREATE INDEX IF NOT EXISTS idx_timestamp ON mock_data(timestamp);
    `);
    
    console.log(`[Mockifyer] SQLite database initialized at: ${this.dbPath}`);
  }

  save(mockData: MockData, _options?: SaveMockOptions): void {
    if (!this.db) {
      throw new Error('SQLiteProvider not initialized. Call initialize() first.');
    }

    // Extract path from URL for indexing
    let requestPath: string | null = null;
    try {
      const url = new URL(mockData.request.url);
      requestPath = url.pathname;
    } catch (e) {
      // Invalid URL, leave path as null
    }

    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO mock_data (
        request_key,
        request_method,
        request_url,
        request_path,
        request_data,
        request_query_params,
        request_headers,
        response_status,
        response_data,
        response_headers,
        timestamp,
        scenario
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Generate request key using shared utility
    const requestKey = generateRequestKey(mockData.request);

    stmt.run(
      requestKey,
      mockData.request.method,
      mockData.request.url,
      requestPath,
      JSON.stringify(mockData.request.data || null),
      JSON.stringify(mockData.request.queryParams || {}),
      JSON.stringify(mockData.request.headers || {}),
      mockData.response.status,
      JSON.stringify(mockData.response.data),
      JSON.stringify(mockData.response.headers || {}),
      mockData.timestamp,
      mockData.scenario || null
    );

    console.log(`[Mockifyer] Saved mock to SQLite database: ${requestKey.substring(0, 100)}...`);
  }

  setActiveScenario(scenario: string): void {
    const trimmed = String(scenario ?? '').trim();
    this.activeScenario = trimmed || 'default';
  }

  getActiveScenario(): string {
    return this.activeScenario;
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
    if (!this.db) {
      return undefined;
    }

    // If we have matching config, we need to scan all mocks and regenerate keys
    if (matchingConfig && (matchingConfig.originRelative || matchingConfig.ignoreQueryParams)) {
      const stmt = this.db.prepare(
        'SELECT * FROM mock_data ORDER BY timestamp DESC'
      );
      const rows = stmt.all() as any[];
      
      for (const row of rows) {
        // Reconstruct MockData from database row
        const mockData: MockData = {
          request: {
            method: row.request_method,
            url: row.request_url,
            headers: JSON.parse(row.request_headers || '{}'),
            data: row.request_data ? JSON.parse(row.request_data) : undefined,
            queryParams: JSON.parse(row.request_query_params || '{}')
          },
          response: {
            status: row.response_status,
            data: JSON.parse(row.response_data),
            headers: JSON.parse(row.response_headers || '{}')
          },
          timestamp: row.timestamp,
          scenario: row.scenario || undefined
        };
        
        // Regenerate the mock's key with the matching config
        const mockKey = generateRequestKey(mockData.request, matchingConfig);
        if (mockKey === requestKey) {
          const filename = `sqlite/${row.id}.json`;
          if (!mockShouldBeIncludedInRequestMatch(mockData, { includePassthroughMocks, filename })) {
            continue;
          }
          return {
            mockData,
            filename,
            filePath: this.dbPath
          };
        }
      }
      return undefined;
    }

    // No matching config, use direct key lookup (backward compatible)
    const stmt = this.db.prepare('SELECT * FROM mock_data WHERE request_key = ?');
    const row = stmt.get(requestKey) as any;

    if (!row) {
      return undefined;
    }

    // Reconstruct MockData from database row
    const mockData: MockData = {
      request: {
        method: row.request_method,
        url: row.request_url,
        headers: JSON.parse(row.request_headers || '{}'),
        data: row.request_data ? JSON.parse(row.request_data) : undefined,
        queryParams: JSON.parse(row.request_query_params || '{}')
      },
      response: {
        status: row.response_status,
        data: JSON.parse(row.response_data),
        headers: JSON.parse(row.response_headers || '{}')
      },
      timestamp: row.timestamp,
      scenario: row.scenario || undefined
    };

    if (!mockShouldBeIncludedInRequestMatch(mockData, {
      includePassthroughMocks,
      filename: `sqlite/${row.id}.json`,
    })) {
      return undefined;
    }

    return {
      mockData,
      filename: `sqlite/${row.id}.json`, // Virtual filename for compatibility
      filePath: this.dbPath // Use db path as filePath
    };
  }

  findAllForSimilarMatch(
    request: StoredRequest,
    options?: { 
      ignoreQueryParams?: Array<string | RegExp>;
      queryParamsBehavior?: 'strict' | 'ignore';
    }
  ): CachedMockData[] {
    if (!this.db) {
      return [];
    }

    const queryBehavior = options?.queryParamsBehavior || 'strict';

    // Extract path from URL
    let requestPath: string | null = null;
    let requestUrl: URL;
    try {
      requestUrl = new URL(request.url);
      requestPath = requestUrl.pathname;
    } catch (e) {
      return [];
    }

    const method = (request.method || 'GET').toUpperCase();

    const stmt = this.db.prepare(`
      SELECT * FROM mock_data 
      WHERE request_path = ? AND request_method = ?
      ORDER BY timestamp DESC
    `);
    
    const rows = stmt.all(requestPath, method) as any[];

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
    
    return rows
      .map(row => {
        const mockData: MockData = {
          request: {
            method: row.request_method,
            url: row.request_url,
            headers: JSON.parse(row.request_headers || '{}'),
            data: row.request_data ? JSON.parse(row.request_data) : undefined,
            queryParams: JSON.parse(row.request_query_params || '{}')
          },
          response: {
            status: row.response_status,
            data: JSON.parse(row.response_data),
            headers: JSON.parse(row.response_headers || '{}')
          },
          timestamp: row.timestamp,
          scenario: row.scenario || undefined
        };

        return {
          mockData,
          filename: `sqlite/${row.id}.json`,
          filePath: this.dbPath
        };
      })
      .filter((cached) => {
        if (mockPassesThroughToRealApi(cached.mockData)) {
          return false;
        }
        
        // Merge mock URL search params with mock queryParams
        const rawMockQueryParams: Record<string, string> = {};
        try {
          const mockUrl = new URL(cached.mockData.request.url);
          if (mockUrl.search) {
            const urlParams = new URLSearchParams(mockUrl.search);
            for (const [key, value] of urlParams.entries()) {
              rawMockQueryParams[key] = value;
            }
          }
        } catch {
          // ignore parse errors
        }
        if (cached.mockData.request.queryParams) {
          for (const [key, value] of Object.entries(cached.mockData.request.queryParams)) {
            if (value !== undefined && value !== null) {
              rawMockQueryParams[key] = String(value);
            }
          }
        }
        
        // Apply ignoreQueryParams filter BEFORE conflict check
        const mockQueryParams = queryBehavior === 'ignore' 
          ? {} 
          : filterIgnoredQueryParams(rawMockQueryParams, options?.ignoreQueryParams);
        
        // Check for conflicting params (same key, different value)
        for (const [key, value] of Object.entries(requestQueryParams)) {
          if (key in mockQueryParams) {
            if (String(mockQueryParams[key]) !== String(value)) {
              return false;
            }
          }
        }
        
        return true;
      })
      .map(cached => {
        // Merge mock URL search params with mock queryParams (same as in filter)
        const rawMockQueryParams: Record<string, string> = {};
        try {
          const mockUrl = new URL(cached.mockData.request.url);
          if (mockUrl.search) {
            const urlParams = new URLSearchParams(mockUrl.search);
            for (const [key, value] of urlParams.entries()) {
              rawMockQueryParams[key] = value;
            }
          }
        } catch {
          // ignore parse errors
        }
        if (cached.mockData.request.queryParams) {
          for (const [key, value] of Object.entries(cached.mockData.request.queryParams)) {
            if (value !== undefined && value !== null) {
              rawMockQueryParams[key] = String(value);
            }
          }
        }
        
        // Apply same filter for scoring
        const mockQueryParams = queryBehavior === 'ignore' 
          ? {} 
          : filterIgnoredQueryParams(rawMockQueryParams, options?.ignoreQueryParams);
        
        let matchingParams = 0;
        
        for (const [key, value] of Object.entries(requestQueryParams)) {
          if (key in mockQueryParams && String(mockQueryParams[key]) === String(value)) {
            matchingParams++;
          }
        }
        
        return {
          ...cached,
          matchScore: matchingParams,
        } as CachedMockData & { matchScore: number };
      })
      .sort((a, b) => {
        const scoreA = (a as { matchScore?: number }).matchScore || 0;
        const scoreB = (b as { matchScore?: number }).matchScore || 0;
        
        if (scoreB !== scoreA) {
          return scoreB - scoreA;
        }
        
        const timeA = new Date(a.mockData.timestamp).getTime();
        const timeB = new Date(b.mockData.timestamp).getTime();
        return timeB - timeA;
      });
  }

  exists(requestKey: string): boolean {
    if (!this.db) {
      return false;
    }

    const stmt = this.db.prepare('SELECT 1 FROM mock_data WHERE request_key = ? LIMIT 1');
    const row = stmt.get(requestKey);
    return !!row;
  }

  getAll(): MockData[] {
    if (!this.db) {
      return [];
    }

    const stmt = this.db.prepare('SELECT * FROM mock_data ORDER BY timestamp DESC');
    const rows = stmt.all() as any[];

    return rows.map(row => ({
      request: {
        method: row.request_method,
        url: row.request_url,
        headers: JSON.parse(row.request_headers || '{}'),
        data: row.request_data ? JSON.parse(row.request_data) : undefined,
        queryParams: JSON.parse(row.request_query_params || '{}')
      },
      response: {
        status: row.response_status,
        data: JSON.parse(row.response_data),
        headers: JSON.parse(row.response_headers || '{}')
      },
      timestamp: row.timestamp,
      scenario: row.scenario || undefined
    }));
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

