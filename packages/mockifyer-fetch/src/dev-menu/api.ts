import {
  getCurrentDate,
  setRuntimeDateManipulation,
  syncRuntimeDateManipulationFromDashboard,
  ensureWebRuntimeConfigLoaded,
  resolveWebDashboardUrl,
  resolveWebClientIdFromRuntimeSources,
  saveWebDashboardUrlToLocalStorage,
} from '@sgedda/mockifyer-core';
import { resolveEffectiveClientScenario } from './scenario-badge-label';
import { toIsoFixedDate } from './to-iso-fixed-date';
import { unpatchedFetch } from './unpatched-fetch';

export {
  ensureWebRuntimeConfigLoaded,
  saveWebDashboardUrlToLocalStorage,
};

/** Friendly copy when the dashboard rejects a write in `--demo` / demo mode. */
export const DEMO_MODE_FORBIDDEN_HINT =
  'This dashboard is in demo mode. Only lane scenario and lane date can be changed from the app.';

export interface DevMenuApiOptions {
  dashboardBaseUrl: string;
  /** Override fetch (defaults to unpatched global fetch). */
  fetchImpl?: typeof fetch;
}

export interface LaneDevMenuSnapshot {
  clientId: string;
  clientLanesEnabled: boolean;
  /**
   * When true, an unassigned lane falls back to {@link globalScenario}.
   * From `GET /api/client-lanes` (`laneGlobalFallback`). Default false = strict lanes.
   */
  laneGlobalFallback: boolean;
  /** Scenario names from `GET /api/scenario-config`. */
  scenarios: string[];
  /**
   * Effective scenario for this client: explicit lane assignment when set;
   * otherwise global when lanes are off or lane→global fallback is on;
   * otherwise `null` (unscoped / real data under strict lanes).
   */
  activeScenario: string | null;
  /** Explicit `client_scenario:{clientId}` assignment, or null when unset. */
  laneScenario: string | null;
  globalScenario: string | null;
  /** Lane fixed date ISO, or null when following scenario / real time. */
  laneFixedDate: string | null;
  /**
   * Effective date manipulation from `GET /api/date-config` (lane wins over scenario).
   * Empty / null means wall-clock time.
   */
  dateManipulation: Record<string, unknown> | null;
  /** `configSource` from date-config (`lane` | `redis` | `scenario` | `none` | …). */
  dateConfigSource: string | null;
  /** Effective clock from `GET /api/date-config?clientId=` (or local fallback). */
  currentDate: string;
  note: string | null;
}

export class DevMenuApiError extends Error {
  readonly status: number;
  readonly demoMode: boolean;

  constructor(message: string, options: { status: number; demoMode?: boolean }) {
    super(message);
    this.name = 'DevMenuApiError';
    this.status = options.status;
    this.demoMode = options.demoMode === true;
  }
}

async function readJsonError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: string;
      message?: string;
      details?: string;
    };
    const main = body.error || body.message || '';
    const details = body.details?.trim() ?? '';
    if (main && details && details !== main) {
      return `${main}: ${details}`;
    }
    if (main) {
      return main;
    }
  } catch {
    // ignore parse errors
  }
  return fallback;
}

function isDemoForbidden(status: number, message: string): boolean {
  if (status !== 403) {
    return false;
  }
  const lower = message.toLowerCase();
  return lower.includes('demo mode') || lower.includes('forbidden in demo');
}

function joinDashboardUrl(baseUrl: string, path: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  const normalizedPath = path.replace(/^\/+/, '');
  return `${base}/${normalizedPath}`;
}

