import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { generateRequestKey, type MockData } from '@sgedda/mockifyer-core';
import { createServer } from '../packages/mockifyer-dashboard/src/server';
import {
  closeCachedDashboardMockStores,
  createDashboardMockStore,
} from '../packages/mockifyer-dashboard/src/utils/create-dashboard-mock-store';

const MOCK_TIMESTAMP = '2026-01-01T00:00:00.000Z';

function makeMock(url: string, data: unknown, scenario: string): MockData {
  return {
    request: { method: 'GET', url, headers: {}, queryParams: {} },
    response: { status: 200, data, headers: {} },
    timestamp: MOCK_TIMESTAMP,
    scenario,
  };
}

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

function replaceBundle(scenario: string) {
  return {
    formatVersion: 1,
    sourceScenario: scenario,
    targetScenario: scenario,
    replaceExistingMocks: true,
    mocks: [
      {
        relativePath: 'replaced.json',
        data: makeMock('https://api.example.com/replaced', { secret: 'wiped' }, scenario),
      },
    ],
    dateManipulation: { fixedDate: '1999-01-01T00:00:00.000Z' },
  };
}

describe('dashboard scenario import respects locks (filesystem)', () => {
  let tmp: string;
  let server: http.Server;
  let mockDataPath: string;

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-import-lock-fs-'));
    const publicDir = path.join(tmp, 'public');
    mockDataPath = path.join(tmp, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'golden'), { recursive: true });
    fs.writeFileSync(
      path.join(mockDataPath, 'scenario-config.json'),
      JSON.stringify({ currentScenario: 'golden' })
    );
    fs.writeFileSync(
      path.join(mockDataPath, 'golden', 'keep.json'),
      JSON.stringify(makeMock('https://api.example.com/golden', { secret: 'keep-me' }, 'golden'), null, 2)
    );
    fs.writeFileSync(
      path.join(mockDataPath, 'golden', 'scenario-meta.json'),
      JSON.stringify({ locked: true, updatedAt: MOCK_TIMESTAMP }, null, 2)
    );

    const app = createServer(publicDir, mockDataPath, { provider: 'filesystem' });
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

  it('refuses replace import into a locked scenario and keeps the original mock', async () => {
    const importRes = await httpRequest(server, '/api/scenario-config/import', {
      method: 'POST',
      body: replaceBundle('golden'),
    });
    expect(importRes.status).toBe(423);
    expect(JSON.parse(importRes.body).error).toMatch(/locked/i);
    expect(fs.existsSync(path.join(mockDataPath, 'golden', 'keep.json'))).toBe(true);
    expect(fs.existsSync(path.join(mockDataPath, 'golden', 'replaced.json'))).toBe(false);
    const kept = JSON.parse(fs.readFileSync(path.join(mockDataPath, 'golden', 'keep.json'), 'utf8')) as MockData;
    expect(kept.response.data).toEqual({ secret: 'keep-me' });
    expect(fs.existsSync(path.join(mockDataPath, 'golden', 'date-config.json'))).toBe(false);
  });

  it('allows import after the scenario is unlocked', async () => {
    const unlockRes = await httpRequest(server, '/api/scenario-config/lock', {
      method: 'POST',
      body: { scenario: 'golden', locked: false },
    });
    expect(unlockRes.status).toBe(200);

    const importRes = await httpRequest(server, '/api/scenario-config/import', {
      method: 'POST',
      body: replaceBundle('golden'),
    });
    expect(importRes.status).toBe(200);
    expect(fs.existsSync(path.join(mockDataPath, 'golden', 'keep.json'))).toBe(false);
    expect(fs.existsSync(path.join(mockDataPath, 'golden', 'replaced.json'))).toBe(true);
  });
});

(canLoadBetterSqlite3() ? describe : describe.skip)(
  'dashboard scenario import respects locks (sqlite)',
  () => {
    let tmp: string;
    let server: http.Server;
    let mockDataPath: string;

    beforeEach(async () => {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-import-lock-sqlite-'));
      const publicDir = path.join(tmp, 'public');
      mockDataPath = path.join(tmp, 'mock-data');
      fs.mkdirSync(publicDir, { recursive: true });
      fs.mkdirSync(mockDataPath, { recursive: true });
      const app = createServer(publicDir, mockDataPath, { provider: 'sqlite' });
      server = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
    });

    afterEach(async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await closeCachedDashboardMockStores();
      fs.rmSync(tmp, { recursive: true, force: true });
    });

    it('refuses replace import into a locked sqlite scenario', async () => {
      const original = makeMock('https://api.example.com/golden', { secret: 'keep-me' }, 'golden');
      const originalHash = generateRequestKey(original.request);
      const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
      try {
        await store.setByHash(originalHash, original, 'golden');
      } finally {
        await store.close().catch(() => undefined);
      }

      const lockRes = await httpRequest(server, '/api/scenario-config/lock', {
        method: 'POST',
        body: { scenario: 'golden', locked: true },
      });
      expect(lockRes.status).toBe(200);

      const importRes = await httpRequest(server, '/api/scenario-config/import', {
        method: 'POST',
        body: replaceBundle('golden'),
      });
      expect(importRes.status).toBe(423);

      const verify = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
      try {
        const kept = await verify.getByHash(originalHash, 'golden');
        expect(kept?.response.data).toEqual({ secret: 'keep-me' });
        const replacement = makeMock('https://api.example.com/replaced', { secret: 'wiped' }, 'golden');
        const replaced = await verify.getByHash(generateRequestKey(replacement.request), 'golden');
        expect(replaced).toBeNull();
      } finally {
        await verify.close().catch(() => undefined);
      }
    });
  }
);
