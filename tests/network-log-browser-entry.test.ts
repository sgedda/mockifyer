/**
 * Test browser entry point for network event emission.
 * This test MUST import from the browser build to catch no-op stubs.
 */

describe('Browser Entry: emitMockifyerNetworkEvent', () => {
  let dashboardPosts: Array<{ url: string; body: string }> = [];
  let originalFetch: typeof fetch;

  beforeAll(() => {
    originalFetch = global.fetch;
    // Store original fetch for browser entry to find
    (global as any).__mockifyer_original_fetch = global.fetch;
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
      
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    // Update the stored original fetch
    (global as any).__mockifyer_original_fetch = global.fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    (global as any).__mockifyer_original_fetch = originalFetch;
    dashboardPosts = [];
  });

  it('should POST to dashboard when dashboardBaseUrl is configured', async () => {
    // Import browser entry AFTER fetch is mocked
    jest.resetModules();
    const { emitMockifyerNetworkEvent } = await import(
      '../packages/mockifyer-core/dist/index.browser'
    );

    const dashboardBaseUrl = 'http://localhost:3002';
    
    emitMockifyerNetworkEvent({
      config: {
        networkLog: {
          enabled: true,
          dashboardBaseUrl,
        },
      },
      scenario: 'default',
      clientId: 'test-client',
      sessionId: 'test-session',
      event: {
        method: 'GET',
        url: 'https://api.example.com/users/1?key=secret123',
        source: 'mock-hit' as any,
        status: 200,
        durationMs: 10,
      },
    });

    // Wait for async emission
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(dashboardPosts.length).toBe(1);
    
    const post = dashboardPosts[0];
    expect(post.url).toBe(`${dashboardBaseUrl}/api/network-events`);
    
    const body = JSON.parse(post.body);
    expect(body.event.method).toBe('GET');
    expect(body.event.source).toMatch(/^mock/);
    expect(body.event.scenario).toBe('default');
    
    // Check redaction (URL encoded or not)
    const hasRedacted = body.event.url.includes('[REDACTED]') || 
                        body.event.url.includes('%5BREDACTED%5D');
    expect(hasRedacted).toBe(true); // key param redacted
  });

  it('should NOT POST when no dashboardBaseUrl is configured', async () => {
    jest.resetModules();
    const { emitMockifyerNetworkEvent } = await import(
      '../packages/mockifyer-core/dist/index.browser'
    );

    emitMockifyerNetworkEvent({
      config: {},
      scenario: 'default',
      event: {
        method: 'GET',
        url: 'https://api.example.com/data',
        source: 'mock-hit' as any,
        status: 200,
        durationMs: 10,
      },
    });

    await new Promise(resolve => setTimeout(resolve, 100));

    expect(dashboardPosts.length).toBe(0);
  });

  it('should redact marker query param', async () => {
    jest.resetModules();
    const { emitMockifyerNetworkEvent } = await import(
      '../packages/mockifyer-core/dist/index.browser'
    );

    emitMockifyerNetworkEvent({
      config: {
        networkLog: {
          dashboardBaseUrl: 'http://localhost:3002',
        },
      },
      scenario: 'default',
      event: {
        method: 'GET',
        url: 'https://api.example.com/data?marker=abc123&public=ok',
        source: 'mock-hit' as any,
        status: 200,
        durationMs: 10,
      },
    });

    await new Promise(resolve => setTimeout(resolve, 100));

    expect(dashboardPosts.length).toBe(1);
    
    const body = JSON.parse(dashboardPosts[0].body);
    expect(body.event.url).toContain('marker=%5BREDACTED%5D'); // marker redacted
    expect(body.event.url).toContain('public=ok'); // public not redacted
  });

  it('should include durationMs when __startTime is provided', async () => {
    jest.resetModules();
    const { emitMockifyerNetworkEvent } = await import(
      '../packages/mockifyer-core/dist/index.browser'
    );

    const startTime = Date.now() - 150; // 150ms ago

    emitMockifyerNetworkEvent({
      config: {
        networkLog: {
          dashboardBaseUrl: 'http://localhost:3002',
        },
      },
      scenario: 'default',
      event: {
        method: 'GET',
        url: 'https://api.example.com/data',
        source: 'mock-hit' as any,
        status: 200,
        __startTime: startTime,
      } as any,
    });

    await new Promise(resolve => setTimeout(resolve, 100));

    expect(dashboardPosts.length).toBe(1);
    
    const body = JSON.parse(dashboardPosts[0].body);
    expect(body.event.durationMs).toBeGreaterThanOrEqual(140);
    expect(body.event.durationMs).toBeLessThan(300);
  });

  it('should use keepalive on dashboard POST', async () => {
    jest.resetModules();
    const { emitMockifyerNetworkEvent } = await import(
      '../packages/mockifyer-core/dist/index.browser'
    );

    emitMockifyerNetworkEvent({
      config: {
        networkLog: {
          dashboardBaseUrl: 'http://localhost:3002',
        },
      },
      scenario: 'default',
      event: {
        method: 'GET',
        url: 'https://api.example.com/data',
        source: 'mock-hit' as any,
        status: 200,
      },
    });

    await new Promise(resolve => setTimeout(resolve, 100));

    expect(dashboardPosts.length).toBe(1);
    
    // Check that keepalive was used (fetch mock captures init options)
    const fetchMock = global.fetch as jest.Mock;
    const lastCall = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    expect(lastCall[1]).toHaveProperty('keepalive', true);
  });

  it('should redact x-goog-api-key as query param', async () => {
    jest.resetModules();
    const { emitMockifyerNetworkEvent } = await import(
      '../packages/mockifyer-core/dist/index.browser'
    );

    emitMockifyerNetworkEvent({
      config: {
        networkLog: {
          dashboardBaseUrl: 'http://localhost:3002',
        },
      },
      scenario: 'default',
      event: {
        method: 'GET',
        url: 'https://maps.googleapis.com/api?x-goog-api-key=AIza_secret&zoom=10',
        source: 'mock-hit' as any,
        status: 200,
      },
    });

    await new Promise(resolve => setTimeout(resolve, 100));

    expect(dashboardPosts.length).toBe(1);
    
    const body = JSON.parse(dashboardPosts[0].body);
    expect(body.event.url).toContain('x-goog-api-key=%5BREDACTED%5D');
    expect(body.event.url).toContain('zoom=10'); // public not redacted
  });

  it('should redact sensitive headers (key, apikey, etc.)', async () => {
    jest.resetModules();
    const { emitMockifyerNetworkEvent } = await import(
      '../packages/mockifyer-core/dist/index.browser'
    );

    emitMockifyerNetworkEvent({
      config: {
        networkLog: {
          dashboardBaseUrl: 'http://localhost:3002',
        },
      },
      scenario: 'default',
      event: {
        method: 'GET',
        url: 'https://api.example.com/data',
        source: 'mock-hit' as any,
        status: 200,
        requestHeaders: {
          'x-api-key': 'secret123',
          'x-goog-api-key': 'AIza_secret',
          'apikey': 'another_secret',
          'content-type': 'application/json',
        },
      },
    });

    await new Promise(resolve => setTimeout(resolve, 100));

    expect(dashboardPosts.length).toBe(1);
    
    const body = JSON.parse(dashboardPosts[0].body);
    expect(body.event.requestHeaders['x-api-key']).toBe('[REDACTED]');
    expect(body.event.requestHeaders['x-goog-api-key']).toBe('[REDACTED]');
    expect(body.event.requestHeaders['apikey']).toBe('[REDACTED]');
    expect(body.event.requestHeaders['content-type']).toBe('application/json'); // not redacted
  });
});
