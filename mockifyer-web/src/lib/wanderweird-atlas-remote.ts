/**
 * Serve /atlas/wanderweird/* from the latest scrubbed GitHub Pages package,
 * with an in-memory cache and filesystem fallback to the committed copy.
 *
 * Archived runs and the history index come from the orphan `atlas-history`
 * branch (raw.githubusercontent.com, with jsDelivr CDN fallback), gunzipping
 * `.gz` objects on the fly.
 *
 * Why raw git instead of publishing every run on Pages?
 * - Pages stays a thin "latest" package (~1 MB) for fast deploy-pages.
 * - Keep-all archives (~0.17 MiB gzip / night ≈ 60 MiB/year) live on
 *   atlas-history where `git log -p` / compare work.
 * - mockifyer.dev already uses fetch+cache; Express sets content types.
 *
 * Railway also syncs Pages → public/atlas/wanderweird at image build time
 * (see scripts/sync-wanderweird-atlas-from-pages.mjs) so cold starts still
 * serve a fresh fallback when runtime refresh fails.
 *
 * Pages URL (latest):
 *   https://sgedda.github.io/mockifyer/atlas/wanderweird/
 * History branch (archives):
 *   https://raw.githubusercontent.com/sgedda/mockifyer/atlas-history/wanderweird/
 *   https://cdn.jsdelivr.net/gh/sgedda/mockifyer@atlas-history/wanderweird/
 */

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import type { NextFunction, Request, Response } from 'express';

const DEFAULT_REMOTE_BASE = 'https://sgedda.github.io/mockifyer/atlas/wanderweird';
const DEFAULT_HISTORY_BASES = [
  'https://raw.githubusercontent.com/sgedda/mockifyer/atlas-history/wanderweird',
  'https://cdn.jsdelivr.net/gh/sgedda/mockifyer@atlas-history/wanderweird',
] as const;
const CACHE_TTL_MS = 30 * 60 * 1000; // ~30 minutes — within the "about an hour" SLA
const FETCH_TIMEOUT_MS = 25_000;
/** Wait briefly on first request so a successful refresh beats the stale disk fallback. */
const FIRST_REQUEST_REFRESH_WAIT_MS = 8_000;
const WRAPPER_MARKER = 'atlas-origin-banner';

/** Files fetched from Pages when refreshing the latest package cache. */
const REMOTE_FILES = [
  'index.html',
  'atlas.html',
  'bodies-search.json',
  'manifest.json',
  'snapshot.json',
  'latest-diff.json',
  'changelog.json',
  'requests.json',
  'test-videos.json',
  'history.html',
  'atlas-history-app.js',
  'review.html',
  'atlas-review-app.js',
  'preview.jpg',
  'README.md',
] as const;

type RemoteFileName = (typeof REMOTE_FILES)[number];

interface CachedFile {
  body: Buffer;
  contentType: string;
}

interface AtlasCache {
  files: Map<string, CachedFile>;
  syncedAt: string | null;
  fetchedAt: number;
  source: 'remote' | 'fallback';
}

interface HistoryFileCache {
  body: Buffer;
  contentType: string;
  fetchedAt: number;
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.md': 'text/markdown; charset=utf-8',
};

function contentTypeFor(fileName: string): string {
  return CONTENT_TYPES[path.extname(fileName).toLowerCase()] || 'application/octet-stream';
}

/** Railway / production hosts should pull from Pages even if NODE_ENV is mis-set. */
export function isWanderweirdAtlasHostedRuntime(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return (
    env.NODE_ENV === 'production' ||
    env.WANDERWEIRD_ATLAS_REMOTE === '1' ||
    Boolean(env.RAILWAY_ENVIRONMENT?.trim()) ||
    Boolean(env.RAILWAY_SERVICE_ID?.trim())
  );
}

/**
 * Resolve remote base URL. Empty / "off" / "false" disables remote fetch
 * (tests and local default to committed fallback unless explicitly enabled).
 */
export function resolveWanderweirdAtlasRemoteBase(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const explicit = env.WANDERWEIRD_ATLAS_REMOTE_URL?.trim();
  if (explicit === '' || explicit === 'off' || explicit === 'false') {
    return null;
  }
  if (explicit) {
    return explicit.replace(/\/$/, '');
  }
  if (isWanderweirdAtlasHostedRuntime(env)) {
    return DEFAULT_REMOTE_BASE;
  }
  return null;
}

export function resolveWanderweirdAtlasHistoryBases(
  env: NodeJS.ProcessEnv = process.env
): string[] {
  const explicit = env.WANDERWEIRD_ATLAS_HISTORY_URL?.trim();
  if (explicit === '' || explicit === 'off' || explicit === 'false') {
    return [];
  }
  if (explicit) {
    return [explicit.replace(/\/$/, '')];
  }
  if (isWanderweirdAtlasHostedRuntime(env)) {
    return [...DEFAULT_HISTORY_BASES];
  }
  return [];
}

