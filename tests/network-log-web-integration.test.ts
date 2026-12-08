/**
 * Integration test: setupMockifyerForWeb with memory provider + dashboard reporting
 * Tests the BROWSER entry (index.browser.ts) to catch no-op stubs.
 */

import { setupMockifyerForWeb } from '../packages/mockifyer-fetch/src/web';
import type { MockData } from '../packages/mockifyer-core/src/types';

// Force browser resolution by importing from the browser entry
import '../packages/mockifyer-core/dist/index.browser';

describe('Web Setup: Network Log Integration', () => {
  let dashboardPosts: Array<{ url: string; body: string }> = [];
  let originalFetch: typeof fetch;

  beforeAll(() => {
    originalFetch = global.fetch;
  });

  beforeEach(() => {
    dashboardPosts = [];
    
    // Mock fetch to capture dashboard POSTs
    global.fetch = jest.fn(async (url: string | Request | URL, init?: RequestInit) => {
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      
      if (urlStr.includes('/api/network-events')) {
        dashboardPosts.push({
          url: urlStr,
          body: init?.body as string || '',
        });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      
      // Real API
      return new Response(JSON.stringify({ real: 'api' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    dashboardPosts = [];
  });

  it('should POST to dashboard when mock hit occurs (memory provider)', async () => {
    const dashboardBaseUrl = 'http://localhost:3002';
    const mockData: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/users/1',
        headers: {},
      },
      response: {
        status: 200,
        data: { id: 1, name: 'John' },
        headers: {},
      },
      timestamp: '2024-01-01T00:00:00.000Z',
      scenario: 'default',
    };

    const result = await setupMockifyerForWeb({
      mocks: [mockData],
      scenario: 'default',
      mode: 'on',
      useGlobalFetch: true,
      config: {
        networkLog: {
          enabled: true,
          dashboardBaseUrl,
        },
      },
    });

    expect(result.status).toBe('active');
    
    // Clear any POSTs from setup
    dashboardPosts = [];

    // Make request that should hit the mock
    const response = await fetch('https://api.example.com/users/1');
    const data = await response.json();

    expect(data).toEqual({ id: 1, name: 'John' });

    // Wait for async reporting
    await new Promise(resolve => setTimeout(resolve, 100));

    // Should have POSTed to dashboard
    expect(dashboardPosts.length).toBeGreaterThan(0);
    
    const dashboardPost = dashboardPosts.find(p => p.url.includes('/api/network-events'));
    expect(dashboardPost).toBeDefined();
    
    if (dashboardPost) {
      const body = JSON.parse(dashboardPost.body);
      expect(body.event.method).toBe('GET');
      expect(body.event.url).toContain('api.example.com/users/1');
      expect(body.event.source).toMatch(/^mock/); // 'mock' or 'mock-hit'
    }
  });

  it('should NOT POST when no dashboard URL is configured', async () => {
    const mockData: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/data',
        headers: {},
      },
      response: {
        status: 200,
        data: { result: 'mocked' },
        headers: {},
      },
      timestamp: '2024-01-01T00:00:00.000Z',
      scenario: 'default',
    };

    const result = await setupMockifyerForWeb({
      mocks: [mockData],
      scenario: 'default',
      mode: 'on',
      useGlobalFetch: true,
      // No networkLog config
    });

    expect(result.status).toBe('active');
    
    dashboardPosts = [];

    await fetch('https://api.example.com/data');

    // Wait for any async activity
    await new Promise(resolve => setTimeout(resolve, 100));

    // Should NOT have POSTed to dashboard
    const dashboardPost = dashboardPosts.find(p => p.url.includes('/api/network-events'));
    expect(dashboardPost).toBeUndefined();
  });
});
