/**
 * Machine-readable Atlas run snapshots + diffs for the public WanderWeird package.
 *
 * Built from scrubbed atlas.html `#atlas-data` (events + arch.overview). There is no
 * atlas-vs-atlas helper in mockifyer-core (drift/ compares mocks to live APIs), so
 * this module owns the run-to-run comparison used by prepare-public-wanderweird-atlas.
 *
 * Latest snapshot/diff/changelog stay on GitHub Pages beside the Atlas (not on main).
 * Full run history + deterministic snapshots live on the orphan `atlas-history` branch.
 */

import crypto from 'crypto';
import { sortKeysDeep, stableStringify, stableStringifyCompact } from './stable-json.mjs';
import {
  baseEndpointKey,
  buildBodyShape,
  buildGraphqlShape,
  diffBodyShapes,
  diffGraphqlSelections,
  hashFieldMap,
  isGraphqlPath,
  mergeFieldMaps,
  SHAPE_HASH_LEN,
  shapedEndpointKey,
} from './atlas-body-shape.mjs';
import {
  buildAtlasDiffPanelView,
  buildCompactStatusText,
  buildDiffHeadline,
  diffNeedsAttention,
  escapeHtml,
  formatEndpointTitle,
  mergeResponseAndGraphqlDiff,
  shortenHost,
  stripFieldPrefix,
  summarizeFieldChanges,
} from './atlas-run-diff-view.mjs';

export {
  buildAtlasDiffPanelView,
  buildCompactStatusText,
  buildDiffHeadline,
  classifyCountDeltas,
  diffNeedsAttention,
  formatEndpointTitle,
  formatShortMonthDay,
  longestCommonFieldPrefix,
  mergeApiChangesAcrossHosts,
  mergeResponseAndGraphqlDiff,
  shortenHost,
  stripFieldPrefix,
  summarizeFieldChanges,
} from './atlas-run-diff-view.mjs';

/** Max changelog entries retained on Pages. */
export const CHANGELOG_HISTORY_LIMIT = 14;

/** Note when previous run has no field shapes and no exchange to backfill. */
export const FIELD_COMPARE_NEXT_RUN_NOTE =
  'field-level comparison starts from the next run';

/** Absolute p50 delta (ms) required before a latency change is "notable". */
export const LATENCY_ABS_THRESHOLD_MS = 200;

/** Relative p50 delta required together with the absolute threshold. */
export const LATENCY_REL_THRESHOLD = 0.5;

/** Note when shape compare is skipped because either run lacks a 2xx sample. */
export const SHAPE_NOT_COMPARED_NO_SUCCESS =
  'shape not compared: no successful response';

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
 * Same credential-name rules as e2e/lib/scrub-public-atlas.ts (publish boundary).
 * @param {string} name
 */
