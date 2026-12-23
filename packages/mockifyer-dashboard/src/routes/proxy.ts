import express, { Request, Response } from 'express';
import { getDashboardContext, resolveRedisDiskMirrorOptions } from '../utils/dashboard-context';
import { createDashboardMockStore } from '../utils/create-dashboard-mock-store';
import { supportsDashboardProxy } from '../utils/dashboard-provider';
import { RedisMockStore } from '../utils/redis-mock-store';
import {
  findMockOnDiskByRequestHash,
  findMockOnDiskWithMatchingConfig,
  mirrorRecordedMockToDisk,
  mirroredMockRelativePath,
} from '../utils/redis-disk-mirror';
import {
  generateRequestKey,
  getCurrentDate,
  resolveExplicitDateManipulation,
  MOCKIFYER_CLIENT_ID_HEADER,
  MOCKIFYER_REQUEST_ID_HEADER,
  prepareMockResponseBody,
  parseRecordingExclusionsEnv,
  shouldExcludeRecording,
  mockShouldServeStoredBody,
  buildClientResponseFromLiveCapture,
  buildMockDataAfterLiveCapture,
  resolveShouldPersistLiveCapture,
  resolveMockReplayMode,
  mockRequiresUpstreamFetch,
  resolveRecordNewMocksAsPassthrough,
  resolveRefreshPassthroughRecordings,
  applyRecordingPassthroughFlag,
  buildRequestOnlyMockData,
  applyCapturedResponse,
  mockHasCapturableResponse,
  resolveRecordResponsesForRequest,
  resolveAllowUpstreamForRequest,
  toNetworkLogBodyPreview,
  buildProxyUpstreamBodyInit,
  normalizeProxyBodyForRequestKey,
  resolveProxyUpstreamTlsInsecureForRequest,
  createServeTimePoolResponseLoader,
  isMockifyerDashboardPlumbingApiUrl,
  ensureOverrideGroupRuntimeForScenarioPath,
  resolveOverrideGroupIdForServe,
  MOCKIFYER_OVERRIDE_GROUP_HEADER,
  getScenarioFolderPath,
  parseProxyRequestMatching,
  type MockData,
} from '@sgedda/mockifyer-core';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { wrapProxyUpstreamFetchError } from '../utils/proxy-upstream-error';
import { fetchProxyUpstreamAndReadTextGuarded } from '../utils/proxy-upstream-fetch';
import { shouldWriteNewProxyRecording } from '../utils/proxy-record-existing';
import { rewriteEmulatorLoopbackUrl } from '../utils/rewrite-emulator-loopback-url';
import {
  proxyUpstreamBlockedErrorMessage,
  resolveProxyUpstreamGuardOptions,
  type ProxyUpstreamGuardResult,
} from '../utils/proxy-upstream-guard';
import { loadMergedOverrideGroupState } from '../utils/override-group-persist';
import {
  appendProxyNetworkEvent,
  applyProxyCorrelationToMockData,
  applyUpstreamRequestCorrelationHeaders,
  closeProxyNetworkLog,
  copyProxyUpstreamHeadersWithoutHopIds,
  openProxyNetworkLog,
  resolveNetworkLogScenario,
  resolveProxyInboundCorrelation,
  resolveProxyTraceIds,
  resolveProxyHopIdentity,
  resolveCatalogHopIdentity,
  readLatestRowForCallerMerge,
  proxyNetworkElapsedMs,
  applyHopIdentityToProxyLog,
} from '../utils/proxy-network-log';
import {
  resolveInboundParentRequestIdForChild,
} from '../utils/inbound-parent-record-store';
import { toPersistedRequestHeaders, toRecordStringHeaders } from '../utils/proxy-recording-privacy';
import { shouldWriteProxyRecordOnMiss } from '../utils/proxy-recording';

const router = express.Router();

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function deriveFallbackDeviceId(req: Request): string | undefined {
  const ip = req.ip || '';
  const ua = typeof req.header('user-agent') === 'string' ? String(req.header('user-agent')) : '';
  const raw = `${ip}|${ua}`.trim();
  if (!raw || raw === '|') return undefined;
  return `derived:${sha256Hex(raw).slice(0, 16)}`;
}

function parseProxyParentHop(body: unknown): {
  method: string;
  url: string;
  data?: unknown;
} | undefined {
  const raw = (body as { parentHop?: unknown } | null | undefined)?.parentHop;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const hop = raw as { method?: unknown; url?: unknown; data?: unknown };
  const url = typeof hop.url === 'string' ? hop.url.trim() : '';
  if (!url) {
    return undefined;
  }
  const method =
    typeof hop.method === 'string' && hop.method.trim() ? hop.method.trim().toUpperCase() : 'GET';
  return {
    method,
    url,
    ...(hop.data !== undefined ? { data: hop.data } : {}),
  };
}

function proxyNetworkBodyFields(requestBody?: unknown, responseBody?: unknown): {
  requestBodyPreview?: string;
  responseBodyPreview?: string;
} {
  const requestBodyPreview = toNetworkLogBodyPreview(requestBody);
  const responseBodyPreview = toNetworkLogBodyPreview(responseBody);
  return {
    ...(requestBodyPreview ? { requestBodyPreview } : {}),
    ...(responseBodyPreview ? { responseBodyPreview } : {}),
  };
}

