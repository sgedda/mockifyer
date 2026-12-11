/**
 * Generic structured diff for Atlas request/response review.
 *
 * Normalises recorded bodies (nested/escaped JSON, GraphQL text form), walks
 * both trees by JSON path, classifies volatile value changes with heuristics,
 * and falls back to a line/word diff for plain text.
 *
 * Browser-safe: no Node builtins. Shared by unit tests and atlas-review-app.js.
 */

/** @typedef {'added' | 'removed' | 'changed'} DiffKind */

/**
 * @typedef {object} DiffChange
 * @property {string} path
 * @property {DiffKind} kind
 * @property {unknown} [before]
 * @property {unknown} [after]
 * @property {boolean} volatile
 * @property {string} [reason]
 */

/**
 * @typedef {object} StructuredDiffResult
 * @property {'structured' | 'text'} mode
 * @property {DiffChange[]} changes
 * @property {{ type: 'ctx' | 'add' | 'del', text: string, html?: string }[]} [textLines]
 * @property {{ real: number, volatile: number, onlyVolatile: boolean }} summary
 */

/**
 * @typedef {object} StructuredDiffOptions
 * @property {string[]} [ignorePaths] Exact or trailing-glob JSON paths to ignore
 * @property {(string | RegExp)[]} [ignoreKeyPatterns] Key-name patterns to treat as ignored/volatile
 * @property {boolean} [showVolatile] When false, callers may hide volatile rows
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const EPOCH_RE = /^\d{10,13}$/;
const HEX_HASH_RE = /^[0-9a-f]{32,64}$/i;
const HIGH_ENTROPY_RE = /^[A-Za-z0-9_-]{20,}$/;
/** prefix_ + random alnum suffix (e.g. pack_en7vtr4w, trip_a1b2c3d4). */
const PREFIX_ID_RE = /^([A-Za-z][A-Za-z0-9]*[_-])([A-Za-z0-9]{6,})$/;

const ID_LIKE_KEYS = new Set([
  'id',
  'key',
  'name',
  'slug',
  'code',
  'uuid',
  'userid',
  'user_id',
  'operation',
  'operationname',
]);

/** Default key-name patterns treated as volatile (same spirit as atlas-exchange). */
export const DEFAULT_IGNORE_KEY_PATTERNS = [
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
  /^expires?$/i,
  /^exp$/i,
  /^iat$/i,
];

const LONG_STRING_WORD_DIFF = 48;

/**
 * Try JSON.parse; return undefined on failure.
 * @param {string} text
 * @returns {unknown | undefined}
 */
export function tryParseJson(text) {
  if (typeof text !== 'string') return undefined;
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

/**
 * Recursively parse string values that are themselves JSON (incl. double-escaped).
 * Non-JSON strings are left as text. Objects/arrays are walked in place.
 * @param {unknown} value
 * @param {number} [depth]
 * @returns {unknown}
 */
export function deepParseJsonStrings(value, depth = 0) {
  if (depth > 12) return value;

  if (typeof value === 'string') {
    let current = value;
    for (let i = 0; i < 6; i += 1) {
      const parsed = tryParseJson(current);
      if (parsed === undefined) break;
      if (typeof parsed === 'string' && parsed !== current) {
        current = parsed;
        continue;
      }
      return deepParseJsonStrings(parsed, depth + 1);
    }
    return current;
  }

  if (Array.isArray(value)) {
    return value.map((item) => deepParseJsonStrings(item, depth + 1));
  }

  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = deepParseJsonStrings(v, depth + 1);
    }
    return out;
  }

  return value;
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
 * Pretty-print a GraphQL query document with brace-based indentation.
 * @param {string} query
 */
export function prettyPrintGraphql(query) {
  const src = String(query || '').replace(/\r\n/g, '\n').trim();
  if (!src) return '';
  /** @type {string[]} */
  const lines = [];
  let indent = 0;
  let buf = '';
  let inString = false;
  let stringQuote = '';
  let escaped = false;

  const flush = () => {
    const trimmed = buf.trim();
    if (trimmed) {
      lines.push(`${'  '.repeat(Math.max(0, indent))}${trimmed}`);
    }
    buf = '';
  };

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inString) {
      buf += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === stringQuote) {
        inString = false;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      stringQuote = ch;
      buf += ch;
      continue;
    }
    if (ch === '{') {
      buf += '{';
      flush();
      indent += 1;
      continue;
    }
    if (ch === '}') {
      flush();
      indent = Math.max(0, indent - 1);
      buf = '}';
      flush();
      continue;
    }
    if (ch === '\n') {
      flush();
      continue;
    }
    buf += ch;
  }
  flush();
  return lines.join('\n');
}

