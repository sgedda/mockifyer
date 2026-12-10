import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  approximateTestTrafficLinks,
  buildTestVideosManifest,
  renderTestRunsPanelHtml,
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

describe('buildTestVideosManifest + panel', () => {
  it('marks withheld videos and renders sample panel', () => {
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

    const html = renderTestRunsPanelHtml({ manifest, sample: true });
    assert.match(html, /SAMPLE DATA/);
    assert.match(html, /Test runs/);
    assert.match(html, /withheld/);
    assert.match(html, /preload="none"/);
    assert.match(html, /approximate/);
  });
});
