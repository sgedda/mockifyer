/**
 * Presentation helpers for the Atlas "Changes since …" panel.
 * Diff data from atlas-run-diff.mjs is unchanged — this module only shapes it for UI.
 */

/** Absolute avg-response-time delta (ms) below which a count delta is "minor". */
export const MINOR_AVG_RT_ABS_MS = 100;

/** Relative avg-response-time delta below which a count delta is "minor". */
export const MINOR_AVG_RT_REL = 0.2;

/**
 * Escape text for HTML attribute / body content.
 * @param {unknown} value
 */
export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Normalize a field path so response (`trips[].x`) and GraphQL (`trips.x`) align.
 * @param {string} path
 */
export function normalizeFieldPathForCompare(path) {
  return String(path || '')
    .replace(/^data\./, '')
    .replace(/\[\]/g, '')
    .replace(/\.+/g, '.')
    .replace(/^\./, '')
    .replace(/\.$/, '');
}

/**
 * Split a field path into segments (keeps `[]` on the segment that owns it).
 * @param {string} path
 * @returns {string[]}
 */
export function splitFieldPath(path) {
  const raw = String(path || '');
  if (!raw) return [];
  return raw.split('.').filter(Boolean);
}

/**
 * Longest common dotted prefix across paths (segment-wise). Empty when none.
 * @param {string[]} paths
 */
export function longestCommonFieldPrefix(paths) {
  const lists = (paths || []).map(splitFieldPath).filter((p) => p.length);
  if (!lists.length) return '';
  const [first, ...rest] = lists;
  const common = [];
  for (let i = 0; i < first.length; i += 1) {
    const seg = first[i];
    if (rest.every((parts) => parts[i] === seg)) common.push(seg);
    else break;
  }
  // Leave at least the leaf for chips when every path shares the full path.
  if (common.length && lists.every((p) => p.length === common.length)) {
    common.pop();
  }
  return common.join('.');
}

/**
 * Strip a common prefix from a path; return the short remainder (or original).
 * @param {string} path
 * @param {string} prefix
 */
export function stripFieldPrefix(path, prefix) {
  if (!prefix) return String(path || '');
  const full = String(path || '');
  if (full === prefix) return full;
  if (full.startsWith(`${prefix}.`)) return full.slice(prefix.length + 1);
  return full;
}

/**
 * Short host label for cards: `127.0.0.1:4200` → `:4200`, else hostname.
 * @param {string} host
 */
export function shortenHost(host) {
  const h = String(host || '');
  const loopback = h.match(/^(?:127\.0\.0\.1|localhost|\[::1\]|::1|0\.0\.0\.0)(:\d+)?$/i);
  if (loopback) return loopback[1] || h;
  return h;
}

/**
 * Parse method / host / path / operation from an endpoint key or slim endpoint.
 * @param {object | string | null | undefined} endpointOrKey
 */
export function parseEndpointRef(endpointOrKey) {
  if (endpointOrKey && typeof endpointOrKey === 'object') {
    const method = String(endpointOrKey.method || 'GET').toUpperCase();
    const host = String(endpointOrKey.host || '');
    const path = String(endpointOrKey.path || '/');
    const operationName = endpointOrKey.operationName || null;
    const key =
      endpointOrKey.key ||
      `${method} ${host}${path}${operationName ? `#${operationName}` : ''}`;
    return { key, method, host, path, operationName };
  }
  const key = String(endpointOrKey || '');
  const hashIdx = key.indexOf('#');
  const operationName =
    hashIdx >= 0 && /^[_A-Za-z][_0-9A-Za-z]*$/.test(key.slice(hashIdx + 1))
      ? key.slice(hashIdx + 1)
      : null;
  const withoutOp = operationName ? key.slice(0, hashIdx) : key;
  const m = withoutOp.match(/^([A-Z]+)\s+([^/\s]+)(\/.*)?$/);
  if (!m) {
    return { key, method: 'GET', host: '', path: withoutOp || '/', operationName };
  }
  return {
    key,
    method: m[1],
    host: m[2],
    path: m[3] || '/',
    operationName,
  };
}