function proxyTraceResponseFields(
  res: Response,
  networkLogCtx: Awaited<ReturnType<typeof openProxyNetworkLog>>,
  inbound: ReturnType<typeof resolveProxyInboundCorrelation>
): Record<string, string | null> {
  const trace = resolveProxyTraceIds(networkLogCtx, inbound);
  if (trace.requestId) {
    res.setHeader(MOCKIFYER_REQUEST_ID_HEADER, trace.requestId);
  }
  return trace;
}

function sendProxyUpstreamBlocked(
  res: Response,
  args: {
    block: ProxyUpstreamGuardResult;
    hash: string;
    clientId?: string;
    deviceId?: string;
    scenarioResolution?: unknown;
    logNetworkEvent: (partial: Parameters<typeof appendProxyNetworkEvent>[1]) => void;
    upperMethod: string;
    url: string;
    headers: unknown;
    body: unknown;
  }
): Response {
  const error = proxyUpstreamBlockedErrorMessage(args.block);
  args.logNetworkEvent({
    method: args.upperMethod,
    url: args.url,
    clientId: args.clientId || null,
    deviceId: args.deviceId || null,
    source: 'blocked',
    status: 403,
    requestHash: args.hash,
    requestHeaders: toRecordStringHeaders(args.headers),
    ...proxyNetworkBodyFields(args.body),
    errorMessage: error,
  });
  return res.status(403).json({
    proxied: false,
    source: 'blocked',
    reason: args.block.reason,
    hash: args.hash,
    clientId: args.clientId || null,
    deviceId: args.deviceId || null,
    error,
    ...(args.scenarioResolution !== undefined
      ? { scenarioResolution: args.scenarioResolution }
      : {}),
    ...(args.block.hostname ? { blockedHost: args.block.hostname } : {}),
  });
}

