/**
 * Web runtime config resolution (meta / config.json / localStorage / env).
 * Covers Expo production web exports where EXPO_PUBLIC_* inside node_modules is not inlined.
 */
import {
  ensureWebRuntimeConfigLoaded,
  resolveWebDashboardUrl,
  resolveWebClientIdFromRuntimeSources,
  resetWebRuntimeConfigCacheForTests,
  saveWebDashboardUrlToLocalStorage,
  MOCKIFYER_META_DASHBOARD_URL,
  MOCKIFYER_META_CLIENT_ID,
  MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL,
  MOCKIFYER_LOCALSTORAGE_CLIENT_ID,
} from '../packages/mockifyer-core/src/utils/web-runtime-config';

describe('web-runtime-config', () => {
  const originalEnv = process.env;
  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalFetch = global.fetch;

  let metaTags: Record<string, string>;
  let storage: Record<string, string>;

  beforeEach(() => {
    resetWebRuntimeConfigCacheForTests();
    process.env = { ...originalEnv };
    delete process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL;
    delete process.env.EXPO_PUBLIC_MOCKIFYER_PROXY_URL;
    delete process.env.MOCKIFYER_DASHBOARD_URL;
    delete process.env.MOCKIFYER_PROXY_URL;
    delete process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID;
    delete process.env.MOCKIFYER_CLIENT_ID;

    metaTags = {};
    storage = {};

    (global as any).document = {
      querySelector: (sel: string) => {
        const match = /^meta\[name="([^"]+)"\]$/.exec(sel);
        if (!match) return null;
        const content = metaTags[match[1]];
        if (!content) return null;
        return {
          getAttribute: (attr: string) => (attr === 'content' ? content : null),
        };
      },
    };

    (global as any).window = {
      location: { search: '' },
      localStorage: {
        getItem: (key: string) => storage[key] ?? null,
        setItem: (key: string, value: string) => {
          storage[key] = value;
        },
        removeItem: (key: string) => {
          delete storage[key];
        },
      },
    };
  });

  afterEach(() => {
    process.env = originalEnv;
    global.window = originalWindow;
    global.document = originalDocument;
    global.fetch = originalFetch;
    resetWebRuntimeConfigCacheForTests();
  });

  describe('resolveWebDashboardUrl precedence', () => {
    it('prefers explicit over meta / config / localStorage / env', async () => {
      metaTags[MOCKIFYER_META_DASHBOARD_URL] = 'https://meta.example';
      storage[MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL] = 'https://ls.example';
      process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL = 'https://env.example';
      global.fetch = jest.fn(async () =>
        new Response(JSON.stringify({ dashboardUrl: 'https://file.example' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      ) as unknown as typeof fetch;
      await ensureWebRuntimeConfigLoaded();

      expect(resolveWebDashboardUrl(' https://explicit.example/ ')).toBe(
        'https://explicit.example'
      );
    });

    it('uses meta when explicit is omitted', async () => {
      metaTags[MOCKIFYER_META_DASHBOARD_URL] = 'https://meta.example/';
      storage[MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL] = 'https://ls.example';
      process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL = 'https://env.example';
      expect(resolveWebDashboardUrl()).toBe('https://meta.example');
    });

    it('uses /mockifyer.config.json after meta', async () => {
      storage[MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL] = 'https://ls.example';
      process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL = 'https://env.example';
      global.fetch = jest.fn(async () =>
        new Response(JSON.stringify({ dashboardUrl: 'https://file.example/' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      ) as unknown as typeof fetch;
      await ensureWebRuntimeConfigLoaded();
      expect(resolveWebDashboardUrl()).toBe('https://file.example');
    });

    it('tolerates 404 on config.json and falls through to localStorage', async () => {
      storage[MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL] = 'https://ls.example';
      process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL = 'https://env.example';
      global.fetch = jest.fn(async () => new Response('missing', { status: 404 })) as unknown as typeof fetch;
      await ensureWebRuntimeConfigLoaded();
      expect(resolveWebDashboardUrl()).toBe('https://ls.example');
    });

    it('uses env when higher sources are empty (Metro dev)', () => {
      process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL = 'https://env.example/';
      expect(resolveWebDashboardUrl()).toBe('https://env.example');
    });

    it('does not read a dashboard URL from the query string', () => {
      (global.window as any).location.search =
        '?mockifyerDashboardUrl=https://attacker.example';
      process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL = 'https://env.example';
      expect(resolveWebDashboardUrl()).toBe('https://env.example');
    });

    it('saveWebDashboardUrlToLocalStorage persists for later resolve', () => {
      saveWebDashboardUrlToLocalStorage('https://menu.example/');
      expect(storage[MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL]).toBe('https://menu.example');
      expect(resolveWebDashboardUrl()).toBe('https://menu.example');
    });
  });

  describe('resolveWebClientIdFromRuntimeSources precedence', () => {
    it('prefers explicit over query / meta / config / localStorage / env', async () => {
      (global.window as any).location.search = '?mockifyerClientId=query-lane';
      metaTags[MOCKIFYER_META_CLIENT_ID] = 'meta-lane';
      storage[MOCKIFYER_LOCALSTORAGE_CLIENT_ID] = 'ls-lane';
      process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'env-lane';
      global.fetch = jest.fn(async () =>
        new Response(JSON.stringify({ clientId: 'file-lane' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      ) as unknown as typeof fetch;
      await ensureWebRuntimeConfigLoaded();

      expect(resolveWebClientIdFromRuntimeSources('explicit-lane')).toBe('explicit-lane');
    });

    it('uses ?mockifyerClientId= after explicit', () => {
      (global.window as any).location.search = '?mockifyerClientId=query-lane';
      metaTags[MOCKIFYER_META_CLIENT_ID] = 'meta-lane';
      expect(resolveWebClientIdFromRuntimeSources()).toBe('query-lane');
    });

    it('uses meta after query', async () => {
      metaTags[MOCKIFYER_META_CLIENT_ID] = 'meta-lane';
      storage[MOCKIFYER_LOCALSTORAGE_CLIENT_ID] = 'ls-lane';
      process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'env-lane';
      global.fetch = jest.fn(async () =>
        new Response(JSON.stringify({ clientId: 'file-lane' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      ) as unknown as typeof fetch;
      await ensureWebRuntimeConfigLoaded();
      expect(resolveWebClientIdFromRuntimeSources()).toBe('meta-lane');
    });

    it('uses config.json clientId after meta', async () => {
      storage[MOCKIFYER_LOCALSTORAGE_CLIENT_ID] = 'ls-lane';
      process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'env-lane';
      global.fetch = jest.fn(async () =>
        new Response(JSON.stringify({ clientId: 'file-lane' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      ) as unknown as typeof fetch;
      await ensureWebRuntimeConfigLoaded();
      expect(resolveWebClientIdFromRuntimeSources()).toBe('file-lane');
    });

    it('uses localStorage then env (MOCKIFYER_CLIENT_ID before EXPO_PUBLIC)', () => {
      storage[MOCKIFYER_LOCALSTORAGE_CLIENT_ID] = 'ls-lane';
      process.env.MOCKIFYER_CLIENT_ID = 'node-lane';
      process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'expo-lane';
      expect(resolveWebClientIdFromRuntimeSources()).toBe('ls-lane');
      delete storage[MOCKIFYER_LOCALSTORAGE_CLIENT_ID];
      expect(resolveWebClientIdFromRuntimeSources()).toBe('node-lane');
      delete process.env.MOCKIFYER_CLIENT_ID;
      expect(resolveWebClientIdFromRuntimeSources()).toBe('expo-lane');
    });
  });

  it('ensureWebRuntimeConfigLoaded is bounded and caches a single fetch', async () => {
    const fetchImpl = jest.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return new Response(JSON.stringify({ dashboardUrl: 'https://file.example' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const a = ensureWebRuntimeConfigLoaded({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const b = ensureWebRuntimeConfigLoaded({ fetchImpl: fetchImpl as unknown as typeof fetch });
    await Promise.all([a, b]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await ensureWebRuntimeConfigLoaded({ fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
