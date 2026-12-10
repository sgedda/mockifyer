#!/usr/bin/env node
/**
 * Archive a prepared WanderWeird Atlas package onto the orphan `atlas-history` branch.
 *
 * Usage (CI, after prepare-public-wanderweird-atlas):
 *   node mockifyer-web/scripts/archive-atlas-history.mjs \
 *     --package e2e/atlas-report/wanderweird \
 *     --source e2e/atlas-report \
 *     --history-dir /tmp/atlas-history \
 *     --run-id "$GITHUB_RUN_ID" \
 *     --run-url "https://github.com/.../actions/runs/$GITHUB_RUN_ID"
 *
 * Does not push; the workflow commits + pushes with contents:write.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  archivePreparedPackage,
  formatHistoryCommitMessage,
} from './lib/atlas-history.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = {
    packageDir: null,
    sourceDir: null,
    historyDir: null,
    runId: null,
    runUrl: null,
    platform: 'web',
    generatedAt: new Date().toISOString(),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === '--package' && next) {
      out.packageDir = path.resolve(next);
      i += 1;
    } else if (a === '--source' && next) {
      out.sourceDir = path.resolve(next);
      i += 1;
    } else if (a === '--history-dir' && next) {
      out.historyDir = path.resolve(next);
      i += 1;
    } else if (a === '--run-id' && next) {
      out.runId = next;
      i += 1;
    } else if (a === '--run-url' && next) {
      out.runUrl = next;
      i += 1;
    } else if (a === '--platform' && next) {
      out.platform = next;
      i += 1;
    } else if (a === '--generated-at' && next) {
      out.generatedAt = next;
      i += 1;
    } else if (a === '--help' || a === '-h') {
      out.help = true;
    }
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.packageDir || !args.historyDir) {
    console.log(`Usage: node archive-atlas-history.mjs --package <dir> --history-dir <dir> [options]
  --package       Prepared public package (wanderweird/ or wanderweird/android/)
  --history-dir   Checkout of atlas-history branch (or empty dir for first run)
  --platform      web (default) | android — selects history key (wanderweird vs wanderweird-android)
  --source        Optional e2e atlas-report (for atlas-events.json headers/bodies)
  --run-id / --run-url / --generated-at`);
    process.exit(args.help ? 0 : 1);
  }

  if (!fs.existsSync(path.join(args.packageDir, 'atlas.html'))) {
    throw new Error(`Missing atlas.html in ${args.packageDir}`);
  }

  fs.mkdirSync(args.historyDir, { recursive: true });

  const result = archivePreparedPackage({
    packageDir: args.packageDir,
    historyRoot: args.historyDir,
    sourceDir: args.sourceDir || undefined,
    runId: args.runId,
    runUrl: args.runUrl,
    generatedAt: args.generatedAt,
    platform: args.platform,
  });

  const message = formatHistoryCommitMessage(result.entry);
  const summaryPath = path.join(args.historyDir, '.archive-result.json');
  fs.writeFileSync(
    summaryPath,
    `${JSON.stringify(
      {
        identical: result.identical,
        entry: result.entry,
        summary: result.summary,
        commitMessage: message,
        sizeEstimate: result.sizeEstimate,
        runDirName: result.runDirName,
      },
      null,
      2
    )}\n`
  );

  console.log(
    result.identical
      ? `ℹ Content identical to previous run — index updated, files not re-archived`
      : `✓ Archived run ${result.runDirName}`
  );
  console.log(`  summary: ${result.summary}`);
  console.log(
    `  size: atlas ${(result.sizeEstimate.atlasHtmlBytes / 1024).toFixed(0)} KiB raw → ${(result.sizeEstimate.compressedAtlasBytes / 1024).toFixed(0)} KiB gzip`
  );
  console.log(`  commit message: ${message}`);
  console.log(`  result: ${summaryPath}`);
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
