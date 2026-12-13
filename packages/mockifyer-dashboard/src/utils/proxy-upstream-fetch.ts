import { omitProxyUpstreamRequestHeaders } from '@sgedda/mockifyer-core';
import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from 'undici';
import { wrapProxyUpstreamFetchError } from './proxy-upstream-error';
import { rewriteEmulatorLoopbackUrl } from './rewrite-emulator-loopback-url';
import {
  evaluateProxyUpstreamUrl,
  isProxyUpstreamGuardActive,
  PROXY_UPSTREAM_MAX_REDIRECTS,
  type DnsLookupFn,
  type ProxyUpstreamGuardOptions,
  type ProxyUpstreamGuardResult,
} from './proxy-upstream-guard';

let insecureDispatcher: Agent | undefined;

function getInsecureDispatcher(): Agent {
  if (!insecureDispatcher) {
    insecureDispatcher = new Agent({ connect: { rejectUnauthorized: false } });
  }
  return insecureDispatcher;
}

function headerValueIsUsable(value: string): boolean {
  return value.length > 0 && !value.includes('\r') && !value.includes('\n');
}

/**
 * Flatten fetch Headers / records into a plain map Undici owns.
 * Passing a WHATWG `Headers` from Node's bundled Undici into dashboard's
 * `undici` package copy can throw `TypeError: fetch failed` before connect.
 * Empty values (GraphQL login `Authorization: ""`) are dropped.
 */
export function toUndiciHeaderRecord(headers: RequestInit['headers'] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) {
    return out;
  }
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      if (headerValueIsUsable(value)) {
        out[key] = value;
      }
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const entry of headers) {
      if (!Array.isArray(entry) || entry.length < 2) {
        continue;
      }
      const key = String(entry[0]);
      const value = String(entry[1]);
      if (key && headerValueIsUsable(value)) {
        out[key] = value;
      }
    }
    return out;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined || value === null) {
      continue;
    }
    const text = String(value);
    if (headerValueIsUsable(text)) {
      out[key] = text;
    }
  }
  return out;
}

/**
 * Performs the dashboard proxy upstream HTTP(S) request via undici.
 *
 * Always uses undici's `fetch` (never global `fetch`) so an embedded dashboard
 * in a process with `useGlobalFetch: true` cannot re-enter `/api/proxy` through
 * the Mockifyer-patched global fetch.
 *
 * When `tlsInsecure` is true, skips TLS certificate verification (dev / internal CAs).
 *
 * Android emulator loopback aliases (`10.0.2.2`, `10.0.3.2`) are rewritten to
 * `127.0.0.1` so upstream connects on the host running the dashboard.
 */
export async function fetchProxyUpstream(
  url: string,
  init: RequestInit,
  tlsInsecure: boolean
): Promise<Response> {
  // Strip hop-by-hop and content-length headers, then filter empty values for undici.
  const sanitizedHeaders = omitProxyUpstreamRequestHeaders(
    init.headers as Record<string, unknown> | Array<[string, unknown]> | undefined
  );
  const undiciHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(sanitizedHeaders)) {
    if (headerValueIsUsable(v)) {
      undiciHeaders[k] = v;
    }
  }
  
  const undiciInit: UndiciRequestInit = {
    method: init.method,
    headers: undiciHeaders,
    body: init.body as UndiciRequestInit['body'],
    redirect: init.redirect,
    signal: init.signal,
  };

  if (tlsInsecure) {
    undiciInit.dispatcher = getInsecureDispatcher();
  }

  try {
    return (await undiciFetch(rewriteEmulatorLoopbackUrl(url), undiciInit)) as unknown as Response;
  } catch (error) {
    throw wrapProxyUpstreamFetchError(init.method, url, error);
  }
}

/**
 * Fetch upstream and read the body. `response.text()` can throw `fetch failed`
 * on a dead socket even after `fetch()` itself resolved — wrap that too.
 */
