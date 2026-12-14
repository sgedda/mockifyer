import express from 'express';
import fs from 'fs';
import path from 'path';
import { configureAtlas, initializeDateManipulation } from '@sgedda/mockifyer-core';
import { mocksRouter } from './routes/mocks';
import { statsRouter } from './routes/stats';
import { healthRouter } from './routes/health';
import { demoRouter } from './routes/demo';
import { dateConfigRouter } from './routes/date-config';
import { scenarioConfigRouter } from './routes/scenario-config';
import { proxyRouter } from './routes/proxy';
import { clientLanesRouter } from './routes/client-lanes';
import { overrideSetsRouter } from './routes/override-sets';
import { proxyConfigRouter } from './routes/proxy-config';
import { networkEventsRouter } from './routes/network-events';
import { fixturePoolRouter } from './routes/fixture-pool';
import { atlasRouter } from './routes/atlas';
import overrideGroupsRouter from './routes/override-groups';
import { favoritesRouter } from './routes/favorites';
import { memoryRouter } from './routes/memory';
import driftRouter from './routes/drift';
import { dashboardApiNoCache } from './utils/api-no-cache';
import { createDashboardCors } from './utils/cors';
import { resolveDashboardDemoOptions } from './utils/demo-mode';
import { captureDemoBaseline } from './utils/demo-baseline';
import { createDashboardRateLimiter } from './utils/rate-limit';
import { createDemoModeGuard } from './middleware/demo-guards';
import {
  attachDashboardContext,
  type DashboardContextConfig,
  type RedisDiskMirrorConfigInput,
  type RedisDiskMirrorResolved,
} from './utils/dashboard-context';
import {
  demoModeProxyUpstreamStartupWarning,
  PROXY_ALLOWED_HOSTS_ENV,
  resolveProxyUpstreamGuardOptions,
} from './utils/proxy-upstream-guard';

export type { DashboardContextConfig, RedisDiskMirrorConfigInput, RedisDiskMirrorResolved };
export {
  resolveDashboardDemoOptions,
  DEMO_MODE_ENV,
  CORS_ORIGINS_ENV,
  CLIENT_LANE_TTL_ENV,
  RATE_LIMIT_RPM_ENV,
} from './utils/demo-mode';
export {
  PROXY_ALLOWED_HOSTS_ENV,
  resolveProxyAllowedHosts,
  resolveProxyUpstreamGuardOptions,
} from './utils/proxy-upstream-guard';

/**
 * Same limit string the dashboard uses for `express.json` / `urlencoded` (env
 * `MOCKIFYER_DASHBOARD_JSON_BODY_LIMIT`, default `50mb`).
 *
 * When you mount {@link createServer} under another Express app, if that app
 * already registered `express.json()` **before** this mount, that parser runs
 * first and often still uses Express’s default (~100kb) — large scenario imports
 * then return **413** before the dashboard’s body parser runs. Fix by either:
 * mounting the dashboard **before** the host’s `express.json()`, or passing
 * `{ limit: getDashboardJsonBodyLimit() }` on the host’s `express.json()`.
 */
export function getDashboardJsonBodyLimit(): string {
  return process.env.MOCKIFYER_DASHBOARD_JSON_BODY_LIMIT?.trim() || '50mb';
}

/**
 * Creates the dashboard Express app (static UI + `/api/*`). Uses a large JSON
 * body limit for scenario import; see {@link getDashboardJsonBodyLimit} when
 * embedding under another app that already uses `express.json()`.
 */
