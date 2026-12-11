import { StoredRequest, MockData } from '../types';
import { mockPassesThroughToRealApi } from './mock-passthrough';
import { mockShouldBeIncludedInRequestMatch } from './mock-replay-mode';

export interface CachedMockData {
  mockData: MockData;
  filename: string;
  filePath: string;
}

export interface MockMatchingConfig {
  useSimilarMatch?: boolean;
  similarMatchRequiredParams?: string[];
  similarMatchIgnoreAllQueryParams?: boolean;
  /**
   * When true, mocks with `alwaysUseRealApi` are still returned (e.g. duplicate-save checks).
   * Default false: passthrough mocks are skipped so the real API is used.
   */
  includePassthroughMocks?: boolean;
  /**
   * Query parameter names to ignore when generating request keys and matching.
   * Params in this list are excluded from the matching key.
   * Accepts exact names (case-insensitive), RegExp objects, or string regex form "/^utm_/i".
   */
  ignoreQueryParams?: Array<string | RegExp>;
  /**
   * When true, strip origin (protocol + host + port) from URLs before generating keys.
   * Same-origin and relative requests match by path + query regardless of origin.
   * Default false: full URL including origin is used (backward compatible).
   */
  originRelative?: boolean;
}

/**
 * Normalizes GraphQL query by removing extra whitespace and formatting
 */
export function normalizeGraphQLQuery(query: string): string {
  if (!query) return '';
  // Remove extra whitespace, newlines, and normalize spacing
  return query.replace(/\s+/g, ' ').trim();
}

/**
 * Generates a hash-like string from an object for consistent key generation
 */
function hashObject(obj: unknown): string {
  if (!obj) return '';
  try {
    // Sort keys and stringify to ensure consistent ordering
    const record = obj as Record<string, unknown>;
    const sorted = Object.keys(record)
      .sort()
      .reduce(
        (acc, key) => {
          acc[key] = record[key];
          return acc;
        },
        {} as Record<string, unknown>
      );
    return JSON.stringify(sorted);
  } catch {
    return String(obj);
  }
}

/**
 * GraphQL body fragment used in request keys and slot `queryHash` matching.
 * Format: `gql:{normalizedQuery}:vars:{sortedVariablesJson}`
 */
export function buildGraphQLBodyKey(query: string, variables?: unknown): string {
  const normalizedQuery = normalizeGraphQLQuery(query);
  const variablesHash = variables ? hashObject(variables) : '';
  return `gql:${normalizedQuery}:vars:${variablesHash}`;
}

/**
 * True when `queryHash` identifies this GraphQL query (and optionally variables).
 * Accepts:
 * - normalized query string (query document only)
 * - `buildGraphQLBodyKey(...)` (same fragment as recording keys)
 * - `|body:` + that fragment (suffix paste from a full request key)
 */
export function graphQLQueryHashMatches(
  queryHash: string,
  query: string,
  variables?: unknown
): boolean {
  const normalized = normalizeGraphQLQuery(query);
  const bodyKey = buildGraphQLBodyKey(query, variables);
  return (
    queryHash === normalized ||
    queryHash === bodyKey ||
    queryHash === `|body:${bodyKey}`
  );
}

/**
 * Parse "/pattern/flags" string into RegExp, or return null if invalid format.
 */
function parseStringRegex(str: string): RegExp | null {
  if (typeof str !== 'string') return null;
  const match = str.match(/^\/(.+)\/([gimsuy]*)$/);
  if (!match) return null;
  try {
    return new RegExp(match[1], match[2]);
  } catch {
    return null;
  }
}

/**
 * Check if a query parameter name should be ignored based on the ignore list.
 * Supports exact strings (case-insensitive), RegExp objects, and "/pattern/flags" string form.
 */
export function shouldIgnoreQueryParam(
  paramName: string,
  ignoreList?: Array<string | RegExp>
): boolean {
  if (!ignoreList || ignoreList.length === 0) return false;
  const lowerParamName = paramName.toLowerCase();
  
  for (const pattern of ignoreList) {
    if (typeof pattern === 'string') {
      const regex = parseStringRegex(pattern);
      if (regex) {
        // Reset lastIndex to make matching stateless
        regex.lastIndex = 0;
        if (regex.test(paramName)) return true;
      } else {
        if (pattern.toLowerCase() === lowerParamName) return true;
      }
    } else if (pattern instanceof RegExp) {
      // Reset lastIndex to make matching stateless for g/y flags
      pattern.lastIndex = 0;
      if (pattern.test(paramName)) return true;
    }
  }
  return false;
}

