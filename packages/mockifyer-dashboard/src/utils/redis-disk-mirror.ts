import fs from 'fs';
import path from 'path';
import type { MockData } from '@sgedda/mockifyer-core';
import {
  getScenarioFolderPath,
  ensureScenarioFolder,
  shouldExcludeUrl,
  checkRequestLimit,
  generateRequestKey,
} from '@sgedda/mockifyer-core';
import { RedisMockStore } from './redis-mock-store';
import { getAllJsonFiles } from './json-files';

/**
 * Stable relative path under a scenario folder for a mock mirrored from Redis proxy recording.
 * Matches the pseudo-path used in scenario bundles (`redis/<hash>.json`).
 */
export function mirroredMockRelativePath(hash: string): string {
  return `redis/${hash}.json`;
}

/**
 * Find a mock on disk for the given scenario whose canonical hash matches {@link RedisMockStore.hashForMock}.
 * Walks all `.json` files under `mockDataPath/<scenario>/` recursively (same as filesystem provider matching).
 */
export function findMockOnDiskByRequestHash(
  mockDataPath: string,
  scenarioName: string,
  hash: string
): { mockData: MockData; filename: string } | null {
  const scenarioPath = getScenarioFolderPath(mockDataPath, scenarioName);
  if (!fs.existsSync(scenarioPath)) {
    return null;
  }
  for (const filePath of getAllJsonFiles(scenarioPath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const mockData = JSON.parse(raw) as MockData;
      if (!mockData?.request || typeof mockData.request !== 'object') {
        continue;
      }
      if (RedisMockStore.hashForMock(mockData) !== hash) {
        continue;
      }
      return {
        mockData,
        filename: path.relative(scenarioPath, filePath).replace(/\\/g, '/'),
      };
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Disk fallback for proxy matching when the client sent `requestMatching.ignoreQueryParams`
 * (or originRelative). Regenerates each file's request key with the same config.
 */
export function findMockOnDiskWithMatchingConfig(
  mockDataPath: string,
  scenarioName: string,
  requestKey: string,
  matchingConfig: { ignoreQueryParams?: Array<string | RegExp>; originRelative?: boolean }
): { mockData: MockData; filename: string; hash: string } | null {
  if (!matchingConfig?.ignoreQueryParams?.length && !matchingConfig?.originRelative) {
    return null;
  }
  const scenarioPath = getScenarioFolderPath(mockDataPath, scenarioName);
  if (!fs.existsSync(scenarioPath)) {
    return null;
  }
  const matches: Array<{ mockData: MockData; filename: string; hash: string }> = [];
  for (const filePath of getAllJsonFiles(scenarioPath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const mockData = JSON.parse(raw) as MockData;
      if (!mockData?.request || typeof mockData.request !== 'object') {
        continue;
      }
      const mockKey = generateRequestKey(mockData.request, matchingConfig);
      if (mockKey !== requestKey) {
        continue;
      }
      matches.push({
        mockData,
        filename: path.relative(scenarioPath, filePath).replace(/\\/g, '/'),
        hash: RedisMockStore.hashForMock(mockData),
      });
    } catch {
      continue;
    }
  }
  if (matches.length === 0) {
    return null;
  }
  matches.sort((a, b) => {
    const timeA = new Date(a.mockData.timestamp || 0).getTime();
    const timeB = new Date(b.mockData.timestamp || 0).getTime();
    return timeB - timeA;
  });
  return matches[0] ?? null;
}

/**
 * Persist a recorded mock to disk under `mockDataPath/<scenario>/redis/<hash>.json` for version control.
 * Overwrites if the same hash is recorded again. Respects {@link checkRequestLimit} and URL exclusion.
 */
export function mirrorRecordedMockToDisk(params: {
  mockDataPath: string;
  scenarioName: string;
  hash: string;
  mockData: MockData;
}): void {
  const { mockDataPath, scenarioName, hash, mockData } = params;
  const requestUrl = mockData?.request?.url || '';
  if (shouldExcludeUrl(requestUrl, undefined)) {
    return;
  }
  const limitCheck = checkRequestLimit(mockDataPath);
  if (limitCheck.limitReached && limitCheck.error) {
    console.warn(`[Mockifyer Dashboard] Redis disk mirror: ${limitCheck.error.message}`);
    return;
  }
  ensureScenarioFolder(mockDataPath, scenarioName);
  const scenarioPath = getScenarioFolderPath(mockDataPath, scenarioName);
  const rel = mirroredMockRelativePath(hash);
  const filePath = path.join(scenarioPath, 'redis', `${hash}.json`);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(mockData, null, 2));
  console.log(`[Mockifyer Dashboard] Mirrored recorded mock to disk: ${scenarioName}/${rel}`);
}
