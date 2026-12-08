/**
 * Worker sinks must persist the response that was just fetched.
 * setupMockifyerForWeb turns recordMode off when there is no dashboard proxy,
 * and Workers drop floating promises that were not passed to ctx.waitUntil.
 */
import type { MockData } from '../packages/mockifyer-core/src/types';

const RECORDED_ENV_KEYS = [
  'MOCKIFYER_RECORD_RESPONSES',
  'MOCKIFYER_RECORD_RESPONSES_FOR',
  'MOCKIFYER_RECORD_NEW_AS_PASSTHROUGH',
  'MOCKIFYER_SCENARIO',
] as const;

interface WaitUntilCtx {
  waitUntil: (promise: Promise<unknown>) => void;
  passThroughOnException: () => void;
}

interface KvListResult {
  keys: Array<{ name: string }>;
  list_complete: boolean;
  cursor?: string;
}

class ListingKV {
  private storage = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.storage.get(key) ?? null;
  }

  async put(key: string, value: string): Promise<void> {
    this.storage.set(key, value);
  }

  async list(options?: { prefix?: string; cursor?: string }): Promise<KvListResult> {
    const prefix = options?.prefix ?? '';
    const keys = Array.from(this.storage.keys())
      .filter((name) => name.startsWith(prefix))
      .map((name) => ({ name }));
    return { keys, list_complete: true };
  }

  entries(): Array<[string, string]> {
    return Array.from(this.storage.entries());
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function executionContext(waitUntil: (promise: Promise<unknown>) => void): WaitUntilCtx {
  return {
    waitUntil,
    passThroughOnException: () => undefined,
  };
}

describe('worker sink recording', () => {
  const previousEnv = new Map<string, string | undefined>();
  let previousFetch: typeof globalThis.fetch;

  beforeEach(() => {
    previousFetch = globalThis.fetch;
    for (const key of RECORDED_ENV_KEYS) {
      previousEnv.set(key, process.env[key]);
      delete process.env[key];
    }
  });

  afterEach(() => {
    globalThis.fetch = previousFetch;
    for (const key of RECORDED_ENV_KEYS) {
      const previous = previousEnv.get(key);
      if (previous === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous;
      }
    }
  });

  it('posts the recorded response body once via waitUntil', async () => {
    const calls: Array<{ method: string; url: string; body?: string; apiKey?: string }> = [];
    const pending: Promise<unknown>[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      calls.push({
        method: init?.method || 'GET',
        url,
        body: typeof init?.body === 'string' ? init.body : undefined,
        apiKey: headers.get('x-api-key') ?? undefined,
      });
      if (url === 'https://api.example.com/data') {
        return jsonResponse({ ok: true, source: 'live' });
      }
      if (url === 'https://ingest.example.com/mocks') {
        return jsonResponse({ stored: true });
      }
      return jsonResponse({ unexpected: url }, 500);
    }) as typeof fetch;

    let withMockifyer: typeof import('../packages/mockifyer-fetch/src/worker').withMockifyer;
    jest.isolateModules(() => {
      ({ withMockifyer } = require('../packages/mockifyer-fetch/src/worker'));
    });

    const handler = withMockifyer!(
      async () => {
        const response = await fetch('https://api.example.com/data');
        const payload = await response.json();
        return jsonResponse(payload);
      },
      {
        scenario: 'default',
        mode: 'on',
        recordMode: true,
        sink: {
          type: 'http',
          url: 'https://ingest.example.com/mocks',
          headers: { 'x-api-key': 'secret' },
        },
      }
    );

    const response = await handler(
      new Request('https://worker.example.com/'),
      {},
      executionContext((promise) => {
        pending.push(promise);
      }) as never
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, source: 'live' });
    await Promise.all(pending);

    expect(pending).toHaveLength(1);
    const sinkCalls = calls.filter((call) => call.url === 'https://ingest.example.com/mocks');
    expect(sinkCalls).toHaveLength(1);
    expect(sinkCalls[0].method).toBe('POST');
    expect(sinkCalls[0].apiKey).toBe('secret');
    expect(JSON.parse(sinkCalls[0].body || '{}').response.data).toEqual({ ok: true, source: 'live' });
    expect(calls.filter((call) => call.url === 'https://api.example.com/data')).toHaveLength(1);
  });

  it('keeps distinct POST bodies as distinct KV objects and replays a preloaded mock', async () => {
    const kv = new ListingKV();
    const preloaded: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/users/1',
        headers: {},
      },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { id: 1, name: 'Alice' },
      },
      timestamp: '2024-01-15T10:00:00.000Z',
    };
    await kv.put('mockifyer/default/existing', JSON.stringify(preloaded));

    const calls: string[] = [];
    const pending: Promise<unknown>[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(`${(init?.method || 'GET').toUpperCase()} ${url}`);
      if (url === 'https://api.example.com/graphql') {
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
        return jsonResponse({ data: { op: body.op } });
      }
      throw new Error(`unexpected network fetch ${url}`);
    }) as typeof fetch;

    let withMockifyer: typeof import('../packages/mockifyer-fetch/src/worker').withMockifyer;
    jest.isolateModules(() => {
      ({ withMockifyer } = require('../packages/mockifyer-fetch/src/worker'));
    });

    const handler = withMockifyer!(
      async () => {
        const replay = await fetch('https://api.example.com/users/1');
        const first = await fetch('https://api.example.com/graphql', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ op: 'Alpha' }),
        });
        const second = await fetch('https://api.example.com/graphql', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ op: 'Beta' }),
        });
        return jsonResponse({
          replay: await replay.json(),
          first: await first.json(),
          second: await second.json(),
        });
      },
      {
        scenario: 'default',
        mode: 'on',
        recordMode: true,
        sink: { type: 'kv', binding: kv as never, prefix: 'mockifyer/' },
      }
    );

    const response = await handler(
      new Request('https://worker.example.com/'),
      {},
      executionContext((promise) => {
        pending.push(promise);
      }) as never
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      replay: { id: 1, name: 'Alice' },
      first: { data: { op: 'Alpha' } },
      second: { data: { op: 'Beta' } },
    });
    await Promise.all(pending);

    expect(pending).toHaveLength(2);
    expect(calls.some((call) => call.includes('/users/1'))).toBe(false);
    const stored = kv
      .entries()
      .filter(([key]) => key.startsWith('mockifyer/default/') && key !== 'mockifyer/default/existing')
      .map(([, value]) => JSON.parse(value) as MockData);
    expect(stored).toHaveLength(2);
    const bodies = stored.map((mock) => mock.response.data).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    expect(bodies).toEqual([{ data: { op: 'Alpha' } }, { data: { op: 'Beta' } }]);
  });

  it('runs the handler without throwing when mode is off', async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      return new Response('live', { status: 200 });
    }) as typeof fetch;

    let withMockifyer: typeof import('../packages/mockifyer-fetch/src/worker').withMockifyer;
    jest.isolateModules(() => {
      ({ withMockifyer } = require('../packages/mockifyer-fetch/src/worker'));
    });

    const handler = withMockifyer!(
      async () => {
        const response = await fetch('https://api.example.com/live');
        return new Response(await response.text(), { status: response.status });
      },
      {
        mode: 'off',
        failOnMissingMock: true,
        recordMode: true,
        sink: { type: 'http', url: 'https://ingest.example.com/mocks' },
      }
    );

    const response = await handler(
      new Request('https://worker.example.com/'),
      {},
      executionContext(() => undefined) as never
    );
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('live');
    expect(calls).toEqual(['https://api.example.com/live']);
  });
});
