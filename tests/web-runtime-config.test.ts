/**
 * Web runtime config resolution (meta / config.json / localStorage / env).
 * Covers Expo production web exports where EXPO_PUBLIC_* inside node_modules is not inlined.
 */
import {
  ensureWebRuntimeConfigLoaded,
  resolveWebDashboardUrl,
  resolveWebClientIdFromRuntimeSources,
  resolveWebRelativeBaseUrl,
  resetWebRuntimeConfigCacheForTests,
  saveWebDashboardUrlToLocalStorage,
  shouldSkipWebRuntimeConfigFetch,
  resolveWebConfigFetchUrl,
  getWebDocumentBaseHref,
  MOCKIFYER_META_DASHBOARD_URL,
  MOCKIFYER_META_CLIENT_ID,
  MOCKIFYER_META_CONFIG_URL,
  MOCKIFYER_META_RELATIVE_BASE_URL,
  MOCKIFYER_META_START_SCENARIO,
  MOCKIFYER_LOCALSTORAGE_DASHBOARD_URL,
  MOCKIFYER_LOCALSTORAGE_CLIENT_ID,
  MOCKIFYER_LOCALSTORAGE_RELATIVE_BASE_URL,
  MOCKIFYER_WEB_CONFIG_FILENAME,
  resolveWebProxyStartScenario,
} from '../packages/mockifyer-core/src/utils/web-runtime-config';

