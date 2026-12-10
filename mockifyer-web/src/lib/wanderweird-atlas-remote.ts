/**
 * Serve /atlas/wanderweird/* from the latest scrubbed GitHub Pages package,
 * with an in-memory cache and filesystem fallback to the committed copy.
 *
 * Pages URL (published by e2e/drift deploy-pages after prepare-public-wanderweird-atlas):
 *   https://sgedda.github.io/mockifyer/atlas/wanderweird/
 *
 * Failed/empty remote refreshes never replace a good cache or the committed fallback.
 */

import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

const DEFAULT_REMOTE_BASE = 'https://sgedda.github.io/mockifyer/atlas/wanderweird';
const CACHE_TTL_MS = 30 * 60 * 1000; // ~30 minutes — within the "about an hour" SLA
const FETCH_TIMEOUT_MS = 12_000;
const WRAPPER_MARKER = 'atlas-origin-banner';

/** Files fetched from Pages when refreshing the cache. */
const REMOTE_FILES = [
  'index.html',
  'atlas.html',
  'bodies-search.json',
  'manifest.json',
  'snapshot.json',
  'latest-diff.json',
  'changelog.json',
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

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.md': 'text/markdown; charset=utf-8',
};

function contentTypeFor(fileName: string): string {
  return CONTENT_TYPES[path.extname(fileName).toLowerCase()] || 'application/octet-stream';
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
  // Production Railway (and similar) should pull from Pages; local/test stay on disk.
  if (env.NODE_ENV === 'production' || env.WANDERWEIRD_ATLAS_REMOTE === '1') {
    return DEFAULT_REMOTE_BASE;
  }
  return null;
}

export function getFallbackDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.WANDERWEIRD_ATLAS_FALLBACK_DIR) {
    return path.resolve(env.WANDERWEIRD_ATLAS_FALLBACK_DIR);
  }
  // dist/lib → ../public/atlas/wanderweird (built layout) or src/lib → ../../frontend/public/...
  const fromDist = path.join(__dirname, '../public/atlas/wanderweird');
  if (fs.existsSync(path.join(fromDist, 'index.html'))) {
    return fromDist;
  }
  return path.join(__dirname, '../../frontend/public/atlas/wanderweird');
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

async function fetchRemoteFile(
  baseUrl: string,
  fileName: RemoteFileName,
  fetchImpl: typeof fetch
): Promise<CachedFile | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${baseUrl}/${fileName}`, {
      signal: controller.signal,
      headers: { Accept: '*/*' },
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`GET ${fileName} → ${response.status}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    return {
      body: Buffer.from(arrayBuffer),
      contentType: contentTypeFor(fileName),
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface WanderweirdAtlasRemoteOptions {
  remoteBase?: string | null;
  fallbackDir?: string;
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
  /** Injected clock for tests. */
  now?: () => number;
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
  const fallbackDir = options.fallbackDir ?? getFallbackDir();
  const cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;

  let cache: AtlasCache = loadFallbackFiles(fallbackDir);
  let refreshPromise: Promise<void> | null = null;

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
        console.warn(`[wanderweird-atlas] remote refresh failed; keeping ${cache.source}: ${message}`);
        // Bump fetchedAt so we do not hammer a broken remote every request.
        cache = { ...cache, fetchedAt: now() };
      })
      .finally(() => {
        refreshPromise = null;
      });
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
    if (rel === '' || rel.endsWith('/')) {
      rel = 'index.html';
    }
    // Path traversal guard
    if (rel.includes('..') || path.isAbsolute(rel)) {
      return res.status(400).send('Invalid path');
    }

    const fileName = rel.split('/')[0] ?? '';
    const cached = cache.files.get(fileName);
    if (!cached) {
      // Fall through to express.static / 404 for unexpected names.
      return next();
    }

    res.setHeader('Content-Type', cached.contentType);
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.setHeader('X-Wanderweird-Atlas-Source', cache.source);
    if (cache.syncedAt) {
      res.setHeader('X-Wanderweird-Atlas-Synced-At', cache.syncedAt);
    }
    if (req.method === 'HEAD') {
      return res.status(200).end();
    }
    return res.status(200).send(cached.body);
  };
}

/** Test helper: validate a package map the same way production refresh does. */
export function validateWanderweirdAtlasPackageForTests(
  files: Map<string, CachedFile>
): string | null {
  return assertUsablePackage(files);
}
