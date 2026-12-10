/**
 * Unit tests for the Atlas request playground.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyNamedPlaceholders,
  assertNoKeyLeak,
  buildChain,
  buildLiveFetchPlan,
  buildShareQuery,
  callsFromExchangeSnapshot,
  collectPlaceholders,
  formatChainScript,
  formatCurl,
  formatFetch,
  formatHttpie,
  getPath,
  loadKeysFromStorage,
  namedSecretPlaceholder,
  replayChain,
  replayRequest,
  samplePlaygroundSnapshot,
  saveKeysToStorage,
  setPersistOptIn,
  wrapPlaceholder,
} from './atlas-playground.mjs';
import { buildExchangeSnapshot, serializeExchangeSnapshot } from './atlas-exchange.mjs';

const PLANTED_KEY = 'planted-live-key-9f3a2b1c0dEE';

describe('named placeholders', () => {
  it('maps open-meteo api_key to OPENMETEO_API_KEY', () => {
    assert.equal(
      namedSecretPlaceholder({ host: 'api.open-meteo.com', name: 'api_key' }),
      'OPENMETEO_API_KEY'
    );
    assert.equal(
      namedSecretPlaceholder({ host: 'api.openweathermap.org', name: 'appid' }),
      'OPENWEATHERMAP_APPID'
    );
  });

  it('rewrites <redacted> query secrets to {{NAME}} without leaking values', () => {
    const prepared = applyNamedPlaceholders({
      method: 'GET',
      host: 'api.open-meteo.com',
      path: '/v1/forecast',
      url: 'https://api.open-meteo.com/v1/forecast?api_key=<redacted>&latitude=1',
      request: {
        query: { api_key: '<redacted>', latitude: '1' },
        headers: { authorization: 'Bearer <redacted>' },
        body: 'body not captured',
      },
      response: { status: 200, headers: {}, body: { ok: true } },
    });
    assert.equal(prepared.request.query.api_key, '{{OPENMETEO_API_KEY}}');
    assert.match(prepared.request.headers.authorization, /^\{\{OPENMETEO_API_KEY\}\}$|^Bearer \{\{OPENMETEO_API_KEY\}\}$/);
    assert.ok(!JSON.stringify(prepared).includes(PLANTED_KEY));
  });
});

describe('copy output never includes filled keys', () => {
  const call = {
    method: 'GET',
    host: 'api.open-meteo.com',
    path: '/v1/forecast',
    url: 'https://api.open-meteo.com/v1/forecast?api_key=<redacted>',
    request: {
      query: { api_key: '<redacted>' },
      headers: { authorization: 'Bearer <redacted>' },
      body: 'body not captured',
    },
    response: { status: 200, headers: {}, body: { temp: 18 } },
  };

  it('curl / fetch / HTTPie reference env vars only', () => {
    const curl = formatCurl(call, { fillKeys: { OPENMETEO_API_KEY: PLANTED_KEY } });
    const fetchJs = formatFetch(call);
    const httpie = formatHttpie(call);
    for (const text of [curl, fetchJs, httpie]) {
      assertNoKeyLeak(text, [PLANTED_KEY]);
      assert.ok(!text.includes(PLANTED_KEY));
      assert.match(text, /OPENMETEO_API_KEY/);
    }
    assert.match(curl, /\$OPENMETEO_API_KEY/);
    assert.match(fetchJs, /process\.env\.OPENMETEO_API_KEY/);
    assert.match(httpie, /\$OPENMETEO_API_KEY/);
  });

  it('share URLs never include key values', () => {
    const q = buildShareQuery({
      runId: '2026-12-10-9002',
      requestId: 'root-1',
      mode: 'live',
      format: 'curl',
      sample: true,
    });
    const url = `https://mockifyer.dev/atlas/wanderweird/playground.html?${q.toString()}`;
    assertNoKeyLeak(url, [PLANTED_KEY, 'planted']);
    assert.equal(q.has('OPENMETEO_API_KEY'), false);
    assert.equal(q.get('sample'), '1');
  });
});

describe('replay offline', () => {
  it('returns the recorded scrubbed response without network', () => {
    const snap = samplePlaygroundSnapshot();
    const call = callsFromExchangeSnapshot(snap).find((c) => c.requestId === 'hop-weather');
    assert.ok(call);
    const result = replayRequest(call);
    assert.equal(result.mode, 'replay');
    assert.equal(result.offline, true);
    assert.equal(result.response.status, 200);
    assert.equal(result.response.body.current.temperature_2m, 18.5);
    assertNoKeyLeak(JSON.stringify(result), [PLANTED_KEY]);
  });

  it('extracts variables from one step into the next', () => {
    const snap = samplePlaygroundSnapshot();
    const chain = buildChain(snap.calls, 'root-1');
    assert.equal(chain.length, 3);
    const result = replayChain(chain, {
      extractions: [{ stepIndex: 0, path: 'destinationKey', name: 'DESTINATION_KEY' }],
    });
    assert.equal(result.variables.DESTINATION_KEY, 'atlantis');
    const tripsStep = result.steps[2];
    assert.equal(tripsStep.request.query.destinationKey, 'atlantis');
    assert.equal(tripsStep.response.body.trips[0].id, 'trip-sample-1');
  });
});

describe('live plan', () => {
  it('keeps concrete keys out of safePlan / copy helpers', () => {
    const snap = samplePlaygroundSnapshot();
    const call = snap.calls.find((c) => c.requestId === 'solo-owm');
    const plan = buildLiveFetchPlan(call, { OPENWEATHERMAP_APPID: PLANTED_KEY });
    assert.equal(plan.mode, 'live');
    assert.match(plan.corsNote, /CORS/i);
    assert.ok(plan._execute.url.includes(PLANTED_KEY));
    assertNoKeyLeak(JSON.stringify(plan.safePlan), [PLANTED_KEY]);
    assertNoKeyLeak(formatCurl(plan.safePlan), [PLANTED_KEY]);
    // Simulated "rendered HTML" from safe fields only
    const fakeHtml = `<pre>${formatFetch(call)}</pre><input type="password" value="" data-key="OPENWEATHERMAP_APPID" />`;
    assertNoKeyLeak(fakeHtml, [PLANTED_KEY]);
  });
});

describe('chain copy script', () => {
  it('emits a multi-step fetch script with placeholders', () => {
    const snap = samplePlaygroundSnapshot();
    const chain = buildChain(snap.calls, 'root-1');
    const script = formatChainScript(chain, 'fetch', {
      extractions: [{ stepIndex: 0, path: 'destinationKey', name: 'DESTINATION_KEY' }],
    });
    assert.match(script, /Step 1/);
    assert.match(script, /Step 2/);
    assert.match(script, /process\.env/);
    assertNoKeyLeak(script, [PLANTED_KEY]);
  });
});

describe('key storage', () => {
  it('round-trips session keys and optional local persist', () => {
    /** @type {Record<string, string>} */
    const mem = {};
    const storage = {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null),
      setItem: (k, v) => {
        mem[k] = String(v);
      },
      removeItem: (k) => {
        delete mem[k];
      },
    };
    saveKeysToStorage(storage, { OPENMETEO_API_KEY: PLANTED_KEY });
    let loaded = loadKeysFromStorage(storage, storage);
    assert.equal(loaded.values.OPENMETEO_API_KEY, PLANTED_KEY);
    assert.equal(loaded.persist, false);
    setPersistOptIn(storage, { OPENMETEO_API_KEY: PLANTED_KEY }, true);
    loaded = loadKeysFromStorage(storage, storage);
    assert.equal(loaded.persist, true);
    assert.equal(loaded.values.OPENMETEO_API_KEY, PLANTED_KEY);
  });
});