export function createServer(
  publicDir: string,
  mockDataPath: string,
  config: DashboardContextConfig = { provider: 'filesystem' }
): express.Application {
  const app = express();
  const demoOptions = resolveDashboardDemoOptions(config);
  const proxyGuard = resolveProxyUpstreamGuardOptions({
    demoMode: demoOptions.demoMode,
    proxyAllowedHosts: config.proxyAllowedHosts,
  });
  const dashboardConfig = {
    ...config,
    mockDataPath,
    driftConfigPath: config.driftConfigPath || path.join(process.cwd(), 'mockifyer.drift.json'),
    demoMode: demoOptions.demoMode,
    clientLaneTtlSec: demoOptions.clientLaneTtlSec,
    rateLimitRpm: demoOptions.rateLimitRpm,
    corsOrigins: demoOptions.corsOrigins,
    proxyAllowedHosts: proxyGuard.allowedHosts,
  };
  app.locals.mockDataPath = mockDataPath;
  app.locals.dashboardConfig = dashboardConfig;
  app.locals.demoOptions = demoOptions;
  if (demoOptions.demoMode) {
    try {
      app.locals.demoBaseline = captureDemoBaseline(mockDataPath, dashboardConfig);
      console.log(
        `[Server] Demo baseline captured (scenario=${app.locals.demoBaseline.initialScenario}) — POST /api/demo/reset restores it`
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[Server] Failed to capture demo baseline: ${message}`);
    }
  }
  // Live JSON must not 304: fetch() treats 304 as !ok with an empty body.
  app.set('etag', false);

  /** So `getCurrentDate()` resolves `date-config.json` under detected mock-data, not cwd fallbacks */
  initializeDateManipulation({ mockDataPath });

  const atlasMode =
    process.env.MOCKIFYER_ATLAS?.trim().toLowerCase() === 'off' ? 'off' : 'live';
  configureAtlas({
    mockDataPath,
    atlas: { mode: atlasMode },
  });

  // Middleware
  const jsonBodyLimit = getDashboardJsonBodyLimit();
  app.use(express.json({ limit: jsonBodyLimit }));
  app.use(express.urlencoded({ extended: true, limit: jsonBodyLimit }));
  app.use((req, _res, next) => {
    attachDashboardContext(req, { mockDataPath, config: dashboardConfig });
    next();
  });

  /** Avoid stale dashboard data: browsers may cache GET /api/* otherwise. */
  app.use('/api', dashboardApiNoCache);

  app.use(createDashboardCors({ corsOrigins: demoOptions.corsOrigins }));
  app.use(
    '/api',
    createDashboardRateLimiter({
      rpm: demoOptions.rateLimitRpm,
      skip: (req) => {
        const p = (req.path || '').replace(/\/+$/, '') || '/';
        return p === '/' || p === '/health' || p.endsWith('/health');
      },
    })
  );
  app.use(createDemoModeGuard(demoOptions));

  if (demoOptions.demoMode) {
    console.log(
      `[Server] Demo mode ON — mocks/scenarios editable; proxy recording off; use Reset demo data to restore baseline` +
        (demoOptions.clientLaneTtlSec
          ? `; client lane TTL ${demoOptions.clientLaneTtlSec}s`
          : '') +
        (demoOptions.rateLimitRpm ? `; rate limit ${demoOptions.rateLimitRpm}/min` : '')
    );
  }
  if (demoOptions.corsOrigins.length > 0) {
    console.log(`[Server] CORS allow-list: ${demoOptions.corsOrigins.join(', ')}`);
  }
  if (proxyGuard.allowedHosts != null) {
    console.log(
      `[Server] Proxy upstream allow-list (${PROXY_ALLOWED_HOSTS_ENV}): ${
        proxyGuard.allowedHosts.length > 0 ? proxyGuard.allowedHosts.join(', ') : '(empty — deny all hosts)'
      }`
    );
  }
  const proxyUpstreamWarning = demoModeProxyUpstreamStartupWarning(proxyGuard);
  if (proxyUpstreamWarning) {
    console.warn(proxyUpstreamWarning);
  }

  // API routes - must be registered BEFORE static file serving
  app.use('/api/mocks', mocksRouter);
  app.use('/api/stats', statsRouter);
  app.use('/api/health', healthRouter);
  app.use('/api/demo', demoRouter);
  app.use('/api/date-config', dateConfigRouter);
  app.use('/api/scenario-config', scenarioConfigRouter);
  app.use('/api/proxy', proxyRouter);
  app.use('/api/proxy-config', proxyConfigRouter);
  app.use('/api/client-lanes', clientLanesRouter);
  app.use('/api/override-sets', overrideSetsRouter);
  app.use('/api/network-events', networkEventsRouter);
  app.use('/api/fixture-pool', fixturePoolRouter);
  app.use('/api/atlas', atlasRouter);
  app.use('/api/override-groups', overrideGroupsRouter);
  app.use('/api/favorites', favoritesRouter);
  app.use('/api/memory', memoryRouter);
  app.use('/api/drift', driftRouter);
  
  // Log route registration (for debugging)
  console.log(
    '[Server] Registered API routes: /api/mocks, /api/stats, /api/health, /api/demo/reset, /api/date-config, /api/scenario-config (export/import/clear-mocks/delete/rename), /api/proxy, /api/proxy-config, /api/client-lanes, /api/override-sets, /api/network-events (incl. /trace), /api/fixture-pool, /api/atlas, /api/override-groups, /api/favorites, /api/memory, /api/drift'
  );

  // Atlas interactive HTML trace (Trace / Waterfall / Journey) — written under mock-data/atlas-html
  app.use('/atlas-html', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }
    const dir = path.join(mockDataPath, 'atlas-html');
    if (!fs.existsSync(dir)) {
      return res
        .status(404)
        .type('text/plain')
        .send(
          'Atlas HTML trace not generated yet. Capture network traffic with atlas mode enabled.'
        );
    }
    return express.static(dir, { index: 'index.html' })(req, res, next);
  });

  // Serve static files from public directory (React build output)
  // Only serve static files for GET requests to non-API paths
  app.use('/assets', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      express.static(path.join(publicDir, 'assets'))(req, res, next);
    } else {
      next();
    }
  });

  /**
   * Vite `base: './'` + a trailing-slash deep link (`/mockifyer/overrides/`)
   * requests `/overrides/assets/*.js`. If we SPA-fallback that to index.html,
   * the browser never boots React and `/api/override-groups` is never called.
   * Keep page names in sync with frontend `DASHBOARD_PAGE_SUFFIXES` (includes `/mock`).
   */
  const spaPageAssetPrefix =
    /^\/(mocks|mock|hops|overrides|timeline|atlas|network|drift|fixture-pool|date-config|api-reference|settings|memory)\/assets\//;
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }
    if (!spaPageAssetPrefix.test(req.path)) {
      return next();
    }
    req.url = req.url.replace(spaPageAssetPrefix, '/assets/');
    return express.static(publicDir)(req, res, next);
  });
  
  app.use((req, res, next) => {
    // Only serve static files for GET/HEAD requests that aren't API routes
    if ((req.method === 'GET' || req.method === 'HEAD') && !req.path.startsWith('/api/')) {
      express.static(publicDir)(req, res, next);
    } else {
      next();
    }
  });

  // Fallback to index.html for SPA routing (GET requests only)
  app.get('*', (req, res) => {
    // Don't serve index.html for API routes or asset requests
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'API endpoint not found', path: req.path });
    }
    if (req.path.startsWith('/assets/') || req.path.includes('/assets/')) {
      return res.status(404).send('Asset not found');
    }
    if (req.path.startsWith('/atlas-html/')) {
      return res.status(404).send('Atlas HTML trace not found');
    }
    // Serve React app's index.html for all other GET routes
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  // Handle unmatched API routes (all HTTP methods) - must come AFTER SPA fallback
  // This catches any API routes that weren't matched by the routers above
  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ 
        error: 'API endpoint not found', 
        path: req.path, 
        method: req.method 
      });
    }
    // For non-API routes that weren't handled, return 404
    res.status(404).send('Not found');
  });

  return app;
}
