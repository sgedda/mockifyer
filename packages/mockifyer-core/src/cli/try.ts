#!/usr/bin/env node

/**
 * Mockifyer Try CLI - Core-only version
 *
 * Self-contained demo using only @sgedda/mockifyer-core (no fetch/axios dependencies).
 * Uses Node's http module with core's FilesystemProvider directly.
 *
 * By default keeps a visible `./mockifyer-try/` folder (mock-data, replay.mjs, README).
 * Pass `--clean` for a temporary hidden dir that is deleted at the end.
 */

import http from 'http';
import path from 'path';
import fs from 'fs';
import { FilesystemProvider } from '../providers/filesystem-provider';
import { generateRequestKey } from '../utils/mock-matcher';
import type { MockData, StoredRequest } from '../types';

const MARKER_FILE_NAME = '.mockifyer-try';
const DEFAULT_DIR_BASENAME = 'mockifyer-try';
const CLEAN_TMP_DIR_NAME = '.mockifyer-try-demo';

interface ParsedArgs {
  clean: boolean;
  keep: boolean;
  help: boolean;
}

function parseArgs(): ParsedArgs {
  const args = process.argv.slice(2);
  const parsed: ParsedArgs = {
    clean: false,
    keep: false,
    help: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--clean' || arg === '-c') {
      parsed.clean = true;
    } else if (arg === '--keep' || arg === '-k') {
      // Kept for backwards compatibility; default behavior already keeps a visible folder.
      parsed.keep = true;
    }
  }

  return parsed;
}

function showHelp() {
  const help = `
Mockifyer Try - Self-contained demo

USAGE
  npx mockifyer try [options]

DESCRIPTION
  Demonstrates selective record/replay without touching your real API:

  1. Starts a tiny local HTTP server
  2. Records one GET /hello into mock-data/_scratch (full response for this demo)
  3. Stops the server
  4. Replays the request from the mock (0 network calls)

  By default keeps a visible folder (./mockifyer-try/) with mock-data/,
  replay.mjs, and README.md. Pass --clean to use a temporary directory
  and delete it at the end.

OPTIONS
  -c, --clean    Temporary dir (.mockifyer-try-demo); delete after the demo
  -k, --keep     No-op (kept for compatibility; default already keeps files)
  -h, --help     Show this help

NEXT STEPS
  After seeing the demo:
    1. Edit the JSON mock and run: node mockifyer-try/replay.mjs
    2. Add setupMockifyer to your app (see 'npx mockifyer init')
    3. Open the dashboard on the demo mocks:
       npx @sgedda/mockifyer-dashboard --path ./mockifyer-try/mock-data

EXAMPLES
  # Run the demo (keeps ./mockifyer-try/)
  npx mockifyer try

  # Temporary demo (deletes artifacts)
  npx mockifyer try --clean
`;
  console.log(help);
}

function green(text: string): string {
  return process.stdout.isTTY ? `\x1b[32m${text}\x1b[0m` : text;
}

function dim(text: string): string {
  return process.stdout.isTTY ? `\x1b[2m${text}\x1b[0m` : text;
}

function bold(text: string): string {
  return process.stdout.isTTY ? `\x1b[1m${text}\x1b[0m` : text;
}

function yellow(text: string): string {
  return process.stdout.isTTY ? `\x1b[33m${text}\x1b[0m` : text;
}

interface HttpServer {
  server: http.Server;
  port: number;
}

function startTestServer(): Promise<HttpServer> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/hello' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Hello from Mockifyer!', timestamp: new Date().toISOString() }));
      } else {
        res.writeHead(404);
        res.end();
      }
    });

    server.listen(0, 'localhost', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3999;
      resolve({ server, port });
    });
  });
}

function stopServer(httpServer: HttpServer): Promise<void> {
  return new Promise((resolve) => {
    httpServer.server.close(() => resolve());
  });
}

function makeHttpRequest(url: string): Promise<{ body: any; status: number }> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(body);
          resolve({ body: json, status: res.statusCode || 200 });
        } catch (error) {
          reject(error);
        }
      });
    }).on('error', reject);
  });
}

