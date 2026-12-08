#!/usr/bin/env node
/**
 * Build ESM version of worker.ts for workerd runtime.
 * Uses esbuild to preserve static ESM imports (import from 'node:async_hooks')
 * which are required for workerd - require() gets turned into __require shim.
 */
import * as esbuild from 'esbuild';

await esbuild.build({
  entryPoints: ['src/worker.ts'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  external: ['node:*', '@sgedda/mockifyer-core'],
  packages: 'external',
  outfile: 'dist/worker.mjs',
  target: 'es2020',
  sourcemap: false,
});

console.log('✓ Built dist/worker.mjs (ESM with static node:async_hooks import)');
