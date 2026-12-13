// Use require to get the user's axios instance (from peerDependency)
// This ensures we use the same axios instance the user imports
const axios = require('axios');
import type { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
// AxiosHeaders is used as a value (new AxiosHeaders()), so import it normally
import { AxiosHeaders } from 'axios';
import MockAdapter from 'axios-mock-adapter';
import fs from 'fs';
import path from 'path';
import {
  MockifyerConfig,
  MockData,
  StoredRequest,
  StoredResponse,
  initializeDateManipulation,
  scheduleRuntimeDateSyncFromConfig,
  getCurrentScenario,
  getScenarioFolderPath,
  ensureScenarioFolder,
  initializeScenario,
  isScenarioLaunchFromNativeArguments,
  TestGenerator,
  TestGenerationOptions,
  checkRequestLimit,
  prepareMockResponseBody,
  createServeTimeClock,
  createServeTimePoolResponseLoader,
  resolveRecordingExclusions,
  shouldExcludeRecording,
  resolveActivationMode,
  shouldApplyMockifyer,
  type MockifyerActivationMode,
  getActiveInboundClientId,
  getOutboundMockifyerClientIdHeader,
  getOutboundMockifyerDeviceIdHeader,
  MOCKIFYER_CLIENT_ID_HEADER,
  MOCKIFYER_DEVICE_ID_HEADER,
  newRecordingUsesAlwaysUseRealApi,
  applyOutboundRequestCorrelation,
  adoptStoredOutboundRequestId,
  resolvePersistedHopIds,
  applyPersistedHopIds,
  attachMockifyerRequestIdToError,
  resolveMockifyerRequestIdForError,
  type RequestCorrelationContext,
  installNodeInboundRequestCorrelationCapture,
  DatabaseProvider,
  createProvider,
  applyProxyRecordOnMissEnv,
  mirrorProxyRecordingToClient,
  initMockifyerForDashboardProxy as coreInitMockifyerForDashboardProxy,
  initMockifyerForLocalFilesystem as coreInitMockifyerForLocalFilesystem,
  initMockifyerForDashboardProxyClients,
  initMockifyerForLocalFilesystemClients,
  resolveClientInitFlags,
  needsSiblingClientSetup,
  pickPrimaryDualMockifyerInstance,
  loadFetchSetupMockifyer,
  type InitMockifyerForDashboardProxyOptions,
  type InitMockifyerForLocalFilesystemOptions,
  isExplicitProxyScenarioContext,
  resolveExplicitClientIdOnly,
  resolveStrictScenarioResolution,
  resolveProxyStrictLaneScenario,
  logMockifyerInitSummary,
  shouldBlockLocalMockRecording,
  shouldBypassMockifyerForUrl,
  DomainPathRulesSession,
  logger,
  setLogLevel,
  stripMockifyerTraceFromBody,
  ensureOverrideGroupRuntimeForScenarioPath,
  resolveInitialRuntimeEnabled,
  resolveRuntimeEnabledStorage,
  savePersistedRuntimeEnabled,
  type MockifyerRuntimeEnabledStorage,
  getMockFilePath,
  formatDateStr,
  getCurrentDate,
  isMockRecordingSidecarDir,
} from '@sgedda/mockifyer-core';
import { resolveProxyUpstreamTlsInsecure } from '@sgedda/mockifyer-core/utils/proxy-upstream-tls-insecure';
import { resolveRecordResponsesConfig } from '@sgedda/mockifyer-core/utils/record-responses-matcher';
import { AxiosHTTPClient } from './clients/axios-client';
import { attachDashboardProxyAxiosAdapter, resolveAxiosRequestUrl } from './dashboard-proxy-axios-adapter';
import { HTTPClient, HTTPResponse } from '@sgedda/mockifyer-core';
import { 
  generateRequestKey as generateRequestKeyUtil,
  CachedMockData,
  mockPassesThroughToRealApi,
  mockShouldServeStoredBody,
  mockShouldBeIncludedInRequestMatch,
  buildClientResponseFromLiveCapture,
  buildMockDataAfterLiveCapture,
  resolveShouldPersistLiveCapture,
  resolveMockRecordingSaveDecision,
  applyRecordingPassthroughFlag,
  resolveRecordResponses,
  resolveLocalRecordResponses,
  resolveLocalRecordResponsesForUrl,
  buildLocalRecordingMockData,
  warnRequestOnlyStub,
  warnSetupWithoutInterception,
  ensureLocalInboundParentStubSaved,
  inboundParentStubFilename,
  readOutboundParentHopFromConfig,
  getActiveInboundRequest,
  emitMockifyerNetworkEvent,
  networkEventHashFromRequestKey,
  recordInlineTraceHopFromExchange,
  unwrapAndMergeInlineTraceEnvelope,
  unwrapInlineTraceEnvelopeEmittingNetworkEvents,
  resolveNetworkLogIncludeTraceOptions,
  resolveNetworkLogIncludeTraceOptionsAsync,
  getInlineTraceEnvelopeBusinessBody,
  resolveSimilarMatchQueryBehavior,
  filterIgnoredQueryParams,
  configureFlightRecorder,
  resolveFlightRecorderConfig,
  setFlightRecorderRuntimeContext,
  configureAtlas,
  resolveActiveMockifyerSessionId,
  outboundHeadersToRecord,
} from '@sgedda/mockifyer-core';
import {
  resolveClientId,
  registerMockifyerInstance,
  tryGetClientIdFromLaunchArguments,
  MOCKIFYER_LAUNCH_ARGUMENT_CLIENT_ID_KEY,
} from '@sgedda/mockifyer-core';

class MockifyerClass {
  private config: MockifyerConfig;
  private mockAdapter?: MockAdapter;
  private httpClient: HTTPClient;
  private processingRequests: Set<string> = new Set();
  private savingResponses: Set<string> = new Set();
  private currentSessionId: string | null = null;
  private sessionStartTime: number = 0;
  private readonly SESSION_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
  private testGenerator?: TestGenerator;
  private readonly activationMode: MockifyerActivationMode;
  private databaseProvider?: DatabaseProvider;
  private databaseProviderInitPromise?: Promise<void>;
  private readonly domainPathRules: DomainPathRulesSession;
  /** Runtime toggle: when false, all Mockifyer logic is bypassed. */
  private runtimeEnabled: boolean;
  /** Optional storage for persisting enable/disable across restarts. */
  private readonly runtimeEnabledStorage?: MockifyerRuntimeEnabledStorage;

  /** Session id for timeline hops — per-screen id from {@link setFlightRecorderRuntimeContext} when set. */
  private getRuntimeSessionId(): string {
    return resolveActiveMockifyerSessionId(() => {
      const now = Date.now();
      if (!this.currentSessionId || now - this.sessionStartTime > this.SESSION_TIMEOUT_MS) {
        this.currentSessionId = `session-${now}-${Math.random().toString(36).substring(2, 11)}`;
        this.sessionStartTime = now;
        setFlightRecorderRuntimeContext({ sessionId: this.currentSessionId });
      }
      return this.currentSessionId;
    });
  }

  private usesDashboardProxy(): boolean {
    const baseUrl = this.config.proxy?.baseUrl;
    return typeof baseUrl === 'string' && baseUrl.trim().length > 0;
  }

  /** Serve stored mock body with optional `$pool` resolution from the local fixture pool. */
  private prepareStoredResponseBody(mockData: MockData, filename?: string, scenarioPath?: string): unknown {
    return prepareMockResponseBody(mockData, createServeTimeClock(this.config), {
      loadPoolResponse: createServeTimePoolResponseLoader({
        mockDataPath: this.config.mockDataPath,
        nodeFs: fs,
        joinPath: path.join.bind(path),
      }),
      filename,
      scenarioPath,
    });
  }

  private attachDashboardProxyAdapter(config: AxiosRequestConfig): AxiosRequestConfig {
    if ((config as { __mockifyer_bypass?: boolean }).__mockifyer_bypass) {
      return config;
    }

    const proxy = this.config.proxy;
    const proxyBaseUrl = proxy?.baseUrl?.trim();
    if (!proxyBaseUrl) {
      return config;
    }

    // Pass recordResponses through (boolean or array) - envelope handles URL matching
    const resolvedRecordResponses = proxy?.recordResponses ?? false;
    
    return attachDashboardProxyAxiosAdapter(config, {
      proxyBaseUrl,
      proxyScenario: proxy?.scenario,
      proxyRecordOnMiss: proxy?.recordOnMiss,
      proxyRecordResponses: resolvedRecordResponses,
      strictLaneScenario: resolveProxyStrictLaneScenario(this.config),
      upstreamTlsInsecure: resolveProxyUpstreamTlsInsecure(this.config),
      clientId: this.config.clientId,
      deviceId: (this.config as MockifyerConfig & { deviceId?: string }).deviceId,
      baseUrl: this.config.baseUrl,
      getClientId: () => this.config.clientId,
      getRequestMatching: () =>
        this.config.requestMatching?.ignoreQueryParams?.length
          ? { ignoreQueryParams: this.config.requestMatching.ignoreQueryParams }
          : undefined,
    });
  }

  /**
   * Emit nested service hops from an inline trace and leave the business body
   * on `response.data`. Used by the global axios interceptor (outside this class).
   */
  unwrapLoggedResponseTrace(response: { data?: unknown; config?: unknown }): void {
    this.unwrapResponseInlineTrace(response);
  }

  /**
   * Unwrap a live upstream body on global axios. Mock hits and bypasses keep their payload.
   * Idempotent: a second call sees the business body and leaves it unchanged.
   */
  private unwrapLiveAxiosResponse(response: {
    data?: unknown;
    config?: unknown;
    headers?: unknown;
  }): void {
    const config = response.config as
      | { __mockifyer_bypass?: boolean; __mockifyer_isMock?: boolean }
      | undefined;
    if (config?.__mockifyer_bypass || config?.__mockifyer_isMock) {
      return;
    }
    if (this.responseHasMockifyerMarker(response as HTTPResponse)) {
      return;
    }
    this.unwrapResponseInlineTrace(response);
  }

  private unwrapResponseInlineTrace(response: {
    data?: unknown;
    config?: unknown;
  }): void {
    const correlation = this.readRequestCorrelation(response.config);
    const parentRequestId = correlation?.requestId?.trim();
    if (!parentRequestId) {
      response.data = getInlineTraceEnvelopeBusinessBody(response.data);
      return;
    }
    const scenario =
      this.config.proxy?.scenario?.trim() ||
      getCurrentScenario(this.config.mockDataPath);
    response.data = unwrapInlineTraceEnvelopeEmittingNetworkEvents(response.data, {
      parentRequestId,
      config: this.config,
      scenario,
      clientId: this.config.clientId,
      sessionId: this.getRuntimeSessionId(),
      transport: this.usesDashboardProxy() ? 'proxy' : 'axios',
    });
  }

  private async applyOutboundCorrelation(config: unknown): Promise<RequestCorrelationContext> {
    return applyOutboundRequestCorrelation(
      config as { headers?: unknown; url?: unknown; method?: unknown },
      await resolveNetworkLogIncludeTraceOptionsAsync(this.config)
    );
  }

  private logNetworkEvent(
    partial: Parameters<typeof emitMockifyerNetworkEvent>[0]['event'] & {
      transport?: 'axios';
      /** Raw bodies for inline-trace / network-log previews (stripped before emit). */
      requestBody?: unknown;
      responseBody?: unknown;
    },
    correlation?: RequestCorrelationContext,
    /** Final outbound header bag (after auth interceptors). */
    requestHeadersSource?: unknown
  ): void {
    const { requestBody, responseBody, ...eventPartial } = partial;
    const requestId = correlation?.requestId ?? eventPartial.requestId ?? null;
    const parentRequestId = correlation?.parentRequestId ?? eventPartial.parentRequestId ?? null;
    const businessResponseBody = getInlineTraceEnvelopeBusinessBody(responseBody);
    const requestHeaders =
      eventPartial.requestHeaders ?? outboundHeadersToRecord(requestHeadersSource);

    if (!this.config.proxy?.baseUrl) {
      recordInlineTraceHopFromExchange({
        method: eventPartial.method,
        url: eventPartial.url,
        status: eventPartial.status,
        source: eventPartial.source,
        transport: eventPartial.transport ?? 'axios',
        requestId,
        parentRequestId,
        durationMs: eventPartial.durationMs,
        clientId: this.config.clientId ?? eventPartial.clientId ?? null,
        errorMessage: eventPartial.errorMessage,
        requestHeaders,
        requestBody,
        responseBody,
      });
    }

    emitMockifyerNetworkEvent({
      config: this.config,
      scenario: this.config.proxy?.scenario?.trim() || getCurrentScenario(this.config.mockDataPath),
      clientId: this.config.clientId,
      sessionId: this.getRuntimeSessionId(),
      requestBody,
      responseBody: businessResponseBody,
      event: {
        ...eventPartial,
        transport: eventPartial.transport ?? 'axios',
        requestId: correlation?.requestId ?? eventPartial.requestId,
        parentRequestId: correlation?.parentRequestId ?? eventPartial.parentRequestId,
        requestHeaders,
        requestBodyPreview: eventPartial.requestBodyPreview,
        responseBodyPreview: eventPartial.responseBodyPreview,
      },
    });
  }

  private stashRequestCorrelation(config: unknown, correlation: RequestCorrelationContext): void {
    (config as { __mockifyer_requestId?: string; __mockifyer_parentRequestId?: string }).__mockifyer_requestId =
      correlation.requestId;
    (config as { __mockifyer_parentRequestId?: string }).__mockifyer_parentRequestId =
      correlation.parentRequestId;
  }

  private bindStoredHopId(
    config: unknown,
    mockData: { requestId?: string } | undefined,
    fallback?: RequestCorrelationContext
  ): RequestCorrelationContext | undefined {
    const adopted = adoptStoredOutboundRequestId(
      config as { headers?: unknown },
      mockData?.requestId
    );
    if (adopted) {
      this.stashRequestCorrelation(config, adopted);
      return adopted;
    }
    return fallback;
  }

  /** Skip proxy, mock lookup, and recording when the URL matches {@link MockifyerConfig.excludedUrls}. */
  private markBypassIfExcludedUrl(config: AxiosRequestConfig): void {
    const url = resolveAxiosRequestUrl(config, this.config.baseUrl);
    if (shouldBypassMockifyerForUrl(url, this.config.excludedUrls)) {
      (config as { __mockifyer_bypass?: boolean }).__mockifyer_bypass = true;
    }
  }

  /**
   * Full outbound URL including axios `params` — hop logs / Atlas curl / include-trace
   * must not drop the query string.
   */
  private resolveLoggedRequestUrl(
    config?: AxiosRequestConfig | null,
    fallbackUrl?: string,
  ): string {
    if (config) {
      try {
        return resolveAxiosRequestUrl(config, this.config.baseUrl);
      } catch {
        /* incomplete config — fall through */
      }
    }
    const raw = (fallbackUrl || config?.url || '').trim();
    return raw;
  }

  private returnConfigIfBypassed(config: AxiosRequestConfig): AxiosRequestConfig | null {
    if ((config as { __mockifyer_bypass?: boolean }).__mockifyer_bypass) {
      return config;
    }
    return null;
  }

  /**
   * Marks the request bypassed when {@link MockifyerConfig.activationMode} does not opt it in.
   * A bypassed request goes out untouched: no Mockifyer headers, so downstream services stay off too.
   */
  private markBypassUnlessActivated(config: AxiosRequestConfig): AxiosRequestConfig | null {
    if (shouldApplyMockifyer(this.activationMode, config.headers)) {
      return null;
    }
    (config as { __mockifyer_bypass?: boolean }).__mockifyer_bypass = true;
    return config;
  }

  private readRequestCorrelation(config: unknown): RequestCorrelationContext | undefined {
    const requestId = (config as { __mockifyer_requestId?: string }).__mockifyer_requestId;
    if (!requestId) return undefined;
    const parentRequestId = (config as { __mockifyer_parentRequestId?: string }).__mockifyer_parentRequestId;
    return parentRequestId ? { requestId, parentRequestId } : { requestId };
  }

  /** Attach dashboard lookup id onto rejected axios errors. */
  private rejectWithMockifyerRequestId(error: unknown): Promise<never> {
    const err = error as { config?: unknown; response?: { headers?: unknown } };
    const hopRequestId = (err?.config as { __mockifyer_requestId?: string } | undefined)?.__mockifyer_requestId;
    const requestId = resolveMockifyerRequestIdForError({
      hopRequestId,
      responseHeaders: err?.response?.headers,
    });
    return Promise.reject(attachMockifyerRequestIdToError(error, requestId));
  }

  constructor(config: MockifyerConfig) {
    const proxyActive = Boolean(config.proxy?.baseUrl?.trim());
    const dbType = config.databaseProvider?.type;
    if (
      dbType &&
      dbType !== 'filesystem' &&
      dbType !== 'memory' &&
      !proxyActive
    ) {
      throw new Error(
        `Database provider type '${dbType}' is not supported with mockifyer-axios without proxy.baseUrl. ` +
          `Use type 'filesystem', 'memory' (dashboard proxy preset), or set proxy.baseUrl.`
      );
    }
    
    // Validate and normalize conflicting settings
    if (config.recordMode && config.failOnMissingMock) {
      console.warn(
        '[Mockifyer] Warning: recordMode is true but failOnMissingMock is also set to true. ' +
        'failOnMissingMock is ignored in record mode (real API calls are made to record responses). ' +
        'Setting failOnMissingMock to false.'
      );
      config.failOnMissingMock = false;
    }
    
    // Validate conflicting similar match settings
    if (config.similarMatchIgnoreAllQueryParams && 
        config.similarMatchRequiredParams && 
        config.similarMatchRequiredParams.length > 0) {
      console.warn(
        '[Mockifyer] Warning: Both similarMatchIgnoreAllQueryParams and similarMatchRequiredParams are set. ' +
        'similarMatchIgnoreAllQueryParams takes precedence and all query parameters will be ignored. ' +
        'similarMatchRequiredParams will be ignored.'
      );
      // Clear similarMatchRequiredParams to avoid confusion
      config.similarMatchRequiredParams = undefined;
    }
    
    // Auto-enable useSimilarMatch if similarMatchRequiredParams is set (and not ignored)
    if (config.similarMatchRequiredParams && config.similarMatchRequiredParams.length > 0) {
      if (config.useSimilarMatch === undefined || config.useSimilarMatch === false) {
        logger.info('[Mockifyer] Auto-enabling useSimilarMatch because similarMatchRequiredParams is set');
        config.useSimilarMatch = true;
      }
    }
    
    // Auto-enable useSimilarMatch if similarMatchIgnoreAllQueryParams is set
    if (config.similarMatchIgnoreAllQueryParams) {
      if (config.useSimilarMatch === undefined || config.useSimilarMatch === false) {
        logger.info('[Mockifyer] Auto-enabling useSimilarMatch because similarMatchIgnoreAllQueryParams is set');
        config.useSimilarMatch = { queryParams: 'ignore' };
      } else if (config.useSimilarMatch === true) {
        config.useSimilarMatch = { queryParams: 'ignore' };
      }
    }
    
    let launchClientId: string | undefined;
    if (config.useLaunchArgumentsClientId) {
      const key = config.launchArgumentClientIdKey ?? MOCKIFYER_LAUNCH_ARGUMENT_CLIENT_ID_KEY;
      launchClientId = tryGetClientIdFromLaunchArguments(key);
      if (launchClientId) {
        logger.info(`[Mockifyer] clientId from launch arguments (${key}): ${launchClientId}`);
      }
    }

    this.config = { ...config };
    if (launchClientId) {
      this.config.clientId = launchClientId;
    } else if (resolveStrictScenarioResolution(this.config) && proxyActive) {
      this.config.clientId = resolveExplicitClientIdOnly(this.config);
    } else {
      this.config.clientId = resolveClientId(this.config);
    }

    if (this.config.proxy?.baseUrl && this.config.proxy.mirrorRecordedMocksToClient === undefined) {
      const raw =
        typeof process !== 'undefined'
          ? String(process.env?.MOCKIFYER_PROXY_MIRROR_TO_CLIENT || '').trim().toLowerCase()
          : '';
      if (raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on') {
        this.config.proxy = { ...this.config.proxy, mirrorRecordedMocksToClient: true };
      }
    }

    this.activationMode = resolveActivationMode(this.config);
    this.domainPathRules = new DomainPathRulesSession({
      config: this.config,
      getRecordMode: () => this.config.recordMode === true,
    });

    this.runtimeEnabledStorage = resolveRuntimeEnabledStorage(config.persistRuntimeEnabled);
    if (config.persistRuntimeEnabled === true && !this.runtimeEnabledStorage) {
      logger.warn(
        '[Mockifyer-Axios] persistRuntimeEnabled: true but no storage found. ' +
          'Install @react-native-async-storage/async-storage (RN) or use a custom { getItem, setItem }.'
      );
    }
    this.runtimeEnabled = resolveInitialRuntimeEnabled({
      initialRuntimeEnabled: config.initialRuntimeEnabled,
      startDisabled: config.startDisabled,
      runtimeMode: config.runtimeMode,
      launchScenarioPresent: isScenarioLaunchFromNativeArguments(),
    });
    if (!this.runtimeEnabled) {
      const reason =
        typeof config.initialRuntimeEnabled === 'boolean'
          ? 'persisted / initialRuntimeEnabled: false'
          : config.runtimeMode === 'manual'
            ? 'runtimeMode: "manual"'
            : 'startDisabled: true';
      logger.info(
        `[Mockifyer-Axios] Starting with Mockifyer DISABLED (${reason}). Call enableMockifyer() to activate.`
      );
    } else if (isScenarioLaunchFromNativeArguments()) {
      logger.info(
        '[Mockifyer-Axios] Starting with Mockifyer ENABLED (native launch scenario argument).'
      );
    } else if (typeof config.initialRuntimeEnabled === 'boolean' && config.initialRuntimeEnabled) {
      logger.info(
        '[Mockifyer-Axios] Starting with Mockifyer ENABLED (restored from persisted preference).'
      );
    }

    configureFlightRecorder(resolveFlightRecorderConfig(this.config));
    configureAtlas(this.config, {
      scenario: getCurrentScenario(this.config.mockDataPath, this.config.clientId),
      clientId: this.config.clientId ?? null,
    });
    setFlightRecorderRuntimeContext({
      clientId: this.config.clientId,
      scenario: getCurrentScenario(this.config.mockDataPath, this.config.clientId),
    });
    if (this.activationMode !== 'always') {
      logger.info(`[Mockifyer] activationMode: ${this.activationMode}`);
    }

    // Initialize test generator if test generation is enabled
    if (config.generateTests?.enabled) {
      this.testGenerator = new TestGenerator();
    }
    
    if (config.databaseProvider && config.databaseProvider.type) {
      const providerConfig = {
        ...config.databaseProvider,
        options: {
          ...config.databaseProvider.options,
          mockDataPath: config.databaseProvider.options?.mockDataPath ?? config.mockDataPath,
          clientId: this.config.clientId,
          getClientId: () => this.config.clientId,
        },
      };
      this.databaseProvider = createProvider(config.databaseProvider.type, providerConfig);
      const initResult = this.databaseProvider.initialize();
      if (initResult instanceof Promise) {
        this.databaseProviderInitPromise = initResult.catch((error) => {
          logger.error('[Mockifyer-Axios] Error initializing database provider:', error);
        });
      }
    } else {
      this.ensureMockDataDirectory();
    }

    // Pass recordResponses through (boolean or array) - envelope handles URL matching
    this.httpClient = new AxiosHTTPClient(config.axiosInstance, {
      baseUrl: config.baseUrl,
      proxy: config.proxy,
      clientId: this.config.clientId,
      getClientId: () => this.config.clientId,
      getStrictLaneScenario: () => resolveProxyStrictLaneScenario(this.config),
      getUpstreamTlsInsecure: () => resolveProxyUpstreamTlsInsecure(this.config),
      getExplicitProxyScenarioContext: () => isExplicitProxyScenarioContext(this.config),
      getRequestMatching: () =>
        this.config.requestMatching?.ignoreQueryParams?.length
          ? { ignoreQueryParams: this.config.requestMatching.ignoreQueryParams }
          : undefined,
      deviceId: (this.config as MockifyerConfig & { deviceId?: string }).deviceId,
    });

    if (!config.recordSameEndpoints) {
      this.loadMockData();
    }
    if (!config.recordMode) {
      this.setupMockResponses();
      this.setupMatchedMockLiveResponseInterceptor();
    } else {
      this.setupInterceptors();
    }
    if (this.usesDashboardProxy()) {
      this.setupDashboardProxyResponseInterceptor();
    }

    logMockifyerInitSummary(this.config, {
      runtimeMode: this.config.runtimeMode,
      headline: this.config.initLog?.headline,
    });

    // Warn if recording is enabled but no interception is configured
    // For axios: interception is active when useGlobalAxios is true, a proxy is set,
    // or an axiosInstance is provided (which has interceptors attached)
    const hasInterception = this.config.useGlobalAxios ||
      Boolean(this.config.proxy?.baseUrl) ||
      Boolean(this.config.axiosInstance);
    
    if (this.config.recordMode && !hasInterception) {
      console.warn(
        '[Mockifyer-Axios] ⚠️  Recording is enabled but no interception is configured. ' +
        'Requests will not be captured. Set useGlobalAxios: true, provide an axiosInstance, ' +
        'or configure a dashboard proxy to enable recording.'
      );
    }
  }

  private applyOutboundLaneHeadersToAxiosRequest(config: any): void {
    const lane =
      getOutboundMockifyerClientIdHeader(config.headers)?.trim() ||
      getActiveInboundClientId()?.trim() ||
      this.config.clientId?.trim();
    if (lane && !getOutboundMockifyerClientIdHeader(config.headers)) {
      if (!config.headers) {
        config.headers = new AxiosHeaders();
      }
      const h = config.headers as AxiosHeaders;
      if (typeof (h as any).set === 'function') {
        h.set(MOCKIFYER_CLIENT_ID_HEADER, lane);
      } else {
        (config.headers as Record<string, string>)[MOCKIFYER_CLIENT_ID_HEADER] = lane;
      }
    }
    const device = this.config.deviceId?.trim();
    if (device && !getOutboundMockifyerDeviceIdHeader(config.headers)) {
      if (!config.headers) {
        config.headers = new AxiosHeaders();
      }
      const h = config.headers as AxiosHeaders;
      if (typeof (h as any).set === 'function') {
        h.set(MOCKIFYER_DEVICE_ID_HEADER, device);
      } else {
        (config.headers as Record<string, string>)[MOCKIFYER_DEVICE_ID_HEADER] = device;
      }
    }
  }

  private ensureMockDataDirectory(): void {
    if (!fs.existsSync(this.config.mockDataPath)) {
      fs.mkdirSync(this.config.mockDataPath, { recursive: true });
    }
    // Ensure scenario folder exists
    const currentScenario = getCurrentScenario(this.config.mockDataPath, this.config.clientId);
    ensureScenarioFolder(this.config.mockDataPath, currentScenario);
  }

  private generateRequestKey(request: StoredRequest): string {
    return generateRequestKeyUtil(request, {
      ignoreQueryParams: this.config.requestMatching?.ignoreQueryParams,
      originRelative: this.config.requestMatching?.originRelative,
    });
  }

  private async findBestMatchingMock(
    request: StoredRequest,
    options?: { includePassthroughMocks?: boolean }
  ): Promise<CachedMockData | undefined> {
    // CRITICAL: Log the full request object to see what we have
    logger.debug(`[Mockifyer] 🔍 findBestMatchingMock - FULL REQUEST OBJECT:`, JSON.stringify({
      method: request.method,
      url: request.url,
      hasData: !!request.data,
      dataType: typeof request.data,
      data: request.data, // Include full data object
      queryParams: request.queryParams
    }, null, 2).substring(0, 500));
    
    const requestKey = this.generateRequestKey(request);
    
    logger.debug(`[Mockifyer] findBestMatchingMock called with:`, {
      url: request.url,
      method: request.method,
      queryParams: request.queryParams,
      hasData: !!request.data,
      dataType: typeof request.data,
      dataPreview: request.data ? (typeof request.data === 'string' ? request.data.substring(0, 100) : JSON.stringify(request.data).substring(0, 100)) : 'undefined',
      requestKey: requestKey.substring(0, 300) // Show more of the key
    });
    
    // Always read directly from files (no cache)
    logger.debug('[Mockifyer] Reading directly from files (cache disabled)');
    return this.findBestMatchingMockFromFiles(request, options);
  }

  private getAllJsonFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    const results: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (isMockRecordingSidecarDir(entry.name)) {
          continue;
        }
        results.push(...this.getAllJsonFiles(fullPath));
      } else if (entry.name.endsWith('.json')) {
        results.push(fullPath);
      }
    }
    return results;
  }

  /**
   * Find best matching mock by reading directly from files (no cache, reads on each request)
   */
  private findBestMatchingMockFromFiles(
    request: StoredRequest,
    options?: { includePassthroughMocks?: boolean }
  ): CachedMockData | undefined {
    const includePassthroughMocks = options?.includePassthroughMocks === true;
    if (!fs.existsSync(this.config.mockDataPath)) {
      logger.debug('[Mockifyer] Mock data directory does not exist:', this.config.mockDataPath);
      return undefined;
    }

    const currentScenario = getCurrentScenario(this.config.mockDataPath, this.config.clientId);
    const scenarioPath = getScenarioFolderPath(this.config.mockDataPath, currentScenario);
    ensureOverrideGroupRuntimeForScenarioPath(scenarioPath, { clientId: this.config.clientId });
    
    if (!fs.existsSync(scenarioPath)) {
      logger.debug(`[Mockifyer] Scenario folder does not exist: ${scenarioPath}`);
      return undefined;
    }

    const files = this.getAllJsonFiles(scenarioPath);

    const requestKey = this.generateRequestKey(request);
    let exactMatch: CachedMockData | undefined;
    let similarCandidates: Array<CachedMockData & { matchScore: number; timestamp: string }> | undefined;
    
    // Read files one by one and check for matches (no cache structure)
    for (const filePath of files) {
      try {
        const filename = path.relative(scenarioPath, filePath);
        const fileContent = fs.readFileSync(filePath, 'utf-8');
        const mockData: MockData = JSON.parse(fileContent);
        
        // Skip files that don't have a valid request property
        // Check for null explicitly since typeof null === 'object' in JavaScript
        if (!mockData || !mockData.request || mockData.request === null || typeof mockData.request !== 'object') {
          console.warn(`[Mockifyer] Skipping invalid mock file (missing or invalid request): ${filename}`, {
            hasMockData: !!mockData,
            hasRequest: !!mockData?.request,
            requestType: typeof mockData?.request,
            requestIsNull: mockData?.request === null
          });
          continue;
        }
        
        // Additional safety check - ensure request has required properties
        // Only skip if url is explicitly null or undefined (not empty string, as that will be caught by generateRequestKey)
        if (mockData.request.url === null || mockData.request.url === undefined) {
          console.warn(`[Mockifyer] Skipping invalid mock file (request missing url): ${filename}`);
          continue;
        }
        
        // Double-check that request is actually an object before calling generateRequestKey
        if (typeof mockData.request !== 'object' || mockData.request === null || mockData.request === undefined) {
          console.warn(`[Mockifyer] Skipping invalid mock file (request is not a valid object): ${filename}`, {
            requestType: typeof mockData.request,
            requestIsNull: mockData.request === null,
            requestIsUndefined: mockData.request === undefined
          });
          continue;
        }
        
        // Final safety check - ensure request has method property (required by generateRequestKey)
        if (!mockData.request || mockData.request.method === undefined) {
          console.warn(`[Mockifyer] Skipping invalid mock file (request missing method): ${filename}`, {
            hasRequest: !!mockData.request,
            hasMethod: mockData.request?.method !== undefined
          });
          continue;
        }
        
        let mockKey: string;
        try {
          // One more defensive check right before calling
          if (!mockData.request || typeof mockData.request !== 'object') {
            throw new Error(`Request is invalid: ${typeof mockData.request}`);
          }
          // Normalize empty queryParams from mock files: treat {} the same as undefined
          const qp = mockData.request.queryParams;
          const normalizedQueryParams = qp && Object.keys(qp).length > 0 ? qp : undefined;
          
          // Normalize URL: remove trailing ? if params are empty (axios might add it)
          let normalizedMockUrl = mockData.request.url || '';
          if (normalizedMockUrl.endsWith('?') && !normalizedQueryParams) {
            normalizedMockUrl = normalizedMockUrl.slice(0, -1);
          }
          
          const normalizedMockRequest: StoredRequest = {
            ...mockData.request,
            url: normalizedMockUrl,
            queryParams: normalizedQueryParams
          };
          mockKey = this.generateRequestKey(normalizedMockRequest);
        } catch (error: any) {
          // Log more details about the error to help debug
          console.warn(`[Mockifyer] Error generating key for mock file ${filename}:`, {
            error: error?.message || error,
            requestUrl: mockData.request?.url,
            requestMethod: mockData.request?.method,
            requestType: typeof mockData.request,
            requestIsNull: mockData.request === null,
            requestIsUndefined: mockData.request === undefined,
            requestKeys: mockData.request ? Object.keys(mockData.request) : 'N/A'
          });
          continue;
        }
        
        // Check for exact match (skip passthrough files unless checking for duplicate save)
        if (mockKey === requestKey) {
          if (
            mockShouldBeIncludedInRequestMatch(mockData, {
              includePassthroughMocks,
              filename,
              scenarioPath,
            })
          ) {
            exactMatch = {
              mockData,
              filename,
              filePath
            };
            break; // Exact match found, no need to continue
          }
          continue;
        }
        
        // If no exact match yet and similar matching is enabled, check for similar match
        // No exact match, collect similar match candidates if enabled
        if (!exactMatch && this.config.useSimilarMatch && !similarCandidates) {
          similarCandidates = [];
        }
        
        if (!exactMatch && this.config.useSimilarMatch && similarCandidates) {
          // Check if it's a GraphQL request - skip similar matching for GraphQL
          const isGraphQL = ['POST', 'PUT', 'PATCH'].includes((request.method || 'GET').toUpperCase()) &&
                           request.data &&
                           (() => {
                             try {
                               let bodyData = request.data;
                               if (typeof request.data === 'string') {
                                 bodyData = JSON.parse(request.data);
                               }
                               return typeof bodyData === 'object' && bodyData !== null && typeof bodyData.query === 'string';
                             } catch {
                               return false;
                             }
                           })();
          
          if (!isGraphQL) {
            try {
              const requestUrl = new URL(request.url);
              const mockUrl = new URL(mockData.request.url);
              const requestPath = requestUrl.pathname;
              const mockPath = mockUrl.pathname;
              const requestMethod = (request.method || 'GET').toUpperCase();
              const mockMethod = (mockData.request.method || 'GET').toUpperCase();
              
              if (mockPath === requestPath && mockMethod === requestMethod) {
                if (
                  mockShouldBeIncludedInRequestMatch(mockData, {
                    includePassthroughMocks,
                    filename,
                    scenarioPath,
                  })
                ) {
                  // Resolve query behavior from config
                  const queryBehavior = resolveSimilarMatchQueryBehavior(this.config.useSimilarMatch);
                  
                  // Parse request query params
                  const rawRequestQueryParams: Record<string, string> = {};
                  if (requestUrl.search) {
                    const urlParams = new URLSearchParams(requestUrl.search);
                    for (const [key, value] of urlParams.entries()) {
                      rawRequestQueryParams[key] = value;
                    }
                  }
                  if (request.queryParams) {
                    for (const [key, value] of Object.entries(request.queryParams)) {
                      if (value !== undefined && value !== null) {
                        rawRequestQueryParams[key] = String(value);
                      }
                    }
                  }
                  
                  // Parse mock query params
                  const rawMockQueryParams: Record<string, string> = {};
                  if (mockUrl.search) {
                    const urlParams = new URLSearchParams(mockUrl.search);
                    for (const [key, value] of urlParams.entries()) {
                      rawMockQueryParams[key] = value;
                    }
                  }
                  if (mockData.request.queryParams) {
                    for (const [key, value] of Object.entries(mockData.request.queryParams)) {
                      if (value !== undefined && value !== null) {
                        rawMockQueryParams[key] = String(value);
                      }
                    }
                  }
                  
                  // Apply ignoreQueryParams filter BEFORE conflict check
                  const requestQueryParams = queryBehavior === 'ignore' 
                    ? {} 
                    : filterIgnoredQueryParams(rawRequestQueryParams, this.config.requestMatching?.ignoreQueryParams);
                  const mockQueryParams = queryBehavior === 'ignore' 
                    ? {} 
                    : filterIgnoredQueryParams(rawMockQueryParams, this.config.requestMatching?.ignoreQueryParams);
                  
                  // Calculate query param match score
                  let matchingParams = 0;
                  let conflictingParams = false;
                  
                  // Check for conflicting params (same key, different value)
                  for (const [key, value] of Object.entries(requestQueryParams)) {
                    if (key in mockQueryParams) {
                      if (String(mockQueryParams[key]) === String(value)) {
                        matchingParams++;
                      } else {
                        conflictingParams = true;
                        break;
                      }
                    }
                  }
                  
                  // Check required params if configured
                  let missingRequiredParams = false;
                  if (this.config.similarMatchRequiredParams && this.config.similarMatchRequiredParams.length > 0) {
                    for (const requiredParam of this.config.similarMatchRequiredParams) {
                      const reqHasParam = requiredParam in rawRequestQueryParams;
                      const mockHasParam = requiredParam in rawMockQueryParams;
                      
                      // Both absent = match, continue to next param
                      if (!reqHasParam && !mockHasParam) {
                        continue;
                      }
                      // One present, one absent = mismatch
                      if (!reqHasParam || !mockHasParam) {
                        missingRequiredParams = true;
                        break;
                      }
                      // Both present, check if values match
                      if (String(rawRequestQueryParams[requiredParam]) !== String(rawMockQueryParams[requiredParam])) {
                        missingRequiredParams = true;
                        break;
                      }
                    }
                  }
                  
                  // Skip candidates with conflicting query params or missing required params
                  if (!conflictingParams && !missingRequiredParams) {
                    similarCandidates.push({
                      mockData,
                      filename,
                      filePath,
                      matchScore: matchingParams,
                      timestamp: mockData.timestamp
                    });
                  }
                }
              }
            } catch (e) {
              // Invalid URL, skip
              continue;
            }
          }
        }
      } catch (error) {
        console.warn(`[Mockifyer] Failed to load mock file ${filePath}:`, error);
      }
    }

    // If exact match found, return it
    if (exactMatch) {
      logger.info(`[Mockifyer] Using exact mock match (from file) for ${requestKey}`);
      return exactMatch;
    }
    
    // If no exact match and we have similar candidates, sort and return best
    if (similarCandidates && similarCandidates.length > 0) {
      // Sort by match score (descending), then by timestamp (newest first)
      similarCandidates.sort((a, b) => {
        if (b.matchScore !== a.matchScore) {
          return b.matchScore - a.matchScore;
        }
        return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
      });
      
      const bestMatch = similarCandidates[0];
      logger.info(`[Mockifyer] Using similar mock match (from file) for ${requestKey} (score: ${bestMatch.matchScore})`);
      return {
        mockData: bestMatch.mockData,
        filename: bestMatch.filename,
        filePath: bestMatch.filePath
      };
    }
    
    logger.debug(`[Mockifyer] No mock found in ${files.length} files for: ${requestKey}`);
    return undefined;
  }

  private loadMockData(): void {
    logger.info('[Mockifyer] Loading mock data from:', this.config.mockDataPath);
    logger.info('[Mockifyer] Cache disabled - will read from files on each request');
    
    if (!fs.existsSync(this.config.mockDataPath)) {
      logger.debug('[Mockifyer] Mock data directory does not exist:', this.config.mockDataPath);
    } else {
      const currentScenario = getCurrentScenario(this.config.mockDataPath, this.config.clientId);
      const scenarioPath = getScenarioFolderPath(this.config.mockDataPath, currentScenario);
      if (fs.existsSync(scenarioPath)) {
        const files = this.getAllJsonFiles(scenarioPath);
        logger.debug(`[Mockifyer] Found ${files.length} mock files in scenario "${currentScenario}" (will read on demand)`);
      } else {
        logger.debug(`[Mockifyer] Scenario folder does not exist: ${scenarioPath}`);
      }
    }
  }

  private setupMockResponses(): void {
    // Add request interceptor to handle mock responses
    this.httpClient.interceptors.request.use(async (config) => {
      if (!this.runtimeEnabled) {
        (config as any).__mockifyer_bypass = true;
        return config;
      }

      this.markBypassIfExcludedUrl(config as AxiosRequestConfig);
      const bypassedEarly = this.returnConfigIfBypassed(config as AxiosRequestConfig);
      if (bypassedEarly) {
        return bypassedEarly;
      }

      const notActivated = this.markBypassUnlessActivated(config as AxiosRequestConfig);
      if (notActivated) {
        return notActivated;
      }

      if (!isExplicitProxyScenarioContext(this.config)) {
        logger.warn(
          '[Mockifyer-Axios] Strict proxy scenario: set clientId (lane) or proxy.scenario; passthrough HTTP for this request'
        );
        (config as any).__mockifyer_bypass = true;
        return config;
      }

      this.applyOutboundLaneHeadersToAxiosRequest(config);
      let correlation = await this.applyOutboundCorrelation(config);
      this.stashRequestCorrelation(config, correlation);

      if (this.usesDashboardProxy()) {
        if (this.config.useGlobalAxios) {
          return this.attachDashboardProxyAdapter(config as AxiosRequestConfig);
        }
        return config;
      }

      // Debug: Log what we receive in the interceptor
      logger.debug('[Mockifyer] 📥 Interceptor received config:', {
        method: config.method,
        url: config.url,
        hasData: !!config.data,
        dataType: typeof config.data,
        dataIsString: typeof config.data === 'string',
        dataIsObject: typeof config.data === 'object' && config.data !== null,
        dataKeys: typeof config.data === 'object' && config.data !== null ? Object.keys(config.data) : 'N/A',
        dataPreview: typeof config.data === 'string' 
          ? config.data.substring(0, 100) 
          : typeof config.data === 'object' 
            ? JSON.stringify(config.data).substring(0, 100)
            : String(config.data).substring(0, 100)
      });

      // CRITICAL: Log data before creating request to debug GraphQL
      if (config.method === 'POST' && config.url && config.url.includes('graphql')) {
        logger.debug('[Mockifyer] 🚨 GRAPHQL DEBUG - config.data:', {
          exists: !!config.data,
          type: typeof config.data,
          isString: typeof config.data === 'string',
          isObject: typeof config.data === 'object' && config.data !== null,
          value: config.data ? (typeof config.data === 'string' ? config.data.substring(0, 200) : JSON.stringify(config.data).substring(0, 200)) : 'UNDEFINED'
        });
      }

      // Anonymize query params before matching (same as when saving)
      // Normalize empty params: treat {} the same as undefined
      const rawParams = config.params || {};
      const anonymizedQueryParams = this.anonymizeQueryParams(rawParams);
      // Normalize empty params object to undefined for consistent matching
      const normalizedParams = anonymizedQueryParams && Object.keys(anonymizedQueryParams).length > 0 
        ? anonymizedQueryParams 
        : undefined;
      
      // Normalize URL: remove trailing ? if params are empty (axios might add it)
      let normalizedUrl = config.url || '';
      if (normalizedUrl.endsWith('?') && !normalizedParams) {
        normalizedUrl = normalizedUrl.slice(0, -1);
      }
      
      const request: StoredRequest = {
        method: config.method || 'GET',
        url: normalizedUrl,
        headers: config.headers || {},
        data: config.data,
        queryParams: normalizedParams
      };

      // CRITICAL: Log request data after creation
      if (request.method === 'POST' && request.url && request.url.includes('graphql')) {
        logger.debug('[Mockifyer] 🚨 GRAPHQL DEBUG - request.data:', {
          exists: !!request.data,
          type: typeof request.data,
          value: request.data ? (typeof request.data === 'string' ? request.data.substring(0, 200) : JSON.stringify(request.data).substring(0, 200)) : 'UNDEFINED'
        });
      }

      // Debug logging for GraphQL requests
      if (request.method === 'POST' && request.data) {
        try {
          let bodyData = request.data;
          if (typeof request.data === 'string') {
            try {
              bodyData = JSON.parse(request.data);
            } catch (e) {
              // Not JSON
            }
          }
          if (typeof bodyData === 'object' && bodyData !== null && bodyData.query) {
            logger.debug('[Mockifyer] 🔷 GraphQL Request (mock mode):', {
              url: request.url,
              query: bodyData.query.substring(0, 100) + '...',
              variables: bodyData.variables,
              variablesType: typeof bodyData.variables
            });
          }
        } catch (e) {
          // Ignore parsing errors
        }
      }

      const requestKey = this.generateRequestKey(request);
      logger.debug(`[Mockifyer] 🔑 Generated request key: ${requestKey.substring(0, 200)}${requestKey.length > 200 ? '...' : ''}`);
      logger.debug(`[Mockifyer] 📊 Request details for key generation:`, {
        method: request.method,
        url: request.url,
        hasData: !!request.data,
        dataType: typeof request.data
      });

      const requestBaseUrl = config.baseURL || this.config.baseUrl;
      this.domainPathRules.discover(request.url, requestBaseUrl);
      const trafficGate = this.domainPathRules.getTrafficGate(request.url, requestBaseUrl);
      (config as any).__mockifyer_domain_path_may_record = trafficGate.mayRecord;
      if (!trafficGate.mayReplay) {
        logger.debug(
          `[Mockifyer] Domain path rules: replay denied for ${request.method} ${request.url}` +
            (trafficGate.matchedDomainPath ? ` (rule: ${trafficGate.matchedDomainPath})` : ' (allowlist unmatched)')
        );
        (config as any).__mockifyer_requestKey = requestKey;
        (config as any).__mockifyer_startTime = Date.now();
        return config;
      }

      const cachedMock = await this.findBestMatchingMock(request);
      if (cachedMock) {
        const { mockData, filename, filePath } = cachedMock;
        correlation = this.bindStoredHopId(config, mockData, correlation) ?? correlation;
        if (!mockShouldServeStoredBody(mockData)) {
          (config as any).__mockifyer_matchedMock = cachedMock;
          (config as any).__mockifyer_requestKey = requestKey;
          (config as any).__mockifyer_startTime = Date.now();
        } else {
        const hitScenarioPath = getScenarioFolderPath(
          this.config.mockDataPath,
          getCurrentScenario(this.config.mockDataPath, this.config.clientId)
        );
        ensureOverrideGroupRuntimeForScenarioPath(hitScenarioPath, { clientId: this.config.clientId });
        
        if (mockData.responseDelayMs && mockData.responseDelayMs > 0) {
          const signal = config?.signal as AbortSignal | undefined;
          if (signal?.aborted) {
            // Use axios CanceledError if available, otherwise create a cancel-like error
            const CanceledError = (axios as any).CanceledError;
            if (CanceledError) {
              throw new CanceledError('The operation was aborted.');
            }
            const err = new Error('The operation was aborted.') as Error & { code?: string };
            err.code = 'ERR_CANCELED';
            throw err;
          }
          await new Promise<void>((resolve, reject) => {
            const timeoutId = setTimeout(resolve, mockData.responseDelayMs);
            if (signal) {
              const abortHandler = () => {
                clearTimeout(timeoutId);
                // Use axios CanceledError if available, otherwise create a cancel-like error
                const CanceledError = (axios as any).CanceledError;
                if (CanceledError) {
                  reject(new CanceledError('The operation was aborted.'));
                } else {
                  const err = new Error('The operation was aborted.') as Error & { code?: string };
                  err.code = 'ERR_CANCELED';
                  reject(err);
                }
              };
              signal.addEventListener('abort', abortHandler, { once: true });
            }
          });
        }

        const mockResponseBody = this.prepareStoredResponseBody(mockData, filename, hitScenarioPath);
        const effectiveStatus = mockData.statusOverride ?? mockData.response.status;
        this.logNetworkEvent(
          {
            method: (request.method || 'GET').toUpperCase(),
            url: this.resolveLoggedRequestUrl(config, request.url),
            source: 'mock-hit',
            status: effectiveStatus,
            requestHash: networkEventHashFromRequestKey(requestKey),
            requestBody: request.data,
            responseBody: mockResponseBody,
          },
          correlation,
          request.headers ?? config.headers
        );
        // Add mockifyer headers to indicate this is a mocked response
        const responseHeaders = {
          ...mockData.response.headers,
          'x-mockifyer': 'true',
          'x-mockifyer-timestamp': mockData.timestamp,
          'x-mockifyer-filename': filename,
          'x-mockifyer-filepath': filePath
        };

        logger.debug('[Mockifyer] Returning mock response with headers:', Object.keys(responseHeaders));
        logger.debug('[Mockifyer] Mock headers:', responseHeaders);
        
        // Axios client - use adapter
        const axiosHeaders = new AxiosHeaders();
        Object.entries(responseHeaders).forEach(([key, value]) => {
          axiosHeaders.set(key, value);
        });
        
        const mockResponse: AxiosResponse = {
          data: mockResponseBody,
          status: effectiveStatus,
          statusText: 'OK',
          headers: axiosHeaders,
          config: config as any,
          request: {}
        };
        
        // Safely get keys from AxiosHeaders (it might not have .keys() method in all Axios versions)
        try {
          if (typeof (axiosHeaders as any).keys === 'function') {
            logger.debug('[Mockifyer] AxiosHeaders keys:', Array.from((axiosHeaders as any).keys()));
          } else {
            // Fallback: use Object.keys on the plain headers object
            logger.debug('[Mockifyer] AxiosHeaders keys:', Object.keys(responseHeaders));
          }
        } catch (e) {
          logger.debug('[Mockifyer] AxiosHeaders keys:', Object.keys(responseHeaders));
        }
        logger.debug('[Mockifyer] Checking x-mockifyer in AxiosHeaders:', axiosHeaders.get('x-mockifyer'));
        
        return {
          ...config,
          adapter: () => {
            logger.debug('[Mockifyer] Adapter called, returning mock response');
            logger.debug('[Mockifyer] Mock response headers type:', typeof mockResponse.headers);
            logger.debug('[Mockifyer] Mock response headers forEach:', typeof (mockResponse.headers as any).forEach);
            return Promise.resolve(mockResponse);
          }
        } as any;
        }
      }

      if (this.config.failOnMissingMock) {
        throw new Error(`No mock data found for request: ${this.generateRequestKey(request)}`);
      }

      // Same key the matcher used. saveResponse after setRecordMode(true) must not invent a second key.
      (config as any).__mockifyer_requestKey = requestKey;
      (config as any).__mockifyer_startTime = Date.now();
      return config;
    });
  }

  private setupMatchedMockLiveResponseInterceptor(): void {
    this.httpClient.interceptors.response.use(async (response: HTTPResponse) => {
      if ((response.config as any)?.__mockifyer_bypass) {
        return response;
      }

      // Adapter-served mocks are already logged as mock-hit. Still unwrap nested
      // service hops that arrived on the body (proxy replay / include-trace).
      if (this.responseHasMockifyerMarker(response)) {
        this.unwrapResponseInlineTrace(response);
        return response;
      }

      const matchedMock = (response.config as any).__mockifyer_matchedMock as CachedMockData | undefined;
      if (matchedMock) {
        return this.applyLiveRefreshToAxiosResponse(response as HTTPResponse, matchedMock);
      }

      // Real upstream without live-refresh: still unwrap nested { data, mockifyerTrace }
      // so callers see business data and child hops merge into the parent buffer.
      const startTime = (response.config as any).__mockifyer_startTime;
      const durationMs =
        typeof startTime === 'number'
          ? Date.now() - startTime
          : typeof (response.config as any)?.metadata?.durationMs === 'number'
            ? (response.config as any).metadata.durationMs
            : undefined;

      this.logNetworkEvent(
        {
          method: (response.config?.method || 'GET').toUpperCase(),
          url: this.resolveLoggedRequestUrl(response.config),
          source: 'upstream',
          status: response.status,
          durationMs,
          requestBody: response.config?.data,
          responseBody: response.data,
        },
        this.readRequestCorrelation(response.config),
        response.config?.headers
      );
      this.unwrapResponseInlineTrace(response);

      // This interceptor is installed only when recordMode started off. setRecordMode(true)
      // does not add the record-mode response interceptor, so save here when the live flag is on.
      // useGlobalAxios records on the global axios interceptor instead (same instance would double-save).
      if (!this.config.useGlobalAxios && this.config.recordMode && !this.config.proxy?.baseUrl) {
        await this.saveResponse(response);
      }

      return response;
    });
  }

  /** True when the response was served from a mock (or limit-reached stub). */
  private responseHasMockifyerMarker(response: HTTPResponse): boolean {
    const headers = response.headers as
      | { get?: (name: string) => unknown }
      | Record<string, unknown>
      | undefined;
    if (!headers) {
      return false;
    }
    if (typeof headers.get === 'function') {
      return (
        headers.get('x-mockifyer') === 'true' ||
        headers.get('x-mockifyer-limit-reached') === 'true'
      );
    }
    const plain = headers as Record<string, unknown>;
    const keys = Object.keys(plain);
    const mockKey = keys.find((key) => key.toLowerCase() === 'x-mockifyer');
    if (mockKey && plain[mockKey] === 'true') {
      return true;
    }
    const limitKey = keys.find((key) => key.toLowerCase() === 'x-mockifyer-limit-reached');
    return Boolean(limitKey && plain[limitKey] === 'true');
  }

  private setupDashboardProxyResponseInterceptor(): void {
    this.httpClient.interceptors.response.use(async (response: HTTPResponse) => {
      if ((response.config as any)?.__mockifyer_bypass || (response.config as any)?.__mockifyer_skip_save) {
        return response;
      }
      if (this.config.proxy?.baseUrl && this.config.proxy?.mirrorRecordedMocksToClient) {
        const rec = response.mockifyerProxyRecording;
        if (rec) {
          await mirrorProxyRecordingToClient({
            config: this.config,
            mockDataPath: this.config.mockDataPath,
            recording: rec,
            databaseProvider: this.databaseProvider,
            databaseProviderInitPromise: this.databaseProviderInitPromise,
            logPrefix: 'Mockifyer-Axios',
          });
        }
      }
      return response;
    });
  }

  private setupInterceptors(): void {
    // Always set up request interceptor to check limits
    // In record mode, only check for mocks if recordSameEndpoints is false
    // This allows re-recording when recordSameEndpoints is true
    // When recordSameEndpoints is false, use existing mocks to avoid unnecessary API calls
    this.httpClient.interceptors.request.use(async (config) => {
      if (!this.runtimeEnabled) {
        (config as any).__mockifyer_bypass = true;
        return config;
      }

      this.markBypassIfExcludedUrl(config as AxiosRequestConfig);
      const bypassedEarly = this.returnConfigIfBypassed(config as AxiosRequestConfig);
      if (bypassedEarly) {
        return bypassedEarly;
      }

      const notActivated = this.markBypassUnlessActivated(config as AxiosRequestConfig);
      if (notActivated) {
        return notActivated;
      }

      if (!isExplicitProxyScenarioContext(this.config)) {
        (config as any).__mockifyer_bypass = true;
        return config;
      }

      this.applyOutboundLaneHeadersToAxiosRequest(config);
      let correlation = await this.applyOutboundCorrelation(config);
      this.stashRequestCorrelation(config, correlation);

      if (this.usesDashboardProxy()) {
        if (this.config.useGlobalAxios) {
          return this.attachDashboardProxyAdapter(config as AxiosRequestConfig);
        }
        return config;
      }

      // In record mode, only check for mocks if recordSameEndpoints is false
      if (this.config.recordSameEndpoints !== true) {
        // CRITICAL: This log proves new code is running
        logger.debug('[Mockifyer] 🆕 NEW CODE RUNNING - Interceptor called for:', config.method, config.url, {
          hasParams: !!config.params,
          params: config.params,
          allKeys: Object.keys(config)
        });
        
        // CRITICAL DEBUG: Log what we receive
        if (config.method === 'POST' && config.url && config.url.includes('graphql')) {
          logger.debug('[Mockifyer] 🚨 SETUPINTERCEPTORS - config received:', {
            method: config.method,
            url: config.url,
            hasData: !!config.data,
            dataType: typeof config.data,
            dataValue: config.data ? (typeof config.data === 'string' ? config.data.substring(0, 200) : JSON.stringify(config.data).substring(0, 200)) : 'UNDEFINED',
            allConfigKeys: Object.keys(config)
          });
        }

        // CRITICAL: Log config.data BEFORE creating request
        if (config.method === 'POST' && config.url && config.url.includes('graphql')) {
          logger.debug('[Mockifyer] 🚨 BEFORE creating request - config.data:', {
            exists: !!config.data,
            type: typeof config.data,
            value: config.data ? (typeof config.data === 'string' ? config.data.substring(0, 300) : JSON.stringify(config.data).substring(0, 300)) : 'UNDEFINED',
            allConfigKeys: Object.keys(config)
          });
        }

        // Anonymize query params before matching (same as when saving)
        const rawParams = config.params || {};
        const anonymizedQueryParams = this.anonymizeQueryParams(rawParams);
        // Normalize empty params object to undefined for consistent matching
        const normalizedParams = anonymizedQueryParams && Object.keys(anonymizedQueryParams).length > 0 
          ? anonymizedQueryParams 
          : undefined;
        
        // Normalize URL: remove trailing ? if params are empty (axios might add it)
        let normalizedUrl = config.url || '';
        if (normalizedUrl.endsWith('?') && !normalizedParams) {
          normalizedUrl = normalizedUrl.slice(0, -1);
        }
        
        const request: StoredRequest = {
          method: config.method || 'GET',
          url: normalizedUrl,
          headers: config.headers || {}, // Headers are not part of the key, but included for reference
          data: config.data, // This should include the GraphQL query and variables
          queryParams: normalizedParams
        };

        // CRITICAL DEBUG: Log what we create
        if (request.method === 'POST' && request.url && request.url.includes('graphql')) {
          logger.debug('[Mockifyer] 🚨 AFTER creating request - request.data:', {
            method: request.method,
            url: request.url,
            hasData: !!request.data,
            dataType: typeof request.data,
            dataValue: request.data ? (typeof request.data === 'string' ? request.data.substring(0, 300) : JSON.stringify(request.data).substring(0, 300)) : 'UNDEFINED',
            fullRequest: JSON.stringify(request).substring(0, 500)
          });
        }

        // Debug logging for GraphQL requests
        if (request.method === 'POST' && request.data) {
          try {
            let bodyData = request.data;
            if (typeof request.data === 'string') {
              try {
                bodyData = JSON.parse(request.data);
              } catch (e) {
                // Not JSON
              }
            }
            if (typeof bodyData === 'object' && bodyData !== null && bodyData.query) {
              logger.debug('[Mockifyer] 🔷 GraphQL Request detected:', {
                url: request.url,
                query: bodyData.query.substring(0, 100) + '...',
                variables: bodyData.variables,
                variablesType: typeof bodyData.variables,
                variablesKeys: bodyData.variables ? Object.keys(bodyData.variables) : []
              });
            }
          } catch (e) {
            // Ignore parsing errors
          }
        }

        const requestKey = this.generateRequestKey(request);
        
        // CRITICAL: Check for mocks FIRST, even if request is already processing
        // This ensures that when multiple requests to the same endpoint run sequentially,
        // they all use the mock instead of making real API calls
        const requestBaseUrl = config.baseURL || this.config.baseUrl;
        this.domainPathRules.discover(request.url, requestBaseUrl);
        const trafficGate = this.domainPathRules.getTrafficGate(request.url, requestBaseUrl);
        (config as any).__mockifyer_domain_path_may_record = trafficGate.mayRecord;
        if (!trafficGate.mayReplay) {
          (config as any).__mockifyer_requestKey = requestKey;
          (config as any).__mockifyer_startTime = Date.now();
          return config;
        }

        let cachedMock: CachedMockData | undefined;
        try {
          cachedMock = await this.findBestMatchingMock(request);
          logger.debug(`[Mockifyer] 🔍 Mock lookup result for ${requestKey}:`, {
            found: !!cachedMock,
            filename: cachedMock?.filename,
            url: request.url,
            method: request.method,
            isAlreadyProcessing: this.processingRequests.has(requestKey)
          });
        } catch (error) {
          console.error(`[Mockifyer] ❌ Error during mock lookup:`, error);
        }
        
        // If mock found, use it regardless of processingRequests status
        if (cachedMock) {
          const { mockData, filename, filePath } = cachedMock;
          correlation = this.bindStoredHopId(config, mockData, correlation) ?? correlation;
          if (!mockShouldServeStoredBody(mockData)) {
            logger.debug(`[Mockifyer] 🔄 Live refresh for ${requestKey}, deferring to upstream`);
            (config as any).__mockifyer_matchedMock = cachedMock;
            (config as any).__mockifyer_requestKey = requestKey;
            (config as any).__mockifyer_startTime = Date.now();
          } else {
          logger.debug(`[Mockifyer] ✅ Found mock for ${requestKey}, using it (even if already processing)`);
          // Use existing mock instead of making real API call
          // This is correct behavior - we have a mock, so use it
          
          const hitScenarioPath = getScenarioFolderPath(
            this.config.mockDataPath,
            getCurrentScenario(this.config.mockDataPath, this.config.clientId)
          );
          ensureOverrideGroupRuntimeForScenarioPath(hitScenarioPath, { clientId: this.config.clientId });
          
          if (mockData.responseDelayMs && mockData.responseDelayMs > 0) {
            const signal = config?.signal as AbortSignal | undefined;
            if (signal?.aborted) {
              // Use axios CanceledError if available, otherwise create a cancel-like error
              const CanceledError = (axios as any).CanceledError;
              if (CanceledError) {
                throw new CanceledError('The operation was aborted.');
              }
              const err = new Error('The operation was aborted.') as Error & { code?: string };
              err.code = 'ERR_CANCELED';
              throw err;
            }
            await new Promise<void>((resolve, reject) => {
              const timeoutId = setTimeout(resolve, mockData.responseDelayMs);
              if (signal) {
                const abortHandler = () => {
                  clearTimeout(timeoutId);
                  // Use axios CanceledError if available, otherwise create a cancel-like error
                  const CanceledError = (axios as any).CanceledError;
                  if (CanceledError) {
                    reject(new CanceledError('The operation was aborted.'));
                  } else {
                    const err = new Error('The operation was aborted.') as Error & { code?: string };
                    err.code = 'ERR_CANCELED';
                    reject(err);
                  }
                };
                signal.addEventListener('abort', abortHandler, { once: true });
              }
            });
          }
          
          const responseHeaders = {
            ...mockData.response.headers,
            'x-mockifyer': 'true',
            'x-mockifyer-timestamp': mockData.timestamp,
            'x-mockifyer-filename': filename,
            'x-mockifyer-filepath': filePath
          };

          const axiosHeaders = new AxiosHeaders();
          Object.entries(responseHeaders).forEach(([key, value]) => {
            axiosHeaders.set(key, value);
          });

          logger.debug(`[Mockifyer] ✅ Found mock, returning mock response for ${requestKey}`);
          
          const effectiveStatus = mockData.statusOverride ?? mockData.response.status;
          
          // Axios client - use adapter
          const mockResponse: AxiosResponse = {
            data: this.prepareStoredResponseBody(
              mockData,
              filename,
              hitScenarioPath
            ),
            status: effectiveStatus,
            statusText: 'OK',
            headers: axiosHeaders,
            config: config as any,
            request: {}
          };
          
          const adapterConfig = {
            ...config,
            adapter: () => {
              logger.debug(`[Mockifyer] 📦 Adapter called, returning mock response for ${requestKey}`);
              
              // CRITICAL: Mark this as a mock response so response interceptor can detect it
              (mockResponse.config as any).__mockifyer_isMock = true;
              
              // CRITICAL: Store headers in config to preserve them if axios strips them from response
              // Extract headers as plain object to avoid AxiosHeaders serialization issues
              let preservedHeaders: Record<string, string> = {};
              if (mockResponse.headers) {
                if (typeof (mockResponse.headers as any).toJSON === 'function') {
                  preservedHeaders = (mockResponse.headers as any).toJSON();
                } else if (typeof (mockResponse.headers as any).forEach === 'function') {
                  (mockResponse.headers as any).forEach((value: string, key: string) => {
                    if (value !== undefined && value !== null) {
                      preservedHeaders[key.toLowerCase()] = String(value);
                    }
                  });
                } else if (typeof mockResponse.headers === 'object') {
                  Object.entries(mockResponse.headers).forEach(([key, value]) => {
                    if (value !== undefined && value !== null) {
                      preservedHeaders[key.toLowerCase()] = String(value);
                    }
                  });
                }
              }
              (mockResponse.config as any).__mockifyer_headers = preservedHeaders;
              
              return Promise.resolve(mockResponse);
            }
          } as any;
          
          logger.debug(`[Mockifyer] ✅ Returning config with adapter for mock response. Has adapter: ${!!adapterConfig.adapter}`);
          return adapterConfig;
          }
        }
        
        // No mock found - check if already processing to prevent infinite loops
        if (this.processingRequests.has(requestKey)) {
          logger.warn(`[Mockifyer] ⚠️ Already processing ${requestKey} and no mock found, skipping to prevent infinite loop`);
          // CRITICAL: Preserve all config properties including params when returning early
          const returnConfig = { ...config };
          // Explicitly preserve params - they might be lost in the spread
          if (config.params) {
            returnConfig.params = config.params;
            logger.debug(`[Mockifyer] Preserved params in early return:`, returnConfig.params);
          }
          return returnConfig;
        }
        
        // Check request limit BEFORE making real API call (only if no mock found and in record mode)
        if (this.config.recordMode) {
          const limitCheck = checkRequestLimit(this.config.mockDataPath);
          if (limitCheck.limitReached && limitCheck.error) {
            console.warn(`[Mockifyer] ⚠️ ${limitCheck.error.message}`);
            
            // Return a mock error response instead of making a real API call
            const responseHeaders = {
              'x-mockifyer': 'true',
              'x-mockifyer-limit-reached': 'true',
              'content-type': 'application/json'
            };

            const axiosHeaders = new AxiosHeaders();
            Object.entries(responseHeaders).forEach(([key, value]) => {
              axiosHeaders.set(key, value);
            });

            const mockErrorResponse: AxiosResponse = {
              data: {
                error: limitCheck.error.message,
                message: limitCheck.error.message,
                limitReached: true,
                maxRequests: limitCheck.error.maxRequests,
                currentScenario: limitCheck.error.currentScenario
              },
              status: 429, // Too Many Requests
              statusText: 'Too Many Requests',
              headers: axiosHeaders,
              config: config as any,
              request: {}
            };
            
            const adapterConfig = {
              ...config,
              adapter: () => {
                logger.debug(`[Mockifyer] 📦 Returning limit error response for ${requestKey}`);
                // Mark as mock response
                (mockErrorResponse.config as any).__mockifyer_isMock = true;
                return Promise.resolve(mockErrorResponse);
              }
            } as any;
            
            return adapterConfig;
          }
        }
        
        logger.debug(`[Mockifyer] 🔍 Processing request: ${requestKey}`);
        if (request.method === 'POST' && request.data) {
          logger.debug(`[Mockifyer] 📦 Request data type: ${typeof request.data}, isString: ${typeof request.data === 'string'}`);
        }
        this.processingRequests.add(requestKey);
        
        try {
          // No mock found - will make real API call (this is correct)
          logger.debug(`[Mockifyer] ❌ No mock found for ${requestKey}, will make real API call`);
          logger.debug(`[Mockifyer] Returning config with params:`, {
            url: config.url,
            method: config.method,
            hasParams: !!config.params,
            params: config.params,
            // httpClientType removed - axios only
            allKeys: Object.keys(config)
          });
          // CRITICAL: Don't delete from processingRequests here - wait until after performRequest completes
          // We'll delete it in the response interceptor after the request completes
          
          // CRITICAL: Always preserve params - they're needed for performRequest to add them to the URL
          const returnConfig = { ...config };
          // Always preserve params property, even if it's undefined
          returnConfig.params = config.params;
          logger.debug(`[Mockifyer] Return config has params:`, !!returnConfig.params, returnConfig.params);
          if (!returnConfig.params) {
            console.warn(`[Mockifyer] ⚠️ WARNING: params are missing from config! Original config had:`, {
              hasParams: !!config.params,
              params: config.params,
              allKeys: Object.keys(config)
            });
          }
          // Store requestKey on config so response interceptor can clean it up
          (returnConfig as any).__mockifyer_requestKey = requestKey;
          // Store request start time for duration calculation
          (returnConfig as any).__mockifyer_startTime = Date.now();
          return returnConfig;
        } catch (error) {
          console.error(`[Mockifyer] ❌ Error processing ${requestKey}:`, error);
          this.processingRequests.delete(requestKey);
          throw error;
        }
        // End of recordSameEndpoints !== true block
      } else {
        // recordSameEndpoints is true - always make real API calls, don't check for mocks
        // But we still need to check the limit before making real API calls!
        if (this.config.recordMode) {
          const limitCheck = checkRequestLimit(this.config.mockDataPath);
          if (limitCheck.limitReached && limitCheck.error) {
            console.warn(`[Mockifyer] ⚠️ ${limitCheck.error.message}`);
            
            // Generate request key for consistency
            const rawParams = config.params || {};
            const anonymizedQueryParams = this.anonymizeQueryParams(rawParams);
            const normalizedParams = anonymizedQueryParams && Object.keys(anonymizedQueryParams).length > 0 
              ? anonymizedQueryParams 
              : undefined;
            
            let normalizedUrl = config.url || '';
            if (normalizedUrl.endsWith('?') && !normalizedParams) {
              normalizedUrl = normalizedUrl.slice(0, -1);
            }
            
            const request: StoredRequest = {
              method: config.method || 'GET',
              url: normalizedUrl,
              headers: config.headers || {},
              data: config.data,
              queryParams: normalizedParams
            };
            const requestKey = this.generateRequestKey(request);
            
            // Return a mock error response instead of making a real API call
            const responseHeaders = {
              'x-mockifyer': 'true',
              'x-mockifyer-limit-reached': 'true',
              'content-type': 'application/json'
            };

            const axiosHeaders = new AxiosHeaders();
            Object.entries(responseHeaders).forEach(([key, value]) => {
              axiosHeaders.set(key, value);
            });

            const mockErrorResponse: AxiosResponse = {
              data: {
                error: limitCheck.error.message,
                message: limitCheck.error.message,
                limitReached: true,
                maxRequests: limitCheck.error.maxRequests,
                currentScenario: limitCheck.error.currentScenario
              },
              status: 429, // Too Many Requests
              statusText: 'Too Many Requests',
              headers: axiosHeaders,
              config: config as any,
              request: {}
            };
            
            const adapterConfig = {
              ...config,
              adapter: () => {
                logger.debug(`[Mockifyer] 📦 Returning limit error response (recordSameEndpoints=true) for ${requestKey}`);
                // Mark as mock response
                (mockErrorResponse.config as any).__mockifyer_isMock = true;
                return Promise.resolve(mockErrorResponse);
              }
            } as any;
            
            return adapterConfig;
          }
        }
        // If recordSameEndpoints is true, just return config to proceed with real API call
        return config;
      }
    });

    // Add response interceptor to record responses (only for real API calls)
    // Skip recording if this is a mocked response (has x-mockifyer header)
    // CRITICAL: When useGlobalAxios is true, interceptors are added to global axios instead
    // So we only register on httpClient when useGlobalAxios is false
    if (!this.config.useGlobalAxios) {
      this.httpClient.interceptors.response.use(
      (response) => {
        if ((response.config as any).__mockifyer_bypass) {
          return response;
        }

        logger.debug('[Mockifyer] 🎯 Response interceptor called!', {
          url: response.config?.url,
          status: response.status,
          hasConfig: !!response.config,
          headersType: typeof response.headers,
          hasHeaders: !!response.headers
        });
        
        // CRITICAL: Clean up processingRequests after request completes
        // This prevents infinite loops when useGlobalFetch: true
        const requestKey = (response.config as any).__mockifyer_requestKey;
        if (requestKey) {
          this.processingRequests.delete(requestKey);
          logger.debug(`[Mockifyer] ✅ Removed ${requestKey} from processingRequests after request completed`);
        }
        
        // Check if this is a mocked response - if so, don't record it
        // First check the flag set by the adapter
        let isMocked = !!(response.config as any).__mockifyer_isMock;
        logger.debug(`[Mockifyer] 🔍 Checking if response is mocked (local axios):`, {
          hasConfig: !!response.config,
          hasMockFlag: !!(response.config as any).__mockifyer_isMock,
          hasHeaders: !!response.headers,
          headersType: typeof response.headers,
          hasGetMethod: typeof (response.headers as any)?.get === 'function'
        });
        
        // If not already marked as mock, check headers
        if (!isMocked && response.headers) {
          logger.debug(`[Mockifyer] 🔍 Checking headers for x-mockifyer. Headers type: ${typeof response.headers}, isFunction: ${typeof (response.headers as any).get === 'function'}`);
          
          if (typeof (response.headers as any).get === 'function') {
            // AxiosHeaders instance - use get method (case-insensitive)
            const headerValue = (response.headers as any).get('x-mockifyer');
            isMocked = headerValue === 'true';
            logger.debug(`[Mockifyer] 🔍 AxiosHeaders.get('x-mockifyer'): ${headerValue}, isMocked: ${isMocked}`);
          } else if (typeof (response.headers as any).forEach === 'function') {
            // AxiosHeaders instance but without get method - use forEach
            (response.headers as any).forEach((value: string, key: string) => {
              if (key.toLowerCase() === 'x-mockifyer') {
                logger.debug(`[Mockifyer] 🔍 Found x-mockifyer via forEach: ${value}`);
                isMocked = value === 'true';
              }
            });
          } else if (typeof response.headers === 'object' && !Array.isArray(response.headers)) {
            // Plain object - check case-insensitively (axios normalizes headers to lowercase)
            const headers = response.headers as any;
            const headerKeys = Object.keys(headers);
            logger.debug(`[Mockifyer] 🔍 Plain object headers. Keys:`, headerKeys.slice(0, 15));
            const mockifyerKey = headerKeys.find(key => key.toLowerCase() === 'x-mockifyer');
            if (mockifyerKey) {
              isMocked = headers[mockifyerKey] === 'true';
              logger.debug(`[Mockifyer] 🔍 Found x-mockifyer header with key "${mockifyerKey}": ${headers[mockifyerKey]}, isMocked: ${isMocked}`);
            } else {
              logger.debug(`[Mockifyer] 🔍 No x-mockifyer header found in headers. Available keys:`, headerKeys.slice(0, 10));
            }
          }
        } else if (!isMocked) {
          logger.debug(`[Mockifyer] 🔍 No headers object found in response`);
        }
        
        logger.debug(`[Mockifyer] 🔍 Final isMocked check result (local axios): ${isMocked}`);
        
        // Also check for limit reached header
        let isLimitReached = false;
        if (response.headers) {
          if (typeof (response.headers as any).get === 'function') {
            isLimitReached = (response.headers as any).get('x-mockifyer-limit-reached') === 'true';
          } else if (typeof response.headers === 'object' && !Array.isArray(response.headers)) {
            const headers = response.headers as any;
            const limitKey = Object.keys(headers).find(key => key.toLowerCase() === 'x-mockifyer-limit-reached');
            if (limitKey && headers[limitKey] === 'true') {
              isLimitReached = true;
            }
          }
        }
        
        if (isMocked || isLimitReached) {
          logger.debug('[Mockifyer] ✅ Skipping recording - this is a mocked response' + (isLimitReached ? ' (limit reached)' : ''));
          this.unwrapResponseInlineTrace(response);
          return response;
        } else {
          logger.warn('[Mockifyer] ⚠️ Response is NOT mocked, will record it');
        }

        const matchedMock = (response.config as any).__mockifyer_matchedMock as CachedMockData | undefined;
        if (matchedMock) {
          return this.applyLiveRefreshToAxiosResponse(response as HTTPResponse, matchedMock);
        }
        
        // Use the request key from the request interceptor if available
        // This ensures we use the same key that was used for matching
        let requestKeyForRecording = (response.config as any).__mockifyer_requestKey;
        
        // Fallback: generate key if not stored (shouldn't happen, but safety check)
        if (!requestKeyForRecording) {
          // Normalize empty params: treat {} the same as undefined for consistent matching
          const rawParams = response.config.params || {};
          const normalizedParams = rawParams && Object.keys(rawParams).length > 0 ? rawParams : undefined;
          
          // Normalize URL: remove trailing ? if params are empty (axios might add it)
          let normalizedUrl = response.config.url || '';
          if (normalizedUrl.endsWith('?') && !normalizedParams) {
            normalizedUrl = normalizedUrl.slice(0, -1);
          }
          
          requestKeyForRecording = this.generateRequestKey({
            method: response.config.method?.toUpperCase() || 'GET',
            url: normalizedUrl,
            headers: {},
            data: response.config.data, // CRITICAL: Include data for POST requests (GraphQL)
            queryParams: normalizedParams
          });
        }
        
        logger.info(`[Mockifyer] 📹 Recording response for: ${requestKeyForRecording}`);
        
        // Store the request key on the response config so saveResponse can use it
        (response.config as any).__mockifyer_requestKey = requestKeyForRecording;

        this.logNetworkEvent(
          {
            method: (response.config.method || 'GET').toUpperCase(),
            url: this.resolveLoggedRequestUrl(response.config),
            source: 'upstream',
            status: response.status,
            requestBody: response.config.data,
            responseBody: response.data,
          },
          this.readRequestCorrelation(response.config),
          response.config.headers
        );
        this.unwrapResponseInlineTrace(response);

        // Only save locally if recordMode is enabled AND we're not proxying upstream calls.
        if (this.config.recordMode && !this.config.proxy?.baseUrl) {
          this.saveResponse(response as HTTPResponse);
        }
        return response;
      },
      (error) => {
        if ((error.config as any)?.__mockifyer_bypass) {
          return this.rejectWithMockifyerRequestId(error);
        }

        const errUrl = error.config?.url || '';
        if (errUrl) {
          this.logNetworkEvent(
            {
              method: (error.config?.method || 'GET').toUpperCase(),
              url: this.resolveLoggedRequestUrl(error.config, errUrl),
              source: 'error',
              status: error.response?.status,
              errorMessage: error?.message ?? String(error),
              requestBody: error.config?.data,
              responseBody: error.response?.data,
            },
            this.readRequestCorrelation(error.config),
            error.config?.headers
          );
        }

        // CRITICAL: Clean up processingRequests after request fails
        // This prevents infinite loops when useGlobalFetch: true
        if (error.config) {
          const requestKey = (error.config as any).__mockifyer_requestKey;
          if (requestKey) {
            this.processingRequests.delete(requestKey);
            logger.debug(`[Mockifyer] ✅ Removed ${requestKey} from processingRequests after request failed`);
          }
        }
        
        if (error.response) {
          // Check if this is a mocked error response
          // Headers can be AxiosHeaders instance or plain object, and keys might be lowercase
          let isMocked = false;
          if (error.response.headers) {
            if (typeof (error.response.headers as any).get === 'function') {
              // AxiosHeaders instance - use get method (case-insensitive)
              isMocked = (error.response.headers as any).get('x-mockifyer') === 'true';
            } else if (typeof error.response.headers === 'object' && !Array.isArray(error.response.headers)) {
              // Plain object - check case-insensitively (axios normalizes headers to lowercase)
              const headers = error.response.headers as any;
              isMocked = Object.keys(headers).some(key => 
                key.toLowerCase() === 'x-mockifyer' && headers[key] === 'true'
              );
            }
          }
          
          if (isMocked) {
            logger.debug('[Mockifyer] Skipping recording - this is a mocked error response');
            return this.rejectWithMockifyerRequestId(error);
          }
          
          // Use the request key from the request interceptor if available
          const errorRequestKey = (error.config as any)?.__mockifyer_requestKey;
          if (errorRequestKey && error.response?.config) {
            (error.response.config as any).__mockifyer_requestKey = errorRequestKey;
          }
          
          logger.info('[Mockifyer] Recording error response for:', {
            method: error.response.config.method?.toUpperCase() || 'GET',
            url: error.response.config.url,
            status: error.response.status,
            requestKey: errorRequestKey || 'not found'
          });
          // Only save locally if recordMode is enabled AND we're not proxying upstream calls.
          if (this.config.recordMode && !this.config.proxy?.baseUrl) {
            this.saveResponse(error.response as HTTPResponse);
          }
        }
        return this.rejectWithMockifyerRequestId(error);
      }
    );
    } else {
      logger.warn('[Mockifyer] ⚠️ useGlobalAxios is true, response interceptor will be added to global axios instead');
    }
  }

  private anonymizeHeaders(headers: Record<string, any>): Record<string, any> {
    // Default headers to anonymize (common API key headers)
    const defaultHeadersToAnonymize = [
      'x-rapidapi-key',
      'x-api-key',
      'authorization',
      'api-key',
      'apikey',
      'x-auth-token',
      'x-access-token',
      'bearer'
    ];
    
    const headersToAnonymize = this.config.anonymizeHeaders !== undefined
      ? this.config.anonymizeHeaders
      : defaultHeadersToAnonymize;
    
    // If explicitly set to empty array, don't anonymize
    if (headersToAnonymize.length === 0) {
      return headers;
    }
    
    const anonymized = { ...headers };
    const lowerCaseHeadersToAnonymize = headersToAnonymize.map(h => h.toLowerCase());
    
    // Anonymize headers (case-insensitive)
    for (const [key, value] of Object.entries(anonymized)) {
      if (value && typeof value === 'string' && lowerCaseHeadersToAnonymize.includes(key.toLowerCase())) {
        // Keep first 4 and last 4 characters if key is long enough, otherwise just show it's anonymized
        if (value.length > 8) {
          anonymized[key] = `${value.substring(0, 4)}...${value.substring(value.length - 4)}`;
        } else {
          anonymized[key] = '***ANONYMIZED***';
        }
      }
    }
    
    return anonymized;
  }

  private anonymizeQueryParams(queryParams: Record<string, any>): Record<string, any> {
    // Default query params to anonymize (common API key params)
    const defaultParamsToAnonymize = [
      'api_key',
      'apikey',
      'api-key',
      'key',
      'token',
      'access_token',
      'access-token',
      'auth_token',
      'auth-token',
      'secret',
      'password'
    ];
    
    const paramsToAnonymize = this.config.anonymizeQueryParams !== undefined
      ? this.config.anonymizeQueryParams
      : defaultParamsToAnonymize;
    
    // If explicitly set to empty array, don't anonymize
    if (paramsToAnonymize.length === 0) {
      return queryParams;
    }
    
    const anonymized = { ...queryParams };
    const lowerCaseParamsToAnonymize = paramsToAnonymize.map(p => p.toLowerCase());
    
    // Anonymize query params (case-insensitive)
    for (const [key, value] of Object.entries(anonymized)) {
      if (value != null && lowerCaseParamsToAnonymize.includes(key.toLowerCase())) {
        // Convert to string first, then anonymize
        const stringValue = String(value);
        // Keep first 4 and last 4 characters if value is long enough, otherwise just show it's anonymized
        if (stringValue.length > 8) {
          anonymized[key] = `${stringValue.substring(0, 4)}...${stringValue.substring(stringValue.length - 4)}`;
        } else {
          anonymized[key] = '***ANONYMIZED***';
        }
      }
    }
    
    return anonymized;
  }

  private async applyLiveRefreshToAxiosResponse(
    response: HTTPResponse,
    matchedMock: CachedMockData
  ): Promise<HTTPResponse> {
    const startTime = (response.config as any).__mockifyer_startTime;
    const durationMs = startTime ? Date.now() - startTime : undefined;

    // Parent hop first, then unwrap nested mockifyerTrace from downstream services.
    this.logNetworkEvent(
      {
        method: (response.config?.method || 'GET').toUpperCase(),
        url: this.resolveLoggedRequestUrl(response.config),
        source: 'upstream',
        status: response.status,
        durationMs,
        requestBody: response.config?.data,
        responseBody: response.data,
      },
      this.readRequestCorrelation(response.config),
      response.config?.headers
    );
    this.unwrapResponseInlineTrace(response);

    const capturedResponse: StoredResponse = {
      status: response.status,
      data: stripMockifyerTraceFromBody(response.data),
      headers: (response.headers as Record<string, string>) || {},
    };

    if (resolveShouldPersistLiveCapture(matchedMock.mockData, this.config)) {
      await this.persistMatchedMockAfterLiveCapture(
        matchedMock,
        capturedResponse,
        durationMs,
        this.readRequestCorrelation(response.config)
      );
    }

    const liveScenarioPath = getScenarioFolderPath(
      this.config.mockDataPath,
      getCurrentScenario(this.config.mockDataPath, this.config.clientId)
    );
    ensureOverrideGroupRuntimeForScenarioPath(liveScenarioPath, { clientId: this.config.clientId });
    const clientResponse = buildClientResponseFromLiveCapture(
      matchedMock.mockData,
      capturedResponse,
      createServeTimeClock(this.config),
      { filename: matchedMock.filename, scenarioPath: liveScenarioPath }
    );
    response.data = clientResponse.data;
    response.status = clientResponse.status;
    delete (response.config as any).__mockifyer_matchedMock;

    return response;
  }

  private async persistMatchedMockAfterLiveCapture(
    cachedMock: CachedMockData,
    capturedResponse: StoredResponse,
    durationMs?: number,
    liveCorrelation?: RequestCorrelationContext
  ): Promise<void> {
    const updated = buildMockDataAfterLiveCapture(cachedMock.mockData, capturedResponse, durationMs);
    applyPersistedHopIds(updated, resolvePersistedHopIds(cachedMock.mockData, liveCorrelation));
    if (cachedMock.filePath) {
      fs.writeFileSync(cachedMock.filePath, JSON.stringify(updated, null, 2));
      logger.info(`[Mockifyer] Refreshed mock from live API: ${cachedMock.filename}`);
    }
  }

  private async saveResponse(response: HTTPResponse): Promise<void> {
    if ((response.config as any)?.__mockifyer_bypass || (response.config as any)?.__mockifyer_skip_save) {
      return;
    }

    if (this.config.proxy?.baseUrl) {
      return;
    }

    if (shouldBlockLocalMockRecording(this.config)) {
      logger.info(
        '[Mockifyer-Axios] Strict proxy-only mode: skipping local mock save (dashboard proxy unavailable).'
      );
      return;
    }

    const rawUrl = response.config?.url || '';
    const baseURL = response.config.baseURL || this.config.baseUrl;
    if (shouldBypassMockifyerForUrl(rawUrl, this.config.excludedUrls, baseURL)) {
      return;
    }
    const recordingExclusions = resolveRecordingExclusions(this.config);
    if (recordingExclusions.length > 0 && shouldExcludeRecording(rawUrl, recordingExclusions, baseURL)) {
      logger.warn('[Mockifyer] ⚠️ Skipping save — URL matches recordingExclusions (host/path rule)');
      return;
    }

    const mayRecordFlag = (response.config as any)?.__mockifyer_domain_path_may_record;
    if (mayRecordFlag === false) {
      return;
    }
    if (mayRecordFlag !== true) {
      this.domainPathRules.discover(rawUrl, baseURL);
      const gate = this.domainPathRules.getTrafficGate(rawUrl, baseURL);
      if (!gate.mayRecord) {
        return;
      }
    }

    // CRITICAL: Skip saving responses from Resend API (legacy default when not using recordingExclusions).
    const urlForLegacy = rawUrl;
    if (urlForLegacy && urlForLegacy.includes('api.resend.com')) {
      logger.warn('[Mockifyer] ⚠️ Skipping save - Resend API request:', urlForLegacy);
      return;
    }
    
    // CRITICAL SAFETY CHECK: Don't save mocked responses
    // This is a final safeguard in case the interceptor check is bypassed
    let isMocked = false;
    if (response.headers) {
      if (typeof (response.headers as any).get === 'function') {
        isMocked = (response.headers as any).get('x-mockifyer') === 'true';
      } else if (typeof response.headers === 'object' && !Array.isArray(response.headers)) {
        const headers = response.headers as any;
        const mockifyerKey = Object.keys(headers).find(key => key.toLowerCase() === 'x-mockifyer');
        if (mockifyerKey && headers[mockifyerKey] === 'true') {
          isMocked = true;
        }
      }
    }
    
    if (isMocked) {
      logger.warn('[Mockifyer] 🛡️ saveResponse: Blocked saving mocked response (safety check)');
      return;
    }
    
    // Use the request key from the request interceptor if available
    // This ensures we use the same key that was used for matching
    let requestKey = (response.config as any).__mockifyer_requestKey;
    
    // Fallback: generate key if not stored (shouldn't happen, but safety check)
    if (!requestKey) {
      console.warn(`[Mockifyer] ⚠️ requestKey not found in config, generating fallback key. This should not happen!`);
      
      // CRITICAL: Use the same normalization logic as the request interceptor
      // Anonymize query params before matching (same as when saving)
      const rawParams = response.config.params || {};
      const anonymizedQueryParams = this.anonymizeQueryParams(rawParams);
      // Normalize empty params object to undefined for consistent matching
      const normalizedParams = anonymizedQueryParams && Object.keys(anonymizedQueryParams).length > 0 
        ? anonymizedQueryParams 
        : undefined;
      
      // Normalize URL: remove trailing ? if params are empty (axios might add it)
      let normalizedUrl = response.config.url || '';
      if (normalizedUrl.endsWith('?') && !normalizedParams) {
        normalizedUrl = normalizedUrl.slice(0, -1);
      }
      
      const tempRequest: StoredRequest = {
        method: response.config.method?.toUpperCase() || 'GET',
        url: normalizedUrl,
        headers: {}, // Headers are not part of the key
        data: response.config.data, // CRITICAL: Include data for POST requests (GraphQL)
        queryParams: normalizedParams
      };
      requestKey = this.generateRequestKey(tempRequest);
      logger.debug(`[Mockifyer] Generated fallback requestKey: ${requestKey.substring(0, 200)}`);
    }
    
    // Prevent duplicate saves
    // CRITICAL: Check if we're already saving this exact request key
    if (this.savingResponses.has(requestKey)) {
      logger.warn(`[Mockifyer] ⚠️ Already saving response for ${requestKey}, skipping duplicate save`);
      return;
    }
    
    const saveLookupRequest: StoredRequest = {
      method: response.config.method?.toUpperCase() || 'GET',
      url: response.config.url || '',
      headers: {},
      data: response.config.data,
      queryParams:
        response.config.params && Object.keys(response.config.params).length > 0
          ? response.config.params
          : undefined,
    };

    const existingMock = await this.findBestMatchingMock(saveLookupRequest, {
      includePassthroughMocks: true,
    });

    const saveDecision = resolveMockRecordingSaveDecision(
      this.config,
      existingMock?.mockData
    );

    if (saveDecision.action === 'skip') {
      if (existingMock) {
        if (mockPassesThroughToRealApi(existingMock.mockData)) {
          logger.debug(
            `[Mockifyer] Passthrough mock exists for ${requestKey}, skipping save (enable refreshPassthroughRecordings to update).`
          );
        } else {
          logger.warn(`[Mockifyer] ⚠️ Mock file already exists for ${requestKey}, skipping save to prevent duplicates`);
          logger.debug(
            `[Mockifyer] ⚠️ WARNING: Active mock exists but a real API call was made — request interceptor should have served the mock.`
          );
        }
      }
      return;
    }

    this.savingResponses.add(requestKey);
    
    try {
      // Extract headers as plain object (handle AxiosHeaders instances)
      let originalHeaders: Record<string, any> = {};
      if (response.config.headers) {
        if (typeof (response.config.headers as any).toJSON === 'function') {
          // AxiosHeaders instance
          originalHeaders = (response.config.headers as any).toJSON();
        } else if (typeof (response.config.headers as any).get === 'function') {
          // Headers-like object with get method
          const headersObj: Record<string, any> = {};
          const headers = response.config.headers as any;
          if (headers.forEach) {
            headers.forEach((value: any, key: string) => {
              headersObj[key] = value;
            });
          } else {
            // Fallback: try to iterate
            for (const key in headers) {
              if (headers.hasOwnProperty(key)) {
                headersObj[key] = headers[key];
              }
            }
          }
          originalHeaders = headersObj;
        } else {
          // Plain object
          originalHeaders = response.config.headers as Record<string, any>;
        }
      }
      
      // Anonymize headers and query params before saving
      const anonymizedHeaders = this.anonymizeHeaders(originalHeaders);
      // Normalize empty params: treat {} the same as undefined for consistent matching
      const rawParams = response.config.params || {};
      const anonymizedQueryParams = this.anonymizeQueryParams(rawParams);
      const normalizedParams = anonymizedQueryParams && Object.keys(anonymizedQueryParams).length > 0 
        ? anonymizedQueryParams 
        : undefined;
      
      // Normalize URL: remove trailing ? if params are empty (axios might add it)
      let normalizedUrl = response.config.url || '';
      if (normalizedUrl.endsWith('?') && !normalizedParams) {
        normalizedUrl = normalizedUrl.slice(0, -1);
      }
      
      const request: StoredRequest = {
        method: response.config.method?.toUpperCase() || 'GET',
        url: normalizedUrl,
        headers: anonymizedHeaders,
        data: response.config.data,
        queryParams: normalizedParams
      };

      // Always check cache first, unless recordSameEndpoints is true


      const storedResponse: StoredResponse = {
        status: response.status,
        data: stripMockifyerTraceFromBody(response.data),
        headers: response.headers as Record<string, string>
      };

      // Generate or reuse sessionId
      const nowTimestamp = Date.now();
      if (!this.currentSessionId || (nowTimestamp - this.sessionStartTime) > this.SESSION_TIMEOUT_MS) {
        // Generate new session ID
        this.currentSessionId = `session-${nowTimestamp}-${Math.random().toString(36).substring(2, 11)}`;
        this.sessionStartTime = nowTimestamp;
      }

      // Calculate request duration if start time is available
      const startTime = (response.config as any).__mockifyer_startTime;
      const duration = startTime ? Date.now() - startTime : undefined;

      const correlation = this.readRequestCorrelation(response.config);
      const hopIds = resolvePersistedHopIds(
        saveDecision.action === 'overwrite' ? existingMock?.mockData : undefined,
        correlation
      );

      // Use URL-aware resolution for selective recording
      const configValue = this.config.proxy?.recordResponses ?? this.config.recordResponses;
      const baseUrlForPatternMatch = response.config.baseURL || this.config.baseUrl;
      const recordBodies = resolveLocalRecordResponsesForUrl(request.url, configValue, baseUrlForPatternMatch);
      const mockData = buildLocalRecordingMockData({
        request,
        response: storedResponse,
        recordResponses: recordBodies,
        meta: {
          timestamp: new Date().toISOString(),
          duration,
          scenario: this.config.scenarios?.default,
          sessionId:
            saveDecision.action === 'overwrite' && existingMock?.mockData.sessionId
              ? existingMock.mockData.sessionId
              : this.currentSessionId,
          requestId: hopIds.requestId,
          parentRequestId: hopIds.parentRequestId,
          parentRequestIds: hopIds.parentRequestIds,
          // Allowlisted URLs (recordBodies=true) should NOT have alwaysUseRealApi
          // so they replay immediately. Request-only stubs need alwaysUseRealApi.
          ...(!recordBodies
            ? { alwaysUseRealApi: true as const }
            : {}),
        },
      });

      // Warn if this is a request-only stub (first time for this host)
      if (!recordBodies && saveDecision.action !== 'overwrite') {
        try {
          const parsedUrl = new URL(request.url);
          warnRequestOnlyStub(request.url, `['${parsedUrl.hostname}']`);
        } catch {
          warnRequestOnlyStub(request.url);
        }
      }

      applyRecordingPassthroughFlag(mockData, saveDecision.alwaysUseRealApi);

      const currentScenario = getCurrentScenario(this.config.mockDataPath, this.config.clientId);
      const scenarioPath = getScenarioFolderPath(this.config.mockDataPath, currentScenario);
      ensureScenarioFolder(this.config.mockDataPath, currentScenario);

      // Check request limit before saving (only if limit is set via env var)
      const limitCheck = checkRequestLimit(this.config.mockDataPath);
      if (limitCheck.limitReached && limitCheck.error) {
        console.warn(`[Mockifyer] ⚠️ ${limitCheck.error.message}`);
        // Don't throw - just log and return to prevent app crash
        return;
      }

      if (saveDecision.action === 'overwrite' && existingMock?.filePath) {
        fs.writeFileSync(existingMock.filePath, JSON.stringify(mockData, null, 2));
        logger.debug(
          `[Mockifyer] Refreshed passthrough mock: ${currentScenario}/${existingMock.filename}`
        );
      } else {
        // Same nested host/path layout as FilesystemProvider / Expo (Folders view).
        // getMockFilePath clamps over-long path segments to stay within NAME_MAX.
        const { dir, filename } = getMockFilePath(mockData, formatDateStr(getCurrentDate()));
        const filePath = path.join(scenarioPath, dir, filename);
        fs.mkdirSync(path.join(scenarioPath, dir), { recursive: true });
        fs.writeFileSync(filePath, JSON.stringify(mockData, null, 2));
        logger.info(
          `[Mockifyer] Saved new mock to file: ${currentScenario}/${dir ? `${dir}/` : ''}${filename}`
        );
      }

      // Update domain path rule to allow replay for allowlisted responses
      if (recordBodies) {
        this.domainPathRules.enableAutoMockForUrl(request.url, baseUrlForPatternMatch);
      }

      await this.ensureInboundParentStubForChild(hopIds.parentRequestId, response.config);
      
      // Generate test if enabled
      if (this.config.generateTests?.enabled && this.testGenerator) {
        await this.generateTestForMock(mockData);
      }
    } finally {
      // Remove from saving set after save completes
      this.savingResponses.delete(requestKey);
    }
  }

  /**
   * When a child hop is recorded locally, persist a synthetic inbound-parent stub so
   * Hops does not show "Missing entry hop" for the ALS gateway id.
   */
  private async ensureInboundParentStubForChild(
    parentRequestId: string | null | undefined,
    config: unknown
  ): Promise<void> {
    const activeInbound = getActiveInboundRequest();
    const hop =
      readOutboundParentHopFromConfig(config) ??
      (activeInbound ? { method: activeInbound.method, url: activeInbound.url } : undefined);

    try {
      await ensureLocalInboundParentStubSaved({
        parentRequestId,
        hop,
        parentExists: (id) => {
          const currentScenario = getCurrentScenario(this.config.mockDataPath, this.config.clientId);
          const scenarioPath = getScenarioFolderPath(this.config.mockDataPath, currentScenario);
          return fs.existsSync(path.join(scenarioPath, inboundParentStubFilename(id)));
        },
        save: async (row) => {
          const currentScenario = getCurrentScenario(this.config.mockDataPath, this.config.clientId);
          const scenarioPath = getScenarioFolderPath(this.config.mockDataPath, currentScenario);
          ensureScenarioFolder(this.config.mockDataPath, currentScenario);
          const filePath = path.join(scenarioPath, row.filename);
          if (fs.existsSync(filePath)) {
            return;
          }
          fs.writeFileSync(filePath, JSON.stringify(row.mock, null, 2));
          logger.info(
            `[Mockifyer] Saved inbound parent stub: ${currentScenario}/${row.filename}`
          );
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`[Mockifyer] Failed to save inbound parent stub: ${message}`);
    }
  }

  /**
   * Generates test file for a mock
   */
  private async generateTestForMock(mockData: MockData): Promise<void> {
    if (!this.testGenerator || !fs || !path) {
      return;
    }

    try {
      const options: TestGenerationOptions = {
        framework: this.config.generateTests?.framework || 'jest',
        outputPath: this.config.generateTests?.outputPath || './tests/generated',
        testPattern: this.config.generateTests?.testPattern || '{endpoint}.test.ts',
        includeSetup: this.config.generateTests?.includeSetup !== false,
        groupBy: this.config.generateTests?.groupBy || 'file',
        httpClientType: 'axios'
      };

      const testCode = this.testGenerator.generateTest(mockData, options);
      const testFilePath = this.testGenerator.determineTestFilePath(mockData, options);
      
      // Ensure test directory exists
      const testDir = path.dirname(testFilePath);
      if (!fs.existsSync(testDir)) {
        fs.mkdirSync(testDir, { recursive: true });
      }

      // Check if test file already exists
      if (fs.existsSync(testFilePath)) {
        // Extract test info to check if test already exists
        const testInfo = this.testGenerator.analyzeMock(mockData, 'axios');
        const testName = this.generateTestNameFromInfo(testInfo);
        
        // Check if test already exists
        const existingContent = fs.readFileSync(testFilePath, 'utf-8');
        if (existingContent.includes(`it('${testName}'`) || existingContent.includes(`it("${testName}"`)) {
          logger.info(`[Mockifyer] Test already exists in ${testFilePath}, skipping generation`);
          return;
        }
        
        // Extract test code without imports and describe wrapper
        const testMatch = testCode.match(/it\('.*?', async \(\) => \{[\s\S]*?\}\);?/);
        if (testMatch) {
          // Append test to existing describe block
          const newTest = testMatch[0];
          const updatedContent = existingContent.replace(
            /(\s+)(\}\);?\s*)$/,
            `$1${newTest}\n$1$2`
          );
          fs.writeFileSync(testFilePath, updatedContent);
          logger.info(`[Mockifyer] ✅ Appended test to existing file: ${testFilePath}`);
        }
      } else {
        // Create new test file
        fs.writeFileSync(testFilePath, testCode);
        logger.info(`[Mockifyer] ✅ Generated test: ${testFilePath}`);
      }
    } catch (error) {
      console.error('[Mockifyer] ❌ Error generating test:', error);
      // Don't throw - test generation failure shouldn't break mock saving
    }
  }

  /**
   * Helper to generate test name from test info
   */
  private generateTestNameFromInfo(testInfo: any): string {
    const method = testInfo.method.toUpperCase();
    const endpoint = testInfo.endpoint;
    
    if (testInfo.isGraphQL && testInfo.graphQLQuery) {
      const operationMatch = testInfo.graphQLQuery.match(/(?:query|mutation|subscription)\s+(\w+)/);
      if (operationMatch) {
        return `should execute ${operationMatch[1]} query`;
      }
      return 'should execute GraphQL query';
    }
    
    return `should ${method} ${endpoint}`;
  }

  public getHTTPClient(): HTTPClient {
    return this.httpClient;
  }

  /**
   * Updates the logical client lane for subsequent requests (headers, scenario paths).
   * Does not re-read native launch arguments or environment variables.
   */
  public setClientId(lane: string): void {
    const t = String(lane).trim();
    if (!t) {
      throw new Error('[Mockifyer] setClientId requires a non-empty string');
    }
    this.config.clientId = t;
    logger.info(`[Mockifyer] clientId set to: ${t}`);
  }

  /** Current logical lane id (same value used for isolation). */
  public getClientId(): string | undefined {
    return this.config.clientId;
  }

  /**
   * Turn record mode on/off at runtime (dev menus, tests).
   * Also updates `proxy.recordOnMiss` when a dashboard proxy is configured.
   *
   * When enabling: flips existing allowlist `recordResponses` to true and new
   * discoveries enable recording. When disabled, allowlist discovery stops
   * persisting new keys (so browsing does not poison the rules file).
   */
  public setRecordMode(enabled: boolean): void {
    const next = Boolean(enabled);
    this.config.recordMode = next;
    if (next) {
      this.config.failOnMissingMock = false;
      this.domainPathRules.enableRecordResponsesForAllRules();
    }
    if (this.config.proxy?.baseUrl) {
      this.config.proxy = {
        ...this.config.proxy,
        recordOnMiss: next,
      };
      const client = this.httpClient as AxiosHTTPClient & {
        setProxyRecordOnMiss?: (value: boolean | undefined) => void;
      };
      client.setProxyRecordOnMiss?.(next);
    }
    logger.info(`[Mockifyer-Axios] recordMode set to: ${next}`);
  }

  /** Whether newly unmatched requests can be recorded (local or proxy record-on-miss). */
  public isRecordMode(): boolean {
    return this.config.recordMode === true;
  }

  /**
   * Whether new recordings store full response bodies (true) or request-only stubs (false, default).
   * Matches dashboard proxy `recordResponses` / env `MOCKIFYER_RECORD_RESPONSES`.
   */
  public setRecordResponses(enabled: boolean): void {
    const next = Boolean(enabled);
    this.config.recordResponses = next;
    if (this.config.proxy?.baseUrl) {
      this.config.proxy = {
        ...this.config.proxy,
        recordResponses: next,
      };
      const client = this.httpClient as AxiosHTTPClient & {
        setProxyRecordResponses?: (value: boolean) => void;
      };
      client.setProxyRecordResponses?.(next);
    }
    logger.info(`[Mockifyer-Axios] recordResponses (store bodies) set to: ${next}`);
  }

  /** True when new recordings include response bodies (not request-only stubs). */
  public isRecordResponses(): boolean {
    const configValue = this.config.proxy?.recordResponses ?? this.config.recordResponses;
    const resolved = resolveRecordResponsesConfig(configValue);
    
    // Return true if boolean true or non-empty array
    if (typeof resolved === 'boolean') {
      return resolved;
    }
    if (Array.isArray(resolved)) {
      return resolved.length > 0;
    }
    return false;
  }

  /**
   * Enable Mockifyer at runtime.
   * When `persistRuntimeEnabled` is set, the preference is saved for the next app launch.
   */
  public enableMockifyer(): void {
    this.runtimeEnabled = true;
    logger.info('[Mockifyer-Axios] Mockifyer enabled at runtime');
    void this.persistRuntimeEnabledState(true);
  }

  /**
   * Disable Mockifyer at runtime (no dashboard/Redis/proxy/mocks).
   * When `persistRuntimeEnabled` is set, the preference is saved for the next app launch.
   */
  public disableMockifyer(): void {
    this.runtimeEnabled = false;
    logger.info('[Mockifyer-Axios] Mockifyer disabled at runtime - all requests will bypass');
    void this.persistRuntimeEnabledState(false);
  }

  /**
   * Check if Mockifyer is currently enabled at runtime.
   */
  public isMockifyerEnabled(): boolean {
    return this.runtimeEnabled;
  }

  private async persistRuntimeEnabledState(enabled: boolean): Promise<void> {
    if (!this.runtimeEnabledStorage) {
      return;
    }
    await savePersistedRuntimeEnabled(this.runtimeEnabledStorage, enabled);
  }

  /**
   * Reload mock data from the filesystem
   * No-op since we don't use cache (files are read on each request)
   */
  public reloadMockData(): void {
    logger.info('[Mockifyer] Reload called - no cache to reload (files read on demand)');
  }

  /**
   * Clear stale cache entries
   * No-op since we don't use cache
   */
  public clearStaleCacheEntries(): number {
    logger.info('[Mockifyer] Clear stale cache called - no cache to clear');
    return 0;
  }
}

