// Minimal Pages-style middleware for workerd testing
// Import from BUILT package export (exercises dist/worker.mjs via workerd condition)
import { withMockifyerPages } from '@sgedda/mockifyer-fetch/worker';

// Mock that captures the correlation headers sent by mockifyer
const mockData = {
  request: {
    method: 'GET',
    url: 'https://api.example.com/test',
    headers: {},
  },
  response: {
    status: 200,
    // Echo back the headers that were sent in the request
    data: { 
      message: 'mocked',
      __meta: {
        // These will be filled by mockifyer's request capture
        requestHeaders: '{{REQUEST_HEADERS}}'
      }
    },
    headers: { 'content-type': 'application/json' },
  },
  timestamp: new Date().toISOString(),
};

// Store captured correlation for verification
let lastCorrelation: { requestId?: string; parentRequestId?: string } | null = null;

const handler = withMockifyerPages(
  async (ctx) => {
    console.log('[Middleware] Processing request');
    const inboundRequestId = ctx.request.headers.get('x-mockifyer-request-id');
    console.log('[Middleware] Inbound request ID:', inboundRequestId);
    
    const upstreamUrl = 'https://api.example.com/test';
    console.log('[Middleware] Making upstream fetch to:', upstreamUrl);
    
    // Temporarily patch fetch at the ACTUAL fetch layer to capture what goes out
    const realFetch = (globalThis as any).__originalFetch || globalThis.fetch;
    let capturedInit: RequestInit | undefined;
    (globalThis as any).__originalFetch = realFetch;
    
    globalThis.fetch = async function(input: any, init?: RequestInit) {
      if (typeof input === 'string' && input.includes('api.example.com')) {
        capturedInit = init;
        console.log('[Middleware] Raw fetch init headers:', JSON.stringify(init?.headers));
      }
      return realFetch(input, init);
    } as typeof fetch;
    
    const response = await fetch(upstreamUrl);
    const data = await response.json();
    
    globalThis.fetch = realFetch;
    
    // Extract parent ID from captured headers
    let capturedParentId: string | null = null;
    if (capturedInit?.headers) {
      const headers = capturedInit.headers as any;
      if (headers['x-mockifyer-parent-request-id']) {
        capturedParentId = headers['x-mockifyer-parent-request-id'];
      } else if (headers.get) {
        // Headers object
        capturedParentId = headers.get('x-mockifyer-parent-request-id');
      }
    }
    
    console.log('[Middleware] Captured parent ID from fetch:', capturedParentId);
    console.log('[Middleware] Upstream response:', JSON.stringify(data));
    
    return new Response(JSON.stringify({ 
      success: true, 
      upstream: data,
      capturedParentId,
      inboundRequestId 
    }), {
      headers: { 'content-type': 'application/json' },
    });
  },
  {
    mocks: { default: [mockData] },
    scenario: 'default',
    mode: 'on',
    useGlobalFetch: true,
    networkLog: { 
      dashboardBaseUrl: 'http://127.0.0.1:3100',
      debug: true,
    },
  }
);

export const onRequest = handler;

export default {
  fetch(request: Request): Promise<Response> | Response {
    return handler({ 
      request, 
      env: {}, 
      waitUntil: () => {}, 
      passThroughOnException: () => {},
      next: async () => new Response('Not found', { status: 404 })
    });
  }
};
