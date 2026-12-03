/**
 * Browser / Metro stub for scenario utilities.
 *
 * Metro remaps `./dist/utils/scenario.js` → this stub. Filesystem helpers are
 * no-ops; launch-override + env scenario selection still work so Expo web and
 * browser bundles can switch scenarios without Node `fs`/`path`.
 */

import { ENV_VARS, type MockifyerConfig } from '../types';

/** Durable seed scenario users can select explicitly. */
export const DEFAULT_SCENARIO = 'default';

/** Ephemeral bucket used when no scenario is configured. */
export const SCRATCH_SCENARIO = '_scratch';

export const SCRATCH_SCENARIO_DEFAULT_TTL_SEC = 60 * 60 * 24;

const SCENARIO_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;
const POOL_DIR_NAME = 'pool';

let currentConfig: MockifyerConfig | null = null;
let scenarioLaunchOverride: string | null = null;
let scenarioLaunchFromNativeArguments = false;

export function isValidScenarioName(scenarioName: string): boolean {
  return SCENARIO_NAME_PATTERN.test(scenarioName);
}

export function parseScenarioName(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || !isValidScenarioName(trimmed)) {
    return null;
  }
  if (trimmed === POOL_DIR_NAME) {
    return null;
  }
  return trimmed;
}

export function assertNotReservedScenarioName(
  scenarioName: string,
  options?: { allowScratch?: boolean }
): void {
  const trimmed = scenarioName.trim();
  if (trimmed === POOL_DIR_NAME) {
    throw new Error(`Invalid scenario name: "${scenarioName}" is reserved for the fixture pool.`);
  }
  if (!options?.allowScratch && trimmed === SCRATCH_SCENARIO) {
    throw new Error(
      `Invalid scenario name: "${scenarioName}" is reserved for temporary unscoped traffic. ` +
        `Create or select a named scenario (e.g. "${DEFAULT_SCENARIO}") to keep mocks.`
    );
  }
}

export function isScratchScenario(scenarioName: string | null | undefined): boolean {
  return typeof scenarioName === 'string' && scenarioName.trim() === SCRATCH_SCENARIO;
}

export function getScratchScenarioTtlSec(): number {
  const raw =
    typeof process !== 'undefined' ? process.env?.[ENV_VARS.MOCK_SCRATCH_SCENARIO_TTL_SEC] : undefined;
  if (raw == null || String(raw).trim() === '') {
    return SCRATCH_SCENARIO_DEFAULT_TTL_SEC;
  }
  const n = Number.parseInt(String(raw), 10);
  return Number.isFinite(n) && n > 0 ? n : SCRATCH_SCENARIO_DEFAULT_TTL_SEC;
}

export function scratchScenarioDisplayName(): string {
  return 'Temporary (unscoped)';
}

/**
 * Highest-priority scenario override (same role as Node {@link setScenarioLaunchOverride}).
 * Used by browser/`setupMockifyerForWeb` and Expo web.
 */
export function setScenarioLaunchOverride(
  scenario: string | null | undefined,
  options?: { fromLaunchArguments?: boolean }
): void {
  if (scenario === null || scenario === undefined) {
    scenarioLaunchOverride = null;
    scenarioLaunchFromNativeArguments = false;
    return;
  }
  const trimmed = String(scenario).trim();
  if (trimmed === '') {
    scenarioLaunchOverride = null;
    scenarioLaunchFromNativeArguments = false;
    return;
  }
  assertNotReservedScenarioName(trimmed);
  scenarioLaunchOverride = trimmed;
  scenarioLaunchFromNativeArguments = options?.fromLaunchArguments === true;
}

export function getScenarioLaunchOverride(): string | null {
  return scenarioLaunchOverride;
}

export function isScenarioLaunchFromNativeArguments(): boolean {
  return scenarioLaunchFromNativeArguments && scenarioLaunchOverride != null;
}

function configDefaultScenarioName(): string | undefined {
  if (!currentConfig) {
    return undefined;
  }
  const preferred = currentConfig.defaultScenario ?? currentConfig.scenarios?.default;
  return preferred && preferred.trim() ? preferred.trim() : undefined;
}

/**
 * Browser scenario resolution (no filesystem):
 * 1. {@link setScenarioLaunchOverride}
 * 2. `MOCKIFYER_SCENARIO` env
 * 3. config `defaultScenario` / `scenarios.default`
 * 4. {@link DEFAULT_SCENARIO} (prefer durable default over `_scratch` when nothing is set in browser)
 */
export function getCurrentScenario(_mockDataPath?: string, _clientId?: string): string {
  if (scenarioLaunchOverride) {
    return scenarioLaunchOverride;
  }

  const envScenario =
    typeof process !== 'undefined' ? process.env?.[ENV_VARS.MOCK_SCENARIO] : undefined;
  if (envScenario != null && String(envScenario).trim() !== '') {
    return String(envScenario).trim();
  }

  const configScenario = configDefaultScenarioName();
  if (configScenario) {
    return configScenario;
  }

  // Browser/Expo web: prefer `default` so preloaded fixtures work without an explicit env.
  return DEFAULT_SCENARIO;
}

export function getScenarioFolderPath(mockDataPath: string, scenario?: string): string {
  const name = (scenario?.trim() || getCurrentScenario(mockDataPath) || DEFAULT_SCENARIO).trim();
  const base = String(mockDataPath || '').replace(/\/+$/, '');
  return base ? `${base}/${name}` : name;
}

export function ensureScenarioFolder(mockDataPath: string, scenario?: string): string {
  return getScenarioFolderPath(mockDataPath, scenario);
}

export function initializeScenario(config: MockifyerConfig): void {
  currentConfig = config;
  const preferred = config.defaultScenario ?? config.scenarios?.default;
  if (preferred && preferred.trim() && !scenarioLaunchOverride) {
    // Do not override an existing launch override; just remember config for getCurrentScenario.
  }
}

export function listScenarios(_mockDataPath: string): string[] {
  const names = new Set<string>([DEFAULT_SCENARIO]);
  if (scenarioLaunchOverride) {
    names.add(scenarioLaunchOverride);
  }
  const configScenario = configDefaultScenarioName();
  if (configScenario) {
    names.add(configScenario);
  }
  return Array.from(names).sort();
}

export function createScenario(_mockDataPath: string, scenarioName: string): void {
  const parsed = parseScenarioName(scenarioName);
  if (!parsed) {
    throw new Error(`Invalid scenario name: ${String(scenarioName)}`);
  }
  assertNotReservedScenarioName(parsed);
}

export function saveScenarioConfig(_mockDataPath: string, _scenario: string): void {
  // Browser stub: no filesystem
}

export function resetScenario(): void {
  currentConfig = null;
  scenarioLaunchOverride = null;
  scenarioLaunchFromNativeArguments = false;
}

export function checkRequestLimit(_mockDataPath: string): {
  limitReached: boolean;
  error?: {
    message: string;
    maxRequests: number;
    currentScenario: string;
  };
} {
  return { limitReached: false };
}
