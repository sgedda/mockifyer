/**
 * Lightweight request/response review UI for Atlas exchange snapshots.
 * Lazy-loads requests.json per run; URL holds a/b/endpoint/tab selection.
 * Uses generic structured diff (normalize + path walk + volatile heuristics).
 */
import {
  normalizeBody,
  renderDiffHtml,
  stableStringify,
  structuredDiff,
  toShapeOnly,
} from './atlas-structured-diff.mjs';

const params = new URLSearchParams(location.search);
const sampleMode = params.get('sample') === '1';

const statusEl = document.getElementById('status');
const sidebar = document.getElementById('sidebar');
const diffView = document.getElementById('diff-view');
const runA = document.getElementById('run-a');
const runB = document.getElementById('run-b');
const shapeOnly = document.getElementById('shape-only');
const showIgnored = document.getElementById('show-ignored');
const unified = document.getElementById('unified');

if (sampleMode) document.getElementById('sample-banner').classList.add('show');

/** @type {{ runs: any[] }} */
let index = { runs: [] };
/** @type {Record<string, any>} */
const exchangeCache = {};
/** @type {Record<string, any>} */
const testVideosCache = {};
let activeTab = params.get('tab') === 'response' ? 'response' : 'request';
/** @type {string} */
let selectedKey = params.get('endpoint') || '';
/** @type {any[]} */
let changeOrder = [];
/** @type {Record<string, string[]>} */
let seenInTests = {};

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sampleIndex() {
  return {
    runs: [
      { id: '2026-12-10-9002', date: '2026-12-10' },
      { id: '2026-12-09-9001', date: '2026-12-09' },
    ],
  };
}

function sampleExchange(id) {
  if (id === '2026-12-09-9001') {
    return {
      scrubbed: true,
      endpoints: [
        {
          key: 'GET api.example.com/v1/trips',
          method: 'GET',
          host: 'api.example.com',
          path: '/v1/trips',
          variants: [
            {
              request: {
                query: { limit: '10' },
                headers: { accept: 'application/json' },
                body: 'body not captured',
              },
              response: {
                status: 200,
                headers: { 'content-type': 'application/json' },
                body: {
                  trips: [{ id: '<uuid>', title: 'Lisbon', updatedAt: '<timestamp>' }],
                },
              },
            },
          ],
        },
      ],
    };
  }
  return {
    scrubbed: true,
    endpoints: [
      {
        key: 'GET api.example.com/v1/trips',
        method: 'GET',
        host: 'api.example.com',
        path: '/v1/trips',
        variants: [
          {
            request: {
              query: { limit: '10' },
              headers: { accept: 'application/json' },
              body: 'body not captured',
            },
            response: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: {
                trips: [
                  { id: '<uuid>', title: 'Lisbon', updatedAt: '<timestamp>' },
                  { id: '<uuid>', title: 'Oslo', updatedAt: '<timestamp>' },
                ],
                nextCursor: '<uuid>',
              },
            },
          },
        ],
      },
      {
        key: 'POST api.example.com/v1/book',
        method: 'POST',
        host: 'api.example.com',
        path: '/v1/book',
        variants: [
          {
            request: {
              query: {},
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: { tripId: '<uuid>', seats: 2 },
            },
            response: {
              status: 201,
              headers: { 'content-type': 'application/json' },
              body: { bookingId: '<uuid>', status: 'confirmed' },
            },
          },
        ],
      },
    ],
  };
}

function badgesFor(before, after) {
  if (!before) return ['added'];
  if (!after) return ['removed'];
  const a = before.variants?.[0];
  const b = after.variants?.[0];
  const badges = [];
  if (a?.response?.status !== b?.response?.status) badges.push('status');
  if (stableStringify(a?.request?.headers) !== stableStringify(b?.request?.headers)) badges.push('headers');
  else if (stableStringify(a?.response?.headers) !== stableStringify(b?.response?.headers)) {
    badges.push('headers');
  }
  if (stableStringify(normalizeBody(a?.request?.body)) !== stableStringify(normalizeBody(b?.request?.body))) {
    badges.push('request body');
  }
  if (stableStringify(normalizeBody(a?.response?.body)) !== stableStringify(normalizeBody(b?.response?.body))) {
    badges.push('response body');
  }
  if (
    stableStringify(toShapeOnly(normalizeBody(a?.response?.body))) !==
    stableStringify(toShapeOnly(normalizeBody(b?.response?.body)))
  ) {
    badges.push('schema/shape');
  }
  return [...new Set(badges)];
}

