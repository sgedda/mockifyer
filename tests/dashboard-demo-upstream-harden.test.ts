import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { DOMAIN_PATH_RULES_FILENAME } from '@sgedda/mockifyer-core';
import { createServer } from '../packages/mockifyer-dashboard/src/server';
import {
  applyScenarioImport,
  SCENARIO_BUNDLE_FORMAT_VERSION,
  type ScenarioExportBundle,
} from '../packages/mockifyer-dashboard/src/utils/scenario-bundle';
import {
  demoModeDomainPathRuleMutationError,
  demoModeScenarioStructuralMutationError,
  mergeDomainPathRulesForDemoMode,
  resolveDemoProxyAllowUpstream,
  scenarioHasProtectedUpstreamBlocks,
} from '../packages/mockifyer-dashboard/src/utils/demo-upstream-harden';
import { isDemoModeAllowedMutation } from '../packages/mockifyer-dashboard/src/utils/demo-mode';

function makeMock(url: string) {
  return {
    request: { method: 'GET', url },
    response: { status: 200, data: { ok: true } },
  };
}

function request(
  server: http.Server,
  method: string,
  urlPath: string,
  options?: { headers?: http.OutgoingHttpHeaders; body?: string }
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: options?.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        );
      }
    );
    req.on('error', reject);
    if (options?.body) req.write(options.body);
    req.end();
  });
}

describe('demo upstream harden helpers', () => {
  it('allows domain-path-rules mutation path in the demo allowlist (handler hardens)', () => {
    expect(isDemoModeAllowedMutation('POST', '/api/mocks/domain-path-rules')).toBe(true);
  });

  it('allows adding a block; refuses remove and allowUpstream:true', () => {
    expect(
      demoModeDomainPathRuleMutationError(undefined, {
        recordResponses: false,
        allowUpstream: false,
      })
    ).toBeNull();

    expect(
      demoModeDomainPathRuleMutationError(
        { recordResponses: false, allowUpstream: false },
        null
      )
    ).toMatch(/refused: remove/i);

    expect(
      demoModeDomainPathRuleMutationError(
        { recordResponses: false, allowUpstream: false },
        { recordResponses: false, allowUpstream: true }
      )
    ).toMatch(/loosen|allowUpstream:false/i);

    expect(
      demoModeDomainPathRuleMutationError(undefined, {
        recordResponses: true,
        allowUpstream: true,
      })
    ).toMatch(/allowUpstream:true/i);
  });

  it('merge keeps existing blocks when replace omits them; accepts new blocks', () => {
    const existing = {
      'resfeber.app/api': {
        recordResponses: false,
        allowUpstream: false,
        updatedAt: '2020-01-01T00:00:00.000Z',
      },
    };
    const merged = mergeDomainPathRulesForDemoMode(existing, {
      'api.new.com': { recordResponses: false, allowUpstream: false },
    });
    expect(merged.rules['resfeber.app/api']?.allowUpstream).toBe(false);
    expect(merged.rules['api.new.com']?.allowUpstream).toBe(false);
    expect(merged.rejected.some((r) => /resfeber\.app\/api/.test(r))).toBe(true);
  });

  it('refuses flipping scenario allowUpstream false→true', () => {
    const decision = resolveDemoProxyAllowUpstream({
      existingAllowUpstream: false,
      proposed: { allowUpstream: true },
    });
    expect(decision.apply).toBe(true);
    if (decision.apply) {
      expect(decision.allowUpstream).toBe(false);
    }
    expect(decision.rejected.length).toBeGreaterThan(0);
  });

  it('detects protected upstream blocks on scenario or domain-path rules', () => {
    expect(
      scenarioHasProtectedUpstreamBlocks({
        domainPathRules: {},
        scenarioAllowUpstream: true,
      })
    ).toBe(false);

    expect(
      scenarioHasProtectedUpstreamBlocks({
        scenarioAllowUpstream: false,
      })
    ).toBe(true);

    expect(
      scenarioHasProtectedUpstreamBlocks({
        domainPathRules: {
          'api.example.com': { recordResponses: false, allowUpstream: false },
        },
      })
    ).toBe(true);

    expect(
      scenarioHasProtectedUpstreamBlocks({
        domainPathRules: {
          'api.example.com': { recordResponses: true, allowUpstream: true },
        },
      })
    ).toBe(false);
  });

  it('refuses delete/rename when a scenario has protected upstream blocks', () => {
    expect(demoModeScenarioStructuralMutationError(false, 'delete')).toBeNull();
    expect(demoModeScenarioStructuralMutationError(true, 'delete')).toMatch(
      /cannot be deleted/i
    );
    expect(demoModeScenarioStructuralMutationError(true, 'rename')).toMatch(
      /cannot be renamed/i
    );
  });
});

