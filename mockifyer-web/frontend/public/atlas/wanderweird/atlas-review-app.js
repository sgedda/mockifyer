/**
 * Lightweight request/response review UI for Atlas exchange snapshots.
 * Lazy-loads requests.json per run; URL holds a/b/endpoint/tab selection.
 */
(function () {
  const params = new URLSearchParams(location.search);
  const sampleMode = params.get('sample') === '1';
  const ATLAS_BASE = /\/atlas\/wanderweird\/android(\/|$)/.test(location.pathname)
    ? '/atlas/wanderweird/android'
    : '/atlas/wanderweird';
  const PLATFORM_LABEL = ATLAS_BASE.endsWith('/android') ? 'Android' : 'Web';

  const statusEl = document.getElementById('status');
  const sidebar = document.getElementById('sidebar');
  const diffView = document.getElementById('diff-view');
  const runA = document.getElementById('run-a');
  const runB = document.getElementById('run-b');
  const shapeOnly = document.getElementById('shape-only');
  const showIgnored = document.getElementById('show-ignored');
  const unified = document.getElementById('unified');

  if (sampleMode) document.getElementById('sample-banner').classList.add('show');
  const titleEl = document.querySelector('header h1');
  if (titleEl) {
    titleEl.textContent = `WanderWeird Atlas — ${PLATFORM_LABEL} request / response review`;
  }
  document.querySelectorAll('a[data-atlas-home]').forEach((a) => {
    a.setAttribute('href', `${ATLAS_BASE}/`);
  });
  document.querySelectorAll('a[data-atlas-history]').forEach((a) => {
    a.setAttribute('href', `${ATLAS_BASE}/history.html`);
  });
  document.querySelectorAll('a[data-atlas-web]').forEach((a) => {
    a.setAttribute('href', '/atlas/wanderweird/');
  });
  document.querySelectorAll('a[data-atlas-android]').forEach((a) => {
    a.setAttribute('href', '/atlas/wanderweird/android/');
  });
  document.querySelectorAll('a[data-atlas-playground]').forEach((a) => {
    a.setAttribute('href', `${ATLAS_BASE}/playground.html`);
  });

  /** @type {{ runs: any[] }} */
  let index = { runs: [] };
  /** @type {Record<string, any>} */
  const exchangeCache = {};
  /** @type {Record<string, any>} */
  const testVideosCache = {};
  let activeTab = params.get('tab') === 'response' ? 'response' : 'request';
  let selectedKey = params.get('endpoint') || '';
  /** @type {any[]} */
  let changeOrder = [];
  /** @type {Record<string, string[]> } */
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

  function stableStringify(value) {
    return JSON.stringify(sortKeys(value), null, 2);
  }

  function sortKeys(value) {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value && typeof value === 'object') {
      const out = {};
      for (const k of Object.keys(value).sort()) out[k] = sortKeys(value[k]);
      return out;
    }
    return value;
  }

  function toShape(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return value.map(toShape);
    if (typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = toShape(v);
      return sortKeys(out);
    }
    return typeof value;
  }

  /** Myers-ish LCS line diff → list of {type,text} */
  function lineDiff(aText, bText) {
    const a = aText.split('\n');
    const b = bText.split('\n');
    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        out.push({ type: 'ctx', text: a[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        out.push({ type: 'del', text: a[i++] });
      } else {
        out.push({ type: 'add', text: b[j++] });
      }
    }
    while (i < n) out.push({ type: 'del', text: a[i++] });
    while (j < m) out.push({ type: 'add', text: b[j++] });
    return out;
  }

  function collapseUnchanged(lines, context = 2) {
    const keep = new Array(lines.length).fill(false);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].type !== 'ctx') {
        for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) {
          keep[k] = true;
        }
      }
    }
    const out = [];
    let skipped = 0;
    for (let i = 0; i < lines.length; i++) {
      if (keep[i]) {
        if (skipped) {
          out.push({ type: 'ctx', text: `… ${skipped} unchanged line(s) …` });
          skipped = 0;
        }
        out.push(lines[i]);
      } else skipped++;
    }
    if (skipped) out.push({ type: 'ctx', text: `… ${skipped} unchanged line(s) …` });
    return out;
  }

  function badgesFor(before, after) {
    if (!before) return ['added'];
    if (!after) return ['removed'];
    const a = before.variants?.[0];
    const b = after.variants?.[0];
    const badges = [];
    if (a?.response?.status !== b?.response?.status) badges.push('status');
    if (stableStringify(a?.request?.headers) !== stableStringify(b?.request?.headers)) badges.push('headers');
    else if (stableStringify(a?.response?.headers) !== stableStringify(b?.response?.headers)) badges.push('headers');
    if (stableStringify(a?.request?.body) !== stableStringify(b?.request?.body)) badges.push('request body');
    if (stableStringify(a?.response?.body) !== stableStringify(b?.response?.body)) badges.push('response body');
    if (stableStringify(toShape(a?.response?.body)) !== stableStringify(toShape(b?.response?.body))) {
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
    const res = await fetch(`${ATLAS_BASE}/history/index.json`);
    if (!res.ok) throw new Error(`index HTTP ${res.status}`);
    index = await res.json();
  }

  async function loadExchange(runId) {
    if (exchangeCache[runId]) return exchangeCache[runId];
    if (sampleMode) {
      exchangeCache[runId] = sampleExchange(runId);
      return exchangeCache[runId];
    }
    const res = await fetch(`${ATLAS_BASE}/runs/${encodeURIComponent(runId)}/requests.json`);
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
      const res = await fetch(`${ATLAS_BASE}/runs/${encodeURIComponent(runId)}/test-videos.json`);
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

  function maybeShape(value) {
    return shapeOnly.checked ? toShape(value) : value;
  }

  function renderDiff(groups) {
    const all = [...groups.changed, ...groups.added, ...groups.removed, ...groups.unchanged];
    const item = all.find((x) => x.key === selectedKey);
    if (!item) {
      diffView.innerHTML = '<p class="empty">Select an endpoint</p>';
      return;
    }
    const left = maybeShape(pickPayload(item.before, activeTab));
    const right = maybeShape(pickPayload(item.after, activeTab));
    const leftText = left == null ? '' : stableStringify(left);
    const rightText = right == null ? '' : stableStringify(right);
    let lines = lineDiff(leftText, rightText);
    lines = collapseUnchanged(lines, 3);

    if (unified.checked) {
      diffView.innerHTML = lines
        .map((l) => {
          const prefix = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
          return `<div class="line ${l.type}">${esc(prefix + l.text)}</div>`;
        })
        .join('');
    } else {
      const leftLines = lines
        .filter((l) => l.type !== 'add')
        .map((l) => `<div class="line ${l.type === 'del' ? 'del' : 'ctx'}">${esc(l.text)}</div>`)
        .join('');
      const rightLines = lines
        .filter((l) => l.type !== 'del')
        .map((l) => `<div class="line ${l.type === 'add' ? 'add' : 'ctx'}">${esc(l.text)}</div>`)
        .join('');
      diffView.innerHTML = `<div style="display:grid;grid-template-columns:1fr 1fr;gap:0.5rem">
        <div><div class="group-title">Run A</div>${leftLines || '<div class="empty">(empty)</div>'}</div>
        <div><div class="group-title">Run B</div>${rightLines || '<div class="empty">(empty)</div>'}</div>
      </div>`;
    }
    const seenIds = seenInTests[item.key] || [];
    const seenLabel = seenIds.length
      ? ` · seen in tests (approximate): ${seenIds
          .map((id) => {
            const t = (window.__atlasTestById || {})[id];
            return t ? t.title : id;
          })
          .join(', ')}`
      : '';
    statusEl.textContent = `${item.key} · ${activeTab}${item.badges.length ? ' · ' + item.badges.join(', ') : ''}${seenLabel}`;

    let playEl = document.getElementById('open-playground');
    if (!playEl) {
      playEl = document.createElement('p');
      playEl.id = 'open-playground';
      playEl.className = 'hint';
      statusEl.insertAdjacentElement('afterend', playEl);
    }
    const playHref = `/atlas/wanderweird/playground.html?endpoint=${encodeURIComponent(item.key)}${
      sampleMode ? '&sample=1' : ''
    }${runB.value ? `&run=${encodeURIComponent(runB.value)}` : ''}`;
    playEl.innerHTML = `<a href="${esc(playHref)}">Open in request playground →</a>`;

    let seenEl = document.getElementById('seen-in-tests');
    if (!seenEl) {
      seenEl = document.createElement('p');
      seenEl.id = 'seen-in-tests';
      seenEl.className = 'hint';
      statusEl.insertAdjacentElement('afterend', seenEl);
    }
    if (seenIds.length) {
      const titles = seenIds.map((id) => {
        const t = (window.__atlasTestById || {})[id];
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
    window.__atlasTestById = Object.fromEntries(
      (videos.tests || []).map((t) => [t.id, t])
    );
    // showIgnored is reserved for server-normalised snapshots; sample data already normalised
    void showIgnored.checked;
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
})();