/**
 * Resolve the query parameter behavior for similar match from the config.
 * Returns 'strict' (query-aware), 'ignore' (path-only legacy), or null (similar match disabled).
 */
export function resolveSimilarMatchQueryBehavior(
  useSimilarMatch?: boolean | { queryParams: 'strict' | 'ignore' }
): 'strict' | 'ignore' | null {
  if (!useSimilarMatch) return null;
  if (useSimilarMatch === true) return 'strict';
  if (typeof useSimilarMatch === 'object' && useSimilarMatch.queryParams) {
    return useSimilarMatch.queryParams;
  }
  return 'strict';
}

/**
 * Filter out ignored query parameters from a params object.
 */
export function filterIgnoredQueryParams(
  params: Record<string, string>,
  ignoreList?: Array<string | RegExp>
): Record<string, string> {
  if (!ignoreList || ignoreList.length === 0) return params;
  const filtered: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (!shouldIgnoreQueryParam(key, ignoreList)) {
      filtered[key] = value;
    }
  }
  return filtered;
}

/**
 * Query params for similar-match conflict checks.
 * Merges the URL search string with `request.queryParams` (the object wins).
 * Dashboard recordings and hand-written fixtures often leave `queryParams` empty
 * and keep the query on `request.url`. Ignoring that string treats every value as
 * a match and can replay a different resource.
 */
export function collectRequestQueryParams(
  request: Pick<StoredRequest, 'url' | 'queryParams'> | undefined
): Record<string, string> {
  const merged: Record<string, string> = {};
  const rawUrl = request?.url || '';
  if (rawUrl.includes('?')) {
    let search = '';
    try {
      search = new URL(rawUrl).search;
    } catch {
      const queryAndHash = rawUrl.slice(rawUrl.indexOf('?') + 1);
      const hashIndex = queryAndHash.indexOf('#');
      search = hashIndex === -1 ? queryAndHash : queryAndHash.slice(0, hashIndex);
    }
    if (search) {
      const urlParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
      for (const [key, value] of urlParams.entries()) {
        merged[key] = value;
      }
    }
  }
  if (request?.queryParams) {
    for (const [key, value] of Object.entries(request.queryParams)) {
      if (value !== undefined && value !== null) {
        merged[key] = String(value);
      }
    }
  }
  return merged;
}

/**
 * Generates a unique key for a request based on method, URL, query parameters, and body data
 */
