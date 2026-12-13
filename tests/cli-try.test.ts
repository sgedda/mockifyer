/**
 * Tests for `npx mockifyer try` CLI
 */

import fs from 'fs';
import path from 'path';
import { main } from '../packages/mockifyer-core/src/cli/try';

describe('mockifyer try CLI', () => {
  let testDir: string;
  let originalCwd: string;
  let originalArgv: string[];
  let originalScenario: string | undefined;
  let consoleOutput: string[];
  let consoleLogSpy: jest.SpyInstance;
  let processExitSpy: jest.SpyInstance;
  let originalIsTTY: boolean | undefined;

  beforeEach(() => {
    originalCwd = process.cwd();
    originalArgv = process.argv;
    originalScenario = process.env.MOCKIFYER_SCENARIO;
    testDir = path.join(__dirname, '../.test-cli-try-' + Date.now() + '-' + Math.random().toString(16).slice(2));
    fs.mkdirSync(testDir, { recursive: true });
    process.chdir(testDir);

    originalIsTTY = process.stdout.isTTY;
    Object.defineProperty(process.stdout, 'isTTY', {
      value: false,
      configurable: true,
    });

    consoleOutput = [];
    consoleLogSpy = jest.spyOn(console, 'log').mockImplementation((...args) => {
      consoleOutput.push(args.join(' '));
    });
    processExitSpy = jest.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`process.exit(${code})`);
    });
  });

  afterEach(() => {
    process.chdir(originalCwd);
    process.argv = originalArgv;
    if (originalScenario === undefined) {
      delete process.env.MOCKIFYER_SCENARIO;
    } else {
      process.env.MOCKIFYER_SCENARIO = originalScenario;
    }
    Object.defineProperty(process.stdout, 'isTTY', {
      value: originalIsTTY,
      configurable: true,
    });
    consoleLogSpy.mockRestore();
    processExitSpy.mockRestore();
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  const getOutput = () => consoleOutput.join('\n');

  it('replays from _scratch when MOCKIFYER_SCENARIO points elsewhere', async () => {
    process.env.MOCKIFYER_SCENARIO = 'production';
    process.argv = ['node', 'try'];

    await main();

    const output = getOutput();
    expect(output).toContain('Replayed from mock');
    expect(output).toContain('SUCCESS');
    expect(output).toContain('Kept demo folder:');
    expect(output).toContain('Try: edit the JSON and run node mockifyer-try/replay.mjs');
    expect(output).toContain('npx @sgedda/mockifyer-dashboard --path ./mockifyer-try/mock-data');
    expect(output).not.toContain('Cleaned up temporary files');
    expect(processExitSpy).not.toHaveBeenCalled();
    expect(process.env.MOCKIFYER_SCENARIO).toBe('production');

    const demoDir = path.join(testDir, 'mockifyer-try');
    const mockRoot = path.join(demoDir, 'mock-data');
    expect(fs.existsSync(path.join(demoDir, '.mockifyer-try'))).toBe(true);
    expect(fs.existsSync(path.join(demoDir, 'replay.mjs'))).toBe(true);
    expect(fs.existsSync(path.join(demoDir, 'README.md'))).toBe(true);
    expect(fs.existsSync(path.join(mockRoot, '_scratch'))).toBe(true);
    expect(fs.existsSync(path.join(mockRoot, 'production'))).toBe(false);

    const replaySrc = fs.readFileSync(path.join(demoDir, 'replay.mjs'), 'utf8');
    expect(replaySrc).toContain('BAKED_CORE_ENTRY');
    expect(replaySrc).toContain('FilesystemProvider');
    expect(replaySrc).toContain('setupMockifyer');
    expect(replaySrc).toContain('useGlobalFetch: true');
    expect(replaySrc).toContain("domainPathRulesMode: 'off'");
    expect(replaySrc).toContain('localhost:');
    // Core entry must be an absolute path so empty-folder npx users can replay without npm i.
    expect(replaySrc).toMatch(/BAKED_CORE_ENTRY = "\/[^"]+index\.js"/);

    const readme = fs.readFileSync(path.join(demoDir, 'README.md'), 'utf8');
    expect(readme).toContain('npx @sgedda/mockifyer-dashboard --path ./mockifyer-try/mock-data');
    expect(readme).toMatch(/no install needed/i);
    expect(readme).toMatch(/selective/i);
    expect(readme).toMatch(/does \*\*not\*\*[\s\S]*auto-record every response/i);
  });

  it('uses --clean to delete the temporary demo folder', async () => {
    process.argv = ['node', 'try', '--clean'];

    await main();

    const output = getOutput();
    expect(output).toContain('Replayed from mock');
    expect(output).toContain('Cleaned up temporary files');
    expect(output).not.toContain('Kept demo folder:');
    expect(fs.existsSync(path.join(testDir, '.mockifyer-try-demo'))).toBe(false);
    expect(fs.existsSync(path.join(testDir, 'mockifyer-try'))).toBe(false);
  });

  it('reuses a marked mockifyer-try folder and skips a foreign non-empty folder', async () => {
    const foreignDir = path.join(testDir, 'mockifyer-try');
    fs.mkdirSync(foreignDir, { recursive: true });
    fs.writeFileSync(path.join(foreignDir, 'user-notes.txt'), 'do not overwrite\n');

    process.argv = ['node', 'try'];
    await main();

    expect(fs.existsSync(path.join(foreignDir, 'user-notes.txt'))).toBe(true);
    expect(fs.existsSync(path.join(foreignDir, '.mockifyer-try'))).toBe(false);

    const secondDir = path.join(testDir, 'mockifyer-try-2');
    expect(fs.existsSync(path.join(secondDir, '.mockifyer-try'))).toBe(true);
    expect(fs.existsSync(path.join(secondDir, 'replay.mjs'))).toBe(true);

    const output = getOutput();
    expect(output).toContain('Try: edit the JSON and run node mockifyer-try-2/replay.mjs');
    expect(output).toContain('npx @sgedda/mockifyer-dashboard --path ./mockifyer-try-2/mock-data');

    // Second run should reuse the marked folder
    consoleOutput.length = 0;
    process.argv = ['node', 'try'];
    await main();
    expect(fs.existsSync(path.join(secondDir, '.mockifyer-try'))).toBe(true);
    expect(fs.existsSync(path.join(testDir, 'mockifyer-try-3'))).toBe(false);
    expect(getOutput()).toContain('node mockifyer-try-2/replay.mjs');
  });
});
