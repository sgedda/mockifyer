import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { detectMockDataPath } from '../utils/path-detector';
import { getAllJsonFiles } from '../utils/json-files';
import { parseSearchQuery, searchJsonFilesOnDisk } from '../utils/mock-search';
import {
  getCurrentScenario,
  getScenarioFolderPath,
  buildSimilarMockGroups,
  MockListEntryForSimilarity,
  applyCapturedResponse,
  buildMockDataAfterLiveCapture,
  type MockData,
  type DomainPathRulesMap,
  buildAiContext,
  getMockEndpointKey,
  type AiContextMode,
  validateResponseFieldOverrides,
  copyArrayItemInResponseData,
  type MockResponseFieldOverride,
  validatePoolRef,
  setResponseDataValueAtPath,
  type PoolRef,
  formatGraphqlQueryForDisplay,
  isInboundParentStubMock,
  normalizeDomainPathRule,
  readMockParentRequestIds,
  parseScenarioName,
} from '@sgedda/mockifyer-core';
import { getDashboardContext, resolveRedisDiskMirrorOptions } from '../utils/dashboard-context';
import { RedactedRequestHeadersError } from '../utils/proxy-recording-privacy';
import {
  createDashboardMockStore,
  toDashboardRedisStoreConfig,
  type DashboardRedisConfig,
} from '../utils/create-dashboard-mock-store';
import { isCentralizedDashboardProvider } from '../utils/dashboard-provider';
import { RedisMockStore, rawJsonMightContainResponseOverrides } from '../utils/redis-mock-store';
import {
  bulkSetLiveApiForDomain,
  bulkSetReplayModeForFilenames,
} from '../utils/bulk-domain-mocks';
import {
  applyReplayModeFieldsFromBody,
  applyResponseDataFromBody,
  bodyHasReplayModeFields,
  getMockReplayModeListFlags,
} from '../utils/mock-replay-mode-patch';
import { fetchUpstreamResponse } from '../utils/capture-upstream-response';
import {
  readDomainPathRulesFile,
  tryMirrorDomainPathRulesToDisk,
  writeDomainPathRulesFile,
} from '../utils/domain-path-rules-store';
import { rejectDemoModeUpstreamFetch } from '../middleware/demo-guards';
import { demoModeDomainPathRuleMutationError } from '../utils/demo-upstream-harden';
import { resolveDashboardDemoOptions } from '../utils/demo-mode';
import { favoriteIdForMock } from '../utils/favorites-store';
import { parseMockJsonForCatalog } from '../utils/mock-json-catalog';
import {
  SCENARIO_MOCK_LOCKED_MESSAGE,
  isFilesystemScenarioWriteBlocked,
  isRedisScenarioWriteBlocked,
} from '../utils/scenario-write-guard';

const router = express.Router();

type OverridePreview = { path: string; summary: string };

interface MockCorrelationIdFields {
  requestId?: unknown;
  parentRequestId?: unknown;
  parentRequestIds?: unknown;
}

function extractMockCorrelationIds(mockData: unknown): {
  requestId: string | null;
  parentRequestId: string | null;
  parentRequestIds: string[];
} {
  const m = mockData as MockCorrelationIdFields & { data?: MockCorrelationIdFields };
  const requestIdRaw = m.requestId ?? m.data?.requestId;
  const parentRaw = m.parentRequestId ?? m.data?.parentRequestId;
  const listRaw = m.parentRequestIds ?? m.data?.parentRequestIds;
  const requestId =
    typeof requestIdRaw === 'string' && requestIdRaw.trim() ? requestIdRaw.trim() : null;
  const parentRequestId =
    typeof parentRaw === 'string' && parentRaw.trim() ? parentRaw.trim() : null;
  const parentRequestIds = readMockParentRequestIds({
    parentRequestId,
    parentRequestIds: Array.isArray(listRaw) ? (listRaw as unknown[]).filter((id): id is string => typeof id === 'string') : null,
  });
  return { requestId, parentRequestId, parentRequestIds };
}

function extractMockActivationFlags(mockData: unknown): {
  alwaysUseRealApi: boolean;
  responsePending: boolean;
  replayMode: ReturnType<typeof getMockReplayModeListFlags>['replayMode'];
  refreshOnNextRequest: boolean;
  alwaysRefreshFromLive: boolean;
} {
  const m = mockData as { alwaysUseRealApi?: boolean; responsePending?: boolean };
  const replay = getMockReplayModeListFlags(mockData);
  return {
    alwaysUseRealApi: m.alwaysUseRealApi === true,
    responsePending: m.responsePending === true,
    replayMode: replay.replayMode,
    refreshOnNextRequest: replay.refreshOnNextRequest,
    alwaysRefreshFromLive: replay.alwaysRefreshFromLive,
  };
}

function getMockDataPath(): string {
  return detectMockDataPath();
}

export function parseRedisHashFromFilename(relativeName: string): string | null {
  // Expected format: redis/<hash>.json
  if (!relativeName.startsWith('redis/')) return null;
  if (!relativeName.endsWith('.json')) return null;
  const hash = relativeName.slice('redis/'.length, -'.json'.length);
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return null;
  return hash;
}

function putBodyHasUpdatableFields(body: Record<string, unknown> | null | undefined): boolean {
  if (!body) return false;
  return (
    Object.prototype.hasOwnProperty.call(body, 'responseData') ||
    Object.prototype.hasOwnProperty.call(body, 'responseDateOverrides') ||
    Object.prototype.hasOwnProperty.call(body, 'statusOverride') ||
    Object.prototype.hasOwnProperty.call(body, 'responseDelayMs') ||
    bodyHasReplayModeFields(body)
  );
}

const PUT_BODY_MISSING_FIELDS_ERROR =
  'Request body must contain responseData, replayMode, responseDateOverrides, statusOverride, or responseDelayMs';

/**
 * Read and validate `?scenario=`.
 * - `undefined`: query omitted / blank → caller uses active/default scenario
 * - `null`: invalid → 400 already sent
 * - `string`: validated scenario name safe for path join
 */
function readScenarioQuery(req: Request, res: Response): string | undefined | null {
  const raw = req.query.scenario;
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') {
    res.status(400).json({ error: 'Scenario name must be a string' });
    return null;
  }

  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const parsed = parseScenarioName(trimmed);
  if (parsed === null) {
    res.status(400).json({
      error: `Invalid scenario name: "${trimmed}". Use only letters, numbers, hyphens, and underscores.`,
    });
    return null;
  }
  return parsed;
}

/**
 * Scenario from a JSON body. Rejects path separators and `..` before any mock write.
 * Sends 400 and returns null when the name is missing or unsafe.
 */
function readScenarioBody(scenario: unknown, res: Response): string | null {
  if (typeof scenario !== 'string' || !scenario.trim()) {
    res.status(400).json({ error: 'scenario is required' });
    return null;
  }
  const parsed = parseScenarioName(scenario);
  if (parsed === null) {
    res.status(400).json({
      error: `Invalid scenario name: "${scenario.trim()}". Use only letters, numbers, hyphens, and underscores.`,
    });
    return null;
  }
  return parsed;
}

/** Scenario from ?scenario= or Redis active key + filesystem fallback (matches proxy when body scenario is omitted). */
async function resolveRedisScenario(
  req: Request,
  res: Response,
  store: RedisMockStore
): Promise<string | null> {
  const requested = readScenarioQuery(req, res);
  if (requested === null) return null;
  if (requested !== undefined) return requested;
  return store.getActiveScenario();
}

/** Scenario from ?scenario= or local scenario-config (align with GET /mocks list). */
function resolveFilesystemScenario(
  req: Request,
  res: Response,
  mockDataPath: string
): string | null {
  const requested = readScenarioQuery(req, res);
  if (requested === null) return null;
  if (requested !== undefined) return requested;
  return getCurrentScenario(mockDataPath);
}

function buildOverrideSummary(override: Record<string, unknown>): string {
  const pieces: string[] = [];
  const offsetDays = override.offsetDays;
  const offsetHours = override.offsetHours;
  const offsetMinutes = override.offsetMinutes;
  const offsetMs = override.offsetMs;

  if (typeof offsetDays === 'number' && offsetDays !== 0) pieces.push(`${offsetDays}d`);
  if (typeof offsetHours === 'number' && offsetHours !== 0) pieces.push(`${offsetHours}h`);
  if (typeof offsetMinutes === 'number' && offsetMinutes !== 0) pieces.push(`${offsetMinutes}m`);
  if (typeof offsetMs === 'number' && offsetMs !== 0) pieces.push(`${offsetMs}ms`);

  const format = override.format;
  if (typeof format === 'string' && format) pieces.push(`format=${format}`);

  if (pieces.length === 0) return 'no offset';
  return pieces.join(' ');
}

