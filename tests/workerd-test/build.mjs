#!/usr/bin/env node
import * as esbuild from 'esbuild';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

console.log('[Build] Bundling middleware for workerd...');

// All Node.js built-ins and Node-only packages to mark as external/stub
const nodeBuiltins = [
  'node:*',
  'cloudflare:*',
  'fs', 'fs/promises',
  'path',
  'crypto',
  'url',
  'util',
  'stream',
  'buffer',
  'events',
  'os',
  'net',
  'tls',
  'http',
  'https',
  'zlib',
  'querystring',
  'assert',
  'dns',
  'tty',
  'string_decoder',
  'async_hooks',
  'node:async_hooks',
  'ioredis',
  'better-sqlite3',
];

// Stub out Node-only modules that might be imported but not used
const stubPlugin = {
  name: 'stub-node-modules',
  setup(build) {
    // Stub filesystem provider and other Node-only modules
    build.onResolve({ filter: /providers\/filesystem-provider|providers\/sqlite-provider|providers\/redis-provider|utils\/build-utils/ }, () => ({
      path: 'stub',
      namespace: 'stub-ns',
    }));
    
    build.onLoad({ filter: /.*/, namespace: 'stub-ns' }, () => ({
      contents: 'export default {}; export const FilesystemProvider = class {}; export const SqliteProvider = class {}; export const RedisProvider = class {};',
      loader: 'js',
    }));
  },
};

await esbuild.build({
  entryPoints: [join(__dirname, 'middleware.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  conditions: ['workerd', 'worker'],
  external: nodeBuiltins,
  plugins: [stubPlugin],
  outfile: join(__dirname, 'dist/middleware.js'),
  logLevel: 'info',
  minify: false, // Keep readable for inspection
  treeShaking: true,
  ignoreAnnotations: false,
  loader: {
    '.ts': 'ts',
    '.js': 'js',
  },
  // Resolve from source, not dist
  mainFields: ['module', 'main'],
});

console.log('[Build] Bundle complete: tests/workerd-test/dist/middleware.js');

// Check for eval / new Function (but not the esbuild runtime stub)
import { readFileSync } from 'fs';
const bundle = readFileSync(join(__dirname, 'dist/middleware.js'), 'utf-8');

// Check for new Function (eval is blocked in workerd)
if (bundle.match(/new\s+Function\s*\(/)) {
  console.error('[Build] ERROR: Bundle contains "new Function" - eval is blocked in workerd!');
  process.exit(1);
}

// Check for eval
if (bundle.match(/\beval\s*\(/)) {
  console.error('[Build] ERROR: Bundle contains "eval" - blocked in workerd!');
  process.exit(1);
}

console.log('[Build] ✓ No eval detected');
console.log('[Build] Note: __require() calls for external node:* modules are expected');