/**
 * Compact endpoint title bits for a card header.
 * @param {object | string | null | undefined} endpointOrKey
 */
export function formatEndpointTitle(endpointOrKey) {
  const ref = parseEndpointRef(endpointOrKey);
  const hostShort = shortenHost(ref.host);
  return {
    method: ref.method,
    host: ref.host,
    hostShort,
    path: ref.path,
    operationName: ref.operationName,
    endpointLabel: `${hostShort}${ref.path}`,
    key: ref.key,
  };
}

/**
 * Rough string similarity for rename heuristics (0–1).
 * Tuned for API field renames like startDate → startsAt.
 * @param {string} a
 * @param {string} b
 */
export function leafNameSimilarity(a, b) {
  const left = String(a || '').toLowerCase();
  const right = String(b || '').toLowerCase();
  if (!left || !right) return 0;
  if (left === right) return 1;
  const longer = left.length >= right.length ? left : right;
  const shorter = left.length >= right.length ? right : left;
  if (longer.includes(shorter) && shorter.length >= 3) {
    return Math.max(0.5, shorter.length / longer.length);
  }
  let prefix = 0;
  const min = Math.min(left.length, right.length);
  for (let i = 0; i < min; i += 1) {
    if (left[i] === right[i]) prefix += 1;
    else break;
  }
  let suffix = 0;
  for (let i = 1; i <= min - prefix; i += 1) {
    if (left[left.length - i] === right[right.length - i]) suffix += 1;
    else break;
  }
  // Shared stem of 4+ chars (startDate/startsAt) is enough for a likely rename.
  if (prefix >= 4 || suffix >= 4) {
    return Math.max(0.55, (prefix + suffix) / Math.max(longer.length, 1));
  }
  return (prefix + suffix) / (left.length + right.length);
}

/**
 * Detect likely renames: same parent path, one removed + one added, similar leaf.
 * @param {string[]} removed
 * @param {string[]} added
 * @returns {{ renames: { from: string, to: string, fromLeaf: string, toLeaf: string }[], remainingRemoved: string[], remainingAdded: string[] }}
 */
export function detectLikelyRenames(removed, added) {
  const rem = [...(removed || [])].sort();
  const add = [...(added || [])].sort();
  /** @type {{ from: string, to: string, fromLeaf: string, toLeaf: string }[]} */
  const renames = [];
  const usedAdd = new Set();

  for (const from of rem) {
    const fromParts = splitFieldPath(from);
    if (!fromParts.length) continue;
    const fromLeaf = fromParts[fromParts.length - 1];
    const fromParent = fromParts.slice(0, -1).join('.');
    let best = null;
    for (const to of add) {
      if (usedAdd.has(to)) continue;
      const toParts = splitFieldPath(to);
      if (!toParts.length) continue;
      const toLeaf = toParts[toParts.length - 1];
      const toParent = toParts.slice(0, -1).join('.');
      if (fromParent !== toParent) continue;
      const score = leafNameSimilarity(
        fromLeaf.replace(/\[\]$/, ''),
        toLeaf.replace(/\[\]$/, '')
      );
      if (score < 0.45) continue;
      if (!best || score > best.score) best = { to, toLeaf, score };
    }
    if (best) {
      usedAdd.add(best.to);
      renames.push({
        from,
        to: best.to,
        fromLeaf: fromLeaf.replace(/\[\]$/, ''),
        toLeaf: best.toLeaf.replace(/\[\]$/, ''),
      });
    }
  }

  const renamedFrom = new Set(renames.map((r) => r.from));
  const renamedTo = new Set(renames.map((r) => r.to));
  return {
    renames,
    remainingRemoved: rem.filter((p) => !renamedFrom.has(p)),
    remainingAdded: add.filter((p) => !renamedTo.has(p)),
  };
}

