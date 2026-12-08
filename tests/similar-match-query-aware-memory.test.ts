/**
 * Query-aware similar matching tests using memory provider.
 * Tests that similar matching respects query parameters.
 * 
 * Note: Memory provider was fixed in #601. This tests the in-memory code path.
 * File-scan paths (axios and fetch no-provider) have separate implementations
 * that were NOT fixed until this PR.
 */

import { setupMockifyerForWeb } from '@sgedda/mockifyer-fetch/web';
import { MockData } from '@sgedda/mockifyer-core';

function createMock(url: string, data: string, timestamp: number): MockData {
  const urlObj = new URL(url);
  const baseUrl = url.split('?')[0];
  const params: Record<string, string> = {};
  urlObj.searchParams.forEach((value, key) => {
    params[key] = value;
  });
  
  return {
    request: {
      method: 'GET',
      url: baseUrl,
      headers: {},
      queryParams: params,
    },
    response: {
      status: 200,
      headers: {},
      data,
    },
    timestamp: new Date(timestamp).toISOString(),
  };
}

describe('Query-aware similar matching (memory provider)', () => {
  it('should skip candidates with conflicting query values', async () => {
    // Two mocks with same path but different ?version= values
    const mock1 = createMock('https://api.test/data?version=1', 'version 1', Date.now() - 2000);
    const mock2 = createMock('https://api.test/data?version=2', 'version 2', Date.now() - 1000);
    
    const { instance } = await setupMockifyerForWeb({
      mocks: { default: [mock1, mock2] },
      config: {
        useSimilarMatch: true,
        failOnMissingMock: true,
      },
    });
    
    // Request with version=2 should match mock2, not mock1
    const response = await instance!.get('https://api.test/data', {
      params: { version: '2' },
    });
    
    expect(response.data).toBe('version 2');
    expect(response.headers['x-mockifyer']).toBe('true');
  });

  it('should rank by matching param count then newest', async () => {
    // Three mocks with different query param overlap
    const mockBase = createMock('https://api.test/search', 'no params', Date.now() - 3000);
    const mockOne = createMock('https://api.test/search?q=test', 'one param match', Date.now() - 2000);
    const mockTwo = createMock('https://api.test/search?q=test&limit=10', 'two param match', Date.now() - 1000);
    
    const { instance } = await setupMockifyerForWeb({
      mocks: { default: [mockBase, mockOne, mockTwo] },
      config: {
        useSimilarMatch: true,
        failOnMissingMock: true,
      },
    });
    
    // Request with q=test&limit=10 should match mockTwo (2 matching params)
    const response = await instance!.get('https://api.test/search', {
      params: { q: 'test', limit: '10' },
    });
    
    expect(response.data).toBe('two param match');
  });

  it('should respect useSimilarMatch: { queryParams: "ignore" } escape hatch', async () => {
    const mock = createMock('https://api.test/resource?id=123', 'with id 123', Date.now());
    
    const { instance } = await setupMockifyerForWeb({
      mocks: { default: [mock] },
      config: {
        useSimilarMatch: { queryParams: 'ignore' }, // Path-only legacy mode
        failOnMissingMock: true,
      },
    });
    
    // Should match even though id parameter differs (ignore mode)
    const response = await instance!.get('https://api.test/resource', {
      params: { id: '999' },
    });
    
    expect(response.data).toBe('with id 123');
    expect(response.headers['x-mockifyer']).toBe('true');
  });

  it('should apply ignoreQueryParams before conflict check', async () => {
    // Mock with utm_source (should be ignored) and version (should matter)
    const mock = createMock('https://api.test/data?version=1&utm_source=email', 'version 1', Date.now());
    
    const { instance } = await setupMockifyerForWeb({
      mocks: { default: [mock] },
      config: {
        useSimilarMatch: true,
        requestMatching: {
          ignoreQueryParams: ['utm_source'],
        },
        failOnMissingMock: true,
      },
    });
    
    // Different utm_source should be ignored, same version should match
    const response = await instance!.get('https://api.test/data', {
      params: { version: '1', utm_source: 'twitter' },
    });
    
    expect(response.data).toBe('version 1');
    expect(response.headers['x-mockifyer']).toBe('true');
  });
});
