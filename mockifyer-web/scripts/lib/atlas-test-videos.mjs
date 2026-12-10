/**
 * Build a scrubbed test-videos manifest for an Atlas run and render the
 * "Test runs" panel (lazy <video>, download links, approximate traffic links).
 */

import fs from 'fs';
import path from 'path';
import { hostAndPathFromUrl, endpointKey, parseAtlasDataScript } from './atlas-run-diff.mjs';
import { stableStringify } from './stable-json.mjs';
import { resolveAtlasPlatform } from './atlas-platform.mjs';

/** Playwright / Android attachment names that map to the app (left) pane. */
export const APP_VIDEO_ATTACHMENT_NAMES = ['video', 'device-video'];
/** Dashboard pane attachment (Playwright context recording). */
export const DASHBOARD_VIDEO_ATTACHMENT_NAMES = ['dashboard-video'];

/**
 * @param {object} report - Playwright results.json shape
 * @returns {Array<{ title: string, project: string, status: string, outcome: string, durationMs: number, appVideo?: string, dashboardVideo?: string, file?: string, startOffsetMs: number }>}
 */
export function extractTestRunsFromPlaywrightReport(report) {
  const runs = [];
  let offset = 0;

  function* specsOf(suite, describe = []) {
    for (const spec of suite.specs ?? []) yield { spec, describe };
    for (const child of suite.suites ?? []) yield* specsOf(child, [...describe, child.title]);
  }

  function firstAttachment(last, names) {
    for (const name of names) {
      const path = last?.attachments?.find((a) => a.name === name)?.path;
      if (path) return path;
    }
    return undefined;
  }

  for (const suite of report.suites || []) {
    for (const { spec, describe } of specsOf(suite)) {
      for (const test of spec.tests || []) {
        const last = (test.results || []).at(-1);
        const durationMs = last?.duration ?? 0;
        runs.push({
          title: spec.title,
          describe: describe.join(' › '),
          file: spec.file,
          project: test.projectName,
          outcome: test.status,
          status: last?.status ?? 'skipped',
          durationMs,
          appVideo: firstAttachment(last, APP_VIDEO_ATTACHMENT_NAMES),
          dashboardVideo: firstAttachment(last, DASHBOARD_VIDEO_ATTACHMENT_NAMES),
          startOffsetMs: offset,
          endOffsetMs: offset + durationMs,
        });
        offset += durationMs;
      }
    }
  }
  return runs;
}

/**
 * Approximate which endpoints a test "saw" by overlapping its time window with event timestamps.
 * Labeled approximate — Playwright results lack per-hop testIds.
 *
 * @param {object} options
 * @param {Array<{ startOffsetMs: number, endOffsetMs: number }>} options.tests
 * @param {unknown[]} options.events
 * @param {string} [options.runStartIso]
 */
export function approximateTestTrafficLinks(options) {
  const runStart = options.runStartIso ? Date.parse(options.runStartIso) : NaN;
  const events = Array.isArray(options.events) ? options.events : [];

  /** @type {Array<{ timestampMs: number, endpoint: string }>} */
  const stamped = [];
  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const ev = /** @type {Record<string, unknown>} */ (raw);
    const method = String(ev.method || 'GET').toUpperCase();
    const url = typeof ev.url === 'string' ? ev.url : '';
    const { host, path: p } = hostAndPathFromUrl(url);
    const endpoint = endpointKey(method, host, p);
    let timestampMs = null;
    if (typeof ev.timestamp === 'string') timestampMs = Date.parse(ev.timestamp);
    else if (typeof ev.timestamp === 'number') timestampMs = ev.timestamp;
    if (timestampMs == null || !Number.isFinite(timestampMs)) continue;
    stamped.push({ timestampMs, endpoint });
  }

  return options.tests.map((t) => {
    /** @type {Set<string>} */
    const endpoints = new Set();
    if (Number.isFinite(runStart)) {
      const start = runStart + t.startOffsetMs;
      const end = runStart + t.endOffsetMs;
      for (const e of stamped) {
        if (e.timestampMs >= start && e.timestampMs <= end + 250) {
          endpoints.add(e.endpoint);
        }
      }
    }
    return {
      endpoints: [...endpoints].sort(),
      linkQuality: Number.isFinite(runStart) ? 'approximate' : 'unavailable',
    };
  });
}

