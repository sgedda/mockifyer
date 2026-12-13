import type { NextFunction, Request, Response } from 'express';
import {
  DEMO_MODE_READONLY_MESSAGE,
  isDemoModeAllowedMutation,
  type DashboardDemoOptions,
} from '../utils/demo-mode';

/**
 * Blocks mutating dashboard APIs when demo mode is enabled, except lane scenario/date
 * and app-facing proxy / network-events ingest.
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

    res.status(403).json({
      error: 'Forbidden in demo mode',
      details: DEMO_MODE_READONLY_MESSAGE,
    });
  };
}
