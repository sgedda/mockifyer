/**
 * Unit tests for atlas-history.mjs
 */
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it } from 'node:test';
import {
  archivePreparedPackage,
  computeRunContentHash,
  formatHistoryCommitMessage,
  formatRunDirName,
  gunzipBuffer,
  injectArchivedRunBanner,
  readArchivedFile,
  serializeDeterministicSnapshot,
  writeRunArchive,
} from './atlas-history.mjs';
import { buildAtlasRunSnapshot } from './atlas-run-diff.mjs';

function makeTempPackage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-pkg-'));
  const html = `<!DOCTYPE html><html><head></head><body>
<script type="application/json" id="atlas-data">${JSON.stringify({
    events: [
      {
        method: 'GET',
        url: 'https://api.example.com/trips?apikey=SHOULD_NOT_LEAK',
        status: 200,
        durationMs: 40,
        requestId: 'r1',
        responseBodyPreview: '{"ok":true,"token":"SHOULD_NOT_LEAK"}',
      },
    ],
    arch: { overview: { totalRequests: 1, observedEndpoints: 1, totalEndpoints: 1 } },
    doc: { scenario: 'test' },
  })}</script>
</body></html>`;
  fs.writeFileSync(path.join(dir, 'atlas.html'), html);
  fs.writeFileSync(path.join(dir, 'bodies-search.json'), '{}\n');
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    `<!DOCTYPE html><html><head><style></style></head><body>
<header class="banner" id="atlas-origin-banner">banner</header>
<iframe src="./atlas.html"></iframe>
</body></html>`
  );
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ scrubbed: true }) + '\n');
  return dir;
}

describe('serializeDeterministicSnapshot', () => {
  it('omits generatedAt/runId/runUrl and is stable', () => {
    const events = [
      { method: 'GET', url: 'https://api.example.com/a', status: 200, durationMs: 10, requestId: '1' },
    ];
    const a = serializeDeterministicSnapshot(
      buildAtlasRunSnapshot({ events, generatedAt: '2026-01-01T00:00:00.000Z', runId: '1', runUrl: 'u1' })
    );
    const b = serializeDeterministicSnapshot(
      buildAtlasRunSnapshot({ events, generatedAt: '2099-01-01T00:00:00.000Z', runId: '2', runUrl: 'u2' })
    );
    assert.equal(a, b);
    assert.ok(!a.includes('generatedAt'));
    assert.ok(!a.includes('"runId"'));
  });
});

describe('injectArchivedRunBanner', () => {
  it('injects banner after provenance header without touching atlas iframe src', () => {
    const html = `<!DOCTYPE html><html><head><style>x{}</style></head><body>
<header class="banner" id="atlas-origin-banner">ok</header>
<iframe src="./atlas.html"></iframe></body></html>`;
    const out = injectArchivedRunBanner(html, {
      date: '2026-12-10',
      runId: '42',
      runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/42',
    });
    assert.ok(out.includes('id="atlas-archive-banner"'));
    assert.ok(out.includes('Archived Atlas from'));
    assert.ok(out.includes('View latest'));
    assert.ok(out.includes('href="../../"'));
    assert.ok(out.includes('src="./atlas.html"'));
    assert.ok(
      out.indexOf('id="atlas-origin-banner"') < out.indexOf('id="atlas-archive-banner"')
    );
  });
});

describe('writeRunArchive + readArchivedFile', () => {
  it('stores atlas.html gzipped and serves decompressed content', () => {
    const pkg = makeTempPackage();
    const history = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-hist-'));
    const snapshot = buildAtlasRunSnapshot({
      html: fs.readFileSync(path.join(pkg, 'atlas.html'), 'utf8'),
      runId: '7',
      generatedAt: '2026-12-10T03:00:00.000Z',
    });
    const hash = computeRunContentHash({
      atlasHtml: fs.readFileSync(path.join(pkg, 'atlas.html')),
      bodiesSearch: fs.readFileSync(path.join(pkg, 'bodies-search.json')),
      snapshot,
    });
    const runDir = path.join(history, 'wanderweird', 'runs', formatRunDirName('2026-12-10', '7'));
    writeRunArchive({
      packageDir: pkg,
      archiveRunDir: runDir,
      snapshot,
      contentHash: hash,
      injectBanner: true,
    });
    assert.ok(fs.existsSync(path.join(runDir, 'atlas.html.gz')));
    assert.ok(!fs.existsSync(path.join(runDir, 'atlas.html')));
    const file = readArchivedFile(runDir, 'atlas.html');
    assert.ok(file);
    assert.equal(file.contentType, 'text/html; charset=utf-8');
    assert.ok(file.body.toString('utf8').includes('atlas-data'));
    const wrapper = readArchivedFile(runDir, 'index.html');
    assert.ok(wrapper.body.toString('utf8').includes('atlas-archive-banner'));
    // Round-trip gzip helper
    const raw = fs.readFileSync(path.join(runDir, 'atlas.html.gz'));
    assert.ok(gunzipBuffer(raw).length > 0);
  });
});

describe('archivePreparedPackage', () => {
  it('skips re-archiving when content hash matches previous', () => {
    const pkg = makeTempPackage();
    const history = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-hist-'));
    const first = archivePreparedPackage({
      packageDir: pkg,
      historyRoot: history,
      runId: '100',
      runUrl: 'https://example.test/100',
      generatedAt: '2026-12-09T03:00:00.000Z',
    });
    assert.equal(first.identical, false);
    assert.ok(fs.existsSync(path.join(history, 'wanderweird', 'runs', first.runDirName, 'atlas.html.gz')));

    const second = archivePreparedPackage({
      packageDir: pkg,
      historyRoot: history,
      runId: '101',
      runUrl: 'https://example.test/101',
      generatedAt: '2026-12-10T03:00:00.000Z',
    });
    assert.equal(second.identical, true);
    assert.equal(second.summary, 'unchanged');
    assert.ok(!fs.existsSync(path.join(history, 'wanderweird', 'runs', second.runDirName)));
    const index = JSON.parse(fs.readFileSync(path.join(history, 'wanderweird', 'index.json'), 'utf8'));
    assert.equal(index.runs[0].identicalToPrevious, true);
    assert.equal(index.runs.length, 2);
  });

  it('does not leak planted secrets into archived snapshot/requests', () => {
    const pkg = makeTempPackage();
    const history = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-hist-'));
    const result = archivePreparedPackage({
      packageDir: pkg,
      historyRoot: history,
      runId: '200',
      generatedAt: '2026-12-10T03:00:00.000Z',
    });
    const snapText = fs.readFileSync(
      path.join(history, 'wanderweird', 'runs', result.runDirName, 'snapshot.json'),
      'utf8'
    );
    assert.ok(!snapText.includes('SHOULD_NOT_LEAK'));
    const req = readArchivedFile(
      path.join(history, 'wanderweird', 'runs', result.runDirName),
      'requests.json'
    );
    assert.ok(req);
    assert.ok(!req.body.toString('utf8').includes('SHOULD_NOT_LEAK'));
  });
});

describe('formatHistoryCommitMessage', () => {
  it('includes date, run id, summary, and link', () => {
    const msg = formatHistoryCommitMessage({
      date: '2026-12-10',
      runId: '42',
      runUrl: 'https://github.com/sgedda/mockifyer/actions/runs/42',
      summary: '1 endpoint(s) added',
    });
    assert.match(msg, /2026-12-10/);
    assert.match(msg, /42/);
    assert.match(msg, /endpoint/);
    assert.match(msg, /actions\/runs\/42/);
  });
});
