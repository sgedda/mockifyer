/**
 * Tests that ignoreQueryParams with RegExp g or y flags doesn't skip params
 * due to lastIndex state. Matching must be stateless.
 */

import { shouldIgnoreQueryParam, generateRequestKey, StoredRequest } from '@sgedda/mockifyer-core';

describe('ignoreQueryParams RegExp stateless matching', () => {
  describe('shouldIgnoreQueryParam', () => {
    it('should not skip params due to RegExp g flag lastIndex state', () => {
      const globalRegex = /^utm_/g;
      
      // First call sets lastIndex
      expect(shouldIgnoreQueryParam('utm_source', [globalRegex])).toBe(true);
      
      // Second call should still work (not skip due to lastIndex)
      expect(shouldIgnoreQueryParam('utm_campaign', [globalRegex])).toBe(true);
      
      // Third call
      expect(shouldIgnoreQueryParam('utm_medium', [globalRegex])).toBe(true);
      
      // Non-matching param
      expect(shouldIgnoreQueryParam('version', [globalRegex])).toBe(false);
      
      // Should still match utm_ params after non-match
      expect(shouldIgnoreQueryParam('utm_content', [globalRegex])).toBe(true);
    });

    it('should not skip params due to RegExp y flag lastIndex state', () => {
      const stickyRegex = /^utm_/y;
      
      expect(shouldIgnoreQueryParam('utm_source', [stickyRegex])).toBe(true);
      expect(shouldIgnoreQueryParam('utm_campaign', [stickyRegex])).toBe(true);
      expect(shouldIgnoreQueryParam('utm_medium', [stickyRegex])).toBe(true);
    });

    it('should handle multiple RegExps with g flags', () => {
      const patterns = [/^utm_/g, /^fb_/g, /token$/g];
      
      expect(shouldIgnoreQueryParam('utm_source', patterns)).toBe(true);
      expect(shouldIgnoreQueryParam('fb_clid', patterns)).toBe(true);
      expect(shouldIgnoreQueryParam('access_token', patterns)).toBe(true);
      expect(shouldIgnoreQueryParam('utm_campaign', patterns)).toBe(true);
      expect(shouldIgnoreQueryParam('fb_ref', patterns)).toBe(true);
      expect(shouldIgnoreQueryParam('refresh_token', patterns)).toBe(true);
      
      // Non-matching
      expect(shouldIgnoreQueryParam('version', patterns)).toBe(false);
      
      // Should still work after non-match
      expect(shouldIgnoreQueryParam('utm_medium', patterns)).toBe(true);
    });

    it('should work correctly with string regex patterns containing g or y flags', () => {
      const patterns = ['/^utm_/g', '/^fb_/gi', '/token$/g'];
      
      expect(shouldIgnoreQueryParam('utm_source', patterns)).toBe(true);
      expect(shouldIgnoreQueryParam('utm_campaign', patterns)).toBe(true);
      expect(shouldIgnoreQueryParam('fb_clid', patterns)).toBe(true);
      expect(shouldIgnoreQueryParam('FB_REF', patterns)).toBe(true); // case-insensitive
      expect(shouldIgnoreQueryParam('access_token', patterns)).toBe(true);
      expect(shouldIgnoreQueryParam('utm_medium', patterns)).toBe(true);
    });
  });

  describe('generateRequestKey with stateful RegExps', () => {
    it('should consistently filter params across multiple calls with g flag', () => {
      const ignoreList = [/^utm_/g, /^fb_/g];
      
      const request1: StoredRequest = {
        url: 'http://api.test/data?utm_source=email&utm_campaign=winter&version=1',
        method: 'GET',
        queryParams: { 
          utm_source: 'email', 
          utm_campaign: 'winter', 
          version: '1' 
        },
        headers: {}
      };
      
      const request2: StoredRequest = {
        url: 'http://api.test/data?utm_medium=social&fb_clid=123&version=1',
        method: 'GET',
        queryParams: { 
          utm_medium: 'social', 
          fb_clid: '123', 
          version: '1' 
        },
        headers: {}
      };
      
      const request3: StoredRequest = {
        url: 'http://api.test/data?utm_content=header&version=1',
        method: 'GET',
        queryParams: { 
          utm_content: 'header', 
          version: '1' 
        },
        headers: {}
      };
      
      // All should produce the same key (only version=1 matters)
      const key1 = generateRequestKey(request1, { ignoreQueryParams: ignoreList });
      const key2 = generateRequestKey(request2, { ignoreQueryParams: ignoreList });
      const key3 = generateRequestKey(request3, { ignoreQueryParams: ignoreList });
      
      expect(key1).toContain('version=1');
      expect(key1).not.toContain('utm_');
      expect(key1).not.toContain('fb_');
      
      expect(key2).toContain('version=1');
      expect(key2).not.toContain('utm_');
      expect(key2).not.toContain('fb_');
      
      expect(key3).toContain('version=1');
      expect(key3).not.toContain('utm_');
      
      // All keys should be identical
      expect(key1).toBe(key2);
      expect(key2).toBe(key3);
    });

    it('should handle interleaved matching and non-matching params', () => {
      const ignoreList = [/^utm_/g];
      
      const request: StoredRequest = {
        url: 'http://api.test/search',
        method: 'GET',
        queryParams: { 
          q: 'test',
          utm_source: 'email',
          limit: '10',
          utm_campaign: 'promo',
          offset: '0',
          utm_medium: 'banner',
          sort: 'date',
        },
        headers: {}
      };
      
      const key = generateRequestKey(request, { ignoreQueryParams: ignoreList });
      
      // Should include non-utm params
      expect(key).toContain('q=test');
      expect(key).toContain('limit=10');
      expect(key).toContain('offset=0');
      expect(key).toContain('sort=date');
      
      // Should NOT include utm_ params
      expect(key).not.toContain('utm_source');
      expect(key).not.toContain('utm_campaign');
      expect(key).not.toContain('utm_medium');
    });
  });
});
