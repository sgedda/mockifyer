/**
 * Field-level body shapes for Atlas run snapshots (key paths + value types, no values).
 *
 * Used by atlas-run-diff to detect response/request schema drift and GraphQL
 * selection-set changes between archived runs — without storing secrets or payloads.
 */

import crypto from 'crypto';
import { sortKeysDeep, stableStringifyCompact } from './stable-json.mjs';

/** Short content hash prefix length (hex chars). */
export const SHAPE_HASH_LEN = 16;

/** Sentinel when no JSON body was available to shape. */
export const SHAPE_NOT_CAPTURED = null;

/** Same credential-name rules as atlas-run-diff / public scrub (keep local to avoid cycles). */
const SECRET_PARAM_EXACT = new Set([
  'key',
  'auth',
  'authorization',
  'signature',
  'sig',
  'marker',
  'access_key',
]);

/**
 * @param {string} name
 */
function isSecretParamName(name) {
  const normalized = String(name).toLowerCase().replace(/-/g, '_');
  if (SECRET_PARAM_EXACT.has(normalized)) return true;
  return (
    normalized.includes('token') ||
    normalized.includes('secret') ||
    normalized.includes('password') ||
    normalized.includes('apikey') ||
    normalized.includes('api_key') ||
    normalized.includes('credential') ||
    normalized.includes('signature')
  );
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function jsonValueType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  const t = typeof value;
  if (t === 'string' || t === 'number' || t === 'boolean') return t;
  if (t === 'object') return 'object';
  return 'unknown';
}

/**
 * Skip secret-named keys entirely (paths must never carry values or secret names' values).
 * @param {string} key
 */
export function shouldOmitShapeKey(key) {
  if (!key) return true;
  if (isSecretParamName(key)) return true;
  return /token|secret|password|apikey|authorization|credential/i.test(key);
}

/**
 * Walk a JSON value into a map of dotted paths → type names.
 * Arrays use `[]` (first element / merged element schema).
 *
 * @param {unknown} value
 * @param {string} [prefix]
 * @param {Record<string, string>} [out]
 * @returns {Record<string, string>}
 */
export function collectFieldPaths(value, prefix = '', out = {}) {
  if (value === undefined) return out;

  if (Array.isArray(value)) {
    const path = prefix ? `${prefix}[]` : '[]';
    if (value.length === 0) {
      out[path] = mergeType(out[path], 'array');
      return out;
    }
    // Merge element shapes (union of keys across samples when callers merge maps).
    for (const item of value) {
      if (item !== null && typeof item === 'object') {
        collectFieldPaths(item, path, out);
      } else {
        out[path] = mergeType(out[path], jsonValueType(item));
      }
    }
    return out;
  }

  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value);
    if (!entries.length) {
      if (prefix) out[prefix] = mergeType(out[prefix], 'object');
      return out;
    }
    for (const [key, child] of entries) {
      if (shouldOmitShapeKey(key)) continue;
      const path = prefix ? `${prefix}.${key}` : key;
      if (child !== null && typeof child === 'object') {
        collectFieldPaths(child, path, out);
      } else {
        out[path] = mergeType(out[path], jsonValueType(child));
      }
    }
    return out;
  }

  if (prefix) {
    out[prefix] = mergeType(out[prefix], jsonValueType(value));
  }
  return out;
}

/**
 * @param {string | undefined} existing
 * @param {string} next
 */
export function mergeType(existing, next) {
  if (!existing) return next;
  if (existing === next) return existing;
  const parts = new Set([...existing.split('|'), ...next.split('|')].filter(Boolean));
  return [...parts].sort().join('|');
}

/**
 * Merge two path→type maps (union of paths; type unions on conflict).
 * @param {Record<string, string>} a
 * @param {Record<string, string>} b
 */
export function mergeFieldMaps(a, b) {
  /** @type {Record<string, string>} */
  const out = { ...(a || {}) };
  for (const [path, type] of Object.entries(b || {})) {
    out[path] = mergeType(out[path], type);
  }
  return out;
}

