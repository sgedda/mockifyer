import type { NextFunction, Request, Response } from 'express';
import {
  MOCKIFYER_CLIENT_ID_HEADER,
  MOCKIFYER_DEVICE_ID_HEADER,
  MOCKIFYER_INCLUDE_TRACE_BODIES_HEADER,
  MOCKIFYER_INCLUDE_TRACE_HEADER,
  MOCKIFYER_METRO_STREAM_BASE_HEADER,
  MOCKIFYER_OVERRIDE_GROUP_HEADER,
  MOCKIFYER_PARENT_REQUEST_ID_HEADER,
  MOCKIFYER_REQUEST_ID_HEADER,
} from '@sgedda/mockifyer-core';
import { normalizeCorsOrigins, type DashboardDemoOptions } from './demo-mode';

export const DASHBOARD_CORS_ALLOW_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';

/**
 * Request headers Mockifyer clients set. Browser clients (Expo web on another port)
 * send the lane headers to `/api/proxy` and `/api/date-config`; a preflight that only
 * allows `Content-Type` blocks those calls and surfaces as `TypeError: Failed to fetch`.
 */
export const DASHBOARD_CORS_ALLOW_HEADERS = [
  'Content-Type',
  MOCKIFYER_CLIENT_ID_HEADER,
  MOCKIFYER_DEVICE_ID_HEADER,
  MOCKIFYER_REQUEST_ID_HEADER,
  MOCKIFYER_PARENT_REQUEST_ID_HEADER,
  MOCKIFYER_INCLUDE_TRACE_HEADER,
  MOCKIFYER_INCLUDE_TRACE_BODIES_HEADER,
  MOCKIFYER_OVERRIDE_GROUP_HEADER,
  MOCKIFYER_METRO_STREAM_BASE_HEADER,
].join(', ');

/**
 * CORS middleware. When `corsOrigins` is empty, allows any origin (`*`) — local-dev default.
 * When set (env `MOCKIFYER_DASHBOARD_CORS_ORIGINS` or createServer config), only listed
 * Origins receive `Access-Control-Allow-Origin` (exact match).
 */
export function createDashboardCors(options?: Pick<DashboardDemoOptions, 'corsOrigins'>) {
  const allowList = normalizeCorsOrigins(options?.corsOrigins);

  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';

    if (allowList.length === 0) {
      res.header('Access-Control-Allow-Origin', '*');
    } else if (origin && allowList.includes(origin)) {
      res.header('Access-Control-Allow-Origin', origin);
      res.header('Vary', 'Origin');
    } else if (origin) {
      // Preflight / cross-origin call from a disallowed origin: no ACAO header.
      if (req.method === 'OPTIONS') {
        res.sendStatus(403);
        return;
      }
      // Non-preflight: still continue so same-origin / curl without Origin work;
      // the browser will block the response without ACAO.
      res.header('Vary', 'Origin');
    }

    res.header('Access-Control-Allow-Methods', DASHBOARD_CORS_ALLOW_METHODS);
    res.header('Access-Control-Allow-Headers', DASHBOARD_CORS_ALLOW_HEADERS);
    if (req.method === 'OPTIONS') {
      res.sendStatus(200);
      return;
    }
    next();
  };
}

/** @deprecated Prefer {@link createDashboardCors} with resolved demo/CORS options. */
export function dashboardCors(req: Request, res: Response, next: NextFunction): void {
  createDashboardCors({ corsOrigins: [] })(req, res, next);
}
