/**
 * Unit tests for the opt-in hosted-dashboard Dev Menu control-plane helpers.
 */
import fs from 'fs';
import path from 'path';
import {
  getCurrentDate,
  setRuntimeDateManipulation,
  stopRuntimeDateSync,
} from '../packages/mockifyer-core/src/index.react-native';
import {
  DEMO_MODE_FORBIDDEN_HINT,
  DevMenuApiError,
  loadLaneDevMenuSnapshot,
  resolveDevMenuClientId,
  resolveDevMenuDashboardBaseUrl,
  setLaneFixedDate,
  setLaneScenario,
} from '../packages/mockifyer-fetch/src/dev-menu/api';
import { shouldShowDashboardUrlUi } from '../packages/mockifyer-fetch/src/dev-menu/dashboard-url-visibility';
import {
  DEFAULT_SCENARIO_BADGE_ACTIVE_COLORS,
  DEFAULT_SCENARIO_BADGE_REAL_DATA_COLORS,
  REAL_DATA_BADGE_LABEL,
  formatCompactSimulatedDate,
  formatScenarioBadgeLabel,
  resolveEffectiveClientScenario,
  resolveScenarioBadgeColors,
  resolveSimulatedBadgeDateIso,
} from '../packages/mockifyer-fetch/src/dev-menu/scenario-badge-label';
import {
  clientLaneSettingsUrl,
  dateConfigUrl,
} from '../packages/mockifyer-fetch/src/dev-menu/urls';
import {
  shiftCalendarDays,
  toIsoFixedDate,
} from '../packages/mockifyer-fetch/src/dev-menu/to-iso-fixed-date';

const DASHBOARD = 'http://dashboard.test';

describe('dev-menu scenario badge label', () => {
  it('prefers the lane scenario, then global when fallback applies', () => {
    expect(
      resolveEffectiveClientScenario({
        laneScenario: 'heatwave',
        globalScenario: 'default',
        clientLanesEnabled: true,
        laneGlobalFallback: false,
      })
    ).toBe('heatwave');
    expect(
      resolveEffectiveClientScenario({
        laneScenario: null,
        globalScenario: 'default',
        clientLanesEnabled: true,
        laneGlobalFallback: true,
      })
    ).toBe('default');
    expect(
      resolveEffectiveClientScenario({
        laneScenario: null,
        globalScenario: 'default',
        clientLanesEnabled: false,
      })
    ).toBe('default');
  });

  it('returns null (real data) for an unassigned lane under strict lanes', () => {
    expect(
      resolveEffectiveClientScenario({
        laneScenario: null,
        globalScenario: 'default',
        clientLanesEnabled: true,
        laneGlobalFallback: false,
      })
    ).toBeNull();
    expect(formatScenarioBadgeLabel(null)).toBe(REAL_DATA_BADGE_LABEL);
    expect(formatScenarioBadgeLabel('  jetlag  ')).toBe('jetlag');
  });

  it('appends a compact simulated date when the clock differs from wall time', () => {
    const iso = '2027-01-19T05:40:00.000Z';
    const compact = formatCompactSimulatedDate(iso, 'en-GB');
    expect(compact).toMatch(/19/);
    expect(compact).toMatch(/Jan/i);
    expect(compact).toMatch(/2027/);
    expect(formatScenarioBadgeLabel('jetlag-lisbon', iso, 'en-GB')).toContain(
      'jetlag-lisbon ·'
    );
    expect(formatScenarioBadgeLabel('jetlag-lisbon', iso, 'en-GB')).toContain('2027');
  });

  it('resolves simulated badge date from lane fixed date, else date-config manipulation', () => {
    const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
    expect(
      resolveSimulatedBadgeDateIso({
        laneFixedDate: '2027-01-19T05:40:00.000Z',
        dateManipulation: null,
        currentDate: '2027-01-19T05:40:00.000Z',
        nowMs,
      })
    ).toBe('2027-01-19T05:40:00.000Z');

    expect(
      resolveSimulatedBadgeDateIso({
        laneFixedDate: null,
        dateManipulation: { fixedDate: '2027-01-19T05:40:00.000Z' },
        currentDate: '2027-01-19T05:40:00.000Z',
        nowMs,
      })
    ).toBe('2027-01-19T05:40:00.000Z');

    expect(
      resolveSimulatedBadgeDateIso({
        isRealData: true,
        laneFixedDate: '2027-01-19T05:40:00.000Z',
        currentDate: '2027-01-19T05:40:00.000Z',
        nowMs,
      })
    ).toBeNull();

    expect(
      resolveSimulatedBadgeDateIso({
        laneFixedDate: null,
        dateManipulation: null,
        currentDate: '2027-01-19T05:40:00.000Z',
        nowMs,
      })
    ).toBeNull();

    expect(
      resolveSimulatedBadgeDateIso({
        laneFixedDate: '2026-06-15T12:00:30.000Z',
        currentDate: '2026-06-15T12:00:30.000Z',
        nowMs,
      })
    ).toBeNull();
  });

  it('uses standout amber for active scenarios and calm green for Real data', () => {
    expect(resolveScenarioBadgeColors({ isRealData: false })).toEqual(
      DEFAULT_SCENARIO_BADGE_ACTIVE_COLORS
    );
    expect(resolveScenarioBadgeColors({ isRealData: true })).toEqual(
      DEFAULT_SCENARIO_BADGE_REAL_DATA_COLORS
    );
    expect(
      resolveScenarioBadgeColors({
        isRealData: false,
        activeColors: { backgroundColor: '#E91E8C', textColor: '#FFFFFF' },
      })
    ).toEqual({
      backgroundColor: '#E91E8C',
      textColor: '#FFFFFF',
      borderColor: DEFAULT_SCENARIO_BADGE_ACTIVE_COLORS.borderColor,
    });
  });
});

