import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { createServer } from '../packages/mockifyer-dashboard/src/server';
import {
  ADMIN_SESSION_COOKIE,
  resetAdminUnlockStateForTests,
} from '../packages/mockifyer-dashboard/src/utils/admin-unlock';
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

function cookieFromSetCookie(setCookie: string | string[] | undefined, name: string): string | null {
  const list = !setCookie ? [] : Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const raw of list) {
    const part = raw.split(';')[0] ?? '';
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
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
    expect(opts.adminToken).toBeNull();
  });

  it('resolves adminToken from programmatic option', () => {
    const opts = resolveDashboardDemoOptions({ demoMode: true, adminToken: ' secret-token ' });
    expect(opts.adminToken).toBe('secret-token');
  });
});

describe('dashboard demo mode HTTP', () => {
  let tmp: string;
  let server: http.Server;
  const prevDemo = process.env.MOCKIFYER_DASHBOARD_DEMO_MODE;
  const prevCors = process.env.MOCKIFYER_DASHBOARD_CORS_ORIGINS;
  const prevRpm = process.env.MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM;

  const prevAdmin = process.env.MOCKIFYER_DASHBOARD_ADMIN_TOKEN;

  beforeEach(async () => {
    delete process.env.MOCKIFYER_DASHBOARD_DEMO_MODE;
    delete process.env.MOCKIFYER_DASHBOARD_CORS_ORIGINS;
    delete process.env.MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM;
    delete process.env.MOCKIFYER_DASHBOARD_ADMIN_TOKEN;
    resetAdminUnlockStateForTests();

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
    if (prevAdmin === undefined) delete process.env.MOCKIFYER_DASHBOARD_ADMIN_TOKEN;
    else process.env.MOCKIFYER_DASHBOARD_ADMIN_TOKEN = prevAdmin;
    resetAdminUnlockStateForTests();
  });

  it('reports demoMode on /api/health', async () => {
    const res = await request(server, 'GET', '/api/health');
    expect(res.status).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.demoMode).toBe(true);
    expect(json.corsOrigins).toEqual(['http://app.example.test']);
    expect(json.adminUnlockAvailable).toBe(false);
    expect(json.adminUnlocked).toBe(false);
    expect(json).not.toHaveProperty('adminToken');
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

describe('dashboard demo admin unlock', () => {
  const ADMIN_TOKEN = 'test-admin-token-xyz';
  let tmp: string;
  let server: http.Server;
  const prevAdmin = process.env.MOCKIFYER_DASHBOARD_ADMIN_TOKEN;

  async function start(opts: { demoMode: boolean; adminToken?: string | null }) {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-admin-'));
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
      demoMode: opts.demoMode,
      rateLimitRpm: 0,
      corsOrigins: [],
      ...(opts.adminToken !== undefined ? { adminToken: opts.adminToken } : {}),
    });
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
  }

  beforeEach(() => {
    delete process.env.MOCKIFYER_DASHBOARD_ADMIN_TOKEN;
    resetAdminUnlockStateForTests();
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    if (prevAdmin === undefined) delete process.env.MOCKIFYER_DASHBOARD_ADMIN_TOKEN;
    else process.env.MOCKIFYER_DASHBOARD_ADMIN_TOKEN = prevAdmin;
    resetAdminUnlockStateForTests();
  });

  it('does not unlock when admin token is unset', async () => {
    await start({ demoMode: true });
    const unlock = await request(server, 'POST', '/api/admin/unlock', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'anything' }),
    });
    expect(unlock.status).toBe(404);

    const health = JSON.parse((await request(server, 'GET', '/api/health')).body);
    expect(health.adminUnlockAvailable).toBe(false);

    const blocked = await request(server, 'POST', '/api/scenario-config/set', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'default' }),
    });
    expect(blocked.status).toBe(403);
  });

  it('rejects bad token and allows mutations with valid cookie', async () => {
    await start({ demoMode: true, adminToken: ADMIN_TOKEN });

    const bad = await request(server, 'POST', '/api/admin/unlock', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong' }),
    });
    expect(bad.status).toBe(401);

    const stillBlocked = await request(server, 'POST', '/api/scenario-config/set', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'default' }),
    });
    expect(stillBlocked.status).toBe(403);

    const unlock = await request(server, 'POST', '/api/admin/unlock', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: ADMIN_TOKEN }),
    });
    expect(unlock.status).toBe(200);
    expect(JSON.parse(unlock.body).unlocked).toBe(true);
    expect(unlock.body).not.toMatch(ADMIN_TOKEN);

    const sessionId = cookieFromSetCookie(unlock.headers['set-cookie'], ADMIN_SESSION_COOKIE);
    expect(sessionId).toBeTruthy();
    const setCookie = unlock.headers['set-cookie'];
    const cookieHeader = Array.isArray(setCookie) ? setCookie.join(',') : String(setCookie ?? '');
    expect(cookieHeader).toMatch(/HttpOnly/i);
    expect(cookieHeader).toMatch(/SameSite=Strict/i);

    const ok = await request(server, 'POST', '/api/scenario-config/set', {
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${ADMIN_SESSION_COOKIE}=${sessionId}`,
      },
      body: JSON.stringify({ scenario: 'default' }),
    });
    expect(ok.status).not.toBe(403);
    expect(ok.status).toBe(200);

    const health = await request(server, 'GET', '/api/health', {
      headers: { Cookie: `${ADMIN_SESSION_COOKIE}=${sessionId}` },
    });
    const healthJson = JSON.parse(health.body);
    expect(healthJson.adminUnlockAvailable).toBe(true);
    expect(healthJson.adminUnlocked).toBe(true);
    expect(JSON.stringify(healthJson)).not.toMatch(ADMIN_TOKEN);

    const locked = await request(server, 'POST', '/api/admin/lock', {
      headers: { Cookie: `${ADMIN_SESSION_COOKIE}=${sessionId}` },
    });
    expect(locked.status).toBe(200);

    const afterLock = await request(server, 'POST', '/api/scenario-config/set', {
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${ADMIN_SESSION_COOKIE}=${sessionId}`,
      },
      body: JSON.stringify({ scenario: 'default' }),
    });
    expect(afterLock.status).toBe(403);
  });

  it('allows mutations with Authorization Bearer', async () => {
    await start({ demoMode: true, adminToken: ADMIN_TOKEN });

    const missing = await request(server, 'POST', '/api/scenario-config/set', {
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer wrong',
      },
      body: JSON.stringify({ scenario: 'default' }),
    });
    expect(missing.status).toBe(403);

    const ok = await request(server, 'POST', '/api/scenario-config/set', {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ADMIN_TOKEN}`,
      },
      body: JSON.stringify({ scenario: 'default' }),
    });
    expect(ok.status).not.toBe(403);
    expect(ok.status).toBe(200);
  });

  it('does not affect non-demo mode', async () => {
    await start({ demoMode: false, adminToken: ADMIN_TOKEN });

    const health = JSON.parse((await request(server, 'GET', '/api/health')).body);
    expect(health.demoMode).toBe(false);
    expect(health.adminUnlockAvailable).toBe(false);

    const unlock = await request(server, 'POST', '/api/admin/unlock', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: ADMIN_TOKEN }),
    });
    expect(unlock.status).toBe(400);

    const ok = await request(server, 'POST', '/api/scenario-config/set', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'default' }),
    });
    expect(ok.status).not.toBe(403);
    expect(ok.status).toBe(200);
  });
});
