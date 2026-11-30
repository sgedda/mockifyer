/**
 * Metro bundler configuration helper for Mockifyer
 * 
 * This helper configures Metro to stub Node.js built-in modules that aren't
 * available in React Native, allowing Mockifyer to bundle successfully.
 * Optionally sets up sync middleware for Hybrid Provider.
 * 
 * @example Basic usage (fs stubbing only):
 * ```javascript
 * const { getDefaultConfig } = require('expo/metro-config');
 * const { configureMetroForMockifyer } = require('@sgedda/mockifyer-fetch/metro-config');
 * 
 * const config = getDefaultConfig(__dirname);
 * module.exports = configureMetroForMockifyer(config);
 * ```
 * 
 * @example With sync middleware (for Hybrid Provider):
 * ```javascript
 * const { getDefaultConfig } = require('expo/metro-config');
 * const { configureMetroForMockifyer } = require('@sgedda/mockifyer-fetch/metro-config');
 * 
 * const config = getDefaultConfig(__dirname);
 * module.exports = configureMetroForMockifyer(config, {
 *   syncMiddleware: {
 *     projectRoot: __dirname,
 *     mockDataPath: './mock-data',
 *   },
 * });
 * ```
 * 
 * @example With auto-sync (for ExpoFileSystem Provider - syncs files from device to project folder):
 * ```javascript
 * const { getDefaultConfig } = require('expo/metro-config');
 * const { configureMetroForMockifyer } = require('@sgedda/mockifyer-fetch/metro-config');
 * 
 * const config = getDefaultConfig(__dirname);
 * module.exports = configureMetroForMockifyer(config, {
 *   autoSync: {
 *     enabled: true,
 *     intervalMs: 5000,
 *     projectRoot: __dirname,
 *     mockDataPath: './mock-data',
 *   },
 * });
 * ```
 */

import type { MetroSyncMiddlewareOptions } from './metro-sync-middleware';

// Metro config types (simplified - Metro doesn't export types)
export interface MetroConfig {
  resolver?: {
    resolveRequest?: (
      context: any,
      moduleName: string,
      platform: string | null
    ) => { filePath: string; type: string } | null | undefined;
    extraNodeModules?: Record<string, string>;
    nodeModulesPaths?: string[];
    blockList?: RegExp | RegExp[];
  };
  watchFolders?: string[];
  transformer?: any;
  server?: any;
  [key: string]: any;
}

/**
 * Node.js built-in modules that need to be stubbed for React Native
 * Includes modules used by Mockifyer packages and their dependencies:
 * - fs, path: Used by FilesystemProvider
 * - assert, util: Used by @sinonjs/fake-timers
 * - http, https, async_hooks: request-correlation (Node inbound capture; stubbed on RN)
 * - crypto: crypto-digest optional Node fast path (pure JS fallback on RN)
 */
const NODE_BUILTINS = [
  'fs',
  'path',
  'assert',
  'util',
  'http',
  'https',
  'async_hooks',
  'crypto',
] as const;

/**
 * Optional React Native peer dependencies — stubbed when not installed so
 * `tryGetClientIdFromLaunchArguments` and similar helpers no-op instead of crashing Metro.
 */
const OPTIONAL_RN_PEER_MODULES = [
  'react-native-launch-arguments',
  '@react-native-async-storage/async-storage',
  '@sgedda/mockifyer-axios',
  '@sgedda/mockifyer-fetch',
] as const;

function isMockifyerStubbedModule(moduleName: string): boolean {
  return (
    (NODE_BUILTINS as readonly string[]).includes(moduleName) ||
    (OPTIONAL_RN_PEER_MODULES as readonly string[]).includes(moduleName)
  );
}