/**
 * Run the demo without the caller's scenario selection.
 *
 * `save({ scenario: '_scratch' })` always writes the sample under `_scratch`, but
 * `findExactMatch` follows `getCurrentScenario()`. A set `MOCKIFYER_SCENARIO` makes
 * replay look in that folder, miss the sample, and exit 1.
 */
function withoutCallerScenario<T>(run: () => Promise<T>): Promise<T> {
  const previousScenario = process.env.MOCKIFYER_SCENARIO;
  delete process.env.MOCKIFYER_SCENARIO;
  return run().finally(() => {
    if (previousScenario === undefined) {
      delete process.env.MOCKIFYER_SCENARIO;
    } else {
      process.env.MOCKIFYER_SCENARIO = previousScenario;
    }
  });
}

function isDirectoryEmpty(dirPath: string): boolean {
  if (!fs.existsSync(dirPath)) {
    return true;
  }
  return fs.readdirSync(dirPath).length === 0;
}

function hasTryMarker(dirPath: string): boolean {
  return fs.existsSync(path.join(dirPath, MARKER_FILE_NAME));
}

/**
 * Pick a visible demo folder under cwd.
 * Reuses mockifyer-try (or mockifyer-try-N) when empty or marked; otherwise increments.
 */
function resolveKeptDemoDir(cwd: string): string {
  let index = 1;
  while (true) {
    const name = index === 1 ? DEFAULT_DIR_BASENAME : `${DEFAULT_DIR_BASENAME}-${index}`;
    const dirPath = path.join(cwd, name);
    if (!fs.existsSync(dirPath) || isDirectoryEmpty(dirPath) || hasTryMarker(dirPath)) {
      return dirPath;
    }
    index += 1;
  }
}

/**
 * Absolute path to this package's dist entry (`…/dist/index.js`).
 * Always available for the generated replay.mjs after `npx … mockifyer try`.
 */
function resolveCorePackageEntry(): string {
  // try.js lives in dist/cli (or src/cli under jest); package entry is ../index.js from dist/cli.
  const fromDistCli = path.resolve(__dirname, '../index.js');
  if (fs.existsSync(fromDistCli)) {
    return fromDistCli;
  }
  // Jest / ts-jest runs from src/cli — prefer built dist when present.
  const fromSrcCli = path.resolve(__dirname, '../../dist/index.js');
  if (fs.existsSync(fromSrcCli)) {
    return fromSrcCli;
  }
  try {
    return require.resolve('@sgedda/mockifyer-core', {
      paths: [process.cwd(), path.resolve(__dirname, '../..')],
    });
  } catch {
    return fromDistCli;
  }
}

/**
 * Resolve @sgedda/mockifyer-fetch when present (optional; core fallback always works).
 */
function resolveFetchPackageEntry(): string | null {
  const siblingDist = path.resolve(__dirname, '../../../mockifyer-fetch/dist/index.js');
  if (fs.existsSync(siblingDist)) {
    return siblingDist;
  }

  try {
    return require.resolve('@sgedda/mockifyer-fetch', {
      paths: [process.cwd(), path.resolve(__dirname, '../..'), path.resolve(__dirname, '../../..')],
    });
  } catch {
    return null;
  }
}

function writeMarker(demoDir: string): void {
  fs.writeFileSync(
    path.join(demoDir, MARKER_FILE_NAME),
    'Created by `npx mockifyer try`. Safe to delete this folder.\n',
    'utf8'
  );
}

