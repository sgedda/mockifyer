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
  isWanderweirdAtlasHostedRuntime,
  resolveWanderweirdAtlasHistoryBase,
  resolveWanderweirdAtlasHistoryBases,
  resolveWanderweirdAtlasRemoteBase,
  validateWanderweirdAtlasPackageForTests,
} from '../lib/wanderweird-atlas-remote';

const FALLBACK_DIR = path.join(__dirname, '../../frontend/public/atlas/wanderweird');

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
  });

  it('enables Pages on Railway even when NODE_ENV is not production', () => {
    expect(isWanderweirdAtlasHostedRuntime({ RAILWAY_ENVIRONMENT: 'production' })).toBe(true);
    expect(
      resolveWanderweirdAtlasRemoteBase({
        NODE_ENV: 'development',
        RAILWAY_ENVIRONMENT: 'production',
      })
    ).toBe('https://sgedda.github.io/mockifyer/atlas/wanderweird');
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
    // Banner stats come from the latest Playwright E2E wrap (not atlas.html totalRequests).
    expect(response.text).toMatch(/\d+ requests/i);
  });

  it('swaps to remote when package validates', async () => {
    const wrapper = fs.readFileSync(path.join(FALLBACK_DIR, 'index.html'), 'utf8').replace(
      /\d+ requests/g,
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
    expect(resolveWanderweirdAtlasHistoryBase({ WANDERWEIRD_ATLAS_HISTORY_URL: 'off' })).toBeNull();
  });

  it('includes jsDelivr CDN as a secondary history base', () => {
    const bases = resolveWanderweirdAtlasHistoryBases({ NODE_ENV: 'production' });
    expect(bases[0]).toMatch(/raw\.githubusercontent\.com.*atlas-history\/wanderweird$/);
    expect(bases[1]).toMatch(/cdn\.jsdelivr\.net\/gh\/sgedda\/mockifyer@atlas-history\/wanderweird$/);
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

  it('falls back to a secondary history base when the primary fails', async () => {
    const app = express();
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('raw.githubusercontent.com')) {
        return new Response('blocked', { status: 403 });
      }
      if (url.endsWith('/index.json')) {
        return new Response(
          JSON.stringify({
            version: 1,
            scrubbed: true,
            runs: [{ id: '2026-12-10-cdn', date: '2026-12-10' }],
          }),
          { status: 200 }
        );
      }
      return new Response('missing', { status: 404 });
    };
    app.use(
      createWanderweirdAtlasRemoteMiddleware({
        remoteBase: null,
        historyBases: [
          'https://raw.githubusercontent.com/example/mockifyer/atlas-history/wanderweird',
          'https://cdn.jsdelivr.net/gh/example/mockifyer@atlas-history/wanderweird',
        ],
        fallbackDir: FALLBACK_DIR,
        fetchImpl,
      })
    );

    const index = await request(app).get('/atlas/wanderweird/history/index.json');
    expect(index.status).toBe(200);
    expect(index.body.runs[0].id).toBe('2026-12-10-cdn');
    expect(index.headers['x-wanderweird-atlas-source']).toBe('history-remote');
  });
});
