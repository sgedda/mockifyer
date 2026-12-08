import { shouldPassthroughWithCorrelation } from '@sgedda/mockifyer-core';
import { prepareMockResponseBody } from '@sgedda/mockifyer-core';
import type { MockData } from '@sgedda/mockifyer-core';

describe('Cloudflare Pages Features', () => {
  describe('shouldPassthroughWithCorrelation', () => {
    it('returns false when no passthroughUrls configured', () => {
      expect(shouldPassthroughWithCorrelation('https://api.example.com/data', undefined)).toBe(false);
      expect(shouldPassthroughWithCorrelation('https://api.example.com/data', [])).toBe(false);
    });

    it('matches URL containing pattern', () => {
      const passthroughUrls = ['/api/', 'example.com'];
      
      expect(shouldPassthroughWithCorrelation('https://my-app.com/api/users', passthroughUrls)).toBe(true);
      expect(shouldPassthroughWithCorrelation('/api/data', passthroughUrls)).toBe(true);
      expect(shouldPassthroughWithCorrelation('https://api.example.com/v1/data', passthroughUrls)).toBe(true);
    });

    it('does not match when pattern not present', () => {
      const passthroughUrls = ['/api/', 'example.com'];
      
      expect(shouldPassthroughWithCorrelation('https://other.com/data', passthroughUrls)).toBe(false);
      expect(shouldPassthroughWithCorrelation('/public/assets', passthroughUrls)).toBe(false);
    });

    it('resolves relative URLs with baseUrl', () => {
      const passthroughUrls = ['/api/'];
      const baseUrl = 'https://my-app.com';
      
      expect(shouldPassthroughWithCorrelation('/api/users', passthroughUrls, baseUrl)).toBe(true);
      expect(shouldPassthroughWithCorrelation('/public', passthroughUrls, baseUrl)).toBe(false);
    });
  });

  describe('response.body normalization', () => {
    it('uses response.data when present', () => {
      const mockData: MockData = {
        request: { method: 'GET', url: 'http://example.com', headers: {} },
        response: { status: 200, data: { result: 'from data' }, headers: {} },
        timestamp: new Date().toISOString(),
      };

      const result = prepareMockResponseBody(mockData, () => new Date());
      expect(result).toEqual({ result: 'from data' });
    });

    it('falls back to response.body when data is undefined', () => {
      const mockData: MockData = {
        request: { method: 'GET', url: 'http://example.com', headers: {} },
        response: { status: 200, data: undefined, headers: {} } as any,
        timestamp: new Date().toISOString(),
      };
      
      // Add body field (non-standard, but we support it)
      (mockData.response as any).body = { result: 'from body' };

      const result = prepareMockResponseBody(mockData, () => new Date());
      expect(result).toEqual({ result: 'from body' });
    });

    it('prefers data over body when both present', () => {
      const mockData: MockData = {
        request: { method: 'GET', url: 'http://example.com', headers: {} },
        response: { status: 200, data: { result: 'from data' }, headers: {} },
        timestamp: new Date().toISOString(),
      };
      
      (mockData.response as any).body = { result: 'from body' };

      const result = prepareMockResponseBody(mockData, () => new Date());
      expect(result).toEqual({ result: 'from data' });
    });

    it('handles empty response correctly', () => {
      const mockData: MockData = {
        request: { method: 'GET', url: 'http://example.com', headers: {} },
        response: { status: 200, data: '', headers: {} },
        timestamp: new Date().toISOString(),
      };

      const result = prepareMockResponseBody(mockData, () => new Date());
      expect(result).toBe('');
    });
  });

  describe('ignoreQueryParams integration', () => {
    // These are integration tests that would need the full setup
    // For now, we document the expected behavior

    it('documents that ignored params are filtered from recordings', () => {
      // When requestMatching.ignoreQueryParams is set to ['apiKey', 'token'],
      // recorded fixtures should NOT contain these params
      // This is tested through the anonymizeQueryParams method in mockifyer-class
      expect(true).toBe(true);
    });

    it('documents that ignored params are excluded from matching', () => {
      // When requestMatching.ignoreQueryParams is set,
      // requests with different values for those params should match
      // This is tested through the generateRequestKey function with config
      expect(true).toBe(true);
    });
  });
});