function writeReadme(demoDir: string, relativeDemoDir: string, dashboardCommand: string): void {
  const readme = `# Mockifyer try demo

What just happened: \`mockifyer try\` started a tiny local server, recorded **one**
GET /hello into \`mock-data/_scratch/\`, stopped the server, and replayed that mock
with 0 network calls.

This demo saves a full response so replay works immediately. In a real app,
Mockifyer recording is **selective** (request stubs / allowlists) — it does **not**
auto-record every response. Use \`npx mockifyer init\` and the dashboard to choose
what to capture and activate.

## Try this

1. Edit the response body in the JSON under \`mock-data/_scratch/\`.
2. Run: \`node replay.mjs\` (no install needed — uses the \`@sgedda/mockifyer-core\`
   that ran \`mockifyer try\`).
3. See your edited response printed (still offline — no server).

\`replay.mjs\` prefers \`setupMockifyer({ useGlobalFetch: true })\` from
\`@sgedda/mockifyer-fetch\` when that package is installed or resolvable. Otherwise it
replays with core's \`FilesystemProvider\` (same matcher the try demo used). Optional:
\`npm i @sgedda/mockifyer-fetch\` then \`node replay.mjs\` again to exercise the fetch API.

## Next steps

- \`npx mockifyer init\`
- Open the dashboard on this folder's mocks:
  \`${dashboardCommand}\`
- Or from inside this folder: \`npx @sgedda/mockifyer-dashboard --path ./mock-data\`
`;
  fs.writeFileSync(path.join(demoDir, 'README.md'), readme, 'utf8');
}

function writeReplayScript(options: {
  demoDir: string;
  testUrl: string;
  coreEntry: string;
  fetchEntry: string | null;
}): void {
  const { demoDir, testUrl, coreEntry, fetchEntry } = options;
  const bakedCore = JSON.stringify(coreEntry);
  const bakedFetch = fetchEntry != null ? JSON.stringify(fetchEntry) : 'null';

  const script = `#!/usr/bin/env node
/**
 * Generated by \`mockifyer try\`.
 * Replays GET ${testUrl} from ./mock-data with the server stopped.
 *
 * Works with no local npm install: falls back to the @sgedda/mockifyer-core
 * entry baked when the demo ran (the same package that provided \`mockifyer try\`).
 * If @sgedda/mockifyer-fetch is available, uses setupMockifyer({ useGlobalFetch: true }).
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const requireFromHere = createRequire(import.meta.url);
const BAKED_CORE_ENTRY = ${bakedCore};
const BAKED_FETCH_ENTRY = ${bakedFetch};
const MOCK_DATA_PATH = path.join(__dirname, 'mock-data');
const TEST_URL = ${JSON.stringify(testUrl)};

function tryLoadSetupMockifyer() {
  const candidates = [];
  if (BAKED_FETCH_ENTRY) {
    candidates.push(BAKED_FETCH_ENTRY);
  }
  candidates.push('@sgedda/mockifyer-fetch');
  candidates.push(path.join(__dirname, 'node_modules', '@sgedda', 'mockifyer-fetch'));
  candidates.push(path.join(process.cwd(), 'node_modules', '@sgedda', 'mockifyer-fetch'));

  for (const candidate of candidates) {
    try {
      const mod = requireFromHere(candidate);
      if (mod && typeof mod.setupMockifyer === 'function') {
        return mod.setupMockifyer;
      }
    } catch {
      // try next
    }
  }
  return null;
}

function loadCore() {
  const candidates = [BAKED_CORE_ENTRY, '@sgedda/mockifyer-core'];
  const errors = [];
  for (const candidate of candidates) {
    try {
      const mod = requireFromHere(candidate);
      if (mod && mod.FilesystemProvider && typeof mod.generateRequestKey === 'function') {
        return mod;
      }
      errors.push(candidate + ': missing FilesystemProvider / generateRequestKey');
    } catch (err) {
      errors.push(candidate + ': ' + (err && err.message ? err.message : String(err)));
    }
  }
  console.error('Could not load @sgedda/mockifyer-core for replay.');
  console.error('This script embeds the core path from when \`mockifyer try\` ran.');
  console.error('If you moved/deleted that install, run: npm i @sgedda/mockifyer-core');
  console.error('Resolve attempts:');
  for (const line of errors) {
    console.error('  - ' + line);
  }
  process.exit(1);
}

async function replayWithSetupMockifyer(setupMockifyer) {
  setupMockifyer({
    mockDataPath: MOCK_DATA_PATH,
    useGlobalFetch: true,
    recordMode: false,
    failOnMissingMock: true,
    domainPathRulesMode: 'off',
    logging: 'error',
  });

  const response = await fetch(TEST_URL);
  const body = await response.json();
  console.log('Status:', response.status);
  console.log('Response:', JSON.stringify(body, null, 2));
}

function replayWithCoreProvider() {
  const { FilesystemProvider, generateRequestKey } = loadCore();
  const provider = new FilesystemProvider({ path: MOCK_DATA_PATH, options: {} });
  const request = { method: 'GET', url: TEST_URL, headers: {} };
  const requestKey = generateRequestKey(request);
  const cached = provider.findExactMatch(request, requestKey);
  if (!cached) {
    throw new Error('No mock found for ' + TEST_URL + ' under ' + MOCK_DATA_PATH);
  }
  const status = cached.mockData.response.status;
  const data = cached.mockData.response.data;
  console.log('Status:', status);
  console.log('Response:', JSON.stringify(data, null, 2));
}

async function main() {
  delete process.env.MOCKIFYER_SCENARIO;

  const setupMockifyer = tryLoadSetupMockifyer();
  if (setupMockifyer) {
    await replayWithSetupMockifyer(setupMockifyer);
    return;
  }

  replayWithCoreProvider();
}

main().catch((err) => {
  console.error('Replay failed:', err && err.message ? err.message : err);
  process.exit(1);
});
`;

  fs.writeFileSync(path.join(demoDir, 'replay.mjs'), script, 'utf8');
}