export interface MockifyerInstance extends HTTPClient {
  reloadMockData: () => void;
  clearStaleCacheEntries: () => number;
  setClientId: (lane: string) => void;
  getClientId: () => string | undefined;
  setRecordMode: (enabled: boolean) => void;
  isRecordMode: () => boolean;
  setRecordResponses: (enabled: boolean) => void;
  isRecordResponses: () => boolean;
  enableMockifyer: () => void;
  disableMockifyer: () => void;
  isMockifyerEnabled: () => boolean;
}

export function setupMockifyer(config: MockifyerConfig): MockifyerInstance {
  installNodeInboundRequestCorrelationCapture();
  const resolvedConfig = applyProxyRecordOnMissEnv(config);
  setLogLevel(resolvedConfig.logging || 'info');
  initializeDateManipulation(resolvedConfig);
  initializeScenario(resolvedConfig);
  scheduleRuntimeDateSyncFromConfig(resolvedConfig);

  const mockifyer = new MockifyerClass(resolvedConfig);
  const httpClient = mockifyer.getHTTPClient();
  
  // If useGlobalAxios is true, patch the global axios instance
  if (resolvedConfig.useGlobalAxios) {
    const axiosInstance = (httpClient as any).instance;
    const baseClient = httpClient as any;
    
    if (axiosInstance) {
      // CRITICAL: Use the axios instance passed by the user if provided
      // This ensures we use the EXACT same axios instance the user imports
      // If not provided, fall back to require('axios') which should resolve to the user's axios
      let globalAxios: any;
      
      if (resolvedConfig.axiosInstance) {
        // User explicitly passed axios instance - use it!
        globalAxios = resolvedConfig.axiosInstance;
        logger.info('[Mockifyer] ✅ Using axios instance passed in config.axiosInstance');
      } else {
        // Try to get axios from require (should resolve to user's axios via peerDependency)
        try {
          const axiosModule = require('axios');
          globalAxios = axiosModule.default || axiosModule;
          logger.info('[Mockifyer] Using axios from require("axios") (peerDependency)');
        } catch (e) {
          // Fallback to imported axios (shouldn't happen if peerDependency is set up correctly)
          console.warn('[Mockifyer] Could not require axios, using imported instance:', e);
          globalAxios = axios;
        }
      }
      
      logger.info('[Mockifyer] Global axios instance:', {
        hasInterceptors: !!globalAxios?.interceptors,
        interceptorsType: typeof globalAxios?.interceptors,
        axiosType: typeof globalAxios,
        currentInterceptorCount: (globalAxios.interceptors.response as any).handlers?.length || 0
      });
      
      // CRITICAL: When useGlobalAxios is true, requests go through global axios,
      // so we need to add interceptors DIRECTLY to global axios, not to axiosInstance
      // The interceptors from BaseHTTPClient need to be added to global axios
      
      // Apply request interceptors from BaseHTTPClient directly to global axios
      logger.info('[Mockifyer] Checking request interceptors:', {
        hasRequestInterceptors: !!baseClient.requestInterceptors,
        interceptorCount: baseClient.requestInterceptors?.length || 0,
        recordMode: resolvedConfig.recordMode,
        useGlobalAxios: resolvedConfig.useGlobalAxios
      });
      
      if (baseClient.requestInterceptors && baseClient.requestInterceptors.length > 0) {
        logger.info('[Mockifyer] ✅ Found', baseClient.requestInterceptors.length, 'request interceptors, adding to global axios');
        baseClient.requestInterceptors.forEach((interceptor: any, index: number) => {
          if (interceptor.onFulfilled) {
            logger.debug(`[Mockifyer] Adding request interceptor ${index + 1} to global axios`);
            globalAxios.interceptors.request.use(
              async (config: any) => {
                logger.debug(`[Mockifyer] 🔍 Global axios request interceptor ${index + 1} called for:`, config.url);
                const result = await interceptor.onFulfilled(config);
                logger.debug(`[Mockifyer] 🔍 Global axios request interceptor ${index + 1} result:`, {
                  url: result.url,
                  hasAdapter: !!(result as any).adapter,
                  hasMockResponse: !!(result as any).__mockResponse
                });
                return result;
              },
              interceptor.onRejected
            );
          }
        });
        logger.info('[Mockifyer] ✅ Request interceptors added to global axios');
      } else {
        console.warn('[Mockifyer] ⚠️ No request interceptors found! This might be why mocks are not working for global axios.');
      }
      
      // useGlobalAxios never runs the instance response interceptors. Unwrap here so
      // include-trace envelopes do not replace the business body (or get recorded as mocks).
      // Safe to run twice: the second pass sees a non-envelope and is a no-op.
      globalAxios.interceptors.response.use(
        (axiosResponse: { data?: unknown; config?: unknown; headers?: unknown }) => {
          mockifyer['unwrapLiveAxiosResponse'](axiosResponse);
          return axiosResponse;
        },
        (error: { response?: { data?: unknown; config?: unknown; headers?: unknown }; config?: unknown }) => {
          if (error?.response) {
            if (!error.response.config && error.config) {
              error.response.config = error.config;
            }
            mockifyer['unwrapLiveAxiosResponse'](error.response);
          }
          return Promise.reject(error);
        }
      );

      // CRITICAL: Add response interceptor directly to global axios for recording
      // When useGlobalAxios is true, we need to add the response interceptor directly here
      // because it's not added to httpClient (line 668 skips it)
      // Always install. setRecordMode(true) after startup must still save local misses.
      // isRecordMode() inside the handler skips saves while recording is off.
        logger.debug('[Mockifyer] Adding response interceptor directly to global axios for recording');
        const interceptorId = globalAxios.interceptors.response.use(
          async function(axiosResponse: any) {
            logger.debug('[Mockifyer] 🎯🎯🎯 Global axios response interceptor called!', {
              url: axiosResponse.config?.url,
              status: axiosResponse.status
            });
            
            try {
              if ((axiosResponse.config as any)?.__mockifyer_bypass) {
                return axiosResponse;
              }

              mockifyer['unwrapLiveAxiosResponse'](axiosResponse);

              // CRITICAL: Clean up processingRequests after request completes
              const requestKey = (axiosResponse.config as any).__mockifyer_requestKey;
              if (requestKey) {
                mockifyer['processingRequests'].delete(requestKey);
                logger.debug(`[Mockifyer] ✅ Removed ${requestKey} from processingRequests after request completed`);
              }

              if (!mockifyer.isRecordMode()) {
                return axiosResponse;
              }
              
              // Check if this is a mocked response - if so, don't record it
              // First check the flag set by the adapter
              let isMocked = !!(axiosResponse.config as any).__mockifyer_isMock;
              logger.debug('[Mockifyer] 🔍 Checking if response is mocked:', {
                hasConfig: !!axiosResponse.config,
                hasMockFlag: !!(axiosResponse.config as any).__mockifyer_isMock,
                hasHeaders: !!axiosResponse.headers,
                headersType: typeof axiosResponse.headers,
                hasGetMethod: typeof axiosResponse.headers?.get === 'function',
                headersKeys: axiosResponse.headers ? (typeof axiosResponse.headers.forEach === 'function' ? 'AxiosHeaders (forEach)' : Object.keys(axiosResponse.headers)) : 'none'
              });
              
              // If not already marked as mock, check headers
              if (!isMocked && axiosResponse.headers) {
                if (typeof axiosResponse.headers.get === 'function') {
                  // AxiosHeaders instance - use get method (case-insensitive)
                  const headerValue = axiosResponse.headers.get('x-mockifyer');
                  logger.debug('[Mockifyer] 🔍 AxiosHeaders.get("x-mockifyer"):', headerValue);
                  isMocked = headerValue === 'true';
                } else if (typeof axiosResponse.headers.forEach === 'function') {
                  // AxiosHeaders instance but without get method - use forEach
                  axiosResponse.headers.forEach((value: string, key: string) => {
                    if (key.toLowerCase() === 'x-mockifyer') {
                      logger.debug('[Mockifyer] 🔍 Found x-mockifyer via forEach:', value);
                      isMocked = value === 'true';
                    }
                  });
                } else if (typeof axiosResponse.headers === 'object' && !Array.isArray(axiosResponse.headers)) {
                  // Plain object - check case-insensitively
                  const headers = axiosResponse.headers as any;
                  const mockifyerKey = Object.keys(headers).find(key => key.toLowerCase() === 'x-mockifyer');
                  logger.debug('[Mockifyer] 🔍 Plain object headers, mockifyerKey:', mockifyerKey, 'value:', mockifyerKey ? headers[mockifyerKey] : 'not found');
                  if (mockifyerKey && headers[mockifyerKey] === 'true') {
                    isMocked = true;
                  }
                }
              }
              
              logger.debug('[Mockifyer] 🔍 Final isMocked check result:', isMocked);
              
              if (isMocked) {
                logger.debug('[Mockifyer] ✅ Global axios interceptor: Skipping recording - this is a mocked response');
                mockifyer.unwrapLoggedResponseTrace(axiosResponse);
                return axiosResponse;
              }
              
              logger.warn('[Mockifyer] ⚠️ Global axios interceptor: Response is NOT mocked, will record it');
              
              // Convert Axios response to HTTPResponse format for saveResponse
              const httpResponse: HTTPResponse = {
                data: axiosResponse.data,
                status: axiosResponse.status,
                statusText: axiosResponse.statusText || 'OK',
                headers: (() => {
                  const headers: Record<string, string> = {};
                  if (axiosResponse.headers) {
                    if (typeof axiosResponse.headers.forEach === 'function') {
                      // AxiosHeaders instance
                      axiosResponse.headers.forEach((value: string, key: string) => {
                        headers[key.toLowerCase()] = String(value);
                      });
                    } else {
                      // Plain object
                      Object.entries(axiosResponse.headers).forEach(([key, value]) => {
                        headers[key.toLowerCase()] = String(value);
                      });
                    }
                  }
                  return headers;
                })(),
                config: axiosResponse.config || {}
              };
              
              // Use the request key from the request interceptor if available
              let requestKeyForRecording = (axiosResponse.config as any).__mockifyer_requestKey;
              
              // Fallback: generate key if not stored
              if (!requestKeyForRecording) {
                const rawParams = axiosResponse.config.params || {};
                const anonymizedQueryParams = mockifyer['anonymizeQueryParams'](rawParams);
                const normalizedParams = anonymizedQueryParams && Object.keys(anonymizedQueryParams).length > 0 
                  ? anonymizedQueryParams 
                  : undefined;
                
                let normalizedUrl = axiosResponse.config.url || '';
                if (normalizedUrl.endsWith('?') && !normalizedParams) {
                  normalizedUrl = normalizedUrl.slice(0, -1);
                }
                
                requestKeyForRecording = mockifyer['generateRequestKey']({
                  method: axiosResponse.config.method?.toUpperCase() || 'GET',
                  url: normalizedUrl,
                  headers: {},
                  data: axiosResponse.config.data,
                  queryParams: normalizedParams
                });
              }
              
              logger.info(`[Mockifyer] 📹 Recording response for: ${requestKeyForRecording}`);
              
              // Store the request key on the response config so saveResponse can use it
              (httpResponse.config as any).__mockifyer_requestKey = requestKeyForRecording;
              
              // Only save locally if recordMode is enabled (saveResponse checks proxy itself).
              if (mockifyer.isRecordMode()) {
                await mockifyer['saveResponse'](httpResponse);
              }
              
              return axiosResponse;
            } catch (error) {
              console.error('[Mockifyer] Error in global axios response interceptor:', error);
              throw error;
            }
          },
          async function(error: any) {
            if ((error.config as any)?.__mockifyer_bypass) {
              return mockifyer['rejectWithMockifyerRequestId'](error);
            }

            // CRITICAL: Clean up processingRequests after request fails
            if (error.config) {
              const requestKey = (error.config as any).__mockifyer_requestKey;
              if (requestKey) {
                mockifyer['processingRequests'].delete(requestKey);
                logger.debug(`[Mockifyer] ✅ Removed ${requestKey} from processingRequests after request failed`);
              }
            }

            if (!mockifyer.isRecordMode()) {
              return mockifyer['rejectWithMockifyerRequestId'](error);
            }
            
            if (error.response) {
              // Check if this is a mocked error response
              let isMocked = false;
              if (error.response.headers) {
                if (typeof error.response.headers.get === 'function') {
                  isMocked = error.response.headers.get('x-mockifyer') === 'true';
                } else if (typeof error.response.headers === 'object' && !Array.isArray(error.response.headers)) {
                  const headers = error.response.headers as any;
                  isMocked = Object.keys(headers).some(key => 
                    key.toLowerCase() === 'x-mockifyer' && headers[key] === 'true'
                  );
                }
              }
              
              if (isMocked) {
                logger.debug('[Mockifyer] Skipping recording - this is a mocked error response');
                return mockifyer['rejectWithMockifyerRequestId'](error);
              }

              if (!error.response.config && error.config) {
                error.response.config = error.config;
              }
              mockifyer['unwrapLiveAxiosResponse'](error.response);
              
              // Convert Axios error response to HTTPResponse format
              const httpResponse: HTTPResponse = {
                data: error.response.data,
                status: error.response.status,
                statusText: error.response.statusText || 'Error',
                headers: (() => {
                  const headers: Record<string, string> = {};
                  if (error.response.headers) {
                    if (typeof error.response.headers.forEach === 'function') {
                      error.response.headers.forEach((value: string, key: string) => {
                        headers[key.toLowerCase()] = String(value);
                      });
                    } else {
                      Object.entries(error.response.headers).forEach(([key, value]) => {
                        headers[key.toLowerCase()] = String(value);
                      });
                    }
                  }
                  return headers;
                })(),
                config: error.response.config || {}
              };
              
              const errorRequestKey = (error.config as any)?.__mockifyer_requestKey;
              if (errorRequestKey && error.response?.config) {
                (httpResponse.config as any).__mockifyer_requestKey = errorRequestKey;
              }
              
              logger.info('[Mockifyer] Recording error response for:', {
                method: error.response.config.method?.toUpperCase() || 'GET',
                url: error.response.config.url,
                status: error.response.status,
                requestKey: errorRequestKey || 'not found'
              });
              
              // Only save locally if recordMode is enabled (saveResponse checks proxy itself).
              if (mockifyer.isRecordMode()) {
                await mockifyer['saveResponse'](httpResponse);
              }
            }
            return mockifyer['rejectWithMockifyerRequestId'](error);
          }
        );
        logger.debug(`[Mockifyer] ✅ Response interceptor added to global axios with ID: ${interceptorId}`);
        
        // Verify interceptors are registered
        const handlers = (globalAxios.interceptors.response as any).handlers || [];
        logger.debug('[Mockifyer] Verified: Global axios has', handlers.length, 'response interceptors registered');

      // Copy adapter if it exists (for mock responses)
      if (axiosInstance.defaults && axiosInstance.defaults.adapter) {
        axios.defaults.adapter = axiosInstance.defaults.adapter;
      }
      
      logger.debug('[Mockifyer] Global axios configured with interceptors');
    } else {
      // Fallback: replace global axios methods with our client methods
      axios.get = function(url: string, config?: any) {
        return httpClient.get(url, config);
      } as any;
      
      axios.post = function(url: string, data?: any, config?: any) {
        return httpClient.post(url, data, config);
      } as any;
      
      axios.request = function(config: any) {
        return httpClient.request(config);
      } as any;
      
      logger.debug('[Mockifyer] Global axios methods patched');
    }
  }
  
  // Extend the HTTPClient with cache management methods
  // Use direct property assignment to preserve prototype chain and method binding
  const extendedClient = httpClient as MockifyerInstance;
  extendedClient.reloadMockData = () => mockifyer.reloadMockData();
  extendedClient.clearStaleCacheEntries = () => mockifyer.clearStaleCacheEntries();
  extendedClient.setClientId = (lane: string) => mockifyer.setClientId(lane);
  extendedClient.getClientId = () => mockifyer.getClientId();
  extendedClient.setRecordMode = (enabled: boolean) => mockifyer.setRecordMode(enabled);
  extendedClient.isRecordMode = () => mockifyer.isRecordMode();
  extendedClient.setRecordResponses = (enabled: boolean) => mockifyer.setRecordResponses(enabled);
  extendedClient.isRecordResponses = () => mockifyer.isRecordResponses();
  extendedClient.enableMockifyer = () => mockifyer.enableMockifyer();
  extendedClient.disableMockifyer = () => mockifyer.disableMockifyer();
  extendedClient.isMockifyerEnabled = () => mockifyer.isMockifyerEnabled();

  registerMockifyerInstance(extendedClient);

  logger.debug('[Mockifyer] setupMockifyer returning HTTP client:', {
    hasGet: typeof extendedClient.get === 'function',
    hasRequest: typeof extendedClient.request === 'function',
    hasInterceptors: typeof extendedClient.interceptors === 'object',
    prototype: Object.getPrototypeOf(extendedClient).constructor.name,
    constructor: extendedClient.constructor.name
  });
  
  return extendedClient;
}

