/**
 * Browser-entry getCurrentDate / runtime date sync.
 * Imports the browser barrel so stubs cannot silently return new Date().
 */
import path from 'path';

describe('browser getCurrentDate (index.browser)', () => {
  const browserCorePath = path.join(
    __dirname,
    '../packages/mockifyer-core/dist/index.browser.js'
  );

  let browserCore: typeof import('@sgedda/mockifyer-core');

  beforeAll(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    browserCore = require(browserCorePath);
  });

  afterEach(() => {
    browserCore.resetDateManipulation();
    jest.restoreAllMocks();
  });

  it('returns real time when Mockifyer was never set up', () => {
    const before = Date.now();
    const result = browserCore.getCurrentDate();
    const after = Date.now();
    expect(result.getTime()).toBeGreaterThanOrEqual(before - 5);
    expect(result.getTime()).toBeLessThanOrEqual(after + 5);
  });

  it('does not monkey-patch global Date', () => {
    browserCore.initializeDateManipulation({
      mockDataPath: './mock-data',
      dateManipulation: { fixedDate: '2024-12-25T00:00:00.000Z' },
    });
    expect(new Date().toISOString()).not.toBe('2024-12-25T00:00:00.000Z');
    expect(browserCore.getCurrentDate().toISOString()).toBe('2024-12-25T00:00:00.000Z');
  });

  it('honors setup dateManipulation.fixedDate', () => {
    browserCore.initializeDateManipulation({
      mockDataPath: './mock-data',
      dateManipulation: { fixedDate: '2020-01-15T12:00:00.000Z' },
    });
    expect(browserCore.getCurrentDate().toISOString()).toBe('2020-01-15T12:00:00.000Z');
  });

  it('offset keeps ticking from Date.now() + offset', () => {
    const offsetMs = 3 * 24 * 60 * 60 * 1000;
    browserCore.initializeDateManipulation({
      mockDataPath: './mock-data',
      dateManipulation: { offset: offsetMs },
    });
    const first = browserCore.getCurrentDate().getTime();
    expect(Math.abs(first - (Date.now() + offsetMs))).toBeLessThan(50);
  });

  it('applies dateManipulation from a proxy envelope (dashboard sync path)', () => {
    browserCore.applyRuntimeDateManipulationFromProxyPayload({
      dateManipulation: { fixedDate: '2026-06-01T09:00:00.000Z' },
      scenarioResolution: { scenario: 'guide-demo' },
      clientId: 'visitor-abc',
    });
    expect(browserCore.getCurrentDate().toISOString()).toBe('2026-06-01T09:00:00.000Z');
  });

  it('scheduleRuntimeDateSyncFromConfig is not a no-op (polls /api/date-config)', async () => {
    const fetchFn = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        dateManipulation: { fixedDate: '2022-03-01T00:00:00.000Z' },
        scenario: 'default',
      }),
    });
    (globalThis as { fetch: typeof fetch }).fetch = fetchFn as unknown as typeof fetch;

    const syncOptions = browserCore.scheduleRuntimeDateSyncFromConfig({
      mockDataPath: './mock-data',
      proxy: { baseUrl: 'http://localhost:3002' },
      clientId: 'visitor-xyz',
    });

    expect(syncOptions).not.toBeNull();
    expect(syncOptions?.dashboardBaseUrl).toBe('http://localhost:3002');
    expect(syncOptions?.clientId).toBe('visitor-xyz');

    // Jest skips the fire-and-forget poll inside scheduleRuntimeDateSyncFromConfig;
    // call sync explicitly the same way setup would after the first proxy response / poll.
    const ok = await browserCore.syncRuntimeDateManipulationFromDashboard(syncOptions!);
    expect(ok).toBe(true);
    expect(String(fetchFn.mock.calls[0][0])).toContain('/api/date-config');
    expect(String(fetchFn.mock.calls[0][0])).toContain('clientId=visitor-xyz');
    expect(browserCore.getCurrentDate().toISOString()).toBe('2022-03-01T00:00:00.000Z');
  });

  it('createServeTimeClock returns a Date factory (not a stub object)', () => {
    browserCore.initializeDateManipulation({
      mockDataPath: './mock-data',
      dateManipulation: { fixedDate: '2019-08-08T08:08:08.000Z' },
    });
    const clock = browserCore.createServeTimeClock({
      mockDataPath: './mock-data',
      dateManipulation: { fixedDate: '2019-08-08T08:08:08.000Z' },
    });
    expect(typeof clock).toBe('function');
    expect(clock().toISOString()).toBe('2019-08-08T08:08:08.000Z');
  });
});
