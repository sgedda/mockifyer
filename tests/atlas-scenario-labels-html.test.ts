import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  buildAtlasDocHtmlFiles,
  buildAtlasStepSummaryHtml,
  createEmptyAtlasDocMap,
  type NetworkEvent,
} from '@sgedda/mockifyer-core';

function hop(partial: Partial<NetworkEvent> & Pick<NetworkEvent, 'id' | 'scenario'>): NetworkEvent {
  return {
    timestamp: '2026-01-15T12:00:00.000Z',
    transport: 'app',
    method: 'GET',
    url: `https://api.example.com/${partial.id}`,
    path: `/${partial.id}`,
    status: 200,
    durationMs: 99.64200000000001,
    source: 'upstream',
    ...partial,
  };
}

describe('Atlas step/scenario labels in HTML', () => {
  it('buildAtlasStepSummaryHtml renders a static per-step table', () => {
    const html = buildAtlasStepSummaryHtml([
      hop({ id: 'a', scenario: 'Login', path: '/v1/session', method: 'POST' }),
      hop({ id: 'b', scenario: 'Login', path: '/v1/session', method: 'POST' }),
      hop({ id: 'c', scenario: 'Dashboard', path: '/v1/me', method: 'GET' }),
    ]);
    expect(html).toContain('atlas-step-summary');
    expect(html).toContain('<th>Step</th>');
    expect(html).toContain('Login');
    expect(html).toContain('Dashboard');
    expect(html).toContain('POST /v1/session');
    expect(html).toContain('GET /v1/me');
  });

  it('embeds scenario on slim events and shows step summary + rounded durations', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-scenario-'));
    const map = createEmptyAtlasDocMap('Scenario Labels');
    const events = [
      hop({ id: 'a', scenario: 'Login' }),
      hop({ id: 'b', scenario: 'Dashboard', durationMs: 1.234 }),
    ];
    const files = buildAtlasDocHtmlFiles(map, events);
    fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'index.html'), files['index.html'], 'utf8');

    const html = files['index.html'];
    expect(html).toContain('atlas-step-summary');
    expect(html).toContain('Login');
    expect(html).toContain('Dashboard');

    const dataMatch = html.match(/<script type="application\/json" id="atlas-data">([\s\S]*?)<\/script>/);
    expect(dataMatch).toBeTruthy();
    const payload = JSON.parse(dataMatch![1]) as { events: Array<{ scenario?: string }> };
    expect(payload.events.map((e) => e.scenario)).toEqual(['Login', 'Dashboard']);

    // Client formatter is present for display rounding
    expect(html).toContain('function formatDurationMs');
  });
});
