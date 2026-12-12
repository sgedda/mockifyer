/**
 * Browser / Expo-web date helpers.
 *
 * Same contract as {@link ./date} for `getCurrentDate()` / runtime dashboard sync,
 * without Node `fs`/`path`. Does **not** monkey-patch global `Date`.
 */

import { ENV_VARS, type MockifyerConfig } from '../types';
import { getCurrentScenario, isScratchScenario } from './scenario.browser';
import {
  getRuntimeDateManipulation,
  stopRuntimeDateSync,
} from './runtime-date-sync';

let currentConfig: MockifyerConfig | null = null;

/** Optional context when resolving date manipulation (matches Node {@link ./date}). */
export interface GetCurrentDateContext {
  mockDataPath?: string;
  scenario?: string;
  /**
   * When the dashboard loads date settings: pass the `dateManipulation` object to apply.
   * Pass `null` when Redis has no key for that scenario (explicit clear).
   * When omitted, in-memory config + runtime dashboard cache are used.
   */
  explicitManipulation?: Record<string, unknown> | null;
}

/**
 * True when a dateManipulation payload would change {@link getCurrentDate}
 * (fixed date, offset, or timezone).
 */
export function dateManipulationHasEffect(
  dm: Record<string, unknown> | null | undefined
): boolean {
  if (!dm || typeof dm !== 'object') {
    return false;
  }
  const fixed = dm.fixedDate;
  const hasFixed = fixed !== undefined && fixed !== null && fixed !== '';
  const hasOffset = dm.offset !== undefined && dm.offset !== null && typeof dm.offset === 'number';
  const tz = dm.timezone;
  const hasTz = tz !== undefined && tz !== null && tz !== '';
  return hasFixed || hasOffset || hasTz;
}

/**
 * Date manipulation the dashboard proxy should pass as `explicitManipulation`.
 * An effective **client-lane** payload wins over the scenario document.
 */
export function resolveExplicitDateManipulation(options: {
  laneManipulation?: Record<string, unknown> | null;
  scenarioDateDoc: { dateManipulation: Record<string, unknown> | null } | null;
  scenario?: string | null;
}): Record<string, unknown> | null {
  if (isScratchScenario(options.scenario)) {
    return {};
  }
  if (dateManipulationHasEffect(options.laneManipulation)) {
    return options.laneManipulation as Record<string, unknown>;
  }
  if (options.scenarioDateDoc === null) {
    return null;
  }
  return options.scenarioDateDoc.dateManipulation ?? {};
}

/**
 * Apply a dateManipulation record (fixed date, offset, or timezone).
 * Fixed date freezes; offset keeps ticking from `Date.now() + offset`.
 */
function dateFromManipulationRecord(dm: Record<string, unknown>): Date {
  const fixed = dm.fixedDate;
  if (typeof fixed === 'string' && fixed) {
    return new Date(fixed);
  }
  if (fixed instanceof Date) {
    return new Date(fixed);
  }
  const offset = dm.offset;
  if (typeof offset === 'number' && !Number.isNaN(offset)) {
    return new Date(Date.now() + offset);
  }
  const timezone = dm.timezone;
  if (typeof timezone === 'string' && timezone) {
    try {
      return new Date(new Date().toLocaleString('en-US', { timeZone: timezone }));
    } catch {
      console.warn(`[Mockifyer] Invalid timezone: ${timezone}. Using system timezone instead.`);
    }
  }
  return new Date();
}

function readEnvDateManipulation(): Record<string, unknown> | null {
  try {
    const env =
      typeof process !== 'undefined' && process.env ? process.env : undefined;
    if (!env) {
      return null;
    }
    const envDate = env[ENV_VARS.MOCK_DATE];
    if (envDate) {
      return { fixedDate: envDate };
    }
    const envOffset = env[ENV_VARS.MOCK_DATE_OFFSET];
    if (envOffset) {
      const offset = parseInt(envOffset, 10);
      if (!Number.isNaN(offset)) {
        return { offset };
      }
    }
    const envTimezone = env[ENV_VARS.MOCK_TIMEZONE];
    if (envTimezone) {
      return { timezone: envTimezone };
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Store setup config for {@link getCurrentDate}. No-op side effects beyond memory.
 */
export function initializeDateManipulation(config: MockifyerConfig): void {
  currentConfig = config;
}

/**
 * Current instant with date manipulation applied.
 *
 * Precedence (browser):
 * 1. Per-call `explicitManipulation`
 * 2. Runtime cache from dashboard poll / proxy envelope
 * 3. Env vars (when available, e.g. Expo web)
 * 4. `config.dateManipulation` from setup
 * 5. Real `new Date()`
 *
 * Does not patch global `Date`. When Mockifyer was never set up and nothing is cached,
 * returns the real wall clock.
 */
export function getCurrentDate(context?: GetCurrentDateContext): Date {
  if (
    context !== undefined &&
    Object.prototype.hasOwnProperty.call(context, 'explicitManipulation')
  ) {
    const ex = context.explicitManipulation;
    if (ex === null) {
      return new Date();
    }
    if (ex !== null && typeof ex === 'object') {
      if (!dateManipulationHasEffect(ex)) {
        return new Date();
      }
      return dateFromManipulationRecord(ex);
    }
  }

  const runtimeManipulation = getRuntimeDateManipulation(context?.scenario);
  if (runtimeManipulation !== undefined) {
    if (runtimeManipulation === null || !dateManipulationHasEffect(runtimeManipulation)) {
      return new Date();
    }
    return dateFromManipulationRecord(runtimeManipulation);
  }

  const fromEnv = readEnvDateManipulation();
  if (fromEnv && dateManipulationHasEffect(fromEnv)) {
    return dateFromManipulationRecord(fromEnv);
  }

  const dateManipulation = currentConfig?.dateManipulation as
    | Record<string, unknown>
    | null
    | undefined;
  if (!dateManipulation || !dateManipulationHasEffect(dateManipulation)) {
    return new Date();
  }
  return dateFromManipulationRecord(dateManipulation);
}

/**
 * Clock for serve-time date overrides on local mock hits.
 * With `proxy.baseUrl`, uses the runtime dashboard cache as-is.
 */
export function createServeTimeClock(config: MockifyerConfig): () => Date {
  if (config.proxy?.baseUrl?.trim()) {
    return () => getCurrentDate();
  }
  return () =>
    getCurrentDate({
      mockDataPath: config.mockDataPath,
      scenario: getCurrentScenario(config.mockDataPath, config.clientId),
    });
}

/**
 * Clear in-memory date config and stop dashboard date polling.
 */
export function resetDateManipulation(): void {
  currentConfig = null;
  stopRuntimeDateSync();
}

/** Format a date string in ISO format. */
export function formatDate(date: Date): string {
  return date.toISOString();
}

/** Parse a date string in various formats. */
export function parseDate(dateString: string): Date {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date format: ${dateString}`);
  }
  return date;
}
