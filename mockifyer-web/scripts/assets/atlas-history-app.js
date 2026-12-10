/**
 * Client for /atlas/wanderweird/history.html — lists atlas-history runs and
 * diffs snapshots. Works with live index or ?sample=1 fabricated data.
 */
(function () {
  const params = new URLSearchParams(location.search);
  const sampleMode = params.get('sample') === '1';
  const ATLAS_BASE = /\/atlas\/wanderweird\/android(\/|$)/.test(location.pathname)
    ? '/atlas/wanderweird/android'
    : '/atlas/wanderweird';
  const PLATFORM_LABEL = ATLAS_BASE.endsWith('/android') ? 'Android' : 'Web';

  const statusEl = document.getElementById('status');
  const bodyEl = document.getElementById('runs-body');
  const runA = document.getElementById('run-a');
  const runB = document.getElementById('run-b');
  const diffPanel = document.getElementById('diff-panel');
  const diffTitle = document.getElementById('diff-title');
  const diffBody = document.getElementById('diff-body');

  if (sampleMode) {
    document.getElementById('sample-banner').classList.add('show');
  }
  const titleEl = document.querySelector('header h1');
  if (titleEl) {
    titleEl.textContent = `WanderWeird Atlas — ${PLATFORM_LABEL} run history`;
  }
  document.querySelectorAll('a[data-atlas-home]').forEach((a) => {
    a.setAttribute('href', `${ATLAS_BASE}/`);
  });
  document.querySelectorAll('a[data-atlas-review]').forEach((a) => {
    a.setAttribute('href', `${ATLAS_BASE}/review.html`);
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

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function sampleIndex() {
    return {
      version: 1,
      scrubbed: true,
      runs: [
        {
          id: '2026-12-10-9002',
          date: '2026-12-10',
          generatedAt: '2026-12-10T03:10:00.000Z',
          runId: '9002',
          runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/9002',
          summary: '1 endpoint(s) added, 1 endpoint(s) changed',
          archived: true,
          identicalToPrevious: false,
          previousId: '2026-12-09-9001',
          counts: { totalRequests: 120, observedEndpoints: 12, hosts: 4 },
          commitSha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          previousCommitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
        {
          id: '2026-12-09-9001',
          date: '2026-12-09',
          generatedAt: '2026-12-09T03:10:00.000Z',
          runId: '9001',
          runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/9001',
          summary: 'no previous run to compare',
          archived: true,
          identicalToPrevious: false,
          previousId: null,
          counts: { totalRequests: 110, observedEndpoints: 11, hosts: 4 },
          commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
      ],
    };
  }

  function sampleSnapshots() {
    return {
      '2026-12-09-9001': {
        scrubbed: true,
        generatedAt: '2026-12-09T03:10:00.000Z',
        runId: '9001',
        hosts: ['api.example.com'],
        endpoints: [
          {
            key: 'GET api.example.com/v1/trips',
            method: 'GET',
            host: 'api.example.com',
            path: '/v1/trips',
            callCount: 10,
            statusMix: { 200: 10 },
            p50Ms: 40,
          },
        ],
        edges: [],
        counts: { totalRequests: 110, observedEndpoints: 11, hosts: 1, edges: 0 },
      },
      '2026-12-10-9002': {
        scrubbed: true,
        generatedAt: '2026-12-10T03:10:00.000Z',
        runId: '9002',
        hosts: ['api.example.com'],
        endpoints: [
          {
            key: 'GET api.example.com/v1/trips',
            method: 'GET',
            host: 'api.example.com',
            path: '/v1/trips',
            callCount: 12,
            statusMix: { 200: 11, 500: 1 },
            p50Ms: 95,
          },
          {
            key: 'POST api.example.com/v1/book',
            method: 'POST',
            host: 'api.example.com',
            path: '/v1/book',
            callCount: 2,
            statusMix: { 201: 2 },
            p50Ms: 120,
          },
        ],
        edges: [],
        counts: { totalRequests: 120, observedEndpoints: 12, hosts: 1, edges: 0 },
      },
    };
  }

  /** @type {{ runs: any[] }} */
  let index = { runs: [] };
  /** @type {Record<string, any>} */
  let snapshotCache = {};

  async function loadIndex() {
    if (sampleMode) {
      index = sampleIndex();
      snapshotCache = sampleSnapshots();
      return;
    }
    const res = await fetch(`${ATLAS_BASE}/history/index.json`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`history index HTTP ${res.status}`);
    index = await res.json();
  }

  async function loadSnapshot(runId) {
    if (snapshotCache[runId]) return snapshotCache[runId];
    if (sampleMode) return null;
    const res = await fetch(`${ATLAS_BASE}/runs/${encodeURIComponent(runId)}/snapshot.json`);
    if (!res.ok) throw new Error(`snapshot ${runId} HTTP ${res.status}`);
    const snap = await res.json();
    snapshotCache[runId] = snap;
    return snap;
  }

  function fillSelects() {
    const opts = index.runs
      .map((r) => `<option value="${esc(r.id)}">${esc(r.date)} · ${esc(r.id)}</option>`)
      .join('');
    runA.innerHTML = opts;
    runB.innerHTML = opts;
    if (index.runs[1]) runA.value = index.runs[1].id;
    if (index.runs[0]) runB.value = index.runs[0].id;
  }

  function renderTable() {
    bodyEl.innerHTML = index.runs
      .map((r) => {
        const open = r.archived
          ? `<a href="${ATLAS_BASE}/runs/${esc(r.id)}/">Open Atlas</a>`
          : `<span class="muted">full Atlas not archived (identical)</span>`;
        const ci = r.runUrl
          ? `<a href="${esc(r.runUrl)}" rel="noopener noreferrer">CI</a>`
          : '';
        const compare =
          r.previousCommitSha && r.commitSha
            ? `<a href="https://github.com/sgedda/mockifyer/compare/${esc(r.previousCommitSha)}...${esc(r.commitSha)}" rel="noopener noreferrer">git compare</a>`
            : '';
        const pill = r.identicalToPrevious
          ? `<span class="pill unchanged">unchanged</span>`
          : `<span class="pill">archived</span>`;
        const counts = r.counts
          ? `${r.counts.totalRequests ?? '—'} req · ${r.counts.observedEndpoints ?? '—'} ep`
          : '—';
        return `<tr>
          <td><time datetime="${esc(r.generatedAt || r.date)}">${esc(r.date)}</time><div class="muted">${esc(r.id)}</div></td>
          <td>${pill} ${esc(r.summary || '')}</td>
          <td>${esc(counts)}</td>
          <td>${open}${ci ? ' · ' + ci : ''}${compare ? ' · ' + compare : ''}</td>
        </tr>`;
      })
      .join('');
  }

  function simpleDiff(prev, curr) {
    if (!prev) {
      return { kind: 'no_previous', message: 'no previous run to compare' };
    }
    const prevKeys = new Set((prev.endpoints || []).map((e) => e.key));
    const currKeys = new Set((curr.endpoints || []).map((e) => e.key));
    const added = [...currKeys].filter((k) => !prevKeys.has(k)).sort();
    const removed = [...prevKeys].filter((k) => !currKeys.has(k)).sort();
    const changed = [];
    const prevMap = new Map((prev.endpoints || []).map((e) => [e.key, e]));
    for (const e of curr.endpoints || []) {
      const b = prevMap.get(e.key);
      if (!b) continue;
      const bits = [];
      if (JSON.stringify(b.statusMix) !== JSON.stringify(e.statusMix)) bits.push('status');
      if (b.p50Ms !== e.p50Ms) bits.push(`p50 ${b.p50Ms}→${e.p50Ms}`);
      if (b.callCount !== e.callCount) bits.push(`calls ${b.callCount}→${e.callCount}`);
      if (bits.length) changed.push({ key: e.key, bits });
    }
    return { kind: 'changed', added, removed, changed };
  }

  async function showDiff() {
    const a = runA.value;
    const b = runB.value;
    const prev = await loadSnapshot(a);
    const curr = await loadSnapshot(b);
    const d = simpleDiff(prev, curr);
    diffPanel.hidden = false;
    diffTitle.textContent = `Snapshot diff: ${a} → ${b}`;
    if (d.kind === 'no_previous') {
      diffBody.innerHTML = `<p class="muted">${esc(d.message)}</p>`;
      return;
    }
    const parts = [];
    if (d.added?.length) {
      parts.push(
        `<h3 class="added">Added</h3><ul class="added">${d.added.map((k) => `<li><code>${esc(k)}</code></li>`).join('')}</ul>`
      );
    }
    if (d.removed?.length) {
      parts.push(
        `<h3 class="removed">Removed</h3><ul class="removed">${d.removed.map((k) => `<li><code>${esc(k)}</code></li>`).join('')}</ul>`
      );
    }
    if (d.changed?.length) {
      parts.push(
        `<h3 class="changed">Changed</h3><ul class="changed">${d.changed
          .map((c) => `<li><code>${esc(c.key)}</code> ${esc(c.bits.join(' · '))}</li>`)
          .join('')}</ul>`
      );
    }
    if (!parts.length) parts.push('<p class="muted">no changes</p>');
    const reviewHref = `${ATLAS_BASE}/review.html?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}${sampleMode ? '&sample=1' : ''}`;
    parts.push(`<p><a href="${reviewHref}">Open request / response review for this pair →</a></p>`);
    diffBody.innerHTML = parts.join('');
  }

  document.getElementById('btn-diff').addEventListener('click', () => {
    showDiff().catch((err) => {
      statusEl.textContent = String(err.message || err);
    });
  });
  document.getElementById('btn-review').addEventListener('click', () => {
    const a = runA.value;
    const b = runB.value;
    location.href = `${ATLAS_BASE}/review.html?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}${sampleMode ? '&sample=1' : ''}`;
  });

  loadIndex()
    .then(() => {
      statusEl.textContent = sampleMode
        ? `SAMPLE DATA — ${index.runs.length} fabricated runs`
        : `${index.runs.length} run(s) in history index`;
      fillSelects();
      renderTable();
      const qa = params.get('a');
      const qb = params.get('b');
      if (qa) runA.value = qa;
      if (qb) runB.value = qb;
      if (qa || qb || sampleMode) return showDiff();
    })
    .catch((err) => {
      statusEl.textContent = `Could not load history: ${err.message || err}`;
    });
})();
