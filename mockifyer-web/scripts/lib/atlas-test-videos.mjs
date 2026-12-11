/**
 * Build a scrubbed test-videos manifest for an Atlas run and inject a compact
 * "Tests (N)" tab into interactive atlas.html (lazy video on expand).
 */

import fs from 'fs';
import path from 'path';
import { hostAndPathFromUrl, endpointKey, parseAtlasDataScript } from './atlas-run-diff.mjs';
import { atlasLinkPaths } from './atlas-paths.mjs';
import { stableStringify } from './stable-json.mjs';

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

  for (const suite of report.suites || []) {
    for (const { spec, describe } of specsOf(suite)) {
      for (const test of spec.tests || []) {
        const last = (test.results || []).at(-1);
        const attachment = (name) => last?.attachments?.find((a) => a.name === name)?.path;
        const durationMs = last?.duration ?? 0;
        runs.push({
          title: spec.title,
          describe: describe.join(' › '),
          file: spec.file,
          project: test.projectName,
          outcome: test.status,
          status: last?.status ?? 'skipped',
          durationMs,
          appVideo: attachment('video'),
          dashboardVideo: attachment('dashboard-video'),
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
 * @param {Array<{ localPath: string, assetName: string, mp4AssetName?: string | null, check: { ok: boolean, withheld?: boolean, reason?: string | null } }>} [options.videoChecks]
 */
export function buildTestVideosManifest(options = {}) {
  const report = options.report || { suites: [], stats: {} };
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

function countByStatus(tests) {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const t of tests) {
    if (t.status === 'passed') passed += 1;
    else if (t.status === 'skipped') skipped += 1;
    else failed += 1;
  }
  return { passed, failed, skipped };
}

function overlapBadgeHtml(t) {
  if (t.traffic?.quality === 'approximate' && t.traffic.endpoints?.length) {
    return `<span class="approx" title="Time-window overlap (approximate)">APPROXIMATE · ${t.traffic.endpoints.length}</span>`;
  }
  if (t.traffic?.quality === 'approximate') {
    return `<span class="approx-empty">— no overlapping endpoints</span>`;
  }
  return `<span class="approx-empty">—</span>`;
}

function videoMountHtml(v) {
  if (v.status === 'withheld') {
    return `<span class="withheld" title="${escapeHtml(v.reason || '')}">${escapeHtml(v.role)}: withheld</span>`;
  }
  if (v.status === 'published' && v.url) {
    const dlMp4 = v.mp4Url
      ? ` · <a href="${escapeHtml(v.mp4Url)}" download>mp4</a>`
      : '';
    return `<div class="vid">
      <div class="atlas-video-host" data-src="${escapeHtml(v.url)}"${v.mp4Url ? ` data-src-mp4="${escapeHtml(v.mp4Url)}"` : ''}></div>
      <a href="${escapeHtml(v.url)}" download>Download ${escapeHtml(v.role)} (webm)</a>${dlMp4}
    </div>`;
  }
  return `<span class="muted">${escapeHtml(v.role)}: ${escapeHtml(v.status)}</span>`;
}

function trafficLinksHtml(t, reviewEndpoint) {
  if (t.traffic?.quality !== 'approximate' || !t.traffic.endpoints?.length) return '';
  return `<div class="traffic"><span class="approx">approximate</span> requests:
    ${t.traffic.endpoints
      .slice(0, 6)
      .map(
        (ep) =>
          `<a href="${escapeHtml(reviewEndpoint(ep))}"><code>${escapeHtml(ep)}</code></a>`
      )
      .join(' ')}
  </div>`;
}

/**
 * Compact Tests tab body (rows; video mounts created on expand).
 * @param {{ manifest: object, sample?: boolean, reviewEndpoint?: (ep: string) => string }} options
 */
export function renderTestsTabBodyHtml(options) {
  const { manifest, sample = false } = options;
  const reviewEndpoint =
    options.reviewEndpoint || atlasLinkPaths('latest').reviewEndpoint;
  const tests = Array.isArray(manifest?.tests) ? manifest.tests : [];
  const sampleBanner = sample
    ? `<div class="atlas-tests-sample">SAMPLE DATA — fabricated test videos for screenshot / demo only</div>`
    : '';

  if (!tests.length) {
    return `${sampleBanner}<p class="atlas-tests-empty">No Playwright videos published for this run.</p>`;
  }

  const counts = countByStatus(tests);
  const summary = `<div class="atlas-tests-summary" role="status">
    <span>${tests.length} tests</span>
    <span class="sep">·</span>
    <span class="pass">${counts.passed} passed</span>
    <span class="sep">·</span>
    <span class="fail">${counts.failed} failed</span>
    ${counts.skipped ? `<span class="sep">·</span><span class="skip">${counts.skipped} skipped</span>` : ''}
  </div>
  <div class="atlas-tests-filter" role="group" aria-label="Filter tests">
    <button type="button" class="active" data-tests-filter="all">All</button>
    <button type="button" data-tests-filter="passed">Passed</button>
    <button type="button" data-tests-filter="failed">Failed</button>
    <button type="button" data-tests-filter="skipped">Skipped</button>
  </div>`;

  const rows = tests
    .map((t) => {
      const statusClass = t.status === 'passed' ? 'pass' : t.status === 'skipped' ? 'skip' : 'fail';
      const hasVideo = (t.videos || []).some((v) => v.status === 'published' && v.url);
      const videoBits = (t.videos || []).map(videoMountHtml).join('');
      const watchHint = hasVideo
        ? `<button type="button" class="watch-btn" data-watch>Watch</button>`
        : '';
      return `<details class="atlas-test-row" data-test-id="${escapeHtml(t.id)}" data-status="${escapeHtml(t.status)}">
        <summary>
          <span class="status ${statusClass}">${escapeHtml(t.status)}</span>
          <span class="title">${escapeHtml(t.title)}</span>
          <span class="meta">${escapeHtml(t.project || '—')}</span>
          <span class="meta dur">${escapeHtml(formatDuration(t.durationMs))}</span>
          ${overlapBadgeHtml(t)}
          ${watchHint}
        </summary>
        <div class="atlas-test-expand">
          ${videoBits || '<p class="muted">No video for this test.</p>'}
          ${trafficLinksHtml(t, reviewEndpoint)}
        </div>
      </details>`;
    })
    .join('\n');

  return `${sampleBanner}${summary}<div class="atlas-tests-list">${rows}</div>`;
}

/**
 * @deprecated Prefer injectTestsTabIntoAtlasHtml — kept for unit tests / samples.
 * @param {{ manifest: object, sample?: boolean, pageKind?: import('./atlas-paths.mjs').AtlasPageKind }} options
 */
export function renderTestRunsPanelHtml(options) {
  const links = atlasLinkPaths(options.pageKind || 'latest');
  const body = renderTestsTabBodyHtml({
    manifest: options.manifest,
    sample: options.sample,
    reviewEndpoint: links.reviewEndpoint,
  });
  const n = Array.isArray(options.manifest?.tests) ? options.manifest.tests.length : 0;
  return `
<section class="atlas-tests-panel" id="atlas-test-runs" aria-label="Playwright test runs">
  <div class="atlas-tests-tab-chrome"><strong>Tests (${n})</strong></div>
  <div class="atlas-tests-tab-body">
    ${body}
  </div>
</section>
${ATLAS_TESTS_CLIENT_SCRIPT}`;
}

/**
 * Inject a fourth Architecture/Timeline/Data/Tests tab into interactive atlas.html.
 * No-op when already injected or when there are no tests (unless sample).
 *
 * @param {string} atlasHtml
 * @param {{
 *   manifest: object,
 *   sample?: boolean,
 *   pageKind?: import('./atlas-paths.mjs').AtlasPageKind,
 * }} options
 */
export function injectTestsTabIntoAtlasHtml(atlasHtml, options) {
  const { manifest, sample = false, pageKind = 'latest' } = options;
  if (!atlasHtml || typeof atlasHtml !== 'string') return atlasHtml;
  if (atlasHtml.includes('id="view-tests"') || atlasHtml.includes('data-view="tests"')) {
    return atlasHtml;
  }
  const tests = Array.isArray(manifest?.tests) ? manifest.tests : [];
  if (!tests.length && !sample) return atlasHtml;

  const links = atlasLinkPaths(pageKind);
  const body = renderTestsTabBodyHtml({
    manifest,
    sample,
    reviewEndpoint: links.reviewEndpoint,
  });
  const n = tests.length;
  const tabBtn = `<button type="button" data-view="tests">Tests (${n})</button>`;

  let html = atlasHtml;
  if (!/data-view="data"[^>]*>\s*Data\s*<\/button>/.test(html)) {
    return atlasHtml;
  }
  html = html.replace(
    /(<button type="button"[^>]*data-view="data"[^>]*>\s*Data\s*<\/button>)/,
    `$1\n    ${tabBtn}`
  );

  const panel = `<!--atlas-tests-panel-start--><div id="view-tests" class="panel" aria-label="Playwright test runs">${body}</div><!--atlas-tests-panel-end-->`;
  if (html.includes('id="view-map"')) {
    html = html.replace(/<div id="view-map"(?=[\s>])/, (match) => `${panel}\n      ${match}`);
  } else if (html.includes('id="hop-detail"')) {
    html = html.replace(/<aside id="hop-detail"(?=[\s>])/, (match) => `${panel}\n      ${match}`);
  } else {
    return atlasHtml;
  }

  if (!html.includes('/* atlas-tests-tab-styles */')) {
    const styles = `/* atlas-tests-tab-styles */\n${ATLAS_TEST_RUNS_STYLES}`;
    if (html.includes('</style>')) {
      html = html.replace('</style>', `${styles}\n  </style>`);
    } else if (html.includes('</head>')) {
      html = html.replace('</head>', `<style>${styles}</style>\n</head>`);
    }
  }

  if (!html.includes('atlas-tests-bootstrap')) {
    const script = ATLAS_TESTS_CLIENT_SCRIPT;
    if (html.includes('</body>')) {
      html = html.replace('</body>', `${script}\n</body>`);
    } else {
      html += script;
    }
  }

  return html;
}

/** Strip legacy top-of-page Test runs panel from a provenance wrapper. */
export function stripLegacyTestRunsPanel(wrapperHtml) {
  if (!wrapperHtml || !wrapperHtml.includes('atlas-tests-panel')) return wrapperHtml;
  let html = wrapperHtml.replace(
    /<section class="atlas-tests-panel"[\s\S]*?<\/section>\s*(?:<script>[\s\S]*?<\/script>\s*)?/g,
    ''
  );
  html = html.replace(/\n\s*\.atlas-tests-panel[\s\S]*?@media \(max-width: 720px\) \{\s*\.atlas-tests-panel[\s\S]*?\}\s*/g, '\n');
  return html;
}

/** Remove a previously injected Tests tab so it can be re-injected with new link depth. */
export function stripTestsTabFromAtlasHtml(atlasHtml) {
  if (!atlasHtml || typeof atlasHtml !== 'string') return atlasHtml;
  let html = atlasHtml;
  html = html.replace(/\n?\s*<button type="button" data-view="tests">[\s\S]*?<\/button>/g, '');
  html = html.replace(
    /\n?\s*<!--atlas-tests-panel-start-->[\s\S]*?<!--atlas-tests-panel-end-->/g,
    ''
  );
  // Legacy inject without markers: drop from view-tests open through the next top-level sibling.
  html = html.replace(
    /\n?\s*<div id="view-tests" class="panel"[^>]*>[\s\S]*?(?=\n\s*<div id="view-map"|\n\s*<aside id="hop-detail")/g,
    '\n      '
  );
  html = html.replace(/\n?\s*<script data-atlas-tests-bootstrap>[\s\S]*?<\/script>/g, '');
  return html;
}

export const ATLAS_TESTS_CLIENT_SCRIPT = `
<script data-atlas-tests-bootstrap>
(function(){
  function mountVideo(host){
    if (!host || host.dataset.loaded) return;
    host.dataset.loaded = '1';
    var src = host.getAttribute('data-src');
    var mp4 = host.getAttribute('data-src-mp4');
    if (!src) return;
    var video = document.createElement('video');
    video.controls = true;
    video.preload = 'none';
    video.setAttribute('playsinline', '');
    if (mp4 && /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent)) {
      video.src = mp4;
    } else {
      var webm = document.createElement('source');
      webm.src = src;
      webm.type = 'video/webm';
      video.appendChild(webm);
      if (mp4) {
        var mp4Source = document.createElement('source');
        mp4Source.src = mp4;
        mp4Source.type = 'video/mp4';
        video.appendChild(mp4Source);
      }
      video.src = src;
    }
    host.appendChild(video);
    try { video.load(); } catch (e) { /* ignore */ }
  }

  function bindRow(row){
    row.addEventListener('toggle', function(){
      if (!row.open) return;
      row.querySelectorAll('.atlas-video-host').forEach(mountVideo);
    });
    var watch = row.querySelector('[data-watch]');
    if (watch) {
      watch.addEventListener('click', function(ev){
        ev.preventDefault();
        ev.stopPropagation();
        row.open = true;
        row.querySelectorAll('.atlas-video-host').forEach(mountVideo);
      });
    }
  }

  function applyFilter(root, status){
    root.querySelectorAll('.atlas-test-row').forEach(function(row){
      var match = status === 'all' || row.getAttribute('data-status') === status;
      row.hidden = !match;
    });
    root.querySelectorAll('[data-tests-filter]').forEach(function(btn){
      btn.classList.toggle('active', btn.getAttribute('data-tests-filter') === status);
    });
  }

  function boot(){
    var root = document.getElementById('view-tests');
    if (!root) return;
    root.querySelectorAll('.atlas-test-row').forEach(bindRow);
    root.querySelectorAll('[data-tests-filter]').forEach(function(btn){
      btn.addEventListener('click', function(ev){
        ev.preventDefault();
        ev.stopPropagation();
        applyFilter(root, btn.getAttribute('data-tests-filter') || 'all');
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
</script>`;

export const ATLAS_TEST_RUNS_STYLES = `
    #view-tests {
      padding: 0.5rem 0 1rem;
      font-size: 0.8125rem;
    }
    .atlas-tests-sample {
      background: #fef3c7;
      border: 1px solid #f59e0b;
      color: #92400e;
      font-weight: 650;
      padding: 0.35rem 0.65rem;
      border-radius: 6px;
      margin-bottom: 0.65rem;
    }
    .atlas-tests-summary {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 0.45rem;
      align-items: baseline;
      color: hsl(var(--muted-foreground));
      margin-bottom: 0.45rem;
    }
    .atlas-tests-summary .pass { color: #166534; font-weight: 650; }
    .atlas-tests-summary .fail { color: #991b1b; font-weight: 650; }
    .atlas-tests-summary .skip { color: #475569; font-weight: 650; }
    .atlas-tests-summary .sep { opacity: 0.5; }
    .atlas-tests-filter {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
      margin-bottom: 0.55rem;
    }
    .atlas-tests-filter button {
      border: 1px solid hsl(var(--border));
      background: #fff;
      border-radius: 999px;
      padding: 0.15rem 0.55rem;
      font-size: 0.72rem;
      font-weight: 650;
      cursor: pointer;
      color: hsl(var(--muted-foreground));
    }
    .atlas-tests-filter button.active {
      background: hsl(221.2 83.2% 53.3% / 0.12);
      color: hsl(221.2 83.2% 35%);
      border-color: hsl(221.2 83.2% 53.3% / 0.35);
    }
    .atlas-tests-empty { color: hsl(var(--muted-foreground)); margin: 0.5rem 0; }
    .atlas-tests-list { display: flex; flex-direction: column; gap: 0.25rem; }
    .atlas-test-row {
      border: 1px solid hsl(var(--border));
      border-radius: 6px;
      background: #fff;
    }
    .atlas-test-row > summary {
      list-style: none;
      cursor: pointer;
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto auto auto auto;
      gap: 0.35rem 0.55rem;
      align-items: center;
      padding: 0.35rem 0.55rem;
    }
    .atlas-test-row > summary::-webkit-details-marker { display: none; }
    .atlas-test-row .title {
      font-weight: 600;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .atlas-test-row .meta { color: hsl(var(--muted-foreground)); font-size: 0.75rem; white-space: nowrap; }
    .atlas-test-row .status {
      font-size: 0.65rem;
      font-weight: 700;
      text-transform: uppercase;
      padding: 0.08rem 0.35rem;
      border-radius: 999px;
      white-space: nowrap;
    }
    .atlas-test-row .status.pass { background: #dcfce7; color: #166534; }
    .atlas-test-row .status.fail { background: #fee2e2; color: #991b1b; }
    .atlas-test-row .status.skip { background: #f1f5f9; color: #475569; }
    .atlas-test-row .approx {
      font-size: 0.62rem;
      font-weight: 700;
      text-transform: uppercase;
      color: #9a3412;
      background: #ffedd5;
      padding: 0.05rem 0.35rem;
      border-radius: 999px;
      white-space: nowrap;
    }
    .atlas-test-row .approx-empty {
      font-size: 0.7rem;
      color: hsl(var(--muted-foreground));
      white-space: nowrap;
    }
    .atlas-test-row .watch-btn {
      border: 1px solid hsl(221.2 83.2% 53.3% / 0.35);
      background: hsl(221.2 83.2% 53.3% / 0.08);
      color: hsl(221.2 83.2% 35%);
      border-radius: 999px;
      padding: 0.1rem 0.5rem;
      font-size: 0.7rem;
      font-weight: 650;
      cursor: pointer;
    }
    .atlas-test-expand {
      border-top: 1px solid hsl(var(--border));
      padding: 0.55rem 0.65rem 0.7rem;
      background: hsl(210 40% 98%);
    }
    .atlas-test-expand .vid { margin: 0.35rem 0; }
    .atlas-test-expand .atlas-video-host:empty { display: none; }
    .atlas-test-expand video {
      width: min(100%, 480px);
      max-height: 220px;
      background: #0f172a;
      border-radius: 6px;
      display: block;
      margin-bottom: 0.25rem;
    }
    .atlas-test-expand .withheld { color: #92400e; }
    .atlas-test-expand .traffic { margin-top: 0.35rem; color: hsl(var(--muted-foreground)); }
    .atlas-test-expand .muted { color: hsl(var(--muted-foreground)); }
    .atlas-test-expand a { color: hsl(var(--primary)); }
    .atlas-tests-tab-chrome { padding: 0.35rem 0; font-size: 0.9rem; }
    .atlas-tests-panel { padding: 0.5rem 1rem 1rem; }
    @media (max-width: 720px) {
      .atlas-test-row > summary {
        grid-template-columns: auto minmax(0, 1fr);
      }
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
