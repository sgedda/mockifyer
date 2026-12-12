import {
  buildAtlasTree,
  capturePrefetch,
  capturePresentation,
  captureTrackedSurface,
  clearAtlasEvents,
  configureAtlas,
  createCacheRegistry,
  createCmsRenderer,
  endAtlasSession,
  getAtlasDocMap,
  getAtlasEvents,
  getAtlasSessionId,
  getUsagesForRequestId,
  inferValueSchema,
  isAtlasEnabled,
  mergeSchemas,
  mergeUsageOntoNetworkEvents,
  recordUsage,
  resetAtlasDocRuntime,
  resetAtlasRuntime,
  resetAtlasUsageRuntime,
  resolveUsageForNetworkEmit,
  sampleDeep,
  setAtlasUsageContext,
  startAtlasSession,
  upsertAtlasDocFromPresentation,
  upsertAtlasDocFromUsage,
  upsertAtlasDocPagePlacement,
  deriveAtlasPageTreeMeta,
  normalizeAtlasPageTreePath,
  buildAtlasDocHtmlFiles,
  escapeHtml,
  writeAtlasDocHtml,
  setAtlasDocHtmlOutputPath,
  flushAtlasDocHtmlRewrite,
  resolveAtlasHtmlOutputPath,
  getAtlasDocHtmlOutputPath,
  registerAtlasScreenshotCapturer,
  resetAtlasScreenshotRuntime,
  resolveAtlasCaptureScreenshots,
  setAtlasDocScreenshot,
  isAtlasScreenshotCaptureEnabled,
  flushAtlasScreenshotsAsync,
  getAtlasScreenshotBufferCount,
  getPendingAtlasScreenshotFlushCount,
  requestAtlasScreenshotCapture,
  pushAtlasUsageContext,
  popAtlasUsageContext,
  getAtlasCaptureSnapshot,
  resolveAtlasRenderScenario,
  requestAtlasDocsRender,
  getAtlasRuntimeScenario,
} from '@sgedda/mockifyer-core';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
describe('atlas', () => {
  beforeEach(() => {
    resetAtlasRuntime();
    resetAtlasUsageRuntime();
    delete process.env.MOCKIFYER_ATLAS;
  });

  afterEach(() => {
    resetAtlasRuntime();
    resetAtlasUsageRuntime();
    delete process.env.MOCKIFYER_ATLAS;
  });

  it('is off by default and capture is a no-op', () => {
    expect(isAtlasEnabled()).toBe(false);
    expect(capturePrefetch({ datasourceId: 'x', requestId: 'r1' })).toBeNull();
    expect(getAtlasEvents()).toHaveLength(0);
  });

  it('configureAtlas live enables capture and starts a session', () => {
    configureAtlas({ atlas: { enabled: true, mode: 'live' } });
    expect(isAtlasEnabled()).toBe(true);
    expect(getAtlasSessionId()).toBeTruthy();

    const pref = capturePrefetch({
      datasourceId: 'app-bootstrap',
      requestId: 'req-1',
      kind: 'graphql',
      operation: 'AppBootstrap',
      phase: 'login',
    });
    expect(pref?.kind).toBe('prefetch');

    const pres = capturePresentation({
      cms: {
        pageId: 'contact',
        nodeId: 'phone-1',
        type: 'phonedetails',
        path: 'contact/phone-1',
      },
      datasources: [
        { datasourceId: 'app-bootstrap', requestId: 'req-1', dataRoot: 'user.phoneDetails' },
      ],
      shown: { number: '+46' },
    });
    expect(pres?.kind).toBe('presentation');
    expect(getUsagesForRequestId('req-1')[0].component).toBe('phonedetails');
  });

  it('env MOCKIFYER_ATLAS wins over config', () => {
    process.env.MOCKIFYER_ATLAS = 'off';
    configureAtlas({ atlas: { enabled: true, mode: 'live' } });
    expect(isAtlasEnabled()).toBe(false);
  });

  it('sampleDeep truncates arrays in sample mode', () => {
    configureAtlas({ atlas: { mode: 'live', captureValues: 'sample' } });
    const sampled = sampleDeep({ items: [1, 2, 3, 4, 5, 6] }) as { items: unknown[] };
    expect(sampled.items.length).toBeLessThanOrEqual(4);
  });

  it('sampleDeep schema mode terminates on circular CMS props', () => {
    configureAtlas({ atlas: { mode: 'live', captureValues: 'schema' } });
    const shown: Record<string, unknown> = { type: 'hero', headline: 'Hi' };
    shown.parent = shown;
    const sampled = sampleDeep(shown, { mode: 'schema', depth: 2 }) as Record<string, unknown>;
    expect(sampled.type).toBe('string');
    expect(sampled.headline).toBe('string');
    expect(sampled.parent).toEqual(
      expect.objectContaining({
        type: 'string',
        parent: 'object',
      })
    );
  });

  it('capturePresentation schema mode does not crash on circular shown', () => {
    configureAtlas({ atlas: { mode: 'live', captureValues: 'schema' } });
    const shown: Record<string, unknown> = { headline: 'Hi' };
    shown.self = shown;
    expect(() =>
      capturePresentation({
        cms: { pageId: 'home', nodeId: 'hero', type: 'hero', path: 'home/hero' },
        shown,
      })
    ).not.toThrow();
  });

  it('buildAtlasTree nests by parentId', () => {
    configureAtlas({ atlas: { mode: 'live' } });
    const sessionId = startAtlasSession('sess-tree');
    capturePresentation({
      sessionId,
      cms: { pageId: 'home', nodeId: 'page', type: 'page', path: 'home' },
      shown: {},
    });
    capturePresentation({
      sessionId,
      cms: {
        pageId: 'home',
        nodeId: 'hero',
        type: 'hero',
        path: 'home/hero',
        parentId: 'page',
      },
      shown: { headline: 'Hi' },
    });
    const tree = buildAtlasTree(getAtlasEvents(), sessionId);
    expect(tree).toHaveLength(1);
    expect(tree[0].children[0].type).toBe('hero');
  });

  it('buildAtlasTree does not duplicate nodes on re-presentation', () => {
    configureAtlas({ atlas: { mode: 'live' } });
    const sessionId = startAtlasSession('sess-dup');
    capturePresentation({
      sessionId,
      cms: { pageId: 'home', nodeId: 'page', type: 'page', path: 'home' },
      shown: {},
    });
    capturePresentation({
      sessionId,
      cms: {
        pageId: 'home',
        nodeId: 'hero',
        type: 'hero',
        path: 'home/hero',
        parentId: 'page',
      },
      shown: { headline: 'Hi' },
    });
    capturePresentation({
      sessionId,
      cms: {
        pageId: 'home',
        nodeId: 'hero',
        type: 'hero',
        path: 'home/hero',
        parentId: 'page',
      },
      shown: { headline: 'Hi again' },
    });
    const tree = buildAtlasTree(getAtlasEvents(), sessionId);
    expect(tree).toHaveLength(1);
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children[0].shown).toEqual({ headline: 'Hi again' });
  });

  it('endAtlasSession returns events and clears session id', () => {
    configureAtlas({ atlas: { mode: 'session' } });
    capturePrefetch({ datasourceId: 'a', requestId: 'r' });
    const { sessionId, events } = endAtlasSession();
    expect(sessionId).toBeTruthy();
    expect(events.length).toBeGreaterThan(0);
    expect(getAtlasSessionId()).toBeNull();
  });

  it('clearAtlasEvents empties the buffer', () => {
    configureAtlas({ atlas: { mode: 'live' } });
    capturePrefetch({ datasourceId: 'a', requestId: 'r' });
    clearAtlasEvents();
    expect(getAtlasEvents()).toHaveLength(0);
  });

  it('captureTrackedSurface marks source hardcoded', () => {
    configureAtlas({ atlas: { mode: 'live' } });
    const ev = captureTrackedSurface({
      id: 'checkout-summary',
      label: 'Checkout',
      shown: { total: 10 },
      datasources: [{ datasourceId: 'pricing', requestId: 'req-9' }],
    });
    expect(ev?.cms.source).toBe('hardcoded');
  });
});

