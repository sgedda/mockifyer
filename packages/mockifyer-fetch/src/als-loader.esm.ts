/**
 * ESM async_hooks loader with static VALUE import for workerd.
 * Used by build-worker-esm.mjs via esbuild alias.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export type { AsyncLocalStorage };
export function getAsyncLocalStorage(): typeof AsyncLocalStorage | null {
  try {
    if (typeof AsyncLocalStorage === 'function') {
      return AsyncLocalStorage;
    }
  } catch {
    // nodejs_compat not available
  }
  return null;
}
