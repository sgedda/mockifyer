/**
 * Cloudflare Workers / Pages Functions entry for `@sgedda/mockifyer-fetch`.
 *
 * This module must never import Node built-ins statically. It uses
 * `node:async_hooks` AsyncLocalStorage when `nodejs_compat` is available,
 * degrading gracefully with a warning when not.
 */

import type { MockData } from '@sgedda/mockifyer-core';
import { generateRequestKey, MemoryProvider } from '@sgedda/mockifyer-core';
import {
  setupMockifyerForWeb,
  type SetupMockifyerForWebOptions,
  type MockifyerWebInstance,
  type WebMockFixtures,
} from './web';
import { bodyInitForFetchResponse } from './utils/fetch-response-body';
import { resolvePatchedFetchRequest } from './utils/resolve-patched-fetch-request';

/**
 * Sink destination for recorded mocks in a Worker/Pages Function.
 */
export type WorkerMockifyerSink =
  | { type: 'http'; url: string; headers?: Record<string, string> }
  | { type: 'kv'; binding: KVNamespace; prefix?: string }
  | { type: 'r2'; bucket: R2Bucket; prefix?: string };

export interface WithMockifyerOptions extends Omit<SetupMockifyerForWebOptions, 'useGlobalFetch'> {
  /**
   * Sink for recording mocks. When set, recorded mocks are sent to this destination
   * via `ctx.waitUntil`. HTTP sinks POST to the given URL (e.g. dashboard `/api/proxy`
   * or a custom ingest endpoint). KV sinks write scenario/hash keys.
   */
  sink?: WorkerMockifyerSink;
}

/**
 * Workers env shape: `(request: Request, env: Env, ctx: ExecutionContext) => Response | Promise<Response>`
 */
export type WorkerHandler<Env = unknown> = (
  request: Request,
  env: Env,
  ctx: ExecutionContext
) => Response | Promise<Response>;

/**
 * Pages Functions context shape: has `request`, `env`, and other fields.
 */
export interface PagesFunctionContext<Env = unknown> {
  request: Request;
  env: Env;
  waitUntil: (promise: Promise<unknown>) => void;
  passThroughOnException: () => void;
  next: (input?: Request | string) => Promise<Response>;
  [key: string]: unknown;
}

/**
 * Pages Functions onRequest shape.
 */
export type PagesOnRequest<Env = unknown> = (
  context: PagesFunctionContext<Env>
) => Response | Promise<Response>;

// Cloudflare Workers types (avoid requiring @cloudflare/workers-types as a hard dependency)
interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface KVListKey {
  name: string;
}

interface KVListResult {
  keys: KVListKey[];
  list_complete: boolean;
  cursor?: string;
}

interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  list?(options?: { prefix?: string; cursor?: string }): Promise<KVListResult>;
}

interface R2Bucket {
  put(key: string, value: ReadableStream | ArrayBuffer | string): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream } | null>;
}

let globalMockifyerInstance: MockifyerWebInstance | null = null;
let globalSetupPromise: Promise<MockifyerWebInstance | null> | null = null;
let globalFetchPatched = false;
let unpatchedFetch: typeof fetch | null = null;
let alsAvailable: boolean | null = null;
let alsStore: ALS<WorkerHopContext> | null = null;
let globalSinkConfig: WorkerMockifyerSink | null = null;
let warnedUnimplementedR2 = false;

/** In-flight request contexts. Sink writes call `waitUntil` on one of these when ALS is unavailable. */
const activeExecutionContexts: WaitUntilHost[] = [];

/** Stop a missing or stuck KV cursor from paging forever on startup. */
const MAX_KV_PRELOAD_PAGES = 50;

interface WaitUntilHost {
  waitUntil(promise: Promise<unknown>): void;
}

interface WorkerHopContext {
  clientId?: string;
  requestId?: string;
  executionContext?: ExecutionContext | { waitUntil: (p: Promise<unknown>) => void };
}

