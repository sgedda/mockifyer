/**
 * Filter DevTools / browser HAR entries down to API-like traffic for Atlas import.
 * App-agnostic: no product-specific hosts or paths.
 */

import type { HarEntry } from './atlas-har';

/** Chrome `_resourceType` values we treat as XHR/fetch API calls. */
const API_RESOURCE_TYPES = new Set(['fetch', 'xhr']);

/** Chrome `_resourceType` values that are never API traffic. */
const STATIC_RESOURCE_TYPES = new Set([
  'document',
  'stylesheet',
  'script',
  'image',
  'font',
  'media',
  'websocket',
  'manifest',
  'ping',
  'cspviolationreport',
  'preflight',
  'signed-exchange',
  'texttrack',
  'eventsource',
]);

const STATIC_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.map',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.svg',
  '.ico',
  '.bmp',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.otf',
  '.mp3',
  '.mp4',
  '.webm',
  '.ogg',
  '.wav',
  '.wasm',
  '.html',
  '.htm',
  '.xhtml',
]);

export type HarFilterReason =
  | 'image'
  | 'script'
  | 'stylesheet'
  | 'document'
  | 'font'
  | 'media'
  | 'wasm'
  | 'websocket'
  | 'data'
  | 'blob'
  | 'extension'
  | 'static-ext'
  | 'resource-type'
  | 'excluded'
  | 'not-included'
  | 'other';

export interface FilterHarEntriesOptions {
  /** Keep every entry (no API filter). Default false. */
  includeAll?: boolean;
  /**
   * URL patterns (glob with `*`/`?`, or `/regex/flags`).
   * When set without `includeAll`, acts as a **whitelist** (only matching URLs
   * are kept). With `includeAll`, matching URLs are force-kept (redundant with
   * keep-all, but still useful alongside excludes).
   */
  include?: string[];
  /** URL patterns that force-drop matching entries. */
  exclude?: string[];
  /**
   * Keep `text/html` responses when the URL looks like an API host/path
   * (`api.` host label, `/api/`, `/graphql`, etc.). Default false.
   */
  keepHtmlFromApiHosts?: boolean;
}

export interface HarFilterResult {
  kept: HarEntry[];
  filtered: HarEntry[];
  /** Counts of filtered entries by reason (only reasons with count > 0). */
  filteredByReason: Record<string, number>;
  total: number;
  keptCount: number;
  filteredCount: number;
}

function chromeResourceType(entry: HarEntry): string | undefined {
  const raw = (entry as HarEntry & { _resourceType?: unknown })._resourceType;
  if (typeof raw !== 'string') return undefined;
  const t = raw.trim().toLowerCase();
  return t || undefined;
}

function mimeTypeOf(entry: HarEntry): string {
  const mime = entry.response?.content?.mimeType || '';
  return mime.split(';')[0]!.trim().toLowerCase();
}

function responseBodyText(entry: HarEntry): string | undefined {
  const content = entry.response?.content;
  if (!content?.text) return undefined;
  if (content.encoding === 'base64') {
    try {
      if (typeof Buffer !== 'undefined') {
        return Buffer.from(content.text, 'base64').toString('utf8');
      }
    } catch {
      return content.text;
    }
  }
  return content.text;
}

function looksLikeJsonBody(text: string | undefined): boolean {
  if (!text) return false;
  const t = text.trim();
  if (!t) return false;
  if (t.startsWith('{') || t.startsWith('[')) return true;
  return false;
}

function isJsonishMime(mime: string, body: string | undefined): boolean {
  if (!mime) return false;
  if (mime === 'application/json' || mime.endsWith('+json')) return true;
  if (mime.startsWith('application/graphql')) return true;
  if (mime === 'application/x-ndjson' || mime === 'application/ndjson') return true;
  if (mime === 'text/json') return true;
  if (mime === 'text/plain' && looksLikeJsonBody(body)) return true;
  return false;
}

function isXmlSoapMime(mime: string): boolean {
  if (!mime) return false;
  if (mime === 'application/xml' || mime === 'text/xml') return true;
  if (mime === 'application/soap+xml' || mime.endsWith('+xml')) return true;
  return false;
}

function isStaticAssetMime(mime: string): boolean {
  if (!mime) return false;
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return true;
  if (mime === 'text/css') return true;
  if (
    mime === 'application/javascript' ||
    mime === 'text/javascript' ||
    mime === 'application/x-javascript' ||
    mime === 'application/ecmascript'
  ) {
    return true;
  }
  if (mime.startsWith('image/')) return true;
  if (mime.startsWith('font/') || mime === 'application/font-woff' || mime === 'application/font-woff2') {
    return true;
  }
  if (mime.startsWith('audio/') || mime.startsWith('video/')) return true;
  if (mime === 'application/wasm') return true;
  return false;
}