/**
 * Invert test→endpoints into endpoint→tests.
 * @param {Array<{ id: string, title: string, endpoints: string[] }>} tests
 */
export function indexEndpointsSeenInTests(tests) {
  /** @type {Map<string, string[]>} */
  const map = new Map();
  for (const t of tests) {
    for (const ep of t.endpoints || []) {
      const list = map.get(ep) || [];
      list.push(t.id);
      map.set(ep, list);
    }
  }
  return Object.fromEntries(
    [...map.entries()]
      .map(([k, v]) => [k, [...new Set(v)].sort()])
      .sort((a, b) => a[0].localeCompare(b[0]))
  );
}

/**
 * @param {object} options
 * @param {object} [options.report]
 * @param {unknown[]} [options.events]
 * @param {string} [options.runStartIso]
 * @param {string | null} [options.runId]
 * @param {string | null} [options.releaseTag]
 * @param {string | null} [options.releaseUrl]
 * @param {string} [options.platform] - 'web' | 'android'
 * @param {Array<{ localPath: string, assetName: string, mp4AssetName?: string | null, check: { ok: boolean, withheld?: boolean, reason?: string | null } }>} [options.videoChecks]
 */
export function buildTestVideosManifest(options = {}) {
  const report = options.report || { suites: [], stats: {} };
  const platform = resolveAtlasPlatform(options.platform);
  const extracted = extractTestRunsFromPlaywrightReport(report);
  const traffic = approximateTestTrafficLinks({
    tests: extracted,
    events: options.events || [],
    runStartIso: options.runStartIso || report.stats?.startTime,
  });

  const checksByPath = new Map(
    (options.videoChecks || []).map((v) => [path.resolve(v.localPath), v])
  );

  const tests = extracted.map((t, i) => {
    const id = `t${i}-${slug(t.project)}-${slug(t.title)}`.slice(0, 80);
    const videos = [];
    for (const [role, local] of [
      ['app', t.appVideo],
      ['dashboard', t.dashboardVideo],
    ]) {
      if (!local) continue;
      const abs = path.resolve(local);
      const check = checksByPath.get(abs);
      if (check && check.check.withheld) {
        videos.push({
          role,
          status: 'withheld',
          reason: check.check.reason || 'withheld',
          assetName: null,
          url: null,
        });
      } else if (check && check.check.ok) {
        const base = options.releaseUrl ? options.releaseUrl.replace(/\/$/, '') : null;
        videos.push({
          role,
          status: 'published',
          reason: null,
          assetName: check.assetName,
          url: base ? `${base}/${check.assetName}` : null,
          mp4Url:
            base && check.mp4AssetName ? `${base}/${check.mp4AssetName}` : null,
        });
      } else if (!check) {
        videos.push({
          role,
          status: 'missing-check',
          reason: 'scrub check not run',
          assetName: null,
          url: null,
        });
      }
    }
    return {
      id,
      title: t.title,
      describe: t.describe,
      project: t.project,
      file: t.file,
      status: t.status,
      outcome: t.outcome,
      durationMs: t.durationMs,
      platform: platform.id,
      platformLabel: platform.label,
      videos,
      traffic: {
        quality: traffic[i].linkQuality,
        endpoints: traffic[i].endpoints.slice(0, 40),
      },
    };
  });

  return {
    version: 1,
    scrubbed: true,
    kind: 'test-videos',
    platform: platform.id,
    platformLabel: platform.label,
    runId: options.runId ?? null,
    releaseTag: options.releaseTag ?? null,
    releaseUrl: options.releaseUrl ?? null,
    generatedAt: new Date().toISOString(),
    tests,
    endpointsSeenInTests: indexEndpointsSeenInTests(
      tests.map((t) => ({ id: t.id, title: t.title, endpoints: t.traffic.endpoints }))
    ),
  };
}

