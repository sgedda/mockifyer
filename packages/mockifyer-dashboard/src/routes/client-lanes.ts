import express, { Request, Response } from 'express';
import { getScenarioFolderPath, OVERRIDE_GROUP_ID_PATTERN } from '@sgedda/mockifyer-core';
import { getDashboardContext } from '../utils/dashboard-context';
import { createDashboardMockStore } from '../utils/create-dashboard-mock-store';
import { isCentralizedDashboardProvider } from '../utils/dashboard-provider';
import { buildClientConnectionRows } from '../utils/client-connections';
import { readMergedOverrideGroup } from '../utils/override-group-persist';

const router = express.Router();

router.get('/', async (req: Request, res: Response) => {
  try {
    const { mockDataPath, config } = getDashboardContext(req);
    if (!isCentralizedDashboardProvider(config.provider)) {
      return res.json({
        enabled: false,
        reason: "Client lanes are only available when the dashboard provider is 'redis' or 'sqlite'.",
        lanes: [],
        discoveredLanes: [],
        connections: [],
        globalScenario: null,
      });
    }

    const store = createDashboardMockStore(config, mockDataPath);
    try {
      const lanes = await store.listClientLanes();
      const lanesWithDevices = await Promise.all(
        lanes.map(async (lane) => {
          const devices = await store.listLaneDevices(lane.clientId, 10).catch(() => []);
          const deviceCount = await store.countLaneDevices(lane.clientId).catch(() => 0);
          const laneEffective = await store.readLaneLastResolved(lane.clientId).catch(() => null);
          return {
            ...lane,
            lastSeenResolved: laneEffective
              ? {
                  scenario: laneEffective.lastEffectiveScenario,
                  lastSeenAt: laneEffective.lastSeenAt,
                  resolutionSource: laneEffective.resolutionSource,
                  clientBodyScenarioOverride: laneEffective.clientBodyScenarioOverride,
                }
              : null,
            devices: {
              count: deviceCount,
              recent: await Promise.all(
                devices.map(async (d) => {
                  const de = await store.readDeviceLastResolved(lane.clientId, d.deviceId).catch(() => null);
                  return {
                    deviceId: d.deviceId,
                    lastSeenAt: new Date(d.lastSeenMs).toISOString(),
                    lastSeenResolved: de
                      ? {
                          scenario: de.lastEffectiveScenario,
                          lastSeenAt: de.lastSeenAt,
                          resolutionSource: de.resolutionSource,
                          clientBodyScenarioOverride: de.clientBodyScenarioOverride,
                        }
                      : null,
                  };
                })
              ),
            },
          };
        })
      );
      const discoveredDetailed = await store.listDiscoveredLanesDetailed();
      const discoveredLanes = discoveredDetailed.map((d) => d.clientId);
      const globalScenario = await store.getActiveScenario();
      const laneGlobalFallback = await store.getLaneGlobalFallback();
      const connections = buildClientConnectionRows(lanesWithDevices, discoveredDetailed);
      return res.json({
        enabled: true,
        lanes: lanesWithDevices,
        discoveredLanes,
        connections,
        globalScenario,
        laneGlobalFallback,
      });
    } finally {
      await store.close().catch(() => undefined);
    }
  } catch (error: any) {
    console.error('[ClientLanesRoute] List - Error:', error);
    return res.status(500).json({ error: 'Failed to list client lanes', details: error.message });
  }
});

/** Opt-in (#484): clients with a client id but no lane follow the global scenario in strict lane mode. */
router.put('/settings/global-fallback', async (req: Request, res: Response) => {
  try {
    const { mockDataPath, config } = getDashboardContext(req);
    if (!isCentralizedDashboardProvider(config.provider)) {
      return res.status(400).json({ error: "client lanes require dashboard provider 'redis' or 'sqlite'." });
    }
    const { enabled } = req.body || {};
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be a boolean' });
    }
    const store = createDashboardMockStore(config, mockDataPath);
    try {
      await store.setLaneGlobalFallback(enabled);
      return res.json({ success: true, laneGlobalFallback: await store.getLaneGlobalFallback() });
    } finally {
      await store.close().catch(() => undefined);
    }
  } catch (error: any) {
    console.error('[ClientLanesRoute] Set global fallback - Error:', error);
    return res.status(500).json({ error: 'Failed to set lane global fallback', details: error.message });
  }
});

