#!/usr/bin/env node
/**
 * Render the Atlas Changes panel for three fixture cases and screenshot each.
 * Output is labeled SAMPLE DATA — for PR walkthrough only.
 */
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import {
  buildAtlasRunSnapshot,
  diffAtlasRunSnapshots,
  mergeAtlasChangelog,
  renderAtlasChangesPanelHtml,
  ATLAS_DIFF_PANEL_STYLES,
  summarizeAtlasDiff,
} from './lib/atlas-run-diff.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../../.atlas-diff-sample');
const ARTIFACTS_DIR = '/opt/cursor/artifacts';

function shellHtml(title, banner, panel) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/><meta name="color-scheme" content="light"/>
<title>${title}</title>
<style>
:root{color-scheme:light;--border:240 5.9% 90%;--primary:221.2 83.2% 53.3%;--muted-foreground:240 3.8% 46.1%;--foreground:240 10% 3.9%;}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fafc;}
${ATLAS_DIFF_PANEL_STYLES}
.banner{padding:0.55rem 1.5rem;border-bottom:1px solid hsl(var(--border));background:hsl(210 40% 98%);}
.sample-banner{padding:0.5rem 1.5rem;background:#fff7ed;border-bottom:1px solid #fed7aa;font-size:0.75rem;color:#9a3412;}
</style></head>
<body>
  <div class="banner"><strong>Atlas</strong> — sample provenance bar</div>
  <div class="sample-banner"><strong>SAMPLE DATA</strong> — ${banner}</div>
  ${panel}
</body></html>`;
}

function apiChangeCase() {
  const previous = buildAtlasRunSnapshot({
    generatedAt: '2026-12-09T03:00:00.000Z',
    runId: 'sample-prev',
    runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/0',
    overview: {
      totalRequests: 6,
      observedEndpoints: 3,
      totalEndpoints: 3,
      avgResponseTime: 261,
      errorRate: 0,
    },
    events: [
      {
        method: 'GET',
        url: 'https://127.0.0.1:4202/trips',
        status: 200,
        durationMs: 8,
        requestId: 'trips-1',
        responseBodyPreview: JSON.stringify({
          data: {
            travelerDashboard: {
              trips: [{ id: '1', startDate: '2027-01-10', endDate: '2027-01-14' }],
            },
          },
        }),
      },
      {
        method: 'POST',
        url: 'https://127.0.0.1:4200/graphql',
        status: 200,
        durationMs: 24,
        requestId: 'gql-1',
        requestBodyPreview: JSON.stringify({
          operationName: 'TravelerDashboard',
          query:
            'query TravelerDashboard { travelerDashboard { trips { id startDate endDate } } }',
          variables: {},
        }),
        responseBodyPreview: JSON.stringify({
          data: {
            travelerDashboard: {
              trips: [{ id: '1', startDate: '2027-01-10', endDate: '2027-01-14' }],
            },
          },
        }),
      },
      {
        method: 'POST',
        url: 'https://127.0.0.1:4206/graphql',
        status: 200,
        durationMs: 30,
        requestId: 'gql-2',
        requestBodyPreview: JSON.stringify({
          operationName: 'TravelerDashboard',
          query:
            'query TravelerDashboard { travelerDashboard { trips { id startDate endDate } } }',
          variables: {},
        }),
        responseBodyPreview: JSON.stringify({
          data: {
            travelerDashboard: {
              trips: [{ id: '1', startDate: '2027-01-10', endDate: '2027-01-14' }],
            },
          },
        }),
      },
    ],
  });

  const current = buildAtlasRunSnapshot({
    generatedAt: '2026-12-10T03:00:00.000Z',
    runId: 'sample-curr',
    runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/1',
    overview: {
      totalRequests: 6,
      observedEndpoints: 3,
      totalEndpoints: 3,
      avgResponseTime: 275,
      errorRate: 0,
    },
    events: [
      {
        method: 'GET',
        url: 'https://127.0.0.1:4202/trips',
        status: 200,
        durationMs: 8,
        requestId: 'trips-1',
        responseBodyPreview: JSON.stringify({
          data: {
            travelerDashboard: {
              trips: [
                {
                  id: '1',
                  startsAt: '2027-01-10',
                  endDate: '2027-01-14',
                  weatherHint: 'pack a thermal shell',
                },
              ],
            },
          },
        }),
      },
      {
        method: 'POST',
        url: 'https://127.0.0.1:4200/graphql',
        status: 200,
        durationMs: 24,
        requestId: 'gql-1',
        requestBodyPreview: JSON.stringify({
          operationName: 'TravelerDashboard',
          query:
            'query TravelerDashboard { travelerDashboard { trips { id startsAt endDate weatherHint } } }',
          variables: {},
        }),
        responseBodyPreview: JSON.stringify({
          data: {
            travelerDashboard: {
              trips: [
                {
                  id: '1',
                  startsAt: '2027-01-10',
                  endDate: '2027-01-14',
                  weatherHint: 'pack a thermal shell',
                },
              ],
            },
          },
        }),
      },
      {
        method: 'POST',
        url: 'https://127.0.0.1:4206/graphql',
        status: 200,
        durationMs: 30,
        requestId: 'gql-2',
        requestBodyPreview: JSON.stringify({
          operationName: 'TravelerDashboard',
          query:
            'query TravelerDashboard { travelerDashboard { trips { id startsAt endDate weatherHint } } }',
          variables: {},
        }),
        responseBodyPreview: JSON.stringify({
          data: {
            travelerDashboard: {
              trips: [
                {
                  id: '1',
                  startsAt: '2027-01-10',
                  endDate: '2027-01-14',
                  weatherHint: 'pack a thermal shell',
                },
              ],
            },
          },
        }),
      },
    ],
  });

  // Carry overview avgResponseTime into counts for topology minor-delta demo.
  previous.counts.avgResponseTime = 261;
  current.counts.avgResponseTime = 275;

  const diff = diffAtlasRunSnapshots(previous, current);
  const changelog = mergeAtlasChangelog(
    [{ generatedAt: '2026-12-07T03:00:00.000Z', summary: 'No API changes', runUrl: previous.runUrl }],
    {
      generatedAt: current.generatedAt,
      runId: current.runId,
      runUrl: current.runUrl,
      summary: summarizeAtlasDiff(diff),
      kind: diff.kind,
      hasChanges: diff.hasChanges,
      from: diff.from,
      to: diff.to,
      diff,
    }
  );
  return {
    id: 'api-change',
    title: 'SAMPLE Atlas API-change panel',
    banner: 'field rename + added field across two GraphQL hosts (collapsed).',
    filename: 'atlas-diff-panel-api-change.png',
    diff,
    changelog,
  };
}

function upstreamFailureCase() {
  const previous = {
    version: 1,
    scrubbed: true,
    generatedAt: '2026-12-09T03:00:00.000Z',
    runId: 'up-prev',
    runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/10',
    hosts: ['127.0.0.1:4203', 'api.open-meteo.com', 'api.frankfurter.app'],
    endpoints: [
      {
        key: 'GET 127.0.0.1:4203/discover',
        method: 'GET',
        host: '127.0.0.1:4203',
        path: '/discover',
        callCount: 3,
        statusMix: { '200': 3 },
        p50Ms: 400,
        responseShape: {
          fields: {
            'weather.current.temperature_2m': 'number',
            'weather.daily.time[]': 'string',
            'currency.base': 'string',
            'currency.tip': 'string',
          },
          hash: 'prev',
        },
      },
      {
        key: 'GET api.open-meteo.com/v1/forecast',
        method: 'GET',
        host: 'api.open-meteo.com',
        path: '/v1/forecast',
        callCount: 3,
        statusMix: { '200': 3 },
        p50Ms: 5,
        responseShape: {
          fields: { 'daily.time[]': 'string', 'current.temperature_2m': 'number' },
          hash: 'om',
        },
      },
      {
        key: 'GET api.frankfurter.app/latest',
        method: 'GET',
        host: 'api.frankfurter.app',
        path: '/latest',
        callCount: 2,
        statusMix: { '200': 2 },
        p50Ms: 80,
        responseShape: { fields: { base: 'string', rates: 'object' }, hash: 'fx' },
      },
    ],
    edges: [
      {
        from: 'GET 127.0.0.1:4203/discover',
        to: 'GET api.open-meteo.com/v1/forecast',
        count: 3,
      },
      {
        from: 'GET 127.0.0.1:4203/discover',
        to: 'GET api.frankfurter.app/latest',
        count: 2,
      },
    ],
    counts: {
      totalRequests: 8,
      observedEndpoints: 3,
      totalEndpoints: 3,
      hosts: 3,
      edges: 2,
      avgResponseTime: 160,
      errorRate: 0,
    },
  };

  const current = {
    ...previous,
    generatedAt: '2026-12-10T04:00:00.000Z',
    runId: 'up-curr',
    runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/11',
    hosts: ['127.0.0.1:4203', 'api.open-meteo.com'],
    endpoints: [
      {
        key: 'GET 127.0.0.1:4203/discover',
        method: 'GET',
        host: '127.0.0.1:4203',
        path: '/discover',
        callCount: 3,
        statusMix: { '200': 3 },
        p50Ms: 450,
        responseShape: {
          fields: {
            'weather.error': 'string',
            'weather.source': 'string',
            'currency.error': 'string',
          },
          hash: 'curr',
        },
      },
      {
        key: 'GET api.open-meteo.com/v1/forecast',
        method: 'GET',
        host: 'api.open-meteo.com',
        path: '/v1/forecast',
        callCount: 3,
        statusMix: { '200': 1, '503': 2 },
        p50Ms: 5,
        responseShape: {
          fields: { 'daily.time[]': 'string', 'current.temperature_2m': 'number' },
          hash: 'om',
        },
      },
    ],
    edges: [
      {
        from: 'GET 127.0.0.1:4203/discover',
        to: 'GET api.open-meteo.com/v1/forecast',
        count: 3,
      },
    ],
    counts: {
      totalRequests: 6,
      observedEndpoints: 2,
      totalEndpoints: 2,
      hosts: 2,
      edges: 1,
      avgResponseTime: 170,
      errorRate: 0.33,
    },
  };

  const diff = diffAtlasRunSnapshots(previous, current);
  return {
    id: 'upstream-failure',
    title: 'SAMPLE Atlas upstream-failure panel',
    banner: 'downstream impact + external status (fields under details).',
    filename: 'atlas-diff-panel-upstream-failure.png',
    diff,
    changelog: [
      {
        generatedAt: current.generatedAt,
        summary: summarizeAtlasDiff(diff),
        runUrl: current.runUrl,
      },
    ],
  };
}

function noChangeCase() {
  const snap = buildAtlasRunSnapshot({
    generatedAt: '2026-12-09T03:00:00.000Z',
    runId: 'same',
    runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/20',
    events: [
      {
        method: 'GET',
        url: 'https://127.0.0.1:4202/trips',
        status: 200,
        durationMs: 10,
        requestId: 't1',
        responseBodyPreview: JSON.stringify({ trips: [{ id: '1', startsAt: '2027-01-10' }] }),
      },
    ],
  });
  const current = {
    ...snap,
    generatedAt: '2026-12-10T03:00:00.000Z',
    runId: 'same-2',
    runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/21',
  };
  const diff = diffAtlasRunSnapshots(snap, current);
  return {
    id: 'no-change',
    title: 'SAMPLE Atlas no-change panel',
    banner: 'clean contract run — No API changes headline.',
    filename: 'atlas-diff-panel-no-change.png',
    diff,
    changelog: [
      {
        generatedAt: '2026-12-08T03:00:00.000Z',
        summary: 'No API changes',
        runUrl: snap.runUrl,
      },
    ],
  };
}

async function screenshotCases(cases) {
  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright');

  /** @type {Map<string, string>} */
  const pages = new Map();
  for (const c of cases) {
    const panel = renderAtlasChangesPanelHtml({ diff: c.diff, changelog: c.changelog });
    const html = shellHtml(c.title, c.banner, panel);
    const filePath = path.join(OUT_DIR, `${c.id}.html`);
    fs.writeFileSync(filePath, html);
    fs.writeFileSync(
      path.join(OUT_DIR, `${c.id}-diff.json`),
      `${JSON.stringify(c.diff, null, 2)}\n`
    );
    pages.set(c.id, filePath);
  }

  const server = http.createServer((req, res) => {
    const id = String(req.url || '/').replace(/^\//, '').split('?')[0] || cases[0].id;
    const file = pages.get(id) || pages.get(cases[0].id);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const browser = await chromium.launch();
  try {
    for (const c of cases) {
      const page = await browser.newPage({
        viewport: { width: 1100, height: 1000 },
        colorScheme: 'light',
      });
      await page.goto(`http://127.0.0.1:${port}/${c.id}`, { waitUntil: 'networkidle' });
      const panelEl = page.locator('#atlas-run-diff');
      await panelEl.waitFor({ state: 'visible' });
      const shotPath = path.join(ARTIFACTS_DIR, c.filename);
      await panelEl.screenshot({ path: shotPath });
      await page.close();
      console.log(`✓ ${c.id}: ${shotPath}`);
      console.log(`  summary: ${summarizeAtlasDiff(c.diff)}`);
    }
  } finally {
    await browser.close();
    server.close();
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  const cases = [apiChangeCase(), upstreamFailureCase(), noChangeCase()];
  await screenshotCases(cases);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