export function isSecretParamName(name) {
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
 * Redact secret query params / URL userinfo (mirrors scrubUrlSecrets).
 * @param {string} text
 */
export function scrubUrlSecrets(text) {
  if (!text || typeof text !== 'string') return text;
  let scrubbed = text.replace(
    /([a-z][a-z0-9+.-]*:\/\/)([^/\s@:]+:[^/\s@]+)@/gi,
    '$1<redacted>@'
  );
  scrubbed = scrubbed.replace(
    /([?&#])([^=&#\s]+)=([^&#\s]*)/g,
    (full, separator, name) => {
      let decoded = name;
      try {
        decoded = decodeURIComponent(name);
      } catch {
        /* keep raw */
      }
      if (!isSecretParamName(decoded)) return full;
      return `${separator}${name}=<redacted>`;
    }
  );
  return scrubbed;
}

/**
 * Lightweight path templating aligned with atlas-url-normalizer (ids/uuids/slugs).
 * @param {string} pathname
 */
export function normalizePathTemplate(pathname) {
  let path = pathname || '/';
  try {
    path = decodeURIComponent(path.replace(/%2F/gi, '\0')).replace(/\0/g, '%2F');
  } catch {
    /* keep */
  }
  path = path
    .replace(/\/countries\/name\/[^/]+$/i, '/countries/name/{country}')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{uuid}')
    .replace(/\b[0-9a-f]{32,64}\b/gi, '{hash}')
    .replace(/\/(?=[^/]*\d)(?=[^/]*[a-z])[a-z0-9]+-[a-z0-9-]+(?=\/|$)/gi, '/{slug}')
    .replace(/\/\d+(?=\/|$)/g, '/{id}');
  return path || '/';
}

/**
 * Local / loopback hosts (WanderWeird services). Everything else is treated as upstream.
 * @param {string} host
 */
export function isLocalHost(host) {
  const h = String(host || '').toLowerCase();
  if (!h) return false;
  return (
    h === 'localhost' ||
    h.startsWith('localhost:') ||
    h === '127.0.0.1' ||
    h.startsWith('127.0.0.1:') ||
    h === '[::1]' ||
    h.startsWith('[::1]:') ||
    h === '::1' ||
    h.startsWith('0.0.0.0')
  );
}

/**
 * @param {Record<string, number> | null | undefined} statusMix
 */
export function hasSuccessfulStatus(statusMix) {
  for (const [code, count] of Object.entries(statusMix || {})) {
    const n = Number(code);
    if (Number.isFinite(n) && n >= 200 && n < 300 && (count || 0) > 0) return true;
  }
  return false;
}

/**
 * @param {Record<string, number> | null | undefined} statusMix
 */
export function countStatuses(statusMix) {
  let total = 0;
  let errors = 0;
  /** @type {Record<string, number>} */
  const errorMix = {};
  for (const [code, count] of Object.entries(statusMix || {})) {
    const n = Number(code);
    const c = count || 0;
    total += c;
    if (!Number.isFinite(n) || n < 200 || n >= 300) {
      errors += c;
      errorMix[code] = c;
    }
  }
  return { total, errors, errorMix, errorRate: total ? errors / total : 0 };
}

/**
 * @param {number | null | undefined} status
 */
function isSuccessStatus(status) {
  return typeof status === 'number' && status >= 200 && status < 300;
}

/**
 * @param {string} url
 * @returns {{ host: string, path: string }}
 */
export function hostAndPathFromUrl(url) {
  const scrubbed = scrubUrlSecrets(url || '');
  try {
    const u = new URL(scrubbed);
    return { host: u.host, path: normalizePathTemplate(u.pathname) };
  } catch {
    const m = scrubbed.match(/^(?:[a-z][a-z0-9+.-]*:\/\/)?([^/?#]+)([^?#]*)/i);
    if (m) {
      return { host: m[1], path: normalizePathTemplate(m[2] || '/') };
    }
    return { host: 'unknown', path: normalizePathTemplate(scrubbed || '/') };
  }
}

/**
 * @param {string} method
 * @param {string} host
 * @param {string} pathTemplate
 */
export function endpointKey(method, host, pathTemplate) {
  return `${String(method || 'GET').toUpperCase()} ${host}${pathTemplate}`;
}

/**
 * @param {number[]} values
 */
export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

/**
 * Parse `#atlas-data` JSON from interactive Atlas HTML.
 * @param {string} html
 */
export function parseAtlasDataScript(html) {
  const m = html.match(
    /<script\s+type=["']application\/json["']\s+id=["']atlas-data["']\s*>([\s\S]*?)<\/script>/i
  );
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/**
 * Loose JSON / GraphQL body parse for shape extraction (no values retained).
 * @param {unknown} preview
 * @param {string | undefined} bodiesText
 */
export function parseBodyForShape(preview, bodiesText) {
  const raw =
    bodiesText != null && bodiesText !== ''
      ? bodiesText
      : preview != null && preview !== ''
        ? preview
        : null;
  if (raw == null) return null;
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'body not captured') return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

/**
 * @param {Record<string, unknown>} ev
 * @param {Record<string, string>} bodiesSearch
 * @param {string} path
 */
function resolveEventBodies(ev, bodiesSearch, path) {
  const id = String(ev.id ?? '');
  const requestId = String(ev.requestId ?? '');
  const bodiesHit =
    (id && bodiesSearch[id]) || (requestId && bodiesSearch[requestId]) || undefined;
  const graphql = isGraphqlPath(path);
  const req = parseBodyForShape(
    ev.requestBodyPreview,
    // bodies-search is often GraphQL query text; avoid treating it as REST request bodies.
    graphql ? bodiesHit : undefined
  );
  const res = parseBodyForShape(ev.responseBodyPreview, undefined);
  return { req, res };
}

/**
 * Build a compact, scrubbed snapshot from interactive Atlas HTML (or atlas-events.json fallback).
 *
 * @param {object} options
 * @param {string} [options.html] - atlas.html / source index.html
 * @param {unknown[]} [options.events] - optional pre-parsed events
 * @param {Record<string, string>} [options.bodiesSearch] - optional bodies-search map (GraphQL queries)
 * @param {Record<string, unknown>} [options.overview]
 * @param {string} [options.scenario]
 * @param {string | null} [options.runId]
 * @param {string | null} [options.runUrl]
 * @param {string} [options.generatedAt]
 */
export function buildAtlasRunSnapshot(options = {}) {
  const generatedAt = options.generatedAt || new Date().toISOString();
  let events = Array.isArray(options.events) ? options.events : null;
  let overview = options.overview || null;
  let scenario = options.scenario || null;
  const bodiesSearch =
    options.bodiesSearch && typeof options.bodiesSearch === 'object' ? options.bodiesSearch : {};

  if (options.html) {
    const data = parseAtlasDataScript(options.html);
    if (data) {
      if (!events && Array.isArray(data.events)) events = data.events;
      if (!overview && data.arch?.overview && typeof data.arch.overview === 'object') {
        overview = data.arch.overview;
      }
      if (!scenario && data.doc?.scenario) scenario = String(data.doc.scenario);
    }
  }

  if (!events) {
    throw new Error('Cannot build Atlas snapshot: no events in atlas-data or options.events');
  }

  /**
   * @typedef {{
   *   method: string,
   *   host: string,
   *   path: string,
   *   operationName: string | null,
   *   callCount: number,
   *   statusMix: Record<string, number>,
   *   durations: number[],
   *   requestFields: Record<string, string>,
   *   responseFields: Record<string, string>,
   *   selectedFields: Set<string>,
   * }} EndpointAgg
   */
  /** @type {Map<string, EndpointAgg>} */
  const endpointMap = new Map();
  /** @type {Map<string, string>} */
  const requestIdToKey = new Map();
  /** @type {Map<string, number>} */
  const edgeCounts = new Map();

  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const ev = /** @type {Record<string, unknown>} */ (raw);
    const method = String(ev.method || 'GET').toUpperCase();
    const url = typeof ev.url === 'string' ? ev.url : '';
    const { host, path } = hostAndPathFromUrl(url);
    const { req, res } = resolveEventBodies(ev, bodiesSearch, path);

    let operationName = null;
    /** @type {string[]} */
    let selectedFields = [];
    if (method === 'POST' && isGraphqlPath(path)) {
      const gql = buildGraphqlShape(req);
      operationName = gql?.operationName ?? null;
      selectedFields = gql?.selectedFields || [];
    }

    const key = shapedEndpointKey(method, host, path, operationName, endpointKey);
    let row = endpointMap.get(key);
    if (!row) {
      row = {
        method,
        host,
        path,
        operationName,
        callCount: 0,
        statusMix: {},
        durations: [],
        requestFields: {},
        responseFields: {},
        selectedFields: new Set(),
      };
      endpointMap.set(key, row);
    }
    row.callCount += 1;
    if (typeof ev.status === 'number') {
      const code = String(ev.status);
      row.statusMix[code] = (row.statusMix[code] || 0) + 1;
    }
    if (typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs) && ev.durationMs >= 0) {
      row.durations.push(ev.durationMs);
    }
    if (typeof ev.requestId === 'string' && ev.requestId) {
      requestIdToKey.set(ev.requestId, key);
    }

    // Request shape: for GraphQL prefer variables object when present; skip opaque query strings.
    let requestShapeSource = req;
    if (method === 'POST' && isGraphqlPath(path) && req && typeof req === 'object' && !Array.isArray(req)) {
      const obj = /** @type {Record<string, unknown>} */ (req);
      requestShapeSource =
        obj.variables && typeof obj.variables === 'object' ? obj.variables : null;
    }
    const reqShape = buildBodyShape(requestShapeSource);
    if (reqShape?.fields) row.requestFields = mergeFieldMaps(row.requestFields, reqShape.fields);
    // Response shapes for API compare come from successful samples only so
    // 5xx/timeout error bodies do not appear as field removals/additions.
    if (isSuccessStatus(typeof ev.status === 'number' ? ev.status : null)) {
      const resShape = buildBodyShape(res);
      if (resShape?.fields) {
        row.responseFields = mergeFieldMaps(row.responseFields, resShape.fields);
      }
    }
    for (const f of selectedFields) row.selectedFields.add(f);
  }

  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const ev = /** @type {Record<string, unknown>} */ (raw);
    const parentId = typeof ev.parentRequestId === 'string' ? ev.parentRequestId : null;
    const childId = typeof ev.requestId === 'string' ? ev.requestId : null;
    if (!parentId || !childId) continue;
    const from = requestIdToKey.get(parentId);
    const to = requestIdToKey.get(childId);
    if (!from || !to || from === to) continue;
    const edgeKey = `${from} => ${to}`;
    edgeCounts.set(edgeKey, (edgeCounts.get(edgeKey) || 0) + 1);
  }

  const endpoints = [...endpointMap.entries()]
    .map(([key, row]) => finalizeEndpointRow(key, row))
    .sort((a, b) => a.key.localeCompare(b.key));

  const hosts = [...new Set(endpoints.map((e) => e.host))].sort();
  const edges = [...edgeCounts.entries()]
    .map(([key, count]) => {
      const [from, to] = key.split(' => ');
      return { from, to, count };
    })
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

  const scenarios = scenario ? [scenario] : [];
  const shapedCount = endpoints.filter(
    (e) => e.requestShape || e.responseShape || e.graphql
  ).length;

  return {
    version: 1,
    scrubbed: true,
    shapeVersion: 1,
    shapesFrom: 'events',
    generatedAt,
    runId: options.runId ?? null,
    runUrl: options.runUrl ?? null,
    scenario: scenario,
    scenarios,
    overview: overview || {
      totalRequests: events.length,
      observedEndpoints: endpoints.length,
      totalEndpoints: endpoints.length,
    },
    hosts,
    endpoints,
    edges,
    counts: {
      totalRequests:
        typeof overview?.totalRequests === 'number' ? overview.totalRequests : events.length,
      observedEndpoints:
        typeof overview?.observedEndpoints === 'number'
          ? overview.observedEndpoints
          : endpoints.length,
      totalEndpoints:
        typeof overview?.totalEndpoints === 'number' ? overview.totalEndpoints : endpoints.length,
      hosts: hosts.length,
      edges: edges.length,
      avgResponseTime:
        typeof overview?.avgResponseTime === 'number' ? overview.avgResponseTime : null,
      errorRate: typeof overview?.errorRate === 'number' ? overview.errorRate : null,
      shapedEndpoints: shapedCount,
    },
  };
}

/**
 * @param {string} key
 * @param {object} row
 */
function finalizeEndpointRow(key, row) {
  const p50Ms = percentile(row.durations, 50);
  const requestFields = /** @type {Record<string, string>} */ (
    sortKeysDeep(row.requestFields || {})
  );
  const responseFields = /** @type {Record<string, string>} */ (
    sortKeysDeep(row.responseFields || {})
  );

  /** @type {object | null} */
  let graphql = null;
  if (row.operationName || (row.selectedFields && row.selectedFields.size)) {
    const selectedFields = [...(row.selectedFields || [])].sort();
    const hash = selectedFields.length
      ? crypto
          .createHash('sha256')
          .update(stableStringifyCompact(selectedFields))
          .digest('hex')
          .slice(0, SHAPE_HASH_LEN)
      : null;
    graphql = {
      operationName: row.operationName || null,
      selectedFields,
      selectedFieldsHash: hash,
    };
  }

  return {
    key,
    method: row.method,
    host: row.host,
    path: row.path,
    operationName: row.operationName || null,
    callCount: row.callCount,
    statusMix: Object.fromEntries(
      Object.entries(row.statusMix).sort((a, b) => Number(a[0]) - Number(b[0]))
    ),
    p50Ms,
    requestShape: Object.keys(requestFields).length
      ? { fields: requestFields, hash: hashFieldMap(requestFields) }
      : null,
    responseShape: Object.keys(responseFields).length
      ? { fields: responseFields, hash: hashFieldMap(responseFields) }
      : null,
    graphql,
  };
}

/**
 * @param {number | null | undefined} before
 * @param {number | null | undefined} after
 */
/**
 * @param {number | null | undefined} before
 * @param {number | null | undefined} after
 * @param {{ absThresholdMs?: number, relThreshold?: number }} [options]
 */
export function isNotableLatencyChange(before, after, options = {}) {
  if (before == null || after == null) return false;
  if (!Number.isFinite(before) || !Number.isFinite(after)) return false;
  const absThreshold = options.absThresholdMs ?? LATENCY_ABS_THRESHOLD_MS;
  const relThreshold = options.relThreshold ?? LATENCY_REL_THRESHOLD;
  const abs = Math.abs(after - before);
  if (abs < absThreshold) return false;
  const base = Math.max(Math.abs(before), 1);
  return abs / base >= relThreshold;
}

function statusMixEqual(a, b) {
  const left = a || {};
  const right = b || {};
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const k of keys) {
    if ((left[k] || 0) !== (right[k] || 0)) return false;
  }
  return true;
}

/**
 * True when at least one endpoint carries request/response/graphql shape data.
 * @param {object | null | undefined} snapshot
 */
export function snapshotHasFieldShapes(snapshot) {
  if (!snapshot?.endpoints?.length) return false;
  return snapshot.endpoints.some(
    (e) =>
      (e.requestShape && Object.keys(e.requestShape.fields || {}).length) ||
      (e.responseShape && Object.keys(e.responseShape.fields || {}).length) ||
      (e.graphql && (e.graphql.selectedFields?.length || e.graphql.operationName))
  );
}

/**
 * Derive missing field shapes from an exchange / requests.json snapshot.
 * Re-keys GraphQL endpoints by operationName when the exchange variants expose it.
 * Cheap: walks at most a few variants per endpoint.
 *
 * @param {object | null | undefined} snapshot
 * @param {object | null | undefined} exchange - buildExchangeSnapshot result / requests.json
 * @returns {{ snapshot: object | null, enriched: boolean, note: string | null }}
 */
export function enrichSnapshotShapesFromExchange(snapshot, exchange) {
  if (!snapshot) return { snapshot: null, enriched: false, note: null };
  if (snapshotHasFieldShapes(snapshot)) {
    return { snapshot, enriched: false, note: null };
  }
  if (!exchange?.endpoints?.length) {
    return {
      snapshot,
      enriched: false,
      note: FIELD_COMPARE_NEXT_RUN_NOTE,
    };
  }

  /** @type {Map<string, object>} */
  const byKey = new Map();
  for (const ep of snapshot.endpoints || []) {
    byKey.set(ep.key, { ...ep });
  }

  /** @type {Map<string, object>} */
  const rebuilt = new Map();

  for (const ex of exchange.endpoints) {
    const method = String(ex.method || 'GET').toUpperCase();
    const host = ex.host;
    const path = ex.path;
    const variants = Array.isArray(ex.variants) ? ex.variants : [];
    if (!variants.length) continue;

    /** @type {Map<string, { operationName: string | null, requestFields: Record<string, string>, responseFields: Record<string, string>, selectedFields: Set<string> }>} */
    const buckets = new Map();

    for (const variant of variants) {
      const reqBody = variant?.request?.body;
      const resBody = variant?.response?.body;
      let operationName = null;
      /** @type {string[]} */
      let selected = [];
      if (method === 'POST' && isGraphqlPath(path)) {
        const gql = buildGraphqlShape(reqBody === 'body not captured' ? null : reqBody);
        operationName = gql?.operationName ?? null;
        selected = gql?.selectedFields || [];
      }
      const key = shapedEndpointKey(method, host, path, operationName, endpointKey);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          operationName,
          requestFields: {},
          responseFields: {},
          selectedFields: new Set(),
        };
        buckets.set(key, bucket);
      }
      let requestShapeSource = reqBody === 'body not captured' ? null : reqBody;
      if (
        method === 'POST' &&
        isGraphqlPath(path) &&
        requestShapeSource &&
        typeof requestShapeSource === 'object' &&
        !Array.isArray(requestShapeSource)
      ) {
        const obj = /** @type {Record<string, unknown>} */ (requestShapeSource);
        requestShapeSource =
          obj.variables && typeof obj.variables === 'object' ? obj.variables : null;
      } else if (method === 'GET') {
        // GET request bodies in exchange are often contaminated by bodies-search — skip.
        requestShapeSource = null;
      }
      const reqShape = buildBodyShape(requestShapeSource);
      if (reqShape?.fields) {
        bucket.requestFields = mergeFieldMaps(bucket.requestFields, reqShape.fields);
      }
      const variantStatus = variant?.response?.status;
      if (isSuccessStatus(typeof variantStatus === 'number' ? variantStatus : null)) {
        const resShape = buildBodyShape(resBody === 'body not captured' ? null : resBody);
        if (resShape?.fields) {
          bucket.responseFields = mergeFieldMaps(bucket.responseFields, resShape.fields);
        }
      }
      for (const f of selected) bucket.selectedFields.add(f);
    }

    const baseKey = endpointKey(method, host, path);
    const baseMeta = byKey.get(baseKey) || {
      key: baseKey,
      method,
      host,
      path,
      callCount: 0,
      statusMix: {},
      p50Ms: null,
    };

    for (const [key, bucket] of buckets) {
      const requestFields = /** @type {Record<string, string>} */ (
        sortKeysDeep(bucket.requestFields)
      );
      const responseFields = /** @type {Record<string, string>} */ (
        sortKeysDeep(bucket.responseFields)
      );
      const selectedFields = [...bucket.selectedFields].sort();
      const selectedFieldsHash = selectedFields.length
        ? crypto
            .createHash('sha256')
            .update(stableStringifyCompact(selectedFields))
            .digest('hex')
            .slice(0, SHAPE_HASH_LEN)
        : null;
      rebuilt.set(key, {
        ...baseMeta,
        key,
        operationName: bucket.operationName,
        requestShape: Object.keys(requestFields).length
          ? { fields: requestFields, hash: hashFieldMap(requestFields) }
          : null,
        responseShape: Object.keys(responseFields).length
          ? { fields: responseFields, hash: hashFieldMap(responseFields) }
          : null,
        graphql:
          bucket.operationName || selectedFields.length
            ? {
                operationName: bucket.operationName,
                selectedFields,
                selectedFieldsHash,
              }
            : null,
      });
    }
  }

  // Keep non-exchanged endpoints as-is.
  for (const [key, ep] of byKey) {
    if (![...rebuilt.keys()].some((k) => k === key || baseEndpointKey(k) === key)) {
      if (!rebuilt.has(key)) rebuilt.set(key, ep);
    }
  }

  // Drop un-shaped base GraphQL keys when a shaped #operation key replaced them.
  for (const key of [...rebuilt.keys()]) {
    if (key.includes('#') && rebuilt.has(baseEndpointKey(key))) {
      const base = baseEndpointKey(key);
      if (!snapshotHasFieldShapes({ endpoints: [rebuilt.get(base)] })) {
        rebuilt.delete(base);
      }
    }
  }

  const endpoints = [...rebuilt.values()].sort((a, b) => a.key.localeCompare(b.key));
  const enriched = snapshotHasFieldShapes({ endpoints });
  return {
    snapshot: {
      ...snapshot,
      shapesFrom: enriched ? 'exchange-backfill' : snapshot.shapesFrom || null,
      shapeVersion: enriched ? 1 : snapshot.shapeVersion,
      endpoints,
    },
    enriched,
    note: enriched ? null : FIELD_COMPARE_NEXT_RUN_NOTE,
  };
}

/**
 * Canonical endpoint key for pairing / topology: apply path templating (e.g.
 * `/countries/name/{country}`) and keep GraphQL `#Operation` suffixes.
 * Cheap fallback when archived snapshots were built before path normalisation.
 * @param {string} key
 * @param {{ method?: string, host?: string, path?: string, operationName?: string | null }} [ep]
 */
export function canonicalizeEndpointKey(key, ep = {}) {
  const raw = String(key || '');
  const hashIdx = raw.indexOf('#');
  const opSuffix =
    hashIdx >= 0 && /^[_A-Za-z][_0-9A-Za-z]*$/.test(raw.slice(hashIdx + 1))
      ? raw.slice(hashIdx)
      : '';
  const withoutOp = opSuffix ? raw.slice(0, hashIdx) : raw;

  let method = ep.method;
  let host = ep.host;
  let path = ep.path;
  if (!method || !host || !path) {
    const m = withoutOp.match(/^([A-Z]+)\s+([^/]+)(\/.*)?$/);
    if (m) {
      method = method || m[1];
      host = host || m[2];
      path = path || m[3] || '/';
    }
  }
  if (!method || !host) return raw;
  const templated = normalizePathTemplate(path || '/');
  const base = endpointKey(method, host, templated);
  if (opSuffix) return `${base}${opSuffix}`;
  if (ep.operationName) return shapedEndpointKey(method, host, templated, ep.operationName, endpointKey);
  return base;
}

/**
 * Pair current endpoint keys with previous ones, mapping unsuffixed GraphQL
 * keys (`POST host/graphql`) onto `#OperationName` keys when unambiguous, and
 * collapsing variable path segments (countries/name/{country}).
 * @param {object[]} previousEndpoints
 * @param {object[]} currentEndpoints
 * @returns {Map<string, { before: object | null, after: object | null, key: string }>}
 */
export function pairEndpointKeys(previousEndpoints, currentEndpoints) {
  /** @type {Map<string, { ep: object, originalKey: string }[]>} */
  const prevBuckets = new Map();
  for (const ep of previousEndpoints || []) {
    const canon = canonicalizeEndpointKey(ep.key, ep);
    if (!prevBuckets.has(canon)) prevBuckets.set(canon, []);
    prevBuckets.get(canon).push({ ep, originalKey: ep.key });
  }

  /** @type {Map<string, { ep: object, originalKey: string }[]>} */
  const currBuckets = new Map();
  for (const ep of currentEndpoints || []) {
    const canon = canonicalizeEndpointKey(ep.key, ep);
    if (!currBuckets.has(canon)) currBuckets.set(canon, []);
    currBuckets.get(canon).push({ ep, originalKey: ep.key });
  }

  const usedPrevCanon = new Set();
  /** @type {Map<string, { before: object | null, after: object | null, key: string }>} */
  const pairs = new Map();

  const mergeEndpointRows = (rows) => {
    if (!rows?.length) return null;
    if (rows.length === 1) return rows[0].ep;
    // Multiple concrete paths collapsed (e.g. greece+portugal) — merge status mixes.
    const base = { ...rows[0].ep, key: canonicalizeEndpointKey(rows[0].ep.key, rows[0].ep) };
    const statusMix = {};
    let callCount = 0;
    for (const { ep } of rows) {
      callCount += ep.callCount || 0;
      for (const [code, n] of Object.entries(ep.statusMix || {})) {
        statusMix[code] = (statusMix[code] || 0) + (n || 0);
      }
    }
    return { ...base, callCount, statusMix };
  };

  for (const [canon, currRows] of currBuckets) {
    const after = mergeEndpointRows(currRows);
    let before = null;
    if (prevBuckets.has(canon)) {
      before = mergeEndpointRows(prevBuckets.get(canon));
      usedPrevCanon.add(canon);
    } else {
      const base = baseEndpointKey(canon);
      if (canon !== base && prevBuckets.has(base) && !usedPrevCanon.has(base)) {
        before = mergeEndpointRows(prevBuckets.get(base));
        usedPrevCanon.add(base);
      }
    }
    pairs.set(canon, { before, after, key: canon });
  }

  for (const [canon, prevRows] of prevBuckets) {
    if (usedPrevCanon.has(canon)) continue;
    if (pairs.has(canon)) continue;
    const base = baseEndpointKey(canon);
    if (canon !== base && currBuckets.has(base) && pairs.get(base) && !pairs.get(base).before) {
      pairs.set(base, {
        before: mergeEndpointRows(prevRows),
        after: pairs.get(base).after,
        key: base,
      });
      usedPrevCanon.add(canon);
      continue;
    }
    // Prefer mapping unsuffixed prev GraphQL onto a single current #Op key.
    if (canon === base) {
      const opVariants = [...currBuckets.keys()].filter(
        (k) => baseEndpointKey(k) === base && k !== base
      );
      if (opVariants.length === 1 && pairs.has(opVariants[0]) && !pairs.get(opVariants[0]).before) {
        pairs.set(opVariants[0], {
          before: mergeEndpointRows(prevRows),
          after: pairs.get(opVariants[0]).after,
          key: opVariants[0],
        });
        usedPrevCanon.add(canon);
        continue;
      }
    }
    pairs.set(canon, { before: mergeEndpointRows(prevRows), after: null, key: canon });
  }

  return pairs;
}

/**
 * Group dotted field paths by their top-level key (`weather.daily.time` → `weather`).
 * @param {string[]} paths
 * @returns {Map<string, string[]>}
 */
export function groupFieldsByTopLevel(paths) {
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  for (const path of paths || []) {
    const top = String(path).split('.')[0] || path;
    if (!groups.has(top)) groups.set(top, []);
    groups.get(top).push(path);
  }
  for (const [, list] of groups) list.sort();
  return new Map([...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])));
}

