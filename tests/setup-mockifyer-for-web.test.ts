/**
 * Browser / Expo-web setup: fixture preload, scenario switching, passthrough,
 * and an esbuild check that the web entry does not pull Node `fs`/`path`.
 */
import * as esbuild from 'esbuild';
import * as path from 'path';
import {
  setupMockifyerForWeb,
  isMockifyerWebActive,
  resolveWebProxyRecordOnMiss,
} from '../packages/mockifyer-fetch/src/web';
import {
  resetScenario,
  setScenarioLaunchOverride,
  type MockData,
} from '../packages/mockifyer-core/src/index';
import { MemoryProvider } from '../packages/mockifyer-core/src/providers/memory-provider';

const FIXTURE_OK: MockData = {
  request: {
    method: 'GET',
    url: 'https://api.example.com/users/1',
    headers: {},
  },
  response: {
    status: 200,
    headers: { 'content-type': 'application/json' },
    data: { id: 1, name: 'Alice' },
  },
  timestamp: '2024-01-15T10:00:00.000Z',
};

const FIXTURE_ERROR: MockData = {
  request: {
    method: 'GET',
    url: 'https://api.example.com/users/1',
    headers: {},
  },
  response: {
    status: 200,
    headers: { 'content-type': 'application/json' },
    data: { id: 1, name: 'Alice' },
  },
  timestamp: '2024-01-15T11:00:00.000Z',
  statusOverride: 500,
  responseDelayMs: 5,
};

describe('MemoryProvider scenario-keyed fixtures', () => {
  it('isolates fixtures per scenario and switches with setActiveScenario', () => {
    const provider = new MemoryProvider({
      options: {
        defaultScenario: 'default',
        scenarioFixtures: {
          default: [FIXTURE_OK],
          error: [FIXTURE_ERROR],
        },
      },
    });

    expect(provider.sizeActive()).toBe(1);
    expect(provider.size()).toBe(2);

    const key = 'GET:https://api.example.com/users/1';
    const hitDefault = provider.findExactMatch(FIXTURE_OK.request, key);
    expect(hitDefault?.mockData.statusOverride).toBeUndefined();

    provider.setActiveScenario('error');
    const hitError = provider.findExactMatch(FIXTURE_ERROR.request, key);
    expect(hitError?.mockData.statusOverride).toBe(500);
  });
});