/**
 * Extract operation name from a GraphQL query string.
 * @param {string} query
 */
export function inferGraphqlOperationName(query) {
  const m = String(query || '').match(
    /\b(?:query|mutation|subscription)\s+([_A-Za-z][_0-9A-Za-z]*)/
  );
  return m?.[1] ?? null;
}

/**
 * Parse successive top-level JSON values from text (brace/bracket aware).
 * @param {string} text
 * @returns {unknown[]}
 */
export function parseSuccessiveJsonValues(text) {
  const src = String(text || '');
  /** @type {unknown[]} */
  const values = [];
  let i = 0;
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i += 1;
    if (i >= src.length) break;
    const start = i;
    const open = src[i];
    if (open !== '{' && open !== '[') break;
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (; i < src.length; i += 1) {
      const ch = src[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === open || (open === '{' && ch === '{') || (open === '[' && ch === '[')) {
        // count both braces/brackets of matching type for nested objects/arrays
      }
      if (ch === '{' || ch === '[') depth += 1;
      else if (ch === '}' || ch === ']') {
        depth -= 1;
        if (depth === 0 && ch === close) {
          i += 1;
          const slice = src.slice(start, i);
          const parsed = tryParseJson(slice);
          if (parsed === undefined) return values;
          values.push(parsed);
          break;
        }
      }
    }
    if (depth !== 0) break;
  }
  return values;
}

/**
 * Split GraphQL HTTP payloads (object or `query … # Variables {…}` text) into
 * `{ query, operationName, variables, appended? }`.
 * @param {unknown} value
 * @returns {Record<string, unknown> | null}
 */
export function splitGraphqlPayload(value) {
  if (value == null) return null;

  if (typeof value === 'object' && !Array.isArray(value)) {
    const obj = /** @type {Record<string, unknown>} */ (value);
    if (typeof obj.query === 'string' && looksLikeGraphqlDocument(obj.query)) {
      const operationName =
        (typeof obj.operationName === 'string' && obj.operationName.trim()) ||
        inferGraphqlOperationName(obj.query);
      /** @type {Record<string, unknown>} */
      const out = {
        query: prettyPrintGraphql(obj.query),
        operationName: operationName || null,
        variables: deepParseJsonStrings(obj.variables ?? null),
      };
      return out;
    }
  }

  if (typeof value !== 'string' || !looksLikeGraphqlDocument(value)) return null;

  let text = value.replace(/\r\n/g, '\n').trim();
  let operationName = null;
  const opHeader = /^\s*#\s*operationName:\s*([A-Za-z_][A-Za-z0-9_]*)\s*\n?/.exec(text);
  if (opHeader) {
    operationName = opHeader[1];
    text = text.slice(opHeader[0].length);
  }

  const varsMarker = text.search(/\n\s*#\s*Variables\b/i);
  let queryText = text;
  let afterVars = '';
  if (varsMarker >= 0) {
    queryText = text.slice(0, varsMarker).trim();
    const afterMarker = text.slice(varsMarker).replace(/^\s*#\s*Variables[^\n]*\n?/, '');
    afterVars = afterMarker.trim();
  }

  operationName = operationName || inferGraphqlOperationName(queryText);

  /** @type {Record<string, unknown>} */
  const out = {
    query: prettyPrintGraphql(queryText),
    operationName: operationName || null,
    variables: null,
  };

  if (afterVars) {
    const values = parseSuccessiveJsonValues(afterVars);
    if (values.length >= 1) {
      out.variables = deepParseJsonStrings(values[0]);
      if (values.length === 2) {
        out.appended = deepParseJsonStrings(values[1]);
      } else if (values.length > 2) {
        out.appended = deepParseJsonStrings(values.slice(1));
      } else {
        const remainder = remainderAfterFirstJson(afterVars);
        if (remainder && remainder.trim()) {
          const more = tryParseJson(remainder.trim());
          out.appended = deepParseJsonStrings(more !== undefined ? more : remainder.trim());
        }
      }
    } else {
      const parsed = tryParseJson(afterVars);
      out.variables = deepParseJsonStrings(parsed !== undefined ? parsed : afterVars);
    }
  }

  return out;
}

/**
 * @param {string} text
 */
function remainderAfterFirstJson(text) {
  const src = String(text || '');
  let i = 0;
  while (i < src.length && /\s/.test(src[i])) i += 1;
  if (i >= src.length) return '';
  const open = src[i];
  if (open !== '{' && open !== '[') return src.slice(i);
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (; i < src.length; i += 1) {
    const ch = src[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0 && ch === close) {
        return src.slice(i + 1);
      }
    }
  }
  return '';
}

/**
 * Finish a split GraphQL payload without re-entering query-as-document splitting.
 * @param {Record<string, unknown>} gql
 * @returns {Record<string, unknown>}
 */
function finalizeGraphqlNormalized(gql) {
  /** @type {Record<string, unknown>} */
  const out = {
    query: typeof gql.query === 'string' ? prettyPrintGraphql(gql.query) : gql.query,
    operationName: gql.operationName ?? null,
    variables: normalizeBody(gql.variables, { skipGraphql: true }),
  };
  if (gql.appended !== undefined) {
    out.appended = normalizeBody(gql.appended, { skipGraphql: true });
  }
  return out;
}

/**
 * Normalise a recorded body for diffing: deep JSON parse + GraphQL split.
 * @param {unknown} value
 * @param {{ skipGraphql?: boolean }} [opts]
 * @returns {unknown}
 */
export function normalizeBody(value, opts = {}) {
  if (value == null) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed === 'body not captured') return value;

    if (!opts.skipGraphql && looksLikeGraphqlDocument(trimmed)) {
      const gql = splitGraphqlPayload(trimmed);
      if (gql) return finalizeGraphqlNormalized(gql);
    }

    const parsed = tryParseJson(trimmed);
    if (parsed !== undefined) return normalizeBody(parsed, opts);
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => normalizeBody(item, opts));
  }

  if (typeof value === 'object') {
    const obj = /** @type {Record<string, unknown>} */ (value);
    if (!opts.skipGraphql && typeof obj.query === 'string' && looksLikeGraphqlDocument(obj.query)) {
      const asGql = splitGraphqlPayload(value);
      if (asGql) return finalizeGraphqlNormalized(asGql);
    }

    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = normalizeBody(deepParseJsonStrings(v), opts);
    }
    return out;
  }

  return value;
}