/**
 * Child hop endpoint keys for a parent (from snapshot edges).
 * @param {string} parentKey
 * @param {object | null | undefined} snapshot
 */
function childHopKeys(parentKey, snapshot) {
  const out = [];
  const parentCanon = canonicalizeEndpointKey(parentKey);
  const parentBase = baseEndpointKey(parentCanon);
  for (const edge of snapshot?.edges || []) {
    const fromCanon = canonicalizeEndpointKey(edge.from);
    if (
      fromCanon === parentCanon ||
      fromCanon === parentKey ||
      baseEndpointKey(fromCanon) === parentBase
    ) {
      out.push(canonicalizeEndpointKey(edge.to));
    }
  }
  return out;
}

/**
 * Describe upstream status degradation for a hop endpoint.
 * @param {object | null | undefined} before
 * @param {object | null | undefined} after
 * @param {string} key
 */
export function describeUpstreamStatusIssue(before, after, key) {
  const host = after?.host || before?.host || key.split(' ')[1]?.split('/')[0] || key;
  if (!after && before) {
    return {
      key,
      host,
      kind: 'no_response',
      summary: `${host} did not respond`,
      beforeStatusMix: before.statusMix || {},
      afterStatusMix: {},
      errorRate: 1,
    };
  }
  if (!after) return null;
  const afterStats = countStatuses(after.statusMix);
  const beforeStats = countStatuses(before?.statusMix);
  const statusChanged = !statusMixEqual(before?.statusMix, after.statusMix);
  const worse =
    afterStats.errors > 0 &&
    (afterStats.errorRate > (beforeStats.errorRate || 0) ||
      afterStats.errors > (beforeStats.errors || 0) ||
      !hasSuccessfulStatus(after.statusMix));
  if (!statusChanged && !worse) return null;
  if (afterStats.errors === 0 && hasSuccessfulStatus(after.statusMix)) {
    // Pure success mix reshuffle (e.g. 200×3 → 200×4) is not an upstream issue.
    return null;
  }
  if (afterStats.errors === 0) return null;

  const parts = Object.entries(afterStats.errorMix)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([code, n]) => `${code} (${n} of ${afterStats.total} call${afterStats.total === 1 ? '' : 's'})`);
  const detail = parts.length ? parts.join(', ') : 'errors';
  return {
    key,
    host,
    kind: 'status',
    summary: `${host} returned ${detail}`,
    beforeStatusMix: before?.statusMix || {},
    afterStatusMix: after.statusMix || {},
    errorRate: afterStats.errorRate,
  };
}

