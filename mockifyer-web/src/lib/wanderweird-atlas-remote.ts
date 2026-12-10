/**
 * Serve /atlas/wanderweird/* (web) and /atlas/wanderweird/android/* (native)
 * from the latest scrubbed GitHub Pages packages, with an in-memory cache and
 * filesystem fallback to the committed copies.
 *
 * Archived runs and the history index come from the orphan `atlas-history`
 * branch (raw.githubusercontent.com), gunzipping `.gz` objects on the fly.
 * Web and Android use separate history keys (`wanderweird/` vs
 * `wanderweird-android/`) so one platform never overwrites the other.
 *
 * Why raw git instead of publishing every run on Pages?
 * - Pages stays a thin "latest" package (~1 MB) for fast deploy-pages.
 * - Keep-all archives (~0.17 MiB gzip / night ≈ 60 MiB/year) live on
 *   atlas-history where `git log -p` / compare work.
 * - mockifyer.dev already uses fetch+cache; Express sets content types.
 *
 * Pages URL (latest):
 *   https://sgedda.github.io/mockifyer/atlas/wanderweird/
 *   https://sgedda.github.io/mockifyer/atlas/wanderweird/android/
 * History branch (archives):
 *   https://raw.githubusercontent.com/sgedda/mockifyer/atlas-history/wanderweird/
 *   https://raw.githubusercontent.com/sgedda/mockifyer/atlas-history/wanderweird-android/
 */

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import type { NextFunction, Request, Response } from 'express';

export type WanderweirdAtlasPlatformId = 'web' | 'android';

interface AtlasPlatformConfig {
  id: WanderweirdAtlasPlatformId;
  /** Express path prefix without trailing slash. */
  pathPrefix: string;
  defaultRemoteBase: string;
  defaultHistoryBase: string;
  /** Relative to mockifyer-web frontend/public (or dist/public). */
  fallbackRelativeDir: string;
  logTag: string;
}

const PLATFORM_CONFIG: Record<WanderweirdAtlasPlatformId, AtlasPlatformConfig> = {
  web: {
    id: 'web',
    pathPrefix: '/atlas/wanderweird',
    defaultRemoteBase: 'https://sgedda.github.io/mockifyer/atlas/wanderweird',
    defaultHistoryBase:
      'https://raw.githubusercontent.com/sgedda/mockifyer/atlas-history/wanderweird',
    fallbackRelativeDir: 'atlas/wanderweird',
    logTag: 'wanderweird-atlas',
  },
  android: {
    id: 'android',
    pathPrefix: '/atlas/wanderweird/android',
    defaultRemoteBase: 'https://sgedda.github.io/mockifyer/atlas/wanderweird/android',
    defaultHistoryBase:
      'https://raw.githubusercontent.com/sgedda/mockifyer/atlas-history/wanderweird-android',
    fallbackRelativeDir: 'atlas/wanderweird/android',
    logTag: 'wanderweird-atlas-android',
  },
};

const DEFAULT_REMOTE_BASE = PLATFORM_CONFIG.web.defaultRemoteBase;
const DEFAULT_HISTORY_BASE = PLATFORM_CONFIG.web.defaultHistoryBase;
const CACHE_TTL_MS = 30 * 60 * 1000; // ~30 minutes — within the "about an hour" SLA
const FETCH_TIMEOUT_MS = 12_000;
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
  'playground.html',
  'atlas-playground-app.js',
  'atlas-playground.mjs',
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
  '.mjs': 'application/javascript; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.md': 'text/markdown; charset=utf-8',
};

function contentTypeFor(fileName: string): string {
  return CONTENT_TYPES[path.extname(fileName).toLowerCase()] || 'application/octet-stream';
}

function resolvePlatformId(
  platform: WanderweirdAtlasPlatformId | string | undefined
): WanderweirdAtlasPlatformId {
  return platform === 'android' ? 'android' : 'web';
}

function resolveOptionalBaseUrl(
  explicit: string | undefined,
  sharedOff: string | undefined,
  productionDefault: string,
  env: NodeJS.ProcessEnv
): string | null {
  if (explicit === '' || explicit === 'off' || explicit === 'false') {
    return null;
  }
  if (explicit) {
    return explicit.replace(/\/$/, '');
  }
  // When a platform-specific URL is unset, honor the shared web off-switch.
  if (sharedOff === '' || sharedOff === 'off' || sharedOff === 'false') {
    return null;
  }
  if (env.NODE_ENV === 'production' || env.WANDERWEIRD_ATLAS_REMOTE === '1') {
    return productionDefault;
  }
  return null;
}

/**
 * Resolve remote base URL. Empty / "off" / "false" disables remote fetch
 * (tests and local default to committed fallback unless explicitly enabled).
 */
