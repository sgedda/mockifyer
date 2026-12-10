#!/usr/bin/env node
/**
 * Screenshot SAMPLE DATA Web | Android Atlas switch for PR walkthrough.
 */
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { buildProvenanceWrapperHtml } from './lib/prepare-public-wanderweird-atlas.mjs';
import { renderTestRunsPanelHtml } from './lib/atlas-test-videos.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../../.atlas-platform-sample');
const ARTIFACTS = '/opt/cursor/artifacts';
const require = createRequire(import.meta.url);

async function screenshot(url, outPath) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  await page.screenshot({ path: outPath, fullPage: true });
  await browser.close();
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(ARTIFACTS, { recursive: true });

  const testRuns = renderTestRunsPanelHtml({
    sample: true,
    platform: 'android',
    manifest: {
      platform: 'android',
      tests: [
        {
          id: 't0',
          title: 'mock editor: body edit (SAMPLE)',
          project: 'android',
          status: 'passed',
          durationMs: 42000,
          platform: 'android',
          platformLabel: 'Android',
          videos: [
            { role: 'app', status: 'withheld', reason: 'SAMPLE — not a real OCR result' },
            { role: 'dashboard', status: 'missing-check', reason: 'SAMPLE' },
          ],
          traffic: {
            quality: 'approximate',
            endpoints: ['GET api.open-meteo.com/v1/forecast'],
          },
        },
      ],
    },
  });

  const html = buildProvenanceWrapperHtml({
    totalRequests: 48,
    observedEndpoints: 9,
    runDate: '2026-12-10',
    runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/9003',
    platform: 'android',
    sample: true,
    testRunsPanelHtml: testRuns,
  }).replace(
    '<header class="banner" id="atlas-origin-banner">',
    `<div style="background:#fef3c7;border-bottom:1px solid #f59e0b;color:#92400e;font-weight:700;padding:0.45rem 1.5rem;font-size:0.8125rem">SAMPLE DATA — fabricated Android Atlas wrapper for screenshot only</div>
  <header class="banner" id="atlas-origin-banner">`
  );

  fs.writeFileSync(path.join(OUT_DIR, 'android-switch.html'), html);
  // Tiny iframe placeholder so the page is not empty below the panel.
  fs.writeFileSync(
    path.join(OUT_DIR, 'atlas.html'),
    `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:2rem;color:#64748b">
<strong>SAMPLE DATA</strong> — interactive Atlas iframe placeholder (not a real Android run).
</body></html>`
  );

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const file = url.pathname === '/' ? '/android-switch.html' : url.pathname;
    const full = path.join(OUT_DIR, path.normalize(file).replace(/^(\.\.(\/|\\|$))+/, ''));
    if (!full.startsWith(OUT_DIR) || !fs.existsSync(full)) {
      res.writeHead(404);
      res.end('missing');
      return;
    }
    const type = full.endsWith('.html') ? 'text/html' : 'text/plain';
    res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
    res.end(fs.readFileSync(full));
  });

  server.listen(0, '127.0.0.1', async () => {
    const { port } = server.address();
    const out = path.join(ARTIFACTS, 'wanderweird-atlas-android-platform-switch-sample.png');
    try {
      await screenshot(`http://127.0.0.1:${port}/android-switch.html`, out);
      console.log(`✓ wrote ${out}`);
    } finally {
      server.close();
    }
  });
}

main();
