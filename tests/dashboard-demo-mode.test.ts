import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { createServer } from '../packages/mockifyer-dashboard/src/server';
import {
  isDemoModeAllowedMutation,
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
  it('allows lane scenario + proxy mutations only', () => {
    expect(isDemoModeAllowedMutation('PUT', '/api/client-lanes/visitor-1/scenario')).toBe(true);
    expect(isDemoModeAllowedMutation('PUT', '/api/client-lanes/visitor-1/date')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/proxy')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/network-events')).toBe(true);
    expect(isDemoModeAllowedMutation('POST', '/api/scenario-config/set')).toBe(false);
    expect(isDemoModeAllowedMutation('PUT', '/api/mocks/foo.json')).toBe(false);
    expect(isDemoModeAllowedMutation('DELETE', '/api/client-lanes/visitor-1')).toBe(false);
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
  const prevDemo = process.env.MOCKIFYER_DASHBOARD_DEMO_MODE;
  const prevCors = process.env.MOCKIFYER_DASHBOARD_CORS_ORIGINS;
  const prevRpm = process.env.MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM;

  beforeEach(async () => {
    delete process.env.MOCKIFYER_DASHBOARD_DEMO_MODE;
    delete process.env.MOCKIFYER_DASHBOARD_CORS_ORIGINS;
    delete process.env.MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM;

    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-demo-'));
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
  });

  it('blocks scenario-config mutations in demo mode', async () => {
    const res = await request(server, 'POST', '/api/scenario-config/set', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'default' }),
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatch(/demo mode/i);
  });

  it('blocks global Date Config writes but allows lane date path', async () => {
    const blocked = await request(server, 'POST', '/api/date-config', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fixedDate: '2026-01-01T00:00:00.000Z', scenario: 'default' }),
    });
    expect(blocked.status).toBe(403);
    expect(blocked.body).toMatch(/demo mode/i);

    // Filesystem provider rejects lane routes with 400 (not 403) — proves the demo guard
    // did not block the mutation before the route ran.
    const lane = await request(server, 'PUT', '/api/client-lanes/visitor-demo/date', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fixedDate: '2026-01-01T00:00:00.000Z' }),
    });
    expect(lane.status).not.toBe(403);
    expect(lane.status).toBe(400);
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