describe('exchange snapshot calls', () => {
  it('includes requestId / parentRequestId calls for playground chains', () => {
    const snap = buildExchangeSnapshot({
      events: [
        {
          id: 'e1',
          requestId: 'r1',
          method: 'GET',
          url: 'https://api.example.com/discover',
          status: 200,
          responseBodyPreview: JSON.stringify({ destinationKey: 'atlantis' }),
        },
        {
          id: 'e2',
          requestId: 'r2',
          parentRequestId: 'r1',
          method: 'GET',
          url: 'https://api.open-meteo.com/v1/forecast?api_key=SECRETVALUEHERE&latitude=1',
          status: 200,
          responseBodyPreview: JSON.stringify({ current: { temperature_2m: 12 } }),
        },
      ],
    });
    assert.ok(Array.isArray(snap.calls));
    assert.equal(snap.calls.length, 2);
    assert.equal(snap.calls[1].parentRequestId, 'r1');
    const text = serializeExchangeSnapshot(snap);
    assert.ok(!text.includes('SECRETVALUEHERE'));
    const chain = buildChain(snap.calls, 'r1');
    assert.equal(chain.length, 2);
    assert.equal(getPath(chain[0].response.body, 'destinationKey'), 'atlantis');
  });
});

describe('collectPlaceholders', () => {
  it('lists unique placeholder names', () => {
    const names = collectPlaceholders({
      a: wrapPlaceholder('OPENMETEO_API_KEY'),
      b: { c: '{{EXAMPLE_API_KEY}}' },
    });
    assert.deepEqual(names, ['EXAMPLE_API_KEY', 'OPENMETEO_API_KEY']);
  });
});
