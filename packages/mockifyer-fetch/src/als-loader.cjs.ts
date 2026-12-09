/**
 * CJS async_hooks loader with guarded dynamic require for non-Node environments.
 * Used by TypeScript CJS build (worker.js).
 */
import type { AsyncLocalStorage } from 'node:async_hooks';

export type { AsyncLocalStorage };

type ALSType = typeof AsyncLocalStorage;
let cachedALS: ALSType | null | undefined = undefined;

export function getAsyncLocalStorage(): ALSType | null {
  if (cachedALS !== undefined) {
    return cachedALS;
  }
  
  try {
    // Dynamic require for CJS - evaluates at call-time, not import-time
    const asyncHooks = (typeof require !== 'undefined') 
      ? require('node:async_hooks') 
      : null;
    const als: ALSType | null = asyncHooks?.AsyncLocalStorage || null;
    cachedALS = als;
    return als;
  } catch {
    cachedALS = null;
    return null;
  }
}

/**
 * Same contract as the ESM loader used in the workerd bundle.
 * Resolves null when `node:async_hooks` cannot be loaded.
 */
export function loadAsyncLocalStorage(): Promise<ALSType | null> {
  return Promise.resolve(getAsyncLocalStorage());
}
