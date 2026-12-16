import {
  BaseHTTPClient,
  HTTPRequestConfig,
  HTTPResponse,
  logger,
  getActiveInboundClientId,
  getOutboundMockifyerClientIdHeader,
  getOutboundMockifyerDeviceIdHeader,
  MOCKIFYER_CLIENT_ID_HEADER,
  MOCKIFYER_DEVICE_ID_HEADER,
  resolveMockifyerTraceFromHeaders,
  detectStreamKind,
  teeResponseBodyForRecording,
  captureReadableStreamChunks,
  supportsReadableStreamBody,
  type StreamRecordCaps,
} from '@sgedda/mockifyer-core';

function headerContentType(headers: Headers): string | undefined {
  const contentType = headers.get('content-type');
  return contentType ? contentType.toLowerCase() : undefined;
}

/** Native Fetch body types that must not be JSON.stringified (bypass / direct upstream). */
function isNativeFetchBody(value: unknown): value is BodyInit {
  return (
    typeof value === 'string' ||
    (typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams) ||
    (typeof FormData !== 'undefined' && value instanceof FormData) ||
    (typeof Blob !== 'undefined' && value instanceof Blob) ||
    (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) ||
    (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(value))
  );
}

function plainObjectToUrlEncoded(body: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === null) continue;
    params.append(key, String(value));
  }
  return params;
}

/**
 * Build a RequestInit body for direct (non-proxy) fetch.
 * JSON.stringify on URLSearchParams/FormData yields "{}" and corrupts OAuth/uploads on bypass paths.
 */
function buildDirectFetchBody(
  data: unknown,
  method: string,
  headers: Headers
): BodyInit | undefined {
  const upperMethod = method.toUpperCase();
  if (upperMethod === 'GET' || upperMethod === 'HEAD' || data === undefined || data === null) {
    return undefined;
  }

  if (isNativeFetchBody(data)) {
    return data;
  }

  if (
    typeof data === 'object' &&
    !Array.isArray(data) &&
    headerContentType(headers)?.includes('application/x-www-form-urlencoded')
  ) {
    return plainObjectToUrlEncoded(data as Record<string, unknown>);
  }

  return JSON.stringify(data);
}

export class FetchHTTPClient extends BaseHTTPClient<any, HTTPResponse<any>> {
  private baseUrl?: string;
  private defaultHeaders: Record<string, string>;
  private proxyBaseUrl?: string;
  private proxyScenario?: string;
  /** When set, included as `record` on `/api/proxy`. When unset, dashboard per-scenario default applies. */
  private proxyRecordOnMiss?: boolean;
  private proxyRecordResponses: boolean | Array<string | RegExp>;
  private getClientId?: () => string | undefined;
  private getStrictLaneScenario?: () => boolean;
  private getUpstreamTlsInsecure?: () => boolean;
  private getExplicitProxyScenarioContext?: () => boolean;
  private getShouldRecordStreams?: () => boolean;
  private getStreamRecordCaps?: () => StreamRecordCaps;
  private getRequestMatching?: () =>
    | { ignoreQueryParams?: Array<string | RegExp> }
    | undefined;
  private clientIdSnapshot?: string;
  private deviceId?: string;

  constructor(config?: {
    baseUrl?: string;
    defaultHeaders?: Record<string, string>;
    proxy?: {
      baseUrl: string;
      scenario?: string;
      recordOnMiss?: boolean;
      recordResponses?: boolean | Array<string | RegExp>;
      strictLaneScenario?: boolean;
      mirrorRecordedMocksToClient?: boolean;
    };
    clientId?: string;
    getClientId?: () => string | undefined;
    getStrictLaneScenario?: () => boolean;
    getUpstreamTlsInsecure?: () => boolean;
    /** When false, skip `/api/proxy` and call the real URL (devtools-friendly passthrough). */
    getExplicitProxyScenarioContext?: () => boolean;
    /** When true, tee streaming bodies and capture chunk timelines while recording. */
    getShouldRecordStreams?: () => boolean;
    getStreamRecordCaps?: () => StreamRecordCaps;
    /** Live `requestMatching` for dashboard `/api/proxy` mock lookup parity. */
    getRequestMatching?: () =>
      | { ignoreQueryParams?: Array<string | RegExp> }
      | undefined;
    deviceId?: string;
  }) {
    super();
    this.baseUrl = config?.baseUrl;
    this.defaultHeaders = config?.defaultHeaders || {};
    this.proxyBaseUrl = config?.proxy?.baseUrl;
    this.proxyScenario = config?.proxy?.scenario;
    this.proxyRecordOnMiss = config?.proxy?.recordOnMiss;
    this.getRequestMatching = config?.getRequestMatching;
    // Pass recordResponses through (boolean or array) - envelope handles URL matching
    this.proxyRecordResponses = config?.proxy?.recordResponses ?? false;
    this.getClientId = config?.getClientId;
    this.getStrictLaneScenario = config?.getStrictLaneScenario;
    this.getUpstreamTlsInsecure = config?.getUpstreamTlsInsecure;
    this.getExplicitProxyScenarioContext = config?.getExplicitProxyScenarioContext;
    this.getShouldRecordStreams = config?.getShouldRecordStreams;
    this.getStreamRecordCaps = config?.getStreamRecordCaps;
    this.clientIdSnapshot = config?.clientId;
    this.deviceId = config?.deviceId;
  }

