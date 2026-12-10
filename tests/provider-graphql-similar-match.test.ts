/**
 * Provider similar match must not reuse a GraphQL body for a different document.
 * The file-scan path already skips GraphQL. Memory / Redis / device providers
 * go through findBestMatchingMockFromProvider, which did not.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { setupMockifyer } from '@sgedda/mockifyer-fetch';
import type { MockData } from '@sgedda/mockifyer-core';

describe('provider similar match skips GraphQL', () => {
  const testMockDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-gql-similar-'));
  let prevDomainPathRulesMode: string | undefined;
  let originalFetch: typeof fetch;

  const userMock: MockData = {
    request: {
      method: 'POST',
      url: 'https://api.test/graphql',
      headers: { 'content-type': 'application/json' },
      data: { query: 'query GetUser { user { id } }', variables: { id: '1' } },
    },
    response: {
      status: 200,
      data: { data: { user: { id: '1', name: 'Ada' } } },
      headers: { 'content-type': 'application/json' },
    },
    timestamp: '2024-01-01T00:00:00.000Z',
  };

  beforeEach(() => {
    prevDomainPathRulesMode = process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE;
    process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE = 'off';
    originalFetch = global.fetch;
    delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;
    if (prevDomainPathRulesMode === undefined) {
      delete process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE;
    } else {
      process.env.MOCKIFYER_DOMAIN_PATH_RULES_MODE = prevDomainPathRulesMode;
    }
  });

  afterAll(() => {
    fs.rmSync(testMockDataPath, { recursive: true, force: true });
  });

  it('does not serve GetUser when the request is GetOrder', async () => {
    await setupMockifyer({
      mockDataPath: testMockDataPath,
      recordMode: false,
      useSimilarMatch: true,
      useGlobalFetch: true,
      failOnMissingMock: true,
      databaseProvider: {
        type: 'memory',
        options: { fixtures: [userMock] },
      },
    });

    await expect(
      fetch('https://api.test/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'query GetOrder { order { id } }', variables: {} }),
      })
    ).rejects.toThrow(/No mock data found/);
  });

  it('still replays an exact GraphQL document', async () => {
    await setupMockifyer({
      mockDataPath: testMockDataPath,
      recordMode: false,
      useSimilarMatch: true,
      useGlobalFetch: true,
      failOnMissingMock: true,
      databaseProvider: {
        type: 'memory',
        options: { fixtures: [userMock] },
      },
    });

    const response = await fetch('https://api.test/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'query GetUser { user { id } }', variables: { id: '1' } }),
    });
    await expect(response.json()).resolves.toEqual({ data: { user: { id: '1', name: 'Ada' } } });
  });
});