/** Metro often resolves `@sgedda/mockifyer-core` to `main` instead of the RN entry. */
function resolveMockifyerCoreReactNativeEntry(
  moduleName: string,
  platform: string | null
): { filePath: string; type: 'sourceFile' } | null {
  if (moduleName !== '@sgedda/mockifyer-core') {
    return null;
  }
  if (platform === 'web') {
    return null;
  }
  const path = require('path') as typeof import('path');
  const fs = require('fs') as typeof import('fs');
  const candidates: string[] = [];
  try {
    candidates.push(require.resolve('@sgedda/mockifyer-core/dist/index.react-native.js'));
  } catch {
    // Monorepo file: dependencies often have no nested node_modules.
  }
  try {
    candidates.push(
      require.resolve('@sgedda/mockifyer-core/dist/index.react-native.js', {
        paths: [process.cwd()],
      })
    );
  } catch {
    // App cwd may not see the package either (this file was required by path).
  }
  // packages/mockifyer-fetch/dist -> packages/mockifyer-core/dist
  candidates.push(path.resolve(__dirname, '../../mockifyer-core/dist/index.react-native.js'));
  for (const filePath of candidates) {
    if (filePath && fs.existsSync(filePath)) {
      return { filePath, type: 'sourceFile' };
    }
  }
  return null;
}


/**
 * `metro-sync-middleware` (and this file) require `@sgedda/mockifyer-core`.
 * In the monorepo, mockifyer-fetch is often required by path and has no nested
 * node_modules, so that resolve fails even when the Expo app has the package.
 * Prepend the app's node_modules (and a sibling monorepo fallback) to Node's
 * module paths before loading the middleware.
 */
function ensureMockifyerCoreResolvable(projectRoot?: string): void {
  const path = require('path') as typeof import('path');
  const fs = require('fs') as typeof import('fs');
  const Module = require('module') as typeof import('module') & {
    _initPaths?: () => void;
  };
  const extra: string[] = [];
  const roots = [projectRoot, process.cwd()].filter((v): v is string => Boolean(v));
  for (const root of roots) {
    extra.push(path.resolve(root, 'node_modules'));
  }
  // packages/mockifyer-fetch/dist -> packages/mockifyer-core/node_modules (@dagrejs/dagre)
  extra.push(path.resolve(__dirname, '../../mockifyer-core/node_modules'));
  const additions = extra.filter((dir) => {
    return (
      fs.existsSync(path.join(dir, '@sgedda/mockifyer-core')) ||
      fs.existsSync(path.join(dir, '@dagrejs/dagre'))
    );
  });
  if (additions.length === 0) {
    return;
  }
  const current = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
  const merged = [...additions.filter((dir) => !current.includes(dir)), ...current];
  process.env.NODE_PATH = merged.join(path.delimiter);
  if (typeof Module._initPaths === 'function') {
    Module._initPaths();
  }
}

const ATLAS_HTML_DIR_NAME = 'atlas-html';
const DEFAULT_MOCK_DATA_PATH = 'mock-data';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Regex for `<projectRoot>/<mockDataPath>/atlas-html/…`. Atlas renders and snapshots
 * write there; without the block every write makes Metro send a fast-refresh update.
 */
export function atlasHtmlBlockListPattern(projectRoot: string, mockDataPath: string): RegExp {
  const path = require('path') as typeof import('path');
  const dir = path.resolve(projectRoot, mockDataPath, ATLAS_HTML_DIR_NAME);
  const separators = '[\\\\/]';
  const body = dir.split(/[\\/]+/).map(escapeRegExp).join(separators);
  return new RegExp(`^${body}${separators}.*$`);
}

function appendBlockList(
  existing: RegExp | RegExp[] | undefined,
  pattern: RegExp
): RegExp[] {
  if (!existing) return [pattern];
  return [...(Array.isArray(existing) ? existing : [existing]), pattern];
}

/**
 * Options for configuring Metro for Mockifyer
 */
export interface ConfigureMetroOptions {
  /** Sync middleware options - if provided, sets up Hybrid Provider sync */
  syncMiddleware?: MetroSyncMiddlewareOptions;
  /** Auto-sync options - Required when using ExpoFileSystem Provider to sync files from device to project folder for code search. Not needed with Hybrid Provider (uses instant HTTP sync). */
  autoSync?: {
    /** Enable auto-sync (default: false). Set to true if using ExpoFileSystem Provider and want files in project folder for code search */
    enabled?: boolean;
    /** Sync interval in milliseconds (default: 5000) */
    intervalMs?: number;
    /** Project root directory (default: process.cwd()) */
    projectRoot?: string;
    /** Mock data path (default: 'mock-data') */
    mockDataPath?: string;
  };
}

