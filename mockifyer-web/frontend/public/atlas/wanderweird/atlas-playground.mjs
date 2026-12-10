/**
 * Atlas request playground — copy (curl / fetch / HTTPie), offline replay, and
 * browser-direct live mode. Converts scrubbed `<redacted>` secrets into named
 * placeholders such as `{{OPENMETEO_API_KEY}}`. Never embeds real key values in
 * copy output or share URLs.
 *
 * Reuses the #621 exchange snapshot shape (`endpoints` / optional `calls`).
 * Does not change the published Atlas scrub pipeline.
 *
 * Dependency-free so the same module can load in Node tests and as a browser
 * ES module from /atlas/.../atlas-playground.mjs.
 */

/** Sentinel aligned with atlas-exchange BODY_NOT_CAPTURED. */
export const BODY_NOT_CAPTURED = 'body not captured';

const SECRET_PARAM_EXACT = new Set([
  'key',
  'auth',
  'authorization',
  'signature',
  'sig',
  'marker',
  'access_key',
]);

/** Extra query names treated as secrets in the playground (beyond publish scrub). */
export const PLAYGROUND_SECRET_QUERY_EXACT = new Set([
  'appid',
  'api_key',
  'apikey',
  'access_key',
  'marker',
  'key',
  'token',
  'auth',
  'authorization',
  'password',
  'secret',
  'client_secret',
]);

/**
 * Same credential-name rules as the publish scrub, plus playground extras.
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
 * @param {string} text
 */
function scrubUrlSecrets(text) {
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
      if (!isSecretParamName(decoded) && !PLAYGROUND_SECRET_QUERY_EXACT.has(decoded.toLowerCase().replace(/-/g, '_'))) {
        return full;
      }
      return `${separator}${name}=<redacted>`;
    }
  );
  return scrubbed;
}

export const PLAYGROUND_SECRET_HEADER_EXACT = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'x-api-key',
  'api-key',
  'x-auth-token',
]);

const PLACEHOLDER_RE = /^\{\{[A-Z0-9_]+\}\}$/;
const REDACTED_RE = /^<?redacted>?$/i;

/**
 * @param {string} name
 */
export function isPlaygroundSecretParamName(name) {
  const normalized = String(name).toLowerCase().replace(/-/g, '_');
  if (PLAYGROUND_SECRET_QUERY_EXACT.has(normalized)) return true;
  return isSecretParamName(name);
}

/**
 * @param {string} name
 */
export function isPlaygroundSecretHeaderName(name) {
  const lower = String(name).toLowerCase();
  if (PLAYGROUND_SECRET_HEADER_EXACT.has(lower)) return true;
  return isPlaygroundSecretParamName(lower);
}

/**
 * Derive a stable env-style name from a host (api.open-meteo.com → OPENMETEO).
 * @param {string} host
 */
export function hostPlaceholderPrefix(host) {
  const raw = String(host || 'API')
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/:\d+$/, '')
    .split('.')
    .filter(Boolean);
  // Prefer second-level label for common TLDs: open-meteo.com → open-meteo
  let label = raw[0] || 'api';
  if (raw.length >= 2) {
    const tld = raw[raw.length - 1];
    const sld = raw[raw.length - 2];
    if (tld.length <= 3 || ['com', 'net', 'org', 'io', 'dev', 'app'].includes(tld)) {
      label = sld;
    }
  }
  if (label === '127' || label === 'localhost' || /^\d+$/.test(label)) {
    return 'LOCAL';
  }
  // Collapse hyphens/underscores so open-meteo → OPENMETEO (matches {{OPENMETEO_API_KEY}}).
  return label.replace(/[^a-z0-9]+/gi, '').toUpperCase() || 'API';
}

/**
 * @param {string} paramOrHeader
 */
export function secretFieldSuffix(paramOrHeader) {
  const n = String(paramOrHeader || 'SECRET')
    .toLowerCase()
    .replace(/-/g, '_')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  if (n === 'AUTHORIZATION' || n === 'PROXY_AUTHORIZATION') return 'API_KEY';
  if (n === 'APPID') return 'APPID';
  if (n === 'APIKEY') return 'API_KEY';
  return n || 'SECRET';
}

/**
 * Named placeholder for a secret on a host, e.g. OPENMETEO_API_KEY.
 * @param {{ host?: string, name: string }} opts
 */