function getOverridePreview(mockData: any): {
  hasOverrides: boolean;
  preview: OverridePreview[];
  count: number;
} {
  const overrides = mockData?.responseDateOverrides;
  if (!Array.isArray(overrides) || overrides.length === 0) {
    return { hasOverrides: false, preview: [], count: 0 };
  }
  const preview: OverridePreview[] = [];
  let count = 0;
  for (const o of overrides) {
    if (!o || typeof o !== 'object') continue;
    const pathVal = (o as any).path;
    if (typeof pathVal !== 'string' || !pathVal.trim()) continue;
    count += 1;
    if (preview.length < 3) {
      preview.push({ path: pathVal, summary: buildOverrideSummary(o as Record<string, unknown>) });
    }
  }
  return { hasOverrides: count > 0, preview, count };
}

function summarizeFieldOverrideValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  const t = typeof value;
  if (t === 'string') {
    const s = value as string;
    return s.length > 40 ? `${JSON.stringify(s.slice(0, 37))}…` : JSON.stringify(s);
  }
  if (t === 'number' || t === 'boolean') return String(value);
  try {
    const raw = JSON.stringify(value);
    if (raw == null) return t;
    return raw.length > 48 ? `${raw.slice(0, 45)}…` : raw;
  } catch {
    return t;
  }
}

function getFieldOverridePreview(mockData: any): {
  hasOverrides: boolean;
  preview: OverridePreview[];
  count: number;
} {
  const overrides = mockData?.responseFieldOverrides;
  if (!Array.isArray(overrides) || overrides.length === 0) {
    return { hasOverrides: false, preview: [], count: 0 };
  }
  const preview: OverridePreview[] = [];
  let count = 0;
  for (const o of overrides) {
    if (!o || typeof o !== 'object') continue;
    const pathVal = (o as { path?: unknown }).path;
    if (typeof pathVal !== 'string' || !pathVal.trim()) continue;
    count += 1;
    if (preview.length < 3) {
      const mode = (o as { mode?: unknown }).mode;
      const summary =
        mode === 'remove'
          ? 'remove'
          : mode === 'extend'
            ? `extend ${summarizeFieldOverrideValue((o as { value?: unknown }).value)}`
            : summarizeFieldOverrideValue((o as { value?: unknown }).value);
      preview.push({
        path: pathVal.trim(),
        summary,
      });
    }
  }
  return { hasOverrides: count > 0, preview, count };
}

/** Date + field override list metadata for mock listings. */
function getMockOverrideListFields(mockData: any): {
  hasResponseDateOverrides: boolean;
  responseDateOverridesPreview: OverridePreview[];
  responseDateOverridesCount: number;
  hasResponseFieldOverrides: boolean;
  responseFieldOverridesPreview: OverridePreview[];
  responseFieldOverridesCount: number;
} {
  const dateInfo = getOverridePreview(mockData);
  const fieldInfo = getFieldOverridePreview(mockData);
  return {
    hasResponseDateOverrides: dateInfo.hasOverrides,
    responseDateOverridesPreview: dateInfo.preview,
    responseDateOverridesCount: dateInfo.count,
    hasResponseFieldOverrides: fieldInfo.hasOverrides,
    responseFieldOverridesPreview: fieldInfo.preview,
    responseFieldOverridesCount: fieldInfo.count,
  };
}

function mockListHasOverrides(mockData: unknown): boolean {
  const fields = getMockOverrideListFields(mockData);
  return fields.hasResponseFieldOverrides || fields.hasResponseDateOverrides;
}

function toMockListRow(params: {
  filename: string;
  filePath: string;
  mockData: MockData;
  size: number;
  /** Redis/disk storage hash when the filename is `redis/<hash>.json`. */
  storageHash?: string;
}): Record<string, unknown> {
  const { filename, filePath, mockData, size, storageHash } = params;
  const ts = mockData.timestamp ? new Date(mockData.timestamp) : new Date();
  let endpoint: string | null = null;
  let method: string | null = null;
  let sessionId: string | null = null;
  let activation = extractMockActivationFlags({});
  try {
    if (mockData.request?.url) endpoint = mockData.request.url;
    if (mockData.request?.method) {
      method = String(mockData.request.method).toUpperCase();
    }
    if (mockData.request?.queryParams && Object.keys(mockData.request.queryParams).length > 0) {
      const search = new URLSearchParams();
      Object.entries(mockData.request.queryParams).forEach(([key, value]) => {
        if (value != null) search.append(key, String(value));
      });
      const qs = search.toString();
      if (qs && endpoint) endpoint += '?' + qs;
    }
    sessionId = (mockData as { sessionId?: string }).sessionId || null;
    activation = extractMockActivationFlags(mockData);
  } catch {
    // ignore malformed request metadata
  }
  const correlation = extractMockCorrelationIds(mockData);
  const resolvedStorageHash =
    storageHash ??
    (filename.startsWith('redis/') && filename.endsWith('.json')
      ? filename.slice('redis/'.length, -'.json'.length)
      : undefined);
  const inboundParentStub = isInboundParentStubMock({
    inboundParentStub: mockData.inboundParentStub,
    request: mockData.request,
    requestId: correlation.requestId ?? undefined,
    storageHash: resolvedStorageHash,
  });
  if (inboundParentStub && mockData.inboundParentDisplay?.url?.trim()) {
    endpoint = mockData.inboundParentDisplay.url.trim();
    method = mockData.inboundParentDisplay.method?.trim()
      ? mockData.inboundParentDisplay.method.trim().toUpperCase()
      : method;
  }
  const graphqlInfo = inboundParentStub ? null : extractGraphqlListInfo(mockData);
  return {
    filename,
    filePath,
    size,
    created: ts.toISOString(),
    modified: ts.toISOString(),
    endpoint,
    method,
    graphqlInfo,
    sessionId,
    requestId: correlation.requestId,
    parentRequestId: correlation.parentRequestId,
    parentRequestIds: correlation.parentRequestIds,
    requestHash: favoriteIdForMock(mockData),
    inboundParentStub: inboundParentStub || undefined,
    ...(inboundParentStub && mockData.inboundParentDisplay?.url?.trim()
      ? {
          inboundParentDisplay: {
            method: mockData.inboundParentDisplay.method?.trim()
              ? mockData.inboundParentDisplay.method.trim().toUpperCase()
              : method,
            url: mockData.inboundParentDisplay.url.trim(),
          },
        }
      : {}),
    ...activation,
    ...getMockOverrideListFields(mockData),
  };
}

function parseLimit(raw: unknown, fallback: number): number {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(500, Math.floor(n)));
}

function parseSimilarGroupsQuery(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const s = raw.trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes';
}

/** Compact list omits GraphQL query/variables so Overrides can load without a multi-MB JSON body. */
function parseCompactListQuery(raw: unknown): boolean {
  return parseSimilarGroupsQuery(raw);
}

const GRAPHQL_LIST_QUERY_PREVIEW_MAX = 1200;
const GRAPHQL_LIST_VARIABLES_PREVIEW_MAX = 400;

