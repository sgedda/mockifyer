/**
 * Atlas request playground UI (browser). Imports the shared playground module.
 */
import {
  applyNamedPlaceholders,
  assertNoKeyLeak,
  buildChain,
  buildLiveFetchPlan,
  buildShareQuery,
  callsFromExchangeSnapshot,
  collectPlaceholders,
  formatChainScript,
  formatRequest,
  listChainRoots,
  loadKeysFromStorage,
  replayChain,
  replayRequest,
  samplePlaygroundSnapshot,
  saveKeysToStorage,
  setPersistOptIn,
} from './atlas-playground.mjs';

const params = new URLSearchParams(location.search);
const sampleMode = params.get('sample') === '1';
const atlasBase = location.pathname.replace(/\/playground\.html.*$/, '/') || '/atlas/wanderweird/';

const statusEl = document.getElementById('status');
const sidebar = document.getElementById('sidebar');
const runSelect = document.getElementById('run-id');
const modeSelect = document.getElementById('mode');
const formatSelect = document.getElementById('format');
const snippetOut = document.getElementById('snippet-out');
const resultOut = document.getElementById('result-out');
const corsNote = document.getElementById('cors-note');
const selectionTitle = document.getElementById('selection-title');
const editQuery = document.getElementById('edit-query');
const editBody = document.getElementById('edit-body');
const keyFields = document.getElementById('key-fields');
const persistKeys = document.getElementById('persist-keys');
const extractPanel = document.getElementById('extract-panel');
const extractStep = document.getElementById('extract-step');
const extractPath = document.getElementById('extract-path');
const extractName = document.getElementById('extract-name');
const extractList = document.getElementById('extract-list');
const varsView = document.getElementById('vars-view');

if (sampleMode) document.getElementById('sample-banner').classList.add('show');

/** @type {{ runs: any[] }} */
let index = { runs: [] };
/** @type {Record<string, any>} */
const snapCache = {};
/** @type {any[]} */
let calls = [];
/** @type {'call' | 'chain'} */
let selectionKind = 'call';
/** @type {string} */
let selectedId = '';
/** @type {{ stepIndex: number, path: string, name: string }[]} */
let extractions = [];
/** @type {Record<string, string>} */
let keyValues = {};
/** Password inputs only — never read into share/copy/DOM dumps */
/** @type {Map<string, HTMLInputElement>} */
const keyInputs = new Map();

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function syncUrl() {
  const next = buildShareQuery({
    runId: runSelect.value || undefined,
    requestId: selectionKind === 'call' ? selectedId || undefined : undefined,
    endpoint: selectionKind === 'chain' ? `chain:${selectedId}` : undefined,
    mode: /** @type {'replay'|'live'} */ (modeSelect.value),
    format: formatSelect.value,
    sample: sampleMode,
  });
  history.replaceState(null, '', `${location.pathname}?${next.toString()}`);
}

async function loadIndex() {
  if (sampleMode) {
    index = { runs: [{ id: '2026-12-10-9002', date: '2026-12-10' }] };
    return;
  }
  try {
    const res = await fetch(`${atlasBase}history/index.json`);
    if (res.ok) {
      index = await res.json();
      return;
    }
  } catch {
    /* fall through */
  }
  index = { runs: [{ id: 'latest', date: 'latest' }] };
}

async function loadSnapshot(runId) {
  if (snapCache[runId]) return snapCache[runId];
  if (sampleMode) {
    snapCache[runId] = samplePlaygroundSnapshot();
    return snapCache[runId];
  }
  if (runId === 'latest') {
    const res = await fetch(`${atlasBase}requests.json`);
    if (!res.ok) throw new Error(`requests.json HTTP ${res.status}`);
    snapCache[runId] = await res.json();
    return snapCache[runId];
  }
  const res = await fetch(`${atlasBase}runs/${encodeURIComponent(runId)}/requests.json`);
  if (!res.ok) throw new Error(`requests ${runId} HTTP ${res.status}`);
  snapCache[runId] = await res.json();
  return snapCache[runId];
}

function fillRuns() {
  const opts = index.runs.length
    ? index.runs
    : [{ id: 'latest', date: 'latest' }];
  runSelect.innerHTML = opts
    .map((r) => `<option value="${esc(r.id)}">${esc(r.date || r.id)} · ${esc(r.id)}</option>`)
    .join('');
  if (params.get('run') && [...runSelect.options].some((o) => o.value === params.get('run'))) {
    runSelect.value = params.get('run');
  } else if (opts[0]) runSelect.value = opts[0].id;
}