function groupEndpoints(prev, curr) {
  const prevMap = new Map((prev?.endpoints || []).map((e) => [e.key, e]));
  const currMap = new Map((curr?.endpoints || []).map((e) => [e.key, e]));
  const added = [];
  const removed = [];
  const changed = [];
  const unchanged = [];
  for (const [key, after] of currMap) {
    const before = prevMap.get(key);
    if (!before) added.push({ key, before: null, after, badges: ['added'] });
    else {
      const badges = badgesFor(before, after);
      if (badges.length) changed.push({ key, before, after, badges });
      else unchanged.push({ key, before, after, badges: [] });
    }
  }
  for (const [key, before] of prevMap) {
    if (!currMap.has(key)) removed.push({ key, before, after: null, badges: ['removed'] });
  }
  added.sort((a, b) => a.key.localeCompare(b.key));
  removed.sort((a, b) => a.key.localeCompare(b.key));
  changed.sort((a, b) => a.key.localeCompare(b.key));
  unchanged.sort((a, b) => a.key.localeCompare(b.key));
  return { added, removed, changed, unchanged };
}

async function loadIndex() {
  if (sampleMode) {
    index = sampleIndex();
    return;
  }
  const res = await fetch('/atlas/wanderweird/history/index.json');
  if (!res.ok) throw new Error(`index HTTP ${res.status}`);
  index = await res.json();
}

async function loadExchange(runId) {
  if (exchangeCache[runId]) return exchangeCache[runId];
  if (sampleMode) {
    exchangeCache[runId] = sampleExchange(runId);
    return exchangeCache[runId];
  }
  const res = await fetch(`/atlas/wanderweird/runs/${encodeURIComponent(runId)}/requests.json`);
  if (!res.ok) throw new Error(`requests ${runId} HTTP ${res.status}`);
  exchangeCache[runId] = await res.json();
  return exchangeCache[runId];
}

async function loadTestVideos(runId) {
  if (testVideosCache[runId]) return testVideosCache[runId];
  if (sampleMode) {
    testVideosCache[runId] = {
      endpointsSeenInTests: {
        'GET api.example.com/v1/trips': ['t0-gui-shows-trips'],
        'POST api.example.com/v1/book': ['t0-gui-shows-trips'],
      },
      tests: [{ id: 't0-gui-shows-trips', title: 'shows trips on the dashboard', project: 'gui' }],
    };
    return testVideosCache[runId];
  }
  try {
    const res = await fetch(`/atlas/wanderweird/runs/${encodeURIComponent(runId)}/test-videos.json`);
    if (!res.ok) {
      testVideosCache[runId] = { endpointsSeenInTests: {}, tests: [] };
      return testVideosCache[runId];
    }
    testVideosCache[runId] = await res.json();
    return testVideosCache[runId];
  } catch {
    testVideosCache[runId] = { endpointsSeenInTests: {}, tests: [] };
    return testVideosCache[runId];
  }
}

function syncUrl() {
  const next = new URLSearchParams(location.search);
  if (runA.value) next.set('a', runA.value);
  if (runB.value) next.set('b', runB.value);
  if (selectedKey) next.set('endpoint', selectedKey);
  next.set('tab', activeTab);
  if (sampleMode) next.set('sample', '1');
  history.replaceState(null, '', `${location.pathname}?${next.toString()}`);
}

function renderSidebar(groups) {
  changeOrder = [...groups.changed, ...groups.added, ...groups.removed];
  if (!selectedKey && changeOrder[0]) selectedKey = changeOrder[0].key;
  if (!selectedKey && groups.unchanged[0]) selectedKey = groups.unchanged[0].key;

  function list(items, title) {
    if (!items.length) return '';
    return `<div class="group-title">${esc(title)} (${items.length})</div>${items
      .map((item) => {
        const active = item.key === selectedKey ? ' active' : '';
        const badgeHtml = item.badges
          .map((b) => `<span class="badge ${b === 'added' || b === 'removed' ? b : ''}">${esc(b)}</span>`)
          .join('');
        return `<button type="button" class="ep${active}" data-key="${esc(item.key)}">
            <span class="key">${esc(item.key)}</span>
            <span class="badges">${badgeHtml}</span>
          </button>`;
      })
      .join('')}`;
  }

  sidebar.innerHTML =
    list(groups.changed, 'Changed') +
    list(groups.added, 'Added') +
    list(groups.removed, 'Removed') +
    (groups.unchanged.length
      ? `<details class="unchanged-group"><summary>Unchanged (${groups.unchanged.length})</summary>${list(
          groups.unchanged,
          'Unchanged'
        )}</details>`
      : '');

  sidebar.querySelectorAll('.ep').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedKey = btn.getAttribute('data-key') || '';
      syncUrl();
      renderSidebar(groups);
      renderDiff(groups);
    });
  });
}