/**
 * Merge RESPONSE + GRAPHQL field lists when they describe the same change.
 * Only keep a separate GraphQL note when selection differs after normalization.
 *
 * @param {object | null | undefined} fieldDiff
 */
export function mergeResponseAndGraphqlDiff(fieldDiff) {
  if (!fieldDiff) {
    return {
      fields: { added: [], removed: [], typeChanged: [] },
      graphqlOnly: { added: [], removed: [] },
      graphqlDiffers: false,
      request: { added: [], removed: [], typeChanged: [] },
    };
  }

  const response = fieldDiff.response || { added: [], removed: [], typeChanged: [] };
  const graphql = fieldDiff.graphql || { added: [], removed: [] };
  const request = fieldDiff.request || { added: [], removed: [], typeChanged: [] };

  const normSet = (list) => new Set((list || []).map(normalizeFieldPathForCompare));
  const responseAdded = normSet(response.added);
  const responseRemoved = normSet(response.removed);
  const gqlAdded = [...(graphql.added || [])];
  const gqlRemoved = [...(graphql.removed || [])];

  const graphqlOnlyAdded = gqlAdded.filter(
    (p) => !responseAdded.has(normalizeFieldPathForCompare(p))
  );
  const graphqlOnlyRemoved = gqlRemoved.filter(
    (p) => !responseRemoved.has(normalizeFieldPathForCompare(p))
  );

  // Prefer response paths when both sides list the same logical fields.
  const fields = {
    added: [...(response.added || [])],
    removed: [...(response.removed || [])],
    typeChanged: [...(response.typeChanged || [])],
  };

  // If response is empty but graphql changed, surface graphql as the field list.
  if (
    !fields.added.length &&
    !fields.removed.length &&
    !fields.typeChanged.length &&
    (gqlAdded.length || gqlRemoved.length)
  ) {
    fields.added = [...gqlAdded];
    fields.removed = [...gqlRemoved];
    return {
      fields,
      graphqlOnly: { added: [], removed: [] },
      graphqlDiffers: false,
      request,
    };
  }

  const graphqlDiffers = graphqlOnlyAdded.length > 0 || graphqlOnlyRemoved.length > 0;
  return {
    fields,
    graphqlOnly: { added: graphqlOnlyAdded, removed: graphqlOnlyRemoved },
    graphqlDiffers,
    request,
  };
}

/**
 * Stable signature of an API field change (host-independent) for cross-host collapse.
 * @param {object} apiChange - sections.apiChanges item
 */
export function apiChangeSignature(apiChange) {
  const ref = parseEndpointRef(apiChange?.after || apiChange?.before || apiChange?.key);
  const merged = mergeResponseAndGraphqlDiff(apiChange?.fieldDiff);
  const payload = {
    method: ref.method,
    path: ref.path,
    operationName: ref.operationName,
    changes: [...(apiChange?.changes || [])].sort(),
    added: merged.fields.added.map(normalizeFieldPathForCompare).sort(),
    removed: merged.fields.removed.map(normalizeFieldPathForCompare).sort(),
    typeChanged: (merged.fields.typeChanged || [])
      .map((t) => `${normalizeFieldPathForCompare(t.path)}:${t.before}->${t.after}`)
      .sort(),
    requestAdded: (merged.request.added || []).map(normalizeFieldPathForCompare).sort(),
    requestRemoved: (merged.request.removed || []).map(normalizeFieldPathForCompare).sort(),
    graphqlOnlyAdded: merged.graphqlOnly.added.map(normalizeFieldPathForCompare).sort(),
    graphqlOnlyRemoved: merged.graphqlOnly.removed.map(normalizeFieldPathForCompare).sort(),
  };
  return JSON.stringify(payload);
}

/**
 * Collapse identical API changes across hosts into one view item.
 * @param {object[]} apiChanges
 */
