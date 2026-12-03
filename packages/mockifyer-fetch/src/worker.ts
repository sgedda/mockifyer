/**
 * Cloudflare Workers / Pages Functions entry for `@sgedda/mockifyer-fetch`.
 *
 * This module must never import Node built-ins statically. It uses
 * `node:async_hooks` AsyncLocalStorage when `nodejs_compat` is available,
 * degrading gracefully with a warning when not.
 */

import type { MockData } from '@sgedda/mockifyer-core';
import { MemoryProvider } from '@sgedda/mockifyer-core';
import { setupMockifyerForWeb, type SetupMockifyerForWebOptions, type MockifyerWebInstance } from './web';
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

interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

interface R2Bucket {
  put(key: string, value: ReadableStream | ArrayBuffer | string): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream } | null>;
}

let globalMockifyerInstance: MockifyerWebInstance | null | undefined = undefined;
let globalFetchPatched = false;
let alsAvailable: boolean | null = null;
let alsStore: ALS<HopContext> | null = null;

interface HopContext {
  clientId?: string;
  requestId?: string;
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
      alsStore = new asyncHooks.AsyncLocalStorage<HopContext>() as ALS<HopContext>;
      alsAvailable = true;
      return true;
    }
  } catch {
    // nodejs_compat not available
  }
  alsAvailable = false;
  return false;
}

function getStore(): ALS<HopContext> | null {
  if (!isNodejsCompatAvailable()) {
    return null;
  }
  return alsStore;
}

function extractInboundCorrelationHeaders(request: Request): HopContext {
  const clientId = request.headers.get('x-mockifyer-client-id') ?? undefined;
  const requestId = request.headers.get('x-mockifyer-request-id') ?? undefined;
  return { clientId, requestId };
}

async function setupGlobalMockifyer(options: WithMockifyerOptions): Promise<MockifyerWebInstance | null> {
  if (globalMockifyerInstance !== undefined) {
    return globalMockifyerInstance;
  }

  const result = await setupMockifyerForWeb({
    ...options,
    useGlobalFetch: false, // We'll patch fetch ourselves with ALS support
  });

  if (result.status === 'active' && result.instance) {
    globalMockifyerInstance = result.instance;
  } else {
    // Mode is 'off' or setup was skipped - store null to indicate no activation
    globalMockifyerInstance = null;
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

    // Read correlation context from ALS if available
    const hopContext = store?.getStore();

    // Resolve the request (method, url, headers, body)
    const resolved = await resolvePatchedFetchRequest(input as RequestInfo | URL, init);

    // If we have a parent request ID from ALS, add it to headers as the parent
    // Set parent directly to avoid header duplication when the browser stub is used
    if (hopContext?.requestId && !resolved.headers['x-mockifyer-parent-request-id']) {
      resolved.headers['x-mockifyer-parent-request-id'] = hopContext.requestId;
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
    // Setup Mockifyer on first request
    if (!instancePromise) {
      instancePromise = setupGlobalMockifyer(options);
    }

    const instance = await instancePromise;

    // If Mockifyer is not activated (mode: 'off'), run handler without patching
    if (!instance) {
      return handler(request, env, ctx);
    }

    // Patch fetch once per isolate
    patchGlobalFetchOnce(instance);

    // Extract inbound correlation headers
    const hopContext = extractInboundCorrelationHeaders(request);

    // Run handler inside ALS context if available
    const store = getStore();
    if (store && (hopContext.clientId || hopContext.requestId)) {
      return store.run(hopContext, () => handler(request, env, ctx));
    }

    // No ALS or no correlation headers - run handler directly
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
  let instancePromise: Promise<MockifyerWebInstance | null> | null = null;

  return async (context: PagesFunctionContext<Env>): Promise<Response> => {
    // Setup Mockifyer on first request
    if (!instancePromise) {
      instancePromise = setupGlobalMockifyer(options);
    }

    const instance = await instancePromise;

    // If Mockifyer is not activated (mode: 'off'), run handler without patching
    if (!instance) {
      return handler(context);
    }

    // Patch fetch once per isolate
    patchGlobalFetchOnce(instance);

    // Extract inbound correlation headers
    const hopContext = extractInboundCorrelationHeaders(context.request);

    // Run handler inside ALS context if available
    const store = getStore();
    if (store && (hopContext.clientId || hopContext.requestId)) {
      return store.run(hopContext, () => handler(context));
    }

    // No ALS or no correlation headers - run handler directly
    return handler(context);
  };
}
