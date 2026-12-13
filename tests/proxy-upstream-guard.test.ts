/**
 * SSRF allow-list + private-IP guards for dashboard `/api/proxy` upstream fetches.
 */
const undiciFetchMock = jest.fn();
const undiciMock = {
  Agent: jest.fn().mockImplementation(() => ({})),
  fetch: (...args: unknown[]) => undiciFetchMock(...args),
};

jest.mock('../packages/mockifyer-dashboard/node_modules/undici', () => undiciMock);

import {
  evaluateProxyUpstreamUrl,
  isBlockedPrivateOrLoopbackTarget,
  isHostnameAllowedByPatterns,
  normalizeProxyAllowedHostPatterns,
  resolveProxyAllowedHosts,
  resolveProxyUpstreamGuardOptions,
  demoModeProxyUpstreamStartupWarning,
  PROXY_ALLOWED_HOSTS_ENV,
} from '../packages/mockifyer-dashboard/src/utils/proxy-upstream-guard';
import { fetchProxyUpstreamAndReadTextGuarded } from '../packages/mockifyer-dashboard/src/utils/proxy-upstream-fetch';

function mockTextResponse(status: number, body: string, headers?: Record<string, string>): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name: string) => {
        const key = name.toLowerCase();
        const found = Object.entries(headers || {}).find(([k]) => k.toLowerCase() === key);
        return found ? found[1] : null;
      },
      forEach: () => undefined,
    },
    text: async () => body,
  } as unknown as Response;
}

describe('proxy upstream host allow-list helpers', () => {
  const prevEnv = process.env[PROXY_ALLOWED_HOSTS_ENV];

  afterEach(() => {
    if (prevEnv === undefined) {
      delete process.env[PROXY_ALLOWED_HOSTS_ENV];
    } else {
      process.env[PROXY_ALLOWED_HOSTS_ENV] = prevEnv;
    }
  });

  it('parses comma-separated hosts and wildcards', () => {
    expect(normalizeProxyAllowedHostPatterns('API.Example.com, *.cdn.example.com')).toEqual([
      'api.example.com',
      '*.cdn.example.com',
    ]);
  });

  it('matches exact hosts and *. subdomain wildcards', () => {
    const patterns = ['api.example.com', '*.cdn.example.com'];
    expect(isHostnameAllowedByPatterns('api.example.com', patterns)).toBe(true);
    expect(isHostnameAllowedByPatterns('foo.cdn.example.com', patterns)).toBe(true);
    expect(isHostnameAllowedByPatterns('a.b.cdn.example.com', patterns)).toBe(true);
    expect(isHostnameAllowedByPatterns('cdn.example.com', patterns)).toBe(false);
    expect(isHostnameAllowedByPatterns('evil.com', patterns)).toBe(false);
  });

  it('treats missing env as unset (null)', () => {
    delete process.env[PROXY_ALLOWED_HOSTS_ENV];
    expect(resolveProxyAllowedHosts()).toBeNull();
    expect(resolveProxyUpstreamGuardOptions({ demoMode: false }).allowedHosts).toBeNull();
  });

  it('reads allow-list from env when config omits it', () => {
    process.env[PROXY_ALLOWED_HOSTS_ENV] = 'api.example.com';
    expect(resolveProxyAllowedHosts()).toEqual(['api.example.com']);
  });
});

describe('private / loopback target detection', () => {
  it.each([
    '127.0.0.1',
    '127.1.2.3',
    'localhost',
    '::1',
    '[::1]',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    'fc00::1',
    'fe80::1',
    ':ffff:127.0.0.1',
    '::ffff:127.0.0.1',
  ])('blocks %s', (host) => {
    expect(isBlockedPrivateOrLoopbackTarget(host)).toBe(true);
  });

  it.each(['8.8.8.8', 'api.example.com', '2001:4860:4860::8888'])('allows public %s as literal check', (host) => {
    expect(isBlockedPrivateOrLoopbackTarget(host)).toBe(false);
  });
});

