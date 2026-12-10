#!/usr/bin/env node
/**
 * CLI: prepare the public WanderWeird Atlas package from an e2e atlas-report.
 *
 * Used by CI (e2e.yml) so GitHub Pages publishes /atlas/wanderweird/ with the
 * scrubbed marketing layout mockifyer.dev fetches at runtime.
 *
 * Usage:
 *   node mockifyer-web/scripts/prepare-public-wanderweird-atlas.mjs \
 *     --from e2e/atlas-report \
 *     --out e2e/atlas-report/wanderweird \
 *     --run-url https://github.com/sgedda/mockifyer/actions/runs/123 \
 *     --run-id 123
 */

import path from 'path';
import { fileURLToPath } from 'url';
import { preparePublicWanderweirdAtlas } from './lib/prepare-public-wanderweird-atlas.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = {
    from: null,
    out: null,
    runUrl: null,
    runId: null,
    sourceLabel: null,
    previousDir: null,
    platform: 'web',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--from' && argv[i + 1]) {
      args.from = path.resolve(argv[++i]);
    } else if (a === '--out' && argv[i + 1]) {
      args.out = path.resolve(argv[++i]);
    } else if (a === '--run-url' && argv[i + 1]) {
      args.runUrl = argv[++i];
    } else if (a === '--run-id' && argv[i + 1]) {
      args.runId = argv[++i];
    } else if (a === '--source-label' && argv[i + 1]) {
      args.sourceLabel = argv[++i];
    } else if (a === '--previous-dir' && argv[i + 1]) {
      args.previousDir = path.resolve(argv[++i]);
    } else if (a === '--platform' && argv[i + 1]) {
      args.platform = argv[++i];
    } else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: prepare-public-wanderweird-atlas.mjs --from DIR --out DIR [--platform web|android] [--previous-dir DIR] [--run-url URL] [--run-id ID]'
      );
      process.exit(0);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.from || !args.out) {
    throw new Error('--from and --out are required');
  }
  if (path.resolve(args.out) === path.resolve(args.from)) {
    throw new Error('--out must differ from --from (writes atlas.html beside source index.html)');
  }

  const result = preparePublicWanderweirdAtlas({
    sourceDir: args.from,
    destDir: args.out,
    sourceLabel: args.sourceLabel || `atlas-report (${args.from})`,
    runUrl: args.runUrl,
    runId: args.runId,
    previousDir: args.previousDir,
    platform: args.platform,
    writeWrapper: true,
  });

  console.log(`✓ Prepared public WanderWeird Atlas at ${args.out}`);
  console.log(`  platform=${result.platform.id} historyKey=${result.platform.historyKey}`);
  console.log(
    `  observedEndpoints=${result.stats.observedEndpoints} totalRequests=${result.stats.totalRequests}`
  );
  console.log(`  syncedAt=${result.manifest.syncedAt}`);
  console.log(`  diff: ${result.manifest.diffSummary} (${result.manifest.diffKind})`);
  console.log(`  changelog entries: ${result.changelog.length}`);
}

try {
  main();
} catch (err) {
  console.error(err.message || err);
  process.exit(1);
}