/**
 * Stable stringify with sorted keys (2-space indent).
 * @param {unknown} value
 */
export function stableStringify(value) {
  return JSON.stringify(sortKeysDeep(value), null, 2);
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
export function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const k of Object.keys(value).sort()) {
      out[k] = sortKeysDeep(/** @type {Record<string, unknown>} */ (value)[k]);
    }
    return out;
  }
  return value;
}

/**
 * Shape-only view: replace leaves with type names.
 * @param {unknown} value
 * @returns {unknown}
 */
export function toShapeOnly(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return value.map(toShapeOnly);
  if (typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = toShapeOnly(v);
    return sortKeysDeep(out);
  }
  return typeof value;
}

/**
 * @param {unknown} value
 * @returns {{ kind: string, prefix?: string } | null}
 */
export function classifyVolatileScalar(value) {
  if (typeof value === 'number') {
    if (Number.isFinite(value) && EPOCH_RE.test(String(Math.trunc(value)))) {
      const n = Math.trunc(value);
      // Epoch seconds ~ 2001–2286 or epoch ms in a plausible window
      if ((n >= 1e9 && n <= 1e10) || (n >= 1e12 && n <= 1e13)) {
        return { kind: 'epoch' };
      }
    }
    return null;
  }
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  if (UUID_RE.test(s)) return { kind: 'uuid' };
  if (ISO_DATE_RE.test(s)) return { kind: 'timestamp' };
  if (EPOCH_RE.test(s)) return { kind: 'epoch' };
  if (HEX_HASH_RE.test(s)) return { kind: 'hash' };

  const prefixMatch = PREFIX_ID_RE.exec(s);
  if (prefixMatch) {
    const suffix = prefixMatch[2];
    // Require mixed charset / enough entropy — reject dictionary words after prefix
    if (looksRandomSuffix(suffix)) {
      return { kind: 'prefixed_id', prefix: prefixMatch[1] };
    }
  }

  if (s.length >= 20 && HIGH_ENTROPY_RE.test(s) && entropyScore(s) >= 3.5) {
    // Avoid classifying normal sentences / URLs with spaces (already excluded)
    if (!/[a-z]+_[a-z]+_[a-z]+/i.test(s) || s.length >= 28) {
      if (!looksLikeReadableToken(s)) return { kind: 'token' };
    }
  }

  return null;
}

