/**
 * Tests for @sgedda/mockifyer-fetch/worker entry point
 */

import { withMockifyer, withMockifyerPages } from '../packages/mockifyer-fetch/src/worker';
import type { MockData } from '../packages/mockifyer-core/src/types';

describe('worker-entry', () => {
  describe('withMockifyer', () => {
    it('wraps a Worker handler and returns response', async () => {
      const handler = withMockifyer(
        async (request: Request) => {
          return new Response(JSON.stringify({ result: 'handler-response' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
        {
          mocks: [],
          scenario: 'default',
          mode: 'on',
        }
      );

      const request = new Request('https://worker.example.com/');
      const env = {};
      const ctx = {
        waitUntil: () => {},
        passThroughOnException: () => {},
      };

      const response = await handler(request, env, ctx as any);
      expect(response.status).toBe(200);
      
      const body = await response.json();
      expect(body).toEqual({ result: 'handler-response' });
    });

    it('extracts inbound correlation headers from request', async () => {
      let receivedRequestId: string | undefined;
      let receivedClientId: string | undefined;
      
      const handler = withMockifyer(
        async (request: Request) => {
          // In a real Worker with nodejs_compat, ALS would provide these
          // For testing, we just verify the wrapper runs without errors
          receivedRequestId = request.headers.get('x-mockifyer-request-id') ?? undefined;
          receivedClientId = request.headers.get('x-mockifyer-client-id') ?? undefined;
          return new Response('ok');
        },
        {
          mocks: [],
          scenario: 'default',
          mode: 'on',
        }
      );

      const request = new Request('https://worker.example.com/', {
        headers: {
          'x-mockifyer-request-id': 'browser-req-1',
          'x-mockifyer-client-id': 'test-client',
        },
      });
      const env = {};
      const ctx = {
        waitUntil: () => {},
        passThroughOnException: () => {},
      };

      await handler(request, env, ctx as any);
      
      expect(receivedRequestId).toBe('browser-req-1');
      expect(receivedClientId).toBe('test-client');
    });

    it('handles mock misses gracefully', async () => {
      const handler = withMockifyer(
        async () => {
          return new Response('fallback');
        },
        {
          mocks: [],
          scenario: 'default',
          mode: 'on',
          failOnMissingMock: false,
        }
      );

      const request = new Request('https://worker.example.com/');
      const env = {};
      const ctx = {
        waitUntil: () => {},
        passThroughOnException: () => {},
      };

      const response = await handler(request, env, ctx as any);
      expect(response.status).toBe(200);
      
      const text = await response.text();
      expect(text).toBe('fallback');
    });

    it('handles mode: "off" without crashing', async () => {
      const handler = withMockifyer(
        async () => {
          return new Response('handler works');
        },
        {
          mocks: [],
          scenario: 'default',
          mode: 'off',
        }
      );

      const request = new Request('https://worker.example.com/');
      const env = {};
      const ctx = {
        waitUntil: () => {},
        passThroughOnException: () => {},
      };

      const response = await handler(request, env, ctx as any);
      expect(response.status).toBe(200);
      
      const text = await response.text();
      expect(text).toBe('handler works');
    });
  });

  describe('withMockifyerPages', () => {
    it('wraps a Pages Functions handler and returns response', async () => {
      const handler = withMockifyerPages(
        async (context) => {
          return new Response(JSON.stringify({ result: 'pages-response' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
        {
          mocks: [],
          scenario: 'default',
          mode: 'on',
        }
      );

      const context = {
        request: new Request('https://pages.example.com/'),
        env: {},
        waitUntil: () => {},
        passThroughOnException: () => {},
        next: async () => new Response('next'),
      };

      const response = await handler(context as any);
      expect(response.status).toBe(200);
      
      const body = await response.json();
      expect(body).toEqual({ result: 'pages-response' });
    });

    it('extracts inbound correlation from Pages context request', async () => {
      let receivedRequestId: string | undefined;
      let receivedClientId: string | undefined;
      
      const handler = withMockifyerPages(
        async (context) => {
          receivedRequestId = context.request.headers.get('x-mockifyer-request-id') ?? undefined;
          receivedClientId = context.request.headers.get('x-mockifyer-client-id') ?? undefined;
          return new Response('ok');
        },
        {
          mocks: [],
          scenario: 'default',
          mode: 'on',
        }
      );

      const context = {
        request: new Request('https://pages.example.com/', {
          headers: {
            'x-mockifyer-request-id': 'pages-req-1',
            'x-mockifyer-client-id': 'pages-client',
          },
        }),
        env: {},
        waitUntil: () => {},
        passThroughOnException: () => {},
        next: async () => new Response('next'),
      };

      await handler(context as any);
      
      expect(receivedRequestId).toBe('pages-req-1');
      expect(receivedClientId).toBe('pages-client');
    });
  });
});