export function namedSecretPlaceholder(opts) {
  const prefix = hostPlaceholderPrefix(opts.host || '');
  const suffix = secretFieldSuffix(opts.name);
  const combined = suffix.startsWith(prefix + '_') ? suffix : `${prefix}_${suffix}`;
  return combined.replace(/_+/g, '_');
}

/**
 * @param {string} name
 */
export function wrapPlaceholder(name) {
  return `{{${name}}}`;
}

/**
 * @param {string} value
 */
export function isPlaceholderOrRedacted(value) {
  if (value == null) return false;
  const s = String(value).trim();
  if (PLACEHOLDER_RE.test(s) || REDACTED_RE.test(s)) return true;
  if (/^Bearer\s+<?redacted>?$/i.test(s)) return true;
  if (/^Basic\s+<?redacted>?$/i.test(s)) return true;
  return false;
}

/**
 * Replace scrubbed secrets in a call with named {{PLACEHOLDER}} tokens.
 * @param {object} call
 */
export function applyNamedPlaceholders(call) {
  const host = call.host || hostFromUrl(call.url) || 'api';
  const query = { ...(call.request?.query || {}) };
  for (const [k, v] of Object.entries(query)) {
    const text = String(v ?? '');
    if (PLACEHOLDER_RE.test(text)) continue; // keep chain / user placeholders
    if (isPlaygroundSecretParamName(k) || REDACTED_RE.test(text)) {
      query[k] = wrapPlaceholder(namedSecretPlaceholder({ host, name: k }));
    }
  }

  const headers = { ...(call.request?.headers || {}) };
  for (const [k, v] of Object.entries(headers)) {
    const text = String(v ?? '');
    const bearerPh = text.match(/^(Bearer|Basic)\s+(\{\{[A-Z0-9_]+\}\})$/i);
    if (bearerPh) continue;
    if (PLACEHOLDER_RE.test(text)) continue;
    if (!isPlaygroundSecretHeaderName(k) && !REDACTED_RE.test(text) && !/^Bearer\s+<?redacted>?$/i.test(text)) {
      continue;
    }
    const ph = wrapPlaceholder(namedSecretPlaceholder({ host, name: k }));
    if (/^Bearer\s+/i.test(text)) headers[k] = `Bearer ${ph}`;
    else if (/^Basic\s+/i.test(text)) headers[k] = `Basic ${ph}`;
    else headers[k] = ph;
  }

  let body = call.request?.body;
  body = rewriteSecretsInValue(body, host);

  const url = buildUrlWithQuery(
    call.url || `https://${host}${call.path || '/'}`,
    query,
    { keepPlaceholders: true }
  );

  return {
    ...call,
    url,
    request: {
      ...(call.request || {}),
      query,
      headers,
      body,
    },
    response: call.response
      ? {
          ...call.response,
          body: rewriteSecretsInValue(call.response.body, host),
        }
      : call.response,
  };
}

/**
 * @param {unknown} value
 * @param {string} host
 */
function rewriteSecretsInValue(value, host) {
  if (value == null || value === BODY_NOT_CAPTURED) return value;
  if (typeof value === 'string') {
    if (PLACEHOLDER_RE.test(value.trim())) return value;
    if (REDACTED_RE.test(value.trim())) {
      return wrapPlaceholder(namedSecretPlaceholder({ host, name: 'SECRET' }));
    }
    return scrubUrlSecrets(value).replace(
      /([?&#])([^=&#\s]+)=(?:<redacted>|%3Credacted%3E)/gi,
      (full, sep, name) => {
        const ph = wrapPlaceholder(namedSecretPlaceholder({ host, name }));
        return `${sep}${name}=${ph}`;
      }
    );
  }
  if (Array.isArray(value)) return value.map((item) => rewriteSecretsInValue(item, host));
  if (typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === 'string' && PLACEHOLDER_RE.test(v.trim())) {
        out[k] = v;
      } else if (isPlaygroundSecretParamName(k) || (typeof v === 'string' && REDACTED_RE.test(v.trim()))) {
        out[k] = wrapPlaceholder(namedSecretPlaceholder({ host, name: k }));
      } else {
        out[k] = rewriteSecretsInValue(v, host);
      }
    }
    return out;
  }
  return value;
}

/**
 * @param {string | undefined} url
 */
export function hostFromUrl(url) {
  try {
    return new URL(String(url || '')).host;
  } catch {
    return '';
  }
}