type ALS<T> = {
  getStore(): T | undefined;
  run<R>(store: T, callback: () => R): R;
};

function isNodejsCompatAvailable(): boolean {
  if (alsAvailable !== null) {
    return alsAvailable;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const asyncHooks = require('node:async_hooks') as typeof import('node:async_hooks');
    if (asyncHooks && typeof asyncHooks.AsyncLocalStorage === 'function') {
      alsStore = new asyncHooks.AsyncLocalStorage<WorkerHopContext>() as ALS<WorkerHopContext>;
      alsAvailable = true;
      return true;
    }
  } catch {
    // nodejs_compat not available
  }
  alsAvailable = false;
  return false;
}

function getStore(): ALS<WorkerHopContext> | null {
  if (!isNodejsCompatAvailable()) {
    return null;
  }
  return alsStore;
}

function extractInboundCorrelationHeaders(request: Request): Omit<WorkerHopContext, 'executionContext'> {
  const clientId = request.headers.get('x-mockifyer-client-id') ?? undefined;
  const requestId = request.headers.get('x-mockifyer-request-id') ?? undefined;
  return { clientId, requestId };
}

/**
 * KV object key for a recording. Includes the full request key (method, URL, and
 * POST/PUT/PATCH body) so two GraphQL operations to the same URL do not overwrite.
 */
function generateMockHash(mock: MockData): string {
  const key = generateRequestKey(mock.request);
  // Two independent 32-bit FNV-1a passes. The input is the full request key,
  // including the body, so same-URL POSTs do not share a KV object.
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ key.length;
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code;
    h2 = Math.imul(h2, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function networkFetch(): typeof fetch {
  return unpatchedFetch ?? globalThis.fetch.bind(globalThis);
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  if (typeof URL !== 'undefined' && input instanceof URL) {
    return input.toString();
  }
  return (input as Request).url;
}

function isHttpSinkRequest(url: string): boolean {
  return globalSinkConfig?.type === 'http' && url === globalSinkConfig.url;
}

/**
 * Keep the sink write alive after the handler returns a Response.
 * Workers cancel floating promises that were not passed to `ctx.waitUntil`.
 * AsyncLocalStorage is not required: the in-flight request context is enough,
 * and `require('node:async_hooks')` is not defined in the Workers module runtime.
 */
function scheduleSinkWork(work: Promise<void>): void {
  const alsContext = getStore()?.getStore()?.executionContext;
  const ctx = alsContext ?? activeExecutionContexts[activeExecutionContexts.length - 1];
  if (ctx) {
    try {
      ctx.waitUntil(work);
      return;
    } catch (error) {
      console.error('[Mockifyer Worker] ctx.waitUntil failed; sink write may be cancelled:', error);
    }
  }
  void work;
}

/**
 * POST a recorded mock to an HTTP sink. Uses the fetch captured before the
 * global patch so the ingest call is not recorded again.
 */
async function sendToHttpSink(
  mock: MockData,
  sink: { type: 'http'; url: string; headers?: Record<string, string> }
): Promise<void> {
  try {
    const response = await networkFetch()(sink.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...sink.headers,
      },
      body: JSON.stringify(mock),
    });

    if (!response.ok) {
      console.error(`[Mockifyer Worker] HTTP sink failed: ${response.status}`);
    }
  } catch (error) {
    console.error('[Mockifyer Worker] HTTP sink error:', error);
  }
}

/**
 * Write a recorded mock to KV via ctx.waitUntil.
 */
async function writeToKvSink(
  mock: MockData,
  sink: { type: 'kv'; binding: KVNamespace; prefix?: string },
  scenario: string
): Promise<void> {
  try {
    const hash = generateMockHash(mock);
    const prefix = sink.prefix || 'mockifyer/';
    const key = `${prefix}${scenario}/${hash}`;

    await sink.binding.put(key, JSON.stringify(mock));
    console.log(`[Mockifyer Worker] Wrote mock to KV: ${key}`);
  } catch (error) {
    console.error('[Mockifyer Worker] KV sink error:', error);
  }
}

