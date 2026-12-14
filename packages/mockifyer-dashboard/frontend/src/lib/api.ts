import type {
  MockFile,
  MockData,
  MockAiContext,
  AiContextMode,
  MockResponseDateOverride,
  MockResponseFieldOverride,
  Stats,
  ScenarioConfig,
  ScenarioExportBundle,
  SimilarBodyGroupSummary,
  NetworkEventsResponse,
  NetworkLogConfig,
  NetworkEvent,
  MockReplayMode,
  FavoriteRequest,
} from '@/types'
import { getApiBase } from '@/lib/base-path'

const API_BASE = getApiBase()

/** Prevent stale API responses (browser HTTP cache on GET). */
const noStore: RequestInit = { cache: 'no-store' }

/**
 * Express can still 304 GET /api/* when If-None-Match matches. A 304 is not
 * `response.ok` and has an empty body, so JSON parse / `ok` checks fail and the
 * Overrides page stays on "Loading…". Retry once with a cache-busting query.
 */
async function fetchApi(input: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const isGetLike = method === 'GET' || method === 'HEAD'
  const merged: RequestInit = isGetLike ? { ...noStore, ...init } : { ...init }
  const response = await fetch(input, merged)
  if (response.status !== 304 || !isGetLike) return response
  const joiner = input.includes('?') ? '&' : '?'
  return fetch(`${input}${joiner}_=${Date.now()}`, { ...merged, cache: 'reload' })
}

function mapScenarioConfigPayload(data: Record<string, unknown>): ScenarioConfig {
  return {
    currentScenario: String(data.currentScenario ?? ''),
    availableScenarios: (Array.isArray(data.scenarios)
      ? data.scenarios
      : Array.isArray(data.availableScenarios)
        ? data.availableScenarios
        : []) as string[],
    scenarioLocks:
      data.scenarioLocks && typeof data.scenarioLocks === 'object' && data.scenarioLocks !== null
        ? (data.scenarioLocks as Record<string, boolean>)
        : {},
    scratchScenario: typeof data.scratchScenario === 'string' ? data.scratchScenario : undefined,
    scratchScenarioLabel:
      typeof data.scratchScenarioLabel === 'string' ? data.scratchScenarioLabel : undefined,
    isScratchScenario: data.isScratchScenario === true,
    scratchTtlSec:
      typeof data.scratchTtlSec === 'number' && Number.isFinite(data.scratchTtlSec)
        ? data.scratchTtlSec
        : undefined,
  }
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const err = (await response.json()) as { error?: string; message?: string; details?: string }
    const main =
      (typeof err.error === 'string' && err.error) ||
      (typeof err.message === 'string' && err.message) ||
      ''
    const details = typeof err.details === 'string' && err.details.trim() ? err.details.trim() : ''
    if (main && details && details !== main) return `${main}: ${details}`
    if (main) return main
    if (details) return details
  } catch {
    // ignore
  }
  return fallback
}

