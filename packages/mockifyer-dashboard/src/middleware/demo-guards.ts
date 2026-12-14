import type { NextFunction, Request, Response } from 'express';
import {
  isAdminAuthRoute,
  isAdminAuthorized,
  normalizeAdminToken,
} from '../utils/admin-unlock';
import {
  DEMO_MODE_READONLY_MESSAGE,
  isDemoModeAllowedMutation,
  type DashboardDemoOptions,
} from '../utils/demo-mode';

/**
 * Blocks mutating dashboard APIs when demo mode is enabled, except lane scenario/date,
 * app-facing proxy / network-events ingest, admin unlock/lock routes, and requests
 * authorized with a valid admin session cookie or Bearer token.
 *
 * Admin unlock does **not** enable proxy recording — that stays off for all traffic
 * while demo mode is on.
 */
export function createDemoModeGuard(options: DashboardDemoOptions) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!options.demoMode) {
      next();
      return;
    }

    const method = req.method || 'GET';
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      next();
      return;
    }

    // Express may mount the dashboard under a prefix; use originalUrl path only.
    const pathOnly = (req.originalUrl || req.url || '').split('?')[0] || '';
    // Strip optional mount prefix before /api
    const apiIndex = pathOnly.indexOf('/api/');
    const relative = apiIndex >= 0 ? pathOnly.slice(apiIndex) : pathOnly;

    if (isDemoModeAllowedMutation(method, relative)) {
      next();
      return;
    }

    // Unlock/lock/status handlers decide availability (404 when token unset).
    if (isAdminAuthRoute(method, relative)) {
      next();
      return;
    }

    const adminToken = normalizeAdminToken(options.adminToken);
    if (adminToken && isAdminAuthorized(req, adminToken)) {
      next();
      return;
    }

    res.status(403).json({
      error: 'Forbidden in demo mode',
      details: DEMO_MODE_READONLY_MESSAGE,
    });
  };
}