/**
 * Build a downstream-impact item when a local endpoint loses payload fields
 * because hop children failed. Belongs in upstream health — not API changes.
 *
 * @param {object} args
 * @param {string} args.key
 * @param {object} args.before
 * @param {object} args.after
 * @param {ReturnType<typeof diffBodyShapes>} args.responseDiff
 * @param {object} args.previous
 * @param {object} args.current
 * @param {Map<string, { before: object | null, after: object | null, key: string }>} args.pairs
 */
export function buildDownstreamImpact(args) {
  const { key, before, after, responseDiff, previous, current, pairs } = args;
  if (!isLocalHost(after.host || before.host)) return null;
  if (!responseDiff?.hasChanges) return null;

  const removed = responseDiff.removed || [];
  const added = responseDiff.added || [];
  if (!removed.length && !added.some((p) => /(^|\.)error$/.test(p))) return null;

  const removedGroups = groupFieldsByTopLevel(removed);
  const errorSymptoms = added.filter((p) => /(^|\.)error$/.test(p)).sort();
  // Need missing data and/or error symptoms to explain.
  if (!removedGroups.size && !errorSymptoms.length) return null;

  const childKeys = new Set([
    ...childHopKeys(key, current),
    ...childHopKeys(key, previous),
    ...childHopKeys(before.key || key, previous),
  ]);

  /** @type {object[]} */
  const causes = [];
  const seenCauseKeys = new Set();
  for (const childKey of childKeys) {
    const pair =
      pairs.get(childKey) ||
      [...pairs.values()].find(
        (p) => p.key === childKey || baseEndpointKey(p.key) === baseEndpointKey(childKey)
      );
    const childBefore = pair?.before || null;
    const childAfter = pair?.after || null;
    const issue = describeUpstreamStatusIssue(
      childBefore,
      childAfter,
      pair?.key || childKey
    );
    if (!issue) continue;
    if (seenCauseKeys.has(issue.key)) continue;
    // Only non-local hops (or fully missing endpoints) count as root causes.
    if (isLocalHost(issue.host) && childAfter) continue;
    seenCauseKeys.add(issue.key);
    causes.push(issue);
  }

  // Also scan removed external endpoints that were previous children.
  for (const childKey of childHopKeys(key, previous)) {
    if (seenCauseKeys.has(childKey)) continue;
    const pair = pairs.get(childKey);
    if (pair?.after) continue;
    const beforeEp = pair?.before;
    if (!beforeEp || isLocalHost(beforeEp.host)) continue;
    const issue = describeUpstreamStatusIssue(beforeEp, null, childKey);
    if (!issue) continue;
    seenCauseKeys.add(issue.key);
    causes.push(issue);
  }

  // Bare local field renames with healthy hops and no *.error symptoms are API changes.
  // Require upstream evidence (hop status/removal) and/or error-field symptoms.
  if (!causes.length && !errorSymptoms.length) return null;
  // Error symptoms alone without hop evidence still count, but cause stays unknown.
  if (!removedGroups.size && !causes.length) return null;

  // Prefer a stable order and one cause line per host.
  const causesByHost = new Map();
  for (const c of causes) {
    if (!causesByHost.has(c.host)) causesByHost.set(c.host, c);
  }
  const uniqueCauses = [...causesByHost.values()];

  const missingLabels = [...removedGroups.keys()];
  const missingPhrase = missingLabels.length
    ? `${missingLabels.join(' and ')} data missing`
    : 'response fields changed under upstream failure';

  const causeKnown = uniqueCauses.length > 0;
  const causeText = causeKnown
    ? uniqueCauses.map((c) => c.summary).join(', ')
    : 'cause unknown';

  return {
    kind: 'downstream_impact',
    key,
    host: after.host,
    path: after.path,
    summary: `${key}: ${missingPhrase}. Cause: ${causeText}.`,
    missingGroups: [...removedGroups.entries()].map(([top, fields]) => ({
      topLevel: top,
      fields,
      count: fields.length,
    })),
    errorSymptoms,
    causes: causeKnown ? uniqueCauses : [],
    causeKnown,
    before: slimEndpoint(before),
    after: slimEndpoint(after),
  };
}

/**
 * Diff two snapshots. Returns a scrubbed, JSON-serializable result with
 * sections: apiChanges, upstreamHealth, performance, topology.
 *
 * @param {object | null | undefined} previous
 * @param {object} current
 * @param {{
 *   fieldCompareNote?: string | null,
 *   absThresholdMs?: number,
 *   relThreshold?: number,
 * }} [options]
 */