describe('demo mode domain-path-rules HTTP', () => {
  let tmp: string;
  let server: http.Server;
  let mockDataPath: string;

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-demo-up-'));
    const publicDir = path.join(tmp, 'public');
    mockDataPath = path.join(tmp, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    const scenarioDir = path.join(mockDataPath, 'default');
    fs.mkdirSync(scenarioDir, { recursive: true });
    fs.writeFileSync(
      path.join(mockDataPath, 'scenario-config.json'),
      JSON.stringify({ currentScenario: 'default' })
    );
    fs.writeFileSync(
      path.join(scenarioDir, DOMAIN_PATH_RULES_FILENAME),
      JSON.stringify({
        'resfeber.app/api': {
          recordResponses: false,
          allowUpstream: false,
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
      })
    );
    const app = createServer(publicDir, mockDataPath, {
      provider: 'filesystem',
      demoMode: true,
      rateLimitRpm: 0,
      corsOrigins: [],
    });
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('allows adding a block rule', async () => {
    const res = await request(server, 'POST', '/api/mocks/domain-path-rules', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scenario: 'default',
        domainPath: 'blocked.example.com',
        rule: { recordResponses: false, allowUpstream: false },
      }),
    });
    expect(res.status).toBe(200);
    const rulesPath = path.join(mockDataPath, 'default', DOMAIN_PATH_RULES_FILENAME);
    const onDisk = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
    expect(onDisk['blocked.example.com'].allowUpstream).toBe(false);
    expect(onDisk['resfeber.app/api'].allowUpstream).toBe(false);
  });

  it('refuses removing or loosening an existing block rule', async () => {
    const remove = await request(server, 'POST', '/api/mocks/domain-path-rules', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scenario: 'default',
        domainPath: 'resfeber.app/api',
        rule: null,
      }),
    });
    expect(remove.status).toBe(403);
    expect(remove.body).toMatch(/demo mode/i);

    const loosen = await request(server, 'POST', '/api/mocks/domain-path-rules', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scenario: 'default',
        domainPath: 'resfeber.app/api',
        rule: { recordResponses: false, allowUpstream: true },
      }),
    });
    expect(loosen.status).toBe(403);

    const rulesPath = path.join(mockDataPath, 'default', DOMAIN_PATH_RULES_FILENAME);
    const onDisk = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
    expect(onDisk['resfeber.app/api'].allowUpstream).toBe(false);
  });
});

