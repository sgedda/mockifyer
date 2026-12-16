/**
 * Browser implementation of dashboard proxy using fetch API.
 * Matches the Node version's signature but uses fetch instead of http module.
 */

import type { HTTPRequestConfig, HTTPResponse, MockifyerProxyRecordingMeta } from '../types/http-client';
import { MOCKIFYER_CLIENT_ID_HEADER, MOCKIFYER_DEVICE_ID_HEADER } from './activation-mode';
import { buildDashboardProxyEnvelope } from './dashboard-proxy-envelope';
import { joinProxyDashboardApiUrl } from './join-proxy-dashboard-api-url';
import { mapProxyPayloadSourceToNetworkSource } from './inline-trace';
import { resolveMockifyerTraceFromProxyPayload } from './mockifyer-trace';
import { applyRuntimeDateManipulationFromProxyPayload } from './runtime-date-sync';
import type { MockData } from '../types';
import type { ProxySerializedBody } from './proxy-request-body-types';

/** Keep header names inline — do not import request-correlation (Node-only graph). */
const MOCKIFYER_REQUEST_ID_HEADER = 'x-mockifyer-request-id';
const MOCKIFYER_PARENT_REQUEST_ID_HEADER = 'x-mockifyer-parent-request-id';

const MOCKIFYER_ORIGINAL_FETCH_KEY = '__mockifyer_original_fetch';

/**
 * Serialize FormData and URLSearchParams for the proxy envelope.
 * Plain objects and primitives pass through as-is.
 */
async function serializeBodyForProxyEnvelope(body: unknown): Promise<unknown> {
  if (body === undefined || body === null) {
    return body;
  }

  if (typeof body === 'string' || typeof body === 'number' || typeof body === 'boolean') {
    return body;
  }

  // URLSearchParams
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return {
      __mockifyerProxyBody: true,
      kind: 'urlencoded',
      contentType: 'application/x-www-form-urlencoded',
      data: body.toString(),
    } satisfies ProxySerializedBody;
  }

  // FormData
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const params = new URLSearchParams();
    const entries = (body as FormData & {
      entries?: () => IterableIterator<[string, string | Blob]>;
    }).entries?.();

    if (entries) {
      for (const [key, value] of entries) {
        if (typeof value === 'string') {
          params.append(key, value);
        } else if (typeof Blob !== 'undefined' && value instanceof Blob) {
          params.append(key, await value.text());
        } else {
          params.append(key, String(value));
        }
      }
    }

    return {
      __mockifyerProxyBody: true,
      kind: 'urlencoded',
      contentType: 'application/x-www-form-urlencoded',
      data: params.toString(),
    } satisfies ProxySerializedBody;
  }

  // Plain objects and everything else pass through
  return body;
}

/**
 * Resolve unpatched fetch to avoid re-intercepting our own proxy call.
 */
function resolveDashboardProxyFetchFn(fetchFn?: typeof fetch): typeof fetch {
  if (fetchFn) {
    return fetchFn;
  }
  try {
    const g = globalThis as typeof globalThis & { [MOCKIFYER_ORIGINAL_FETCH_KEY]?: typeof fetch };
    if (typeof g[MOCKIFYER_ORIGINAL_FETCH_KEY] === 'function') {
      return g[MOCKIFYER_ORIGINAL_FETCH_KEY]!;
    }
  } catch {
    // ignore
  }
  return fetch;
}

export interface PerformDashboardProxyRequestParams {
  proxyBaseUrl: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  lane: string | undefined;
  deviceId: string | undefined;
  requestId: string | undefined;
  parentRequestId: string | undefined;
  scenario: string | undefined;
  recordOnMiss: boolean | undefined;
  recordResponses: boolean;
  strictLaneScenario: boolean;
  upstreamTlsInsecure: boolean;
  /** Forwarded as `requestMatching` on the proxy body (ignoreQueryParams, etc.). */
  requestMatching?: {
    ignoreQueryParams?: Array<string | RegExp>;
  };
  /**
   * When true, dashboard matches against `url` but does not fetch upstream — the client
   * will call `__mockifyer_networkUrl` (same-origin relative URL) itself.
   */
  clientHandlesUpstream?: boolean;
  config: HTTPRequestConfig;
  fetchFn?: typeof fetch;
  logTag?: string;
}

/**
 * Browser implementation: POST to dashboard /api/proxy via fetch and return HTTPResponse.
 */
