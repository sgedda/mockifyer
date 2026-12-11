/**
 * Playwright integration for Mockifyer Atlas.
 *
 * Ships as `@sgedda/mockifyer-core/playwright` (Node-only subpath — not on the
 * React Native barrel). Prefer this over copying e2e glue into every app.
 *
 * Minimal setup:
 * ```ts
 * // playwright.config.ts
 * export default defineConfig({
 *   reporter: [
 *     ['list'],
 *     ['@sgedda/mockifyer-core/playwright'],
 *   ],
 * });
 * ```
 *
 * Optional `mockifyer.atlas.config.js` next to the config for title, dashboard URL,
 * output dir, codeScanDirs, scrub patterns, etc.
 */

export type {
  AtlasPlaywrightOptions,
  GenerateAtlasReportResult,
  ResolvedAtlasPlaywrightConfig,
  PlaywrightTestEndInfo,
} from './types';

export {
  resolveAtlasPlaywrightConfig,
  normalizeAtlasConfigInput,
  findAtlasConfigPath,
  loadAtlasConfigFile,
  ATLAS_PLAYWRIGHT_DEFAULTS,
} from './config';

export {
  scrubNetworkEvent,
  scrubObjectSecrets,
  scrubUrlSecrets,
  isSecretParamName,
  filterIgnoredPaths,
} from './scrub';
export type { ScrubOptions } from './scrub';

export {
  generateAtlasReport,
  atlasIndexFileUrl,
} from './generate';
export type { GenerateAtlasReportCallOptions } from './generate';

export { writeTestVideosMetadata } from './test-metadata';

export {
  createAtlasGlobalTeardown,
  atlasGlobalTeardown,
} from './teardown';

export { MockifyerAtlasReporter } from './reporter';
export { MockifyerAtlasReporter as default } from './reporter';
