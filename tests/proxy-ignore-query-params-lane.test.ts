/**
 * Dashboard /api/proxy applies client requestMatching.ignoreQueryParams so a
 * weather request with different lat/lon matches a lane mock recorded at other coords.
 */
import * as crypto from 'crypto';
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

(canLoadBetterSqlite3() ? describe : describe.skip)(
  'proxy ignoreQueryParams lane matching',
  () => {
    let tmp: string;
    let mockDataPath: string;
    let server: http.Server;
    const ISTANBUL =
      'https://resfeber.app/api/weather?lat=41.008&lon=28.978';
    const LISBON = 'https://resfeber.app/api/weather?lat=38.722&lon=-9.139';
    const SCENARIO = 'istanbul-rain';
    const LANE = 'web-demo-lane';

    beforeEach(async () => {
      await closeCachedDashboardMockStores().catch(() => undefined);
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-proxy-ignore-'));
      const publicDir = path.join(tmp, 'public');
      mockDataPath = path.join(tmp, 'mock-data');
      fs.mkdirSync(publicDir, { recursive: true });
      fs.mkdirSync(path.join(mockDataPath, SCENARIO), { recursive: true });
      fs.writeFileSync(
        path.join(mockDataPath, 'scenario-config.json'),
        JSON.stringify({ currentScenario: SCENARIO })
      );

      const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
      try {
        await store.setActiveScenario(SCENARIO);
        const istanbulRequest = {
          method: 'GET',
          url: ISTANBUL,
          headers: {},
          queryParams: {},
        };
        const hash = sha256Hex(generateRequestKey(istanbulRequest as any));
        const mock: MockData = {
          request: istanbulRequest as any,
          response: {
            status: 200,
            headers: { 'content-type': 'application/json' },
            data: { city: 'Istanbul', rain: true },
          },
          timestamp: new Date().toISOString(),
        };
        await store.setByHashInScenario(hash, mock, SCENARIO);
        await store.setLaneScenario(LANE, SCENARIO);
        await store.setProxyConfig(SCENARIO, {
          recordOnMiss: false,
          allowUpstream: false,
          recordResponses: false,
          updatedAt: new Date().toISOString(),
        });
      } finally {
        await store.close().catch(() => undefined);
      }

      const app = createServer(publicDir, mockDataPath, {
        provider: 'sqlite',
        demoMode: true,
        proxyAllowedHosts: [],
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

    it('matches when requestMatching.ignoreQueryParams includes lat/lon', async () => {
      const res = await requestJson(server, 'POST', '/api/proxy', {
        url: LISBON,
        method: 'GET',
        clientId: LANE,
        headers: {},
        body: null,
        recordResponses: false,
        strictLaneScenario: true,
        upstreamTlsInsecure: false,
        requestMatching: { ignoreQueryParams: ['lat', 'lon'] },
      });

      expect(res.status).toBe(200);
      expect(res.json.source).toBe('redis');
      expect(res.json.response?.data).toEqual({ city: 'Istanbul', rain: true });
    });

    it('matches RegExp string form /pattern/flags on the ignore list', async () => {
      const res = await requestJson(server, 'POST', '/api/proxy', {
        url: LISBON,
        method: 'GET',
        clientId: LANE,
        headers: {},
        body: null,
        recordResponses: false,
        strictLaneScenario: true,
        upstreamTlsInsecure: false,
        requestMatching: { ignoreQueryParams: ['/^lat$/i', '/^lon$/i'] },
      });

      expect(res.status).toBe(200);
      expect(res.json.source).toBe('redis');
      expect(res.json.response?.data).toEqual({ city: 'Istanbul', rain: true });
    });

    it('does not match different coordinates when requestMatching is absent', async () => {
      const res = await requestJson(server, 'POST', '/api/proxy', {
        url: LISBON,
        method: 'GET',
        clientId: LANE,
        headers: {},
        body: null,
        recordResponses: false,
        allowUpstream: false,
        strictLaneScenario: true,
        upstreamTlsInsecure: false,
      });

      // allowUpstream false + miss → blocked (412 offline / upstream refused)
      expect(res.status).toBe(412);
      expect(res.json.source).not.toBe('redis');
    });
  }
);
