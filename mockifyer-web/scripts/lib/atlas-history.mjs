/**
 * Atlas history archive helpers (orphan `atlas-history` branch layout).
 *
 * Layout:
 *   wanderweird/index.json              — runs index (newest first)
 *   wanderweird/snapshot.json           — latest deterministic snapshot (git log -p)
 *   wanderweird/runs/<date>-<runId>/    — exact published files (+ requests.json)
 *     index.html, atlas.html.gz, bodies-search.json.gz, manifest.json,
 *     preview.jpg.gz?, snapshot.json, requests.json.gz, meta.json
 *
 * Large files are gzip-compressed; Express decompresses on serve.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {
  buildAtlasRunSnapshot,
  diffAtlasRunSnapshots,
  enrichSnapshotShapesFromExchange,
  serializeDeterministicSnapshot,
  summarizeAtlasDiff,
  toDeterministicSnapshotContent,
} from './atlas-run-diff.mjs';
import {
  buildExchangeSnapshot,
  serializeExchangeSnapshot,
  toDeterministicExchangeContent,
} from './atlas-exchange.mjs';
import { stableStringify, stableStringifyCompact } from './stable-json.mjs';
import {
  injectTestsTabIntoAtlasHtml,
  stripLegacyTestRunsPanel,
  stripTestsTabFromAtlasHtml,
} from './atlas-test-videos.mjs';
import { atlasLinkPaths } from './atlas-paths.mjs';

/**
 * Point wrapper banner / diff-footer / home links at archived-run relative depth.
 * @param {string} wrapperHtml
 * @param {ReturnType<typeof atlasLinkPaths>} links
 */
export function rewriteWrapperLinksForArchived(wrapperHtml, links) {
  if (!wrapperHtml) return wrapperHtml;
  let html = wrapperHtml;
  html = html.replace(
    /href="(?:\/guides\/atlas-from-playwright|\.\.\/\.\.\/guides\/atlas-from-playwright)"/g,
    `href="${links.guide}"`
  );
  html = html.replace(
    /(<a class="home" href=")(?:\/|\.\.\/\.\.\/)(")/g,
    `$1${links.home}$2`
  );
  html = html.replace(
    /href="(?:\/atlas\/wanderweird\/|\.\/)"(?=[^>]*>View latest)/g,
    `href="${links.latest}"`
  );
  html = html.replace(
    /href="(?:\/atlas\/wanderweird\/history\.html|\.\/history\.html)"/g,
    `href="${links.history}"`
  );
  html = html.replace(
    /href="(?:\/atlas\/wanderweird\/review\.html|\.\/review\.html)"/g,
    `href="${links.review}"`
  );
  return html;
}

/** Files copied verbatim into a run archive (may be gzipped). */
export const ARCHIVE_PLAIN_FILES = ['index.html', 'manifest.json', 'snapshot.json'];
export const ARCHIVE_GZIP_FILES = ['atlas.html', 'bodies-search.json', 'preview.jpg', 'requests.json'];

export { toDeterministicSnapshotContent, serializeDeterministicSnapshot };

/**
 * Content hash for skip-identical: atlas.html + bodies + deterministic snapshot + requests.
 * @param {{ atlasHtml: Buffer | string, bodiesSearch: Buffer | string, snapshot: object, requestsJson?: string }} parts
 */
export function computeRunContentHash(parts) {
  const h = crypto.createHash('sha256');
  h.update(Buffer.isBuffer(parts.atlasHtml) ? parts.atlasHtml : Buffer.from(parts.atlasHtml));
  h.update(Buffer.isBuffer(parts.bodiesSearch) ? parts.bodiesSearch : Buffer.from(parts.bodiesSearch));
  h.update(serializeDeterministicSnapshot(parts.snapshot));
  if (parts.requestsJson) h.update(parts.requestsJson);
  return h.digest('hex');
}

/**
 * @param {string} date YYYY-MM-DD
 * @param {string | number | null | undefined} runId
 */