export function diffAtlasRunSnapshots(previous, current, options = {}) {
  const emptySections = () => ({
    apiChanges: [],
    upstreamHealth: [],
    performance: [],
    topology: {
      addedEndpoints: [],
      removedEndpoints: [],
      addedHosts: [],
      removedHosts: [],
      addedEdges: [],
      removedEdges: [],
      countDeltas: {},
    },
  });

  if (!previous) {
    return {
      version: 2,
      scrubbed: true,
      kind: 'no_previous',
      message: 'no previous run to compare',
      from: null,
      to: snapshotMeta(current),
      hasChanges: false,
      hasApiChanges: false,
      addedEndpoints: [],
      removedEndpoints: [],
      changedEndpoints: [],
      addedHosts: [],
      removedHosts: [],
      addedEdges: [],
      removedEdges: [],
      countDeltas: {},
      sections: emptySections(),
      fieldCompare: {
        available: snapshotHasFieldShapes(current),
        note: null,
      },
    };
  }

  const prevHasShapes = snapshotHasFieldShapes(previous);
  const currHasShapes = snapshotHasFieldShapes(current);
  const fieldCompareAvailable = prevHasShapes && currHasShapes;
  const fieldCompareNote =
    options.fieldCompareNote ||
    (fieldCompareAvailable ? null : FIELD_COMPARE_NEXT_RUN_NOTE);

  const latencyOpts = {
    absThresholdMs: options.absThresholdMs,
    relThreshold: options.relThreshold,
  };

  const pairs = pairEndpointKeys(previous.endpoints || [], current.endpoints || []);

  /** @type {object[]} */
  const addedEndpoints = [];
  /** @type {object[]} */
  const removedEndpoints = [];
  /** @type {object[]} */
  const changedEndpoints = [];
  /** @type {object[]} */
  const apiChanges = [];
  /** @type {object[]} */
  const upstreamHealth = [];
  /** @type {object[]} */
  const performance = [];
  /** @type {Set<string>} */
  const downstreamImpactKeys = new Set();

  // First pass: detect downstream impacts so field removals can be claimed
  // by upstream health before they land in API changes.
  if (fieldCompareAvailable) {
    for (const { before, after, key } of pairs.values()) {
      if (!before || !after) continue;
      if (!hasSuccessfulStatus(before.statusMix) || !hasSuccessfulStatus(after.statusMix)) {
        continue;
      }
      const response = diffBodyShapes(before.responseShape, after.responseShape);
      const impact = buildDownstreamImpact({
        key,
        before,
        after,
        responseDiff: response,
        previous,
        current,
        pairs,
      });
      if (impact) {
        upstreamHealth.push(impact);
        downstreamImpactKeys.add(key);
      }
    }
  }

  for (const { before, after, key } of pairs.values()) {
    if (after && !before) {
      addedEndpoints.push(slimEndpoint(after));
      continue;
    }
    if (before && !after) {
      removedEndpoints.push(slimEndpoint(before));
      continue;
    }
    if (!before || !after) continue;

    /** @type {string[]} */
    const changes = [];
    const statusChanged = !statusMixEqual(before.statusMix, after.statusMix);
    if (statusChanged) changes.push('statusMix');
    const latencyChanged = isNotableLatencyChange(before.p50Ms, after.p50Ms, latencyOpts);
    if (latencyChanged) changes.push('p50Ms');
    if (before.callCount !== after.callCount) changes.push('callCount');

    const beforeOk = hasSuccessfulStatus(before.statusMix);
    const afterOk = hasSuccessfulStatus(after.statusMix);
    const canCompareShapes = fieldCompareAvailable && beforeOk && afterOk;

    /** @type {object | null} */
    let fieldDiff = null;
    /** @type {string | null} */
    let shapeSkipReason = null;

    if (fieldCompareAvailable && !canCompareShapes) {
      shapeSkipReason = SHAPE_NOT_COMPARED_NO_SUCCESS;
    } else if (canCompareShapes) {
      let response = diffBodyShapes(before.responseShape, after.responseShape);
      const request = diffBodyShapes(before.requestShape, after.requestShape);
      const graphql = diffGraphqlSelections(
        before.graphql?.selectedFields,
        after.graphql?.selectedFields
      );

      // Field changes under top-level keys claimed by downstream impact
      // (weather.*, currency.*, +weather.error, +weather.source, …) stay out of API changes.
      if (downstreamImpactKeys.has(key) && response.hasChanges) {
        const impact = upstreamHealth.find((u) => u.key === key && u.kind === 'downstream_impact');
        const claimedTops = new Set([
          ...(impact?.missingGroups || []).map((g) => g.topLevel),
          ...(impact?.errorSymptoms || []).map((p) => String(p).split('.')[0]),
        ]);
        const underClaimed = (path) => claimedTops.has(String(path).split('.')[0]);
        response = {
          added: (response.added || []).filter((p) => !underClaimed(p)),
          removed: (response.removed || []).filter((p) => !underClaimed(p)),
          typeChanged: (response.typeChanged || []).filter((t) => !underClaimed(t.path)),
          hasChanges: false,
        };
        response.hasChanges =
          response.added.length > 0 ||
          response.removed.length > 0 ||
          response.typeChanged.length > 0;
      }

      if (response.hasChanges || request.hasChanges || graphql.hasChanges) {
        fieldDiff = {
          response: response.hasChanges
            ? response
            : { added: [], removed: [], typeChanged: [] },
          request: request.hasChanges
            ? request
            : { added: [], removed: [], typeChanged: [] },
          graphql: graphql.hasChanges ? graphql : { added: [], removed: [] },
        };
        if (response.hasChanges) changes.push('responseFields');
        if (request.hasChanges) changes.push('requestFields');
        if (graphql.hasChanges) changes.push('graphqlSelection');
      }
    }

    const afterStats = countStatuses(after.statusMix);
    const beforeStats = countStatuses(before.statusMix);
    const external = !isLocalHost(after.host);
    const upstreamStatusIssue =
      statusChanged &&
      (external || afterStats.errors > beforeStats.errors) &&
      afterStats.errors > 0;

    if (upstreamStatusIssue) {
      const issue = describeUpstreamStatusIssue(before, after, key);
      if (issue) {
        upstreamHealth.push({
          ...issue,
          kind: external ? 'external_status' : 'local_status',
          external,
          before: slimEndpoint(before),
          after: slimEndpoint(after),
        });
      }
    }

    if (latencyChanged) {
      performance.push({
        key,
        beforeMs: before.p50Ms ?? null,
        afterMs: after.p50Ms ?? null,
        deltaMs: (after.p50Ms ?? 0) - (before.p50Ms ?? 0),
        before: slimEndpoint(before),
        after: slimEndpoint(after),
      });
    }

    const hasApiFieldChange =
      changes.includes('responseFields') ||
      changes.includes('requestFields') ||
      changes.includes('graphqlSelection');

    if (hasApiFieldChange && fieldDiff) {
      apiChanges.push({
        key,
        changes: changes.filter((c) =>
          c === 'responseFields' || c === 'requestFields' || c === 'graphqlSelection'
        ),
        before: slimEndpoint(before),
        after: slimEndpoint(after),
        fieldDiff,
      });
    } else if (shapeSkipReason && statusChanged && afterStats.errors > 0) {
      // Surface the skip note on the upstream health row when relevant.
      const existing = upstreamHealth.find((u) => u.key === key && u.kind !== 'downstream_impact');
      if (existing) existing.shapeNote = shapeSkipReason;
    }
    // Shape-skip alone (no 2xx to compare) is not an API contract change — omit from apiChanges.

    // Legacy flat changedEndpoints: exclude pure callCount jitter and
    // status/latency already classified elsewhere when nothing else remains.
    const legacyChanges = changes.filter((c) => {
      if (c === 'callCount') return false;
      if (c === 'statusMix' && upstreamStatusIssue) return false;
      if (c === 'p50Ms') return false;
      if (
        (c === 'responseFields' || c === 'requestFields' || c === 'graphqlSelection') &&
        downstreamImpactKeys.has(key) &&
        !hasApiFieldChange
      ) {
        return false;
      }
      return true;
    });
    // Keep a flat entry when there is still something to show, or when
    // downstream impact / upstream / perf claimed the change (for tests that
    // still inspect changedEndpoints). Prefer sectioned data for new UI.
    if (legacyChanges.length || downstreamImpactKeys.has(key) || upstreamStatusIssue || latencyChanged) {
      const flatChanges = [
        ...legacyChanges,
        ...(downstreamImpactKeys.has(key) ? ['downstreamImpact'] : []),
        ...(upstreamStatusIssue && !legacyChanges.includes('statusMix') ? ['statusMix'] : []),
        ...(latencyChanged ? ['p50Ms'] : []),
      ];
      changedEndpoints.push({
        key,
        changes: [...new Set(flatChanges)],
        before: slimEndpoint(before),
        after: slimEndpoint(after),
        fieldDiff: hasApiFieldChange ? fieldDiff : null,
        shapeNote: shapeSkipReason,
        sectionHints: {
          api: hasApiFieldChange,
          upstream: upstreamStatusIssue || downstreamImpactKeys.has(key),
          performance: latencyChanged,
        },
      });
    }
  }

  const prevHosts = new Set(previous.hosts || []);
  const currHosts = new Set(current.hosts || []);
  const addedHosts = [...currHosts].filter((h) => !prevHosts.has(h)).sort();
  const removedHosts = [...prevHosts].filter((h) => !currHosts.has(h)).sort();

  /** @param {object} e */
  const edgeCanonKey = (e) => {
    const from = canonicalizeEndpointKey(e.from);
    const to = canonicalizeEndpointKey(e.to);
    // Also collapse unsuffixed GraphQL edge endpoints onto paired #Op keys when unique.
    const fromPaired = [...pairs.keys()].find(
      (k) => k === from || baseEndpointKey(k) === baseEndpointKey(from)
    );
    const toPaired = [...pairs.keys()].find(
      (k) => k === to || baseEndpointKey(k) === baseEndpointKey(to)
    );
    return `${fromPaired || from} => ${toPaired || to}`;
  };
  const prevEdges = new Map();
  for (const e of previous.edges || []) {
    const k = edgeCanonKey(e);
    const existing = prevEdges.get(k);
    prevEdges.set(k, {
      from: k.split(' => ')[0],
      to: k.split(' => ')[1],
      count: (existing?.count || 0) + (e.count || 0),
    });
  }
  const currEdges = new Map();
  for (const e of current.edges || []) {
    const k = edgeCanonKey(e);
    const existing = currEdges.get(k);
    currEdges.set(k, {
      from: k.split(' => ')[0],
      to: k.split(' => ')[1],
      count: (existing?.count || 0) + (e.count || 0),
    });
  }
  const addedEdges = [...currEdges.keys()]
    .filter((k) => !prevEdges.has(k))
    .map((k) => currEdges.get(k))
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const removedEdges = [...prevEdges.keys()]
    .filter((k) => !currEdges.has(k))
    .map((k) => prevEdges.get(k))
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

  const countDeltas = {};
  const countKeys = new Set([
    ...Object.keys(previous.counts || {}),
    ...Object.keys(current.counts || {}),
  ]);
  for (const key of [...countKeys].sort()) {
    if (key === 'shapedEndpoints') continue;
    const before = previous.counts?.[key];
    const after = current.counts?.[key];
    if (typeof before !== 'number' || typeof after !== 'number') continue;
    if (before === after) continue;
    countDeltas[key] = { before, after, delta: after - before };
  }

  // Deduplicate upstream health rows (status + downstream may overlap keys).
  const upstreamDedup = [];
  const upstreamSeen = new Set();
  for (const row of upstreamHealth) {
    const id = `${row.kind}:${row.key}:${row.summary || ''}`;
    if (upstreamSeen.has(id)) continue;
    upstreamSeen.add(id);
    upstreamDedup.push(row);
  }

  const sections = {
    apiChanges,
    upstreamHealth: upstreamDedup,
    performance,
    topology: {
      addedEndpoints,
      removedEndpoints,
      addedHosts,
      removedHosts,
      addedEdges,
      removedEdges,
      countDeltas,
    },
  };

  const hasApiChanges = apiChanges.length > 0;
  const hasUpstream = upstreamDedup.length > 0;
  const hasPerf = performance.length > 0;
  const hasTopology =
    addedEndpoints.length > 0 ||
    removedEndpoints.length > 0 ||
    addedHosts.length > 0 ||
    removedHosts.length > 0 ||
    addedEdges.length > 0 ||
    removedEdges.length > 0 ||
    Object.keys(countDeltas).length > 0;

  const hasChanges = hasApiChanges || hasUpstream || hasPerf || hasTopology;

  return {
    version: 2,
    scrubbed: true,
    kind: hasChanges ? 'changed' : 'unchanged',
    message: hasChanges ? null : 'no changes',
    from: snapshotMeta(previous),
    to: snapshotMeta(current),
    hasChanges,
    hasApiChanges,
    addedEndpoints,
    removedEndpoints,
    changedEndpoints,
    addedHosts,
    removedHosts,
    addedEdges,
    removedEdges,
    countDeltas,
    sections,
    fieldCompare: {
      available: fieldCompareAvailable,
      note: fieldCompareNote,
    },
  };
}

function slimEndpoint(ep) {
  return {
    key: ep.key,
    method: ep.method,
    host: ep.host,
    path: ep.path,
    operationName: ep.operationName ?? null,
    callCount: ep.callCount,
    statusMix: ep.statusMix || {},
    p50Ms: ep.p50Ms ?? null,
    requestShapeHash: ep.requestShape?.hash ?? null,
    responseShapeHash: ep.responseShape?.hash ?? null,
    graphqlSelectedFieldsHash: ep.graphql?.selectedFieldsHash ?? null,
  };
}

function snapshotMeta(snap) {
  if (!snap) return null;
  return {
    generatedAt: snap.generatedAt ?? null,
    runId: snap.runId ?? null,
    runUrl: snap.runUrl ?? null,
    counts: snap.counts ?? null,
  };
}

/**
 * Strip volatile run metadata for deterministic git diffs / content hashing.
 * @param {object} snapshot
 */
export function toDeterministicSnapshotContent(snapshot) {
  const clone = JSON.parse(JSON.stringify(snapshot));
  delete clone.generatedAt;
  delete clone.runId;
  delete clone.runUrl;
  return sortKeysDeep(clone);
}

/**
 * @param {object} snapshot
 */
export function serializeDeterministicSnapshot(snapshot) {
  return stableStringify(toDeterministicSnapshotContent(snapshot));
}

/**
 * One-line summary for changelog / index.json.
 * API changes come first; a clean contract run reads "No API changes" even when
 * upstream flakiness or topology noise is present.
 * @param {ReturnType<typeof diffAtlasRunSnapshots>} diff
 */
