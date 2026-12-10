/**
 * Unit tests for atlas-run-diff.mjs (Node test runner — Jest does not load scripts/*.mjs).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CHANGELOG_HISTORY_LIMIT,
  buildAtlasRunSnapshot,
  diffAtlasRunSnapshots,
  isNotableLatencyChange,
  mergeAtlasChangelog,
  renderAtlasChangesPanelHtml,
  scrubUrlSecrets,
  serializeDeterministicSnapshot,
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
          p50Ms: 120,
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
    assert.ok(changed.changes.includes('callCount'));
    assert.deepEqual(diff.countDeltas.totalRequests, { before: 100, after: 110, delta: 10 });
    assert.match(summarizeAtlasDiff(diff), /endpoint\(s\) added/);
  });

  it('ignores small latency jitter below thresholds', () => {
    assert.equal(isNotableLatencyChange(40, 50), false);
    assert.equal(isNotableLatencyChange(40, 100), true);
    assert.equal(isNotableLatencyChange(null, 100), false);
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
    assert.match(panel, /Added endpoints/);
    assert.match(panel, /extra\.example\.com\/x/);
    assert.match(panel, /atlas-diff-list added/);
    assert.match(panel, /Recent changes/);
    assert.match(panel, /Browse run history/);
    assert.match(panel, /Request \/ response review/);
  });
});