function truncateGraphqlPreview(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).replace(/\s+$/g, '')}\n…`;
}

function graphqlVariablesPreview(variables: unknown): string | null {
  if (variables === undefined || variables === null) return null;
  try {
    const text = JSON.stringify(variables, null, 2);
    if (!text || text === '{}' || text === 'null') return null;
    return truncateGraphqlPreview(text, GRAPHQL_LIST_VARIABLES_PREVIEW_MAX);
  } catch {
    return String(variables);
  }
}

interface GraphqlListInfo {
  query: string | null;
  variables: unknown;
  operationName: string | null;
  queryPreview: string | null;
  variablesPreview: string | null;
}

function extractGraphqlListInfo(
  mockData: any
): GraphqlListInfo | null {
  const body = mockData?.request?.data;
  const parsedBody =
    typeof body === 'string'
      ? (() => {
          try {
            return JSON.parse(body);
          } catch {
            return body;
          }
        })()
      : body;
  if (!parsedBody || typeof parsedBody !== 'object' || typeof parsedBody.query !== 'string') {
    return null;
  }
  const operationName =
    typeof parsedBody.operationName === 'string' ? parsedBody.operationName : null;
  const queryPreview = truncateGraphqlPreview(
    formatGraphqlQueryForDisplay(parsedBody.query.slice(0, GRAPHQL_LIST_QUERY_PREVIEW_MAX + 200)),
    GRAPHQL_LIST_QUERY_PREVIEW_MAX
  );
  const variables = parsedBody.variables || null;
  const variablesPreview = graphqlVariablesPreview(variables);
  return {
    query: parsedBody.query,
    variables,
    operationName,
    queryPreview,
    variablesPreview,
  };
}

function parseSimilarThresholdQuery(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(0.999, Math.max(0.5, n));
}

function parseAiContextMode(raw: unknown): AiContextMode {
  if (typeof raw !== 'string') return 'profile';
  const mode = raw.trim().toLowerCase();
  if (mode === 'profile' || mode === 'schema' || mode === 'suggest' || mode === 'full') {
    return mode;
  }
  return 'profile';
}

function parseCsvQuery(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const MAX_RELATED_MOCKS_FOR_AI = 30;

async function loadRelatedMocksForEndpoint(params: {
  primary: MockData;
  scenario: string;
  mockDataPath: string;
  provider: 'filesystem' | 'sqlite' | 'redis';
  redisUrl?: string;
  keyPrefix?: string;
  redisCluster?: boolean;
  excludeFilename: string;
}): Promise<MockData[]> {
  const endpointKey = getMockEndpointKey(params.primary);
  const related: MockData[] = [];

  if (isCentralizedDashboardProvider(params.provider)) {
    const store = createDashboardMockStore(
      toDashboardRedisStoreConfig(params as DashboardRedisConfig),
      params.mockDataPath
    );
    try {
      const items = await store.list(params.scenario);
      for (const { hash, mockData } of items) {
        const filename = `redis/${hash}.json`;
        if (filename === params.excludeFilename) continue;
        if (getMockEndpointKey(mockData) !== endpointKey) continue;
        related.push(mockData);
        if (related.length >= MAX_RELATED_MOCKS_FOR_AI) break;
      }
    } finally {
      await store.close().catch(() => undefined);
    }
    return related;
  }

  const scenarioPath = getScenarioFolderPath(params.mockDataPath, params.scenario);
  if (!fs.existsSync(scenarioPath)) return related;

  for (const filePath of getAllJsonFiles(scenarioPath)) {
    const relativeName = path.relative(scenarioPath, filePath);
    if (relativeName === params.excludeFilename) continue;
    try {
      const mockData = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as MockData;
      if (getMockEndpointKey(mockData) !== endpointKey) continue;
      related.push(mockData);
      if (related.length >= MAX_RELATED_MOCKS_FOR_AI) break;
    } catch {
      // skip unreadable files
    }
  }

  return related;
}

/**
 * When `similarGroups=1`, clusters GraphQL mocks with the same URL, method, operation, and variables
 * whose query documents differ only slightly (token Jaccard). Mutates each file with `similarBodyGroup`.
 */
function maybeAttachSimilarBodyGroups(files: any[], req: Request): { similarBodyGroups?: unknown[] } {
  if (!parseSimilarGroupsQuery(req.query.similarGroups)) return {};
  let graphqlCount = 0;
  for (const f of files) {
    if (f?.graphqlInfo?.query) graphqlCount += 1;
    if (graphqlCount >= 2) break;
  }
  if (graphqlCount < 2) return { similarBodyGroups: [] };
  const threshold = parseSimilarThresholdQuery(req.query.similarThreshold);
  const entries: MockListEntryForSimilarity[] = files.map((f) => ({
    filename: String(f.filename),
    endpoint: f.endpoint ?? null,
    method: f.method ?? null,
    graphqlInfo: f.graphqlInfo,
  }));
  const groups = buildSimilarMockGroups(entries, threshold !== undefined ? { threshold } : undefined);
  const byFile = new Map<string, { id: string; size: number; minSimilarity: number }>();
  for (const g of groups) {
    for (const fn of g.filenames) {
      byFile.set(fn, { id: g.id, size: g.filenames.length, minSimilarity: g.minSimilarity });
    }
  }
  for (const f of files) {
    f.similarBodyGroup = byFile.get(String(f.filename)) ?? null;
  }
  return {
    similarBodyGroups: groups.map((g) => ({
      id: g.id,
      operationName: g.operationName ?? null,
      minSimilarity: g.minSimilarity,
      filenames: g.filenames,
      size: g.filenames.length,
    })),
  };
}

function redactCompactGraphqlInfo(files: Array<{ graphqlInfo?: GraphqlListInfo | null }>): void {
  for (const file of files) {
    if (!file.graphqlInfo) continue;
    file.graphqlInfo.query = null;
    file.graphqlInfo.variables = null;
  }
}

function finishMockListPayload(
  files: Array<{ graphqlInfo?: GraphqlListInfo | null }>,
  req: Request,
  compact: boolean
): { similarBodyGroups?: unknown[] } {
  const extras = maybeAttachSimilarBodyGroups(files, req);
  if (compact) redactCompactGraphqlInfo(files);
  return extras;
}

// List all mock files (recursive)
router.get('/', async (req: Request, res: Response) => {
  try {
    const { mockDataPath, config } = getDashboardContext(req);
    const requestedScenario = readScenarioQuery(req, res);
    if (requestedScenario === null) return;
    const scenario = requestedScenario || getCurrentScenario(mockDataPath);

    if (isCentralizedDashboardProvider(config.provider)) {
    const store = createDashboardMockStore(config, mockDataPath);
      try {
        const compact = parseCompactListQuery(req.query.compact);
        const items = await store.listCatalog(scenario);
        const files = items
          .map(({ hash, mockData, redisKey, rawByteLength }) =>
            toMockListRow({
              filename: `redis/${hash}.json`,
              filePath: `redis://${redisKey}`,
              mockData,
              size: rawByteLength ?? 0,
              storageHash: hash,
            })
          )
          .sort((a, b) => new Date(String(b.modified)).getTime() - new Date(String(a.modified)).getTime());
        const similarExtras = finishMockListPayload(files, req, compact);
        return res.json({ files, mockDataPath, scenario, ...similarExtras });
      } catch (error: any) {
        console.error('[MocksRoute] Redis List - Error:', error);
        return res.status(500).json({ error: 'Failed to list Redis mocks', details: error.message });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);

    if (!fs.existsSync(mockDataPath) || !fs.existsSync(scenarioPath)) {
      const emptyFiles: any[] = [];
      return res.json({ files: emptyFiles, mockDataPath, scenario, ...maybeAttachSimilarBodyGroups(emptyFiles, req) });
    }

    const compact = parseCompactListQuery(req.query.compact);
    const files = getAllJsonFiles(scenarioPath)
      .map(filePath => {
        const relativeName = path.relative(scenarioPath, filePath);
        const stats = fs.statSync(filePath);

        try {
          const raw = fs.readFileSync(filePath, 'utf-8');
          const { mockData } = parseMockJsonForCatalog(raw);
          const row = toMockListRow({
            filename: relativeName,
            filePath,
            mockData,
            size: stats.size,
          });
          // Prefer filesystem birth/mtime over mock timestamp for local list sort.
          row.created = stats.birthtime;
          row.modified = stats.mtime;
          return row;
        } catch (error) {
          console.warn(`[MocksRoute] Could not extract endpoint from ${relativeName}:`, error);
          return {
            filename: relativeName,
            filePath,
            size: stats.size,
            created: stats.birthtime,
            modified: stats.mtime,
            endpoint: null,
            method: null,
            graphqlInfo: null,
            sessionId: null,
            requestId: null,
            parentRequestId: null,
            parentRequestIds: [],
            requestHash: null,
            ...extractMockActivationFlags({}),
            ...getMockOverrideListFields({}),
          };
        }
      })
      .sort((a, b) => new Date(String(b.modified)).getTime() - new Date(String(a.modified)).getTime());

    const similarExtras = finishMockListPayload(files, req, compact);
    res.json({ files, mockDataPath, scenario, ...similarExtras });
  } catch (error: any) {
    console.error('[MocksRoute] List - Error:', error);
    res.status(500).json({ error: 'Failed to list mock files', details: error.message });
  }
});

/**
 * Overrides page listing: only mocks that already have field/date overlays.
 * Does not JSON.parse every Redis recording (that hung GET /api/mocks on large scenarios).
 */
