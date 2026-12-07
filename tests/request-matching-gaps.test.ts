/**
 * Tests for request matching gaps fixed in this PR:
 * 1. ignoreQueryParams not implemented
 * 2. AbortSignal not respected in responseDelayMs
 * 3. useSimilarMatch only matches on path (not query-aware)
 * 4. Matching on full URL including origin (no origin-relative option)
 */

import { setupMockifyerForWeb } from '@sgedda/mockifyer-fetch/web';
import { MockData } from '@sgedda/mockifyer-core';

// Helper to create a fixture
function createFixture(url: string, delay?: number): MockData {
  // Strip query params from URL and put them in queryParams field
  const { baseUrl, queryParams } = splitUrlAndParams(url);
  
  return {
    request: {
      method: 'GET',
      url: baseUrl,
      headers: {},
      queryParams,
    },
    response: {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { ok: true, url, ...(delay ? { delay } : {}) },
    },
    timestamp: '2026-01-01T00:00:00.000Z',
    ...(delay ? { responseDelayMs: delay } : {}),
  };
}

function splitUrlAndParams(url: string): { baseUrl: string; queryParams: Record<string, string> } {
  try {
    const urlObj = new URL(url);
    const baseUrl = url.split('?')[0];
    const params: Record<string, string> = {};
    urlObj.searchParams.forEach((value, key) => {
      params[key] = value;
    });
    return { baseUrl, queryParams: params };
  } catch {
    return { baseUrl: url, queryParams: {} };
  }
}

