import fs from 'fs';
import path from 'path';
import { ENV_VARS } from '@sgedda/mockifyer-core';
import {
  arePoolRefsEnabled,
  collectPoolRefIds,
  containsPoolRefs,
  createServeTimePoolResponseLoader,
  createServeTimeClock,
  isUsableNodeLikePoolFs,
  loadPersistedRuntimeEnabled,
  resolveRuntimeEnabledStorage,
  scheduleRuntimeDateSyncFromConfig,
  shouldActivateMockifyerForReactNative,
  startMetroAtlasRuntimeSync,
  syncMockifyerFromMetroAtlasSession,
  tryGetScenarioFromLaunchArguments,
  buildAtlasLiveStreamHtml,
  ATLAS_LIVE_STREAM_PATH,
  replayNetworkEventWithIncludeTrace,
  ATLAS_TRACE_REPLAY_PATH,
  isMetroAtlasCaptureSessionActive,
  setMetroAtlasCaptureSessionActive,
  ATLAS_CAPTURE_SESSION_PATH,
  MOCKIFYER_METRO_STREAM_BASE_HEADER,
  sanitizeAtlasMetroStreamBaseUrl,
  normalizeDashboardBaseUrl,
  pullDashboardDescendantsForParents,
  selectNewDashboardDescendantHops,
  appendParamsToUrl,
  resolveNetworkEventReplayUrl,
  applyPersistedHopIds,
  mergeMockParentRequestIds,
  readMockParentRequestIds,
  INLINE_TRACE_ATTACHMENT,
  REDACTED_SECRET_PLACEHOLDER,
  prepareLocalInboundParentStub,
  ensureLocalInboundParentStubSaved,
  inboundParentStubFilename,
  clampRecordingFilename,
  getMockFilePath,
  detectStreamKind,
  createReplayReadableStream,
  supportsReadableStreamBody,
  summarizeStoredStream,
  ensureWebRuntimeConfigLoaded,
  resolveWebClientIdFromRuntimeSources,
  resolveWebDashboardUrl,
  saveWebDashboardUrlToLocalStorage,
  setRuntimeDateManipulation,
  syncRuntimeDateManipulationFromDashboard,
  getCurrentDate,
} from '../packages/mockifyer-core/src/index.react-native';
import {
  ENV_VARS as ENV_VARS_FROM_RN_ENTRY,
  setupMockifyer,
  setupMockifyerForReactNative,
} from '../packages/mockifyer-fetch/src/react-native';

