#!/usr/bin/env node
/**
 * Prepare Playwright videos for a GitHub Release (not git):
 *  - build test-videos.json from results.json + atlas events
 *  - OCR-scrub each video (withhold on failure)
 *  - copy/transcode survivors into an assets dir for `gh release create`
 *
 * Usage:
 *   node mockifyer-web/scripts/publish-atlas-test-videos.mjs \
 *     --results e2e/test-results/results.json \
 *     --atlas-html e2e/atlas-report/wanderweird/atlas.html \
 *     --out /tmp/atlas-video-assets \
 *     --run-id "$GITHUB_RUN_ID" --date 2026-12-10
 */

import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import {
  APP_VIDEO_ATTACHMENT_NAMES,
  DASHBOARD_VIDEO_ATTACHMENT_NAMES,
  buildTestVideosManifest,
  loadEventsFromAtlasHtml,
  serializeTestVideosManifest,
} from './lib/atlas-test-videos.mjs';
import { scrubCheckVideo, collectSecretValuesFromEnv } from './lib/atlas-video-scrub.mjs';
import { resolveAtlasPlatform } from './lib/atlas-platform.mjs';

function parseArgs(argv) {
  const out = {
    results: null,
    atlasHtml: null,
    outDir: null,
    runId: null,
    date: new Date().toISOString().slice(0, 10),
    repo: process.env.GITHUB_REPOSITORY || 'sgedda/mockifyer',
    platform: 'web',
    skipScrub: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const n = argv[i + 1];
    if (a === '--results' && n) {
      out.results = path.resolve(n);
      i += 1;
    } else if (a === '--atlas-html' && n) {
      out.atlasHtml = path.resolve(n);
      i += 1;
    } else if (a === '--out' && n) {
      out.outDir = path.resolve(n);
      i += 1;
    } else if (a === '--run-id' && n) {
      out.runId = n;
      i += 1;
    } else if (a === '--date' && n) {
      out.date = n;
      i += 1;
    } else if (a === '--repo' && n) {
      out.repo = n;
      i += 1;
    } else if (a === '--platform' && n) {
      out.platform = n;
      i += 1;
    } else if (a === '--skip-scrub') {
      out.skipScrub = true;
    }
  }
  return out;
}

function transcodeWebm(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  // Compact VP9 webm; copy if already small webm and ffmpeg missing
  const result = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      src,
      '-c:v',
      'libvpx-vp9',
      '-b:v',
      '600k',
      '-c:a',
      'libopus',
      '-b:a',
      '64k',
      '-row-mt',
      '1',
      dest,
    ],
    { encoding: 'utf8' }
  );
  if (result.status !== 0) {
    // Fallback: copy original
    fs.copyFileSync(src, dest);
    return { method: 'copy', error: (result.stderr || '').slice(0, 200) };
  }
  return { method: 'vp9' };
}

/** H.264/AAC mp4 for Safari (optional companion to webm). */
function transcodeMp4(src, dest) {
  const result = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      src,
      '-c:v',
      'libx264',
      '-b:v',
      '700k',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-movflags',
      '+faststart',
      dest,
    ],
    { encoding: 'utf8' }
  );
  if (result.status !== 0) {
    return { ok: false, error: (result.stderr || '').slice(0, 200) };
  }
  return { ok: true, method: 'h264' };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.results || !args.outDir || !args.runId) {
    console.error('Required: --results --out --run-id [--atlas-html] [--date]');
    process.exit(1);
  }
  if (!fs.existsSync(args.results)) {
    throw new Error(`results.json missing: ${args.results}`);
  }

  const report = JSON.parse(fs.readFileSync(args.results, 'utf8'));
  const events = args.atlasHtml ? loadEventsFromAtlasHtml(args.atlasHtml) : [];
  const platform = resolveAtlasPlatform(args.platform);
  const releaseTag = `${platform.releaseTagPrefix}-${args.date}-${args.runId}`;
  const releaseUrl = `https://github.com/${args.repo}/releases/download/${releaseTag}`;
  const videoAttachmentNames = new Set([
    ...APP_VIDEO_ATTACHMENT_NAMES,
    ...DASHBOARD_VIDEO_ATTACHMENT_NAMES,
  ]);

  fs.mkdirSync(args.outDir, { recursive: true });
  const secretValues = collectSecretValuesFromEnv();

  /** @type {Array<{ localPath: string, assetName: string, check: object }>} */
  const videoChecks = [];
  const sizeBytes = [];

  // Re-scan report for paths (web `video` + Android `device-video` + dashboard).
  function* walk(suite) {
    for (const spec of suite.specs || []) {
      for (const test of spec.tests || []) {
        const last = (test.results || []).at(-1);
        for (const att of last?.attachments || []) {
          if (videoAttachmentNames.has(att.name) && att.path) {
            const role = APP_VIDEO_ATTACHMENT_NAMES.includes(att.name) ? 'app' : 'dashboard';
            yield { title: spec.title, project: test.projectName, role, path: att.path };
          }
        }
      }
    }
    for (const child of suite.suites || []) yield* walk(child);
  }

  let index = 0;
  for (const suite of report.suites || []) {
    for (const clip of walk(suite)) {
      index += 1;
      const src = path.resolve(clip.path);
      if (!fs.existsSync(src)) continue;
      const ext = path.extname(src).toLowerCase() || '.webm';
      const baseLabel = `${String(index).padStart(2, '0')}-${clip.role}-${path
        .basename(src, ext)
        .replace(/\s+/g, '-')}`;
      // Prefer publishing a scrubbed webm (+ optional mp4 companion). Source may already be mp4 (Android screenrecord).
      const safeName = `${baseLabel}.webm`;
      const check = args.skipScrub
        ? { ok: true, withheld: false, reason: null }
        : scrubCheckVideo(src, { secretValues });
      if (!check.ok) {
        videoChecks.push({ localPath: src, assetName: safeName, check });
        console.warn(`withheld ${path.basename(src)}: ${check.reason}`);
        continue;
      }
      const dest = path.join(args.outDir, safeName);
      const tx = transcodeWebm(src, dest);
      sizeBytes.push(fs.statSync(dest).size);
      const mp4Name = `${baseLabel}.mp4`;
      const mp4 = transcodeMp4(src, path.join(args.outDir, mp4Name));
      if (mp4.ok) {
        sizeBytes.push(fs.statSync(path.join(args.outDir, mp4Name)).size);
      }
      videoChecks.push({
        localPath: src,
        assetName: safeName,
        mp4AssetName: mp4.ok ? mp4Name : null,
        check,
        transcode: tx,
      });
      console.log(
        `✓ ${safeName} (${(fs.statSync(dest).size / 1024).toFixed(0)} KiB, ${tx.method})${mp4.ok ? ` + ${mp4Name}` : ''}`
      );
    }
  }

  const manifest = buildTestVideosManifest({
    report,
    events,
    runId: args.runId,
    releaseTag,
    releaseUrl,
    platform: platform.id,
    videoChecks,
  });
  fs.writeFileSync(path.join(args.outDir, 'test-videos.json'), serializeTestVideosManifest(manifest));

  const total = sizeBytes.reduce((a, b) => a + b, 0);
  const summary = {
    platform: platform.id,
    releaseTag,
    releaseUrl,
    publishedVideos: sizeBytes.length,
    withheld: videoChecks.filter((v) => v.check.withheld).length,
    totalBytes: total,
    projectedYearBytes: total * 365,
    projectedYearMiB: Number(((total * 365) / (1024 * 1024)).toFixed(1)),
  };
  fs.writeFileSync(path.join(args.outDir, 'publish-summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
