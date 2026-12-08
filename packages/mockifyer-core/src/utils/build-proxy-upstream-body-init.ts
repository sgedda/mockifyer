import { isProxySerializedBody } from './proxy-request-body-types';
import { omitProxyUpstreamRequestHeaders } from './proxy-upstream-headers';

export interface ProxyUpstreamBodyInit {
  body?: string | Buffer;
  headers: Record<string, string>;
}

// Lazy-load buffer module to avoid bundling issues
let bufferModule: { Buffer: typeof Buffer } | null = null;
let bufferLoadAttempted = false;

function getBufferModule(): { Buffer: typeof Buffer } | null {
  if (bufferLoadAttempted) {
    return bufferModule;
  }
  bufferLoadAttempted = true;
  
  try {
    // Try global Buffer first (Node.js / test environment)
    if (typeof (globalThis as any).Buffer?.from === 'function') {
      bufferModule = { Buffer: (globalThis as any).Buffer };
      return bufferModule;
    }
    
    // Fall back to require (for older Node or when global is unavailable)
    // Use Function constructor to avoid esbuild treating this as a require in bundles
    const tryRequire = new Function('moduleName', 'return require(moduleName);');
    bufferModule = tryRequire('buffer') as { Buffer: typeof Buffer };
    return bufferModule;
  } catch {
    // Buffer module not available (e.g. browser bundle without polyfill)
    return null;
  }
}

/**
 * Build the upstream fetch body and headers from a proxy envelope body value.
 * Dashboard / Node only — uses the `buffer` package, not the global `Buffer` binding.
 */
export function buildProxyUpstreamBodyInit(
  body: unknown,
  headers: Record<string, string>,
  method: string
): ProxyUpstreamBodyInit {
  const upperMethod = method.toUpperCase();
  const upstreamHeaders = omitProxyUpstreamRequestHeaders(headers);

  if (upperMethod === 'GET' || upperMethod === 'HEAD' || body === undefined || body === null) {
    return { headers: upstreamHeaders };
  }

  if (isProxySerializedBody(body)) {
    if (body.kind === 'urlencoded') {
      upstreamHeaders['content-type'] = body.contentType || 'application/x-www-form-urlencoded';
      return { body: body.data, headers: upstreamHeaders };
    }
    upstreamHeaders['content-type'] = body.contentType || 'application/octet-stream';
    const bufMod = getBufferModule();
    if (!bufMod) {
      throw new Error('[Mockifyer] Buffer module required for binary body but not available');
    }
    return { body: bufMod.Buffer.from(body.data, 'base64'), headers: upstreamHeaders };
  }

  if (typeof body === 'string') {
    return { body, headers: upstreamHeaders };
  }

  if (!upstreamHeaders['content-type'] && !upstreamHeaders['Content-Type']) {
    upstreamHeaders['content-type'] = 'application/json';
  }
  return { body: JSON.stringify(body), headers: upstreamHeaders };
}