function currentCall() {
  if (selectionKind === 'chain') {
    const chain = buildChain(calls, selectedId);
    return chain[0] || null;
  }
  return calls.find((c) => String(c.requestId) === String(selectedId)) || null;
}

function currentChain() {
  if (selectionKind !== 'chain') {
    const call = currentCall();
    return call ? [call] : [];
  }
  return buildChain(calls, selectedId);
}

function readEdits() {
  let query = {};
  let body = undefined;
  try {
    query = JSON.parse(editQuery.value || '{}');
  } catch {
    statusEl.textContent = 'Query JSON is invalid';
  }
  const rawBody = editBody.value.trim();
  if (rawBody && rawBody !== 'null') {
    try {
      body = JSON.parse(rawBody);
    } catch {
      body = rawBody;
    }
  }
  return { query, body };
}

function readKeyValuesFromInputs() {
  /** @type {Record<string, string>} */
  const values = {};
  for (const [name, input] of keyInputs) {
    if (input.value) values[name] = input.value;
  }
  return values;
}

function persistKeysNow() {
  keyValues = readKeyValuesFromInputs();
  saveKeysToStorage(sessionStorage, keyValues);
  setPersistOptIn(localStorage, keyValues, persistKeys.checked);
}

function renderKeyPanel(names) {
  const needed = names.length ? names : collectPlaceholders(calls);
  keyFields.innerHTML = '';
  keyInputs.clear();
  for (const name of needed) {
    const row = document.createElement('div');
    row.className = 'key-row';
    const label = document.createElement('label');
    label.textContent = name;
    const input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.dataset.placeholder = name;
    input.value = keyValues[name] || '';
    input.addEventListener('change', persistKeysNow);
    input.addEventListener('blur', persistKeysNow);
    label.appendChild(input);
    row.appendChild(label);
    keyFields.appendChild(row);
    keyInputs.set(name, input);
  }
}

function renderSidebar() {
  const roots = listChainRoots(calls);
  const rootIds = new Set(roots.map((r) => String(r.requestId)));
  const singles = calls.filter((c) => c.requestId && !rootIds.has(String(c.requestId)) && !c.parentRequestId);

  function item(kind, id, title, meta) {
    const active =
      selectionKind === kind && String(selectedId) === String(id) ? ' active' : '';
    return `<button type="button" class="ep${active}" data-kind="${kind}" data-id="${esc(id)}">
      <span class="key">${esc(title)}</span>
      <span class="meta">${esc(meta)}</span>
    </button>`;
  }

  let html = '';
  if (roots.length) {
    html += `<div class="group-title">Chains (${roots.length})</div>`;
    html += roots
      .map((r) => {
        const n = buildChain(calls, r.requestId).length;
        return item('chain', r.requestId, r.key || r.url, `${n} steps · ${r.requestId}`);
      })
      .join('');
  }
  html += `<div class="group-title">Requests (${singles.length || calls.length})</div>`;
  const list = singles.length ? singles : calls;
  html += list
    .slice(0, 200)
    .map((c) =>
      item('call', c.requestId || c.key, c.key || `${c.method} ${c.path}`, c.requestId || '')
    )
    .join('');
  sidebar.innerHTML = html || '<p class="hint" style="padding:0.75rem">No calls in this run</p>';
  sidebar.querySelectorAll('.ep').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectionKind = /** @type {'call'|'chain'} */ (btn.getAttribute('data-kind') || 'call');
      selectedId = btn.getAttribute('data-id') || '';
      onSelectionChange();
    });
  });
}

function fillEditors(call) {
  const prepared = applyNamedPlaceholders(call);
  editQuery.value = JSON.stringify(prepared.request?.query || {}, null, 2);
  const body = prepared.request?.body;
  editBody.value =
    body == null || body === 'body not captured'
      ? 'null'
      : typeof body === 'string'
        ? JSON.stringify(body)
        : JSON.stringify(body, null, 2);
}

