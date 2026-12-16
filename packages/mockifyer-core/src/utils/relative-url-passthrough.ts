import { isRelativeRequestUrl, resolveOutboundUrl } from './recording-exclusion';

/**
 * Where relative URLs go on a mock miss after {@link MockifyerConfig.baseUrl} rewrites the match key.
 *
 * - `'base'` (default): match key and network target both use the resolved absolute URL (current behaviour).
 * - `'same-origin'`: match key still uses `baseUrl`, but the real request keeps the original relative URL
 *   (browser page origin). Without a page origin (Node / RN native), falls back to `'base'`.
 */
export type RelativeUrlPassthrough = 'same-origin' | 'base';

export interface RelativeUrlRouting {
  /** Original request URL string (trimmed). */
  rawUrl: string;
  /** URL used for mock keys, domain-path rules, and dashboard proxy lookup. */
  matchUrl: string;
  /** URL used for the real network call on miss / live refresh. */
  networkUrl: string;
  /**
   * True when match and network diverge because same-origin passthrough applied
   * (relative input + baseUrl + page origin).
   */
  clientHandlesUpstream: boolean;
}

/**
 * True in browser / Expo web where relative `fetch('/api/…')` resolves against the page origin.
 * False in Node and React Native native (no usable `window.location` / `document.baseURI`).
 */
export function hasBrowserPageOrigin(): boolean {
  try {
    const g = globalThis as typeof globalThis & {
      window?: { location?: { href?: string } };
      document?: { baseURI?: string };
    };
    const href = g.window?.location?.href;
    if (typeof href === 'string' && href.trim() !== '') {
      return true;
    }
    const baseURI = g.document?.baseURI;
    if (typeof baseURI === 'string' && baseURI.trim() !== '') {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

/**
 * Normalize config / option values. Unknown or empty → `'base'`.
 */
export function normalizeRelativeUrlPassthrough(
  value: RelativeUrlPassthrough | string | null | undefined
): RelativeUrlPassthrough {
  if (value === 'same-origin') {
    return 'same-origin';
  }
  return 'base';
}

/**
 * Split match-key origin from network target for relative URLs when `baseUrl` is set.
 *
 * Absolute URLs are unchanged. Relative URLs without `baseUrl` stay as-is.
 * `'same-origin'` without a page origin falls back to `'base'` behaviour.
 */
export function resolveRelativeUrlRouting(params: {
  rawUrl: string;
  baseUrl?: string | null;
  relativeUrlPassthrough?: RelativeUrlPassthrough | string | null;
  /** Override page-origin detection (tests). Default: {@link hasBrowserPageOrigin}. */
  hasPageOrigin?: boolean;
}): RelativeUrlRouting {
  const rawUrl = typeof params.rawUrl === 'string' ? params.rawUrl.trim() : '';
  const passthrough = normalizeRelativeUrlPassthrough(params.relativeUrlPassthrough);
  const hasPageOrigin =
    typeof params.hasPageOrigin === 'boolean' ? params.hasPageOrigin : hasBrowserPageOrigin();

  if (!rawUrl) {
    return {
      rawUrl: '',
      matchUrl: '',
      networkUrl: '',
      clientHandlesUpstream: false,
    };
  }

  if (!isRelativeRequestUrl(rawUrl)) {
    return {
      rawUrl,
      matchUrl: rawUrl,
      networkUrl: rawUrl,
      clientHandlesUpstream: false,
    };
  }

  const absolute = resolveOutboundUrl(rawUrl, params.baseUrl);
  if (!absolute) {
    return {
      rawUrl,
      matchUrl: rawUrl,
      networkUrl: rawUrl,
      clientHandlesUpstream: false,
    };
  }

  const useSameOrigin = passthrough === 'same-origin' && hasPageOrigin;
  if (useSameOrigin) {
    return {
      rawUrl,
      matchUrl: absolute,
      networkUrl: rawUrl,
      clientHandlesUpstream: true,
    };
  }

  return {
    rawUrl,
    matchUrl: absolute,
    networkUrl: absolute,
    clientHandlesUpstream: false,
  };
}