describe('demo mode scenario import upstream harden', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-demo-import-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('replace import in demo mode keeps existing block rules', async () => {
    const scenario = 'default';
    const scenarioDir = path.join(tmpDir, scenario);
    fs.mkdirSync(scenarioDir, { recursive: true });
    fs.writeFileSync(
      path.join(scenarioDir, DOMAIN_PATH_RULES_FILENAME),
      JSON.stringify({
        'resfeber.app/api': {
          recordResponses: false,
          allowUpstream: false,
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
      })
    );

    const bundle: ScenarioExportBundle = {
      formatVersion: SCENARIO_BUNDLE_FORMAT_VERSION,
      exportedAt: '2024-01-01T00:00:00.000Z',
      sourceScenario: scenario,
      dashboardProvider: 'filesystem',
      dateManipulation: null,
      proxyConfig: null,
      domainPathRules: {
        'api.new.com': {
          recordResponses: false,
          allowUpstream: false,
          updatedAt: '2024-01-01T00:00:00.000Z',
        },
      },
      mocks: [
        {
          relativePath: 'new.json',
          data: makeMock('https://api.new.com/v1') as ScenarioExportBundle['mocks'][0]['data'],
        },
      ],
    };

    const result = await applyScenarioImport({
      mockDataPath: tmpDir,
      targetScenario: scenario,
      bundle,
      replaceExistingMocks: true,
      applyDateConfig: false,
      bundleHadDateKey: false,
      applyProxyConfig: false,
      bundleHadProxyKey: false,
      applyDomainPathRules: true,
      bundleHadDomainPathRulesKey: true,
      provider: 'filesystem',
      demoMode: true,
    });

    expect(result.mocksWritten).toBe(1);
    expect(result.domainPathRulesApplied).toBe(true);
    expect(result.demoUpstreamRejected?.length).toBeGreaterThan(0);

    const onDisk = JSON.parse(
      fs.readFileSync(path.join(scenarioDir, DOMAIN_PATH_RULES_FILENAME), 'utf8')
    );
    expect(onDisk['resfeber.app/api'].allowUpstream).toBe(false);
    expect(onDisk['api.new.com'].allowUpstream).toBe(false);
  });

  it('non-demo replace import still replaces domain-path rules', async () => {
    const scenario = 'default';
    const scenarioDir = path.join(tmpDir, scenario);
    fs.mkdirSync(scenarioDir, { recursive: true });
    fs.writeFileSync(
      path.join(scenarioDir, DOMAIN_PATH_RULES_FILENAME),
      JSON.stringify({
        'resfeber.app/api': {
          recordResponses: false,
          allowUpstream: false,
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
      })
    );

    const bundle: ScenarioExportBundle = {
      formatVersion: SCENARIO_BUNDLE_FORMAT_VERSION,
      exportedAt: '2024-01-01T00:00:00.000Z',
      sourceScenario: scenario,
      dashboardProvider: 'filesystem',
      dateManipulation: null,
      proxyConfig: null,
      domainPathRules: {
        'api.new.com': {
          recordResponses: true,
          autoMock: true,
          updatedAt: '2024-01-01T00:00:00.000Z',
        },
      },
      mocks: [],
    };

    const result = await applyScenarioImport({
      mockDataPath: tmpDir,
      targetScenario: scenario,
      bundle,
      replaceExistingMocks: true,
      applyDateConfig: false,
      bundleHadDateKey: false,
      applyProxyConfig: false,
      bundleHadProxyKey: false,
      applyDomainPathRules: true,
      bundleHadDomainPathRulesKey: true,
      provider: 'filesystem',
      demoMode: false,
    });

    expect(result.demoUpstreamRejected).toBeUndefined();
    const onDisk = JSON.parse(
      fs.readFileSync(path.join(scenarioDir, DOMAIN_PATH_RULES_FILENAME), 'utf8')
    );
    expect(onDisk['resfeber.app/api']).toBeUndefined();
    expect(onDisk['api.new.com']).toBeTruthy();
  });
});

describe('demo mode scenario delete/rename with upstream blocks', () => {
  let tmp: string;
  let server: http.Server;
  let mockDataPath: string;

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-demo-scen-'));
    const publicDir = path.join(tmp, 'public');
    mockDataPath = path.join(tmp, 'mock-data');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.mkdirSync(path.join(mockDataPath, 'default'), { recursive: true });
    fs.writeFileSync(
      path.join(mockDataPath, 'scenario-config.json'),
      JSON.stringify({ currentScenario: 'default' })
    );

    const blockedDir = path.join(mockDataPath, 'blocked_scen');
    fs.mkdirSync(blockedDir, { recursive: true });
    fs.writeFileSync(
      path.join(blockedDir, DOMAIN_PATH_RULES_FILENAME),
      JSON.stringify({
        'resfeber.app/api': {
          recordResponses: false,
          allowUpstream: false,
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
      })
    );
    fs.writeFileSync(
      path.join(blockedDir, 'GET-blocked.json'),
      JSON.stringify(makeMock('https://resfeber.app/api/ping'))
    );

    const openDir = path.join(mockDataPath, 'open_scen');
    fs.mkdirSync(openDir, { recursive: true });
    fs.writeFileSync(
      path.join(openDir, 'GET-open.json'),
      JSON.stringify(makeMock('https://example.test/open'))
    );

    const app = createServer(publicDir, mockDataPath, {
      provider: 'filesystem',
      demoMode: true,
      rateLimitRpm: 0,
      corsOrigins: [],
    });
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('refuses deleting a scenario that has allowUpstream:false domain-path blocks', async () => {
    const res = await request(server, 'POST', '/api/scenario-config/delete', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'blocked_scen' }),
    });
    expect(res.status).toBe(403);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/forbidden in demo mode/i);
    expect(json.details).toMatch(/cannot be deleted/i);
    expect(fs.existsSync(path.join(mockDataPath, 'blocked_scen'))).toBe(true);
    const rules = JSON.parse(
      fs.readFileSync(
        path.join(mockDataPath, 'blocked_scen', DOMAIN_PATH_RULES_FILENAME),
        'utf8'
      )
    );
    expect(rules['resfeber.app/api'].allowUpstream).toBe(false);
  });

  it('allows deleting a scenario with no upstream blocks', async () => {
    const res = await request(server, 'POST', '/api/scenario-config/delete', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'open_scen' }),
    });
    expect(res.status).toBe(200);
    expect(fs.existsSync(path.join(mockDataPath, 'open_scen'))).toBe(false);
  });

  it('refuses renaming a scenario that has upstream blocks', async () => {
    const res = await request(server, 'POST', '/api/scenario-config/rename', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'blocked_scen', newName: 'renamed_blocked' }),
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatch(/cannot be renamed/i);
    expect(fs.existsSync(path.join(mockDataPath, 'blocked_scen'))).toBe(true);
    expect(fs.existsSync(path.join(mockDataPath, 'renamed_blocked'))).toBe(false);
  });

  it('allows clear-mocks on a blocked scenario (rules stay)', async () => {
    const res = await request(server, 'POST', '/api/scenario-config/clear-mocks', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'blocked_scen' }),
    });
    expect(res.status).toBe(200);
    expect(fs.existsSync(path.join(mockDataPath, 'blocked_scen', 'GET-blocked.json'))).toBe(
      false
    );
    const rules = JSON.parse(
      fs.readFileSync(
        path.join(mockDataPath, 'blocked_scen', DOMAIN_PATH_RULES_FILENAME),
        'utf8'
      )
    );
    expect(rules['resfeber.app/api'].allowUpstream).toBe(false);
  });

  it('demo reset still restores baseline including blocked scenarios', async () => {
    const rulesPath = path.join(mockDataPath, 'blocked_scen', DOMAIN_PATH_RULES_FILENAME);
    const originalRules = fs.readFileSync(rulesPath, 'utf8');

    fs.writeFileSync(
      path.join(mockDataPath, 'blocked_scen', 'GET-extra.json'),
      JSON.stringify(makeMock('https://example.test/extra'))
    );

    const reset = await request(server, 'POST', '/api/demo/reset', {
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(reset.status).toBe(200);
    expect(fs.existsSync(path.join(mockDataPath, 'blocked_scen', 'GET-extra.json'))).toBe(
      false
    );
    expect(fs.readFileSync(rulesPath, 'utf8')).toBe(originalRules);
  });
});
