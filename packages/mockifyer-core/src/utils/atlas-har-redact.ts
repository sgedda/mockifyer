/**
 * Secret redaction for HAR → Atlas import.
 * Uses the same `<redacted>` marker as Playwright Atlas scrubbing (`playwright/scrub.ts`).
 */

export const HAR_SECRET_REDACTED = '<redacted>';

const SECRET_HEADER_EXACT = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'x-auth-token',
]);

/** Header names matching this pattern are treated as credentials. */
const SECRET_HEADER_PATTERN = /token|secret|api[-_]?key|session/i;

const SECRET_QUERY_EXACT = new Set([
  'token',
  'access_token',
  'api_key',
  'apikey',
  'key',
  'secret',
  'password',
  'session',
  'sig',
  'signature',
]);

/**
 * True when a HAR / HTTP header name should be redacted on import.
 */
export function isSecretHarHeaderName(name: string): boolean {
  const lower = name.toLowerCase().trim();
  if (!lower) return false;
  if (SECRET_HEADER_EXACT.has(lower)) return true;
  return SECRET_HEADER_PATTERN.test(lower);
}

/**
 * True when a query-parameter name should be redacted on import.
 */
export function isSecretHarQueryName(name: string): boolean {
  const normalized = name.toLowerCase().replace(/-/g, '_').trim();
  return SECRET_QUERY_EXACT.has(normalized);
}

function decodeParamName(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

function redactHeaderValue(name: string, value: string): string {
  const lower = name.toLowerCase();
  if (lower === 'authorization' || lower === 'proxy-authorization') {
    const scheme = value.split(/\s+/, 1)[0] ?? '';
    if (/^(bearer|basic|oauth|digest)$/i.test(scheme)) {
      return `${scheme} ${HAR_SECRET_REDACTED}`;
    }
  }
  return HAR_SECRET_REDACTED;
}

/**
 * Redact secret-named header values. Preserves header names and order of insertion.
 */
export function redactHarHeaders(
  headers: Record<string, string> | undefined
): Record<string, string> | undefined {
  if (!headers) return undefined;
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name] = isSecretHarHeaderName(name)
      ? redactHeaderValue(name, String(value ?? ''))
      : String(value ?? '');
  }
  return out;
}

/**
 * Redact secret query parameters in a URL (and userinfo). Same marker as Atlas scrubbing.
 */
export function redactHarUrlSecrets(text: string): string {
  if (!text || typeof text !== 'string') return text;

  let scrubbed = text.replace(
    /([a-z][a-z0-9+.-]*:\/\/)([^/\s@:]+:[^/\s@]+)@/gi,
    `$1${HAR_SECRET_REDACTED}@`
  );

  scrubbed = scrubbed.replace(
    /([?&#])([^=&#\s]+)=([^&#\s]*)/g,
    (full, separator: string, name: string) => {
      if (!isSecretHarQueryName(decodeParamName(name))) return full;
      return `${separator}${name}=${HAR_SECRET_REDACTED}`;
    }
  );

  return scrubbed;
}

/**
 * Redact a query string field (with or without leading `?`).
 */
export function redactHarQueryField(query: string): string {
  const prefixed = query.startsWith('?') || query.startsWith('#') ? query : `?${query}`;
  const scrubbed = redactHarUrlSecrets(prefixed);
  if (query.startsWith('?') || query.startsWith('#')) return scrubbed;
  return scrubbed.replace(/^\?/, '');
}
