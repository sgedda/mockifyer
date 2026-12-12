import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  classifyHarEntryDropReason,
  compileUrlPattern,
  filterHarEntriesForAtlas,
  formatHarImportSummary,
  networkEventsFromHar,
  networkEventsFromHarDetailed,
  type HarDocument,
  type HarEntry,
} from '@sgedda/mockifyer-core';

const MIXED_HAR = path.join(__dirname, 'fixtures/atlas-har-mixed.har');
const SAMPLE_HAR = path.join(__dirname, 'fixtures/atlas-sample.har');

function loadHar(filePath: string): HarDocument {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as HarDocument;
}

describe('atlas HAR import filter', () => {
  const mixed = loadHar(MIXED_HAR);

  it('keeps xhr/fetch and JSON heuristics; drops static Chrome resource types', () => {
    const result = filterHarEntriesForAtlas(mixed.log.entries);
    const urls = result.kept.map((e) => e.request.url).sort();

    expect(urls).toEqual([
      'https://api.example.com/v1/status',
      'https://api.example.com/v1/trips',
      'https://api.example.com/v1/weather?city=Atlantis',
      'https://hooks.example.com/ingest',
    ]);
    expect(result.filteredByReason.document).toBeGreaterThanOrEqual(1);
    expect(result.filteredByReason.script).toBeGreaterThanOrEqual(1);
    expect(result.filteredByReason.stylesheet).toBe(1);
    expect(result.filteredByReason.image).toBeGreaterThanOrEqual(1);
    expect(result.filteredByReason.font).toBe(1);
    expect(result.filteredByReason.websocket).toBe(1);
    expect(result.filteredByReason.data).toBe(1);

    const summary = formatHarImportSummary(result);
    expect(summary).toMatch(/^Imported 4 of 14 entries \(10 filtered:/);
    expect(summary).toContain('image');
    expect(summary).toContain('script');
  });

  it('falls back to mime/extension heuristics when _resourceType is absent', () => {
    const withoutTypes: HarEntry[] = mixed.log.entries.map((e) => {
      const { _resourceType: _ignored, ...rest } = e as HarEntry & {
        _resourceType?: string;
      };
      return rest as HarEntry;
    });
    const result = filterHarEntriesForAtlas(withoutTypes);
    const urls = result.kept.map((e) => e.request.url).sort();
    expect(urls).toEqual([
      'https://api.example.com/v1/status',
      'https://api.example.com/v1/trips',
      'https://api.example.com/v1/weather?city=Atlantis',
      'https://hooks.example.com/ingest',
    ]);
    expect(result.filteredByReason.image).toBeGreaterThanOrEqual(1);
    expect(result.filteredByReason.document).toBeGreaterThanOrEqual(1);
  });

  it('--include-all keeps every entry', () => {
    const result = filterHarEntriesForAtlas(mixed.log.entries, { includeAll: true });
    expect(result.keptCount).toBe(mixed.log.entries.length);
    expect(result.filteredCount).toBe(0);
    expect(formatHarImportSummary(result)).toBe('Imported 14 of 14 entries');
  });

  it('--include force-keeps matching URLs (including HTML)', () => {
    const result = filterHarEntriesForAtlas(mixed.log.entries, {
      include: ['https://www.example.com/page.html', '*://cdn.example.com/logo.png'],
    });
    const urls = result.kept.map((e) => e.request.url);
    expect(urls).toContain('https://www.example.com/page.html');
    expect(urls).toContain('https://cdn.example.com/logo.png');
    expect(urls).toContain('https://api.example.com/v1/weather?city=Atlantis');
  });

  it('--exclude force-drops matching API URLs', () => {
    const result = filterHarEntriesForAtlas(mixed.log.entries, {
      exclude: ['*/v1/weather*', '/trips$/'],
    });
    const urls = result.kept.map((e) => e.request.url);
    expect(urls).not.toContain('https://api.example.com/v1/weather?city=Atlantis');
    expect(urls).not.toContain('https://api.example.com/v1/trips');
    expect(urls).toContain('https://api.example.com/v1/status');
    expect(result.filteredByReason.excluded).toBeGreaterThanOrEqual(2);
  });

  it('--keep-html-api keeps text/html from API-like hosts/paths', () => {
    const dropped = classifyHarEntryDropReason(
      mixed.log.entries.find((e) => e.request.url.includes('/v1/docs'))!
    );
    expect(dropped).toBe('document');

    const result = filterHarEntriesForAtlas(mixed.log.entries, {
      keepHtmlFromApiHosts: true,
    });
    expect(result.kept.map((e) => e.request.url)).toContain(
      'https://api.example.com/v1/docs'
    );
  });

  it('networkEventsFromHarDetailed applies the filter and returns a summary', () => {
    const { events, summary, filter } = networkEventsFromHarDetailed(mixed, {
      scenario: 'fixture',
    });
    expect(events).toHaveLength(4);
    expect(events.every((e) => e.scenario === 'fixture')).toBe(true);
    expect(summary).toBe(`${formatHarImportSummary(filter)} · secrets redacted`);
    expect(networkEventsFromHar(mixed)).toHaveLength(4);
  });

  it('keeps the small sample HAR entries under the default filter', () => {
    const sample = loadHar(SAMPLE_HAR);
    const result = filterHarEntriesForAtlas(sample.log.entries);
    expect(result.keptCount).toBe(2);
    expect(result.filteredCount).toBe(0);
  });

  it('compileUrlPattern supports globs and /regex/', () => {
    expect(compileUrlPattern('*://api.example.com/*').test('https://api.example.com/v1')).toBe(
      true
    );
    expect(compileUrlPattern('/trips$/').test('https://api.example.com/v1/trips')).toBe(true);
    expect(compileUrlPattern('/trips$/').test('https://api.example.com/v1/weather')).toBe(false);
  });
});
