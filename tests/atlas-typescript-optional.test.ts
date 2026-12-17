import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

function purgeTypescriptFromCache(): void {
  for (const key of Object.keys(require.cache)) {
    if (key.includes(`${path.sep}typescript${path.sep}`) || key.endsWith(`${path.sep}typescript.js`)) {
      delete require.cache[key];
    }
  }
}

describe('Atlas typescript optional dependency', () => {
  it('generateAtlasReport with skipCodeScan does not require typescript to be loadable', async () => {
    jest.resetModules();
    purgeTypescriptFromCache();

    const Module = require('module') as typeof import('module') & {
      _load: (request: string, parent: NodeModule, isMain: boolean) => unknown;
    };
    const originalLoad = Module._load;
    Module._load = function (request: string, parent: NodeModule, isMain: boolean) {
      if (request === 'typescript') {
        const err = new Error("Cannot find module 'typescript'") as NodeJS.ErrnoException;
        err.code = 'MODULE_NOT_FOUND';
        throw err;
      }
      return originalLoad.apply(this, [request, parent, isMain]);
    };

    try {
      const { generateAtlasReport } = require('@sgedda/mockifyer-core/playwright') as typeof import('@sgedda/mockifyer-core/playwright');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-no-ts-'));
      const eventsFile = path.join(tmp, 'events.json');
      fs.writeFileSync(
        eventsFile,
        JSON.stringify([
          {
            id: '1',
            timestamp: '2026-01-15T12:00:00.000Z',
            scenario: 'default',
            method: 'GET',
            url: 'https://api.example.com/v1/status',
            path: '/v1/status',
            status: 200,
          },
        ]),
        'utf8'
      );

      const result = await generateAtlasReport({
        cwd: tmp,
        eventsFile,
        outputDir: path.join(tmp, 'out'),
        skipCodeScan: true,
        title: 'No TS',
      });
      expect(result.eventCount).toBe(1);
      expect(fs.existsSync(result.indexPath)).toBe(true);
    } finally {
      Module._load = originalLoad;
      jest.resetModules();
    }
  });

  it('scanCodeForEndpoints throws a clear message when typescript is missing', () => {
    // Run in a child process so Jest's module registry cannot keep `typescript` warm.
    const distScanner = path
      .join(__dirname, '../packages/mockifyer-core/dist/utils/atlas-code-scanner.js')
      .replace(/\\/g, '/');
    const script = `
      const Module = require('module');
      const originalLoad = Module._load;
      Module._load = function (request, parent, isMain) {
        if (request === 'typescript') {
          const err = new Error("Cannot find module 'typescript'");
          err.code = 'MODULE_NOT_FOUND';
          throw err;
        }
        return originalLoad.apply(this, arguments);
      };
      const { scanCodeForEndpoints } = require(${JSON.stringify(distScanner)});
      try {
        scanCodeForEndpoints(${JSON.stringify(os.tmpdir())});
        console.log('UNEXPECTED_SUCCESS');
      } catch (e) {
        console.log(String(e && e.message || e));
      }
    `;
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
    const output = execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' });
    expect(output).toMatch(/optional dependency "typescript"/i);
    expect(output).not.toContain('UNEXPECTED_SUCCESS');
  });
});
