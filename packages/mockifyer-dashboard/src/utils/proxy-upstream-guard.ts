/**
 * SSRF hardening for dashboard `/api/proxy` upstream fetches.
 *
 * Allow-list (`MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS`) gates real upstream calls only;
 * mock replay is unaffected. When demo mode is on and no allow-list is configured,
 * all upstream fetches are refused. Private / loopback / link-local / metadata
 * destinations are blocked whenever demo mode or an allow-list is active.
 */

import * as dns from 'dns';
import { rewriteEmulatorLoopbackUrl } from './rewrite-emulator-loopback-url';

export const PROXY_ALLOWED_HOSTS_ENV = 'MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS';

/** Max redirect hops when the upstream guard is active (auto-follow disabled). */
export const PROXY_UPSTREAM_MAX_REDIRECTS = 10;

export type ProxyUpstreamBlockReason =
  | 'demo_no_allowlist'
  | 'host_not_allowed'
  | 'private_or_loopback'
  | 'invalid_url'
  | 'dns_failed'
  | 'redirect_blocked'
  | 'too_many_redirects';

export interface ProxyUpstreamGuardResult {
  allowed: boolean;
  reason?: ProxyUpstreamBlockReason;
  message?: string;
  hostname?: string;
}

export interface ProxyUpstreamGuardOptions {
  demoMode: boolean;
  /**
   * Parsed host patterns. `null` = unset (local-dev open proxy when not in demo mode).
   * Empty array = configured but allows no hosts.
   */
  allowedHosts: string[] | null;
}

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family?: number }>>;

const TRUE_DEMO_REFUSAL_MESSAGE =
  'Upstream proxy fetches are disabled in demo mode until MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS (or --proxy-allowed-hosts) is configured.';

/**
 * Normalize a comma-separated or array host allow-list into lowercase patterns.
 * Returns an empty array when the input is present but has no host entries.
 */
export function normalizeProxyAllowedHostPatterns(
  raw: string[] | string | null | undefined
): string[] {
  if (raw == null) return [];
  const parts = Array.isArray(raw) ? raw : String(raw).split(',');
  return parts
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .map((s) => (s.startsWith('*.') ? `*.${s.slice(2).replace(/^\.+/, '')}` : s.replace(/^\.+/, '')))
    .filter((s) => s.length > 0 && s !== '*.');
}

/**
 * Resolve allow-list from createServer/CLI config, then env.
 * `null` means unset; a (possibly empty) array means configured.
 */
export function resolveProxyAllowedHosts(
  input?: string[] | string | null
): string[] | null {
  if (Array.isArray(input)) {
    return normalizeProxyAllowedHostPatterns(input);
  }
  if (typeof input === 'string') {
    if (input.trim() === '') {
      // Fall through to env when CLI passes a blank string.
    } else {
      return normalizeProxyAllowedHostPatterns(input);
    }
  }

  const fromEnv = process.env[PROXY_ALLOWED_HOSTS_ENV];
  if (fromEnv == null || String(fromEnv).trim() === '') {
    return null;
  }
  return normalizeProxyAllowedHostPatterns(fromEnv);
}

export function resolveProxyUpstreamGuardOptions(input?: {
  demoMode?: boolean;
  proxyAllowedHosts?: string[] | string | null;
}): ProxyUpstreamGuardOptions {
  const demoMode = input?.demoMode === true;
  const allowedHosts = resolveProxyAllowedHosts(input?.proxyAllowedHosts);
  return { demoMode, allowedHosts };
}

/** True when host allow-list and/or private-IP checks must run. */
export function isProxyUpstreamGuardActive(options: ProxyUpstreamGuardOptions): boolean {
  return options.demoMode || options.allowedHosts != null;
}

export function isHostnameAllowedByPatterns(hostname: string, patterns: string[]): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;

  for (const pattern of patterns) {
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(2);
      if (!suffix) continue;
      // Subdomains only (not the apex itself).
      if (host.length > suffix.length + 1 && host.endsWith(`.${suffix}`)) {
        return true;
      }
      continue;
    }
    if (host === pattern) {
      return true;
    }
  }
  return false;
}

function parseIpv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host.trim());
  if (!m) return null;
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return octets;
}

function isBlockedIpv4(octets: number[]): boolean {
  const [a, b] = octets;
  // 0.0.0.0/8 (incl. 0.0.0.0), 127.0.0.0/8 loopback
  if (a === 0 || a === 127) return true;
  // 10.0.0.0/8
  if (a === 10) return true;
  // 172.16.0.0/12
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16
  if (a === 192 && b === 168) return true;
  // 169.254.0.0/16 link-local / cloud metadata
  if (a === 169 && b === 254) return true;
  return false;
}

/**
 * Strip brackets / zone id and unwrap IPv4-mapped IPv6 (`:ffff:x.x.x.x`).
 */
