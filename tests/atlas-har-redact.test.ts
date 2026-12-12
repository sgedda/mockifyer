import {
  HAR_SECRET_REDACTED,
  harEntryToNetworkEvent,
  networkEventsFromHarDetailed,
  type HarDocument,
  type HarEntry,
} from '@sgedda/mockifyer-core';

function makeEntry(partial: {
  url: string;
  requestHeaders?: Array<{ name: string; value: string }>;
  responseHeaders?: Array<{ name: string; value: string }>;
  cookies?: unknown[];
  responseCookies?: unknown[];
}): HarEntry {
  return {
    startedDateTime: '2026-01-01T00:00:00.000Z',
    time: 12,
    request: {
      method: 'GET',
      url: partial.url,
      httpVersion: 'HTTP/1.1',
      cookies: partial.cookies ?? [{ name: 'sid', value: 'cookie-secret' }],
      headers: partial.requestHeaders ?? [],
      queryString: [],
      headersSize: -1,
      bodySize: 0,
    },
    response: {
      status: 200,
      statusText: 'OK',
      httpVersion: 'HTTP/1.1',
      cookies: partial.responseCookies ?? [{ name: 'set', value: 'resp-secret' }],
      headers: partial.responseHeaders ?? [],
      content: { size: 2, mimeType: 'application/json', text: '{}' },
      redirectURL: '',
      headersSize: -1,
      bodySize: 2,
    },
    cache: {},
    timings: { send: 0, wait: 10, receive: 2 },
    _resourceType: 'fetch',
  };
}

