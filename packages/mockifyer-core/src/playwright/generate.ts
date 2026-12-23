/**
 * Generate interactive Atlas HTML from dashboard network events or an events file.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createEmptyAtlasDocMap } from '../utils/atlas-doc';
import { buildAtlasDocHtmlFiles } from '../utils/atlas-doc-html';
import type { ScannedEndpoint } from '../utils/atlas-code-scanner';
import type { NetworkEvent } from '../utils/network-event-types';
import { resolveAtlasPlaywrightConfig } from './config';
import { filterIgnoredPaths, scrubNetworkEvent } from './scrub';
import type {
  AtlasPlaywrightOptions,
  GenerateAtlasReportResult,
  PlaywrightTestEndInfo,
} from './types';
import { writeTestVideosMetadata } from './test-metadata';

const scanCache = new Map<string, ScannedEndpoint[]>();

async function scanEndpoints(dirs: string[]): Promise<ScannedEndpoint[]> {
  if (!dirs.length) return [];
  const cacheKey = dirs.join('\0');
  const cached = scanCache.get(cacheKey);
  if (cached) return cached;

  // Lazy-load so skipCodeScan / empty codeScanDirs never requires `typescript`.
  const { scanCodeForEndpoints } = await import('../utils/atlas-code-scanner');

  const all: ScannedEndpoint[] = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      console.warn(`[mockifyer-atlas] codeScanDirs entry missing: ${dir}`);
      continue;
    }
    const result = scanCodeForEndpoints(dir);
    all.push(...result.endpoints);
  }
  scanCache.set(cacheKey, all);
  return all;
}

function parseEventsPayload(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  if (
    data &&
    typeof data === 'object' &&
    Array.isArray((data as { events?: unknown }).events)
  ) {
    return (data as { events: Record<string, unknown>[] }).events;
  }
  throw new Error('Expected a JSON array of events (or { events: [] })');
}

async function loadEventsFromDashboard(
  dashboardUrl: string,
  scenario: string,
  limit: number
): Promise<Record<string, unknown>[]> {
  const query = new URLSearchParams({
    scenario,
    limit: String(limit),
  });
  const response = await fetch(`${dashboardUrl.replace(/\/$/, '')}/api/network-events?${query}`);
  if (!response.ok) {
    throw new Error(`dashboard network-events returned ${response.status}`);
  }
  const data = (await response.json()) as unknown;
  const events = parseEventsPayload(data);
  if (events.length >= 5_000) {
    console.warn(
      '[mockifyer-atlas] Hit dashboard limit (~5000); some traffic may be missing'
    );
  }
  return events;
}

function loadEventsFromFile(eventsFile: string): Record<string, unknown>[] {
  if (!fs.existsSync(eventsFile)) {
    throw new Error(`Events file not found: ${eventsFile}`);
  }
  const raw = fs.readFileSync(eventsFile, 'utf8');
  return parseEventsPayload(JSON.parse(raw) as unknown);
}

/** file:// URL Playwright can open for the Atlas index page. */
export function atlasIndexFileUrl(indexPath: string): string {
  return pathToFileURL(indexPath).href;
}

export interface GenerateAtlasReportCallOptions extends AtlasPlaywrightOptions {
  /** Optional Playwright test runs for test-videos.json (reporter passes these). */
  testRuns?: PlaywrightTestEndInfo[];
  /** ISO start time of the Playwright run (for approximate traffic links). */
  runStartIso?: string;
}

/**
 * Fetch/load network events, scrub secrets, optionally scan source dirs, and write Atlas HTML.
 * Never throws for empty traffic — callers decide whether zero events is a failure.
 */
export async function generateAtlasReport(
  options: GenerateAtlasReportCallOptions = {}
): Promise<GenerateAtlasReportResult> {
  const config = resolveAtlasPlaywrightConfig(options);
  fs.mkdirSync(config.outputDir, { recursive: true });

  const rawEvents = config.eventsFile
    ? loadEventsFromFile(config.eventsFile)
    : await loadEventsFromDashboard(config.dashboardUrl, config.scenario, config.limit);

  const filtered = filterIgnoredPaths(rawEvents, config.ignorePaths);
  const scrubOpts = { ignoreKeyPatterns: config.ignoreKeyPatterns };
  const scrubbedEvents = filtered.map((ev) => scrubNetworkEvent(ev, scrubOpts));

  const allEndpoints = config.skipCodeScan ? [] : await scanEndpoints(config.codeScanDirs);

  const map = createEmptyAtlasDocMap(config.title);
  map.updatedAt = new Date().toISOString();

  const files = buildAtlasDocHtmlFiles(map, scrubbedEvents as unknown as NetworkEvent[], {
    scannedEndpoints: allEndpoints,
  });

  for (const [filename, content] of Object.entries(files)) {
    const filePath = path.join(config.outputDir, filename);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
  }

  const indexPath = path.join(config.outputDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Atlas index was not written to ${indexPath}`);
  }

  let testMetadataPath: string | undefined;
  if (config.writeTestMetadata && options.testRuns?.length) {
    testMetadataPath = writeTestVideosMetadata({
      outputDir: config.outputDir,
      events: scrubbedEvents,
      testRuns: options.testRuns,
      runStartIso: options.runStartIso,
    });
  }

  return {
    outputDir: config.outputDir,
    indexPath,
    indexUrl: atlasIndexFileUrl(indexPath),
    eventCount: scrubbedEvents.length,
    endpointCount: allEndpoints.length,
    testMetadataPath,
  };
}