async function dashboardFetch(
  options: DevMenuApiOptions,
  path: string,
  init?: RequestInit
): Promise<Response> {
  const fetchFn = options.fetchImpl ?? unpatchedFetch;
  return fetchFn(joinDashboardUrl(options.dashboardBaseUrl, path), {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
}

async function throwIfNotOk(response: Response, fallback: string): Promise<void> {
  if (response.ok) {
    return;
  }
  const message = await readJsonError(response, fallback);
  throw new DevMenuApiError(
    isDemoForbidden(response.status, message) ? DEMO_MODE_FORBIDDEN_HINT : message,
    { status: response.status, demoMode: isDemoForbidden(response.status, message) }
  );
}

/**
 * Resolve dashboard origin from props / web runtime sources (meta, config.json,
 * localStorage, env). Call {@link ensureWebRuntimeConfigLoaded} first when the
 * optional `/mockifyer.config.json` should participate.
 *
 * Prefer persisting a chosen origin with {@link saveWebDashboardUrlToLocalStorage}
 * so Expo production web exports (where `EXPO_PUBLIC_*` in node_modules is not
 * inlined) keep working across reloads.
 */
export function resolveDevMenuDashboardBaseUrl(explicit?: string | null): string | undefined {
  return resolveWebDashboardUrl(explicit);
}

/**
 * Resolve lane id from prop / getter / web runtime sources.
 */
export function resolveDevMenuClientId(options: {
  clientId?: string | null;
  getClientId?: () => string | undefined;
}): string | undefined {
  const fromProp = options.clientId?.trim();
  if (fromProp) {
    return fromProp;
  }
  try {
    const fromGetter = options.getClientId?.()?.trim();
    if (fromGetter) {
      return fromGetter;
    }
  } catch {
    // ignore getter failures
  }
  return resolveWebClientIdFromRuntimeSources();
}

/**
 * Load scenarios + lane assignment + effective date for the in-app menu.
 */
export async function loadLaneDevMenuSnapshot(
  options: DevMenuApiOptions & { clientId: string }
): Promise<LaneDevMenuSnapshot> {
  const clientId = options.clientId.trim();
  if (!clientId) {
    throw new Error('clientId is required');
  }

  let scenarios: string[] = [];
  let globalScenario: string | null = null;
  let laneScenario: string | null = null;
  let clientLanesEnabled = false;
  let laneGlobalFallback = false;
  let laneFixedDate: string | null = null;
  let dateManipulation: Record<string, unknown> | null = null;
  let dateConfigSource: string | null = null;
  let note: string | null = null;
  let currentDate = getCurrentDate().toISOString();

  const scenarioResponse = await dashboardFetch(options, 'api/scenario-config');
  if (scenarioResponse.ok) {
    const data = (await scenarioResponse.json()) as {
      currentScenario?: string;
      scenarios?: string[];
    };
    scenarios = Array.isArray(data.scenarios)
      ? data.scenarios.filter((s) => typeof s === 'string' && s.trim())
      : [];
    globalScenario =
      typeof data.currentScenario === 'string' && data.currentScenario.trim()
        ? data.currentScenario.trim()
        : null;
  }

  const lanesResponse = await dashboardFetch(options, 'api/client-lanes');
  if (lanesResponse.ok) {
    const lanesData = (await lanesResponse.json()) as {
      enabled?: boolean;
      laneGlobalFallback?: boolean;
      globalScenario?: string | null;
      lanes?: Array<{
        clientId: string;
        scenario?: string | null;
        fixedDate?: string | null;
        note?: string | null;
      }>;
    };
    clientLanesEnabled = lanesData.enabled === true;
    laneGlobalFallback = lanesData.laneGlobalFallback === true;
    if (typeof lanesData.globalScenario === 'string' && lanesData.globalScenario.trim()) {
      globalScenario = lanesData.globalScenario.trim();
    }
    const lane = lanesData.lanes?.find((row) => row.clientId === clientId);
    if (lane) {
      laneScenario =
        typeof lane.scenario === 'string' && lane.scenario.trim()
          ? lane.scenario.trim()
          : null;
      laneFixedDate =
        typeof lane.fixedDate === 'string' && lane.fixedDate.trim()
          ? lane.fixedDate.trim()
          : null;
      note = typeof lane.note === 'string' && lane.note.trim() ? lane.note.trim() : null;
    }
  }

  let activeScenario = resolveEffectiveClientScenario({
    laneScenario,
    globalScenario,
    clientLanesEnabled,
    laneGlobalFallback,
  });

  const dateQs = new URLSearchParams();
  dateQs.set('clientId', clientId);
  if (activeScenario) {
    dateQs.set('scenario', activeScenario);
  }
  try {
    const dateResponse = await dashboardFetch(options, `api/date-config?${dateQs.toString()}`);
    if (dateResponse.ok) {
      const dateData = (await dateResponse.json()) as {
        currentDate?: string;
        dateManipulation?: Record<string, unknown> | null;
        configSource?: string;
        scenario?: string;
      };
      if (typeof dateData.currentDate === 'string' && dateData.currentDate.trim()) {
        currentDate = dateData.currentDate.trim();
      }
      if (dateData.dateManipulation && typeof dateData.dateManipulation === 'object') {
        dateManipulation = dateData.dateManipulation;
      } else {
        dateManipulation = null;
      }
      dateConfigSource =
        typeof dateData.configSource === 'string' && dateData.configSource.trim()
          ? dateData.configSource.trim()
          : null;
      // When lanes are unavailable, date-config may still report the process scenario.
      if (
        !clientLanesEnabled &&
        !activeScenario &&
        typeof dateData.scenario === 'string' &&
        dateData.scenario.trim()
      ) {
        activeScenario = dateData.scenario.trim();
      }
    }
  } catch {
    // keep local currentDate
  }

  if (scenarios.length === 0 && activeScenario) {
    scenarios = [activeScenario];
  }

  return {
    clientId,
    clientLanesEnabled,
    laneGlobalFallback,
    scenarios: Array.from(new Set(scenarios)).sort(),
    activeScenario,
    laneScenario,
    globalScenario,
    laneFixedDate,
    dateManipulation,
    dateConfigSource,
    currentDate,
    note,
  };
}

/**
 * Set (or clear) the lane scenario via `PUT /api/client-lanes/:id/scenario`.
 * Demo mode allows this write; global `scenario-config/set` does not.
 */
export async function setLaneScenario(
  options: DevMenuApiOptions & { clientId: string; scenario: string | null }
): Promise<void> {
  const clientId = options.clientId.trim();
  if (!clientId) {
    throw new Error('clientId is required');
  }
  const scenario =
    typeof options.scenario === 'string' && options.scenario.trim()
      ? options.scenario.trim()
      : null;

  const response = await dashboardFetch(
    options,
    `api/client-lanes/${encodeURIComponent(clientId)}/scenario`,
    {
      method: 'PUT',
      body: JSON.stringify({ scenario }),
    }
  );
  await throwIfNotOk(response, 'Failed to set lane scenario');
}

/**
 * Set (or clear) the lane fixed date, then refresh the in-process `getCurrentDate()` cache.
 */
export async function setLaneFixedDate(
  options: DevMenuApiOptions & {
    clientId: string;
    fixedDate: string | null;
    /** Scenario hint for the runtime date cache. */
    scenario?: string | null;
  }
): Promise<{ fixedDate: string | null }> {
  const clientId = options.clientId.trim();
  if (!clientId) {
    throw new Error('clientId is required');
  }

  let fixedDate: string | null = null;
  if (typeof options.fixedDate === 'string' && options.fixedDate.trim()) {
    fixedDate = toIsoFixedDate(options.fixedDate);
  }

  const response = await dashboardFetch(
    options,
    `api/client-lanes/${encodeURIComponent(clientId)}/date`,
    {
      method: 'PUT',
      body: JSON.stringify({ fixedDate }),
    }
  );
  await throwIfNotOk(response, 'Failed to set lane date');

  const scenario = options.scenario?.trim() || undefined;
  // Optimistic: update immediately so UI / getCurrentDate() do not wait for the 2.5s poll.
  setRuntimeDateManipulation(fixedDate ? { fixedDate } : {}, scenario);
  await syncRuntimeDateManipulationFromDashboard({
    dashboardBaseUrl: options.dashboardBaseUrl,
    clientId,
    scenario,
  });

  return { fixedDate };
}