/**
 * Configure Metro bundler for Mockifyer
 * 
 * This function:
 * 1. Adds resolver configuration to stub Node.js built-in modules (fs, path, assert, util)
 * 2. Optionally sets up sync middleware for Hybrid Provider (if syncMiddleware options provided)
 * 3. Optionally sets up auto-sync polling (if autoSync options provided - needed for ExpoFileSystem Provider, not needed with Hybrid Provider)
 * 
 * @param config - Existing Metro config (e.g., from getDefaultConfig)
 * @param options - Optional configuration including sync middleware setup
 * @returns Metro config with Mockifyer configuration merged in
 * 
 * @example Basic usage (fs stubbing only):
 * ```javascript
 * const { getDefaultConfig } = require('expo/metro-config');
 * const { configureMetroForMockifyer } = require('@sgedda/mockifyer-fetch/metro-config');
 * 
 * const config = getDefaultConfig(__dirname);
 * module.exports = configureMetroForMockifyer(config);
 * ```
 * 
 * @example With sync middleware (for Hybrid Provider):
 * ```javascript
 * const { getDefaultConfig } = require('expo/metro-config');
 * const { configureMetroForMockifyer } = require('@sgedda/mockifyer-fetch/metro-config');
 * 
 * const config = getDefaultConfig(__dirname);
 * module.exports = configureMetroForMockifyer(config, {
 *   syncMiddleware: {
 *     projectRoot: __dirname,
 *     mockDataPath: './mock-data',
 *     // atlasKey: 't' (default) — Metro terminal: start/stop Atlas (start opens live stream; stop → HTML). `a` is Android.
 *     // dashboardKey: 'm' — optional; off unless set. Opens the dashboard in the browser
 *     // dashboardUrl: 'http://localhost:3002' — or MOCKIFYER_DASHBOARD_URL
 *   },
 * });
 * ```
 * 
 * @example With auto-sync (for ExpoFileSystem Provider - syncs files from device to project folder):
 * ```javascript
 * const { getDefaultConfig } = require('expo/metro-config');
 * const { configureMetroForMockifyer } = require('@sgedda/mockifyer-fetch/metro-config');
 * 
 * const config = getDefaultConfig(__dirname);
 * module.exports = configureMetroForMockifyer(config, {
 *   autoSync: {
 *     enabled: true,
 *     intervalMs: 5000,
 *     projectRoot: __dirname,
 *     mockDataPath: './mock-data',
 *   },
 * });
 * ```
 */
