/**
 * Browser / Metro stub for scenario utilities.
 *
 * Metro remaps `./dist/utils/scenario.js` → this stub (Expo web and React Native).
 * Do not import `./scenario` from here: that module `require`s `fs`, which Metro
 * resolves even inside try/catch. Filesystem helpers stay no-ops. In-memory
 * scenario selection must still match the real module, because
 * `ExpoFileSystemProvider` and domain-path rules call these functions on device.
 */

const DEFAULT_SCENARIO = 'default';
const SCRATCH_SCENARIO = '_scratch';
const POOL_DIR_NAME = 'pool';
const SCENARIO_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

interface ScenarioStubConfig {
  defaultScenario?: string;
  scenarios?: { default?: string };
}

let currentConfig: ScenarioStubConfig | null = null;
let scenarioLaunchOverride: string | null = null;
let scenarioLaunchFromNativeArguments = false;

export function isValidScenarioName(scenarioName: string): boolean {
  return SCENARIO_NAME_PATTERN.test(scenarioName);
}

/**
 * Same contract as the Node helper: null when missing, unsafe, or reserved.
 * A truthy `..` / path segment must not pass a caller that treats null as reject.
 */
export function parseScenarioName(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || !isValidScenarioName(trimmed) || trimmed === POOL_DIR_NAME) {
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
    typeof process !== 'undefined' ? process.env?.MOCKIFYER_SCRATCH_SCENARIO_TTL_SEC : undefined;
  if (raw == null || String(raw).trim() === '') {
    return 60 * 60 * 24;
  }
  const n = Number.parseInt(String(raw), 10);
  return Number.isFinite(n) && n > 0 ? n : 60 * 60 * 24;
}

export function scratchScenarioDisplayName(): string {
  return 'Temporary (unscoped)';
}

/**
 * Remember a launch-argument or in-app scenario. `ExpoFileSystemProvider` reads
 * this before Metro / `scenario-config.json`, and domain-path rules use
 * {@link getCurrentScenario}. A no-op here records and replays the wrong scenario.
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
  if (!currentConfig) return undefined;
  const preferred = currentConfig.defaultScenario ?? currentConfig.scenarios?.default;
  return preferred && String(preferred).trim() ? String(preferred).trim() : undefined;
}

/**
 * Launch override, then `MOCKIFYER_SCENARIO`, then config default.
 * File-based `scenario-config.json` is resolved by the device provider (no `fs` here).
 * Unset stays `default` so device allowlists keep matching `ExpoFileSystemProvider`.
 */
export function getCurrentScenario(): string {
  if (scenarioLaunchOverride) {
    return scenarioLaunchOverride;
  }
  const envScenario =
    typeof process !== 'undefined' ? process.env?.MOCKIFYER_SCENARIO : undefined;
  if (envScenario != null && String(envScenario).trim() !== '') {
    return String(envScenario).trim();
  }
  return configDefaultScenarioName() ?? DEFAULT_SCENARIO;
}

export function getScenarioFolderPath(basePath: string): string {
  return basePath;
}

export function ensureScenarioFolder(_basePath: string): void {
  // Browser stub: no filesystem
}

export function initializeScenario(config?: ScenarioStubConfig): void {
  currentConfig = config ?? null;
}

export function listScenarios(_mockDataPath: string): string[] {
  return ['default'];
}

export function createScenario(
  _mockDataPath: string,
  scenarioName: string
): void {
  const trimmed = typeof scenarioName === 'string' ? scenarioName.trim() : '';
  if (!trimmed) {
    throw new Error('Scenario name cannot be empty');
  }
  if (!isValidScenarioName(trimmed)) {
    throw new Error(
      `Invalid scenario name: "${scenarioName}". Use only letters, numbers, hyphens, and underscores.`
    );
  }
  assertNotReservedScenarioName(trimmed);
}

export function saveScenarioConfig(
  _mockDataPath: string,
  _scenario: string
): void {
  // Browser stub: no filesystem
}

export function resetScenario(): void {
  currentConfig = null;
  scenarioLaunchOverride = null;
  scenarioLaunchFromNativeArguments = false;
}

/**
 * No filesystem on this stub, so the per-scenario file cap cannot be counted.
 * Callers check `limitReached` (not `allowed`).
 */
export function checkRequestLimit(_mockDataPath: string): { limitReached: boolean } {
  return { limitReached: false };
}
