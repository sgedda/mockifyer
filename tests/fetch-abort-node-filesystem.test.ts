/**
 * Test abort signal passthrough in Node global fetch patch with responseDelayMs.
 * Uses filesystem mocks with inline record-then-replay pattern.
 */

import { setupMockifyer } from '@sgedda/mockifyer-fetch';
import path from 'path';
import fs from 'fs';

describe('Fetch abort signal (Node global patch with responseDelayMs)', () => {
  const testMockDataPath = path.join(__dirname, './test-mock-data-abort-fs');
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

  it('should abort during responseDelayMs when signal is aborted', async () => {
    const payload = { message: 'slow response' };
    const originalFetch = global.fetch;

    try {
      // Step 1: Record
      delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => payload,
        text: async () => JSON.stringify(payload),
      } as Response);

      const recorder = setupMockifyer({
        mockDataPath: testMockDataPath,
        recordMode: true,
        recordResponses: true,
        useGlobalFetch: false,
      });

      await recorder.get('https://api.test/slow');

      // Step 2: Add responseDelayMs to recorded mock
      const scratchDir = path.join(testMockDataPath, '_scratch');
      const files = fs.readdirSync(scratchDir, { recursive: true, withFileTypes: true });
      for (const file of files) {
        if (file.isFile() && file.name.endsWith('.json')) {
          const fullPath = path.join(file.path || scratchDir, file.name);
          const mockData = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
          mockData.responseDelayMs = 500;
          fs.writeFileSync(fullPath, JSON.stringify(mockData, null, 2));
        }
      }

      // Step 3: Replay with global fetch patch
      global.fetch = originalFetch;
      delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;

      await setupMockifyer({
        mockDataPath: testMockDataPath,
        recordMode: false,
        useGlobalFetch: true,
      });

      // Step 4: Test abort
      const controller = new AbortController();
      const fetchPromise = fetch('https://api.test/slow', {
        signal: controller.signal,
      });

      setTimeout(() => controller.abort(), 100);

      try {
        await fetchPromise;
        fail('Expected fetch to throw');
      } catch (error: any) {
        expect(error.name).toBe('AbortError');
      }
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('should handle abort with Request object carrying signal', async () => {
    const payload = { ok: true };
    const originalFetch = global.fetch;

    try {
      // Record
      delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => payload,
        text: async () => JSON.stringify(payload),
      } as Response);

      const recorder = setupMockifyer({
        mockDataPath: testMockDataPath,
        recordMode: true,
        recordResponses: true,
        useGlobalFetch: false,
      });

      await recorder.get('https://api.test/req-signal');

      // Add responseDelayMs
      const scratchDir = path.join(testMockDataPath, '_scratch');
      const files = fs.readdirSync(scratchDir, { recursive: true, withFileTypes: true });
      for (const file of files) {
        if (file.isFile() && file.name.endsWith('.json')) {
          const fullPath = path.join(file.path || scratchDir, file.name);
          const mockData = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
          mockData.responseDelayMs = 500;
          fs.writeFileSync(fullPath, JSON.stringify(mockData, null, 2));
        }
      }

      // Replay
      global.fetch = originalFetch;
      delete (global as { __mockifyer_original_fetch?: unknown }).__mockifyer_original_fetch;

      await setupMockifyer({
        mockDataPath: testMockDataPath,
        recordMode: false,
        useGlobalFetch: true,
      });

      // Test abort with Request
      const controller = new AbortController();
      const request = new Request('https://api.test/req-signal', {
        signal: controller.signal,
      });

      const fetchPromise = fetch(request);
      setTimeout(() => controller.abort(), 100);

      try {
        await fetchPromise;
        fail('Expected fetch to throw');
      } catch (error: any) {
        expect(error.name).toBe('AbortError');
      }
    } finally {
      global.fetch = originalFetch;
    }
  });
});