export function mergeApiChangesAcrossHosts(apiChanges) {
  /** @type {Map<string, object>} */
  const groups = new Map();
  for (const change of apiChanges || []) {
    const sig = apiChangeSignature(change);
    const ref = parseEndpointRef(change.after || change.before || change.key);
    const existing = groups.get(sig);
    if (!existing) {
      groups.set(sig, {
        ...change,
        hosts: ref.host ? [ref.host] : [],
        keys: [change.key],
        title: formatEndpointTitle(change.after || change.before || change.key),
      });
      continue;
    }
    if (ref.host && !existing.hosts.includes(ref.host)) existing.hosts.push(ref.host);
    if (!existing.keys.includes(change.key)) existing.keys.push(change.key);
  }
  return [...groups.values()].map((g) => {
    g.hosts.sort((a, b) => shortenHost(a).localeCompare(shortenHost(b)));
    return g;
  });
}

/**
 * Parent key for a short (prefix-stripped) path: everything except the leaf.
 * @param {string} shortPath
 */
export function localParentKey(shortPath) {
  const parts = splitFieldPath(shortPath);
  if (parts.length <= 1) return '';
  return parts.slice(0, -1).join('.');
}

/**
 * Leaf segment of a short path.
 * @param {string} shortPath
 */
export function localLeaf(shortPath) {
  const parts = splitFieldPath(shortPath);
  return (parts[parts.length - 1] || shortPath).replace(/\[\]$/, '') || shortPath;
}

/**
 * Summarize one parent group's renames / adds / removes / type changes.
 * @param {{ renames: object[], remainingAdded: string[], remainingRemoved: string[], typeChanged: object[] }} group
 */
function summarizeParentGroupBits(group) {
  const bits = [];
  for (const r of group.renames) {
    bits.push(`${r.fromLeaf} → ${r.toLeaf} (likely)`);
  }
  for (const path of group.remainingRemoved) {
    bits.push(`−${localLeaf(path)}`);
  }
  for (const path of group.remainingAdded) {
    bits.push(`+${localLeaf(path)}`);
  }
  for (const t of group.typeChanged) {
    bits.push(`${localLeaf(t.shortPath)}: ${t.before}→${t.after}`);
  }
  return bits;
}

/**
 * Build a plain-language summary for an API field change card.
 * When added/removed fields span several parents after the common prefix,
 * group by parent so nothing (e.g. nextTrip.weatherHint) is dropped or
 * collapsed into another group's leaf name.
 *
 * @param {object} fields - { added, removed, typeChanged }
 * @param {{ graphqlDiffers?: boolean, graphqlOnly?: { added: string[], removed: string[] }, request?: object }} [extras]
 */