/**
 * @param {string} baseUrl
 * @param {Record<string, string>} query
 * @param {{ keepPlaceholders?: boolean }} [opts]
 */
export function buildUrlWithQuery(baseUrl, query, opts = {}) {
  let u;
  try {
    u = new URL(baseUrl);
  } catch {
    u = new URL(baseUrl, 'https://example.invalid');
  }
  u.search = '';
  for (const [k, v] of Object.entries(query || {})) {
    u.searchParams.append(k, String(v ?? ''));
  }
  // URLSearchParams encodes {{ }} — restore placeholders for copy readability
  let out = u.toString();
  if (opts.keepPlaceholders !== false) {
    out = out.replace(/%7B%7B([A-Z0-9_]+)%7D%7D/g, '{{$1}}');
  }
  return out;
}

/**
 * Collect unique placeholder names referenced by a call (or chain).
 * @param {object | object[]} input
 * @returns {string[]}
 */
export function collectPlaceholders(input) {
  const text = JSON.stringify(input);
  const found = new Set();
  for (const m of text.matchAll(/\{\{([A-Z0-9_]+)\}\}/g)) {
    found.add(m[1]);
  }
  return [...found].sort();
}

/**
 * Env-var form for shell snippets ($NAME) or Node (process.env.NAME).
 * @param {'shell' | 'node'} style
 * @param {string} name
 */
export function envRef(style, name) {
  return style === 'node' ? `process.env.${name}` : `$${name}`;
}

/**
 * Substitute {{NAME}} with provided values. Missing keys stay as placeholders
 * unless `requireAll` is true.
 * @param {string} text
 * @param {Record<string, string>} values
 * @param {{ requireAll?: boolean }} [opts]
 */
export function substitutePlaceholders(text, values, opts = {}) {
  return String(text).replace(/\{\{([A-Z0-9_]+)\}\}/g, (full, name) => {
    if (Object.prototype.hasOwnProperty.call(values, name) && values[name] != null && values[name] !== '') {
      return String(values[name]);
    }
    if (opts.requireAll) {
      throw new Error(`Missing key for placeholder {{${name}}}`);
    }
    return full;
  });
}

/**
 * Deep-substitute placeholders in JSON-like values.
 * @param {unknown} value
 * @param {Record<string, string>} values
 */
export function substitutePlaceholdersDeep(value, values) {
  if (typeof value === 'string') return substitutePlaceholders(value, values);
  if (Array.isArray(value)) return value.map((item) => substitutePlaceholdersDeep(item, values));
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = substitutePlaceholdersDeep(v, values);
    }
    return out;
  }
  return value;
}

/**
 * Shell-escape a single argument for POSIX sh.
 * @param {string} value
 */
export function shQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/**
 * Format one call as curl. Placeholders become $ENV (never concrete secrets).
 * @param {object} call
 * @param {{ fillKeys?: Record<string, string> }} [opts]
 *   fillKeys is ignored for copy output — keys must never appear in snippets.
 */
export function formatCurl(call, opts = {}) {
  void opts.fillKeys;
  const prepared = applyNamedPlaceholders(call);
  const placeholders = collectPlaceholders(prepared);
  const method = String(prepared.method || 'GET').toUpperCase();
  const url = prepared.url;
  // Replace {{NAME}} with $NAME for shell
  const shellUrl = url.replace(/\{\{([A-Z0-9_]+)\}\}/g, '$$$1');
  const lines = [];
  if (placeholders.length) {
    lines.push(`# Requires env: ${placeholders.map((p) => `$${p}`).join(' ')}`);
  }
  let cmd = `curl -sS -X ${method} "${shellUrl.replace(/"/g, '\\"')}"`;
  for (const [name, value] of Object.entries(prepared.request?.headers || {})) {
    const hv = String(value).replace(/\{\{([A-Z0-9_]+)\}\}/g, '$$$1');
    cmd += ` \\\n  -H "${name}: ${hv.replace(/"/g, '\\"')}"`;
  }
  const body = prepared.request?.body;
  if (body != null && body !== BODY_NOT_CAPTURED && method !== 'GET' && method !== 'HEAD') {
    const raw = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
    const withEnv = raw.replace(/\{\{([A-Z0-9_]+)\}\}/g, '$$$1');
    cmd += ` \\\n  --data-raw ${shQuote(withEnv)}`;
  }
  lines.push(cmd);
  return lines.join('\n');
}