export function resolveWanderweirdAtlasHistoryBase(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  return resolveWanderweirdAtlasHistoryBases(env)[0] ?? null;
}

export function getFallbackDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.WANDERWEIRD_ATLAS_FALLBACK_DIR) {
    return path.resolve(env.WANDERWEIRD_ATLAS_FALLBACK_DIR);
  }
  // Prefer candidates that exist. From dist/lib, repo public/ is ../../public
  // (same tree express.static uses from dist/index.js via ../public).
  const candidates = [
    path.join(__dirname, '../../public/atlas/wanderweird'), // dist/lib → public/
    path.join(__dirname, '../public/atlas/wanderweird'), // accidental dist/public/
    path.join(process.cwd(), 'public/atlas/wanderweird'),
    path.join(__dirname, '../../frontend/public/atlas/wanderweird'), // src/lib or monorepo
    path.join(__dirname, '../../../frontend/public/atlas/wanderweird'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html')) && fs.existsSync(path.join(dir, 'atlas.html'))) {
      return dir;
    }
  }
  return candidates[0];
}

function assertUsablePackage(files: Map<string, CachedFile>): string | null {
  const wrapper = files.get('index.html')?.body.toString('utf8') ?? '';
  const atlas = files.get('atlas.html')?.body.toString('utf8') ?? '';
  if (!wrapper.includes(WRAPPER_MARKER)) {
    throw new Error('Remote package missing provenance wrapper marker');
  }
  if (!/"totalRequests"\s*:\s*[1-9]/.test(atlas) && !/"observedEndpoints"\s*:\s*[1-9]/.test(atlas)) {
    throw new Error('Remote package has zero observed traffic - refusing to replace cache');
  }
  if (!files.has('bodies-search.json')) {
    throw new Error('Remote package missing bodies-search.json');
  }
  const manifestRaw = files.get('manifest.json')?.body.toString('utf8');
  if (manifestRaw) {
    try {
      const manifest = JSON.parse(manifestRaw) as { scrubbed?: boolean; syncedAt?: string };
      if (manifest.scrubbed !== true) {
        throw new Error('Remote manifest.scrubbed is not true');
      }
      return manifest.syncedAt ?? null;
    } catch (err) {
      if (err instanceof Error && err.message.includes('scrubbed')) throw err;
      throw new Error('Remote manifest.json is not valid JSON');
    }
  }
  return null;
}

function loadFallbackFiles(fallbackDir: string): AtlasCache {
  const files = new Map<string, CachedFile>();
  for (const name of REMOTE_FILES) {
    const filePath = path.join(fallbackDir, name);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) continue;
    files.set(name, {
      body: fs.readFileSync(filePath),
      contentType: contentTypeFor(name),
    });
  }
  if (!files.has('index.html') || !files.has('atlas.html')) {
    throw new Error(`Committed WanderWeird Atlas fallback missing under ${fallbackDir}`);
  }
  let syncedAt: string | null = null;
  try {
    assertUsablePackage(files);
    const manifest = files.get('manifest.json')?.body.toString('utf8');
    if (manifest) {
      syncedAt = (JSON.parse(manifest) as { syncedAt?: string }).syncedAt ?? null;
    }
  } catch {
    // Committed copy is trusted even if an older manifest lacks scrubbed:true.
    syncedAt = null;
  }
  return {
    files,
    syncedAt,
    fetchedAt: Date.now(),
    source: 'fallback',
  };
}