export function generateRequestKey(
  request: StoredRequest,
  config?: { ignoreQueryParams?: Array<string | RegExp>; originRelative?: boolean }
): string {
  if (!request) {
    throw new Error('generateRequestKey: request is undefined or null');
  }
  
  const normalizedMethod = (request.method || 'GET').toUpperCase();
  
  // Normalize URL: remove trailing ? if params are empty (axios might add it)
  let normalizedUrl = (request.url || '').toLowerCase();
  let urlSearchParams: URLSearchParams | undefined;
  
  // Strip origin if originRelative is enabled, and extract search params from URL
  if (config?.originRelative || config?.ignoreQueryParams) {
    try {
      const url = new URL(normalizedUrl);
      // Parse URL search params to apply filters
      if (url.search) {
        urlSearchParams = new URLSearchParams(url.search);
      }
      if (config?.originRelative) {
        // Strip search from URL since we'll reconstruct it from merged params with filters applied
        normalizedUrl = url.pathname + url.hash;
      } else {
        // Keep full URL but we'll still need to merge and filter params below
        normalizedUrl = url.origin + url.pathname + url.hash;
      }
    } catch {
      // URL parsing failed (likely relative URL) - extract query string manually
      const questionMarkIndex = normalizedUrl.indexOf('?');
      if (questionMarkIndex !== -1) {
        const queryString = normalizedUrl.substring(questionMarkIndex + 1);
        const hashIndex = queryString.indexOf('#');
        const actualQueryString = hashIndex !== -1 ? queryString.substring(0, hashIndex) : queryString;
        urlSearchParams = new URLSearchParams(actualQueryString);
        
        // Strip query from URL since we'll reconstruct it
        const hashPart = hashIndex !== -1 ? queryString.substring(hashIndex) : '';
        normalizedUrl = normalizedUrl.substring(0, questionMarkIndex) + hashPart;
      }
    }
  }
  
  // Remove trailing ? if there are no actual query params
  if (normalizedUrl.endsWith('?') && (!request.queryParams || Object.keys(request.queryParams).length === 0) && !urlSearchParams) {
    normalizedUrl = normalizedUrl.slice(0, -1);
  }
  
  // Normalize query params: merge URL search params with request.queryParams, apply filters, convert to strings, and sort
  let queryString = '';
  const normalizedParams: Record<string, string> = {};
  
  // First, add params from URL search (if any)
  if (urlSearchParams) {
    for (const [key, value] of urlSearchParams.entries()) {
      if (!shouldIgnoreQueryParam(key, config?.ignoreQueryParams)) {
        normalizedParams[key.toLowerCase()] = String(value);
      }
    }
  }
  
  // Then merge in request.queryParams (which take precedence)
  if (request.queryParams && Object.keys(request.queryParams).length > 0) {
    for (const [key, value] of Object.entries(request.queryParams)) {
      if (value !== undefined && value !== null && !shouldIgnoreQueryParam(key, config?.ignoreQueryParams)) {
        normalizedParams[key.toLowerCase()] = String(value);
      }
    }
  }
  
  // Build query string if we have params after filtering
  if (Object.keys(normalizedParams).length > 0) {
    queryString = new URLSearchParams(normalizedParams).toString();
  }
  
  let key = `${normalizedMethod}:${normalizedUrl}${queryString ? '?' + queryString : ''}`;
  
  // For POST/PUT/PATCH requests, include body data in the key
  // This is important for GraphQL and other POST requests where the body determines the response
  if (['POST', 'PUT', 'PATCH'].includes(normalizedMethod) && request.data) {
    try {
      let bodyData = request.data;
      
      // If body is a string, try to parse it as JSON (common for HTTP clients that stringify)
      if (typeof request.data === 'string') {
        try {
          bodyData = JSON.parse(request.data);
        } catch (e) {
          // If it's not valid JSON, use the string as-is
          bodyData = request.data;
        }
      }
      
      // GraphQL documents use a string `query` field. Object `query` values
      // (Elasticsearch DSL, nested search filters, etc.) must not take this
      // path — normalizeGraphQLQuery would throw and the catch below would
      // collapse every body to `[object Object]`, so distinct requests share one mock.
      const queryField =
        typeof bodyData === 'object' && bodyData !== null
          ? (bodyData as { query?: unknown }).query
          : undefined;
      if (typeof queryField === 'string') {
        const gqlBody = bodyData as { query: string; variables?: unknown };
        key += `|body:${buildGraphQLBodyKey(gqlBody.query, gqlBody.variables)}`;
      } else {
        // For other POST requests, include a hash of the body
        const bodyHash = typeof bodyData === 'string' 
          ? bodyData 
          : hashObject(bodyData);
        key += `|body:${bodyHash}`;
      }
    } catch (e) {
      // If we can't serialize the body, use a string representation
      key += `|body:${String(request.data)}`;
    }
  }
  
  return key;
}

/**
 * Checks if a request exactly matches a mock based on method, URL, and all query parameters
 */
export function isExactMatch(
  request: StoredRequest,
  mockRequest: StoredRequest
): boolean {
  return generateRequestKey(request) === generateRequestKey(mockRequest);
}

/**
 * Checks if a request matches a mock based on path and method only (ignoring query params)
 */
export function isSimilarPathMatch(
  request: StoredRequest,
  mockRequest: StoredRequest
): boolean {
  try {
    const requestUrl = new URL(request.url);
    const mockUrl = new URL(mockRequest.url);
    const requestPath = requestUrl.pathname;
    const mockPath = mockUrl.pathname;
    
    return requestPath === mockPath && 
           (request.method || 'GET').toUpperCase() === (mockRequest.method || 'GET').toUpperCase();
  } catch (e) {
    return false;
  }
}

/**
 * Checks if required query parameters match between request and mock
 */