export function summarizeAtlasDiff(diff) {
  if (!diff || diff.kind === 'no_previous') return 'no previous run to compare';
  if (!diff.hasChanges) {
    if (diff.fieldCompare?.note && !diff.fieldCompare?.available) {
      return `No API changes (${diff.fieldCompare.note})`;
    }
    return 'No API changes';
  }

  const sections = diff.sections;
  const parts = [];
  const apiCount = sections?.apiChanges?.length ?? 0;
  if (apiCount === 0) {
    parts.push('No API changes');
  } else {
    parts.push(`${apiCount} API change(s)`);
  }

  const upstream = sections?.upstreamHealth || [];
  if (upstream.length) {
    const impacts = upstream.filter((u) => u.kind === 'downstream_impact').length;
    const external = upstream.filter((u) => u.kind === 'external_status' || u.kind === 'no_response' || u.external).length;
    if (impacts && external) {
      parts.push(`${upstream.length} upstream issue(s) (${impacts} downstream impact)`);
    } else if (impacts) {
      parts.push(`${impacts} upstream downstream impact(s)`);
    } else {
      parts.push(`${upstream.length} upstream issue(s)`);
    }
  }

  const perf = sections?.performance?.length ?? 0;
  if (perf) parts.push(`${perf} latency change(s)`);

  const topo = sections?.topology;
  if (topo) {
    if (topo.addedEndpoints?.length) parts.push(`${topo.addedEndpoints.length} endpoint(s) added`);
    if (topo.removedEndpoints?.length) parts.push(`${topo.removedEndpoints.length} endpoint(s) removed`);
    if (topo.addedHosts?.length) parts.push(`${topo.addedHosts.length} host(s) added`);
    if (topo.removedHosts?.length) parts.push(`${topo.removedHosts.length} host(s) removed`);
    if (topo.addedEdges?.length) parts.push(`${topo.addedEdges.length} hop edge(s) added`);
    if (topo.removedEdges?.length) parts.push(`${topo.removedEdges.length} hop edge(s) removed`);
  } else {
    // Fallback for older diffs without sections.
    if (diff.addedEndpoints?.length) parts.push(`${diff.addedEndpoints.length} endpoint(s) added`);
    if (diff.removedEndpoints?.length) parts.push(`${diff.removedEndpoints.length} endpoint(s) removed`);
  }

  return parts.join(', ') || 'No API changes';
}

/**
 * Prepend a changelog entry; keep the newest `limit` entries.
 * @param {unknown[]} previousHistory
 * @param {object} entry
 * @param {number} [limit]
 */
export function mergeAtlasChangelog(previousHistory, entry, limit = CHANGELOG_HISTORY_LIMIT) {
  const history = Array.isArray(previousHistory) ? previousHistory.filter(Boolean) : [];
  return [entry, ...history].slice(0, limit);
}

function formatDate(iso) {
  if (!iso || typeof iso !== 'string') return 'previous run';
  return iso.slice(0, 10);
}

function formatStatusMix(mix) {
  const entries = Object.entries(mix || {});
  if (!entries.length) return '—';
  return entries.map(([code, n]) => `${code}×${n}`).join(', ');
}

function formatDelta(before, after, delta) {
  const sign = delta >= 0 ? '+' : '';
  return `${before} → ${after} (${sign}${delta})`;
}

/**
 * Compact field chips from a merged field list (short names + optional prefix).
 * Kept for tests / callers that still pass a raw fieldDiff.
 * @param {object | null | undefined} fieldDiff
 */
export function formatFieldDiffHtml(fieldDiff) {
  if (!fieldDiff) return '';
  const merged = mergeResponseAndGraphqlDiff(fieldDiff);
  return formatMergedFieldsHtml(merged);
}

/**
 * @param {object} group
 */
function formatFieldGroupChipsHtml(group) {
  const chips = [];
  for (const r of group.renames || []) {
    chips.push(
      `<span class="field-chip rename">${escapeHtml(r.fromLeaf)} → ${escapeHtml(r.toLeaf)}</span>`
    );
  }
  for (const path of group.remainingAdded || []) {
    const leaf = String(path).split('.').pop()?.replace(/\[\]$/, '') || path;
    chips.push(`<span class="field-chip added">+${escapeHtml(leaf)}</span>`);
  }
  for (const path of group.remainingRemoved || []) {
    const leaf = String(path).split('.').pop()?.replace(/\[\]$/, '') || path;
    chips.push(`<span class="field-chip removed">−${escapeHtml(leaf)}</span>`);
  }
  for (const t of group.typeChanged || []) {
    const leaf =
      String(t.shortPath || t.path)
        .split('.')
        .pop()
        ?.replace(/\[\]$/, '') || t.path;
    chips.push(
      `<span class="field-chip type">${escapeHtml(leaf)}: ${escapeHtml(t.before)}→${escapeHtml(t.after)}</span>`
    );
  }
  return chips.join('');
}

/**
 * @param {ReturnType<typeof mergeResponseAndGraphqlDiff>} merged
 */
function formatMergedFieldsHtml(merged) {
  if (!merged) return '';
  const summary = summarizeFieldChanges(merged.fields, {
    graphqlDiffers: merged.graphqlDiffers,
    graphqlOnly: merged.graphqlOnly,
    request: merged.request,
  });

  const blocks = [];
  if (summary.prefix) {
    blocks.push(`<div class="atlas-diff-prefix">${escapeHtml(summary.prefix)}</div>`);
  }

  if (summary.multiParent && summary.groups?.length) {
    for (const group of summary.groups) {
      const chips = formatFieldGroupChipsHtml(group);
      if (!chips) continue;
      blocks.push(
        `<div class="atlas-diff-fields atlas-diff-field-group-row"><span class="atlas-diff-parent">${escapeHtml(
          group.parent || '(root)'
        )}</span> ${chips}</div>`
      );
    }
  } else {
    const chips = formatFieldGroupChipsHtml({
      renames: summary.renames,
      remainingAdded: summary.remainingAdded,
      remainingRemoved: summary.remainingRemoved,
      typeChanged: (merged.fields.typeChanged || []).map((t) => ({
        ...t,
        shortPath: stripFieldPrefix(t.path, summary.prefix),
      })),
    });
    if (chips) {
      blocks.push(`<div class="atlas-diff-fields">${chips}</div>`);
    }
  }

  if (merged.graphqlDiffers) {
    const gqlChips = [];
    for (const path of merged.graphqlOnly.added || []) {
      gqlChips.push(`<span class="field-chip added">+${escapeHtml(path)}</span>`);
    }
    for (const path of merged.graphqlOnly.removed || []) {
      gqlChips.push(`<span class="field-chip removed">−${escapeHtml(path)}</span>`);
    }
    blocks.push(
      `<div class="atlas-diff-fields atlas-diff-query-note"><span class="field-label">query selection</span> ${gqlChips.join('')}</div>`
    );
  }
  if (
    (merged.request?.added || []).length ||
    (merged.request?.removed || []).length ||
    (merged.request?.typeChanged || []).length
  ) {
    const reqChips = [];
    for (const path of merged.request.added || []) {
      reqChips.push(`<span class="field-chip added">+${escapeHtml(path)}</span>`);
    }
    for (const path of merged.request.removed || []) {
      reqChips.push(`<span class="field-chip removed">−${escapeHtml(path)}</span>`);
    }
    for (const t of merged.request.typeChanged || []) {
      reqChips.push(
        `<span class="field-chip type">${escapeHtml(t.path)}: ${escapeHtml(t.before)}→${escapeHtml(t.after)}</span>`
      );
    }
    blocks.push(
      `<div class="atlas-diff-fields"><span class="field-label">request</span> ${reqChips.join('')}</div>`
    );
  }
  return blocks.join('');
}

/**
 * Full paths under a per-card details toggle.
 * @param {object} card
 */
function formatApiCardDetailsHtml(card) {
  const fd = card.fieldDiff || {};
  const lines = [];
  const pushSide = (label, side, withTypes) => {
    if (!side) return;
    const bits = [];
    for (const path of side.added || []) bits.push(`+${path}`);
    for (const path of side.removed || []) bits.push(`−${path}`);
    if (withTypes) {
      for (const t of side.typeChanged || []) {
        bits.push(`${t.path}: ${t.before}→${t.after}`);
      }
    }
    if (!bits.length) return;
    lines.push(
      `<div class="atlas-diff-detail-row"><span class="field-label">${escapeHtml(label)}</span> <code>${escapeHtml(bits.join(', '))}</code></div>`
    );
  };
  pushSide('response', fd.response, true);
  pushSide('request', fd.request, true);
  pushSide('graphql', fd.graphql, false);
  if ((card.keys || []).length > 1) {
    lines.push(
      `<div class="atlas-diff-detail-row"><span class="field-label">hosts</span> <code>${escapeHtml(
        (card.keys || []).join(', ')
      )}</code></div>`
    );
  }
  if (!lines.length) return '';
  return `<details class="atlas-diff-card-details"><summary>Full paths</summary>${lines.join('')}</details>`;
}

/**
 * One compact API-change card.
 * @param {object} card
 */
function formatApiChangeCardHtml(card) {
  const title = card.title || formatEndpointTitle(card.after || card.before || card.key);
  const op = title.operationName
    ? `<span class="atlas-diff-op">${escapeHtml(title.operationName)}</span>`
    : '';
  const hosts =
    card.hostCount > 1
      ? `<span class="atlas-diff-hosts">${escapeHtml(card.hostsLabel)}</span>`
      : '';
  const summaryText = card.summary?.summary || 'fields changed';
  return `<article class="atlas-diff-card">
    <header class="atlas-diff-card-head">
      <span class="atlas-diff-method">${escapeHtml(title.method)}</span>
      <span class="atlas-diff-endpoint">${escapeHtml(title.endpointLabel)}</span>
      ${op}
      ${hosts}
    </header>
    <p class="atlas-diff-card-summary">${escapeHtml(summaryText)}</p>
    ${formatMergedFieldsHtml(card.merged)}
    ${formatApiCardDetailsHtml(card)}
  </article>`;
}

/**
 * HTML for one downstream-impact upstream-health item.
 * Grouped root cause with missing fields under details (PR #627 behavior).
 * @param {object} impact
 */
export function formatDownstreamImpactHtml(impact) {
  const title = formatEndpointTitle(impact.after || impact.before || impact.key);
  const missingLabel =
    (impact.missingGroups || []).map((g) => g.topLevel).join(' and ') || 'fields';
  const symptoms = (impact.errorSymptoms || [])
    .map((p) => `<span class="field-chip added">+${escapeHtml(p)}</span>`)
    .join('');
  const groupBits = (impact.missingGroups || [])
    .map((g) => {
      const fields = (g.fields || [])
        .map((f) => `<li><code>${escapeHtml(f)}</code></li>`)
        .join('');
      return `<details class="atlas-diff-field-group"><summary><span class="field-chip removed">${escapeHtml(g.topLevel)}.*</span> <span class="meta">${g.count} field${g.count === 1 ? '' : 's'} missing</span></summary><ul class="atlas-diff-field-list">${fields}</ul></details>`;
    })
    .join('');
  const cause = impact.causeKnown
    ? escapeHtml((impact.causes || []).map((c) => c.summary).join(', '))
    : 'cause unknown';
  return `<article class="atlas-diff-card atlas-diff-card-upstream upstream-impact">
    <header class="atlas-diff-card-head">
      <span class="atlas-diff-method">${escapeHtml(title.method)}</span>
      <span class="atlas-diff-endpoint">${escapeHtml(title.endpointLabel)}</span>
      <span class="pill">downstream</span>
    </header>
    <p class="atlas-diff-card-summary">${escapeHtml(missingLabel)} data missing${symptoms ? ` ${symptoms}` : ''}</p>
    <div class="atlas-diff-cause"><span class="field-label">cause</span> ${cause}</div>
    ${groupBits}
  </article>`;
}