/**
 * Stable hash of a field map (sorted keys).
 * @param {Record<string, string> | null | undefined} fields
 */
export function hashFieldMap(fields) {
  if (!fields || !Object.keys(fields).length) return null;
  const digest = crypto
    .createHash('sha256')
    .update(stableStringifyCompact(sortKeysDeep(fields)))
    .digest('hex');
  return digest.slice(0, SHAPE_HASH_LEN);
}

/**
 * Build a compact shape record from a JSON-like body (or null if not captured).
 * @param {unknown} body
 * @returns {{ fields: Record<string, string>, hash: string } | null}
 */
export function buildBodyShape(body) {
  if (body == null) return SHAPE_NOT_CAPTURED;
  if (typeof body === 'string') {
    const trimmed = body.trim();
    if (!trimmed || trimmed === 'body not captured') return SHAPE_NOT_CAPTURED;
    // GraphQL query documents are handled separately; treat plain strings as opaque.
    if (looksLikeGraphqlDocument(trimmed)) return SHAPE_NOT_CAPTURED;
    try {
      return buildBodyShape(JSON.parse(trimmed));
    } catch {
      return { fields: { $: 'string' }, hash: hashFieldMap({ $: 'string' }) };
    }
  }
  if (typeof body !== 'object') {
    const fields = { $: jsonValueType(body) };
    return { fields, hash: hashFieldMap(fields) };
  }
  const fields = sortKeysDeep(collectFieldPaths(body));
  if (!Object.keys(fields).length) return SHAPE_NOT_CAPTURED;
  return { fields: /** @type {Record<string, string>} */ (fields), hash: hashFieldMap(fields) };
}

/**
 * Historical exchange scrubbing collapsed volatile arrays (e.g. `daily.time`) to a
 * scalar `"<volatile>"`, so backfilled shapes recorded `daily.time` while event-based
 * shapes correctly record `daily.time[]`. Treat `path` ↔ `path[]` as the same key
 * when one side is missing the other form.
 * @param {string} path
 * @param {Set<string>} keys
 */
function hasPathOrArrayForm(path, keys) {
  if (keys.has(path)) return path;
  if (path.endsWith('[]')) {
    const bare = path.slice(0, -2);
    if (keys.has(bare)) return bare;
  } else if (keys.has(`${path}[]`)) {
    return `${path}[]`;
  }
  return null;
}

/**
 * Diff two shape records.
 * @param {{ fields?: Record<string, string> } | null | undefined} previous
 * @param {{ fields?: Record<string, string> } | null | undefined} current
 */
export function diffBodyShapes(previous, current) {
  const before = previous?.fields || {};
  const after = current?.fields || {};
  const prevKeys = new Set(Object.keys(before));
  const currKeys = new Set(Object.keys(after));

  const matchedPrev = new Set();
  const matchedCurr = new Set();

  /** @type {{ path: string, before: string, after: string }[]} */
  const typeChanged = [];

  for (const path of [...currKeys].sort()) {
    const prevPath = hasPathOrArrayForm(path, prevKeys);
    if (!prevPath) continue;
    matchedCurr.add(path);
    matchedPrev.add(prevPath);
    const canonical = path.endsWith('[]') || prevPath.endsWith('[]')
      ? path.endsWith('[]')
        ? path
        : prevPath
      : path;
    if (before[prevPath] !== after[path]) {
      typeChanged.push({
        path: canonical,
        before: before[prevPath],
        after: after[path],
      });
    }
  }

  const added = [...currKeys].filter((k) => !matchedCurr.has(k)).sort();
  const removed = [...prevKeys].filter((k) => !matchedPrev.has(k)).sort();

  return {
    added,
    removed,
    typeChanged,
    hasChanges: added.length > 0 || removed.length > 0 || typeChanged.length > 0,
  };
}

/**
 * @param {string} text
 */
