import express, { Request, Response } from 'express';
import {
  getCurrentScenario,
  resolveNetworkRequestTrace,
  explainIncidentFromEvents,
  explainCrashContext,
  rememberAtlasHtmlNetworkEvent,
  scheduleAtlasDocHtmlRewrite,
  getAtlasDocHtmlOutputPath,
  prettyPrintJsonText,
} from '@sgedda/mockifyer-core';
import type { NetworkEvent } from '@sgedda/mockifyer-core';
import { getDashboardContext } from '../utils/dashboard-context';
import { createNetworkLogStore } from '../utils/network-log-store';
import { createDashboardMockStore } from '../utils/create-dashboard-mock-store';
import { isCentralizedDashboardProvider } from '../utils/dashboard-provider';
import { hydrateResponsePreviewsForDashboard } from '../utils/network-event-response-hydration';
import { getAtlasStore, mergeNetworkEventsWithAtlasUsage } from '../utils/atlas-store';

/**
 * Resolve which network-log scenario bucket(s) to read.
 * - With `clientId`: use the lane's mapped scenario (so lane traffic is visible even when the
 *   header picker is still on `_scratch` / global).
 * - Without `clientId`: keep the header scenario, and also merge in every active lane scenario
 *   so the Network page is not limited to global/scratch traffic.
 */
async function resolveNetworkListScenarios(
  config: ReturnType<typeof getDashboardContext>['config'],
  mockDataPath: string,
  headerScenario: string,
  clientId: string | undefined
): Promise<{ scenario: string; additionalScenarios: string[] }> {
  if (!isCentralizedDashboardProvider(config.provider)) {
    return { scenario: headerScenario, additionalScenarios: [] };
  }
  const mockStore = createDashboardMockStore(config, mockDataPath);
  try {
    const lane = clientId?.trim();
    if (lane) {
      const resolved = await mockStore.getResolvedScenario(undefined, lane);
      return { scenario: resolved, additionalScenarios: [] };
    }
    const lanes = await mockStore.listClientLanes().catch(() => [] as Array<{ scenario: string }>);
    const additionalScenarios = [
      ...new Set(
        lanes
          .map((l) => (typeof l.scenario === 'string' ? l.scenario.trim() : ''))
          .filter((s) => Boolean(s) && s !== headerScenario)
      ),
    ];
    return { scenario: headerScenario, additionalScenarios };
  } finally {
    await mockStore.close().catch(() => undefined);
  }
}

const router = express.Router();

/** Re-format stored GraphQL JSON bodies so query text is readable (real newlines). */
function polishNetworkEventBodies(event: NetworkEvent): NetworkEvent {
  const next = { ...event };
  if (typeof next.requestBodyPreview === 'string' && next.requestBodyPreview) {
    next.requestBodyPreview = prettyPrintJsonText(next.requestBodyPreview);
  }
  if (typeof next.responseBodyPreview === 'string' && next.responseBodyPreview) {
    next.responseBodyPreview = prettyPrintJsonText(next.responseBodyPreview);
  }
  return next;
}
function parseLimit(raw: unknown, fallback = 200): number {
  const n = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, 5000);
}

function resolveScenario(req: Request, mockDataPath: string): string {
  const q = req.query.scenario;
  if (typeof q === 'string' && q.trim()) return q.trim();
  const bodyScenario = req.body?.scenario;
  if (typeof bodyScenario === 'string' && bodyScenario.trim()) return bodyScenario.trim();
  return getCurrentScenario(mockDataPath);
}

router.get('/config', async (req: Request, res: Response) => {
  const { mockDataPath, config } = getDashboardContext(req);
  const scenario = resolveScenario(req, mockDataPath);
  const store = createNetworkLogStore(config);
  try {
    const networkLogConfig = await store.getConfig(scenario);
    return res.json({
      scenario,
      provider: config.provider,
      ...networkLogConfig,
    });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message ?? 'Failed to load network log config' });
  } finally {
    await store.close().catch(() => undefined);
  }
});

router.put('/config', async (req: Request, res: Response) => {
  const { mockDataPath, config } = getDashboardContext(req);
  const scenario = resolveScenario(req, mockDataPath);
  const { enabled, captureBodies } = req.body || {};
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    return res.status(400).json({ error: 'enabled must be a boolean' });
  }
  if (captureBodies !== undefined && typeof captureBodies !== 'boolean') {
    return res.status(400).json({ error: 'captureBodies must be a boolean' });
  }

  const store = createNetworkLogStore(config);
  try {
    const networkLogConfig = await store.setConfig(scenario, { enabled, captureBodies });
    return res.json({ scenario, provider: config.provider, ...networkLogConfig });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message ?? 'Failed to update network log config' });
  } finally {
    await store.close().catch(() => undefined);
  }
});

/**
 * Multi-service trace for a prior request.
 * Query: `requestId` (`X-Mockifyer-Request-Id`) or `eventId` (dashboard log row id).
 */
