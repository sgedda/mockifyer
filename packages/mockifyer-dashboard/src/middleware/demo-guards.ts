import type { NextFunction, Request, Response } from 'express';
import {
  DEMO_MODE_BLOCKED_MESSAGE,
  isDemoModeAllowedMutation,
  resolveDashboardDemoOptions,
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

    res.status(403).json(demoModeForbiddenBody());
  };
}

/** 403 body for demo-mode blocks. Shared by the guard and upstream-fetch handlers. */
export function demoModeForbiddenBody(): { error: string; details: string } {
  return {
    error: 'Forbidden in demo mode',
    details: DEMO_MODE_BLOCKED_MESSAGE,
  };
}

/**
 * Stop a handler that would fetch upstream when demo mode is on.
 * Returns true when the response has already been sent.
 */
export function rejectDemoModeUpstreamFetch(
  config: { demoMode?: boolean } | undefined,
  res: Response
): boolean {
  if (!resolveDashboardDemoOptions(config).demoMode) {
    return false;
  }
  res.status(403).json(demoModeForbiddenBody());
  return true;
}
