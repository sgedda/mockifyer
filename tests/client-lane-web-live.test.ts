/**
 * Hosted dashboard + client lanes for Expo web:
 * 1) implicit proxy body scenario must not beat a mapped lane
 * 2) explicit clientBodyScenarioOverride still wins
 * 3) web date-config poll uses clientId (not scenario=default)
 * 4) Network events include the lane's resolved scenario
 */
import * as crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { generateRequestKey, stopRuntimeDateSync, type MockData } from '@sgedda/mockifyer-core';
import { setupMockifyerForWeb } from '../packages/mockifyer-fetch/src/web';
import { createServer } from '../packages/mockifyer-dashboard/src/server';
import {
  closeCachedDashboardMockStores,
  createDashboardMockStore,
} from '../packages/mockifyer-dashboard/src/utils/create-dashboard-mock-store';
import { createNetworkLogStore } from '../packages/mockifyer-dashboard/src/utils/network-log-store';
import { buildDashboardProxyEnvelope } from '../packages/mockifyer-core/src/utils/dashboard-proxy-envelope';

function canLoadBetterSqlite3(): boolean {
  try {
    const Database = require('../packages/mockifyer-dashboard/node_modules/better-sqlite3') as new (
      filename: string
    ) => { close: () => void };
    const probe = new Database(':memory:');
    probe.close();
    return true;
  } catch {
    return false;
  }
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function requestJson(
  server: http.Server,
  method: string,
  urlPath: string,
  body?: unknown,
  headers?: http.OutgoingHttpHeaders
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: any = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = { raw: text };
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('web hosted lanes: no implicit proxy scenario', () => {
  const DASHBOARD_URL = 'http://dashboard.test';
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
            scenario: 'heatwave',
            dateManipulation: { fixedDate: '2025-06-15T12:00:00.000Z' },
            configSource: 'lane',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          source: 'redis',
          response: { data: { ok: true }, status: 200, headers: {} },
          scenarioResolution: { scenario: 'heatwave', resolutionSource: 'lane_redis' },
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

  it('does not send an implicit scenario=default on proxy or date-config poll', async () => {
    const { syncRuntimeDateManipulationFromDashboard } = await import(
      '../packages/mockifyer-core/src/utils/runtime-date-sync'
    );

    const result = await setupMockifyerForWeb({
      mode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      clientId: 'expo-web-lane',
      // Local memory scenario still defaults — must not become proxy body scenario.
      scenario: 'default',
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');

    await fetch('https://api.example.com/weather');

    const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    expect(proxyCall).toBeDefined();
    const envelope = JSON.parse(String((proxyCall![1] as RequestInit).body));
    expect(envelope.clientId).toBe('expo-web-lane');
    expect(envelope.scenario).toBeUndefined();
    expect(envelope.clientBodyScenarioOverride).toBeUndefined();

    const { scheduleRuntimeDateSyncFromConfig } = await import(
      '../packages/mockifyer-core/src/utils/runtime-date-sync'
    );
    const scheduled = scheduleRuntimeDateSyncFromConfig({
      mockDataPath: './mock-data',
      proxy: { baseUrl: DASHBOARD_URL },
      clientId: 'expo-web-lane',
    });
    expect(scheduled?.scenario).toBeUndefined();
    expect(scheduled?.clientId).toBe('expo-web-lane');

    await syncRuntimeDateManipulationFromDashboard(scheduled!);
    const dateCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).includes('/api/date-config')
    );
    expect(dateCall).toBeDefined();
    const dateUrl = String(dateCall![0]);
    expect(dateUrl).toContain('clientId=expo-web-lane');
    expect(dateUrl).not.toContain('scenario=');
  });

  it('sends clientBodyScenarioOverride when proxyScenario is set explicitly', async () => {
    const result = await setupMockifyerForWeb({
      mode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      clientId: 'pinned-web',
      proxyScenario: 'e2e-login',
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');

    await fetch('https://api.example.com/profile');

    const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    expect(proxyCall).toBeDefined();
    const envelope = JSON.parse(String((proxyCall![1] as RequestInit).body));
    expect(envelope.scenario).toBe('e2e-login');
    expect(envelope.clientBodyScenarioOverride).toBe(true);
  });

  it('applies proxyStartScenario once via lane PUT and leaves later proxy bodies unpinned', async () => {
    let laneScenario = 'default';
    upstreamFetch.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.includes('/api/client-lanes/') && href.endsWith('/scenario') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        laneScenario = body.scenario;
        return new Response(JSON.stringify({ ok: true, scenario: laneScenario }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (href.includes('/api/date-config')) {
        return new Response(
          JSON.stringify({
            scenario: laneScenario,
            dateManipulation: {},
            configSource: 'lane',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          source: 'redis',
          response: { data: { scenario: laneScenario }, status: 200, headers: {} },
          scenarioResolution: { scenario: laneScenario, resolutionSource: 'lane_redis' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    const result = await setupMockifyerForWeb({
      mode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      clientId: 'start-lane',
      proxyStartScenario: 'heatwave',
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');

    const startPuts = upstreamFetch.mock.calls.filter(
      ([url, init]) =>
        String(url).includes('/api/client-lanes/start-lane/scenario') &&
        (init as RequestInit | undefined)?.method === 'PUT'
    );
    expect(startPuts).toHaveLength(1);
    expect(JSON.parse(String((startPuts[0][1] as RequestInit).body))).toEqual({
      scenario: 'heatwave',
    });

    await fetch('https://api.example.com/weather');
    await fetch('https://api.example.com/weather-2');

    const proxyCalls = upstreamFetch.mock.calls.filter(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    expect(proxyCalls.length).toBeGreaterThanOrEqual(2);
    for (const [, init] of proxyCalls) {
      const envelope = JSON.parse(String((init as RequestInit).body));
      expect(envelope.scenario).toBeUndefined();
      expect(envelope.clientBodyScenarioOverride).toBeUndefined();
      expect(envelope.clientId).toBe('start-lane');
    }

    // Simulate a dashboard / dev-menu lane switch after load.
    const switchRes = await upstreamFetch(`${DASHBOARD_URL}/api/client-lanes/start-lane/scenario`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'rainy-weekend' }),
    });
    expect(switchRes.ok).toBe(true);
    expect(laneScenario).toBe('rainy-weekend');

    await fetch('https://api.example.com/after-switch');
    const afterSwitch = upstreamFetch.mock.calls
      .filter(([url]) => String(url).startsWith(`${DASHBOARD_URL}/api/proxy`))
      .at(-1);
    const afterEnvelope = JSON.parse(String((afterSwitch![1] as RequestInit).body));
    expect(afterEnvelope.scenario).toBeUndefined();

    // Still only the one start PUT from setup (plus the explicit switch above).
    const allLanePuts = upstreamFetch.mock.calls.filter(
      ([url, init]) =>
        String(url).includes('/api/client-lanes/start-lane/scenario') &&
        (init as RequestInit | undefined)?.method === 'PUT'
    );
    expect(allLanePuts).toHaveLength(2);
  });

  it('logs and continues when proxyStartScenario lane PUT fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    upstreamFetch.mockImplementation(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.includes('/api/client-lanes/') && init?.method === 'PUT') {
        return new Response(JSON.stringify({ error: 'boom' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          source: 'redis',
          response: { data: { ok: true }, status: 200, headers: {} },
          scenarioResolution: { scenario: 'default', resolutionSource: 'lane_redis' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    const result = await setupMockifyerForWeb({
      mode: 'on',
      proxyBaseUrl: DASHBOARD_URL,
      clientId: 'fail-lane',
      proxyStartScenario: 'heatwave',
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('proxyStartScenario: failed to set lane')
    );

    await fetch('https://api.example.com/weather');
    const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
      String(url).startsWith(`${DASHBOARD_URL}/api/proxy`)
    );
    const envelope = JSON.parse(String((proxyCall![1] as RequestInit).body));
    expect(envelope.scenario).toBeUndefined();
    warn.mockRestore();
  });
});

describe('dashboard-proxy-envelope marks intentional scenario overrides', () => {
  it('sets clientBodyScenarioOverride only when scenario is present', () => {
    const withScenario = buildDashboardProxyEnvelope({
      url: 'https://api.example.com/x',
      method: 'GET',
      lane: 'lane-1',
      deviceId: undefined,
      requestId: undefined,
      parentRequestId: undefined,
      headers: {},
      body: null,
      scenario: 'pinned',
      recordOnMiss: false,
      recordResponses: false,
      strictLaneScenario: true,
      upstreamTlsInsecure: false,
    });
    expect(withScenario.scenario).toBe('pinned');
    expect(withScenario.clientBodyScenarioOverride).toBe(true);

    const withoutScenario = buildDashboardProxyEnvelope({
      url: 'https://api.example.com/x',
      method: 'GET',
      lane: 'lane-1',
      deviceId: undefined,
      requestId: undefined,
      parentRequestId: undefined,
      headers: {},
      body: null,
      scenario: undefined,
      recordOnMiss: false,
      recordResponses: false,
      strictLaneScenario: true,
      upstreamTlsInsecure: false,
    });
    expect(withoutScenario.scenario).toBeUndefined();
    expect(withoutScenario.clientBodyScenarioOverride).toBeUndefined();
  });
});

describe('network-log-store merges lane scenarios', () => {
  it('lists events from additionalScenarios with scenario stamped on each event', async () => {
    const store = createNetworkLogStore({ provider: 'filesystem' });
    const scratch = `_scratch-${Date.now()}`;
    const laneScenario = `heatwave-${Date.now()}`;

    await store.append(scratch, {
      transport: 'proxy',
      method: 'GET',
      url: 'https://api.example.com/global',
      source: 'mock-hit',
      status: 200,
    });
    await store.append(laneScenario, {
      transport: 'proxy',
      method: 'GET',
      url: 'https://api.example.com/lane',
      source: 'mock-hit',
      status: 200,
      clientId: 'visitor-a',
    });

    const { events } = await store.list({
      scenario: scratch,
      additionalScenarios: [laneScenario],
      limit: 20,
    });
    expect(events).toHaveLength(2);
    const scenarios = events.map((e) => e.scenario).sort();
    expect(scenarios).toEqual([laneScenario, scratch].sort());
    expect(events.some((e) => e.clientId === 'visitor-a' && e.url.includes('/lane'))).toBe(true);

    await store.clear({ scenario: scratch });
    await store.clear({ scenario: laneScenario });
    await store.close();
  });
});

(canLoadBetterSqlite3() ? describe : describe.skip)('proxy + date-config + network lane resolution', () => {
  let tmp: string;
  let mockDataPath: string;
  let server: http.Server;
  const PING_URL = 'https://api.example.test/v1/ping';

  beforeEach(async () => {
    await closeCachedDashboardMockStores().catch(() => undefined);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-lane-live-'));
    const publicDir = path.join(tmp, 'public');
    mockDataPath = path.join(tmp, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'default'), { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'heatwave'), { recursive: true });
    fs.writeFileSync(
      path.join(mockDataPath, 'scenario-config.json'),
      JSON.stringify({ currentScenario: '_scratch' })
    );

    const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
    try {
      await store.setActiveScenario('_scratch');
      const baseRequest = {
        method: 'GET',
        url: PING_URL,
        headers: {},
        queryParams: {},
      };
      const hash = sha256Hex(generateRequestKey(baseRequest as any));
      const defaultMock: MockData = {
        request: baseRequest as any,
        response: {
          status: 200,
          headers: { 'content-type': 'application/json' },
          data: { lane: 'default' },
        },
        timestamp: new Date().toISOString(),
      };
      const heatwaveMock: MockData = {
        ...defaultMock,
        response: {
          status: 200,
          headers: { 'content-type': 'application/json' },
          data: { lane: 'heatwave' },
        },
      };
      await store.setByHashInScenario(hash, defaultMock, 'default');
      await store.setByHashInScenario(hash, heatwaveMock, 'heatwave');
      await store.setLaneScenario('visitor-a', 'heatwave', { ttlSec: 3600 });
    } finally {
      await store.close().catch(() => undefined);
    }

    const app = createServer(publicDir, mockDataPath, {
      provider: 'sqlite',
      demoMode: false,
      clientLaneTtlSec: 3600,
      rateLimitRpm: 0,
    });
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await closeCachedDashboardMockStores().catch(() => undefined);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('proxyStartScenario seeds the lane once; a later lane PUT wins without body pin', async () => {
    const { port } = server.address() as AddressInfo;
    const dashboardUrl = `http://127.0.0.1:${port}`;
    // beforeEach mapped visitor-a → heatwave; start scenario should flip it to default.
    const result = await setupMockifyerForWeb({
      mode: 'on',
      proxyBaseUrl: dashboardUrl,
      clientId: 'visitor-a',
      proxyStartScenario: 'default',
      failOnMissingMock: false,
    });
    expect(result.status).toBe('active');

    const first = await fetch(PING_URL);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ lane: 'default' });

    // Dashboard / dev-menu style switch after load.
    const switched = await requestJson(server, 'PUT', '/api/client-lanes/visitor-a/scenario', {
      scenario: 'heatwave',
    });
    expect(switched.status).toBe(200);

    const second = await fetch(PING_URL);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ lane: 'heatwave' });
  });

  it('lane beats implicit body scenario=default; explicit override still wins', async () => {
    const implicit = await requestJson(
      server,
      'POST',
      '/api/proxy',
      {
        url: PING_URL,
        method: 'GET',
        headers: {},
        clientId: 'visitor-a',
        scenario: 'default',
        record: false,
        allowUpstream: false,
      },
      { 'x-mockifyer-client-id': 'visitor-a' }
    );
    expect(implicit.status).toBe(200);
    expect(implicit.json.response?.data?.lane).toBe('heatwave');
    expect(implicit.json.scenarioResolution?.resolutionSource).toBe('lane_redis');
    expect(implicit.json.scenarioResolution?.hadBodyScenarioOverride).toBe(false);

    const explicit = await requestJson(
      server,
      'POST',
      '/api/proxy',
      {
        url: PING_URL,
        method: 'GET',
        headers: {},
        clientId: 'visitor-a',
        scenario: 'default',
        clientBodyScenarioOverride: true,
        record: false,
        allowUpstream: false,
      },
      { 'x-mockifyer-client-id': 'visitor-a' }
    );
    expect(explicit.status).toBe(200);
    expect(explicit.json.response?.data?.lane).toBe('default');
    expect(explicit.json.scenarioResolution?.resolutionSource).toBe('body_override');
    expect(explicit.json.scenarioResolution?.hadBodyScenarioOverride).toBe(true);
  });

  it('GET /api/date-config uses explicitScenario over the lane mapping', async () => {
    await requestJson(server, 'POST', '/api/date-config', {
      scenario: 'heatwave',
      fixedDate: '2024-08-01T00:00:00.000Z',
    });
    await requestJson(server, 'POST', '/api/date-config', {
      scenario: 'default',
      fixedDate: '2020-01-01T00:00:00.000Z',
    });

    const implicit = await requestJson(
      server,
      'GET',
      '/api/date-config?scenario=default&clientId=visitor-a'
    );
    expect(implicit.status).toBe(200);
    expect(implicit.json.scenario).toBe('heatwave');
    expect(implicit.json.dateManipulation).toEqual({ fixedDate: '2024-08-01T00:00:00.000Z' });

    const pinned = await requestJson(
      server,
      'GET',
      '/api/date-config?scenario=default&clientId=visitor-a&explicitScenario=1'
    );
    expect(pinned.status).toBe(200);
    expect(pinned.json.scenario).toBe('default');
    expect(pinned.json.configSource).toBe('redis');
    expect(pinned.json.dateManipulation).toEqual({ fixedDate: '2020-01-01T00:00:00.000Z' });

    const traversal = await requestJson(
      server,
      'GET',
      '/api/date-config?scenario=../../tmp&clientId=visitor-a&explicitScenario=1'
    );
    expect(traversal.status).toBe(200);
    expect(traversal.json.scenario).toBe('heatwave');
  });

  it('GET /api/date-config prefers clientId over ?scenario=default', async () => {
    await requestJson(server, 'PUT', '/api/client-lanes/visitor-a/date', {
      fixedDate: '2025-06-15T12:00:00.000Z',
    });
    await requestJson(server, 'POST', '/api/date-config', {
      scenario: 'default',
      fixedDate: '2020-01-01T00:00:00.000Z',
    });

    const both = await requestJson(
      server,
      'GET',
      '/api/date-config?scenario=default&clientId=visitor-a'
    );
    expect(both.status).toBe(200);
    expect(both.json.scenario).toBe('heatwave');
    expect(both.json.configSource).toBe('lane');
    expect(both.json.dateManipulation).toEqual({ fixedDate: '2025-06-15T12:00:00.000Z' });
  });

  it('GET /api/network-events includes lane scenario traffic when viewing header scenario', async () => {
    // Record a hop under the lane-resolved scenario via proxy (no body scenario).
    const proxied = await requestJson(
      server,
      'POST',
      '/api/proxy',
      {
        url: PING_URL,
        method: 'GET',
        headers: {},
        clientId: 'visitor-a',
        record: false,
        allowUpstream: false,
      },
      { 'x-mockifyer-client-id': 'visitor-a' }
    );
    expect(proxied.status).toBe(200);
    expect(proxied.json.response?.data?.lane).toBe('heatwave');

    const withLaneFilter = await requestJson(
      server,
      'GET',
      '/api/network-events?scenario=_scratch&clientId=visitor-a&limit=50'
    );
    expect(withLaneFilter.status).toBe(200);
    expect(withLaneFilter.json.scenario).toBe('heatwave');
    expect(withLaneFilter.json.events.length).toBeGreaterThan(0);
    expect(withLaneFilter.json.events.some((e: { scenario?: string }) => e.scenario === 'heatwave')).toBe(
      true
    );

    const merged = await requestJson(
      server,
      'GET',
      '/api/network-events?scenario=_scratch&limit=50'
    );
    expect(merged.status).toBe(200);
    expect(merged.json.includedScenarios).toEqual(expect.arrayContaining(['_scratch', 'heatwave']));
    expect(merged.json.events.some((e: { scenario?: string; clientId?: string }) => e.scenario === 'heatwave')).toBe(
      true
    );
  });
});
