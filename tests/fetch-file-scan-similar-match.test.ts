/**
 * Test query-aware similar matching in fetch file-scan (no-provider) path.
 * File-scan path is used when NO databaseProvider is configured.
 */

import { setupMockifyer } from '@sgedda/mockifyer-fetch';
import path from 'path';
import fs from 'fs';

describe('Fetch file-scan similar match (query-aware)', () => {
  const testMockDataPath = path.join(__dirname, './test-mock-data-fetch-similar');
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

  it('should match correct mock based on query param value', async () => {
    // Create mocks on disk
    const scenarioDir = path.join(testMockDataPath, '_scratch', 'api.test', 'hotels');
    fs.mkdirSync(scenarioDir, { recursive: true });

    fs.writeFileSync(
      path.join(scenarioDir, 'istanbul.json'),
      JSON.stringify({
        request: {
          method: 'GET',
          url: 'https://api.test/hotels?city=istanbul',
          headers: {},
          queryParams: { city: 'istanbul' },
        },
        response: {
          status: 200,
          data: { city: 'Istanbul', hotels: 42 },
          headers: {},
        },
        timestamp: new Date('2024-01-01').toISOString(),
      }, null, 2)
    );

    fs.writeFileSync(
      path.join(scenarioDir, 'bangkok.json'),
      JSON.stringify({
        request: {
          method: 'GET',
          url: 'https://api.test/hotels?city=bangkok',
          headers: {},
          queryParams: { city: 'bangkok' },
        },
        response: {
          status: 200,
          data: { city: 'Bangkok', hotels: 38 },
          headers: {},
        },
        timestamp: new Date('2024-01-01').toISOString(), // Older timestamp
      }, null, 2)
    );

    const originalFetch = global.fetch;
    try {
      delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;

      await setupMockifyer({
        mockDataPath: testMockDataPath,
        recordMode: false,
        useSimilarMatch: true,
        useGlobalFetch: true,
      });

      // Request bangkok with extra page param (non-exact) should match bangkok, NOT istanbul
      const response = await fetch('https://api.test/hotels?city=bangkok&page=2');
      const data = await response.json();

      expect(data).toEqual({ city: 'Bangkok', hotels: 38 });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('should not match when query conflicts with all candidates', async () => {
    const scenarioDir = path.join(testMockDataPath, '_scratch', 'api.test', 'hotels');
    fs.mkdirSync(scenarioDir, { recursive: true });

    fs.writeFileSync(
      path.join(scenarioDir, 'istanbul.json'),
      JSON.stringify({
        request: {
          method: 'GET',
          url: 'https://api.test/hotels?city=istanbul',
          headers: {},
          queryParams: { city: 'istanbul' },
        },
        response: {
          status: 200,
          data: { city: 'Istanbul', hotels: 42 },
          headers: {},
        },
        timestamp: new Date().toISOString(),
      }, null, 2)
    );

    fs.writeFileSync(
      path.join(scenarioDir, 'bangkok.json'),
      JSON.stringify({
        request: {
          method: 'GET',
          url: 'https://api.test/hotels?city=bangkok',
          headers: {},
          queryParams: { city: 'bangkok' },
        },
        response: {
          status: 200,
          data: { city: 'Bangkok', hotels: 38 },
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
        useSimilarMatch: true,
        useGlobalFetch: true,
      });

      // Request paris should NOT match istanbul or bangkok (conflicting city values)
      // Will hit real network and fail
      await expect(
        fetch('https://api.test/hotels?city=paris')
      ).rejects.toThrow(/fetch failed/);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('should use path-only matching with queryParams: ignore', async () => {
    const scenarioDir = path.join(testMockDataPath, '_scratch', 'api.test', 'hotels');
    fs.mkdirSync(scenarioDir, { recursive: true });

    fs.writeFileSync(
      path.join(scenarioDir, 'istanbul.json'),
      JSON.stringify({
        request: {
          method: 'GET',
          url: 'https://api.test/hotels?city=istanbul',
          headers: {},
          queryParams: { city: 'istanbul' },
        },
        response: {
          status: 200,
          data: { city: 'Istanbul', hotels: 42 },
          headers: {},
        },
        timestamp: new Date('2024-01-01').toISOString(),
      }, null, 2)
    );

    const originalFetch = global.fetch;
    try {
      delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;

      await setupMockifyer({
        mockDataPath: testMockDataPath,
        recordMode: false,
        useSimilarMatch: { queryParams: 'ignore' }, // Legacy path-only behavior
        useGlobalFetch: true,
      });

      // With queryParams: ignore, any city value should match (old behavior)
      const response = await fetch('https://api.test/hotels?city=paris');
      const data = await response.json();

      expect(data).toEqual({ city: 'Istanbul', hotels: 42 });
    } finally {
      global.fetch = originalFetch;
    }
  });
});