router.put('/:clientId/scenario', async (req: Request, res: Response) => {
  try {
    const { clientId } = req.params;
    const { scenario } = req.body || {};
    const { mockDataPath, config } = getDashboardContext(req);
    if (!isCentralizedDashboardProvider(config.provider)) {
      return res.status(400).json({ error: "client lanes require dashboard provider 'redis'." });
    }
    const canonicalClientId = typeof clientId === 'string' ? clientId.trim() : '';
    if (!canonicalClientId) return res.status(400).json({ error: 'clientId is required' });

    const scenarioValue =
      scenario === null
        ? null
        : typeof scenario === 'string' && scenario.trim()
          ? scenario.trim()
          : undefined;
    if (scenarioValue === undefined) {
      return res.status(400).json({ error: 'scenario must be a non-empty string or null' });
    }

    const store = createDashboardMockStore(config, mockDataPath);
    try {
      const ttlSec =
        typeof config.clientLaneTtlSec === 'number' && config.clientLaneTtlSec > 0
          ? config.clientLaneTtlSec
          : 0;
      await store.setLaneScenario(
        canonicalClientId,
        scenarioValue,
        ttlSec > 0 ? { ttlSec } : undefined
      );
      const lanes = await store.listClientLanes();
      const globalScenario = await store.getActiveScenario();
      return res.json({
        success: true,
        lanes,
        globalScenario,
        ...(ttlSec > 0 ? { laneTtlSec: ttlSec } : {}),
      });
    } finally {
      await store.close().catch(() => undefined);
    }
  } catch (error: any) {
    console.error('[ClientLanesRoute] Set scenario - Error:', error);
    return res.status(500).json({ error: 'Failed to set lane scenario', details: error.message });
  }
});

router.put('/:clientId/override-group', async (req: Request, res: Response) => {
  try {
    const { clientId } = req.params;
    const { overrideGroupId } = req.body || {};
    const { mockDataPath, config } = getDashboardContext(req);
    if (!isCentralizedDashboardProvider(config.provider)) {
      return res.status(400).json({ error: "client lanes require dashboard provider 'redis' or 'sqlite'." });
    }
    const canonicalClientId = typeof clientId === 'string' ? clientId.trim() : '';
    if (!canonicalClientId) return res.status(400).json({ error: 'clientId is required' });

    const value =
      overrideGroupId === null || overrideGroupId === ''
        ? null
        : typeof overrideGroupId === 'string' && overrideGroupId.trim()
          ? overrideGroupId.trim()
          : undefined;
    if (value === undefined) {
      return res.status(400).json({ error: 'overrideGroupId must be a string or null' });
    }
    if (value != null && !OVERRIDE_GROUP_ID_PATTERN.test(value)) {
      return res.status(400).json({ error: `overrideGroupId must match ${OVERRIDE_GROUP_ID_PATTERN}` });
    }

    const store = createDashboardMockStore(config, mockDataPath);
    try {
      if (value) {
        const lanes = await store.listClientLanes();
        const lane = lanes.find((l) => l.clientId === canonicalClientId);
        const scenario = lane?.scenario ?? (await store.getActiveScenario());
        const scenarioPath = getScenarioFolderPath(mockDataPath, scenario);
        const exists = await readMergedOverrideGroup(store, scenario, scenarioPath, value);
        if (!exists) {
          return res.status(404).json({ error: `Override group not found: ${value}` });
        }
      }
      await store.setLaneOverrideGroup(canonicalClientId, value);
      const lanes = await store.listClientLanes();
      const globalScenario = await store.getActiveScenario();
      return res.json({ success: true, lanes, globalScenario });
    } finally {
      await store.close().catch(() => undefined);
    }
  } catch (error: any) {
    console.error('[ClientLanesRoute] Set override group - Error:', error);
    return res.status(500).json({ error: 'Failed to set lane override group', details: error.message });
  }
});