describe('atlas-usage (trace spine)', () => {
  beforeEach(() => {
    resetAtlasUsageRuntime();
  });

  afterEach(() => {
    resetAtlasUsageRuntime();
  });

  it('setAtlasUsageContext stamps resolveUsageForNetworkEmit', () => {
    expect(resolveUsageForNetworkEmit()).toBeUndefined();
    setAtlasUsageContext({ screen: 'contact', component: 'PhoneDetails' });
    expect(resolveUsageForNetworkEmit()?.screen).toBe('contact');
    expect(resolveUsageForNetworkEmit()?.component).toBe('PhoneDetails');
  });

  it('recordUsage indexes by requestId and merges onto network events', () => {
    recordUsage({
      requestId: 'hop-1',
      usage: { screen: 'contact', component: 'phonedetails' },
    });
    expect(getUsagesForRequestId('hop-1')[0].screen).toBe('contact');

    const merged = mergeUsageOntoNetworkEvents(
      [{ requestId: 'hop-1', method: 'GET', url: '/x' }],
      [
        {
          id: 'a',
          timestamp: new Date().toISOString(),
          scenario: 'default',
          requestId: 'hop-1',
          usage: { screen: 'contact', component: 'phonedetails' },
        },
      ]
    );
    expect((merged[0] as { usage?: unknown }).usage).toMatchObject({ screen: 'contact', component: 'phonedetails' });
  });
});