async function fetchRemoteBytes(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number = FETCH_TIMEOUT_MS
): Promise<Buffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: '*/*' },
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`GET ${url} → ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRemoteFile(
  baseUrl: string,
  fileName: RemoteFileName,
  fetchImpl: typeof fetch
): Promise<CachedFile | null> {
  const body = await fetchRemoteBytes(`${baseUrl}/${fileName}`, fetchImpl);
  if (!body) return null;
  return {
    body,
    contentType: contentTypeFor(fileName),
  };
}

/**
 * Try logical name, then `.gz` sibling (history branch stores large files gzipped).
 * Accepts one base or several (raw GitHub then jsDelivr).
 */
export async function fetchHistoryLogicalFile(
  historyBase: string | string[],
  relativePath: string,
  fetchImpl: typeof fetch
): Promise<CachedFile | null> {
  const bases = Array.isArray(historyBase) ? historyBase : [historyBase];
  let lastError: Error | null = null;
  for (const base of bases) {
    if (!base) continue;
    try {
      const plain = await fetchRemoteBytes(`${base}/${relativePath}`, fetchImpl);
      if (plain) {
        return { body: plain, contentType: contentTypeFor(relativePath) };
      }
      const gz = await fetchRemoteBytes(`${base}/${relativePath}.gz`, fetchImpl);
      if (!gz) continue;
      return {
        body: zlib.gunzipSync(gz),
        contentType: contentTypeFor(relativePath),
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  if (lastError) throw lastError;
  return null;
}

/**
 * Read a logical file from a local atlas-history checkout (tests / offline).
 */
export function readHistoryLogicalFileFromDisk(
  historyRoot: string,
  relativePath: string
): CachedFile | null {
  const plain = path.join(historyRoot, relativePath);
  const gz = `${plain}.gz`;
  if (fs.existsSync(plain) && fs.statSync(plain).isFile()) {
    return { body: fs.readFileSync(plain), contentType: contentTypeFor(relativePath) };
  }
  if (fs.existsSync(gz) && fs.statSync(gz).isFile()) {
    return {
      body: zlib.gunzipSync(fs.readFileSync(gz)),
      contentType: contentTypeFor(relativePath),
    };
  }
  return null;
}

export interface WanderweirdAtlasRemoteOptions {
  remoteBase?: string | null;
  historyBase?: string | null;
  /** Prefer over historyBase when set (raw + CDN). */
  historyBases?: string[] | null;
  /** Local atlas-history/wanderweird checkout for tests / offline. */
  historyDir?: string | null;
  fallbackDir?: string;
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
  /** Injected clock for tests. */
  now?: () => number;
  /** Override first-request refresh wait (ms). */
  firstRequestRefreshWaitMs?: number;
}

/**
 * Create Express middleware that serves /atlas/wanderweird and /atlas/wanderweird/*.
 * Mount after the trailing-slash redirect for bare /atlas/wanderweird.
 */
export function createWanderweirdAtlasRemoteMiddleware(
  options: WanderweirdAtlasRemoteOptions = {}
): (req: Request, res: Response, next: NextFunction) => void {
  const remoteBase =
    options.remoteBase === undefined
      ? resolveWanderweirdAtlasRemoteBase()
      : options.remoteBase;
  const historyBases =
    options.historyBases !== undefined
      ? options.historyBases ?? []
      : options.historyBase !== undefined
        ? options.historyBase
          ? [options.historyBase]
          : []
        : resolveWanderweirdAtlasHistoryBases();
  const historyDir = options.historyDir ?? null;
  const fallbackDir = options.fallbackDir ?? getFallbackDir();
  const cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const firstRequestRefreshWaitMs =
    options.firstRequestRefreshWaitMs ?? FIRST_REQUEST_REFRESH_WAIT_MS;

  let cache: AtlasCache;
  try {
    cache = loadFallbackFiles(fallbackDir);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `[wanderweird-atlas] fallback package missing under ${fallbackDir} (${message}); serving empty until remote refresh`
    );
    cache = {
      files: new Map(),
      syncedAt: null,
      fetchedAt: 0,
      source: 'fallback',
    };
  }
  let refreshPromise: Promise<void> | null = null;
  let lastRefreshError: string | null = null;
  const historyCache = new Map<string, HistoryFileCache>();

  async function refreshFromRemote(): Promise<void> {
    if (!remoteBase) return;
    const entries = await Promise.all(
      REMOTE_FILES.map(async (name) => {
        const file = await fetchRemoteFile(remoteBase, name, fetchImpl);
        return [name, file] as const;
      })
    );
    const files = new Map<string, CachedFile>();
    for (const [name, file] of entries) {
      if (file) files.set(name, file);
    }
    // Optional assets — fill from fallback if remote omitted them.
    for (const optional of [
      'preview.jpg',
      'README.md',
      'snapshot.json',
      'latest-diff.json',
      'changelog.json',
      'requests.json',
      'test-videos.json',
      'history.html',
      'atlas-history-app.js',
      'review.html',
      'atlas-review-app.js',
    ] as const) {
      if (!files.has(optional) && cache.files.has(optional)) {
        files.set(optional, cache.files.get(optional)!);
      }
    }
    const syncedAt = assertUsablePackage(files);
    cache = {
      files,
      syncedAt,
      fetchedAt: now(),
      source: 'remote',
    };
    lastRefreshError = null;
  }

  function scheduleRefresh(): void {
    if (!remoteBase) return;
    if (refreshPromise) return;
    if (now() - cache.fetchedAt < cacheTtlMs && cache.source === 'remote') return;
    refreshPromise = refreshFromRemote()
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        lastRefreshError = message.slice(0, 240);
        console.warn(`[wanderweird-atlas] remote refresh failed; keeping ${cache.source}: ${message}`);
        // Bump fetchedAt so we do not hammer a broken remote every request.
        cache = { ...cache, fetchedAt: now() };
      })
      .finally(() => {
        refreshPromise = null;
      });
  }

  async function awaitInitialRefreshIfNeeded(): Promise<void> {
    if (!remoteBase || cache.source === 'remote') return;
    scheduleRefresh();
    if (!refreshPromise) return;
    await Promise.race([
      refreshPromise,
      new Promise<void>((resolve) => {
        setTimeout(resolve, firstRequestRefreshWaitMs);
      }),
    ]);
  }

  async function loadHistoryFile(relativePath: string): Promise<CachedFile | null> {
    const cached = historyCache.get(relativePath);
    if (cached && now() - cached.fetchedAt < cacheTtlMs) {
      return { body: cached.body, contentType: cached.contentType };
    }
    let file: CachedFile | null = null;
    if (historyDir) {
      file = readHistoryLogicalFileFromDisk(historyDir, relativePath);
    } else if (historyBases.length > 0) {
      file = await fetchHistoryLogicalFile(historyBases, relativePath, fetchImpl);
    }
    if (file) {
      historyCache.set(relativePath, { ...file, fetchedAt: now() });
    }
    return file;
  }

  function applyLatestHeaders(res: Response): void {
    res.setHeader('X-Wanderweird-Atlas-Source', cache.source);
    if (cache.syncedAt) {
      res.setHeader('X-Wanderweird-Atlas-Synced-At', cache.syncedAt);
    }
    if (lastRefreshError && cache.source === 'fallback') {
      // HTTP headers must be ASCII — strip fancy punctuation from error text.
      const safe = lastRefreshError.replace(/[^\x20-\x7E]/g, ' ').slice(0, 200);
      res.setHeader('X-Wanderweird-Atlas-Refresh-Error', safe);
    }
  }

  // Kick an initial refresh in production without blocking listen().
  scheduleRefresh();

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }

    const match = req.path.match(/^\/atlas\/wanderweird\/?(.*)$/);
    if (!match) {
      return next();
    }

    scheduleRefresh();

    let rel = decodeURIComponent(match[1] || '');
    if (rel === '' || rel === '/') {
      rel = 'index.html';
    } else if (rel.endsWith('/')) {
      rel = `${rel}index.html`;
    }

    // Path traversal guard
    if (rel.includes('..') || path.isAbsolute(rel)) {
      return res.status(400).send('Invalid path');
    }

    // History index proxy
    if (rel === 'history/index.json' || rel === 'history.json') {
      void (async () => {
        try {
          const file = await loadHistoryFile('index.json');
          if (!file) {
            res.status(404).json({ error: 'Atlas history index not available yet' });
            return;
          }
          res.setHeader('Content-Type', file.contentType);
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          res.setHeader(
            'X-Wanderweird-Atlas-Source',
            historyDir ? 'history-disk' : 'history-remote'
          );
          if (req.method === 'HEAD') {
            res.status(200).end();
            return;
          }
          res.status(200).send(file.body);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.warn(`[wanderweird-atlas] history index failed: ${message}`);
          res.status(502).json({ error: 'Failed to load atlas history index' });
        }
      })();
      return;
    }

    // Archived run: /runs/<id>/ or /runs/<id>/<file>
    const runMatch = rel.match(/^runs\/([^/]+)\/(.+)$/);
    if (runMatch) {
      const runId = runMatch[1];
      const fileName = runMatch[2];
      if (!runId || !fileName || fileName.includes('/')) {
        return res.status(400).send('Invalid archived path');
      }
      void (async () => {
        try {
          const file = await loadHistoryFile(`runs/${runId}/${fileName}`);
          if (!file) {
            res.status(404).send('Archived Atlas run file not found');
            return;
          }
          res.setHeader('Content-Type', file.contentType);
          res.setHeader('Cache-Control', 'public, max-age=300');
          res.setHeader(
            'X-Wanderweird-Atlas-Source',
            historyDir ? 'history-disk' : 'history-remote'
          );
          if (req.method === 'HEAD') {
            res.status(200).end();
            return;
          }
          res.status(200).send(file.body);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.warn(`[wanderweird-atlas] archived run fetch failed: ${message}`);
          res.status(502).send('Failed to load archived Atlas run');
        }
      })();
      return;
    }

    // Latest package files (single path segment only)
    if (rel.includes('/')) {
      return next();
    }

    const fileName = rel;
    void (async () => {
      try {
        await awaitInitialRefreshIfNeeded();
        const cached = cache.files.get(fileName);
        if (!cached) {
          next();
          return;
        }
        res.setHeader('Content-Type', cached.contentType);
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        applyLatestHeaders(res);
        if (req.method === 'HEAD') {
          res.status(200).end();
          return;
        }
        res.status(200).send(cached.body);
      } catch (err) {
        next(err);
      }
    })();
  };
}

/** Test helper: validate a package map the same way production refresh does. */
export function validateWanderweirdAtlasPackageForTests(
  files: Map<string, CachedFile>
): string | null {
  return assertUsablePackage(files);
}