router.get('/trace', async (req: Request, res: Response) => {
  const { mockDataPath, config } = getDashboardContext(req);
  const scenario = resolveScenario(req, mockDataPath);
  const requestId = typeof req.query.requestId === 'string' ? req.query.requestId.trim() : '';
  const eventId = typeof req.query.eventId === 'string' ? req.query.eventId.trim() : '';
  const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;
  const scanLimit = parseLimit(req.query.limit, 5000);

  if (!requestId && !eventId) {
    return res.status(400).json({
      error: 'Provide requestId (X-Mockifyer-Request-Id) or eventId (network log row id)',
    });
  }
  if (requestId && eventId) {
    return res.status(400).json({ error: 'Provide only one of requestId or eventId' });
  }

  const store = createNetworkLogStore(config);
  try {
    const [{ events: stored }, networkLogConfig] = await Promise.all([
      store.list({ scenario, clientId, limit: scanLimit }),
      store.getConfig(scenario),
    ]);
    const events = await hydrateResponsePreviewsForDashboard(stored, config, mockDataPath, scenario, {
      captureBodies: networkLogConfig.captureBodies,
    });
    const trace = resolveNetworkRequestTrace(events, {
      by: requestId ? 'requestId' : 'eventId',
      value: requestId || eventId,
      scenario,
    });
    if (!trace) {
      return res.status(404).json({
        error: 'No network event found for the given key',
        lookup: requestId ? { by: 'requestId', value: requestId } : { by: 'eventId', value: eventId },
        scenario,
        hint:
          'Enable network logging and captureBodies, then run traffic through the proxy or SDK. Use the X-Mockifyer-Request-Id from the entry service response (or proxy JSON requestId).',
      });
    }
    return res.json({
      provider: config.provider,
      networkLogConfig,
      trace,
    });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message ?? 'Failed to resolve network trace' });
  } finally {
    await store.close().catch(() => undefined);
  }
});

/**
 * Crash / soft-failure context: incident row + preceding hops + heuristic suspects.
 * Query: `incidentId` or (`sessionId` + optional `at` / `windowMs`).
 */
router.get('/explain', async (req: Request, res: Response) => {
  const { mockDataPath, config } = getDashboardContext(req);
  const scenario = resolveScenario(req, mockDataPath);
  const incidentId = typeof req.query.incidentId === 'string' ? req.query.incidentId.trim() : '';
  const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined;
  const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;
  const at = typeof req.query.at === 'string' ? req.query.at : undefined;
  const windowMsRaw = typeof req.query.windowMs === 'string' ? Number.parseInt(req.query.windowMs, 10) : undefined;
  const windowMs = Number.isFinite(windowMsRaw) ? windowMsRaw : undefined;
  const scanLimit = parseLimit(req.query.limit, 5000);

  if (!incidentId && !sessionId) {
    return res.status(400).json({
      error: 'Provide incidentId or sessionId',
    });
  }

  const store = createNetworkLogStore(config);
  try {
    const [{ events: stored }, networkLogConfig] = await Promise.all([
      store.list({ scenario, clientId, limit: scanLimit }),
      store.getConfig(scenario),
    ]);
    const events = await hydrateResponsePreviewsForDashboard(stored, config, mockDataPath, scenario, {
      captureBodies: networkLogConfig.captureBodies,
    });
    const context = explainIncidentFromEvents(events, {
      incidentId: incidentId || undefined,
      sessionId,
      clientId,
      at,
      windowMs,
    });
    if (!context) {
      return res.status(404).json({
        error: 'No incident found for the given key',
        scenario,
        lookup: { incidentId: incidentId || undefined, sessionId, at, windowMs },
      });
    }
    return res.json({
      scenario,
      provider: config.provider,
      context,
      narrative: explainCrashContext(context),
    });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message ?? 'Failed to explain incident' });
  } finally {
    await store.close().catch(() => undefined);
  }
});

router.get('/', async (req: Request, res: Response) => {
  const { mockDataPath, config } = getDashboardContext(req);
  const headerScenario = resolveScenario(req, mockDataPath);
  const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;
  const since = typeof req.query.since === 'string' ? req.query.since : undefined;
  const limit = parseLimit(req.query.limit);

  const store = createNetworkLogStore(config);
  try {
    const { scenario, additionalScenarios } = await resolveNetworkListScenarios(
      config,
      mockDataPath,
      headerScenario,
      clientId
    );
    const [{ events, ephemeral }, networkLogConfig] = await Promise.all([
      store.list({ scenario, clientId, limit, since, additionalScenarios }),
      store.getConfig(scenario),
    ]);
    const hydrated = await hydrateResponsePreviewsForDashboard(events, config, mockDataPath, scenario, {
      captureBodies: networkLogConfig.captureBodies,
    });
    const withUsage = mergeNetworkEventsWithAtlasUsage(scenario, hydrated).map(polishNetworkEventBodies);
    return res.json({
      scenario,
      headerScenario,
      includedScenarios: [scenario, ...additionalScenarios],
      provider: config.provider,
      ephemeral,
      networkLogConfig,
      events: withUsage,
    });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message ?? 'Failed to list network events' });
  } finally {
    await store.close().catch(() => undefined);
  }
});