/**
 * @param {object} call
 */
export function formatHttpie(call) {
  const prepared = applyNamedPlaceholders(call);
  const placeholders = collectPlaceholders(prepared);
  const method = String(prepared.method || 'GET').toUpperCase();
  const url = prepared.url.replace(/\{\{([A-Z0-9_]+)\}\}/g, '$$$1');
  const lines = [];
  if (placeholders.length) {
    lines.push(`# Requires env: ${placeholders.map((p) => `$${p}`).join(' ')}`);
  }
  let cmd = `http ${method} "${url.replace(/"/g, '\\"')}"`;
  for (const [name, value] of Object.entries(prepared.request?.headers || {})) {
    const hv = String(value).replace(/\{\{([A-Z0-9_]+)\}\}/g, '$$$1');
    cmd += ` \\\n  ${name}:"${hv.replace(/"/g, '\\"')}"`;
  }
  const body = prepared.request?.body;
  if (body != null && body !== BODY_NOT_CAPTURED && typeof body === 'object' && !Array.isArray(body)) {
    for (const [k, v] of Object.entries(body)) {
      const rendered =
        typeof v === 'string'
          ? String(v).replace(/\{\{([A-Z0-9_]+)\}\}/g, '$$$1')
          : JSON.stringify(v);
      cmd += ` \\\n  ${k}=${shQuote(rendered)}`;
    }
  } else if (body != null && body !== BODY_NOT_CAPTURED && method !== 'GET' && method !== 'HEAD') {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    cmd += ` \\\n  <<< ${shQuote(raw.replace(/\{\{([A-Z0-9_]+)\}\}/g, '$$$1'))}`;
  }
  lines.push(cmd);
  return lines.join('\n');
}

/**
 * @param {object} call
 */
export function formatFetch(call) {
  const prepared = applyNamedPlaceholders(call);
  const placeholders = collectPlaceholders(prepared);
  const method = String(prepared.method || 'GET').toUpperCase();
  const lines = [];
  if (placeholders.length) {
    lines.push(`// Requires: ${placeholders.map((p) => `process.env.${p}`).join(', ')}`);
  }
  const urlExpr = jsonWithEnv(prepared.url, 'node');
  const headers = prepared.request?.headers || {};
  const headerLines = Object.entries(headers)
    .map(([k, v]) => `    ${JSON.stringify(k)}: ${jsonWithEnv(String(v), 'node')}`)
    .join(',\n');
  let bodyBlock = '';
  const body = prepared.request?.body;
  if (body != null && body !== BODY_NOT_CAPTURED && method !== 'GET' && method !== 'HEAD') {
    if (typeof body === 'string') {
      bodyBlock = `,\n  body: ${jsonWithEnv(body, 'node')}`;
    } else {
      bodyBlock = `,\n  body: JSON.stringify(${jsonWithEnv(body, 'node')})`;
    }
  }
  lines.push(`const response = await fetch(${urlExpr}, {
  method: ${JSON.stringify(method)},
  headers: {
${headerLines || '    // (no headers)'}
  }${bodyBlock}
});
const data = await response.json();`);
  return lines.join('\n');
}

/**
 * JSON.stringify that turns "{{NAME}}" string leaves into process.env.NAME / $NAME expressions.
 * @param {unknown} value
 * @param {'node' | 'shell'} style
 */
function jsonWithEnv(value, style) {
  if (typeof value === 'string') {
    const full = value.match(/^\{\{([A-Z0-9_]+)\}\}$/);
    if (full) return envRef(style, full[1]);
    if (!/\{\{[A-Z0-9_]+\}\}/.test(value)) return JSON.stringify(value);
    // Mixed: build template
    if (style === 'node') {
      const parts = [];
      let last = 0;
      const re = /\{\{([A-Z0-9_]+)\}\}/g;
      let m;
      while ((m = re.exec(value))) {
        if (m.index > last) parts.push(JSON.stringify(value.slice(last, m.index)));
        parts.push(`process.env.${m[1]}`);
        last = m.index + m[0].length;
      }
      if (last < value.length) parts.push(JSON.stringify(value.slice(last)));
      return parts.join(' + ');
    }
    return JSON.stringify(value.replace(/\{\{([A-Z0-9_]+)\}\}/g, '$$$1'));
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => jsonWithEnv(item, style)).join(', ')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).map(
      ([k, v]) => `${JSON.stringify(k)}: ${jsonWithEnv(v, style)}`
    );
    return `{ ${entries.join(', ')} }`;
  }
  return JSON.stringify(value);
}