function renderExtractions() {
  const chain = currentChain();
  extractPanel.hidden = chain.length < 2;
  extractStep.innerHTML = chain
    .map((c, i) => `<option value="${i}">${i + 1}. ${esc(c.method)} ${esc(c.key || '')}</option>`)
    .join('');
  extractList.innerHTML = extractions
    .map(
      (ex, i) =>
        `<li>step ${ex.stepIndex + 1} <code>${esc(ex.path)}</code> → <code>{{${esc(ex.name)}}}</code>
         <button type="button" data-rm="${i}">remove</button></li>`
    )
    .join('');
  extractList.querySelectorAll('button[data-rm]').forEach((btn) => {
    btn.addEventListener('click', () => {
      extractions.splice(Number(btn.getAttribute('data-rm')), 1);
      renderExtractions();
      refreshSnippet();
    });
  });
}

function refreshSnippet() {
  const chain = currentChain();
  const call = chain[0];
  if (!call) {
    snippetOut.textContent = '';
    selectionTitle.textContent = 'Select a request';
    return;
  }
  const format = /** @type {'curl'|'fetch'|'httpie'} */ (formatSelect.value);
  if (selectionKind === 'chain' && chain.length > 1) {
    selectionTitle.textContent = `Chain · ${chain.length} steps · ${call.key}`;
    snippetOut.textContent = formatChainScript(chain, format, { extractions });
  } else {
    const prepared = applyNamedPlaceholders(call);
    selectionTitle.textContent = `${prepared.method} ${prepared.key || prepared.url}`;
    snippetOut.textContent = formatRequest(format, prepared);
  }
  renderKeyPanel(collectPlaceholders(chain.map((c) => applyNamedPlaceholders(c))));
  // Safety: never leave planted key material in snippet DOM text
  try {
    const secrets = Object.values(readKeyValuesFromInputs());
    assertNoKeyLeak(snippetOut.textContent || '', secrets);
  } catch (err) {
    snippetOut.textContent = String(err.message || err);
  }
  syncUrl();
}

function onSelectionChange() {
  const call = currentCall();
  if (call) fillEditors(call);
  renderExtractions();
  refreshSnippet();
  renderSidebar();
}

async function refresh() {
  statusEl.textContent = 'Loading exchange snapshot…';
  const snap = await loadSnapshot(runSelect.value);
  calls = callsFromExchangeSnapshot(snap);
  if (!selectedId) {
    const roots = listChainRoots(calls);
    const endpointParam = params.get('endpoint') || '';
    if (endpointParam.startsWith('chain:')) {
      selectionKind = 'chain';
      selectedId = endpointParam.slice('chain:'.length);
    } else if (params.get('requestId')) {
      selectionKind = 'call';
      selectedId = params.get('requestId');
    } else if (endpointParam) {
      const match = calls.find((c) => c.key === endpointParam);
      if (match?.requestId) {
        selectionKind = 'call';
        selectedId = String(match.requestId);
      }
    } else if (roots[0]) {
      selectionKind = 'chain';
      selectedId = String(roots[0].requestId);
    } else if (calls[0]?.requestId) {
      selectionKind = 'call';
      selectedId = String(calls[0].requestId);
    }
  }
  if (params.get('mode') === 'live' || params.get('mode') === 'replay') {
    modeSelect.value = params.get('mode');
  }
  if (['curl', 'fetch', 'httpie'].includes(params.get('format') || '')) {
    formatSelect.value = params.get('format');
  }
  updateModeUi();
  renderSidebar();
  onSelectionChange();
  statusEl.textContent = sampleMode
    ? `SAMPLE DATA · ${calls.length} fabricated calls`
    : `${calls.length} call(s) · scrubbed exchange snapshot`;
}

function updateModeUi() {
  const live = modeSelect.value === 'live';
  corsNote.classList.toggle('show', live);
  corsNote.textContent = live
    ? 'Live mode: requests go straight from your browser. If the API blocks CORS, the call fails here — mockifyer.dev never proxies live traffic (no open proxy).'
    : '';
  document.getElementById('keys-panel').style.opacity = live ? '1' : '0.72';
}