export function formatRunDirName(date, runId) {
  const id = runId == null || runId === '' ? 'unknown' : String(runId);
  return `${date}-${id}`;
}

/**
 * Inject archived-run banner into the provenance wrapper only (atlas.html untouched).
 * @param {string} wrapperHtml
 * @param {{ date: string, runId?: string | null, runUrl?: string | null, latestHref?: string }} opts
 */
export function injectArchivedRunBanner(wrapperHtml, opts) {
  const date = opts.date || 'unknown date';
  const latestHref = opts.latestHref || atlasLinkPaths('archived').latest;
  const runBit = opts.runUrl
    ? ` <a href="${escapeHtml(opts.runUrl)}" rel="noopener noreferrer">CI run</a>`
    : opts.runId
      ? ` · run ${escapeHtml(String(opts.runId))}`
      : '';
  const banner = `
<section class="atlas-archive-banner" id="atlas-archive-banner" data-sample="false">
  <p>Archived Atlas from <time datetime="${escapeHtml(date)}">${escapeHtml(date)}</time>${runBit}.
  <a href="${escapeHtml(latestHref)}">View latest →</a></p>
</section>`;
  const styles = `
    .atlas-archive-banner {
      background: #fff7ed;
      border-bottom: 1px solid #fdba74;
      color: #9a3412;
      font-size: 0.8125rem;
      padding: 0.45rem 1.5rem;
    }
    .atlas-archive-banner a { color: #c2410c; font-weight: 650; }
    @media (max-width: 720px) {
      .atlas-archive-banner { padding-left: 1rem; padding-right: 1rem; }
    }
`;
  let html = wrapperHtml;
  if (html.includes('id="atlas-archive-banner"')) {
    // Re-archive of an already-bannered wrapper: refresh the latest href only.
    html = html.replace(
      /(<section class="atlas-archive-banner"[^>]*>[\s\S]*?<a href=")[^"]+(">View latest →<\/a>)/,
      `$1${escapeHtml(latestHref)}$2`
    );
    return html;
  }
  if (!html.includes('atlas-archive-banner')) {
    html = html.replace('</style>', `${styles}\n  </style>`);
  }
  if (html.includes('id="atlas-origin-banner"')) {
    html = html.replace(
      /(<header class="banner" id="atlas-origin-banner">[\s\S]*?<\/header>)/,
      `$1\n${banner}`
    );
  } else {
    html = html.replace('<body>', `<body>\n${banner}`);
  }
  return html;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Gzip a buffer to `<name>.gz` beside the original path naming convention.
 * @param {Buffer} buf
 */
export function gzipBuffer(buf) {
  return zlib.gzipSync(buf, { level: 9 });
}

/**
 * @param {Buffer} buf
 */
export function gunzipBuffer(buf) {
  return zlib.gunzipSync(buf);
}

/**
 * Write a public package directory into an archive run folder (compressing large files).
 *
 * @param {object} options
 * @param {string} options.packageDir - prepared public wanderweird dir
 * @param {string} options.archiveRunDir - destination wanderweird/runs/<id>
 * @param {object} options.snapshot
 * @param {object} [options.exchange]
 * @param {string} options.contentHash
 * @param {string} [options.commitMessageSummary]
 * @param {boolean} [options.injectBanner=true]
 */
export function writeRunArchive(options) {
  const {
    packageDir,
    archiveRunDir,
    snapshot,
    exchange = null,
    contentHash,
    injectBanner = true,
  } = options;

  fs.mkdirSync(archiveRunDir, { recursive: true });

  let atlasHtmlText = fs.readFileSync(path.join(packageDir, 'atlas.html'), 'utf8');
  const bodies = fs.readFileSync(path.join(packageDir, 'bodies-search.json'));
  let wrapper = fs.readFileSync(path.join(packageDir, 'index.html'), 'utf8');
  wrapper = stripLegacyTestRunsPanel(wrapper);

  // Inject Tests tab into interactive Atlas when test-videos.json is present.
  const testVideosPath = path.join(packageDir, 'test-videos.json');
  const archivedLinks = atlasLinkPaths('archived');
  if (fs.existsSync(testVideosPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(testVideosPath, 'utf8'));
      atlasHtmlText = injectTestsTabIntoAtlasHtml(stripTestsTabFromAtlasHtml(atlasHtmlText), {
        manifest,
        pageKind: 'archived',
      });
    } catch {
      /* keep atlas.html */
    }
  }

  // Rewrite absolute Atlas nav links in the wrapper for archived depth.
  wrapper = rewriteWrapperLinksForArchived(wrapper, archivedLinks);

  if (injectBanner) {
    const date = (snapshot.generatedAt || '').slice(0, 10) || 'unknown';
    wrapper = injectArchivedRunBanner(wrapper, {
      date,
      runId: snapshot.runId,
      runUrl: snapshot.runUrl,
      latestHref: archivedLinks.latest,
    });
  }

  if (fs.existsSync(testVideosPath)) {
    fs.copyFileSync(testVideosPath, path.join(archiveRunDir, 'test-videos.json'));
  }

  const atlasHtml = Buffer.from(atlasHtmlText);
  fs.writeFileSync(path.join(archiveRunDir, 'index.html'), wrapper, 'utf8');
  fs.writeFileSync(path.join(archiveRunDir, 'atlas.html.gz'), gzipBuffer(atlasHtml));
  fs.writeFileSync(path.join(archiveRunDir, 'bodies-search.json.gz'), gzipBuffer(bodies));

  const manifestPath = path.join(packageDir, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    fs.copyFileSync(manifestPath, path.join(archiveRunDir, 'manifest.json'));
  }

  const previewPath = path.join(packageDir, 'preview.jpg');
  if (fs.existsSync(previewPath)) {
    fs.writeFileSync(path.join(archiveRunDir, 'preview.jpg.gz'), gzipBuffer(fs.readFileSync(previewPath)));
  }

  fs.writeFileSync(
    path.join(archiveRunDir, 'snapshot.json'),
    serializeDeterministicSnapshot(snapshot)
  );

  // Also keep a small meta with volatile fields for the UI
  const meta = {
    generatedAt: snapshot.generatedAt ?? null,
    runId: snapshot.runId ?? null,
    runUrl: snapshot.runUrl ?? null,
    contentHash,
    scrubbed: true,
    files: {
      'atlas.html': { storedAs: 'atlas.html.gz', bytesRaw: atlasHtml.length },
      'bodies-search.json': { storedAs: 'bodies-search.json.gz', bytesRaw: bodies.length },
      'index.html': { storedAs: 'index.html', note: 'wrapper with archive banner injected' },
    },
  };
  fs.writeFileSync(path.join(archiveRunDir, 'meta.json'), stableStringify(meta));

  if (exchange) {
    const requestsJson = serializeExchangeSnapshot(exchange);
    // Attach volatile meta in a sidecar so git-diffable content stays deterministic
    fs.writeFileSync(path.join(archiveRunDir, 'requests.json.gz'), gzipBuffer(Buffer.from(requestsJson)));
    fs.writeFileSync(
      path.join(archiveRunDir, 'requests.meta.json'),
      stableStringify({
        generatedAt: exchange.generatedAt ?? null,
        runId: exchange.runId ?? null,
        runUrl: exchange.runUrl ?? null,
        endpointCount: exchange.endpoints?.length ?? 0,
      })
    );
  }

  return { archiveRunDir, contentHash, bytesRaw: atlasHtml.length + bodies.length };
}

/**
 * Read previous index.json if present.
 * @param {string} indexPath
 */
export function readRunsIndex(indexPath) {
  if (!fs.existsSync(indexPath)) {
    return { version: 1, scrubbed: true, runs: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    if (!parsed || !Array.isArray(parsed.runs)) {
      return { version: 1, scrubbed: true, runs: [] };
    }
    return parsed;
  } catch {
    return { version: 1, scrubbed: true, runs: [] };
  }
}

/**
 * @param {object} index
 * @param {object} entry
 */
export function prependRunsIndexEntry(index, entry) {
  const runs = Array.isArray(index.runs) ? index.runs : [];
  return {
    version: 1,
    scrubbed: true,
    updatedAt: entry.generatedAt || new Date().toISOString(),
    runs: [entry, ...runs],
  };
}

/**
 * Build archive artifacts from a prepared public package directory.
 *
 * @param {object} options
 * @param {string} options.packageDir
 * @param {string} options.historyRoot - checkout root of atlas-history branch
 * @param {string | null} [options.runId]
 * @param {string | null} [options.runUrl]
 * @param {string} [options.generatedAt]
 * @param {unknown[]} [options.events] - prefer atlas-events.json
 * @param {string} [options.sourceDir] - e2e atlas-report (for atlas-events.json)
 */
export function archivePreparedPackage(options) {
  const {
    packageDir,
    historyRoot,
    runId = null,
    runUrl = null,
    generatedAt = new Date().toISOString(),
  } = options;

  const html = fs.readFileSync(path.join(packageDir, 'atlas.html'), 'utf8');
  const bodiesRaw = fs.readFileSync(path.join(packageDir, 'bodies-search.json'), 'utf8');
  let bodiesSearch = {};
  try {
    bodiesSearch = JSON.parse(bodiesRaw);
  } catch {
    bodiesSearch = {};
  }

  let events = options.events || null;
  if (!events && options.sourceDir) {
    const eventsPath = path.join(options.sourceDir, 'atlas-events.json');
    if (fs.existsSync(eventsPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(eventsPath, 'utf8'));
        if (Array.isArray(parsed)) events = parsed;
      } catch {
        /* ignore */
      }
    }
  }

  const snapshot = buildAtlasRunSnapshot({
    html,
    events: events || undefined,
    bodiesSearch,
    runId,
    runUrl,
    generatedAt,
  });

  const exchange = buildExchangeSnapshot({
    html,
    events: events || undefined,
    bodiesSearch,
    runId,
    runUrl,
    generatedAt,
  });

  const requestsJson = serializeExchangeSnapshot(exchange);
  const contentHash = computeRunContentHash({
    atlasHtml: html,
    bodiesSearch: bodiesRaw,
    snapshot,
    requestsJson,
  });

  const wanderRoot = path.join(historyRoot, 'wanderweird');
  fs.mkdirSync(wanderRoot, { recursive: true });
  const indexPath = path.join(wanderRoot, 'index.json');
  const previousIndex = readRunsIndex(indexPath);
  const previous = previousIndex.runs[0] || null;

  const date = generatedAt.slice(0, 10);
  const runDirName = formatRunDirName(date, runId);
  const previousSnapshotPath = path.join(wanderRoot, 'snapshot.json');
  let previousSnapshot = null;
  if (fs.existsSync(previousSnapshotPath)) {
    try {
      previousSnapshot = JSON.parse(fs.readFileSync(previousSnapshotPath, 'utf8'));
    } catch {
      previousSnapshot = null;
    }
  }
  // Prefer full previous snapshot from last run dir when present (has volatile meta in meta.json)
  if (previous?.id) {
    const prevSnapFile = path.join(wanderRoot, 'runs', previous.id, 'snapshot.json');
    if (fs.existsSync(prevSnapFile)) {
      try {
        const content = JSON.parse(fs.readFileSync(prevSnapFile, 'utf8'));
        previousSnapshot = {
          ...content,
          generatedAt: previous.generatedAt,
          runId: previous.runId,
          runUrl: previous.runUrl,
        };
      } catch {
        /* keep */
      }
    }
  }

  let previousExchange = null;
  if (previous?.id) {
    const archived = readArchivedFile(
      path.join(wanderRoot, 'runs', previous.id),
      'requests.json'
    );
    if (archived?.body) {
      try {
        previousExchange = JSON.parse(archived.body.toString('utf8'));
      } catch {
        previousExchange = null;
      }
    }
  }

  let fieldCompareNote = null;
  if (previousSnapshot && Object.keys(previousSnapshot).length) {
    const enriched = enrichSnapshotShapesFromExchange(previousSnapshot, previousExchange);
    previousSnapshot = enriched.snapshot;
    fieldCompareNote = enriched.note;
  }

  const identical = previous?.contentHash && previous.contentHash === contentHash;
  const diff = diffAtlasRunSnapshots(
    previousSnapshot && Object.keys(previousSnapshot).length ? previousSnapshot : null,
    snapshot,
    { fieldCompareNote }
  );
  const summary = identical ? 'unchanged' : summarizeAtlasDiff(diff);

  const entry = {
    id: runDirName,
    date,
    generatedAt,
    runId,
    runUrl,
    contentHash,
    identicalToPrevious: Boolean(identical),
    archived: !identical,
    summary,
    counts: snapshot.counts,
    githubCompareUrl: previous?.commitSha
      ? null // filled by caller after commit
      : null,
    previousId: previous?.id ?? null,
  };

  if (!identical) {
    writeRunArchive({
      packageDir,
      archiveRunDir: path.join(wanderRoot, 'runs', runDirName),
      snapshot,
      exchange,
      contentHash,
      injectBanner: true,
    });
    fs.writeFileSync(path.join(wanderRoot, 'snapshot.json'), serializeDeterministicSnapshot(snapshot));
  }

  const nextIndex = prependRunsIndexEntry(previousIndex, entry);
  fs.writeFileSync(indexPath, stableStringify(nextIndex));

  return {
    identical: Boolean(identical),
    entry,
    index: nextIndex,
    snapshot,
    exchange,
    diff,
    summary,
    runDirName,
    contentHash,
    sizeEstimate: {
      atlasHtmlBytes: Buffer.byteLength(html),
      bodiesBytes: Buffer.byteLength(bodiesRaw),
      requestsJsonBytes: Buffer.byteLength(requestsJson),
      compressedAtlasBytes: gzipBuffer(Buffer.from(html)).length,
    },
  };
}

/**
 * Resolve a file from an archive run directory (gunzip when stored as .gz).
 * @param {string} runDir
 * @param {string} fileName - logical name (atlas.html, bodies-search.json, …)
 * @returns {{ body: Buffer, contentType: string } | null}
 */
export function readArchivedFile(runDir, fileName) {
  const plain = path.join(runDir, fileName);
  const gz = path.join(runDir, `${fileName}.gz`);
  if (fs.existsSync(plain) && fs.statSync(plain).isFile()) {
    return { body: fs.readFileSync(plain), contentType: contentTypeFor(fileName) };
  }
  if (fs.existsSync(gz) && fs.statSync(gz).isFile()) {
    return { body: gunzipBuffer(fs.readFileSync(gz)), contentType: contentTypeFor(fileName) };
  }
  return null;
}

function contentTypeFor(fileName) {
  if (fileName.endsWith('.html')) return 'text/html; charset=utf-8';
  if (fileName.endsWith('.json')) return 'application/json; charset=utf-8';
  if (fileName.endsWith('.jpg') || fileName.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

/**
 * One-line commit message for the history branch.
 * @param {{ date: string, runId?: string | null, runUrl?: string | null, summary: string }} entry
 */
export function formatHistoryCommitMessage(entry) {
  const run = entry.runId ? ` run ${entry.runId}` : '';
  const link = entry.runUrl ? ` ${entry.runUrl}` : '';
  return `atlas ${entry.date}${run}: ${entry.summary}${link}`.trim();
}

/**
 * GitHub compare URL between two commits on atlas-history.
 * @param {string} repo - owner/name
 * @param {string} baseSha
 * @param {string} headSha
 */
export function githubCompareUrl(repo, baseSha, headSha) {
  if (!repo || !baseSha || !headSha) return null;
  return `https://github.com/${repo}/compare/${baseSha}...${headSha}`;
}

/** Re-export for callers that need compact hashing. */
export { stableStringifyCompact, toDeterministicExchangeContent };
