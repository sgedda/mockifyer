import express, { Request, Response } from 'express';
import { getDashboardContext } from '../utils/dashboard-context';
import { resolveDashboardDemoOptions } from '../utils/demo-mode';
import {
  clearAdminSessionCookie,
  clearUnlockFailures,
  createAdminSession,
  destroyAdminSession,
  isAdminAuthorized,
  isRequestHttps,
  isUnlockRateLimited,
  normalizeAdminToken,
  readAdminSessionId,
  recordUnlockFailure,
  setAdminSessionCookie,
  timingSafeEqualString,
} from '../utils/admin-unlock';

const router = express.Router();

function adminAvailability(req: Request): {
  demoMode: boolean;
  adminToken: string | null;
  available: boolean;
  unlocked: boolean;
} {
  const { config } = getDashboardContext(req);
  const demo = resolveDashboardDemoOptions(config);
  const adminToken = normalizeAdminToken(demo.adminToken ?? config.adminToken);
  const available = demo.demoMode === true && adminToken != null;
  const unlocked = available && isAdminAuthorized(req, adminToken);
  return { demoMode: demo.demoMode, adminToken, available, unlocked };
}

/**
 * GET /api/admin/status — booleans only (never the token).
 */
router.get('/status', (req: Request, res: Response) => {
  const { available, unlocked, demoMode } = adminAvailability(req);
  return res.json({
    demoMode,
    adminUnlockAvailable: available,
    adminUnlocked: unlocked,
  });
});

/**
 * POST /api/admin/unlock — body `{ token }` sets HttpOnly session cookie.
 * Scripts may instead send `Authorization: Bearer <token>` on mutating APIs
 * without calling unlock.
 */
router.post('/unlock', (req: Request, res: Response) => {
  const { demoMode, adminToken, available } = adminAvailability(req);

  if (!demoMode) {
    return res.status(400).json({
      error: 'Demo mode is not enabled',
      details: 'Admin unlock is only available when demo mode is on.',
    });
  }

  if (!available || !adminToken) {
    return res.status(404).json({
      error: 'Admin unlock is not configured',
      details: 'Set MOCKIFYER_DASHBOARD_ADMIN_TOKEN to enable unlock.',
    });
  }

  if (isUnlockRateLimited(req)) {
    res.setHeader('Retry-After', '900');
    return res.status(429).json({
      error: 'Too many unlock attempts',
      details: 'Wait before trying again.',
    });
  }

  const bodyToken =
    req.body && typeof req.body === 'object' && typeof (req.body as { token?: unknown }).token === 'string'
      ? String((req.body as { token: string }).token)
      : '';

  if (!timingSafeEqualString(bodyToken, adminToken)) {
    recordUnlockFailure(req);
    return res.status(401).json({
      error: 'Invalid admin token',
    });
  }

  clearUnlockFailures(req);
  destroyAdminSession(readAdminSessionId(req));
  const { sessionId, maxAgeSec } = createAdminSession();
  const secure = isRequestHttps(req);
  setAdminSessionCookie(res, sessionId, maxAgeSec, secure);

  return res.json({
    unlocked: true,
    expiresInSec: maxAgeSec,
  });
});

/**
 * POST /api/admin/lock — clears the admin session cookie.
 */
router.post('/lock', (req: Request, res: Response) => {
  const { demoMode, available } = adminAvailability(req);
  const secure = isRequestHttps(req);
  destroyAdminSession(readAdminSessionId(req));
  clearAdminSessionCookie(res, secure);

  if (!demoMode || !available) {
    return res.json({ unlocked: false });
  }

  return res.json({ unlocked: false });
});

export const adminRouter = router;