/** Redis UI names are `redis/<hash>.json`; encode each segment so Express matches field-overrides. */
function encodeMockFilename(filename: string): string {
  return filename
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

const OVERRIDES_LIST_TIMEOUT_MS = 25_000

export async function getMocks(
  scenario?: string,
  opts?: {
    similarGroups?: boolean
    similarThreshold?: number
    signal?: AbortSignal
    compact?: boolean
  }
): Promise<{
  files: MockFile[]
  mockDataPath: string
  scenario: string
  similarBodyGroups?: SimilarBodyGroupSummary[]
}> {
  const qs = new URLSearchParams()
  if (scenario) qs.set('scenario', scenario)
  if (opts?.compact) qs.set('compact', '1')
  if (opts?.similarGroups) {
    qs.set('similarGroups', '1')
    if (typeof opts.similarThreshold === 'number' && Number.isFinite(opts.similarThreshold)) {
      qs.set('similarThreshold', String(opts.similarThreshold))
    }
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  const response = await fetchApi(`${API_BASE}/mocks${suffix}`, {
    ...noStore,
    signal: opts?.signal,
  })
  if (!response.ok) throw new Error('Failed to fetch mocks')
  return response.json()
}

/**
 * Overrides sidebar: only mocks that already have field/date overlays.
 * Does not wait on GET /api/mocks of the full Redis catalog.
 */
export async function getMocksWithOverrides(
  scenario?: string,
  opts?: { signal?: AbortSignal }
): Promise<{ files: MockFile[]; mockDataPath: string; scenario: string }> {
  const qs = new URLSearchParams()
  if (scenario) qs.set('scenario', scenario)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  const timeout = new AbortController()
  const timer = globalThis.setTimeout(() => timeout.abort(), OVERRIDES_LIST_TIMEOUT_MS)
  const onParentAbort = () => timeout.abort()
  opts?.signal?.addEventListener('abort', onParentAbort)
  try {
    const response = await fetchApi(`${API_BASE}/mocks/with-overrides${suffix}`, {
      ...noStore,
      signal: timeout.signal,
    })
    if (!response.ok) throw new Error('Failed to fetch mocks with overrides')
    return response.json()
  } catch (error) {
    if (opts?.signal?.aborted) throw error
    if (isAbortError(error)) {
      throw new Error('Timed out loading mocks with overrides')
    }
    throw error
  } finally {
    globalThis.clearTimeout(timer)
    opts?.signal?.removeEventListener('abort', onParentAbort)
  }
}

export async function searchMocks(params: {
  q: string
  scenario?: string
  limit?: number
}): Promise<{ files: MockFile[]; mockDataPath: string; scenario: string; query: string; truncated?: boolean }> {
  const q = params.q ?? ''
  const scenario = params.scenario
  const limit = params.limit
  const qs = new URLSearchParams()
  qs.set('q', q)
  if (scenario) qs.set('scenario', scenario)
  if (typeof limit === 'number' && Number.isFinite(limit)) qs.set('limit', String(limit))

  const response = await fetchApi(`${API_BASE}/mocks/search?${qs.toString()}`, noStore)
  if (!response.ok) throw new Error('Failed to search mocks')
  return response.json()
}

export async function getFavorites(): Promise<{ favorites: FavoriteRequest[] }> {
  const response = await fetchApi(`${API_BASE}/favorites`, noStore)
  if (!response.ok) throw new Error(await readErrorMessage(response, 'Failed to fetch favorites'))
  return response.json()
}

export async function addFavorite(params: {
  filename: string
  scenario?: string
}): Promise<{ favorite: FavoriteRequest; favorites: FavoriteRequest[] }> {
  const response = await fetchApi(`${API_BASE}/favorites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  })
  if (!response.ok) throw new Error(await readErrorMessage(response, 'Failed to add favorite'))
  return response.json()
}

export async function removeFavorite(id: string): Promise<{ favorites: FavoriteRequest[] }> {
  const response = await fetchApi(`${API_BASE}/favorites/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  if (!response.ok) throw new Error(await readErrorMessage(response, 'Failed to remove favorite'))
  return response.json()
}

export async function getMock(filename: string, scenario?: string): Promise<MockData> {
  const q = scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''
  const response = await fetchApi(`${API_BASE}/mocks/${encodeMockFilename(filename)}${q}`, noStore)
  if (!response.ok) throw new Error('Failed to fetch mock')
  return response.json()
}

export async function getMockAiContext(
  filename: string,
  opts?: {
    scenario?: string
    mode?: AiContextMode
    includePaths?: string[]
    excludePaths?: string[]
    maxPaths?: number
    includeRelated?: boolean
  }
): Promise<MockAiContext> {
  const qs = new URLSearchParams()
  if (opts?.scenario) qs.set('scenario', opts.scenario)
  if (opts?.mode) qs.set('mode', opts.mode)
  if (opts?.includePaths?.length) qs.set('includePaths', opts.includePaths.join(','))
  if (opts?.excludePaths?.length) qs.set('excludePaths', opts.excludePaths.join(','))
  if (typeof opts?.maxPaths === 'number' && Number.isFinite(opts.maxPaths)) {
    qs.set('maxPaths', String(opts.maxPaths))
  }
  if (opts?.includeRelated === false) qs.set('includeRelated', '0')

  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  const response = await fetchApi(`${API_BASE}/mocks/${encodeMockFilename(filename)}/ai-context${suffix}`, noStore)
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.error || error.details || 'Failed to fetch AI context')
  }
  return response.json()
}

async function putMockUpdate(
  filename: string,
  body: Record<string, unknown>,
  scenario?: string
): Promise<void> {
  const q = scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''
  const response = await fetchApi(`${API_BASE}/mocks/${encodeMockFilename(filename)}${q}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const message = await readErrorMessage(response, 'Failed to update mock')
    throw new Error(message)
  }
}

export async function updateMock(
  filename: string,
  responseData: any,
  responseDateOverrides?: MockResponseDateOverride[] | null,
  replayMode?: MockReplayMode | null,
  scenario?: string
): Promise<void>
export async function updateMock(
  filename: string,
  updates: {
    responseData?: any
    responseDateOverrides?: MockResponseDateOverride[] | null
    replayMode?: MockReplayMode | null
    statusOverride?: number | null
    responseDelayMs?: number | null
  },
  scenario?: string
): Promise<void>
export async function updateMock(
  filename: string,
  responseDataOrUpdates: any,
  responseDateOverridesOrScenario?: MockResponseDateOverride[] | null | string,
  replayMode?: MockReplayMode | null,
  scenario?: string
): Promise<void> {
  let body: Record<string, unknown>
  let targetScenario: string | undefined

  if (typeof responseDataOrUpdates === 'object' && 
      (responseDataOrUpdates.responseData !== undefined || 
       responseDataOrUpdates.responseDateOverrides !== undefined ||
       responseDataOrUpdates.replayMode !== undefined ||
       responseDataOrUpdates.statusOverride !== undefined ||
       responseDataOrUpdates.responseDelayMs !== undefined)) {
    body = {}
    if (responseDataOrUpdates.responseData !== undefined) {
      body.responseData = responseDataOrUpdates.responseData
    }
    if (responseDataOrUpdates.responseDateOverrides !== undefined) {
      body.responseDateOverrides = responseDataOrUpdates.responseDateOverrides
    }
    if (responseDataOrUpdates.replayMode !== undefined) {
      body.replayMode = responseDataOrUpdates.replayMode
    }
    if (responseDataOrUpdates.statusOverride !== undefined) {
      body.statusOverride = responseDataOrUpdates.statusOverride
    }
    if (responseDataOrUpdates.responseDelayMs !== undefined) {
      body.responseDelayMs = responseDataOrUpdates.responseDelayMs
    }
    targetScenario = typeof responseDateOverridesOrScenario === 'string' ? responseDateOverridesOrScenario : undefined
  } else {
    body = { responseData: responseDataOrUpdates }
    if (responseDateOverridesOrScenario !== undefined && typeof responseDateOverridesOrScenario !== 'string') {
      body.responseDateOverrides = responseDateOverridesOrScenario
    }
    if (replayMode !== undefined) {
      body.replayMode = replayMode
    }
    targetScenario = scenario
  }

  await putMockUpdate(filename, body, targetScenario)
}

/** Persist only replay mode — avoids re-uploading a large GraphQL response body. */
export async function updateMockReplayMode(
  filename: string,
  replayMode: MockReplayMode,
  scenario?: string
): Promise<void> {
  await putMockUpdate(filename, { replayMode }, scenario)
}

export async function getMockFieldOverrides(
  filename: string,
  scenario?: string
): Promise<{
  filename: string
  scenario: string
  responseFieldOverrides: MockResponseFieldOverride[]
}> {
  const q = scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''
  const response = await fetchApi(`${API_BASE}/mocks/${encodeMockFilename(filename)}/field-overrides${q}`, noStore)
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to load field overrides'))
  }
  return response.json()
}

export async function setMockDateOverrides(
  filename: string,
  responseDateOverrides: MockResponseDateOverride[] | null,
  scenario?: string
): Promise<void> {
  await putMockUpdate(filename, { responseDateOverrides }, scenario)
}

export async function setMockFieldOverrides(
  filename: string,
  responseFieldOverrides: MockResponseFieldOverride[] | null,
  options?: { scenario?: string; merge?: boolean }
): Promise<{
  success: boolean
  filename: string
  scenario: string
  responseFieldOverrides: MockResponseFieldOverride[]
}> {
  const q = options?.scenario ? `?scenario=${encodeURIComponent(options.scenario)}` : ''
  const response = await fetchApi(`${API_BASE}/mocks/${encodeMockFilename(filename)}/field-overrides${q}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      responseFieldOverrides,
      merge: options?.merge === true,
    }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to save field overrides'))
  }
  return response.json()
}