export function normalizeIpLiteral(raw: string): string {
  let host = raw.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  const zone = host.indexOf('%');
  if (zone >= 0) {
    host = host.slice(0, zone);
  }
  const v4MappedPrefix = host.startsWith('::ffff:')
    ? '::ffff:'
    : host.startsWith(':ffff:')
      ? ':ffff:'
      : null;
  if (v4MappedPrefix) {
    const rest = host.slice(v4MappedPrefix.length);
    const dotted = parseIpv4(rest);
    if (dotted) {
      return rest;
    }
    const hexParts = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(rest);
    if (hexParts) {
      const hi = parseInt(hexParts[1], 16);
      const lo = parseInt(hexParts[2], 16);
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }
  return host;
}

function isBlockedIpv6(normalized: string): boolean {
  // :: / ::1
  if (normalized === '::' || normalized === '::1') return true;
  // Expand leading compression enough for prefix checks.
  const full = expandIpv6ForPrefixCheck(normalized);
  if (!full) {
    // If we cannot parse, be conservative when the string looks like IPv6.
    return normalized.includes(':');
  }
  const first = parseInt(full[0], 16);
  // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfe80) return true;
  // fc00::/7 unique local
  if ((first & 0xfe00) === 0xfc00) return true;
  return false;
}

function expandIpv6ForPrefixCheck(addr: string): string[] | null {
  if (!addr.includes(':')) return null;
  const sides = addr.split('::');
  if (sides.length > 2) return null;
  const left = sides[0] ? sides[0].split(':') : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(':') : [];
  if (sides.length === 1) {
    if (left.length !== 8) return null;
    return left.map((p) => p.padStart(4, '0'));
  }
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  const mid = Array.from({ length: missing }, () => '0000');
  return [...left, ...mid, ...right].map((p) => p.padStart(4, '0'));
}

/**
 * Whether a hostname or IP literal is loopback / private / link-local / metadata /
 * unspecified — must not be fetched when the upstream guard is active.
 */
export function isBlockedPrivateOrLoopbackTarget(hostnameOrIp: string): boolean {
  const raw = hostnameOrIp.trim().toLowerCase().replace(/\.$/, '');
  if (!raw) return true;
  if (raw === 'localhost' || raw.endsWith('.localhost')) return true;

  const normalized = normalizeIpLiteral(raw);
  const v4 = parseIpv4(normalized);
  if (v4) return isBlockedIpv4(v4);
  if (normalized.includes(':')) return isBlockedIpv6(normalized);
  return false;
}

async function defaultDnsLookup(hostname: string): Promise<Array<{ address: string }>> {
  const results = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address }));
}

function deny(
  reason: ProxyUpstreamBlockReason,
  message: string,
  hostname?: string
): ProxyUpstreamGuardResult {
  return { allowed: false, reason, message, ...(hostname ? { hostname } : {}) };
}

/**
 * Validate a single absolute URL before connecting (host allow-list + DNS → IP checks).
 */
export async function evaluateProxyUpstreamUrl(
  rawUrl: string,
  options: ProxyUpstreamGuardOptions,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<ProxyUpstreamGuardResult> {
  if (!isProxyUpstreamGuardActive(options)) {
    return { allowed: true };
  }

  let parsed: URL;
  try {
    const rewritten = rewriteEmulatorLoopbackUrl(rawUrl);
    parsed = new URL(rewritten);
  } catch {
    return deny('invalid_url', 'Upstream URL is invalid.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return deny('invalid_url', `Upstream protocol "${parsed.protocol}" is not allowed.`);
  }

  const hostname = parsed.hostname.trim().toLowerCase();
  if (!hostname) {
    return deny('invalid_url', 'Upstream URL is missing a hostname.');
  }

  if (options.demoMode && options.allowedHosts == null) {
    return deny('demo_no_allowlist', TRUE_DEMO_REFUSAL_MESSAGE, hostname);
  }

  if (options.allowedHosts != null) {
    if (!isHostnameAllowedByPatterns(hostname, options.allowedHosts)) {
      return deny(
        'host_not_allowed',
        `Upstream host "${hostname}" is not in MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS.`,
        hostname
      );
    }
  }

  if (isBlockedPrivateOrLoopbackTarget(hostname)) {
    return deny(
      'private_or_loopback',
      `Upstream host "${hostname}" resolves to a blocked private/loopback/link-local address.`,
      hostname
    );
  }

  // IP literals already checked; skip DNS.
  if (parseIpv4(normalizeIpLiteral(hostname)) || normalizeIpLiteral(hostname).includes(':')) {
    return { allowed: true, hostname };
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dnsLookup(hostname);
  } catch (err: unknown) {
    const details = err instanceof Error ? err.message : String(err);
    return deny(
      'dns_failed',
      `DNS lookup failed for upstream host "${hostname}": ${details}`,
      hostname
    );
  }

  if (!addresses.length) {
    return deny('dns_failed', `DNS lookup returned no addresses for "${hostname}".`, hostname);
  }

  for (const { address } of addresses) {
    if (isBlockedPrivateOrLoopbackTarget(address)) {
      return deny(
        'private_or_loopback',
        `Upstream host "${hostname}" resolves to blocked address ${address}.`,
        hostname
      );
    }
  }

  return { allowed: true, hostname };
}

export function proxyUpstreamBlockedErrorMessage(result: ProxyUpstreamGuardResult): string {
  return result.message || 'Upstream proxy target was blocked.';
}

/** Startup warning when demo mode refuses all upstreams until an allow-list is set. */
export function demoModeProxyUpstreamStartupWarning(options: ProxyUpstreamGuardOptions): string | null {
  if (!options.demoMode || options.allowedHosts != null) {
    return null;
  }
  return (
    `[Server] Demo mode: ${PROXY_ALLOWED_HOSTS_ENV} unset — refusing all real upstream ` +
    'fetches via /api/proxy (mocked responses still served). ' +
    `Set ${PROXY_ALLOWED_HOSTS_ENV} or --proxy-allowed-hosts to allow selected hosts.`
  );
}
