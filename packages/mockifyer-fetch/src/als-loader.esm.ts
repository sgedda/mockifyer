/**
 * ESM async_hooks loader for the workerd bundle.
 *
 * Dynamic import so the Worker module can evaluate when `nodejs_compat` is off.
 * A top-level `import from 'node:async_hooks'` fails module instantiation and
 * takes down every request. The failure is caught in {@link loadAsyncLocalStorage}.
 */
import type { AsyncLocalStorage as AsyncLocalStorageClass } from 'node:async_hooks';

export type AsyncLocalStorage = typeof AsyncLocalStorageClass;

type ALSConstructor = typeof AsyncLocalStorageClass;

let cached: ALSConstructor | null | undefined;

/**
 * Load `AsyncLocalStorage` when the runtime provides `node:async_hooks`.
 * Returns null when the import rejects (Workers without `nodejs_compat`).
 */
export async function loadAsyncLocalStorage(): Promise<ALSConstructor | null> {
  if (cached !== undefined) {
    return cached;
  }

  try {
    const asyncHooks = await import('node:async_hooks');
    if (typeof asyncHooks.AsyncLocalStorage === 'function') {
      cached = asyncHooks.AsyncLocalStorage;
      return cached;
    }
  } catch {
    // nodejs_compat is off, or this runtime has no node:async_hooks.
  }

  cached = null;
  return null;
}
