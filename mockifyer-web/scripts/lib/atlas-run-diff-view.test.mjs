/**
 * Unit tests for atlas-run-diff-view.mjs presentation helpers.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  apiChangeSignature,
  buildAtlasDiffPanelView,
  buildCompactStatusText,
  buildDiffHeadline,
  classifyCountDeltas,
  detectLikelyRenames,
  diffNeedsAttention,
  formatEndpointTitle,
  formatShortMonthDay,
  isMinorCountDelta,
  longestCommonFieldPrefix,
  mergeApiChangesAcrossHosts,
  mergeResponseAndGraphqlDiff,
  normalizeFieldPathForCompare,
  shortenHost,
  stripFieldPrefix,
  summarizeFieldChanges,
} from './atlas-run-diff-view.mjs';

describe('normalizeFieldPathForCompare + prefix helpers', () => {
  it('aligns response array paths with GraphQL selection paths', () => {
    assert.equal(
      normalizeFieldPathForCompare('data.travelerDashboard.trips[].startsAt'),
      'travelerDashboard.trips.startsAt'
    );
    assert.equal(
      normalizeFieldPathForCompare('travelerDashboard.trips.startsAt'),
      'travelerDashboard.trips.startsAt'
    );
  });

  it('finds the longest common field prefix and strips it for chips', () => {
    const paths = [
      'data.travelerDashboard.trips[].startDate',
      'data.travelerDashboard.trips[].startsAt',
      'data.travelerDashboard.trips[].weatherHint',
    ];
    assert.equal(longestCommonFieldPrefix(paths), 'data.travelerDashboard.trips[]');
    assert.equal(
      stripFieldPrefix('data.travelerDashboard.trips[].startsAt', 'data.travelerDashboard.trips[]'),
      'startsAt'
    );
  });
});

describe('shortenHost + formatEndpointTitle', () => {
  it('shortens loopback hosts and highlights GraphQL operations', () => {
    assert.equal(shortenHost('127.0.0.1:4200'), ':4200');
    assert.equal(shortenHost('localhost:4206'), ':4206');
    assert.equal(shortenHost('api.open-meteo.com'), 'api.open-meteo.com');
    const title = formatEndpointTitle('POST 127.0.0.1:4200/graphql#TravelerDashboard');
    assert.equal(title.method, 'POST');
    assert.equal(title.endpointLabel, ':4200/graphql');
    assert.equal(title.operationName, 'TravelerDashboard');
  });
});

describe('detectLikelyRenames + summarizeFieldChanges', () => {
  it('labels same-parent startDate/startsAt as a likely rename', () => {
    const { renames, remainingAdded, remainingRemoved } = detectLikelyRenames(
      ['trips[].startDate'],
      ['trips[].startsAt', 'trips[].weatherHint']
    );
    assert.equal(renames.length, 1);
    assert.equal(renames[0].fromLeaf, 'startDate');
    assert.equal(renames[0].toLeaf, 'startsAt');
    assert.deepEqual(remainingAdded, ['trips[].weatherHint']);
    assert.deepEqual(remainingRemoved, []);

    const summary = summarizeFieldChanges({
      added: [
        'data.travelerDashboard.trips[].startsAt',
        'data.travelerDashboard.trips[].weatherHint',
      ],
      removed: ['data.travelerDashboard.trips[].startDate'],
      typeChanged: [],
    });
    assert.equal(summary.prefix, 'data.travelerDashboard.trips[]');
    assert.equal(summary.multiParent, false);
    assert.match(summary.summary, /renamed startDate → startsAt \(likely\)/);
    assert.match(summary.summary, /added weatherHint/);
  });

  it('groups fields by parent when changes span trips[] and nextTrip', () => {
    const summary = summarizeFieldChanges({
      added: [
        'data.travelerDashboard.nextTrip.weatherHint',
        'data.travelerDashboard.trips[].startsAt',
        'data.travelerDashboard.trips[].weatherHint',
      ],
      removed: ['data.travelerDashboard.trips[].startDate'],
      typeChanged: [],
    });
    assert.equal(summary.prefix, 'data.travelerDashboard');
    assert.equal(summary.multiParent, true);
    assert.equal(summary.groups.length, 2);
    assert.match(summary.summary, /nextTrip: \+weatherHint/);
    assert.match(summary.summary, /trips\[\]:.*startDate → startsAt \(likely\)/);
    assert.match(summary.summary, /trips\[\]:.*\+weatherHint/);
    assert.ok(
      summary.remainingAdded.some((p) => p === 'nextTrip.weatherHint'),
      'nextTrip.weatherHint must not be dropped'
    );
  });
});

describe('mergeResponseAndGraphqlDiff', () => {
  it('dedupes matching response and graphql field lists', () => {
    const merged = mergeResponseAndGraphqlDiff({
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
    });
    assert.equal(merged.graphqlDiffers, false);
    assert.deepEqual(merged.graphqlOnly.added, []);
    assert.deepEqual(merged.fields.removed, ['data.trips[].startDate']);
    assert.ok(merged.fields.added.includes('data.trips[].weatherHint'));
  });

  it('keeps a query-selection note when GraphQL differs', () => {
    const merged = mergeResponseAndGraphqlDiff({
      response: {
        added: ['data.trips[].startsAt'],
        removed: ['data.trips[].startDate'],
        typeChanged: [],
      },
      request: { added: [], removed: [], typeChanged: [] },
      graphql: {
        added: ['trips.startsAt', 'trips.extraHint'],
        removed: ['trips.startDate'],
      },
    });
    assert.equal(merged.graphqlDiffers, true);
    assert.deepEqual(merged.graphqlOnly.added, ['trips.extraHint']);
  });
});

describe('mergeApiChangesAcrossHosts', () => {
  it('collapses identical field changes on different hosts', () => {
    const fieldDiff = {
      response: {
        added: ['data.trips[].startsAt'],
        removed: ['data.trips[].startDate'],
        typeChanged: [],
      },
      request: { added: [], removed: [], typeChanged: [] },
      graphql: {
        added: ['trips.startsAt'],
        removed: ['trips.startDate'],
      },
    };
    const a = {
      key: 'POST 127.0.0.1:4200/graphql#TravelerDashboard',
      changes: ['responseFields', 'graphqlSelection'],
      after: {
        key: 'POST 127.0.0.1:4200/graphql#TravelerDashboard',
        method: 'POST',
        host: '127.0.0.1:4200',
        path: '/graphql',
        operationName: 'TravelerDashboard',
      },
      fieldDiff,
    };
    const b = {
      ...a,
      key: 'POST 127.0.0.1:4206/graphql#TravelerDashboard',
      after: {
        ...a.after,
        key: 'POST 127.0.0.1:4206/graphql#TravelerDashboard',
        host: '127.0.0.1:4206',
      },
    };
    assert.equal(apiChangeSignature(a), apiChangeSignature(b));
    const merged = mergeApiChangesAcrossHosts([a, b]);
    assert.equal(merged.length, 1);
    assert.deepEqual(merged[0].hosts, ['127.0.0.1:4200', '127.0.0.1:4206']);
  });
});

describe('classifyCountDeltas', () => {
  it('treats small avgResponseTime jitter as minor', () => {
    assert.equal(
      isMinorCountDelta('avgResponseTime', { before: 261, after: 275, delta: 14 }),
      true
    );
    assert.equal(
      isMinorCountDelta('avgResponseTime', { before: 200, after: 500, delta: 300 }),
      false
    );
    const split = classifyCountDeltas({
      avgResponseTime: { before: 261, after: 275, delta: 14 },
      totalRequests: { before: 100, after: 180, delta: 80 },
    });
    assert.equal(split.minor.length, 1);
    assert.equal(split.minor[0][0], 'avgResponseTime');
    assert.equal(split.notable[0][0], 'totalRequests');
  });
});

describe('buildDiffHeadline + buildAtlasDiffPanelView', () => {
  it('builds a scannable headline and merges host-duplicate API cards', () => {
    const fieldDiff = {
      response: {
        added: ['data.travelerDashboard.trips[].startsAt', 'data.travelerDashboard.trips[].weatherHint'],
        removed: ['data.travelerDashboard.trips[].startDate'],
        typeChanged: [],
      },
      request: { added: [], removed: [], typeChanged: [] },
      graphql: {
        added: ['travelerDashboard.trips.startsAt', 'travelerDashboard.trips.weatherHint'],
        removed: ['travelerDashboard.trips.startDate'],
      },
    };
    const diff = {
      kind: 'changed',
      hasChanges: true,
      sections: {
        apiChanges: [
          {
            key: 'POST 127.0.0.1:4200/graphql#TravelerDashboard',
            changes: ['responseFields', 'graphqlSelection'],
            after: {
              method: 'POST',
              host: '127.0.0.1:4200',
              path: '/graphql',
              operationName: 'TravelerDashboard',
            },
            fieldDiff,
          },
          {
            key: 'POST 127.0.0.1:4206/graphql#TravelerDashboard',
            changes: ['responseFields', 'graphqlSelection'],
            after: {
              method: 'POST',
              host: '127.0.0.1:4206',
              path: '/graphql',
              operationName: 'TravelerDashboard',
            },
            fieldDiff,
          },
        ],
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
    };

    const headline = buildDiffHeadline(diff, { apiCardCount: 1, apiEndpointCount: 2 });
    assert.equal(headline.tone, 'issue');
    assert.equal(
      headline.text,
      '1 API change (2 endpoints) · no upstream issues · no latency changes'
    );

    const view = buildAtlasDiffPanelView(diff);
    assert.equal(view.apiCards.length, 1);
    assert.equal(view.apiEndpointCount, 2);
    assert.match(view.headline.text, /1 API change \(2 endpoints\)/);
    assert.match(view.apiCards[0].hostsLabel, /on 2 hosts/);
    assert.match(view.apiCards[0].summary.summary, /renamed startDate → startsAt/);
    assert.equal(view.topology.minorCounts.length, 1);
    assert.equal(view.topology.notableCounts.length, 0);
    assert.equal(diffNeedsAttention(diff, headline), true);
  });

  it('uses amber for latency-only and green for clean runs', () => {
    const latency = buildDiffHeadline({
      kind: 'changed',
      hasChanges: true,
      sections: {
        apiChanges: [],
        upstreamHealth: [],
        performance: [{ key: 'GET api.example.com/x', beforeMs: 10, afterMs: 40, deltaMs: 30 }],
        topology: {},
      },
    });
    assert.equal(latency.tone, 'warn');
    assert.equal(diffNeedsAttention({
      kind: 'changed',
      hasChanges: true,
      hasApiChanges: false,
      sections: { apiChanges: [], upstreamHealth: [], performance: [{}] },
    }, latency), false);

    const clean = buildDiffHeadline({
      kind: 'unchanged',
      hasChanges: false,
      sections: { apiChanges: [], upstreamHealth: [], performance: [] },
    });
    assert.equal(clean.tone, 'ok');
    assert.equal(formatShortMonthDay('2026-12-10T19:29:03.126Z'), 'Dec 10');
    const twoLatencyDiff = {
      kind: 'changed',
      hasChanges: true,
      from: { generatedAt: '2026-12-10T19:29:03.126Z' },
      sections: {
        apiChanges: [],
        upstreamHealth: [],
        performance: [{ key: 'a' }, { key: 'b' }],
      },
    };
    const twoLatencyHeadline = buildDiffHeadline(twoLatencyDiff);
    assert.equal(twoLatencyHeadline.tone, 'warn');
    assert.equal(
      buildCompactStatusText(twoLatencyDiff, twoLatencyHeadline),
      'vs Dec 10: no API changes · 2 latency changes'
    );
  });
});
