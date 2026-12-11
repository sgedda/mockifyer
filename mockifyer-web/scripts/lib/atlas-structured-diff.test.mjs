/**
 * Unit tests for atlas-structured-diff.mjs
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  alignArrays,
  classifyVolatileScalar,
  deepParseJsonStrings,
  isVolatileChange,
  normalizeBody,
  splitGraphqlPayload,
  structuredDiff,
  wordDiff,
} from './atlas-structured-diff.mjs';

describe('deepParseJsonStrings', () => {
  it('recursively parses nested escaped JSON strings', () => {
    const doubleEscaped = JSON.stringify(JSON.stringify({ a: 1, b: { c: true } }));
    const wrapped = { body: doubleEscaped };
    const out = deepParseJsonStrings(wrapped);
    assert.deepEqual(out, { body: { a: 1, b: { c: true } } });
  });

  it('leaves non-JSON text alone', () => {
    assert.equal(deepParseJsonStrings('hello world'), 'hello world');
  });
});

describe('splitGraphqlPayload / normalizeBody', () => {
  it('splits GraphQL text form with # Variables and trailing JSON', () => {
    const raw = `query TravelerDashboard($userId: ID!) {
  travelerDashboard(userId: $userId) { userId headline }
}

# Variables
{
  "userId": "u-wanderer"
}
{"data":{"travelerDashboard":{"userId":"u-wanderer","headline":"Hi","id":"pack_en7vtr4w"}}}`;

    const gql = splitGraphqlPayload(raw);
    assert.ok(gql);
    assert.equal(gql.operationName, 'TravelerDashboard');
    assert.deepEqual(gql.variables, { userId: 'u-wanderer' });
    assert.equal(typeof gql.query, 'string');
    assert.match(String(gql.query), /travelerDashboard/);
    assert.deepEqual(gql.appended, {
      data: { travelerDashboard: { userId: 'u-wanderer', headline: 'Hi', id: 'pack_en7vtr4w' } },
    });

    const norm = normalizeBody(raw);
    assert.equal(/** @type {any} */ (norm).operationName, 'TravelerDashboard');
    assert.equal(/** @type {any} */ (norm).variables.userId, 'u-wanderer');
  });

  it('splits standard {query, variables, operationName} objects', () => {
    const body = {
      query: 'query Foo { foo }',
      operationName: 'Foo',
      variables: JSON.stringify({ x: 1 }),
    };
    const norm = /** @type {any} */ (normalizeBody(body));
    assert.equal(norm.operationName, 'Foo');
    assert.deepEqual(norm.variables, { x: 1 });
    assert.match(norm.query, /foo/);
  });
});

describe('alignArrays', () => {
  it('aligns object arrays by stable id-like keys', () => {
    const before = [
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B' },
    ];
    const after = [
      { id: 'b', title: 'B2' },
      { id: 'a', title: 'A' },
      { id: 'c', title: 'C' },
    ];
    const slots = alignArrays(before, after);
    const byId = Object.fromEntries(slots.map((s) => [s.key, s]));
    assert.equal(byId['[id=a]'].before.title, 'A');
    assert.equal(byId['[id=a]'].after.title, 'A');
    assert.equal(byId['[id=b]'].after.title, 'B2');
    assert.equal(byId['[id=c]'].before, undefined);
    assert.equal(byId['[id=c]'].after.title, 'C');
  });

  it('falls back to label when ids are volatile prefixed tokens', () => {
    const before = [
      { id: 'pack_en7vtr4w', label: 'Socks', packed: true },
      { id: 'pack_cgmzu3n4', label: 'Filter', packed: false },
    ];
    const after = [
      { id: 'pack_xrn5yzy0', label: 'Filter', packed: false },
      { id: 'pack_gz57g7qh', label: 'Socks', packed: true },
    ];
    const slots = alignArrays(before, after);
    const socks = slots.find((s) => s.key.includes('Socks'));
    assert.ok(socks);
    assert.equal(/** @type {any} */ (socks.before).packed, true);
    assert.equal(/** @type {any} */ (socks.after).packed, true);
    const diff = structuredDiff({ items: before }, { items: after });
    const idChanges = diff.changes.filter((c) => c.path.endsWith('.id'));
    assert.ok(idChanges.length >= 1);
    assert.ok(idChanges.every((c) => c.volatile));
  });
});