export function doRequiredParamsMatch(
  request: StoredRequest,
  mockRequest: StoredRequest,
  requiredParams: string[]
): boolean {
  if (!requiredParams || requiredParams.length === 0) {
    return true;
  }

  const requestParams = request.queryParams || {};
  const mockParams = mockRequest.queryParams || {};

  return requiredParams.every(paramName => {
    const requestValue = requestParams[paramName];
    const mockValue = mockParams[paramName];
    
    // Both must be present and equal, or both must be absent
    if (requestValue === undefined && mockValue === undefined) {
      return true;
    }
    
    // Convert to string for comparison (query params are usually strings)
    const requestStr = String(requestValue || '');
    const mockStr = String(mockValue || '');
    
    return requestStr === mockStr;
  });
}

/**
 * Checks if a request is a GraphQL request based on its body data
 */
export function isGraphQLRequest(request: StoredRequest): boolean {
  if (!['POST', 'PUT', 'PATCH'].includes((request.method || 'GET').toUpperCase())) {
    return false;
  }
  
  if (!request.data) {
    return false;
  }
  
  try {
    let bodyData = request.data;
    
    // If body is a string, try to parse it as JSON
    if (typeof request.data === 'string') {
      try {
        bodyData = JSON.parse(request.data);
      } catch (e) {
        return false;
      }
    }
    
    // Check if it's a GraphQL request (has a 'query' field)
    return typeof bodyData === 'object' && bodyData !== null && typeof bodyData.query === 'string';
  } catch (e) {
    return false;
  }
}

/**
 * Finds the best matching mock for a given request
 * 
 * @param request - The request to find a mock for
 * @param mockCache - Map of request keys to cached mock data
 * @param config - Configuration for matching behavior
 * @returns The best matching mock, or undefined if no match found
 */
export function findBestMatchingMock(
  request: StoredRequest,
  mockCache: Map<string, CachedMockData>,
  config: MockMatchingConfig = {}
): CachedMockData | undefined {
  const requestKey = generateRequestKey(request);
  const includePassthroughMocks = config.includePassthroughMocks === true;
  
  // Try exact match first
  const exactMatch = mockCache.get(requestKey);
  if (exactMatch) {
    if (
      mockShouldBeIncludedInRequestMatch(exactMatch.mockData, {
        includePassthroughMocks,
        filename: exactMatch.filename,
      })
    ) {
      return exactMatch;
    }
  }

  // For GraphQL requests, only allow exact matches (query + variables must match exactly)
  // Never use similar matching for GraphQL as different queries/variables should be different mocks
  if (isGraphQLRequest(request)) {
    return undefined;
  }

  // If no exact match and useSimilarMatch is true, try to find a similar match
  // (This only applies to non-GraphQL requests)
  if (config.useSimilarMatch) {
    let requestPath: string;
    try {
      const requestUrl = new URL(request.url);
      requestPath = requestUrl.pathname;
    } catch (e) {
      return undefined;
    }
    
    // Find first matching path and method
    for (const [, cachedMock] of mockCache.entries()) {
      const mockData = cachedMock.mockData;

      if (
        !mockShouldBeIncludedInRequestMatch(mockData, {
          includePassthroughMocks,
          filename: cachedMock.filename,
        })
      ) {
        continue;
      }
      
      // Skip GraphQL mocks when doing similar matching
      if (isGraphQLRequest(mockData.request)) {
        continue;
      }
      
      let mockPath: string;
      try {
        const mockUrl = new URL(mockData.request.url);
        mockPath = mockUrl.pathname;
      } catch (e) {
        continue;
      }
      
      // Check if path and method match
      if (mockPath === requestPath && 
          (mockData.request.method || 'GET').toUpperCase() === (request.method || 'GET').toUpperCase()) {
        
        // If ignoreAllQueryParams is set, skip query param checking entirely
        if (config.similarMatchIgnoreAllQueryParams) {
          return cachedMock;
        }
        
        // Check if required parameters match (if configured)
        if (config.similarMatchRequiredParams && config.similarMatchRequiredParams.length > 0) {
          if (!doRequiredParamsMatch(request, mockData.request, config.similarMatchRequiredParams)) {
            // Required parameter differs, skip this mock
            continue;
          }
        }
        
        return cachedMock;
      }
    }
  }

  return undefined;
}

