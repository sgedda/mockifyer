#!/usr/bin/env node
/**
 * Pull the latest scrubbed WanderWeird Atlas package from GitHub Pages into a
 * local directory (Railway / Nixpacks fallback). mockifyer.dev prefers a
 * runtime Pages refresh, but cold starts must not ship the stale committed
 * Nov 2023-era copy when refresh fails.
 *
 * Usage:
 *   node scripts/sync-wanderweird-atlas-from-pages.mjs [--out DIR] [--base URL]
 *
 * Defaults:
 *   --out  public/atlas/wanderweird  (relative to mockifyer-web)
 *   --base https://sgedda.github.io/mockifyer/atlas/wanderweird
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const DEFAULT_BASE = 'https://sgedda.github.io/mockifyer/atlas/wanderweird';
const REQUIRED = ['index.html', 'atlas.html', 'bodies-search.json', 'manifest.json'];
const OPTIONAL = [
  'snapshot.json',
  'latest-diff.json',
  'changelog.json',
  'requests.json',
  'test-videos.json',
  'history.html',
  'atlas-history-app.js',
  'review.html',
  'atlas-review-app.js',
  'preview.jpg',
  'README.md',
];

function parseArgs(argv) {
  /** @type {{ out: string, base: string }} */
  const opts = {
    out: path.join(ROOT, 'public', 'atlas', 'wanderweird'),
    base: DEFAULT_BASE,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out') opts.out = path.resolve(argv[++i] || '');
    else if (a === '--base') opts.base = String(argv[++i] || '').replace(/\/$/, '');
    else if (a === '--help' || a === '-h') {
      console.log('Usage: sync-wanderweird-atlas-from-pages.mjs [--out DIR] [--base URL]');
      process.exit(0);
    }
  }
  opts.base = opts.base.replace(/\/$/, '');
  return opts;
}

async function fetchBytes(url) {
  const res = await fetch(url, { headers: { Accept: '*/*' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function assertUsable(dir) {
  const wrapper = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const atlas = fs.readFileSync(path.join(dir, 'atlas.html'), 'utf8');
  if (!wrapper.includes('atlas-origin-banner')) {
    throw new Error('Synced package missing provenance wrapper marker');
  }
  if (!/"totalRequests"\s*:\s*[1-9]/.test(atlas) && !/"observedEndpoints"\s*:\s*[1-9]/.test(atlas)) {
    throw new Error('Synced package has zero observed traffic');
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  if (manifest.scrubbed !== true) {
    throw new Error('Synced manifest.scrubbed is not true');
  }
  return manifest;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(opts.out, { recursive: true });

  /** @type {string[]} */
  const written = [];
  for (const name of [...REQUIRED, ...OPTIONAL]) {
    const body = await fetchBytes(`${opts.base}/${name}`);
    if (!body) {
      if (REQUIRED.includes(name)) {
        throw new Error(`Required file missing from Pages: ${name}`);
      }
      continue;
    }
    fs.writeFileSync(path.join(opts.out, name), body);
    written.push(`${name} (${body.length} bytes)`);
  }

  const manifest = assertUsable(opts.out);
  console.log(`✓ Synced WanderWeird Atlas → ${opts.out}`);
  console.log(`  syncedAt=${manifest.syncedAt ?? 'unknown'} runId=${manifest.runId ?? '—'}`);
  console.log(`  files: ${written.join(', ')}`);
}

main().catch((err) => {
  console.error(`✗ sync-wanderweird-atlas-from-pages failed: ${err.message || err}`);
  process.exitCode = 1;
});
