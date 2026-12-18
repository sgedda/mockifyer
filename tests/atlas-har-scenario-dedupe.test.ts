import {
  buildAtlasHarDocument,
  dedupeHarServiceWorkerEntries,
  networkEventsFromHar,
  networkEventsFromHarDetailed,
  resolveHarEntryScenario,
  type HarDocument,
  type HarEntry,
  type NetworkEvent,
} from '@sgedda/mockifyer-core';

function apiEntry(overrides: Partial<HarEntry> & { url: string; body?: string }): HarEntry {
  const { url, body, ...rest } = overrides;
  return {
    startedDateTime: '2026-01-15T12:00:00.000Z',
    time: 40,
    request: {
      method: 'GET',
      url,
      httpVersion: 'HTTP/1.1',
      cookies: [],
      headers: [],
      queryString: [],
      headersSize: -1,
      bodySize: 0,
    },
    response: {
      status: 200,
      statusText: 'OK',
      httpVersion: 'HTTP/1.1',
      cookies: [],
      headers: [{ name: 'Content-Type', value: 'application/json' }],
      content: {
        size: (body ?? '{"ok":true}').length,
        mimeType: 'application/json',
        text: body ?? '{"ok":true}',
      },
      redirectURL: '',
      headersSize: -1,
      bodySize: (body ?? '{"ok":true}').length,
    },
    cache: {},
    timings: { send: 0, wait: 30, receive: 10 },
    _resourceType: 'fetch',
    ...rest,
  };
}

describe('HAR per-entry scenario labels', () => {
  it('resolves scenario from entry.comment, then pageref page title, then fallback', () => {
    const pages = new Map([
      ['page_login', { id: 'page_login', title: 'Login step' }],
      ['page_2', { id: 'page_2', title: 'Checkout' }],
    ]);

    expect(
      resolveHarEntryScenario(
        apiEntry({ url: 'https://api.example.com/a', comment: 'scenario=from-comment' }),
        pages,
        'fallback'
      )
    ).toBe('from-comment');

    expect(
      resolveHarEntryScenario(
        apiEntry({ url: 'https://api.example.com/a', comment: 'Open settings' }),
        pages,
        'fallback'
      )
    ).toBe('Open settings');

    expect(
      resolveHarEntryScenario(
        apiEntry({ url: 'https://api.example.com/a', pageref: 'page_login' }),
        pages,
        'fallback'
      )
    ).toBe('Login step');

    expect(
      resolveHarEntryScenario(apiEntry({ url: 'https://api.example.com/a' }), pages, 'fallback')
    ).toBe('fallback');
  });

  it('networkEventsFromHar assigns per-page and per-comment labels', () => {
    const har: HarDocument = {
      log: {
        version: '1.2',
        creator: { name: 'test', version: '1' },
        pages: [
          { id: 'page_1', title: 'Step: Login', startedDateTime: '2026-01-15T12:00:00.000Z' },
          { id: 'page_2', title: 'Step: Dashboard', startedDateTime: '2026-01-15T12:00:01.000Z' },
        ],
        entries: [
          apiEntry({
            url: 'https://api.example.com/v1/session',
            pageref: 'page_1',
            startedDateTime: '2026-01-15T12:00:00.100Z',
          }),
          apiEntry({
            url: 'https://api.example.com/v1/me',
            pageref: 'page_2',
            startedDateTime: '2026-01-15T12:00:01.100Z',
          }),
          apiEntry({
            url: 'https://api.example.com/v1/flag',
            comment: 'Toggle feature',
            startedDateTime: '2026-01-15T12:00:02.100Z',
          }),
        ],
      },
    };

    const events = networkEventsFromHar(har, { scenario: 'cli-fallback' });
    expect(events.map((e) => e.scenario)).toEqual([
      'Step: Login',
      'Step: Dashboard',
      'Toggle feature',
    ]);
  });

  it('exported atlas.har keeps each entry scenario label', () => {
    const events: NetworkEvent[] = [
      {
        id: 'e1',
        timestamp: '2026-01-15T12:00:00.000Z',
        scenario: 'Login',
        transport: 'app',
        method: 'GET',
        url: 'https://api.example.com/v1/session',
        path: '/v1/session',
        status: 200,
        source: 'upstream',
      },
      {
        id: 'e2',
        timestamp: '2026-01-15T12:00:01.000Z',
        scenario: 'Dashboard',
        transport: 'app',
        method: 'GET',
        url: 'https://api.example.com/v1/me',
        path: '/v1/me',
        status: 200,
        source: 'upstream',
      },
    ];

    const har = buildAtlasHarDocument(events);
    expect(har.log.pages?.map((p) => p.title)).toEqual(['Login', 'Dashboard']);
    expect(har.log.entries.map((e) => e.comment)).toEqual([
      expect.stringContaining('scenario=Login'),
      expect.stringContaining('scenario=Dashboard'),
    ]);
    expect(har.log.entries.map((e) => e.pageref)).toEqual(['page_1', 'page_2']);

    const roundTrip = networkEventsFromHar(har, { scenario: 'ignored' });
    expect(roundTrip.map((e) => e.scenario)).toEqual(['Login', 'Dashboard']);
  });
});

describe('HAR service-worker dedupe', () => {
  it('prefers the duplicate entry that has a response body', () => {
    const withBody = apiEntry({
      url: 'https://api.example.com/v1/trips',
      body: '{"trips":[1]}',
      startedDateTime: '2026-01-15T12:00:00.050Z',
    });
    const withoutBody: HarEntry = {
      ...apiEntry({
        url: 'https://api.example.com/v1/trips',
        startedDateTime: '2026-01-15T12:00:00.000Z',
      }),
      response: {
        status: 200,
        statusText: 'OK',
        httpVersion: 'HTTP/1.1',
        cookies: [],
        headers: [{ name: 'Content-Type', value: 'application/json' }],
        content: { size: 0, mimeType: 'application/json' },
        redirectURL: '',
        headersSize: -1,
        bodySize: 0,
      },
    };

    const deduped = dedupeHarServiceWorkerEntries([withoutBody, withBody]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].response.content.text).toBe('{"trips":[1]}');
  });

  it('networkEventsFromHarDetailed dedupes by default and can disable via option', () => {
    const har: HarDocument = {
      log: {
        version: '1.2',
        creator: { name: 'test', version: '1' },
        entries: [
          apiEntry({
            url: 'https://api.example.com/v1/trips',
            body: '',
            startedDateTime: '2026-01-15T12:00:00.000Z',
          }),
          apiEntry({
            url: 'https://api.example.com/v1/trips',
            body: '{"trips":[]}',
            startedDateTime: '2026-01-15T12:00:00.010Z',
          }),
        ],
      },
    };
    // Empty string body still counts as present — use truly missing text for first entry
    har.log.entries[0] = {
      ...har.log.entries[0],
      response: {
        ...har.log.entries[0].response,
        content: { size: 0, mimeType: 'application/json' },
        bodySize: 0,
      },
    };

    const deduped = networkEventsFromHarDetailed(har);
    expect(deduped.events).toHaveLength(1);
    expect(deduped.events[0].responseBodyPreview).toBe('{"trips":[]}');
    expect(deduped.summary).toMatch(/deduped 1 SW duplicate/);

    const kept = networkEventsFromHarDetailed(har, { dedupeServiceWorker: false });
    expect(kept.events).toHaveLength(2);
    expect(kept.summary).not.toMatch(/deduped/);
  });
});