describe('dev-menu dashboard URL visibility', () => {
  it('defaults to showing dashboard URL UI (backwards compatible)', () => {
    expect(shouldShowDashboardUrlUi()).toBe(true);
    expect(shouldShowDashboardUrlUi(false)).toBe(true);
    expect(shouldShowDashboardUrlUi(undefined)).toBe(true);
  });

  it('hides dashboard URL UI when hideDashboardUrl is true', () => {
    expect(shouldShowDashboardUrlUi(true)).toBe(false);
  });

  it('gates the panel footer URL and open-dashboard control on hideDashboardUrl', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../packages/mockifyer-fetch/src/dev-menu/MockifyerDevMenu.tsx'),
      'utf8'
    );
    expect(source).toContain('hideDashboardUrl');
    expect(source).toContain('shouldShowDashboardUrlUi');
    expect(source).toContain('showDashboardUrlUi');
    expect(source).toMatch(/showDashboardUrlUi\s*\?\s*\(/);
    // testID suffixes when the URL UI is shown
    expect(source).toContain('`${testID}-dashboard-url`');
    expect(source).toContain('`${testID}-open-dashboard`');
  });

  it('wires showScenarioBadge and Use real data into the panel', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../packages/mockifyer-fetch/src/dev-menu/MockifyerDevMenu.tsx'),
      'utf8'
    );
    expect(source).toContain('showScenarioBadge');
    expect(source).toContain('formatScenarioBadgeLabel');
    expect(source).toContain('resolveSimulatedBadgeDateIso');
    expect(source).toContain('resolveScenarioBadgeColors');
    expect(source).toContain('scenarioBadgeActiveColors');
    expect(source).toContain('`${testID}-scenario-badge`');
    expect(source).toContain('`${testID}-use-real-data`');
    expect(source).toContain('Use real data (no scenario)');
    expect(source).toContain('onUseRealData');
    expect(source).toContain('setLaneScenario');
  });
});

describe('dev-menu urls + date helpers', () => {
  it('builds client lane settings deep links', () => {
    expect(clientLaneSettingsUrl(DASHBOARD, 'lane-1')).toBe(
      'http://dashboard.test/settings?clientId=lane-1#client-lanes'
    );
    expect(clientLaneSettingsUrl(`${DASHBOARD}/`, null)).toBe(
      'http://dashboard.test/settings#client-lanes'
    );
    expect(dateConfigUrl(DASHBOARD, 'lane-1')).toBe(
      'http://dashboard.test/date-config?clientId=lane-1'
    );
  });

  it('normalizes YYYY-MM-DD and rejects empty input', () => {
    expect(toIsoFixedDate('2026-10-08')).toBe('2026-10-08T12:00:00.000Z');
    expect(() => toIsoFixedDate('')).toThrow(/required/i);
    expect(() => toIsoFixedDate('not-a-date')).toThrow(/invalid/i);
  });

  it('shifts calendar days in UTC date-only form', () => {
    const base = new Date('2026-01-10T15:30:00.000Z');
    expect(shiftCalendarDays(0, base)).toBe('2026-01-10');
    expect(shiftCalendarDays(1, base)).toBe('2026-01-11');
    expect(shiftCalendarDays(7, base)).toBe('2026-01-17');
  });
});