export function resolveWanderweirdAtlasRemoteBase(
  env: NodeJS.ProcessEnv = process.env,
  platform: WanderweirdAtlasPlatformId | string = 'web'
): string | null {
  const cfg = PLATFORM_CONFIG[resolvePlatformId(platform)];
  const explicit =
    cfg.id === 'android'
      ? env.WANDERWEIRD_ATLAS_ANDROID_REMOTE_URL?.trim()
      : env.WANDERWEIRD_ATLAS_REMOTE_URL?.trim();
  return resolveOptionalBaseUrl(
    explicit,
    env.WANDERWEIRD_ATLAS_REMOTE_URL?.trim(),
    cfg.defaultRemoteBase,
    env
  );
}

export function resolveWanderweirdAtlasHistoryBase(
  env: NodeJS.ProcessEnv = process.env,
  platform: WanderweirdAtlasPlatformId | string = 'web'
): string | null {
  const cfg = PLATFORM_CONFIG[resolvePlatformId(platform)];
  const explicit =
    cfg.id === 'android'
      ? env.WANDERWEIRD_ATLAS_ANDROID_HISTORY_URL?.trim()
      : env.WANDERWEIRD_ATLAS_HISTORY_URL?.trim();
  return resolveOptionalBaseUrl(
    explicit,
    env.WANDERWEIRD_ATLAS_HISTORY_URL?.trim(),
    cfg.defaultHistoryBase,
    env
  );
}