describe('setupMockifyerForWeb', () => {
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    resetScenario();
    setScenarioLaunchOverride(null);
    delete (globalThis as { __mockifyer_original_fetch?: typeof fetch }).__mockifyer_original_fetch;
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete (globalThis as { __mockifyer_original_fetch?: typeof fetch }).__mockifyer_original_fetch;
    resetScenario();
    setScenarioLaunchOverride(null);
    delete process.env.MOCKIFYER_SCENARIO;
    delete process.env.MOCKIFYER_MODE;
  });

  it('replays preloaded fixtures through patched fetch', async () => {
    const result = await setupMockifyerForWeb({
      mocks: [FIXTURE_OK],
      scenario: 'default',
      mode: 'on',
      failOnMissingMock: true,
      useGlobalFetch: true,
    });

    expect(isMockifyerWebActive(result)).toBe(true);
    if (!isMockifyerWebActive(result)) {
      return;
    }

    const response = await fetch('https://api.example.com/users/1');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ id: 1, name: 'Alice' });
  });

  it('switches scenarios and applies statusOverride / delay', async () => {
    const result = await setupMockifyerForWeb({
      mocks: {
        default: [FIXTURE_OK],
        error: [FIXTURE_ERROR],
      },
      scenario: 'default',
      mode: 'on',
      useGlobalFetch: true,
    });

    expect(result.status).toBe('active');
    if (!isMockifyerWebActive(result)) {
      return;
    }

    const ok = await fetch('https://api.example.com/users/1');
    expect(ok.status).toBe(200);

    const started = Date.now();
    result.instance.setScenario('error');
    expect(result.instance.getScenario()).toBe('error');

    const err = await fetch('https://api.example.com/users/1');
    expect(err.status).toBe(500);
    expect(Date.now() - started).toBeGreaterThanOrEqual(4);
  });

  it('passthrough unmatched requests to the real network when failOnMissingMock is false', async () => {
    const passthroughCalls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      passthroughCalls.push(url);
      return new Response(JSON.stringify({ live: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const result = await setupMockifyerForWeb({
      mocks: [FIXTURE_OK],
      scenario: 'default',
      failOnMissingMock: false,
      useGlobalFetch: true,
    });

    expect(result.status).toBe('active');

    const response = await fetch('https://api.example.com/unmocked');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ live: true });
    expect(passthroughCalls.some((u) => u.includes('/unmocked'))).toBe(true);
  });

  it('respects mode: off (does not patch fetch)', async () => {
    const before = globalThis.fetch;
    const result = await setupMockifyerForWeb({
      mocks: [FIXTURE_OK],
      mode: 'off',
    });
    expect(result.status).toBe('not_activated');
    expect(result.instance).toBeNull();
    expect(globalThis.fetch).toBe(before);
  });

  it('honors MOCKIFYER_SCENARIO when scenario option is omitted', async () => {
    process.env.MOCKIFYER_SCENARIO = 'error';
    const result = await setupMockifyerForWeb({
      mocks: {
        default: [FIXTURE_OK],
        error: [FIXTURE_ERROR],
      },
      useGlobalFetch: true,
    });

    expect(result.status).toBe('active');
    if (!isMockifyerWebActive(result)) {
      return;
    }
    expect(result.instance.getScenario()).toBe('error');
    const response = await fetch('https://api.example.com/users/1');
    expect(response.status).toBe(500);
  });

  it('loads fixtures from mocksUrl before patching fetch', async () => {
    const urlsHit: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urlsHit.push(url);
      if (url.includes('fixtures.json')) {
        return new Response(JSON.stringify([FIXTURE_OK]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    const result = await setupMockifyerForWeb({
      mocksUrl: 'https://cdn.example.com/fixtures.json',
      scenario: 'default',
      failOnMissingMock: true,
      useGlobalFetch: true,
    });

    expect(result.status).toBe('active');
    expect(urlsHit[0]).toContain('fixtures.json');

    const response = await fetch('https://api.example.com/users/1');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ id: 1, name: 'Alice' });
  });

  it('re-init keeps a single original fetch (no nested wrappers for mocksUrl)', async () => {
    const networkHits: string[] = [];
    const realFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      networkHits.push(url);
      if (url.includes('fixtures.json')) {
        return new Response(JSON.stringify([FIXTURE_OK]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ live: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    globalThis.fetch = realFetch;

    await setupMockifyerForWeb({
      mocksUrl: 'https://cdn.example.com/fixtures.json',
      scenario: 'default',
      useGlobalFetch: true,
    });
    const afterFirst = globalThis.fetch;
    const originalAfterFirst = (globalThis as { __mockifyer_original_fetch?: typeof fetch })
      .__mockifyer_original_fetch;

    await setupMockifyerForWeb({
      mocksUrl: 'https://cdn.example.com/fixtures.json',
      scenario: 'default',
      useGlobalFetch: true,
    });

    expect(globalThis.fetch).not.toBe(afterFirst);
    expect(
      (globalThis as { __mockifyer_original_fetch?: typeof fetch }).__mockifyer_original_fetch
    ).toBe(originalAfterFirst);
    // Both loads should hit the real network fetch, not a previous mock wrapper
    expect(networkHits.filter((u) => u.includes('fixtures.json'))).toHaveLength(2);
  });

  it('preserves dashboard proxy from config when top-level proxy is omitted', async () => {
    const result = await setupMockifyerForWeb({
      mocks: [FIXTURE_OK],
      scenario: 'default',
      useGlobalFetch: true,
      config: {
        proxy: { baseUrl: 'http://localhost:3002', scenario: 'default' },
        recordMode: true,
      },
    });

    expect(result.status).toBe('active');
    if (!isMockifyerWebActive(result)) {
      return;
    }
    expect(result.instance.isRecordMode()).toBe(true);
  });

  it('lets explicit empty top-level passthroughUrls clear config.passthroughUrls', async () => {
    const passthroughCalls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      passthroughCalls.push(url);
      return new Response(JSON.stringify({ live: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const result = await setupMockifyerForWeb({
      mocks: [FIXTURE_OK],
      scenario: 'default',
      mode: 'on',
      useGlobalFetch: true,
      failOnMissingMock: true,
      // Explicit empty must win over config (?? not ||)
      passthroughUrls: [],
      config: {
        passthroughUrls: ['api.example.com'],
      },
    });

    expect(result.status).toBe('active');
    const response = await fetch('https://api.example.com/users/1');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ id: 1, name: 'Alice' });
    expect(passthroughCalls).toHaveLength(0);
  });

  it('promotes top-level clientId over config.clientId', async () => {
    const result = await setupMockifyerForWeb({
      mocks: [FIXTURE_OK],
      scenario: 'default',
      mode: 'on',
      useGlobalFetch: true,
      clientId: 'pages-lane',
      config: {
        clientId: 'config-lane',
      },
    });

    expect(result.status).toBe('active');
    if (!isMockifyerWebActive(result)) {
      return;
    }
    expect(result.instance.getClientId()).toBe('pages-lane');
  });

  it('uses config.clientId when top-level clientId is omitted', async () => {
    const result = await setupMockifyerForWeb({
      mocks: [FIXTURE_OK],
      scenario: 'default',
      mode: 'on',
      useGlobalFetch: true,
      config: {
        clientId: 'config-only-lane',
      },
    });

    expect(result.status).toBe('active');
    if (!isMockifyerWebActive(result)) {
      return;
    }
    expect(result.instance.getClientId()).toBe('config-only-lane');
  });

  it('picks up EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL when proxyBaseUrl is omitted (Metro dev)', async () => {
    const dashboardUrl = 'https://expo-dash.example';
    process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL = dashboardUrl;
    delete process.env.EXPO_PUBLIC_MOCKIFYER_PROXY_URL;
    delete process.env.MOCKIFYER_DASHBOARD_URL;

    const { resetWebRuntimeConfigCacheForTests } = require('../packages/mockifyer-core/src/utils/web-runtime-config');
    resetWebRuntimeConfigCacheForTests();

    const upstreamFetch = jest.fn(async (url: string | URL) => {
      const href = String(url);
      if (href.includes('/mockifyer.config.json')) {
        return new Response('missing', { status: 404 });
      }
      if (href.includes('/api/date-config')) {
        return new Response(
          JSON.stringify({
            scenario: 'default',
            dateManipulation: { type: 'fixed', fixedDate: '2024-06-15T12:00:00.000Z' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (href.startsWith(`${dashboardUrl}/api/proxy`)) {
        return new Response(
          JSON.stringify({
            source: 'redis',
            response: { data: { fromProxy: true }, status: 200, headers: {} },
            scenarioResolution: { scenario: 'default' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('unexpected', { status: 500 });
    });
    globalThis.fetch = upstreamFetch as unknown as typeof fetch;

    try {
      const result = await setupMockifyerForWeb({
        mode: 'on',
        clientId: 'expo-env-lane',
        failOnMissingMock: false,
        useGlobalFetch: true,
        // intentionally omit proxyBaseUrl — env must supply the dashboard origin in dev
      });

      expect(isMockifyerWebActive(result)).toBe(true);

      const response = await fetch('https://api.example.com/env-proxy-miss');
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ fromProxy: true });

      const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
        String(url).startsWith(`${dashboardUrl}/api/proxy`)
      );
      expect(proxyCall).toBeDefined();
    } finally {
      delete process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL;
      resetWebRuntimeConfigCacheForTests();
    }
  });

  it('picks up <meta name="mockifyer-dashboard-url"> when proxyBaseUrl is omitted', async () => {
    const dashboardUrl = 'https://meta-dash.example';
    const { resetWebRuntimeConfigCacheForTests } = require('../packages/mockifyer-core/src/utils/web-runtime-config');
    resetWebRuntimeConfigCacheForTests();

    const originalDocument = global.document;
    const originalWindow = global.window;
    (global as any).document = {
      baseURI: 'https://app.example/',
      querySelector: (sel: string) => {
        if (sel === 'meta[name="mockifyer-dashboard-url"]') {
          return {
            getAttribute: (attr: string) => (attr === 'content' ? dashboardUrl : null),
          };
        }
        return null;
      },
    };
    (global as any).window = {
      ...(originalWindow as object),
      location: { href: 'https://app.example/', search: '' },
    };

    const upstreamFetch = jest.fn(async (url: string | URL) => {
      const href = String(url);
      if (href.includes('mockifyer.config.json')) {
        return new Response('missing', { status: 404 });
      }
      if (href.includes('/api/date-config')) {
        return new Response(
          JSON.stringify({
            scenario: 'default',
            dateManipulation: { type: 'fixed', fixedDate: '2024-06-15T12:00:00.000Z' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (href.startsWith(`${dashboardUrl}/api/proxy`)) {
        return new Response(
          JSON.stringify({
            source: 'redis',
            response: { data: { fromMeta: true }, status: 200, headers: {} },
            scenarioResolution: { scenario: 'default' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('unexpected', { status: 500 });
    });
    globalThis.fetch = upstreamFetch as unknown as typeof fetch;

    try {
      const result = await setupMockifyerForWeb({
        mode: 'on',
        clientId: 'meta-lane',
        failOnMissingMock: false,
        useGlobalFetch: true,
      });

      expect(isMockifyerWebActive(result)).toBe(true);

      // Meta dashboard + explicit clientId → skip config.json (no pointless 404)
      expect(
        upstreamFetch.mock.calls.some(([url]) => String(url).includes('mockifyer.config.json'))
      ).toBe(false);

      const response = await fetch('https://api.example.com/meta-proxy-miss');
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ fromMeta: true });

      const proxyCall = upstreamFetch.mock.calls.find(([url]) =>
        String(url).startsWith(`${dashboardUrl}/api/proxy`)
      );
      expect(proxyCall).toBeDefined();
    } finally {
      global.document = originalDocument;
      global.window = originalWindow;
      resetWebRuntimeConfigCacheForTests();
    }
  });

});

describe('resolveWebProxyRecordOnMiss', () => {
  it('preserves an explicit boolean and omits the field when recordMode is off', () => {
    expect(resolveWebProxyRecordOnMiss({ recordOnMiss: false }, true)).toEqual({
      recordOnMiss: false,
    });
    expect(resolveWebProxyRecordOnMiss({ recordOnMiss: true }, false)).toEqual({
      recordOnMiss: true,
    });
    expect(resolveWebProxyRecordOnMiss({}, false)).toEqual({});
    expect(resolveWebProxyRecordOnMiss({}, true)).toEqual({ recordOnMiss: true });
  });
});

describe('web entry has no Node imports', () => {
  const repoRoot = path.join(__dirname, '..');

  it('web/browser source files do not require fs or path', () => {
    const files = [
      'packages/mockifyer-fetch/src/web.ts',
      'packages/mockifyer-fetch/src/index.browser.ts',
      'packages/mockifyer-fetch/src/node-capabilities.browser.ts',
      'packages/mockifyer-fetch/src/core-proxy.browser.ts',
      'packages/mockifyer-fetch/src/mockifyer-class.ts',
    ].map((rel) => path.join(repoRoot, rel));

    const forbidden =
      /\brequire\(\s*['"](?:node:)?(?:fs|path)(?:\/[^'"]*)?['"]\s*\)|\bfrom\s+['"](?:node:)?(?:fs|path)(?:\/[^'"]*)?['"]/;

    for (const file of files) {
      const src = require('fs').readFileSync(file, 'utf8');
      expect({ file, matched: forbidden.test(src) }).toEqual({ file, matched: false });
    }
  });

  it('esbuild platform=browser bundles dist/web without resolving fs/path', async () => {
    const { execFileSync } = require('child_process') as typeof import('child_process');
    const fs = require('fs') as typeof import('fs');

    const fetchDistWeb = path.join(repoRoot, 'packages/mockifyer-fetch/dist/web.js');
    const coreDistBrowser = path.join(repoRoot, 'packages/mockifyer-core/dist/index.browser.js');

    // Ensure published-shaped dist exists (browser field remaps apply on dist).
    if (!fs.existsSync(coreDistBrowser)) {
      execFileSync('npm', ['run', 'build'], {
        cwd: path.join(repoRoot, 'packages/mockifyer-core'),
        stdio: 'pipe',
      });
    }
    if (!fs.existsSync(fetchDistWeb)) {
      execFileSync('npm', ['run', 'build'], {
        cwd: path.join(repoRoot, 'packages/mockifyer-fetch'),
        stdio: 'pipe',
      });
    }

    let hitBuiltin: string | null = null;

    const result = await esbuild.build({
      entryPoints: [fetchDistWeb],
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'esm',
      logLevel: 'silent',
      conditions: ['browser', 'module', 'import'],
      mainFields: ['browser', 'module', 'main'],
      plugins: [
        {
          name: 'reject-node-builtins',
          setup(build) {
            build.onResolve({ filter: /^(node:)?(fs|path)(\/.*)?$/ }, (args) => {
              hitBuiltin = args.path;
              return {
                path: args.path,
                errors: [
                  {
                    text: `Node builtin "${args.path}" must not appear in the web entry graph`,
                  },
                ],
              };
            });
          },
        },
      ],
    });

    expect(hitBuiltin).toBeNull();
    expect(result.errors).toHaveLength(0);
    const code = Buffer.from(result.outputFiles![0].contents).toString('utf8');
    // Template strings inside TestGenerator may mention require('path'); assert no live resolve.
    expect(code.length).toBeGreaterThan(1000);
  });
});
