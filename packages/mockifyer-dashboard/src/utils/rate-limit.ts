import type { NextFunction, Request, Response } from 'express';

interface Bucket {
  /** Timestamps (ms) of requests in the current window. */
  hits: number[];
}

/**
 * Simple in-memory sliding-window rate limiter (per process).
 * Suitable for a single-instance hosted demo dashboard — not a cluster-safe quota.
 */
export function createDashboardRateLimiter(options: {
  /** Max requests per IP per window. `0` disables. */
  rpm: number;
  /** Window length in ms (default 60s). */
  windowMs?: number;
  /** Skip rate limiting for this predicate (e.g. health). */
  skip?: (req: Request) => boolean;
}): (req: Request, res: Response, next: NextFunction) => void {
  const windowMs = options.windowMs ?? 60_000;
  const rpm = Math.max(0, Math.floor(options.rpm));
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (rpm <= 0 || options.skip?.(req)) {
      next();
      return;
    }

    const key = clientKey(req);
    const now = Date.now();
    const cutoff = now - windowMs;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { hits: [] };
      buckets.set(key, bucket);
    }
    bucket.hits = bucket.hits.filter((t) => t > cutoff);

    if (bucket.hits.length >= rpm) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil(((bucket.hits[0] ?? now) + windowMs - now) / 1000)
      );
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many requests',
        details: `Rate limit ${rpm}/min exceeded`,
        retryAfterSec,
      });
      return;
    }

    bucket.hits.push(now);
    next();
  };
}

function clientKey(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0]!.trim();
  }
  if (Array.isArray(forwarded) && forwarded[0]) {
    return String(forwarded[0]).split(',')[0]!.trim();
  }
  return req.socket.remoteAddress || 'unknown';
}
