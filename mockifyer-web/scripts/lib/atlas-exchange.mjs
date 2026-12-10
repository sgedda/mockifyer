/**
 * Scrubbed, normalised per-endpoint request/response exchange snapshots for
 * Atlas run review (code-review style diffs).
 *
 * Prefer full teardown `atlas-events.json` (headers + body previews). Fall back
 * to slim `#atlas-data` events + `bodies-search.json`. Bodies omitted by scrub
 * or never captured become the sentinel `body not captured` — never raw secrets.
 */

import {
  endpointKey,
  hostAndPathFromUrl,
  isSecretParamName,
  parseAtlasDataScript,
  scrubUrlSecrets,
} from './atlas-run-diff.mjs';
import { sortKeysDeep, stableStringify, stableStringifyCompact } from './stable-json.mjs';

/** Max distinct variants retained per endpoint key. */
export const EXCHANGE_VARIANT_CAP = 3;

/** Sentinel when no body was captured / scrubbed out of the public package. */
export const BODY_NOT_CAPTURED = 'body not captured';

/**
 * Header names kept in exchange snapshots (lower-case). Secrets are scrubbed
 * even if listed; this is a allow-list to keep snapshots small.
 */
export const SELECTED_REQUEST_HEADERS = [
  'accept',
  'accept-language',
  'content-type',
  'x-request-id',
  'x-correlation-id',
  'x-mockifyer-request-id',
];

export const SELECTED_RESPONSE_HEADERS = [
  'content-type',
  'cache-control',
  'x-request-id',
  'x-correlation-id',
  'x-mockifyer-request-id',
];

/**
 * Documented ignore list for volatile values / keys.
 * Keys matching these names (case-insensitive, `-`/`_` normalised) become typed placeholders.
 */
export const VOLATILE_KEY_PATTERNS = [
  /^timestamp$/i,
  /^timestamps?$/i,
  /^created_?at$/i,
  /^updated_?at$/i,
  /^deleted_?at$/i,
  /^date$/i,
  /^time$/i,
  /^duration(_?ms)?$/i,
  /^elapsed(_?ms)?$/i,
  /^latency(_?ms)?$/i,
  /request_?id$/i,
  /correlation_?id$/i,
  /trace_?id$/i,
  /span_?id$/i,
  /^nonce$/i,
  /^etag$/i,
  /^cb$/i,
  /^_t$/i,
  /^cache_?buster$/i,
  /^expires?$/i,
  /^exp$/i,
  /^iat$/i,
];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const HEX_HASH_RE = /^[0-9a-f]{32,64}$/i;
const ID_LIKE_KEYS = new Set([
  'id',
  'key',
  'name',
  'slug',
  'code',
  'path',
  'method',
  'operation',
  'operationname',
  'userid',
  'user_id',
]);

/**
 * @param {string} name
 */
export function isVolatileKeyName(name) {
  const normalized = String(name).toLowerCase().replace(/-/g, '_');
  return VOLATILE_KEY_PATTERNS.some((re) => re.test(normalized));
}

/**
 * Replace volatile scalar values with typed placeholders.
 * @param {unknown} value
 * @param {{ showIgnored?: boolean }} [opts]
 */
export function normalizeVolatileValue(value, opts = {}) {
  const showIgnored = opts.showIgnored === true;
  if (typeof value === 'string') {
    if (UUID_RE.test(value)) return showIgnored ? value : '<uuid>';
    if (ISO_DATE_RE.test(value)) return showIgnored ? value : '<timestamp>';
    if (HEX_HASH_RE.test(value) && value.length >= 32) return showIgnored ? value : '<hash>';
    if (/^\d{10,13}$/.test(value)) return showIgnored ? value : '<timestamp>';
    return scrubUrlSecrets(value);
  }
  if (typeof value === 'number') {
    // Epoch ms / seconds heuristics for bare numbers only when caller passes via key path.
    return value;
  }
  return value;
}

/**
 * Deep-normalise JSON-like values: stable keys, volatile placeholders, scrub URLs.
 * Arrays of objects are sorted by id-like keys when present.
 *
 * @param {unknown} value
 * @param {{ showIgnored?: boolean, keyHint?: string }} [opts]
 */
