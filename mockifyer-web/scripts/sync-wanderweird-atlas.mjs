#!/usr/bin/env node
/**
 * Sync the WanderWeird Atlas showcase asset into mockifyer-web (committed fallback).
 *
 * Preferred automatic path (no manual sync needed in production):
 *   Nightly e2e → prepare-public-wanderweird-atlas → GitHub Pages /atlas/wanderweird/
 *   → mockifyer-web fetches that package at runtime (cache + fallback to this folder).
 *
 * This script remains for local refresh of the committed fallback / preview.jpg:
 *   1. Local e2e/atlas-report/ after `cd e2e && npm test`
 *   2. Latest GitHub Actions artifact named `atlas-architecture`
 *
 * Usage:
 *   node mockifyer-web/scripts/sync-wanderweird-atlas.mjs
 *   node mockifyer-web/scripts/sync-wanderweird-atlas.mjs --from e2e/atlas-report
 *   node mockifyer-web/scripts/sync-wanderweird-atlas.mjs --from-artifact
 *   node mockifyer-web/scripts/sync-wanderweird-atlas.mjs --skip-preview
 *
 * Requires: gh CLI (for --from-artifact), playwright (for preview.jpg).
 */

import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { preparePublicWanderweirdAtlas } from './lib/prepare-public-wanderweird-atlas.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const DEST_DIR = path.resolve(__dirname, '../frontend/public/atlas/wanderweird');
const E2E_REPORT = path.join(REPO_ROOT, 'e2e/atlas-report');
const DEST_INTERACTIVE = 'atlas.html';

function parseArgs(argv) {
  const args = {
    from: null,
    fromArtifact: false,
    skipPreview: false,
    artifactId: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--from' && argv[i + 1]) {
      args.from = path.resolve(argv[++i]);
    } else if (a === '--from-artifact') {
      args.fromArtifact = true;
    } else if (a === '--skip-preview') {
      args.skipPreview = true;
    } else if (a === '--artifact-id' && argv[i + 1]) {
      args.artifactId = argv[++i];
    } else if (a === '--help' || a === '-h') {
      console.log(
        `Usage: sync-wanderweird-atlas.mjs [--from DIR | --from-artifact] [--artifact-id ID] [--skip-preview]`
      );
      process.exit(0);
    }
  }
  return args;
}

function downloadLatestArtifact(artifactId) {
  const tmp = fs.mkdtempSync(path.join('/tmp', 'atlas-sync-'));
  const zipPath = path.join(tmp, 'atlas.zip');
  let id = artifactId;
  if (!id) {
    const list = execFileSync(
      'gh',
      [
        'api',
        'repos/sgedda/mockifyer/actions/artifacts',
        '--jq',
        '.artifacts[] | select(.name=="atlas-architecture" and .expired==false) | .id',
      ],
      { encoding: 'utf8' }
    )
      .trim()
      .split('\n')
      .filter(Boolean);
    if (!list.length) {
      throw new Error('No non-expired atlas-architecture artifacts found');
    }
    id = list[0];
  }
  console.log(`Downloading artifact ${id}…`);
  execFileSync('gh', ['api', `repos/sgedda/mockifyer/actions/artifacts/${id}/zip`], {
    stdio: ['ignore', fs.openSync(zipPath, 'w'), 'inherit'],
  });
  execFileSync('unzip', ['-qo', zipPath, '-d', tmp]);
  return { dir: tmp, artifactId: id };
}

