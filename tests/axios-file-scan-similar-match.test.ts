/**
 * Test query-aware similar matching in axios file-scan path.
 * File-scan path is used when NO databaseProvider is configured.
 */

import axios from 'axios';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { setupMockifyer } from '@sgedda/mockifyer-axios';

describe('Axios file-scan similar match (query-aware)', () => {
  let mockDataPath: string;
  let prevDomainPathRulesMode: string | undefined;

  beforeEach(() => {
    prevDomainPathRulesMode = process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE;
    process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE = 'off';

    mockDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-axios-filescan-'));
    console.log('Mock data path:', mockDataPath);

    // Create mocks on disk
    const scenarioDir = path.join(mockDataPath, '_scratch', 'api.test', 'hotels');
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
        timestamp: new Date('2024-01-02').toISOString(), // Newer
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
        timestamp: new Date('2024-01-01').toISOString(), // Older
      }, null, 2)
    );
  });

  afterEach(() => {
    if (prevDomainPathRulesMode === undefined) {
      delete process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE;
    } else {
      process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE = prevDomainPathRulesMode;
    }

    fs.rmSync(mockDataPath, { recursive: true, force: true });
  });

  it('should match correct mock based on query param value', async () => {
    const client = setupMockifyer({
      mockDataPath,
      recordMode: false,
      useSimilarMatch: true,
      useGlobalAxios: false,
    });

    // Request bangkok with extra page param (non-exact) should match bangkok, NOT istanbul
    const response = await client.get('https://api.test/hotels?city=bangkok&page=2');

    expect(response.data).toEqual({ city: 'Bangkok', hotels: 38 });
  });

  it('should not match when query conflicts with all candidates', async () => {
    const client = setupMockifyer({
      mockDataPath,
      recordMode: false,
      useSimilarMatch: true,
      useGlobalAxios: false,
    });

    // Request paris should NOT match istanbul or bangkok (conflicting city values)
    await expect(
      client.get('https://api.test/hotels?city=paris')
    ).rejects.toThrow();
  });

  it('should use path-only matching with queryParams: ignore', async () => {
    const client = setupMockifyer({
      mockDataPath,
      recordMode: false,
      useSimilarMatch: { queryParams: 'ignore' }, // Legacy path-only behavior
      useGlobalAxios: false,
    });

    // With queryParams: ignore, any city value should match (old behavior)
    const response = await client.get('https://api.test/hotels?city=paris');

    expect(response.data).toEqual({ city: 'Istanbul', hotels: 42 }); // Returns newer one
  });
});