// Re-export types and utilities from core
export * from '@sgedda/mockifyer-core';

export type { InitMockifyerForDashboardProxyOptions, InitMockifyerForLocalFilesystemOptions };

/**
 * Preset: dashboard central store proxy when health check passes; otherwise filesystem mocks.
 * Set both `useGlobalAxios` and `useGlobalFetch` to patch axios and fetch in one call
 * (requires `@sgedda/mockifyer-fetch` when fetch is enabled).
 */
export async function initMockifyerForDashboardProxy(
  options: InitMockifyerForDashboardProxyOptions
): Promise<MockifyerInstance> {
  const flags = resolveClientInitFlags(options, {
    useGlobalFetch: false,
    useGlobalAxios: true,
  });

  if (!needsSiblingClientSetup('axios', flags)) {
    return coreInitMockifyerForDashboardProxy(
      { ...options, useGlobalAxios: flags.useAxios, useGlobalFetch: false },
      setupMockifyer
    );
  }

  const result = await initMockifyerForDashboardProxyClients(
    options,
    {
      ...(flags.useAxios ? { axios: setupMockifyer } : {}),
      ...(flags.useFetch
        ? { fetch: loadFetchSetupMockifyer() as typeof setupMockifyer }
        : {}),
    },
    flags
  );

  return pickPrimaryDualMockifyerInstance('axios', flags, result);
}

