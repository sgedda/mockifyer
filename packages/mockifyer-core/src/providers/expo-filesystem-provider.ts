import { MockData, StoredRequest, ENV_VARS } from '../types';
import { mockPassesThroughToRealApi } from '../utils/mock-passthrough';
import { mockShouldBeIncludedInRequestMatch } from '../utils/mock-replay-mode';
import { CachedMockData, generateRequestKey, filterIgnoredQueryParams } from '../utils/mock-matcher';
import { shouldExcludeUrl } from '../utils/url-exclusion';
import { DatabaseProvider, DatabaseProviderConfig, SaveMockOptions } from './types';
import { logger } from '../utils/logger';
import { getCurrentDate } from '../utils/date';
import { getMockFilePath, formatDateStr } from '../utils/file-naming';
import { getScenarioLaunchOverride, setScenarioLaunchOverride } from '../utils/scenario';
import { tryGetScenarioFromLaunchArguments } from '../utils/launch-arguments-scenario';
import {
  POOL_DIR_NAME,
  POOL_ID_PATTERN,
  POOL_RESPONSES_DIR,
  type PoolResponseItem,
} from '../types/fixture-pool';
import { validatePoolResponseItem } from '../utils/fixture-pool/validate';
import { isMockRecordingSidecarDir } from '../utils/mock-recording-sidecars';
import { MockFileIndex, mockPathMethodKey } from '../utils/mock-file-index';

const DEFAULT_SCENARIO = 'default';

/** Metro sync paths that must never be served or indexed as mocks. */
const SYNC_ENDPOINT_URL_MARKERS = ['/mockifyer-save', '/mockifyer-clear', '/mockifyer-sync'];
/** File content markers for recordings corrupted by a sync-endpoint loop. */
const CORRUPT_MOCK_FILE_MARKERS = [
  ...SYNC_ENDPOINT_URL_MARKERS,
  'Cannot save Mockifyer sync endpoint requests',
];

function includesAnyMarker(text: string, markers: readonly string[]): boolean {
  return markers.some((marker) => text.includes(marker));
}

/**
 * expo-file-system v18+ exposes `Paths`, `File`, and `Directory` classes.
 * Expo SDK 51 (and peers) ships v17 — only legacy `documentDirectory` + async helpers.
 */
function isModernExpoFileSystemApi(FS: ExpoFileSystemModule): boolean {
  return Boolean(
    FS &&
      typeof FS.File === 'function' &&
      typeof FS.Directory === 'function' &&
      FS.Paths?.document?.uri &&
      typeof FS.Paths.info === 'function'
  );
}

/** Minimal surface we read from expo-file-system (legacy + modern overlap). */
interface ExpoFileSystemModule {
  /** Legacy API */
  documentDirectory?: string | null;
  readAsStringAsync(uri: string, options?: unknown): Promise<string>;
  writeAsStringAsync(uri: string, contents: string, options?: unknown): Promise<void>;
  deleteAsync(uri: string, options?: unknown): Promise<void>;
  getInfoAsync(
    uri: string,
    options?: unknown
  ): Promise<{ exists: boolean; isDirectory?: boolean; modificationTime?: number }>;
  makeDirectoryAsync(uri: string, options?: { intermediates?: boolean }): Promise<void>;
  readDirectoryAsync(uri: string): Promise<string[]>;

  /** Modern API */
  File?: new (uri: string) => ExpoModernFileLike;
  Directory?: new (uri: string) => ExpoModernDirectoryLike;
  Paths?: {
    document: { uri: string };
    info: (
      uri: string
    ) => { exists: boolean; isDirectory?: boolean; modificationTime?: number };
  };

}

interface ExpoModernFileLike {
  exists: boolean;
  modificationTime?: number;
  write(content: string): void | Promise<void>;
  delete(): void;
  text(): Promise<string>;
}

interface ExpoModernDirectoryLike {
  exists: boolean;
  uri: string;
  create(options?: { intermediates?: boolean }): void;
  list(): Array<
    ExpoModernFileLike &
      ExpoModernDirectoryLike & { name: string; uri: string; constructor: unknown }
  >;
}

/**
 * Expo FileSystem provider for React Native/Expo applications
 * Uses expo-file-system to read/write files on the device's filesystem
 * Files are stored in the app's document directory and persist across app restarts
 *
 * Installation: npm install expo-file-system
 */
export class ExpoFileSystemProvider implements DatabaseProvider {
  private mockDataPath: string;
  private FileSystem: ExpoFileSystemModule;
  /** True when using expo-file-system v17-style APIs (SDK 51, etc.). */
  private readonly useLegacyExpoFileSystem: boolean;
  private fileCache: Map<string, { mtime: number; content: CachedMockData }> = new Map(); // Key: requestKey
  private fileModTimes: Map<string, number> = new Map(); // Key: filename, Value: mtime
  private watchInterval: NodeJS.Timeout | null = null;
  private watchEnabled: boolean = false;
  private watchIntervalMs: number = 2000; // Check every 2 seconds
  private onFilesChanged?: () => void;
  private currentScenario: string = DEFAULT_SCENARIO;
  /** Lazily built index of the current scenario folder; dropped when files change outside {@link save}. */
  private mockFileIndexPromise: Promise<MockFileIndex> | null = null;
  /** Timestamp of last file change check to avoid excessive checks on rapid lookups */
  private lastFileCheckMs: number = 0;
  /** Minimum ms between file change checks (only check when index exists and might be stale) */
  private readonly minFileCheckIntervalMs: number = 100;