export async function fetchProxyUpstreamAndReadText(
  url: string,
  init: RequestInit,
  tlsInsecure: boolean
): Promise<{ response: Response; rawText: string }> {
  const debug = process.env.MOCKIFYER_DEBUG_PROXY_TIMING === '1';
  const fetchStarted = Date.now();
  if (debug) console.log(`[ProxyUpstream] starting fetch to ${url}`);
  const response = await fetchProxyUpstream(url, init, tlsInsecure);
  const fetchDuration = Date.now() - fetchStarted;
  if (debug) console.log(`[ProxyUpstream] fetch completed in ${fetchDuration}ms, status ${response.status}`);
  try {
    const textStarted = Date.now();
    const rawText = await response.text();
    const textDuration = Date.now() - textStarted;
    if (debug) console.log(`[ProxyUpstream] response.text() read ${rawText.length} bytes in ${textDuration}ms`);
    return { response, rawText };
  } catch (error) {
    const errorDuration = Date.now() - fetchStarted;
    if (debug) console.log(`[ProxyUpstream] response.text() failed after ${errorDuration}ms total: ${error instanceof Error ? error.message : String(error)}`);
    throw wrapProxyUpstreamFetchError(init.method, url, error);
  }
}

export type GuardedProxyUpstreamFetchResult =
  | { ok: true; response: Response; rawText: string }
  | { ok: false; block: ProxyUpstreamGuardResult };

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * Like {@link fetchProxyUpstreamAndReadText}, but when the SSRF guard is active:
 * validates the target (and every redirect hop) before connecting, and never
 * auto-follows redirects to blocked hosts.
 */
export async function fetchProxyUpstreamAndReadTextGuarded(
  url: string,
  init: RequestInit,
  tlsInsecure: boolean,
  guard: ProxyUpstreamGuardOptions,
  dnsLookup?: DnsLookupFn
): Promise<GuardedProxyUpstreamFetchResult> {
  if (!isProxyUpstreamGuardActive(guard)) {
    const result = await fetchProxyUpstreamAndReadText(url, init, tlsInsecure);
    return { ok: true, ...result };
  }

  let currentUrl = rewriteEmulatorLoopbackUrl(url);
  let currentInit: RequestInit = { ...init, redirect: 'manual' };
  // Drop hop-by-body methods' body after 303 / after GET conversion on 301/302.
  const originalMethod = String(init.method || 'GET').toUpperCase();

  for (let hop = 0; hop <= PROXY_UPSTREAM_MAX_REDIRECTS; hop++) {
    const verdict = await evaluateProxyUpstreamUrl(currentUrl, guard, dnsLookup);
    if (!verdict.allowed) {
      return {
        ok: false,
        block:
          hop === 0
            ? verdict
            : {
                ...verdict,
                reason: verdict.reason === 'invalid_url' ? verdict.reason : 'redirect_blocked',
                message:
                  verdict.reason === 'invalid_url'
                    ? verdict.message
                    : `Redirect hop blocked: ${verdict.message || 'upstream target not allowed.'}`,
              },
      };
    }

    const { response, rawText } = await fetchProxyUpstreamAndReadText(
      currentUrl,
      currentInit,
      tlsInsecure
    );

    if (!isRedirectStatus(response.status)) {
      return { ok: true, response, rawText };
    }

    const location = response.headers.get('location');
    if (!location) {
      return { ok: true, response, rawText };
    }

    if (hop === PROXY_UPSTREAM_MAX_REDIRECTS) {
      return {
        ok: false,
        block: {
          allowed: false,
          reason: 'too_many_redirects',
          message: `Upstream redirected more than ${PROXY_UPSTREAM_MAX_REDIRECTS} times.`,
        },
      };
    }

    let nextUrl: string;
    try {
      nextUrl = new URL(location, currentUrl).toString();
    } catch {
      return {
        ok: false,
        block: {
          allowed: false,
          reason: 'redirect_blocked',
          message: `Upstream returned an invalid redirect Location: ${location}`,
        },
      };
    }

    const nextMethod =
      response.status === 303
        ? 'GET'
        : response.status === 301 || response.status === 302
          ? originalMethod === 'POST'
            ? 'GET'
            : originalMethod
          : originalMethod;

    currentUrl = rewriteEmulatorLoopbackUrl(nextUrl);
    currentInit = {
      ...currentInit,
      method: nextMethod,
      redirect: 'manual',
      ...(nextMethod === 'GET' || nextMethod === 'HEAD' ? { body: undefined } : {}),
    };
  }

  return {
    ok: false,
    block: {
      allowed: false,
      reason: 'too_many_redirects',
      message: `Upstream redirected more than ${PROXY_UPSTREAM_MAX_REDIRECTS} times.`,
    },
  };
}