export function looksLikeGraphqlDocument(text) {
  if (!text || typeof text !== 'string') return false;
  const t = text.trim();
  return /^(#\s*operationName:|(query|mutation|subscription)\b)/.test(t);
}

/**
 * Best-effort operation name from a GraphQL HTTP body (object or document string).
 * @param {unknown} body
 * @returns {string | null}
 */
export function extractGraphqlOperationName(body) {
  const doc = coerceGraphqlDocument(body);
  if (!doc) return null;
  if (doc.operationName && typeof doc.operationName === 'string' && doc.operationName.trim()) {
    return doc.operationName.trim();
  }
  const m = String(doc.query || '').match(
    /\b(?:query|mutation|subscription)\s+([_A-Za-z][_0-9A-Za-z]*)/
  );
  return m?.[1] ?? null;
}

/**
 * @param {unknown} body
 * @returns {{ query: string, operationName?: string | null, variables?: unknown } | null}
 */
export function coerceGraphqlDocument(body) {
  if (body == null) return null;
  if (typeof body === 'string') {
    const trimmed = body.trim();
    if (!trimmed) return null;
    if (looksLikeGraphqlDocument(trimmed)) {
      const opMatch = /^\s*#\s*operationName:\s*([A-Za-z_][A-Za-z0-9_]*)/m.exec(trimmed);
      return {
        query: trimmed.replace(/^\s*#\s*operationName:[^\n]*\n?/, ''),
        operationName: opMatch?.[1] ?? null,
      };
    }
    try {
      return coerceGraphqlDocument(JSON.parse(trimmed));
    } catch {
      return null;
    }
  }
  if (typeof body === 'object' && !Array.isArray(body)) {
    const obj = /** @type {Record<string, unknown>} */ (body);
    if (typeof obj.query === 'string' && obj.query.trim()) {
      return {
        query: obj.query,
        operationName: typeof obj.operationName === 'string' ? obj.operationName : null,
        variables: obj.variables,
      };
    }
  }
  return null;
}

/**
 * Light selection-set path extractor (no full GraphQL parser dependency).
 * Ignores fragments spreads' definitions lightly; collects nested field paths.
 *
 * @param {string} query
 * @returns {string[]}
 */
export function extractGraphqlSelectedFields(query) {
  if (!query || typeof query !== 'string') return [];
  // Strip comments and strings roughly so braces inside strings don't confuse the walk.
  let src = query
    .replace(/#[^\n]*/g, ' ')
    .replace(/"""[\s\S]*?"""/g, ' ')
    .replace(/"(?:\\.|[^"\\])*"/g, ' ');

  // Drop fragment definitions; keep fragment spreads as opaque markers.
  src = src.replace(/\bfragment\s+[_A-Za-z][_0-9A-Za-z]*\s+on\s+[_A-Za-z][_0-9A-Za-z]*\s*\{/g, '{');

  const start = src.search(/\b(?:query|mutation|subscription)\b/);
  if (start < 0) return [];
  const brace = src.indexOf('{', start);
  if (brace < 0) return [];

  /** @type {string[]} */
  const paths = [];
  walkSelection(src, brace, '', paths);
  return [...new Set(paths)].sort();
}

/**
 * @param {string} src
 * @param {number} openBrace
 * @param {string} prefix
 * @param {string[]} out
 * @returns {number} index after matching close brace
 */
function walkSelection(src, openBrace, prefix, out) {
  let i = openBrace + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '}') return i + 1;
    if (/\s/.test(ch) || ch === ',') {
      i += 1;
      continue;
    }
    if (ch === '.') {
      // ...fragmentSpread
      const m = src.slice(i).match(/^\.\.\.([_A-Za-z][_0-9A-Za-z]*)/);
      if (m) {
        const path = prefix ? `${prefix}....${m[1]}` : `...${m[1]}`;
        out.push(path);
        i += m[0].length;
        continue;
      }
    }
    // Optional alias: alias: field
    const fieldMatch = src.slice(i).match(/^([_A-Za-z][_0-9A-Za-z]*)\s*(?::\s*([_A-Za-z][_0-9A-Za-z]*))?/);
    if (!fieldMatch) {
      i += 1;
      continue;
    }
    const name = fieldMatch[2] || fieldMatch[1];
    i += fieldMatch[0].length;
    // Skip arguments (…)
    while (i < src.length && /\s/.test(src[i])) i += 1;
    if (src[i] === '(') {
      i = skipBalanced(src, i, '(', ')');
    }
    // Skip directives @foo(…)
    while (i < src.length && /\s/.test(src[i])) i += 1;
    while (src[i] === '@') {
      const dir = src.slice(i).match(/^@[_A-Za-z][_0-9A-Za-z]*/);
      i += dir ? dir[0].length : 1;
      while (i < src.length && /\s/.test(src[i])) i += 1;
      if (src[i] === '(') i = skipBalanced(src, i, '(', ')');
      while (i < src.length && /\s/.test(src[i])) i += 1;
    }
    const path = prefix ? `${prefix}.${name}` : name;
    if (src[i] === '{') {
      i = walkSelection(src, i, path, out);
    } else {
      out.push(path);
    }
  }
  return i;
}

/**
 * @param {string} src
 * @param {number} openIdx
 * @param {string} open
 * @param {string} close
 */
function skipBalanced(src, openIdx, open, close) {
  let depth = 0;
  for (let i = openIdx; i < src.length; i += 1) {
    if (src[i] === open) depth += 1;
    else if (src[i] === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return src.length;
}

/**
 * @param {unknown} body
 * @returns {{ operationName: string | null, selectedFields: string[], selectedFieldsHash: string | null } | null}
 */
export function buildGraphqlShape(body) {
  const doc = coerceGraphqlDocument(body);
  if (!doc?.query) return null;
  const operationName = extractGraphqlOperationName(doc) || inferOpFromQuery(doc.query);
  const selectedFields = extractGraphqlSelectedFields(doc.query);
  const selectedFieldsHash = selectedFields.length
    ? crypto
        .createHash('sha256')
        .update(stableStringifyCompact(selectedFields))
        .digest('hex')
        .slice(0, SHAPE_HASH_LEN)
    : null;
  return {
    operationName,
    selectedFields,
    selectedFieldsHash,
  };
}

/**
 * @param {string} query
 */
function inferOpFromQuery(query) {
  const m = query.match(/\b(?:query|mutation|subscription)\s+([_A-Za-z][_0-9A-Za-z]*)/);
  return m?.[1] ?? null;
}

/**
 * Diff GraphQL selected field path sets.
 * @param {string[] | null | undefined} previous
 * @param {string[] | null | undefined} current
 */
export function diffGraphqlSelections(previous, current) {
  const before = new Set(previous || []);
  const after = new Set(current || []);
  const added = [...after].filter((p) => !before.has(p)).sort();
  const removed = [...before].filter((p) => !after.has(p)).sort();
  return {
    added,
    removed,
    hasChanges: added.length > 0 || removed.length > 0,
  };
}

/**
 * Whether an HTTP path looks like a GraphQL endpoint.
 * @param {string} path
 */
export function isGraphqlPath(path) {
  return /\/graphql\/?$/i.test(path || '');
}

/**
 * Endpoint aggregation key; GraphQL POSTs append `#operationName` when known.
 * @param {string} method
 * @param {string} host
 * @param {string} pathTemplate
 * @param {string | null | undefined} operationName
 * @param {(method: string, host: string, path: string) => string} endpointKeyFn
 */
export function shapedEndpointKey(method, host, pathTemplate, operationName, endpointKeyFn) {
  const base = endpointKeyFn(method, host, pathTemplate);
  if (
    String(method || '').toUpperCase() === 'POST' &&
    isGraphqlPath(pathTemplate) &&
    operationName
  ) {
    return `${base}#${operationName}`;
  }
  return base;
}

/**
 * Strip `#operationName` suffix from an endpoint key.
 * @param {string} key
 */
export function baseEndpointKey(key) {
  const idx = String(key).indexOf('#');
  if (idx < 0) return key;
  // Only strip when it looks like METHOD host/path#Op
  const maybe = key.slice(idx + 1);
  if (/^[_A-Za-z][_0-9A-Za-z]*$/.test(maybe)) return key.slice(0, idx);
  return key;
}
