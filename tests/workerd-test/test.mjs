#!/usr/bin/env node
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { startCollector, stopCollector, getEvents, clearEvents } from './collector.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Start collector first
console.log('[Test] Starting collector...');
await startCollector();
clearEvents();

console.log('[Test] Starting workerd...');

const workerd = spawn(
  'npx',
  ['workerd', 'serve', 'wrangler.json'],
  { 
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: __dirname
  }
);

let stdoutData = '';
let stderrData = '';

workerd.stdout.on('data', (data) => {
  const text = data.toString();
  stdoutData += text;
  process.stdout.write(text);
});

workerd.stderr.on('data', (data) => {
  const text = data.toString();
  stderrData += text;
  process.stderr.write(text);
});

// Wait for workerd to start
await new Promise((resolve) => setTimeout(resolve, 2000));

console.log('\n[Test] Making test request with correlation headers...');

try {
  const response = await fetch('http://127.0.0.1:8787/', {
    headers: {
      'x-mockifyer-client-id': 'test-client',
      'x-mockifyer-request-id': 'parent-request-123',
    },
  });
  
  const body = await response.text();
  console.log('[Test] Response status:', response.status);
  console.log('[Test] Response body:', body);
  
  // Parse and check
  const data = JSON.parse(body);
  
  if (!data.success) {
    console.error('[Test] FAIL: Response success=false');
    workerd.kill();
    await stopCollector();
    process.exit(1);
  }
  
  if (!data.upstream?.message) {
    console.error('[Test] FAIL: No upstream data in response');
    workerd.kill();
    await stopCollector();
    process.exit(1);
  }
  
  // Check logs for AsyncLocalStorage availability
  const allOutput = stdoutData + stderrData;
  
  if (allOutput.includes('AsyncLocalStorage unavailable')) {
    console.error('[Test] FAIL: AsyncLocalStorage reported unavailable');
    console.error('[Test] Logs:', allOutput);
    workerd.kill();
    await stopCollector();
    process.exit(1);
  }
  
  // REAL assertion: verify ALS context was accessed and x-mockifyer-request-id was set  
  if (!allOutput.includes('Worker Fetch] ALS hop context:')) {
    console.error('[Test] FAIL: Worker did not access ALS hop context');
    workerd.kill();
    await stopCollector();
    process.exit(1);
  }
  
  if (!allOutput.includes('Set x-mockifyer-request-id from ALS: parent-request-123')) {
    console.error('[Test] FAIL: Worker did not set parent request ID from ALS');
    console.error('[Test] Logs:', allOutput.substring(allOutput.length - 500));
    workerd.kill();
    await stopCollector();
    process.exit(1);
  }
  
  console.log('[Test] ✓ ALS context accessed with parent ID: parent-request-123');
  console.log('[Test] ✓ Worker stamped x-mockifyer-request-id from ALS (becomes parent in applyOutboundCorrelation)');
  console.log('[Test] ✓ Mock served successfully');
  
  // Wait for network events to arrive (they're async via waitUntil)
  console.log('[Test] Waiting for network events...');
  await new Promise((resolve) => setTimeout(resolve, 2000));
  
  const events = getEvents();
  console.log('[Test] Collected', events.length, 'network events');
  
  if (events.length === 0) {
    console.error('[Test] ✗ No network events received - waitUntil/emission failed');
    workerd.kill();
    await stopCollector();
    process.exit(1);
  }
  
  // Find all function-side events with parentRequestId
  const functionEvents = events.filter(e => e.event?.parentRequestId === 'parent-request-123' || e.parentRequestId === 'parent-request-123');
  
  if (functionEvents.length === 0) {
    console.error('[Test] ✗ No function-side event with parentRequestId "parent-request-123"');
    console.error('[Test]   Received events:', JSON.stringify(events, null, 2));
    workerd.kill();
    await stopCollector();
    process.exit(1);
  }
  
  // Assert exactly one event per request (no duplicates)
  if (functionEvents.length !== 1) {
    console.error('[Test] ✗ Expected exactly 1 event, got', functionEvents.length);
    console.error('[Test]   Function events:', JSON.stringify(functionEvents, null, 2));
    workerd.kill();
    await stopCollector();
    process.exit(1);
  }
  
  const functionEvent = functionEvents[0];
  const eventData = functionEvent.event || functionEvent;
  
  console.log('[Test] ✓ Function-side event received with parentRequestId:', eventData.parentRequestId);
  console.log('[Test]   Event source:', eventData.source);
  console.log('[Test]   Event requestId:', eventData.requestId);
  console.log('[Test]   Exactly 1 event per request (no duplicates)');
  console.log('[Test]   Event arrived via waitUntil (after response returned)');
  
  console.log('[Test] ✓ All assertions passed');
  
} catch (err) {
  console.error('[Test] FAIL:', err.message);
  workerd.kill();
  await stopCollector();
  process.exit(1);
} finally {
  workerd.kill();
  await stopCollector();
}