function pickPayload(ep, side) {
  const v = ep?.variants?.[0];
  if (!v) return null;
  if (side === 'request') {
    return {
      query: v.request?.query ?? {},
      headers: v.request?.headers ?? {},
      body: v.request?.body ?? 'body not captured',
    };
  }
  return {
    status: v.response?.status ?? null,
    headers: v.response?.headers ?? {},
    body: v.response?.body ?? 'body not captured',
  };
}

function renderDiff(groups) {
  const all = [...groups.changed, ...groups.added, ...groups.removed, ...groups.unchanged];
  const item = all.find((x) => x.key === selectedKey);
  if (!item) {
    diffView.innerHTML = '<p class="empty">Select an endpoint</p>';
    return;
  }
  const left = pickPayload(item.before, activeTab);
  const right = pickPayload(item.after, activeTab);
  const result = structuredDiff(left, right, {
    shapeOnly: shapeOnly.checked,
  });
  diffView.innerHTML = renderDiffHtml(result, {
    showVolatile: showIgnored.checked,
    unified: unified.checked,
    escapeFn: esc,
  });

  const seenIds = seenInTests[item.key] || [];
  const volNote = result.summary.volatile
    ? ` · ${result.summary.real} real / ${result.summary.volatile} volatile`
    : result.summary.real
      ? ` · ${result.summary.real} change(s)`
      : '';
  const seenLabel = seenIds.length
    ? ` · seen in tests (approximate): ${seenIds
        .map((id) => {
          const t = window.__atlasTestById?.[id];
          return t ? t.title : id;
        })
        .join(', ')}`
    : '';
  statusEl.textContent = `${item.key} · ${activeTab}${item.badges.length ? ' · ' + item.badges.join(', ') : ''}${volNote}${seenLabel}`;

  let seenEl = document.getElementById('seen-in-tests');
  if (!seenEl) {
    seenEl = document.createElement('p');
    seenEl.id = 'seen-in-tests';
    seenEl.className = 'hint';
    statusEl.insertAdjacentElement('afterend', seenEl);
  }
  if (seenIds.length) {
    const titles = seenIds.map((id) => {
      const t = window.__atlasTestById?.[id];
      return t ? `${t.title} (${t.project || 'test'})` : id;
    });
    seenEl.innerHTML = `<span class="approx-label">approximate</span> seen in tests: ${titles
      .map((t) => esc(t))
      .join(' · ')}`;
    seenEl.hidden = false;
  } else {
    seenEl.hidden = true;
    seenEl.textContent = '';
  }
}

async function refresh() {
  statusEl.textContent = 'Loading exchanges…';
  const prev = await loadExchange(runA.value);
  const curr = await loadExchange(runB.value);
  const videos = await loadTestVideos(runB.value);
  seenInTests = videos.endpointsSeenInTests || {};
  window.__atlasTestById = Object.fromEntries((videos.tests || []).map((t) => [t.id, t]));
  const groups = groupEndpoints(prev, curr);
  renderSidebar(groups);
  renderDiff(groups);
  syncUrl();
}

function fillSelects() {
  const opts = index.runs
    .map((r) => `<option value="${esc(r.id)}">${esc(r.date || r.id)} · ${esc(r.id)}</option>`)
    .join('');
  runA.innerHTML = opts;
  runB.innerHTML = opts;
  if (index.runs[1]) runA.value = index.runs[1].id;
  if (index.runs[0]) runB.value = index.runs[0].id;
  if (params.get('a')) runA.value = params.get('a');
  if (params.get('b')) runB.value = params.get('b');
}

document.querySelectorAll('.tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTab = btn.getAttribute('data-tab') || 'request';
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b === btn));
    syncUrl();
    refresh().catch((e) => {
      statusEl.textContent = String(e.message || e);
    });
  });
});

[runA, runB, shapeOnly, showIgnored, unified].forEach((el) => {
  el.addEventListener('change', () => {
    refresh().catch((e) => {
      statusEl.textContent = String(e.message || e);
    });
  });
});

function moveSelection(delta) {
  if (!changeOrder.length) return;
  let idx = changeOrder.findIndex((x) => x.key === selectedKey);
  if (idx < 0) idx = 0;
  idx = (idx + delta + changeOrder.length) % changeOrder.length;
  selectedKey = changeOrder[idx].key;
  syncUrl();
  refresh().catch(() => {});
}

document.addEventListener('keydown', (ev) => {
  if (ev.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(ev.target.tagName)) return;
  if (ev.key === 'j' || ev.key === 'n') {
    ev.preventDefault();
    moveSelection(1);
  } else if (ev.key === 'k' || ev.key === 'p') {
    ev.preventDefault();
    moveSelection(-1);
  }
});

loadIndex()
  .then(() => {
    fillSelects();
    return refresh();
  })
  .catch((err) => {
    statusEl.textContent = `Failed: ${err.message || err}`;
  });
