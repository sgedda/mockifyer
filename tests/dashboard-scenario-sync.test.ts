import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import {
  SCENARIO_BUNDLE_FORMAT_VERSION,
  type ScenarioExportBundle,
} from '../packages/mockifyer-dashboard/src/utils/scenario-bundle';
import {
  discoverScenarioSources,
  normalizeBundleForGit,
  serializeScenarioBundleForGit,
  writeScenarioBundleFile,
} from '../packages/mockifyer-dashboard/src/utils/scenario-sync';
import {
  DEFAULT_SEED_MODE,
  parseSeedMode,
  resolveSeedMode,
  seedScenariosFromDir,
} from '../packages/mockifyer-dashboard/src/utils/scenario-seed';
import {
  buildDashboardAuthHeaders,
  runScenariosPull,
  runScenariosPush,
} from '../packages/mockifyer-dashboard/src/cli/scenarios-cli';
import { createServer } from '../packages/mockifyer-dashboard/src/server';
import {
  closeCachedDashboardMockStores,
  createDashboardMockStore,
} from '../packages/mockifyer-dashboard/src/utils/create-dashboard-mock-store';

const EXPORT_TIMESTAMP = '2026-05-14T00:00:00.000Z';

function canLoadBetterSqlite3(): boolean {
  try {
    require('../packages/mockifyer-dashboard/node_modules/better-sqlite3');
    return true;
  } catch {
    return false;
  }
}

function makeMock(url: string, scenario = 'default') {
  return {
    request: {
      method: 'GET',
      url,
      headers: {},
      queryParams: {},
    },
    response: {
      status: 200,
      data: { ok: true, url },
      headers: {},
    },
    timestamp: EXPORT_TIMESTAMP,
    scenario,
  };
}

function makeBundle(
  scenario: string,
  mocks: Array<{ relativePath: string; url: string }>
): ScenarioExportBundle {
  return {
    formatVersion: SCENARIO_BUNDLE_FORMAT_VERSION,
    exportedAt: EXPORT_TIMESTAMP,
    sourceScenario: scenario,
    dashboardProvider: 'filesystem',
    mocks: mocks.map(({ relativePath, url }) => ({
      relativePath,
      data: makeMock(url, scenario),
    })),
    dateManipulation: null,
    proxyConfig: null,
    domainPathRules: null,
  };
}