/**
 * @param {string} suffix
 */
function looksRandomSuffix(suffix) {
  if (suffix.length < 6) return false;
  // Reject pure dictionary-like lowercase words without digits when short
  const hasDigit = /\d/.test(suffix);
  const hasUpper = /[A-Z]/.test(suffix);
  const unique = new Set(suffix.toLowerCase()).size;
  if (unique < Math.min(5, suffix.length - 1)) return false;
  if (suffix.length >= 8) return true;
  return hasDigit || hasUpper || unique >= 6;
}

/**
 * @param {string} s
 */
function looksLikeReadableToken(s) {
  // kebab/snake of common words
  const parts = s.split(/[_-]/).filter(Boolean);
  if (parts.length >= 3 && parts.every((p) => p.length <= 12 && /^[A-Za-z]+$/.test(p))) {
    return true;
  }
  return false;
}

/**
 * Shannon entropy per character (rough).
 * @param {string} s
 */
function entropyScore(s) {
  const freq = new Map();
  for (const ch of s) freq.set(ch, (freq.get(ch) || 0) + 1);
  let h = 0;
  for (const n of freq.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/**
 * True when a before/after pair is a volatile value change (same heuristic class).
 * @param {unknown} before
 * @param {unknown} after
 * @param {string} [keyHint]
 * @param {StructuredDiffOptions} [opts]
 */
export function isVolatileChange(before, after, keyHint = '', opts = {}) {
  if (pathOrKeyIgnored(keyHint, keyHint, opts) && before !== after) return true;

  const a = classifyVolatileScalar(before);
  const b = classifyVolatileScalar(after);
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'prefixed_id' && a.prefix !== b.prefix) return false;
  return before !== after;
}

/**
 * @param {string} path
 * @param {string} key
 * @param {StructuredDiffOptions} opts
 */
function pathOrKeyIgnored(path, key, opts) {
  const patterns = [...DEFAULT_IGNORE_KEY_PATTERNS, ...(opts.ignoreKeyPatterns || [])];
  const keyNorm = String(key || '').replace(/-/g, '_');
  for (const p of patterns) {
    if (typeof p === 'string') {
      if (new RegExp(p, 'i').test(keyNorm)) return true;
    } else if (p instanceof RegExp) {
      if (p.test(keyNorm) || p.test(String(key || ''))) return true;
    }
  }
  for (const ignore of opts.ignorePaths || []) {
    if (pathMatchesIgnore(path, ignore)) return true;
  }
  return false;
}

/**
 * @param {string} path
 * @param {string} pattern
 */
function pathMatchesIgnore(path, pattern) {
  if (!pattern) return false;
  if (pattern === path) return true;
  if (pattern.endsWith('.*') && path.startsWith(pattern.slice(0, -1))) return true;
  if (pattern.startsWith('*.') && path.endsWith(pattern.slice(1))) return true;
  if (pattern.includes('*')) {
    const re = new RegExp(
      `^${pattern
        .split('*')
        .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*')}$`
    );
    return re.test(path);
  }
  // Match when any path segment equals the pattern (key name)
  return path.split('.').some((seg) => seg.replace(/\[\d+\]/g, '') === pattern);
}

/**
 * Candidate keys for aligning object arrays (stable identity).
 * @param {Record<string, unknown>[]} items
 * @returns {string[]}
 */
export function listAlignmentKeyCandidates(items) {
  if (!items.length) return [];
  const counts = new Map();
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    for (const k of Object.keys(item)) {
      const norm = k.toLowerCase().replace(/-/g, '_');
      if (
        ID_LIKE_KEYS.has(norm) ||
        norm.endsWith('_id') ||
        norm === 'id' ||
        norm === 'label' ||
        norm === 'title'
      ) {
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    }
  }
  const min = Math.ceil(items.length * 0.5);
  return [...counts.entries()]
    .filter(([, n]) => n >= min)
    .sort((a, b) => {
      // Prefer classic id keys, then coverage
      const rank = (k) => {
        const n = k.toLowerCase().replace(/-/g, '_');
        if (n === 'id') return 0;
        if (n.endsWith('_id')) return 1;
        if (n === 'uuid' || n === 'key') return 2;
        if (n === 'label' || n === 'title' || n === 'name' || n === 'slug') return 3;
        return 4;
      };
      return rank(a[0]) - rank(b[0]) || b[1] - a[1];
    })
    .map(([k]) => k);
}

/**
 * @param {Record<string, unknown>[]} items
 */
export function findIdLikeKey(items) {
  return listAlignmentKeyCandidates(items)[0] || null;
}

/**
 * True when values for `key` are mostly volatile/random (bad for alignment).
 * @param {unknown[]} a
 * @param {unknown[]} b
 * @param {string} key
 */
function valuesAreMostlyVolatile(a, b, key) {
  const vals = [];
  for (const arr of [a, b]) {
    for (const item of arr) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        vals.push(/** @type {Record<string, unknown>} */ (item)[key]);
      }
    }
  }
  if (!vals.length) return true;
  const volatileN = vals.filter((v) => classifyVolatileScalar(v)).length;
  return volatileN / vals.length >= 0.5;
}

