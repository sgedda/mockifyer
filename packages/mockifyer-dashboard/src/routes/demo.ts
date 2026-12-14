import express, { Request, Response } from 'express';
import type { DemoBaselineSnapshot } from '../utils/demo-baseline';
import { restoreDemoBaseline } from '../utils/demo-baseline';
import { getDashboardContext } from '../utils/dashboard-context';
import { resolveDashboardDemoOptions } from '../utils/demo-mode';

const router = express.Router();

/**
 * POST /api/demo/reset — restore the startup mock-data snapshot (demo mode only).
 * No automatic / timed reset; callers must invoke this explicitly.
 */
router.post('/reset', async (req: Request, res: Response) => {
  const { config } = getDashboardContext(req);
  const demo = resolveDashboardDemoOptions(config);

  if (!demo.demoMode) {
    return res.status(404).json({
      error: 'Demo reset is not available',
      details: 'Reset is only available when MOCKIFYER_DASHBOARD_DEMO_MODE is enabled.',
    });
  }

  const snapshot = req.app.locals.demoBaseline as DemoBaselineSnapshot | undefined;
  if (!snapshot) {
    return res.status(503).json({
      error: 'Demo baseline unavailable',
      details: 'No startup snapshot was captured for this process.',
    });
  }

  try {
    const result = await restoreDemoBaseline(snapshot);
    return res.json({
      ok: true,
      message: 'Demo data restored to the startup baseline.',
      scenario: result.scenario,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return res.status(500).json({
      error: 'Failed to reset demo data',
      details: message,
    });
  }
});

export const demoRouter = router;