export function summarizeFieldChanges(fields, extras = {}) {
  const allPaths = [
    ...(fields?.added || []),
    ...(fields?.removed || []),
    ...((fields?.typeChanged || []).map((t) => t.path) || []),
  ];
  const prefix = longestCommonFieldPrefix(allPaths);
  const shortAdded = (fields?.added || []).map((p) => stripFieldPrefix(p, prefix));
  const shortRemoved = (fields?.removed || []).map((p) => stripFieldPrefix(p, prefix));
  const shortTypes = (fields?.typeChanged || []).map((t) => ({
    ...t,
    shortPath: stripFieldPrefix(t.path, prefix),
  }));

  /** @type {Map<string, { parent: string, added: string[], removed: string[], typeChanged: object[] }>} */
  const byParent = new Map();
  const ensure = (parent) => {
    if (!byParent.has(parent)) {
      byParent.set(parent, { parent, added: [], removed: [], typeChanged: [] });
    }
    return byParent.get(parent);
  };
  for (const path of shortAdded) ensure(localParentKey(path)).added.push(path);
  for (const path of shortRemoved) ensure(localParentKey(path)).removed.push(path);
  for (const t of shortTypes) ensure(localParentKey(t.shortPath)).typeChanged.push(t);

  const parentKeys = [...byParent.keys()].sort((a, b) => a.localeCompare(b));
  const multiParent = parentKeys.filter((k) => k !== '').length > 1 || parentKeys.length > 1;

  /** @type {{ parent: string, renames: object[], remainingAdded: string[], remainingRemoved: string[], typeChanged: object[], bits: string[] }[]} */
  const groups = [];
  /** @type {object[]} */
  const allRenames = [];
  /** @type {string[]} */
  const allRemainingAdded = [];
  /** @type {string[]} */
  const allRemainingRemoved = [];

  for (const parent of parentKeys) {
    const bucket = byParent.get(parent);
    const { renames, remainingRemoved, remainingAdded } = detectLikelyRenames(
      bucket.removed,
      bucket.added
    );
    allRenames.push(...renames);
    allRemainingAdded.push(...remainingAdded);
    allRemainingRemoved.push(...remainingRemoved);
    const group = {
      parent,
      renames,
      remainingAdded,
      remainingRemoved,
      typeChanged: bucket.typeChanged,
      bits: [],
    };
    group.bits = summarizeParentGroupBits(group);
    groups.push(group);
  }

  const parts = [];
  if (multiParent) {
    for (const g of groups) {
      if (!g.bits.length) continue;
      const label = g.parent || '(root)';
      parts.push(`${label}: ${g.bits.join(', ')}`);
    }
  } else {
    for (const r of allRenames) {
      parts.push(`renamed ${r.fromLeaf} → ${r.toLeaf} (likely)`);
    }
    if (allRemainingRemoved.length) {
      parts.push(`removed ${allRemainingRemoved.map(localLeaf).join(', ')}`);
    }
    if (allRemainingAdded.length) {
      parts.push(`added ${allRemainingAdded.map(localLeaf).join(', ')}`);
    }
    for (const t of shortTypes) {
      parts.push(`${localLeaf(t.shortPath)}: ${t.before}→${t.after}`);
    }
  }

  const req = extras.request || {};
  if ((req.added || []).length || (req.removed || []).length || (req.typeChanged || []).length) {
    const reqBits = [];
    if (req.removed?.length) reqBits.push(`−${req.removed.length} request`);
    if (req.added?.length) reqBits.push(`+${req.added.length} request`);
    if (req.typeChanged?.length) reqBits.push(`${req.typeChanged.length} request type`);
    parts.push(`request fields (${reqBits.join(', ')})`);
  }

  if (extras.graphqlDiffers) {
    parts.push('query selection differs');
  }

  return {
    prefix,
    multiParent,
    groups,
    summary: parts.join(multiParent ? ' · ' : ', ') || 'fields changed',
    renames: allRenames,
    remainingAdded: allRemainingAdded,
    remainingRemoved: allRemainingRemoved,
    shortAdded,
    shortRemoved,
  };
}

/**
 * Whether a topology count delta is minor noise for the default view.
 * @param {string} key
 * @param {{ before: number, after: number, delta: number }} delta
 */
export function isMinorCountDelta(key, delta) {
  if (!delta || typeof delta.before !== 'number' || typeof delta.after !== 'number') {
    return true;
  }
  const abs = Math.abs(delta.delta ?? delta.after - delta.before);
  if (abs === 0) return true;
  const base = Math.max(Math.abs(delta.before), 1);

  if (key === 'avgResponseTime' || /(?:time|latency|duration)/i.test(key)) {
    return abs < MINOR_AVG_RT_ABS_MS || abs / base < MINOR_AVG_RT_REL;
  }
  if (key === 'errorRate') {
    return abs < 0.01;
  }
  // Small absolute + relative jitter on integer counters.
  return abs < 10 && abs / base < 0.05;
}

/**
 * Split count deltas into notable vs minor.
 * @param {Record<string, { before: number, after: number, delta: number }>} countDeltas
 */
export function classifyCountDeltas(countDeltas) {
  /** @type {[string, object][]} */
  const notable = [];
  /** @type {[string, object][]} */
  const minor = [];
  for (const [key, value] of Object.entries(countDeltas || {})) {
    if (isMinorCountDelta(key, value)) minor.push([key, value]);
    else notable.push([key, value]);
  }
  return { notable, minor };
}