describe('mockifyer-fetch React Native entry', () => {
  it('preserves package-root exports when the react-native condition is selected', () => {
    expect(typeof setupMockifyer).toBe('function');
    expect(typeof setupMockifyerForReactNative).toBe('function');
    expect(ENV_VARS_FROM_RN_ENTRY).toBe(ENV_VARS);
  });

  it('exports Metro-called helpers that live outside the Node-only modules', () => {
    expect(typeof scheduleRuntimeDateSyncFromConfig).toBe('function');
    expect(typeof createServeTimePoolResponseLoader).toBe('function');
    expect(typeof createServeTimeClock).toBe('function');
    expect(typeof isUsableNodeLikePoolFs).toBe('function');
    expect(typeof arePoolRefsEnabled).toBe('function');
    expect(typeof containsPoolRefs).toBe('function');
    expect(typeof collectPoolRefIds).toBe('function');
    expect(typeof buildAtlasLiveStreamHtml).toBe('function');
    expect(ATLAS_LIVE_STREAM_PATH).toBe('/mockifyer-atlas-live');
    expect(typeof replayNetworkEventWithIncludeTrace).toBe('function');
    expect(ATLAS_TRACE_REPLAY_PATH).toBe('/mockifyer-atlas-trace');
    expect(typeof isMetroAtlasCaptureSessionActive).toBe('function');
    expect(typeof setMetroAtlasCaptureSessionActive).toBe('function');
    expect(ATLAS_CAPTURE_SESSION_PATH).toBe('/mockifyer-atlas-capture');
    expect(MOCKIFYER_METRO_STREAM_BASE_HEADER).toBe(
      'x-mockifyer-metro-stream-base'
    );
    expect(typeof sanitizeAtlasMetroStreamBaseUrl).toBe('function');
    expect(typeof normalizeDashboardBaseUrl).toBe('function');
    expect(typeof pullDashboardDescendantsForParents).toBe('function');
    expect(typeof selectNewDashboardDescendantHops).toBe('function');
    expect(typeof appendParamsToUrl).toBe('function');
    expect(typeof resolveNetworkEventReplayUrl).toBe('function');
    expect(typeof startMetroAtlasRuntimeSync).toBe('function');
    expect(typeof syncMockifyerFromMetroAtlasSession).toBe('function');
    expect(typeof applyPersistedHopIds).toBe('function');
    expect(typeof mergeMockParentRequestIds).toBe('function');
    expect(typeof readMockParentRequestIds).toBe('function');
    expect(INLINE_TRACE_ATTACHMENT).toEqual({ sibling: 'sibling', wrap: 'wrap' });
    expect(REDACTED_SECRET_PLACEHOLDER).toBe('[REDACTED]');
    expect(typeof prepareLocalInboundParentStub).toBe('function');
    expect(typeof ensureLocalInboundParentStubSaved).toBe('function');
    expect(typeof inboundParentStubFilename).toBe('function');
    expect(typeof clampRecordingFilename).toBe('function');
    expect(typeof getMockFilePath).toBe('function');
    expect(typeof detectStreamKind).toBe('function');
    expect(typeof createReplayReadableStream).toBe('function');
    expect(typeof supportsReadableStreamBody).toBe('function');
    expect(typeof summarizeStoredStream).toBe('function');
  });

  it('keeps dynamic require() out of the Metro sibling-setup entry', () => {
    const source = fs.readFileSync(
      path.join(
        __dirname,
        '../packages/mockifyer-core/src/utils/load-sibling-setup.native.ts'
      ),
      'utf8'
    );
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/require\s*\(/);
    expect(code).not.toContain('@sgedda/mockifyer-axios');
    expect(code).not.toContain('@sgedda/mockifyer-fetch');
  });

  it('re-exports the helpers setupMockifyerForReactNative calls on device', () => {
    expect(typeof resolveRuntimeEnabledStorage).toBe('function');
    expect(typeof loadPersistedRuntimeEnabled).toBe('function');
    expect(typeof shouldActivateMockifyerForReactNative).toBe('function');
    expect(typeof tryGetScenarioFromLaunchArguments).toBe('function');
  });

  it('keeps MockifyerDevMenu on the opt-in ./dev-menu subpath (not the RN barrel)', () => {
    const fetchPkg = JSON.parse(
      fs.readFileSync(
        path.join(__dirname, '../packages/mockifyer-fetch/package.json'),
        'utf8'
      )
    ) as {
      exports: Record<string, unknown>;
      'react-native'?: Record<string, string>;
    };
    expect(fetchPkg.exports['./dev-menu']).toBeDefined();
    expect(fetchPkg['react-native']?.['./dev-menu']).toBe('./src/dev-menu/index.ts');

    const rnBarrel = fs.readFileSync(
      path.join(__dirname, '../packages/mockifyer-fetch/src/react-native.ts'),
      'utf8'
    );
    expect(rnBarrel).not.toMatch(/dev-menu/);

    const apiSource = fs.readFileSync(
      path.join(__dirname, '../packages/mockifyer-fetch/src/dev-menu/api.ts'),
      'utf8'
    );
    expect(apiSource).toContain('setLaneScenario');
    expect(apiSource).toContain('setLaneFixedDate');
    expect(apiSource).toContain('client-lanes');
  });

  it('re-exports web-runtime-config helpers that ./dev-menu imports from core', () => {
    // Metro resolves @sgedda/mockifyer-core → index.react-native.js for ./dev-menu.
    // These symbols used to exist only on the Node/web barrels (undefined on device).
    expect(typeof ensureWebRuntimeConfigLoaded).toBe('function');
    expect(typeof resolveWebDashboardUrl).toBe('function');
    expect(typeof resolveWebClientIdFromRuntimeSources).toBe('function');
    expect(typeof saveWebDashboardUrlToLocalStorage).toBe('function');
    expect(typeof getCurrentDate).toBe('function');
    expect(typeof setRuntimeDateManipulation).toBe('function');
    expect(typeof syncRuntimeDateManipulationFromDashboard).toBe('function');
  });

  it('ensures every @sgedda/mockifyer-core import in ./dev-menu exists on the RN barrel', () => {
    const rnExports = require('../packages/mockifyer-core/src/index.react-native') as Record<
      string,
      unknown
    >;
    const devMenuDir = path.join(__dirname, '../packages/mockifyer-fetch/src/dev-menu');
    const files = fs.readdirSync(devMenuDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    const imported = new Set<string>();

    for (const file of files) {
      const source = fs.readFileSync(path.join(devMenuDir, file), 'utf8');
      const importRe =
        /import\s*\{([^}]+)\}\s*from\s*['"]@sgedda\/mockifyer-core['"]/g;
      let match: RegExpExecArray | null;
      while ((match = importRe.exec(source)) !== null) {
        for (const part of match[1].split(',')) {
          const name = part
            .replace(/\btype\b/g, '')
            .trim()
            .split(/\s+as\s+/)[0]
            ?.trim();
          if (name) {
            imported.add(name);
          }
        }
      }
    }

    expect(imported.size).toBeGreaterThan(0);
    for (const name of imported) {
      expect(rnExports[name]).toBeDefined();
    }
  });
});