function prepareDemoDir(clean: boolean): { demoDir: string; relativeDemoDir: string } {
  const cwd = process.cwd();

  if (clean) {
    const demoDir = path.join(cwd, CLEAN_TMP_DIR_NAME);
    if (fs.existsSync(demoDir)) {
      fs.rmSync(demoDir, { recursive: true, force: true });
    }
    fs.mkdirSync(demoDir, { recursive: true });
    return { demoDir, relativeDemoDir: CLEAN_TMP_DIR_NAME };
  }

  const demoDir = resolveKeptDemoDir(cwd);
  if (fs.existsSync(demoDir)) {
    // Refresh contents of a marked/empty folder; keep the directory itself.
    for (const entry of fs.readdirSync(demoDir)) {
      fs.rmSync(path.join(demoDir, entry), { recursive: true, force: true });
    }
  } else {
    fs.mkdirSync(demoDir, { recursive: true });
  }

  return { demoDir, relativeDemoDir: path.relative(cwd, demoDir) || DEFAULT_DIR_BASENAME };
}

function findMockFile(mockDataPath: string): string | null {
  const scratchDir = path.join(mockDataPath, '_scratch');
  if (!fs.existsSync(scratchDir)) {
    return null;
  }
  const mockFiles = fs
    .readdirSync(scratchDir, { recursive: true })
    .filter((f) => typeof f === 'string' && f.endsWith('.json'));
  if (mockFiles.length === 0) {
    return null;
  }
  return path.join(scratchDir, mockFiles[0] as string);
}

async function runDemo(clean: boolean): Promise<void> {
  await withoutCallerScenario(() => runIsolatedDemo(clean));
}