export function getFallbackDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: WanderweirdAtlasPlatformId | string = 'web'
): string {
  const cfg = PLATFORM_CONFIG[resolvePlatformId(platform)];
  if (cfg.id === 'android' && env.WANDERWEIRD_ATLAS_ANDROID_FALLBACK_DIR) {
    return path.resolve(env.WANDERWEIRD_ATLAS_ANDROID_FALLBACK_DIR);
  }
  if (cfg.id === 'web' && env.WANDERWEIRD_ATLAS_FALLBACK_DIR) {
    return path.resolve(env.WANDERWEIRD_ATLAS_FALLBACK_DIR);
  }
  // Prefer candidates that exist. From dist/lib, repo public/ is ../../public
  // (same tree express.static uses from dist/index.js via ../public).
  // Web → atlas/wanderweird; Android → atlas/wanderweird/android.
  const rel = cfg.fallbackRelativeDir;
  const candidates = [
    path.join(__dirname, '../../public', rel), // dist/lib → public/
    path.join(__dirname, '../public', rel), // accidental dist/public/
    path.join(process.cwd(), 'public', rel),
    path.join(__dirname, '../../frontend/public', rel), // src/lib or monorepo
    path.join(__dirname, '../../../frontend/public', rel),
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
    throw new Error('Remote package has zero observed traffic — refusing to replace cache');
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
  fetchImpl: typeof fetch
): Promise<Buffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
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
 */
export async function fetchHistoryLogicalFile(
  historyBase: string,
  relativePath: string,
  fetchImpl: typeof fetch
): Promise<CachedFile | null> {
  const plain = await fetchRemoteBytes(`${historyBase}/${relativePath}`, fetchImpl);
  if (plain) {
    return { body: plain, contentType: contentTypeFor(relativePath) };
  }
  const gz = await fetchRemoteBytes(`${historyBase}/${relativePath}.gz`, fetchImpl);
  if (!gz) return null;
  return {
    body: zlib.gunzipSync(gz),
    contentType: contentTypeFor(relativePath),
  };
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
  /** web (default) or android — separate Pages path + atlas-history key. */
  platform?: WanderweirdAtlasPlatformId;
  remoteBase?: string | null;
  historyBase?: string | null;
  /** Local atlas-history/<key> checkout for tests / offline. */
  historyDir?: string | null;
  fallbackDir?: string;
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
  /** Injected clock for tests. */
  now?: () => number;
}

/**
 * Create Express middleware that serves one WanderWeird Atlas platform package.
 * Mount Android before Web so `/atlas/wanderweird/android` is not claimed by Web.
 * Mount after the trailing-slash redirect for bare `/atlas/wanderweird[/android]`.
 */
export function createWanderweirdAtlasRemoteMiddleware(
  options: WanderweirdAtlasRemoteOptions = {}
): (req: Request, res: Response, next: NextFunction) => void {
  const platform = resolvePlatformId(options.platform);
  const cfg = PLATFORM_CONFIG[platform];
  const remoteBase =
    options.remoteBase === undefined
      ? resolveWanderweirdAtlasRemoteBase(process.env, platform)
      : options.remoteBase;
  const historyBase =
    options.historyBase === undefined
      ? resolveWanderweirdAtlasHistoryBase(process.env, platform)
      : options.historyBase;
  const historyDir = options.historyDir ?? null;
  const fallbackDir = options.fallbackDir ?? getFallbackDir(process.env, platform);
  const cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const pathPrefix = cfg.pathPrefix;
  const escapedPrefix = pathPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pathMatcher = new RegExp(`^${escapedPrefix}\\/?(.*)$`);

  // Missing fallback must never crash process boot (/health). Serve empty until
  // remote refresh — Android may not have a published package yet.
  let cache: AtlasCache;
  try {
    cache = loadFallbackFiles(fallbackDir);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `[${cfg.logTag}] fallback package missing under ${fallbackDir} (${message}); serving empty until remote refresh`
    );
    cache = {
      files: new Map(),
      syncedAt: null,
      fetchedAt: 0,
      source: 'fallback',
    };
  }
  let refreshPromise: Promise<void> | null = null;
  const historyCache = new Map<string, HistoryFileCache>();

  async function refreshFromRemote(): Promise<void> {
    if (!remoteBase) return;
    const files = new Map<string, CachedFile>();
    for (const name of REMOTE_FILES) {
      const file = await fetchRemoteFile(remoteBase, name, fetchImpl);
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
      'playground.html',
      'atlas-playground-app.js',
      'atlas-playground.mjs',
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
  }

  function scheduleRefresh(): void {
    if (!remoteBase) return;
    if (refreshPromise) return;
    if (now() - cache.fetchedAt < cacheTtlMs && cache.source === 'remote') return;
    refreshPromise = refreshFromRemote()
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[${cfg.logTag}] remote refresh failed; keeping ${cache.source}: ${message}`);
        // Bump fetchedAt so we do not hammer a broken remote every request.
        cache = { ...cache, fetchedAt: now() };
      })
      .finally(() => {
        refreshPromise = null;
      });
  }

  async function loadHistoryFile(relativePath: string): Promise<CachedFile | null> {
    const cached = historyCache.get(relativePath);
    if (cached && now() - cached.fetchedAt < cacheTtlMs) {
      return { body: cached.body, contentType: cached.contentType };
    }
    let file: CachedFile | null = null;
    if (historyDir) {
      file = readHistoryLogicalFileFromDisk(historyDir, relativePath);
    } else if (historyBase) {
      file = await fetchHistoryLogicalFile(historyBase, relativePath, fetchImpl);
    }
    if (file) {
      historyCache.set(relativePath, { ...file, fetchedAt: now() });
    }
    return file;
  }

  // Kick an initial refresh in production without blocking listen().
  scheduleRefresh();

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }

    // Web must not claim /atlas/wanderweird/android/* (Android middleware owns that tree).
    if (platform === 'web' && req.path.startsWith(`${pathPrefix}/android`)) {
      return next();
    }

    const match = req.path.match(pathMatcher);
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
          res.setHeader('X-Wanderweird-Atlas-Source', historyDir ? 'history-disk' : 'history-remote');
          res.setHeader('X-Wanderweird-Atlas-Platform', platform);
          if (req.method === 'HEAD') {
            res.status(200).end();
            return;
          }
          res.status(200).send(file.body);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.warn(`[${cfg.logTag}] history index failed: ${message}`);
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
          res.setHeader('X-Wanderweird-Atlas-Source', historyDir ? 'history-disk' : 'history-remote');
          res.setHeader('X-Wanderweird-Atlas-Platform', platform);
          if (req.method === 'HEAD') {
            res.status(200).end();
            return;
          }
          res.status(200).send(file.body);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.warn(`[${cfg.logTag}] archived run fetch failed: ${message}`);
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
    const cached = cache.files.get(fileName);
    if (!cached) {
      // Fall through to express.static / 404 for unexpected names.
      return next();
    }

    res.setHeader('Content-Type', cached.contentType);
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.setHeader('X-Wanderweird-Atlas-Source', cache.source);
    res.setHeader('X-Wanderweird-Atlas-Platform', platform);
    if (cache.syncedAt) {
      res.setHeader('X-Wanderweird-Atlas-Synced-At', cache.syncedAt);
    }
    if (req.method === 'HEAD') {
      return res.status(200).end();
    }
    return res.status(200).send(cached.body);
  };
}

/**
 * Mount Android then Web so nested `/android` paths resolve correctly.
 * Shared options (fetchImpl, cacheTtlMs, remoteBase=null) apply to both; each
 * platform still resolves its own fallback dir / remote / history defaults.
 */
export function createWanderweirdAtlasStackMiddleware(
  options: Omit<WanderweirdAtlasRemoteOptions, 'platform' | 'fallbackDir' | 'historyDir'> = {}
): (req: Request, res: Response, next: NextFunction) => void {
  const android = createWanderweirdAtlasRemoteMiddleware({ ...options, platform: 'android' });
  const web = createWanderweirdAtlasRemoteMiddleware({ ...options, platform: 'web' });
  return (req, res, next) => {
    android(req, res, (err?: unknown) => {
      if (err) {
        next(err as Error);
        return;
      }
      web(req, res, next);
    });
  };
}

/** Test helper: validate a package map the same way production refresh does. */
export function validateWanderweirdAtlasPackageForTests(
  files: Map<string, CachedFile>
): string | null {
  return assertUsablePackage(files);
}