async function capturePreview() {
  const require = createRequire(import.meta.url);
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    console.warn('playwright not installed in mockifyer-web — skipping preview.jpg');
    return false;
  }

  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = urlPath === '/' || urlPath.endsWith('/') ? 'index.html' : urlPath.replace(/^\//, '');
    const filePath = path.join(DEST_DIR, rel);
    if (!filePath.startsWith(DEST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end('missing');
      return;
    }
    const ext = path.extname(filePath);
    const types = { '.html': 'text/html', '.json': 'application/json', '.jpg': 'image/jpeg' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, colorScheme: 'light' });
    await page.emulateMedia({ colorScheme: 'light' });
    // Preview the interactive Atlas (not the provenance wrapper).
    await page.goto(`http://127.0.0.1:${port}/atlas.html`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      const overview = [...document.querySelectorAll('h2,h3')].find((n) =>
        /^Overview$/i.test((n.textContent || '').trim())
      );
      overview?.scrollIntoView({ block: 'start' });
    });
    await page.waitForTimeout(400);
    const clip = await page.evaluate(() => {
      const overview = [...document.querySelectorAll('h2,h3')].find((n) =>
        /^Overview$/i.test((n.textContent || '').trim())
      );
      const svg = document.querySelector('svg');
      if (!overview || !svg) return null;
      const o = overview.getBoundingClientRect();
      const s = svg.getBoundingClientRect();
      const top = Math.max(0, o.top - 16);
      const bottom = Math.min(window.innerHeight, s.bottom + 24);
      return { x: 0, y: top, width: window.innerWidth, height: Math.max(400, bottom - top) };
    });
    const out = path.join(DEST_DIR, 'preview.jpg');
    await page.screenshot({
      path: out,
      type: 'jpeg',
      quality: 82,
      clip: clip || { x: 0, y: 120, width: 1600, height: 860 },
    });
    console.log(`  ✓ preview.jpg (${Math.round(fs.statSync(out).size / 1024)}KB)`);
    return true;
  } finally {
    await browser.close();
    server.close();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let sourceDir = args.from;
  let sourceLabel = sourceDir;
  let artifactId = args.artifactId;

  if (!sourceDir && !args.fromArtifact && fs.existsSync(path.join(E2E_REPORT, 'index.html'))) {
    sourceDir = E2E_REPORT;
    sourceLabel = 'e2e/atlas-report (local Playwright teardown)';
    console.log(`Using local e2e report: ${sourceDir}`);
  }

  if (!sourceDir) {
    args.fromArtifact = true;
  }

  if (args.fromArtifact) {
    const downloaded = downloadLatestArtifact(artifactId);
    sourceDir = downloaded.dir;
    artifactId = downloaded.artifactId;
    sourceLabel = `github-actions artifact atlas-architecture (${artifactId})`;
    // Prefer nested public package from CI if present (already wrapped).
    const nested = path.join(sourceDir, 'wanderweird', DEST_INTERACTIVE);
    if (fs.existsSync(nested)) {
      sourceDir = path.join(downloaded.dir, 'wanderweird');
      // Nested package already has atlas.html as interactive — treat as dest-shaped.
      // Re-prepare from interactive as "source index" by temporarily using atlas.html content.
      const tmpInteractive = path.join(downloaded.dir, '_interactive_src');
      fs.mkdirSync(tmpInteractive, { recursive: true });
      fs.copyFileSync(path.join(sourceDir, DEST_INTERACTIVE), path.join(tmpInteractive, 'index.html'));
      fs.copyFileSync(
        path.join(sourceDir, 'bodies-search.json'),
        path.join(tmpInteractive, 'bodies-search.json')
      );
      sourceDir = tmpInteractive;
      sourceLabel = `${sourceLabel} /wanderweird`;
    }
  }

  console.log(`Syncing Atlas from ${sourceLabel}`);
  const { stats, manifest } = preparePublicWanderweirdAtlas({
    sourceDir,
    destDir: DEST_DIR,
    sourceLabel,
    artifactId,
    writeWrapper: true,
  });
  console.log(
    `  observedEndpoints=${stats.observedEndpoints} totalRequests=${stats.totalRequests}`
  );

  if (!args.skipPreview) {
    await capturePreview();
    // Refresh manifest preview.jpg size after capture.
    const previewPath = path.join(DEST_DIR, 'preview.jpg');
    if (fs.existsSync(previewPath)) {
      manifest.files['preview.jpg'] = { bytes: fs.statSync(previewPath).size };
      fs.writeFileSync(path.join(DEST_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    }
  }

  console.log(`✓ Wrote ${DEST_DIR}`);
  console.log(`  overview: ${JSON.stringify(manifest.overview)}`);
  console.log(
    'Note: production mockifyer.dev serves the latest Pages copy at runtime; this folder is the offline fallback.'
  );
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