export function configureMetroForMockifyer(
  config: MetroConfig,
  options?: ConfigureMetroOptions
): MetroConfig {
  ensureMockifyerCoreResolvable(
    options?.syncMiddleware?.projectRoot || options?.autoSync?.projectRoot
  );
  // Get path to empty module stub
  // Resolve using the package export path, which points to metro-polyfills/empty-module.js
  let emptyModulePath: string;
  try {
    // Try to resolve via package exports (works when installed)
    emptyModulePath = require.resolve('@sgedda/mockifyer-fetch/metro-polyfills/empty-module');
  } catch (e) {
    // Fallback: resolve relative to this file (works in monorepo/development)
    const path = require('path');
    emptyModulePath = path.join(__dirname, '..', 'metro-polyfills', 'empty-module.js');
  }

  // Get existing resolver or create new one
  const existingResolver = config.resolver || {};
  const existingResolveRequest = existingResolver.resolveRequest;

  // Create new resolveRequest function that handles Node.js built-ins
  const newResolveRequest = (
    context: any,
    moduleName: string,
    platform: string | null
  ): { filePath: string; type: string } | null | undefined => {
    // Always stub Node built-ins
    if ((NODE_BUILTINS as readonly string[]).includes(moduleName)) {
      return {
        filePath: emptyModulePath,
        type: 'sourceFile',
      };
    }

    // Stub optional RN peers only when not installed
    if ((OPTIONAL_RN_PEER_MODULES as readonly string[]).includes(moduleName)) {
      // Try to resolve the module - if it exists, let Metro handle it normally
      try {
        const resolved = context.resolveRequest(context, moduleName, platform);
        if (resolved) {
          return resolved;
        }
      } catch {
        // Module not installed - stub it
        return {
          filePath: emptyModulePath,
          type: 'sourceFile',
        };
      }
    }

    const mockifyerCoreRn = resolveMockifyerCoreReactNativeEntry(moduleName, platform);
    if (mockifyerCoreRn) {
      return mockifyerCoreRn;
    }

    // Call existing resolver if present
    if (existingResolveRequest) {
      const result = existingResolveRequest(context, moduleName, platform);
      if (result) {
        return result;
      }
    }

    // Fallback to default Metro resolution
    return context.resolveRequest(context, moduleName, platform);
  };

  // Set up sync middleware if options provided
  if (options?.syncMiddleware) {
    try {
      const { createMockSyncMiddleware } = require('./metro-sync-middleware');
      const syncMiddleware = createMockSyncMiddleware({
        projectRoot: options.syncMiddleware.projectRoot || process.cwd(),
        mockDataPath: options.syncMiddleware.mockDataPath || DEFAULT_MOCK_DATA_PATH,
        testGeneration: options.syncMiddleware.testGeneration,
        atlasKey: options.syncMiddleware.atlasKey,
        dashboardKey: options.syncMiddleware.dashboardKey,
        dashboardUrl: options.syncMiddleware.dashboardUrl,
      });

      // Add middleware to server config
      // Expo Metro uses enhanceMiddleware, but also supports middleware array
      config.server = config.server || {};
      
      // Use enhanceMiddleware if available (Expo Metro standard)
      // enhanceMiddleware receives existing middleware and returns new middleware
      const existingEnhance = config.server.enhanceMiddleware;
      config.server.enhanceMiddleware = (middleware: any) => {
        // Return a middleware function that runs our syncMiddleware first,
        // then calls the existing enhanced middleware
        return (req: any, res: any, next: any) => {
          // Try our middleware first (it calls next() if not handling the request)
          syncMiddleware(req, res, (err?: any) => {
            if (err) {
              return next(err);
            }
            // If our middleware didn't handle it, call the existing middleware
            if (!res.headersSent) {
              return middleware(req, res, next);
            }
          });
        };
      };
    } catch (e) {
      console.warn('[Metro] Could not set up Mockifyer sync middleware:', e);
    }
  }

  // Set up auto-sync (polling-based sync from iOS Simulator to project folder) if options provided
  // Required when using ExpoFileSystem Provider to sync files from device to project folder for code search
  // Not needed with Hybrid Provider (uses instant HTTP sync via syncMiddleware)
  if (options?.autoSync?.enabled) {
    try {
      const { startAutoSync } = require('./metro-sync-middleware');
      const intervalMs = options.autoSync.intervalMs || 5000;
      const projectRoot = options.autoSync.projectRoot || process.cwd();
      const mockDataPath = options.autoSync.mockDataPath || DEFAULT_MOCK_DATA_PATH;

      startAutoSync(intervalMs, {
        projectRoot,
        mockDataPath,
      });
      console.log(`[Metro] ✅ Auto-sync enabled: polling every ${intervalMs}ms`);
    } catch (e) {
      console.warn('[Metro] Could not set up Mockifyer auto-sync:', e);
    }
  }

  const syncOptions = options?.syncMiddleware;
  const blockList = syncOptions
    ? appendBlockList(
        existingResolver.blockList,
        atlasHtmlBlockListPattern(
          syncOptions.projectRoot || process.cwd(),
          syncOptions.mockDataPath || DEFAULT_MOCK_DATA_PATH
        )
      )
    : existingResolver.blockList;

  // Merge config with new resolver
  return {
    ...config,
    resolver: {
      ...existingResolver,
      ...(blockList ? { blockList } : {}),
      resolveRequest: newResolveRequest,
    },
  };
}