/**
 * Preload mocks from KV into MemoryProvider.
 */
async function preloadMocksFromKv(
  binding: KVNamespace,
  scenario: string,
  prefix: string = 'mockifyer/'
): Promise<MockData[]> {
  if (typeof binding.list !== 'function') {
    console.warn(
      `[Mockifyer Worker] KV binding has no list(); mocks under ${prefix}${scenario}/ will not be preloaded.`
    );
    return [];
  }

  const mocks: MockData[] = [];
  const prefixKey = `${prefix}${scenario}/`;
  let cursor: string | undefined;
  let pages = 0;

  try {
    do {
      const page = await binding.list({ prefix: prefixKey, cursor });
      pages += 1;
      for (const key of page.keys ?? []) {
        if (!key?.name) {
          continue;
        }
        const value = await binding.get(key.name);
        if (!value) {
          continue;
        }
        try {
          const parsed = JSON.parse(value) as MockData;
          if (parsed?.request) {
            mocks.push(parsed);
          }
        } catch (error) {
          console.error(`[Mockifyer Worker] Skipping unreadable KV mock ${key.name}:`, error);
        }
      }
      if (page.list_complete || !page.cursor || page.cursor === cursor) {
        break;
      }
      cursor = page.cursor;
    } while (pages < MAX_KV_PRELOAD_PAGES);
  } catch (error) {
    console.error('[Mockifyer Worker] KV preload error:', error);
  }

  if (pages >= MAX_KV_PRELOAD_PAGES) {
    console.warn(
      `[Mockifyer Worker] KV preload stopped after ${MAX_KV_PRELOAD_PAGES} pages for ${prefixKey}`
    );
  }

  return mocks;
}

function proxyBaseUrlFromOptions(options: WithMockifyerOptions): string {
  return (
    options.proxy?.baseUrl?.trim() ||
    options.proxyBaseUrl?.trim() ||
    options.config?.proxy?.baseUrl?.trim() ||
    ''
  );
}

/**
 * Web setup turns record mode off unless a dashboard proxy is configured, and the
 * fetch interceptor skips local saves when a proxy is set. A Worker sink is the
 * persistence layer, so recording has to stay on and store response bodies.
 */
function enableSinkRecording(instance: MockifyerWebInstance, options: WithMockifyerOptions): void {
  if (!options.sink) {
    return;
  }
  const wantsRecord = options.recordMode === true || options.config?.recordMode === true;
  if (!wantsRecord || proxyBaseUrlFromOptions(options)) {
    return;
  }

  instance.setRecordMode(true);
  if (options.config?.recordResponses === undefined) {
    instance.setRecordResponses(true);
  }
}

function attachSink(instance: MockifyerWebInstance): void {
  if (!globalSinkConfig) {
    return;
  }

  const provider = instance.getMemoryProvider();
  const originalSave = provider.save.bind(provider);
  provider.save = (mock: MockData, saveOptions?: Parameters<MemoryProvider['save']>[1]): void => {
    originalSave(mock, saveOptions);
    const sink = globalSinkConfig;
    if (!sink || sink.type === 'r2') {
      if (sink?.type === 'r2' && !warnedUnimplementedR2) {
        warnedUnimplementedR2 = true;
        console.error('[Mockifyer Worker] R2 sink is not implemented; the recording stayed in memory only.');
      }
      return;
    }

    const scenario = instance.getScenario();
    const work =
      sink.type === 'http' ? sendToHttpSink(mock, sink) : writeToKvSink(mock, sink, scenario);
    scheduleSinkWork(work);
  };
}

function mergeKvMocks(
  existing: WebMockFixtures | undefined,
  scenario: string,
  preloaded: MockData[]
): WebMockFixtures {
  if (!existing) {
    return { [scenario]: preloaded };
  }
  if (Array.isArray(existing)) {
    return [...existing, ...preloaded];
  }
  const current = Array.isArray(existing[scenario]) ? existing[scenario] : [];
  return {
    ...existing,
    [scenario]: [...current, ...preloaded],
  };
}

