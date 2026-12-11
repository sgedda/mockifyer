import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  approximateTestTrafficLinks,
  buildTestVideosManifest,
  injectTestsTabIntoAtlasHtml,
  renderTestRunsPanelHtml,
  stripTestsTabFromAtlasHtml,
} from './atlas-test-videos.mjs';

const sampleReport = {
  stats: { startTime: '2026-12-10T03:00:00.000Z', duration: 5000 },
  suites: [
    {
      specs: [
        {
          title: 'shows trips',
          file: 'tests/dashboard-gui.spec.ts',
          line: 10,
          tags: [],
          tests: [
            {
              projectName: 'gui',
              status: 'expected',
              annotations: [],
              results: [
                {
                  status: 'passed',
                  duration: 2000,
                  retry: 0,
                  attachments: [
                    { name: 'video', path: '/tmp/app.webm' },
                    { name: 'dashboard-video', path: '/tmp/dash.webm' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const atlasShell = `<!DOCTYPE html><html><head><style>.panel{display:none}.panel.active{display:block}</style></head><body>
<div id="atlas-app">
  <div class="tabs">
    <button type="button" class="active" data-view="architecture">Architecture</button>
    <button type="button" data-view="timeline">Timeline</button>
    <button type="button" data-view="data">Data</button>
  </div>
  <div class="layout">
    <div style="max-width: 100%;">
      <div id="view-architecture" class="panel active"></div>
      <div id="view-timeline" class="panel"></div>
      <div id="view-data" class="panel"><div id="data-content"></div></div>
      <div id="view-map" class="panel" style="display:none"></div>
      <aside id="hop-detail" class="detail"></aside>
    </div>
  </div>
</div>
</body></html>`;

describe('approximateTestTrafficLinks', () => {
  it('labels overlap as approximate', () => {
    const links = approximateTestTrafficLinks({
      runStartIso: '2026-12-10T03:00:00.000Z',
      tests: [{ startOffsetMs: 0, endOffsetMs: 3000 }],
      events: [
        {
          method: 'GET',
          url: 'https://api.example.com/trips',
          timestamp: '2026-12-10T03:00:01.000Z',
        },
        {
          method: 'GET',
          url: 'https://api.example.com/other',
          timestamp: '2026-12-10T04:00:00.000Z',
        },
      ],
    });
    assert.equal(links[0].linkQuality, 'approximate');
    assert.deepEqual(links[0].endpoints, ['GET api.example.com/trips']);
  });
});

describe('buildTestVideosManifest + Tests tab', () => {
  it('marks withheld videos and injects a compact Tests tab', () => {
    const manifest = buildTestVideosManifest({
      report: sampleReport,
      runId: '9002',
      releaseTag: 'atlas-run-2026-12-10-9002',
      releaseUrl: 'https://github.com/sgedda/mockifyer/releases/download/atlas-run-2026-12-10-9002',
      videoChecks: [
        {
          localPath: '/tmp/app.webm',
          assetName: '01-video-app.webm',
          check: { ok: true, withheld: false },
        },
        {
          localPath: '/tmp/dash.webm',
          assetName: '02-dashboard-video.webm',
          check: { ok: false, withheld: true, reason: 'secret-like content detected' },
        },
      ],
      events: [
        {
          method: 'GET',
          url: 'https://api.example.com/trips',
          timestamp: '2026-12-10T03:00:01.000Z',
        },
      ],
    });
    assert.equal(manifest.tests.length, 1);
    assert.equal(manifest.tests[0].videos[0].status, 'published');
    assert.equal(manifest.tests[0].videos[1].status, 'withheld');
    assert.ok(manifest.endpointsSeenInTests['GET api.example.com/trips']);

    const html = injectTestsTabIntoAtlasHtml(atlasShell, { manifest, sample: true });
    assert.match(html, /data-view="tests">Tests \(1\)/);
    assert.match(html, /id="view-tests"/);
    assert.match(html, /SAMPLE DATA/);
    assert.match(html, /atlas-test-row/);
    assert.match(html, /withheld/);
    assert.match(html, /atlas-video-host/);
    assert.doesNotMatch(html, /<video\b/);
    assert.match(html, /\.\/review\.html\?endpoint=/);
    assert.match(html, /data-atlas-tests-bootstrap/);

    const archived = injectTestsTabIntoAtlasHtml(stripTestsTabFromAtlasHtml(html), {
      manifest,
      pageKind: 'archived',
    });
    assert.match(archived, /\.\.\/\.\.\/review\.html\?endpoint=/);
    assert.equal((archived.match(/data-view="tests"/g) || []).length, 1);

    const panel = renderTestRunsPanelHtml({ manifest, sample: true });
    assert.match(panel, /Tests \(1\)/);
    assert.match(panel, /approximate/);
  });
});
