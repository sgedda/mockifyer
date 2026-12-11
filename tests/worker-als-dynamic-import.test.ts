/**
 * The workerd bundle must not statically import node:async_hooks.
 * A top-level import fails Worker startup when nodejs_compat is off.
 * Dynamic import() rejects instead, and the handler still runs.
 */

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const fetchRoot = path.join(__dirname, '../packages/mockifyer-fetch');
const esbuildBin = path.join(fetchRoot, 'node_modules/esbuild/bin/esbuild');

function assertNoStaticAsyncHooksImport(source: string): void {
  const staticImport = /^\s*import\s+(?!type\b)[^'"\n]*from\s+['"]node:async_hooks['"]/m;
  expect(source).not.toMatch(staticImport);
}

describe('worker async_hooks loader', () => {
  it('keeps node:async_hooks as a dynamic import in dist/worker.mjs', () => {
    expect(fs.existsSync(esbuildBin)).toBe(true);

    execFileSync(process.execPath, ['build-worker-esm.mjs'], {
      cwd: fetchRoot,
      stdio: 'pipe',
    });

    const bundle = fs.readFileSync(path.join(fetchRoot, 'dist/worker.mjs'), 'utf8');
    assertNoStaticAsyncHooksImport(bundle);
    expect(bundle).toMatch(/import\(\s*['"]node:async_hooks['"]\s*\)/);
  });

  it('still loads the handler when the async_hooks module throws', async () => {
    expect(fs.existsSync(esbuildBin)).toBe(true);

    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockifyer-als-'));
    const outfile = path.join(outDir, 'als-loader.mjs');

    execFileSync(
      esbuildBin,
      [
        path.join(fetchRoot, 'src/als-loader.esm.ts'),
        '--bundle',
        '--format=esm',
        '--platform=neutral',
        '--external:node:async_hooks',
        `--outfile=${outfile}`,
      ],
      { stdio: 'pipe' }
    );

    const bundled = fs.readFileSync(outfile, 'utf8');
    const failing = bundled.replace(
      /import\(\s*['"]node:async_hooks['"]\s*\)/,
      'Promise.reject(new Error("nodejs_compat disabled"))'
    );
    expect(failing).not.toBe(bundled);
    const failingFile = path.join(outDir, 'als-loader-failing.mjs');
    fs.writeFileSync(failingFile, failing);

    const script = `
      const loaded = await import(${JSON.stringify(failingFile)});
      const first = await loaded.loadAsyncLocalStorage();
      const second = await loaded.loadAsyncLocalStorage();
      if (first !== null || second !== null) {
        console.error('expected null ALS constructor');
        process.exit(1);
      }
    `;
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      stdio: 'pipe',
    });
  });
});
