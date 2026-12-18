import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import {
  getCurrentScenario,
  getScenarioFolderPath,
  listScenarios,
  isScenarioLockedFs,
  resolveExplicitDateManipulation,
  dateManipulationHasEffect,
  isScratchScenario,
  MOCKIFYER_CLIENT_ID_HEADER,
} from '@sgedda/mockifyer-core';
import { getDashboardContext } from '../utils/dashboard-context';
import { createDashboardMockStore } from '../utils/create-dashboard-mock-store';
import { isCentralizedDashboardProvider } from '../utils/dashboard-provider';
import { RedisMockStore } from '../utils/redis-mock-store';

const router = express.Router();

const DATE_CONFIG_FILENAME = 'date-config.json';

/** HTTP 423 when scenario is locked — date manipulation writes are forbidden. */
const SCENARIO_DATE_LOCKED_MESSAGE = 'Scenario is locked; date settings cannot be changed.';

function sanitizeScenarioCandidate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const sanitized = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (sanitized !== trimmed) return null;
  return sanitized;
}

async function resolveScenarioForRoute(
  mockDataPath: string,
  provider: 'filesystem' | 'sqlite' | 'redis',
  raw: string | undefined | null,
  redisStore: RedisMockStore | null
): Promise<string> {
  if (raw && typeof raw === 'string' && raw.trim()) {
    const s = sanitizeScenarioCandidate(raw);
    if (!s) {
      return isCentralizedDashboardProvider(provider) && redisStore
        ? redisStore.getActiveScenario()
        : getCurrentScenario(mockDataPath);
    }
    if (isCentralizedDashboardProvider(provider)) {
      return s;
    }
    const scenarios = listScenarios(mockDataPath);
    if (scenarios.includes(s)) return s;
    return getCurrentScenario(mockDataPath);
  }
  if (isCentralizedDashboardProvider(provider) && redisStore) {
    return redisStore.getActiveScenario();
  }
  return getCurrentScenario(mockDataPath);
}

function getDateConfigPathForScenario(mockDataPath: string, scenario: string): string {
  const folder = getScenarioFolderPath(mockDataPath, scenario);
  return path.join(folder, DATE_CONFIG_FILENAME);
}

function resolveRequestClientId(req: Request): string | undefined {
  const fromQuery = typeof req.query.clientId === 'string' ? req.query.clientId.trim() : '';
  if (fromQuery) {
    return fromQuery;
  }
  const fromHeader = req.header(MOCKIFYER_CLIENT_ID_HEADER);
  if (typeof fromHeader === 'string' && fromHeader.trim()) {
    return fromHeader.trim();
  }
  return undefined;
}

function queryFlagEnabled(value: unknown): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') {
    return false;
  }
  return /^(1|true|yes)$/i.test(raw.trim());
}

/**
 * Scenario name from `?scenario=` when the caller set `explicitScenario=1`
 * (date poll for `proxy.scenario` / a launch scenario). Invalid names are ignored
 * so a query value cannot select a path outside the mock-data root.
 */
function resolveExplicitDateScenarioQuery(req: Request): string | null {
  if (!queryFlagEnabled(req.query.explicitScenario)) {
    return null;
  }
  const raw = req.query.scenario;
  const scenario = Array.isArray(raw) ? raw[0] : raw;
  if (typeof scenario !== 'string') {
    return null;
  }
  return sanitizeScenarioCandidate(scenario);
}

function computeCurrentDate(dateManipulation: {
  fixedDate?: string | null;
  offset?: number;
  timezone?: string;
} | null): Date {
  if (!dateManipulation) {
    return new Date();
  }
  if (dateManipulation.fixedDate) {
    return new Date(dateManipulation.fixedDate);
  }
  if (dateManipulation.offset !== undefined && dateManipulation.offset !== null) {
    return new Date(Date.now() + dateManipulation.offset);
  }
  if (dateManipulation.timezone) {
    const date = new Date();
    try {
      return new Date(date.toLocaleString('en-US', { timeZone: dateManipulation.timezone }));
    } catch {
      return new Date();
    }
  }
  return new Date();
}

function loadMergedDateConfig(mockDataPath: string, scenario: string): {
  dateManipulation: Record<string, unknown> | null;
  source: 'scenario' | 'legacy' | 'none';
} {
  const scenarioPath = getDateConfigPathForScenario(mockDataPath, scenario);
  if (fs.existsSync(scenarioPath)) {
    try {
      const fileContent = fs.readFileSync(scenarioPath, 'utf-8');
      const config = JSON.parse(fileContent);
      const dm = config.dateManipulation ?? null;
      return { dateManipulation: dm, source: 'scenario' };
    } catch {
      return { dateManipulation: null, source: 'none' };
    }
  }

  const legacyPath = path.join(mockDataPath, DATE_CONFIG_FILENAME);
  if (fs.existsSync(legacyPath)) {
    try {
      const fileContent = fs.readFileSync(legacyPath, 'utf-8');
      const config = JSON.parse(fileContent);
      const dm = config.dateManipulation ?? null;
      return { dateManipulation: dm, source: 'legacy' };
    } catch {
      return { dateManipulation: null, source: 'none' };
    }
  }

  return { dateManipulation: null, source: 'none' };
}