export interface OverrideGroupSummary {
  id: string
  label: string
  updatedAt: string
  entryCount: number
}

export interface OverrideGroupEntry {
  filename: string
  responseFieldOverrides?: MockResponseFieldOverride[]
  responseDateOverrides?: MockResponseDateOverride[]
}

export interface OverrideGroup {
  id: string
  label: string
  updatedAt: string
  entries: OverrideGroupEntry[]
}

export async function listOverrideGroups(
  scenario?: string,
  clientId?: string
): Promise<{
  scenario: string
  clientId: string | null
  defaultGroup: string | null
  laneGroup: string | null
  currentGroup: string | null
  source: 'explicit' | 'env' | 'lane' | 'default' | 'none'
  updatedAt: string | null
  groups: OverrideGroupSummary[]
}> {
  const qs = new URLSearchParams()
  if (scenario) qs.set('scenario', scenario)
  if (clientId) qs.set('clientId', clientId)
  const q = qs.toString() ? `?${qs}` : ''
  const response = await fetchApi(`${API_BASE}/override-groups${q}`, noStore)
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to list override groups'))
  }
  return response.json()
}

export async function getOverrideGroup(
  id: string,
  scenario?: string
): Promise<{ scenario: string; group: OverrideGroup }> {
  const q = scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''
  const response = await fetchApi(
    `${API_BASE}/override-groups/${encodeURIComponent(id)}${q}`,
    noStore
  )
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to load override group'))
  }
  return response.json()
}

