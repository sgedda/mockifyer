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

/** Max changelog entries retained on Pages. */
export const CHANGELOG_HISTORY_LIMIT = 14;

/** Note when previous run has no field shapes and no exchange to backfill. */
export const FIELD_COMPARE_NEXT_RUN_NOTE =
  'field-level comparison starts from the next run';

/** Absolute p50 delta (ms) required before a latency change is "notable". */
export const LATENCY_ABS_THRESHOLD_MS = 50;

/** Relative p50 delta required together with the absolute threshold. */
export const LATENCY_REL_THRESHOLD = 0.25;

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
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{uuid}')
    .replace(/\b[0-9a-f]{32,64}\b/gi, '{hash}')
    .replace(/\/(?=[^/]*\d)(?=[^/]*[a-z])[a-z0-9]+-[a-z0-9-]+(?=\/|$)/gi, '/{slug}')
    .replace(/\/\d+(?=\/|$)/g, '/{id}');
  return path || '/';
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
    const resShape = buildBodyShape(res);
    if (resShape?.fields) row.responseFields = mergeFieldMaps(row.responseFields, resShape.fields);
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
export function isNotableLatencyChange(before, after) {
  if (before == null || after == null) return false;
  if (!Number.isFinite(before) || !Number.isFinite(after)) return false;
  const abs = Math.abs(after - before);
  if (abs < LATENCY_ABS_THRESHOLD_MS) return false;
  const base = Math.max(Math.abs(before), 1);
  return abs / base >= LATENCY_REL_THRESHOLD;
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
      const resShape = buildBodyShape(resBody === 'body not captured' ? null : resBody);
      if (resShape?.fields) {
        bucket.responseFields = mergeFieldMaps(bucket.responseFields, resShape.fields);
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
 * Diff two snapshots. Returns a scrubbed, JSON-serializable result.
 * @param {object | null | undefined} previous
 * @param {object} current
 * @param {{ fieldCompareNote?: string | null }} [options]
 */
export function diffAtlasRunSnapshots(previous, current, options = {}) {
  if (!previous) {
    return {
      version: 1,
      scrubbed: true,
      kind: 'no_previous',
      message: 'no previous run to compare',
      from: null,
      to: snapshotMeta(current),
      hasChanges: false,
      addedEndpoints: [],
      removedEndpoints: [],
      changedEndpoints: [],
      addedHosts: [],
      removedHosts: [],
      addedEdges: [],
      removedEdges: [],
      countDeltas: {},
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

  const prevEndpoints = new Map((previous.endpoints || []).map((e) => [e.key, e]));
  const currEndpoints = new Map((current.endpoints || []).map((e) => [e.key, e]));

  const addedEndpoints = [];
  const removedEndpoints = [];
  const changedEndpoints = [];

  for (const [key, ep] of currEndpoints) {
    if (!prevEndpoints.has(key)) {
      addedEndpoints.push(slimEndpoint(ep));
    }
  }
  for (const [key, ep] of prevEndpoints) {
    if (!currEndpoints.has(key)) {
      removedEndpoints.push(slimEndpoint(ep));
    }
  }
  for (const [key, after] of currEndpoints) {
    const before = prevEndpoints.get(key);
    if (!before) continue;
    /** @type {string[]} */
    const changes = [];
    if (!statusMixEqual(before.statusMix, after.statusMix)) changes.push('statusMix');
    if (isNotableLatencyChange(before.p50Ms, after.p50Ms)) changes.push('p50Ms');
    if (before.callCount !== after.callCount) changes.push('callCount');

    /** @type {object | null} */
    let fieldDiff = null;
    if (fieldCompareAvailable) {
      const response = diffBodyShapes(before.responseShape, after.responseShape);
      const request = diffBodyShapes(before.requestShape, after.requestShape);
      const graphql = diffGraphqlSelections(
        before.graphql?.selectedFields,
        after.graphql?.selectedFields
      );
      if (response.hasChanges || request.hasChanges || graphql.hasChanges) {
        fieldDiff = {
          response: response.hasChanges ? response : { added: [], removed: [], typeChanged: [] },
          request: request.hasChanges ? request : { added: [], removed: [], typeChanged: [] },
          graphql: graphql.hasChanges ? graphql : { added: [], removed: [] },
        };
        if (response.hasChanges) changes.push('responseFields');
        if (request.hasChanges) changes.push('requestFields');
        if (graphql.hasChanges) changes.push('graphqlSelection');
      }
    }

    if (changes.length) {
      changedEndpoints.push({
        key,
        changes,
        before: slimEndpoint(before),
        after: slimEndpoint(after),
        fieldDiff,
      });
    }
  }

  const prevHosts = new Set(previous.hosts || []);
  const currHosts = new Set(current.hosts || []);
  const addedHosts = [...currHosts].filter((h) => !prevHosts.has(h)).sort();
  const removedHosts = [...prevHosts].filter((h) => !currHosts.has(h)).sort();

  const prevEdges = new Map(
    (previous.edges || []).map((e) => [`${e.from} => ${e.to}`, e])
  );
  const currEdges = new Map((current.edges || []).map((e) => [`${e.from} => ${e.to}`, e]));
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
    // shapedEndpoints is informational; ignore in deltas to avoid noise on first shape-enabled run.
    if (key === 'shapedEndpoints') continue;
    const before = previous.counts?.[key];
    const after = current.counts?.[key];
    if (typeof before !== 'number' || typeof after !== 'number') continue;
    if (before === after) continue;
    countDeltas[key] = { before, after, delta: after - before };
  }

  const hasChanges =
    addedEndpoints.length > 0 ||
    removedEndpoints.length > 0 ||
    changedEndpoints.length > 0 ||
    addedHosts.length > 0 ||
    removedHosts.length > 0 ||
    addedEdges.length > 0 ||
    removedEdges.length > 0 ||
    Object.keys(countDeltas).length > 0;

  return {
    version: 1,
    scrubbed: true,
    kind: hasChanges ? 'changed' : 'unchanged',
    message: hasChanges ? null : 'no changes',
    from: snapshotMeta(previous),
    to: snapshotMeta(current),
    hasChanges,
    addedEndpoints,
    removedEndpoints,
    changedEndpoints,
    addedHosts,
    removedHosts,
    addedEdges,
    removedEdges,
    countDeltas,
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
 * One-line summary for changelog list.
 * @param {ReturnType<typeof diffAtlasRunSnapshots>} diff
 */
export function summarizeAtlasDiff(diff) {
  if (!diff || diff.kind === 'no_previous') return 'no previous run to compare';
  if (!diff.hasChanges) {
    if (diff.fieldCompare?.note && !diff.fieldCompare?.available) {
      return `no changes (${diff.fieldCompare.note})`;
    }
    return 'no changes';
  }
  const parts = [];
  if (diff.addedEndpoints.length) parts.push(`${diff.addedEndpoints.length} endpoint(s) added`);
  if (diff.removedEndpoints.length) parts.push(`${diff.removedEndpoints.length} endpoint(s) removed`);
  if (diff.changedEndpoints.length) parts.push(`${diff.changedEndpoints.length} endpoint(s) changed`);
  const fieldEndpoints = (diff.changedEndpoints || []).filter((c) =>
    (c.changes || []).some((ch) =>
      ch === 'responseFields' || ch === 'requestFields' || ch === 'graphqlSelection'
    )
  );
  if (fieldEndpoints.length) parts.push(`${fieldEndpoints.length} with field changes`);
  if (diff.addedHosts.length) parts.push(`${diff.addedHosts.length} host(s) added`);
  if (diff.removedHosts.length) parts.push(`${diff.removedHosts.length} host(s) removed`);
  if (diff.addedEdges.length) parts.push(`${diff.addedEdges.length} hop edge(s) added`);
  if (diff.removedEdges.length) parts.push(`${diff.removedEdges.length} hop edge(s) removed`);
  const countKeys = Object.keys(diff.countDeltas || {});
  if (countKeys.length) parts.push(`${countKeys.length} count delta(s)`);
  return parts.join(', ') || 'no changes';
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

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

/**
 * Compact field-diff chips for the panel.
 * @param {object | null | undefined} fieldDiff
 */
export function formatFieldDiffHtml(fieldDiff) {
  if (!fieldDiff) return '';
  const lines = [];

  const renderSide = (label, side, withTypes) => {
    if (!side) return;
    const chips = [];
    for (const path of side.added || []) {
      chips.push(`<span class="field-chip added">+${escapeHtml(path)}</span>`);
    }
    for (const path of side.removed || []) {
      chips.push(`<span class="field-chip removed">−${escapeHtml(path)}</span>`);
    }
    if (withTypes) {
      for (const t of side.typeChanged || []) {
        chips.push(
          `<span class="field-chip type">${escapeHtml(t.path)}: ${escapeHtml(t.before)}→${escapeHtml(t.after)}</span>`
        );
      }
    }
    if (!chips.length) return;
    lines.push(
      `<div class="atlas-diff-fields"><span class="field-label">${escapeHtml(label)}</span> ${chips.join(' ')}</div>`
    );
  };

  renderSide('response', fieldDiff.response, true);
  renderSide('request', fieldDiff.request, true);
  renderSide('graphql', fieldDiff.graphql, false);
  return lines.join('');
}

/**
 * Render the "Changes since …" panel + short changelog for the provenance wrapper.
 * @param {object} options
 * @param {ReturnType<typeof diffAtlasRunSnapshots>} options.diff
 * @param {unknown[]} [options.changelog]
 */
export function renderAtlasChangesPanelHtml(options) {
  const { diff, changelog = [] } = options;
  const fromDate = formatDate(diff?.from?.generatedAt);
  const fromLink = diff?.from?.runUrl
    ? ` <a href="${escapeHtml(diff.from.runUrl)}" rel="noopener noreferrer">previous run</a>`
    : '';

  const fieldNoteHtml =
    diff?.fieldCompare?.note && !diff.fieldCompare?.available
      ? `<p class="atlas-diff-note">${escapeHtml(diff.fieldCompare.note)}</p>`
      : '';

  let body;
  if (!diff || diff.kind === 'no_previous') {
    body = `<p class="atlas-diff-empty">no previous run to compare</p>`;
  } else if (!diff.hasChanges) {
    body = `<p class="atlas-diff-empty">no changes</p>${fieldNoteHtml}`;
  } else {
    const sections = [];
    if (fieldNoteHtml) sections.push(fieldNoteHtml);

    if (diff.addedEndpoints.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Added endpoints</h3>
          <ul class="atlas-diff-list added">
            ${diff.addedEndpoints
              .map(
                (e) =>
                  `<li><code>${escapeHtml(e.key)}</code> <span class="meta">${e.callCount} calls · ${escapeHtml(formatStatusMix(e.statusMix))}</span></li>`
              )
              .join('')}
          </ul>
        </div>`);
    }
    if (diff.removedEndpoints.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Removed endpoints</h3>
          <ul class="atlas-diff-list removed">
            ${diff.removedEndpoints
              .map((e) => `<li><code>${escapeHtml(e.key)}</code></li>`)
              .join('')}
          </ul>
        </div>`);
    }
    if (diff.changedEndpoints.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Changed endpoints</h3>
          <ul class="atlas-diff-list changed">
            ${diff.changedEndpoints
              .map((c) => {
                const bits = [];
                if (c.changes.includes('statusMix')) {
                  bits.push(
                    `status ${escapeHtml(formatStatusMix(c.before.statusMix))} → ${escapeHtml(formatStatusMix(c.after.statusMix))}`
                  );
                }
                if (c.changes.includes('p50Ms')) {
                  bits.push(`p50 ${c.before.p50Ms ?? '—'}ms → ${c.after.p50Ms ?? '—'}ms`);
                }
                if (c.changes.includes('callCount')) {
                  bits.push(`calls ${c.before.callCount} → ${c.after.callCount}`);
                }
                if (c.changes.includes('responseFields')) bits.push('response fields');
                if (c.changes.includes('requestFields')) bits.push('request fields');
                if (c.changes.includes('graphqlSelection')) bits.push('graphql selection');
                const fieldsHtml = formatFieldDiffHtml(c.fieldDiff);
                return `<li><code>${escapeHtml(c.key)}</code> <span class="meta">${bits.join(' · ')}</span>${fieldsHtml}</li>`;
              })
              .join('')}
          </ul>
        </div>`);
    }
    if (diff.addedHosts.length || diff.removedHosts.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Hosts</h3>
          <ul class="atlas-diff-list">
            ${diff.addedHosts.map((h) => `<li class="added">+ <code>${escapeHtml(h)}</code></li>`).join('')}
            ${diff.removedHosts.map((h) => `<li class="removed">− <code>${escapeHtml(h)}</code></li>`).join('')}
          </ul>
        </div>`);
    }
    if (diff.addedEdges.length || diff.removedEdges.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Hop edges</h3>
          <ul class="atlas-diff-list">
            ${diff.addedEdges
              .map(
                (e) =>
                  `<li class="added">+ <code>${escapeHtml(e.from)}</code> → <code>${escapeHtml(e.to)}</code></li>`
              )
              .join('')}
            ${diff.removedEdges
              .map(
                (e) =>
                  `<li class="removed">− <code>${escapeHtml(e.from)}</code> → <code>${escapeHtml(e.to)}</code></li>`
              )
              .join('')}
          </ul>
        </div>`);
    }
    const deltaEntries = Object.entries(diff.countDeltas || {});
    if (deltaEntries.length) {
      sections.push(`
        <div class="atlas-diff-group">
          <h3>Counts</h3>
          <ul class="atlas-diff-list changed">
            ${deltaEntries
              .map(
                ([k, v]) =>
                  `<li><code>${escapeHtml(k)}</code> ${v.before} → ${v.after} <span class="meta">(${v.delta >= 0 ? '+' : ''}${v.delta})</span></li>`
              )
              .join('')}
          </ul>
        </div>`);
    }

    body = sections.join('\n');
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

  const nav = `
    <p class="atlas-diff-nav">
      <a href="/atlas/wanderweird/history.html">Browse run history</a>
      <span class="sep">·</span>
      <a href="/atlas/wanderweird/review.html">Request / response review</a>
    </p>`;

  return `
<section class="atlas-diff-panel" id="atlas-run-diff" aria-label="Changes since previous Atlas run">
  <details open>
    <summary>Changes since ${escapeHtml(fromDate)}${fromLink}</summary>
    <div class="atlas-diff-body">
      ${body}
      ${nav}
      ${historyItemsList}
    </div>
  </details>
</section>`;
}

/** CSS for the changes panel (injected into the provenance wrapper). */
export const ATLAS_DIFF_PANEL_STYLES = `
    .atlas-diff-panel {
      border-bottom: 1px solid hsl(var(--border));
      background: #fff;
      font-size: 0.8125rem;
      color: hsl(var(--foreground));
    }
    .atlas-diff-panel > details > summary {
      cursor: pointer;
      padding: 0.55rem 1.5rem;
      font-weight: 650;
      color: hsl(var(--primary));
      list-style: none;
    }
    .atlas-diff-panel > details > summary::-webkit-details-marker { display: none; }
    .atlas-diff-body {
      padding: 0 1.5rem 0.85rem;
      max-height: 40vh;
      overflow: auto;
    }
    .atlas-diff-empty { margin: 0.35rem 0 0; color: hsl(var(--muted-foreground)); }
    .atlas-diff-note {
      margin: 0.35rem 0 0;
      color: #9a3412;
      background: #fff7ed;
      border: 1px solid #fed7aa;
      border-radius: 4px;
      padding: 0.35rem 0.5rem;
      font-size: 0.75rem;
    }
    .atlas-diff-fields { margin-top: 0.2rem; line-height: 1.5; }
    .atlas-diff-fields .field-label {
      display: inline-block;
      min-width: 4.2rem;
      color: hsl(var(--muted-foreground));
      font-size: 0.7rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .field-chip {
      display: inline-block;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.68rem;
      padding: 0.05rem 0.28rem;
      margin: 0.05rem 0.15rem 0.05rem 0;
      border-radius: 3px;
      background: hsl(210 40% 98%);
      border: 1px solid hsl(var(--border));
    }
    .field-chip.added { color: #166534; background: #f0fdf4; border-color: #bbf7d0; }
    .field-chip.removed { color: #991b1b; background: #fef2f2; border-color: #fecaca; }
    .field-chip.type { color: #92400e; background: #fffbeb; border-color: #fde68a; }
    .atlas-diff-group { margin-top: 0.65rem; }
    .atlas-diff-group h3 {
      margin: 0 0 0.25rem;
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: hsl(var(--muted-foreground));
    }
    .atlas-diff-list { margin: 0; padding-left: 1.1rem; }
    .atlas-diff-list li { margin: 0.15rem 0; line-height: 1.35; }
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
    .atlas-diff-history { margin-top: 0.75rem; }
    .atlas-diff-history summary {
      cursor: pointer;
      font-weight: 600;
      color: hsl(var(--muted-foreground));
    }
    .atlas-diff-history ol { margin: 0.35rem 0 0; padding-left: 1.2rem; }
    .atlas-diff-history li { margin: 0.2rem 0; color: hsl(var(--muted-foreground)); }
    .atlas-diff-panel a { color: hsl(var(--primary)); }
    .atlas-diff-nav { margin: 0.65rem 0 0; font-size: 0.75rem; }
    .atlas-diff-nav .sep { margin: 0 0.35rem; opacity: 0.55; }
    @media (max-width: 720px) {
      .atlas-diff-panel > details > summary,
      .atlas-diff-body { padding-left: 1rem; padding-right: 1rem; }
    }
`;