async function runPlayground() {
  const chain = currentChain();
  if (!chain.length) return;
  const edits = readEdits();
  persistKeysNow();

  if (modeSelect.value === 'replay') {
    if (selectionKind === 'chain' && chain.length > 1) {
      const result = replayChain(chain, {
        extractions,
        stepEdits: { 0: edits },
      });
      varsView.textContent = Object.keys(result.variables).length
        ? `vars: ${JSON.stringify(result.variables)}`
        : '';
      resultOut.textContent = JSON.stringify(result, null, 2);
    } else {
      const result = replayRequest(chain[0], edits);
      resultOut.textContent = JSON.stringify(result, null, 2);
    }
    try {
      assertNoKeyLeak(resultOut.textContent || '', Object.values(keyValues));
    } catch (err) {
      resultOut.textContent = String(err.message || err);
    }
    return;
  }

  // Live: single request only (chain live would still be browser-direct per hop)
  const plan = buildLiveFetchPlan(chain[0], keyValues, edits);
  corsNote.classList.add('show');
  corsNote.textContent = plan.corsNote;
  if (plan.missingPlaceholders.length) {
    resultOut.textContent = JSON.stringify(
      {
        error: 'Fill placeholders in the key panel before live run',
        missing: plan.missingPlaceholders,
        safePlan: plan.safePlan,
      },
      null,
      2
    );
    return;
  }
  try {
    const res = await fetch(plan._execute.url, {
      method: plan._execute.method,
      headers: plan._execute.headers,
      body: plan._execute.body,
    });
    const text = await res.text();
    let parsed = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* keep text */
    }
    // Do not echo request URL (may contain keys) into the result panel
    resultOut.textContent = JSON.stringify(
      {
        mode: 'live',
        status: res.status,
        ok: res.ok,
        body: parsed,
      },
      null,
      2
    );
  } catch (err) {
    resultOut.textContent = JSON.stringify(
      {
        mode: 'live',
        error: String(err.message || err),
        hint: 'Often CORS — the browser blocked the response. mockifyer.dev does not proxy.',
      },
      null,
      2
    );
  }
}

async function copyText(text) {
  await navigator.clipboard.writeText(text);
}

document.getElementById('btn-copy').addEventListener('click', async () => {
  refreshSnippet();
  const secrets = Object.values(readKeyValuesFromInputs());
  assertNoKeyLeak(snippetOut.textContent || '', secrets);
  await copyText(snippetOut.textContent || '');
  statusEl.textContent = 'Copied request snippet (placeholders / env refs only)';
});

document.getElementById('btn-copy-chain').addEventListener('click', async () => {
  const chain = currentChain();
  const format = /** @type {'curl'|'fetch'|'httpie'} */ (formatSelect.value);
  const text = formatChainScript(chain, format, { extractions });
  assertNoKeyLeak(text, Object.values(readKeyValuesFromInputs()));
  await copyText(text);
  statusEl.textContent = 'Copied chain script';
});

document.getElementById('btn-share').addEventListener('click', async () => {
  syncUrl();
  const share = location.href;
  assertNoKeyLeak(share, Object.values(readKeyValuesFromInputs()));
  await copyText(share);
  statusEl.textContent = 'Copied share link (no keys)';
});

document.getElementById('btn-run').addEventListener('click', () => {
  runPlayground().catch((err) => {
    resultOut.textContent = String(err.message || err);
  });
});

document.getElementById('btn-add-extract').addEventListener('click', () => {
  extractions.push({
    stepIndex: Number(extractStep.value || 0),
    path: extractPath.value.trim() || 'destinationKey',
    name: (extractName.value.trim() || 'DESTINATION_KEY').toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
  });
  renderExtractions();
  refreshSnippet();
});

document.getElementById('btn-clear-keys').addEventListener('click', () => {
  keyValues = {};
  for (const input of keyInputs.values()) input.value = '';
  persistKeys.checked = false;
  persistKeysNow();
});

persistKeys.addEventListener('change', persistKeysNow);
[modeSelect, formatSelect, runSelect].forEach((el) => {
  el.addEventListener('change', () => {
    if (el === modeSelect) updateModeUi();
    if (el === runSelect) {
      selectedId = '';
      refresh().catch((e) => {
        statusEl.textContent = String(e.message || e);
      });
    } else refreshSnippet();
  });
});

// Boot
{
  const loaded = loadKeysFromStorage(sessionStorage, localStorage);
  keyValues = loaded.values;
  persistKeys.checked = loaded.persist;
}

loadIndex()
  .then(() => {
    fillRuns();
    return refresh();
  })
  .catch((err) => {
    statusEl.textContent = `Failed: ${err.message || err}`;
  });