/**
 * Preset: local filesystem mocks. No dashboard proxy.
 * Set both `useGlobalAxios` and `useGlobalFetch` to patch both clients in one call.
 */
export function initMockifyerForLocalFilesystem(
  options: InitMockifyerForLocalFilesystemOptions = {}
): MockifyerInstance {
  const flags = resolveClientInitFlags(options, {
    useGlobalFetch: false,
    useGlobalAxios: true,
  });

  if (!needsSiblingClientSetup('axios', flags)) {
    return coreInitMockifyerForLocalFilesystem(
      { ...options, useGlobalAxios: flags.useAxios, useGlobalFetch: false },
      setupMockifyer
    );
  }

  const result = initMockifyerForLocalFilesystemClients(
    options,
    {
      ...(flags.useAxios ? { axios: setupMockifyer } : {}),
      ...(flags.useFetch
        ? { fetch: loadFetchSetupMockifyer() as typeof setupMockifyer }
        : {}),
    },
    flags
  );

  return pickPrimaryDualMockifyerInstance('axios', flags, result);
}

export {
  canUseDashboardRedisProxy,
  canUseDashboardCentralProxy,
} from '@sgedda/mockifyer-core';

// Re-export axios types for convenience (but users should import axios directly)
export type { AxiosInstance, AxiosRequestConfig, AxiosResponse, AxiosHeaders } from 'axios'; 