function openCentralStore(
  mockDataPath: string,
  config: import('../utils/dashboard-context').DashboardContextConfig
): RedisMockStore {
  return createDashboardMockStore(config, mockDataPath);
}

// Get current date config (per scenario; optional ?scenario=)
router.get('/', async (req: Request, res: Response) => {
  try {
    const { mockDataPath, config } = getDashboardContext(req);
    const scenarioParam = typeof req.query.scenario === 'string' ? req.query.scenario : undefined;

    if (isCentralizedDashboardProvider(config.provider)) {
      const store = openCentralStore(mockDataPath, config);
      try {
        const clientId = resolveRequestClientId(req);
        // Prefer clientId (lane) over an implicit ?scenario= (web used to send scenario=default)
        // so that value cannot pin Date Config away from the lane mapping.
        // explicitScenario=1 is the date-poll signal for proxy.scenario / a launch scenario:
        // load that scenario's Date Config (lane date still overlays when set).
        // Dashboard UI that edits a scenario without a lane still uses ?scenario= alone.
        const explicitScenarioName = resolveExplicitDateScenarioQuery(req);
        const scenario =
          clientId && !explicitScenarioName
            ? await store.getResolvedScenario(undefined, clientId)
            : explicitScenarioName
              ? explicitScenarioName
              : await resolveScenarioForRoute(mockDataPath, config.provider, scenarioParam, store);
        const redisDoc = await store.getDateConfig(scenario);
        const laneDateDoc = clientId
          ? await store.getLaneDateConfig(clientId).catch(() => null)
          : null;
        const resolvedManipulation = resolveExplicitDateManipulation({
          laneManipulation: laneDateDoc?.dateManipulation ?? null,
          scenarioDateDoc: redisDoc,
          scenario,
        });
        const currentDate = computeCurrentDate(resolvedManipulation as Record<string, unknown> | null);
        const configSource = isScratchScenario(scenario)
          ? ('none' as const)
          : dateManipulationHasEffect(laneDateDoc?.dateManipulation ?? null)
            ? ('lane' as const)
            : redisDoc !== null
              ? ('redis' as const)
              : ('none' as const);
        return res.json({
          dateManipulation: resolvedManipulation,
          currentDate: currentDate.toISOString(),
          scenario,
          currentScenario: await store.getActiveScenario(),
          configSource,
          storage: 'redis' as const,
          redisKey: store.dateConfigRedisKey(scenario),
          ...(clientId ? { clientId } : {}),
        });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenario = await resolveScenarioForRoute(mockDataPath, config.provider, scenarioParam, null);
    const { dateManipulation, source } = loadMergedDateConfig(mockDataPath, scenario);
    const currentDate = computeCurrentDate(dateManipulation as Record<string, unknown> | null);

    res.json({
      dateManipulation,
      currentDate: currentDate.toISOString(),
      scenario,
      currentScenario: getCurrentScenario(mockDataPath),
      configSource: source,
      storage: 'filesystem' as const,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[DateConfigRoute] GET - Error:', error);
    res.status(500).json({ error: 'Failed to read date config', details: message });
  }
});

// Update date config for a scenario (body.scenario optional; defaults to active)
router.post('/', async (req: Request, res: Response) => {
  try {
    const { fixedDate, offset, timezone, scenario: bodyScenario } = req.body as {
      fixedDate?: string | null;
      offset?: number | null;
      timezone?: string | null;
      scenario?: string | null;
    };
    const { mockDataPath, config } = getDashboardContext(req);

    if (fixedDate !== undefined && fixedDate !== null && fixedDate !== '') {
      const testDate = new Date(fixedDate);
      if (isNaN(testDate.getTime())) {
        return res.status(400).json({
          error: 'Invalid date format. Use ISO 8601 format (e.g., 2024-12-25T00:00:00.000Z)',
        });
      }
    }

    if (offset !== undefined && offset !== null && typeof offset !== 'number') {
      return res.status(400).json({ error: 'Offset must be a number (milliseconds)' });
    }

    const dateManipulation: Record<string, unknown> = {};

    if (fixedDate !== undefined && fixedDate !== null && fixedDate !== '') {
      dateManipulation.fixedDate = fixedDate;
    } else if (offset !== undefined && offset !== null && offset !== 0) {
      // offset === 0 is the same as "no offset" — treat as clear so we do not persist a no-op override
      dateManipulation.offset = offset;
    } else {
      dateManipulation.fixedDate = null;
      dateManipulation.offset = undefined;
    }

    if (timezone !== undefined && timezone !== null && timezone !== '') {
      dateManipulation.timezone = timezone;
    }

    const noManipulation =
      !dateManipulation.fixedDate &&
      dateManipulation.offset === undefined &&
      !dateManipulation.timezone;

    if (isCentralizedDashboardProvider(config.provider)) {
      const store = openCentralStore(mockDataPath, config);
      try {
        const scenario = await resolveScenarioForRoute(mockDataPath, config.provider, bodyScenario ?? undefined, store);

        if (await store.isScenarioLocked(scenario)) {
          return res.status(423).json({ error: SCENARIO_DATE_LOCKED_MESSAGE });
        }

        if (noManipulation) {
          // Keep an explicit empty Redis document so GET does not fall through to legacy root date-config.json.
          const clearedAt = new Date().toISOString();
          await store.setDateConfig(scenario, {
            dateManipulation: {},
            updatedAt: clearedAt,
          });
          const scenarioFsPath = getDateConfigPathForScenario(mockDataPath, scenario);
          if (fs.existsSync(scenarioFsPath)) {
            fs.unlinkSync(scenarioFsPath);
          }
          return res.json({
            success: true,
            message:
              'Date manipulation cleared for this scenario (empty override stored in Redis). Legacy root date-config.json is ignored while this scenario key exists.',
            dateManipulation: {},
            currentDate: computeCurrentDate({}).toISOString(),
            scenario,
            currentScenario: await store.getActiveScenario(),
            configSource: 'redis' as const,
            storage: 'redis' as const,
            redisKey: store.dateConfigRedisKey(scenario),
          });
        }

        const payload = {
          dateManipulation,
          updatedAt: new Date().toISOString(),
        };
        await store.setDateConfig(scenario, payload);

        const currentDate = computeCurrentDate(dateManipulation as Record<string, unknown> | null);

        console.log(`[DateConfigRoute] Updated Redis date config for scenario "${scenario}":`, dateManipulation);

        return res.json({
          success: true,
          message: 'Date manipulation updated successfully',
          dateManipulation,
          currentDate: currentDate.toISOString(),
          scenario,
          currentScenario: await store.getActiveScenario(),
          configSource: 'redis' as const,
          storage: 'redis' as const,
          redisKey: store.dateConfigRedisKey(scenario),
        });
      } finally {
        await store.close().catch(() => undefined);
      }
    }

    const scenario = await resolveScenarioForRoute(mockDataPath, config.provider, bodyScenario ?? undefined, null);

    if (isScenarioLockedFs(mockDataPath, scenario)) {
      return res.status(423).json({ error: SCENARIO_DATE_LOCKED_MESSAGE });
    }

    const scenarioFolder = getScenarioFolderPath(mockDataPath, scenario);
    const configPath = path.join(scenarioFolder, DATE_CONFIG_FILENAME);

    if (!fs.existsSync(mockDataPath)) {
      fs.mkdirSync(mockDataPath, { recursive: true });
    }
    if (!fs.existsSync(scenarioFolder)) {
      fs.mkdirSync(scenarioFolder, { recursive: true });
    }

    if (noManipulation) {
      // Write an explicit empty scenario file so load does not fall back to legacy root date-config.json.
      const clearedPayload = {
        dateManipulation: {} as Record<string, unknown>,
        updatedAt: new Date().toISOString(),
      };
      fs.writeFileSync(configPath, JSON.stringify(clearedPayload, null, 2), 'utf-8');
      return res.json({
        success: true,
        message: 'Date manipulation cleared for scenario (empty override saved; legacy root no longer applies for this scenario).',
        dateManipulation: {},
        currentDate: computeCurrentDate({}).toISOString(),
        scenario,
        currentScenario: getCurrentScenario(mockDataPath),
        configSource: 'scenario' as const,
        storage: 'filesystem' as const,
      });
    }

    const payloadFs = {
      dateManipulation,
      updatedAt: new Date().toISOString(),
    };

    fs.writeFileSync(configPath, JSON.stringify(payloadFs, null, 2), 'utf-8');

    const currentDate = computeCurrentDate(dateManipulation as Record<string, unknown> | null);

    console.log(`[DateConfigRoute] Updated date config for scenario "${scenario}":`, dateManipulation);

    res.json({
      success: true,
      message: 'Date manipulation updated successfully',
      dateManipulation,
      currentDate: currentDate.toISOString(),
      scenario,
      currentScenario: getCurrentScenario(mockDataPath),
      configSource: 'scenario' as const,
      storage: 'filesystem' as const,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[DateConfigRoute] Update - Error:', error);
    res.status(500).json({ error: 'Failed to update date config', details: message });
  }
});

export const dateConfigRouter = router;
