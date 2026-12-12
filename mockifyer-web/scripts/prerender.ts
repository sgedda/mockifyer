#!/usr/bin/env tsx
/**
 * Prerender orchestrator for mockifyer-web.
 *
 * 1. Prefer Playwright full React capture when Chromium is available
 *    (local builds, GitHub Actions → spa-railway-upload.tar.gz).
 * 2. Fall back to string-injection static HTML when no browser
 *    (Railway Metal cold builds without the CI tarball).
 *
 * Set PRERENDER_MODE=browser|static|auto (default auto).
 * Set PRERENDER_SKIP_IF_BROWSER=1 to keep an existing browser prerender
 * (used on Railway after extracting the CI tarball).
 */

import fs from 'fs';
import path from 'path';
import { readPrerenderMode } from './lib/prerender-paths';

const PUBLIC_DIR = path.join(__dirname, '../public');

async function main(): Promise<void> {
  const mode = (process.env.PRERENDER_MODE || 'auto').toLowerCase();
  const existingMode = readPrerenderMode(PUBLIC_DIR);

  if (
    process.env.PRERENDER_SKIP_IF_BROWSER === '1' &&
    existingMode === 'browser' &&
    fs.existsSync(path.join(PUBLIC_DIR, 'seo-manifest.json'))
  ) {
    console.log('⏭ Keeping existing browser prerender (PRERENDER_SKIP_IF_BROWSER=1)');
    return;
  }

  if (mode === 'static') {
    const { prerender } = await import('./prerender-static');
    await prerender();
    return;
  }

  if (mode === 'browser') {
    const { prerenderWithBrowser } = await import('./prerender-browser');
    await prerenderWithBrowser();
    return;
  }

  // auto: try browser, fall back to static
  try {
    const { prerenderWithBrowser } = await import('./prerender-browser');
    await prerenderWithBrowser();
  } catch (error) {
    console.warn('⚠️ Browser prerender unavailable, falling back to static HTML injection');
    console.warn(error instanceof Error ? error.message : error);
    const { prerender } = await import('./prerender-static');
    await prerender();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('❌ Prerender failed:', error);
    process.exit(1);
  });
}

export { main as prerender };