export function normalizeExchangeValue(value, opts = {}) {
  const showIgnored = opts.showIgnored === true;
  const keyHint = opts.keyHint || '';

  if (value == null) return value;

  if (typeof value === 'string') {
    if (keyHint && isVolatileKeyName(keyHint) && !showIgnored) {
      if (UUID_RE.test(value)) return '<uuid>';
      if (ISO_DATE_RE.test(value) || /^\d{10,13}$/.test(value)) return '<timestamp>';
      return '<volatile>';
    }
    return normalizeVolatileValue(value, opts);
  }

  if (typeof value === 'number') {
    if (keyHint && isVolatileKeyName(keyHint) && !showIgnored) {
      return '<timestamp>';
    }
    return value;
  }

  if (typeof value === 'boolean') return value;

  if (Array.isArray(value)) {
    const items = value.map((item) => normalizeExchangeValue(item, opts));
    if (items.length && items.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
      return sortObjectArray(items);
    }
    return items;
  }

  if (typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [rawKey, rawVal] of Object.entries(value)) {
      if (isSecretParamName(rawKey) || /token|secret|password|apikey|authorization|credential/i.test(rawKey)) {
        out[rawKey] = '<redacted>';
        continue;
      }
      if (isVolatileKeyName(rawKey) && !showIgnored) {
        out[rawKey] = pickPlaceholderForValue(rawVal);
        continue;
      }
      out[rawKey] = normalizeExchangeValue(rawVal, { ...opts, keyHint: rawKey });
    }
    return sortKeysDeep(out);
  }

  return value;
}

function pickPlaceholderForValue(value) {
  if (typeof value === 'string') {
    if (UUID_RE.test(value)) return '<uuid>';
    if (ISO_DATE_RE.test(value) || /^\d{10,13}$/.test(value)) return '<timestamp>';
    return '<volatile>';
  }
  if (typeof value === 'number') return '<timestamp>';
  return '<volatile>';
}

/**
 * @param {Record<string, unknown>[]} items
 */
function sortObjectArray(items) {
  const key = findIdLikeKey(items);
  if (!key) return items;
  return [...items].sort((a, b) => {
    const av = a[key] == null ? '' : String(a[key]);
    const bv = b[key] == null ? '' : String(b[key]);
    return av.localeCompare(bv);
  });
}

/**
 * @param {Record<string, unknown>[]} items
 */
function findIdLikeKey(items) {
  const counts = new Map();
  for (const item of items) {
    for (const k of Object.keys(item)) {
      const norm = k.toLowerCase().replace(/-/g, '_');
      if (ID_LIKE_KEYS.has(norm) || norm.endsWith('_id') || norm === 'id') {
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    }
  }
  let best = null;
  let bestN = 0;
  for (const [k, n] of counts) {
    if (n > bestN) {
      best = k;
      bestN = n;
    }
  }
  return best;
}

/**
 * Shape-only view: replace leaves with type names.
 * @param {unknown} value
 */
export function toShapeOnly(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return value.map((item) => toShapeOnly(item));
  if (typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = toShapeOnly(v);
    }
    return sortKeysDeep(out);
  }
  return typeof value;
}

/**
 * @param {unknown} headers
 * @param {string[]} allowList
 */
export function selectHeaders(headers, allowList) {
  if (!headers || typeof headers !== 'object') return {};
  const allow = new Set(allowList.map((h) => h.toLowerCase()));
  /** @type {Record<string, string>} */
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (!allow.has(lower)) continue;
    if (isSecretParamName(lower) || lower === 'authorization' || lower === 'cookie') {
      out[lower] = '<redacted>';
      continue;
    }
    out[lower] = scrubUrlSecrets(String(value ?? ''));
  }
  return sortKeysDeep(out);
}

/**
 * Parse body preview / bodies-search text into a normalised value.
 * @param {unknown} preview
 * @param {string | undefined} bodiesText
 * @param {boolean | undefined} truncated
 */
export function resolveBody(preview, bodiesText, truncated) {
  const raw =
    bodiesText != null && bodiesText !== ''
      ? bodiesText
      : preview != null && preview !== ''
        ? preview
        : null;
  if (raw == null) {
    return { body: BODY_NOT_CAPTURED, truncated: truncated === true, captured: false };
  }
  let parsed = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { body: BODY_NOT_CAPTURED, truncated: truncated === true, captured: false };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // GraphQL / plain text — keep as string after scrub
      parsed = scrubUrlSecrets(trimmed);
    }
  }
  const normalised = normalizeExchangeValue(parsed);
  // Belt-and-suspenders: never leave long token-like strings
  const compact = stableStringifyCompact(normalised);
  if (/apikey=|Bearer\s+[A-Za-z0-9._-]{8,}|password["']?\s*:/i.test(compact)) {
    return {
      body: normalizeExchangeValue(scrubSecretsDeep(parsed)),
      truncated: truncated === true,
      captured: true,
    };
  }
  return { body: normalised, truncated: truncated === true, captured: true };
}