describe('web-runtime-config', () => {
  const originalEnv = process.env;
  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalFetch = global.fetch;

  let metaTags: Record<string, string>;
  let storage: Record<string, string>;
  let baseHref: string | null;
  let pageHref: string;

  beforeEach(() => {
    resetWebRuntimeConfigCacheForTests();
    process.env = { ...originalEnv };
    delete process.env.EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL;
    delete process.env.EXPO_PUBLIC_MOCKIFYER_PROXY_URL;
    delete process.env.MOCKIFYER_DASHBOARD_URL;
    delete process.env.MOCKIFYER_PROXY_URL;
    delete process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID;
    delete process.env.MOCKIFYER_CLIENT_ID;
    process.env.NODE_ENV = 'test';

    metaTags = {};
    storage = {};
    baseHref = null;
    pageHref = 'https://app.example/';

    (global as any).document = {
      get baseURI() {
        return baseHref || pageHref;
      },
      querySelector: (sel: string) => {
        if (sel === 'base[href]') {
          if (!baseHref) return null;
          return {
            getAttribute: (attr: string) => (attr === 'href' ? baseHref : null),
          };
        }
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
      location: {
        get href() {
          return pageHref;
        },
        search: '',
      },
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

    it('uses mockifyer.config.json after meta', async () => {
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
      (global.window as any).location = {
        href: pageHref,
        search: '?mockifyerDashboardUrl=https://attacker.example',
      };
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
      (global.window as any).location = {
        href: pageHref,
        search: '?mockifyerClientId=query-lane',
      };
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
      (global.window as any).location = {
        href: pageHref,
        search: '?mockifyerClientId=query-lane',
      };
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

  describe('resolveWebRelativeBaseUrl precedence', () => {
    it('prefers explicit over meta / config / localStorage / env', async () => {
      metaTags[MOCKIFYER_META_RELATIVE_BASE_URL] = 'https://meta-api.example';
      storage[MOCKIFYER_LOCALSTORAGE_RELATIVE_BASE_URL] = 'https://ls-api.example';
      process.env.EXPO_PUBLIC_MOCKIFYER_RELATIVE_BASE_URL = 'https://env-api.example';
      global.fetch = jest.fn(async () =>
        new Response(JSON.stringify({ relativeBaseUrl: 'https://file-api.example' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      ) as unknown as typeof fetch;
      await ensureWebRuntimeConfigLoaded();

      expect(resolveWebRelativeBaseUrl(' https://explicit-api.example/ ')).toBe(
        'https://explicit-api.example'
      );
    });

    it('uses meta mockifyer-relative-base-url when explicit is omitted', () => {
      metaTags[MOCKIFYER_META_RELATIVE_BASE_URL] = 'https://meta-api.example/';
      storage[MOCKIFYER_LOCALSTORAGE_RELATIVE_BASE_URL] = 'https://ls-api.example';
      expect(resolveWebRelativeBaseUrl()).toBe('https://meta-api.example');
    });

    it('uses mockifyer.config.json baseUrl / relativeBaseUrl after meta', async () => {
      storage[MOCKIFYER_LOCALSTORAGE_RELATIVE_BASE_URL] = 'https://ls-api.example';
      process.env.EXPO_PUBLIC_MOCKIFYER_BASE_URL = 'https://env-api.example';
      global.fetch = jest.fn(async () =>
        new Response(JSON.stringify({ baseUrl: 'https://file-api.example/' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      ) as unknown as typeof fetch;
      await ensureWebRuntimeConfigLoaded();
      expect(resolveWebRelativeBaseUrl()).toBe('https://file-api.example');
    });

    it('uses env when higher sources are empty', () => {
      process.env.MOCKIFYER_RELATIVE_BASE_URL = 'https://env-api.example/';
      expect(resolveWebRelativeBaseUrl()).toBe('https://env-api.example');
    });
  });

  describe('skip config.json when explicit/meta already supply values', () => {
    it('shouldSkipWebRuntimeConfigFetch is true when meta supplies dashboard + client id', () => {
      metaTags[MOCKIFYER_META_DASHBOARD_URL] = 'https://meta.example';
      metaTags[MOCKIFYER_META_CLIENT_ID] = 'meta-lane';
      expect(shouldSkipWebRuntimeConfigFetch()).toBe(true);
    });

    it('shouldSkipWebRuntimeConfigFetch is false when only dashboard is known', () => {
      metaTags[MOCKIFYER_META_DASHBOARD_URL] = 'https://meta.example';
      expect(shouldSkipWebRuntimeConfigFetch()).toBe(false);
    });

    it('ensureWebRuntimeConfigLoaded skipFetch avoids network', async () => {
      const fetchImpl = jest.fn();
      await ensureWebRuntimeConfigLoaded({
        skipFetch: true,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(resolveWebDashboardUrl()).toBeUndefined();
    });
  });

  describe('config URL base path / same-origin', () => {
    it('resolves mockifyer.config.json against document baseURI (Expo subpath)', () => {
      pageHref = 'https://cdn.example/app/index.html';
      baseHref = 'https://cdn.example/app/';
      expect(getWebDocumentBaseHref()).toBe('https://cdn.example/app/');
      expect(resolveWebConfigFetchUrl()).toBe(
        `https://cdn.example/app/${MOCKIFYER_WEB_CONFIG_FILENAME}`
      );
    });

    it('honors <meta name="mockifyer-config-url"> when same-origin', () => {
      pageHref = 'https://cdn.example/app/';
      metaTags[MOCKIFYER_META_CONFIG_URL] = 'assets/mockifyer.config.json';
      expect(resolveWebConfigFetchUrl()).toBe(
        'https://cdn.example/app/assets/mockifyer.config.json'
      );
    });

    it('rejects cross-origin config URLs', () => {
      pageHref = 'https://cdn.example/app/';
      metaTags[MOCKIFYER_META_CONFIG_URL] = 'https://evil.example/mockifyer.config.json';
      expect(resolveWebConfigFetchUrl()).toBeUndefined();
    });
  });

  describe('SPA HTML fallback', () => {
    it('treats content-type text/html as no config and logs once in non-production', async () => {
      const debug = jest.spyOn(console, 'debug').mockImplementation(() => {});
      global.fetch = jest.fn(async () =>
        new Response('<!DOCTYPE html><html></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      ) as unknown as typeof fetch;

      await ensureWebRuntimeConfigLoaded();
      expect(resolveWebDashboardUrl()).toBeUndefined();
      expect(debug).toHaveBeenCalledWith(
        expect.stringContaining('HTML (SPA fallback)')
      );
      debug.mockRestore();
    });

    it('treats JSON-looking HTML body as no config even without content-type', async () => {
      const debug = jest.spyOn(console, 'debug').mockImplementation(() => {});
      global.fetch = jest.fn(async () =>
        new Response('<html><body>spa</body></html>', {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        })
      ) as unknown as typeof fetch;

      await ensureWebRuntimeConfigLoaded();
      expect(resolveWebDashboardUrl()).toBeUndefined();
      expect(debug).toHaveBeenCalled();
      debug.mockRestore();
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

  describe('resolveWebProxyStartScenario', () => {
    it('returns undefined when nothing is set', () => {
      expect(resolveWebProxyStartScenario()).toBeUndefined();
    });

    it('prefers explicit over query over meta', () => {
      (global as any).window.location.search = '?mockifyerScenario=from-query';
      metaTags[MOCKIFYER_META_START_SCENARIO] = 'from-meta';
      expect(resolveWebProxyStartScenario({ explicit: 'from-option' })).toBe('from-option');
      expect(resolveWebProxyStartScenario()).toBe('from-query');
      (global as any).window.location.search = '';
      expect(resolveWebProxyStartScenario()).toBe('from-meta');
    });

    it('honors a custom query param name and can disable query reading', () => {
      (global as any).window.location.search = '?demoScenario=rainy&mockifyerScenario=ignored';
      expect(
        resolveWebProxyStartScenario({ queryParam: 'demoScenario' })
      ).toBe('rainy');
      expect(resolveWebProxyStartScenario({ queryParam: false })).toBeUndefined();
      metaTags[MOCKIFYER_META_START_SCENARIO] = 'from-meta';
      expect(resolveWebProxyStartScenario({ queryParam: false })).toBe('from-meta');
    });
  });
});
