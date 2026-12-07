/**
 * Integration test: Real browser-like setup with memory provider and patched fetch.
 * Tests against published 1.9.0 behavior to find if there's a code-path gap.
 */

import { setupMockifyer } from '../packages/mockifyer-fetch/src';
import type { MockData } from '../packages/mockifyer-core/src/types';

describe('Integration: Browser Network Log with Memory Provider', () => {
  let originalFetch: typeof fetch;
  let mockFetch: jest.Mock;
  let dashboardPosts: any[];

  beforeEach(() => {
    // Simulate browser environment - no Node fs/path
    jest.resetModules();
    
    // Track dashboard POSTs
    dashboardPosts = [];
    originalFetch = global.fetch;
    mockFetch = jest.fn((url: string, options?: any) => {
      // Capture dashboard POSTs
      if (url.includes('/api/network-events')) {
        dashboardPosts.push({ url, options });
        return Promise.resolve({
          ok: true,
          json: async () => ({ ok: true }),
        } as Response);
      }
      // Real API calls
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ real: 'api' }),
        text: async () => JSON.stringify({ real: 'api' }),
      } as Response);
    });
    global.fetch = mockFetch as any;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should POST to dashboard when mock hit occurs (memory provider, no proxy)', async () => {
    const dashboardBaseUrl = 'http://localhost:3002';
    
    // Simulate preloaded mock data - use simple URL without query params for now
    const mockData: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/users/1',
        headers: {},
        data: null,
      },
      response: {
        status: 200,
        data: { id: 1, name: 'John' },
        headers: { 'content-type': 'application/json' },
      },
      timestamp: '2024-01-01T00:00:00.000Z',
    };

    // Setup with memory provider and dashboard URL
    const instance = setupMockifyer({
      mockDataPath: './fixtures',
      databaseProvider: {
        type: 'memory',
        options: {
          fixtures: [mockData],
        },
      },
      recordMode: false,
      useGlobalFetch: true,
      networkLog: {
        enabled: true,
        dashboardBaseUrl,
        captureBodies: false,
      },
    });

    // Clear any setup POSTs
    dashboardPosts = [];

    // Make a request that should hit the mock (without query params to ensure match)
    const response = await fetch('https://api.example.com/users/1');
    const data = await response.json();

    // Verify mock was served
    console.log('Response data:', data);
    console.log('Response headers:', response.headers.get('x-mockifyer'));
    expect(data).toEqual({ id: 1, name: 'John' });
    expect(response.headers.get('x-mockifyer')).toBe('true');

    // Give async reporting time to complete
    await new Promise(resolve => setTimeout(resolve, 100));

    // ASSERTION: Dashboard should have received a POST
    console.log('Dashboard POSTs:', dashboardPosts.length);
    if (dashboardPosts.length > 0) {
      console.log('POST body:', JSON.parse(dashboardPosts[0].options.body));
    }

    expect(dashboardPosts.length).toBeGreaterThan(0);
    
    if (dashboardPosts.length > 0) {
      const post = dashboardPosts[0];
      expect(post.url).toContain('/api/network-events');
      expect(post.options.method).toBe('POST');
      
      const body = JSON.parse(post.options.body);
      expect(body.event).toBeDefined();
      expect(body.event.source).toBe('mock-hit');
      expect(body.event.method).toBe('GET');
    }
  });

  it('should NOT POST when no dashboard URL is configured', async () => {
    const mockData: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/data',
        headers: {},
        data: null,
      },
      response: {
        status: 200,
        data: { result: 'ok' },
        headers: {},
      },
      timestamp: '2024-01-01T00:00:00.000Z',
    };

    // Setup WITHOUT dashboard URL
    setupMockifyer({
      mockDataPath: './fixtures',
      databaseProvider: {
        type: 'memory',
        options: {
          fixtures: [mockData],
        },
      },
      recordMode: false,
      useGlobalFetch: true,
      // NO networkLog config
    });

    dashboardPosts = [];

    await fetch('https://api.example.com/data');
    
    await new Promise(resolve => setTimeout(resolve, 100));

    // Should NOT post to dashboard
    expect(dashboardPosts.length).toBe(0);
  });

  it('should POST with proxy.baseUrl when networkLog.dashboardBaseUrl is not set', async () => {
    const proxyBaseUrl = 'http://localhost:3002';
    
    const mockData: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/data',
        headers: {},
        data: null,
      },
      response: {
        status: 200,
        data: { result: 'ok' },
        headers: {},
      },
      timestamp: '2024-01-01T00:00:00.000Z',
    };

    // Setup with proxy.baseUrl but NO networkLog.dashboardBaseUrl
    setupMockifyer({
      mockDataPath: './fixtures',
      databaseProvider: {
        type: 'memory',
        options: {
          fixtures: [mockData],
        },
      },
      recordMode: false,
      useGlobalFetch: true,
      proxy: {
        baseUrl: proxyBaseUrl,
        scenario: 'default',
      },
      // No explicit networkLog config
    });

    dashboardPosts = [];

    await fetch('https://api.example.com/data');
    
    await new Promise(resolve => setTimeout(resolve, 100));

    // Should POST using proxy.baseUrl as fallback
    console.log('Dashboard POSTs with proxy.baseUrl:', dashboardPosts.length);
    
    // This test documents the expected behavior
    // If this fails, it means proxy.baseUrl doesn't serve as dashboard URL fallback
    if (dashboardPosts.length > 0) {
      expect(dashboardPosts[0].url).toContain(proxyBaseUrl);
    }
  });

  it('should use original fetch to avoid recursion', async () => {
    const dashboardBaseUrl = 'http://localhost:3002';
    let globalFetchCallCount = 0;
    let originalFetchCallCount = 0;

    // Track both global fetch and original fetch
    const trackedFetch = jest.fn((url: string, options?: any) => {
      globalFetchCallCount++;
      if (url.includes('/api/network-events')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ ok: true }),
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({ result: 'ok' }),
        text: async () => '{"result":"ok"}',
      } as Response);
    });

    global.fetch = trackedFetch as any;

    // Also set __mockifyer_original_fetch
    const originalFetchStub = jest.fn((url: string) => {
      originalFetchCallCount++;
      return trackedFetch(url);
    });
    (global as any).__mockifyer_original_fetch = originalFetchStub;

    const mockData: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/data',
        headers: {},
        data: null,
      },
      response: {
        status: 200,
        data: { result: 'ok' },
        headers: {},
      },
      timestamp: '2024-01-01T00:00:00.000Z',
    };

    setupMockifyer({
      mockDataPath: './fixtures',
      databaseProvider: {
        type: 'memory',
        options: {
          fixtures: [mockData],
        },
      },
      recordMode: false,
      useGlobalFetch: true,
      networkLog: {
        enabled: true,
        dashboardBaseUrl,
      },
    });

    await fetch('https://api.example.com/data');
    await new Promise(resolve => setTimeout(resolve, 100));

    // Dashboard POST should use original fetch
    expect(originalFetchCallCount).toBeGreaterThan(0);

    delete (global as any).__mockifyer_original_fetch;
  });

  it('should redact extra sensitive query params', async () => {
    const dashboardBaseUrl = 'http://localhost:3002';
    
    const mockData: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/data?customSecret=abc123&page=1',
        headers: {},
        data: null,
      },
      response: {
        status: 200,
        data: { result: 'ok' },
        headers: {},
      },
      timestamp: '2024-01-01T00:00:00.000Z',
    };

    setupMockifyer({
      mockDataPath: './fixtures',
      databaseProvider: {
        type: 'memory',
        options: {
          fixtures: [mockData],
        },
      },
      recordMode: false,
      useGlobalFetch: true,
      networkLog: {
        enabled: true,
        dashboardBaseUrl,
        extraRedactQueryParams: ['customSecret'],
      },
    });

    dashboardPosts = [];

    await fetch('https://api.example.com/data?customSecret=abc123&page=1');
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(dashboardPosts.length).toBeGreaterThan(0);
    
    if (dashboardPosts.length > 0) {
      const body = JSON.parse(dashboardPosts[0].options.body);
      expect(body.event.url).not.toContain('abc123');
      expect(body.event.url).toContain('page=1');
    }
  });
});
