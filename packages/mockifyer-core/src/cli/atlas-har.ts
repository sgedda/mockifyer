#!/usr/bin/env node

/**
 * Atlas ↔ HAR bridge.
 *
 * Atlas → HAR (open in Chrome DevTools / Proxyman / Charles):
 *   npx -p @sgedda/mockifyer-core mockifyer-atlas-har --dir ./mock-data/atlas-html
 *   npx -p @sgedda/mockifyer-core mockifyer-atlas-har --events ./hops.json -o ./out.har
 *
 * HAR → Atlas (Chrome DevTools export → interactive HTML):
 *   npx -p @sgedda/mockifyer-core mockifyer-atlas-har --har ./session.har --atlas-dir ./atlas-out
 *
 * By default HAR import keeps only API-like traffic (fetch/xhr / JSON-ish)
 * and redacts Authorization/Cookie/API-key headers and secret query params.
 * Use --include-all to keep documents, scripts, CSS, images, etc.
 * Use --no-redact to keep secrets from the HAR as-is.
 */

import fs from 'fs';
import path from 'path';
import {
  buildAtlasHarJson,
  networkEventsFromHarDetailed,
  type HarDocument,
} from '../utils/atlas-har';
import type { NetworkEvent } from '../utils/network-event-types';
import { createEmptyAtlasDocMap } from '../utils/atlas-doc';
import { buildAtlasDocHtmlFiles } from '../utils/atlas-doc-html';

interface CliOptions {
  dir?: string;
  events?: string;
  output?: string;
  scenario?: string;
  includeIncidents?: boolean;
  har?: string;
  atlasDir?: string;
  title?: string;
  includeAll?: boolean;
  include?: string[];
  exclude?: string[];
  keepHtmlFromApiHosts?: boolean;
  noRedact?: boolean;
  noDedupe?: boolean;
  help?: boolean;
}

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  const options: CliOptions = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--dir' || arg === '-d') {
      options.dir = args[++i];
    } else if (arg === '--events' || arg === '-e') {
      options.events = args[++i];
    } else if (arg === '--output' || arg === '-o') {
      options.output = args[++i];
    } else if (arg === '--scenario' || arg === '-s') {
      options.scenario = args[++i];
    } else if (arg === '--include-incidents') {
      options.includeIncidents = true;
    } else if (arg === '--har') {
      options.har = args[++i];
    } else if (arg === '--atlas-dir') {
      options.atlasDir = args[++i];
    } else if (arg === '--title') {
      options.title = args[++i];
    } else if (arg === '--include-all') {
      options.includeAll = true;
    } else if (arg === '--include') {
      const value = args[++i];
      if (!value) {
        throw new Error('--include requires a glob or /regex/ pattern');
      }
      if (!options.include) options.include = [];
      options.include.push(value);
    } else if (arg === '--exclude') {
      const value = args[++i];
      if (!value) {
        throw new Error('--exclude requires a glob or /regex/ pattern');
      }
      if (!options.exclude) options.exclude = [];
      options.exclude.push(value);
    } else if (arg === '--keep-html-api') {
      options.keepHtmlFromApiHosts = true;
    } else if (arg === '--no-redact') {
      options.noRedact = true;
    } else if (arg === '--no-dedupe') {
      options.noDedupe = true;
    }
  }

  return options;
}

function showHelp(): void {
  console.log(`
Mockifyer Atlas ↔ HAR

Usage:
  mockifyer-atlas-har --dir <atlas-html-dir>
  mockifyer-atlas-har --events <events.json> [-o <atlas.har>]
  mockifyer-atlas-har --har <session.har> [--atlas-dir <out-dir>] [--title "My App"]

Atlas → HAR 1.2 (Chrome DevTools → Network → Import HAR, Proxyman, Charles):
  mockifyer-atlas-har --dir <atlas-html-dir>
  mockifyer-atlas-har --events <events.json> [-o <atlas.har>]

HAR → Atlas HTML (no CI — paste a DevTools HAR export):
  mockifyer-atlas-har --har <session.har> [--atlas-dir <out-dir>] [--title "My App"]

  Default import filter keeps API-like traffic only (Chrome _resourceType fetch/xhr,
  or JSON/XML/SOAP mime / non-GET with body). Documents, JS, CSS, images, fonts,
  media, wasm, data:/blob:/chrome-extension:, and websockets are dropped.

  Secrets are redacted by default (Authorization, Cookie, Set-Cookie, API keys,
  and secret query params). HAR cookie arrays are dropped. Use --no-redact to keep
  secrets (HARs often contain cookies and tokens — treat them as sensitive).

Options:
  -d, --dir <path>           Atlas HTML output dir (reads atlas-events.json) → writes HAR
  -e, --events <path>        JSON array of NetworkEvent hops → writes HAR
  -o, --output <path>        Output .har path (default: <dir>/atlas.har or ./atlas.har)
      --har <path>           Input HAR 1.2 (Chrome/Proxyman export) → Atlas HTML
      --atlas-dir <path>     Output dir for Atlas HTML (default: ./atlas-report)
      --title <name>         Atlas title when importing HAR (default: HAR Import)
  -s, --scenario <name>      Fallback scenario when entry has no page/comment label
      --include-all          Keep every HAR entry (no API filter)
      --include <pattern>    Whitelist URL (glob or /regex/; repeatable; only matching kept)
      --exclude <pattern>    Force-drop URL (glob or /regex/; repeatable)
      --keep-html-api        Keep text/html from API-like hosts/paths
      --no-redact            Keep Authorization/Cookie/API-key headers and secret query params
      --no-dedupe            Keep page+service-worker duplicate requests (default: dedupe)
      --include-incidents    Include incident rows (Atlas → HAR only)
  -h, --help                 Show this help

Examples:
  # After Dev Menu → Render Atlas docs
  mockifyer-atlas-har --dir ./mock-data/atlas-html

  # From a saved hop dump
  mockifyer-atlas-har --events ./hops.json -o ./session.har

  # From a Chrome DevTools HAR export (API filter on, secrets redacted)
  mockifyer-atlas-har --har ./capture.har --atlas-dir ./atlas-out --title "My App"

  # Keep everything, or whitelist / drop specific URLs
  mockifyer-atlas-har --har ./capture.har --include-all
  mockifyer-atlas-har --har ./capture.har --include '*://api.example.com/*' --exclude '*/healthz'
  mockifyer-atlas-har --har ./capture.har --include-all --exclude '*.js' --exclude '*.css'

  # Per-entry step labels come from HAR pages[] / pageref / comment; -s is fallback
  mockifyer-atlas-har --har ./journey.har --scenario default

  # Keep secrets from the HAR (default is to redact)
  mockifyer-atlas-har --har ./capture.har --no-redact
`);
}

