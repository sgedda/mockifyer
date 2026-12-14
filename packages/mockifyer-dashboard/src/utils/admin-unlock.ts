/**
 * Demo-mode admin unlock: session cookie + optional Bearer token.
 *
 * Unlock covers dashboard mutations only. Proxy recording stays off in demo mode
 * (visitor traffic and admin browser traffic share `/api/proxy`; there is no clean
 * per-request recording scope that would not risk writing visitor traffic).
 */

import * as crypto from 'crypto';
import type { Request, Response } from 'express';

export const ADMIN_TOKEN_ENV = 'MOCKIFYER_DASHBOARD_ADMIN_TOKEN';
export const ADMIN_SESSION_COOKIE = 'mockifyer_demo_admin';

/** Session lifetime after unlock (12 hours). */
export const ADMIN_SESSION_TTL_SEC = 60 * 60 * 12;

/** Failed unlock attempts per IP before 429. */
export const ADMIN_UNLOCK_MAX_FAILURES = 5;

/** Window for failed unlock throttling. */
export const ADMIN_UNLOCK_FAIL_WINDOW_MS = 15 * 60 * 1000;

interface AdminSessionRecord {
  expiresAt: number;
}

interface FailBucket {
  hits: number[];
}

const sessions = new Map<string, AdminSessionRecord>();
const unlockFailures = new Map<string, FailBucket>();

/**
 * Constant-time string compare. Length mismatch still runs a dummy compare.
 */
export function timingSafeEqualString(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) {
    const dummy = crypto.createHash('sha256').update(aBuf).digest();
    crypto.timingSafeEqual(dummy, dummy);
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function normalizeAdminToken(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function isRequestHttps(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0]!.trim().toLowerCase() === 'https';
  }
  if (Array.isArray(proto) && proto[0]) {
    return String(proto[0]).split(',')[0]!.trim().toLowerCase() === 'https';
  }
  return false;
}

function clientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0]!.trim();
  }
  if (Array.isArray(forwarded) && forwarded[0]) {
    return String(forwarded[0]).split(',')[0]!.trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function pruneExpiredSessions(now = Date.now()): void {
  for (const [id, record] of sessions) {
    if (record.expiresAt <= now) sessions.delete(id);
  }
}

/** Test helper: clear in-memory sessions and unlock failure buckets. */
export function resetAdminUnlockStateForTests(): void {
  sessions.clear();
  unlockFailures.clear();
}

export function isUnlockRateLimited(req: Request): boolean {
  const key = clientIp(req);
  const now = Date.now();
  const cutoff = now - ADMIN_UNLOCK_FAIL_WINDOW_MS;
  const bucket = unlockFailures.get(key);
  if (!bucket) return false;
  bucket.hits = bucket.hits.filter((t) => t > cutoff);
  return bucket.hits.length >= ADMIN_UNLOCK_MAX_FAILURES;
}

export function recordUnlockFailure(req: Request): void {
  const key = clientIp(req);
  const now = Date.now();
  const cutoff = now - ADMIN_UNLOCK_FAIL_WINDOW_MS;
  let bucket = unlockFailures.get(key);
  if (!bucket) {
    bucket = { hits: [] };
    unlockFailures.set(key, bucket);
  }
  bucket.hits = bucket.hits.filter((t) => t > cutoff);
  bucket.hits.push(now);
}

export function clearUnlockFailures(req: Request): void {
  unlockFailures.delete(clientIp(req));
}

export function createAdminSession(): { sessionId: string; maxAgeSec: number } {
  pruneExpiredSessions();
  const sessionId = crypto.randomBytes(32).toString('base64url');
  const maxAgeSec = ADMIN_SESSION_TTL_SEC;
  sessions.set(sessionId, { expiresAt: Date.now() + maxAgeSec * 1000 });
  return { sessionId, maxAgeSec };
}

export function destroyAdminSession(sessionId: string | null | undefined): void {
  if (!sessionId) return;
  sessions.delete(sessionId);
}

export function isValidAdminSession(sessionId: string | null | undefined): boolean {
  if (!sessionId) return false;
  pruneExpiredSessions();
  const record = sessions.get(sessionId);
  if (!record) return false;
  if (record.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return false;
  }
  return true;
}

export function readAdminSessionId(req: Request): string | null {
  const cookies = parseCookieHeader(
    typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined
  );
  const value = cookies[ADMIN_SESSION_COOKIE];
  return value && value.trim() ? value.trim() : null;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^\s*Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1] ?? null;
}

/**
 * True when the request carries a valid admin session cookie or a Bearer token
 * matching the configured admin token.
 */
export function isAdminAuthorized(req: Request, adminToken: string | null | undefined): boolean {
  const expected = normalizeAdminToken(adminToken);
  if (!expected) return false;

  const bearer = extractBearerToken(req);
  if (bearer != null && timingSafeEqualString(bearer, expected)) {
    return true;
  }

  return isValidAdminSession(readAdminSessionId(req));
}

export function buildAdminSessionCookie(
  sessionId: string,
  maxAgeSec: number,
  secure: boolean
): string {
  const parts = [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(sessionId)}`,
    'Path=/',
    `Max-Age=${Math.max(1, Math.floor(maxAgeSec))}`,
    'HttpOnly',
    'SameSite=Strict',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearedAdminSessionCookie(secure: boolean): string {
  const parts = [
    `${ADMIN_SESSION_COOKIE}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    'SameSite=Strict',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function setAdminSessionCookie(
  res: Response,
  sessionId: string,
  maxAgeSec: number,
  secure: boolean
): void {
  res.append('Set-Cookie', buildAdminSessionCookie(sessionId, maxAgeSec, secure));
}

export function clearAdminSessionCookie(res: Response, secure: boolean): void {
  res.append('Set-Cookie', buildClearedAdminSessionCookie(secure));
}

/** Mount-relative path for unlock/lock (always reachable when admin token is set). */
export function isAdminAuthRoute(method: string, path: string): boolean {
  const m = method.toUpperCase();
  const normalized = path.replace(/\/+$/, '') || '/';
  if (m === 'POST' && (normalized === '/api/admin/unlock' || normalized === '/api/admin/lock')) {
    return true;
  }
  if (m === 'GET' && normalized === '/api/admin/status') {
    return true;
  }
  return false;
}