export async function putOverrideGroup(
  group: OverrideGroup,
  scenario?: string
): Promise<{ success: boolean; scenario: string; group: OverrideGroup }> {
  const q = scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''
  const response = await fetchApi(
    `${API_BASE}/override-groups/${encodeURIComponent(group.id)}${q}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(group),
    }
  )
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to save override group'))
  }
  return response.json()
}

export async function setActiveOverrideGroup(
  currentGroup: string | null,
  options?: {
    scenario?: string
    clientId?: string | null
    /** `lane` = per-client selection; `default` = scenario-wide default */
    scope?: 'lane' | 'default'
  }
): Promise<{
  success: boolean
  scenario: string
  clientId?: string | null
  scope?: string
  defaultGroup?: string | null
  laneGroup?: string | null
  currentGroup: string | null
  source?: string
}> {
  const qs = new URLSearchParams()
  if (options?.scenario) qs.set('scenario', options.scenario)
  if (options?.clientId) qs.set('clientId', options.clientId)
  const q = qs.toString() ? `?${qs}` : ''
  const response = await fetchApi(`${API_BASE}/override-groups/config${q}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      currentGroup,
      scenario: options?.scenario,
      clientId: options?.clientId,
      scope: options?.scope,
    }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to set active override group'))
  }
  return response.json()
}

export async function patchOverrideGroupEntry(
  groupId: string,
  payload: {
    filename: string
    responseFieldOverrides?: MockResponseFieldOverride[] | null
    responseDateOverrides?: MockResponseDateOverride[] | null
    clear?: boolean
    ensure?: boolean
  },
  scenario?: string
): Promise<{ success: boolean; scenario: string; group: OverrideGroup }> {
  const q = scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''
  const response = await fetchApi(
    `${API_BASE}/override-groups/${encodeURIComponent(groupId)}/entries${q}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  )
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to update override group entry'))
  }
  return response.json()
}

export async function deleteOverrideGroup(
  id: string,
  scenario?: string
): Promise<{ success: boolean; scenario: string; deleted: string }> {
  const q = scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''
  const response = await fetchApi(
    `${API_BASE}/override-groups/${encodeURIComponent(id)}${q}`,
    { method: 'DELETE' }
  )
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to delete override group'))
  }
  return response.json()
}

export async function refreshMockFromLive(
  filename: string,
  scenario?: string,
  clientId?: string
): Promise<MockData> {
  const q = scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''
  const response = await fetchApi(`${API_BASE}/mocks/${encodeMockFilename(filename)}/refresh-from-live${q}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(clientId ? { clientId } : {}),
  })
  if (!response.ok) {
    const error = await response.json()
    throw new Error(error.error || error.message || 'Failed to refresh mock from live API')
  }
  const payload = await response.json()
  return payload.data as MockData
}

export async function deleteMock(filename: string, scenario?: string): Promise<void> {
  const q = scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''
  const response = await fetchApi(`${API_BASE}/mocks/${encodeMockFilename(filename)}${q}`, {
    method: 'DELETE',
  })
  if (!response.ok) {
    const message = await readErrorMessage(response, 'Failed to delete mock')
    throw new Error(message)
  }
}

export async function duplicateMock(filename: string, scenario?: string): Promise<{ newFilename: string }> {
  const q = scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''
  const response = await fetchApi(`${API_BASE}/mocks/${encodeMockFilename(filename)}/duplicate${q}`, {
    method: 'POST',
  })
  if (!response.ok) {
    const message = await readErrorMessage(response, 'Failed to duplicate mock')
    throw new Error(message)
  }
  return response.json()
}

export async function getStats(scenario?: string, domain?: string): Promise<Stats> {
  const params = new URLSearchParams()
  if (scenario) params.set('scenario', scenario)
  if (domain) params.set('domain', domain)
  const query = params.toString()
  const url = query ? `${API_BASE}/stats?${query}` : `${API_BASE}/stats`
  const response = await fetchApi(url, noStore)
  if (!response.ok) throw new Error('Failed to fetch stats')
  return response.json()
}

const SCENARIO_CONFIG_TIMEOUT_MS = 10_000

