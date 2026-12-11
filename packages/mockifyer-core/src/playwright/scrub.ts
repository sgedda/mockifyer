/**
 * Scrub network events before they are written into Atlas HTML.
 * Shared by the Playwright reporter and generateAtlasReport helper.
 */

const SECRET_PARAM_EXACT = new Set([
  'key',
  'auth',
  'authorization',
  'signature',
  'sig',
  'marker',
  'access_key',
]);

const DEFAULT_SECRET_SUBSTRINGS = [
  'token',
  'secret',
  'password',
  'apikey',
  'api_key',
  'credential',
  'signature',
];

export interface ScrubOptions {
  /** Extra secret key-name patterns (substring, case-insensitive). */
  ignoreKeyPatterns?: string[];
}

function normalizedSecretSubstrings(options?: ScrubOptions): string[] {
  const extra = (options?.ignoreKeyPatterns ?? [])
    .map((p) => String(p).toLowerCase().replace(/-/g, '_').trim())
    .filter(Boolean);
  return [...DEFAULT_SECRET_SUBSTRINGS, ...extra];
}

/**
 * True when a query-parameter or header name is a credential.
 * Hyphens and underscores are treated the same (`api-key` and `api_key`).
 * `author` and `keyboard` are not credentials.
 */
export function isSecretParamName(name: string, options?: ScrubOptions): boolean {
  const normalized = name.toLowerCase().replace(/-/g, '_');
  if (SECRET_PARAM_EXACT.has(normalized)) return true;
  for (const part of normalizedSecretSubstrings(options)) {
    if (normalized.includes(part)) return true;
  }
  return false;
}

function decodeParamName(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/**
 * Redact secret query parameters and URL userinfo anywhere in a string.
 */
export function scrubUrlSecrets(text: string, options?: ScrubOptions): string {
  if (!text || typeof text !== 'string') return text;

  let scrubbed = text.replace(
    /([a-z][a-z0-9+.-]*:\/\/)([^/\s@:]+:[^/\s@]+)@/gi,
    '$1<redacted>@'
  );

  scrubbed = scrubbed.replace(
    /([?&#])([^=&#\s]+)=([^&#\s]*)/g,
    (full, separator: string, name: string) => {
      if (!isSecretParamName(decodeParamName(name), options)) return full;
      return `${separator}${name}=<redacted>`;
    }
  );

  return scrubbed;
}

function scrubCredentialSchemes(text: string): string {
  return text.replace(/\b(Bearer|Basic|OAuth|Digest)\s+\S+/gi, '$1 <redacted>');
}

function scrubFreeText(text: string, options?: ScrubOptions): string {
  return scrubUrlSecrets(scrubCredentialSchemes(text), options);
}

function isSecretHeaderName(name: string, options?: ScrubOptions): boolean {
  const lower = name.toLowerCase();
  if (
    lower === 'authorization' ||
    lower === 'proxy-authorization' ||
    lower === 'cookie' ||
    lower === 'set-cookie'
  ) {
    return true;
  }
  return isSecretParamName(lower, options);
}

function redactHeaderValue(name: string, value: unknown): string {
  const text = value == null ? '' : String(value);
  const lower = name.toLowerCase();
  if (lower === 'authorization' || lower === 'proxy-authorization') {
    const scheme = text.split(/\s+/, 1)[0] ?? '';
    if (/^(bearer|basic|oauth|digest)$/i.test(scheme)) {
      return `${scheme} <redacted>`;
    }
    return '<redacted>';
  }
  return '<redacted>';
}

function scrubHeaders(
  headers: Record<string, unknown>,
  options?: ScrubOptions
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name] = isSecretHeaderName(name, options)
      ? redactHeaderValue(name, value)
      : scrubFreeText(String(value ?? ''), options);
  }
  return out;
}

/**
 * Redact token-like strings and secret-named fields.
 */
export function scrubObjectSecrets(obj: unknown, options?: ScrubOptions): unknown {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === 'string') {
    const withUrls = scrubFreeText(obj, options);
    if (withUrls !== obj) return withUrls;
    if (obj.length > 30 && /^[A-Za-z0-9+/=_.-]{30,}$/.test(obj)) {
      return '<redacted>';
    }
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => scrubObjectSecrets(item, options));
  }

  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    const extraPatterns = (options?.ignoreKeyPatterns ?? [])
      .map((p) => String(p).toLowerCase().replace(/-/g, '_').trim())
      .filter(Boolean);
    for (const [key, value] of Object.entries(obj)) {
      const lowerKey = key.toLowerCase();
      const normalized = lowerKey.replace(/-/g, '_');
      // Body/object keys: substring patterns only (do not treat bare `key` as a secret,
      // matching the previous e2e scrubber). Query/header names still use isSecretParamName.
      const secretNamed =
        lowerKey.includes('token') ||
        lowerKey.includes('secret') ||
        lowerKey.includes('password') ||
        lowerKey.includes('apikey') ||
        lowerKey.includes('api_key') ||
        lowerKey.includes('api-key') ||
        lowerKey.includes('authorization') ||
        lowerKey.includes('credential') ||
        lowerKey === 'cookie' ||
        lowerKey === 'set-cookie' ||
        extraPatterns.some((part) => normalized.includes(part));
      if (secretNamed) {
        result[key] = '<redacted>';
      } else {
        result[key] = scrubObjectSecrets(value, options);
      }
    }
    return result;
  }

  return obj;
}

