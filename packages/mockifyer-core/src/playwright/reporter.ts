/**
 * Playwright reporter that builds Atlas HTML after the suite (`onEnd`).
 *
 * Usage (minimal — one line):
 * ```ts
 * reporter: [['@sgedda/mockifyer-core/playwright']]
 * ```
 *
 * Or with options / a `mockifyer.atlas.config.js` next to playwright.config.
 */
import type {
  AtlasPlaywrightOptions,
  PlaywrightTestEndInfo,
} from './types';
import { generateAtlasReport } from './generate';

/** Duck-typed Playwright reporter hooks (optional peer `@playwright/test`). */
interface PlaywrightFullConfigLike {
  rootDir?: string;
}

interface PlaywrightTestCaseLike {
  title: string;
  titlePath(): string[];
  location?: { file?: string };
}

interface PlaywrightTestResultLike {
  status?: string;
  duration?: number;
  attachments?: Array<{ name?: string; path?: string }>;
}

interface PlaywrightFullResultLike {
  status?: string;
  startTime?: Date | string;
}

/**
 * Playwright reporter: on suite end, fetch dashboard (or events file) traffic
 * and write Atlas HTML under `outputDir`.
 */
export class MockifyerAtlasReporter {
  private readonly options: AtlasPlaywrightOptions;
  private readonly testRuns: PlaywrightTestEndInfo[] = [];
  private offsetMs = 0;
  private runStartIso?: string;
  private rootDir?: string;

  constructor(options: AtlasPlaywrightOptions = {}) {
    this.options = options ?? {};
  }

  onBegin(config: PlaywrightFullConfigLike): void {
    this.rootDir = config.rootDir;
    this.runStartIso = new Date().toISOString();
  }

  onTestEnd(test: PlaywrightTestCaseLike, result: PlaywrightTestResultLike): void {
    const durationMs = result.duration ?? 0;
    const attachment = (name: string) =>
      result.attachments?.find((a) => a.name === name)?.path;
    const titles = typeof test.titlePath === 'function' ? test.titlePath() : [test.title];
    // titlePath is [project?, file describe…, test title]; drop project + title for describe.
    const describeParts = titles.slice(1, -1);
    this.testRuns.push({
      title: test.title,
      describe: describeParts.join(' › '),
      project: titles[0],
      file: test.location?.file,
      status: result.status,
      outcome: result.status,
      durationMs,
      appVideo: attachment('video'),
      dashboardVideo: attachment('dashboard-video'),
      startOffsetMs: this.offsetMs,
      endOffsetMs: this.offsetMs + durationMs,
    });
    this.offsetMs += durationMs;
  }

  async onEnd(_result: PlaywrightFullResultLike): Promise<void> {
    const cwd = this.options.cwd ?? this.rootDir ?? process.cwd();
    try {
      console.log('\n[mockifyer-atlas] Generating Atlas documentation…');
      const result = await generateAtlasReport({
        ...this.options,
        cwd,
        testRuns: this.testRuns,
        runStartIso: this.runStartIso,
      });
      console.log(
        `[mockifyer-atlas] ✓ ${result.eventCount} events, ${result.endpointCount} scanned endpoints`
      );
      console.log(`[mockifyer-atlas] 📄 ${result.indexPath}`);
      if (result.testMetadataPath) {
        console.log(`[mockifyer-atlas] 🧪 ${result.testMetadataPath}`);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const failOnError = this.options.failOnError === true;
      if (failOnError) {
        throw err instanceof Error ? err : new Error(message);
      }
      console.warn(`\n[mockifyer-atlas] ⚠ Atlas generation warning: ${message}`);
      console.warn('[mockifyer-atlas] Continuing without Atlas report (tests are not affected)\n');
    }
  }
}

export default MockifyerAtlasReporter;
