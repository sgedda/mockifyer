/**
 * Runtime WanderWeird Atlas remote cache: validation + middleware fallback.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import {
  createWanderweirdAtlasRemoteMiddleware,
  createWanderweirdAtlasStackMiddleware,
  getFallbackDir,
  resolveWanderweirdAtlasHistoryBase,
  resolveWanderweirdAtlasRemoteBase,
  validateWanderweirdAtlasPackageForTests,
} from '../lib/wanderweird-atlas-remote';

const FALLBACK_DIR = path.join(__dirname, '../../frontend/public/atlas/wanderweird');
const ANDROID_FALLBACK_DIR = path.join(
  __dirname,
  '../../frontend/public/atlas/wanderweird/android'
);

describe('resolveWanderweirdAtlasRemoteBase', () => {
  it('disables remote for off/false/empty', () => {
    expect(resolveWanderweirdAtlasRemoteBase({ WANDERWEIRD_ATLAS_REMOTE_URL: 'off' })).toBeNull();
    expect(resolveWanderweirdAtlasRemoteBase({ WANDERWEIRD_ATLAS_REMOTE_URL: 'false' })).toBeNull();
    expect(resolveWanderweirdAtlasRemoteBase({ WANDERWEIRD_ATLAS_REMOTE_URL: '' })).toBeNull();
  });

  it('uses explicit URL when set', () => {
    expect(
      resolveWanderweirdAtlasRemoteBase({
        WANDERWEIRD_ATLAS_REMOTE_URL: 'https://example.test/atlas/wanderweird/',
      })
    ).toBe('https://example.test/atlas/wanderweird');
  });

  it('defaults to Pages only in production', () => {
    expect(resolveWanderweirdAtlasRemoteBase({ NODE_ENV: 'test' })).toBeNull();
    expect(resolveWanderweirdAtlasRemoteBase({ NODE_ENV: 'production' })).toBe(
      'https://sgedda.github.io/mockifyer/atlas/wanderweird'
    );
    expect(resolveWanderweirdAtlasRemoteBase({ NODE_ENV: 'production' }, 'android')).toBe(
      'https://sgedda.github.io/mockifyer/atlas/wanderweird/android'
    );
  });
});

describe('validateWanderweirdAtlasPackageForTests', () => {
  it('accepts the committed fallback package', () => {
    const files = new Map<string, { body: Buffer; contentType: string }>();
    for (const name of ['index.html', 'atlas.html', 'bodies-search.json', 'manifest.json']) {
      files.set(name, {
        body: fs.readFileSync(path.join(FALLBACK_DIR, name)),
        contentType: 'application/octet-stream',
      });
    }
    expect(validateWanderweirdAtlasPackageForTests(files)).toBeTruthy();
  });

  it('rejects zero-traffic interactive HTML', () => {
    const files = new Map<string, { body: Buffer; contentType: string }>();
    files.set('index.html', {
      body: Buffer.from('<div id="atlas-origin-banner"></div>'),
      contentType: 'text/html',
    });
    files.set('atlas.html', {
      body: Buffer.from('"totalRequests":0,"observedEndpoints":0'),
      contentType: 'text/html',
    });
    files.set('bodies-search.json', { body: Buffer.from('[]'), contentType: 'application/json' });
    files.set('manifest.json', {
      body: Buffer.from(JSON.stringify({ scrubbed: true, syncedAt: '2026-01-01T00:00:00.000Z' })),
      contentType: 'application/json',
    });
    expect(() => validateWanderweirdAtlasPackageForTests(files)).toThrow(/zero observed traffic/i);
  });
});

describe('createWanderweirdAtlasRemoteMiddleware', () => {
  it('serves committed fallback when remote is disabled', async () => {
    const app = express();
    app.use(
      createWanderweirdAtlasRemoteMiddleware({
        remoteBase: null,
        fallbackDir: FALLBACK_DIR,
      })
    );

    const response = await request(app).get('/atlas/wanderweird/');
    expect(response.status).toBe(200);
    expect(response.headers['x-wanderweird-atlas-source']).toBe('fallback');
    expect(response.text).toMatch(/atlas-origin-banner/);
    expect(response.text).toMatch(/src="\.\/atlas\.html"/);

    const atlas = await request(app).get('/atlas/wanderweird/atlas.html');
    expect(atlas.status).toBe(200);
    expect(atlas.text).toMatch(/Mockifyer Atlas/i);
    expect(atlas.text).toMatch(/"totalRequests"\s*:\s*[1-9]/);
  });

  it('keeps fallback when remote returns empty traffic', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/atlas.html')) {
        return new Response('"totalRequests":0,"observedEndpoints":0', { status: 200 });
      }
      if (url.endsWith('/index.html')) {
        return new Response('<div id="atlas-origin-banner"></div>', { status: 200 });
      }
      if (url.endsWith('/bodies-search.json')) {
        return new Response('[]', { status: 200 });
      }
      if (url.endsWith('/manifest.json')) {
        return new Response(JSON.stringify({ scrubbed: true, syncedAt: '2099-01-01T00:00:00.000Z' }), {
          status: 200,
        });
      }
      return new Response('missing', { status: 404 });
    };

    const app = express();
    app.use(
      createWanderweirdAtlasRemoteMiddleware({
        remoteBase: 'https://example.test/atlas/wanderweird',
        fallbackDir: FALLBACK_DIR,
        cacheTtlMs: 0,
        fetchImpl,
      })
    );

    // Allow the async refresh attempt to settle.
    await new Promise((r) => setTimeout(r, 50));

    const response = await request(app).get('/atlas/wanderweird/');
    expect(response.status).toBe(200);
    expect(response.headers['x-wanderweird-atlas-source']).toBe('fallback');
    expect(response.text).toMatch(/1205 requests/i);
  });

  it('swaps to remote when package validates', async () => {
    const wrapper = fs.readFileSync(path.join(FALLBACK_DIR, 'index.html'), 'utf8').replace(
      /1205 requests/,
      '9999 requests'
    );
    const atlas = fs
      .readFileSync(path.join(FALLBACK_DIR, 'atlas.html'), 'utf8')
      .replace(/"totalRequests"\s*:\s*\d+/, '"totalRequests":9999');
    const bodies = fs.readFileSync(path.join(FALLBACK_DIR, 'bodies-search.json'));
    const manifest = JSON.stringify({
      scrubbed: true,
      syncedAt: '2099-06-01T12:00:00.000Z',
    });

    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/index.html')) return new Response(wrapper, { status: 200 });
      if (url.endsWith('/atlas.html')) return new Response(atlas, { status: 200 });
      if (url.endsWith('/bodies-search.json')) return new Response(bodies, { status: 200 });
      if (url.endsWith('/manifest.json')) return new Response(manifest, { status: 200 });
      return new Response('missing', { status: 404 });
    };

    const app = express();
    app.use(
      createWanderweirdAtlasRemoteMiddleware({
        remoteBase: 'https://example.test/atlas/wanderweird',
        fallbackDir: FALLBACK_DIR,
        cacheTtlMs: 0,
        fetchImpl,
      })
    );

    await new Promise((r) => setTimeout(r, 80));

    const response = await request(app).get('/atlas/wanderweird/');
    expect(response.status).toBe(200);
    expect(response.headers['x-wanderweird-atlas-source']).toBe('remote');
    expect(response.headers['x-wanderweird-atlas-synced-at']).toBe('2099-06-01T12:00:00.000Z');
    expect(response.text).toMatch(/9999 requests/i);
  });

  it('serves archived runs from a local history dir and gunzips atlas.html', async () => {
    const historyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-hist-'));
    const runDir = path.join(historyDir, 'runs', '2026-12-09-1');
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(
      path.join(historyDir, 'index.json'),
      JSON.stringify({
        version: 1,
        scrubbed: true,
        runs: [{ id: '2026-12-09-1', date: '2026-12-09', summary: 'sample' }],
      })
    );
    fs.writeFileSync(
      path.join(runDir, 'index.html'),
      '<div id="atlas-archive-banner">archived</div><iframe src="./atlas.html"></iframe>'
    );
    const zlib = await import('zlib');
    fs.writeFileSync(
      path.join(runDir, 'atlas.html.gz'),
      zlib.gzipSync(Buffer.from('<html>archived-atlas-body</html>'))
    );

    const app = express();
    app.use(
      createWanderweirdAtlasRemoteMiddleware({
        remoteBase: null,
        historyBase: null,
        historyDir,
        fallbackDir: FALLBACK_DIR,
      })
    );

    const index = await request(app).get('/atlas/wanderweird/history/index.json');
    expect(index.status).toBe(200);
    expect(index.body.runs[0].id).toBe('2026-12-09-1');

    const wrapper = await request(app).get('/atlas/wanderweird/runs/2026-12-09-1/');
    expect(wrapper.status).toBe(200);
    expect(wrapper.text).toMatch(/atlas-archive-banner/);

    const atlas = await request(app).get('/atlas/wanderweird/runs/2026-12-09-1/atlas.html');
    expect(atlas.status).toBe(200);
    expect(atlas.text).toMatch(/archived-atlas-body/);
    expect(atlas.headers['content-type']).toMatch(/text\/html/);
  });
});

describe('resolveWanderweirdAtlasHistoryBase', () => {
  it('defaults to raw atlas-history in production', () => {
    expect(resolveWanderweirdAtlasHistoryBase({ NODE_ENV: 'production' })).toMatch(
      /atlas-history\/wanderweird$/
    );
    expect(resolveWanderweirdAtlasHistoryBase({ NODE_ENV: 'production' }, 'android')).toMatch(
      /atlas-history\/wanderweird-android$/
    );
    expect(resolveWanderweirdAtlasHistoryBase({ WANDERWEIRD_ATLAS_HISTORY_URL: 'off' })).toBeNull();
  });
});

describe('createWanderweirdAtlasRemoteMiddleware resilience', () => {
  it('does not throw when fallback dir is missing (keeps /health alive)', async () => {
    const missing = path.join(os.tmpdir(), `ww-missing-${Date.now()}`);
    const app = express();
    expect(() =>
      app.use(
        createWanderweirdAtlasRemoteMiddleware({
          remoteBase: null,
          historyBase: null,
          fallbackDir: missing,
        })
      )
    ).not.toThrow();
    app.get('/health', (_req, res) => res.json({ status: 'ok' }));
    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');
  });
});

describe('Android Atlas middleware', () => {
  it('serves committed Android fallback with platform header', async () => {
    expect(fs.existsSync(path.join(ANDROID_FALLBACK_DIR, 'index.html'))).toBe(true);
    const app = express();
    app.use(
      createWanderweirdAtlasRemoteMiddleware({
        platform: 'android',
        remoteBase: null,
        fallbackDir: ANDROID_FALLBACK_DIR,
      })
    );

    const response = await request(app).get('/atlas/wanderweird/android/');
    expect(response.status).toBe(200);
    expect(response.headers['x-wanderweird-atlas-source']).toBe('fallback');
    expect(response.headers['x-wanderweird-atlas-platform']).toBe('android');
    expect(response.text).toMatch(/atlas-platform-switch/);
    expect(response.text).toMatch(/Android E2E/);
  });

  it('stack middleware keeps web and android packages separate', async () => {
    const app = express();
    app.use(createWanderweirdAtlasStackMiddleware({ remoteBase: null }));

    const android = await request(app).get('/atlas/wanderweird/android/');
    expect(android.status).toBe(200);
    expect(android.headers['x-wanderweird-atlas-platform']).toBe('android');
    expect(android.text).toMatch(/aria-current="page">Android</);

    const web = await request(app).get('/atlas/wanderweird/');
    expect(web.status).toBe(200);
    expect(web.headers['x-wanderweird-atlas-platform']).toBe('web');
    expect(web.text).toMatch(/aria-current="page">Web</);
  });

  it('android middleware boots when fallback dir is empty (optional until first publish)', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-android-empty-'));
    const app = express();
    app.get('/health', (_req, res) => res.json({ ok: true }));
    app.use(
      createWanderweirdAtlasRemoteMiddleware({
        platform: 'android',
        remoteBase: null,
        fallbackDir: emptyDir,
      })
    );

    const health = await request(app).get('/health');
    expect(health.status).toBe(200);

    const missing = await request(app).get('/atlas/wanderweird/android/');
    expect(missing.status).toBe(404);

    fs.rmSync(emptyDir, { recursive: true, force: true });
  });

  it('getFallbackDir prefers an existing package tree', () => {
    const resolved = getFallbackDir({}, 'android');
    expect(fs.existsSync(path.join(resolved, 'index.html'))).toBe(true);
    expect(resolved.replace(/\\/g, '/')).toMatch(/atlas\/wanderweird\/android$/);
  });
});
