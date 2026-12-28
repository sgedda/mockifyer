import express, { Request, Response } from 'express';
import { getCurrentScenario, parseScenarioName } from '@sgedda/mockifyer-core';
import {
  checkDrift,
  loadDriftHistory,
  acceptDrift,
  acceptAllWarnings,
  snoozeEndpoint,
  addIgnoreField,
} from '@sgedda/mockifyer-core/utils/drift';
import type {
  DriftHistoryReport,
  DriftCheckOptions,
} from '@sgedda/mockifyer-core/utils/drift';
import { getDashboardContext } from '../utils/dashboard-context';
import { createDashboardMockStore } from '../utils/create-dashboard-mock-store';
import { isCentralizedDashboardProvider } from '../utils/dashboard-provider';
import {
  SCENARIO_MOCK_LOCKED_MESSAGE,
  isFilesystemScenarioWriteBlocked,
  isRedisScenarioWriteBlocked,
} from '../utils/scenario-write-guard';
import * as fs from 'fs';
import * as path from 'path';

const router = express.Router();

function invalidScenarioResponse(res: Response, raw: string): null {
  res.status(400).json({
    error: `Invalid scenario name: "${raw}". Use only letters, numbers, hyphens, and underscores.`,
  });
  return null;
}

/**
 * Scenario from `?scenario=` or the JSON body, then the active scenario.
 * Sends 400 and returns null when the name is not a single safe path segment.
 */
function resolveScenario(req: Request, res: Response, mockDataPath: string): string | null {
  const queryScenario = req.query.scenario;
  if (queryScenario !== undefined && queryScenario !== '') {
    if (typeof queryScenario !== 'string') {
      res.status(400).json({ error: 'Scenario name must be a string' });
      return null;
    }
    const trimmed = queryScenario.trim();
    if (trimmed) {
      const parsed = parseScenarioName(trimmed);
      return parsed ?? invalidScenarioResponse(res, trimmed);
    }
  }

  const bodyScenario = req.body?.scenario;
  if (bodyScenario !== undefined && bodyScenario !== null && bodyScenario !== '') {
    if (typeof bodyScenario !== 'string') {
      res.status(400).json({ error: 'Scenario name must be a string' });
      return null;
    }
    const trimmed = bodyScenario.trim();
    if (trimmed) {
      const parsed = parseScenarioName(trimmed);
      return parsed ?? invalidScenarioResponse(res, trimmed);
    }
  }

  const current = getCurrentScenario(mockDataPath);
  const parsedCurrent = parseScenarioName(current);
  return parsedCurrent ?? invalidScenarioResponse(res, current);
}

/**
 * Drift accept rewrites mock files. Honour the same scenario lock as mock PUT/DELETE.
 * Returns true when a 423 response was already sent.
 */
async function rejectIfScenarioLocked(
  req: Request,
  res: Response,
  mockDataPath: string,
  scenario: string
): Promise<boolean> {
  const { config } = getDashboardContext(req);
  if (isCentralizedDashboardProvider(config.provider)) {
    const store = createDashboardMockStore(config, mockDataPath);
    try {
      if (await isRedisScenarioWriteBlocked(store, scenario)) {
        res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
        return true;
      }
    } finally {
      await store.close().catch(() => undefined);
    }
    return false;
  }
  if (isFilesystemScenarioWriteBlocked(mockDataPath, scenario)) {
    res.status(423).json({ error: SCENARIO_MOCK_LOCKED_MESSAGE });
    return true;
  }
  return false;
}

/**
 * GET /drift/latest — Get the latest drift report for a scenario
 */
router.get('/latest', async (req: Request, res: Response) => {
  try {
    const { mockDataPath } = getDashboardContext(req);
    const scenario = resolveScenario(req, res, mockDataPath);
    if (!scenario) return;

    const history = loadDriftHistory(mockDataPath, scenario);

    if (!history) {
      return res.json({
        scenario,
        found: false,
        message: 'No drift report found. Run drift check first.',
      });
    }

    return res.json({
      scenario,
      found: true,
      report: history,
    });
  } catch (error: unknown) {
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load drift report',
    });
  }
});

/**
 * GET /drift/history — Get all drift history reports for a scenario
 */
