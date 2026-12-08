/**
 * Test that AbortController signal is properly passed through Node fetch patch
 * during responseDelayMs, so aborting during delay works as expected.
 * 
 * This test uses the memory provider setup like request-matching-gaps.test.ts
 * to ensure mocks load correctly.
 */

import { setupMockifyerForWeb } from '@sgedda/mockifyer-fetch/web';
import { MockData } from '@sgedda/mockifyer-core';

describe('Fetch abort signal with responseDelayMs (Node)', () => {
  it('should abort during responseDelayMs when signal is aborted', async () => {
    const mockWithDelay: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.test/slow',
        headers: {},
        queryParams: {},
      },
      response: {
        status: 200,
        headers: {},
        data: { message: 'slow response' },
      },
      responseDelayMs: 500, // 500ms delay
      timestamp: new Date().toISOString(),
    };

    await setupMockifyerForWeb({
      mocks: { default: [mockWithDelay] },
      config: {
        useGlobalFetch: true, // Patch global fetch to test signal passthrough
      },
    });

    const controller = new AbortController();
    
    // Start the request
    const fetchPromise = fetch('https://api.example.test/slow', { 
      signal: controller.signal 
    });
    
    // Abort after 100ms (before the 500ms delay completes)
    setTimeout(() => controller.abort(), 100);
    
    // Should throw
    await expect(fetchPromise).rejects.toThrow();
    
    // Should be AbortError
    try {
      await fetchPromise;
      fail('Expected fetch to throw');
    } catch (error: any) {
      expect(error.name).toBe('AbortError');
    }
  });

  it('should NOT abort if signal is aborted after delay completes', async () => {
    const mockWithShortDelay: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.test/quick',
        headers: {},
        queryParams: {},
      },
      response: {
        status: 200,
        headers: {},
        data: { message: 'quick response' },
      },
      responseDelayMs: 50, // Short delay
      timestamp: new Date().toISOString(),
    };

    await setupMockifyerForWeb({
      mocks: { default: [mockWithShortDelay] },
      config: {
        useGlobalFetch: true,
      },
    });

    const controller = new AbortController();
    
    const fetchPromise = fetch('https://api.example.test/quick', { 
      signal: controller.signal 
    });
    
    // Abort after 200ms (after the 50ms delay)
    setTimeout(() => controller.abort(), 200);
    
    // Should complete successfully
    const response = await fetchPromise;
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data).toEqual({ message: 'quick response' });
  });

  it('should handle signal from Request object', async () => {
    const mockWithDelay: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.test/req-signal',
        headers: {},
        queryParams: {},
      },
      response: {
        status: 200,
        headers: {},
        data: { ok: true },
      },
      responseDelayMs: 500,
      timestamp: new Date().toISOString(),
    };

    await setupMockifyerForWeb({
      mocks: { default: [mockWithDelay] },
      config: {
        useGlobalFetch: true,
      },
    });

    const controller = new AbortController();
    const request = new Request('https://api.example.test/req-signal', { 
      signal: controller.signal 
    });
    
    const fetchPromise = fetch(request);
    
    setTimeout(() => controller.abort(), 100);
    
    await expect(fetchPromise).rejects.toThrow();
    
    try {
      await fetchPromise;
      fail('Expected fetch to throw');
    } catch (error: any) {
      expect(error.name).toBe('AbortError');
    }
  });
});