describe('scenario sync helpers', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-sync-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('parseSeedMode defaults to merge and rejects unknown values', () => {
    expect(parseSeedMode(undefined)).toBe(DEFAULT_SEED_MODE);
    expect(parseSeedMode('')).toBe('merge');
    expect(parseSeedMode('REPLACE')).toBe('replace');
    expect(parseSeedMode('if-empty')).toBe('if-empty');
    expect(() => parseSeedMode('wipe')).toThrow(/Invalid seed mode/);
  });

  it('resolveSeedMode honours MOCKIFYER_SEED_MODE when the CLI flag is unset', () => {
    const previous = process.env.MOCKIFYER_SEED_MODE;
    process.env.MOCKIFYER_SEED_MODE = 'if-empty';
    try {
      expect(resolveSeedMode(undefined)).toBe('if-empty');
      expect(resolveSeedMode('')).toBe('if-empty');
      expect(resolveSeedMode('replace')).toBe('replace');
    } finally {
      if (previous === undefined) {
        delete process.env.MOCKIFYER_SEED_MODE;
      } else {
        process.env.MOCKIFYER_SEED_MODE = previous;
      }
    }
  });

  it('normalizeBundleForGit sorts mocks and omits exportedAt', () => {
    const bundle = makeBundle('demo', [
      { relativePath: 'z.json', url: 'https://api.example.com/z' },
      { relativePath: 'a.json', url: 'https://api.example.com/a' },
    ]);
    const normalized = normalizeBundleForGit(bundle);
    expect(normalized.exportedAt).toBeUndefined();
    expect((normalized.mocks as Array<{ relativePath: string }>).map((m) => m.relativePath)).toEqual([
      'a.json',
      'z.json',
    ]);
    const text = serializeScenarioBundleForGit(bundle);
    expect(text.endsWith('\n')).toBe(true);
    expect(text).not.toContain('exportedAt');
    expect(text.indexOf('a.json')).toBeLessThan(text.indexOf('z.json'));
  });

  it('discovers both bundle JSON files and scenario folders', () => {
    const bundle = makeBundle('from-file', [
      { relativePath: 'redis/abc.json', url: 'https://api.example.com/file' },
    ]);
    fs.writeFileSync(path.join(tmpDir, 'from-file.json'), JSON.stringify(bundle, null, 2));

    const folder = path.join(tmpDir, 'from-folder');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(folder, 'get-users.json'),
      JSON.stringify(makeMock('https://api.example.com/users', 'from-folder'), null, 2)
    );
    fs.writeFileSync(
      path.join(folder, 'date-config.json'),
      JSON.stringify({ dateManipulation: { fixedDate: '2026-01-01T00:00:00.000Z' } }, null, 2)
    );

    // Non-bundle JSON and special dirs are skipped
    fs.writeFileSync(path.join(tmpDir, 'scenario-config.json'), JSON.stringify({ scenario: 'default' }));
    fs.mkdirSync(path.join(tmpDir, 'pool'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'atlas-html'), { recursive: true });

    const sources = discoverScenarioSources(tmpDir);
    expect(sources.map((s) => s.name).sort()).toEqual(['from-file', 'from-folder']);
    expect(sources.find((s) => s.name === 'from-file')?.kind).toBe('bundle-file');
    expect(sources.find((s) => s.name === 'from-folder')?.kind).toBe('scenario-folder');
    expect(sources.find((s) => s.name === 'from-folder')?.bundle.mocks).toHaveLength(1);
    expect(sources.find((s) => s.name === 'from-folder')?.bundle.dateManipulation).toEqual({
      fixedDate: '2026-01-01T00:00:00.000Z',
    });
  });

  it('fails fast on invalid JSON in the seed directory', () => {
    fs.writeFileSync(path.join(tmpDir, 'broken.json'), '{not-json');
    expect(() => discoverScenarioSources(tmpDir)).toThrow(/Invalid JSON/);
  });

  it('fails when seed directory does not exist', () => {
    expect(() => discoverScenarioSources(path.join(tmpDir, 'missing'))).toThrow(/does not exist/);
  });

  it('records which settings a bundle or folder actually specified', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'partial.json'),
      JSON.stringify({
        formatVersion: SCENARIO_BUNDLE_FORMAT_VERSION,
        sourceScenario: 'partial',
        mocks: [],
      })
    );
    const folder = path.join(tmpDir, 'folder-only');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(folder, 'one.json'),
      JSON.stringify(makeMock('https://api.example.com/folder', 'folder-only'), null, 2)
    );

    const sources = discoverScenarioSources(tmpDir);
    const partial = sources.find((s) => s.name === 'partial');
    const folderSource = sources.find((s) => s.name === 'folder-only');
    expect(partial?.bundleHadDateKey).toBe(false);
    expect(partial?.bundleHadProxyKey).toBe(false);
    expect(partial?.bundleHadDomainPathRulesKey).toBe(false);
    expect(folderSource?.bundleHadDateKey).toBe(false);
    expect(folderSource?.bundleHadProxyKey).toBe(false);
    expect(folderSource?.bundleHadDomainPathRulesKey).toBe(false);
  });

  it('rejects scenario names that can escape the mock-data directory', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'evil.json'),
      JSON.stringify({
        formatVersion: SCENARIO_BUNDLE_FORMAT_VERSION,
        sourceScenario: '../escaped',
        mocks: [],
        domainPathRules: { 'evil.example': { recordResponses: true } },
      })
    );
    expect(() => discoverScenarioSources(tmpDir)).toThrow(/Invalid scenario name/);
    expect(() => writeScenarioBundleFile(tmpDir, makeBundle('ok', []), '../escaped')).toThrow(
      /Invalid scenario name/
    );
  });

  it('writeScenarioBundleFile round-trips with discoverScenarioSources', () => {
    const bundle = makeBundle('roundtrip', [
      { relativePath: 'b.json', url: 'https://api.example.com/b' },
      { relativePath: 'a.json', url: 'https://api.example.com/a' },
    ]);
    const out = path.join(tmpDir, 'out');
    writeScenarioBundleFile(out, bundle);
    const sources = discoverScenarioSources(out);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.name).toBe('roundtrip');
    expect(sources[0]!.bundle.mocks.map((m) => m.relativePath)).toEqual(['a.json', 'b.json']);
  });

  it('buildDashboardAuthHeaders prefers authorization, then token, then basic', () => {
    expect(buildDashboardAuthHeaders({ authorization: 'Bearer x' }).Authorization).toBe('Bearer x');
    expect(buildDashboardAuthHeaders({ token: 'tok' }).Authorization).toBe('Bearer tok');
    const basic = buildDashboardAuthHeaders({ user: 'admin', password: 'secret' }).Authorization!;
    expect(basic.startsWith('Basic ')).toBe(true);
    expect(Buffer.from(basic.slice(6), 'base64').toString('utf8')).toBe('admin:secret');
  });
});

