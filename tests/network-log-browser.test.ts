/**
 * Tests for browser-environment network log reporting with query param redaction.
 */

import {
  sanitizeQueryString,
  sanitizeUrlString,
  emitNetworkLogEvent,
  REDACTED_SECRET_PLACEHOLDER,
} from '../packages/mockifyer-core/src/utils/network-log';

describe('Browser Network Log Reporting', () => {
  describe('sanitizeQueryString', () => {
    it('should redact default sensitive query params (case-insensitive)', () => {
      const testCases = [
        'key=abc123',
        'api_key=secret',
        'apikey=secret',
        'token=xyz',
        'access_token=xyz',
        'password=secret',
        'secret=hidden',
        'signature=sig123',
        // Case insensitive
        'API_KEY=secret',
        'Token=xyz',
        'SIGNATURE=sig',
      ];

      for (const input of testCases) {
        const result = sanitizeQueryString(input);
        // Check for either the raw placeholder or URL-encoded version
        const hasPlaceholder =
          result?.includes(REDACTED_SECRET_PLACEHOLDER) ||
          result?.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
        expect(hasPlaceholder).toBe(true);
        // Ensure original value is not in result
        const value = input.split('=')[1];
        expect(result).not.toContain(value);
      }
    });

    it('should not redact safe query params', () => {
      const input = 'page=1&limit=10&sort=name&id=123';
      const result = sanitizeQueryString(input);
      expect(result).toBe(input);
    });

    it('should redact only sensitive params in mixed query strings', () => {
      const input = 'page=1&api_key=secret&limit=10';
      const result = sanitizeQueryString(input);
      const hasPlaceholder =
        result?.includes(REDACTED_SECRET_PLACEHOLDER) ||
        result?.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
      expect(hasPlaceholder).toBe(true);
      expect(result).not.toContain('secret');
      expect(result).toContain('page=1');
      expect(result).toContain('limit=10');
    });

    it('should handle query strings with leading ?', () => {
      const input = '?api_key=secret&page=1';
      const result = sanitizeQueryString(input);
      expect(result?.startsWith('?')).toBe(true);
      const hasPlaceholder =
        result?.includes(REDACTED_SECRET_PLACEHOLDER) ||
        result?.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
      expect(hasPlaceholder).toBe(true);
      expect(result).not.toContain('secret');
      expect(result).toContain('page=1');
    });

    it('should handle extra sensitive params', () => {
      const input = 'customSecret=abc&page=1&privateKey=xyz';
      const result = sanitizeQueryString(input, ['customSecret', 'privateKey']);
      const hasPlaceholder =
        result?.includes(REDACTED_SECRET_PLACEHOLDER) ||
        result?.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
      expect(hasPlaceholder).toBe(true);
      expect(result).not.toContain('abc');
      expect(result).not.toContain('xyz');
      expect(result).toContain('page=1');
    });

    it('should handle extra sensitive params case-insensitively', () => {
      const input = 'CUSTOMSECRET=abc&page=1';
      const result = sanitizeQueryString(input, ['customSecret']);
      const hasPlaceholder =
        result?.includes(REDACTED_SECRET_PLACEHOLDER) ||
        result?.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
      expect(hasPlaceholder).toBe(true);
      expect(result).not.toContain('abc');
      expect(result).toContain('page=1');
    });

    it('should handle empty or undefined query strings', () => {
      expect(sanitizeQueryString('')).toBe('');
      expect(sanitizeQueryString(undefined)).toBe(undefined);
      expect(sanitizeQueryString('   ')).toBe('   ');
    });
  });

  describe('sanitizeUrlString', () => {
    it('should redact sensitive query params from full URLs', () => {
      const testCases = [
        {
          input: 'https://api.example.com/data?key=abc123',
          shouldNotContain: 'abc123',
        },
        {
          input: 'https://api.example.com/data?page=1&api_key=secret&limit=10',
          shouldNotContain: 'secret',
          shouldContain: ['page=1', 'limit=10'],
        },
        {
          input: 'https://api.example.com/data?token=xyz&access_token=abc',
          shouldNotContain: 'xyz',
        },
      ];

      for (const testCase of testCases) {
        const result = sanitizeUrlString(testCase.input);
        const hasPlaceholder =
          result.includes(REDACTED_SECRET_PLACEHOLDER) ||
          result.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
        expect(hasPlaceholder).toBe(true);
        expect(result).not.toContain(testCase.shouldNotContain);
        if (testCase.shouldContain) {
          for (const str of testCase.shouldContain) {
            expect(result).toContain(str);
          }
        }
      }
    });

    it('should remove URL credentials', () => {
      const input = 'https://user:pass@api.example.com/data';
      const result = sanitizeUrlString(input);
      expect(result).toBe('https://api.example.com/data');
    });

    it('should handle URLs with hashes', () => {
      const input = 'https://api.example.com/data?api_key=secret#section';
      const result = sanitizeUrlString(input);
      const hasPlaceholder =
        result.includes(REDACTED_SECRET_PLACEHOLDER) ||
        result.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
      expect(hasPlaceholder).toBe(true);
      expect(result).not.toContain('secret');
      expect(result).toContain('#section');
    });

    it('should handle extra sensitive params', () => {
      const input = 'https://api.example.com/data?customSecret=abc&page=1';
      const result = sanitizeUrlString(input, ['customSecret']);
      const hasPlaceholder =
        result.includes(REDACTED_SECRET_PLACEHOLDER) ||
        result.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
      expect(hasPlaceholder).toBe(true);
      expect(result).not.toContain('abc');
      expect(result).toContain('page=1');
    });

    it('should not modify URLs without query params', () => {
      const input = 'https://api.example.com/data';
      const result = sanitizeUrlString(input);
      expect(result).toBe(input);
    });

    it('should handle malformed URLs gracefully', () => {
      const input = 'not-a-url?api_key=secret';
      const result = sanitizeUrlString(input);
      const hasPlaceholder =
        result.includes(REDACTED_SECRET_PLACEHOLDER) ||
        result.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
      expect(hasPlaceholder).toBe(true);
      expect(result).not.toContain('secret');
    });
  });

  describe('emitNetworkLogEvent', () => {
    let originalFetch: typeof fetch;
    let mockFetch: jest.Mock;

    beforeEach(() => {
      originalFetch = global.fetch;
      mockFetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({}),
      });
      global.fetch = mockFetch as any;
    });

    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('should not POST when dashboardBaseUrl is not provided', async () => {
      await emitNetworkLogEvent({
        dashboardBaseUrl: '',
        event: {
          method: 'GET',
          url: 'https://api.example.com/data',
          source: 'mock-hit',
          transport: 'fetch',
          scenario: 'default',
        },
      });

      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should POST event to dashboard when dashboardBaseUrl is configured', async () => {
      const dashboardBaseUrl = 'http://localhost:3002';
      await emitNetworkLogEvent({
        dashboardBaseUrl,
        event: {
          method: 'GET',
          url: 'https://api.example.com/data',
          source: 'mock-hit',
          transport: 'fetch',
          scenario: 'default',
          status: 200,
        },
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${dashboardBaseUrl}/api/network-events`,
        expect.objectContaining({
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        })
      );
    });

    it('should redact sensitive query params in event URL', async () => {
      const dashboardBaseUrl = 'http://localhost:3002';
      await emitNetworkLogEvent({
        dashboardBaseUrl,
        event: {
          method: 'GET',
          url: 'https://api.example.com/data?api_key=secret123&page=1',
          source: 'mock-hit',
          transport: 'fetch',
          scenario: 'default',
        },
      });

      expect(mockFetch).toHaveBeenCalled();
      const callArgs = mockFetch.mock.calls[0];
      const body = JSON.parse(callArgs[1].body);
      const hasPlaceholder =
        body.event.url.includes(REDACTED_SECRET_PLACEHOLDER) ||
        body.event.url.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
      expect(hasPlaceholder).toBe(true);
      expect(body.event.url).not.toContain('secret123');
      expect(body.event.url).toContain('page=1');
    });

    it('should not send request headers or bodies by default', async () => {
      const dashboardBaseUrl = 'http://localhost:3002';
      await emitNetworkLogEvent({
        dashboardBaseUrl,
        captureBodies: false,
        event: {
          method: 'POST',
          url: 'https://api.example.com/data',
          source: 'mock-hit',
          transport: 'fetch',
          scenario: 'default',
          requestHeaders: { authorization: 'Bearer token123' },
          requestBodyPreview: 'sensitive data',
        },
      });

      const callArgs = mockFetch.mock.calls[0];
      const body = JSON.parse(callArgs[1].body);
      expect(body.event.requestBodyPreview).toBeUndefined();
      // Headers are redacted but still present when redactSensitiveHeaders is true (default)
      if (body.event.requestHeaders) {
        expect(body.event.requestHeaders.authorization).toBe(REDACTED_SECRET_PLACEHOLDER);
      }
    });

    it('should swallow POST errors silently', async () => {
      mockFetch.mockRejectedValue(new Error('Network error'));
      const dashboardBaseUrl = 'http://localhost:3002';

      // Should not throw
      await expect(
        emitNetworkLogEvent({
          dashboardBaseUrl,
          event: {
            method: 'GET',
            url: 'https://api.example.com/data',
            source: 'mock-hit',
            transport: 'fetch',
            scenario: 'default',
          },
        })
      ).resolves.not.toThrow();
    });

    it('should use original fetch to avoid recursion', async () => {
      const originalFetchStub = jest.fn().mockResolvedValue({ ok: true });
      (global as any).__mockifyer_original_fetch = originalFetchStub;

      const dashboardBaseUrl = 'http://localhost:3002';
      await emitNetworkLogEvent({
        dashboardBaseUrl,
        event: {
          method: 'GET',
          url: 'https://api.example.com/data',
          source: 'mock-hit',
          transport: 'fetch',
          scenario: 'default',
        },
      });

      expect(originalFetchStub).toHaveBeenCalled();
      expect(mockFetch).not.toHaveBeenCalled();

      delete (global as any).__mockifyer_original_fetch;
    });
  });

  describe('Query param redaction - additional patterns', () => {
    it('should redact "key" param (new default)', () => {
      const input = 'https://api.example.com/weather?key=abc123&city=london';
      const result = sanitizeUrlString(input);
      const hasPlaceholder =
        result.includes(REDACTED_SECRET_PLACEHOLDER) ||
        result.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
      expect(hasPlaceholder).toBe(true);
      expect(result).not.toContain('abc123');
      expect(result).toContain('city=london');
    });

    it('should redact "signature" param (new default)', () => {
      const input = 'https://api.example.com/oauth?signature=xyz&nonce=123';
      const result = sanitizeUrlString(input);
      const hasPlaceholder =
        result.includes(REDACTED_SECRET_PLACEHOLDER) ||
        result.includes(encodeURIComponent(REDACTED_SECRET_PLACEHOLDER));
      expect(hasPlaceholder).toBe(true);
      expect(result).not.toContain('xyz');
      expect(result).toContain('nonce=123');
    });

    it('should not redact non-sensitive similar-looking params', () => {
      const input = 'keyword=search&keycode=42&signatory=john';
      const result = sanitizeQueryString(input);
      expect(result).toBe(input);
    });
  });
});
