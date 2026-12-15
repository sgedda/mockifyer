/**
 * Startup snapshot + restore for hosted demo mode.
 *
 * Captures the mock-data directory (and SQLite DB when used) into a temp folder.
 * POST /api/demo/reset copies the snapshot back and clears cached stores.
 * Redis provider is not supported for reset (hosted demo uses filesystem/sqlite).
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import type { DashboardContextConfig } from './dashboard-context';
import {
  closeCachedDashboardMockStores,
  resolveDashboardSqlitePath,
} from './create-dashboard-mock-store';
import { closeCachedNetworkLogStores } from './network-log-store';

export interface DemoBaselineSnapshot {
  /** Absolute path to the live mock-data root. */
  mockDataPath: string;
  /** Absolute path to the immutable baseline copy. */
  baselineDir: string;
  provider: DashboardContextConfig['provider'];
  /** Absolute sqlite DB path when provider is sqlite (may sit inside mockDataPath). */
  sqlitePath: string | null;
  /** Global scenario at process start (restored on reset). */
  initialScenario: string;
}

function readInitialScenario(mockDataPath: string): string {
  const configPath = path.join(mockDataPath, 'scenario-config.json');
  try {
    if (!fs.existsSync(configPath)) return 'default';
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      currentScenario?: unknown;
    };
    const scenario =
      typeof raw.currentScenario === 'string' && raw.currentScenario.trim()
        ? raw.currentScenario.trim()
        : 'default';
    return scenario;
  } catch {
    return 'default';
  }
}

function copyRecursive(src: string, dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
}

function emptyDirectory(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    return;
  }
  for (const entry of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

/**
 * Copy live mock-data (and sqlite DB if outside that tree) into a temp baseline.
 */
export function captureDemoBaseline(
  mockDataPath: string,
  config: DashboardContextConfig
): DemoBaselineSnapshot {
  const resolvedMockData = path.resolve(mockDataPath);
  const baselineDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-demo-baseline-'));
  const mockBaseline = path.join(baselineDir, 'mock-data');

  if (fs.existsSync(resolvedMockData)) {
    copyRecursive(resolvedMockData, mockBaseline);
  } else {
    fs.mkdirSync(mockBaseline, { recursive: true });
  }

  let sqlitePath: string | null = null;
  if (config.provider === 'sqlite') {
    sqlitePath = resolveDashboardSqlitePath(resolvedMockData, config);
    const sqliteInsideMockData =
      sqlitePath === resolvedMockData ||
      sqlitePath.startsWith(resolvedMockData + path.sep);
    if (!sqliteInsideMockData && fs.existsSync(sqlitePath)) {
      const sqliteBaseline = path.join(baselineDir, 'sqlite.db');
      copyRecursive(sqlitePath, sqliteBaseline);
    }
  }

  const initialScenario = readInitialScenario(resolvedMockData);

  return {
    mockDataPath: resolvedMockData,
    baselineDir,
    provider: config.provider ?? 'filesystem',
    sqlitePath,
    initialScenario,
  };
}

/**
 * Restore mock-data (and sqlite) from the startup baseline and drop shared caches.
 */
export async function restoreDemoBaseline(snapshot: DemoBaselineSnapshot): Promise<{
  scenario: string;
}> {
  if (snapshot.provider === 'redis') {
    throw new Error(
      'Demo reset is not supported with the redis provider. Use filesystem or sqlite for hosted demos.'
    );
  }

  await closeCachedDashboardMockStores();
  await closeCachedNetworkLogStores();

  const mockBaseline = path.join(snapshot.baselineDir, 'mock-data');
  emptyDirectory(snapshot.mockDataPath);
  if (fs.existsSync(mockBaseline)) {
    // Copy contents into mockDataPath (not nest mock-data/mock-data)
    for (const entry of fs.readdirSync(mockBaseline)) {
      copyRecursive(path.join(mockBaseline, entry), path.join(snapshot.mockDataPath, entry));
    }
  }

  if (snapshot.provider === 'sqlite' && snapshot.sqlitePath) {
    const sqliteInsideMockData =
      snapshot.sqlitePath === snapshot.mockDataPath ||
      snapshot.sqlitePath.startsWith(snapshot.mockDataPath + path.sep);
    const sqliteBaseline = path.join(snapshot.baselineDir, 'sqlite.db');
    if (!sqliteInsideMockData && fs.existsSync(sqliteBaseline)) {
      fs.mkdirSync(path.dirname(snapshot.sqlitePath), { recursive: true });
      copyRecursive(sqliteBaseline, snapshot.sqlitePath);
    }
  }

  // Ensure global scenario matches startup even if scenario-config was deleted mid-session
  const configPath = path.join(snapshot.mockDataPath, 'scenario-config.json');
  try {
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(configPath)) {
      existing = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
    }
    existing.currentScenario = snapshot.initialScenario;
    fs.writeFileSync(configPath, JSON.stringify(existing, null, 2), 'utf8');
  } catch {
    fs.writeFileSync(
      configPath,
      JSON.stringify({ currentScenario: snapshot.initialScenario }, null, 2),
      'utf8'
    );
  }

  return { scenario: snapshot.initialScenario };
}