describe('atlas HAR import secret redaction', () => {
  it('redacts sensitive request/response headers by default', () => {
    const entry = makeEntry({
      url: 'https://api.example.com/v1/me',
      requestHeaders: [
        { name: 'Authorization', value: 'Bearer super-secret-token' },
        { name: 'Cookie', value: 'session=abc; other=1' },
        { name: 'X-Api-Key', value: 'key-123' },
        { name: 'X-Auth-Token', value: 'auth-456' },
        { name: 'Accept', value: 'application/json' },
      ],
      responseHeaders: [
        { name: 'Set-Cookie', value: 'sid=xyz; HttpOnly' },
        { name: 'Proxy-Authorization', value: 'Basic dXNlcjpwYXNz' },
        { name: 'Content-Type', value: 'application/json' },
      ],
    });

    const event = harEntryToNetworkEvent(entry, 0);

    expect(event.requestHeaders?.Authorization).toBe(`Bearer ${HAR_SECRET_REDACTED}`);
    expect(event.requestHeaders?.Cookie).toBe(HAR_SECRET_REDACTED);
    expect(event.requestHeaders?.['X-Api-Key']).toBe(HAR_SECRET_REDACTED);
    expect(event.requestHeaders?.['X-Auth-Token']).toBe(HAR_SECRET_REDACTED);
    expect(event.requestHeaders?.Accept).toBe('application/json');
    expect(event.responseHeaders?.['Set-Cookie']).toBe(HAR_SECRET_REDACTED);
    expect(event.responseHeaders?.['Proxy-Authorization']).toBe(`Basic ${HAR_SECRET_REDACTED}`);
    expect(event.responseHeaders?.['Content-Type']).toBe('application/json');
  });

  it('redacts headers whose names match token|secret|api[-_]?key|session', () => {
    const entry = makeEntry({
      url: 'https://api.example.com/v1/me',
      requestHeaders: [
        { name: 'X-Session-Id', value: 'sess-1' },
        { name: 'my-api-key', value: 'k' },
        { name: 'client_secret', value: 's' },
        { name: 'X-Request-Id', value: 'req-1' },
      ],
    });

    const event = harEntryToNetworkEvent(entry, 0);
    expect(event.requestHeaders?.['X-Session-Id']).toBe(HAR_SECRET_REDACTED);
    expect(event.requestHeaders?.['my-api-key']).toBe(HAR_SECRET_REDACTED);
    expect(event.requestHeaders?.client_secret).toBe(HAR_SECRET_REDACTED);
    expect(event.requestHeaders?.['X-Request-Id']).toBe('req-1');
  });

  it('redacts sensitive query params in url and query fields', () => {
    const entry = makeEntry({
      url: 'https://api.example.com/v1/search?q=hello&token=t1&access_token=at&api_key=ak&apikey=apk&key=k&secret=s&password=p&session=sid&sig=sig1&signature=sig2&city=Oslo',
    });

    const event = harEntryToNetworkEvent(entry, 0);
    expect(event.url).toContain(`token=${HAR_SECRET_REDACTED}`);
    expect(event.url).toContain(`access_token=${HAR_SECRET_REDACTED}`);
    expect(event.url).toContain(`api_key=${HAR_SECRET_REDACTED}`);
    expect(event.url).toContain(`apikey=${HAR_SECRET_REDACTED}`);
    expect(event.url).toContain(`key=${HAR_SECRET_REDACTED}`);
    expect(event.url).toContain(`secret=${HAR_SECRET_REDACTED}`);
    expect(event.url).toContain(`password=${HAR_SECRET_REDACTED}`);
    expect(event.url).toContain(`session=${HAR_SECRET_REDACTED}`);
    expect(event.url).toContain(`sig=${HAR_SECRET_REDACTED}`);
    expect(event.url).toContain(`signature=${HAR_SECRET_REDACTED}`);
    expect(event.url).toContain('q=hello');
    expect(event.url).toContain('city=Oslo');
    expect(event.query).toContain(`token=${HAR_SECRET_REDACTED}`);
    expect(event.query).toContain('city=Oslo');
  });

  it('does not copy HAR cookie arrays onto the NetworkEvent', () => {
    const entry = makeEntry({
      url: 'https://api.example.com/v1/me',
      cookies: [{ name: 'a', value: '1' }],
      responseCookies: [{ name: 'b', value: '2' }],
    });

    const event = harEntryToNetworkEvent(entry, 0);
    const asRecord = event as unknown as Record<string, unknown>;
    expect(asRecord.cookies).toBeUndefined();
    expect(asRecord.requestCookies).toBeUndefined();
    expect(asRecord.responseCookies).toBeUndefined();
    expect(JSON.stringify(event)).not.toContain('cookie-secret');
    expect(JSON.stringify(event)).not.toContain('resp-secret');
  });

  it('--no-redact / redactSecrets:false keeps headers and query secrets', () => {
    const entry = makeEntry({
      url: 'https://api.example.com/v1/me?token=keep-me',
      requestHeaders: [{ name: 'Authorization', value: 'Bearer keep-me' }],
      responseHeaders: [{ name: 'Set-Cookie', value: 'sid=keep-me' }],
    });

    const event = harEntryToNetworkEvent(entry, 0, { redactSecrets: false });
    expect(event.url).toContain('token=keep-me');
    expect(event.requestHeaders?.Authorization).toBe('Bearer keep-me');
    expect(event.responseHeaders?.['Set-Cookie']).toBe('sid=keep-me');
  });

  it('networkEventsFromHarDetailed summary mentions redaction or --no-redact', () => {
    const har: HarDocument = {
      log: {
        version: '1.2',
        creator: { name: 'test', version: '1' },
        entries: [
          makeEntry({
            url: 'https://api.example.com/v1/me?token=t',
            requestHeaders: [{ name: 'Authorization', value: 'Bearer t' }],
          }),
        ],
      },
    };

    const redacted = networkEventsFromHarDetailed(har);
    expect(redacted.summary).toContain('secrets redacted');
    expect(redacted.events[0]?.requestHeaders?.Authorization).toBe(`Bearer ${HAR_SECRET_REDACTED}`);

    const kept = networkEventsFromHarDetailed(har, { redactSecrets: false });
    expect(kept.summary).toContain('secrets kept (--no-redact)');
    expect(kept.events[0]?.requestHeaders?.Authorization).toBe('Bearer t');
  });
});
