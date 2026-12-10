/**
 * Machine-readable Atlas run snapshots + diffs for the public WanderWeird package.
 *
 * Built from scrubbed atlas.html `#atlas-data` (events + arch.overview). There is no
 * atlas-vs-atlas helper in mockifyer-core (drift/ compares mocks to live APIs), so
 * this module owns the run-to-run comparison used by prepare-public-wanderweird-atlas.
 *
 * Latest snapshot/diff/changelog stay on GitHub Pages beside the Atlas (not on main).
 * Full run history + deterministic snapshots live on the orphan `atlas-history` branch.
 */

import { sortKeysDeep, stableStringify } from './stable-json.mjs';

/** Max changelog entries retained on Pages. */
export const CHANGELOG_HISTORY_LIMIT = 14;

/** Absolute p50 delta (ms) required before a latency change is "notable". */
export const LATENCY_ABS_THRESHOLD_MS = 50;

/** Relative p50 delta required together with the absolute threshold. */
export const LATENCY_REL_THRESHOLD = 0.25;

const SECRET_PARAM_EXACT = new Set([
  'key',
  'auth',
  'authorization',
  'signature',
  'sig',
  'marker',
  'access_key',
]);

/**
 * Same credential-name rules as e2e/lib/scrub-public-atlas.ts (publish boundary).
 * @param {string} name
 */
export function isSecretParamName(name) {
  const normalized = String(name).toLowerCase().replace(/-/g, '_');
  if (SECRET_PARAM_EXACT.has(normalized)) return true;
  return (
    normalized.includes('token') ||
    normalized.includes('secret') ||
    normalized.includes('password') ||
    normalized.includes('apikey') ||
    normalized.includes('api_key') ||
    normalized.includes('credential') ||
    normalized.includes('signature')
  );
}

/**
 * Redact secret query params / URL userinfo (mirrors scrubUrlSecrets).
 * @param {string} text
 */
