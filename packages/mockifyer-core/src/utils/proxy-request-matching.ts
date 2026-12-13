/**
 * Client → dashboard `/api/proxy` request-matching config (JSON body).
 * Keep this narrow: only fields the proxy needs for mock lookup parity with local clients.
 */

import { serializeIgnoreQueryParamsForProxy } from './mock-matcher';

/** Wire shape on `POST /api/proxy` body (`requestMatching`). */
export interface ProxyRequestMatching {
  /**
   * Query parameter names / patterns to ignore when hashing the request for mock lookup.
   * Strings only (exact names or `"/pattern/flags"`). Absent → today's exact-URL behavior.
   */
  ignoreQueryParams?: string[];
}

/**
 * Build a JSON-safe `requestMatching` fragment for the proxy envelope from client config.
 * Returns `undefined` when there is nothing to send (backward compatible).
 */
export function buildProxyRequestMatching(options?: {
  ignoreQueryParams?: Array<string | RegExp>;
}): ProxyRequestMatching | undefined {
  const ignoreQueryParams = serializeIgnoreQueryParamsForProxy(options?.ignoreQueryParams);
  if (!ignoreQueryParams || ignoreQueryParams.length === 0) {
    return undefined;
  }
  return { ignoreQueryParams };
}

/**
 * Validate and normalize `requestMatching` from a proxy POST body.
 * Unknown shapes are ignored (backward compatible with older clients).
 */
export function parseProxyRequestMatching(raw: unknown): ProxyRequestMatching | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const ignoreRaw = record.ignoreQueryParams;
  if (!Array.isArray(ignoreRaw) || ignoreRaw.length === 0) {
    return undefined;
  }
  const ignoreQueryParams: string[] = [];
  for (const entry of ignoreRaw) {
    if (typeof entry !== 'string') {
      continue;
    }
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }
    ignoreQueryParams.push(trimmed);
  }
  if (ignoreQueryParams.length === 0) {
    return undefined;
  }
  return { ignoreQueryParams };
}
