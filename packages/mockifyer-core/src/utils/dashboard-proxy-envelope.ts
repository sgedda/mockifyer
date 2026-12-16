import type { ProxyRequestMatching } from './proxy-request-matching';
import { buildProxyRequestMatching } from './proxy-request-matching';

export function buildDashboardProxyEnvelope(params: {
  url: string;
  method: string;
  lane: string | undefined;
  deviceId: string | undefined;
  requestId: string | undefined;
  parentRequestId: string | undefined;
  /** Inbound hop that owns `parentRequestId` — dashboard upserts a real catalog row if missing. */
  parentHop?: { method: string; url: string; data?: unknown } | undefined;
  headers: Record<string, string>;
  body: unknown;
  scenario: string | undefined;
  recordOnMiss: boolean | undefined;
  recordResponses: boolean | Array<string | RegExp>;
  strictLaneScenario: boolean;
  upstreamTlsInsecure: boolean;
  /**
   * Client request-matching options (e.g. `ignoreQueryParams`) so dashboard mock lookup
   * matches local memory/filesystem providers. Optional / absent → exact URL hash (legacy).
   */
  requestMatching?: {
    ignoreQueryParams?: Array<string | RegExp>;
  };
  /**
   * Pre-serialized {@link ProxyRequestMatching}. When set, used as-is (takes precedence over
   * {@link requestMatching} for the envelope field).
   */
  proxyRequestMatching?: ProxyRequestMatching;
  /**
   * When true, dashboard looks up mocks against `url` but does **not** fetch upstream on miss /
   * passthrough. The client will call the real (usually same-origin relative) URL itself.
   * Distinct from offline `allowUpstream: false` (412): returns `needsClientUpstream` instead.
   */
  clientHandlesUpstream?: boolean;
}): Record<string, unknown> {
  const {
    url,
    method,
    lane,
    deviceId,
    requestId,
    parentRequestId,
    parentHop,
    headers,
    body,
    scenario,
    recordOnMiss,
    recordResponses,
    strictLaneScenario,
    upstreamTlsInsecure,
    requestMatching,
    proxyRequestMatching,
    clientHandlesUpstream,
  } = params;
  
  // Resolve recordResponses to boolean for the proxy envelope using URL-aware matching
  let resolvedRecordResponses: boolean;
  if (typeof recordResponses === 'boolean') {
    resolvedRecordResponses = recordResponses;
  } else {
    // Array of patterns - check if URL matches
    const { shouldRecordResponseForUrl } = require('./record-responses-matcher');
    resolvedRecordResponses = shouldRecordResponseForUrl(url, recordResponses);
  }
  
  const trimmedScenario =
    typeof scenario === 'string' && scenario.trim() ? scenario.trim() : undefined;
  const envelope: Record<string, unknown> = {
    url,
    method,
    clientId: lane,
    deviceId,
    requestId,
    parentRequestId,
    headers,
    body,
    scenario: trimmedScenario,
    // SDK only puts scenario on the envelope when the caller opted in (proxyScenario /
    // MOCKIFYER_SCENARIO / launch scenario). Signal that so a mapped lane does not win.
    ...(trimmedScenario ? { clientBodyScenarioOverride: true } : {}),
    recordResponses: resolvedRecordResponses,
    strictLaneScenario,
    upstreamTlsInsecure,
  };
  if (parentHop?.url?.trim() && parentRequestId) {
    envelope.parentHop = {
      method: parentHop.method?.trim() ? parentHop.method.trim().toUpperCase() : 'GET',
      url: parentHop.url.trim(),
      ...(parentHop.data !== undefined ? { data: parentHop.data } : {}),
    };
  }
  if (typeof recordOnMiss === 'boolean') {
    envelope.record = recordOnMiss;
  }
  const matching =
    proxyRequestMatching ??
    buildProxyRequestMatching({
      ignoreQueryParams: requestMatching?.ignoreQueryParams,
    });
  if (matching) {
    envelope.requestMatching = matching;
  }
  if (clientHandlesUpstream === true) {
    envelope.clientHandlesUpstream = true;
  }
  return envelope;
}
