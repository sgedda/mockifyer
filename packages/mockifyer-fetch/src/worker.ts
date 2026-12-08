/**
 * Cloudflare Workers / Pages Functions entry for `@sgedda/mockifyer-fetch`.
 *
 * Static import of node:async_hooks works in bundled workerd (esbuild --conditions=workerd)
 * when nodejs_compat is enabled. Gracefully degrades with a warning when not available.
 */

import type { MockData } from '@sgedda/mockifyer-core';
import { setHopContextProvider } from '@sgedda/mockifyer-core';
import { setupMockifyerForWeb, type SetupMockifyerForWebOptions, type MockifyerWebInstance } from './web';
import { bodyInitForFetchResponse } from './utils/fetch-response-body';
import { resolvePatchedFetchRequest } from './utils/resolve-patched-fetch-request';

// ALS loader: separate files for ESM (static import) and CJS (guarded require)
// build-worker-esm.mjs aliases this to als-loader.esm.ts for the ESM build
// tsc uses als-loader.cjs.ts for the CJS build (via tsconfig paths or default resolution)
import { getAsyncLocalStorage, type AsyncLocalStorage } from './als-loader.cjs';

let alsStore: AsyncLocalStorage<WorkerHopContext> | null = null;
let alsAvailable: boolean | null = null;

/**
 * Sink destination for recorded mocks in a Worker/Pages Function.
 */
export type WorkerMockifyerSink =
  | { type: 'http'; url: string; headers?: Record<string, string> }
  | { type: 'kv'; binding: KVNamespace; prefix?: string }
  | { type: 'r2'; bucket: R2Bucket; prefix?: string };

export interface WithMockifyerOptions extends Omit<SetupMockifyerForWebOptions, 'useGlobalFetch' | 'mocks'> {
  /**
   * Preloaded fixtures: a flat `MockData[]` for one scenario, or a
   * `Record<scenarioName, MockData[]>` map.
   */
  mocks?: MockData[] | Record<string, MockData[]>;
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

interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

interface R2Bucket {
  put(key: string, value: ReadableStream | ArrayBuffer | string): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream } | null>;
}

let globalMockifyerInstance: MockifyerWebInstance | null = null;
let globalFetchPatched = false;
let globalSinkConfig: WorkerMockifyerSink | null = null;
/** Options passed to setup — source of truth for worker-side networkLog.debug etc. */
let globalWorkerOptions: WithMockifyerOptions | null = null;

function isWorkerNetworkLogDebug(): boolean {
  return globalWorkerOptions?.networkLog?.debug === true;
}

interface WorkerHopContext {
  inboundClientId?: string;
  requestId?: string;
  executionContext?: ExecutionContext | { waitUntil: (p: Promise<unknown>) => void };
}

function isNodejsCompatAvailable(): boolean {
  if (alsAvailable !== null) {
    return alsAvailable;
  }
  try {
    const ALS = getAsyncLocalStorage();
    if (ALS && typeof ALS === 'function') {
      alsStore = new ALS<WorkerHopContext>();
      alsAvailable = true;
      
      // Register hop context provider so network-log-browser can access waitUntil
      try {
        setHopContextProvider(() => {
          const store = alsStore?.getStore();
          if (!store) return undefined;
          return {
            inboundClientId: store.inboundClientId,
            correlation: store.requestId
              ? { requestId: store.requestId }
              : undefined,
            executionContext: store.executionContext,
          };
        });
      } catch (providerError) {
        console.error('[Mockifyer Worker] CRITICAL: Failed to register hop context provider:', providerError);
        throw providerError;
      }
      
      return true;
    }
  } catch (err) {
    console.error('[Mockifyer Worker] AsyncLocalStorage unavailable:', err);
    // nodejs_compat not available
  }
  alsAvailable = false;
  return false;
}

function getStore(): AsyncLocalStorage<WorkerHopContext> | null {
  if (!isNodejsCompatAvailable()) {
    return null;
  }
  return alsStore;
}

function extractInboundCorrelationHeaders(request: Request): Omit<WorkerHopContext, 'executionContext'> {
  const inboundClientId = request.headers.get('x-mockifyer-client-id') ?? undefined;
  const requestId = request.headers.get('x-mockifyer-request-id') ?? undefined;
  return { inboundClientId, requestId };
}

/**
 * Generate a hash for a mock (simple implementation for KV key generation).
 */
