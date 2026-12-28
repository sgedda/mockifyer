import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { createServer } from '../packages/mockifyer-dashboard/src/server';
import {
  closeCachedDashboardMockStores,
  createDashboardMockStore,
} from '../packages/mockifyer-dashboard/src/utils/create-dashboard-mock-store';

function httpRequest(
  server: http.Server,
  urlPath: string,
  options: { method?: string; body?: unknown } = {}
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: options.method ?? 'GET',
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
          : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk as Buffer));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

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

describe('dashboard drift accept honours scenario lock', () => {
  let tmp: string;
  let mockDataPath: string;
  let publicDir: string;
  let live: http.Server;
  let liveUrl: string;
  let dashboard: http.Server;
  let mockFile: string;

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-drift-lock-'));
    publicDir = path.join(tmp, 'public');
    mockDataPath = path.join(tmp, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'golden'), { recursive: true });
    fs.writeFileSync(
      path.join(mockDataPath, 'scenario-config.json'),
      JSON.stringify({ currentScenario: 'golden' })
    );

    live = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ secret: 'overwritten-by-live' }));
    });
    await new Promise<void>((resolve) => live.listen(0, '127.0.0.1', () => resolve()));
    const livePort = (live.address() as AddressInfo).port;
    liveUrl = `http://127.0.0.1:${livePort}/golden`;

    mockFile = path.join(mockDataPath, 'golden', 'keep.json');
    fs.writeFileSync(
      mockFile,
      JSON.stringify(
        {
          request: { method: 'GET', url: liveUrl, headers: {}, queryParams: {} },
          response: { status: 200, data: { secret: 'keep-me' }, headers: {} },
          timestamp: '2026-01-01T00:00:00.000Z',
          scenario: 'golden',
        },
        null,
        2
      )
    );
  });

  afterEach(async () => {
    if (dashboard) {
      await new Promise<void>((resolve, reject) =>
        dashboard.close((err) => (err ? reject(err) : resolve()))
      );
    }
    if (live) {
      await new Promise<void>((resolve, reject) =>
        live.close((err) => (err ? reject(err) : resolve()))
      );
    }
    await closeCachedDashboardMockStores().catch(() => undefined);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  async function startDashboard(
    provider: 'filesystem' | 'sqlite' = 'filesystem'
  ): Promise<void> {
    const app = createServer(publicDir, mockDataPath, { provider });
    dashboard = await new Promise<http.Server>((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server));
    });
  }

  function readMockSecret(): unknown {
    return JSON.parse(fs.readFileSync(mockFile, 'utf-8')).response.data;
  }

  it('refuses accept and accept-all-warnings while the filesystem scenario is locked', async () => {
    await startDashboard('filesystem');

    const lockRes = await httpRequest(dashboard, '/api/scenario-config/lock', {
      method: 'POST',
      body: { scenario: 'golden', locked: true },
    });
    expect(lockRes.status).toBe(200);

    const putRes = await httpRequest(dashboard, '/api/mocks/keep.json?scenario=golden', {
      method: 'PUT',
      body: { responseData: { secret: 'edited' } },
    });
    expect(putRes.status).toBe(423);

    const acceptRes = await httpRequest(dashboard, '/api/drift/accept', {
      method: 'POST',
      body: { scenario: 'golden', method: 'GET', path: liveUrl },
    });
    expect(acceptRes.status).toBe(423);
    expect(JSON.parse(acceptRes.body).error).toMatch(/locked/i);
    expect(readMockSecret()).toEqual({ secret: 'keep-me' });

    const acceptAllRes = await httpRequest(dashboard, '/api/drift/accept-all-warnings', {
      method: 'POST',
      body: { scenario: 'golden' },
    });
    expect(acceptAllRes.status).toBe(423);
    expect(readMockSecret()).toEqual({ secret: 'keep-me' });
  });

  it('allows accept after the filesystem scenario is unlocked', async () => {
    await startDashboard('filesystem');

    await httpRequest(dashboard, '/api/scenario-config/lock', {
      method: 'POST',
      body: { scenario: 'golden', locked: true },
    });
    const unlockRes = await httpRequest(dashboard, '/api/scenario-config/lock', {
      method: 'POST',
      body: { scenario: 'golden', locked: false },
    });
    expect(unlockRes.status).toBe(200);

    const acceptRes = await httpRequest(dashboard, '/api/drift/accept', {
      method: 'POST',
      body: { scenario: 'golden', method: 'GET', path: liveUrl },
    });
    expect(acceptRes.status).toBe(200);
    expect(JSON.parse(acceptRes.body).success).toBe(true);
    expect(readMockSecret()).toEqual({ secret: 'overwritten-by-live' });
  });

  (canLoadBetterSqlite3() ? it : it.skip)(
    'refuses accept while a sqlite scenario is locked even if a disk mock exists',
    async () => {
      await startDashboard('sqlite');
      const store = createDashboardMockStore(
        { provider: 'sqlite' },
        mockDataPath
      );
      try {
        await store.setScenarioLocked('golden', true);
      } finally {
        await store.close().catch(() => undefined);
      }

      const acceptRes = await httpRequest(dashboard, '/api/drift/accept', {
        method: 'POST',
        body: { scenario: 'golden', method: 'GET', path: liveUrl },
      });
      expect(acceptRes.status).toBe(423);
      expect(readMockSecret()).toEqual({ secret: 'keep-me' });
    }
  );
});
