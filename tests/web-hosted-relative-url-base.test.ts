/**
 * Hosted dashboard + relative URL base for setupMockifyerForWeb.
 *
 * Verifies that baseUrl / relativeUrlBase rewrites relative fetch URLs to a
 * virtual API origin before proxying, and that the browser never calls that
 * origin directly (only POST /api/proxy on the dashboard).
 */
import { stopRuntimeDateSync } from '../packages/mockifyer-core/src/index.browser';
import { setupMockifyerForWeb } from '../packages/mockifyer-fetch/src/web';

const DASHBOARD_URL = 'http://dashboard.test';
const API_ORIGIN = 'https://resfeber.app';

describe('setupMockifyerForWeb relative URL base', () => {
  const originalFetch = global.fetch;
  let upstreamFetch: jest.Mock;

  beforeEach(() => {
    stopRuntimeDateSync();
    delete (globalThis as { __mockifyer_original_fetch?: typeof fetch }).__mockifyer_original_fetch;

    upstreamFetch = jest.fn(async (url: string | URL) => {
      const href = String(url);
      if (href.includes('/api/date-config')) {
        return new Response(
          JSON.stringify({
            scenario: 'default',
            dateManipulation: { type: 'fixed', fixedDate: '2024-06-15T12:00:00.000Z' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          source: 'redis',
          response: { data: { ok: true }, status: 200, headers: {} },
          scenarioResolution: { scenario: 'default' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    global.fetch = upstreamFetch as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete (globalThis as { __mockifyer_original_fetch?: typeof fetch }).__mockifyer_original_fetch;
    stopRuntimeDateSync();
  });

  it('resolves relative fetch URLs with baseUrl / relativeUrlBase before proxying', async () => {
    const result = await setupMockifyerForWeb({
      mode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      clientId: 'web-relative-lane',
      relativeUrlBase: API_ORIGIN,
      failOnMissingMock: false,
    });

    expect(result.status).toBe('active');

    const response = await fetch('/api/weather?city=stockholm');
    expect(await response.json()).toEqual({ ok: true });

    const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    expect(proxyCall).toBeDefined();
    const envelope = JSON.parse(String((proxyCall![1] as RequestInit).body));
    expect(envelope.url).toBe(`${API_ORIGIN}/api/weather?city=stockholm`);

    // Virtual origin must not be contacted directly — only the dashboard proxy.
    const directVirtualOriginCalls = upstreamFetch.mock.calls.filter(([url]) =>
      String(url).startsWith(API_ORIGIN)
    );
    expect(directVirtualOriginCalls).toHaveLength(0);
  });

  it('accepts top-level baseUrl as an alias of relativeUrlBase', async () => {
    const result = await setupMockifyerForWeb({
      mode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      clientId: 'web-baseurl-lane',
      baseUrl: API_ORIGIN,
      failOnMissingMock: false,
    });

    expect(result.status).toBe('active');

    await fetch('/api/weather');

    const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    expect(proxyCall).toBeDefined();
    const envelope = JSON.parse(String((proxyCall![1] as RequestInit).body));
    expect(envelope.url).toBe(`${API_ORIGIN}/api/weather`);
  });

  it('leaves relative URLs unchanged when baseUrl / relativeUrlBase is unset', async () => {
    const result = await setupMockifyerForWeb({
      mode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      clientId: 'web-no-base',
      failOnMissingMock: false,
    });

    expect(result.status).toBe('active');

    await fetch('/api/weather');

    const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    expect(proxyCall).toBeDefined();
    const envelope = JSON.parse(String((proxyCall![1] as RequestInit).body));
    // Default: relative path is not rewritten to window.location.origin (or any host).
    expect(envelope.url).toBe('/api/weather');
  });

  it('prefers top-level baseUrl over config.baseUrl', async () => {
    const result = await setupMockifyerForWeb({
      mode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      clientId: 'web-precedence',
      baseUrl: API_ORIGIN,
      config: { baseUrl: 'https://other.example.com' },
      failOnMissingMock: false,
    });

    expect(result.status).toBe('active');

    await fetch('/api/ping');

    const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    expect(proxyCall).toBeDefined();
    const envelope = JSON.parse(String((proxyCall![1] as RequestInit).body));
    expect(envelope.url).toBe(`${API_ORIGIN}/api/ping`);
  });
});
