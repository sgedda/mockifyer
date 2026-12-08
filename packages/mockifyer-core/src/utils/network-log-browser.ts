/**
 * Browser-safe network log implementation.
 * No fs, path, Redis or Node-only imports.
 */

import { randomEventId, utf8ByteLength, truncateUtf8 } from './crypto-digest';
import {
  sanitizeNetworkEvent,
  type SanitizeNetworkEventOptions,
  NETWORK_LOG_ATLAS_MAX_EVENT_BYTES,
} from './network-log';
import type { NetworkEvent, NetworkEventTransport } from './network-event-types';
import type { MockifyerConfig } from '../types';

export interface EmitMockifyerNetworkEventParams {
  config: Pick<MockifyerConfig, 'networkLog' | 'proxy'>;
  scenario?: string;
  clientId?: string;
  sessionId?: string;
  event: Omit<NetworkEvent, 'id' | 'timestamp' | 'scenario' | 'transport'> & {
    id?: string;
    transport?: NetworkEventTransport;
    __startTime?: number; // For duration calculation
  };
  requestBody?: unknown;
  responseBody?: unknown;
}

/**
 * Resolve dashboard URL from config (browser-safe, no process.env dynamic lookups).
 */
function resolveNetworkLogDashboardUrl(
  config: Pick<MockifyerConfig, 'networkLog' | 'proxy'>
): string | undefined {
  if (config.networkLog?.enabled === false) return undefined;
  const fromConfig = config.networkLog?.dashboardBaseUrl?.trim();
  if (fromConfig) return fromConfig;
  const fromProxy = config.proxy?.baseUrl?.trim();
  if (fromProxy) return fromProxy;
  return undefined;
}

/**
 * Build dashboard POST URL.
 */
function joinDashboardNetworkEventsUrl(dashboardBaseUrl: string): string {
  const normalizedBase = dashboardBaseUrl.trim().replace(/\/+$/, '');
  return `${normalizedBase}/api/network-events`;
}

/**
 * Resolve the real network fetch (never Mockifyer wrapper).
 */
function getOriginalFetch(): typeof fetch | undefined {
  const stored = (globalThis as { __mockifyer_original_fetch?: typeof fetch })
    .__mockifyer_original_fetch;
  if (typeof stored === 'function') {
    return stored;
  }
  if (typeof globalThis.fetch === 'function') {
    return globalThis.fetch.bind(globalThis);
  }
  return undefined;
}

/**
 * Run after the current response turn so body stringify does not delay the caller.
 * In worker mode (ALS hop context with waitUntil), execute immediately and pass
 * promise to waitUntil so the POST completes before the worker terminates.
 */
function scheduleAfterResponse(task: () => Promise<void> | void): void {
  // Use registered hop context provider (worker ALS with waitUntil)
  const getHopContext = typeof (globalThis as any).__getRegisteredHopContext === 'function'
    ? (globalThis as any).__getRegisteredHopContext
    : null;
  const hopContext = getHopContext?.();
  const waitUntil = hopContext?.executionContext?.waitUntil;
  
  const debug = (globalThis as any).__mockifyer_debug;
  if (debug) {
    console.log('[Mockifyer-NetworkLog] scheduleAfterResponse', {
      hasGetHopContext: !!getHopContext,
      hasHopContext: !!hopContext,
      hasWaitUntil: typeof waitUntil === 'function',
    });
  }
  
  if (typeof waitUntil === 'function') {
    // Worker mode: execute now and pass promise to waitUntil
    if (debug) {
      console.log('[Mockifyer-NetworkLog] Using waitUntil (worker mode)');
    }
    const promise = Promise.resolve(task());
    waitUntil(promise);
    return;
  }
  
  // Browser mode: defer to avoid blocking response
  if (debug) {
    console.log('[Mockifyer-NetworkLog] Using setTimeout (browser mode)');
  }
  const immediate = (globalThis as { setImmediate?: (fn: () => void) => void }).setImmediate;
  if (typeof immediate === 'function') {
    immediate(() => task());
    return;
  }
  setTimeout(() => task(), 0);
}

/**
 * Browser implementation of emitMockifyerNetworkEvent.
 * POSTs to dashboard /api/network-events when dashboardBaseUrl is configured.
 * Fire and forget, swallows errors, inert when no URL.
 */
export function emitMockifyerNetworkEvent(params: EmitMockifyerNetworkEventParams): void {
  scheduleAfterResponse(() => emitMockifyerNetworkEventNow(params));
}