/**
 * @param {object} row
 */
function formatUpstreamStatusCardHtml(row) {
  const title = formatEndpointTitle(row.after || row.before || row.key);
  const rate =
    typeof row.errorRate === 'number' ? ` · error rate ${(row.errorRate * 100).toFixed(0)}%` : '';
  const label =
    row.external || row.kind === 'external_status' || row.kind === 'no_response'
      ? 'external'
      : 'upstream';
  return `<article class="atlas-diff-card atlas-diff-card-upstream">
    <header class="atlas-diff-card-head">
      <span class="pill">${escapeHtml(label)}</span>
      <span class="atlas-diff-method">${escapeHtml(title.method)}</span>
      <span class="atlas-diff-endpoint">${escapeHtml(title.endpointLabel)}</span>
    </header>
    <p class="atlas-diff-card-summary">${escapeHtml(row.summary || '')}${escapeHtml(rate)}</p>
    ${row.shapeNote ? `<p class="atlas-diff-note">${escapeHtml(row.shapeNote)}</p>` : ''}
  </article>`;
}

/**
 * @param {ReturnType<typeof buildAtlasDiffPanelView>['topology']} topo
 */
function formatTopologyHtml(topo) {
  if (!topo) return '';
  const parts = [];
  if (topo.addedEndpoints?.length) {
    parts.push(`
      <h4>Added endpoints</h4>
      <ul class="atlas-diff-list added">
        ${topo.addedEndpoints
          .map((e) => {
            const t = formatEndpointTitle(e);
            return `<li><span class="atlas-diff-method">${escapeHtml(t.method)}</span> <code>${escapeHtml(t.endpointLabel)}</code> <span class="meta">${e.callCount} calls · ${escapeHtml(formatStatusMix(e.statusMix))}</span></li>`;
          })
          .join('')}
      </ul>`);
  }
  if (topo.removedEndpoints?.length) {
    parts.push(`
      <h4>Removed endpoints</h4>
      <ul class="atlas-diff-list removed">
        ${topo.removedEndpoints
          .map((e) => {
            const t = formatEndpointTitle(e);
            return `<li><span class="atlas-diff-method">${escapeHtml(t.method)}</span> <code>${escapeHtml(t.endpointLabel)}</code></li>`;
          })
          .join('')}
      </ul>`);
  }
  if (topo.addedHosts?.length || topo.removedHosts?.length) {
    parts.push(`
      <h4>Hosts</h4>
      <ul class="atlas-diff-list">
        ${(topo.addedHosts || [])
          .map((h) => `<li class="added">+ <code>${escapeHtml(shortenHost(h))}</code></li>`)
          .join('')}
        ${(topo.removedHosts || [])
          .map((h) => `<li class="removed">− <code>${escapeHtml(shortenHost(h))}</code></li>`)
          .join('')}
      </ul>`);
  }
  if (topo.addedEdges?.length || topo.removedEdges?.length) {
    parts.push(`
      <h4>Hop edges</h4>
      <ul class="atlas-diff-list">
        ${(topo.addedEdges || [])
          .map((e) => {
            const from = formatEndpointTitle(e.from);
            const to = formatEndpointTitle(e.to);
            return `<li class="added">+ <code>${escapeHtml(from.endpointLabel)}</code> → <code>${escapeHtml(to.endpointLabel)}</code></li>`;
          })
          .join('')}
        ${(topo.removedEdges || [])
          .map((e) => {
            const from = formatEndpointTitle(e.from);
            const to = formatEndpointTitle(e.to);
            return `<li class="removed">− <code>${escapeHtml(from.endpointLabel)}</code> → <code>${escapeHtml(to.endpointLabel)}</code></li>`;
          })
          .join('')}
      </ul>`);
  }
  if (topo.notableCounts?.length) {
    parts.push(`
      <h4>Counts</h4>
      <ul class="atlas-diff-list changed">
        ${topo.notableCounts
          .map(
            ([k, v]) =>
              `<li><code>${escapeHtml(k)}</code> ${escapeHtml(formatDelta(v.before, v.after, v.delta))}</li>`
          )
          .join('')}
      </ul>`);
  }
  if (topo.minorCounts?.length) {
    parts.push(`
      <details class="atlas-diff-minor">
        <summary>Minor count changes (${topo.minorCounts.length})</summary>
        <ul class="atlas-diff-list changed">
          ${topo.minorCounts
            .map(
              ([k, v]) =>
                `<li><code>${escapeHtml(k)}</code> ${escapeHtml(formatDelta(v.before, v.after, v.delta))}</li>`
            )
            .join('')}
        </ul>
      </details>`);
  }
  if (!parts.length) return '';
  return `<div class="atlas-diff-group atlas-diff-topology"><h3>Topology</h3>${parts.join('\n')}</div>`;
}

/**
 * Compact status chip HTML for the provenance banner row.
 * @param {object} options
 * @param {ReturnType<typeof diffAtlasRunSnapshots>} options.diff
 */
export function renderAtlasStatusChipHtml(options) {
  const { diff } = options;
  const view = buildAtlasDiffPanelView(diff);
  const headline = view.headline || buildDiffHeadline(diff);
  const statusText = buildCompactStatusText(diff, headline);
  return `<span class="atlas-status-chip" data-tone="${escapeHtml(headline.tone || 'neutral')}">
      <span class="atlas-diff-status" aria-hidden="true"></span>
      <span class="atlas-status-chip-text">${escapeHtml(statusText)}</span>
    </span>`;
}

/**
 * Collapsible run-diff details for the provenance wrapper (closed by default unless attention).
 * @param {object} options
 * @param {ReturnType<typeof diffAtlasRunSnapshots>} options.diff
 * @param {unknown[]} [options.changelog]
 * @param {string} [options.historyHref]
 * @param {string} [options.reviewHref]
 */
export function renderAtlasChangesPanelHtml(options) {
  const {
    diff,
    changelog = [],
    historyHref = './history.html',
    reviewHref = './review.html',
  } = options;

  const view = buildAtlasDiffPanelView(diff);
  const headline = view.headline || buildDiffHeadline(diff);
  const attention = diffNeedsAttention(diff, headline);
  const openAttr = attention ? ' open' : '';
  const ariaExpanded = attention ? 'true' : 'false';

  const fromDate = formatDate(diff?.from?.generatedAt);
  const fromLink = diff?.from?.runUrl
    ? ` <a href="${escapeHtml(diff.from.runUrl)}" rel="noopener noreferrer">previous run</a>`
    : '';

  const fieldNoteHtml = view.fieldNote
    ? `<p class="atlas-diff-note">${escapeHtml(view.fieldNote)}</p>`
    : '';

  let body;
  if (view.kind === 'no_previous') {
    body = `<p class="atlas-diff-empty">no previous run to compare</p>`;
  } else if (view.kind === 'unchanged') {
    body = `<p class="atlas-diff-empty">No API changes</p>${fieldNoteHtml}`;
  } else {
    const blocks = [];
    if (fieldNoteHtml) blocks.push(fieldNoteHtml);

    blocks.push(`
      <div class="atlas-diff-group atlas-diff-api">
        <h3>API changes</h3>
        ${
          view.apiCards.length
            ? `<div class="atlas-diff-cards">${view.apiCards.map(formatApiChangeCardHtml).join('')}</div>`
            : `<p class="atlas-diff-empty">No API changes</p>`
        }
      </div>`);

    if (view.upstream.length) {
      const cards = view.upstream
        .map((u) =>
          u.kind === 'downstream_impact'
            ? formatDownstreamImpactHtml(u)
            : formatUpstreamStatusCardHtml(u)
        )
        .join('');
      blocks.push(`
        <div class="atlas-diff-group atlas-diff-upstream">
          <h3>Upstream health</h3>
          <div class="atlas-diff-cards">${cards}</div>
        </div>`);
    }

    if (view.performance.length) {
      blocks.push(`
        <div class="atlas-diff-group atlas-diff-perf">
          <h3>Performance</h3>
          <ul class="atlas-diff-list changed">
            ${view.performance
              .map((p) => {
                const t = formatEndpointTitle(p.after || p.before || p.key);
                return `<li><span class="atlas-diff-method">${escapeHtml(t.method)}</span> <code>${escapeHtml(t.endpointLabel)}</code> <span class="meta">p50 ${p.beforeMs ?? '—'}ms → ${p.afterMs ?? '—'}ms (${(p.deltaMs ?? 0) >= 0 ? '+' : ''}${p.deltaMs ?? 0}ms)</span></li>`;
              })
              .join('')}
          </ul>
        </div>`);
    }

    const topoHtml = formatTopologyHtml(view.topology);
    if (topoHtml) blocks.push(topoHtml);

    body = blocks.join('\n');
  }

  const historyItems = (Array.isArray(changelog) ? changelog : [])
    .slice(0, CHANGELOG_HISTORY_LIMIT)
    .map((entry) => {
      const date = formatDate(entry?.generatedAt || entry?.to?.generatedAt);
      const summary = escapeHtml(entry?.summary || summarizeAtlasDiff(entry?.diff || entry));
      const link = entry?.runUrl
        ? ` <a href="${escapeHtml(entry.runUrl)}" rel="noopener noreferrer">run</a>`
        : '';
      return `<li><time>${escapeHtml(date)}</time> — ${summary}${link}</li>`;
    })
    .join('');

  const historyItemsList = historyItems
    ? `<details class="atlas-diff-history"><summary>Recent changes (last ${CHANGELOG_HISTORY_LIMIT})</summary><ol>${historyItems}</ol></details>`
    : '';

  // Keep history/review hrefs available for callers that still pass them; primary
  // links live on the compact banner row. Guide link stays in the details footer.
  const footer = `
    <div class="atlas-diff-footer">
      <p class="atlas-diff-compared">Compared to ${escapeHtml(fromDate)}${fromLink}
        <span class="atlas-diff-footer-links">
          <a href="${escapeHtml(historyHref)}">History</a>
          <span class="sep">·</span>
          <a href="${escapeHtml(reviewHref)}">Review</a>
        </span>
      </p>
      ${historyItemsList}
    </div>`;

  return `
<section class="atlas-diff-panel" id="atlas-run-diff" data-tone="${escapeHtml(headline.tone || 'neutral')}" data-attention="${attention ? '1' : '0'}" aria-label="Changes since previous Atlas run">
  <details class="atlas-diff-details"${openAttr}>
    <summary class="atlas-diff-details-summary" aria-expanded="${ariaExpanded}">
      <span class="atlas-diff-details-label">Run details</span>
    </summary>
    <div class="atlas-diff-body" id="atlas-diff-body">
      ${body}
      ${footer}
    </div>
  </details>
</section>`;
}

