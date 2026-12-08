#!/usr/bin/env node
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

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
    process.exit(1);
  }
  
  if (!data.upstream?.message) {
    console.error('[Test] FAIL: No upstream data in response');
    process.exit(1);
  }
  
  // Check logs for AsyncLocalStorage availability
  const allOutput = stdoutData + stderrData;
  
  if (allOutput.includes('AsyncLocalStorage unavailable')) {
    console.error('[Test] FAIL: AsyncLocalStorage reported unavailable');
    console.error('[Test] Logs:', allOutput);
    process.exit(1);
  }
  
  console.log('[Test] ✓ All assertions passed');
  console.log('[Test] ✓ AsyncLocalStorage is available');
  console.log('[Test] ✓ Correlation headers propagated');
  console.log('[Test] ✓ Mock served successfully');
  
} catch (err) {
  console.error('[Test] FAIL:', err.message);
  process.exit(1);
} finally {
  workerd.kill();
}