function scrubBodyPreview(body: unknown, options?: ScrubOptions): unknown {
  if (typeof body === 'string') {
    try {
      return JSON.stringify(scrubObjectSecrets(JSON.parse(body), options));
    } catch {
      return scrubFreeText(body, options).replace(/\b[A-Za-z0-9+/=_.-]{30,}\b/g, '<redacted>');
    }
  }
  return JSON.stringify(scrubObjectSecrets(body, options));
}

function scrubQueryField(query: string, options?: ScrubOptions): string {
  const prefixed = query.startsWith('?') || query.startsWith('#') ? query : `?${query}`;
  const scrubbed = scrubUrlSecrets(prefixed, options);
  if (query.startsWith('?') || query.startsWith('#')) return scrubbed;
  return scrubbed.replace(/^\?/, '');
}

/**
 * Copy of one network event safe to embed in Atlas HTML and `atlas-events.json`.
 */
export function scrubNetworkEvent(
  event: Record<string, unknown>,
  options?: ScrubOptions
): Record<string, unknown> {
  const scrubbed: Record<string, unknown> = { ...event };

  if (scrubbed.requestHeaders && typeof scrubbed.requestHeaders === 'object') {
    scrubbed.requestHeaders = scrubHeaders(
      scrubbed.requestHeaders as Record<string, unknown>,
      options
    );
  }
  if (scrubbed.responseHeaders && typeof scrubbed.responseHeaders === 'object') {
    scrubbed.responseHeaders = scrubHeaders(
      scrubbed.responseHeaders as Record<string, unknown>,
      options
    );
  }

  if (scrubbed.requestBodyPreview) {
    scrubbed.requestBodyPreview = scrubBodyPreview(scrubbed.requestBodyPreview, options);
  }
  if (scrubbed.responseBodyPreview) {
    scrubbed.responseBodyPreview = scrubBodyPreview(scrubbed.responseBodyPreview, options);
  }

  if (typeof scrubbed.url === 'string') {
    scrubbed.url = scrubUrlSecrets(scrubbed.url, options);
  }
  if (typeof scrubbed.path === 'string') {
    scrubbed.path = scrubUrlSecrets(scrubbed.path, options);
  }
  if (typeof scrubbed.query === 'string') {
    scrubbed.query = scrubQueryField(scrubbed.query, options);
  }

  for (const field of ['errorMessage', 'stackPreview', 'componentStackPreview'] as const) {
    if (typeof scrubbed[field] === 'string') {
      scrubbed[field] = scrubFreeText(scrubbed[field] as string, options);
    }
  }

  return scrubbed;
}

/**
 * Drop events whose URL or path matches any ignorePaths substring (case-insensitive).
 */
export function filterIgnoredPaths(
  events: Record<string, unknown>[],
  ignorePaths: string[] | undefined
): Record<string, unknown>[] {
  if (!ignorePaths?.length) return events;
  const needles = ignorePaths.map((p) => p.toLowerCase()).filter(Boolean);
  if (!needles.length) return events;
  return events.filter((ev) => {
    const hay = `${String(ev.url ?? '')} ${String(ev.path ?? '')}`.toLowerCase();
    return !needles.some((n) => hay.includes(n));
  });
}
