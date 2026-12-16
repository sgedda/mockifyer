/**
 * relativeUrlPassthrough: match key vs network target for relative URLs.
 */
import {
  resolveRelativeUrlRouting,
  normalizeRelativeUrlPassthrough,
  hasBrowserPageOrigin,
} from '../packages/mockifyer-core/src/utils/relative-url-passthrough';
import { stopRuntimeDateSync } from '../packages/mockifyer-core/src/index.browser';
import { resetWebRuntimeConfigCacheForTests } from '../packages/mockifyer-core/src/utils/web-runtime-config';
import { resetRelativeUrlWithoutBaseWarningForTests } from '../packages/mockifyer-fetch/src/mockifyer-class';
import { setupMockifyerForWeb } from '../packages/mockifyer-fetch/src/web';
import type { MockData } from '../packages/mockifyer-core/src/types';

const API_ORIGIN = 'https://resfeber.app';
const PAGE_ORIGIN = 'https://resfeber-demo.pages.dev';

describe('resolveRelativeUrlRouting', () => {
  it('defaults to base: match and network both absolute against baseUrl', () => {
    const routing = resolveRelativeUrlRouting({
      rawUrl: '/api/dish-photo?x=1',
      baseUrl: API_ORIGIN,
      relativeUrlPassthrough: 'base',
      hasPageOrigin: true,
    });
    expect(routing.matchUrl).toBe(`${API_ORIGIN}/api/dish-photo?x=1`);
    expect(routing.networkUrl).toBe(`${API_ORIGIN}/api/dish-photo?x=1`);
    expect(routing.clientHandlesUpstream).toBe(false);
  });

  it('same-origin: match against baseUrl, network keeps relative URL', () => {
    const routing = resolveRelativeUrlRouting({
      rawUrl: '/api/dish-photo?x=1&y=2',
      baseUrl: API_ORIGIN,
      relativeUrlPassthrough: 'same-origin',
      hasPageOrigin: true,
    });
    expect(routing.matchUrl).toBe(`${API_ORIGIN}/api/dish-photo?x=1&y=2`);
    expect(routing.networkUrl).toBe('/api/dish-photo?x=1&y=2');
    expect(routing.clientHandlesUpstream).toBe(true);
  });

  it('preserves query string on both match and network URLs', () => {
    const routing = resolveRelativeUrlRouting({
      rawUrl: '/api/weather?lat=38.722&lon=-9.139',
      baseUrl: API_ORIGIN,
      relativeUrlPassthrough: 'same-origin',
      hasPageOrigin: true,
    });
    expect(routing.matchUrl).toContain('lat=38.722');
    expect(routing.matchUrl).toContain('lon=-9.139');
    expect(routing.networkUrl).toBe('/api/weather?lat=38.722&lon=-9.139');
  });

  it('leaves absolute URLs untouched', () => {
    const absolute = 'https://other.example/api/ping?a=1';
    const routing = resolveRelativeUrlRouting({
      rawUrl: absolute,
      baseUrl: API_ORIGIN,
      relativeUrlPassthrough: 'same-origin',
      hasPageOrigin: true,
    });
    expect(routing.matchUrl).toBe(absolute);
    expect(routing.networkUrl).toBe(absolute);
    expect(routing.clientHandlesUpstream).toBe(false);
  });

  it('falls back to base behaviour when there is no page origin', () => {
    const routing = resolveRelativeUrlRouting({
      rawUrl: '/api/dish-photo?x=1',
      baseUrl: API_ORIGIN,
      relativeUrlPassthrough: 'same-origin',
      hasPageOrigin: false,
    });
    expect(routing.matchUrl).toBe(`${API_ORIGIN}/api/dish-photo?x=1`);
    expect(routing.networkUrl).toBe(`${API_ORIGIN}/api/dish-photo?x=1`);
    expect(routing.clientHandlesUpstream).toBe(false);
  });

  it('normalizeRelativeUrlPassthrough defaults unknown values to base', () => {
    expect(normalizeRelativeUrlPassthrough(undefined)).toBe('base');
    expect(normalizeRelativeUrlPassthrough('same-origin')).toBe('same-origin');
    expect(normalizeRelativeUrlPassthrough('nope')).toBe('base');
  });
});