router.put('/:clientId/date', async (req: Request, res: Response) => {
  try {
    const { clientId } = req.params;
    const { fixedDate } = req.body || {};
    const { mockDataPath, config } = getDashboardContext(req);
    if (!isCentralizedDashboardProvider(config.provider)) {
      return res.status(400).json({ error: "client lanes require dashboard provider 'redis' or 'sqlite'." });
    }
    const canonicalClientId = typeof clientId === 'string' ? clientId.trim() : '';
    if (!canonicalClientId) return res.status(400).json({ error: 'clientId is required' });

    const dateValue =
      fixedDate === null || fixedDate === ''
        ? null
        : typeof fixedDate === 'string' && fixedDate.trim()
          ? fixedDate.trim()
          : undefined;
    if (dateValue === undefined) {
      return res.status(400).json({ error: 'fixedDate must be an ISO 8601 string or null' });
    }
    if (dateValue !== null) {
      const parsed = new Date(dateValue);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({
          error: 'Invalid date format. Use ISO 8601 format (e.g., 2024-12-25T00:00:00.000Z)',
        });
      }
    }

    const store = createDashboardMockStore(config, mockDataPath);
    try {
      if (dateValue === null) {
        await store.setLaneDateConfig(canonicalClientId, null);
      } else {
        await store.setLaneDateConfig(canonicalClientId, {
          dateManipulation: { fixedDate: dateValue },
          updatedAt: new Date().toISOString(),
        });
      }
      const lanes = await store.listClientLanes();
      const globalScenario = await store.getActiveScenario();
      return res.json({ success: true, lanes, globalScenario });
    } finally {
      await store.close().catch(() => undefined);
    }
  } catch (error: any) {
    console.error('[ClientLanesRoute] Set date - Error:', error);
    return res.status(500).json({ error: 'Failed to set lane date', details: error.message });
  }
});


router.delete('/:clientId', async (req: Request, res: Response) => {
  try {
    const { clientId } = req.params;
    const { mockDataPath, config } = getDashboardContext(req);
    if (!isCentralizedDashboardProvider(config.provider)) {
      return res.status(400).json({ error: "client lanes require dashboard provider 'redis' or 'sqlite'." });
    }
    const canonicalClientId = typeof clientId === 'string' ? clientId.trim() : '';
    if (!canonicalClientId) return res.status(400).json({ error: 'clientId is required' });

    const store = createDashboardMockStore(config, mockDataPath);
    try {
      await store.removeClientLane(canonicalClientId);
      const lanes = await store.listClientLanes();
      const globalScenario = await store.getActiveScenario();
      return res.json({ success: true, lanes, globalScenario });
    } finally {
      await store.close().catch(() => undefined);
    }
  } catch (error: any) {
    console.error('[ClientLanesRoute] Delete - Error:', error);
    return res.status(500).json({ error: 'Failed to remove client lane', details: error.message });
  }
});

router.put('/:clientId', async (req: Request, res: Response) => {
  try {
    const { clientId } = req.params;
    const { note } = req.body || {};
    const { mockDataPath, config } = getDashboardContext(req);
    if (!isCentralizedDashboardProvider(config.provider)) {
      return res.status(400).json({ error: "client lanes require dashboard provider 'redis'." });
    }
    const canonicalClientId = typeof clientId === 'string' ? clientId.trim() : '';
    if (!canonicalClientId) return res.status(400).json({ error: 'clientId is required' });

    const noteValue =
      note === null
        ? null
        : typeof note === 'string'
          ? note
          : undefined;
    if (noteValue === undefined) {
      return res.status(400).json({ error: 'note must be a string or null' });
    }

    const store = createDashboardMockStore(config, mockDataPath);
    try {
      await store.setLaneNote(canonicalClientId, noteValue);
      const lanes = await store.listClientLanes();
      const globalScenario = await store.getActiveScenario();
      return res.json({ success: true, lanes, globalScenario });
    } finally {
      await store.close().catch(() => undefined);
    }
  } catch (error: any) {
    console.error('[ClientLanesRoute] Set note - Error:', error);
    return res.status(500).json({ error: 'Failed to set lane note', details: error.message });
  }
});

export const clientLanesRouter = router;

