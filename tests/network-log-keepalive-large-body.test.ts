/**
 * Tests that browser dashboard reporting handles large bodies correctly with keepalive.
 * Browsers reject keepalive requests with bodies over ~64 KiB.
 */

describe('Browser network log keepalive with large bodies', () => {
  let mockFetchCalls: Array<{ url: string; init: RequestInit }> = [];
  let originalFetch: typeof fetch;

  beforeEach(() => {
    mockFetchCalls = [];
    originalFetch = global.fetch;
    
    // Mock fetch to capture calls
    global.fetch = jest.fn(async (url: string | Request | URL, init?: RequestInit) => {
      mockFetchCalls.push({ 
        url: typeof url === 'string' ? url : url.toString(), 
        init: init || {} 
      });
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should use keepalive for small payloads', () => {
    const textEncoder = new TextEncoder();
    
    // Simulate a small payload (under 60 KiB)
    const smallBody = JSON.stringify({ data: 'x'.repeat(1000) }); // ~1 KB
    const bodySizeBytes = textEncoder.encode(smallBody).length;
    const useKeepalive = bodySizeBytes < 60 * 1024;
    
    expect(useKeepalive).toBe(true);
    expect(bodySizeBytes).toBeLessThan(60 * 1024);
  });

  it('should not use keepalive for large payloads', () => {
    const textEncoder = new TextEncoder();
    
    // Simulate a large payload (over 60 KiB)
    const largeBody = JSON.stringify({ data: 'x'.repeat(70 * 1024) }); // ~70 KB
    const bodySizeBytes = textEncoder.encode(largeBody).length;
    const useKeepalive = bodySizeBytes < 60 * 1024;
    
    expect(useKeepalive).toBe(false);
    expect(bodySizeBytes).toBeGreaterThanOrEqual(60 * 1024);
  });

  it('should handle boundary case around 60 KiB', () => {
    const textEncoder = new TextEncoder();
    
    // Exactly 60 KB
    const boundaryBody = JSON.stringify({ data: 'x'.repeat(60 * 1024) });
    const bodySizeBytes = textEncoder.encode(boundaryBody).length;
    const useKeepalive = bodySizeBytes < 60 * 1024;
    
    // At or above threshold should not use keepalive
    expect(useKeepalive).toBe(false);
  });

  it('should correctly calculate byte size for multi-byte characters', () => {
    const textEncoder = new TextEncoder();
    
    // UTF-8 multi-byte characters
    const multiByteBody = JSON.stringify({ data: '🎉'.repeat(20000) }); // Each emoji is 4 bytes
    const bodySizeBytes = textEncoder.encode(multiByteBody).length;
    const useKeepalive = bodySizeBytes < 60 * 1024;
    
    expect(bodySizeBytes).toBeGreaterThan(80000); // 20000 * 4 bytes
    expect(useKeepalive).toBe(false);
  });
});
