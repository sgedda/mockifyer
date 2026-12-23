import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { createServer } from '../packages/mockifyer-dashboard/src/server';
import {
  isDemoModeAllowedMutation,
  isDemoModeUpstreamFetchPath,
  resolveDashboardDemoOptions,
} from '../packages/mockifyer-dashboard/src/utils/demo-mode';

function request(
  server: http.Server,
  method: string,
  urlPath: string,
  options?: { headers?: http.OutgoingHttpHeaders; body?: string }
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: options?.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        );
      }
    );
    req.on('error', reject);
    if (options?.body) req.write(options.body);
    req.end();
  });
}

describe('dashboard demo mode helpers', () => {
  it('allows mock/scenario edits and lane routes; blocks proxy-config (domain-path-rules hardened separately)', () => {
    expect(isDemoModeAllowedMutation('PUT', '/api/client-lanes/visitor-1/scenario')).toBe(true);
    expect(isDemoModeAllowedMutation('PUT', '/api/client-lanes/visitor-1/date')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/proxy')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/network-events')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/scenario-config/set')).toBe(true);
    expect(isDemoModeAllowedMutation('PUT', '/api/mocks/foo.json')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/date-config')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/demo/reset')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/mocks/domain-path-rules')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/drift/snooze')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/drift/ignore-field')).toBe(true);
    expect(
      isDemoModeAllowedMutation('POST', '/api/mocks/redis/abc/refresh-from-live')
    ).toBe(false);
    expect(isDemoModeAllowedMutation('POST', '/api/mocks/GET-example.json/refresh-from-live')).toBe(
      false
    );
    expect(isDemoModeUpstreamFetchPath('POST', '/api/drift/check')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/drift/check')).toBe(false);
    expect(isDemoModeAllowedMutation('POST', '/api/drift/accept')).toBe(false);
    expect(isDemoModeAllowedMutation('POST', '/api/drift/accept-all-warnings')).toBe(false);
    expect(isDemoModeAllowedMutation('POST', '/api/proxy-config')).toBe(false);
    expect(isDemoModeAllowedMutation('DELETE', '/api/network-events')).toBe(false);
    expect(isDemoModeAllowedMutation('DELETE', '/api/memory')).toBe(false);
  });

  it('resolves demo defaults from env-like input', () => {
    const opts = resolveDashboardDemoOptions({ demoMode: true });
    expect(opts.demoMode).toBe(true);
    expect(opts.clientLaneTtlSec).toBeGreaterThan(0);
    expect(opts.rateLimitRpm).toBeGreaterThan(0);
  });
});

