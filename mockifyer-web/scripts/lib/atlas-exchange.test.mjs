/**
 * Unit tests for atlas-exchange.mjs
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BODY_NOT_CAPTURED,
  assertNoSecretLeak,
  buildExchangeSnapshot,
  diffExchangeSnapshots,
  normalizeExchangeValue,
  serializeExchangeSnapshot,
  toDeterministicExchangeContent,
  toShapeOnly,
} from './atlas-exchange.mjs';
import { buildBodyShape } from './atlas-body-shape.mjs';

describe('normalizeExchangeValue', () => {
  it('replaces UUIDs, timestamps, and volatile keys with placeholders', () => {
    const out = normalizeExchangeValue({
      id: '4f8eb32f-60e3-4bca-a98d-801b75a4a253',
      updatedAt: '2026-12-10T03:00:00.000Z',
      title: 'Lisbon',
      nested: { requestId: 'abc-req', ok: true },
    });
    assert.equal(out.id, '<uuid>');
    assert.equal(out.updatedAt, '<timestamp>');
    assert.equal(out.title, 'Lisbon');
    assert.equal(out.nested.requestId, '<volatile>');
  });

  it('sorts object arrays by id-like keys', () => {
    const out = normalizeExchangeValue({
      trips: [{ id: 'b', title: 'B' }, { id: 'a', title: 'A' }],
    });
    assert.equal(out.trips[0].id, 'a');
    assert.equal(out.trips[1].id, 'b');
  });

  it('redacts secret-named fields', () => {
    const out = normalizeExchangeValue({ apiKey: 'super-secret-value', name: 'x' });
    assert.equal(out.apiKey, '<redacted>');
    assert.equal(out.name, 'x');
  });

  it('preserves array structure for volatile keys like daily.time (shape-stable)', () => {
    const out = normalizeExchangeValue({
      daily: {
        time: ['2026-12-10', '2026-12-11', '2026-12-12'],
        temperature_2m_max: [8.1, 8, 6],
      },
      current: { time: '2026-12-10T12:00', temperature_2m: 5.6 },
    });
    assert.ok(Array.isArray(out.daily.time), 'daily.time must stay an array');
    assert.equal(out.daily.time.length, 3);
    assert.equal(out.daily.time[0], '<timestamp>');
    assert.equal(typeof out.current.time, 'string');
    // Shape extraction must see daily.time[] not daily.time
    const shape = buildBodyShape(out);
    assert.equal(shape.fields['daily.time[]'], 'string');
    assert.equal(shape.fields['daily.time'], undefined);
  });
});

describe('toShapeOnly', () => {
  it('replaces leaves with type names', () => {
    assert.deepEqual(toShapeOnly({ a: 1, b: 'x', c: null, d: [true] }), {
      a: 'number',
      b: 'string',
      c: 'null',
      d: ['boolean'],
    });
  });
});

describe('buildExchangeSnapshot', () => {
  it('groups variants by endpoint and caps distinct variants', () => {
    const snap = buildExchangeSnapshot({
      generatedAt: '2026-12-10T00:00:00.000Z',
      runId: '1',
      variantCap: 2,
      events: [
        {
          id: 'e1',
          method: 'GET',
          url: 'https://api.example.com/trips/123?token=SECRETTOKENVALUE',
          status: 200,
          requestHeaders: { Accept: 'application/json', Authorization: 'Bearer leaked' },
          responseHeaders: { 'Content-Type': 'application/json' },
          responseBodyPreview: JSON.stringify({
            id: '4f8eb32f-60e3-4bca-a98d-801b75a4a253',
            updatedAt: '2026-12-01T00:00:00.000Z',
            title: 'A',
          }),
        },
        {
          id: 'e2',
          method: 'GET',
          url: 'https://api.example.com/trips/456',
          status: 200,
          responseBodyPreview: JSON.stringify({
            id: '421a557c-c234-450a-8fb8-0bad19e43c2a',
            updatedAt: '2026-12-02T00:00:00.000Z',
            title: 'A',
          }),
        },
        {
          id: 'e3',
          method: 'GET',
          url: 'https://api.example.com/trips/789',
          status: 500,
          responseBodyPreview: JSON.stringify({ error: 'boom' }),
        },
        {
          id: 'e4',
          method: 'GET',
          url: 'https://api.example.com/trips/999',
          status: 404,
          responseBodyPreview: JSON.stringify({ error: 'missing' }),
        },
      ],
    });

    assert.equal(snap.endpoints.length, 1);
    assert.equal(snap.endpoints[0].key, 'GET api.example.com/trips/{id}');
    assert.equal(snap.endpoints[0].variants.length, 2);
    assert.equal(snap.endpoints[0].variants[0].request.query.token, '<redacted>');
    assert.equal(snap.endpoints[0].variants[0].request.headers.authorization, undefined);
    assert.equal(snap.endpoints[0].variants[0].response.body.id, '<uuid>');

    const text = serializeExchangeSnapshot(snap);
    assertNoSecretLeak(text, ['SECRETTOKENVALUE', 'Bearer leaked', 'super-secret']);
    assert.ok(!text.includes('SECRETTOKENVALUE'));
  });

  it('uses body not captured when missing', () => {
    const snap = buildExchangeSnapshot({
      events: [
        {
          id: 'e1',
          method: 'GET',
          url: 'https://api.example.com/ping',
          status: 204,
        },
      ],
    });
    assert.equal(snap.endpoints[0].variants[0].response.body, BODY_NOT_CAPTURED);
  });

  it('never leaks a planted apikey in body or header into serialised output', () => {
    const planted = 'planted-secret-key-9f3a2b1c0d';
    const snap = buildExchangeSnapshot({
      events: [
        {
          id: 'e1',
          method: 'POST',
          url: `https://api.example.com/search?apikey=${planted}`,
          status: 200,
          requestHeaders: { 'X-Api-Key': planted, 'Content-Type': 'application/json' },
          requestBodyPreview: JSON.stringify({ apikey: planted, q: 'lisbon' }),
          responseBodyPreview: JSON.stringify({ token: planted, ok: true }),
        },
      ],
    });
    const text = serializeExchangeSnapshot(snap);
    assertNoSecretLeak(text, [planted]);
    assert.ok(!text.includes(planted));
  });
});

describe('serializeExchangeSnapshot determinism', () => {
  it('is stable across runs for the same content', () => {
    const events = [
      {
        id: 'e1',
        method: 'GET',
        url: 'https://api.example.com/x',
        status: 200,
        responseBodyPreview: '{"z":1,"a":2}',
      },
    ];
    const a = serializeExchangeSnapshot(
      buildExchangeSnapshot({ events, generatedAt: '2026-01-01T00:00:00.000Z', runId: '1' })
    );
    const b = serializeExchangeSnapshot(
      buildExchangeSnapshot({ events, generatedAt: '2099-01-01T00:00:00.000Z', runId: '999' })
    );
    assert.equal(a, b);
    const content = toDeterministicExchangeContent(
      buildExchangeSnapshot({ events, runId: '1', generatedAt: '2026-01-01T00:00:00.000Z' })
    );
    assert.equal(content.runId, undefined);
  });
});

describe('diffExchangeSnapshots', () => {
  it('groups added/removed/changed', () => {
    const prev = buildExchangeSnapshot({
      events: [
        {
          id: '1',
          method: 'GET',
          url: 'https://api.example.com/a',
          status: 200,
          responseBodyPreview: '{"v":1}',
        },
      ],
    });
    const curr = buildExchangeSnapshot({
      events: [
        {
          id: '1',
          method: 'GET',
          url: 'https://api.example.com/a',
          status: 500,
          responseBodyPreview: '{"v":2}',
        },
        {
          id: '2',
          method: 'POST',
          url: 'https://api.example.com/b',
          status: 201,
          responseBodyPreview: '{"ok":true}',
        },
      ],
    });
    const diff = diffExchangeSnapshots(prev, curr);
    assert.equal(diff.added.length, 1);
    assert.equal(diff.changed.length, 1);
    assert.ok(diff.changed[0].badges.includes('status'));
    assert.ok(diff.changed[0].badges.includes('response body'));
  });
});
