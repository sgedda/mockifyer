/**
 * Unit tests for atlas-run-diff.mjs (Node test runner — Jest does not load scripts/*.mjs).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CHANGELOG_HISTORY_LIMIT,
  FIELD_COMPARE_NEXT_RUN_NOTE,
  LATENCY_ABS_THRESHOLD_MS,
  LATENCY_REL_THRESHOLD,
  SHAPE_NOT_COMPARED_NO_SUCCESS,
  buildAtlasRunSnapshot,
  diffAtlasRunSnapshots,
  enrichSnapshotShapesFromExchange,
  groupFieldsByTopLevel,
  isNotableLatencyChange,
  mergeAtlasChangelog,
  normalizePathTemplate,
  pairEndpointKeys,
  renderAtlasChangesPanelHtml,
  renderAtlasStatusChipHtml,
  scrubUrlSecrets,
  serializeDeterministicSnapshot,
  snapshotHasFieldShapes,
  summarizeAtlasDiff,
} from './atlas-run-diff.mjs';

function sampleSnapshot(overrides = {}) {
  return {
    version: 1,
    scrubbed: true,
    generatedAt: '2026-12-01T03:00:00.000Z',
    runId: '111',
    runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/111',
    scenario: 'WanderWeird E2E Run',
    scenarios: ['WanderWeird E2E Run'],
    overview: {
      totalRequests: 100,
      observedEndpoints: 2,
      totalEndpoints: 2,
      avgResponseTime: 40,
      errorRate: 0,
    },
    hosts: ['api.example.com', 'cdn.example.com'],
    endpoints: [
      {
        key: 'GET api.example.com/v1/trips',
        method: 'GET',
        host: 'api.example.com',
        path: '/v1/trips',
        callCount: 10,
        statusMix: { '200': 10 },
        p50Ms: 40,
      },
      {
        key: 'GET cdn.example.com/assets/{hash}',
        method: 'GET',
        host: 'cdn.example.com',
        path: '/assets/{hash}',
        callCount: 5,
        statusMix: { '200': 5 },
        p50Ms: 20,
      },
    ],
    edges: [
      {
        from: 'GET api.example.com/v1/trips',
        to: 'GET cdn.example.com/assets/{hash}',
        count: 3,
      },
    ],
    counts: {
      totalRequests: 100,
      observedEndpoints: 2,
      totalEndpoints: 2,
      hosts: 2,
      edges: 1,
      avgResponseTime: 40,
      errorRate: 0,
    },
    ...overrides,
  };
}

describe('scrubUrlSecrets', () => {
  it('redacts apikey and URL userinfo', () => {
    assert.equal(
      scrubUrlSecrets('https://api.example.com/x?apikey=secret123&ok=1'),
      'https://api.example.com/x?apikey=<redacted>&ok=1'
    );
    assert.equal(
      scrubUrlSecrets('https://user:pass@api.example.com/x'),
      'https://<redacted>@api.example.com/x'
    );
  });
});

describe('serializeDeterministicSnapshot', () => {
  it('strips volatile fields so two runs with the same traffic match', () => {
    const events = [
      { method: 'GET', url: 'https://api.example.com/x', status: 200, durationMs: 10, requestId: 'a' },
    ];
    const a = serializeDeterministicSnapshot(
      buildAtlasRunSnapshot({ events, generatedAt: '2026-01-01T00:00:00.000Z', runId: '1' })
    );
    const b = serializeDeterministicSnapshot(
      buildAtlasRunSnapshot({ events, generatedAt: '2099-06-01T00:00:00.000Z', runId: '2' })
    );
    assert.equal(a, b);
  });
});

describe('buildAtlasRunSnapshot', () => {
  it('aggregates endpoints, hosts, edges, status mix, and p50 from events', () => {
    const snapshot = buildAtlasRunSnapshot({
      generatedAt: '2026-12-10T00:00:00.000Z',
      runId: '42',
      events: [
        {
          method: 'GET',
          url: 'https://api.example.com/users/123?token=abc',
          status: 200,
          durationMs: 30,
          requestId: 'r1',
        },
        {
          method: 'GET',
          url: 'https://api.example.com/users/456?token=xyz',
          status: 500,
          durationMs: 90,
          requestId: 'r2',
        },
        {
          method: 'GET',
          url: 'https://api.example.com/profile',
          status: 200,
          durationMs: 50,
          requestId: 'r3',
          parentRequestId: 'r1',
        },
      ],
      overview: { totalRequests: 3, observedEndpoints: 2, totalEndpoints: 2 },
      scenario: 'WanderWeird E2E Run',
    });

    assert.equal(snapshot.scrubbed, true);
    assert.deepEqual(snapshot.hosts, ['api.example.com']);
    assert.deepEqual(
      snapshot.endpoints.map((e) => e.key).sort(),
      ['GET api.example.com/profile', 'GET api.example.com/users/{id}']
    );
    const users = snapshot.endpoints.find((e) => e.key === 'GET api.example.com/users/{id}');
    assert.equal(users.callCount, 2);
    assert.deepEqual(users.statusMix, { '200': 1, '500': 1 });
    assert.equal(users.p50Ms, 30);
    assert.doesNotMatch(JSON.stringify(snapshot), /token=abc|token=xyz/);
    assert.deepEqual(snapshot.edges, [
      {
        from: 'GET api.example.com/users/{id}',
        to: 'GET api.example.com/profile',
        count: 1,
      },
    ]);
  });

  it('parses events from atlas-data script in HTML', () => {
    const html = `<!doctype html><script type="application/json" id="atlas-data">${JSON.stringify(
      {
        doc: { scenario: 'Demo' },
        arch: { overview: { totalRequests: 1, observedEndpoints: 1, totalEndpoints: 1 } },
        events: [
          {
            method: 'POST',
            url: 'https://gateway.example.com/graphql',
            status: 200,
            requestId: 'a',
            durationMs: 12,
          },
        ],
      }
    )}</script>`;
    const snapshot = buildAtlasRunSnapshot({ html, generatedAt: '2026-12-10T01:00:00.000Z' });
    assert.equal(snapshot.scenario, 'Demo');
    assert.equal(snapshot.endpoints[0].key, 'POST gateway.example.com/graphql');
    assert.equal(snapshot.counts.totalRequests, 1);
  });
});

describe('diffAtlasRunSnapshots', () => {
  it('reports no previous run to compare', () => {
    const current = sampleSnapshot({ generatedAt: '2026-12-10T03:00:00.000Z', runId: '222' });
    const diff = diffAtlasRunSnapshots(null, current);
    assert.equal(diff.kind, 'no_previous');
    assert.equal(diff.message, 'no previous run to compare');
    assert.equal(diff.hasChanges, false);
    assert.equal(summarizeAtlasDiff(diff), 'no previous run to compare');
  });

  it('reports no changes when snapshots match', () => {
    const snap = sampleSnapshot();
    const diff = diffAtlasRunSnapshots(snap, { ...snap, generatedAt: '2026-12-02T03:00:00.000Z' });
    assert.equal(diff.kind, 'unchanged');
    assert.equal(diff.message, 'no changes');
    assert.equal(diff.hasChanges, false);
    assert.equal(diff.hasApiChanges, false);
    assert.match(summarizeAtlasDiff(diff), /^No API changes/);
  });

  it('detects added/removed endpoints, hosts, edges, status and notable latency changes', () => {
    const previous = sampleSnapshot();
    const current = sampleSnapshot({
      generatedAt: '2026-12-09T03:00:00.000Z',
      runId: '222',
      runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/222',
      hosts: ['api.example.com', 'new.example.com'],
      endpoints: [
        {
          key: 'GET api.example.com/v1/trips',
          method: 'GET',
          host: 'api.example.com',
          path: '/v1/trips',
          callCount: 12,
          statusMix: { '200': 10, '500': 2 },
          p50Ms: 900,
        },
        {
          key: 'GET new.example.com/health',
          method: 'GET',
          host: 'new.example.com',
          path: '/health',
          callCount: 1,
          statusMix: { '200': 1 },
          p50Ms: 5,
        },
      ],
      edges: [
        {
          from: 'GET api.example.com/v1/trips',
          to: 'GET new.example.com/health',
          count: 1,
        },
      ],
      counts: {
        totalRequests: 110,
        observedEndpoints: 2,
        totalEndpoints: 2,
        hosts: 2,
        edges: 1,
        avgResponseTime: 55,
        errorRate: 0.02,
      },
    });

    const diff = diffAtlasRunSnapshots(previous, current);
    assert.equal(diff.kind, 'changed');
    assert.equal(diff.hasChanges, true);
    assert.deepEqual(
      diff.addedEndpoints.map((e) => e.key),
      ['GET new.example.com/health']
    );
    assert.deepEqual(
      diff.removedEndpoints.map((e) => e.key),
      ['GET cdn.example.com/assets/{hash}']
    );
    assert.deepEqual(diff.addedHosts, ['new.example.com']);
    assert.deepEqual(diff.removedHosts, ['cdn.example.com']);
    assert.equal(diff.removedEdges.length, 1);
    assert.equal(diff.addedEdges.length, 1);

    const changed = diff.changedEndpoints.find((c) => c.key === 'GET api.example.com/v1/trips');
    assert.ok(changed);
    assert.ok(changed.changes.includes('statusMix'));
    assert.ok(changed.changes.includes('p50Ms'));
    assert.ok(diff.sections.upstreamHealth.some((u) => u.key === 'GET api.example.com/v1/trips'));
    assert.ok(diff.sections.performance.some((p) => p.key === 'GET api.example.com/v1/trips'));
    assert.deepEqual(diff.countDeltas.totalRequests, { before: 100, after: 110, delta: 10 });
    assert.match(summarizeAtlasDiff(diff), /endpoint\(s\) added/);
    assert.match(summarizeAtlasDiff(diff), /No API changes/);
  });

  it('ignores small latency jitter below thresholds (defaults 200ms and 50%)', () => {
    assert.equal(LATENCY_ABS_THRESHOLD_MS, 200);
    assert.equal(LATENCY_REL_THRESHOLD, 0.5);
    assert.equal(isNotableLatencyChange(40, 50), false);
    assert.equal(isNotableLatencyChange(40, 100), false);
    assert.equal(isNotableLatencyChange(400, 650), true);
    assert.equal(isNotableLatencyChange(600, 10500), true);
    assert.equal(isNotableLatencyChange(null, 100), false);
    assert.equal(
      isNotableLatencyChange(40, 100, { absThresholdMs: 50, relThreshold: 0.25 }),
      true
    );
  });

  it('detects response field rename/add and GraphQL selection changes', () => {
    const previous = buildAtlasRunSnapshot({
      generatedAt: '2026-12-09T03:00:00.000Z',
      runId: 'prev',
      events: [
        {
          method: 'GET',
          url: 'https://127.0.0.1:4202/trips',
          status: 200,
          durationMs: 10,
          requestId: 't1',
          responseBodyPreview: JSON.stringify({
            trips: [{ id: '1', startDate: '2026-01-01', endDate: '2026-01-02' }],
          }),
        },
        {
          method: 'POST',
          url: 'https://127.0.0.1:4200/graphql',
          status: 200,
          durationMs: 20,
          requestId: 'g1',
          requestBodyPreview: JSON.stringify({
            operationName: 'Trips',
            query: 'query Trips { trips { id startDate endDate } }',
            variables: { userId: 'u1' },
          }),
          responseBodyPreview: JSON.stringify({
            data: { trips: [{ id: '1', startDate: '2026-01-01', endDate: '2026-01-02' }] },
          }),
        },
      ],
    });
    const current = buildAtlasRunSnapshot({
      generatedAt: '2026-12-10T03:00:00.000Z',
      runId: 'curr',
      events: [
        {
          method: 'GET',
          url: 'https://127.0.0.1:4202/trips',
          status: 200,
          durationMs: 10,
          requestId: 't1',
          responseBodyPreview: JSON.stringify({
            trips: [
              {
                id: '1',
                startsAt: '2026-01-01',
                endDate: '2026-01-02',
                weatherHint: 'pack a shell',
              },
            ],
          }),
        },
        {
          method: 'POST',
          url: 'https://127.0.0.1:4200/graphql',
          status: 200,
          durationMs: 20,
          requestId: 'g1',
          requestBodyPreview: JSON.stringify({
            operationName: 'Trips',
            query: 'query Trips { trips { id startsAt endDate weatherHint } }',
            variables: { userId: 'u1' },
          }),
          responseBodyPreview: JSON.stringify({
            data: {
              trips: [
                {
                  id: '1',
                  startsAt: '2026-01-01',
                  endDate: '2026-01-02',
                  weatherHint: 'pack a shell',
                },
              ],
            },
          }),
        },
      ],
    });

    assert.ok(snapshotHasFieldShapes(previous));
    assert.ok(snapshotHasFieldShapes(current));
    assert.equal(
      current.endpoints.find((e) => e.path === '/graphql')?.key,
      'POST 127.0.0.1:4200/graphql#Trips'
    );

    const diff = diffAtlasRunSnapshots(previous, current);
    assert.equal(diff.fieldCompare.available, true);
    assert.equal(diff.hasChanges, true);

    const trips = diff.changedEndpoints.find((c) => c.key === 'GET 127.0.0.1:4202/trips');
    assert.ok(trips);
    assert.ok(trips.changes.includes('responseFields'));
    assert.deepEqual(trips.fieldDiff.response.removed, ['trips[].startDate']);
    assert.ok(trips.fieldDiff.response.added.includes('trips[].startsAt'));
    assert.ok(trips.fieldDiff.response.added.includes('trips[].weatherHint'));

    const gql = diff.changedEndpoints.find(
      (c) => c.key === 'POST 127.0.0.1:4200/graphql#Trips'
    );
    assert.ok(gql);
    assert.ok(gql.changes.includes('graphqlSelection'));
    assert.ok(gql.changes.includes('responseFields'));
    assert.deepEqual(gql.fieldDiff.graphql.removed, ['trips.startDate']);
    assert.ok(gql.fieldDiff.graphql.added.includes('trips.startsAt'));
    assert.ok(gql.fieldDiff.graphql.added.includes('trips.weatherHint'));

    const panel = renderAtlasChangesPanelHtml({ diff, changelog: [] });
    assert.match(panel, /atlas-diff-details/);
    assert.match(panel, /\bopen\b/);
    assert.match(panel, /aria-expanded="true"/);
    assert.match(panel, /data-attention="1"/);
    assert.match(panel, /API change/);
    assert.match(panel, /startDate/);
    assert.match(panel, /startsAt/);
    assert.match(panel, /weatherHint/);
    assert.match(panel, /Full paths/);
    assert.match(panel, /trips\[\]\.startDate/);
    assert.match(panel, /renamed startDate → startsAt \(likely\)/);
    assert.doesNotMatch(panel, /pack a shell|2026-01-01/);
    // Matching response + GraphQL lists collapse — no separate query-selection note.
    assert.doesNotMatch(panel, /atlas-diff-query-note/);
  });

  it('notes missing baseline shapes when exchange backfill is unavailable', () => {
    const previous = sampleSnapshot();
    const current = sampleSnapshot({
      generatedAt: '2026-12-02T03:00:00.000Z',
      endpoints: previous.endpoints.map((e) => ({
        ...e,
        responseShape: {
          fields: { ok: 'boolean' },
          hash: 'abc',
        },
      })),
    });
    const diff = diffAtlasRunSnapshots(previous, current);
    assert.equal(diff.fieldCompare.available, false);
    assert.equal(diff.fieldCompare.note, FIELD_COMPARE_NEXT_RUN_NOTE);
    assert.match(summarizeAtlasDiff(diff), /field-level comparison starts from the next run|No API changes/);
    const panel = renderAtlasChangesPanelHtml({ diff, changelog: [] });
    assert.match(panel, /field-level comparison starts from the next run/);
  });

  it('maps unsuffixed GraphQL keys onto #OperationName keys when comparing', () => {
    const previous = buildAtlasRunSnapshot({
      generatedAt: '2026-12-09T03:00:00.000Z',
      events: [
        {
          method: 'POST',
          url: 'https://127.0.0.1:4200/graphql',
          status: 200,
          durationMs: 20,
          requestId: 'g1',
          // Intentionally omit operationName so key stays unsuffixed like pre-#626 archives.
          requestBodyPreview: JSON.stringify({
            query: 'query { trips { id } }',
            variables: {},
          }),
          responseBodyPreview: JSON.stringify({ data: { trips: [{ id: '1' }] } }),
        },
      ],
    });
    // Force unsuffixed key as archived before PR #626.
    previous.endpoints = previous.endpoints.map((e) => ({
      ...e,
      key: 'POST 127.0.0.1:4200/graphql',
      operationName: null,
      graphql: {
        operationName: 'TravelerDashboard',
        selectedFields: ['trips.id'],
        selectedFieldsHash: e.graphql?.selectedFieldsHash || 'x',
      },
    }));

    const current = buildAtlasRunSnapshot({
      generatedAt: '2026-12-10T03:00:00.000Z',
      events: [
        {
          method: 'POST',
          url: 'https://127.0.0.1:4200/graphql',
          status: 200,
          durationMs: 22,
          requestId: 'g1',
          requestBodyPreview: JSON.stringify({
            operationName: 'TravelerDashboard',
            query: 'query TravelerDashboard { trips { id } }',
            variables: {},
          }),
          responseBodyPreview: JSON.stringify({ data: { trips: [{ id: '1' }] } }),
        },
      ],
    });

    const pairs = pairEndpointKeys(previous.endpoints, current.endpoints);
    assert.ok(pairs.get('POST 127.0.0.1:4200/graphql#TravelerDashboard')?.before);
    const diff = diffAtlasRunSnapshots(previous, current);
    assert.equal(
      diff.addedEndpoints.some((e) => e.key.includes('graphql')),
      false
    );
    assert.equal(
      diff.removedEndpoints.some((e) => e.key.includes('graphql')),
      false
    );
  });

  it('does not treat upstream 503 error-body field loss as API removals', () => {
    const previous = {
      ...sampleSnapshot({
        hosts: ['127.0.0.1:4203', 'api.open-meteo.com', 'api.frankfurter.app'],
        endpoints: [
          {
            key: 'GET 127.0.0.1:4203/discover',
            method: 'GET',
            host: '127.0.0.1:4203',
            path: '/discover',
            callCount: 3,
            statusMix: { '200': 3 },
            p50Ms: 400,
            responseShape: {
              fields: {
                'weather.current.temperature_2m': 'number',
                'weather.daily.time[]': 'string',
                'currency.base': 'string',
                'currency.tip': 'string',
              },
              hash: 'prev',
            },
          },
          {
            key: 'GET api.open-meteo.com/v1/forecast',
            method: 'GET',
            host: 'api.open-meteo.com',
            path: '/v1/forecast',
            callCount: 3,
            statusMix: { '200': 3 },
            p50Ms: 5,
            responseShape: {
              fields: { 'daily.time[]': 'string', 'current.temperature_2m': 'number' },
              hash: 'om',
            },
          },
          {
            key: 'GET api.frankfurter.app/latest',
            method: 'GET',
            host: 'api.frankfurter.app',
            path: '/latest',
            callCount: 2,
            statusMix: { '200': 2 },
            p50Ms: 80,
            responseShape: { fields: { base: 'string', rates: 'object' }, hash: 'fx' },
          },
        ],
        edges: [
          {
            from: 'GET 127.0.0.1:4203/discover',
            to: 'GET api.open-meteo.com/v1/forecast',
            count: 3,
          },
          {
            from: 'GET 127.0.0.1:4203/discover',
            to: 'GET api.frankfurter.app/latest',
            count: 2,
          },
        ],
      }),
    };

    const current = {
      ...previous,
      generatedAt: '2026-12-10T04:00:00.000Z',
      runId: 'curr',
      hosts: ['127.0.0.1:4203', 'api.open-meteo.com'],
      endpoints: [
        {
          key: 'GET 127.0.0.1:4203/discover',
          method: 'GET',
          host: '127.0.0.1:4203',
          path: '/discover',
          callCount: 3,
          statusMix: { '200': 3 },
          p50Ms: 450,
          responseShape: {
            fields: {
              'weather.error': 'string',
              'weather.source': 'string',
              'currency.error': 'string',
            },
            hash: 'curr',
          },
        },
        {
          key: 'GET api.open-meteo.com/v1/forecast',
          method: 'GET',
          host: 'api.open-meteo.com',
          path: '/v1/forecast',
          callCount: 3,
          statusMix: { '200': 1, '503': 2 },
          p50Ms: 5,
          // 2xx-only shape still has the schema — no API field rename.
          responseShape: {
            fields: { 'daily.time[]': 'string', 'current.temperature_2m': 'number' },
            hash: 'om',
          },
        },
      ],
      edges: [
        {
          from: 'GET 127.0.0.1:4203/discover',
          to: 'GET api.open-meteo.com/v1/forecast',
          count: 3,
        },
      ],
    };

    const diff = diffAtlasRunSnapshots(previous, current);
    assert.equal(diff.hasApiChanges, false);
    assert.equal(diff.sections.apiChanges.length, 0);
    assert.match(summarizeAtlasDiff(diff), /No API changes/);

    const impact = diff.sections.upstreamHealth.find(
      (u) => u.kind === 'downstream_impact' && u.key === 'GET 127.0.0.1:4203/discover'
    );
    assert.ok(impact, 'expected downstream impact item');
    assert.match(impact.summary, /currency and weather data missing|weather and currency data missing/i);
    assert.match(impact.summary, /open-meteo/i);
    assert.match(impact.summary, /frankfurter/i);
    assert.ok(impact.errorSymptoms.includes('weather.error'));
    assert.ok(impact.missingGroups.some((g) => g.topLevel === 'weather'));
    assert.ok(impact.missingGroups.some((g) => g.topLevel === 'currency'));

    const panel = renderAtlasChangesPanelHtml({ diff, changelog: [] });
    assert.match(panel, /No API changes/);
    assert.match(panel, /Upstream health/);
    assert.match(panel, /weather\.\*/);
    assert.match(panel, /cause/i);
    assert.doesNotMatch(panel, /−weather\.current\.temperature_2m/);
  });

  it('flags a real response field rename between two successful responses as an API change', () => {
    const previous = buildAtlasRunSnapshot({
      generatedAt: '2026-12-09T03:00:00.000Z',
      events: [
        {
          method: 'GET',
          url: 'https://127.0.0.1:4202/trips',
          status: 200,
          durationMs: 10,
          requestId: 't1',
          responseBodyPreview: JSON.stringify({ trips: [{ id: '1', startDate: '2026-01-01' }] }),
        },
      ],
    });
    const current = buildAtlasRunSnapshot({
      generatedAt: '2026-12-10T03:00:00.000Z',
      events: [
        {
          method: 'GET',
          url: 'https://127.0.0.1:4202/trips',
          status: 200,
          durationMs: 10,
          requestId: 't1',
          responseBodyPreview: JSON.stringify({ trips: [{ id: '1', startsAt: '2026-01-01' }] }),
        },
      ],
    });
    const diff = diffAtlasRunSnapshots(previous, current);
    assert.equal(diff.hasApiChanges, true);
    const api = diff.sections.apiChanges.find((c) => c.key === 'GET 127.0.0.1:4202/trips');
    assert.ok(api);
    assert.deepEqual(api.fieldDiff.response.removed, ['trips[].startDate']);
    assert.ok(api.fieldDiff.response.added.includes('trips[].startsAt'));
  });

  it('skips shape compare when either side has no 2xx sample', () => {
    const previous = sampleSnapshot({
      endpoints: [
        {
          key: 'GET api.open-meteo.com/v1/forecast',
          method: 'GET',
          host: 'api.open-meteo.com',
          path: '/v1/forecast',
          callCount: 2,
          statusMix: { '200': 2 },
          p50Ms: 5,
          responseShape: {
            fields: { 'daily.time[]': 'string' },
            hash: 'a',
          },
        },
      ],
      hosts: ['api.open-meteo.com'],
    });
    const current = sampleSnapshot({
      generatedAt: '2026-12-10T03:00:00.000Z',
      endpoints: [
        {
          key: 'GET api.open-meteo.com/v1/forecast',
          method: 'GET',
          host: 'api.open-meteo.com',
          path: '/v1/forecast',
          callCount: 2,
          statusMix: { '503': 2 },
          p50Ms: 5,
          responseShape: {
            fields: { error: 'string' },
            hash: 'b',
          },
        },
      ],
      hosts: ['api.open-meteo.com'],
    });
    const diff = diffAtlasRunSnapshots(previous, current);
    // Prefer upstream health over dumping error-body fields as API removals.
    assert.equal(diff.hasApiChanges, false);
    assert.ok(diff.sections.upstreamHealth.some((u) => u.key.includes('open-meteo')));
    assert.ok(
      !diff.sections.apiChanges.some(
        (c) => c.fieldDiff?.response?.removed?.includes('daily.time[]')
      )
    );
    const om = diff.sections.upstreamHealth.find((u) => u.key.includes('open-meteo'));
    assert.equal(om?.shapeNote, SHAPE_NOT_COMPARED_NO_SUCCESS);
  });

  it('normalises apicountries path segments and groups fields by top-level key', () => {
    assert.equal(
      normalizePathTemplate('/countries/name/united%20kingdom'),
      '/countries/name/{country}'
    );
    assert.equal(normalizePathTemplate('/countries/name/portugal'), '/countries/name/{country}');
    const groups = groupFieldsByTopLevel([
      'weather.daily.time[]',
      'weather.error',
      'currency.base',
    ]);
    assert.deepEqual([...groups.keys()], ['currency', 'weather']);
    assert.equal(groups.get('weather').length, 2);
  });

  it('backfills shapes from archived exchange requests.json', () => {
    const previous = sampleSnapshot({
      endpoints: [
        {
          key: 'GET api.example.com/v1/trips',
          method: 'GET',
          host: 'api.example.com',
          path: '/v1/trips',
          callCount: 10,
          statusMix: { '200': 10 },
          p50Ms: 40,
        },
        {
          key: 'POST gateway.example.com/graphql',
          method: 'POST',
          host: 'gateway.example.com',
          path: '/graphql',
          callCount: 1,
          statusMix: { '200': 1 },
          p50Ms: 12,
        },
      ],
    });
    assert.equal(snapshotHasFieldShapes(previous), false);

    const exchange = {
      version: 1,
      scrubbed: true,
      kind: 'exchange',
      endpoints: [
        {
          key: 'GET api.example.com/v1/trips',
          method: 'GET',
          host: 'api.example.com',
          path: '/v1/trips',
          variants: [
            {
              request: { body: 'body not captured' },
              response: {
                status: 200,
                body: { trips: [{ id: '1', startDate: '2026-01-01' }] },
              },
            },
          ],
        },
        {
          key: 'POST gateway.example.com/graphql',
          method: 'POST',
          host: 'gateway.example.com',
          path: '/graphql',
          variants: [
            {
              request: {
                body: {
                  operationName: 'Trips',
                  query: 'query Trips { trips { id startDate } }',
                  variables: { userId: 'u1' },
                },
              },
              response: {
                status: 200,
                body: { data: { trips: [{ id: '1', startDate: '2026-01-01' }] } },
              },
            },
          ],
        },
      ],
    };

    const { snapshot: enriched, enriched: didEnrich, note } = enrichSnapshotShapesFromExchange(
      previous,
      exchange
    );
    assert.equal(didEnrich, true);
    assert.equal(note, null);
    assert.ok(snapshotHasFieldShapes(enriched));
    const trips = enriched.endpoints.find((e) => e.key === 'GET api.example.com/v1/trips');
    assert.equal(trips.responseShape.fields['trips[].startDate'], 'string');
    const gql = enriched.endpoints.find(
      (e) => e.key === 'POST gateway.example.com/graphql#Trips'
    );
    assert.ok(gql);
    assert.ok(gql.graphql.selectedFields.includes('trips.startDate'));
  });
});

