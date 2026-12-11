/**
 * Optional test-videos.json for the Atlas Tests tab.
 * Test→request links are time-window approximate (Playwright results lack per-hop test ids).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { PlaywrightTestEndInfo } from './types';

function slug(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

function hostAndPathFromUrl(url: string): { host: string; path: string } {
  try {
    const u = new URL(url);
    return { host: u.host, path: u.pathname || '/' };
  } catch {
    return { host: '', path: url || '/' };
  }
}

function endpointKey(method: string, host: string, pathname: string): string {
  return `${method.toUpperCase()} ${host}${pathname}`;
}

function approximateEndpoints(
  test: PlaywrightTestEndInfo,
  events: Record<string, unknown>[],
  runStartMs: number
): { endpoints: string[]; quality: 'approximate' | 'unavailable' } {
  if (!Number.isFinite(runStartMs)) {
    return { endpoints: [], quality: 'unavailable' };
  }
  const start = runStartMs + (test.startOffsetMs ?? 0);
  const end = runStartMs + (test.endOffsetMs ?? test.startOffsetMs ?? 0) + (test.durationMs ?? 0);
  const endpoints = new Set<string>();
  for (const raw of events) {
    const method = String(raw.method || 'GET').toUpperCase();
    const url = typeof raw.url === 'string' ? raw.url : '';
    const { host, path: p } = hostAndPathFromUrl(url);
    let timestampMs: number | null = null;
    if (typeof raw.timestamp === 'string') timestampMs = Date.parse(raw.timestamp);
    else if (typeof raw.timestamp === 'number') timestampMs = raw.timestamp;
    if (timestampMs == null || !Number.isFinite(timestampMs)) continue;
    if (timestampMs >= start && timestampMs <= end + 250) {
      endpoints.add(endpointKey(method, host, p));
    }
  }
  return { endpoints: [...endpoints].sort(), quality: 'approximate' };
}

export interface WriteTestVideosMetadataOptions {
  outputDir: string;
  events: Record<string, unknown>[];
  testRuns: PlaywrightTestEndInfo[];
  runStartIso?: string;
}

/**
 * Write a minimal `test-videos.json` next to Atlas HTML.
 * Videos are listed as local paths when present; CI publish pipelines may rewrite URLs later.
 */
export function writeTestVideosMetadata(
  options: WriteTestVideosMetadataOptions
): string {
  const runStartMs = options.runStartIso ? Date.parse(options.runStartIso) : NaN;
  const tests = options.testRuns.map((t, i) => {
    const id = `t${i}-${slug(t.project || 'test')}-${slug(t.title)}`.slice(0, 80);
    const traffic = approximateEndpoints(t, options.events, runStartMs);
    const videos: Array<Record<string, unknown>> = [];
    if (t.appVideo) {
      videos.push({
        role: 'app',
        status: 'local',
        reason: null,
        assetName: null,
        url: null,
        localPath: t.appVideo,
      });
    }
    if (t.dashboardVideo) {
      videos.push({
        role: 'dashboard',
        status: 'local',
        reason: null,
        assetName: null,
        url: null,
        localPath: t.dashboardVideo,
      });
    }
    return {
      id,
      title: t.title,
      describe: t.describe || '',
      project: t.project || '',
      file: t.file || '',
      status: t.status || 'unknown',
      outcome: t.outcome || t.status || 'unknown',
      durationMs: t.durationMs ?? 0,
      videos,
      traffic: {
        quality: traffic.quality,
        endpoints: traffic.endpoints.slice(0, 40),
      },
    };
  });

  const endpointsSeenInTests: Record<string, string[]> = {};
  for (const t of tests) {
    for (const ep of t.traffic.endpoints) {
      const list = endpointsSeenInTests[ep] || [];
      list.push(t.id);
      endpointsSeenInTests[ep] = list;
    }
  }

  const manifest = {
    version: 1,
    scrubbed: true,
    kind: 'test-videos',
    runId: null,
    releaseTag: null,
    releaseUrl: null,
    generatedAt: new Date().toISOString(),
    note:
      'Test-to-request links are time-window approximate (Playwright results lack per-hop test ids).',
    tests,
    endpointsSeenInTests,
  };

  const outPath = path.join(options.outputDir, 'test-videos.json');
  fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return outPath;
}