router.get('/with-overrides', async (req: Request, res: Response) => {
  try {
    const { mockDataPath, config } = getDashboardContext(req);
    const requestedScenario = req.query.scenario as string | undefined;
    const scenario = requestedScenario || getCurrentScenario(mockDataPath);

    if (isCentralizedDashboardProvider(config.provider)) {
      const store = createDashboardMockStore(config, mockDataPath);
      try {
        const items = await store.listWithOverrides(scenario);
        const files = items
          .map(({ hash, mockData, redisKey }) =>
            toMockListRow({
              filename: `redis/${hash}.json`,
              filePath: `redis://${redisKey}`,
              mockData,
              size: 0,
            })
          )
          .sort(
            (a, b) => new Date(String(b.modified)).getTime() - new Date(String(a.modified)).getTime()
          );
        redactCompactGraphqlInfo(files);
        return res.json({ files, mockDataPath, scenario });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        console.error('[MocksRoute] with-overrides Redis - Error:', error);
        return res.status(500).json({ error: 'Failed to list mocks with overrides', details: message });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    if (!fs.existsSync(mockDataPath) || !fs.existsSync(scenarioPath)) {
      return res.json({ files: [], mockDataPath, scenario });
    }

    const files = getAllJsonFiles(scenarioPath)
      .map((filePath) => {
        const relativeName = path.relative(scenarioPath, filePath);
        let raw: string;
        try {
          raw = fs.readFileSync(filePath, 'utf-8');
        } catch {
          return null;
        }
        if (!rawJsonMightContainResponseOverrides(raw)) return null;
        try {
          const mockData = JSON.parse(raw) as MockData;
          if (!mockListHasOverrides(mockData)) return null;
          const stats = fs.statSync(filePath);
          return toMockListRow({
            filename: relativeName,
            filePath,
            mockData,
            size: stats.size,
          });
        } catch {
          return null;
        }
      })
      .filter((row): row is Record<string, unknown> => row != null)
      .sort(
        (a, b) => new Date(String(b.modified)).getTime() - new Date(String(a.modified)).getTime()
      );

    redactCompactGraphqlInfo(files);
    return res.json({ files, mockDataPath, scenario });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[MocksRoute] with-overrides - Error:', error);
    return res.status(500).json({ error: 'Failed to list mocks with overrides', details: message });
  }
});

// Search mock files by free-text query (filename/endpoint/method/graphql + response data)
router.get('/search', async (req: Request, res: Response) => {
  try {
    const { mockDataPath, config } = getDashboardContext(req);
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const tokens = parseSearchQuery(query);
    const limit = parseLimit(req.query.limit, 200);
    const requestedScenario = readScenarioQuery(req, res);
    if (requestedScenario === null) return;
    const scenario = requestedScenario || getCurrentScenario(mockDataPath);

    if (tokens.length === 0) {
      return res.json({ files: [], mockDataPath, scenario, query: '', truncated: false });
    }

    if (isCentralizedDashboardProvider(config.provider)) {
      const store = createDashboardMockStore(config, mockDataPath);
      try {
        const { items, truncated } = await store.search(scenario, tokens, limit);
        const files = items.map(({ hash, mockData, redisKey, size }) =>
          toMockListRow({
            filename: `redis/${hash}.json`,
            filePath: `redis://${redisKey}`,
            mockData,
            size,
          })
        );
        return res.json({ files, mockDataPath, scenario, query, truncated });
      } catch (error: any) {
        console.error('[MocksRoute] Redis Search - Error:', error);
        return res.status(500).json({ error: 'Failed to search Redis mocks', details: error.message });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    if (!fs.existsSync(mockDataPath) || !fs.existsSync(scenarioPath)) {
      return res.json({ files: [], mockDataPath, scenario, query, truncated: false });
    }

    const { hits, truncated } = await searchJsonFilesOnDisk(scenarioPath, tokens, limit);
    const files: ReturnType<typeof toMockListRow>[] = [];

    for (const hit of hits) {
      let stats: fs.Stats;
      try {
        stats = fs.statSync(hit.filePath);
      } catch {
        continue;
      }

      try {
        const mockData = JSON.parse(hit.raw) as MockData;
        const row = toMockListRow({
          filename: hit.relativeName,
          filePath: hit.filePath,
          mockData,
          size: stats.size,
        });
        row.created = stats.birthtime;
        row.modified = stats.mtime;
        files.push(row);
      } catch (error) {
        console.warn(`[MocksRoute] Search parse failed for ${hit.relativeName}:`, error);
        files.push({
          filename: hit.relativeName,
          filePath: hit.filePath,
          size: stats.size,
          created: stats.birthtime,
          modified: stats.mtime,
          endpoint: null,
          method: null,
          graphqlInfo: null,
          sessionId: null,
          requestId: null,
          parentRequestId: null,
          parentRequestIds: [],
          requestHash: null,
          ...extractMockActivationFlags({}),
          ...getMockOverrideListFields({}),
        });
      }
    }

    res.json({ files, mockDataPath, scenario, query, truncated: truncated || files.length >= limit });
  } catch (error: any) {
    console.error('[MocksRoute] Search - Error:', error);
    res.status(500).json({ error: 'Failed to search mocks', details: error.message });
  }
});

/** Resolve and validate a relative filename (may contain slashes) within the scenario path. */
function resolveFilePath(scenarioPath: string, relativeName: string): string | null {
  if (!relativeName.endsWith('.json')) return null;
  const resolved = path.resolve(scenarioPath, relativeName);
  if (!resolved.startsWith(path.resolve(scenarioPath) + path.sep) &&
      resolved !== path.resolve(scenarioPath)) return null;
  return resolved;
}

router.get('/domain-path-rules', async (req: Request, res: Response) => {
  try {
    const { mockDataPath, config } = getDashboardContext(req);
    const dataPath = mockDataPath || detectMockDataPath();

    if (!isCentralizedDashboardProvider(config.provider)) {
      const scenario = resolveFilesystemScenario(req, res, dataPath);
      if (scenario === null) return;
      const rules = readDomainPathRulesFile(dataPath, scenario);
      return res.json({ scenario, rules });
    }

    const store = createDashboardMockStore(config, dataPath);
    try {
      const scenario = await resolveRedisScenario(req, res, store);
      if (scenario === null) return;
      const fromRedis = await store.getDomainPathRules(scenario);
      const fromFile = readDomainPathRulesFile(dataPath, scenario);
      const rules = { ...fromFile, ...fromRedis };
      return res.json({ scenario, rules });
    } finally {
      await store.close().catch(() => undefined);
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return res.status(500).json({ error: message || 'domain-path-rules GET failed' });
  }
});

router.post('/domain-path-rules', async (req: Request, res: Response) => {
  try {
    const { mockDataPath, config } = getDashboardContext(req);
    const dataPath = mockDataPath || detectMockDataPath();
    const { scenario, domainPath, rule } = req.body || {};
    const scenarioName = parseScenarioName(scenario);
    if (scenarioName === null) {
      return res.status(400).json({
        error:
          typeof scenario === 'string' && scenario.trim()
            ? `Invalid scenario name: "${scenario.trim()}". Use only letters, numbers, hyphens, and underscores.`
            : 'scenario is required',
      });
    }
    if (typeof domainPath !== 'string' || !domainPath.trim()) {
      return res.status(400).json({ error: 'domainPath is required (host or host/path prefix)' });
    }
    if (rule !== null && (typeof rule !== 'object' || typeof rule.recordResponses !== 'boolean')) {
      return res.status(400).json({
        error:
          'rule must be null or { recordResponses: boolean, autoMock?: boolean, allowUpstream?: boolean }',
      });
    }
    if (
      rule !== null &&
      rule.allowUpstream !== undefined &&
      typeof rule.allowUpstream !== 'boolean'
    ) {
      return res.status(400).json({ error: 'rule.allowUpstream must be a boolean when provided' });
    }
    const normalizedRule =
      rule === null
        ? null
        : normalizeDomainPathRule({
            recordResponses: rule.recordResponses,
            autoMock: rule.autoMock === true,
            allowUpstream:
              typeof rule.allowUpstream === 'boolean' ? rule.allowUpstream : undefined,
          });

    const normalizedPath = domainPath.trim().replace(/^\/+|\/+$/g, '');
    const demoMode = resolveDashboardDemoOptions(config).demoMode;

    let rules: DomainPathRulesMap;

    if (!isCentralizedDashboardProvider(config.provider)) {
      rules = readDomainPathRulesFile(dataPath, scenarioName);
      if (demoMode) {
        const hardenError = demoModeDomainPathRuleMutationError(
          rules[normalizedPath],
          normalizedRule
        );
        if (hardenError) {
          return res.status(403).json({
            error: 'Forbidden in demo mode',
            details: hardenError,
          });
        }
      }
      if (normalizedRule === null) {
        delete rules[normalizedPath];
      } else {
        rules[normalizedPath] = {
          ...normalizedRule,
          updatedAt: new Date().toISOString(),
        };
      }
      writeDomainPathRulesFile(dataPath, scenarioName, rules);
      return res.json({ scenario: scenarioName, domainPath: domainPath.trim(), rules });
    }

    const store = createDashboardMockStore(config, dataPath);
    try {
      if (demoMode) {
        const existingRules = await store.getDomainPathRules(scenarioName);
        const hardenError = demoModeDomainPathRuleMutationError(
          existingRules[normalizedPath],
          normalizedRule
        );
        if (hardenError) {
          return res.status(403).json({
            error: 'Forbidden in demo mode',
            details: hardenError,
          });
        }
      }
      rules = await store.setDomainPathRule(scenarioName, domainPath.trim(), normalizedRule);
      // Redis/SQLite is the source of truth. Disk is optional (Hybrid / --redis-mirror-disk)
      // and must not fail Record response when MOCKIFYER_PATH is not a writable folder.
      tryMirrorDomainPathRulesToDisk(dataPath, scenarioName, rules, {
        force: resolveRedisDiskMirrorOptions(config).mirrorWrites,
      });
      return res.json({ scenario: scenarioName, domainPath: domainPath.trim(), rules });
    } finally {
      await store.close().catch(() => undefined);
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return res.status(500).json({ error: message || 'domain-path-rules POST failed' });
  }
});

// Lightweight AI/MCP projection — must be registered before GET /*
router.get('/*/ai-context', async (req: Request, res: Response) => {
  try {
    const relativeName = req.params[0];
    const { mockDataPath, config } = getDashboardContext(req);
    const mode = parseAiContextMode(req.query.mode);
    const includePaths = parseCsvQuery(req.query.includePaths);
    const excludePaths = parseCsvQuery(req.query.excludePaths);
    const maxPaths = parseLimit(req.query.maxPaths as string | undefined, 25);
    const includeRelated = req.query.includeRelated !== '0' && req.query.includeRelated !== 'false';

    let primaryMock: MockData | null = null;
    let scenario: string | null = null;

    if (isCentralizedDashboardProvider(config.provider)) {
      const hash = parseRedisHashFromFilename(relativeName);
      if (!hash) return res.status(400).json({ error: 'Invalid filename' });

    const store = createDashboardMockStore(config, mockDataPath);
      try {
        scenario = await resolveRedisScenario(req, res, store);
        if (scenario === null) return;
        primaryMock = (await store.getByHash(hash, scenario)) as MockData | null;
      } finally {
        await store.close().catch(() => undefined);
      }
    } else {
      scenario = resolveFilesystemScenario(req, res, mockDataPath);
      if (scenario === null) return;
      const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
      const filePath = resolveFilePath(scenarioPath, relativeName);
      if (!filePath || !fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'Mock file not found' });
      }
      primaryMock = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as MockData;
    }

    if (scenario === null) {
      return;
    }

    if (!primaryMock) {
      return res.status(404).json({ error: 'Mock not found' });
    }

    const relatedMocks = includeRelated
      ? await loadRelatedMocksForEndpoint({
          primary: primaryMock,
          scenario,
          mockDataPath,
          provider: isCentralizedDashboardProvider(config.provider) ? config.provider : 'filesystem',
          redisUrl: config.redisUrl,
          keyPrefix: config.keyPrefix,
          redisCluster: config.redisCluster,
          excludeFilename: relativeName,
        })
      : [];

    const aiContext = buildAiContext(primaryMock, relatedMocks, {
      mode,
      maxPaths,
      includePaths: includePaths.length > 0 ? includePaths : undefined,
      excludePaths: excludePaths.length > 0 ? excludePaths : undefined,
    });

    return res.json({
      filename: relativeName,
      scenario,
      ...aiContext,
    });
  } catch (error: unknown) {
    console.error('[MocksRoute] ai-context - Error:', error);
    const message = error instanceof Error ? error.message : String(error);
    return res.status(500).json({ error: 'Failed to build AI context', details: message });
  }
});

// Replay-time field overrides (no full responseData required)
router.get('/*/field-overrides', async (req: Request, res: Response) => {
  try {
    const relativeName = req.params[0];
    const { mockDataPath, config } = getDashboardContext(req);

    if (isCentralizedDashboardProvider(config.provider)) {
      const hash = parseRedisHashFromFilename(relativeName);
      if (!hash) return res.status(400).json({ error: 'Invalid filename' });

      const store = createDashboardMockStore(config, mockDataPath);
      try {
        const scenario = await resolveRedisScenario(req, res, store);
        if (scenario === null) return;
        const existingData = (await store.getByHash(hash, scenario)) as MockData | null;
        if (!existingData) return res.status(404).json({ error: 'Mock not found' });
        return res.json({
          filename: relativeName,
          scenario,
          responseFieldOverrides: existingData.responseFieldOverrides ?? [],
        });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenario = resolveFilesystemScenario(req, res, mockDataPath);
    if (scenario === null) return;
    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    const filePath = resolveFilePath(scenarioPath, relativeName);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Mock file not found' });
    }

    const existingData = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as MockData;
    return res.json({
      filename: relativeName,
      scenario,
      responseFieldOverrides: existingData.responseFieldOverrides ?? [],
    });
  } catch (error: unknown) {
    console.error('[MocksRoute] field-overrides GET - Error:', error);
    const message = error instanceof Error ? error.message : String(error);
    return res.status(500).json({ error: 'Failed to get field overrides', details: message });
  }
});

router.patch('/*/field-overrides', async (req: Request, res: Response) => {
  try {
    const relativeName = req.params[0];
    const { mockDataPath, config } = getDashboardContext(req);

    if (!Object.prototype.hasOwnProperty.call(req.body ?? {}, 'responseFieldOverrides')) {
      return res.status(400).json({ error: 'Request body must contain responseFieldOverrides' });
    }

    const validationError = validateResponseFieldOverrides(req.body.responseFieldOverrides);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const merge = req.body.merge === true;
    const incoming = req.body.responseFieldOverrides as MockResponseFieldOverride[] | null;

    if (isCentralizedDashboardProvider(config.provider)) {
      const hash = parseRedisHashFromFilename(relativeName);
      if (!hash) return res.status(400).json({ error: 'Invalid filename' });

    const store = createDashboardMockStore(config, mockDataPath);
      try {
        const scenario = await resolveRedisScenario(req, res, store);
        if (scenario === null) return;
        if (await isRedisScenarioWriteBlocked(store, scenario)) {
          return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
        }
        const existingData = (await store.getByHash(hash, scenario)) as MockData | null;
        if (!existingData) return res.status(404).json({ error: 'Mock not found' });

        if (incoming === null || incoming.length === 0) {
          delete (existingData as any).responseFieldOverrides;
        } else if (merge && Array.isArray(existingData.responseFieldOverrides)) {
          existingData.responseFieldOverrides = [...existingData.responseFieldOverrides, ...incoming];
        } else {
          existingData.responseFieldOverrides = incoming;
        }

        existingData.timestamp = new Date().toISOString();
        await store.setByHash(hash, existingData, scenario);

        return res.json({
          success: true,
          filename: relativeName,
          scenario,
          responseFieldOverrides: existingData.responseFieldOverrides ?? [],
        });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenario = resolveFilesystemScenario(req, res, mockDataPath);
    if (scenario === null) return;
    if (isFilesystemScenarioWriteBlocked(mockDataPath, scenario)) {
      return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
    }
    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    const filePath = resolveFilePath(scenarioPath, relativeName);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Mock file not found' });
    }

    const existingData = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as MockData;

    if (incoming === null || incoming.length === 0) {
      delete (existingData as any).responseFieldOverrides;
    } else if (merge && Array.isArray(existingData.responseFieldOverrides)) {
      existingData.responseFieldOverrides = [...existingData.responseFieldOverrides, ...incoming];
    } else {
      existingData.responseFieldOverrides = incoming;
    }

    existingData.timestamp = new Date().toISOString();
    fs.writeFileSync(filePath, JSON.stringify(existingData, null, 2), 'utf-8');

    return res.json({
      success: true,
      filename: relativeName,
      scenario,
      responseFieldOverrides: existingData.responseFieldOverrides ?? [],
    });
  } catch (error: unknown) {
    console.error('[MocksRoute] field-overrides PATCH - Error:', error);
    const message = error instanceof Error ? error.message : String(error);
    return res.status(500).json({ error: 'Failed to update field overrides', details: message });
  }
});

/**
 * PATCH /api/mocks/.../pool-ref
 * Embed a `$pool` ref node into the mock response body (entire body or at a JSON path).
 */
router.patch('/*/pool-ref', async (req: Request, res: Response) => {
  try {
    const relativeName = req.params[0];
    const { mockDataPath, config } = getDashboardContext(req);
    const body = req.body ?? {};

    if (!Object.prototype.hasOwnProperty.call(body, 'pool')) {
      return res.status(400).json({ error: 'Request body must contain pool' });
    }

    const pool = body.pool as PoolRef;
    const validationError = validatePoolRef(pool);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const targetPath =
      typeof body.path === 'string' ? body.path.trim() : body.path === null ? '' : '';
    const poolNode = { $pool: pool };

    const applyPoolRefToMock = (existingData: MockData): void => {
      if (!targetPath) {
        existingData.response = {
          ...existingData.response,
          data: poolNode,
        };
      } else {
        // Path embeds must fail when response.data is not a JSON object/array.
        // applyResponseFieldOverridesToData soft no-ops in that case (replay-time);
        // setResponseDataValueAtPath throws so we never report success without writing $pool.
        existingData.response = {
          ...existingData.response,
          data: setResponseDataValueAtPath(existingData.response.data, targetPath, poolNode),
        };
      }
      existingData.timestamp = new Date().toISOString();
    };

    if (isCentralizedDashboardProvider(config.provider)) {
      const hash = parseRedisHashFromFilename(relativeName);
      if (!hash) return res.status(400).json({ error: 'Invalid filename' });

      const store = createDashboardMockStore(config, mockDataPath);
      try {
        const scenario = await resolveRedisScenario(req, res, store);
        if (scenario === null) return;
        if (await isRedisScenarioWriteBlocked(store, scenario)) {
          return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
        }
        const existingData = (await store.getByHash(hash, scenario)) as MockData | null;
        if (!existingData) return res.status(404).json({ error: 'Mock not found' });

        applyPoolRefToMock(existingData);
        await store.setByHash(hash, existingData, scenario);

        return res.json({
          success: true,
          filename: relativeName,
          scenario,
          path: targetPath || null,
          pool,
          responseData: existingData.response.data,
        });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenario = resolveFilesystemScenario(req, res, mockDataPath);
    if (scenario === null) return;
    if (isFilesystemScenarioWriteBlocked(mockDataPath, scenario)) {
      return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
    }
    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    const filePath = resolveFilePath(scenarioPath, relativeName);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Mock file not found' });
    }

    const existingData = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as MockData;
    applyPoolRefToMock(existingData);
    fs.writeFileSync(filePath, JSON.stringify(existingData, null, 2), 'utf-8');

    return res.json({
      success: true,
      filename: relativeName,
      scenario,
      path: targetPath || null,
      pool,
      responseData: existingData.response.data,
    });
  } catch (error: unknown) {
    console.error('[MocksRoute] pool-ref PATCH - Error:', error);
    const message = error instanceof Error ? error.message : String(error);
    if (
      message === 'Response data must be a JSON object or array' ||
      message === 'path is required'
    ) {
      return res.status(400).json({ error: message });
    }
    return res.status(500).json({ error: 'Failed to set pool ref', details: message });
  }
});

// Copy an array item with optional field overrides (persists to response.data)
router.post('/*/copy-array-item', async (req: Request, res: Response) => {
  try {
    const relativeName = req.params[0];
    const { mockDataPath, config } = getDashboardContext(req);
    const body = req.body ?? {};

    if (typeof body.arrayPath !== 'string' || !body.arrayPath.trim()) {
      return res.status(400).json({ error: 'arrayPath is required' });
    }
    if (typeof body.fromIndex !== 'number' || !Number.isInteger(body.fromIndex) || body.fromIndex < 0) {
      return res.status(400).json({ error: 'fromIndex must be a non-negative integer' });
    }

    const copyParams = {
      arrayPath: body.arrayPath.trim(),
      fromIndex: body.fromIndex,
      itemOverrides:
        body.itemOverrides && typeof body.itemOverrides === 'object' && !Array.isArray(body.itemOverrides)
          ? (body.itemOverrides as Record<string, unknown>)
          : undefined,
      insertAt: body.insertAt as 'append' | 'prepend' | number | undefined,
    };

    if (isCentralizedDashboardProvider(config.provider)) {
      const hash = parseRedisHashFromFilename(relativeName);
      if (!hash) return res.status(400).json({ error: 'Invalid filename' });

    const store = createDashboardMockStore(config, mockDataPath);
      try {
        const scenario = await resolveRedisScenario(req, res, store);
        if (scenario === null) return;
        if (await isRedisScenarioWriteBlocked(store, scenario)) {
          return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
        }
        const existingData = (await store.getByHash(hash, scenario)) as MockData | null;
        if (!existingData?.response) return res.status(404).json({ error: 'Mock not found' });

        const copyResult = copyArrayItemInResponseData(existingData.response.data, copyParams);
        existingData.response.data = copyResult.data;
        existingData.timestamp = new Date().toISOString();
        await store.setByHash(hash, existingData, scenario);

        return res.json({
          success: true,
          filename: relativeName,
          scenario,
          arrayPath: copyParams.arrayPath,
          newItemIndex: copyResult.newItemIndex,
          arrayLength: copyResult.arrayLength,
        });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenario = resolveFilesystemScenario(req, res, mockDataPath);
    if (scenario === null) return;
    if (isFilesystemScenarioWriteBlocked(mockDataPath, scenario)) {
      return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
    }
    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    const filePath = resolveFilePath(scenarioPath, relativeName);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Mock file not found' });
    }

    const existingData = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as MockData;
    if (!existingData.response) {
      existingData.response = { status: 200, data: {}, headers: {} };
    }

    const copyResult = copyArrayItemInResponseData(existingData.response.data, copyParams);
    existingData.response.data = copyResult.data;
    existingData.timestamp = new Date().toISOString();
    fs.writeFileSync(filePath, JSON.stringify(existingData, null, 2), 'utf-8');

    return res.json({
      success: true,
      filename: relativeName,
      scenario,
      arrayPath: copyParams.arrayPath,
      newItemIndex: copyResult.newItemIndex,
      arrayLength: copyResult.arrayLength,
    });
  } catch (error: unknown) {
    console.error('[MocksRoute] copy-array-item - Error:', error);
    const message = error instanceof Error ? error.message : String(error);
    return res.status(400).json({ error: message || 'Failed to copy array item' });
  }
});

// Get a specific mock file — filename may contain slashes (e.g. host/graphql/file.json)
router.get('/*', async (req: Request, res: Response) => {
  try {
    const relativeName = req.params[0];
    const { mockDataPath, config } = getDashboardContext(req);

    if (isCentralizedDashboardProvider(config.provider)) {
      const hash = parseRedisHashFromFilename(relativeName);
      if (!hash) return res.status(400).json({ error: 'Invalid filename' });
    const store = createDashboardMockStore(config, mockDataPath);
      try {
        const scenario = await resolveRedisScenario(req, res, store);
        if (scenario === null) return;
        const rec = await store.getByHashWithMeta(hash, scenario);
        if (!rec) return res.status(404).json({ error: 'Mock not found' });
        const ts = rec.mockData.timestamp ? new Date(rec.mockData.timestamp) : new Date();
        return res.json({
          filename: relativeName,
          data: rec.mockData,
          metadata: {
            size: rec.rawByteLength,
            created: ts.toISOString(),
            modified: ts.toISOString(),
          },
        });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenario = resolveFilesystemScenario(req, res, mockDataPath);
    if (scenario === null) return;
    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    const filePath = resolveFilePath(scenarioPath, relativeName);

    if (!filePath) return res.status(400).json({ error: 'Invalid filename' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Mock file not found' });

    const mockData = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const stats = fs.statSync(filePath);
    res.json({
      filename: relativeName,
      data: mockData,
      metadata: { size: stats.size, created: stats.birthtime, modified: stats.mtime },
    });
  } catch (error: any) {
    console.error('[MocksRoute] Get - Error:', error);
    res.status(500).json({ error: 'Failed to read mock file', details: error.message });
  }
});

// Update a mock file
router.put('/*', async (req: Request, res: Response) => {
  try {
    const relativeName = req.params[0];
    const { mockDataPath, config } = getDashboardContext(req);

    if (isCentralizedDashboardProvider(config.provider)) {
      const hash = parseRedisHashFromFilename(relativeName);
      if (!hash) return res.status(400).json({ error: 'Invalid filename' });
      if (!putBodyHasUpdatableFields(req.body)) {
        return res.status(400).json({ error: PUT_BODY_MISSING_FIELDS_ERROR });
      }

    const store = createDashboardMockStore(config, mockDataPath);
      try {
        const scenario = await resolveRedisScenario(req, res, store);
        if (scenario === null) return;
        if (await isRedisScenarioWriteBlocked(store, scenario)) {
          return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
        }
        const existingData = await store.getByHash(hash, scenario);
        if (!existingData) return res.status(404).json({ error: 'Mock not found' });

        if (Object.prototype.hasOwnProperty.call(req.body, 'responseData')) {
          let parsedResponseData: any;
          try {
            parsedResponseData =
              typeof req.body.responseData === 'string'
                ? JSON.parse(req.body.responseData)
                : req.body.responseData;
          } catch (e: any) {
            return res.status(400).json({ error: 'Invalid JSON', details: e.message });
          }

          applyResponseDataFromBody(existingData as MockData, parsedResponseData);
        }

        // In Redis mode, the dashboard "Recent (last 5 saved)" list is derived from `mockData.timestamp`.
        // Update it on every save so recent edits are reflected in the UI ordering.
        (existingData as any).timestamp = new Date().toISOString();

        // Keep behavior consistent with filesystem provider: allow saving responseDateOverrides.
        if (Object.prototype.hasOwnProperty.call(req.body, 'responseDateOverrides')) {
          const raw = req.body.responseDateOverrides;
          if (raw === null) {
            delete (existingData as any).responseDateOverrides;
          } else if (Array.isArray(raw)) {
            for (const item of raw) {
              if (!item || typeof item !== 'object' || typeof (item as any).path !== 'string' || !(item as any).path.trim()) {
                return res.status(400).json({
                  error: 'Each responseDateOverrides entry must be an object with a non-empty path string',
                });
              }
              if (
                (item as any).base !== undefined &&
                (item as any).base !== 'now' &&
                (item as any).base !== 'response'
              ) {
                return res.status(400).json({
                  error: "responseDateOverrides.base must be 'now' or 'response' when provided",
                });
              }
            }
            if (raw.length === 0) {
              delete (existingData as any).responseDateOverrides;
            } else {
              (existingData as any).responseDateOverrides = raw;
            }
          } else {
            return res.status(400).json({ error: 'responseDateOverrides must be an array or null' });
          }
        }

        if (bodyHasReplayModeFields(req.body)) {
          const replayErr = applyReplayModeFieldsFromBody(existingData as MockData, req.body);
          if (replayErr) {
            return res.status(400).json({ error: replayErr });
          }
        }

        if (Object.prototype.hasOwnProperty.call(req.body, 'statusOverride')) {
          const statusOverride = req.body.statusOverride;
          if (statusOverride === null) {
            delete (existingData as any).statusOverride;
          } else if (typeof statusOverride === 'number' && Number.isInteger(statusOverride) && statusOverride >= 100 && statusOverride < 600) {
            (existingData as any).statusOverride = statusOverride;
          } else {
            return res.status(400).json({ error: 'statusOverride must be null or a valid HTTP status code (100-599)' });
          }
        }

        if (Object.prototype.hasOwnProperty.call(req.body, 'responseDelayMs')) {
          const responseDelayMs = req.body.responseDelayMs;
          if (responseDelayMs === null) {
            delete (existingData as any).responseDelayMs;
          } else if (typeof responseDelayMs === 'number' && responseDelayMs >= 0 && Number.isInteger(responseDelayMs)) {
            (existingData as any).responseDelayMs = responseDelayMs;
          } else {
            return res.status(400).json({ error: 'responseDelayMs must be null or a non-negative integer' });
          }
        }

        await store.setByHash(hash, existingData as any, scenario);
        const payload = JSON.stringify(existingData);
        const ts = (existingData as any).timestamp ? new Date((existingData as any).timestamp) : new Date();
        return res.json({
          success: true,
          message: `Mock updated successfully`,
          filename: relativeName,
          metadata: { size: Buffer.byteLength(payload), modified: ts.toISOString() },
        });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenario = resolveFilesystemScenario(req, res, mockDataPath);
    if (scenario === null) return;
    if (isFilesystemScenarioWriteBlocked(mockDataPath, scenario)) {
      return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
    }
    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    const filePath = resolveFilePath(scenarioPath, relativeName);

    if (!filePath) return res.status(400).json({ error: 'Invalid filename' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Mock file not found' });
    if (!putBodyHasUpdatableFields(req.body)) {
      return res.status(400).json({ error: PUT_BODY_MISSING_FIELDS_ERROR });
    }

    let existingData: any;
    try { existingData = JSON.parse(fs.readFileSync(filePath, 'utf-8')); }
    catch { return res.status(400).json({ error: 'Existing file is not valid JSON' }); }

    if (Object.prototype.hasOwnProperty.call(req.body, 'responseData')) {
      let parsedResponseData;
      try {
        parsedResponseData = typeof req.body.responseData === 'string'
          ? JSON.parse(req.body.responseData) : req.body.responseData;
      } catch (e: any) {
        return res.status(400).json({ error: 'Invalid JSON', details: e.message });
      }

      applyResponseDataFromBody(existingData as MockData, parsedResponseData);
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'responseDateOverrides')) {
      const raw = req.body.responseDateOverrides;
      if (raw === null) {
        delete existingData.responseDateOverrides;
      } else if (Array.isArray(raw)) {
        for (const item of raw) {
          if (!item || typeof item !== 'object' || typeof item.path !== 'string' || !item.path.trim()) {
            return res.status(400).json({
              error: 'Each responseDateOverrides entry must be an object with a non-empty path string',
            });
          }
          if (item.base !== undefined && item.base !== 'now' && item.base !== 'response') {
            return res.status(400).json({
              error: "responseDateOverrides.base must be 'now' or 'response' when provided",
            });
          }
        }
        if (raw.length === 0) {
          delete existingData.responseDateOverrides;
        } else {
          existingData.responseDateOverrides = raw;
        }
      } else {
        return res.status(400).json({ error: 'responseDateOverrides must be an array or null' });
      }
    }

    if (bodyHasReplayModeFields(req.body)) {
      const replayErr = applyReplayModeFieldsFromBody(existingData as MockData, req.body);
      if (replayErr) {
        return res.status(400).json({ error: replayErr });
      }
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'statusOverride')) {
      const statusOverride = req.body.statusOverride;
      if (statusOverride === null) {
        delete existingData.statusOverride;
      } else if (typeof statusOverride === 'number' && Number.isInteger(statusOverride) && statusOverride >= 100 && statusOverride < 600) {
        existingData.statusOverride = statusOverride;
      } else {
        return res.status(400).json({ error: 'statusOverride must be null or a valid HTTP status code (100-599)' });
      }
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'responseDelayMs')) {
      const responseDelayMs = req.body.responseDelayMs;
      if (responseDelayMs === null) {
        delete existingData.responseDelayMs;
      } else if (typeof responseDelayMs === 'number' && responseDelayMs >= 0 && Number.isInteger(responseDelayMs)) {
        existingData.responseDelayMs = responseDelayMs;
      } else {
        return res.status(400).json({ error: 'responseDelayMs must be null or a non-negative integer' });
      }
    }

    fs.writeFileSync(filePath, JSON.stringify(existingData, null, 2), 'utf-8');

    const stats = fs.statSync(filePath);
    console.log(`[MocksRoute] Updated mock file: ${relativeName}`);
    res.json({ success: true, message: `Mock file updated successfully`, filename: relativeName, metadata: { size: stats.size, modified: stats.mtime } });
  } catch (error: any) {
    console.error('[MocksRoute] Update - Error:', error);
    res.status(500).json({ error: 'Failed to update mock file', details: error.message });
  }
});

router.post('/bulk-live-api', async (req: Request, res: Response) => {
  try {
    const { mockDataPath, config } = getDashboardContext(req);
    const { scenario, domainPath, useLiveApi } = req.body || {};
    const scenarioName = readScenarioBody(scenario, res);
    if (scenarioName === null) return;
    if (typeof domainPath !== 'string' || !domainPath.trim()) {
      return res.status(400).json({ error: 'domainPath is required (host or host/path prefix)' });
    }
    if (typeof useLiveApi !== 'boolean') {
      return res.status(400).json({ error: 'useLiveApi must be a boolean' });
    }

    if (isCentralizedDashboardProvider(config.provider)) {
      const store = createDashboardMockStore(config, mockDataPath);
      try {
        if (await isRedisScenarioWriteBlocked(store, scenarioName)) {
          return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
        }
      } finally {
        await store.close().catch(() => undefined);
      }
    } else if (isFilesystemScenarioWriteBlocked(mockDataPath, scenarioName)) {
      return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
    }

    const result = await bulkSetLiveApiForDomain({
      provider: config.provider,
      mockDataPath,
      scenario: scenarioName,
      domainPath: domainPath.trim(),
      useLiveApi,
      redisUrl: config.redisUrl,
      keyPrefix: config.keyPrefix,
      redisCluster: config.redisCluster,
    });
    return res.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return res.status(500).json({ error: message || 'bulk-live-api failed' });
  }
});

/** Bulk set stored mock vs live API for specific mock filenames (Hops source/BFF actions). */
router.post('/bulk-replay-mode', async (req: Request, res: Response) => {
  try {
    const { mockDataPath, config } = getDashboardContext(req);
    const { scenario, stored, passthrough } = req.body || {};
    const scenarioName = readScenarioBody(scenario, res);
    if (scenarioName === null) return;
    if (stored !== undefined && !Array.isArray(stored)) {
      return res.status(400).json({ error: 'stored must be an array of filenames' });
    }
    if (passthrough !== undefined && !Array.isArray(passthrough)) {
      return res.status(400).json({ error: 'passthrough must be an array of filenames' });
    }
    if ((stored?.length ?? 0) === 0 && (passthrough?.length ?? 0) === 0) {
      return res.status(400).json({ error: 'stored or passthrough filenames are required' });
    }

    if (isCentralizedDashboardProvider(config.provider)) {
      const store = createDashboardMockStore(config, mockDataPath);
      try {
        if (await isRedisScenarioWriteBlocked(store, scenarioName)) {
          return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
        }
      } finally {
        await store.close().catch(() => undefined);
      }
    } else if (isFilesystemScenarioWriteBlocked(mockDataPath, scenarioName)) {
      return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
    }

    const result = await bulkSetReplayModeForFilenames({
      provider: config.provider,
      mockDataPath,
      scenario: scenarioName,
      stored,
      passthrough,
      redisUrl: config.redisUrl,
      keyPrefix: config.keyPrefix,
      redisCluster: config.redisCluster,
    });
    return res.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return res.status(500).json({ error: message || 'bulk-replay-mode failed' });
  }
});

// Delete a mock file
router.delete('/*', async (req: Request, res: Response) => {
  try {
    const relativeName = req.params[0];
    const { mockDataPath, config } = getDashboardContext(req);

    if (isCentralizedDashboardProvider(config.provider)) {
      const hash = parseRedisHashFromFilename(relativeName);
      if (!hash) return res.status(400).json({ error: 'Invalid filename' });
    const store = createDashboardMockStore(config, mockDataPath);
      try {
        const scenario = await resolveRedisScenario(req, res, store);
        if (scenario === null) return;
        if (await isRedisScenarioWriteBlocked(store, scenario)) {
          return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
        }
        await store.deleteByHash(hash, scenario);
        return res.json({ success: true, message: `Mock deleted successfully`, filename: relativeName });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenario = resolveFilesystemScenario(req, res, mockDataPath);
    if (scenario === null) return;
    if (isFilesystemScenarioWriteBlocked(mockDataPath, scenario)) {
      return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
    }
    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    const filePath = resolveFilePath(scenarioPath, relativeName);

    if (!filePath) return res.status(400).json({ error: 'Invalid filename' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Mock file not found' });

    fs.unlinkSync(filePath);
    console.log(`[MocksRoute] Deleted mock file: ${relativeName}`);
    res.json({ success: true, message: `Mock file deleted successfully`, filename: relativeName });
  } catch (error: any) {
    console.error('[MocksRoute] Delete - Error:', error);
    res.status(500).json({ error: 'Failed to delete mock file', details: error.message });
  }
});

router.post('/*/refresh-from-live', async (req: Request, res: Response) => {
  try {
    const relativeName = req.params[0];
    const { mockDataPath, config } = getDashboardContext(req);
    if (rejectDemoModeUpstreamFetch(config, res)) {
      return;
    }
    const clientId =
      typeof req.body?.clientId === 'string' && req.body.clientId.trim()
        ? req.body.clientId.trim()
        : undefined;

    if (isCentralizedDashboardProvider(config.provider)) {
      const hash = parseRedisHashFromFilename(relativeName);
      if (!hash) return res.status(400).json({ error: 'Invalid filename' });

    const store = createDashboardMockStore(config, mockDataPath);
      try {
        const scenario = await resolveRedisScenario(req, res, store);
        if (scenario === null) return;
        if (await isRedisScenarioWriteBlocked(store, scenario)) {
          return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
        }
        const existingData = (await store.getByHash(hash, scenario)) as MockData | null;
        if (!existingData?.request?.url) {
          return res.status(404).json({ error: 'Mock not found' });
        }

        const { response, durationMs } = await fetchUpstreamResponse(existingData.request, { clientId });
        const updated = buildMockDataAfterLiveCapture(existingData, response, durationMs);
        await store.setByHash(hash, updated, scenario);

        return res.json({
          success: true,
          message: 'Mock refreshed from live API',
          filename: relativeName,
          data: updated,
        });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenario = resolveFilesystemScenario(req, res, mockDataPath);
    if (scenario === null) return;
    if (isFilesystemScenarioWriteBlocked(mockDataPath, scenario)) {
      return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
    }
    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    const filePath = resolveFilePath(scenarioPath, relativeName);
    if (!filePath) return res.status(400).json({ error: 'Invalid filename' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Mock file not found' });

    const existingData = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as MockData;
    if (!existingData?.request?.url) {
      return res.status(400).json({ error: 'Mock has no request URL' });
    }

    const { response, durationMs } = await fetchUpstreamResponse(existingData.request, { clientId });
    const updated = buildMockDataAfterLiveCapture(existingData, response, durationMs);
    fs.writeFileSync(filePath, JSON.stringify(updated, null, 2), 'utf-8');

    return res.json({
      success: true,
      message: 'Mock refreshed from live API',
      filename: relativeName,
      data: updated,
    });
  } catch (error: unknown) {
    if (error instanceof RedactedRequestHeadersError) {
      return res.status(409).json({ error: error.message });
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error('[MocksRoute] refresh-from-live - Error:', error);
    return res.status(500).json({ error: 'Failed to refresh mock from live API', details: message });
  }
});

// Duplicate a mock file
router.post('/*/duplicate', async (req: Request, res: Response) => {
  try {
    // params[0] captures everything between the leading / and /duplicate
    const relativeName = req.params[0];
    const { mockDataPath, config } = getDashboardContext(req);

    if (isCentralizedDashboardProvider(config.provider)) {
      // Redis provider keys are derived from request key hashes, so "duplicate" would overwrite the same key.
      return res.status(400).json({
        error: 'Duplicate is not supported for Redis-backed mocks (keys are deterministic per request).',
      });
    }

    const scenario = resolveFilesystemScenario(req, res, mockDataPath);
    if (scenario === null) return;
    if (isFilesystemScenarioWriteBlocked(mockDataPath, scenario)) {
      return res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
    }
    const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
    const filePath = resolveFilePath(scenarioPath, relativeName);

    if (!filePath) return res.status(400).json({ error: 'Invalid filename' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Mock file not found' });

    const mockData = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
    const dir = path.dirname(filePath);
    const base = path.basename(relativeName, '.json');
    const newFilename = `${timestamp}_${base}_copy.json`;
    const newFilePath = path.join(dir, newFilename);
    mockData.timestamp = new Date().toISOString();
    fs.writeFileSync(newFilePath, JSON.stringify(mockData, null, 2), 'utf-8');

    const newRelative = path.relative(scenarioPath, newFilePath);
    res.json({ success: true, message: 'Mock file duplicated successfully', originalFilename: relativeName, newFilename: newRelative });
  } catch (error: any) {
    console.error('[MocksRoute] Duplicate - Error:', error);
    res.status(500).json({ error: 'Failed to duplicate mock file', details: error.message });
  }
});

export const mocksRouter = router;
