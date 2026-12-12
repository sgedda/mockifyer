/**
 * Ensures the browser proxy POST sets X-Mockifyer-Client-Id (needed for CORS
 * preflight + dashboard header/body lane resolution).
 */
import { performDashboardProxyRequest } from '../packages/mockifyer-core/src/utils/perform-dashboard-proxy-request.browser';

describe('browser dashboard proxy client-id header', () => {
  it('sends x-mockifyer-client-id on POST /api/proxy', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map(),
        json: async () => ({
          source: 'redis',
          response: { status: 200, data: { ok: true }, headers: {} },
          scenarioResolution: { scenario: 'default' },
        }),
      } as any;
    });

    await performDashboardProxyRequest({
      proxyBaseUrl: 'https://dashboard.example.test',
      url: 'https://api.example.test/v1/ping',
      method: 'GET',
      headers: {},
      body: undefined,
      lane: 'visitor-xyz',
      deviceId: 'device-1',
      requestId: 'req-1',
      parentRequestId: undefined,
      scenario: undefined,
      recordOnMiss: false,
      recordResponses: true,
      strictLaneScenario: true,
      upstreamTlsInsecure: false,
      config: { url: 'https://api.example.test/v1/ping', method: 'GET' },
      fetchFn: fetchFn as any,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/api/proxy');
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers['x-mockifyer-client-id'] || headers['X-Mockifyer-Client-Id']).toBe(
      'visitor-xyz'
    );
    expect(headers['x-mockifyer-device-id'] || headers['X-Mockifyer-Device-Id']).toBe('device-1');
    const envelope = JSON.parse(String(calls[0].init?.body));
    expect(envelope.clientId).toBe('visitor-xyz');
  });
});