describe('Request Matching Gaps', () => {
  describe('Gap 1: ignoreQueryParams', () => {
    it('should match requests when ignoreQueryParams is configured', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('https://api.example.test/v1/items?lat=1&lon=2')],
        },
        failOnMissingMock: true,
        config: {
          requestMatching: {
            ignoreQueryParams: ['city'],
          },
        },
      });

      // Should match even with extra 'city' param
      const response = await instance!.get('https://api.example.test/v1/items', {
        params: { lat: '1', lon: '2', city: 'X' },
      });

      expect(response.status).toBe(200);
      expect(response.data).toEqual({ ok: true, url: 'https://api.example.test/v1/items?lat=1&lon=2' });
    });

    it('should not match when non-ignored params differ', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('https://api.example.test/v1/items?lat=1&lon=2')],
        },
        failOnMissingMock: true,
        config: {
          requestMatching: {
            ignoreQueryParams: ['city'],
          },
        },
      });

      // Should NOT match because lat differs
      await expect(
        instance!.get('https://api.example.test/v1/items', {
          params: { lat: '999', lon: '2', city: 'X' },
        })
      ).rejects.toThrow();
    });

    it('should ignore multiple query params', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('https://api.example.test/v1/search?q=test')],
        },
        failOnMissingMock: true,
        config: {
          requestMatching: {
            ignoreQueryParams: ['timestamp', 'nonce', 'sessionId'],
          },
        },
      });

      const response = await instance!.get('https://api.example.test/v1/search', {
        params: { q: 'test', timestamp: '123456', nonce: 'abc', sessionId: 'xyz' },
      });

      expect(response.status).toBe(200);
    });
  });

  describe('Gap 2: AbortSignal handling', () => {
    it('should abort immediately if signal is already aborted', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('https://api.example.test/slow', 3000)],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
      });

      const ac = new AbortController();
      ac.abort();

      const startTime = Date.now();
      await expect(
        fetch('https://api.example.test/slow', { signal: ac.signal })
      ).rejects.toThrow(/abort/i);
      const duration = Date.now() - startTime;

      // Should abort immediately, not wait for delay
      expect(duration).toBeLessThan(100);
    });

    it('should abort during responseDelayMs', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('https://api.example.test/slow', 3000)],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
      });

      const ac = new AbortController();
      setTimeout(() => ac.abort(), 200);

      const startTime = Date.now();
      await expect(
        fetch('https://api.example.test/slow', { signal: ac.signal })
      ).rejects.toThrow(/abort/i);
      const duration = Date.now() - startTime;

      // Should abort around 200ms, not wait for 3000ms
      expect(duration).toBeGreaterThan(150);
      expect(duration).toBeLessThan(500);
    });

    it('should handle abort with Request object carrying signal', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('https://api.example.test/slow', 2000)],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
      });

      const ac = new AbortController();
      const request = new Request('https://api.example.test/slow', { signal: ac.signal });

      setTimeout(() => ac.abort(), 100);

      const startTime = Date.now();
      await expect(fetch(request)).rejects.toThrow(/abort/i);
      const duration = Date.now() - startTime;

      expect(duration).toBeLessThan(500);
    });

    it('should complete normally when not aborted', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('https://api.example.test/normal', 100)],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
      });

      const ac = new AbortController();

      const response = await fetch('https://api.example.test/normal', { signal: ac.signal });

      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.ok).toBe(true);
    });
  });

  describe('Gap 3: useSimilarMatch query awareness', () => {
    it('should prefer candidates with more matching query params', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('https://api.example.test/rates'),
            createFixture('https://api.example.test/rates?date=2026-01-01'),
            createFixture('https://api.example.test/rates?date=2026-01-01&currency=EUR'),
          ],
        },
        failOnMissingMock: false,
        config: {
          useSimilarMatch: true,
        },
      });

      // Should prefer the fixture with more matching query params
      const response = await instance!.get('https://api.example.test/rates', {
        params: { date: '2026-01-01', currency: 'EUR' },
      });

      expect(response.status).toBe(200);
      // Should match the fixture with both date and currency
      expect(response.data.url).toBe('https://api.example.test/rates?date=2026-01-01&currency=EUR');
    });

    it('should NOT serve candidates where query params conflict', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('https://api.example.test/rates?base=EUR')],
        },
        failOnMissingMock: true,
        config: {
          useSimilarMatch: true,
        },
      });

      // Should NOT match because base param differs
      await expect(
        instance!.get('https://api.example.test/rates', {
          params: { base: 'GBP' },
        })
      ).rejects.toThrow();
    });

    it('should match when request has subset of fixture params', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('https://api.example.test/rates?base=EUR&date=2026-01-01')],
        },
        config: {
          useSimilarMatch: true,
        },
      });

      // Request has fewer params but they match
      const response = await instance!.get('https://api.example.test/rates', {
        params: { base: 'EUR' },
      });

      expect(response.status).toBe(200);
    });

    it('should match when request has superset of fixture params (no conflicts)', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('https://api.example.test/rates?base=EUR')],
        },
        config: {
          useSimilarMatch: true,
        },
      });

      // Request has more params but no conflicts
      const response = await instance!.get('https://api.example.test/rates', {
        params: { base: 'EUR', extra: 'value' },
      });

      expect(response.status).toBe(200);
    });
  });

  describe('Gap 4: origin-relative matching', () => {
    it('should match across origins when originRelative is true', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('http://localhost:3000/api/users?id=123')],
        },
        failOnMissingMock: true,
        config: {
          requestMatching: {
            originRelative: true,
          },
        },
      });

      // Should match even though origin differs
      const response = await instance!.get('https://production.example.com/api/users', {
        params: { id: '123' },
      });

      expect(response.status).toBe(200);
    });

    it('should NOT match across origins when originRelative is false (default)', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('http://localhost:3000/api/users?id=123')],
        },
        failOnMissingMock: true,
      });

      // Should NOT match because origin differs
      await expect(
        instance!.get('https://production.example.com/api/users', {
          params: { id: '123' },
        })
      ).rejects.toThrow();
    });

    it('should match relative URLs with originRelative', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('http://localhost:3000/api/data')],
        },
        failOnMissingMock: true,
        config: {
          requestMatching: {
            originRelative: true,
          },
        },
      });

      // Relative URL should match
      const response = await instance!.get('/api/data');

      expect(response.status).toBe(200);
    });

    it('should work with both originRelative and ignoreQueryParams', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [createFixture('http://localhost/api/items?lat=1&lon=2')],
        },
        failOnMissingMock: true,
        config: {
          requestMatching: {
            originRelative: true,
            ignoreQueryParams: ['timestamp'],
          },
        },
      });

      const response = await instance!.get('https://production.com/api/items', {
        params: { lat: '1', lon: '2', timestamp: '999' },
      });

      expect(response.status).toBe(200);
    });
  });

  describe('Combined scenarios', () => {
    it('should handle all gaps together', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('http://localhost/api/search?q=test&lang=en', 100),
          ],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
        config: {
          useSimilarMatch: true,
          requestMatching: {
            originRelative: true,
            ignoreQueryParams: ['sessionId', 'nonce'],
          },
        },
      });

      // Test with AbortController
      const ac = new AbortController();

      const response = await fetch(
        'https://production.com/api/search?q=test&lang=en&sessionId=xyz&nonce=abc',
        { signal: ac.signal }
      );

      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.ok).toBe(true);
    });
  });

  describe('Follow-up enhancements', () => {
    it('should apply ignoreQueryParams BEFORE conflict check in similar match', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('http://localhost/api/data?id=1&utm_source=test', 100),
          ],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
        config: {
          useSimilarMatch: true,
          requestMatching: {
            ignoreQueryParams: ['utm_source'],
          },
        },
      });

      // Should match even though utm_source differs, because it's ignored
      const response = await fetch('http://localhost/api/data?id=1&utm_source=different');
      expect(response.status).toBe(200);
    });

    it('should match query params with exact string (case-insensitive)', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('http://localhost/api/test?a=1&Session_ID=xyz', 100),
          ],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
        config: {
          requestMatching: {
            ignoreQueryParams: ['session_id'], // lowercase
          },
        },
      });

      // Should match even though Session_ID case differs
      const response = await fetch('http://localhost/api/test?a=1&SESSION_ID=abc');
      expect(response.status).toBe(200);
    });

    it('should match query params with RegExp pattern', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('http://localhost/api/test?a=1&utm_campaign=x&utm_medium=y', 100),
          ],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
        config: {
          requestMatching: {
            ignoreQueryParams: [/^utm_/i],
          },
        },
      });

      // Should ignore all params starting with utm_
      const response = await fetch('http://localhost/api/test?a=1&utm_campaign=z&utm_medium=w');
      expect(response.status).toBe(200);
    });

    it('should match query params with string regex form "/^utm_/i"', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('http://localhost/api/test?a=1&UTM_SOURCE=x', 100),
          ],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
        config: {
          requestMatching: {
            ignoreQueryParams: ['/^utm_/i'], // string form
          },
        },
      });

      // Should ignore UTM_SOURCE
      const response = await fetch('http://localhost/api/test?a=1&UTM_SOURCE=y');
      expect(response.status).toBe(200);
    });

    it('should combine regex patterns with similar match', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('http://localhost/api/data?id=1&_v=123&_t=456', 100),
          ],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
        config: {
          useSimilarMatch: true,
          requestMatching: {
            ignoreQueryParams: [/^_/], // ignore params starting with underscore
          },
        },
      });

      const response = await fetch('http://localhost/api/data?id=1&_v=789&_t=999');
      expect(response.status).toBe(200);
    });

    it('should use query-aware strict matching by default (useSimilarMatch: true)', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('http://localhost/api/search?q=apple', 101),
            createFixture('http://localhost/api/search?q=orange', 102),
          ],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
        config: {
          useSimilarMatch: true,
        },
      });

      const response1 = await fetch('http://localhost/api/search?q=apple');
      const data1 = await response1.json();
      expect(data1.delay).toBe(101);

      const response2 = await fetch('http://localhost/api/search?q=orange');
      const data2 = await response2.json();
      expect(data2.delay).toBe(102);
    });

    it('should use query-aware strict matching with { queryParams: "strict" }', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('http://localhost/api/search?q=apple', 101),
            createFixture('http://localhost/api/search?q=orange', 102),
          ],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
        config: {
          useSimilarMatch: { queryParams: 'strict' },
        },
      });

      const response1 = await fetch('http://localhost/api/search?q=apple');
      const data1 = await response1.json();
      expect(data1.delay).toBe(101);

      const response2 = await fetch('http://localhost/api/search?q=orange');
      const data2 = await response2.json();
      expect(data2.delay).toBe(102);
    });

    it('should use path-only matching with { queryParams: "ignore" } (legacy)', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('http://localhost/api/search?q=apple', 101),
          ],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
        config: {
          useSimilarMatch: { queryParams: 'ignore' },
        },
      });

      // Should match regardless of query params
      const response = await fetch('http://localhost/api/search?q=orange');
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.delay).toBe(101); // Got the apple mock even though we asked for orange
    });

    it('should disable similar matching with useSimilarMatch: false', async () => {
      const { instance } = await setupMockifyerForWeb({
        mocks: {
          default: [
            createFixture('http://localhost/api/exact?id=1', 100),
            createFixture('http://localhost/api/exact?id=2', 200),
          ],
        },
        failOnMissingMock: true,
        useGlobalFetch: true,
        config: {
          useSimilarMatch: false,
        },
      });

      // With similar match disabled, we need exact match (including query params)
      const response1 = await fetch('http://localhost/api/exact?id=1');
      const data1 = await response1.json();
      expect(data1.delay).toBe(100); // Got exact match

      const response2 = await fetch('http://localhost/api/exact?id=2');
      const data2 = await response2.json();
      expect(data2.delay).toBe(200); // Got exact match
    });
  });
});