describe('mergeAtlasChangelog + panel', () => {
  it('keeps only the newest N entries', () => {
    const history = Array.from({ length: 20 }, (_, i) => ({
      generatedAt: `2026-11-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
      summary: `entry-${i}`,
    }));
    const merged = mergeAtlasChangelog(history, {
      generatedAt: '2026-12-10T00:00:00.000Z',
      summary: 'newest',
    });
    assert.equal(merged.length, CHANGELOG_HISTORY_LIMIT);
    assert.equal(merged[0].summary, 'newest');
  });

  it('renders empty and changed panels', () => {
    const empty = renderAtlasChangesPanelHtml({
      diff: diffAtlasRunSnapshots(null, sampleSnapshot()),
      changelog: [],
    });
    assert.match(empty, /no previous run to compare/);
    assert.match(empty, /atlas-run-diff/);

    const previous = sampleSnapshot();
    const current = sampleSnapshot({
      hosts: ['api.example.com', 'extra.example.com'],
      endpoints: [
        ...previous.endpoints,
        {
          key: 'GET extra.example.com/x',
          method: 'GET',
          host: 'extra.example.com',
          path: '/x',
          callCount: 1,
          statusMix: { '200': 1 },
          p50Ms: 1,
        },
      ],
      counts: { ...previous.counts, hosts: 3, observedEndpoints: 3, totalEndpoints: 3 },
    });
    const panel = renderAtlasChangesPanelHtml({
      diff: diffAtlasRunSnapshots(previous, current),
      changelog: [{ generatedAt: '2026-12-09T00:00:00.000Z', summary: '1 endpoint(s) added' }],
    });
    assert.match(panel, /atlas-diff-details/);
    assert.match(panel, /No API changes/);
    assert.match(panel, /Topology/);
    assert.match(panel, /Added endpoints/);
    assert.match(panel, /extra\.example\.com\/x/);
    assert.match(panel, /atlas-diff-list added/);
    assert.match(panel, /Recent changes/);
    assert.match(panel, />History</);
    assert.match(panel, />Review</);
    assert.match(panel, /atlas-diff-footer/);
    // Topology-only (no API / upstream) stays collapsed by default.
    assert.doesNotMatch(panel, /data-attention="1"/);
    assert.match(panel, /aria-expanded="false"/);
    assert.doesNotMatch(panel, /<details class="atlas-diff-details" open>/);
  });

  it('collapses duplicate GraphQL hosts and hides trivial avgResponseTime in the panel', () => {
    const fieldDiff = {
      response: {
        added: ['data.trips[].startsAt', 'data.trips[].weatherHint'],
        removed: ['data.trips[].startDate'],
        typeChanged: [],
      },
      request: { added: [], removed: [], typeChanged: [] },
      graphql: {
        added: ['trips.startsAt', 'trips.weatherHint'],
        removed: ['trips.startDate'],
      },
    };
    const mkChange = (host) => ({
      key: `POST ${host}/graphql#TravelerDashboard`,
      changes: ['responseFields', 'graphqlSelection'],
      before: {
        key: `POST ${host}/graphql#TravelerDashboard`,
        method: 'POST',
        host,
        path: '/graphql',
        operationName: 'TravelerDashboard',
        callCount: 1,
        statusMix: { '200': 1 },
        p50Ms: 20,
      },
      after: {
        key: `POST ${host}/graphql#TravelerDashboard`,
        method: 'POST',
        host,
        path: '/graphql',
        operationName: 'TravelerDashboard',
        callCount: 1,
        statusMix: { '200': 1 },
        p50Ms: 22,
      },
      fieldDiff,
    });
    const diff = {
      version: 2,
      kind: 'changed',
      hasChanges: true,
      hasApiChanges: true,
      from: { generatedAt: '2026-12-09T03:00:00.000Z', runUrl: 'https://example.test/prev' },
      to: { generatedAt: '2026-12-10T03:00:00.000Z' },
      sections: {
        apiChanges: [mkChange('127.0.0.1:4200'), mkChange('127.0.0.1:4206')],
        upstreamHealth: [],
        performance: [],
        topology: {
          addedEndpoints: [],
          removedEndpoints: [],
          addedHosts: [],
          removedHosts: [],
          addedEdges: [],
          removedEdges: [],
          countDeltas: {
            avgResponseTime: { before: 261, after: 275, delta: 14 },
          },
        },
      },
      fieldCompare: { available: true, note: null },
    };
    const panel = renderAtlasChangesPanelHtml({ diff, changelog: [] });
    const chip = renderAtlasStatusChipHtml({ diff });
    assert.match(chip, /1 API change \(2 endpoints\)/);
    assert.match(chip, /data-tone="issue"/);
    assert.match(panel, /<details class="atlas-diff-details" open>/);
    assert.match(panel, /on 2 hosts \(:4200, :4206\)/);
    assert.match(panel, /TravelerDashboard/);
    assert.match(panel, /renamed startDate → startsAt \(likely\)/);
    assert.match(panel, /Minor count changes/);
    assert.equal((panel.match(/atlas-diff-card"/g) || []).length, 1);
  });

  it('keeps latency-only details collapsed with an amber status chip', () => {
    const diff = {
      version: 2,
      kind: 'changed',
      hasChanges: true,
      hasApiChanges: false,
      from: { generatedAt: '2026-12-10T19:29:03.126Z' },
      to: { generatedAt: '2026-12-11T13:31:04.762Z' },
      sections: {
        apiChanges: [],
        upstreamHealth: [],
        performance: [
          { key: 'GET a', beforeMs: 400, afterMs: 200, deltaMs: -200 },
          { key: 'GET b', beforeMs: 400, afterMs: 150, deltaMs: -250 },
        ],
        topology: {
          addedEndpoints: [],
          removedEndpoints: [],
          addedHosts: [],
          removedHosts: [],
          addedEdges: [],
          removedEdges: [],
          countDeltas: {},
        },
      },
      fieldCompare: { available: true, note: null },
    };
    const panel = renderAtlasChangesPanelHtml({ diff, changelog: [] });
    const chip = renderAtlasStatusChipHtml({ diff });
    assert.match(chip, /vs Dec 10: no API changes · 2 latency changes/);
    assert.match(chip, /data-tone="warn"/);
    assert.match(panel, /data-attention="0"/);
    assert.match(panel, /aria-expanded="false"/);
    assert.doesNotMatch(panel, /<details class="atlas-diff-details" open>/);
    assert.match(panel, /Performance/);
  });
});