/**
 * Headline + status tone for the panel.
 * When host-identical API changes collapse into fewer cards, keep the raw
 * endpoint count visible: "2 API changes (3 endpoints)".
 * @param {object | null | undefined} diff
 * @param {{ apiCardCount?: number, apiEndpointCount?: number }} [view]
 */
export function buildDiffHeadline(diff, view = {}) {
  if (!diff || diff.kind === 'no_previous') {
    return {
      tone: 'neutral',
      text: 'no previous run to compare',
      parts: ['no previous run to compare'],
    };
  }
  if (!diff.hasChanges) {
    return {
      tone: 'ok',
      text: 'No API changes · no upstream issues · no latency changes',
      parts: ['No API changes', 'no upstream issues', 'no latency changes'],
    };
  }

  const sec = diff.sections || {};
  const endpointCount =
    typeof view.apiEndpointCount === 'number'
      ? view.apiEndpointCount
      : sec.apiChanges?.length || 0;
  const apiCount =
    typeof view.apiCardCount === 'number' ? view.apiCardCount : endpointCount;
  const upstreamCount = sec.upstreamHealth?.length || 0;
  const perfCount = sec.performance?.length || 0;

  let apiPart;
  if (apiCount === 0) {
    apiPart = 'No API changes';
  } else if (endpointCount > apiCount) {
    apiPart = `${apiCount} API change${apiCount === 1 ? '' : 's'} (${endpointCount} endpoints)`;
  } else {
    apiPart = `${apiCount} API change${apiCount === 1 ? '' : 's'}`;
  }
  const upstreamPart =
    upstreamCount === 0
      ? 'no upstream issues'
      : `${upstreamCount} upstream issue${upstreamCount === 1 ? '' : 's'}`;
  const perfPart =
    perfCount === 0
      ? 'no latency changes'
      : `${perfCount} latency change${perfCount === 1 ? '' : 's'}`;

  // Green = clean; amber = latency/minor only; red = API changes or upstream issues.
  let tone = 'ok';
  if (apiCount > 0 || upstreamCount > 0) tone = 'issue';
  else if (perfCount > 0) tone = 'warn';

  return {
    tone,
    text: `${apiPart} · ${upstreamPart} · ${perfPart}`,
    parts: [apiPart, upstreamPart, perfPart],
    apiCount,
    apiEndpointCount: endpointCount,
    upstreamCount,
    perfCount,
  };
}

/**
 * Short month + day for compact chips (e.g. "Dec 10"). UTC to match ISO run dates.
 * @param {string | null | undefined} iso
 */
