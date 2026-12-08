/**
 * Browser stub for hop context (AsyncLocalStorage-based request scoping).
 * Browsers don't have async_hooks, and browser fetch doesn't need request-scoped context.
 */

export interface RequestCorrelationContext {
  requestId: string;
  parentRequestId?: string;
}

export interface InlineTraceHopBufferItem {
  index: number;
  requestId: string | null;
  parentRequestId: string | null;
  timestamp: string;
  method: string;
  url: string;
  status?: number;
  source: string;
  durationMs?: number;
  transport: string;
  clientId?: string | null;
  outboundHeaders?: Record<string, string>;
}

export interface MockifyerHopContext {
  correlation?: RequestCorrelationContext;
  inboundClientId?: string;
  inlineTraceBuffer?: InlineTraceHopBufferItem[];
  mockifyerServerBaseUrl?: string;
  atlasMetroStreamBaseUrl?: string;
  /** Worker execution context with waitUntil for background tasks. */
  executionContext?: { waitUntil: (promise: Promise<unknown>) => void };
}

export function getActiveMockifyerHopContext(): MockifyerHopContext | undefined {
  return undefined;
}

export function getActiveInboundClientId(): string | undefined {
  return undefined;
}

export function getActiveRequestCorrelation(): RequestCorrelationContext | undefined {
  return undefined;
}

export function runWithMockifyerHopContext<T>(_ctx: MockifyerHopContext | undefined, fn: () => T): T {
  return fn();
}

export function runWithRequestCorrelation<T>(_ctx: RequestCorrelationContext | undefined, fn: () => T): T {
  return fn();
}

/** Browser/worker hop context provider registry (shared between builds via Symbol). */
const HOP_CONTEXT_PROVIDER_SYMBOL = Symbol.for('mockifyer.hopContextProvider');

/** Provider function for hop context (used by worker ALS, browser globals, etc.) */
function getHopContextProviderRegistry(): { provider: (() => MockifyerHopContext | undefined) | null } {
  const g = globalThis as typeof globalThis & {
    [key: symbol]: { provider: (() => MockifyerHopContext | undefined) | null };
  };
  if (!g[HOP_CONTEXT_PROVIDER_SYMBOL]) {
    g[HOP_CONTEXT_PROVIDER_SYMBOL] = { provider: null };
  }
  return g[HOP_CONTEXT_PROVIDER_SYMBOL];
}

/**
 * Register a hop context provider (e.g. worker ALS store with executionContext.waitUntil).
 * Called by worker entry to provide ALS context including waitUntil for network events.
 */
export function setHopContextProvider(provider: (() => MockifyerHopContext | undefined) | null): void {
  const registry = getHopContextProviderRegistry();
  registry.provider = provider;
}

/**
 * Get hop context from registered provider (falls back to ALS).
 * Used by network-log-browser.ts to access executionContext.waitUntil.
 */
export function getRegisteredHopContext(): MockifyerHopContext | undefined {
  const registry = getHopContextProviderRegistry();
  if (registry.provider) {
    return registry.provider();
  }
  return undefined;
}
