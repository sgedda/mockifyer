/**
 * Hosted demo mode must not persist proxy traffic into the shared catalog.
 *
 * `record: false` is not enough: `recordResponses` (request body, scenario proxy
 * config, or a path rule) used to turn recording back on, and always-refresh
 * mocks were overwritten on every live fetch.
 */
import * as crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { generateRequestKey, type MockData } from '@sgedda/mockifyer-core';
import { normalizeProxyBodyForRequestKey } from '@sgedda/mockifyer-core/utils/proxy-request-body-types';

const undiciFetchMock = jest.fn();

jest.mock('../packages/mockifyer-dashboard/node_modules/undici', () => ({
  Agent: jest.fn().mockImplementation(() => ({})),
  fetch: (...args: unknown[]) => undiciFetchMock(...args),
}));

import { createServer } from '../packages/mockifyer-dashboard/src/server';
import {
  closeCachedDashboardMockStores,
  createDashboardMockStore,
} from '../packages/mockifyer-dashboard/src/utils/create-dashboard-mock-store';
import { toRecordStringHeaders } from '../packages/mockifyer-dashboard/src/utils/proxy-recording-privacy';

const UPSTREAM_HOST = '1.1.1.1';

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

/** Same request identity `/api/proxy` hashes before lookup and record. */
function proxyRequestHash(url: string): string {
  const storedRequest = {
    method: 'GET',
    url,
    headers: toRecordStringHeaders({}),
    data: normalizeProxyBodyForRequestKey(undefined),
    queryParams: undefined as undefined,
  };
  return sha256Hex(generateRequestKey(storedRequest as any));
}

function upstreamResponse(data: unknown): Response {
  const payload = JSON.stringify(data);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  return {
    status: 200,
    ok: true,
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
      forEach: (callback: (value: string, key: string) => void) => {
        for (const [key, value] of Object.entries(headers)) {
          callback(value, key);
        }
      },
    },
    text: async () => payload,
  } as unknown as Response;
}

function requestJson(
  server: http.Server,
  body: unknown
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/proxy',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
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
    req.write(payload);
    req.end();
  });
}

(canLoadBetterSqlite3() ? describe : describe.skip)('dashboard demo mode does not persist proxy writes', () => {
  let tmp: string;
  let mockDataPath: string;
  let server: http.Server;
  const envKeys = [
    'MOCKIFYER_RECORD_RESPONSES',
    'MOCKIFYER_REFRESH_PASSTHROUGH_RECORDINGS',
    'MOCKIFYER_DB_PATH',
    'MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS',
    'MOCKIFYER_DASHBOARD_DEMO_MODE',
  ] as const;
  const savedEnv = new Map<string, string | undefined>();

  async function listen(demoMode: boolean): Promise<void> {
    await closeCachedDashboardMockStores().catch(() => undefined);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-demo-record-'));
    const publicDir = path.join(tmp, 'public');
    mockDataPath = path.join(tmp, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'default'), { recursive: true });
    fs.writeFileSync(
      path.join(mockDataPath, 'scenario-config.json'),
      JSON.stringify({ currentScenario: 'default' })
    );

    const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
    await store.setActiveScenario('default');

    const app = createServer(publicDir, mockDataPath, {
      provider: 'sqlite',
      demoMode,
      rateLimitRpm: 0,
      proxyAllowedHosts: [UPSTREAM_HOST],
    });
    server = await new Promise<http.Server>((resolve) => {
      const started = app.listen(0, '127.0.0.1', () => resolve(started));
    });
  }

  beforeEach(() => {
    for (const key of envKeys) {
      savedEnv.set(key, process.env[key]);
      delete process.env[key];
    }
    undiciFetchMock.mockReset();
    undiciFetchMock.mockImplementation(async () => upstreamResponse({ poisoned: true }));
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    await closeCachedDashboardMockStores().catch(() => undefined);
    if (tmp) {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    for (const key of envKeys) {
      const previous = savedEnv.get(key);
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
  });

  it('does not store a new mock when the client sends recordResponses: true', async () => {
    await listen(true);
    const url = `http://${UPSTREAM_HOST}/v1/body-record`;
    const res = await requestJson(server, {
      url,
      method: 'GET',
      headers: {},
      scenario: 'default',
      record: false,
      recordResponses: true,
      allowUpstream: true,
    });

    expect(res.status).toBe(200);
    expect(res.json.proxied).toBe(true);
    expect(res.json.source).toBe('upstream');
    expect(res.json.recordedToStore).toBe(false);
    expect(res.json.response?.data).toEqual({ poisoned: true });

    const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
    const saved = await store.getByHashInScenario(res.json.hash, 'default');
    expect(saved).toBeNull();
    expect(proxyRequestHash(url)).toBe(res.json.hash);
  });

  it('does not store a new mock when the scenario proxy config has recordResponses', async () => {
    await listen(true);
    const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
    await store.setProxyConfig('default', {
      recordOnMiss: false,
      allowUpstream: true,
      recordResponses: true,
      updatedAt: new Date().toISOString(),
    });

    const url = `http://${UPSTREAM_HOST}/v1/scenario-record`;
    const res = await requestJson(server, {
      url,
      method: 'GET',
      headers: {},
      scenario: 'default',
      record: false,
      allowUpstream: true,
    });

    expect(res.status).toBe(200);
    expect(res.json.proxied).toBe(true);
    expect(res.json.recordedToStore).toBe(false);

    const saved = await store.getByHashInScenario(proxyRequestHash(url), 'default');
    expect(saved).toBeNull();
  });

  it('does not overwrite an always-refresh mock with the live body', async () => {
    await listen(true);
    const url = `http://${UPSTREAM_HOST}/v1/refresh`;
    const hash = proxyRequestHash(url);
    const curated: MockData = {
      request: {
        method: 'GET',
        url,
        headers: {},
      },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { curated: true },
      },
      timestamp: '2026-12-01T00:00:00.000Z',
      alwaysRefreshFromLive: true,
    };
    const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
    await store.setByHashInScenario(hash, curated, 'default');

    undiciFetchMock.mockImplementation(async () => upstreamResponse({ curated: false }));
    const res = await requestJson(server, {
      url,
      method: 'GET',
      headers: {},
      scenario: 'default',
      record: false,
      recordResponses: false,
      allowUpstream: true,
    });

    expect(res.status).toBe(200);
    expect(res.json.proxied).toBe(true);
    expect(res.json.source).toBe('upstream');
    expect(res.json.response?.data).toEqual({ curated: false });
    expect(res.json.refreshedStoredMock).toBeUndefined();
    expect(res.json.recordedToStore).toBe(false);

    const saved = await store.getByHashInScenario(hash, 'default');
    expect(saved?.response?.data).toEqual({ curated: true });
    expect(saved?.alwaysRefreshFromLive).toBe(true);
  });

  it('still records outside demo mode when recordResponses is true', async () => {
    await listen(false);
    const url = `http://${UPSTREAM_HOST}/v1/control-record`;
    const res = await requestJson(server, {
      url,
      method: 'GET',
      headers: {},
      scenario: 'default',
      record: false,
      recordResponses: true,
      allowUpstream: true,
    });

    expect(res.status).toBe(200);
    expect(res.json.recordedToStore).toBe(true);
    expect(res.json.response?.data).toEqual({ poisoned: true });

    const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
    const saved = await store.getByHashInScenario(res.json.hash, 'default');
    expect(saved?.response?.data).toEqual({ poisoned: true });
  });
});