async function runIsolatedDemo(clean: boolean) {
  console.log('');
  console.log(bold('Mockifyer Try - Self-contained demo'));
  console.log('');

  const { demoDir, relativeDemoDir } = prepareDemoDir(clean);
  const mockDataPath = path.join(demoDir, 'mock-data');
  fs.mkdirSync(mockDataPath, { recursive: true });

  const dashboardCommand = `npx @sgedda/mockifyer-dashboard --path ./${relativeDemoDir}/mock-data`;

  console.log(dim('Step 1: Starting test server...'));
  const httpServer = await startTestServer();
  const testUrl = `http://localhost:${httpServer.port}/hello`;
  console.log(green('✓') + ` Test server running on port ${httpServer.port}`);
  console.log('');

  console.log(dim('Step 2: Recording request...'));

  const recordProvider = new FilesystemProvider({
    path: mockDataPath,
    options: {},
  });
  recordProvider.initialize();

  let recordResult: any;
  try {
    recordResult = await makeHttpRequest(testUrl);

    const mockData: MockData = {
      request: {
        method: 'GET',
        url: testUrl,
        headers: {},
      },
      response: {
        status: recordResult.status,
        data: recordResult.body,
        headers: { 'content-type': 'application/json' },
      },
      timestamp: new Date().toISOString(),
    };

    recordProvider.save(mockData, { scenario: '_scratch' });
  } catch (error: any) {
    console.error('Failed to record:', error.message);
    await stopServer(httpServer);
    if (clean) {
      fs.rmSync(demoDir, { recursive: true, force: true });
    }
    process.exit(1);
  }

  console.log(green('✓') + ' Recorded: GET ' + testUrl);
  console.log('  Response: ' + JSON.stringify(recordResult.body));
  console.log('');

  const mockFilePath = findMockFile(mockDataPath);

  if (mockFilePath) {
    console.log(dim('Mock saved: ' + path.relative(process.cwd(), mockFilePath)));
    console.log('');
  }

  if (!clean) {
    writeMarker(demoDir);
    writeReplayScript({
      demoDir,
      testUrl,
      coreEntry: resolveCorePackageEntry(),
      fetchEntry: resolveFetchPackageEntry(),
    });
    writeReadme(demoDir, relativeDemoDir, dashboardCommand);
  }

  console.log(dim('Step 3: Stopping server...'));
  await stopServer(httpServer);
  console.log(green('✓') + ' Server stopped (network unavailable)');
  console.log('');

  console.log(dim('Step 4: Replaying from mock...'));

  const replayProvider = new FilesystemProvider({
    path: mockDataPath,
    options: {},
  });

  const request: StoredRequest = {
    method: 'GET',
    url: testUrl,
    headers: {},
  };
  const requestKey = generateRequestKey(request);
  const cached = replayProvider.findExactMatch(request, requestKey);

  if (!cached) {
    console.error('Failed to find mock for replay');
    if (clean) {
      fs.rmSync(demoDir, { recursive: true, force: true });
    }
    process.exit(1);
  }

  const replayResult = cached.mockData.response;

  console.log(green('✓') + ' Replayed from mock (0 network calls)');
  console.log('  Response: ' + JSON.stringify(replayResult.data));
  console.log('');

  console.log(bold('Summary:'));
  console.log('  Recorded: GET ' + testUrl);
  console.log('  Mock file: ' + (mockFilePath ? path.relative(process.cwd(), mockFilePath) : 'unknown'));
  console.log('  Replay: ' + green('SUCCESS') + ' (server was stopped, mock served response)');
  console.log('');

  if (clean) {
    fs.rmSync(demoDir, { recursive: true, force: true });
    console.log(dim('Cleaned up temporary files'));
  } else {
    const absDemoDir = path.resolve(demoDir);
    const absMockFile = mockFilePath ? path.resolve(mockFilePath) : null;
    console.log(green('✓') + ' Kept demo folder: ' + absDemoDir);
    if (absMockFile) {
      console.log('  Mock file: ' + absMockFile);
    }
    console.log('  Try: edit the JSON and run ' + bold(`node ${relativeDemoDir}/replay.mjs`));
    console.log('  Dashboard: ' + bold(dashboardCommand));
  }
  console.log('');

  console.log(dim('Next steps:'));
  console.log('  1. Add setupMockifyer to your app (see: ' + bold('npx mockifyer init') + ')');
  console.log('  2. Run your app (selective recording → request stubs in _scratch/ until activated)');
  console.log('  3. Activate mocks: ' + bold(dashboardCommand));
  console.log('');
}

async function main() {
  const args = parseArgs();

  if (args.help) {
    showHelp();
    process.exit(0);
  }

  try {
    // --clean wins over --keep when both are passed.
    await runDemo(args.clean);
  } catch (error: any) {
    console.error('');
    console.error('Error:', error.message);
    console.error('');
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Unexpected error:', error);
    process.exit(1);
  });
}

export { main, resolveKeptDemoDir, resolveFetchPackageEntry, resolveCorePackageEntry };
