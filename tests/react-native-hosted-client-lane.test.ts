/**
 * Hosted dashboard client lanes + relative URL base for React Native setup.
 */
jest.mock(
  'react-native-launch-arguments',
  () => ({
    LaunchArguments: {
      value: jest.fn(() => ({})),
    },
  }),
  { virtual: true }
);

import { stopRuntimeDateSync } from '../packages/mockifyer-core/src/index.react-native';
import { setupMockifyerForReactNative } from '../packages/mockifyer-fetch/src/react-native';

const DASHBOARD_URL = 'http://dashboard.test';
const API_ORIGIN = 'https://api.example.com';

describe('setupMockifyerForReactNative hosted client lane', () => {
  const originalFetch = global.fetch;
  const originalEnv = process.env;
  let upstreamFetch: jest.Mock;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.MOCKIFYER_CLIENT_ID;
    delete process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID;
    delete process.env.MOCKIFYER_CLIENT_LANE;
    stopRuntimeDateSync();
    // Drop prior setupMockifyer patch so each test owns original fetch.
    delete (global as any).__mockifyer_original_fetch;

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
          clientId: 'lane-from-proxy',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    global.fetch = upstreamFetch as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete (global as any).__mockifyer_original_fetch;
    process.env = originalEnv;
    stopRuntimeDateSync();
  });

  it('sends X-Mockifyer-Client-Id from top-level clientId on proxy POSTs', async () => {
    const result = await setupMockifyerForReactNative({
      isDev: true,
      runtimeMode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      skipDashboardRedisHealthCheck: true,
      clientId: 'apk-demo-lane',
    });

    expect(result.status).toBe('active');
    expect(result.instance?.getClientId()).toBe('apk-demo-lane');

    const response = await fetch('https://api.example.com/profile');
    expect(await response.json()).toEqual({ ok: true });

    const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    expect(proxyCall).toBeDefined();
    const init = proxyCall![1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['x-mockifyer-client-id'] || headers['X-Mockifyer-Client-Id']).toBe(
      'apk-demo-lane'
    );
    const envelope = JSON.parse(String(init.body));
    expect(envelope.clientId).toBe('apk-demo-lane');
  });

  it('uses EXPO_PUBLIC_MOCKIFYER_CLIENT_ID when clientId option is omitted', async () => {
    process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'expo-apk-lane';

    const result = await setupMockifyerForReactNative({
      isDev: true,
      runtimeMode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      skipDashboardRedisHealthCheck: true,
    });

    expect(result.status).toBe('active');
    expect(result.instance?.getClientId()).toBe('expo-apk-lane');

    await fetch('https://api.example.com/ping');

    const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    expect(proxyCall).toBeDefined();
    const headers = (proxyCall![1] as RequestInit).headers as Record<string, string>;
    expect(headers['x-mockifyer-client-id'] || headers['X-Mockifyer-Client-Id']).toBe(
      'expo-apk-lane'
    );
  });

  it('prefers explicit clientId over EXPO_PUBLIC_MOCKIFYER_CLIENT_ID', async () => {
    process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'expo-apk-lane';

    const result = await setupMockifyerForReactNative({
      isDev: true,
      runtimeMode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      skipDashboardRedisHealthCheck: true,
      clientId: 'explicit-wins',
    });

    expect(result.instance?.getClientId()).toBe('explicit-wins');
  });

  it('includes client id on date-config polling requests', async () => {
    const { syncRuntimeDateManipulationFromDashboard } = await import(
      '../packages/mockifyer-core/src/utils/runtime-date-sync'
    );

    await syncRuntimeDateManipulationFromDashboard({
      dashboardBaseUrl: DASHBOARD_URL,
      clientId: 'date-lane',
      scenario: 'default',
    });

    const dateCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).includes('/api/date-config')
    );
    expect(dateCall).toBeDefined();
    expect(String(dateCall![0])).toContain('clientId=date-lane');
    const headers = (dateCall![1] as RequestInit).headers as Record<string, string>;
    expect(headers['x-mockifyer-client-id'] || headers['X-Mockifyer-Client-Id']).toBe(
      'date-lane'
    );
  });

  it('resolves relative fetch URLs with baseUrl / relativeUrlBase before proxying', async () => {
    const result = await setupMockifyerForReactNative({
      isDev: true,
      runtimeMode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      skipDashboardRedisHealthCheck: true,
      clientId: 'relative-lane',
      relativeUrlBase: API_ORIGIN,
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
  });

  it('leaves relative URLs unchanged when baseUrl / relativeUrlBase is unset', async () => {
    const result = await setupMockifyerForReactNative({
      isDev: true,
      runtimeMode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      skipDashboardRedisHealthCheck: true,
      clientId: 'no-base',
    });

    expect(result.status).toBe('active');

    await fetch('/api/weather');

    const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    expect(proxyCall).toBeDefined();
    const envelope = JSON.parse(String((proxyCall![1] as RequestInit).body));
    // Without a relative URL base, native passes the path through as-is.
    expect(envelope.url).toBe('/api/weather');
  });
});