function loadEventsFromFile(filePath: string): NetworkEvent[] {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Events file not found: ${abs}`);
  }
  const raw = fs.readFileSync(abs, 'utf8');
  const parsed = JSON.parse(raw) as unknown;
  if (Array.isArray(parsed)) {
    return parsed as NetworkEvent[];
  }
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { events?: unknown }).events)) {
    return (parsed as { events: NetworkEvent[] }).events;
  }
  throw new Error(`Expected a JSON array of hops (or { events: [] }) in ${abs}`);
}

function loadHarDocument(filePath: string): HarDocument {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`HAR file not found: ${abs}`);
  }
  const parsed = JSON.parse(fs.readFileSync(abs, 'utf8')) as unknown;
  if (!parsed || typeof parsed !== 'object' || !(parsed as HarDocument).log) {
    throw new Error(`Expected a HAR 1.2 document with a log object in ${abs}`);
  }
  return parsed as HarDocument;
}

function resolveCreatorVersion(): string {
  try {
    const pkgPath = path.join(__dirname, '..', '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version?.trim() || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function writeAtlasFromHar(options: CliOptions): void {
  const harPath = options.har!.trim();
  const atlasDir = path.resolve(options.atlasDir?.trim() || './atlas-report');
  const title = options.title?.trim() || 'HAR Import';
  const scenario = options.scenario?.trim() || 'default';

  const har = loadHarDocument(harPath);
  const { events, summary } = networkEventsFromHarDetailed(har, {
    scenario,
    includeAll: options.includeAll,
    include: options.include,
    exclude: options.exclude,
    keepHtmlFromApiHosts: options.keepHtmlFromApiHosts,
    redactSecrets: options.noRedact !== true,
    dedupeServiceWorker: options.noDedupe !== true,
  });
  console.log(summary);

  const map = createEmptyAtlasDocMap(title);
  map.updatedAt = new Date().toISOString();
  const files = buildAtlasDocHtmlFiles(map, events);

  fs.mkdirSync(atlasDir, { recursive: true });
  for (const [filename, content] of Object.entries(files)) {
    const filePath = path.join(atlasDir, filename);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
  }

  const indexPath = path.join(atlasDir, 'index.html');
  console.log(`Wrote Atlas (${events.length} hop(s) from HAR) → ${indexPath}`);
}

function writeHarFromEvents(options: CliOptions): void {
  let eventsPath = options.events?.trim();
  let outPath = options.output?.trim();
  const dir = options.dir?.trim();

  if (dir) {
    const absDir = path.resolve(dir);
    if (!eventsPath) {
      eventsPath = path.join(absDir, 'atlas-events.json');
    }
    if (!outPath) {
      outPath = path.join(absDir, 'atlas.har');
    }
  }

  if (!eventsPath) {
    showHelp();
    console.error('Error: provide --dir <atlas-html>, --events <file>, or --har <file>');
    process.exit(1);
  }

  if (!outPath) {
    outPath = path.resolve('./atlas.har');
  } else {
    outPath = path.resolve(outPath);
  }

  const events = loadEventsFromFile(eventsPath);
  const har = buildAtlasHarJson(events, {
    scenario: options.scenario,
    creatorVersion: resolveCreatorVersion(),
    includeIncidents: options.includeIncidents,
  });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, har, 'utf8');
  const entryCount = JSON.parse(har).log?.entries?.length ?? 0;
  console.log(`Wrote HAR (${entryCount} entries) → ${outPath}`);
}

function main(): void {
  const options = parseArgs();
  if (options.help) {
    showHelp();
    return;
  }

  try {
    if (options.har?.trim()) {
      writeAtlasFromHar(options);
      return;
    }
    writeHarFromEvents(options);
  } catch (error) {
    console.error(`Failed: ${(error as Error).message}`);
    process.exit(1);
  }
}

main();
