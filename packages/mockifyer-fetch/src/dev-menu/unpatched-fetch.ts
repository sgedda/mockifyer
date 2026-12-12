const MOCKIFYER_ORIGINAL_FETCH_KEY = '__mockifyer_original_fetch';

/**
 * Use the pre-patch fetch so dashboard control-plane calls are never mocked.
 */
export function unpatchedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const globalWithOriginal = globalThis as typeof globalThis & {
    [MOCKIFYER_ORIGINAL_FETCH_KEY]?: typeof fetch;
  };
  const fetchFn = globalWithOriginal[MOCKIFYER_ORIGINAL_FETCH_KEY] ?? fetch;
  return fetchFn(input, init);
}
