#!/usr/bin/env node
/**
 * Local two-origin proof (not a public deploy):
 * - Dashboard on :3022 (sqlite + demo mode + CORS for :5179)
 * - Tiny static "app" on :5179 that POSTs to /api/proxy with a clientId
 *
 * Usage from repo root (after building dashboard):
 *   node examples/hosted-dashboard-demo/serve-proof.mjs
 */
import * as crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const { createServer } = require(
  path.join(repoRoot, 'packages/mockifyer-dashboard/dist/server.js')
);
const { createDashboardMockStore } = require(
  path.join(repoRoot, 'packages/mockifyer-dashboard/dist/utils/create-dashboard-mock-store.js')
);
const { generateRequestKey } = require(
  path.join(repoRoot, 'packages/mockifyer-core/dist/utils/mock-matcher.js')
);

const DASHBOARD_PORT = Number(process.env.PROOF_DASHBOARD_PORT || 3022);
const APP_PORT = Number(process.env.PROOF_APP_PORT || 5179);
const CLIENT_ID = process.env.PROOF_CLIENT_ID || 'demo-visitor-1';
const PING_URL = 'https://api.example.test/v1/ping';

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-hosted-proof-'));
const mockDataPath = path.join(tmp, 'mock-data');
const publicDir = path.join(repoRoot, 'packages/mockifyer-dashboard/public');
fs.mkdirSync(path.join(mockDataPath, 'default'), { recursive: true });
fs.mkdirSync(path.join(mockDataPath, 'error'), { recursive: true });
fs.writeFileSync(
  path.join(mockDataPath, 'scenario-config.json'),
  JSON.stringify({ currentScenario: 'default' })
);

const store = createDashboardMockStore({ provider: 'sqlite' }, mockDataPath);
await store.setActiveScenario('default');
const baseRequest = { method: 'GET', url: PING_URL, headers: {}, queryParams: {} };
const hash = sha256Hex(generateRequestKey(baseRequest));
const defaultMock = {
  request: baseRequest,
  response: { status: 200, headers: { 'content-type': 'application/json' }, data: { message: 'default scenario' } },
  timestamp: new Date().toISOString(),
};
const errorMock = {
  ...defaultMock,
  response: { status: 200, headers: { 'content-type': 'application/json' }, data: { message: 'error scenario' } },
};
await store.setByHashInScenario(hash, defaultMock, 'default');
await store.setByHashInScenario(hash, errorMock, 'error');
await store.setLaneScenario(CLIENT_ID, 'default', { ttlSec: 7200 });
await store.close();

const dashboardApp = createServer(publicDir, mockDataPath, {
  provider: 'sqlite',
  demoMode: true,
  clientLaneTtlSec: 7200,
  rateLimitRpm: 0,
  corsOrigins: [`http://127.0.0.1:${APP_PORT}`, `http://localhost:${APP_PORT}`],
});

const dashboardServer = await new Promise((resolve) => {
  const s = dashboardApp.listen(DASHBOARD_PORT, '127.0.0.1', () => resolve(s));
});

const appHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Hosted dashboard proof app</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 2rem; background: #0f172a; color: #e2e8f0; }
    button { padding: 0.6rem 1rem; font-size: 1rem; cursor: pointer; }
    pre { background: #1e293b; padding: 1rem; border-radius: 8px; overflow: auto; }
    .meta { color: #94a3b8; font-size: 0.9rem; }
    a { color: #38bdf8; }
  </style>
</head>
<body>
  <h1>Mockifyer hosted-dashboard proof</h1>
  <p class="meta">App origin :${APP_PORT} → dashboard :${DASHBOARD_PORT} · clientId <code id="cid">${CLIENT_ID}</code></p>
  <p><a id="dash" href="http://127.0.0.1:${DASHBOARD_PORT}/settings?clientId=${CLIENT_ID}#client-lanes" target="_blank" rel="noopener">Open dashboard scoped to this client</a></p>
  <button id="go" type="button">Fetch via dashboard proxy</button>
  <pre id="out">Click the button…</pre>
  <script>
    const dashboard = 'http://127.0.0.1:${DASHBOARD_PORT}';
    const clientId = '${CLIENT_ID}';
    document.getElementById('go').onclick = async () => {
      const out = document.getElementById('out');
      out.textContent = 'Loading…';
      try {
        const res = await fetch(dashboard + '/api/proxy', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-mockifyer-client-id': clientId,
          },
          body: JSON.stringify({
            url: '${PING_URL}',
            method: 'GET',
            headers: {},
            clientId,
            record: false,
            allowUpstream: false,
          }),
        });
        const json = await res.json();
        out.textContent = JSON.stringify({ httpStatus: res.status, payload: json.response?.data, scenario: json.scenarioResolution }, null, 2);
      } catch (e) {
        out.textContent = String(e);
      }
    };
  </script>
</body>
</html>`;

const app = express();
app.get('/', (_req, res) => res.type('html').send(appHtml));
const appServer = await new Promise((resolve) => {
  const s = app.listen(APP_PORT, '127.0.0.1', () => resolve(s));
});

console.log(`Dashboard: http://127.0.0.1:${DASHBOARD_PORT}/settings?clientId=${CLIENT_ID}#client-lanes`);
console.log(`App:       http://127.0.0.1:${APP_PORT}/`);
console.log(`tmp mocks: ${mockDataPath}`);
console.log('Press Ctrl+C to stop');

const shutdown = () => {
  dashboardServer.close();
  appServer.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