function generateMockHash(mock: MockData): string {
  const key = `${mock.request.method}-${mock.request.url}`;
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    const char = key.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(36);
}

/**
 * Send a recorded mock to HTTP sink via ctx.waitUntil.
 */
async function sendToHttpSink(
  mock: MockData,
  sink: { type: 'http'; url: string; headers?: Record<string, string> },
  ctx?: ExecutionContext | { waitUntil: (p: Promise<unknown>) => void }
): Promise<void> {
  const promise = (async () => {
    try {
      const response = await fetch(sink.url, {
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
  })();

  if (ctx?.waitUntil) {
    ctx.waitUntil(promise);
  } else {
    // Fallback: await directly (not recommended in production)
    await promise;
  }
}

/**
 * Write a recorded mock to KV via ctx.waitUntil.
 */
async function writeToKvSink(
  mock: MockData,
  sink: { type: 'kv'; binding: KVNamespace; prefix?: string },
  scenario: string,
  ctx?: ExecutionContext | { waitUntil: (p: Promise<unknown>) => void }
): Promise<void> {
  const promise = (async () => {
    try {
      const hash = generateMockHash(mock);
      const prefix = sink.prefix || 'mockifyer/';
      const key = `${prefix}${scenario}/${hash}`;
      
      await sink.binding.put(key, JSON.stringify(mock));
      console.log(`[Mockifyer Worker] Wrote mock to KV: ${key}`);
    } catch (error) {
      console.error('[Mockifyer Worker] KV sink error:', error);
    }
  })();

  if (ctx?.waitUntil) {
    ctx.waitUntil(promise);
  } else {
    // Fallback: await directly
    await promise;
  }
}

/**
 * Preload mocks from KV into MemoryProvider.
 * 
 * NOTE: This is currently a stub and NOT IMPLEMENTED.
 * KV list() requires the full KV namespace binding with list capabilities.
 * To use KV-backed mocks:
 * 1. Store mocks via the sink mechanism (they're written on recording)
 * 2. For preloading, implement your own KV list() iteration before setup
 * 3. Pass the loaded mocks array to setupMockifyerForWeb options.mocks
 * 
 * @returns Empty array (preloading not implemented)
 */
async function preloadMocksFromKv(
  binding: KVNamespace,
  scenario: string,
  prefix: string = 'mockifyer/'
): Promise<MockData[]> {
  console.warn(
    '[Mockifyer Worker] preloadMocksFromKv is not implemented. ' +
    'To use KV mocks, load them before setup and pass to options.mocks.'
  );
  
  // Stub implementation - would need KV list() API:
  // const list = await binding.list({ prefix: `${prefix}${scenario}/` });
  // const mocks: MockData[] = [];
  // for (const key of list.keys) {
  //   const value = await binding.get(key.name);
  //   if (value) {
  //     mocks.push(JSON.parse(value));
  //   }
  // }
  // return mocks;
  
  return [];
}

async function setupGlobalMockifyer(options: WithMockifyerOptions): Promise<MockifyerWebInstance> {
  if (globalMockifyerInstance) {
    return globalMockifyerInstance;
  }

  globalWorkerOptions = options;

  // Store sink config globally for access in recording hooks
  if (options.sink) {
    globalSinkConfig = options.sink;
    
    // Preload from KV if KV sink is configured
    if (options.sink.type === 'kv') {
      const kvMocks = await preloadMocksFromKv(
        options.sink.binding,
        options.scenario || 'default',
        options.sink.prefix
      );
      
      if (kvMocks.length > 0) {
        console.log(`[Mockifyer Worker] Preloaded ${kvMocks.length} mocks from KV`);
        // Merge with existing mocks
        options.mocks = Array.isArray(options.mocks)
          ? [...options.mocks, ...kvMocks]
          : kvMocks;
      }
    }
  }

  const result = await setupMockifyerForWeb({
    ...options,
    useGlobalFetch: false, // We'll patch fetch ourselves with ALS support
  });

  if (result.status === 'active' && result.instance) {
    globalMockifyerInstance = result.instance;
    
    // Hook into the MemoryProvider to intercept saves
    if (globalSinkConfig) {
      const provider = result.instance.getMemoryProvider();
      const originalSave = provider.save.bind(provider);
      
      provider.save = function wrappedSave(mock: MockData, options?: any): void {
        // Save to memory first
        originalSave(mock, options);
        
        // Send to sink in background
        const ctx = getStore()?.getStore()?.executionContext;
        const scenario = result.instance!.getScenario();
        
        if (globalSinkConfig!.type === 'http') {
          void sendToHttpSink(mock, globalSinkConfig as any, ctx);
        } else if (globalSinkConfig!.type === 'kv') {
          void writeToKvSink(mock, globalSinkConfig as any, scenario, ctx);
        }
      };
    }
  } else {
    throw new Error('[Mockifyer Worker] Setup failed: not activated');
  }

  return globalMockifyerInstance;
}

function patchGlobalFetchOnce(instance: MockifyerWebInstance): void {
  if (globalFetchPatched) {
    return;
  }

  const originalFetch = globalThis.fetch.bind(globalThis);
  
  // Store original fetch on the HTTP client so it can make real network requests
  const httpClient = instance as unknown as { _originalFetch?: typeof fetch };
  httpClient._originalFetch = originalFetch;
  
  const store = getStore();

  if (!store) {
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
    // If Mockifyer is disabled, use original fetch
    if (!instance.isMockifyerEnabled()) {
      return originalFetch(input as RequestInfo, init);
    }

    const debug = isWorkerNetworkLogDebug();

    // Read correlation context from ALS if available
    const hopContext = store?.getStore();
    if (debug && hopContext?.requestId && typeof input === 'string' && !input.startsWith('data:')) {
      console.log('[Worker Fetch] ALS hop context:', JSON.stringify(hopContext));
    }

    // Resolve the request (method, url, headers, body)
    const resolved = await resolvePatchedFetchRequest(input as RequestInfo | URL, init);

    // If we have a parent request ID from ALS, add it to headers
    // applyOutboundRequestCorrelation will handle the proper stamping
    if (hopContext?.requestId && !resolved.headers['x-mockifyer-request-id']) {
      // Forward the inbound request ID so applyOutboundRequestCorrelation can treat it as parent
      resolved.headers['x-mockifyer-request-id'] = hopContext.requestId;
      if (debug) {
        console.log('[Worker Fetch] Set x-mockifyer-request-id from ALS:', hopContext.requestId);
      }
    }
    
    // Propagate client ID if available
    if (hopContext?.inboundClientId && !resolved.headers['x-mockifyer-client-id']) {
      resolved.headers['x-mockifyer-client-id'] = hopContext.inboundClientId;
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
  let instancePromise: Promise<MockifyerWebInstance> | null = null;

  return async (request: Request, env: Env, ctx: ExecutionContext): Promise<Response> => {
    // Setup Mockifyer on first request
    if (!instancePromise) {
      instancePromise = setupGlobalMockifyer(options);
    }

    const instance = await instancePromise;

    // Patch fetch once per isolate
    patchGlobalFetchOnce(instance);

    // Extract inbound correlation headers and add execution context
    const hopContext: WorkerHopContext = {
      ...extractInboundCorrelationHeaders(request),
      executionContext: ctx,
    };

    // Run handler inside ALS context if available
    const store = getStore();
    if (store && (hopContext.inboundClientId || hopContext.requestId)) {
      return store.run(hopContext, () => handler(request, env, ctx));
    }

    // No ALS or no correlation headers - run handler directly (but still set context for sinks)
    if (store) {
      return store.run(hopContext, () => handler(request, env, ctx));
    }
    
    return handler(request, env, ctx);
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
  let instancePromise: Promise<MockifyerWebInstance> | null = null;

  return async (context: PagesFunctionContext<Env>): Promise<Response> => {
    // Setup Mockifyer on first request
    if (!instancePromise) {
      instancePromise = setupGlobalMockifyer(options);
    }

    const instance = await instancePromise;

    // Patch fetch once per isolate
    patchGlobalFetchOnce(instance);

    // Extract inbound correlation headers and add execution context
    const hopContext: WorkerHopContext = {
      ...extractInboundCorrelationHeaders(context.request),
      executionContext: { waitUntil: context.waitUntil.bind(context) },
    };

    // Run handler inside ALS context if available
    const store = getStore();
    if (store && (hopContext.inboundClientId || hopContext.requestId)) {
      return store.run(hopContext, () => handler(context));
    }

    // No ALS or no correlation headers - run handler directly (but still set context for sinks)
    if (store) {
      return store.run(hopContext, () => handler(context));
    }
    
    return handler(context);
  };
}