/** CSS for the changes panel (injected into the provenance wrapper). */
export const ATLAS_DIFF_PANEL_STYLES = `
    .atlas-status-chip {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      min-width: 0;
      max-width: 100%;
      font-size: 0.75rem;
      font-weight: 600;
      line-height: 1.25;
      color: hsl(var(--foreground));
    }
    .atlas-status-chip-text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .atlas-diff-status {
      width: 0.5rem;
      height: 0.5rem;
      border-radius: 999px;
      flex: 0 0 auto;
      background: #94a3b8;
    }
    .atlas-status-chip[data-tone="ok"] .atlas-diff-status,
    .atlas-diff-headline[data-tone="ok"] .atlas-diff-status { background: #16a34a; }
    .atlas-status-chip[data-tone="warn"] .atlas-diff-status,
    .atlas-diff-headline[data-tone="warn"] .atlas-diff-status { background: #d97706; }
    .atlas-status-chip[data-tone="issue"] .atlas-diff-status,
    .atlas-diff-headline[data-tone="issue"] .atlas-diff-status { background: #dc2626; }
    .atlas-status-chip[data-tone="neutral"] .atlas-diff-status,
    .atlas-diff-headline[data-tone="neutral"] .atlas-diff-status { background: #94a3b8; }
    .atlas-diff-panel {
      border-bottom: 1px solid hsl(var(--border));
      background: #fff;
      font-size: 0.8125rem;
      color: hsl(var(--foreground));
    }
    .atlas-diff-panel:not(:has(details[open])) {
      border-bottom: 0;
    }
    .atlas-diff-details > summary {
      cursor: pointer;
      padding: 0.2rem 1.5rem 0.35rem;
      font-weight: 600;
      font-size: 0.72rem;
      color: hsl(var(--muted-foreground));
      list-style: none;
      user-select: none;
    }
    .atlas-diff-details > summary::-webkit-details-marker { display: none; }
    .atlas-diff-details > summary::before {
      content: '▸';
      display: inline-block;
      margin-right: 0.35rem;
      transition: transform 0.12s ease;
    }
    .atlas-diff-details[open] > summary::before { transform: rotate(90deg); }
    .atlas-diff-details[open] > summary { color: hsl(var(--primary)); }
    .atlas-diff-body {
      padding: 0 1.5rem 0.85rem;
      max-width: 52rem;
      max-height: 42vh;
      overflow: auto;
    }
    .atlas-diff-headline {
      display: flex;
      align-items: center;
      gap: 0.55rem;
      margin: 0.15rem 0 0.75rem;
      font-size: 0.875rem;
      font-weight: 600;
      line-height: 1.35;
      color: hsl(var(--foreground));
    }
    .atlas-diff-empty { margin: 0.35rem 0 0; color: hsl(var(--muted-foreground)); }
    .atlas-diff-note {
      margin: 0.35rem 0 0;
      color: #9a3412;
      background: #fff7ed;
      border: 1px solid #fed7aa;
      border-radius: 6px;
      padding: 0.4rem 0.55rem;
      font-size: 0.75rem;
    }
    .atlas-diff-cause {
      margin-top: 0.35rem;
      color: #9a3412;
      font-size: 0.75rem;
    }
    .atlas-diff-cards {
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
    }
    .atlas-diff-card {
      border: 1px solid hsl(var(--border));
      border-radius: 8px;
      background: #fff;
      padding: 0.65rem 0.75rem 0.7rem;
    }
    .atlas-diff-card-upstream {
      border-color: #fed7aa;
      background: #fffbeb;
    }
    .atlas-diff-card-head {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0.35rem 0.5rem;
      margin-bottom: 0.25rem;
    }
    .atlas-diff-method {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.68rem;
      font-weight: 700;
      letter-spacing: 0.03em;
      color: hsl(var(--muted-foreground));
    }
    .atlas-diff-endpoint {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.78rem;
      color: hsl(var(--foreground));
    }
    .atlas-diff-op {
      font-weight: 700;
      font-size: 0.8125rem;
      color: hsl(var(--foreground));
    }
    .atlas-diff-hosts {
      margin-left: auto;
      font-size: 0.72rem;
      color: hsl(var(--muted-foreground));
    }
    .atlas-diff-card-summary {
      margin: 0.15rem 0 0.35rem;
      font-size: 0.8125rem;
      line-height: 1.4;
      color: hsl(var(--foreground));
    }
    .atlas-diff-prefix {
      margin: 0 0 0.25rem;
      font-size: 0.7rem;
      color: hsl(var(--muted-foreground));
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .atlas-diff-field-group-row {
      margin-top: 0.2rem;
    }
    .atlas-diff-parent {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.7rem;
      font-weight: 600;
      color: hsl(var(--muted-foreground));
      margin-right: 0.15rem;
    }
    .atlas-diff-parent::after { content: ':'; }
    .atlas-diff-card-details {
      margin-top: 0.4rem;
      font-size: 0.72rem;
      color: hsl(var(--muted-foreground));
    }
    .atlas-diff-card-details summary { cursor: pointer; font-weight: 600; }
    .atlas-diff-detail-row { margin: 0.2rem 0 0; line-height: 1.4; }
    .atlas-diff-detail-row code {
      font-size: 0.68rem;
      word-break: break-word;
    }
    .atlas-diff-list .pill,
    .atlas-diff-card .pill {
      display: inline-block;
      font-size: 0.65rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 0.05rem 0.35rem;
      border-radius: 3px;
      background: #fff7ed;
      border: 1px solid #fed7aa;
      color: #9a3412;
    }
    .atlas-diff-field-group { margin: 0.35rem 0 0.1rem; }
    .atlas-diff-field-group summary { cursor: pointer; }
    .atlas-diff-field-list {
      margin: 0.15rem 0 0.25rem;
      padding-left: 1.1rem;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.7rem;
      color: hsl(var(--muted-foreground));
    }
    .atlas-diff-group h4 {
      margin: 0.55rem 0 0.25rem;
      font-size: 0.7rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: hsl(var(--muted-foreground));
      font-weight: 600;
    }
    .atlas-diff-fields {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
      margin-top: 0.15rem;
      line-height: 1.4;
      align-items: center;
    }
    .atlas-diff-fields .field-label,
    .atlas-diff-cause .field-label,
    .atlas-diff-detail-row .field-label {
      display: inline-block;
      min-width: 4.2rem;
      color: hsl(var(--muted-foreground));
      font-size: 0.68rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .atlas-diff-query-note { margin-top: 0.35rem; }
    .field-chip {
      display: inline-block;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.7rem;
      padding: 0.08rem 0.32rem;
      border-radius: 4px;
      background: hsl(210 40% 98%);
      border: 1px solid hsl(var(--border));
    }
    .field-chip.added { color: #166534; background: #f0fdf4; border-color: #bbf7d0; }
    .field-chip.removed { color: #991b1b; background: #fef2f2; border-color: #fecaca; }
    .field-chip.type { color: #92400e; background: #fffbeb; border-color: #fde68a; }
    .field-chip.rename { color: #1e40af; background: #eff6ff; border-color: #bfdbfe; }
    .atlas-diff-group { margin-top: 0.85rem; }
    .atlas-diff-group h3 {
      margin: 0 0 0.4rem;
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: hsl(var(--muted-foreground));
      font-weight: 700;
    }
    .atlas-diff-list { margin: 0; padding-left: 1.1rem; }
    .atlas-diff-list li { margin: 0.2rem 0; line-height: 1.4; }
    .atlas-diff-list.added li,
    .atlas-diff-list li.added { color: #166534; }
    .atlas-diff-list.removed li,
    .atlas-diff-list li.removed { color: #991b1b; }
    .atlas-diff-list.changed li { color: #92400e; }
    .atlas-diff-list .meta { color: hsl(var(--muted-foreground)); font-size: 0.75rem; }
    .atlas-diff-list code {
      font-size: 0.75rem;
      background: hsl(210 40% 98%);
      padding: 0.05rem 0.3rem;
      border-radius: 4px;
    }
    .atlas-diff-minor {
      margin-top: 0.45rem;
      font-size: 0.75rem;
      color: hsl(var(--muted-foreground));
    }
    .atlas-diff-minor summary { cursor: pointer; font-weight: 600; }
    .atlas-diff-footer {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 0.5rem 1.25rem;
      margin-top: 0.85rem;
      padding-top: 0.65rem;
      border-top: 1px solid hsl(var(--border));
    }
    .atlas-diff-compared {
      margin: 0;
      font-size: 0.75rem;
      color: hsl(var(--muted-foreground));
    }
    .atlas-diff-footer-links { margin-left: 0.5rem; }
    .atlas-diff-footer-links .sep { margin: 0 0.35rem; opacity: 0.45; }
    .atlas-diff-history { margin: 0; }
    .atlas-diff-history summary {
      cursor: pointer;
      font-weight: 600;
      color: hsl(var(--muted-foreground));
      font-size: 0.75rem;
    }
    .atlas-diff-history ol { margin: 0.35rem 0 0; padding-left: 1.2rem; }
    .atlas-diff-history li { margin: 0.2rem 0; color: hsl(var(--muted-foreground)); font-size: 0.75rem; }
    .atlas-diff-panel a { color: hsl(var(--primary)); text-decoration: none; }
    .atlas-diff-panel a:hover { text-decoration: underline; }
    .atlas-diff-nav { margin: 0; font-size: 0.75rem; }
    .atlas-diff-nav .sep { margin: 0 0.4rem; opacity: 0.45; }
    @media (max-width: 720px) {
      .atlas-diff-details > summary,
      .atlas-diff-body { padding-left: 1rem; padding-right: 1rem; }
      .atlas-diff-hosts { margin-left: 0; width: 100%; }
      .atlas-status-chip-text { white-space: normal; }
    }
`;