/**
 * @param {'curl' | 'fetch' | 'httpie'} format
 * @param {object} call
 */
export function formatRequest(format, call) {
  if (format === 'fetch') return formatFetch(call);
  if (format === 'httpie') return formatHttpie(call);
  return formatCurl(call);
}

/**
 * Build a runnable multi-step script for a chain.
 * @param {object[]} chainCalls - root first, then hops
 * @param {'curl' | 'fetch' | 'httpie'} format
 * @param {{ extractions?: { stepIndex: number, path: string, name: string }[] }} [opts]
 */
export function formatChainScript(chainCalls, format, opts = {}) {
  const prepared = chainCalls.map((c) => applyNamedPlaceholders(c));
  const placeholders = collectPlaceholders(prepared);
  const lines = [];
  if (format === 'fetch') {
    lines.push('/* Atlas playground chain — SAMPLE / scrubbed trace */');
    if (placeholders.length) {
      lines.push(`// Requires: ${placeholders.map((p) => `process.env.${p}`).join(', ')}`);
    }
    lines.push('const vars = {};');
    prepared.forEach((call, index) => {
      lines.push(`\n// Step ${index + 1}: ${call.method} ${call.key || call.url}`);
      lines.push(formatFetch(call).replace(/^/gm, ''));
      lines.push(`vars.step${index + 1} = data;`);
      for (const ex of opts.extractions || []) {
        if (ex.stepIndex !== index) continue;
        lines.push(
          `vars[${JSON.stringify(ex.name)}] = getPath(vars.step${index + 1}, ${JSON.stringify(ex.path)});`
        );
      }
    });
    if ((opts.extractions || []).length) {
      lines.unshift(`function getPath(obj, path) {
  return String(path).split('.').filter(Boolean).reduce((acc, key) => (acc == null ? acc : acc[key]), obj);
}`);
    }
    return lines.join('\n');
  }

  lines.push(`# Atlas playground chain (${format}) — scrubbed trace`);
  if (placeholders.length) {
    lines.push(`# Requires env: ${placeholders.map((p) => `$${p}`).join(' ')}`);
  }
  prepared.forEach((call, index) => {
    lines.push(`\n# Step ${index + 1}: ${call.method} ${call.key || call.url}`);
    lines.push(format === 'httpie' ? formatHttpie(call) : formatCurl(call));
  });
  return lines.join('\n');
}

/**
 * Resolve a chain: root + descendants following parentRequestId.
 * @param {object[]} calls
 * @param {string} rootRequestId
 */
export function buildChain(calls, rootRequestId) {
  const byId = new Map();
  for (const c of calls) {
    if (c?.requestId) byId.set(String(c.requestId), c);
  }
  const root = byId.get(String(rootRequestId));
  if (!root) return [];

  /** @type {object[]} */
  const ordered = [];
  const queue = [root];
  const seen = new Set();
  while (queue.length) {
    const cur = queue.shift();
    if (!cur?.requestId || seen.has(cur.requestId)) continue;
    seen.add(cur.requestId);
    ordered.push(cur);
    for (const c of calls) {
      if (c?.parentRequestId && String(c.parentRequestId) === String(cur.requestId)) {
        queue.push(c);
      }
    }
  }
  return ordered;
}

/**
 * List roots that have at least one child hop.
 * @param {object[]} calls
 */
export function listChainRoots(calls) {
  const ids = new Set(calls.map((c) => c?.requestId).filter(Boolean).map(String));
  const parents = new Set(
    calls.map((c) => c?.parentRequestId).filter(Boolean).map(String)
  );
  return calls.filter((c) => c?.requestId && parents.has(String(c.requestId)) && ids.has(String(c.requestId)));
}

/**
 * Synthesize playground calls from an exchange snapshot (endpoints ± calls).
 * @param {object} snapshot
 */