  constructor(config: DatabaseProviderConfig) {
    if (!config.path) {
      throw new Error('ExpoFileSystemProvider requires a path in config');
    }
    this.mockDataPath = config.path;

    // Enable file watching if configured
    if (config.options?.watchFiles !== false) {
      this.watchEnabled = true;
      this.watchIntervalMs = config.options?.watchInterval || 2000;
      this.onFilesChanged = config.options?.onFilesChanged;
    }

    // Try to import expo-file-system
    try {
      // Optional peer: RN/Expo only; webpack must not resolve this in Node-only apps (e.g. Next.js).
      this.FileSystem = require(/* webpackIgnore: true */ 'expo-file-system') as ExpoFileSystemModule;
    } catch (e) {
      throw new Error(
        'expo-file-system is required for ExpoFileSystemProvider. Install it with: npx expo install expo-file-system'
      );
    }
    this.useLegacyExpoFileSystem = !isModernExpoFileSystemApi(this.FileSystem);
    if (
      this.useLegacyExpoFileSystem &&
      typeof this.FileSystem.documentDirectory !== 'string'
    ) {
      throw new Error(
        '[ExpoFileSystemProvider] Legacy expo-file-system API requires documentDirectory to be defined (physical device/simulator)'
      );
    }
  }

  private joinFsUri(segment: string, ...rest: string[]): string {
    const base = segment.replace(/\/$/, '');
    const tail = rest
      .map((s) => String(s).replace(/^\/+/, '').replace(/\/+$/, ''))
      .filter(Boolean)
      .join('/');
    return tail ? `${base}/${tail}` : base;
  }

  private async fsGetInfo(uri: string): Promise<{
    exists: boolean;
    isDirectory?: boolean;
    modificationTime?: number;
  }> {
    if (this.useLegacyExpoFileSystem) {
      return this.FileSystem.getInfoAsync(uri);
    }
    return this.FileSystem.Paths!.info(uri);
  }

  private async fsEnsureDir(uri: string): Promise<void> {
    const info = await this.fsGetInfo(uri);
    if (!info.exists) {
      if (this.useLegacyExpoFileSystem) {
        await this.FileSystem.makeDirectoryAsync(uri, { intermediates: true });
        return;
      }
      const dir = this.newDirectory(uri);
      if (!dir.exists) {
        dir.create({ intermediates: true });
      }
    }
  }

  private async fsReadText(uri: string): Promise<string> {
    if (this.useLegacyExpoFileSystem) {
      return this.FileSystem.readAsStringAsync(uri);
    }
    return this.newFile(uri).text();
  }

  private async fsWriteText(uri: string, contents: string): Promise<void> {
    if (this.useLegacyExpoFileSystem) {
      await this.FileSystem.writeAsStringAsync(uri, contents);
      return;
    }
    const result = this.newFile(uri).write(contents);
    await Promise.resolve(result);
  }

  private async fsUnlink(uri: string): Promise<void> {
    if (this.useLegacyExpoFileSystem) {
      const info = await this.fsGetInfo(uri);
      if (info.exists) {
        await this.FileSystem.deleteAsync(uri, { idempotent: true });
      }
      return;
    }
    const f = this.newFile(uri);
    if (f.exists) {
      f.delete();
    }
  }

  /**
   * Helper: create a File instance using the new expo-file-system API
   */
  private newFile(uri: string): ExpoModernFileLike {
    return new this.FileSystem.File!(uri);
  }

  /**
   * Helper: create a Directory instance using the new expo-file-system API
   */
  private newDirectory(uri: string): ExpoModernDirectoryLike {
    return new this.FileSystem.Directory!(uri);
  }

  /**
   * Get current scenario (async version for Expo FileSystem)
   * Tries local config first, then Metro endpoint as fallback
   */
  /** Scenario used for device file paths (set during initialize). */
  getActiveScenario(): string {
    return this.currentScenario;
  }