describe('atlas-cache', () => {
  it('trackAccess only returns caches that were read', () => {
    const cache = createCacheRegistry();
    cache.set('app-user', { data: { phone: '1' }, requestId: 'r1', kind: 'graphql' });
    cache.set('products', { data: { items: [] }, requestId: 'r2', kind: 'graphql' });

    const { result, datasources } = cache.trackAccess(() => {
      const user = cache.getCache('app-user');
      return { number: (user?.data as { phone: string }).phone };
    });

    expect(result).toEqual({ number: '1' });
    expect(datasources).toHaveLength(1);
    expect(datasources[0].datasourceId).toBe('app-user');
  });

  it('nested trackAccess keeps outer datasources isolated from inner', () => {
    const cache = createCacheRegistry();
    cache.set('outer-a', { data: 1, requestId: 'r1' });
    cache.set('inner-b', { data: 2, requestId: 'r2' });
    cache.set('outer-c', { data: 3, requestId: 'r3' });

    const { datasources: outer } = cache.trackAccess(() => {
      cache.getCache('outer-a');
      const { datasources: inner } = cache.trackAccess(() => {
        cache.getCache('inner-b');
        return null;
      });
      expect(inner.map((d) => d.datasourceId)).toEqual(['inner-b']);
      cache.getCache('outer-c');
      return null;
    });

    expect(outer.map((d) => d.datasourceId).sort()).toEqual(['outer-a', 'outer-c']);
  });

  it('overlapping trackAccessAsync sessions do not steal each other reads', async () => {
    const cache = createCacheRegistry();
    cache.set('a', { data: 1, requestId: 'ra' });
    cache.set('b', { data: 2, requestId: 'rb' });
    cache.set('c', { data: 3, requestId: 'rc' });
    cache.set('d', { data: 4, requestId: 'rd' });

    const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

    const p1 = cache.trackAccessAsync(async () => {
      cache.getCache('a');
      await delay(20);
      cache.getCache('b');
      return 'p1';
    });
    const p2 = cache.trackAccessAsync(async () => {
      cache.getCache('c');
      await delay(20);
      cache.getCache('d');
      return 'p2';
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.result).toBe('p1');
    expect(r2.result).toBe('p2');
    expect(r1.datasources.map((d) => d.datasourceId).sort()).toEqual(['a', 'b']);
    expect(r2.datasources.map((d) => d.datasourceId).sort()).toEqual(['c', 'd']);
  });
});

describe('createCmsRenderer', () => {
  interface Node {
    id: string;
    type: string;
    blocks?: Node[];
  }

  beforeEach(() => {
    resetAtlasRuntime();
    resetAtlasUsageRuntime();
    process.env.MOCKIFYER_ATLAS = 'live';
    configureAtlas({ atlas: { mode: 'live' } });
  });

  afterEach(() => {
    resetAtlasRuntime();
    resetAtlasUsageRuntime();
    delete process.env.MOCKIFYER_ATLAS;
  });

  it('resolveAndCapture records presentation with pageId from context', () => {
    const cache = createCacheRegistry();
    cache.set('app-bootstrap', {
      data: { user: { phoneDetails: { number: '+46' } } },
      requestId: 'req-1',
      kind: 'graphql',
      operation: 'AppBootstrap',
    });

    const renderer = createCmsRenderer<Node>({
      getNodeId: (n) => n.id,
      getNodeType: (n) => n.type,
      getChildren: (n) => n.blocks ?? [],
      buildProps: (node) => {
        const { result, datasources } = cache.trackAccess(() => {
          if (node.type !== 'phonedetails') return {};
          const entry = cache.getCache<{ user: { phoneDetails: { number: string } } }>(
            'app-bootstrap'
          );
          return { number: entry?.data.user.phoneDetails.number };
        });
        return { props: result, datasources };
      },
    });

    const { props, datasources } = renderer.resolveAndCapture(
      { id: 'phone-1', type: 'phonedetails' },
      { pageId: 'contact', path: 'contact/phone-1' }
    );

    expect(props).toEqual({ number: '+46' });
    expect(datasources).toHaveLength(1);
    expect(getAtlasEvents().filter((e) => e.kind === 'presentation')[0].cms.pageId).toBe('contact');
  });
});

describe('atlas-doc (auto map)', () => {
  beforeEach(() => {
    resetAtlasRuntime();
    resetAtlasUsageRuntime();
    resetAtlasDocRuntime();
    delete process.env.MOCKIFYER_ATLAS;
  });

  afterEach(() => {
    resetAtlasRuntime();
    resetAtlasUsageRuntime();
    resetAtlasDocRuntime();
    delete process.env.MOCKIFYER_ATLAS;
  });

  it('upserts the same node instead of duplicating', () => {
    configureAtlas({ atlas: { mode: 'live' } });
    capturePresentation({
      cms: {
        pageId: 'contact',
        nodeId: 'phone-1',
        type: 'phonedetails',
        path: 'contact/phone-1',
      },
      datasources: [
        { datasourceId: 'app-bootstrap', requestId: 'r1', dataRoot: 'user.phoneDetails' },
      ],
      shown: { number: '+46' },
    });
    capturePresentation({
      cms: {
        pageId: 'contact',
        nodeId: 'phone-1',
        type: 'phonedetails',
        path: 'contact/phone-1',
      },
      datasources: [
        { datasourceId: 'app-bootstrap', requestId: 'r2', dataRoot: 'user.phoneDetails' },
      ],
      shown: { number: '+47' },
    });

    const doc = getAtlasDocMap('default');
    expect(Object.keys(doc.pages.contact.nodes)).toEqual(['phone-1']);
    expect(doc.pages.contact.nodes['phone-1'].propsSample).toEqual({ number: '+47' });
    expect(doc.pages.contact.nodes['phone-1'].propsSchema).toEqual({ number: 'string' });
  });

  it('unions structure across visits and merges prop schemas', () => {
    upsertAtlasDocFromPresentation({
      scenario: 'default',
      cms: {
        pageId: 'contact',
        nodeId: 'trip-a',
        type: 'trip',
        path: 'contact/trip-a',
      },
      shown: { city: 'Stockholm' },
    });
    upsertAtlasDocFromPresentation({
      scenario: 'default',
      cms: {
        pageId: 'contact',
        nodeId: 'trip-b',
        type: 'trip',
        path: 'contact/trip-b',
      },
      shown: { city: 'Oslo', nights: 2 },
    });
    upsertAtlasDocFromPresentation({
      scenario: 'default',
      cms: {
        pageId: 'contact',
        nodeId: 'trip-a',
        type: 'trip',
        path: 'contact/trip-a',
      },
      shown: { city: 'Stockholm', hotel: true },
    });

    const page = getAtlasDocMap('default').pages.contact;
    expect(Object.keys(page.nodes).sort()).toEqual(['trip-a', 'trip-b']);
    expect(page.nodes['trip-a'].propsSchema).toEqual({
      city: 'string',
      hotel: 'boolean',
    });
    expect(page.nodes['trip-a'].propsSample).toEqual({ city: 'Stockholm', hotel: true });
  });

  it('infers and merges schemas', () => {
    expect(inferValueSchema({ a: 1, b: 'x' })).toEqual({ a: 'number', b: 'string' });
    expect(mergeSchemas({ a: 'number' }, { b: 'string' })).toEqual({
      a: 'number',
      b: 'string',
    });
  });

  it('records CMS page tree placements and allows duplicate paths', () => {
    expect(normalizeAtlasPageTreePath('/discover/hotels/')).toBe('discover/hotels');
    expect(deriveAtlasPageTreeMeta('discover/hotels/x')).toEqual({
      treePath: 'discover/hotels/x',
      parentTreePath: 'discover/hotels',
      parentPageId: 'discover/hotels',
      depth: 2,
    });

    upsertAtlasDocPagePlacement({
      pageId: 'hotel-card',
      pageSlug: 'Hotel',
      treePath: 'discover/hotels/hotel-card',
    });
    upsertAtlasDocPagePlacement({
      pageId: 'hotel-card',
      pageSlug: 'Hotel',
      treePath: 'booking/hotels/hotel-card',
    });

    const page = getAtlasDocMap('default').pages['hotel-card'];
    expect(page.placements?.map((p) => p.treePath).sort()).toEqual([
      'booking/hotels/hotel-card',
      'discover/hotels/hotel-card',
    ]);
    expect(page.placements?.[0].parentTreePath).toBeTruthy();
    expect(getAtlasDocMap('default').pages.discover?.placements?.[0].treePath).toBe('discover');
    expect(getAtlasDocMap('default').pages['discover/hotels']?.placements?.[0].depth).toBe(1);

    const files = buildAtlasDocHtmlFiles(getAtlasDocMap('default'));
    expect(files['index.html']).toContain('Page tree');
    expect(files['index.html']).toContain('discover/hotels/hotel-card');
    expect(files['index.html']).toContain("badge dup");
    expect(files['index.html']).toContain(' in tree');
  });

  it('nests container children via parentId and extracts page links from props', () => {
    const {
      extractAtlasCmsLinkRefs,
    } = require('../packages/mockifyer-core/src/utils/atlas-cms-links') as typeof import('../packages/mockifyer-core/src/utils/atlas-cms-links');

    const refs = extractAtlasCmsLinkRefs({
      title: 'Go',
      cta: {
        destinationId: 'guid-123',
        url: '/app-se/discover',
        linkType: 'content',
      },
      ignore: { url: '/media/x.png' },
    });
    expect(refs).toEqual(
      expect.arrayContaining([
        { type: 'id', value: 'guid-123' },
        { type: 'path', value: '/app-se/discover' },
      ])
    );
    expect(refs.some((r) => r.value.includes('/media/'))).toBe(false);

    upsertAtlasDocFromPresentation({
      cms: {
        pageId: 'discover',
        nodeId: 'wrap-1',
        type: 'container',
        path: 'discover/wrap-1',
      },
      shown: { templateName: 'App simple push' },
    });
    upsertAtlasDocFromPresentation({
      cms: {
        pageId: 'discover',
        nodeId: 'btn-1',
        type: 'button',
        path: 'discover/btn-1',
        parentId: 'wrap-1',
      },
      shown: {
        link: { destinationId: 'page-guid', url: '/app-se/booking', linkType: 'content' },
      },
    });

    const page = getAtlasDocMap('default').pages.discover;
    expect(page.nodes['btn-1'].parentId).toBe('wrap-1');
    expect(page.nodes['btn-1'].links).toEqual(
      expect.arrayContaining([
        { type: 'id', value: 'page-guid' },
        { type: 'path', value: '/app-se/booking' },
      ])
    );

    const files = buildAtlasDocHtmlFiles(getAtlasDocMap('default'));
    expect(files['index.html']).toContain('Component tree');
    expect(files['index.html']).toContain('cms-tree');
    expect(files['index.html']).toContain('wraps');
    expect(files['index.html']).toContain('page link');
    expect(files[`pages/${'discover'}.html`] || files['pages/discover.html']).toContain('parentId');
  });

  it('preserves presentation label when usage reinforces the same node', () => {
    configureAtlas({ atlas: { mode: 'live' } });
    captureTrackedSurface({
      id: 'checkout-summary',
      label: 'Checkout',
      shown: { total: 10 },
      datasources: [{ datasourceId: 'pricing', requestId: 'req-9' }],
    });
    upsertAtlasDocFromUsage({
      cms: { pageId: '_app', nodeId: 'checkout-summary', type: 'checkout-summary' },
      component: 'checkout-summary',
      datasourceId: 'pricing',
      requestId: 'req-9',
    });
    expect(getAtlasDocMap('default').pages._app.nodes['checkout-summary'].label).toBe('Checkout');
    expect(
      getAtlasDocMap('default').pages._app.nodes['checkout-summary'].datasources[0].lastRequestId
    ).toBe('req-9');
  });

  it('dedupes usage when merging ambient stamp with annotations', () => {
    const merged = mergeUsageOntoNetworkEvents(
      [{ requestId: 'hop-1', usage: { screen: 'contact', component: 'Phone' } }],
      [
        {
          id: 'a',
          timestamp: new Date().toISOString(),
          scenario: 'default',
          requestId: 'hop-1',
          usage: { screen: 'contact', component: 'Phone' },
        },
      ]
    );
    const usage = (merged[0] as { usage?: unknown }).usage;
    expect(Array.isArray(usage) ? usage : [usage]).toHaveLength(1);
  });
});

describe('atlas-doc-html', () => {
  beforeEach(() => {
    resetAtlasRuntime();
    resetAtlasDocRuntime();
    delete process.env.MOCKIFYER_ATLAS;
    delete process.env.MOCKIFYER_ATLAS_HTML_PATH;
  });

  afterEach(() => {
    resetAtlasRuntime();
    resetAtlasDocRuntime();
    delete process.env.MOCKIFYER_ATLAS;
    delete process.env.MOCKIFYER_ATLAS_HTML_PATH;
  });

  it('buildAtlasDocHtmlFiles includes page titles and escapes HTML', () => {
    upsertAtlasDocFromPresentation({
      scenario: 'default',
      cms: {
        pageId: 'contact<script>',
        pageSlug: 'Contact & Home',
        nodeId: 'phone-1',
        type: 'phonedetails',
        path: 'contact/phone-1',
        label: '<b>Phone</b>',
      },
      shown: { number: '<+46>' },
    });

    const files = buildAtlasDocHtmlFiles(getAtlasDocMap('default'));
    expect(files['index.html']).toContain('data-view="architecture"');
    expect(files['index.html']).toContain('data-view="timeline"');
    expect(files['index.html']).toContain('data-view="data"');
    expect(files['index.html']).toContain('<meta name="color-scheme" content="light"');
    expect(files['index.html']).toContain('color-scheme: light;');
    expect(files['index.html']).not.toContain('color-scheme: light dark');
    expect(files['index.html']).not.toContain('prefers-color-scheme');
    expect(files['index.html']).toContain('Mockifyer Atlas');
    expect(files['index.html']).toContain('Architecture · Timeline · Data');
    expect(files['index.html']).not.toContain('Living architecture doc — generated on capture');
    expect(files['index.html']).toContain("var uniqueMode = 'endpoint'");
    expect(files['index.html']).toContain("var view = 'architecture'");
    expect(files['index.html']).toContain('kind-filters');
    expect(files['index.html']).toContain('id="timeline-mode"');
    expect(files['index.html']).toContain('id="data-mode"');
    expect(files['index.html']).toContain('<option value="requests">Requests</option>');
    expect(files['index.html']).toContain('<option value="scrub">Scrub</option>');
    expect(files['index.html']).toContain('req-table');
    expect(files['index.html']).toContain('data-req-search');
    expect(files['index.html']).toContain('hopMatchesSearchQuery');
    expect(files['index.html']).toContain('hopSearchHaystack');
    expect(files['index.html']).not.toContain('FlexSearch');
    expect(files['index.html']).not.toContain('ensureHopFlexIndex');
    expect(files['index.html']).toContain('hop-detail');
    expect(files['index.html']).toContain('atlas-data');
    expect(files['index.html']).toContain('Contact & Home');
    expect(files['index.html']).toContain('renderArchitecture');
    expect(files['index.html']).toContain('arch-conn-table');
    expect(files['index.html']).toContain('renderArchitectureHopDetail');
    expect(files['index.html']).toContain('renderDrillDownBar');
    expect(files['index.html']).toContain('data-keep-select');
    expect(files['index.html']).toContain('Open in Trace');
    expect(files['index.html']).toContain('Call neighborhood');
    expect(files['index.html']).not.toContain('<script>alert');

    const pageHtml = files['pages/contact_script.html'];
    expect(pageHtml).toBeDefined();
    expect(pageHtml).toContain('&lt;b&gt;Phone&lt;/b&gt;');
    expect(pageHtml).toContain('&lt;+46&gt;');
    expect(escapeHtml('<x>')).toBe('&lt;x&gt;');
  });

  it('resolveAtlasHtmlOutputPath prefers env then config then mockDataPath default', () => {
    expect(resolveAtlasHtmlOutputPath({ mockDataPath: './mock-data' }, 'off')).toBeUndefined();
    expect(resolveAtlasHtmlOutputPath({ mockDataPath: './mock-data' }, 'live')).toBe(
      './mock-data/atlas-html'
    );
    expect(
      resolveAtlasHtmlOutputPath(
        { mockDataPath: './mock-data', atlas: { htmlOutputPath: './custom-html' } },
        'live'
      )
    ).toBe('./custom-html');

    process.env.MOCKIFYER_ATLAS_HTML_PATH = '/tmp/atlas-env';
    expect(
      resolveAtlasHtmlOutputPath(
        { mockDataPath: './mock-data', atlas: { htmlOutputPath: './custom-html' } },
        'live'
      )
    ).toBe('/tmp/atlas-env');
  });

  it('configureAtlas stores html path and capture writes files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-html-'));
    try {
      configureAtlas({
        mockDataPath: './mock-data',
        atlas: { mode: 'live', htmlOutputPath: dir },
      });
      expect(getAtlasDocHtmlOutputPath()).toBe(dir);

      capturePresentation({
        cms: {
          pageId: 'home',
          nodeId: 'hero',
          type: 'hero',
          path: 'home/hero',
        },
        shown: { title: 'Welcome' },
      });
      flushAtlasDocHtmlRewrite();

      const indexPath = path.join(dir, 'index.html');
      expect(fs.existsSync(indexPath)).toBe(true);
      const index = fs.readFileSync(indexPath, 'utf8');
      expect(index).toContain('"pageId":"home"');
      expect(index).toContain('data-view="data" data-data-mode="chains"');
      expect(fs.existsSync(path.join(dir, 'pages', 'home.html'))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writeAtlasDocHtml writes index, pages, atlas.har, and atlas-events.json', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-html-write-'));
    try {
      setAtlasDocHtmlOutputPath(dir);
      upsertAtlasDocFromPresentation({
        cms: {
          pageId: 'about',
          nodeId: 'bio',
          type: 'text',
          path: 'about/bio',
        },
        shown: { body: 'Hi' },
      });
      const map = getAtlasDocMap('default');
      const events = [
        {
          id: 'e1',
          timestamp: '2026-09-06T10:00:00.000Z',
          scenario: 'default',
          transport: 'fetch' as const,
          method: 'GET',
          url: 'https://example.com/api',
          path: '/api',
          status: 200,
          durationMs: 42,
          source: 'upstream' as const,
          requestId: 'req-1',
          responseBodyPreview: '{"ok":true}',
        },
        {
          id: 'e2',
          timestamp: '2026-09-06T10:00:01.000Z',
          scenario: 'default',
          transport: 'fetch' as const,
          method: 'POST',
          url: 'https://example.com/downstream',
          path: '/downstream',
          status: 200,
          durationMs: 12,
          source: 'upstream' as const,
          requestId: 'req-2',
          parentRequestId: 'req-1',
        },
      ];
      const n = writeAtlasDocHtml(dir, map, events);
      expect(n).toBeGreaterThanOrEqual(3);
      const index = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
      expect(index).toContain('"pageId":"about"');
      expect(index).toContain('Call tree via requestId');
      expect(index).toContain('data-trace-group');
      expect(index).toContain('Open in Trace');
      expect(index).toContain('parentRequestId');
      // Trace builds the forest from the full filtered set, not unique reps.
      expect(index).toContain('Unique filters do not drop hops from the call tree');
      expect(index).toContain('buildForest(base)');
      const har = JSON.parse(fs.readFileSync(path.join(dir, 'atlas.har'), 'utf8'));
      expect(har.log.version).toBe('1.2');
      expect(har.log.creator.name).toBe('Mockifyer Atlas');
      expect(har.log.entries).toHaveLength(2);
      expect(har.log.entries[0].request.url).toBe('https://example.com/api');
      expect(har.log.entries[0].response.content.text).toContain('ok');
      expect(JSON.parse(fs.readFileSync(path.join(dir, 'atlas-events.json'), 'utf8'))).toHaveLength(2);
      expect(fs.existsSync(path.join(dir, 'bodies-search.json'))).toBe(true);
    } finally {
      setAtlasDocHtmlOutputPath(undefined);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Trace forest keeps children under one row when fetch + proxy record the same requestId', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-html-twin-'));
    try {
      setAtlasDocHtmlOutputPath(dir);
      writeAtlasDocHtml(dir, getAtlasDocMap('default'), []);
      const index = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
      const source = index.match(/function buildForest\(list\) \{[\s\S]*?\n  \}\n/)?.[0];
      expect(source).toBeDefined();
      const buildForest = new Function(`${source}; return buildForest;`)() as (
        list: Array<Record<string, unknown>>,
      ) => Array<{ event: { id: string }; children: unknown[]; recordCount: number }>;

      const forest = buildForest([
        { id: 'root', timestamp: '2026-09-27T12:50:00.000Z', requestId: 'gql' },
        { id: 'member-fetch', timestamp: '2026-09-27T12:50:01.000Z', requestId: 'm1', parentRequestId: 'gql' },
        { id: 'member-proxy', timestamp: '2026-09-27T12:50:02.000Z', requestId: 'm1', parentRequestId: 'gql' },
        { id: 'crm', timestamp: '2026-09-27T12:50:03.000Z', requestId: 'c1', parentRequestId: 'm1' },
      ]);

      expect(forest).toHaveLength(1);
      expect(forest[0].children).toHaveLength(1);
      const member = forest[0].children[0] as { event: { id: string }; children: unknown[]; recordCount: number };
      expect(member.event.id).toBe('member-proxy');
      expect(member.recordCount).toBe(2);
      expect(member.children).toHaveLength(1);
    } finally {
      setAtlasDocHtmlOutputPath(undefined);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('atlas-har', () => {
  it('buildAtlasHarDocument maps hops to HAR 1.2 entries', () => {
    const { buildAtlasHarDocument } =
      require('../packages/mockifyer-core/src/utils/atlas-har') as typeof import('../packages/mockifyer-core/src/utils/atlas-har');

    const doc = buildAtlasHarDocument(
      [
        {
          id: 'e1',
          timestamp: '2026-09-06T10:00:00.000Z',
          scenario: 'default',
          transport: 'fetch',
          method: 'POST',
          url: 'https://api.example.com/graphql',
          status: 200,
          durationMs: 100,
          source: 'upstream',
          requestId: 'r1',
          requestBodyPreview: '{"query":"{ x }"}',
          responseBodyPreview: '{"data":{"x":1}}',
          usage: { screen: 'home', component: 'Hero' },
        },
      ],
      { creatorVersion: '1.10.77' }
    );
    expect(doc.log.version).toBe('1.2');
    expect(doc.log.creator.version).toBe('1.10.77');
    expect(doc.log.entries[0].request.method).toBe('POST');
    expect(doc.log.entries[0].request.postData?.text).toContain('query');
    expect(doc.log.entries[0].comment).toContain('requestId=r1');
    expect(doc.log.entries[0].comment).toContain('usedBy=');
  });
});

describe('hop-gui-attribution', () => {
  it('classifies gui-linked, screen-only, and unattributed hops', () => {
    const {
      buildGuiLinkedRequestIdSet,
      resolveHopGuiAttribution,
    } = require('../packages/mockifyer-core/src/utils/hop-gui-attribution') as typeof import('../packages/mockifyer-core/src/utils/hop-gui-attribution');

    const map = upsertAtlasDocFromPresentation({
      cms: {
        pageId: 'contact',
        nodeId: 'phone-1',
        type: 'phonedetails',
        path: 'contact/phone-1',
      },
      datasources: [{ datasourceId: 'crm:phone', requestId: 'req-gui-1' }],
      shown: { number: '+46' },
    });

    const guiLinkedIds = buildGuiLinkedRequestIdSet(map);

    expect(
      resolveHopGuiAttribution({ requestId: 'req-gui-1' }, guiLinkedIds)
    ).toBe('gui-linked');

    expect(
      resolveHopGuiAttribution(
        {
          requestId: 'req-cms-usage',
          usage: { cms: { pageId: 'contact', nodeId: 'phone-1', type: 'phonedetails' } },
        },
        guiLinkedIds
      )
    ).toBe('gui-linked');

    expect(
      resolveHopGuiAttribution(
        { requestId: 'req-screen', usage: { screen: 'booking' } },
        guiLinkedIds
      )
    ).toBe('screen-only');

    expect(
      resolveHopGuiAttribution({ requestId: 'req-none' }, guiLinkedIds)
    ).toBe('unattributed');
  });

  it('embeds guiAttribution on slim network events in HTML payload', () => {
    const map = upsertAtlasDocFromPresentation({
      cms: {
        pageId: 'home',
        nodeId: 'hero',
        type: 'hero',
        path: 'home/hero',
      },
      datasources: [{ datasourceId: 'oden:home', requestId: 'req-hero' }],
      shown: { title: 'Hi' },
    });

    const events = [
      {
        id: 'e1',
        timestamp: new Date().toISOString(),
        scenario: 'default',
        transport: 'fetch' as const,
        method: 'GET',
        url: 'https://example.com/hero',
        source: 'upstream' as const,
        requestId: 'req-hero',
      },
      {
        id: 'e2',
        timestamp: new Date().toISOString(),
        scenario: 'default',
        transport: 'fetch' as const,
        method: 'GET',
        url: 'https://example.com/noise',
        source: 'upstream' as const,
        requestId: 'req-ambient',
        usage: { screen: 'home' },
      },
    ];

    const files = buildAtlasDocHtmlFiles(map, events);
    expect(files['index.html']).toContain('"guiAttribution":"gui-linked"');
    expect(files['index.html']).toContain('"guiAttribution":"screen-only"');
    expect(files['index.html']).toContain('"usedResponsePaths"');
  });
});

describe('response-field-usage', () => {
  it('marks response paths whose values appear in linked GUI propsSample', () => {
    const {
      collectUsedResponsePaths,
      computeUsedResponsePaths,
      aggregateGuiUsedFields,
    } = require('../packages/mockifyer-core/src/utils/response-field-usage') as typeof import('../packages/mockifyer-core/src/utils/response-field-usage');

    const response = {
      data: {
        user: { email: 'a@b.c', debugToken: 'secret' },
        meta: { version: 1 },
      },
    };
    const props = { email: 'a@b.c', name: 'Ada' };

    const used = collectUsedResponsePaths(response, [props]);
    expect(used.has('data.user.email')).toBe(true);
    expect(used.has('data.user.debugToken')).toBe(false);

    const map = upsertAtlasDocFromPresentation({
      cms: { pageId: 'home', nodeId: 'header', type: 'header', path: 'home/header' },
      datasources: [{ datasourceId: 'gql:user', requestId: 'req-1' }],
      shown: props,
    });

    const result = computeUsedResponsePaths(map, {
      requestId: 'req-1',
      responseBodyPreview: JSON.stringify(response),
    });
    expect(result.paths).toContain('data.user.email');
    expect(result.nodes.length).toBe(1);

    const aggregated = aggregateGuiUsedFields([
      {
        id: 'e1',
        method: 'POST',
        path: '/graphql',
        kind: 'bff',
        usedResponsePaths: result.paths,
        linkedGuiNodes: result.nodes.map((n) => ({
          pageId: n.pageId,
          nodeId: n.nodeId,
          type: n.type,
          label: n.label,
        })),
      },
      {
        id: 'e2',
        method: 'GET',
        path: '/deliveryapi/collection/home',
        kind: 'cms',
        usedResponsePaths: ['properties.title'],
        linkedGuiNodes: [{ pageId: 'home', nodeId: 'hero', type: 'hero', label: 'Hero' }],
      },
    ]);
    expect(aggregated.some((r) => r.path === 'data.user.email')).toBe(true);
    expect(aggregated.find((r) => r.path === 'properties.title')?.hopKinds).toContain('cms');
  });

  it('links CMS nodes by shared oden datasourceId even when pageId aliases differ', () => {
    const { findLinkedGuiNodes, computeUsedResponsePaths } =
      require('../packages/mockifyer-core/src/utils/response-field-usage') as typeof import('../packages/mockifyer-core/src/utils/response-field-usage');

    const map = upsertAtlasDocFromPresentation({
      cms: { pageId: 'Home Page', nodeId: 'hero', type: 'hero', path: 'Home Page/hero' },
      datasources: [{ datasourceId: 'oden:discover/home' }],
      shown: { title: 'Welcome' },
    });

    const linked = findLinkedGuiNodes(map, {
      usage: { datasourceId: 'oden:discover/home', cms: { pageId: 'discover/home', nodeId: 'discover/home', type: 'page' } },
    });
    expect(linked.some((n) => n.nodeId === 'hero')).toBe(true);

    const used = computeUsedResponsePaths(map, {
      usage: { datasourceId: 'oden:discover/home' },
      responseBodyPreview: JSON.stringify({ properties: { title: 'Welcome', unused: 'x' } }),
    });
    expect(used.paths).toContain('properties.title');
  });
});

describe('atlas-doc-html fields view', () => {
  beforeEach(() => {
    resetAtlasDocRuntime();
  });

  it('embeds Fields in Data view with GUI-used fields catalog UI', () => {
    const map = upsertAtlasDocFromPresentation({
      cms: { pageId: 'home', nodeId: 'hero', type: 'hero', path: 'home/hero' },
      datasources: [{ datasourceId: 'oden:home', requestId: 'req-cms' }],
      shown: { title: 'Hi' },
    });
    const files = buildAtlasDocHtmlFiles(map, [
      {
        id: 'e1',
        timestamp: new Date().toISOString(),
        scenario: 'default',
        transport: 'fetch' as const,
        method: 'GET',
        url: 'https://cms.example/deliveryapi/collection/home',
        path: '/deliveryapi/collection/home',
        source: 'upstream' as const,
        requestId: 'req-cms',
        responseBodyPreview: JSON.stringify({ properties: { title: 'Hi', secret: 'nope' } }),
      },
    ]);
    // Fields is now under Data view with mode switcher
    expect(files['index.html']).toContain('data-view="data"');
    expect(files['index.html']).toContain('view-fields');
    expect(files['index.html']).toContain('id="data-mode"');
    expect(files['index.html']).toContain('<option value="fields">Fields</option>');
    expect(files['index.html']).toContain('GUI-used response fields');
    expect(files['index.html']).toContain('properties.title');
  });
});

describe('atlas-screenshot', () => {
  const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  beforeEach(() => {
    resetAtlasRuntime();
    resetAtlasUsageRuntime();
    delete process.env.MOCKIFYER_ATLAS;
    delete process.env.MOCKIFYER_ATLAS_SCREENSHOTS;
  });

  afterEach(() => {
    resetAtlasRuntime();
    resetAtlasUsageRuntime();
    delete process.env.MOCKIFYER_ATLAS;
    delete process.env.MOCKIFYER_ATLAS_SCREENSHOTS;
  });

  it('resolveAtlasCaptureScreenshots defaults false unless env or config enables', () => {
    expect(resolveAtlasCaptureScreenshots({})).toBe(false);
    expect(resolveAtlasCaptureScreenshots({ captureScreenshots: true })).toBe(true);
    process.env.MOCKIFYER_ATLAS_SCREENSHOTS = 'false';
    expect(resolveAtlasCaptureScreenshots({ captureScreenshots: true })).toBe(false);
    process.env.MOCKIFYER_ATLAS_SCREENSHOTS = 'true';
    expect(resolveAtlasCaptureScreenshots({})).toBe(true);
  });

  it('buffers screenshots until flushAtlasScreenshotsAsync (on-flush)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-shot-'));
    try {
      registerAtlasScreenshotCapturer(async () => ({ data: PNG_BYTES, platform: 'web' }));
      configureAtlas({
        mockDataPath: './mock-data',
        atlas: {
          mode: 'live',
          captureScreenshots: true,
          screenshotSettleMs: 0,
          screenshotPersist: 'on-flush',
          htmlOutputPath: dir,
        },
      });
      expect(isAtlasScreenshotCaptureEnabled()).toBe(true);

      capturePresentation({
        cms: {
          pageId: 'home',
          pageSlug: 'Home',
          nodeId: 'hero',
          type: 'hero',
          path: 'home/hero',
        },
        shown: { title: 'Hi' },
      });

      requestAtlasScreenshotCapture({
        screen: 'Home',
        sessionId: getAtlasSessionId(),
        pageId: 'home',
      });
      requestAtlasScreenshotCapture({
        screen: 'Home',
        sessionId: getAtlasSessionId(),
        pageId: 'home',
      });

      await new Promise((r) => setTimeout(r, 150));

      const map = getAtlasDocMap('default');
      expect(map.pages.home?.screenshotPath).toMatch(/^screenshots\//);
      expect(map.screens.Home?.screenshotPath).toBe(map.pages.home?.screenshotPath);

      const pngPath = path.join(dir, map.pages.home!.screenshotPath!);
      expect(fs.existsSync(pngPath)).toBe(false);
      expect(getPendingAtlasScreenshotFlushCount()).toBe(1);
      expect(getAtlasScreenshotBufferCount()).toBe(1);

      const flush = await flushAtlasScreenshotsAsync();
      expect(flush.flushed).toBe(1);
      expect(fs.existsSync(pngPath)).toBe(true);
      expect(fs.readFileSync(pngPath).subarray(0, 8)).toEqual(PNG_BYTES.subarray(0, 8));
      expect(getPendingAtlasScreenshotFlushCount()).toBe(0);
      expect(getAtlasScreenshotBufferCount()).toBe(0);

      flushAtlasDocHtmlRewrite();
      const index = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
      expect(index).toContain(map.pages.home!.screenshotPath!);
      expect(index).toContain('screenshot-preview');
    } finally {
      resetAtlasScreenshotRuntime();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('drops in-memory screenshot bytes after a successful persist', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-shot-mem-'));
    try {
      registerAtlasScreenshotCapturer(async () => ({ data: PNG_BYTES, platform: 'web' }));
      configureAtlas({
        mockDataPath: './mock-data',
        atlas: {
          mode: 'live',
          captureScreenshots: true,
          screenshotSettleMs: 0,
          screenshotPersist: 'immediate',
          htmlOutputPath: dir,
        },
      });

      requestAtlasScreenshotCapture({
        screen: 'Home',
        sessionId: 'sess-mem',
      });
      await new Promise((r) => setTimeout(r, 150));

      const map = getAtlasDocMap('default');
      const pngPath = path.join(dir, map.screens.Home!.screenshotPath!);
      expect(fs.existsSync(pngPath)).toBe(true);
      expect(getPendingAtlasScreenshotFlushCount()).toBe(0);
      expect(getAtlasScreenshotBufferCount()).toBe(0);
    } finally {
      resetAtlasScreenshotRuntime();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('requestAtlasScreenshotCapture schedules after content ready (push does not)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-shot-ctx-'));
    try {
      registerAtlasScreenshotCapturer(async () => ({ data: PNG_BYTES }));
      configureAtlas({
        atlas: {
          mode: 'live',
          captureScreenshots: true,
          screenshotSettleMs: 0,
          screenshotPersist: 'on-flush',
          htmlOutputPath: dir,
        },
      });

      pushAtlasUsageContext({ screen: 'booking', sessionId: 'screen-booking-1' });
      await new Promise((r) => setTimeout(r, 80));
      expect(getAtlasDocMap('default').screens.booking?.screenshotPath).toBeUndefined();

      requestAtlasScreenshotCapture({ screen: 'booking', sessionId: 'screen-booking-1' });
      await new Promise((r) => setTimeout(r, 150));
      popAtlasUsageContext();

      const map = getAtlasDocMap('default');
      expect(map.screens.booking?.screenshotPath).toMatch(/^screenshots\//);
      expect(map.screens.booking?.screenshotSessionId).toBe('screen-booking-1');
      expect(fs.existsSync(path.join(dir, map.screens.booking!.screenshotPath!))).toBe(false);

      await flushAtlasScreenshotsAsync();
      expect(fs.existsSync(path.join(dir, map.screens.booking!.screenshotPath!))).toBe(true);
    } finally {
      resetAtlasScreenshotRuntime();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('embeds screenshot path on hops with matching screen usage in HTML', () => {
    setAtlasDocScreenshot({
      screen: 'booking',
      sessionId: 'sess-1',
      screenshotPath: 'screenshots/sess-1__booking.png',
      capturedAt: new Date().toISOString(),
    });

    const map = getAtlasDocMap('default');
    const events = [
      {
        id: 'e-shot',
        timestamp: new Date().toISOString(),
        scenario: 'default',
        transport: 'fetch' as const,
        method: 'GET',
        url: 'https://example.com/booking',
        source: 'upstream' as const,
        requestId: 'req-book',
        sessionId: 'sess-1',
        usage: { screen: 'booking' },
      },
    ];

    const files = buildAtlasDocHtmlFiles(map, events);
    expect(files['index.html']).toContain('screenshots/sess-1__booking.png');
    expect(files['index.html']).toContain('screenshot-preview');
    expect(files['index.html']).toContain('atlasAssetUrl');
  });

  it('preserves screenshotPath across usage upserts', () => {
    upsertAtlasDocFromUsage({ screen: 'my-profile', component: 'AppDun' });
    setAtlasDocScreenshot({
      screen: 'my-profile',
      sessionId: 'screen-my-profile-1',
      screenshotPath: 'screenshots/screen-my-profile-1__my-profile.png',
      capturedAt: new Date().toISOString(),
    });
    upsertAtlasDocFromUsage({ screen: 'my-profile', component: 'Extra' });
    expect(getAtlasDocMap('default').screens['my-profile']?.screenshotPath).toBe(
      'screenshots/screen-my-profile-1__my-profile.png'
    );
  });

  it('merges screenshots from default onto _scratch capture snapshot', () => {
    configureAtlas({ atlas: { mode: 'live' } }, { scenario: '_scratch' });
    upsertAtlasDocFromUsage({ scenario: '_scratch', screen: 'Home', component: 'Hero' });
    setAtlasDocScreenshot({
      scenario: 'default',
      screen: 'Home',
      sessionId: 'sess-home',
      screenshotPath: 'screenshots/sess-home__Home.png',
      capturedAt: '2026-09-06T12:00:00.000Z',
    });
    expect(getAtlasDocMap('_scratch').screens.Home?.screenshotPath).toBeUndefined();
    const snap = getAtlasCaptureSnapshot();
    expect(snap.scenario).toBe('_scratch');
    expect(snap.map.screens.Home?.screenshotPath).toBe('screenshots/sess-home__Home.png');
  });

  it('getAtlasCaptureSnapshot prefers _scratch / runtime over empty default', () => {
    configureAtlas({ atlas: { mode: 'live' } }, { scenario: '_scratch' });
    expect(getAtlasRuntimeScenario()).toBe('_scratch');
    upsertAtlasDocFromPresentation({
      scenario: '_scratch',
      cms: {
        pageId: 'home',
        nodeId: 'n1',
        type: 'block',
        path: 'home/n1',
        source: 'cms',
      },
    });
    expect(resolveAtlasRenderScenario()).toBe('_scratch');
    const snap = getAtlasCaptureSnapshot();
    expect(snap.scenario).toBe('_scratch');
    expect(snap.map.pages.home).toBeDefined();
    expect(Object.keys(getAtlasDocMap('default').pages)).toHaveLength(0);
  });

  it('requestAtlasDocsRender always settles with success or error', async () => {
    configureAtlas(
      { atlas: { mode: 'live', htmlOutputPath: path.join(os.tmpdir(), `atlas-render-${Date.now()}`) } },
      { scenario: '_scratch' }
    );
    upsertAtlasDocFromPresentation({
      scenario: '_scratch',
      cms: {
        pageId: 'p1',
        nodeId: 'n1',
        type: 'block',
        path: 'p1/n1',
        source: 'cms',
      },
    });
    const result = await requestAtlasDocsRender();
    expect(result.success).toBe(true);
    expect(result.written).toBeGreaterThan(0);
    if (result.outputDir) {
      fs.rmSync(result.outputDir, { recursive: true, force: true });
    }
  });
});