function reasonForStaticMime(mime: string): HarFilterReason {
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'document';
  if (mime === 'text/css') return 'stylesheet';
  if (mime.includes('javascript') || mime.includes('ecmascript')) return 'script';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('font/') || mime.includes('font-woff')) return 'font';
  if (mime.startsWith('audio/') || mime.startsWith('video/')) return 'media';
  if (mime === 'application/wasm') return 'wasm';
  return 'other';
}

function reasonForResourceType(type: string): HarFilterReason {
  if (type === 'image') return 'image';
  if (type === 'script') return 'script';
  if (type === 'stylesheet') return 'stylesheet';
  if (type === 'document') return 'document';
  if (type === 'font') return 'font';
  if (type === 'media') return 'media';
  if (type === 'websocket') return 'websocket';
  return 'resource-type';
}

function urlPathExtension(url: string): string | undefined {
  try {
    const u = new URL(url);
    const path = u.pathname;
    const slash = path.lastIndexOf('/');
    const name = slash >= 0 ? path.slice(slash + 1) : path;
    const dot = name.lastIndexOf('.');
    if (dot <= 0) return undefined;
    return name.slice(dot).toLowerCase();
  } catch {
    const clean = url.split('?')[0]!.split('#')[0]!;
    const slash = clean.lastIndexOf('/');
    const name = slash >= 0 ? clean.slice(slash + 1) : clean;
    const dot = name.lastIndexOf('.');
    if (dot <= 0) return undefined;
    return name.slice(dot).toLowerCase();
  }
}

function looksLikeApiHostOrPath(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();
    if (host === 'api' || host.startsWith('api.') || host.includes('.api.')) return true;
    if (path.includes('/api/') || path.startsWith('/api')) return true;
    if (path.includes('/graphql') || path.endsWith('/graphql')) return true;
    if (path.includes('/v1/') || path.includes('/v2/') || path.includes('/v3/')) return true;
    return false;
  } catch {
    const lower = url.toLowerCase();
    return (
      lower.includes('/api/') ||
      lower.includes('/graphql') ||
      lower.includes('://api.')
    );
  }
}

/**
 * Compile a user pattern: `/regex/flags` → RegExp, otherwise glob (`*` / `?`).
 */
export function compileUrlPattern(pattern: string): RegExp {
  const trimmed = pattern.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('/')) {
    const lastSlash = trimmed.lastIndexOf('/');
    if (lastSlash > 0) {
      const body = trimmed.slice(1, lastSlash);
      const flags = trimmed.slice(lastSlash + 1) || undefined;
      return new RegExp(body, flags);
    }
  }
  // Escape regex specials then restore glob wildcards.
  const escaped = trimmed
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

/** Candidate strings so globs like `*.js` still match URLs with `?v=` cache busters. */
export function urlMatchCandidates(url: string): string[] {
  const raw = url || '';
  const out: string[] = [];
  const push = (value: string | undefined) => {
    if (!value) return;
    if (!out.includes(value)) out.push(value);
  };
  push(raw);
  try {
    const u = new URL(raw);
    push(`${u.origin}${u.pathname}`);
    push(u.pathname);
    push(`${u.pathname}${u.search}`);
  } catch {
    const noHash = raw.split('#')[0] || raw;
    push(noHash);
    const q = noHash.indexOf('?');
    if (q >= 0) push(noHash.slice(0, q));
  }
  return out;
}

function matchesAny(url: string, patterns: string[] | undefined): boolean {
  if (!patterns?.length) return false;
  const candidates = urlMatchCandidates(url);
  for (const p of patterns) {
    try {
      const re = compileUrlPattern(p);
      if (candidates.some((c) => re.test(c))) return true;
    } catch {
      // Invalid regex — ignore that pattern.
    }
  }
  return false;
}

