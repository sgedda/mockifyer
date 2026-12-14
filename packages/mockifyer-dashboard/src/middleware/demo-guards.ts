import type { NextFunction, Request, Response } from 'express';
import {
  DEMO_MODE_BLOCKED_MESSAGE,
  isDemoModeAllowedMutation,
  type DashboardDemoOptions,
} from '../utils/demo-mode';

/**
 * Blocks dangerous mutating dashboard APIs when demo mode is enabled.
 * Mock/scenario edits (and related catalog APIs) are allowed; proxy recording
 * stays off via the proxy handler, not this guard.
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

    const pathOnly = (req.originalUrl || req.url || '').split('?')[0] || '';
    const apiIndex = pathOnly.indexOf('/api/');
    const relative = apiIndex >= 0 ? pathOnly.slice(apiIndex) : pathOnly;

    if (isDemoModeAllowedMutation(method, relative)) {
      next();
      return;
    }

    res.status(403).json({
      error: 'Forbidden in demo mode',
      details: DEMO_MODE_BLOCKED_MESSAGE,
    });
  };
}
