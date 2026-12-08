/**
 * Test that outboundHeadersToRecord strips x-mockifyer-* correlation headers
 * when stripMockifyerHeaders=true. This ensures recorded fixtures don't persist
 * correlation headers that would interfere with replay.
 */

import { outboundHeadersToRecord } from '@sgedda/mockifyer-core';

describe('Recorded fixture x-mockifyer headers', () => {
  it('should strip x-mockifyer-* headers when stripMockifyerHeaders=true', () => {
    const headers = {
      'content-type': 'application/json',
      'x-mockifyer-client-id': 'test-lane',
      'x-mockifyer-request-id': 'req-123',
      'x-mockifyer-parent-request-id': 'parent-456',
      'authorization': 'Bearer token',
    };

    const recordedHeaders = outboundHeadersToRecord(headers, true);

    expect(recordedHeaders).toBeDefined();
    
    if (recordedHeaders) {
      const headerKeys = Object.keys(recordedHeaders);
      const mockifyerHeaders = headerKeys.filter(h => h.toLowerCase().startsWith('x-mockifyer'));
      
      expect(mockifyerHeaders).toEqual([]);
      expect(recordedHeaders['content-type']).toBe('application/json');
      expect(recordedHeaders['authorization']).toBe('Bearer token');
    }
  });

  it('should strip x-mockifyer-* headers case-insensitively', () => {
    const headers = {
      'X-Mockifyer-Client-Id': 'lane',
      'X-MOCKIFYER-REQUEST-ID': 'req',
      'accept': 'application/json',
    };

    const recordedHeaders = outboundHeadersToRecord(headers, true);

    expect(recordedHeaders).toBeDefined();
    
    if (recordedHeaders) {
      const headerKeys = Object.keys(recordedHeaders);
      const mockifyerHeaders = headerKeys.filter(h => h.toLowerCase().startsWith('x-mockifyer'));
      
      expect(mockifyerHeaders).toEqual([]);
      expect(recordedHeaders['accept']).toBe('application/json');
    }
  });

  it('should preserve x-mockifyer-* headers when stripMockifyerHeaders=false', () => {
    const headers = {
      'content-type': 'application/json',
      'x-mockifyer-client-id': 'test-lane',
      'authorization': 'Bearer token',
    };

    const recordedHeaders = outboundHeadersToRecord(headers, false);

    expect(recordedHeaders).toBeDefined();
    
    if (recordedHeaders) {
      expect(recordedHeaders['x-mockifyer-client-id']).toBe('test-lane');
      expect(recordedHeaders['content-type']).toBe('application/json');
    }
  });
});
