/**
 * Playwright globalTeardown helper that builds Atlas HTML after the suite.
 *
 * Prefer the reporter for a one-line setup. Use this when you already have a
 * globalTeardown (or need to call generateAtlasReport mid-suite yourself).
 *
 * ```ts
 * // playwright.config.ts
 * import { createAtlasGlobalTeardown } from '@sgedda/mockifyer-core/playwright';
 * export default defineConfig({
 *   globalTeardown: createAtlasGlobalTeardown({ title: 'My App E2E' }),
 * });
 * ```
 *
 * Or point at a module that default-exports the teardown:
 * ```ts
 * // atlas-teardown.ts
 * export { atlasGlobalTeardown as default } from '@sgedda/mockifyer-core/playwright';
 * ```
 */
import type { AtlasPlaywrightOptions } from './types';
import { generateAtlasReport } from './generate';

type TeardownFn = (config?: unknown) => Promise<void>;

/**
 * Returns a Playwright `globalTeardown` function with the given Atlas options.
 */
export function createAtlasGlobalTeardown(
  options: AtlasPlaywrightOptions = {}
): TeardownFn {
  return async function atlasGlobalTeardown(_config?: unknown): Promise<void> {
    console.log('\n=== Mockifyer Atlas teardown ===\n');
    try {
      console.log('Generating Atlas documentation from captured network events…');
      const result = await generateAtlasReport(options);
      console.log(`  ✓ Fetched and scrubbed ${result.eventCount} network events`);
      console.log(`  ✓ Scanned ${result.endpointCount} endpoints`);
      console.log(`  ✓ Atlas HTML generated\n`);
      console.log(`  📄 ${result.indexPath}`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (options.failOnError) {
        throw err instanceof Error ? err : new Error(message);
      }
      console.warn(`\n⚠ Atlas teardown warning: ${message}`);
      console.warn('Continuing without Atlas report (tests are not affected)\n');
    }
    console.log('=== Atlas teardown complete ===\n');
  };
}

/**
 * Default globalTeardown: reads `mockifyer.atlas.config.*` + env defaults.
 * Assign as `globalTeardown: require('@sgedda/mockifyer-core/playwright').atlasGlobalTeardown`
 * or re-export as default from a local file.
 */
export const atlasGlobalTeardown = createAtlasGlobalTeardown();