export function scrubUrlSecrets(text) {
  if (!text || typeof text !== 'string') return text;
  let scrubbed = text.replace(
    /([a-z][a-z0-9+.-]*:\/\/)([^/\s@:]+:[^/\s@]+)@/gi,
    '$1<redacted>@'
  );
  scrubbed = scrubbed.replace(
    /([?&#])([^=&#\s]+)=([^&#\s]*)/g,
    (full, separator, name) => {
      let decoded = name;
      try {
        decoded = decodeURIComponent(name);
      } catch {
        /* keep raw */
      }
      if (!isSecretParamName(decoded)) return full;
      return `${separator}${name}=<redacted>`;
    }
  );
  return scrubbed;
}

/**
 * Lightweight path templating aligned with atlas-url-normalizer (ids/uuids/slugs).
 * @param {string} pathname
 */
export function normalizePathTemplate(pathname) {
  let path = pathname || '/';
  try {
    path = decodeURIComponent(path.replace(/%2F/gi, '\0')).replace(/\0/g, '%2F');
  } catch {
    /* keep */
  }
  path = path
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{uuid}')
    .replace(/\b[0-9a-f]{32,64}\b/gi, '{hash}')
    .replace(/\/(?=[^/]*\d)(?=[^/]*[a-z])[a-z0-9]+-[a-z0-9-]+(?=\/|$)/gi, '/{slug}')
    .replace(/\/\d+(?=\/|$)/g, '/{id}');
  return path || '/';
}

/**
 * @param {string} url
 * @returns {{ host: string, path: string }}
 */
export function hostAndPathFromUrl(url) {
  const scrubbed = scrubUrlSecrets(url || '');
  try {
    const u = new URL(scrubbed);
    return { host: u.host, path: normalizePathTemplate(u.pathname) };
  } catch {
    const m = scrubbed.match(/^(?:[a-z][a-z0-9+.-]*:\/\/)?([^/?#]+)([^?#]*)/i);
    if (m) {
      return { host: m[1], path: normalizePathTemplate(m[2] || '/') };
    }
    return { host: 'unknown', path: normalizePathTemplate(scrubbed || '/') };
  }
}

/**
 * @param {string} method
 * @param {string} host
 * @param {string} pathTemplate
 */
export function endpointKey(method, host, pathTemplate) {
  return `${String(method || 'GET').toUpperCase()} ${host}${pathTemplate}`;
}

/**
 * @param {number[]} values
 */
export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

/**
 * Parse `#atlas-data` JSON from interactive Atlas HTML.
 * @param {string} html
 */
export function parseAtlasDataScript(html) {
  const m = html.match(
    /<script\s+type=["']application\/json["']\s+id=["']atlas-data["']\s*>([\s\S]*?)<\/script>/i
  );
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/**
 * Build a compact, scrubbed snapshot from interactive Atlas HTML (or atlas-events.json fallback).
 *
 * @param {object} options
 * @param {string} [options.html] - atlas.html / source index.html
 * @param {unknown[]} [options.events] - optional pre-parsed events
 * @param {Record<string, unknown>} [options.overview]
 * @param {string} [options.scenario]
 * @param {string | null} [options.runId]
 * @param {string | null} [options.runUrl]
 * @param {string} [options.generatedAt]
 */
export function buildAtlasRunSnapshot(options = {}) {
  const generatedAt = options.generatedAt || new Date().toISOString();
  let events = Array.isArray(options.events) ? options.events : null;
  let overview = options.overview || null;
  let scenario = options.scenario || null;

  if (options.html) {
    const data = parseAtlasDataScript(options.html);
    if (data) {
      if (!events && Array.isArray(data.events)) events = data.events;
      if (!overview && data.arch?.overview && typeof data.arch.overview === 'object') {
        overview = data.arch.overview;
      }
      if (!scenario && data.doc?.scenario) scenario = String(data.doc.scenario);
    }
  }

  if (!events) {
    throw new Error('Cannot build Atlas snapshot: no events in atlas-data or options.events');
  }

  /** @type {Map<string, { method: string, host: string, path: string, callCount: number, statusMix: Record<string, number>, durations: number[] }>} */
  const endpointMap = new Map();
  /** @type {Map<string, string>} */
  const requestIdToKey = new Map();
  /** @type {Map<string, number>} */
  const edgeCounts = new Map();

  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const ev = /** @type {Record<string, unknown>} */ (raw);
    const method = String(ev.method || 'GET').toUpperCase();
    const url = typeof ev.url === 'string' ? ev.url : '';
    const { host, path } = hostAndPathFromUrl(url);
    const key = endpointKey(method, host, path);
    let row = endpointMap.get(key);
    if (!row) {
      row = { method, host, path, callCount: 0, statusMix: {}, durations: [] };
      endpointMap.set(key, row);
    }
    row.callCount += 1;
    if (typeof ev.status === 'number') {
      const code = String(ev.status);
      row.statusMix[code] = (row.statusMix[code] || 0) + 1;
    }
    if (typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs) && ev.durationMs >= 0) {
      row.durations.push(ev.durationMs);
    }
    if (typeof ev.requestId === 'string' && ev.requestId) {
      requestIdToKey.set(ev.requestId, key);
    }
  }

  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const ev = /** @type {Record<string, unknown>} */ (raw);
    const parentId = typeof ev.parentRequestId === 'string' ? ev.parentRequestId : null;
    const childId = typeof ev.requestId === 'string' ? ev.requestId : null;
    if (!parentId || !childId) continue;
    const from = requestIdToKey.get(parentId);
    const to = requestIdToKey.get(childId);
    if (!from || !to || from === to) continue;
    const edgeKey = `${from} => ${to}`;
    edgeCounts.set(edgeKey, (edgeCounts.get(edgeKey) || 0) + 1);
  }

  const endpoints = [...endpointMap.entries()]
    .map(([key, row]) => {
      const p50Ms = percentile(row.durations, 50);
      return {
        key,
        method: row.method,
        host: row.host,
        path: row.path,
        callCount: row.callCount,
        statusMix: Object.fromEntries(
          Object.entries(row.statusMix).sort((a, b) => Number(a[0]) - Number(b[0]))
        ),
        p50Ms,
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));

  const hosts = [...new Set(endpoints.map((e) => e.host))].sort();
  const edges = [...edgeCounts.entries()]
    .map(([key, count]) => {
      const [from, to] = key.split(' => ');
      return { from, to, count };
    })
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

  const scenarios = scenario ? [scenario] : [];

  return {
    version: 1,
    scrubbed: true,
    generatedAt,
    runId: options.runId ?? null,
    runUrl: options.runUrl ?? null,
    scenario: scenario,
    scenarios,
    overview: overview || {
      totalRequests: events.length,
      observedEndpoints: endpoints.length,
      totalEndpoints: endpoints.length,
    },
    hosts,
    endpoints,
    edges,
    counts: {
      totalRequests:
        typeof overview?.totalRequests === 'number' ? overview.totalRequests : events.length,
      observedEndpoints:
        typeof overview?.observedEndpoints === 'number'
          ? overview.observedEndpoints
          : endpoints.length,
      totalEndpoints:
        typeof overview?.totalEndpoints === 'number' ? overview.totalEndpoints : endpoints.length,
      hosts: hosts.length,
      edges: edges.length,
      avgResponseTime:
        typeof overview?.avgResponseTime === 'number' ? overview.avgResponseTime : null,
      errorRate: typeof overview?.errorRate === 'number' ? overview.errorRate : null,
    },
  };
}

/**
 * @param {number | null | undefined} before
 * @param {number | null | undefined} after
 */
export function isNotableLatencyChange(before, after) {
  if (before == null || after == null) return false;
  if (!Number.isFinite(before) || !Number.isFinite(after)) return false;
  const abs = Math.abs(after - before);
  if (abs < LATENCY_ABS_THRESHOLD_MS) return false;
  const base = Math.max(Math.abs(before), 1);
  return abs / base >= LATENCY_REL_THRESHOLD;
}

function statusMixEqual(a, b) {
  const left = a || {};
  const right = b || {};
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const k of keys) {
    if ((left[k] || 0) !== (right[k] || 0)) return false;
  }
  return true;
}

/**
 * Diff two snapshots. Returns a scrubbed, JSON-serializable result.
 * @param {object | null | undefined} previous
 * @param {object} current
 */
export function diffAtlasRunSnapshots(previous, current) {
  if (!previous) {
    return {
      version: 1,
      scrubbed: true,
      kind: 'no_previous',
      message: 'no previous run to compare',
      from: null,
      to: snapshotMeta(current),
      hasChanges: false,
      addedEndpoints: [],
      removedEndpoints: [],
      changedEndpoints: [],
      addedHosts: [],
      removedHosts: [],
      addedEdges: [],
      removedEdges: [],
      countDeltas: {},
    };
  }

  const prevEndpoints = new Map((previous.endpoints || []).map((e) => [e.key, e]));
  const currEndpoints = new Map((current.endpoints || []).map((e) => [e.key, e]));

  const addedEndpoints = [];
  const removedEndpoints = [];
  const changedEndpoints = [];

  for (const [key, ep] of currEndpoints) {
    if (!prevEndpoints.has(key)) {
      addedEndpoints.push(slimEndpoint(ep));
    }
  }
  for (const [key, ep] of prevEndpoints) {
    if (!currEndpoints.has(key)) {
      removedEndpoints.push(slimEndpoint(ep));
    }
  }
  for (const [key, after] of currEndpoints) {
    const before = prevEndpoints.get(key);
    if (!before) continue;
    /** @type {string[]} */
    const changes = [];
    if (!statusMixEqual(before.statusMix, after.statusMix)) changes.push('statusMix');
    if (isNotableLatencyChange(before.p50Ms, after.p50Ms)) changes.push('p50Ms');
    if (before.callCount !== after.callCount) changes.push('callCount');
    if (changes.length) {
      changedEndpoints.push({
        key,
        changes,
        before: slimEndpoint(before),
        after: slimEndpoint(after),
      });
    }
  }

  const prevHosts = new Set(previous.hosts || []);
  const currHosts = new Set(current.hosts || []);
  const addedHosts = [...currHosts].filter((h) => !prevHosts.has(h)).sort();
  const removedHosts = [...prevHosts].filter((h) => !currHosts.has(h)).sort();

  const prevEdges = new Map(
    (previous.edges || []).map((e) => [`${e.from} => ${e.to}`, e])
  );
  const currEdges = new Map((current.edges || []).map((e) => [`${e.from} => ${e.to}`, e]));
  const addedEdges = [...currEdges.keys()]
    .filter((k) => !prevEdges.has(k))
    .map((k) => currEdges.get(k))
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const removedEdges = [...prevEdges.keys()]
    .filter((k) => !currEdges.has(k))
    .map((k) => prevEdges.get(k))
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

  const countDeltas = {};
  const countKeys = new Set([
    ...Object.keys(previous.counts || {}),
    ...Object.keys(current.counts || {}),
  ]);
  for (const key of [...countKeys].sort()) {
    const before = previous.counts?.[key];
    const after = current.counts?.[key];
    if (typeof before !== 'number' || typeof after !== 'number') continue;
    if (before === after) continue;
    countDeltas[key] = { before, after, delta: after - before };
  }

  const hasChanges =
    addedEndpoints.length > 0 ||
    removedEndpoints.length > 0 ||
    changedEndpoints.length > 0 ||
    addedHosts.length > 0 ||
    removedHosts.length > 0 ||
    addedEdges.length > 0 ||
    removedEdges.length > 0 ||
    Object.keys(countDeltas).length > 0;

  return {
    version: 1,
    scrubbed: true,
    kind: hasChanges ? 'changed' : 'unchanged',
    message: hasChanges ? null : 'no changes',
    from: snapshotMeta(previous),
    to: snapshotMeta(current),
    hasChanges,
    addedEndpoints,
    removedEndpoints,
    changedEndpoints,
    addedHosts,
    removedHosts,
    addedEdges,
    removedEdges,
    countDeltas,
  };
}

function slimEndpoint(ep) {
  return {
    key: ep.key,
    method: ep.method,
    host: ep.host,
    path: ep.path,
    callCount: ep.callCount,
    statusMix: ep.statusMix || {},
    p50Ms: ep.p50Ms ?? null,
  };
}

function snapshotMeta(snap) {
  if (!snap) return null;
  return {
    generatedAt: snap.generatedAt ?? null,
    runId: snap.runId ?? null,
    runUrl: snap.runUrl ?? null,
    counts: snap.counts ?? null,
  };
}

/**
 * Strip volatile run metadata for deterministic git diffs / content hashing.
 * @param {object} snapshot
 */
export function toDeterministicSnapshotContent(snapshot) {
  const clone = JSON.parse(JSON.stringify(snapshot));
  delete clone.generatedAt;
  delete clone.runId;
  delete clone.runUrl;
  return sortKeysDeep(clone);
}

/**
 * @param {object} snapshot
 */
export function serializeDeterministicSnapshot(snapshot) {
  return stableStringify(toDeterministicSnapshotContent(snapshot));
}

/**
 * One-line summary for changelog list.
 * @param {ReturnType<typeof diffAtlasRunSnapshots>} diff
 */
export function summarizeAtlasDiff(diff) {
  if (!diff || diff.kind === 'no_previous') return 'no previous run to compare';
  if (!diff.hasChanges) return 'no changes';
  const parts = [];
  if (diff.addedEndpoints.length) parts.push(`${diff.addedEndpoints.length} endpoint(s) added`);
  if (diff.removedEndpoints.length) parts.push(`${diff.removedEndpoints.length} endpoint(s) removed`);
  if (diff.changedEndpoints.length) parts.push(`${diff.changedEndpoints.length} endpoint(s) changed`);
  if (diff.addedHosts.length) parts.push(`${diff.addedHosts.length} host(s) added`);
  if (diff.removedHosts.length) parts.push(`${diff.removedHosts.length} host(s) removed`);
  if (diff.addedEdges.length) parts.push(`${diff.addedEdges.length} hop edge(s) added`);
  if (diff.removedEdges.length) parts.push(`${diff.removedEdges.length} hop edge(s) removed`);
  const countKeys = Object.keys(diff.countDeltas || {});
  if (countKeys.length) parts.push(`${countKeys.length} count delta(s)`);
  return parts.join(', ') || 'no changes';
}

/**
 * Prepend a changelog entry; keep the newest `limit` entries.
 * @param {unknown[]} previousHistory
 * @param {object} entry
 * @param {number} [limit]
 */
export function mergeAtlasChangelog(previousHistory, entry, limit = CHANGELOG_HISTORY_LIMIT) {
  const history = Array.isArray(previousHistory) ? previousHistory.filter(Boolean) : [];
  return [entry, ...history].slice(0, limit);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDate(iso) {
  if (!iso || typeof iso !== 'string') return 'previous run';
  return iso.slice(0, 10);
}

function formatStatusMix(mix) {
  const entries = Object.entries(mix || {});
  if (!entries.length) return '—';
  return entries.map(([code, n]) => `${code}×${n}`).join(', ');
}

/**
 * Render the "Changes since …" panel + short changelog for the provenance wrapper.
 * @param {object} options
 * @param {ReturnType<typeof diffAtlasRunSnapshots>} options.diff
 * @param {unknown[]} [options.changelog]
 */
export function renderAtlasChangesPanelHtml(options) {
  const { diff, changelog = [] } = options;
  const fromDate = formatDate(diff?.from?.generatedAt);
  const fromLink = diff?.from?.runUrl
    ? ` <a href="${escapeHtml(diff.from.runUrl)}" rel="noopener noreferrer">previous run</a>`
    : '';

  let body;
  if (!diff || diff.kind === 'no_previous') {
    body = `<p class="atlas-diff-empty">no previous run to compare</p>`;
  } else if (!diff.hasChanges) {
    body = `<p class="atlas-diff-empty">no changes</p>`;
  } else {
    const sections = [];

    if (diff.addedEndpoints.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Added endpoints</h3>
          <ul class="atlas-diff-list added">
            ${diff.addedEndpoints
              .map(
                (e) =>
                  `<li><code>${escapeHtml(e.key)}</code> <span class="meta">${e.callCount} calls · ${escapeHtml(formatStatusMix(e.statusMix))}</span></li>`
              )
              .join('')}
          </ul>
        </div>`);
    }
    if (diff.removedEndpoints.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Removed endpoints</h3>
          <ul class="atlas-diff-list removed">
            ${diff.removedEndpoints
              .map((e) => `<li><code>${escapeHtml(e.key)}</code></li>`)
              .join('')}
          </ul>
        </div>`);
    }
    if (diff.changedEndpoints.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Changed endpoints</h3>
          <ul class="atlas-diff-list changed">
            ${diff.changedEndpoints
              .map((c) => {
                const bits = [];
                if (c.changes.includes('statusMix')) {
                  bits.push(
                    `status ${escapeHtml(formatStatusMix(c.before.statusMix))} → ${escapeHtml(formatStatusMix(c.after.statusMix))}`
                  );
                }
                if (c.changes.includes('p50Ms')) {
                  bits.push(`p50 ${c.before.p50Ms ?? '—'}ms → ${c.after.p50Ms ?? '—'}ms`);
                }
                if (c.changes.includes('callCount')) {
                  bits.push(`calls ${c.before.callCount} → ${c.after.callCount}`);
                }
                return `<li><code>${escapeHtml(c.key)}</code> <span class="meta">${bits.join(' · ')}</span></li>`;
              })
              .join('')}
          </ul>
        </div>`);
    }
    if (diff.addedHosts.length || diff.removedHosts.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Hosts</h3>
          <ul class="atlas-diff-list">
            ${diff.addedHosts.map((h) => `<li class="added">+ <code>${escapeHtml(h)}</code></li>`).join('')}
            ${diff.removedHosts.map((h) => `<li class="removed">− <code>${escapeHtml(h)}</code></li>`).join('')}
          </ul>
        </div>`);
    }
    if (diff.addedEdges.length || diff.removedEdges.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Hop edges</h3>
          <ul class="atlas-diff-list">
            ${diff.addedEdges
              .map(
                (e) =>
                  `<li class="added">+ <code>${escapeHtml(e.from)}</code> → <code>${escapeHtml(e.to)}</code></li>`
              )
              .join('')}
            ${diff.removedEdges
              .map(
                (e) =>
                  `<li class="removed">− <code>${escapeHtml(e.from)}</code> → <code>${escapeHtml(e.to)}</code></li>`
              )
              .join('')}
          </ul>
        </div>`);
    }
    const deltaEntries = Object.entries(diff.countDeltas || {});
    if (deltaEntries.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Counts</h3>
          <ul class="atlas-diff-list changed">
            ${deltaEntries
              .map(
                ([k, v]) =>
                  `<li><code>${escapeHtml(k)}</code> ${v.before} → ${v.after} <span class="meta">(${v.delta >= 0 ? '+' : ''}${v.delta})</span></li>`
              )
              .join('')}
          </ul>
        </div>`);
    }

    body = sections.join('\n');
  }

  const historyItems = (Array.isArray(changelog) ? changelog : [])
    .slice(0, CHANGELOG_HISTORY_LIMIT)
    .map((entry) => {
      const date = formatDate(entry?.generatedAt || entry?.to?.generatedAt);
      const summary = escapeHtml(entry?.summary || summarizeAtlasDiff(entry?.diff || entry));
      const link = entry?.runUrl
        ? ` <a href="${escapeHtml(entry.runUrl)}" rel="noopener noreferrer">run</a>`
        : '';
      return `<li><time>${escapeHtml(date)}</time> — ${summary}${link}</li>`;
    })
    .join('');

  const historyItemsList = historyItems
    ? `<details class="atlas-diff-history"><summary>Recent changes (last ${CHANGELOG_HISTORY_LIMIT})</summary><ol>${historyItems}</ol></details>`
    : '';

  const nav = `
    <p class="atlas-diff-nav">
      <a href="/atlas/wanderweird/history.html">Browse run history</a>
      <span class="sep">·</span>
      <a href="/atlas/wanderweird/review.html">Request / response review</a>
      <span class="sep">·</span>
      <a href="/atlas/wanderweird/playground.html">Request playground</a>
    </p>`;

  return `
<section class="atlas-diff-panel" id="atlas-run-diff" aria-label="Changes since previous Atlas run">
  <details open>
    <summary>Changes since ${escapeHtml(fromDate)}${fromLink}</summary>
    <div class="atlas-diff-body">
      ${body}
      ${nav}
      ${historyItemsList}
    </div>
  </details>
</section>`;
}

/** CSS for the changes panel (injected into the provenance wrapper). */
export const ATLAS_DIFF_PANEL_STYLES = `
    .atlas-diff-panel {
      border-bottom: 1px solid hsl(var(--border));
      background: #fff;
      font-size: 0.8125rem;
      color: hsl(var(--foreground));
    }
    .atlas-diff-panel > details > summary {
      cursor: pointer;
      padding: 0.55rem 1.5rem;
      font-weight: 650;
      color: hsl(var(--primary));
      list-style: none;
    }
    .atlas-diff-panel > details > summary::-webkit-details-marker { display: none; }
    .atlas-diff-body {
      padding: 0 1.5rem 0.85rem;
      max-height: 40vh;
      overflow: auto;
    }
    .atlas-diff-empty { margin: 0.35rem 0 0; color: hsl(var(--muted-foreground)); }
    .atlas-diff-group { margin-top: 0.65rem; }
    .atlas-diff-group h3 {
      margin: 0 0 0.25rem;
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: hsl(var(--muted-foreground));
    }
    .atlas-diff-list { margin: 0; padding-left: 1.1rem; }
    .atlas-diff-list li { margin: 0.15rem 0; line-height: 1.35; }
    .atlas-diff-list.added li,
    .atlas-diff-list li.added { color: #166534; }
    .atlas-diff-list.removed li,
    .atlas-diff-list li.removed { color: #991b1b; }
    .atlas-diff-list.changed li { color: #92400e; }
    .atlas-diff-list .meta { color: hsl(var(--muted-foreground)); font-size: 0.75rem; }
    .atlas-diff-list code {
      font-size: 0.75rem;
      background: hsl(210 40% 98%);
      padding: 0.05rem 0.3rem;
      border-radius: 4px;
    }
    .atlas-diff-history { margin-top: 0.75rem; }
    .atlas-diff-history summary {
      cursor: pointer;
      font-weight: 600;
      color: hsl(var(--muted-foreground));
    }
    .atlas-diff-history ol { margin: 0.35rem 0 0; padding-left: 1.2rem; }
    .atlas-diff-history li { margin: 0.2rem 0; color: hsl(var(--muted-foreground)); }
    .atlas-diff-panel a { color: hsl(var(--primary)); }
    .atlas-diff-nav { margin: 0.65rem 0 0; font-size: 0.75rem; }
    .atlas-diff-nav .sep { margin: 0 0.35rem; opacity: 0.55; }
    @media (max-width: 720px) {
      .atlas-diff-panel > details > summary,
      .atlas-diff-body { padding-left: 1rem; padding-right: 1rem; }
    }
`;