describe('dev-menu env resolvers', () => {
  const originalEnv = process.env;

  afterEach(() => {
    process.env = originalEnv;
  });

  it('prefers explicit dashboard URL over env', () => {
    process.env = {
      ...originalEnv,
      EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL: 'https://env.example',
    };
    expect(resolveDevMenuDashboardBaseUrl(' https://prop.example/ ')).toBe(
      'https://prop.example'
    );
  });

  it('reads Expo public dashboard URL when prop is omitted', () => {
    process.env = {
      ...originalEnv,
      EXPO_PUBLIC_MOCKIFYER_DASHBOARD_URL: 'https://expo-dash.example/',
    };
    delete process.env.EXPO_PUBLIC_MOCKIFYER_PROXY_URL;
    delete process.env.MOCKIFYER_DASHBOARD_URL;
    delete process.env.MOCKIFYER_PROXY_URL;
    expect(resolveDevMenuDashboardBaseUrl()).toBe('https://expo-dash.example');
  });

  it('resolves client id from prop, getter, then env', () => {
    process.env = {
      ...originalEnv,
      EXPO_PUBLIC_MOCKIFYER_CLIENT_ID: 'expo-lane',
    };
    expect(resolveDevMenuClientId({ clientId: 'prop-lane' })).toBe('prop-lane');
    expect(
      resolveDevMenuClientId({ getClientId: () => 'getter-lane' })
    ).toBe('getter-lane');
    expect(resolveDevMenuClientId({})).toBe('expo-lane');
  });
});

