/**
 * Unit tests for atlas-body-shape.mjs
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildBodyShape,
  buildGraphqlShape,
  diffBodyShapes,
  diffGraphqlSelections,
  extractGraphqlSelectedFields,
  hashFieldMap,
  shapedEndpointKey,
} from './atlas-body-shape.mjs';
import { endpointKey } from './atlas-run-diff.mjs';

describe('buildBodyShape / diffBodyShapes', () => {
  it('records paths with types and omits secret keys / values', () => {
    const shape = buildBodyShape({
      trips: [
        {
          id: 'trip_1',
          startDate: '2026-11-12',
          apiKey: 'SUPER_SECRET',
          nested: { count: 3 },
        },
      ],
    });
    assert.ok(shape);
    assert.equal(shape.fields['trips[].id'], 'string');
    assert.equal(shape.fields['trips[].startDate'], 'string');
    assert.equal(shape.fields['trips[].nested.count'], 'number');
    assert.equal(shape.fields['trips[].apiKey'], undefined);
    assert.doesNotMatch(JSON.stringify(shape), /SUPER_SECRET|2026-11-12/);
    assert.equal(shape.hash, hashFieldMap(shape.fields));
  });

  it('shows rename as one removed + one added, and detects added fields', () => {
    const previous = buildBodyShape({
      trips: [{ id: '1', startDate: '2026-01-01', endDate: '2026-01-02' }],
    });
    const current = buildBodyShape({
      trips: [
        {
          id: '1',
          startsAt: '2026-01-01',
          endDate: '2026-01-02',
          weatherHint: 'pack a shell',
        },
      ],
    });
    const diff = diffBodyShapes(previous, current);
    assert.deepEqual(diff.removed, ['trips[].startDate']);
    assert.ok(diff.added.includes('trips[].startsAt'));
    assert.ok(diff.added.includes('trips[].weatherHint'));
    assert.equal(diff.typeChanged.length, 0);
    assert.equal(diff.hasChanges, true);
  });

  it('detects type changes', () => {
    const previous = buildBodyShape({ chaosScore: 12 });
    const current = buildBodyShape({ chaosScore: 'high' });
    const diff = diffBodyShapes(previous, current);
    assert.deepEqual(diff.typeChanged, [
      { path: 'chaosScore', before: 'number', after: 'string' },
    ]);
  });

  it('records Open-Meteo daily.time as daily.time[] (array of dates)', () => {
    const shape = buildBodyShape({
      daily: {
        time: ['2026-12-10', '2026-12-11'],
        temperature_2m_max: [8, 6],
      },
      current: { time: '2026-12-10T12:00', temperature_2m: 5 },
    });
    assert.equal(shape.fields['daily.time[]'], 'string');
    assert.equal(shape.fields['daily.time'], undefined);
    assert.equal(shape.fields['current.time'], 'string');
  });

  it('does not treat daily.time vs daily.time[] as a rename (scrub collapse)', () => {
    const previous = { fields: { 'daily.time': 'string', 'current.temperature_2m': 'number' } };
    const current = {
      fields: { 'daily.time[]': 'string', 'current.temperature_2m': 'number' },
    };
    const diff = diffBodyShapes(previous, current);
    assert.equal(diff.hasChanges, false);
    assert.deepEqual(diff.added, []);
    assert.deepEqual(diff.removed, []);
  });
});

describe('GraphQL selection shapes', () => {
  it('extracts operationName and selected field paths', () => {
    const query = `
      query Trips($userId: ID!) {
        trips(userId: $userId) {
          id
          startDate
          packingList { id label }
        }
      }
    `;
    const gql = buildGraphqlShape({ query, operationName: 'Trips' });
    assert.equal(gql.operationName, 'Trips');
    assert.ok(gql.selectedFields.includes('trips.id'));
    assert.ok(gql.selectedFields.includes('trips.startDate'));
    assert.ok(gql.selectedFields.includes('trips.packingList.id'));
    assert.ok(gql.selectedFieldsHash);
  });

  it('diffs GraphQL selection renames / additions', () => {
    const before = extractGraphqlSelectedFields(`
      query Trips { trips { id startDate endDate } }
    `);
    const after = extractGraphqlSelectedFields(`
      query Trips { trips { id startsAt endDate weatherHint } }
    `);
    const diff = diffGraphqlSelections(before, after);
    assert.deepEqual(diff.removed, ['trips.startDate']);
    assert.ok(diff.added.includes('trips.startsAt'));
    assert.ok(diff.added.includes('trips.weatherHint'));
  });

  it('keys GraphQL endpoints by operationName', () => {
    const key = shapedEndpointKey(
      'POST',
      '127.0.0.1:4200',
      '/graphql',
      'TravelerDashboard',
      endpointKey
    );
    assert.equal(key, 'POST 127.0.0.1:4200/graphql#TravelerDashboard');
  });
});