function slug(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

/**
 * @param {object} manifest
 */
export function serializeTestVideosManifest(manifest) {
  return stableStringify(manifest);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * Render Test runs panel HTML for the provenance wrapper / archived pages.
 * @param {{ manifest: object, sample?: boolean, platform?: string, reviewBasePath?: string }} options
 */
export function renderTestRunsPanelHtml(options) {
  const { manifest, sample = false } = options;
  const platform = resolveAtlasPlatform(options.platform || manifest?.platform);
  const reviewBasePath = options.reviewBasePath || platform.reviewBasePath;
  const tests = Array.isArray(manifest?.tests) ? manifest.tests : [];
  const sampleBanner = sample
    ? `<div class="atlas-tests-sample">SAMPLE DATA — fabricated test videos for screenshot / demo only</div>`
    : '';
  const platformPill =
    platform.id === 'android'
      ? `<span class="atlas-tests-platform" title="Native Android E2E">Android</span>`
      : `<span class="atlas-tests-platform web" title="Web Playwright E2E">Web</span>`;

  if (!tests.length) {
    return `
<section class="atlas-tests-panel" id="atlas-test-runs" aria-label="${escapeHtml(platform.testRunsAria)}">
  ${sampleBanner}
  <details>
    <summary>${platformPill} Test runs</summary>
    <p class="atlas-tests-empty">No ${escapeHtml(platform.label)} videos published for this run.</p>
  </details>
</section>`;
  }

  const rows = tests
    .map((t) => {
      const statusClass = t.status === 'passed' ? 'pass' : t.status === 'skipped' ? 'skip' : 'fail';
      const videoBits = (t.videos || [])
        .map((v) => {
          if (v.status === 'withheld') {
            return `<span class="withheld" title="${escapeHtml(v.reason || '')}">${escapeHtml(v.role)}: withheld</span>`;
          }
          if (v.status === 'published' && v.url) {
            const mp4 = v.mp4Url
              ? `<source data-src-mp4="${escapeHtml(v.mp4Url)}" type="video/mp4" />`
              : '';
            const dlMp4 = v.mp4Url
              ? ` · <a href="${escapeHtml(v.mp4Url)}" download>mp4</a>`
              : '';
            const webmLabel = String(v.url).endsWith('.mp4') ? 'mp4' : 'webm';
            return `<div class="vid">
              <video controls preload="none" poster="" data-src="${escapeHtml(v.url)}"${v.mp4Url ? ` data-src-mp4="${escapeHtml(v.mp4Url)}"` : ''}>
                <source data-src="${escapeHtml(v.url)}" type="${webmLabel === 'mp4' ? 'video/mp4' : 'video/webm'}" />
                ${mp4}
              </video>
              <a href="${escapeHtml(v.url)}" download>Download ${escapeHtml(v.role)} (${webmLabel})</a>${dlMp4}
            </div>`;
          }
          return `<span class="muted">${escapeHtml(v.role)}: ${escapeHtml(v.status)}</span>`;
        })
        .join('');
      const traffic =
        t.traffic?.quality === 'approximate' && t.traffic.endpoints?.length
          ? `<div class="traffic"><span class="approx">approximate</span> requests:
              ${t.traffic.endpoints
                .slice(0, 6)
                .map(
                  (ep) =>
                    `<a href="${escapeHtml(reviewBasePath)}?endpoint=${encodeURIComponent(ep)}"><code>${escapeHtml(ep)}</code></a>`
                )
                .join(' ')}
            </div>`
          : t.traffic?.quality === 'approximate'
            ? `<div class="traffic"><span class="approx">approximate</span> — no overlapping endpoints</div>`
            : '';
      const rowPlatform = t.platformLabel || platform.label;
      return `<article class="atlas-test" data-test-id="${escapeHtml(t.id)}" data-platform="${escapeHtml(t.platform || platform.id)}">
        <header>
          <span class="status ${statusClass}">${escapeHtml(t.status)}</span>
          <strong>${escapeHtml(t.title)}</strong>
          <span class="meta">${escapeHtml(rowPlatform)} · ${escapeHtml(t.project)} · ${escapeHtml(formatDuration(t.durationMs))}</span>
        </header>
        ${videoBits}
        ${traffic}
      </article>`;
    })
    .join('\n');

  return `
<section class="atlas-tests-panel" id="atlas-test-runs" aria-label="${escapeHtml(platform.testRunsAria)}">
  ${sampleBanner}
  <details open>
    <summary>${platformPill} Test runs (${tests.length})</summary>
    <div class="atlas-tests-body">
      ${rows}
    </div>
  </details>
</section>
<script>
(function(){
  document.querySelectorAll('.atlas-tests-panel video[data-src]').forEach(function(v){
    var load = function(){
      if (v.dataset.loaded) return;
      v.dataset.loaded = '1';
      var src = v.getAttribute('data-src');
      var mp4 = v.getAttribute('data-src-mp4');
      v.querySelectorAll('source').forEach(function(source){
        if (source.getAttribute('type') === 'video/mp4' && mp4) source.src = mp4;
        else if (source.getAttribute('data-src')) source.src = source.getAttribute('data-src');
      });
      if (mp4 && /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent)) {
        v.src = mp4;
      } else {
        v.src = src;
      }
      v.load();
    };
    v.addEventListener('pointerenter', load, { once: true });
    v.addEventListener('focus', load, { once: true });
  });
})();
</script>`;
}

export const ATLAS_TEST_RUNS_STYLES = `
    .atlas-tests-panel {
      border-bottom: 1px solid hsl(var(--border));
      background: #fff;
      font-size: 0.8125rem;
    }
    .atlas-tests-panel > details > summary {
      cursor: pointer;
      padding: 0.55rem 1.5rem;
      font-weight: 650;
      color: hsl(var(--primary));
      list-style: none;
    }
    .atlas-tests-panel > details > summary::-webkit-details-marker { display: none; }
    .atlas-tests-sample {
      background: #fef3c7;
      border-bottom: 1px solid #f59e0b;
      color: #92400e;
      font-weight: 650;
      padding: 0.4rem 1.5rem;
    }
    .atlas-tests-platform {
      display: inline-block;
      margin-right: 0.45rem;
      padding: 0.1rem 0.45rem;
      border-radius: 999px;
      font-size: 0.7rem;
      font-weight: 700;
      letter-spacing: 0.02em;
      background: hsl(221.2 83.2% 53.3% / 0.12);
      color: hsl(221.2 83.2% 35%);
      vertical-align: middle;
    }
    .atlas-tests-platform.web {
      background: hsl(210 40% 96%);
      color: hsl(215 25% 35%);
    }
    .atlas-tests-body { padding: 0 1.5rem 0.85rem; max-height: 45vh; overflow: auto; }
    .atlas-tests-empty { margin: 0.35rem 1.5rem 0.85rem; color: hsl(var(--muted-foreground)); }
    .atlas-test {
      border: 1px solid hsl(var(--border));
      border-radius: 8px;
      padding: 0.55rem 0.7rem;
      margin: 0.45rem 0;
      background: hsl(210 40% 98%);
    }
    .atlas-test header { display: flex; flex-wrap: wrap; gap: 0.35rem 0.65rem; align-items: baseline; }
    .atlas-test .status {
      font-size: 0.7rem;
      font-weight: 700;
      text-transform: uppercase;
      padding: 0.1rem 0.4rem;
      border-radius: 999px;
    }
    .atlas-test .status.pass { background: #dcfce7; color: #166534; }
    .atlas-test .status.fail { background: #fee2e2; color: #991b1b; }
    .atlas-test .status.skip { background: #f1f5f9; color: #475569; }
    .atlas-test .meta { color: hsl(var(--muted-foreground)); font-size: 0.75rem; }
    .atlas-test .vid { margin-top: 0.45rem; }
    .atlas-test video {
      width: min(100%, 420px);
      max-height: 180px;
      background: #0f172a;
      border-radius: 6px;
      display: block;
    }
    .atlas-test .withheld { color: #92400e; }
    .atlas-test .traffic { margin-top: 0.35rem; color: hsl(var(--muted-foreground)); }
    .atlas-test .approx {
      font-size: 0.65rem;
      font-weight: 700;
      text-transform: uppercase;
      color: #9a3412;
      background: #ffedd5;
      padding: 0.05rem 0.35rem;
      border-radius: 999px;
    }
    .atlas-test a { color: hsl(var(--primary)); }
    @media (max-width: 720px) {
      .atlas-tests-panel > details > summary,
      .atlas-tests-body,
      .atlas-tests-sample { padding-left: 1rem; padding-right: 1rem; }
    }
`;

/**
 * Load events from atlas.html for traffic approximation.
 * @param {string} atlasHtmlPath
 */
export function loadEventsFromAtlasHtml(atlasHtmlPath) {
  if (!fs.existsSync(atlasHtmlPath)) return [];
  const data = parseAtlasDataScript(fs.readFileSync(atlasHtmlPath, 'utf8'));
  return Array.isArray(data?.events) ? data.events : [];
}