export async function getScenarioConfig(): Promise<ScenarioConfig> {
  const response = await fetchApi(`${API_BASE}/scenario-config`, {
    ...noStore,
    signal: AbortSignal.timeout(SCENARIO_CONFIG_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error('Failed to fetch scenario config')
  const data = await response.json()
  return mapScenarioConfigPayload(data)
}

export async function setScenarioLock(scenario: string, locked: boolean): Promise<ScenarioConfig> {
  const response = await fetchApi(`${API_BASE}/scenario-config/lock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario, locked }),
  })
  if (!response.ok) {
    const message = await readErrorMessage(response, 'Failed to update scenario lock')
    throw new Error(message)
  }
  const data = await response.json()
  return mapScenarioConfigPayload(data)
}

export async function setScenario(scenario: string): Promise<void> {
  const response = await fetchApi(`${API_BASE}/scenario-config/set`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario }),
  })
  if (!response.ok) {
    const error = await response.json()
    throw new Error(error.error || 'Failed to set scenario')
  }
}

export interface ClientLaneLastSeenResolved {
  scenario: string
  lastSeenAt: string
  resolutionSource: 'body_override' | 'lane_redis' | 'global_redis' | 'global_fallback' | 'filesystem_fallback'
  clientBodyScenarioOverride: boolean
}

export interface ClientLane {
  clientId: string
  scenario: string
  overrideGroupId?: string | null
  /** ISO current date for this lane; when set, it overrides scenario Date Config. */
  fixedDate?: string | null
  note: string | null
  lastSeenResolved?: ClientLaneLastSeenResolved | null
  devices?: {
    count: number
    recent: Array<{
      deviceId: string
      lastSeenAt: string
      lastSeenResolved?: ClientLaneLastSeenResolved | null
    }>
  }
}

export type ClientConnectionStatus = 'connected' | 'mapped_idle' | 'unmapped'

export interface ClientConnectionRow {
  clientId: string
  configuredScenario: string | null
  lastResolvedScenario: string | null
  lastSeenAt: string | null
  lastResolvedAt: string | null
  deviceCount: number
  note: string | null
  status: ClientConnectionStatus
}

export async function getClientLanes(): Promise<{
  enabled: boolean
  reason?: string | null
  lanes: ClientLane[]
  discoveredLanes?: string[]
  connections?: ClientConnectionRow[]
  globalScenario: string | null
  /** #484: clients with a clientId but no lane follow the global scenario (strict lane mode). */
  laneGlobalFallback?: boolean
}> {
  const response = await fetchApi(`${API_BASE}/client-lanes`, noStore)
  if (!response.ok) throw new Error('Failed to fetch client lanes')
  return response.json()
}

export async function setLaneGlobalFallback(enabled: boolean): Promise<boolean> {
  const response = await fetchApi(`${API_BASE}/client-lanes/settings/global-fallback`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  })
  const body = await response.json()
  if (!response.ok) {
    throw new Error(body.error || body.message || 'Failed to set lane global fallback')
  }
  return body.laneGlobalFallback === true
}

export async function setClientLaneScenario(clientId: string, scenario: string | null): Promise<void> {
  const response = await fetchApi(`${API_BASE}/client-lanes/${encodeURIComponent(clientId)}/scenario`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario }),
  })
  if (!response.ok) {
    const error = await response.json()
    throw new Error(error.error || error.message || 'Failed to set lane scenario')
  }
}

export async function setClientLaneOverrideGroup(
  clientId: string,
  overrideGroupId: string | null
): Promise<void> {
  const response = await fetchApi(
    `${API_BASE}/client-lanes/${encodeURIComponent(clientId)}/override-group`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overrideGroupId }),
    }
  )
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to set lane override group'))
  }
}

export async function setClientLaneFixedDate(
  clientId: string,
  fixedDate: string | null
): Promise<void> {
  const response = await fetchApi(`${API_BASE}/client-lanes/${encodeURIComponent(clientId)}/date`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fixedDate }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to set lane current date'))
  }
}


export async function setClientLaneNote(clientId: string, note: string | null): Promise<void> {
  const response = await fetchApi(`${API_BASE}/client-lanes/${encodeURIComponent(clientId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ note }),
  })
  if (!response.ok) {
    const error = await response.json()
    throw new Error(error.error || error.message || 'Failed to set lane note')
  }
}

export async function deleteClientLane(clientId: string): Promise<void> {
  const response = await fetchApi(`${API_BASE}/client-lanes/${encodeURIComponent(clientId)}`, {
    method: 'DELETE',
  })
  if (!response.ok) {
    const error = await response.json()
    throw new Error(error.error || error.message || 'Failed to remove client lane')
  }
}

export async function createScenario(scenario: string, deriveFrom?: string | null): Promise<ScenarioConfig> {
  const response = await fetchApi(`${API_BASE}/scenario-config/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario, deriveFrom: deriveFrom ?? null }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to create scenario'))
  }
  const data = await response.json()
  return mapScenarioConfigPayload(data)
}

export async function exportScenarioBundle(scenario?: string): Promise<ScenarioExportBundle> {
  const qs =
    scenario !== undefined && scenario !== ''
      ? `?scenario=${encodeURIComponent(scenario)}`
      : ''
  const response = await fetchApi(`${API_BASE}/scenario-config/export${qs}`, noStore)
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error || 'Failed to export scenario')
  }
  return response.json()
}

export async function importScenarioBundle(payload: {
  bundle: ScenarioExportBundle
  targetScenario: string
  replaceExistingMocks?: boolean
  applyDateConfig?: boolean
  applyProxyConfig?: boolean
}): Promise<{
  success: boolean
  message: string
  targetScenario: string
  scenarios: string[]
  mocksWritten: number
  dateConfigApplied: boolean
  proxyConfigApplied: boolean
  domainPathRulesApplied?: boolean
}> {
  const body = {
    ...payload.bundle,
    targetScenario: payload.targetScenario,
    replaceExistingMocks: payload.replaceExistingMocks ?? false,
    applyDateConfig: payload.applyDateConfig !== false,
    applyProxyConfig: payload.applyProxyConfig !== false,
  }
  const response = await fetchApi(`${API_BASE}/scenario-config/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(
      (err as { details?: string }).details ||
        (err as { error?: string }).error ||
        'Failed to import scenario'
    )
  }
  return response.json()
}

export async function clearScenarioMocks(scenario: string): Promise<{
  success: boolean
  scenario: string
  mocksRemoved: number
  message: string
}> {
  const response = await fetchApi(`${API_BASE}/scenario-config/clear-mocks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario }),
  })
  if (!response.ok) {
    const message = await readErrorMessage(response, 'Failed to clear scenario mocks')
    throw new Error(message)
  }
  return response.json()
}

export async function deleteScenario(scenario: string): Promise<{
  success: boolean
  scenario: string
  currentScenario: string
  scenarios: string[]
  mocksRemoved: number
  lanesUnassigned: number
  message: string
}> {
  const response = await fetchApi(`${API_BASE}/scenario-config/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario }),
  })
  if (!response.ok) {
    const message = await readErrorMessage(response, 'Failed to delete scenario')
    throw new Error(message)
  }
  return response.json()
}