describe('dashboard demo mode HTTP', () => {
  let tmp: string;
  let server: http.Server;
  let mockDataPath: string;
  const prevDemo = process.env.MOCKIFYER_DASHBOARD_DEMO_MODE;
  const prevCors = process.env.MOCKIFYER_DASHBOARD_CORS_ORIGINS;
  const prevRpm = process.env.MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM;

  beforeEach(async () => {
    delete process.env.MOCKIFYER_DASHBOARD_DEMO_MODE;
    delete process.env.MOCKIFYER_DASHBOARD_CORS_ORIGINS;
    delete process.env.MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM;

    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-demo-'));
    const publicDir = path.join(tmp, 'public');
    mockDataPath = path.join(tmp, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'default'), { recursive: true });
    fs.writeFileSync(
      path.join(mockDataPath, 'scenario-config.json'),
      JSON.stringify({ currentScenario: 'default' })
    );
    fs.writeFileSync(
      path.join(mockDataPath, 'default', 'GET-example.json'),
      JSON.stringify({
        request: { method: 'GET', url: 'https://example.test/api' },
        response: { status: 200, data: { ok: true } },
      })
    );

    const app = createServer(publicDir, mockDataPath, {
      provider: 'filesystem',
      demoMode: true,
      rateLimitRpm: 0,
      corsOrigins: ['http://app.example.test'],
    });
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    fs.rmSync(tmp, { recursive: true, force: true });
    if (prevDemo === undefined) delete process.env.MOCKIFYER_DASHBOARD_DEMO_MODE;
    else process.env.MOCKIFYER_DASHBOARD_DEMO_MODE = prevDemo;
    if (prevCors === undefined) delete process.env.MOCKIFYER_DASHBOARD_CORS_ORIGINS;
    else process.env.MOCKIFYER_DASHBOARD_CORS_ORIGINS = prevCors;
    if (prevRpm === undefined) delete process.env.MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM;
    else process.env.MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM = prevRpm;
  });

  it('reports demoMode on /api/health', async () => {
    const res = await request(server, 'GET', '/api/health');
    expect(res.status).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.demoMode).toBe(true);
    expect(json.corsOrigins).toEqual(['http://app.example.test']);
    expect(json).not.toHaveProperty('adminUnlockAvailable');
    expect(json).not.toHaveProperty('adminToken');
  });

  it('allows scenario switch and mock edits in demo mode', async () => {
    fs.mkdirSync(path.join(mockDataPath, 'alt'), { recursive: true });

    const setScenario = await request(server, 'POST', '/api/scenario-config/set', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'alt' }),
    });
    expect(setScenario.status).toBe(200);
    expect(JSON.parse(setScenario.body).currentScenario).toBe('alt');

    const mockPath = path.join(mockDataPath, 'default', 'GET-example.json');
    const put = await request(server, 'PUT', '/api/mocks/GET-example.json?scenario=default', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        responseData: { ok: true, edited: true },
      }),
    });
    expect(put.status).not.toBe(403);
    expect(put.status).toBe(200);
    const onDisk = JSON.parse(fs.readFileSync(mockPath, 'utf8'));
    expect(onDisk.response.data.edited).toBe(true);
  });

  it('blocks refresh-from-live and drift fetches that would persist upstream bodies', async () => {
    const mockPath = path.join(mockDataPath, 'default', 'GET-example.json');
    const original = fs.readFileSync(mockPath, 'utf8');

    const refresh = await request(
      server,
      'POST',
      '/api/mocks/GET-example.json/refresh-from-live',
      {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: 'visitor' }),
      }
    );
    expect(refresh.status).toBe(403);
    expect(refresh.body).toMatch(/demo mode/i);
    expect(fs.readFileSync(mockPath, 'utf8')).toBe(original);

    const driftCheck = await request(server, 'POST', '/api/drift/check?scenario=default', {
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(driftCheck.status).toBe(403);

    const driftAccept = await request(server, 'POST', '/api/drift/accept', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'GET', path: 'https://example.test/api' }),
    });
    expect(driftAccept.status).toBe(403);
    expect(fs.readFileSync(mockPath, 'utf8')).toBe(original);
  });

  it('blocks proxy-config mutations in demo mode', async () => {
    const res = await request(server, 'POST', '/api/proxy-config', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recordOnMiss: true, allowUpstream: true, scenario: 'default' }),
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatch(/demo mode/i);
  });

  it('reset restores an edited mock file and the original scenario', async () => {
    const mockPath = path.join(mockDataPath, 'default', 'GET-example.json');
    const original = fs.readFileSync(mockPath, 'utf8');

    fs.mkdirSync(path.join(mockDataPath, 'alt'), { recursive: true });
    await request(server, 'POST', '/api/scenario-config/set', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'alt' }),
    });

    const edit = await request(server, 'PUT', '/api/mocks/GET-example.json?scenario=default', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        responseData: { destroyed: true },
      }),
    });
    expect(edit.status).toBe(200);
    expect(JSON.parse(fs.readFileSync(mockPath, 'utf8')).response.data.destroyed).toBe(true);

    const reset = await request(server, 'POST', '/api/demo/reset', {
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(reset.status).toBe(200);
    const resetJson = JSON.parse(reset.body);
    expect(resetJson.ok).toBe(true);
    expect(resetJson.scenario).toBe('default');

    expect(fs.readFileSync(mockPath, 'utf8')).toBe(original);
    const scenarioConfig = JSON.parse(
      fs.readFileSync(path.join(mockDataPath, 'scenario-config.json'), 'utf8')
    );
    expect(scenarioConfig.currentScenario).toBe('default');
  });

  it('CORS allow-list echoes allowed Origin and rejects others on preflight', async () => {
    const ok = await request(server, 'OPTIONS', '/api/proxy', {
      headers: {
        Origin: 'http://app.example.test',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,x-mockifyer-client-id',
      },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBe('http://app.example.test');

    const denied = await request(server, 'OPTIONS', '/api/proxy', {
      headers: {
        Origin: 'http://evil.example.test',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(denied.status).toBe(403);
  });
});

describe('dashboard demo reset when demo mode off', () => {
  let tmp: string;
  let server: http.Server;

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-nodemo-'));
    const publicDir = path.join(tmp, 'public');
    const mockDataPath = path.join(tmp, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'default'), { recursive: true });
    fs.writeFileSync(
      path.join(mockDataPath, 'scenario-config.json'),
      JSON.stringify({ currentScenario: 'default' })
    );
    const app = createServer(publicDir, mockDataPath, {
      provider: 'filesystem',
      demoMode: false,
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
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('returns 404 for /api/demo/reset when demo mode is off', async () => {
    const res = await request(server, 'POST', '/api/demo/reset', {
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(404);
  });
});

describe('dashboard rate limit', () => {
  let tmp: string;
  let server: http.Server;

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-rl-'));
    const publicDir = path.join(tmp, 'public');
    const mockDataPath = path.join(tmp, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'default'), { recursive: true });
    fs.writeFileSync(
      path.join(mockDataPath, 'scenario-config.json'),
      JSON.stringify({ currentScenario: 'default' })
    );
    const app = createServer(publicDir, mockDataPath, {
      provider: 'filesystem',
      demoMode: false,
      rateLimitRpm: 2,
      corsOrigins: [],
    });
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('returns 429 after exceeding rpm', async () => {
    const a = await request(server, 'GET', '/api/stats');
    const b = await request(server, 'GET', '/api/stats');
    const c = await request(server, 'GET', '/api/stats');
    expect(a.status).not.toBe(429);
    expect(b.status).not.toBe(429);
    expect(c.status).toBe(429);
    expect(c.headers['retry-after']).toBeTruthy();
  });
});