export async function performDashboardProxyRequest(
  params: PerformDashboardProxyRequestParams
): Promise<HTTPResponse> {
  const {
    proxyBaseUrl,
    url,
    method,
    headers,
    body,
    lane,
    deviceId,
    requestId,
    parentRequestId,
    scenario,
    recordOnMiss,
    recordResponses,
    strictLaneScenario,
    upstreamTlsInsecure,
    requestMatching,
    clientHandlesUpstream,
    config,
    fetchFn,
  } = params;

  const serializedBody = await serializeBodyForProxyEnvelope(body);
  const proxyUrl = joinProxyDashboardApiUrl(proxyBaseUrl, '/api/proxy');
  const envelope = buildDashboardProxyEnvelope({
    url,
    method,
    headers,
    body: serializedBody,
    lane,
    deviceId,
    requestId,
    parentRequestId,
    scenario,
    recordOnMiss,
    recordResponses,
    strictLaneScenario,
    upstreamTlsInsecure,
    requestMatching,
    clientHandlesUpstream,
  });

  const useFetch = resolveDashboardProxyFetchFn(fetchFn);

  try {
    const response = await useFetch(proxyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(lane ? { [MOCKIFYER_CLIENT_ID_HEADER]: lane } : {}),
        ...(deviceId ? { [MOCKIFYER_DEVICE_ID_HEADER]: deviceId } : {}),
        ...(requestId ? { [MOCKIFYER_REQUEST_ID_HEADER]: requestId } : {}),
        ...(parentRequestId ? { [MOCKIFYER_PARENT_REQUEST_ID_HEADER]: parentRequestId } : {}),
      },
      body: JSON.stringify(envelope),
    });

    if (!response.ok) {
      throw new Error(
        `Dashboard proxy request failed: ${response.status} ${response.statusText}`
      );
    }

    const payload = await response.json();
    applyRuntimeDateManipulationFromProxyPayload(
      payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : undefined
    );

    if (payload && typeof payload === 'object' && payload.needsClientUpstream === true) {
      const scenarioResolution = payload.scenarioResolution as
        | { scenario?: string | null }
        | undefined;
      const scenarioName =
        typeof scenarioResolution?.scenario === 'string' && scenarioResolution.scenario.trim()
          ? scenarioResolution.scenario.trim()
          : undefined;
      const mockifyerProxyRecording =
        payload.recordedToStore === true && payload.storedMock
          ? {
              recordedToStore: true as const,
              storedMock: payload.storedMock as MockData,
              hash: typeof payload.hash === 'string' ? payload.hash : undefined,
              scenarioName,
            }
          : undefined;
      return {
        data: null,
        status: 0,
        statusText: '0',
        headers: {},
        config: {
          ...(config || {}),
          __mockifyer_skip_save: true,
        },
        mockifyerNeedsClientUpstream: true,
        ...(mockifyerProxyRecording ? { mockifyerProxyRecording } : {}),
      };
    }

    const outerProxyHeaders: Record<string, string> = {};
    response.headers.forEach((value: string, key: string) => {
      outerProxyHeaders[key.toLowerCase()] = value;
    });

    const proxyResponseBody = payload.response as
      | { data?: unknown; status?: number; headers?: Record<string, string> }
      | undefined;
    const data = proxyResponseBody?.data;
    const status = proxyResponseBody?.status ?? 200;
    const responseHeaders: Record<string, string> = { ...(proxyResponseBody?.headers ?? {}) };

    const networkSource = mapProxyPayloadSourceToNetworkSource(
      typeof payload?.source === 'string' ? payload.source : undefined
    );
    if (networkSource === 'mock-hit') {
      responseHeaders['x-mockifyer'] = 'true';
    }

    const mockifyerTrace = resolveMockifyerTraceFromProxyPayload(
      payload,
      outerProxyHeaders,
      responseHeaders
    );

    const responseConfig: HTTPRequestConfig = {
      ...(config || {}),
      __mockifyer_skip_save: true,
    };

    const adoptedRequestId = mockifyerTrace?.requestId ?? requestId;
    const adoptedParentRequestId =
      mockifyerTrace != null ? mockifyerTrace.parentRequestId : parentRequestId;
    if (adoptedRequestId) {
      (responseConfig as any).__mockifyer_requestId = adoptedRequestId;
    }
    if (adoptedParentRequestId) {
      (responseConfig as any).__mockifyer_parentRequestId = adoptedParentRequestId;
    } else {
      delete (responseConfig as any).__mockifyer_parentRequestId;
    }

    const scenarioResolution = payload?.scenarioResolution as { scenario?: string | null } | undefined;
    const scenarioName =
      typeof scenarioResolution?.scenario === 'string' && scenarioResolution.scenario.trim()
        ? scenarioResolution.scenario.trim()
        : undefined;

    const mockifyerProxyRecording =
      payload?.recordedToStore === true && payload?.storedMock
        ? {
            recordedToStore: true as const,
            storedMock: payload.storedMock as MockData,
            hash: typeof payload.hash === 'string' ? payload.hash : undefined,
            scenarioName,
          }
        : undefined;

    const effectiveTrace =
      mockifyerTrace ??
      (adoptedRequestId
        ? adoptedParentRequestId
          ? { requestId: adoptedRequestId, parentRequestId: adoptedParentRequestId }
          : { requestId: adoptedRequestId }
        : undefined);

    return {
      data,
      status,
      statusText: String(status),
      headers: responseHeaders,
      config: responseConfig,
      mockifyerProxyRecording,
      ...(effectiveTrace ? { mockifyerTrace: effectiveTrace } : {}),
    };
  } catch (error) {
    throw new Error(
      `[Mockifyer Browser Proxy] ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}
