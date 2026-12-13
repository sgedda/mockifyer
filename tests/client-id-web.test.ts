/**
 * Tests for web-specific client ID resolution.
 * Requires mocking browser APIs: window.location, localStorage, document meta.
 */

import type { MockifyerConfig } from '@sgedda/mockifyer-core';
import { resetWebRuntimeConfigCacheForTests } from '../packages/mockifyer-core/src/utils/web-runtime-config';

// Import the web variant directly by specifying the full path
// This bypasses Metro resolution and tests the web implementation
const clientIdWeb = require('../packages/mockifyer-core/src/utils/client-id.web.ts');
const { resolveClientId, resolveExplicitClientIdOnly, saveClientIdToLocalStorage } = clientIdWeb;

describe('client-id.web', () => {
  const baseConfig: MockifyerConfig = {
    mockDataPath: './mock-data',
    recordMode: false,
  };

  const originalEnv = process.env;
  const originalWindow = global.window;
  const originalDocument = global.document;

  let metaTags: Record<string, string>;

  beforeEach(() => {
    resetWebRuntimeConfigCacheForTests();
    process.env = { ...originalEnv };
    delete process.env.MOCKIFYER_CLIENT_ID;
    delete process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID;
    delete process.env.MOCKIFYER_CLIENT_LANE;
    delete process.env.MOCKIFYER_APPLICATION_ID;
    delete process.env.MOCKIFYER_MARKET;
    delete process.env.MOCKIFYER_VERSION_NAME;
    delete process.env.MOCKIFYER_VERSION_CODE;

    metaTags = {};
    const mockLocalStorage: Record<string, string> = {};
    (global as any).window = {
      location: {
        search: '',
      },
      localStorage: {
        getItem: (key: string) => mockLocalStorage[key] || null,
        setItem: (key: string, value: string) => {
          mockLocalStorage[key] = value;
        },
        removeItem: (key: string) => {
          delete mockLocalStorage[key];
        },
      },
    };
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
  });

  afterAll(() => {
    process.env = originalEnv;
    global.window = originalWindow;
    global.document = originalDocument;
    resetWebRuntimeConfigCacheForTests();
  });

  it('prefers config.clientId over query / meta / env', () => {
    (global.window as any).location.search = '?mockifyerClientId=url-lane';
    metaTags['mockifyer-client-id'] = 'meta-lane';
    process.env.MOCKIFYER_CLIENT_ID = 'env-lane';
    const id = resolveClientId({ ...baseConfig, clientId: 'lane-config' });
    expect(id).toBe('lane-config');
  });

  it('uses URL query parameter ?mockifyerClientId=... after explicit', () => {
    (global.window as any).location.search = '?mockifyerClientId=url-lane';
    metaTags['mockifyer-client-id'] = 'meta-lane';
    const id = resolveClientId(baseConfig);
    expect(id).toBe('url-lane');
  });

  it('uses meta mockifyer-client-id after query', () => {
    metaTags['mockifyer-client-id'] = 'meta-lane';
    process.env.MOCKIFYER_CLIENT_ID = 'env-lane';
    const id = resolveClientId(baseConfig);
    expect(id).toBe('meta-lane');
  });

  it('uses localStorage when higher sources are unset', () => {
    (global.window as any).localStorage.setItem('mockifyer-client-id', 'stored-lane');
    const id = resolveClientId(baseConfig);
    expect(id).toBe('stored-lane');
  });

  it('uses MOCKIFYER_CLIENT_ID then EXPO_PUBLIC after localStorage', () => {
    process.env.MOCKIFYER_CLIENT_ID = 'lane-explicit';
    process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'expo-web-lane';
    const id = resolveClientId(baseConfig);
    expect(id).toBe('lane-explicit');
  });

  it('uses EXPO_PUBLIC_MOCKIFYER_CLIENT_ID when MOCKIFYER_CLIENT_ID is unset', () => {
    process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'expo-web-lane';
    const id = resolveClientId(baseConfig);
    expect(id).toBe('expo-web-lane');
  });

  it('URL parameter takes precedence over localStorage', () => {
    (global.window as any).localStorage.setItem('mockifyer-client-id', 'stored-lane');
    (global.window as any).location.search = '?mockifyerClientId=url-lane';
    const id = resolveClientId(baseConfig);
    expect(id).toBe('url-lane');
  });

  it('persists URL parameter to localStorage', () => {
    (global.window as any).location.search = '?mockifyerClientId=url-lane';
    const id = resolveClientId(baseConfig);
    expect(id).toBe('url-lane');
    expect((global.window as any).localStorage.getItem('mockifyer-client-id')).toBe('url-lane');
  });

  it('falls back to build metadata when no explicit sources', () => {
    process.env.MOCKIFYER_APPLICATION_ID = 'wanderweird';
    process.env.MOCKIFYER_MARKET = 'prod';
    process.env.MOCKIFYER_VERSION_NAME = '1.0.0';
    process.env.MOCKIFYER_VERSION_CODE = '1';
    const id = resolveClientId(baseConfig);
    expect(id).toBe('wanderweird-prod-1.0.0-1');
  });

  it('saveClientIdToLocalStorage stores the client ID', () => {
    saveClientIdToLocalStorage('test-lane');
    expect((global.window as any).localStorage.getItem('mockifyer-client-id')).toBe('test-lane');
  });

  it('resolveExplicitClientIdOnly returns undefined when no explicit sources', () => {
    const id = resolveExplicitClientIdOnly(baseConfig);
    expect(id).toBeUndefined();
  });

  it('resolveExplicitClientIdOnly prefers config.clientId', () => {
    (global.window as any).location.search = '?mockifyerClientId=url-lane';
    const id = resolveExplicitClientIdOnly({ clientId: 'option-lane' });
    expect(id).toBe('option-lane');
  });

  it('resolveExplicitClientIdOnly uses URL parameter', () => {
    (global.window as any).location.search = '?mockifyerClientId=url-lane';
    const id = resolveExplicitClientIdOnly(baseConfig);
    expect(id).toBe('url-lane');
  });
});