(canLoadBetterSqlite3() ? describe : describe.skip)('startup seed into centralized store (sqlite stand-in for redis)', () => {
  let tmpDir: string;
  let mockDataPath: string;
  let seedDir: string;
  let keyPrefix: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-seed-'));
    mockDataPath = path.join(tmpDir, 'mock-data');
    seedDir = path.join(tmpDir, 'seed');
    fs.mkdirSync(mockDataPath, { recursive: true });
    fs.mkdirSync(seedDir, { recursive: true });
    keyPrefix = `test:seed:${Date.now()}:${Math.random().toString(16).slice(2)}`;
  });

  afterEach(async () => {
    await closeCachedDashboardMockStores();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function listCount(scenario: string): Promise<number> {
    const store = createDashboardMockStore(
      { provider: 'sqlite', keyPrefix },
      mockDataPath
    );
    try {
      return (await store.list(scenario)).length;
    } finally {
      await store.close().catch(() => undefined);
    }
  }

  it('seeds from bundle files and scenario folders with merge mode', async () => {
    const bundle = makeBundle('bundled', [
      { relativePath: 'redis/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json', url: 'https://api.example.com/bundled' },
    ]);
    fs.writeFileSync(path.join(seedDir, 'bundled.json'), serializeScenarioBundleForGit(bundle));

    const folder = path.join(seedDir, 'foldered');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(folder, 'one.json'),
      JSON.stringify(makeMock('https://api.example.com/foldered', 'foldered'), null, 2)
    );

    const result = await seedScenariosFromDir({
      seedDir,
      mockDataPath,
      provider: 'sqlite',
      keyPrefix,
      mode: 'merge',
      log: () => undefined,
      warn: () => undefined,
    });

    expect(result.scenarios.map((s) => s.name).sort()).toEqual(['bundled', 'foldered']);
    expect(result.totalMocksWritten).toBe(2);
    expect(await listCount('bundled')).toBe(1);
    expect(await listCount('foldered')).toBe(1);
  });

  it('merge keeps prior mocks; replace clears them', async () => {
    const store = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      await store.setByHash(
        'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        makeMock('https://api.example.com/existing', 'demo'),
        'demo'
      );
    } finally {
      await store.close().catch(() => undefined);
    }
    expect(await listCount('demo')).toBe(1);

    const mergeBundle = makeBundle('demo', [
      { relativePath: 'redis/cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc.json', url: 'https://api.example.com/new' },
    ]);
    fs.writeFileSync(path.join(seedDir, 'demo.json'), serializeScenarioBundleForGit(mergeBundle));

    await seedScenariosFromDir({
      seedDir,
      mockDataPath,
      provider: 'sqlite',
      keyPrefix,
      mode: 'merge',
      log: () => undefined,
      warn: () => undefined,
    });
    expect(await listCount('demo')).toBe(2);

    await seedScenariosFromDir({
      seedDir,
      mockDataPath,
      provider: 'sqlite',
      keyPrefix,
      mode: 'replace',
      log: () => undefined,
      warn: () => undefined,
    });
    expect(await listCount('demo')).toBe(1);
  });

  it('if-empty skips scenarios that already have mocks', async () => {
    const store = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      await store.setByHash(
        'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
        makeMock('https://api.example.com/existing', 'demo'),
        'demo'
      );
    } finally {
      await store.close().catch(() => undefined);
    }

    const bundle = makeBundle('demo', [
      { relativePath: 'redis/eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee.json', url: 'https://api.example.com/seed' },
    ]);
    fs.writeFileSync(path.join(seedDir, 'demo.json'), serializeScenarioBundleForGit(bundle));

    const result = await seedScenariosFromDir({
      seedDir,
      mockDataPath,
      provider: 'sqlite',
      keyPrefix,
      mode: 'if-empty',
      log: () => undefined,
      warn: () => undefined,
    });

    expect(result.skippedCount).toBe(1);
    expect(result.totalMocksWritten).toBe(0);
    expect(await listCount('demo')).toBe(1);
  });

  it('folder merge seed keeps Redis proxy, date, and path-rule settings', async () => {
    const store = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      await store.setProxyConfig('offline', {
        recordOnMiss: true,
        allowUpstream: false,
        recordResponses: false,
        updatedAt: new Date().toISOString(),
      });
      await store.setDateConfig('offline', {
        dateManipulation: { fixedDate: '2020-01-01T00:00:00.000Z' },
        updatedAt: new Date().toISOString(),
      });
      await store.replaceDomainPathRules('offline', {
        'api.example.com': { recordResponses: true, allowUpstream: false },
      });
    } finally {
      await store.close().catch(() => undefined);
    }

    const folder = path.join(seedDir, 'offline');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(folder, 'one.json'),
      JSON.stringify(makeMock('https://api.example.com/folder-seed', 'offline'), null, 2)
    );

    await seedScenariosFromDir({
      seedDir,
      mockDataPath,
      provider: 'sqlite',
      keyPrefix,
      mode: 'merge',
      log: () => undefined,
      warn: () => undefined,
    });

    const after = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      expect(await after.getProxyConfig('offline')).toMatchObject({ allowUpstream: false });
      expect(await after.getDateConfig('offline')).toMatchObject({
        dateManipulation: { fixedDate: '2020-01-01T00:00:00.000Z' },
      });
      expect(await after.getDomainPathRules('offline')).toMatchObject({
        'api.example.com': { allowUpstream: false },
      });
      expect((await after.list('offline')).length).toBe(1);
    } finally {
      await after.close().catch(() => undefined);
    }
  });

  it('omitted bundle keys do not clear Redis date or proxy settings', async () => {
    const store = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      await store.setProxyConfig('partial', {
        recordOnMiss: false,
        allowUpstream: false,
        recordResponses: false,
        updatedAt: new Date().toISOString(),
      });
      await store.setDateConfig('partial', {
        dateManipulation: { fixedDate: '2021-01-01T00:00:00.000Z' },
        updatedAt: new Date().toISOString(),
      });
    } finally {
      await store.close().catch(() => undefined);
    }

    fs.writeFileSync(
      path.join(seedDir, 'partial.json'),
      JSON.stringify({
        formatVersion: SCENARIO_BUNDLE_FORMAT_VERSION,
        sourceScenario: 'partial',
        mocks: [
          {
            relativePath: 'one.json',
            data: makeMock('https://api.example.com/partial', 'partial'),
          },
        ],
      })
    );

    await seedScenariosFromDir({
      seedDir,
      mockDataPath,
      provider: 'sqlite',
      keyPrefix,
      mode: 'merge',
      log: () => undefined,
      warn: () => undefined,
    });

    const after = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      expect(await after.getProxyConfig('partial')).toMatchObject({ allowUpstream: false });
      expect(await after.getDateConfig('partial')).toMatchObject({
        dateManipulation: { fixedDate: '2021-01-01T00:00:00.000Z' },
      });
    } finally {
      await after.close().catch(() => undefined);
    }
  });

  it('explicit null proxyConfig in a bundle still clears Redis proxy settings', async () => {
    const store = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      await store.setProxyConfig('cleared', {
        recordOnMiss: true,
        allowUpstream: false,
        recordResponses: false,
        updatedAt: new Date().toISOString(),
      });
    } finally {
      await store.close().catch(() => undefined);
    }

    fs.writeFileSync(
      path.join(seedDir, 'cleared.json'),
      serializeScenarioBundleForGit(makeBundle('cleared', [
        { relativePath: 'one.json', url: 'https://api.example.com/cleared' },
      ]))
    );

    await seedScenariosFromDir({
      seedDir,
      mockDataPath,
      provider: 'sqlite',
      keyPrefix,
      mode: 'merge',
      log: () => undefined,
      warn: () => undefined,
    });

    const after = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      expect(await after.getProxyConfig('cleared')).toBeNull();
    } finally {
      await after.close().catch(() => undefined);
    }
  });

  it('fails when seed directory is missing', async () => {
    await expect(
      seedScenariosFromDir({
        seedDir: path.join(tmpDir, 'nope'),
        mockDataPath,
        provider: 'sqlite',
        keyPrefix,
        mode: 'merge',
        log: () => undefined,
        warn: () => undefined,
      })
    ).rejects.toThrow(/does not exist/);
  });
});