/**
 * Prefer a stable alignment key; skip volatile id-like values (e.g. pack_*).
 * @param {unknown[]} a
 * @param {unknown[]} b
 */
export function pickArrayAlignmentKey(a, b) {
  const items = /** @type {Record<string, unknown>[]} */ (
    [...a, ...b].filter((x) => x && typeof x === 'object' && !Array.isArray(x))
  );
  for (const key of listAlignmentKeyCandidates(items)) {
    if (!valuesAreMostlyVolatile(a, b, key)) return key;
  }
  return null;
}

/**
 * Align two arrays into paired slots.
 * @param {unknown[]} before
 * @param {unknown[]} after
 * @returns {{ before: unknown, after: unknown, key: string }[]}
 */
export function alignArrays(before, after) {
  const a = before || [];
  const b = after || [];
  const objectsA = a.length > 0 && a.every((x) => x && typeof x === 'object' && !Array.isArray(x));
  const objectsB = b.length > 0 && b.every((x) => x && typeof x === 'object' && !Array.isArray(x));
  if (objectsA && objectsB) {
    const key = pickArrayAlignmentKey(a, b);
    if (key) {
      const mapA = new Map();
      const mapB = new Map();
      for (const item of a) {
        const id = String(/** @type {Record<string, unknown>} */ (item)[key]);
        if (!mapA.has(id)) mapA.set(id, item);
      }
      for (const item of b) {
        const id = String(/** @type {Record<string, unknown>} */ (item)[key]);
        if (!mapB.has(id)) mapB.set(id, item);
      }
      const keys = [...new Set([...mapA.keys(), ...mapB.keys()])];
      return keys.map((id) => ({
        before: mapA.has(id) ? mapA.get(id) : undefined,
        after: mapB.has(id) ? mapB.get(id) : undefined,
        key: `[${key}=${id}]`,
      }));
    }
  }
  const n = Math.max(a.length, b.length);
  /** @type {{ before: unknown, after: unknown, key: string }[]} */
  const out = [];
  for (let i = 0; i < n; i += 1) {
    out.push({
      before: i < a.length ? a[i] : undefined,
      after: i < b.length ? b[i] : undefined,
      key: `[${i}]`,
    });
  }
  return out;
}

/**
 * @param {string} parent
 * @param {string} seg
 */
function joinPath(parent, seg) {
  if (!parent) return seg;
  if (seg.startsWith('[')) return `${parent}${seg}`;
  return `${parent}.${seg}`;
}

/**
 * Structural walk → list of per-path changes.
 * @param {unknown} before
 * @param {unknown} after
 * @param {StructuredDiffOptions} [opts]
 * @param {string} [path]
 * @param {string} [keyHint]
 * @returns {DiffChange[]}
 */