router.post('/', async (req: Request, res: Response) => {
  const { mockDataPath, config } = getDashboardContext(req);
  const debugProxy = process.env.MOCKIFYER_PROXY_DEBUG === 'true';
  const proxyUpstreamGuard = resolveProxyUpstreamGuardOptions({
    demoMode: config.demoMode === true,
    proxyAllowedHosts: config.proxyAllowedHosts,
  });

  if (!supportsDashboardProxy(config.provider)) {
    return res.status(400).json({ error: "Proxy requires dashboard provider 'redis' or 'sqlite'." });
  }

  const {
    url: rawUrl,
    method,
    headers,
    body,
    scenario,
    record,
    recordResponses: recordResponsesFromBody,
    allowUpstream,
    clientHandlesUpstream: clientHandlesUpstreamFromBody,
    clientId: clientIdFromBody,
    deviceId: deviceIdFromBody,
    strictLaneScenario: strictLaneScenarioFromBody,
    overrideGroup: overrideGroupFromBody,
  } = req.body || {};
  const clientHandlesUpstream = clientHandlesUpstreamFromBody === true;
  const parentHopFromBody = parseProxyParentHop(req.body);
  const requestStrictLane =
    typeof strictLaneScenarioFromBody === 'boolean' ? strictLaneScenarioFromBody : undefined;
  const upstreamTlsInsecure = resolveProxyUpstreamTlsInsecureForRequest();
  const clientIdFromHeader =
    typeof req.header('x-mockifyer-client-id') === 'string' ? String(req.header('x-mockifyer-client-id')) : undefined;
  const clientId = typeof clientIdFromBody === 'string' && clientIdFromBody.trim()
    ? clientIdFromBody.trim()
    : (clientIdFromHeader && clientIdFromHeader.trim() ? clientIdFromHeader.trim() : undefined);
  const overrideGroupFromHeader =
    typeof req.header(MOCKIFYER_OVERRIDE_GROUP_HEADER) === 'string'
      ? String(req.header(MOCKIFYER_OVERRIDE_GROUP_HEADER)).trim()
      : '';
  const explicitOverrideGroup =
    typeof overrideGroupFromBody === 'string' && overrideGroupFromBody.trim()
      ? overrideGroupFromBody.trim()
      : overrideGroupFromHeader || null;
  const deviceIdFromHeader =
    typeof req.header('x-mockifyer-device-id') === 'string' ? String(req.header('x-mockifyer-device-id')) : undefined;
  const deviceId =
    typeof deviceIdFromBody === 'string' && deviceIdFromBody.trim()
      ? deviceIdFromBody.trim()
      : deviceIdFromHeader && deviceIdFromHeader.trim()
        ? deviceIdFromHeader.trim()
        : deriveFallbackDeviceId(req);
  if (!rawUrl || typeof rawUrl !== 'string') return res.status(400).json({ error: 'url is required' });
  const url = rewriteEmulatorLoopbackUrl(rawUrl);
  if (debugProxy && url !== rawUrl) {
    console.log(`[ProxyRoute] rewrote emulator loopback host: ${rawUrl} → ${url}`);
  }

  const inboundCorrelation = resolveProxyInboundCorrelation(req, req.body);
  const upperMethod = String(method || 'GET').toUpperCase();
  // Provisional identity for the network log only — do not register yet so a later
  // stored-id adopt does not leave the fresh client mint as a second owner of this URL.
  let hopIdentity = resolveProxyHopIdentity(inboundCorrelation, upperMethod, url, undefined, {
    register: false,
  });
  const bodyScenario = typeof scenario === 'string' && scenario.trim() ? scenario.trim() : undefined;
  const clientBodyScenarioOverride =
    req.body?.clientBodyScenarioOverride === true ||
    req.body?.clientBodyScenarioOverride === 'true' ||
    req.body?.clientBodyScenarioOverride === 1;

  const normalizedRequestBody = normalizeProxyBodyForRequestKey(body);
  const proxyRequestMatching = parseProxyRequestMatching(req.body?.requestMatching);
  const matchingConfig = proxyRequestMatching?.ignoreQueryParams?.length
    ? { ignoreQueryParams: proxyRequestMatching.ignoreQueryParams }
    : undefined;

  const storedRequest = {
    method: upperMethod,
    url,
    headers: toRecordStringHeaders(headers),
    data: normalizedRequestBody,
    queryParams: undefined as any,
  };

  const requestKey = generateRequestKey(storedRequest as any, matchingConfig);
  const hash = sha256Hex(requestKey);

  const store = createDashboardMockStore(config, mockDataPath);

  const redisDisk = resolveRedisDiskMirrorOptions(config);
  let networkLogCtx: Awaited<ReturnType<typeof openProxyNetworkLog>> = null;
  /** Bookkeeping and network-log writes the response does not wait on; settled in `finally`. */
  const backgroundWork: Array<Promise<unknown>> = [];
  const runInBackground = (work: Promise<unknown>): void => {
    backgroundWork.push(work.catch(() => undefined));
  };
  const logNetworkEvent = (partial: Parameters<typeof appendProxyNetworkEvent>[1]): void => {
    runInBackground(
      appendProxyNetworkEvent(networkLogCtx, {
        ...partial,
        durationMs: partial.durationMs ?? proxyNetworkElapsedMs(networkLogCtx),
      })
    );
  };

  let resolvedScenarioName: string | undefined;
  let effectiveRecord: boolean | undefined;
  let mock: any = null;
  let catalogHopIdentityPromise: Promise<any> | undefined;

  try {
    if (clientId) {
      runInBackground(store.recordLaneSeen(clientId));
      const laneTtl =
        typeof config.clientLaneTtlSec === 'number' && config.clientLaneTtlSec > 0
          ? config.clientLaneTtlSec
          : 0;
      if (laneTtl > 0) {
        runInBackground(store.touchLaneScenarioTtl(clientId, laneTtl));
      }
    }
    if (clientId && deviceId) runInBackground(store.recordLaneDeviceSeen(clientId, deviceId));

    const resolution = await store.resolveProxyScenario(bodyScenario, clientId, {
      strictLaneScenario: requestStrictLane,
      clientBodyScenarioOverride,
    });

    if (resolution.scenario !== null) {
      runInBackground(
        store.recordProxyEffectiveObservation({
          clientId: clientId || null,
          deviceId: deviceId || null,
          effectiveScenario: resolution.scenario,
          resolutionSource: resolution.resolutionSource,
          clientBodyScenarioOverride: resolution.hadBodyScenarioOverride,
        })
      );
    }

    if (resolution.scenario === null) {
      const logScenario = resolveNetworkLogScenario(mockDataPath, null, bodyScenario);
      networkLogCtx = await openProxyNetworkLog(mockDataPath, config, logScenario, hopIdentity);

      // relativeUrlPassthrough: 'same-origin'. An unmapped strict lane has no scenario to
      // serve, and the match URL is the virtual host (often production). Fetching it here
      // bypasses clientHandlesUpstream — the browser never gets to call the page origin,
      // and an allow-listed host receives the visitor's request. Defer before any upstream.
      if (clientHandlesUpstream) {
        if (debugProxy) {
          console.log(
            `[ProxyRoute] client-upstream defer (strict lane unresolved): ${upperMethod} ${url} (lane=${clientId || '—'})`
          );
        }
        logNetworkEvent({
          method: upperMethod,
          url,
          clientId: clientId || null,
          deviceId: deviceId || null,
          source: 'mock-miss',
          status: 0,
          requestHash: hash,
          requestHeaders: toRecordStringHeaders(headers),
          ...proxyNetworkBodyFields(body),
          errorMessage: 'Upstream deferred to client (relativeUrlPassthrough: same-origin)',
        });
        return res.json({
          proxied: false,
          source: 'client-upstream',
          needsClientUpstream: true,
          hash,
          clientId: clientId || null,
          deviceId: deviceId || null,
          scenarioResolution: resolution,
          recordedToStore: false,
          ...proxyTraceResponseFields(res, networkLogCtx, hopIdentity),
        });
      }

      const effectiveAllowUpstream = typeof allowUpstream === 'boolean' ? allowUpstream : true;
      if (debugProxy) {
        console.log(
          `[ProxyRoute] strict lane unresolved — upstream passthrough (no mocks): ${upperMethod} ${url} (lane=${clientId || '—'})`
        );
      }
      if (!effectiveAllowUpstream) {
        logNetworkEvent({
          method: upperMethod,
          url,
          clientId: clientId || null,
          deviceId: deviceId || null,
          source: 'blocked',
          status: 412,
          requestHash: hash,
          requestHeaders: toRecordStringHeaders(headers),
          ...proxyNetworkBodyFields(body),
          errorMessage: 'Strict lane scenario mode requires a dashboard mapping for this clientId.',
        });
        return res.status(412).json({
          proxied: false,
          source: 'blocked_strict_lane',
          hash,
          clientId: clientId || null,
          deviceId: deviceId || null,
          error: 'Strict lane scenario mode requires a dashboard mapping for this clientId.',
        });
      }
      const clientHeaderRecord = toRecordStringHeaders(headers);
      const upstreamHeaders = new Headers();
      copyProxyUpstreamHeadersWithoutHopIds(upstreamHeaders, clientHeaderRecord);
      if (clientId) {
        upstreamHeaders.set(MOCKIFYER_CLIENT_ID_HEADER, clientId);
      }

      const upstreamBody = buildProxyUpstreamBodyInit(body, clientHeaderRecord, upperMethod);
      const init: RequestInit = {
        method: upperMethod,
        headers: upstreamHeaders,
      };
      copyProxyUpstreamHeadersWithoutHopIds(upstreamHeaders, upstreamBody.headers);
      // Hop identity must win over any client/body header bag (always-refresh adopts stored id).
      applyUpstreamRequestCorrelationHeaders(upstreamHeaders, networkLogCtx ?? hopIdentity);
      if (upstreamBody.body !== undefined) {
        init.body = upstreamBody.body as RequestInit['body'];
      }

      const guarded = await fetchProxyUpstreamAndReadTextGuarded(
        url,
        init,
        upstreamTlsInsecure,
        proxyUpstreamGuard
      );
      if (!guarded.ok) {
        return sendProxyUpstreamBlocked(res, {
          block: guarded.block,
          hash,
          clientId,
          deviceId,
          scenarioResolution: resolution,
          logNetworkEvent,
          upperMethod,
          url,
          headers,
          body,
        });
      }
      const { response: upstreamRes, rawText } = guarded;
      const contentType = upstreamRes.headers.get('content-type') || '';

      let data: any = rawText;
      if (contentType.includes('application/json')) {
        try {
          data = JSON.parse(rawText);
        } catch {
          data = rawText;
        }
      }

      const responseHeaders: Record<string, string> = {};
      upstreamRes.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });

      const response = {
        status: upstreamRes.status,
        data,
        headers: responseHeaders,
      };

      logNetworkEvent({
        method: upperMethod,
        url,
        clientId: clientId || null,
        deviceId: deviceId || null,
        source: 'upstream',
        status: upstreamRes.status,
        requestHash: hash,
        requestHeaders: clientHeaderRecord,
        responseHeaders,
        ...proxyNetworkBodyFields(normalizedRequestBody, data),
      });
      return res.json({
        proxied: true,
        source: 'upstream_strict_lane_unresolved',
        hash,
        clientId: clientId || null,
        deviceId: deviceId || null,
        scenarioResolution: resolution,
        response,
        ...proxyTraceResponseFields(res, networkLogCtx, hopIdentity),
      });
    }

    resolvedScenarioName = resolution.scenario;
    networkLogCtx = await openProxyNetworkLog(mockDataPath, config, resolvedScenarioName, hopIdentity);

    const scenarioPath = getScenarioFolderPath(mockDataPath, resolvedScenarioName);
    const [proxyConfig, redisDateDoc, laneDateDoc, storedMock, laneOverrideGroup, mergedGroups, pathRules] =
      await Promise.all([
        store.getProxyConfig(resolvedScenarioName),
        store.getDateConfig(resolvedScenarioName),
        clientId ? store.getLaneDateConfig(clientId).catch(() => null) : null,
        store.getByHashInScenario(hash, resolvedScenarioName),
        clientId ? store.getLaneOverrideGroup(clientId).catch(() => null) : null,
        loadMergedOverrideGroupState(store, resolvedScenarioName, scenarioPath),
        store.getDomainPathRules(resolvedScenarioName),
      ]);
    effectiveRecord = typeof record === 'boolean' ? record : proxyConfig?.recordOnMiss ?? true;
    // Hosted demo: never persist new mocks from visitor traffic.
    if (config.demoMode === true) {
      effectiveRecord = false;
    }
    const proxyRecordingExclusions = parseRecordingExclusionsEnv();
    if (
      effectiveRecord &&
      typeof url === 'string' &&
      (isMockifyerDashboardPlumbingApiUrl(url) ||
        (proxyRecordingExclusions.length > 0 && shouldExcludeRecording(url, proxyRecordingExclusions)))
    ) {
      effectiveRecord = false;
    }
    const explicitManipulation = resolveExplicitDateManipulation({
      laneManipulation: laneDateDoc?.dateManipulation ?? null,
      scenarioDateDoc: redisDateDoc,
      scenario: resolvedScenarioName,
    });
    const getNow = () =>
      getCurrentDate({
        mockDataPath,
        scenario: resolvedScenarioName,
        explicitManipulation,
      });
    const proxyDateFields = { dateManipulation: explicitManipulation };

    mock = storedMock;
    let mockSource: 'redis' | 'disk' = 'redis';
    let mockFilename = mirroredMockRelativePath(hash);
    /** When ignore-list scan finds a fixture, prefer that fixture's stored hash for logs/filenames. */
    let matchedHash = hash;

    const overrideGroupHydrate = {
      clientId,
      explicitGroupId: explicitOverrideGroup,
      laneGroupId: laneOverrideGroup,
      groups: mergedGroups.groups,
      defaultGroupId: mergedGroups.defaultGroup,
    };
    const overrideGroupId = resolveOverrideGroupIdForServe(scenarioPath, overrideGroupHydrate);
    ensureOverrideGroupRuntimeForScenarioPath(scenarioPath, overrideGroupHydrate);

    // Exact hash can miss when the client ignores query params that were present when the mock
    // was recorded (different lat/lon, utm_*, etc.). Scan with the same matching config as local providers.
    if (!mock && matchingConfig) {
      const configHit = await store.findExactMatchWithConfigInScenario(
        requestKey,
        resolvedScenarioName,
        matchingConfig
      );
      if (configHit) {
        mock = configHit.mockData;
        matchedHash = configHit.hash;
        mockFilename = mirroredMockRelativePath(matchedHash);
        mockSource = 'redis';
      }
    }

    if (!mock && redisDisk.readFallback) {
      const diskHit = findMockOnDiskByRequestHash(mockDataPath, resolvedScenarioName, hash);
      if (diskHit) {
        mock = diskHit.mockData;
        mockFilename = diskHit.filename;
        mockSource = 'disk';
      } else if (matchingConfig) {
        const diskConfigHit = findMockOnDiskWithMatchingConfig(
          mockDataPath,
          resolvedScenarioName,
          requestKey,
          matchingConfig
        );
        if (diskConfigHit) {
          mock = diskConfigHit.mockData;
          mockFilename = diskConfigHit.filename;
          matchedHash = diskConfigHit.hash;
          mockSource = 'disk';
        }
      }
    }

    // Live ids stay per call (network log, upstream headers, trace to the client); the stored
    // row keeps its own requestId and children heal onto it via the proxied URL.
    hopIdentity = resolveProxyHopIdentity(inboundCorrelation, upperMethod, url, mock?.requestId);
    const liveHopIdentity = hopIdentity;
    // Only recordings need the healed parent id; a mock hit responds without waiting on the lookup.
    catalogHopIdentityPromise = resolveInboundParentRequestIdForChild(
      store,
      resolvedScenarioName,
      liveHopIdentity.parentRequestId,
      parentHopFromBody,
      debugProxy
    ).then((resolvedParentId) => resolveCatalogHopIdentity(liveHopIdentity, resolvedParentId));
    runInBackground(catalogHopIdentityPromise);
    applyHopIdentityToProxyLog(networkLogCtx, hopIdentity);

    const recordResolution = resolveRecordResponsesForRequest({
      url,
      pathRules,
      fromBody: typeof recordResponsesFromBody === 'boolean' ? recordResponsesFromBody : undefined,
      fromScenario: proxyConfig?.recordResponses,
    });
    const allowResolution = resolveAllowUpstreamForRequest({
      url,
      pathRules,
      fromBody: typeof allowUpstream === 'boolean' ? allowUpstream : undefined,
      fromScenario: proxyConfig?.allowUpstream,
    });
    const effectiveAllowUpstream = allowResolution.allowUpstream;

    if (mock && mockShouldServeStoredBody(mock as MockData)) {
      const { responseDelayMs } = mock as MockData;
      if (responseDelayMs && responseDelayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, responseDelayMs));
      }
      const sanitizedMock: any =
        (mock as any).responseDateOverrides && Array.isArray((mock as any).responseDateOverrides)
          ? {
              ...(mock as any),
              responseDateOverrides: (mock as any).responseDateOverrides.map((o: any) =>
                o && typeof o === 'object' && o.base === 'response' ? { ...o, base: 'now' } : o
              ),
            }
          : (mock as any);
      const responseWithOverrides = {
        ...mock.response,
        status: (mock as any).statusOverride ?? mock.response?.status ?? 200,
        data: prepareMockResponseBody(sanitizedMock as MockData, getNow, {
          loadPoolResponse: createServeTimePoolResponseLoader({
            mockDataPath,
            nodeFs: fs,
            joinPath: path.join.bind(path),
          }),
          filename: mockFilename,
          scenarioPath,
          overrideGroupId,
        }),
      };
      if (debugProxy) {
        console.log(
          mockSource === 'disk'
            ? `[ProxyRoute] disk fallback hit: ${upperMethod} ${url} (hash=${hash.slice(0, 8)}…) (lane=${clientId || '—'})`
            : `[ProxyRoute] redis hit: ${upperMethod} ${url} (hash=${hash.slice(0, 8)}…) (lane=${clientId || '—'})`
        );
      }
      logNetworkEvent({
        method: upperMethod,
        url,
        clientId: clientId || null,
        deviceId: deviceId || null,
        source: 'mock-hit',
        status: responseWithOverrides.status,
        requestHash: hash,
        requestHeaders: toRecordStringHeaders(headers),
        responseHeaders: mock.response?.headers as Record<string, string> | undefined,
        ...proxyNetworkBodyFields(body, responseWithOverrides.data),
      });
      return res.json({
        proxied: false,
        source: mockSource,
        hash,
        clientId: clientId || null,
        deviceId: deviceId || null,
        response: responseWithOverrides,
        scenarioResolution: resolution,
        ...proxyDateFields,
        ...proxyTraceResponseFields(res, networkLogCtx, hopIdentity),
      });
    }
    const shouldPersistLiveCapture = mock
      ? resolveShouldPersistLiveCapture(mock as MockData, {})
      : false;
    // Passthrough / refresh modes may still return the live body to this caller.
    // Demo mode must not write that body back over the shared catalog.
    const persistLiveCapture = shouldPersistLiveCapture && config.demoMode !== true;
    const refreshPassthrough = resolveRefreshPassthroughRecordings({});
    const existingSnapshot = mock != null && mockHasCapturableResponse(mock as MockData);
    if (
      mock &&
      existingSnapshot &&
      resolveMockReplayMode(mock as MockData) === 'passthrough' &&
      !refreshPassthrough &&
      !shouldPersistLiveCapture
    ) {
      effectiveRecord = false;
      if (debugProxy) {
        console.log(
          `[ProxyRoute] forced passthrough (alwaysUseRealApi): ${upperMethod} ${url} (hash=${hash.slice(0, 8)}…) (lane=${clientId || '—'})`
        );
      }
    }

    const mockNeedsUpstream = !mock || mockRequiresUpstreamFetch(mock as MockData);
    // recordResponses can turn recording back on after the demo gate above.
    // Hosted demo must stay read-only even when the client, a path rule, or the
    // scenario proxy config asks to store response bodies.
    if (
      config.demoMode !== true &&
      recordResolution.recordResponses &&
      mockNeedsUpstream &&
      shouldWriteNewProxyRecording(mock as MockData | null)
    ) {
      effectiveRecord = true;
    }

    // relativeUrlPassthrough: 'same-origin' — client match key is the virtual base URL, but
    // the browser must fetch the original relative URL itself. Do not upstream the remote host
    // (MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS / production). Still record request-only stubs.
    if (clientHandlesUpstream && mockNeedsUpstream) {
      let storedMockForClient: MockData | null = null;
      if (
        effectiveRecord === true &&
        shouldWriteNewProxyRecording(mock as MockData | null) &&
        shouldWriteProxyRecordOnMiss(effectiveRecord, false)
      ) {
        const scenarioLocked = await store.isScenarioLocked(resolvedScenarioName);
        if (!scenarioLocked) {
          const requestPayload = {
            method: upperMethod,
            url,
            headers: toPersistedRequestHeaders(headers),
            data: normalizedRequestBody,
            queryParams: {},
          };
          storedMockForClient = buildRequestOnlyMockData(requestPayload as MockData['request'], {
            alwaysUseRealApi: true,
          });
          const latestRow = await readLatestRowForCallerMerge(
            store,
            hash,
            resolvedScenarioName,
            mock as MockData | null
          );
          applyProxyCorrelationToMockData(
            storedMockForClient,
            networkLogCtx,
            hopIdentity,
            await catalogHopIdentityPromise,
            latestRow
          );
          const wrote = await store.setByHashInScenario(
            hash,
            storedMockForClient,
            resolvedScenarioName
          );
          if (wrote && redisDisk.mirrorWrites) {
            try {
              mirrorRecordedMockToDisk({
                mockDataPath,
                scenarioName: resolvedScenarioName,
                hash,
                mockData: storedMockForClient as any,
              });
            } catch (mirrorErr: any) {
              console.error(
                '[ProxyRoute] Redis disk mirror write failed:',
                mirrorErr?.message ?? mirrorErr
              );
            }
          }
          if (!wrote) {
            storedMockForClient = null;
          }
        }
      }

      if (debugProxy) {
        console.log(
          `[ProxyRoute] client-upstream defer: ${upperMethod} ${url} (hash=${hash.slice(0, 8)}…) (lane=${clientId || '—'})`
        );
      }
      logNetworkEvent({
        method: upperMethod,
        url,
        clientId: clientId || null,
        deviceId: deviceId || null,
        source: mock ? 'upstream' : 'mock-miss',
        status: 0,
        requestHash: hash,
        requestHeaders: toRecordStringHeaders(headers),
        ...proxyNetworkBodyFields(body),
        errorMessage: 'Upstream deferred to client (relativeUrlPassthrough: same-origin)',
      });
      return res.json({
        proxied: false,
        source: 'client-upstream',
        needsClientUpstream: true,
        hash,
        clientId: clientId || null,
        deviceId: deviceId || null,
        scenarioResolution: resolution,
        recordedToStore: storedMockForClient != null,
        ...proxyDateFields,
        ...proxyTraceResponseFields(res, networkLogCtx, hopIdentity),
        ...(storedMockForClient ? { storedMock: storedMockForClient } : {}),
      });
    }

    if (!effectiveAllowUpstream) {
      const blockedByPath = allowResolution.pathAllowUpstream === false;
      const blockError = blockedByPath
        ? `Upstream calls are disabled for domain/path "${allowResolution.matchedDomainPath}" (domain-path rule).`
        : 'Upstream calls are disabled for this scenario (offline mode).';
      if (debugProxy) {
        console.log(
          `[ProxyRoute] upstream blocked${blockedByPath ? ' (path rule)' : ''}: ${upperMethod} ${url} (hash=${hash.slice(0, 8)}…) (lane=${clientId || '—'})`
        );
      }
      logNetworkEvent({
        method: upperMethod,
        url,
        clientId: clientId || null,
        deviceId: deviceId || null,
        source: 'blocked',
        status: 412,
        requestHash: hash,
        requestHeaders: toRecordStringHeaders(headers),
        ...proxyNetworkBodyFields(body),
        errorMessage: blockError,
      });
      return res.status(412).json({
        proxied: false,
        source: 'blocked',
        hash,
        clientId: clientId || null,
        deviceId: deviceId || null,
        error: blockError,
        scenarioResolution: resolution,
        ...(blockedByPath && allowResolution.matchedDomainPath
          ? { blockedDomainPath: allowResolution.matchedDomainPath }
          : {}),
      });
    }
    const clientHeaderRecord = toRecordStringHeaders(headers);
    const upstreamHeaders = new Headers();
    copyProxyUpstreamHeadersWithoutHopIds(upstreamHeaders, clientHeaderRecord);
    if (clientId) {
      upstreamHeaders.set(MOCKIFYER_CLIENT_ID_HEADER, clientId);
    }

    const upstreamBody = buildProxyUpstreamBodyInit(body, clientHeaderRecord, upperMethod);
    const init: RequestInit = {
      method: upperMethod,
      headers: upstreamHeaders,
    };
    copyProxyUpstreamHeadersWithoutHopIds(upstreamHeaders, upstreamBody.headers);
    // Hop identity must win over any client/body header bag (always-refresh adopts stored id).
    applyUpstreamRequestCorrelationHeaders(upstreamHeaders, networkLogCtx ?? hopIdentity);
    if (upstreamBody.body !== undefined) {
      init.body = upstreamBody.body as RequestInit['body'];
    }

    // Host allow-list / private-IP checks run only for real upstream fetches.
    // Mock hits above already returned — mocked responses for any host still work.
    const guarded = await fetchProxyUpstreamAndReadTextGuarded(
      url,
      init,
      upstreamTlsInsecure,
      proxyUpstreamGuard
    );
    if (!guarded.ok) {
      return sendProxyUpstreamBlocked(res, {
        block: guarded.block,
        hash,
        clientId,
        deviceId,
        scenarioResolution: resolution,
        logNetworkEvent,
        upperMethod,
        url,
        headers,
        body,
      });
    }
    const { response: upstreamRes, rawText } = guarded;
    const contentType = upstreamRes.headers.get('content-type') || '';

    let data: any = rawText;
    if (contentType.includes('application/json')) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = rawText;
      }
    }

    const responseHeaders: Record<string, string> = {};
    upstreamRes.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    const response = {
      status: upstreamRes.status,
      data,
      headers: responseHeaders,
    };

    let persistedLiveCapture = false;
    if (mock && persistLiveCapture) {
      const updatedMock = buildMockDataAfterLiveCapture(mock as MockData, response);
      // Re-read immediately before write to minimize race window with concurrent callers
      const latestRow = await readLatestRowForCallerMerge(store, hash, resolvedScenarioName, mock as MockData);
      applyProxyCorrelationToMockData(
        updatedMock,
        networkLogCtx,
        hopIdentity,
        await catalogHopIdentityPromise,
        latestRow
      );
      await store.setByHashInScenario(hash, updatedMock, resolvedScenarioName);
      persistedLiveCapture = true;
      mock = updatedMock;
      if (redisDisk.mirrorWrites) {
        try {
          mirrorRecordedMockToDisk({
            mockDataPath,
            scenarioName: resolvedScenarioName,
            hash,
            mockData: updatedMock as any,
          });
        } catch (mirrorErr: any) {
          console.error('[ProxyRoute] Redis disk mirror write failed:', mirrorErr?.message ?? mirrorErr);
        }
      }
    }

    const clientResponse = mock
      ? buildClientResponseFromLiveCapture(mock as MockData, response, getNow, {
          filename: mockFilename,
          scenarioPath,
          overrideGroupId,
        })
      : response;

    let storedMockForClient: MockData | null = null;
    if (effectiveRecord === true && shouldWriteNewProxyRecording(mock as MockData | null) && shouldWriteProxyRecordOnMiss(effectiveRecord, persistedLiveCapture)) {
      const scenarioLocked = await store.isScenarioLocked(resolvedScenarioName);
      if (scenarioLocked) {
        if (debugProxy) {
          console.log(
            `[ProxyRoute] skip record (scenario locked): ${upperMethod} ${url} (hash=${hash.slice(0, 8)}…) (scenario=${resolvedScenarioName}) (lane=${clientId || '—'})`
          );
        }
      } else {
        const recordNewAsPassthrough = resolveRecordNewMocksAsPassthrough({});
        const recordResponses = recordResolution.recordResponses;
        const pathAutoMock = recordResolution.matchedPathRule?.autoMock === true;
        const requestPayload = {
          method: upperMethod,
          url,
          headers: toPersistedRequestHeaders(headers),
          data: normalizedRequestBody,
          queryParams: {},
        };
        const shouldMarkPassthrough =
          (recordNewAsPassthrough && !mock) ||
          (mock && (mock as MockData).alwaysUseRealApi === true);

        if (!recordResponses) {
          storedMockForClient = buildRequestOnlyMockData(requestPayload as MockData['request'], {
            alwaysUseRealApi: true,
          });
        } else {
          storedMockForClient = {
            request: requestPayload as MockData['request'],
            response,
            timestamp: new Date().toISOString(),
          };
          applyCapturedResponse(storedMockForClient, response);
          if (pathAutoMock) {
            delete storedMockForClient.alwaysUseRealApi;
          } else if (shouldMarkPassthrough) {
            applyRecordingPassthroughFlag(storedMockForClient, true);
          } else {
            delete storedMockForClient.alwaysUseRealApi;
          }
        }

        // Re-read immediately before write to minimize race window with concurrent callers
        const latestRow = await readLatestRowForCallerMerge(store, hash, resolvedScenarioName, mock as MockData | null);
        applyProxyCorrelationToMockData(
          storedMockForClient,
          networkLogCtx,
          hopIdentity,
          await catalogHopIdentityPromise,
          latestRow
        );
        const wrote = await store.setByHashInScenario(hash, storedMockForClient, resolvedScenarioName);
        if (wrote && redisDisk.mirrorWrites) {
          try {
            mirrorRecordedMockToDisk({
              mockDataPath,
              scenarioName: resolvedScenarioName,
              hash,
              mockData: storedMockForClient as any,
            });
          } catch (mirrorErr: any) {
            console.error('[ProxyRoute] Redis disk mirror write failed:', mirrorErr?.message ?? mirrorErr);
          }
        }
        if (!wrote) {
          storedMockForClient = null;
        }
      }
    }

    if (debugProxy) {
      console.log(
        `[ProxyRoute] upstream miss: ${upperMethod} ${url} (hash=${hash.slice(0, 8)}…) (lane=${clientId || '—'}) record=${effectiveRecord === true}`
      );
    }
    logNetworkEvent({
      method: upperMethod,
      url,
      clientId: clientId || null,
      deviceId: deviceId || null,
      source: mock ? 'upstream' : 'mock-miss',
      status: upstreamRes.status,
      requestHash: hash,
      requestHeaders: toRecordStringHeaders(headers),
      responseHeaders,
      ...proxyNetworkBodyFields(body, clientResponse.data),
    });
    return res.json({
      proxied: true,
      source: 'upstream',
      hash,
      clientId: clientId || null,
      deviceId: deviceId || null,
      scenarioResolution: resolution,
      response: clientResponse,
      recordedToStore: storedMockForClient != null,
      ...proxyDateFields,
      ...proxyTraceResponseFields(res, networkLogCtx, hopIdentity),
      ...(storedMockForClient ? { storedMock: storedMockForClient } : {}),
      ...(persistLiveCapture ? { refreshedStoredMock: true } : {}),
    });
  } catch (error: any) {
    console.error('[ProxyRoute] Error:', error);
    const logScenario = resolveNetworkLogScenario(
      mockDataPath,
      networkLogCtx?.scenario ?? null,
      bodyScenario
    );
    if (!networkLogCtx && logScenario) {
      networkLogCtx = await openProxyNetworkLog(mockDataPath, config, logScenario, hopIdentity);
    }
    const proxyFailure = wrapProxyUpstreamFetchError(upperMethod, url, error);
    logNetworkEvent({
      method: upperMethod,
      url,
      clientId: clientId || null,
      deviceId: deviceId || null,
      source: 'error',
      status: 500,
      requestHash: hash,
      requestHeaders: toRecordStringHeaders(headers),
      ...proxyNetworkBodyFields(body),
      errorMessage: proxyFailure.message,
    });

    if (effectiveRecord === true && resolvedScenarioName && shouldWriteNewProxyRecording(mock as MockData | null)) {
      const scenarioLocked = await store.isScenarioLocked(resolvedScenarioName);
      if (!scenarioLocked) {
        const requestPayload = {
          method: upperMethod,
          url,
          headers: toPersistedRequestHeaders(headers),
          data: normalizedRequestBody,
          queryParams: {},
        };
        const errorPlaceholder = buildRequestOnlyMockData(requestPayload as MockData['request'], {
          alwaysUseRealApi: true,
        });
        const latestRow = await readLatestRowForCallerMerge(store, hash, resolvedScenarioName, mock as MockData | null);
        applyProxyCorrelationToMockData(
          errorPlaceholder,
          networkLogCtx,
          hopIdentity,
          catalogHopIdentityPromise ? await catalogHopIdentityPromise : null,
          latestRow
        );
        await store.setByHashInScenario(hash, errorPlaceholder, resolvedScenarioName);
        if (redisDisk.mirrorWrites) {
          runInBackground(Promise.resolve().then(() => mirrorRecordedMockToDisk({
            mockDataPath,
            scenarioName: resolvedScenarioName!,
            hash,
            mockData: errorPlaceholder,
          })));
        }
        if (debugProxy) {
          console.log(
            `[ProxyRoute] error placeholder stored: ${upperMethod} ${url} (hash=${hash.slice(0, 8)}…) (scenario=${resolvedScenarioName}) (lane=${clientId || '—'})`
          );
        }
      }
    }

    return res.status(500).json({
      error: 'Proxy failed',
      details: proxyFailure.message,
      url,
      method: upperMethod,
    });
  } finally {
    await Promise.all(backgroundWork);
    await closeProxyNetworkLog(networkLogCtx);
    await store.close().catch(() => undefined);
  }
});

export const proxyRouter = router;
