import {
  getCurrentDate,
  setRuntimeDateManipulation,
  syncRuntimeDateManipulationFromDashboard,
} from '@sgedda/mockifyer-core';
import { toIsoFixedDate } from './to-iso-fixed-date';
import { unpatchedFetch } from './unpatched-fetch';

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
  /** Scenario names from `GET /api/scenario-config`. */
  scenarios: string[];
  /** Active scenario for this lane (lane assignment, else global). */
  activeScenario: string | null;
  globalScenario: string | null;
  /** Lane fixed date ISO, or null when following scenario / real time. */
  laneFixedDate: string | null;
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
 * Resolve dashboard origin from props / common env names (Expo static + Node).
 */
export function resolveDevMenuDashboardBaseUrl(explicit?: string | null): string | undefined {
  const fromProp = explicit?.trim();
  if (fromProp) {
    return fromProp.replace(/\/+$/, '');
  }
  if (typeof process === 'undefined' || !process.env) {
    return undefined;
  }
  // Expo only inlines static `process.env.EXPO_PUBLIC_…` — do not alias through `env`.
  const candidates = [
    process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL,
    process.env.EXPO_PUBLIC_MOCKIFYER_PROXY_URL,
    process.env.MOCKIFYER_DASHBOARD_URL,
    process.env.MOCKIFYER_PROXY_URL,
  ];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim().replace(/\/+$/, '');
    }
  }
  return undefined;
}

/**
 * Resolve lane id from prop / getter / common env names.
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
  if (typeof process === 'undefined' || !process.env) {
    return undefined;
  }
  // Expo only inlines the static EXPO_PUBLIC_* member access.
  const expoPublic = process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID;
  const candidates = [expoPublic, process.env.MOCKIFYER_CLIENT_ID];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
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
  let activeScenario: string | null = null;
  let clientLanesEnabled = false;
  let laneFixedDate: string | null = null;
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
    activeScenario = globalScenario;
  }

  const lanesResponse = await dashboardFetch(options, 'api/client-lanes');
  if (lanesResponse.ok) {
    const lanesData = (await lanesResponse.json()) as {
      enabled?: boolean;
      globalScenario?: string | null;
      lanes?: Array<{
        clientId: string;
        scenario?: string | null;
        fixedDate?: string | null;
        note?: string | null;
      }>;
    };
    clientLanesEnabled = lanesData.enabled === true;
    if (typeof lanesData.globalScenario === 'string' && lanesData.globalScenario.trim()) {
      globalScenario = lanesData.globalScenario.trim();
    }
    const lane = lanesData.lanes?.find((row) => row.clientId === clientId);
    if (lane) {
      const laneScenario =
        typeof lane.scenario === 'string' && lane.scenario.trim() ? lane.scenario.trim() : null;
      if (laneScenario) {
        activeScenario = laneScenario;
      }
      laneFixedDate =
        typeof lane.fixedDate === 'string' && lane.fixedDate.trim()
          ? lane.fixedDate.trim()
          : null;
      note = typeof lane.note === 'string' && lane.note.trim() ? lane.note.trim() : null;
    }
  }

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
        dateManipulation?: { fixedDate?: string | null };
        scenario?: string;
      };
      if (typeof dateData.currentDate === 'string' && dateData.currentDate.trim()) {
        currentDate = dateData.currentDate.trim();
      }
      // Keep laneFixedDate from the lane row only — date-config may reflect scenario date.
      if (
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
    scenarios: Array.from(new Set(scenarios)).sort(),
    activeScenario,
    globalScenario,
    laneFixedDate,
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