export function diffTrees(before, after, opts = {}, path = '', keyHint = '') {
  if (Object.is(before, after)) return [];
  if (stableStringify(before) === stableStringify(after)) return [];

  if (pathOrKeyIgnored(path, keyHint || pathLeaf(path), opts)) {
    return [
      {
        path: path || '$',
        kind: 'changed',
        before,
        after,
        volatile: true,
        reason: 'ignored_path',
      },
    ];
  }

  const beforeMissing = before === undefined;
  const afterMissing = after === undefined;
  if (beforeMissing || afterMissing) {
    return [
      {
        path: path || '$',
        kind: beforeMissing ? 'added' : 'removed',
        before,
        after,
        volatile: isVolatileChange(
          beforeMissing ? after : before,
          beforeMissing ? before : after,
          keyHint,
          opts
        ),
        reason: 'presence',
      },
    ];
  }

  const bothArrays = Array.isArray(before) && Array.isArray(after);
  if (bothArrays) {
    /** @type {DiffChange[]} */
    const changes = [];
    for (const slot of alignArrays(before, after)) {
      const childPath = joinPath(path, slot.key);
      changes.push(...diffTrees(slot.before, slot.after, opts, childPath, keyHint));
    }
    return changes;
  }

  const bothObjects =
    before &&
    after &&
    typeof before === 'object' &&
    typeof after === 'object' &&
    !Array.isArray(before) &&
    !Array.isArray(after);

  if (bothObjects) {
    const a = /** @type {Record<string, unknown>} */ (before);
    const b = /** @type {Record<string, unknown>} */ (after);
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    /** @type {DiffChange[]} */
    const changes = [];
    for (const key of keys) {
      changes.push(...diffTrees(a[key], b[key], opts, joinPath(path, key), key));
    }
    return changes;
  }

  // Scalar / type mismatch
  const volatile = isVolatileChange(before, after, keyHint, opts);
  return [
    {
      path: path || '$',
      kind: 'changed',
      before,
      after,
      volatile,
      reason: volatile ? classifyVolatileScalar(before)?.kind || 'volatile' : 'value',
    },
  ];
}

/**
 * @param {string} path
 */
function pathLeaf(path) {
  if (!path) return '';
  const parts = path.split('.');
  return parts[parts.length - 1].replace(/\[\d+\]/g, '').replace(/\[id=[^\]]+\]/g, '');
}

/**
 * Myers-ish LCS line diff.
 * @param {string} aText
 * @param {string} bText
 * @returns {{ type: 'ctx' | 'add' | 'del', text: string }[]}
 */
export function lineDiff(aText, bText) {
  const a = String(aText || '').split('\n');
  const b = String(bText || '').split('\n');
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  /** @type {{ type: 'ctx' | 'add' | 'del', text: string }[]} */
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: 'ctx', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i++] });
    } else {
      out.push({ type: 'add', text: b[j++] });
    }
  }
  while (i < n) out.push({ type: 'del', text: a[i++] });
  while (j < m) out.push({ type: 'add', text: b[j++] });
  return out;
}

/**
 * Word-level LCS diff for intra-value highlighting.
 * @param {string} aText
 * @param {string} bText
 * @returns {{ type: 'ctx' | 'add' | 'del', text: string }[]}
 */
export function wordDiff(aText, bText) {
  const split = (s) => String(s || '').split(/(\s+)/).filter((x) => x.length);
  const a = split(aText);
  const b = split(bText);
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  /** @type {{ type: 'ctx' | 'add' | 'del', text: string }[]} */
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: 'ctx', text: a[i++] });
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i++] });
    } else {
      out.push({ type: 'add', text: b[j++] });
    }
  }
  while (i < n) out.push({ type: 'del', text: a[i++] });
  while (j < m) out.push({ type: 'add', text: b[j++] });
  return out;
}

/**
 * @param {string} text
 */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * @param {{ type: string, text: string }[]} parts
 * @param {'del' | 'add'} side
 */
export function renderWordDiffHtml(parts, side) {
  return parts
    .filter((p) => p.type === 'ctx' || p.type === side)
    .map((p) => {
      const esc = escapeHtml(p.text);
      if (p.type === 'ctx') return esc;
      return `<mark class="intra ${side}">${esc}</mark>`;
    })
    .join('');
}

/**
 * Format a scalar for compact display.
 * @param {unknown} value
 */
export function formatScalar(value) {
  if (value === undefined) return '∅';
  if (typeof value === 'string') return value;
  try {
    return stableStringify(value).trim();
  } catch {
    return String(value);
  }
}

/**
 * Decide whether values are plain text (not JSON-like structure).
 * @param {unknown} a
 * @param {unknown} b
 */