/**
 * One-time Worker setup. `mode: 'off'` returns null so the wrapper calls the
 * handler unchanged instead of failing every request.
 */
async function activateWorkerMockifyer(
  options: WithMockifyerOptions
): Promise<MockifyerWebInstance | null> {
  if (options.sink?.type === 'kv') {
    const scenarioName = options.scenario?.trim() || 'default';
    const kvMocks = await preloadMocksFromKv(
      options.sink.binding,
      scenarioName,
      options.sink.prefix
    );
    if (kvMocks.length > 0) {
      console.log(`[Mockifyer Worker] Preloaded ${kvMocks.length} mocks from KV`);
      options.mocks = mergeKvMocks(options.mocks, scenarioName, kvMocks);
    }
  }

  const result = await setupMockifyerForWeb({
    ...options,
    useGlobalFetch: false, // We'll patch fetch ourselves with ALS support
  });

  if (result.status !== 'active' || !result.instance) {
    return null;
  }

  globalMockifyerInstance = result.instance;
  if (options.sink) {
    globalSinkConfig = options.sink;
    attachSink(result.instance);
    enableSinkRecording(result.instance, options);
  }
  return result.instance;
}

function setupGlobalMockifyer(options: WithMockifyerOptions): Promise<MockifyerWebInstance | null> {
  if (globalMockifyerInstance) {
    return Promise.resolve(globalMockifyerInstance);
  }
  if (globalSetupPromise) {
    return globalSetupPromise;
  }
  globalSetupPromise = activateWorkerMockifyer(options).then(
    (instance) => {
      globalSetupPromise = null;
      return instance;
    },
    (error) => {
      globalSetupPromise = null;
      throw error;
    }
  );
  return globalSetupPromise;
}

function isPromise(value: unknown): value is Promise<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

function trackRequest<T>(ctx: WaitUntilHost, run: () => T): T {
  activeExecutionContexts.push(ctx);
  const finish = (): void => {
    const index = activeExecutionContexts.lastIndexOf(ctx);
    if (index >= 0) {
      activeExecutionContexts.splice(index, 1);
    }
  };

  try {
    const result = run();
    if (isPromise(result)) {
      return result.finally(finish) as unknown as T;
    }
    finish();
    return result;
  } catch (error) {
    finish();
    throw error;
  }
}

function runWithCorrelation<T>(request: Request, ctx: WaitUntilHost, run: () => T): T {
  const hopContext: WorkerHopContext = {
    ...extractInboundCorrelationHeaders(request),
    executionContext: ctx,
  };
  return trackRequest(ctx, () => {
    const store = getStore();
    if (!store) {
      return run();
    }
    return store.run(hopContext, run);
  });
}