describe('evaluateProxyUpstreamUrl', () => {
  const publicLookup = async () => [{ address: '93.184.216.34' }];
  const loopbackLookup = async () => [{ address: '127.0.0.1' }];

  it('allows an exact allow-listed host with a public resolved IP', async () => {
    const result = await evaluateProxyUpstreamUrl(
      'https://api.example.com/v1',
      { demoMode: false, allowedHosts: ['api.example.com'] },
      publicLookup
    );
    expect(result.allowed).toBe(true);
  });

  it('rejects a host that is not on the allow-list', async () => {
    const result = await evaluateProxyUpstreamUrl(
      'https://evil.example.com/',
      { demoMode: false, allowedHosts: ['api.example.com'] },
      publicLookup
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('host_not_allowed');
  });

  it('allows wildcard subdomain hosts', async () => {
    const result = await evaluateProxyUpstreamUrl(
      'https://assets.cdn.example.com/x',
      { demoMode: true, allowedHosts: ['*.cdn.example.com'] },
      publicLookup
    );
    expect(result.allowed).toBe(true);
  });

  it('blocks IP literals in the private ranges when the guard is active', async () => {
    const result = await evaluateProxyUpstreamUrl(
      'http://127.0.0.1:8080/api/health',
      { demoMode: false, allowedHosts: ['127.0.0.1', 'api.example.com'] },
      publicLookup
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('private_or_loopback');
  });

  it('blocks hostnames that resolve to loopback', async () => {
    const result = await evaluateProxyUpstreamUrl(
      'https://sneaky.example.com/x',
      { demoMode: false, allowedHosts: ['sneaky.example.com'] },
      loopbackLookup
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('private_or_loopback');
  });

  it('in demo mode without allow-list refuses all upstreams', async () => {
    const result = await evaluateProxyUpstreamUrl(
      'https://example.com/',
      { demoMode: true, allowedHosts: null },
      publicLookup
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('demo_no_allowlist');
  });

  it('outside demo with no allow-list stays open (local dev)', async () => {
    const result = await evaluateProxyUpstreamUrl(
      'http://127.0.0.1:8080/api/health',
      { demoMode: false, allowedHosts: null },
      loopbackLookup
    );
    expect(result.allowed).toBe(true);
  });

  it('emits a startup warning only for demo mode without allow-list', () => {
    expect(
      demoModeProxyUpstreamStartupWarning({ demoMode: true, allowedHosts: null })
    ).toMatch(/refusing all real upstream/);
    expect(
      demoModeProxyUpstreamStartupWarning({ demoMode: true, allowedHosts: ['api.example.com'] })
    ).toBeNull();
    expect(
      demoModeProxyUpstreamStartupWarning({ demoMode: false, allowedHosts: null })
    ).toBeNull();
  });
});

describe('fetchProxyUpstreamAndReadTextGuarded redirects', () => {
  beforeEach(() => {
    undiciFetchMock.mockReset();
  });

  it('refuses a redirect hop to a blocked host', async () => {
    undiciFetchMock.mockResolvedValueOnce(
      mockTextResponse(302, '', { Location: 'http://127.0.0.1:8080/secret' })
    );

    const result = await fetchProxyUpstreamAndReadTextGuarded(
      'https://api.example.com/start',
      { method: 'GET' },
      false,
      { demoMode: false, allowedHosts: ['api.example.com'] },
      async () => [{ address: '93.184.216.34' }]
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.block.reason).toBe('redirect_blocked');
      expect(result.block.message).toMatch(/127\.0\.0\.1|blocked/i);
    }
    expect(undiciFetchMock).toHaveBeenCalledTimes(1);
  });

  it('follows an allow-listed redirect and returns the final body', async () => {
    undiciFetchMock
      .mockResolvedValueOnce(
        mockTextResponse(302, '', { Location: 'https://api.example.com/final' })
      )
      .mockResolvedValueOnce(mockTextResponse(200, '{"ok":true}'));

    const result = await fetchProxyUpstreamAndReadTextGuarded(
      'https://api.example.com/start',
      { method: 'GET' },
      false,
      { demoMode: false, allowedHosts: ['api.example.com'] },
      async () => [{ address: '93.184.216.34' }]
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.rawText).toBe('{"ok":true}');
      expect(result.response.status).toBe(200);
    }
    expect(undiciFetchMock).toHaveBeenCalledTimes(2);
  });
});