export async function renameScenario(
  scenario: string,
  newName: string
): Promise<{
  success: boolean
  scenario: string
  newName: string
  currentScenario: string
  scenarios: string[]
  mocksMoved: number
  lanesRemapped: number
  message: string
}> {
  const response = await fetchApi(`${API_BASE}/scenario-config/rename`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario, newName }),
  })
  if (!response.ok) {
    const message = await readErrorMessage(response, 'Failed to rename scenario')
    throw new Error(message)
  }
  return response.json()
}

export interface ProxyConfig {
  scenario: string
  recordOnMiss: boolean
  allowUpstream: boolean
  updatedAt: string | null
}

export async function getProxyConfig(scenario: string): Promise<ProxyConfig> {
  const q = `?scenario=${encodeURIComponent(scenario)}`
  const response = await fetchApi(`${API_BASE}/proxy-config${q}`, noStore)
  if (!response.ok) throw new Error('Failed to fetch proxy config')
  return response.json()
}

export async function updateProxyConfig(payload: {
  scenario: string
  recordOnMiss: boolean
  allowUpstream: boolean
}): Promise<void> {
  const response = await fetchApi(`${API_BASE}/proxy-config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    const error = await response.json()
    throw new Error(error.error || error.message || 'Failed to update proxy config')
  }
}

export interface DateConfig {
  dateManipulation: {
    fixedDate?: string | null
    offset?: number
    timezone?: string
  } | null
  currentDate: string
  /** Scenario whose date-config.json is loaded or written */
  scenario?: string
  /** Active scenario from scenario-config.json (runtime) */
  currentScenario?: string
  /** Effective source: Redis, per-scenario file, legacy root, client lane, or none */
  configSource?: 'scenario' | 'legacy' | 'none' | 'redis' | 'lane'
  /** Where the dashboard persists date settings */
  storage?: 'redis' | 'filesystem'
  /** Redis key when `storage === 'redis'` (read hits Redis first, then filesystem fallback) */
  redisKey?: string
  /** Present when the request was scoped with `?clientId=` / lane header */
  clientId?: string
}

export interface DashboardHealth {
  status: string
  provider?: string
  demoMode?: boolean
  clientLaneTtlSec?: number
  rateLimitRpm?: number
  corsOrigins?: string[]
  /** Demo mode + admin token configured (never the token). */
  adminUnlockAvailable?: boolean
  /** Valid admin session cookie or Bearer on this request. */
  adminUnlocked?: boolean
  timestamp?: string
}

export async function getDashboardHealth(): Promise<DashboardHealth> {
  const response = await fetchApi(`${API_BASE}/health`, noStore)
  if (!response.ok) throw new Error('Failed to fetch dashboard health')
  return response.json()
}

export async function unlockDemoAdmin(token: string): Promise<{ unlocked: boolean; expiresInSec?: number }> {
  const response = await fetchApi(`${API_BASE}/admin/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to unlock admin'))
  }
  return response.json()
}

