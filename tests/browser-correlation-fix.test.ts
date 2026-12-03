/**
 * Regression test for browser/web entry comma-joined request ID bug.
 * 
 * The browser stub of applyOutboundRequestCorrelation was setting headers without
 * removing existing x-mockifyer-request-id, causing comma-joined values in proxy envelopes.
 */

describe('browser-correlation-fix', () => {
  // Import the browser version
  const browserCore = require('../packages/mockifyer-core/dist/index.browser.js');

  it('should replace forwarded inbound request ID, not append', () => {
    const config: any = {
      method: 'POST',
      url: 'https://api.example.com/data',
      headers: {
        'content-type': 'application/json',
        'x-mockifyer-request-id': 'browser-req-1', // Forwarded from inbound
        'x-mockifyer-client-id': 'test-client',
      },
    };

    const result = browserCore.applyOutboundRequestCorrelation(config);

    // Should have generated a new request ID
    expect(result.requestId).toBeDefined();
    expect(result.requestId).not.toBe('browser-req-1');
    
    // Should have set the inbound ID as parent
    expect(result.parentRequestId).toBe('browser-req-1');

    // Headers should have the NEW request ID only (not comma-joined)
    const headers = config.headers;
    const requestIdValue = headers['x-mockifyer-request-id'];
    
    expect(requestIdValue).toBe(result.requestId);
    expect(requestIdValue).not.toContain(',');
    expect(requestIdValue).not.toContain('browser-req-1');
    
    // Should have parent request ID header
    expect(headers['x-mockifyer-parent-request-id']).toBe('browser-req-1');
  });

  it('should handle case-insensitive header removal', () => {
    const config: any = {
      method: 'GET',
      url: 'https://api.example.com/data',
      headers: {
        'X-Mockifyer-Request-Id': 'inbound-id', // Different casing
        'x-mockifyer-client-id': 'test-client',
      },
    };

    const result = browserCore.applyOutboundRequestCorrelation(config);

    // Should have replaced regardless of casing
    const headers = config.headers;
    
    // Should NOT have the old key with different casing
    expect(headers['X-Mockifyer-Request-Id']).toBeUndefined();
    
    // Should have the new ID with standard casing
    expect(headers['x-mockifyer-request-id']).toBe(result.requestId);
    expect(headers['x-mockifyer-request-id']).not.toContain(',');
    
    // Should have parent
    expect(result.parentRequestId).toBe('inbound-id');
    expect(headers['x-mockifyer-parent-request-id']).toBe('inbound-id');
  });

  it('should not overwrite explicit parent request ID', () => {
    const config: any = {
      method: 'GET',
      url: 'https://api.example.com/data',
      headers: {
        'x-mockifyer-request-id': 'child-id',
        'x-mockifyer-parent-request-id': 'explicit-parent', // Already set
      },
    };

    const result = browserCore.applyOutboundRequestCorrelation(config);

    // Should have new request ID
    expect(result.requestId).not.toBe('child-id');
    
    // Should have read the forwarded request ID as parent
    expect(result.parentRequestId).toBe('child-id');
    
    // Headers should preserve the explicit parent (not overwritten)
    expect(config.headers['x-mockifyer-parent-request-id']).toBe('explicit-parent');
    
    // Should have new request ID
    expect(config.headers['x-mockifyer-request-id']).toBe(result.requestId);
    expect(config.headers['x-mockifyer-request-id']).not.toContain(',');
  });

  it('should handle no existing request ID', () => {
    const config: any = {
      method: 'GET',
      url: 'https://api.example.com/data',
      headers: {
        'content-type': 'application/json',
      },
    };

    const result = browserCore.applyOutboundRequestCorrelation(config);

    // Should have generated new ID
    expect(result.requestId).toBeDefined();
    expect(result.parentRequestId).toBeUndefined();
    
    // Headers should have only the new ID
    expect(config.headers['x-mockifyer-request-id']).toBe(result.requestId);
    expect(config.headers['x-mockifyer-parent-request-id']).toBeUndefined();
  });
});