function hasNonGetBody(entry: HarEntry): boolean {
  const method = (entry.request?.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return false;
  const post = entry.request?.postData;
  if (!post) return false;
  if (typeof post.text === 'string' && post.text.length > 0) return true;
  if (typeof entry.request.bodySize === 'number' && entry.request.bodySize > 0) return true;
  return false;
}

/**
 * Classify whether a HAR entry should be kept for Atlas, and why it was dropped.
 * Returns `null` when kept.
 *
 * Semantics:
 * - `--exclude` always wins (force-drop).
 * - When `--include` patterns are set (and not `--include-all`), they act as a
 *   whitelist — only matching URLs are kept.
 * - `--include-all` keeps everything not excluded.
 * - Otherwise the default API-like heuristic filter applies.
 */
export function classifyHarEntryDropReason(
  entry: HarEntry,
  options: FilterHarEntriesOptions = {}
): HarFilterReason | null {
  const url = entry.request?.url || '';
  const lowerUrl = url.toLowerCase();

  if (matchesAny(url, options.exclude)) {
    return 'excluded';
  }

  const hasInclude = Boolean(options.include?.length);
  if (hasInclude && !options.includeAll) {
    // Whitelist mode: only keep matching URLs (exclude already applied).
    return matchesAny(url, options.include) ? null : 'not-included';
  }

  if (matchesAny(url, options.include)) {
    return null;
  }
  if (options.includeAll) {
    return null;
  }

  if (lowerUrl.startsWith('data:')) return 'data';
  if (lowerUrl.startsWith('blob:')) return 'blob';
  if (lowerUrl.startsWith('chrome-extension:') || lowerUrl.startsWith('moz-extension:')) {
    return 'extension';
  }
  if (lowerUrl.startsWith('ws:') || lowerUrl.startsWith('wss:')) return 'websocket';

  const resourceType = chromeResourceType(entry);
  if (resourceType) {
    if (API_RESOURCE_TYPES.has(resourceType)) {
      return null;
    }
    if (resourceType === 'websocket') return 'websocket';
    if (STATIC_RESOURCE_TYPES.has(resourceType)) {
      return reasonForResourceType(resourceType);
    }
    // Unknown Chrome type — fall through to heuristics.
  }

  const mime = mimeTypeOf(entry);
  const body = responseBodyText(entry);

  if (mime === 'text/html' || mime === 'application/xhtml+xml') {
    if (options.keepHtmlFromApiHosts && looksLikeApiHostOrPath(url)) {
      return null;
    }
    return 'document';
  }

  if (isStaticAssetMime(mime)) {
    return reasonForStaticMime(mime);
  }

  const ext = urlPathExtension(url);
  if (ext && STATIC_EXTENSIONS.has(ext)) {
    if (ext === '.html' || ext === '.htm' || ext === '.xhtml') return 'document';
    if (ext === '.css') return 'stylesheet';
    if (ext === '.js' || ext === '.mjs' || ext === '.cjs' || ext === '.map') return 'script';
    if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.ico', '.bmp'].includes(ext)) {
      return 'image';
    }
    if (['.woff', '.woff2', '.ttf', '.eot', '.otf'].includes(ext)) return 'font';
    if (['.mp3', '.mp4', '.webm', '.ogg', '.wav'].includes(ext)) return 'media';
    if (ext === '.wasm') return 'wasm';
    return 'static-ext';
  }

  if (isJsonishMime(mime, body) || isXmlSoapMime(mime)) {
    return null;
  }
  if (hasNonGetBody(entry)) {
    return null;
  }

  // No strong API signal — drop as other (avoids polluting Atlas with opaque GETs).
  return 'other';
}

/**
 * Filter HAR entries to API-like traffic for Atlas import.
 */
export function filterHarEntriesForAtlas(
  entries: readonly HarEntry[],
  options: FilterHarEntriesOptions = {}
): HarFilterResult {
  const kept: HarEntry[] = [];
  const filtered: HarEntry[] = [];
  const filteredByReason: Record<string, number> = {};

  for (const entry of entries) {
    if (!entry?.request) {
      filtered.push(entry);
      filteredByReason.other = (filteredByReason.other || 0) + 1;
      continue;
    }
    const reason = classifyHarEntryDropReason(entry, options);
    if (reason == null) {
      kept.push(entry);
    } else {
      filtered.push(entry);
      filteredByReason[reason] = (filteredByReason[reason] || 0) + 1;
    }
  }

  return {
    kept,
    filtered,
    filteredByReason,
    total: entries.length,
    keptCount: kept.length,
    filteredCount: filtered.length,
  };
}

/**
 * One-line CLI summary, e.g.
 * `Imported 34 of 212 entries (178 filtered: 90 image, 40 script, …)`.
 */
export function formatHarImportSummary(result: HarFilterResult): string {
  const { keptCount, total, filteredCount, filteredByReason } = result;
  if (filteredCount === 0) {
    return `Imported ${keptCount} of ${total} entries`;
  }
  const parts = Object.entries(filteredByReason)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([reason, n]) => `${n} ${reason}`);
  return `Imported ${keptCount} of ${total} entries (${filteredCount} filtered: ${parts.join(', ')})`;
}