export function callsFromExchangeSnapshot(snapshot) {
  if (Array.isArray(snapshot?.calls) && snapshot.calls.length) {
    return snapshot.calls.map((c) => applyNamedPlaceholders(c));
  }
  /** @type {object[]} */
  const out = [];
  for (const ep of snapshot?.endpoints || []) {
    const variants = ep.variants || [];
    variants.forEach((variant, index) => {
      const host = ep.host || 'api.example.com';
      const path = ep.path || '/';
      const query = { ...(variant.request?.query || {}) };
      const url = buildUrlWithQuery(`https://${host}${path}`, query, { keepPlaceholders: true });
      out.push(
        applyNamedPlaceholders({
          requestId: `${ep.key}#${index}`,
          parentRequestId: null,
          key: ep.key,
          method: ep.method,
          host,
          path,
          url,
          request: variant.request,
          response: variant.response,
        })
      );
    });
  }
  return out;
}

/**
 * Read a dotted/JSON-ish path (a.b.0.c) from a value.
 * @param {unknown} value
 * @param {string} path
 */
export function getPath(value, path) {
  const parts = String(path || '')
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
  let cur = value;
  for (const part of parts) {
    if (cur == null) return undefined;
    cur = /** @type {any} */ (cur)[part];
  }
  return cur;
}

/**
 * Offline replay: return the recorded scrubbed response (no network).
 * Editable query/body are accepted for display / chain vars but do not fetch.
 *
 * @param {object} call
 * @param {{
 *   query?: Record<string, string>,
 *   headers?: Record<string, string>,
 *   body?: unknown,
 *   variables?: Record<string, string>,
 * }} [edits]
 */
export function replayRequest(call, edits = {}) {
  const prepared = applyNamedPlaceholders(call);
  const variables = { ...(edits.variables || {}) };
  const query = substitutePlaceholdersDeep(
    { ...(prepared.request?.query || {}), ...(edits.query || {}) },
    variables
  );
  const headers = substitutePlaceholdersDeep(
    { ...(prepared.request?.headers || {}), ...(edits.headers || {}) },
    variables
  );
  let body = edits.body !== undefined ? edits.body : prepared.request?.body;
  body = substitutePlaceholdersDeep(body, variables);

  const responseBody = substitutePlaceholdersDeep(prepared.response?.body, variables);
  return {
    mode: 'replay',
    offline: true,
    request: {
      method: prepared.method,
      url: buildUrlWithQuery(prepared.url, /** @type {Record<string, string>} */ (query)),
      query,
      headers,
      body,
    },
    response: {
      status: prepared.response?.status ?? null,
      headers: prepared.response?.headers || {},
      body: responseBody ?? BODY_NOT_CAPTURED,
    },
  };
}

/**
 * Run a chain in replay mode, applying variable extractions between steps.
 * @param {object[]} chainCalls
 * @param {{
 *   extractions?: { stepIndex: number, path: string, name: string }[],
 *   stepEdits?: Record<number, object>,
 *   variables?: Record<string, string>,
 * }} [opts]
 */
export function replayChain(chainCalls, opts = {}) {
  /** @type {Record<string, string>} */
  let variables = { ...(opts.variables || {}) };
  /** @type {object[]} */
  const steps = [];
  chainCalls.forEach((call, index) => {
    const edits = { ...(opts.stepEdits?.[index] || {}), variables };
    const result = replayRequest(call, edits);
    for (const ex of opts.extractions || []) {
      if (ex.stepIndex !== index) continue;
      const raw = getPath(result.response.body, ex.path);
      if (raw != null && raw !== BODY_NOT_CAPTURED) {
        variables = { ...variables, [ex.name]: String(raw) };
      }
    }
    steps.push({ ...result, variables: { ...variables } });
  });
  return { mode: 'replay', offline: true, steps, variables };
}

/**
 * Build a live browser fetch plan. Caller performs fetch; this never proxies.
 * Concrete key values are only applied in-memory for the fetch — never returned
 * in `safePlan` fields meant for logging/UI/share.
 *
 * @param {object} call
 * @param {Record<string, string>} keyValues
 * @param {object} [edits]
 */
