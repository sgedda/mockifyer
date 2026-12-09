#!/usr/bin/env node
/**
 * Build ESM version of worker.ts for workerd runtime.
 * Keeps `import('node:async_hooks')` dynamic. A static import fails Worker
 * startup when nodejs_compat is off. require() is turned into a __require shim
 * that workerd cannot evaluate, so the ESM build aliases the CJS loader away.
 */
import * as esbuild from 'esbuild';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Plugin to alias als-loader.cjs to als-loader.esm.ts
const alsLoaderPlugin = {
  name: 'als-loader-esm',
  setup(build) {
    build.onResolve({ filter: /als-loader\.cjs/ }, (args) => ({
      path: join(__dirname, 'src', 'als-loader.esm.ts'),
    }));
  },
};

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
  plugins: [alsLoaderPlugin],
});

console.log('✓ Built dist/worker.mjs (ESM with dynamic node:async_hooks import)');