export async function lockDemoAdmin(): Promise<{ unlocked: boolean }> {
  const response = await fetchApi(`${API_BASE}/admin/lock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to lock admin'))
  }
  return response.json()
}

export async function getDateConfig(
  scenario?: string,
  clientId?: string
): Promise<DateConfig> {
  const qs = new URLSearchParams()
  if (scenario !== undefined && scenario !== '') {
    qs.set('scenario', scenario)
  }
  if (clientId !== undefined && clientId.trim() !== '') {
    qs.set('clientId', clientId.trim())
  }
  const q = qs.toString() ? `?${qs.toString()}` : ''
  const response = await fetchApi(`${API_BASE}/date-config${q}`, noStore)
  if (!response.ok) throw new Error('Failed to fetch date config')
  return response.json()
}

export interface NetworkTraceHop {
  index: number
  eventId: string
  requestId: string | null
  parentRequestId: string | null
  method: string
  url: string
  status?: number
  source: string
  request?: { headers?: Record<string, string>; body?: string }
  response?: { status?: number; headers?: Record<string, string>; body?: string }
}

export interface NetworkTraceResponse {
  provider: string
  trace: {
    lookup: { by: string; value: string }
    rootRequestId: string | null
    hopCount: number
    hops: NetworkTraceHop[]
    incomplete: boolean
  }
}

export async function getNetworkEventTrace(params: {
  scenario: string
  requestId?: string
  eventId?: string
  clientId?: string
}): Promise<NetworkTraceResponse> {
  const qs = new URLSearchParams()
  qs.set('scenario', params.scenario)
  if (params.requestId) qs.set('requestId', params.requestId)
  if (params.eventId) qs.set('eventId', params.eventId)
  if (params.clientId) qs.set('clientId', params.clientId)
  const response = await fetchApi(`${API_BASE}/network-events/trace?${qs.toString()}`, noStore)
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error((error as { error?: string }).error || 'Failed to fetch network trace')
  }
  return response.json()
}

export async function getNetworkEvents(params: {
  scenario: string
  clientId?: string
  limit?: number
  since?: string
}): Promise<NetworkEventsResponse> {
  const qs = new URLSearchParams()
  qs.set('scenario', params.scenario)
  if (params.clientId) qs.set('clientId', params.clientId)
  if (params.limit != null) qs.set('limit', String(params.limit))
  if (params.since) qs.set('since', params.since)
  const response = await fetchApi(`${API_BASE}/network-events?${qs.toString()}`, noStore)
  if (!response.ok) throw new Error('Failed to fetch network events')
  return response.json()
}

export async function clearNetworkEvents(scenario: string, clientId?: string): Promise<{ ok: boolean; removed: number }> {
  const qs = new URLSearchParams({ scenario })
  if (clientId) qs.set('clientId', clientId)
  const response = await fetchApi(`${API_BASE}/network-events?${qs.toString()}`, { method: 'DELETE' })
  if (!response.ok) throw new Error('Failed to clear network events')
  return response.json()
}

export async function getNetworkLogConfig(scenario: string): Promise<NetworkLogConfig & { scenario: string }> {
  const q = `?scenario=${encodeURIComponent(scenario)}`
  const response = await fetchApi(`${API_BASE}/network-events/config${q}`, noStore)
  if (!response.ok) throw new Error('Failed to fetch network log config')
  return response.json()
}

export async function updateNetworkLogConfig(
  scenario: string,
  patch: Partial<Pick<NetworkLogConfig, 'enabled' | 'captureBodies'>>
): Promise<NetworkLogConfig & { scenario: string }> {
  const response = await fetchApi(`${API_BASE}/network-events/config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario, ...patch }),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error((error as { error?: string }).error || 'Failed to update network log config')
  }
  return response.json()
}

export async function bulkSetLiveApiForDomain(payload: {
  scenario: string
  domainPath: string
  useLiveApi: boolean
}): Promise<{
  ok: boolean
  updated: number
  skippedPending: number
  domainPath: string
}> {
  const response = await fetchApi(`${API_BASE}/mocks/bulk-live-api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error || 'Failed to update domain live API setting')
  }
  return response.json()
}

export async function bulkSetReplayMode(payload: {
  scenario: string
  stored?: string[]
  passthrough?: string[]
}): Promise<{
  ok: boolean
  updatedStored: number
  updatedLive: number
  queuedRefreshNext: number
  skippedPending: number
  missing: number
}> {
  const response = await fetchApi(`${API_BASE}/mocks/bulk-replay-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error || 'Failed to update hop replay mode')
  }
  return response.json()
}

export interface DomainPathRule {
  recordResponses: boolean
  autoMock?: boolean
  /** When false, proxy blocks upstream for this host/path even if the scenario allows it. */
  allowUpstream?: boolean
  updatedAt?: string
}

export type DomainPathRulesMap = Record<string, DomainPathRule>

export async function fetchDomainPathRules(scenario: string): Promise<DomainPathRulesMap> {
  const params = new URLSearchParams({ scenario })
  const response = await fetchApi(`${API_BASE}/mocks/domain-path-rules?${params}`)
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error || 'Failed to load domain path rules')
  }
  const data = (await response.json()) as { rules?: DomainPathRulesMap }
  return data.rules ?? {}
}

export async function setDomainPathRule(payload: {
  scenario: string
  domainPath: string
  rule: { recordResponses?: boolean; autoMock?: boolean; allowUpstream?: boolean } | null
}): Promise<DomainPathRulesMap> {
  const response = await fetchApi(`${API_BASE}/mocks/domain-path-rules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error || 'Failed to update domain path rule')
  }
  const data = (await response.json()) as { rules?: DomainPathRulesMap }
  return data.rules ?? {}
}

export async function appendNetworkEvent(
  scenario: string,
  event: Omit<NetworkEvent, 'id' | 'timestamp' | 'scenario'>
): Promise<void> {
  const response = await fetchApi(`${API_BASE}/network-events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario, event }),
  })
  if (!response.ok) throw new Error('Failed to append network event')
}