describe('volatile detection', () => {
  it('detects ISO timestamps, epochs, UUIDs, and prefixed random ids', () => {
    assert.equal(classifyVolatileScalar('2026-12-10T17:26:12.519Z')?.kind, 'timestamp');
    assert.equal(classifyVolatileScalar('1700000000')?.kind, 'epoch');
    assert.equal(classifyVolatileScalar(1700000000000)?.kind, 'epoch');
    assert.equal(
      classifyVolatileScalar('4f8eb32f-60e3-4bca-a98d-801b75a4a253')?.kind,
      'uuid'
    );
    assert.equal(classifyVolatileScalar('pack_en7vtr4w')?.kind, 'prefixed_id');
    assert.equal(classifyVolatileScalar('pack_xrn5yzy0')?.kind, 'prefixed_id');
    assert.ok(
      isVolatileChange('pack_en7vtr4w', 'pack_xrn5yzy0'),
      'same-prefix random ids are volatile'
    );
  });

  it('does not flag normal short words or small numbers', () => {
    assert.equal(classifyVolatileScalar('Lisbon'), null);
    assert.equal(classifyVolatileScalar('ok'), null);
    assert.equal(classifyVolatileScalar('user'), null);
    assert.equal(classifyVolatileScalar(42), null);
    assert.equal(classifyVolatileScalar(0), null);
    assert.equal(classifyVolatileScalar('trip'), null);
    assert.equal(isVolatileChange('Lisbon', 'Oslo'), false);
    assert.equal(isVolatileChange(1, 2), false);
  });

  it('collapses hops where every change is volatile', () => {
    const left = {
      id: '4f8eb32f-60e3-4bca-a98d-801b75a4a253',
      updatedAt: '2026-12-10T17:26:12.519Z',
      packId: 'pack_en7vtr4w',
    };
    const right = {
      id: '421a557c-c234-450a-8fb8-0bad19e43c2a',
      updatedAt: '2026-12-10T19:00:00.000Z',
      packId: 'pack_xrn5yzy0',
    };
    const diff = structuredDiff(left, right);
    assert.equal(diff.summary.onlyVolatile, true);
    assert.equal(diff.summary.real, 0);
    assert.ok(diff.summary.volatile >= 3);
  });
});

describe('plain-text fallback', () => {
  it('uses line/word diff for non-JSON prose', () => {
    const diff = structuredDiff('hello brave world', 'hello quiet world');
    assert.equal(diff.mode, 'text');
    assert.ok((diff.textLines || []).length > 0);
    const parts = wordDiff('hello brave world', 'hello quiet world');
    assert.ok(parts.some((p) => p.type === 'del' && p.text.includes('brave')));
    assert.ok(parts.some((p) => p.type === 'add' && p.text.includes('quiet')));
  });
});

describe('structuredDiff real vs volatile', () => {
  it('surfaces real field changes beside muted volatile ids', () => {
    const left = {
      moodLine: 'Match score 51%',
      vibeIndex: 82,
      item: { id: 'pack_en7vtr4w', label: 'Socks' },
    };
    const right = {
      moodLine: 'Match score 56%',
      vibeIndex: 70,
      item: { id: 'pack_xrn5yzy0', label: 'Socks' },
    };
    const diff = structuredDiff(left, right);
    assert.equal(diff.mode, 'structured');
    assert.ok(diff.summary.real >= 2);
    assert.ok(diff.summary.volatile >= 1);
    const mood = diff.changes.find((c) => c.path === 'moodLine');
    assert.ok(mood && !mood.volatile);
    const id = diff.changes.find((c) => c.path === 'item.id');
    assert.ok(id && id.volatile);
  });
});