function patchGlobalFetchOnce(instance: MockifyerWebInstance): void {
  if (globalFetchPatched) {
    return;
  }

  const originalFetch = globalThis.fetch.bind(globalThis);
  unpatchedFetch = originalFetch;

  // Store original fetch on the HTTP client so it can make real network requests
  const httpClient = instance as unknown as { _originalFetch?: typeof fetch };
  httpClient._originalFetch = originalFetch;

  if (!getStore()) {
    console.warn(
      '[Mockifyer Worker] AsyncLocalStorage unavailable (nodejs_compat not enabled). ' +
      'Correlation headers will not be automatically propagated. ' +
      'Enable nodejs_compat in wrangler.toml for full correlation support.'
    );
  }

  globalThis.fetch = async function mockifyerWorkerFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    // Disabled Mockifyer, and the HTTP sink itself, must hit the network directly.
    // Routing the sink POST back through this patch records it again and loops.
    if (!instance.isMockifyerEnabled() || isHttpSinkRequest(requestUrl(input))) {
      return originalFetch(input as RequestInfo, init);
    }

    // Read correlation context from ALS if available
    const hopContext = getStore()?.getStore();

    // Resolve the request (method, url, headers, body)
    const resolved = await resolvePatchedFetchRequest(input as RequestInfo | URL, init);

    // If we have a parent request ID from ALS, add it to headers
    // applyOutboundRequestCorrelation will handle the proper stamping
    if (hopContext?.requestId && !resolved.headers['x-mockifyer-request-id']) {
      // Forward the inbound request ID so applyOutboundRequestCorrelation can treat it as parent
      resolved.headers['x-mockifyer-request-id'] = hopContext.requestId;
    }
    
    // Propagate client ID if available
    if (hopContext?.clientId && !resolved.headers['x-mockifyer-client-id']) {
      resolved.headers['x-mockifyer-client-id'] = hopContext.clientId;
    }

    // Use the wrapped HTTP client (which will call applyOutboundRequestCorrelation)
    const response = await instance.request({
      method: resolved.method,
      url: resolved.url,
      headers: resolved.headers,
      data: resolved.body,
    });

    return new Response(
      bodyInitForFetchResponse(response.status, response.data, {
        stream: response.mockifyerStoredStream,
        streamReplay: 'accelerated',
      }),
      {
        status: response.status,
        statusText: response.statusText || '',
        headers: new Headers(response.headers || {}),
      }
    );
  };

  globalFetchPatched = true;
}

/**
 * Wrap a Cloudflare Worker handler with Mockifyer support.
 *
 * @example
 * ```ts
 * import { withMockifyer } from '@sgedda/mockifyer-fetch/worker';
 *
 * export default withMockifyer(
 *   async (request, env, ctx) => {
 *     const data = await fetch('https://api.example.com/data');
 *     return new Response(JSON.stringify(data));
 *   },
 *   {
 *     mocks: { default: [...] },
 *     scenario: 'default',
 *     proxyBaseUrl: env.MOCKIFYER_DASHBOARD_URL,
 *   }
 * );
 * ```
 */
export function withMockifyer<Env = unknown>(
  handler: WorkerHandler<Env>,
  options: WithMockifyerOptions = {}
): WorkerHandler<Env> {
  let instancePromise: Promise<MockifyerWebInstance | null> | null = null;

  return async (request: Request, env: Env, ctx: ExecutionContext): Promise<Response> => {
    if (!instancePromise) {
      instancePromise = setupGlobalMockifyer(options).catch((error) => {
        instancePromise = null;
        throw error;
      });
    }

    const instance = await instancePromise;
    if (!instance) {
      return handler(request, env, ctx);
    }

    patchGlobalFetchOnce(instance);
    return runWithCorrelation(request, ctx, () => handler(request, env, ctx));
  };
}

/**
 * Wrap a Pages Functions onRequest handler with Mockifyer support.
 *
 * @example
 * ```ts
 * import { withMockifyerPages } from '@sgedda/mockifyer-fetch/worker';
 *
 * export const onRequest = withMockifyerPages(
 *   async (context) => {
 *     const data = await fetch('https://api.example.com/data');
 *     return new Response(JSON.stringify(data));
 *   },
 *   {
 *     mocks: { default: [...] },
 *     scenario: 'default',
 *   }
 * );
 * ```
 */
export function withMockifyerPages<Env = unknown>(
  handler: PagesOnRequest<Env>,
  options: WithMockifyerOptions = {}
): PagesOnRequest<Env> {
  let instancePromise: Promise<MockifyerWebInstance | null> | null = null;

  return async (context: PagesFunctionContext<Env>): Promise<Response> => {
    if (!instancePromise) {
      instancePromise = setupGlobalMockifyer(options).catch((error) => {
        instancePromise = null;
        throw error;
      });
    }

    const instance = await instancePromise;
    if (!instance) {
      return handler(context);
    }

    patchGlobalFetchOnce(instance);
    const ctx: WaitUntilHost = { waitUntil: (promise) => context.waitUntil(promise) };
    return runWithCorrelation(context.request, ctx, () => handler(context));
  };
}
