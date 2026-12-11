import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  ATLAS_PLAYWRIGHT_DEFAULTS,
  findAtlasConfigPath,
  generateAtlasReport,
  loadAtlasConfigFile,
  normalizeAtlasConfigInput,
  resolveAtlasPlaywrightConfig,
  scrubNetworkEvent,
} from '@sgedda/mockifyer-core/playwright';
import { networkEventsFromHar } from '@sgedda/mockifyer-core';

const FIXTURE_EVENTS = path.join(__dirname, 'fixtures/atlas-playwright-events.json');
const FIXTURE_HAR = path.join(__dirname, 'fixtures/atlas-sample.har');

describe('Atlas Playwright config resolution', () => {
  it('applies built-in defaults when nothing is provided', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-pw-'));
    const resolved = resolveAtlasPlaywrightConfig({ cwd: tmp });
    expect(resolved.title).toBe(ATLAS_PLAYWRIGHT_DEFAULTS.title);
    expect(resolved.dashboardUrl).toBe(ATLAS_PLAYWRIGHT_DEFAULTS.dashboardUrl);
    expect(resolved.outputDir).toBe(path.join(tmp, ATLAS_PLAYWRIGHT_DEFAULTS.outputDir));
    expect(resolved.limit).toBe(ATLAS_PLAYWRIGHT_DEFAULTS.limit);
    expect(resolved.skipCodeScan).toBe(true);
    expect(resolved.codeScanDirs).toEqual([]);
    expect(resolved.writeTestMetadata).toBe(false);
    expect(resolved.failOnError).toBe(false);
  });

  it('loads mockifyer.atlas.config.json from cwd', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-pw-'));
    const configPath = path.join(tmp, 'mockifyer.atlas.config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        title: 'Fixture App',
        outputDir: 'out-atlas',
        ignorePaths: ['/healthz'],
        ignoreKeyPatterns: ['sessionid'],
      }),
      'utf8'
    );
    expect(findAtlasConfigPath(tmp)).toBe(configPath);
    const file = loadAtlasConfigFile(configPath);
    expect(file.title).toBe('Fixture App');
    const resolved = resolveAtlasPlaywrightConfig({ cwd: tmp });
    expect(resolved.title).toBe('Fixture App');
    expect(resolved.outputDir).toBe(path.join(tmp, 'out-atlas'));
    expect(resolved.ignorePaths).toEqual(['/healthz']);
    expect(resolved.ignoreKeyPatterns).toEqual(['sessionid']);
  });

  it('lets explicit options override the config file', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-pw-'));
    fs.writeFileSync(
      path.join(tmp, 'mockifyer.atlas.config.json'),
      JSON.stringify({ title: 'From File', limit: 10 }),
      'utf8'
    );
    const resolved = resolveAtlasPlaywrightConfig({
      cwd: tmp,
      title: 'From Options',
      limit: 99,
    });
    expect(resolved.title).toBe('From Options');
    expect(resolved.limit).toBe(99);
  });

  it('accepts app as an alias for title', () => {
    expect(normalizeAtlasConfigInput({ app: 'My App' }).title).toBe('My App');
  });
});

describe('Atlas Playwright generateAtlasReport', () => {
  it('writes Atlas HTML from an events fixture with scrubbing and ignorePaths', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-pw-out-'));
    const result = await generateAtlasReport({
      cwd: tmp,
      eventsFile: FIXTURE_EVENTS,
      outputDir: path.join(tmp, 'atlas-report'),
      title: 'Fixture Run',
      ignorePaths: ['/healthz'],
      skipCodeScan: true,
    });

    expect(result.eventCount).toBe(2);
    expect(fs.existsSync(result.indexPath)).toBe(true);
    expect(fs.existsSync(path.join(result.outputDir, 'atlas-events.json'))).toBe(true);
    expect(fs.existsSync(path.join(result.outputDir, 'atlas.har'))).toBe(true);

    const events = JSON.parse(
      fs.readFileSync(path.join(result.outputDir, 'atlas-events.json'), 'utf8')
    ) as Array<Record<string, unknown>>;
    expect(events).toHaveLength(2);
    expect(String(events[0].url)).toContain('apikey=<redacted>');
    expect(String(events[0].url)).not.toContain('secret-demo-key');
    const auth = (events[0].requestHeaders as Record<string, string>).Authorization;
    expect(auth).toMatch(/Bearer <redacted>/i);
    expect(String(events[1].requestBodyPreview)).toContain('<redacted>');
    expect(String(events[1].requestBodyPreview)).not.toContain('should-redact');
    expect(events.some((e) => String(e.path).includes('healthz'))).toBe(false);

    const html = fs.readFileSync(result.indexPath, 'utf8');
    expect(html).toContain('atlas-app');
    expect(html).not.toContain('secret-demo-key');
  });

  it('applies ignoreKeyPatterns when scrubbing', () => {
    const scrubbed = scrubNetworkEvent(
      {
        url: 'https://api.example.com/x?sessionid=abc&ok=1',
        requestHeaders: { 'X-Sessionid': 'abc' },
      },
      { ignoreKeyPatterns: ['sessionid'] }
    );
    expect(String(scrubbed.url)).toContain('sessionid=<redacted>');
    expect((scrubbed.requestHeaders as Record<string, string>)['X-Sessionid']).toBe(
      '<redacted>'
    );
  });
});

describe('HAR → NetworkEvent import', () => {
  it('parses the sample HAR fixture into hops', () => {
    const har = JSON.parse(fs.readFileSync(FIXTURE_HAR, 'utf8')) as unknown;
    const events = networkEventsFromHar(har, { scenario: 'fixture' });
    expect(events).toHaveLength(2);
    expect(events[0].method).toBe('GET');
    expect(events[0].url).toContain('/v1/weather');
    expect(events[0].scenario).toBe('fixture');
    expect(events[1].method).toBe('POST');
    expect(events[1].status).toBe(201);
    expect(events[1].requestBodyPreview).toContain('Atlantis');
  });
});