export function formatShortMonthDay(iso) {
  if (!iso || typeof iso !== 'string') return 'previous';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    const day = iso.slice(0, 10);
    return day || 'previous';
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/**
 * Compact one-line status for the provenance row (e.g. "vs Dec 10: no API changes · 2 latency changes").
 * Omits quiet "no upstream / no latency" clauses unless they are the only signal.
 * @param {object | null | undefined} diff
 * @param {{ text?: string, parts?: string[], apiCount?: number, upstreamCount?: number, perfCount?: number, tone?: string }} [headline]
 */
export function buildCompactStatusText(diff, headline) {
  const h = headline || buildDiffHeadline(diff);
  if (!diff || diff.kind === 'no_previous') {
    return h.text || 'no previous run to compare';
  }
  const vs = `vs ${formatShortMonthDay(diff.from?.generatedAt)}`;
  const apiCount = h.apiCount ?? 0;
  const upstreamCount = h.upstreamCount ?? 0;
  const perfCount = h.perfCount ?? 0;

  if (!diff.hasChanges) {
    return `${vs}: no API changes`;
  }

  const parts = [];
  if (apiCount > 0) {
    parts.push(h.parts?.[0] || `${apiCount} API change${apiCount === 1 ? '' : 's'}`);
  } else {
    parts.push('no API changes');
  }
  if (upstreamCount > 0) {
    parts.push(h.parts?.[1] || `${upstreamCount} upstream issue${upstreamCount === 1 ? '' : 's'}`);
  }
  if (perfCount > 0) {
    parts.push(h.parts?.[2] || `${perfCount} latency change${perfCount === 1 ? '' : 's'}`);
  }
  return `${vs}: ${parts.join(' · ')}`;
}

/**
 * Whether the details panel should open by default (API changes or upstream issues).
 * @param {object | null | undefined} diff
 * @param {{ apiCount?: number, upstreamCount?: number } | null} [headline]
 */
export function diffNeedsAttention(diff, headline = null) {
  if (!diff || diff.kind === 'no_previous') return false;
  if (diff.hasApiChanges) return true;
  const apiCount =
    typeof headline?.apiCount === 'number'
      ? headline.apiCount
      : diff.sections?.apiChanges?.length || 0;
  const upstreamCount =
    typeof headline?.upstreamCount === 'number'
      ? headline.upstreamCount
      : diff.sections?.upstreamHealth?.length || 0;
  return apiCount > 0 || upstreamCount > 0;
}

/**
 * Build the view-model used by the HTML renderer.
 * @param {object | null | undefined} diff
 */
export function buildAtlasDiffPanelView(diff) {
  if (!diff || diff.kind === 'no_previous') {
    return {
      kind: 'no_previous',
      headline: buildDiffHeadline(diff),
      apiCards: [],
      upstream: [],
      performance: [],
      topology: null,
      fieldNote: null,
    };
  }

  const sec = diff.sections || {};
  const apiCards = mergeApiChangesAcrossHosts(sec.apiChanges || []).map((change) => {
    const merged = mergeResponseAndGraphqlDiff(change.fieldDiff);
    const summary = summarizeFieldChanges(merged.fields, {
      graphqlDiffers: merged.graphqlDiffers,
      graphqlOnly: merged.graphqlOnly,
      request: merged.request,
    });
    return {
      ...change,
      merged,
      summary,
      hostCount: change.hosts?.length || 1,
      hostsLabel:
        (change.hosts?.length || 0) > 1
          ? `on ${change.hosts.length} hosts (${change.hosts.map(shortenHost).join(', ')})`
          : change.hosts?.[0]
            ? `on ${shortenHost(change.hosts[0])}`
            : '',
    };
  });

  const countSplit = classifyCountDeltas(sec.topology?.countDeltas || diff.countDeltas || {});
  const topology = {
    addedEndpoints: sec.topology?.addedEndpoints || diff.addedEndpoints || [],
    removedEndpoints: sec.topology?.removedEndpoints || diff.removedEndpoints || [],
    addedHosts: sec.topology?.addedHosts || diff.addedHosts || [],
    removedHosts: sec.topology?.removedHosts || diff.removedHosts || [],
    addedEdges: sec.topology?.addedEdges || diff.addedEdges || [],
    removedEdges: sec.topology?.removedEdges || diff.removedEdges || [],
    notableCounts: countSplit.notable,
    minorCounts: countSplit.minor,
  };
  const hasTopology =
    topology.addedEndpoints.length ||
    topology.removedEndpoints.length ||
    topology.addedHosts.length ||
    topology.removedHosts.length ||
    topology.addedEdges.length ||
    topology.removedEdges.length ||
    topology.notableCounts.length ||
    topology.minorCounts.length;

  const apiEndpointCount = (sec.apiChanges || []).length;
  return {
    kind: diff.hasChanges ? 'changed' : 'unchanged',
    headline: buildDiffHeadline(diff, {
      apiCardCount: apiCards.length,
      apiEndpointCount,
    }),
    apiCards,
    apiEndpointCount,
    upstream: sec.upstreamHealth || [],
    performance: sec.performance || [],
    topology: hasTopology ? topology : null,
    fieldNote:
      diff.fieldCompare?.note && !diff.fieldCompare?.available ? diff.fieldCompare.note : null,
  };
}