router.get('/history', async (req: Request, res: Response) => {
  try {
    const { mockDataPath } = getDashboardContext(req);
    const scenario = resolveScenario(req, res, mockDataPath);
    if (!scenario) return;

    const driftDir = path.join(mockDataPath, scenario, '.drift');

    if (!fs.existsSync(driftDir)) {
      return res.json({
        scenario,
        reports: [],
      });
    }

    const files = fs.readdirSync(driftDir)
      .filter((f) => f.endsWith('.json') && f !== 'latest.json')
      .map((f) => {
        const filePath = path.join(driftDir, f);
        const content = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        return {
          timestamp: content.timestamp,
          breakingDriftCount: content.breakingDriftCount,
          warningOnlyCount: content.warningOnlyCount,
          totalMocks: content.totalMocks,
        };
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    return res.json({
      scenario,
      reports: files,
    });
  } catch (error: unknown) {
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load drift history',
    });
  }
});

/**
 * POST /drift/check — Run drift check now (GET-only, against configured base URL)
 */
router.post('/check', async (req: Request, res: Response) => {
  try {
    const { mockDataPath } = getDashboardContext(req);
    const scenario = resolveScenario(req, res, mockDataPath);
    if (!scenario) return;

    const driftOptions: DriftCheckOptions = {
      allowUnsafeMethods: false,
      concurrency: 5,
      timeoutMs: 10000,
    };

    const report = await checkDrift({
      scenario,
      mockDataPath,
      driftOptions,
    });

    return res.json({
      success: true,
      report,
    });
  } catch (error: unknown) {
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to run drift check',
    });
  }
});

/**
 * POST /drift/accept — Accept drift for one endpoint
 */
router.post('/accept', async (req: Request, res: Response) => {
  try {
    const { mockDataPath } = getDashboardContext(req);
    const scenario = resolveScenario(req, res, mockDataPath);
    if (!scenario) return;
    const { method, path: urlPath } = req.body;

    if (!method || !urlPath) {
      return res.status(400).json({
        error: 'Missing required fields: method and path',
      });
    }

    if (await rejectIfScenarioLocked(req, res, mockDataPath, scenario)) return;

    const result = await acceptDrift({
      method,
      path: urlPath,
      mockDataPath,
      scenario,
      driftOptions: {
        allowUnsafeMethods: false,
      },
    });

    return res.json(result);
  } catch (error: unknown) {
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to accept drift',
    });
  }
});

/**
 * POST /drift/accept-all-warnings — Accept all endpoints with warnings only
 */
router.post('/accept-all-warnings', async (req: Request, res: Response) => {
  try {
    const { mockDataPath } = getDashboardContext(req);
    const scenario = resolveScenario(req, res, mockDataPath);
    if (!scenario) return;

    if (await rejectIfScenarioLocked(req, res, mockDataPath, scenario)) return;

    const result = await acceptAllWarnings({
      mockDataPath,
      scenario,
      driftOptions: {
        allowUnsafeMethods: false,
      },
    });

    return res.json(result);
  } catch (error: unknown) {
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to accept warnings',
    });
  }
});

/**
 * POST /drift/snooze — Snooze an endpoint for N days
 */
router.post('/snooze', async (req: Request, res: Response) => {
  try {
    const { mockDataPath } = getDashboardContext(req);
    const scenario = resolveScenario(req, res, mockDataPath);
    if (!scenario) return;
    const { method, path: urlPath, days = 7 } = req.body;

    if (!method || !urlPath) {
      return res.status(400).json({
        error: 'Missing required fields: method and path',
      });
    }

    const result = await snoozeEndpoint({
      method,
      path: urlPath,
      days,
      mockDataPath,
      scenario,
    });

    return res.json(result);
  } catch (error: unknown) {
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to snooze endpoint',
    });
  }
});

/**
 * POST /drift/ignore-field — Add ignore path for a specific endpoint
 */
router.post('/ignore-field', async (req: Request, res: Response) => {
  try {
    const { config } = getDashboardContext(req);
    const { endpoint, jsonPath } = req.body;

    if (!endpoint || !jsonPath) {
      return res.status(400).json({
        error: 'Missing required fields: endpoint and jsonPath',
      });
    }

    const configPath = config.driftConfigPath || path.join(process.cwd(), 'mockifyer.drift.json');

    const result = await addIgnoreField({
      endpoint,
      jsonPath,
      configPath,
    });

    return res.json(result);
  } catch (error: unknown) {
    return res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to add ignore field',
    });
  }
});

export default router;