export function buildLiveFetchPlan(call, keyValues, edits = {}) {
  const prepared = applyNamedPlaceholders(call);
  const query = substitutePlaceholdersDeep(
    { ...(prepared.request?.query || {}), ...(edits.query || {}) },
    keyValues
  );
  const headers = substitutePlaceholdersDeep(
    { ...(prepared.request?.headers || {}), ...(edits.headers || {}) },
    keyValues
  );
  let body = edits.body !== undefined ? edits.body : prepared.request?.body;
  body = substitutePlaceholdersDeep(body, keyValues);
  const url = buildUrlWithQuery(
    prepared.url.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, n) =>
      keyValues[n] != null && keyValues[n] !== '' ? keyValues[n] : `{{${n}}}`
    ),
    /** @type {Record<string, string>} */ (query),
    { keepPlaceholders: false }
  );

  const missing = collectPlaceholders({ url, headers, body });
  return {
    mode: 'live',
    corsNote:
      'Live mode runs fetch() from your browser. If the API blocks CORS, the request will fail in-page — mockifyer.dev never proxies live calls.',
    missingPlaceholders: missing,
    // Safe for UI / logs: placeholders only
    safePlan: applyNamedPlaceholders(prepared),
    // For in-memory fetch only — tests assert this is not serialised into copy/share/HTML helpers
    _execute: {
      method: String(prepared.method || 'GET').toUpperCase(),
      url,
      headers: /** @type {Record<string, string>} */ (headers),
      body:
        body == null || body === BODY_NOT_CAPTURED
          ? undefined
          : typeof body === 'string'
            ? body
            : JSON.stringify(body),
    },
  };
}

/**
 * Share-link query params — never includes key values.
 * @param {{
 *   runId?: string,
 *   requestId?: string,
 *   endpoint?: string,
 *   mode?: 'replay' | 'live',
 *   format?: string,
 *   sample?: boolean,
 * }} state
 */
export function buildShareQuery(state) {
  const q = new URLSearchParams();
  if (state.runId) q.set('run', state.runId);
  if (state.requestId) q.set('requestId', state.requestId);
  if (state.endpoint) q.set('endpoint', state.endpoint);
  if (state.mode) q.set('mode', state.mode);
  if (state.format) q.set('format', state.format);
  if (state.sample) q.set('sample', '1');
  return q;
}

/**
 * Assert none of the provided secrets appear in text (copy / HTML / URL).
 * @param {string} text
 * @param {string[]} secrets
 */
export function assertNoKeyLeak(text, secrets) {
  for (const secret of secrets) {
    if (!secret) continue;
    if (String(text).includes(secret)) {
      throw new Error(`Key leaked into playground output: ${secret.slice(0, 6)}…`);
    }
  }
}

/**
 * sessionStorage key panel helpers (Node-testable via injected storage).
 */
export const KEY_STORAGE_SESSION = 'atlas-playground-keys:session';
export const KEY_STORAGE_LOCAL = 'atlas-playground-keys:local';
export const KEY_STORAGE_OPT_IN = 'atlas-playground-keys:persist';

/**
 * @param {{ getItem(k: string): string | null, setItem(k: string, v: string): void, removeItem(k: string): void }} storage
 * @param {Record<string, string>} values
 */
export function saveKeysToStorage(storage, values) {
  storage.setItem(KEY_STORAGE_SESSION, JSON.stringify(values || {}));
}

/**
 * @param {{ getItem(k: string): string | null }} session
 * @param {{ getItem(k: string): string | null } | null} local
 */
export function loadKeysFromStorage(session, local) {
  const optIn = local?.getItem(KEY_STORAGE_OPT_IN) === '1';
  const raw =
    (optIn && local?.getItem(KEY_STORAGE_LOCAL)) || session.getItem(KEY_STORAGE_SESSION) || '{}';
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { values: {}, persist: optIn };
    /** @type {Record<string, string>} */
    const values = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') values[k] = v;
    }
    return { values, persist: optIn };
  } catch {
    return { values: {}, persist: optIn };
  }
}

/**
 * @param {{ setItem(k: string, v: string): void, removeItem(k: string): void }} local
 * @param {Record<string, string>} values
 * @param {boolean} persist
 */
export function setPersistOptIn(local, values, persist) {
  if (persist) {
    local.setItem(KEY_STORAGE_OPT_IN, '1');
    local.setItem(KEY_STORAGE_LOCAL, JSON.stringify(values || {}));
  } else {
    local.removeItem(KEY_STORAGE_OPT_IN);
    local.removeItem(KEY_STORAGE_LOCAL);
  }
}

/**
 * Sample exchange snapshot for demos / screenshots (SAMPLE DATA).
 */
