/**
 * Simple HTTP collector to verify network events reach the dashboard.
 * Listens on port 3100 and collects POSTed network events.
 */

import http from 'node:http';

const events = [];
let server;

export function startCollector() {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/api/network-events') {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          try {
            const event = JSON.parse(body);
            events.push(event);
            console.log('[Collector] Received event:', JSON.stringify(event, null, 2));
          } catch (err) {
            console.error('[Collector] Failed to parse event:', err);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{"ok":true}');
        });
      } else {
        res.writeHead(404);
        res.end('Not found');
      }
    });

    server.listen(3100, () => {
      console.log('[Collector] Listening on http://localhost:3100');
      resolve();
    });
  });
}

export function stopCollector() {
  return new Promise((resolve) => {
    if (server) {
      server.close(() => {
        console.log('[Collector] Stopped');
        resolve();
      });
    } else {
      resolve();
    }
  });
}

export function getEvents() {
  return [...events];
}

export function clearEvents() {
  events.length = 0;
}