/**
 * Convert a raw body value to a preview string (browser-safe, no spill).
 */
function bodyToPreview(value: unknown, maxBytes: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  let text: string;
  if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = JSON.stringify(value, null, 2);
    } catch {
      text = String(value);
    }
  }
  if (utf8ByteLength(text) <= maxBytes) return text;
  return truncateUtf8(text, maxBytes);
}

function emitMockifyerNetworkEventNow(params: EmitMockifyerNetworkEventParams): Promise<void> | void {
  const dashboardBaseUrl = resolveNetworkLogDashboardUrl(params.config);
  const debug = (params.config.networkLog as any)?.debug;
  
  if (debug) {
    console.log('[Mockifyer-NetworkLog] emitMockifyerNetworkEventNow called', {
      hasDashboardBaseUrl: !!dashboardBaseUrl,
      dashboardBaseUrl,
      source: params.event?.source,
      requestId: params.event?.requestId,
      parentRequestId: params.event?.parentRequestId,
    });
  }
  
  if (!dashboardBaseUrl) return;

  const scenario = params.scenario ?? 'default';
  const captureBodies = params.config.networkLog?.captureBodies === true;
  const inlineBodyBytes = 65536;

  // Calculate duration from stored startTime
  const startTime = (params.event as any).__startTime;
  const durationMs = typeof startTime === 'number' ? Date.now() - startTime : params.event.durationMs;

  const event: NetworkEvent = {
    ...params.event,
    id: params.event.id?.trim() || randomEventId(),
    timestamp: new Date().toISOString(),
    scenario,
    kind: params.event.kind ?? 'network',
    transport: params.event.transport ?? 'fetch',
    sessionId: params.event.sessionId ?? params.sessionId ?? null,
    clientId: params.event.clientId ?? params.clientId ?? null,
    durationMs,
    requestBodyPreview: captureBodies
      ? bodyToPreview(params.requestBody, inlineBodyBytes) ?? params.event.requestBodyPreview
      : params.event.requestBodyPreview,
    responseBodyPreview: captureBodies
      ? bodyToPreview(params.responseBody, inlineBodyBytes) ?? params.event.responseBodyPreview
      : params.event.responseBodyPreview,
  };

  // Remove internal tracking field
  delete (event as any).__startTime;

  const sanitized = sanitizeNetworkEvent(event, {
    captureBodies,
    redactSensitiveHeaders: true,
    extraRedactQueryParams: params.config.networkLog?.extraRedactQueryParams,
    maxEventBytes: NETWORK_LOG_ATLAS_MAX_EVENT_BYTES,
  });

  const url = joinDashboardNetworkEventsUrl(dashboardBaseUrl);
  const body = JSON.stringify({ event: sanitized });

  const fetchFn = getOriginalFetch();
  if (debug) {
    console.log('[Mockifyer-NetworkLog] About to POST to dashboard', {
      url,
      hasFetchFn: !!fetchFn,
      eventId: sanitized.id,
    });
  }
  if (!fetchFn) return;

  // Browsers reject keepalive with bodies over ~64 KiB
  // Check serialized body size and disable keepalive if over 60 KiB threshold
  const bodySizeBytes = new TextEncoder().encode(body).length;
  const useKeepalive = bodySizeBytes < 60 * 1024;

  // Return promise for worker waitUntil, void for browser fire-and-forget
  if (debug) {
    console.log('[Mockifyer-NetworkLog] Creating promise for fetch POST');
  }
  const promise = (async (): Promise<void> => {
    if (debug) {
      console.log('[Mockifyer-NetworkLog] Promise body START');
    }
    try {
      if (debug) {
        console.log('[Mockifyer-NetworkLog] Executing fetch POST');
      }
      await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        keepalive: useKeepalive, // Avoid ERR_ABORTED on page unload, but disable for large bodies
        // No signal - never abort the report POST
      });
      if (debug) {
        console.log('[Mockifyer-NetworkLog] POST completed');
      }
    } catch (err) {
      if (debug) {
        console.error('[Mockifyer-NetworkLog] POST failed:', err);
      }
      // Silently swallow errors - observability must not break app requests
    }
  })();
  
  // Return promise in worker mode (for waitUntil)
  const getHopContext = typeof (globalThis as any).__getRegisteredHopContext === 'function'
    ? (globalThis as any).__getRegisteredHopContext
    : null;
  const hopContext = getHopContext?.();
  if (hopContext?.executionContext?.waitUntil) {
    return promise;
  }
  
  // Browser mode: fire and forget
  void promise;
}
