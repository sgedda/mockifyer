/**
 * CLI: pull scrubbed network events from the dashboard and write Atlas HTML.
 * Used by e2e-android.yml after Maestro/Playwright tests (and available for local runs).
 *
 *   npx tsx scripts/generate-atlas-report.ts [--dashboard URL] [--out DIR] [--limit N]
 */
import { generateAtlasReport } from '../lib/atlas-report';

function parseArgs(argv: string[]) {
  const out: {
    dashboardUrl?: string;
    outputDir?: string;
    scenario?: string;
    limit?: number;
    skipCodeScan?: boolean;
  } = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const n = argv[i + 1];
    if (a === '--dashboard' && n) {
      out.dashboardUrl = n;
      i += 1;
    } else if (a === '--out' && n) {
      out.outputDir = n;
      i += 1;
    } else if (a === '--scenario' && n) {
      out.scenario = n;
      i += 1;
    } else if (a === '--limit' && n) {
      out.limit = Number(n);
      i += 1;
    } else if (a === '--skip-code-scan') {
      out.skipCodeScan = true;
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await generateAtlasReport(args);
  console.log(
    JSON.stringify(
      {
        ok: true,
        eventCount: result.eventCount,
        endpointCount: result.endpointCount,
        indexPath: result.indexPath,
        outputDir: result.outputDir,
      },
      null,
      2
    )
  );
  if (result.eventCount <= 0) {
    console.warn('⚠ Atlas report has 0 network events — public prepare will refuse empty traffic');
    process.exitCode = 2;
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
