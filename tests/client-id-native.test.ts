/**
 * Native (React Native / Expo) client ID resolution.
 * Imports the native resolver directly (Metro loads this via index.react-native).
 */

import type { MockifyerConfig } from '@sgedda/mockifyer-core';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const clientIdNative = require('../packages/mockifyer-core/src/utils/client-id.native.ts');
const { resolveClientId, resolveExplicitClientIdOnly } = clientIdNative;

describe('client-id.native', () => {
  const baseConfig: MockifyerConfig = {
    mockDataPath: './mock-data',
    recordMode: false,
  };

  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.MOCKIFYER_CLIENT_ID;
    delete process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID;
    delete process.env.MOCKIFYER_CLIENT_LANE;
    delete process.env.MOCKIFYER_APPLICATION_ID;
    delete process.env.MOCKIFYER_MARKET;
    delete process.env.MOCKIFYER_VERSION_NAME;
    delete process.env.MOCKIFYER_VERSION_CODE;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('prefers config.clientId over EXPO_PUBLIC and MOCKIFYER_CLIENT_ID', () => {
    process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'expo-lane';
    process.env.MOCKIFYER_CLIENT_ID = 'env-lane';
    const id = resolveClientId({ ...baseConfig, clientId: 'option-lane' });
    expect(id).toBe('option-lane');
  });

  it('uses EXPO_PUBLIC_MOCKIFYER_CLIENT_ID when config.clientId is unset', () => {
    process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'expo-native-lane';
    process.env.MOCKIFYER_CLIENT_ID = 'env-lane';
    const id = resolveClientId(baseConfig);
    expect(id).toBe('expo-native-lane');
  });

  it('falls back to MOCKIFYER_CLIENT_ID when option and Expo env are unset', () => {
    process.env.MOCKIFYER_CLIENT_ID = 'env-lane';
    const id = resolveClientId(baseConfig);
    expect(id).toBe('env-lane');
  });

  it('resolveExplicitClientIdOnly follows the same option → Expo → env order', () => {
    process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID = 'expo-lane';
    expect(resolveExplicitClientIdOnly(baseConfig)).toBe('expo-lane');
    expect(resolveExplicitClientIdOnly({ clientId: 'option-lane' })).toBe('option-lane');
  });

  it('keeps a static EXPO_PUBLIC_MOCKIFYER_CLIENT_ID access for Expo inlining', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(
      path.join(__dirname, '../packages/mockifyer-core/src/utils/client-id.native.ts'),
      'utf8'
    );
    expect(source).toContain('process.env.EXPO_PUBLIC_MOCKIFYER_CLIENT_ID');
  });
});