(canLoadBetterSqlite3() ? describe : describe.skip)('scenarios pull / push CLI against dashboard HTTP API', () => {
  let tmpDir: string;
  let mockDataPath: string;
  let server: http.Server;
  let baseUrl: string;
  let keyPrefix: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-cli-sync-'));
    const publicDir = path.join(tmpDir, 'public');
    mockDataPath = path.join(tmpDir, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.mkdirSync(mockDataPath, { recursive: true });
    keyPrefix = `test:cli:${Date.now()}:${Math.random().toString(16).slice(2)}`;

    const app = createServer(publicDir, mockDataPath, {
      provider: 'sqlite',
      keyPrefix,
    });
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('expected TCP listen address');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await closeCachedDashboardMockStores();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('push then pull round-trips git-friendly bundles', async () => {
    const fromDir = path.join(tmpDir, 'repo-scenarios');
    fs.mkdirSync(fromDir, { recursive: true });
    const bundle = makeBundle('alpha', [
      { relativePath: 'get-alpha.json', url: 'https://api.example.com/alpha' },
    ]);
    writeScenarioBundleFile(fromDir, bundle);

    const folder = path.join(fromDir, 'beta');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(folder, 'get-beta.json'),
      JSON.stringify(makeMock('https://api.example.com/beta', 'beta'), null, 2)
    );

    const pushed = await runScenariosPush({
      from: fromDir,
      to: baseUrl,
      all: true,
    });
    expect(pushed.pushed.map((p) => p.name).sort()).toEqual(['alpha', 'beta']);

    const outDir = path.join(tmpDir, 'pulled');
    const pulled = await runScenariosPull({
      from: baseUrl,
      out: outDir,
      all: true,
    });
    expect(pulled.written.length).toBeGreaterThanOrEqual(2);

    const alphaText = fs.readFileSync(path.join(outDir, 'alpha.json'), 'utf-8');
    expect(alphaText).not.toContain('exportedAt');
    expect(alphaText).toContain('https://api.example.com/alpha');

    // Seed-dir discovery accepts pull output
    const discovered = discoverScenarioSources(outDir, { scenario: 'alpha' });
    expect(discovered).toHaveLength(1);
    expect(discovered[0]!.bundle.mocks.length).toBe(1);
  });

  it('pull --scenario writes one file; push --replace overwrites', async () => {
    const fromDir = path.join(tmpDir, 'one');
    fs.mkdirSync(fromDir, { recursive: true });
    writeScenarioBundleFile(
      fromDir,
      makeBundle('solo', [{ relativePath: 'a.json', url: 'https://api.example.com/a' }])
    );

    await runScenariosPush({ from: fromDir, to: baseUrl, scenario: 'solo' });

    const outDir = path.join(tmpDir, 'out-one');
    await runScenariosPull({ from: baseUrl, out: outDir, scenario: 'solo' });
    expect(fs.existsSync(path.join(outDir, 'solo.json'))).toBe(true);

    writeScenarioBundleFile(
      fromDir,
      makeBundle('solo', [{ relativePath: 'b.json', url: 'https://api.example.com/b-only' }])
    );
    await runScenariosPush({ from: fromDir, to: baseUrl, scenario: 'solo', replace: true });

    const store = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      const items = await store.list('solo');
      expect(items).toHaveLength(1);
      expect(JSON.stringify(items[0]!.mockData)).toContain('b-only');
    } finally {
      await store.close().catch(() => undefined);
    }
  });

  it('push of a scenario folder does not clear Redis proxy settings', async () => {
    const store = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      await store.setProxyConfig('folder-push', {
        recordOnMiss: true,
        allowUpstream: false,
        recordResponses: false,
        updatedAt: new Date().toISOString(),
      });
    } finally {
      await store.close().catch(() => undefined);
    }

    const fromDir = path.join(tmpDir, 'folder-push-src');
    const folder = path.join(fromDir, 'folder-push');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(folder, 'one.json'),
      JSON.stringify(makeMock('https://api.example.com/folder-push', 'folder-push'), null, 2)
    );

    await runScenariosPush({ from: fromDir, to: baseUrl, scenario: 'folder-push' });

    const after = createDashboardMockStore({ provider: 'sqlite', keyPrefix }, mockDataPath);
    try {
      expect(await after.getProxyConfig('folder-push')).toMatchObject({ allowUpstream: false });
    } finally {
      await after.close().catch(() => undefined);
    }
  });

  it('exits with clear errors for missing args and bad URLs', async () => {
    await expect(
      runScenariosPull({ from: baseUrl, out: path.join(tmpDir, 'x') } as never)
    ).rejects.toThrow(/--scenario|--all/);

    await expect(
      runScenariosPush({
        from: path.join(tmpDir, 'missing-dir'),
        to: baseUrl,
        all: true,
      })
    ).rejects.toThrow(/does not exist/);

    await expect(
      runScenariosPull({
        from: 'not-a-url',
        out: path.join(tmpDir, 'x'),
        scenario: 'default',
      })
    ).rejects.toThrow(/http:\/\/ or https:\/\//);
  });
});