  private resolvedClientLane(hopHeaders?: unknown): string | undefined {
    const fromHop = getOutboundMockifyerClientIdHeader(hopHeaders);
    if (fromHop) {
      return fromHop;
    }
    const fromInbound = getActiveInboundClientId();
    if (fromInbound) {
      return fromInbound;
    }
    if (this.getClientId) {
      const v = this.getClientId();
      if (v != null && String(v).trim() !== '') {
        return String(v).trim();
      }
    }
    if (this.clientIdSnapshot != null && String(this.clientIdSnapshot).trim() !== '') {
      return String(this.clientIdSnapshot).trim();
    }
    return undefined;
  }

  protected async performRequest<D = any>(config: HTTPRequestConfig<D>): Promise<HTTPResponse<any>> {
    // Check if this is a mock response (set by Mockifyer interceptor)
    if ((config as any).__mockResponse) {
      return (config as any).__mockResponse;
    }

    const clientNetworkUrl = (config as { __mockifyer_networkUrl?: string }).__mockifyer_networkUrl;
    const clientHandlesUpstream =
      (config as { __mockifyer_clientHandlesUpstream?: boolean }).__mockifyer_clientHandlesUpstream ===
      true;

    // Match / proxy lookup URL (absolute against baseUrl when configured).
    let matchUrl = this.baseUrl ? new URL(config.url || '', this.baseUrl).toString() : config.url;
    // Real network target on miss: original relative URL when same-origin passthrough applies.
    let networkUrl =
      typeof clientNetworkUrl === 'string' && clientNetworkUrl.trim()
        ? clientNetworkUrl.trim()
        : matchUrl;
    if (!matchUrl) {
      throw new Error('URL is required');
    }

    // Handle query parameters (params) - append them to the URL
    if (config.params && Object.keys(config.params).length > 0) {
      try {
        const appendParams = (target: string): string => {
          // Relative targets stay relative (same-origin); absolute use URL API.
          if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(target) || target.startsWith('//')) {
            const urlObj = new URL(target);
            Object.entries(config.params!).forEach(([key, value]) => {
              if (value !== undefined && value !== null) {
                urlObj.searchParams.append(key, String(value));
              }
            });
            return urlObj.toString();
          }
          const hashIndex = target.indexOf('#');
          const hashPart = hashIndex >= 0 ? target.slice(hashIndex) : '';
          const withoutHash = hashIndex >= 0 ? target.slice(0, hashIndex) : target;
          const qIndex = withoutHash.indexOf('?');
          const base = qIndex >= 0 ? withoutHash.slice(0, qIndex) : withoutHash;
          const existing = qIndex >= 0 ? withoutHash.slice(qIndex + 1) : '';
          const params = new URLSearchParams(existing);
          Object.entries(config.params!).forEach(([key, value]) => {
            if (value !== undefined && value !== null) {
              params.append(key, String(value));
            }
          });
          const qs = params.toString();
          return base + (qs ? `?${qs}` : '') + hashPart;
        };
        matchUrl = appendParams(matchUrl);
        networkUrl = appendParams(networkUrl || matchUrl);
      } catch (error) {
        console.error('[FetchHTTPClient] Error adding params to URL:', error);
        throw error;
      }
    }

    const headers = new Headers({
      ...this.defaultHeaders,
      ...config.headers
    });

    const requestConfig: RequestInit = {
      method: config.method || 'GET',
      headers,
      body: buildDirectFetchBody(config.data, config.method || 'GET', headers),
    };
    
    // Use original fetch if available (when global fetch is patched), otherwise use global fetch
    const fetchFn = (this as any)._originalFetch || fetch;
    if (!(this as any)._originalFetch) {
      console.warn('[FetchHTTPClient] _originalFetch not set! This may cause infinite loops if global fetch is patched.');
    }
    
    const lane = this.resolvedClientLane(config.headers);
    const bypassMockifyer =
      (config as any).__mockifyer_bypass === true || (config as any).__mockifyer_skip_save === true;
    const hopRequestId = (config as any).__mockifyer_requestId as string | undefined;
    const hopParentRequestId = (config as any).__mockifyer_parentRequestId as string | undefined;

    const explicitProxyContext = this.getExplicitProxyScenarioContext?.() ?? true;