function scrubSecretsDeep(value) {
  if (typeof value === 'string') {
    return scrubUrlSecrets(value).replace(/\bBearer\s+\S+/gi, 'Bearer <redacted>');
  }
  if (Array.isArray(value)) return value.map(scrubSecretsDeep);
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (isSecretParamName(k) || /token|secret|password|apikey|authorization|credential/i.test(k)) {
        out[k] = '<redacted>';
      } else {
        out[k] = scrubSecretsDeep(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * @param {string} url
 */
export function extractQueryParams(url) {
  try {
    const u = new URL(scrubUrlSecrets(url));
    /** @type {Record<string, string>} */
    const params = {};
    for (const [k, v] of u.searchParams.entries()) {
      if (isSecretParamName(k)) {
        params[k] = '<redacted>';
      } else {
        params[k] = String(normalizeVolatileValue(v));
      }
    }
    return sortKeysDeep(params);
  } catch {
    return {};
  }
}

/**
 * Fingerprint a variant for dedupe (ignores volatile fields via normalisation).
 * @param {object} variant
 */
export function variantFingerprint(variant) {
  return stableStringifyCompact({
    status: variant.response?.status ?? null,
    requestHeaders: variant.request?.headers ?? {},
    responseHeaders: variant.response?.headers ?? {},
    query: variant.request?.query ?? {},
    requestBody: variant.request?.body ?? BODY_NOT_CAPTURED,
    responseBody: variant.response?.body ?? BODY_NOT_CAPTURED,
  });
}

/**
 * Build exchange snapshot from Atlas events (+ optional bodies-search map).
 *
 * @param {object} options
 * @param {unknown[]} [options.events]
 * @param {string} [options.html]
 * @param {Record<string, string>} [options.bodiesSearch]
 * @param {string | null} [options.runId]
 * @param {string | null} [options.runUrl]
 * @param {string} [options.generatedAt]
 * @param {number} [options.variantCap]
 */
export function buildExchangeSnapshot(options = {}) {
  let events = Array.isArray(options.events) ? options.events : null;
  if (!events && options.html) {
    const data = parseAtlasDataScript(options.html);
    if (data && Array.isArray(data.events)) events = data.events;
  }
  if (!events) {
    throw new Error('Cannot build exchange snapshot: no events');
  }

  const bodiesSearch = options.bodiesSearch || {};
  const variantCap = options.variantCap ?? EXCHANGE_VARIANT_CAP;
  /** Max per-event calls retained for the playground (chains / replay). */
  const callCap = options.callCap ?? 2500;
  /** @type {Map<string, { key: string, method: string, host: string, path: string, variants: object[], fingerprints: Set<string> }>} */
  const byEndpoint = new Map();
  /** @type {object[]} */
  const calls = [];

  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const ev = /** @type {Record<string, unknown>} */ (raw);
    const method = String(ev.method || 'GET').toUpperCase();
    const url = typeof ev.url === 'string' ? ev.url : '';
    const { host, path } = hostAndPathFromUrl(url);
    const key = endpointKey(method, host, path);

    const reqBody = resolveBody(
      ev.requestBodyPreview,
      bodiesSearch[String(ev.id ?? '')] || bodiesSearch[String(ev.requestId ?? '')],
      ev.requestBodyTruncated === true
    );
    // Response bodies: prefer preview; bodies-search is often request GraphQL text only
    const resBody = resolveBody(ev.responseBodyPreview, undefined, ev.responseBodyTruncated === true);

    const request = {
      query: extractQueryParams(url),
      headers: selectHeaders(ev.requestHeaders, SELECTED_REQUEST_HEADERS),
      body: reqBody.captured ? reqBody.body : BODY_NOT_CAPTURED,
      bodyTruncated: reqBody.truncated,
    };
    const response = {
      status: typeof ev.status === 'number' ? ev.status : null,
      headers: selectHeaders(ev.responseHeaders, SELECTED_RESPONSE_HEADERS),
      body: resBody.captured ? resBody.body : BODY_NOT_CAPTURED,
      bodyTruncated: resBody.truncated,
    };

    const variant = { request, response };

    if (calls.length < callCap) {
      let scrubbedUrl = scrubUrlSecrets(url);
      try {
        // Drop credentials / rebuild from host+path+scrubbed query for stability
        const u = new URL(scrubbedUrl);
        scrubbedUrl = `${u.protocol}//${u.host}${u.pathname}${u.search}`;
      } catch {
        /* keep scrubbedUrl */
      }
      calls.push({
        requestId: typeof ev.requestId === 'string' ? ev.requestId : typeof ev.id === 'string' ? ev.id : null,
        parentRequestId: typeof ev.parentRequestId === 'string' ? ev.parentRequestId : null,
        key,
        method,
        host,
        path,
        url: scrubbedUrl,
        request,
        response,
      });
    }

    const fp = variantFingerprint(variant);
    let row = byEndpoint.get(key);
    if (!row) {
      row = { key, method, host, path, variants: [], fingerprints: new Set() };
      byEndpoint.set(key, row);
    }
    if (row.fingerprints.has(fp)) continue;
    if (row.variants.length >= variantCap) continue;
    row.fingerprints.add(fp);
    row.variants.push(variant);
  }

  const endpoints = [...byEndpoint.values()]
    .map((row) => ({
      key: row.key,
      method: row.method,
      host: row.host,
      path: row.path,
      variants: row.variants,
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  return {
    version: 1,
    scrubbed: true,
    kind: 'exchange',
    generatedAt: options.generatedAt || new Date().toISOString(),
    runId: options.runId ?? null,
    runUrl: options.runUrl ?? null,
    variantCap,
    endpoints,
    calls,
  };
}

/**
 * Strip volatile run metadata for deterministic git / content hashing.
 * @param {object} snapshot
 */
export function toDeterministicExchangeContent(snapshot) {
  return {
    version: snapshot.version,
    scrubbed: snapshot.scrubbed,
    kind: snapshot.kind,
    variantCap: snapshot.variantCap,
    endpoints: snapshot.endpoints,
    // Playground chain graph (optional on older snapshots)
    ...(Array.isArray(snapshot.calls) ? { calls: snapshot.calls } : {}),
  };
}

/**
 * @param {object} snapshot
 */
export function serializeExchangeSnapshot(snapshot) {
  return stableStringify(toDeterministicExchangeContent(snapshot));
}

/**
 * Diff two exchange snapshots for the review UI grouping.
 * @param {object | null | undefined} previous
 * @param {object} current
 */
export function diffExchangeSnapshots(previous, current) {
  const prevMap = new Map((previous?.endpoints || []).map((e) => [e.key, e]));
  const currMap = new Map((current?.endpoints || []).map((e) => [e.key, e]));

  const added = [];
  const removed = [];
  const changed = [];
  const unchanged = [];

  for (const [key, after] of currMap) {
    const before = prevMap.get(key);
    if (!before) {
      added.push({ key, after, badges: ['added'] });
      continue;
    }
    const badges = exchangeChangeBadges(before, after);
    if (badges.length) {
      changed.push({ key, before, after, badges });
    } else {
      unchanged.push({ key, before, after, badges: [] });
    }
  }
  for (const [key, before] of prevMap) {
    if (!currMap.has(key)) {
      removed.push({ key, before, badges: ['removed'] });
    }
  }

  added.sort((a, b) => a.key.localeCompare(b.key));
  removed.sort((a, b) => a.key.localeCompare(b.key));
  changed.sort((a, b) => a.key.localeCompare(b.key));
  unchanged.sort((a, b) => a.key.localeCompare(b.key));

  return {
    version: 1,
    scrubbed: true,
    kind: previous ? (changed.length || added.length || removed.length ? 'changed' : 'unchanged') : 'no_previous',
    from: previous
      ? { runId: previous.runId ?? null, generatedAt: previous.generatedAt ?? null, runUrl: previous.runUrl ?? null }
      : null,
    to: {
      runId: current.runId ?? null,
      generatedAt: current.generatedAt ?? null,
      runUrl: current.runUrl ?? null,
    },
    added,
    removed,
    changed,
    unchanged,
  };
}

/**
 * @param {object} before
 * @param {object} after
 * @returns {string[]}
 */
export function exchangeChangeBadges(before, after) {
  const a = before.variants?.[0];
  const b = after.variants?.[0];
  if (!a || !b) return ['response body'];
  /** @type {string[]} */
  const badges = [];
  if (a.response?.status !== b.response?.status) badges.push('status');
  if (stableStringifyCompact(a.request?.headers) !== stableStringifyCompact(b.request?.headers)) {
    badges.push('headers');
  } else if (
    stableStringifyCompact(a.response?.headers) !== stableStringifyCompact(b.response?.headers)
  ) {
    badges.push('headers');
  }
  if (stableStringifyCompact(a.request?.body) !== stableStringifyCompact(b.request?.body)) {
    badges.push('request body');
  }
  if (stableStringifyCompact(a.response?.body) !== stableStringifyCompact(b.response?.body)) {
    badges.push('response body');
  }
  const shapeA = stableStringifyCompact(toShapeOnly({ req: a.request?.body, res: a.response?.body }));
  const shapeB = stableStringifyCompact(toShapeOnly({ req: b.request?.body, res: b.response?.body }));
  if (shapeA !== shapeB) badges.push('schema/shape');
  // Deduplicate while preserving order
  return [...new Set(badges)];
}

/**
 * Assert a planted secret never appears in serialised exchange output.
 * @param {string} text
 * @param {string[]} secrets
 */
export function assertNoSecretLeak(text, secrets) {
  for (const secret of secrets) {
    if (!secret) continue;
    if (text.includes(secret)) {
      throw new Error(`Secret leaked into exchange output: ${secret.slice(0, 8)}…`);
    }
  }
}
