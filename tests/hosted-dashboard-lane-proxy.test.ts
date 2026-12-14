/**
 * Cross-origin style proof: sqlite dashboard + two client lanes get different
 * scenarios via /api/proxy (same mechanism a static web app uses).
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

(canLoadBetterSqlite3() ? describe : describe.skip)('hosted dashboard lane proxy isolation', () => {
  let tmp: string;
  let mockDataPath: string;
  let server: http.Server;
  const PING_URL = 'https://api.example.test/v1/ping';

  beforeEach(async () => {
    await closeCachedDashboardMockStores().catch(() => undefined);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-hosted-lane-'));
    const publicDir = path.join(tmp, 'public');
    mockDataPath = path.join(tmp, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'default'), { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'error'), { recursive: true });
    fs.writeFileSync(
      path.join(mockDataPath, 'scenario-config.json'),
      JSON.stringify({ currentScenario: 'default' })
    );

    const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
    try {
      await store.setActiveScenario('default');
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
      const errorMock: MockData = {
        ...defaultMock,
        response: {
          status: 200,
          headers: { 'content-type': 'application/json' },
          data: { lane: 'error' },
        },
      };
      await store.setByHashInScenario(hash, defaultMock, 'default');
      await store.setByHashInScenario(hash, errorMock, 'error');
      await store.setLaneScenario('visitor-a', 'default', { ttlSec: 3600 });
      await store.setLaneScenario('visitor-b', 'error', { ttlSec: 3600 });
    } finally {
      await store.close().catch(() => undefined);
    }

    const app = createServer(publicDir, mockDataPath, {
      provider: 'sqlite',
      demoMode: true,
      clientLaneTtlSec: 3600,
      rateLimitRpm: 0,
      corsOrigins: ['http://127.0.0.1:5179'],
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

  it('returns different mock payloads per clientId via /api/proxy', async () => {
    const proxyBody = (clientId: string) => ({
      url: PING_URL,
      method: 'GET',
      headers: {},
      clientId,
      record: false,
      allowUpstream: false,
    });

    const a = await requestJson(server, 'POST', '/api/proxy', proxyBody('visitor-a'), {
      'x-mockifyer-client-id': 'visitor-a',
      Origin: 'http://127.0.0.1:5179',
    });
    const b = await requestJson(server, 'POST', '/api/proxy', proxyBody('visitor-b'), {
      'x-mockifyer-client-id': 'visitor-b',
      Origin: 'http://127.0.0.1:5179',
    });

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.json.response?.data?.lane).toBe('default');
    expect(b.json.response?.data?.lane).toBe('error');

    const setLane = await requestJson(server, 'PUT', '/api/client-lanes/visitor-a/scenario', {
      scenario: 'error',
    });
    expect(setLane.status).toBe(200);

    const a2 = await requestJson(server, 'POST', '/api/proxy', proxyBody('visitor-a'), {
      'x-mockifyer-client-id': 'visitor-a',
    });
    expect(a2.json.response?.data?.lane).toBe('error');
  });

  it('allows scenario switch and lane scenario in demo mode; blocks proxy-config', async () => {
    const setScenario = await requestJson(server, 'POST', '/api/scenario-config/set', {
      scenario: 'default',
    });
    expect(setScenario.status).toBe(200);

    const allowed = await requestJson(server, 'PUT', '/api/client-lanes/visitor-a/scenario', {
      scenario: 'default',
    });
    expect(allowed.status).toBe(200);
    expect(allowed.json.laneTtlSec).toBe(3600);

    const blocked = await requestJson(server, 'POST', '/api/proxy-config', {
      recordOnMiss: true,
      allowUpstream: true,
      scenario: 'default',
    });
    expect(blocked.status).toBe(403);
  });

  it('demo mode without allow-list serves mocks but refuses real upstream fetches', async () => {
    const mocked = await requestJson(
      server,
      'POST',
      '/api/proxy',
      {
        url: PING_URL,
        method: 'GET',
        headers: {},
        clientId: 'visitor-a',
        record: false,
        allowUpstream: true,
      },
      { 'x-mockifyer-client-id': 'visitor-a' }
    );
    expect(mocked.status).toBe(200);
    expect(mocked.json.proxied).toBe(false);
    expect(mocked.json.response?.data?.lane).toBe('default');

    const upstream = await requestJson(
      server,
      'POST',
      '/api/proxy',
      {
        url: 'https://example.com/',
        method: 'GET',
        headers: {},
        clientId: 'visitor-a',
        record: false,
        allowUpstream: true,
      },
      { 'x-mockifyer-client-id': 'visitor-a' }
    );
    expect(upstream.status).toBe(403);
    expect(upstream.json.source).toBe('blocked');
    expect(upstream.json.reason).toBe('demo_no_allowlist');
    expect(upstream.json.proxied).toBe(false);
  });
});