describe('dev-menu dashboard API client', () => {
  let fetchImpl: jest.Mock;

  beforeEach(() => {
    stopRuntimeDateSync();
    setRuntimeDateManipulation(undefined);
    fetchImpl = jest.fn();
  });

  afterEach(() => {
    stopRuntimeDateSync();
    setRuntimeDateManipulation(undefined);
  });

  function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  it('loads lane snapshot from scenario-config + client-lanes + date-config', async () => {
    fetchImpl.mockImplementation(async (url: string) => {
      const href = String(url);
      if (href.includes('/api/scenario-config')) {
        return jsonResponse(200, {
          currentScenario: 'default',
          scenarios: ['default', 'error', 'jetlag'],
        });
      }
      if (href.includes('/api/client-lanes') && !href.includes('/scenario')) {
        return jsonResponse(200, {
          enabled: true,
          globalScenario: 'default',
          lanes: [
            {
              clientId: 'apk-demo',
              scenario: 'jetlag',
              fixedDate: '2026-06-01T12:00:00.000Z',
              note: null,
            },
          ],
        });
      }
      if (href.includes('/api/date-config')) {
        expect(href).toContain('clientId=apk-demo');
        expect(href).toContain('scenario=jetlag');
        return jsonResponse(200, {
          currentDate: '2026-06-01T12:00:00.000Z',
          scenario: 'jetlag',
          dateManipulation: { fixedDate: '2026-06-01T12:00:00.000Z' },
          configSource: 'lane',
        });
      }
      return jsonResponse(404, { error: 'missing' });
    });

    const snapshot = await loadLaneDevMenuSnapshot({
      dashboardBaseUrl: DASHBOARD,
      clientId: 'apk-demo',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(snapshot).toEqual({
      clientId: 'apk-demo',
      clientLanesEnabled: true,
      laneGlobalFallback: false,
      scenarios: ['default', 'error', 'jetlag'],
      activeScenario: 'jetlag',
      laneScenario: 'jetlag',
      globalScenario: 'default',
      laneFixedDate: '2026-06-01T12:00:00.000Z',
      dateManipulation: { fixedDate: '2026-06-01T12:00:00.000Z' },
      dateConfigSource: 'lane',
      currentDate: '2026-06-01T12:00:00.000Z',
      note: null,
    });
  });

  it('treats an unassigned lane as real data under strict lanes (not global)', async () => {
    fetchImpl.mockImplementation(async (url: string) => {
      const href = String(url);
      if (href.includes('/api/scenario-config')) {
        return jsonResponse(200, {
          currentScenario: 'default',
          scenarios: ['default', 'error'],
        });
      }
      if (href.includes('/api/client-lanes') && !href.includes('/scenario')) {
        return jsonResponse(200, {
          enabled: true,
          laneGlobalFallback: false,
          globalScenario: 'default',
          lanes: [],
        });
      }
      if (href.includes('/api/date-config')) {
        return jsonResponse(200, {
          currentDate: '2026-01-01T00:00:00.000Z',
          scenario: 'default',
        });
      }
      return jsonResponse(404, { error: 'missing' });
    });

    const snapshot = await loadLaneDevMenuSnapshot({
      dashboardBaseUrl: DASHBOARD,
      clientId: 'apk-demo',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(snapshot.activeScenario).toBeNull();
    expect(snapshot.laneScenario).toBeNull();
    expect(snapshot.globalScenario).toBe('default');
    expect(formatScenarioBadgeLabel(snapshot.activeScenario)).toBe(
      REAL_DATA_BADGE_LABEL
    );
  });

  it('PUTs null to clear the lane scenario (use real data)', async () => {
    fetchImpl.mockResolvedValueOnce(
      jsonResponse(200, { success: true, lanes: [], globalScenario: 'default' })
    );
    await setLaneScenario({
      dashboardBaseUrl: DASHBOARD,
      clientId: 'apk-demo',
      scenario: null,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ scenario: null });
  });

  it('PUTs lane scenario and surfaces demo-mode 403s', async () => {
    fetchImpl.mockResolvedValueOnce(
      jsonResponse(200, { success: true, lanes: [], globalScenario: 'default' })
    );
    await setLaneScenario({
      dashboardBaseUrl: DASHBOARD,
      clientId: 'apk-demo',
      scenario: 'error',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(String(fetchImpl.mock.calls[0][0])).toContain(
      '/api/client-lanes/apk-demo/scenario'
    );
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ scenario: 'error' });

    fetchImpl.mockResolvedValueOnce(
      jsonResponse(403, {
        error: 'Forbidden in demo mode',
        details: 'Demo mode is read-only except lane scenario/date.',
      })
    );
    await expect(
      setLaneScenario({
        dashboardBaseUrl: DASHBOARD,
        clientId: 'apk-demo',
        scenario: 'default',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      })
    ).rejects.toMatchObject({
      name: 'DevMenuApiError',
      demoMode: true,
      message: DEMO_MODE_FORBIDDEN_HINT,
    } satisfies Partial<DevMenuApiError>);
  });

  it('sets lane date and syncs getCurrentDate immediately', async () => {
    fetchImpl.mockImplementation(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes('/api/client-lanes/') && href.endsWith('/date')) {
        expect(init?.method).toBe('PUT');
        return jsonResponse(200, { success: true, lanes: [], globalScenario: 'default' });
      }
      if (href.includes('/api/date-config')) {
        return jsonResponse(200, {
          scenario: 'jetlag',
          dateManipulation: { fixedDate: '2026-10-08T12:00:00.000Z' },
          currentDate: '2026-10-08T12:00:00.000Z',
        });
      }
      return jsonResponse(404, { error: 'missing' });
    });

    const result = await setLaneFixedDate({
      dashboardBaseUrl: DASHBOARD,
      clientId: 'apk-demo',
      fixedDate: '2026-10-08',
      scenario: 'jetlag',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.fixedDate).toBe('2026-10-08T12:00:00.000Z');
    expect(getCurrentDate({ scenario: 'jetlag' }).toISOString().slice(0, 10)).toBe(
      '2026-10-08'
    );
  });

  it('clears lane date with null body', async () => {
    fetchImpl.mockImplementation(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes('/date')) {
        expect(JSON.parse(String(init?.body))).toEqual({ fixedDate: null });
        return jsonResponse(200, { success: true });
      }
      if (href.includes('/api/date-config')) {
        return jsonResponse(200, {
          scenario: 'default',
          dateManipulation: null,
          currentDate: new Date().toISOString(),
        });
      }
      return jsonResponse(404, {});
    });

    const result = await setLaneFixedDate({
      dashboardBaseUrl: DASHBOARD,
      clientId: 'apk-demo',
      fixedDate: null,
      scenario: 'default',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.fixedDate).toBeNull();
  });
});
