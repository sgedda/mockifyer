/**
 * Scenario lock must freeze stored recordings against proxy live-capture writes.
 *
 * `POST /api/mocks/.../refresh-from-live` already returns 423 while locked.
 * Always-refresh / refresh-next proxy hits used to persist the live body anyway.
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
  method: string,
  urlPath: string,
  body?: unknown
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
        headers: payload
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
            }
          : undefined,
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
    if (payload) req.write(payload);
    req.end();
  });
}

function curatedAlwaysRefreshMock(url: string): MockData {
  return {
    request: { method: 'GET', url, headers: {} },
    response: {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { secret: 'keep-me' },
    },
    timestamp: '2026-12-01T00:00:00.000Z',
    alwaysRefreshFromLive: true,
  };
}

(canLoadBetterSqlite3() ? describe : describe.skip)(
  'dashboard proxy live capture honours scenario lock',
  () => {
    let tmp: string;
    let mockDataPath: string;
    let server: http.Server;

    beforeEach(async () => {
      undiciFetchMock.mockReset();
      undiciFetchMock.mockImplementation(async () => upstreamResponse({ live: true }));
      await closeCachedDashboardMockStores().catch(() => undefined);
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-proxy-lock-'));
      const publicDir = path.join(tmp, 'public');
      mockDataPath = path.join(tmp, 'mock-data');
      fs.mkdirSync(publicDir, { recursive: true });
      fs.mkdirSync(path.join(mockDataPath, 'golden'), { recursive: true });
      fs.writeFileSync(
        path.join(mockDataPath, 'scenario-config.json'),
        JSON.stringify({ currentScenario: 'golden' })
      );

      const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
      await store.setActiveScenario('golden');

      const app = createServer(publicDir, mockDataPath, {
        provider: 'sqlite',
        demoMode: false,
        rateLimitRpm: 0,
        proxyAllowedHosts: [UPSTREAM_HOST],
      });
      server = await new Promise<http.Server>((resolve) => {
        const started = app.listen(0, '127.0.0.1', () => resolve(started));
      });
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
    });

    async function proxyGet(url: string): Promise<{ status: number; json: any }> {
      return requestJson(server, 'POST', '/api/proxy', {
        url,
        method: 'GET',
        headers: {},
        scenario: 'golden',
        record: false,
        recordResponses: false,
        allowUpstream: true,
      });
    }

    it('does not overwrite an always-refresh mock after the scenario is locked', async () => {
      const url = `http://${UPSTREAM_HOST}/v1/golden`;
      const hash = proxyRequestHash(url);
      const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
      await store.setByHashInScenario(hash, curatedAlwaysRefreshMock(url), 'golden');
      await store.setScenarioLocked('golden', true);

      const refresh = await requestJson(
        server,
        'POST',
        `/api/mocks/redis/${hash}.json/refresh-from-live?scenario=golden`,
        {}
      );
      expect(refresh.status).toBe(423);

      const res = await proxyGet(url);
      expect(res.status).toBe(200);
      expect(res.json.proxied).toBe(true);
      expect(res.json.source).toBe('upstream');
      expect(res.json.response?.data).toEqual({ live: true });
      expect(res.json.refreshedStoredMock).toBeUndefined();

      const saved = await store.getByHashInScenario(hash, 'golden');
      expect(saved?.response?.data).toEqual({ secret: 'keep-me' });
      expect(saved?.alwaysRefreshFromLive).toBe(true);
    });

    it('still persists always-refresh live capture when the scenario is unlocked', async () => {
      const url = `http://${UPSTREAM_HOST}/v1/unlocked`;
      const hash = proxyRequestHash(url);
      const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
      await store.setByHashInScenario(hash, curatedAlwaysRefreshMock(url), 'golden');

      const res = await proxyGet(url);
      expect(res.status).toBe(200);
      expect(res.json.response?.data).toEqual({ live: true });
      expect(res.json.refreshedStoredMock).toBe(true);

      const saved = await store.getByHashInScenario(hash, 'golden');
      expect(saved?.response?.data).toEqual({ live: true });
      expect(saved?.alwaysRefreshFromLive).toBe(true);
    });
  }
);
