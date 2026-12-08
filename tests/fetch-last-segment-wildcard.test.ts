/**
 * Test last-segment wildcard in similar matching with similarMatchIgnoreAllQueryParams.
 * Regression from #607: /api/users/1 should match /api/users/2 when ignoring all query params.
 */

import { setupMockifyer } from '@sgedda/mockifyer-fetch';
import path from 'path';
import fs from 'fs';

describe('Fetch last-segment wildcard (similarMatchIgnoreAllQueryParams)', () => {
  const testMockDataPath = path.join(__dirname, './test-mock-data-wildcard');
  let prevDomainPathRulesMode: string | undefined;

  beforeEach(() => {
    prevDomainPathRulesMode = process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE;
    process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE = 'off';

    if (fs.existsSync(testMockDataPath)) {
      fs.rmSync(testMockDataPath, { recursive: true, force: true });
    }
    fs.mkdirSync(testMockDataPath, { recursive: true });
  });

  afterEach(() => {
    if (prevDomainPathRulesMode === undefined) {
      delete process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE;
    } else {
      process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE = prevDomainPathRulesMode;
    }

    delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;

    if (fs.existsSync(testMockDataPath)) {
      fs.rmSync(testMockDataPath, { recursive: true, force: true });
    }
  });

  it('should match /api/users/1 to mock for /api/users/2 (last segment wildcard)', async () => {
    // Create mock for /api/users/2
    const scenarioDir = path.join(testMockDataPath, '_scratch', 'api.test', 'api', 'users', '2');
    fs.mkdirSync(scenarioDir, { recursive: true });

    fs.writeFileSync(
      path.join(scenarioDir, 'GET.json'),
      JSON.stringify({
        request: {
          method: 'GET',
          url: 'https://api.test/api/users/2',
          headers: {},
          queryParams: {},
        },
        response: {
          status: 200,
          data: { id: 2, name: 'User 2' },
          headers: {},
        },
        timestamp: new Date().toISOString(),
      }, null, 2)
    );

    const originalFetch = global.fetch;
    try {
      delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;

      await setupMockifyer({
        mockDataPath: testMockDataPath,
        recordMode: false,
        similarMatchIgnoreAllQueryParams: true, // Enables last-segment wildcard
        useGlobalFetch: true,
      });

      // Request /api/users/1 should match /api/users/2 (wildcard on last segment)
      const response = await fetch('https://api.test/api/users/1');
      const data = await response.json();

      expect(data).toEqual({ id: 2, name: 'User 2' });
      expect(response.headers.get('x-mockifyer')).toBe('true');
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('should match /api/items/abc to mock for /api/items/xyz (last segment differs)', async () => {
    const scenarioDir = path.join(testMockDataPath, '_scratch', 'api.test', 'api', 'items', 'xyz');
    fs.mkdirSync(scenarioDir, { recursive: true });

    fs.writeFileSync(
      path.join(scenarioDir, 'GET.json'),
      JSON.stringify({
        request: {
          method: 'GET',
          url: 'https://api.test/api/items/xyz',
          headers: {},
          queryParams: {},
        },
        response: {
          status: 200,
          data: { item: 'xyz', available: true },
          headers: {},
        },
        timestamp: new Date().toISOString(),
      }, null, 2)
    );

    const originalFetch = global.fetch;
    try {
      delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;

      await setupMockifyer({
        mockDataPath: testMockDataPath,
        recordMode: false,
        similarMatchIgnoreAllQueryParams: true,
        useGlobalFetch: true,
      });

      // Request /api/items/abc should match /api/items/xyz (same base, different last segment)
      const response = await fetch('https://api.test/api/items/abc');
      const data = await response.json();

      expect(data).toEqual({ item: 'xyz', available: true });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('should NOT match paths with different segment counts', async () => {
    const scenarioDir = path.join(testMockDataPath, '_scratch', 'api.test', 'api', 'users', '2');
    fs.mkdirSync(scenarioDir, { recursive: true });

    fs.writeFileSync(
      path.join(scenarioDir, 'GET.json'),
      JSON.stringify({
        request: {
          method: 'GET',
          url: 'https://api.test/api/users/2',
          headers: {},
          queryParams: {},
        },
        response: {
          status: 200,
          data: { id: 2, name: 'User 2' },
          headers: {},
        },
        timestamp: new Date().toISOString(),
      }, null, 2)
    );

    const originalFetch = global.fetch;
    try {
      delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;

      await setupMockifyer({
        mockDataPath: testMockDataPath,
        recordMode: false,
        similarMatchIgnoreAllQueryParams: true,
        useGlobalFetch: true,
      });

      // /api/users has different length than /api/users/2 - should not match
      await expect(
        fetch('https://api.test/api/users')
      ).rejects.toThrow(/fetch failed/);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('should NOT use wildcard when similarMatchIgnoreAllQueryParams is false', async () => {
    const scenarioDir = path.join(testMockDataPath, '_scratch', 'api.test', 'api', 'users', '2');
    fs.mkdirSync(scenarioDir, { recursive: true });

    fs.writeFileSync(
      path.join(scenarioDir, 'GET.json'),
      JSON.stringify({
        request: {
          method: 'GET',
          url: 'https://api.test/api/users/2',
          headers: {},
          queryParams: {},
        },
        response: {
          status: 200,
          data: { id: 2, name: 'User 2' },
          headers: {},
        },
        timestamp: new Date().toISOString(),
      }, null, 2)
    );

    const originalFetch = global.fetch;
    try {
      delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;

      await setupMockifyer({
        mockDataPath: testMockDataPath,
        recordMode: false,
        useSimilarMatch: true, // similarMatchIgnoreAllQueryParams NOT set
        useGlobalFetch: true,
      });

      // Without similarMatchIgnoreAllQueryParams, /users/1 should NOT match /users/2
      await expect(
        fetch('https://api.test/api/users/1')
      ).rejects.toThrow(/fetch failed/);
    } finally {
      global.fetch = originalFetch;
    }
  });
});
