/**
 * WanderWeird e2e Atlas helpers — thin wrappers around
 * `@sgedda/mockifyer-core/playwright` with demo-specific defaults from
 * `e2e/mockifyer.atlas.config.js`.
 */
import * as path from 'node:path';
import {
  atlasIndexFileUrl as coreAtlasIndexFileUrl,
  generateAtlasReport as generateAtlasReportCore,
  type GenerateAtlasReportResult,
  type AtlasPlaywrightOptions,
} from '@sgedda/mockifyer-core/playwright';

export const ATLAS_REPORT_DIR = path.join(__dirname, '..', 'atlas-report');
export const ATLAS_INDEX = path.join(ATLAS_REPORT_DIR, 'index.html');

/** Enough recent hops for Architecture + Timeline inspection without a multi‑MB HTML page. */
export const ATLAS_GUI_EVENT_LIMIT = 150;

export type GenerateAtlasReportOptions = AtlasPlaywrightOptions;

export type { GenerateAtlasReportResult };

/** file:// URL Playwright can open for the Atlas index page. */
export function atlasIndexFileUrl(indexPath = ATLAS_INDEX): string {
  return coreAtlasIndexFileUrl(indexPath);
}

/**
 * Fetch scrubbed network events, optionally scan WanderWeird sources, and write interactive Atlas HTML.
 * Resolves options from `e2e/mockifyer.atlas.config.js` plus any overrides.
 */
export async function generateAtlasReport(
  options: GenerateAtlasReportOptions = {},
): Promise<GenerateAtlasReportResult> {
  return generateAtlasReportCore({
    cwd: path.join(__dirname, '..'),
    ...options,
    outputDir: options.outputDir ?? ATLAS_REPORT_DIR,
  });
}
