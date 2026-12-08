// Minimal Pages-style middleware for workerd testing  
// Import worker entry which uses MemoryProvider only
import { withMockifyerPages, type WithMockifyerOptions } from '../../packages/mockifyer-fetch/src/worker';

const mockData = {
  request: {
    method: 'GET',
    url: 'https://api.example.com/test',
    headers: {},
  },
  response: {
    status: 200,
    data: { message: 'mocked' },
    headers: { 'content-type': 'application/json' },
  },
  timestamp: new Date().toISOString(),
};

const handler = withMockifyerPages(
  async (ctx) => {
    console.log('[Middleware] Processing request');
    console.log('[Middleware] Inbound headers:', JSON.stringify({
      clientId: ctx.request.headers.get('x-mockifyer-client-id'),
      requestId: ctx.request.headers.get('x-mockifyer-request-id'),
    }));
    
    // Make an outbound fetch to verify correlation propagation
    const upstreamUrl = 'https://api.example.com/test';
    console.log('[Middleware] Making upstream fetch to:', upstreamUrl);
    
    const response = await fetch(upstreamUrl);
    const data = await response.json();
    
    console.log('[Middleware] Upstream response:', JSON.stringify(data));
    
    return new Response(JSON.stringify({ success: true, upstream: data }), {
      headers: { 'content-type': 'application/json' },
    });
  },
  {
    mocks: { default: [mockData] },
    scenario: 'default',
    mode: 'on',
    useGlobalFetch: true,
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