export async function updateDateConfig(config: {
  fixedDate?: string | null
  offset?: number | null
  timezone?: string | null
  scenario?: string | null
}): Promise<DateConfig> {
  const response = await fetchApi(`${API_BASE}/date-config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  })
  if (!response.ok) {
    const message = await readErrorMessage(response, 'Failed to update date config')
    throw new Error(message)
  }
  return response.json()
}

export interface FixturePoolEntityRow {
  id: string
  label: string
  entityType: string
  tags?: string[]
}

export interface FixturePoolResponseRow {
  id: string
  label: string
  tags?: string[]
}

export async function getFixturePoolEntities(): Promise<{
  entities: FixturePoolEntityRow[]
  updatedAt?: string
  warning?: string
}> {
  const response = await fetchApi(`${API_BASE}/fixture-pool/entities`, noStore)
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to load entities'))
  }
  return response.json()
}

export async function getFixturePoolResponses(): Promise<{
  responses: FixturePoolResponseRow[]
  updatedAt?: string
  warning?: string
}> {
  const response = await fetchApi(`${API_BASE}/fixture-pool/responses`, noStore)
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to load responses'))
  }
  return response.json()
}

export async function getFixturePoolEntity(id: string): Promise<unknown> {
  const response = await fetchApi(
    `${API_BASE}/fixture-pool/entities/${encodeURIComponent(id)}`,
    noStore
  )
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to load entity'))
  }
  return response.json()
}

export async function getFixturePoolResponse(id: string): Promise<unknown> {
  const response = await fetchApi(
    `${API_BASE}/fixture-pool/responses/${encodeURIComponent(id)}`,
    noStore
  )
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to load response fixture'))
  }
  return response.json()
}

export async function extractFixturePoolEntity(body: {
  scenario: string
  filename: string
  jsonPath: string
  entityType: string
  id?: string
  extractAllArrayItems?: boolean
  label?: string
}): Promise<{ entities: FixturePoolEntityRow[] }> {
  const response = await fetchApi(`${API_BASE}/fixture-pool/entities/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to extract entity'))
  }
  return response.json()
}

export async function promoteFixturePoolResponse(body: {
  scenario: string
  filename: string
  id?: string
  label?: string
}): Promise<{ response: FixturePoolResponseRow }> {
  const response = await fetchApi(`${API_BASE}/fixture-pool/responses/promote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to promote response'))
  }
  return response.json()
}

export async function getMemoryStats(scenario?: string): Promise<import('@/types').MemoryStats> {
  const url = scenario
    ? `${API_BASE}/memory?scenario=${encodeURIComponent(scenario)}`
    : `${API_BASE}/memory`
  const response = await fetchApi(url, noStore)
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to load memory statistics'))
  }
  return response.json()
}

export async function getDriftLatest(scenario?: string): Promise<{
  scenario: string
  found: boolean
  report?: import('@/types').DriftHistoryReport
  message?: string
}> {
  const url = scenario
    ? `${API_BASE}/drift/latest?scenario=${encodeURIComponent(scenario)}`
    : `${API_BASE}/drift/latest`
  const response = await fetchApi(url, noStore)
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to load drift report'))
  }
  return response.json()
}

export async function getDriftHistory(scenario?: string): Promise<{
  scenario: string
  reports: Array<{
    timestamp: string
    breakingDriftCount: number
    warningOnlyCount: number
    totalMocks: number
  }>
}> {
  const url = scenario
    ? `${API_BASE}/drift/history?scenario=${encodeURIComponent(scenario)}`
    : `${API_BASE}/drift/history`
  const response = await fetchApi(url, noStore)
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to load drift history'))
  }
  return response.json()
}

export async function runDriftCheck(scenario?: string): Promise<{
  success: boolean
  report: import('@/types').DriftHistoryReport
}> {
  const response = await fetchApi(`${API_BASE}/drift/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to run drift check'))
  }
  return response.json()
}

export async function acceptDrift(params: {
  method: string
  path: string
  scenario?: string
}): Promise<{ success: boolean; message: string; filePath?: string }> {
  const response = await fetchApi(`${API_BASE}/drift/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to accept drift'))
  }
  return response.json()
}

export async function acceptAllWarnings(scenario?: string): Promise<{
  accepted: number
  failed: number
  messages: string[]
}> {
  const response = await fetchApi(`${API_BASE}/drift/accept-all-warnings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario }),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to accept all warnings'))
  }
  return response.json()
}

export async function snoozeDrift(params: {
  method: string
  path: string
  days: number
  scenario?: string
}): Promise<{ success: boolean; message: string; expiresAt: string }> {
  const response = await fetchApi(`${API_BASE}/drift/snooze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to snooze endpoint'))
  }
  return response.json()
}

export async function ignoreField(params: {
  endpoint: string
  jsonPath: string
}): Promise<{ success: boolean; message: string }> {
  const response = await fetchApi(`${API_BASE}/drift/ignore-field`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  })
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, 'Failed to ignore field'))
  }
  return response.json()
}