describe('setupMockifyerForWeb relativeUrlPassthrough', () => {
  const originalFetch = global.fetch;
  const originalDocument = global.document;
  const originalWindow = global.window;

  const FIXTURE: MockData = {
    request: {
      method: 'GET',
      url: `${API_ORIGIN}/api/dish-photo?x=1`,
      headers: {},
    },
    response: {
      status: 200,
      data: { photo: 'mock' },
      headers: { 'content-type': 'application/json' },
    },
    timestamp: '2024-01-01T00:00:00.000Z',
  };

  beforeEach(() => {
    stopRuntimeDateSync();
    resetWebRuntimeConfigCacheForTests();
    resetRelativeUrlWithoutBaseWarningForTests();
    delete (globalThis as { __mockifyer_original_fetch?: typeof fetch }).__mockifyer_original_fetch;
    (global as any).document = {
      baseURI: `${PAGE_ORIGIN}/`,
      querySelector: () => null,
    };
    (global as any).window = {
      location: { href: `${PAGE_ORIGIN}/`, search: '' },
      localStorage: {
        getItem: () => null,
        setItem: () => undefined,
        removeItem: () => undefined,
      },
    };
  });

  afterEach(() => {
    global.fetch = originalFetch;
    global.document = originalDocument;
    global.window = originalWindow;
    delete (globalThis as { __mockifyer_original_fetch?: typeof fetch }).__mockifyer_original_fetch;
    resetWebRuntimeConfigCacheForTests();
    resetRelativeUrlWithoutBaseWarningForTests();
    stopRuntimeDateSync();
  });

  function installUpstreamFetch(
    handler: (url: string) => Response | Promise<Response>
  ): string[] {
    const networkCalls: string[] = [];
    global.fetch = (async (input: RequestInfo | URL) => {
      const href = String(input);
      // setupMockifyerForWeb may probe same-origin runtime config before patching.
      if (href.includes('mockifyer.config.json')) {
        return new Response('Not Found', { status: 404 });
      }
      networkCalls.push(href);
      return handler(href);
    }) as typeof fetch;
    return networkCalls;
  }

  it('same-origin: mock hit matches against baseUrl key and sets x-mockifyer', async () => {
    const networkCalls = installUpstreamFetch(() => new Response('unexpected', { status: 500 }));

    const result = await setupMockifyerForWeb({
      mode: 'on',
      relativeUrlBase: API_ORIGIN,
      relativeUrlPassthrough: 'same-origin',
      mocks: [FIXTURE],
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');

    const response = await fetch('/api/dish-photo?x=1');
    expect(response.status).toBe(200);
    expect(response.headers.get('x-mockifyer')).toBe('true');
    await expect(response.json()).resolves.toEqual({ photo: 'mock' });
    expect(networkCalls).toHaveLength(0);
  });

  it('same-origin: miss keeps relative URL (page origin), not virtual base', async () => {
    const networkCalls = installUpstreamFetch(
      () =>
        new Response(JSON.stringify({ photo: 'live-pages' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
    );

    const result = await setupMockifyerForWeb({
      mode: 'on',
      relativeUrlBase: API_ORIGIN,
      relativeUrlPassthrough: 'same-origin',
      mocks: [FIXTURE],
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');

    const response = await fetch('/api/other?z=9');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ photo: 'live-pages' });
    expect(networkCalls).toEqual(['/api/other?z=9']);
    expect(networkCalls.some((u) => u.startsWith(API_ORIGIN))).toBe(false);
  });

  it('base (default): miss still targets the virtual base origin', async () => {
    const networkCalls = installUpstreamFetch(
      () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
    );

    const result = await setupMockifyerForWeb({
      mode: 'on',
      relativeUrlBase: API_ORIGIN,
      // relativeUrlPassthrough omitted → 'base'
      mocks: [],
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');

    await fetch('/api/miss');
    expect(networkCalls).toEqual([`${API_ORIGIN}/api/miss`]);
  });

  it('same-origin + ignoreQueryParams: fixture still matches after stripping ignored params', async () => {
    const fixtureIgnoreQp: MockData = {
      ...FIXTURE,
      request: {
        ...FIXTURE.request,
        url: `${API_ORIGIN}/api/dish-photo`,
      },
    };

    installUpstreamFetch(() => new Response('should not hit network', { status: 500 }));

    const result = await setupMockifyerForWeb({
      mode: 'on',
      relativeUrlBase: API_ORIGIN,
      relativeUrlPassthrough: 'same-origin',
      requestMatching: { ignoreQueryParams: ['x', 'cacheBust'] },
      mocks: [fixtureIgnoreQp],
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');

    const response = await fetch('/api/dish-photo?x=1&cacheBust=99');
    expect(response.status).toBe(200);
    expect(response.headers.get('x-mockifyer')).toBe('true');
    await expect(response.json()).resolves.toEqual({ photo: 'mock' });
  });

  it('absolute URLs are unaffected by same-origin passthrough', async () => {
    const networkCalls = installUpstreamFetch(
      () =>
        new Response(JSON.stringify({ live: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
    );

    const result = await setupMockifyerForWeb({
      mode: 'on',
      relativeUrlBase: API_ORIGIN,
      relativeUrlPassthrough: 'same-origin',
      mocks: [],
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');

    await fetch('https://cdn.example.com/asset.json');
    expect(networkCalls).toEqual(['https://cdn.example.com/asset.json']);
  });

  it('same-origin + dashboard proxy: miss does not send remote host to /api/proxy upstream path', async () => {
    const DASHBOARD = 'http://dashboard.test';
    const calls: Array<{ url: string; body?: string }> = [];

    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const href = String(input);
      const body = typeof init?.body === 'string' ? init.body : undefined;
      if (href.includes('mockifyer.config.json')) {
        return new Response('Not Found', { status: 404 });
      }
      calls.push({ url: href, body });

      if (href.includes('/api/date-config')) {
        return new Response(
          JSON.stringify({
            scenario: 'default',
            dateManipulation: { type: 'fixed', fixedDate: '2024-06-15T12:00:00.000Z' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (href.startsWith(`${DASHBOARD}/api/proxy`)) {
        const envelope = body ? JSON.parse(body) : {};
        expect(envelope.url).toBe(`${API_ORIGIN}/api/miss-proxy?q=1`);
        expect(envelope.clientHandlesUpstream).toBe(true);
        return new Response(
          JSON.stringify({
            source: 'client-upstream',
            needsClientUpstream: true,
            hash: 'abc',
            scenarioResolution: { scenario: 'default' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      // Same-origin client upstream
      expect(href).toBe('/api/miss-proxy?q=1');
      return new Response(JSON.stringify({ from: 'pages' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const result = await setupMockifyerForWeb({
      mode: 'on',
      proxyBaseUrl: DASHBOARD,
      clientId: 'demo-lane',
      relativeUrlBase: API_ORIGIN,
      relativeUrlPassthrough: 'same-origin',
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');

    const response = await fetch('/api/miss-proxy?q=1');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ from: 'pages' });

    const directRemote = calls.filter((c) => c.url.startsWith(API_ORIGIN));
    expect(directRemote).toHaveLength(0);
  });
});

describe('hasBrowserPageOrigin', () => {
  const originalDocument = global.document;
  const originalWindow = global.window;

  afterEach(() => {
    global.document = originalDocument;
    global.window = originalWindow;
  });

  it('is true when window.location.href is set', () => {
    (global as any).window = { location: { href: 'https://app.example/' } };
    (global as any).document = undefined;
    expect(hasBrowserPageOrigin()).toBe(true);
  });

  it('is false without window/document origin', () => {
    (global as any).window = undefined;
    (global as any).document = undefined;
    expect(hasBrowserPageOrigin()).toBe(false);
  });
});