function isPlainTextPair(a, b) {
  const aText = typeof a === 'string' && tryParseJson(a) === undefined && !looksLikeGraphqlDocument(a);
  const bText = typeof b === 'string' && tryParseJson(b) === undefined && !looksLikeGraphqlDocument(b);
  // Both normalised to non-objects
  const aPlain = typeof a === 'string' || typeof a === 'number' || typeof a === 'boolean' || a == null;
  const bPlain = typeof b === 'string' || typeof b === 'number' || typeof b === 'boolean' || b == null;
  if (typeof a === 'string' && typeof b === 'string') {
    if (aText && bText) return true;
    // long multiline prose
    if ((a.includes('\n') || b.includes('\n')) && tryParseJson(a) === undefined && tryParseJson(b) === undefined) {
      return !looksLikeGraphqlDocument(a) && !looksLikeGraphqlDocument(b);
    }
  }
  return aPlain && bPlain && !(a && typeof a === 'object') && !(b && typeof b === 'object');
}

/**
 * Full structured diff entry point.
 * @param {unknown} left
 * @param {unknown} right
 * @param {StructuredDiffOptions & { shapeOnly?: boolean }} [opts]
 * @returns {StructuredDiffResult}
 */
export function structuredDiff(left, right, opts = {}) {
  let a = normalizeBody(left);
  let b = normalizeBody(right);
  if (opts.shapeOnly) {
    a = toShapeOnly(a);
    b = toShapeOnly(b);
  }

  // Plain-text fallback when both sides remain non-structural strings/scalars
  if (
    (typeof left === 'string' || typeof right === 'string') &&
    typeof a === 'string' &&
    typeof b === 'string' &&
    !looksLikeGraphqlDocument(String(left || '')) &&
    !looksLikeGraphqlDocument(String(right || '')) &&
    tryParseJson(String(left || '')) === undefined &&
    tryParseJson(String(right || '')) === undefined
  ) {
    const lines = lineDiff(String(a), String(b)).map((line) => {
      if (line.type === 'ctx') return line;
      return line;
    });
    // Attach word-level html for changed pairs when useful
    /** @type {{ type: 'ctx' | 'add' | 'del', text: string, html?: string }[]} */
    const enriched = [];
    for (let i = 0; i < lines.length; i += 1) {
      const cur = lines[i];
      const next = lines[i + 1];
      if (cur.type === 'del' && next && next.type === 'add') {
        const parts = wordDiff(cur.text, next.text);
        enriched.push({ ...cur, html: renderWordDiffHtml(parts, 'del') });
        enriched.push({ ...next, html: renderWordDiffHtml(parts, 'add') });
        i += 1;
      } else {
        enriched.push(cur);
      }
    }
    const changed = enriched.filter((l) => l.type !== 'ctx').length;
    return {
      mode: 'text',
      changes: [],
      textLines: enriched,
      summary: {
        real: changed,
        volatile: 0,
        onlyVolatile: false,
      },
    };
  }

  if (isPlainTextPair(a, b) && typeof a === 'string' && typeof b === 'string') {
    const parts = wordDiff(a, b);
    return {
      mode: 'text',
      changes: [
        {
          path: '$',
          kind: 'changed',
          before: a,
          after: b,
          volatile: isVolatileChange(a, b, '', opts),
        },
      ],
      textLines: lineDiff(a, b).map((line) => {
        if (line.type === 'ctx') return line;
        return {
          ...line,
          html: renderWordDiffHtml(
            parts.filter((p) => p.type === 'ctx' || p.type === line.type),
            line.type === 'add' ? 'add' : 'del'
          ),
        };
      }),
      summary: {
        real: a === b ? 0 : 1,
        volatile: 0,
        onlyVolatile: false,
      },
    };
  }

  const changes = diffTrees(a, b, opts);
  const volatile = changes.filter((c) => c.volatile).length;
  const real = changes.length - volatile;
  return {
    mode: 'structured',
    changes,
    summary: {
      real,
      volatile,
      onlyVolatile: changes.length > 0 && real === 0,
    },
  };
}

/**
 * Collapse unchanged line-diff context.
 * @param {{ type: string, text: string, html?: string }[]} lines
 * @param {number} [context]
 */
export function collapseUnchanged(lines, context = 2) {
  const keep = new Array(lines.length).fill(false);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].type !== 'ctx') {
      for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) {
        keep[k] = true;
      }
    }
  }
  /** @type {{ type: string, text: string, html?: string }[]} */
  const out = [];
  let skipped = 0;
  for (let i = 0; i < lines.length; i++) {
    if (keep[i]) {
      if (skipped) {
        out.push({ type: 'ctx', text: `… ${skipped} unchanged line(s) …` });
        skipped = 0;
      }
      out.push(lines[i]);
    } else skipped += 1;
  }
  if (skipped) out.push({ type: 'ctx', text: `… ${skipped} unchanged line(s) …` });
  return out;
}

