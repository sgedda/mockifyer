import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ATLAS_PLATFORMS,
  resolveAtlasPlatform,
  renderPlatformSwitchHtml,
} from './atlas-platform.mjs';
import { archivePreparedPackage, formatHistoryCommitMessage } from './atlas-history.mjs';
import { buildProvenanceWrapperHtml } from './prepare-public-wanderweird-atlas.mjs';
import {
  extractTestRunsFromPlaywrightReport,
  renderTestRunsPanelHtml,
} from './atlas-test-videos.mjs';
import fs from 'fs';
import os from 'os';
import path from 'path';

describe('atlas-platform', () => {
  it('resolves web and android keys', () => {
    assert.equal(resolveAtlasPlatform('web').historyKey, 'wanderweird');
    assert.equal(resolveAtlasPlatform('android').historyKey, 'wanderweird-android');
    assert.equal(resolveAtlasPlatform('native').publicPath, '/atlas/wanderweird/android/');
    assert.equal(ATLAS_PLATFORMS.android.releaseTagPrefix, 'atlas-run-android');
  });

  it('renders Web | Android switch with active state', () => {
    const web = renderPlatformSwitchHtml({ platform: ATLAS_PLATFORMS.web });
    assert.match(web, /aria-current="page">Web</);
    assert.match(web, /href="\/atlas\/wanderweird\/android\/">Android</);
    const android = renderPlatformSwitchHtml({
      platform: ATLAS_PLATFORMS.android,
      sample: true,
    });
    assert.match(android, /aria-current="page">Android</);
    assert.match(android, /SAMPLE DATA/);
  });
});

describe('provenance wrapper platform', () => {
  it('labels Android badge and switch', () => {
    const html = buildProvenanceWrapperHtml({
      totalRequests: 12,
      observedEndpoints: 3,
      runDate: '2026-12-10',
      platform: 'android',
    });
    assert.match(html, /Android E2E/);
    assert.match(html, /atlas-platform-switch/);
    assert.match(html, /canonical" href="https:\/\/mockifyer\.dev\/atlas\/wanderweird\/android"/);
  });
});

describe('device-video attachments', () => {
  it('maps device-video to app role', () => {
    const runs = extractTestRunsFromPlaywrightReport({
      suites: [
        {
          specs: [
            {
              title: 'native discover',
              file: 'tests/android-gui.spec.ts',
              tests: [
                {
                  projectName: 'android',
                  status: 'expected',
                  results: [
                    {
                      status: 'passed',
                      duration: 1000,
                      attachments: [
                        { name: 'device-video', path: '/tmp/device.mp4' },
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
    });
    assert.equal(runs[0].appVideo, '/tmp/device.mp4');
    assert.equal(runs[0].dashboardVideo, '/tmp/dash.webm');
  });
});

describe('test runs panel Android label', () => {
  it('shows Android pill and review base', () => {
    const html = renderTestRunsPanelHtml({
      platform: 'android',
      manifest: {
        platform: 'android',
        tests: [
          {
            id: 't0',
            title: 'body edit',
            project: 'android',
            status: 'passed',
            durationMs: 1200,
            platform: 'android',
            platformLabel: 'Android',
            videos: [],
            traffic: { quality: 'approximate', endpoints: ['GET api.example.com/x'] },
          },
        ],
      },
    });
    assert.match(html, />Android</);
    assert.match(html, /Android · android ·/);
    assert.match(html, /\/atlas\/wanderweird\/android\/review\.html\?endpoint=/);
  });
});

describe('archivePreparedPackage android history key', () => {
  it('writes under wanderweird-android/ without touching wanderweird/', () => {
    const pkg = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-android-pkg-'));
    const history = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-hist-'));
    const html = `<!DOCTYPE html><html><body>
<script type="application/json" id="atlas-data">${JSON.stringify({
      events: [
        {
          method: 'GET',
          url: 'https://api.example.com/trips',
          status: 200,
          durationMs: 10,
          requestId: 'r1',
        },
      ],
      arch: { overview: { totalRequests: 1, observedEndpoints: 1, totalEndpoints: 1 } },
    })}</script>
</body></html>`;
    fs.writeFileSync(path.join(pkg, 'atlas.html'), html);
    fs.writeFileSync(path.join(pkg, 'bodies-search.json'), '{}\n');
    fs.writeFileSync(
      path.join(pkg, 'index.html'),
      `<!DOCTYPE html><html><head><style></style></head><body>
<header class="banner" id="atlas-origin-banner">banner</header>
<iframe src="./atlas.html"></iframe></body></html>`
    );
    fs.writeFileSync(path.join(pkg, 'manifest.json'), JSON.stringify({ scrubbed: true }) + '\n');

    // Pre-seed a web tree that must stay untouched.
    fs.mkdirSync(path.join(history, 'wanderweird'), { recursive: true });
    fs.writeFileSync(
      path.join(history, 'wanderweird', 'index.json'),
      JSON.stringify({ version: 1, scrubbed: true, runs: [{ id: 'web-only' }] })
    );

    const result = archivePreparedPackage({
      packageDir: pkg,
      historyRoot: history,
      platform: 'android',
      runId: '42',
      generatedAt: '2026-12-10T12:00:00.000Z',
    });
    assert.equal(result.historyKey, 'wanderweird-android');
    assert.ok(fs.existsSync(path.join(history, 'wanderweird-android', 'index.json')));
    assert.ok(
      fs.existsSync(path.join(history, 'wanderweird-android', 'runs', result.runDirName, 'index.html'))
    );
    const webIndex = JSON.parse(
      fs.readFileSync(path.join(history, 'wanderweird', 'index.json'), 'utf8')
    );
    assert.equal(webIndex.runs[0].id, 'web-only');
    assert.match(formatHistoryCommitMessage(result.entry), /^atlas android /);
  });
});