    if (this.proxyBaseUrl && !bypassMockifyer && explicitProxyContext) {
      const headerRecord: Record<string, string> = {};
      headers.forEach((value, key) => {
        headerRecord[key] = value;
      });
      
      // Dashboard proxy now works in both Node and browser (browser uses fetch, Node uses http)
      const { performDashboardProxyRequest } = require('../core-proxy');
      const proxyResult = await performDashboardProxyRequest({
        proxyBaseUrl: this.proxyBaseUrl,
        url: matchUrl,
        method: String(requestConfig.method || 'GET'),
        headers: headerRecord,
        body: config.data ?? null,
        lane,
        deviceId: this.deviceId,
        requestId: hopRequestId,
        parentRequestId: hopParentRequestId,
        scenario: this.proxyScenario,
        recordOnMiss: this.proxyRecordOnMiss,
        recordResponses: this.proxyRecordResponses,
        strictLaneScenario: this.getStrictLaneScenario?.() ?? true,
        upstreamTlsInsecure: this.getUpstreamTlsInsecure?.() ?? false,
        requestMatching: this.getRequestMatching?.(),
        clientHandlesUpstream,
        config,
        fetchFn,
        logTag: 'Mockifyer-Fetch',
      });

      if (proxyResult?.mockifyerNeedsClientUpstream === true) {
        // Same-origin miss: call the original relative URL; do not re-apply baseUrl.
        const directUrl = networkUrl || matchUrl;
        const response = await fetchFn(directUrl, requestConfig);
        const mapped = await this.mapDirectFetchResponse(response, config);
        if (proxyResult.mockifyerProxyRecording) {
          mapped.mockifyerProxyRecording = proxyResult.mockifyerProxyRecording;
        }
        return mapped;
      }

      return proxyResult;
    }

    if (!bypassMockifyer && lane && !getOutboundMockifyerClientIdHeader(headers)) {
      headers.set(MOCKIFYER_CLIENT_ID_HEADER, lane);
    }
    if (
      !bypassMockifyer &&
      this.deviceId &&
      String(this.deviceId).trim() &&
      !getOutboundMockifyerDeviceIdHeader(headers)
    ) {
      headers.set(MOCKIFYER_DEVICE_ID_HEADER, String(this.deviceId).trim());
    }

    const response = await fetchFn(networkUrl || matchUrl, requestConfig);
    return this.mapDirectFetchResponse(response, config);
  }

  private async mapDirectFetchResponse(
    response: Response,
    config: HTTPRequestConfig
  ): Promise<HTTPResponse<any>> {
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value: string, key: string) => {
      responseHeaders[key] = value;
    });

    const mockifyerTrace = resolveMockifyerTraceFromHeaders(responseHeaders);
    const contentType = response.headers.get('content-type') || '';
    const streamKind = detectStreamKind(response.headers);
    const canStream = supportsReadableStreamBody() && streamKind != null && response.body != null;
    const shouldRecordStreams = this.getShouldRecordStreams?.() === true;

    // Streaming path: pass the live body through without buffering so the caller
    // is not delayed. When recording, tee and capture chunks in the background.
    if (canStream) {
      const caps = this.getStreamRecordCaps?.() ?? {};
      if (shouldRecordStreams) {
        const teed = teeResponseBodyForRecording(response.body);
        if (teed) {
          const recording = captureReadableStreamChunks(teed.record, streamKind, caps);
          return {
            data: teed.live as any,
            status: response.status,
            statusText: response.statusText,
            headers: responseHeaders,
            config,
            mockifyerStreamRecording: recording,
            ...(mockifyerTrace ? { mockifyerTrace } : {}),
          };
        }
        // Tee unavailable — fall through to buffered text() so recording still works.
      } else {
        // Not recording: avoid buffering the live stream for the caller.
        return {
          data: response.body as any,
          status: response.status,
          statusText: response.statusText,
          headers: responseHeaders,
          config,
          ...(mockifyerTrace ? { mockifyerTrace } : {}),
        };
      }
    }

    // Flat path (legacy / React Native without ReadableStream / non-stream responses)
    const rawText = await response.text();
    let data: any = rawText;
    if (contentType.includes('application/json')) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = rawText;
      }
    }

    return {
      data,
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
      config,
      ...(mockifyerTrace ? { mockifyerTrace } : {}),
    };
  }

  /** Update whether `/api/proxy` sends `record` (record-on-miss). */
  setProxyRecordOnMiss(recordOnMiss: boolean | undefined): void {
    this.proxyRecordOnMiss = recordOnMiss;
  }

  /** Update whether `/api/proxy` asks the dashboard to store response bodies. */
  setProxyRecordResponses(recordResponses: boolean): void {
    this.proxyRecordResponses = recordResponses;
  }

  protected getDefaultHeaders(): Record<string, string> {
    return this.defaultHeaders;
  }

  protected getDefaultConfig(): Record<string, any> {
    return {
      baseUrl: this.baseUrl
    };
  }
}