export function samplePlaygroundSnapshot() {
  const openMeteoKey = wrapPlaceholder(
    namedSecretPlaceholder({ host: 'api.open-meteo.com', name: 'api_key' })
  );
  const weatherKey = wrapPlaceholder(
    namedSecretPlaceholder({ host: 'api.openweathermap.org', name: 'appid' })
  );
  return {
    version: 1,
    scrubbed: true,
    kind: 'exchange',
    generatedAt: '2026-12-10T00:00:00.000Z',
    runId: '2026-12-10-9002',
    variantCap: 3,
    endpoints: [
      {
        key: 'GET api.open-meteo.com/v1/forecast',
        method: 'GET',
        host: 'api.open-meteo.com',
        path: '/v1/forecast',
        variants: [
          {
            request: {
              query: { latitude: '37.98', longitude: '23.73', api_key: '<redacted>' },
              headers: { accept: 'application/json' },
              body: BODY_NOT_CAPTURED,
            },
            response: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: {
                current: { temperature_2m: 18.5, weather_code: 2 },
                destinationKey: 'atlantis',
              },
            },
          },
        ],
      },
      {
        key: 'GET api.example.com/v1/trips',
        method: 'GET',
        host: 'api.example.com',
        path: '/v1/trips',
        variants: [
          {
            request: {
              query: { destinationKey: 'atlantis' },
              headers: { accept: 'application/json', authorization: 'Bearer <redacted>' },
              body: BODY_NOT_CAPTURED,
            },
            response: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: {
                trips: [{ id: 'trip-sample-1', title: 'Atlantis day hike' }],
              },
            },
          },
        ],
      },
      {
        key: 'GET api.openweathermap.org/data/2.5/weather',
        method: 'GET',
        host: 'api.openweathermap.org',
        path: '/data/2.5/weather',
        variants: [
          {
            request: {
              query: { q: 'Lisbon', appid: '<redacted>' },
              headers: { accept: 'application/json' },
              body: BODY_NOT_CAPTURED,
            },
            response: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: { name: 'Lisbon', main: { temp: 21.2 } },
            },
          },
        ],
      },
    ],
    calls: [
      {
        requestId: 'root-1',
        parentRequestId: null,
        key: 'GET api.example.com/v1/discover',
        method: 'GET',
        host: 'api.example.com',
        path: '/v1/discover',
        url: 'https://api.example.com/v1/discover?destinationKey=atlantis',
        request: {
          query: { destinationKey: 'atlantis' },
          headers: { accept: 'application/json', authorization: 'Bearer <redacted>' },
          body: BODY_NOT_CAPTURED,
        },
        response: {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: { destinationKey: 'atlantis', lat: 37.98, lon: 23.73 },
        },
      },
      {
        requestId: 'hop-weather',
        parentRequestId: 'root-1',
        key: 'GET api.open-meteo.com/v1/forecast',
        method: 'GET',
        host: 'api.open-meteo.com',
        path: '/v1/forecast',
        url: `https://api.open-meteo.com/v1/forecast?latitude=37.98&longitude=23.73&api_key=${openMeteoKey}`,
        request: {
          query: { latitude: '37.98', longitude: '23.73', api_key: '<redacted>' },
          headers: { accept: 'application/json' },
          body: BODY_NOT_CAPTURED,
        },
        response: {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: { current: { temperature_2m: 18.5 }, destinationKey: 'atlantis' },
        },
      },
      {
        requestId: 'hop-trips',
        parentRequestId: 'root-1',
        key: 'GET api.example.com/v1/trips',
        method: 'GET',
        host: 'api.example.com',
        path: '/v1/trips',
        url: 'https://api.example.com/v1/trips?destinationKey={{DESTINATION_KEY}}',
        request: {
          query: { destinationKey: '{{DESTINATION_KEY}}' },
          headers: { accept: 'application/json', authorization: 'Bearer <redacted>' },
          body: BODY_NOT_CAPTURED,
        },
        response: {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: { trips: [{ id: 'trip-sample-1', title: 'Atlantis day hike' }] },
        },
      },
      {
        requestId: 'solo-owm',
        parentRequestId: null,
        key: 'GET api.openweathermap.org/data/2.5/weather',
        method: 'GET',
        host: 'api.openweathermap.org',
        path: '/data/2.5/weather',
        url: `https://api.openweathermap.org/data/2.5/weather?q=Lisbon&appid=${weatherKey}`,
        request: {
          query: { q: 'Lisbon', appid: '<redacted>' },
          headers: { accept: 'application/json' },
          body: BODY_NOT_CAPTURED,
        },
        response: {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: { name: 'Lisbon', main: { temp: 21.2 } },
        },
      },
    ],
  };
}