/**
 * Render structured / text diff to HTML for the review page.
 * @param {StructuredDiffResult} result
 * @param {{ showVolatile?: boolean, unified?: boolean, escapeFn?: (s: string) => string }} [opts]
 */
export function renderDiffHtml(result, opts = {}) {
  const esc = opts.escapeFn || escapeHtml;
  const showVolatile = opts.showVolatile === true;

  if (result.mode === 'text') {
    const lines = collapseUnchanged(result.textLines || [], 3);
    if (opts.unified !== false) {
      return lines
        .map((l) => {
          const prefix = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
          const body = l.html != null ? l.html : esc(l.text);
          return `<div class="line ${l.type}">${esc(prefix)}${body}</div>`;
        })
        .join('');
    }
    const leftLines = lines
      .filter((l) => l.type !== 'add')
      .map((l) => {
        const body = l.html != null ? l.html : esc(l.text);
        return `<div class="line ${l.type === 'del' ? 'del' : 'ctx'}">${body}</div>`;
      })
      .join('');
    const rightLines = lines
      .filter((l) => l.type !== 'del')
      .map((l) => {
        const body = l.html != null ? l.html : esc(l.text);
        return `<div class="line ${l.type === 'add' ? 'add' : 'ctx'}">${body}</div>`;
      })
      .join('');
    return `<div class="split-diff">
      <div><div class="group-title">Run A</div>${leftLines || '<div class="empty">(empty)</div>'}</div>
      <div><div class="group-title">Run B</div>${rightLines || '<div class="empty">(empty)</div>'}</div>
    </div>`;
  }

  const real = result.changes.filter((c) => !c.volatile);
  const volatile = result.changes.filter((c) => c.volatile);

  if (!result.changes.length) {
    return '<p class="empty">No differences</p>';
  }

  /** @param {DiffChange[]} rows */
  const renderRows = (rows) =>
    rows
      .map((c) => {
        const cls = `diff-row ${c.kind}${c.volatile ? ' volatile' : ''}`;
        const beforeText = formatScalar(c.before);
        const afterText = formatScalar(c.after);
        let beforeHtml = esc(beforeText);
        let afterHtml = esc(afterText);
        if (
          c.kind === 'changed' &&
          typeof c.before === 'string' &&
          typeof c.after === 'string' &&
          (beforeText.length >= LONG_STRING_WORD_DIFF || afterText.length >= LONG_STRING_WORD_DIFF)
        ) {
          const parts = wordDiff(beforeText, afterText);
          beforeHtml = renderWordDiffHtml(parts, 'del');
          afterHtml = renderWordDiffHtml(parts, 'add');
        }
        const kindLabel = c.kind === 'added' ? '+' : c.kind === 'removed' ? '−' : '~';
        return `<div class="${cls}" data-path="${esc(c.path)}">
          <div class="diff-path"><span class="diff-kind">${kindLabel}</span> ${esc(c.path)}</div>
          <div class="diff-values">
            ${c.kind !== 'added' ? `<div class="diff-old">${beforeHtml}</div>` : ''}
            ${c.kind !== 'removed' ? `<div class="diff-new">${afterHtml}</div>` : ''}
          </div>
        </div>`;
      })
      .join('');

  /** @type {string[]} */
  const parts = [];

  if (result.summary.onlyVolatile && !showVolatile) {
    parts.push(
      `<details class="volatile-collapse">
        <summary>Only generated IDs/timestamps differ (${volatile.length})</summary>
        ${renderRows(volatile)}
      </details>`
    );
    return parts.join('');
  }

  if (real.length) {
    parts.push(`<div class="diff-section real">${renderRows(real)}</div>`);
  }

  if (volatile.length) {
    if (showVolatile) {
      parts.push(
        `<div class="diff-section volatile-section">
          <div class="group-title">Volatile (${volatile.length})</div>
          ${renderRows(volatile)}
        </div>`
      );
    } else {
      parts.push(
        `<details class="volatile-collapse">
          <summary>Generated IDs/timestamps (${volatile.length})</summary>
          ${renderRows(volatile)}
        </details>`
      );
    }
  }

  if (!real.length && !volatile.length) {
    return '<p class="empty">No differences</p>';
  }

  return parts.join('');
}
