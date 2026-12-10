#!/usr/bin/env node
/**
 * Fabricate two sample snapshots, render the Changes panel, and screenshot it.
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
import { buildProvenanceWrapperHtml } from './lib/prepare-public-wanderweird-atlas.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../../.atlas-diff-sample');
const ARTIFACTS_DIR = '/opt/cursor/artifacts';

function sampleEvents(seed) {
  const base = [
    {
      method: 'GET',
      url: 'https://api.wanderweird.example/trips',
      status: 200,
      durationMs: 40,
      requestId: `${seed}-root`,
    },
    {
      method: 'GET',
      url: 'https://cdn.wanderweird.example/hero.jpg',
      status: 200,
      durationMs: 18,
      requestId: `${seed}-cdn`,
      parentRequestId: `${seed}-root`,
    },
  ];
  if (seed === 'prev') {
    return [
      ...base,
      {
        method: 'GET',
        url: 'https://api.wanderweird.example/legacy',
        status: 200,
        durationMs: 25,
        requestId: `${seed}-legacy`,
      },
    ];
  }
  return [
    {
      method: 'GET',
      url: 'https://api.wanderweird.example/trips',
      status: 200,
      durationMs: 40,
      requestId: `${seed}-root-a`,
    },
    {
      method: 'GET',
      url: 'https://api.wanderweird.example/trips',
      status: 500,
      durationMs: 130,
      requestId: `${seed}-root-b`,
    },
    {
      method: 'GET',
      url: 'https://cdn.wanderweird.example/hero.jpg',
      status: 200,
      durationMs: 18,
      requestId: `${seed}-cdn`,
      parentRequestId: `${seed}-root-a`,
    },
    {
      method: 'GET',
      url: 'https://payments.wanderweird.example/checkout?apikey=SUPER_SECRET_KEY',
      status: 200,
      durationMs: 80,
      requestId: `${seed}-pay`,
      parentRequestId: `${seed}-root-a`,
    },
  ];
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

  const previous = buildAtlasRunSnapshot({
    events: sampleEvents('prev'),
    generatedAt: '2026-12-08T03:00:00.000Z',
    runId: 'sample-prev',
    runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/0',
    scenario: 'SAMPLE DATA — previous run',
    overview: { totalRequests: 3, observedEndpoints: 3, totalEndpoints: 3, avgResponseTime: 28, errorRate: 0 },
  });
  const current = buildAtlasRunSnapshot({
    events: sampleEvents('curr'),
    generatedAt: '2026-12-10T03:00:00.000Z',
    runId: 'sample-curr',
    runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/1',
    scenario: 'SAMPLE DATA — current run',
    overview: { totalRequests: 4, observedEndpoints: 3, totalEndpoints: 3, avgResponseTime: 67, errorRate: 0.25 },
  });
  const diff = diffAtlasRunSnapshots(previous, current);
  const changelog = mergeAtlasChangelog(
    [
      {
        generatedAt: '2026-12-07T03:00:00.000Z',
        summary: 'no changes',
        runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/0',
      },
    ],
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

  const panel = renderAtlasChangesPanelHtml({ diff, changelog });
  const html = buildProvenanceWrapperHtml({
    totalRequests: 4,
    observedEndpoints: 3,
    runDate: '2026-12-10',
    runUrl: current.runUrl,
    changesPanelHtml: `${panel}
<div style="padding:0.5rem 1.5rem;background:#fff7ed;border-bottom:1px solid #fed7aa;font-size:0.75rem;color:#9a3412;">
  <strong>SAMPLE DATA</strong> — fabricated snapshots for screenshot only; not a real CI run.
</div>`,
  }).replace(
    /<div class="frame-wrap">[\s\S]*?<\/div>\s*<\/body>/,
    `<div class="frame-wrap" style="min-height:120px;display:flex;align-items:center;justify-content:center;color:#64748b;font-size:0.875rem;">
      (interactive Atlas iframe omitted in sample screenshot)
    </div>
</body>`
  );

  // Also emit a standalone panel page for a tighter crop.
  const standalone = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/><meta name="color-scheme" content="light"/>
<title>SAMPLE Atlas diff panel</title>
<style>
:root{color-scheme:light;--border:240 5.9% 90%;--primary:221.2 83.2% 53.3%;--muted-foreground:240 3.8% 46.1%;--foreground:240 10% 3.9%;}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fafc;}
${ATLAS_DIFF_PANEL_STYLES}
.banner{padding:0.55rem 1.5rem;border-bottom:1px solid hsl(var(--border));background:hsl(210 40% 98%);}
.sample-banner{padding:0.5rem 1.5rem;background:#fff7ed;border-bottom:1px solid #fed7aa;font-size:0.75rem;color:#9a3412;}
</style></head>
<body>
  <div class="banner"><strong>WanderWeird Atlas</strong> — sample provenance bar</div>
  <div class="sample-banner"><strong>SAMPLE DATA</strong> — fabricated previous vs current snapshots for walkthrough only.</div>
  ${panel}
</body></html>`;

  const pagePath = path.join(OUT_DIR, 'sample-diff-panel.html');
  const wrapperPath = path.join(OUT_DIR, 'sample-wrapper.html');
  fs.writeFileSync(pagePath, standalone);
  fs.writeFileSync(wrapperPath, html);
  fs.writeFileSync(path.join(OUT_DIR, 'sample-previous.json'), `${JSON.stringify(previous, null, 2)}\n`);
  fs.writeFileSync(path.join(OUT_DIR, 'sample-current.json'), `${JSON.stringify(current, null, 2)}\n`);
  fs.writeFileSync(path.join(OUT_DIR, 'sample-diff.json'), `${JSON.stringify(diff, null, 2)}\n`);

  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright');

  const server = http.createServer((req, res) => {
    const file = (req.url || '/').includes('wrapper') ? wrapperPath : pagePath;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, colorScheme: 'light' });
    await page.goto(`http://127.0.0.1:${port}/panel`, { waitUntil: 'networkidle' });
    const panelEl = page.locator('#atlas-run-diff');
    await panelEl.waitFor({ state: 'visible' });
    const shotPath = path.join(ARTIFACTS_DIR, 'wanderweird-atlas-diff-panel-sample.png');
    await panelEl.screenshot({ path: shotPath });
    // Also full-page context with SAMPLE banner
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'wanderweird-atlas-diff-page-sample.png'),
      fullPage: true,
    });
    console.log(`✓ Wrote sample screenshot ${shotPath}`);
    console.log(`  diff summary: ${summarizeAtlasDiff(diff)}`);
    console.log(`  secret leak check: ${JSON.stringify(diff).includes('SUPER_SECRET_KEY') ? 'FAIL' : 'OK'}`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