  private async getCurrentScenario(): Promise<string> {
    let launchScenario = getScenarioLaunchOverride();
    if (!launchScenario) {
      // Re-read native launch args in this module instance. setScenarioLaunchOverride
      // may have run against a different @sgedda/mockifyer-core copy than this provider.
      const fromLaunchArgs = tryGetScenarioFromLaunchArguments();
      if (fromLaunchArgs) {
        setScenarioLaunchOverride(fromLaunchArgs, { fromLaunchArguments: true });
        launchScenario = fromLaunchArgs;
        logger.info(
          `[ExpoFileSystemProvider] Using launch-argument scenario: ${fromLaunchArgs}`
        );
      }
    }
    if (launchScenario) {
      return launchScenario;
    }

    // Check environment variable
    const envScenario = process.env[ENV_VARS.MOCK_SCENARIO];
    if (envScenario) {
      return envScenario;
    }

    // Try to fetch from Metro endpoint FIRST (for React Native dev mode)
    // This allows dashboard changes to be picked up by the app immediately
    // Metro is the source of truth in development mode
    try {
      const metroPort = process.env.METRO_PORT ? parseInt(process.env.METRO_PORT, 10) : 8081;
      const metroUrl = `http://localhost:${metroPort}/mockifyer-scenario-config`;

      // Use fetch if available (React Native has global fetch)
      // Add cache-busting query parameter to ensure we get fresh data
      const cacheBustUrl = `${metroUrl}?t=${Date.now()}`;
      if (typeof fetch !== 'undefined') {
        const response = await fetch(cacheBustUrl, {
          // Add timeout to avoid hanging if Metro is not available
          signal: AbortSignal.timeout?.(2000) || undefined,
          // Disable cache to ensure fresh data
          cache: 'no-store',
        } as any);
        if (response.ok) {
          const data = await response.json() as { success?: boolean; currentScenario?: string };
          if (data.success && data.currentScenario) {
            // Always save to local config to keep it in sync with Metro
            const configPath = this.joinFsUri(this.mockDataPath, 'scenario-config.json');
            const config = {
              currentScenario: data.currentScenario,
              updatedAt: new Date().toISOString()
            };
            await this.fsWriteText(configPath, JSON.stringify(config, null, 2));
            logger.info(`[ExpoFileSystemProvider] ✅ Synced scenario config from Metro: ${data.currentScenario}`);
            return data.currentScenario;
          } else {
            logger.warn(
              `[ExpoFileSystemProvider] ⚠️ Metro scenario config sync failed: invalid response (expected success + currentScenario)`,
              data
            );
          }
        } else {
          logger.warn(
            `[ExpoFileSystemProvider] ⚠️ Metro scenario config sync failed: HTTP ${response.status} ${response.statusText || ''}`.trim()
          );
        }
      } else {
        logger.warn(
          '[ExpoFileSystemProvider] ⚠️ Metro scenario config sync skipped: global fetch is not available'
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(
        `[ExpoFileSystemProvider] ⚠️ Metro scenario config sync failed: ${message} — falling back to local scenario-config or default`
      );
    }

    // Fallback: Try to load from local scenario-config.json
    try {
      const configPath = this.joinFsUri(this.mockDataPath, 'scenario-config.json');
      const configInfo = await this.fsGetInfo(configPath);
      if (configInfo.exists) {
        const fileContent = await this.fsReadText(configPath);
        const config = JSON.parse(fileContent);
        if (config.currentScenario) {
          logger.info(`[ExpoFileSystemProvider] Using local scenario config: ${config.currentScenario} (Metro sync failed or unavailable)`);
          return config.currentScenario;
        }
      }
    } catch (error) {
      // Silently fail - file might not exist or be invalid
    }

    logger.info(`[ExpoFileSystemProvider] Using default scenario: ${DEFAULT_SCENARIO}`);
    return DEFAULT_SCENARIO;
  }

  /**
   * Get scenario folder path
   */
  private getScenarioPath(scenario?: string): string {
    const scenarioName = scenario || this.currentScenario;
    return this.joinFsUri(this.mockDataPath, scenarioName);
  }

  /**
   * Ensure scenario folder exists
   */
  private async ensureScenarioFolder(scenario?: string): Promise<string> {
    const scenarioPath = this.getScenarioPath(scenario);
    await this.fsEnsureDir(scenarioPath);
    return scenarioPath;
  }

  private async fsListJsonRecursive(dirUri: string, baseUri: string): Promise<string[]> {
    if (this.useLegacyExpoFileSystem) {
      const dirInfo = await this.fsGetInfo(dirUri);
      if (!dirInfo.exists || !dirInfo.isDirectory) {
        return [];
      }
      const names = await this.FileSystem.readDirectoryAsync(dirUri);
      const out: string[] = [];
      const prefix = `${baseUri.replace(/\/$/, '')}/`;
      for (const name of names) {
        const childUri = this.joinFsUri(dirUri, name);
        const childInfo = await this.fsGetInfo(childUri);
        if (childInfo.isDirectory) {
          if (isMockRecordingSidecarDir(name)) continue;
          out.push(...(await this.fsListJsonRecursive(childUri, baseUri)));
        } else if (name.endsWith('.json')) {
          const rel = childUri.startsWith(prefix) ? childUri.slice(prefix.length) : name;
          out.push(rel);
        }
      }
      return out;
    }
    try {
      const items = this.newDirectory(dirUri).list();
      const results: string[] = [];
      for (const item of items as any[]) {
        if (typeof this.FileSystem.Directory === 'function' && item instanceof this.FileSystem.Directory) {
          const dirName =
            String(item.uri || '')
              .replace(/\/+$/, '')
              .split('/')
              .pop() || '';
          if (isMockRecordingSidecarDir(dirName)) continue;
          results.push(...(await this.fsListJsonRecursive(item.uri as string, baseUri)));
        } else if (typeof item?.name === 'string' && item.name.endsWith('.json')) {
          const relUri = typeof item.uri === 'string' ? item.uri : '';
          const relative = relUri.startsWith(baseUri + '/')
            ? relUri.slice(baseUri.length + 1)
            : item.name;
          results.push(relative);
        }
      }
      return results;
    } catch {
      return [];
    }
  }

  async initialize(): Promise<void> {
    let fullPath: string;
    if (this.useLegacyExpoFileSystem) {
      const documentDir = this.FileSystem.documentDirectory as string;
      fullPath = this.joinFsUri(documentDir.replace(/\/$/, ''), this.mockDataPath.replace(/^\/*/, ''));
    } else {
      const documentDir = this.FileSystem.Paths!.document.uri;
      if (!documentDir) {
        throw new Error('Could not access document directory');
      }
      fullPath = documentDir.replace(/\/?$/, '') + '/' + this.mockDataPath.replace(/^\//, '');
    }

    await this.fsEnsureDir(fullPath);

    const existedInfo = await this.fsGetInfo(fullPath);
    if (existedInfo.exists) {
      logger.info(
        existedInfo.isDirectory !== false
          ? `[Mockifyer] Using mock data directory: ${fullPath}`
          : `[Mockifyer] Mock data path resolved: ${fullPath}`
      );
    }

    this.mockDataPath = fullPath;

    // Get current scenario and ensure scenario folder exists
    this.currentScenario = await this.getCurrentScenario();
    const scenarioPath = await this.ensureScenarioFolder();
    logger.info(`[Mockifyer] Using scenario: ${this.currentScenario} (path: ${scenarioPath})`);

    // Start file watching if enabled
    if (this.watchEnabled) {
      this.startFileWatching();
    }
  }

  /**
   * Start watching for file changes
   */
  private startFileWatching(): void {
    if (this.watchInterval) {
      return; // Already watching
    }

    logger.debug(`[ExpoFileSystemProvider] 🔄 Starting file watching (checking every ${this.watchIntervalMs}ms)`);

    this.watchInterval = setInterval(async () => {
      await this.checkForFileChanges();
    }, this.watchIntervalMs);
  }

  /**
   * Stop watching for file changes
   */
  private stopFileWatching(): void {
    if (this.watchInterval) {
      clearInterval(this.watchInterval);
      this.watchInterval = null;
      logger.debug('[ExpoFileSystemProvider] ⏹️ Stopped file watching');
    }
  }

  /**
   * Check for file changes and clear cache if files changed
   */
  private async checkForFileChanges(): Promise<void> {
    try {
      const files = await this.listMockFiles();
      let hasChanges = false;

      // Check if any files were added, removed, or modified
      const currentFileSet = new Set(files);
      const cachedFileSet = new Set(this.fileModTimes.keys());

      // Check for new or removed files
      if (currentFileSet.size !== cachedFileSet.size) {
        hasChanges = true;
      } else {
        // Check for modified files
        const scenarioPath = this.getScenarioPath();
        for (const file of files) {
          try {
            const filePath = this.joinFsUri(scenarioPath, file);
            const info = await this.fsGetInfo(filePath);
            const mtime = info.modificationTime;
            if (info.exists && mtime !== undefined) {
              const cachedMtime = this.fileModTimes.get(file);
              if (cachedMtime === undefined || cachedMtime !== mtime) {
                hasChanges = true;
                break;
              }
            }
          } catch {
            // Ignore errors checking individual files
          }
        }
      }

      if (hasChanges) {
        this.fileCache.clear();
        this.fileModTimes.clear();
        this.mockFileIndexPromise = null;
        this.lastFileCheckMs = Date.now();

        // Update modification times for current files
        const scenarioPath = this.getScenarioPath();
        for (const file of files) {
          try {
            const filePath = this.joinFsUri(scenarioPath, file);
            const info = await this.fsGetInfo(filePath);
            const mtime = info.modificationTime;
            if (info.exists && mtime !== undefined) {
              this.fileModTimes.set(file, mtime);
            }
          } catch {
            // Ignore errors
          }
        }

        // Notify callback if provided
        if (this.onFilesChanged) {
          this.onFilesChanged();
        }
      } else {
        // Update modification times even if no changes (for initial population)
        const scenarioPath = this.getScenarioPath();
        for (const file of files) {
          if (!this.fileModTimes.has(file)) {
            try {
              const filePath = this.joinFsUri(scenarioPath, file);
              const info = await this.fsGetInfo(filePath);
              const mtime = info.modificationTime;
              if (info.exists && mtime !== undefined) {
                this.fileModTimes.set(file, mtime);
              }
            } catch {
              // Ignore errors
            }
          }
        }
      }
    } catch (error) {
      // Silently fail - don't spam logs
      logger.debug('[ExpoFileSystemProvider] Error checking for file changes:', error);
    }
  }

  /**
   * Manually reload/refresh mock files
   * Clears the cache so files are re-read on next request
   * Also refreshes file modification times to detect changes
   */
  async reload(): Promise<void> {
    // Clear all caches
    this.fileCache.clear();
    this.fileModTimes.clear();
    this.mockFileIndexPromise = null;
    this.lastFileCheckMs = Date.now();

    // Force refresh of file modification times by re-reading directory
    // This ensures that synced files are detected on next request
    try {
      const files = await this.listMockFiles();

      // Update modification times
      const scenarioPath = this.getScenarioPath();
      for (const file of files) {
        try {
          const filePath = this.joinFsUri(scenarioPath, file);
          const info = await this.fsGetInfo(filePath);
          const mtime = info.modificationTime;
          if (info.exists && mtime !== undefined) {
            this.fileModTimes.set(file, mtime);
          }
        } catch {
          // Ignore errors for individual files
        }
      }
    } catch (error) {
      console.warn('[ExpoFileSystemProvider] ⚠️ Error refreshing file list during reload:', error);
    }

    if (this.onFilesChanged) {
      this.onFilesChanged();
    }
  }

  /**
   * Enable or disable file watching
   */
  setWatchEnabled(enabled: boolean): void {
    this.watchEnabled = enabled;
    if (enabled && !this.watchInterval) {
      this.startFileWatching();
    } else if (!enabled && this.watchInterval) {
      this.stopFileWatching();
    }
  }

  async save(mockData: MockData, options?: SaveMockOptions): Promise<void> {
    const requestUrl = mockData?.request?.url || '';
    if (shouldExcludeUrl(requestUrl, undefined)) {
      logger.debug(`[ExpoFileSystemProvider] ⚠️ Skipping save - request URL is excluded: ${requestUrl}`);
      return;
    }


    const scenarioPath = await this.ensureScenarioFolder(options?.scenario);

    // Check request limit before saving (only if limit is set via env var)
    const MAX_REQUESTS_PER_SCENARIO = process.env.MOCKIFYER_MAX_REQUESTS_PER_SCENARIO
      ? parseInt(process.env.MOCKIFYER_MAX_REQUESTS_PER_SCENARIO, 10)
      : undefined;
    if (MAX_REQUESTS_PER_SCENARIO !== undefined && !options?.relativePath) {
      try {
        const jsonFiles = (await this.fsListJsonRecursive(scenarioPath, scenarioPath))
          .filter(f => f !== 'scenario-config.json' && f !== 'date-config.json');

        if (jsonFiles.length >= MAX_REQUESTS_PER_SCENARIO) {
          const label = options?.scenario ?? this.currentScenario;
          const errorMessage = `Maximum ${MAX_REQUESTS_PER_SCENARIO} requests per scenario reached for scenario "${label}". Please delete some mock files or switch to a different scenario.`;
          logger.warn(`[Mockifyer] ⚠️ ${errorMessage}`);
          // Don't throw - just log and return to prevent app crash
          return;
        }
      } catch (error: any) {
        // If directory doesn't exist or can't read, that's okay - we'll create it
        // Ignore errors and continue (directory might not exist yet)
        logger.warn(`[ExpoFileSystemProvider] Could not check file count:`, error);
      }
    }

    let dir: string;
    let filename: string;
    let relativeFilename: string;
    if (options?.relativePath) {
      const normalized = options.relativePath.replace(/\\/g, '/').replace(/^\//, '');
      const lastSlash = normalized.lastIndexOf('/');
      dir = lastSlash >= 0 ? normalized.slice(0, lastSlash) : '';
      filename = lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
      relativeFilename = normalized;
    } else {
      const parts = getMockFilePath(mockData, formatDateStr(getCurrentDate()));
      dir = parts.dir;
      filename = parts.filename;
      relativeFilename = dir ? `${dir}/${filename}` : filename;
    }
    const filePath = this.joinFsUri(scenarioPath, relativeFilename);

    // Ensure subdirectory exists
    if (dir) {
      await this.fsEnsureDir(this.joinFsUri(scenarioPath, dir));
    }

    // Write to file
    try {
      await this.fsWriteText(filePath, JSON.stringify(mockData, null, 2));

      // Update modification time cache
      const infoAfter = await this.fsGetInfo(filePath);
      const mtime = infoAfter.modificationTime;
      if (infoAfter.exists && mtime !== undefined) {
        this.fileModTimes.set(relativeFilename, mtime);
      }
    } catch (error) {
      logger.error(`[ExpoFileSystemProvider] ❌ Error saving mock file:`, error);
      throw error;
    }

    this.indexSavedMockFile(scenarioPath, relativeFilename, mockData);
  }

  /** Keep a built (or building) index current without rescanning the folder. */
  private indexSavedMockFile(scenarioPath: string, file: string, mockData: MockData): void {
    if (!mockData?.request || typeof mockData.request !== 'object') {
      return;
    }
    // Chain onto the raw build promise. Do not await the read-side follower:
    // that follower waits for this chain, and awaiting it here would deadlock.
    const pending = this.ensureMockFileIndex();
    this.mockFileIndexPromise = pending.then((index) => {
      if (index.scenarioPath === scenarioPath) {
        index.upsert(file, mockData.request);
      }
      return index;
    });
  }

  /** Start (or return) the in-flight index build. Callers that serve traffic use {@link readSettledMockFileIndex}. */
  private ensureMockFileIndex(): Promise<MockFileIndex> {
    this.mockFileIndexPromise ??= this.buildMockFileIndex();
    return this.mockFileIndexPromise;
  }

  /**
   * Index to serve a lookup from. A save that lands while the folder scan is in
   * flight chains an upsert onto the build promise; a lookup that already awaited
   * the build would otherwise miss that file and call the real API.
   * File-change checks can also drop the promise; follow the replacement.
   */
  private async readSettledMockFileIndex(): Promise<MockFileIndex> {
    let pending = this.ensureMockFileIndex();
    for (;;) {
      const index = await pending;
      const latest = this.mockFileIndexPromise;
      if (latest === pending) return index;
      if (!latest) {
        pending = this.ensureMockFileIndex();
        continue;
      }
      pending = latest;
    }
  }

  private async buildMockFileIndex(): Promise<MockFileIndex> {
    const scenarioPath = this.getScenarioPath();
    const index = new MockFileIndex(scenarioPath);
    for (const file of await this.listMockFiles()) {
      try {
        const mockData = await this.readMockFile(scenarioPath, file);
        if (mockData) {
          index.upsert(file, mockData.request);
        }
        // Cache modification time to avoid false-positive change detection
        const filePath = this.joinFsUri(scenarioPath, file);
        const info = await this.fsGetInfo(filePath);
        if (info.exists && info.modificationTime !== undefined) {
          this.fileModTimes.set(file, info.modificationTime);
        }
      } catch (error) {
        logger.warn(`[Mockifyer] Failed to index mock file ${file}:`, error);
      }
    }
    logger.debug(`[ExpoFileSystemProvider] Indexed mock files in ${scenarioPath}`);
    return index;
  }

  /**
   * Read and parse one mock file; `undefined` for files that are not servable mocks
   * (no request, or corrupted by a sync-endpoint loop). Throws on read / JSON errors.
   */
  private async readMockFile(scenarioPath: string, file: string): Promise<MockData | undefined> {
    const fileContent = await this.fsReadText(this.joinFsUri(scenarioPath, file));
    if (includesAnyMarker(fileContent, CORRUPT_MOCK_FILE_MARKERS)) {
      logger.debug(`[ExpoFileSystemProvider] ⚠️ Skipping corrupted file ${file} - contains Mockifyer sync endpoint`);
      return undefined;
    }
    const mockData: MockData = JSON.parse(fileContent);
    if (!mockData?.request || typeof mockData.request !== 'object') {
      return undefined;
    }
    if (includesAnyMarker(mockData.request.url || '', SYNC_ENDPOINT_URL_MARKERS)) {
      logger.debug(`[ExpoFileSystemProvider] ⚠️ Skipping corrupted file ${file} - request URL is a sync endpoint`);
      return undefined;
    }
    return mockData;
  }

  /**
   * Load override groups for the current scenario using expo-file-system.
   * This is the Expo equivalent of `ensureOverrideGroupRuntimeForScenarioPath`.
   */
  private async loadOverrideGroupsForScenario(options?: {
    clientId?: string | null;
    explicitGroupId?: string | null;
    laneGroupId?: string | null;
  }): Promise<void> {
    const scenarioPath = this.getScenarioPath();
    try {
      const { 
        replaceRegisteredOverrideGroups, 
        setActiveOverrideGroup,
        setOverrideGroupRuntimeScenarioPath 
      } = await import('../utils/override-group-runtime');
      const {
        validateMockOverrideGroup,
        normalizeMockOverrideGroup,
      } = await import('../utils/override-group');
      const { 
        OVERRIDE_GROUPS_DIR_NAME, 
        OVERRIDE_GROUP_CONFIG_FILENAME,
        overrideGroupConfigFilenameForClient 
      } = await import('../types/override-group');
      const { 
        resolveActiveOverrideGroupId,
        readOverrideGroupIdFromEnv 
      } = await import('../utils/override-group-resolve');

      setOverrideGroupRuntimeScenarioPath(scenarioPath);

      // Read default override-group-config.json
      const configPath = this.joinFsUri(scenarioPath, OVERRIDE_GROUP_CONFIG_FILENAME);
      let defaultGroup: string | null = null;
      try {
        const configInfo = await this.fsGetInfo(configPath);
        if (configInfo.exists) {
          const configText = await this.fsReadText(configPath);
          const config = JSON.parse(configText);
          defaultGroup = typeof config.currentGroup === 'string' && config.currentGroup.trim()
            ? config.currentGroup.trim()
            : null;
        }
      } catch {
        // Config file doesn't exist or is invalid
      }

      // Read per-lane/client config if clientId provided
      let laneGroup: string | null = null;
      const clientId = typeof options?.clientId === 'string' && options.clientId.trim()
        ? options.clientId.trim()
        : null;
      
      if (typeof options?.laneGroupId === 'string' || options?.laneGroupId === null) {
        laneGroup = options.laneGroupId == null || options.laneGroupId === ''
          ? null
          : String(options.laneGroupId).trim() || null;
      } else if (clientId) {
        const laneConfigFilename = overrideGroupConfigFilenameForClient(clientId);
        const laneConfigPath = this.joinFsUri(scenarioPath, laneConfigFilename);
        try {
          const laneInfo = await this.fsGetInfo(laneConfigPath);
          if (laneInfo.exists) {
            const laneText = await this.fsReadText(laneConfigPath);
            const laneConfig = JSON.parse(laneText);
            laneGroup = typeof laneConfig.currentGroup === 'string' && laneConfig.currentGroup.trim()
              ? laneConfig.currentGroup.trim()
              : null;
          }
        } catch {
          // Lane config doesn't exist or is invalid
        }
      }

      // Read all override group files from override-groups/
      const groupsDir = this.joinFsUri(scenarioPath, OVERRIDE_GROUPS_DIR_NAME);
      const groups: any[] = [];
      try {
        const groupsDirInfo = await this.fsGetInfo(groupsDir);
        if (groupsDirInfo.exists && groupsDirInfo.isDirectory) {
          const files = this.useLegacyExpoFileSystem
            ? await this.FileSystem.readDirectoryAsync(groupsDir)
            : this.newDirectory(groupsDir).list().map((item: any) => item.name);

          for (const name of files) {
            if (!name.endsWith('.json')) continue;
            try {
              const filePath = this.joinFsUri(groupsDir, name);
              const raw = await this.fsReadText(filePath);
              const parsed = JSON.parse(raw);
              const err = validateMockOverrideGroup(parsed);
              if (!err) {
                groups.push(normalizeMockOverrideGroup(parsed));
              }
            } catch {
              // Skip invalid group files
            }
          }
        }
      } catch {
        // Groups directory doesn't exist
      }

      replaceRegisteredOverrideGroups(groups, scenarioPath);
      
      // Resolve active group using precedence: explicit → env → lane → default
      const explicit = options?.explicitGroupId ?? null;
      const envGroup = readOverrideGroupIdFromEnv();
      const knownIds = groups.map((g: any) => g.id);
      const currentGroup = resolveActiveOverrideGroupId({
        explicitGroupId: explicit,
        envGroupId: envGroup,
        laneGroupId: laneGroup,
        defaultGroupId: defaultGroup,
        knownGroupIds: knownIds,
      });

      setActiveOverrideGroup(currentGroup, scenarioPath);
    } catch {
      // Override group modules not available or error loading - continue without groups
    }
  }

  async findExactMatch(
    request: StoredRequest,
    requestKey: string,
    options?: { 
      includePassthroughMocks?: boolean;
      matchingConfig?: { ignoreQueryParams?: string[]; originRelative?: boolean };
    }
  ): Promise<CachedMockData | undefined> {
    const includePassthroughMocks = options?.includePassthroughMocks === true;
    const matchingConfig = options?.matchingConfig;
    const scenarioPath = this.getScenarioPath();
    
    // Check for file changes only if enough time has passed and index exists (catches Metro sync, external writes)
    const now = Date.now();
    if (this.mockFileIndexPromise && now - this.lastFileCheckMs >= this.minFileCheckIntervalMs) {
      this.lastFileCheckMs = now;
      await this.checkForFileChanges();
    }
    
    // Hydrate override groups for this scenario before matching
    await this.loadOverrideGroupsForScenario();
    
    // Check cache first, but verify file hasn't been modified
    const cached = this.fileCache.get(requestKey);
    if (cached) {
      // Verify the cached file still exists and hasn't been modified
      try {
        const filePath = cached.content.filePath;
        const info = await this.fsGetInfo(filePath);

        if (info.exists) {
          const currentMtime = info.modificationTime ?? Date.now();
          const cachedMtime = cached.mtime;

          // If file hasn't changed, return cached result
          if (currentMtime === cachedMtime) {
            // Re-validate that the mock should still be included (group config might have changed)
            if (mockShouldBeIncludedInRequestMatch(cached.content.mockData, {
              includePassthroughMocks,
              filename: cached.content.filename,
              scenarioPath,
            })) {
              return cached.content;
            }
            // Mock no longer matches (e.g. due to group change), clear cache and re-read
            this.fileCache.delete(requestKey);
          } else {
            // File has been modified, clear cache entry and re-read
            this.fileCache.delete(requestKey);
          }
        } else {
          // File no longer exists, clear cache
          this.fileCache.delete(requestKey);
        }
      } catch (error) {
        // Error checking file, clear cache and re-read
        console.warn(`[ExpoFileSystemProvider] Error checking cached file, clearing cache:`, error);
        this.fileCache.delete(requestKey);
      }
    }
    // CRITICAL: Never try to match sync endpoint requests - they should never be mocked
    if (
      includesAnyMarker(request?.url || '', SYNC_ENDPOINT_URL_MARKERS) ||
      includesAnyMarker(requestKey, SYNC_ENDPOINT_URL_MARKERS)
    ) {
      return undefined;
    }

    const index = await this.readSettledMockFileIndex();

    // Collect all matching files with their modification times
    const matches: Array<{ file: string; filePath: string; mockData: MockData; mtime: number }> = [];

    // When we have matching config, scan all files since the index was built without config
    const filesToCheck = (matchingConfig?.originRelative || matchingConfig?.ignoreQueryParams)
      ? await this.listMockFiles()
      : index.filesForRequestKey(requestKey);

    for (const file of filesToCheck) {
      try {
        const filePath = this.joinFsUri(scenarioPath, file);
        const mockData = await this.readMockFile(scenarioPath, file);
        if (!mockData) {
          continue;
        }

        // Regenerate the mock's key with the matching config to compare with the request key
        const mockKey = generateRequestKey(mockData.request, matchingConfig);
        if (
          mockKey === requestKey &&
          mockShouldBeIncludedInRequestMatch(mockData, {
            includePassthroughMocks,
            filename: file,
            scenarioPath,
          })
        ) {
          // Get file modification time
          let fileMtime = Date.now();
          try {
            const info = await this.fsGetInfo(filePath);
            fileMtime = info.modificationTime ?? Date.now();
          } catch {
            fileMtime = Date.now();
          }

          matches.push({ file, filePath, mockData, mtime: fileMtime });
        }
      } catch (error) {
        logger.warn(`[Mockifyer] Failed to load mock file ${file}:`, error);
      }
    }

    // If we found matches, use the one with the latest modification time
    if (matches.length > 0) {
      // Sort by modification time (newest first)
      matches.sort((a, b) => b.mtime - a.mtime);
      const bestMatch = matches[0];


      // Cache the result
      try {
        const infoBest = await this.fsGetInfo(bestMatch.filePath);
        const cachedResult: CachedMockData = {
          mockData: bestMatch.mockData,
          filename: bestMatch.file,
          filePath: bestMatch.filePath
        };
        this.fileCache.set(requestKey, {
          mtime: infoBest.modificationTime ?? bestMatch.mtime,
          content: cachedResult
        });
      } catch {
        // Ignore cache errors
      }

      return {
        mockData: bestMatch.mockData,
        filename: bestMatch.file,
        filePath: bestMatch.filePath
      };
    }

    logger.debug(`[ExpoFileSystemProvider] ⚠️ No exact match found`);
    return undefined;
  }

  async findAllForSimilarMatch(
    request: StoredRequest,
    options?: { 
      ignoreQueryParams?: Array<string | RegExp>;
      queryParamsBehavior?: 'strict' | 'ignore';
    }
  ): Promise<CachedMockData[]> {
    // CRITICAL: Never try to match sync endpoint requests - they should never be mocked
    const requestUrl = request?.url || '';
    if (includesAnyMarker(requestUrl, SYNC_ENDPOINT_URL_MARKERS)) {
      logger.debug(`[ExpoFileSystemProvider] ⚠️ Skipping findAllForSimilarMatch - request URL is a sync endpoint: ${requestUrl}`);
      return [];
    }

    const requestPathMethod = mockPathMethodKey(request);
    if (!requestPathMethod) {
      return [];
    }

    const queryBehavior = options?.queryParamsBehavior || 'strict';

    // Check for file changes only if enough time has passed and index exists (catches Metro sync, external writes)
    const now = Date.now();
    if (this.mockFileIndexPromise && now - this.lastFileCheckMs >= this.minFileCheckIntervalMs) {
      this.lastFileCheckMs = now;
      await this.checkForFileChanges();
    }
    
    const index = await this.readSettledMockFileIndex();
    const scenarioPath = this.getScenarioPath();
    
    // Hydrate override groups for this scenario before matching
    await this.loadOverrideGroupsForScenario();
    
    const results: CachedMockData[] = [];
    
    // Apply ignoreQueryParams filter BEFORE conflict check
    const rawRequestQueryParams = request.queryParams || {};
    const requestQueryParams = queryBehavior === 'ignore' 
      ? {} 
      : filterIgnoredQueryParams(rawRequestQueryParams, options?.ignoreQueryParams);

    for (const file of index.filesForPathMethod(request)) {
      try {
        const filePath = this.joinFsUri(scenarioPath, file);
        const mockData = await this.readMockFile(scenarioPath, file);
        if (!mockData || mockPathMethodKey(mockData.request) !== requestPathMethod) {
          continue;
        }

        if (mockShouldBeIncludedInRequestMatch(mockData, {
          includePassthroughMocks: false,
          filename: file,
          scenarioPath,
        })) {
          // Apply ignoreQueryParams filter BEFORE conflict check
          const rawMockQueryParams = mockData.request.queryParams || {};
          const mockQueryParams = queryBehavior === 'ignore' 
            ? {} 
            : filterIgnoredQueryParams(rawMockQueryParams, options?.ignoreQueryParams);
          
          // Calculate query param match score
          let matchingParams = 0;
          let conflictingParams = false;
          
          // Check for conflicting params (same key, different value)
          for (const [key, value] of Object.entries(requestQueryParams)) {
            if (key in mockQueryParams) {
              if (String(mockQueryParams[key]) === String(value)) {
                matchingParams++;
              } else {
                conflictingParams = true;
                break;
              }
            }
          }
          
          // Skip candidates with conflicting query params
          if (!conflictingParams) {
            results.push({ 
              mockData, 
              filename: file, 
              filePath,
              matchScore: matchingParams,
            } as CachedMockData & { matchScore: number });
          }
        }
      } catch (error) {
        logger.warn(`[Mockifyer] Failed to load mock file ${file}:`, error);
      }
    }

    // Sort by match score (descending), then by timestamp (newest first)
    return results.sort((a, b) => {
      const scoreA = (a as CachedMockData & { matchScore?: number }).matchScore || 0;
      const scoreB = (b as CachedMockData & { matchScore?: number }).matchScore || 0;
      
      if (scoreB !== scoreA) {
        return scoreB - scoreA;
      }
      
      const timeA = new Date(a.mockData.timestamp).getTime();
      const timeB = new Date(b.mockData.timestamp).getTime();
      return timeB - timeA;
    });
  }

  async exists(_requestKey: string): Promise<boolean> {
    // For filesystem provider, we can't efficiently check existence by key
    // without reading all files. This will be handled by findExactMatch
    return false;
  }

  async getAll(): Promise<MockData[]> {
    const files = await this.listMockFiles();
    const scenarioPath = this.getScenarioPath();
    const results: MockData[] = [];

    for (const file of files) {
      try {
        const mockData = await this.readMockFile(scenarioPath, file);
        if (mockData) {
          results.push(mockData);
        }
      } catch (error) {
        logger.warn(`[Mockifyer] Failed to load mock file ${file}:`, error);
      }
    }

    return results;
  }

  /**
   * List all JSON files in the mock data directory (relative to scenario folder)
   */
  private async listMockFiles(): Promise<string[]> {
    try {
      const scenarioPath = this.getScenarioPath();
      logger.debug(
        `[ExpoFileSystemProvider] listMockFiles - Reading from scenario: ${this.currentScenario}, path: ${scenarioPath}`
      );
      const pathInfo = await this.fsGetInfo(scenarioPath);
      if (!pathInfo.exists || !pathInfo.isDirectory) {
        logger.debug(
          `[ExpoFileSystemProvider] listMockFiles - Scenario directory does not exist: ${scenarioPath}`
        );
        return [];
      }

      const files = await this.fsListJsonRecursive(scenarioPath, scenarioPath);
      logger.debug(
        `[ExpoFileSystemProvider] listMockFiles - Found ${files.length} files in scenario ${this.currentScenario}`
      );
      return files;
    } catch (error) {
      logger.warn(`[Mockifyer] Failed to list mock files:`, error);
      return [];
    }
  }

  /**
   * Get the full path to the mock data directory
   */
  getMockDataPath(): string {
    return this.mockDataPath;
  }

  /**
   * Load a promoted pool response fixture from device storage (`pool/responses/{id}.json`).
   * Used for serve-time `$pool` resolution when Node `fs` is unavailable.
   */
  async loadPoolResponseItem(id: string): Promise<PoolResponseItem | undefined> {
    if (!POOL_ID_PATTERN.test(id)) {
      return undefined;
    }
    const filePath = this.joinFsUri(this.mockDataPath, POOL_DIR_NAME, POOL_RESPONSES_DIR, `${id}.json`);
    try {
      const info = await this.fsGetInfo(filePath);
      if (!info.exists) {
        return undefined;
      }
      const raw = await this.fsReadText(filePath);
      const parsed = JSON.parse(raw) as unknown;
      const validationError = validatePoolResponseItem(parsed);
      if (validationError) {
        logger.warn(
          `[ExpoFileSystemProvider] Invalid pool response "${id}": ${validationError}`
        );
        return undefined;
      }
      return parsed as PoolResponseItem;
    } catch (error) {
      logger.warn(`[ExpoFileSystemProvider] Failed to load pool response "${id}":`, error);
      return undefined;
    }
  }

  /**
   * Cleanup resources (stop file watching)
   */
  close(): void {
    this.stopFileWatching();
  }

  /**
   * Clear all mock files from the directory
   */
  async clearAll(): Promise<void> {
    try {
      const files = await this.listMockFiles();
      logger.debug(`[ExpoFileSystemProvider] clearAll - Deleting ${files.length} mock files`);

      const scenarioPath = this.getScenarioPath();
      for (const file of files) {
        const filePath = this.joinFsUri(scenarioPath, file);
        try {
          await this.fsUnlink(filePath);
        } catch (error) {
          logger.warn(`[ExpoFileSystemProvider] Failed to delete ${file}:`, error);
        }
      }

      // Clear cache after deleting files
      this.fileCache.clear();
      this.mockFileIndexPromise = null;

    } catch (error) {
      logger.error(`[ExpoFileSystemProvider] ❌ Error clearing mock files:`, error);
      throw error;
    }
  }
}