router.post('/', async (req: Request, res: Response) => {
  const { mockDataPath, config } = getDashboardContext(req);
  const scenario = resolveScenario(req, mockDataPath);
  const incoming = (req.body?.event ?? req.body) as Partial<NetworkEvent> | undefined;

  if (!incoming || typeof incoming !== 'object') {
    return res.status(400).json({ error: 'Request body must include an event object' });
  }

  const isIncident = incoming.kind === 'incident';
  if (!isIncident && (!incoming.method || !incoming.url || !incoming.source || !incoming.transport)) {
    return res.status(400).json({
      error: 'event requires method, url, source, and transport',
    });
  }
  if (isIncident && (!incoming.transport || !incoming.errorMessage)) {
    return res.status(400).json({
      error: 'incident event requires transport and errorMessage',
    });
  }

  const store = createNetworkLogStore(config);
  try {
    const saved = await store.append(scenario, {
      transport: incoming.transport!,
      method: incoming.method ?? 'INCIDENT',
      url: incoming.url ?? `app://${incoming.incidentType ?? 'incident'}`,
      source: incoming.source ?? 'error',
      kind: incoming.kind,
      incidentType: incoming.incidentType,
      clientId: incoming.clientId ?? null,
      deviceId: incoming.deviceId ?? null,
      sessionId: incoming.sessionId,
      requestId: incoming.requestId,
      parentRequestId: incoming.parentRequestId,
      sequence: incoming.sequence,
      phase: incoming.phase,
      host: incoming.host,
      path: incoming.path,
      query: incoming.query,
      status: incoming.status,
      durationMs: incoming.durationMs,
      requestHash: incoming.requestHash,
      matchMode: incoming.matchMode,
      responseShape: incoming.responseShape,
      anomalyFlags: incoming.anomalyFlags,
      requestHeaders: incoming.requestHeaders,
      responseHeaders: incoming.responseHeaders,
      requestBodyPreview: incoming.requestBodyPreview,
      responseBodyPreview: incoming.responseBodyPreview,
      errorMessage: incoming.errorMessage,
      stackPreview: incoming.stackPreview,
      componentStackPreview: incoming.componentStackPreview,
      usage: incoming.usage,
      id: incoming.id,
      timestamp: incoming.timestamp,
    });
    if (!saved) {
      return res.json({ ok: true, skipped: true, reason: 'network_logging_disabled' });
    }
    if (saved.kind !== 'incident' && getAtlasDocHtmlOutputPath()) {
      rememberAtlasHtmlNetworkEvent(saved);
      try {
        scheduleAtlasDocHtmlRewrite(getAtlasStore().getDoc(scenario));
      } catch {
        // HTML rewrite must not fail the ingest
      }
    }
    return res.status(201).json({ ok: true, event: saved });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message ?? 'Failed to append network event' });
  } finally {
    await store.close().catch(() => undefined);
  }
});

router.delete('/', async (req: Request, res: Response) => {
  const { mockDataPath, config } = getDashboardContext(req);
  const scenario = resolveScenario(req, mockDataPath);
  const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;

  const store = createNetworkLogStore(config);
  try {
    const removed = await store.clear({ scenario, clientId });
    return res.json({ ok: true, removed, scenario, clientId: clientId ?? null });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message ?? 'Failed to clear network events' });
  } finally {
    await store.close().catch(() => undefined);
  }
});

router.get('/explain-value', async (req: Request, res: Response) => {
  const { mockDataPath, config } = getDashboardContext(req);
  const scenario = resolveScenario(req, mockDataPath);
  const requestId = typeof req.query.requestId === 'string' ? req.query.requestId.trim() : undefined;
  const url = typeof req.query.url === 'string' ? req.query.url.trim() : undefined;
  const path = typeof req.query.path === 'string' ? req.query.path.trim() : undefined;
  const fieldPath = typeof req.query.fieldPath === 'string' ? req.query.fieldPath.trim() : undefined;
  const value = req.query.value;
  const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;

  if (!requestId && !url && !path) {
    return res.status(400).json({
      error: 'Provide requestId, url, or path',
    });
  }

  const { explainValue } = await import('../utils/explain-value');
  
  try {
    const result = await explainValue(
      {
        scenario,
        requestId,
        url,
        path,
        fieldPath,
        value,
        clientId,
      },
      config,
      mockDataPath
    );
    
    return res.json(result);
  } catch (error: any) {
    return res.status(500).json({ error: error?.message ?? 'Failed to explain value' });
  }
});

export const networkEventsRouter = router;
