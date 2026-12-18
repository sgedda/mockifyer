import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CheckCircle2, Calendar, FileCode, TestTube, Package, Map } from 'lucide-react'
import CodeBlock from '@/components/CodeBlock'
import { ImageLightbox } from '@/components/ImageLightbox'
import { RESFEBER_ATLAS_HREF, RESFEBER_ATLAS_SHOWCASE } from '@/lib/seo-config'

export default function ResfeberE2E() {
  return (
    <div className="mx-auto max-w-[900px] px-5 py-16 space-y-12">
      <header>
        <Link to="/">
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Home
          </Button>
        </Link>
        <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight" id="resfeber-e2e">
          Testing a Real Travel App Against Recorded Third-Party APIs
        </h1>
        <p className="text-muted-foreground mt-4 text-lg">
          How Resfeber uses Mockifyer to develop and test against 9 third-party APIs without keys in fixtures
        </p>
      </header>

      <section className="border-l-4 border-primary/50 pl-4 py-2 bg-primary/5 rounded-r">
        <p className="text-sm text-muted-foreground">
          <strong>Resfeber</strong> (<a href="https://resfeber.app" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">resfeber.app</a>) is a travel companion app that Sebastian Gedda built and uses himself while travelling. It's an Expo app with a web build that depends on multiple third-party APIs for weather, exchange rates, points of interest, and events.
        </p>
      </section>

      <section id="overview">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Overview</h2>
        <p className="text-muted-foreground mb-4">
          Resfeber demonstrates a real-world dev and test workflow where:
        </p>
        <div className="space-y-3">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <strong>APIs are recorded once</strong> (3 Dec 2026) with real keys, then stripped for public fixtures
            </div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <strong>6 scenarios replay</strong> different states: normal conditions (istanbul-rain, kl-arrival), failure modes (weather-down, rates-down, slow-sights), and edge cases (events-empty)
            </div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <strong>Recorded assertions</strong> lock real values (temperatures, exchange rates, place names) so tests fail when APIs change
            </div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <strong>Playwright runs against the Expo web build</strong> in about 160 seconds (12 tests: 6 scenarios + 6 guide-clip walkthroughs)
            </div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <strong>Mockifyer stays out of production</strong> via devDependencies and build-time gating, verified by grepping the live bundle for 0 mockifyer hits
            </div>
          </div>
        </div>
      </section>

      <section id="the-apis">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">The 9 Third-Party APIs</h2>
        <p className="text-muted-foreground mb-4">
          Resfeber integrates with 9 distinct third-party hosts. Some are keyless (Open-Meteo, Frankfurter, Wikipedia/Wikidata), while others require API keys that are stripped from public fixtures:
        </p>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Package className="h-5 w-5" />
              Third-Party API Coverage
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 text-sm">
              <div className="grid grid-cols-[1fr,2fr] gap-2 pb-2 border-b border-border font-semibold">
                <div>API</div>
                <div>Purpose</div>
              </div>
              <div className="grid grid-cols-[1fr,2fr] gap-2">
                <div className="font-mono text-xs">api.open-meteo.com</div>
                <div>Weather forecasts and current conditions</div>
              </div>
              <div className="grid grid-cols-[1fr,2fr] gap-2">
                <div className="font-mono text-xs">api.frankfurter.dev</div>
                <div>Foreign exchange rates</div>
              </div>
              <div className="grid grid-cols-[1fr,2fr] gap-2">
                <div className="font-mono text-xs">en.wikipedia.org</div>
                <div>Sights and location summaries</div>
              </div>
              <div className="grid grid-cols-[1fr,2fr] gap-2">
                <div className="font-mono text-xs">www.wikidata.org</div>
                <div>Entity labels and structured data</div>
              </div>
              <div className="grid grid-cols-[1fr,2fr] gap-2">
                <div className="font-mono text-xs">api.geoapify.com</div>
                <div>Nearby places (requires API key)</div>
              </div>
              <div className="grid grid-cols-[1fr,2fr] gap-2">
                <div className="font-mono text-xs">app.ticketmaster.com</div>
                <div>Event listings (requires API key)</div>
              </div>
              <div className="grid grid-cols-[1fr,2fr] gap-2">
                <div className="font-mono text-xs">places.googleapis.com</div>
                <div>Google Places for sights (requires API key)</div>
              </div>
              <div className="grid grid-cols-[1fr,2fr] gap-2">
                <div className="font-mono text-xs">api.worldbank.org</div>
                <div>CPI and price index data</div>
              </div>
              <div className="grid grid-cols-[1fr,2fr] gap-2">
                <div className="font-mono text-xs">api.liteapi.travel</div>
                <div>Hotel availability (requires API key)</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <p className="text-sm text-muted-foreground mt-4">
          Keyless fixtures are stored in <code className="bg-muted px-1 rounded">mock-data/scenarios/</code> and are public in the repository. Keyed recordings (Geoapify, Ticketmaster, Google Places, LiteAPI) live in <code className="bg-muted px-1 rounded">mock-data/private/</code> with API keys stripped.
        </p>
      </section>

      <section id="fixture-structure">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Fixture Structure</h2>
        <p className="text-muted-foreground mb-4">
          Each scenario is a complete, self-contained set of fixtures. Keyless scenarios recorded on 3 Dec 2026 include:
        </p>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileCode className="h-5 w-5" />
              Scenario File Counts
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 text-sm font-mono">
              <div className="grid grid-cols-[2fr,1fr,1fr] gap-2 pb-2 border-b border-border font-semibold">
                <div>Scenario</div>
                <div className="text-right">JSON files</div>
                <div className="text-right">Total files</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr,1fr] gap-2">
                <div>events-empty</div>
                <div className="text-right">12</div>
                <div className="text-right">13</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr,1fr] gap-2">
                <div>istanbul-rain</div>
                <div className="text-right">12</div>
                <div className="text-right">13</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr,1fr] gap-2">
                <div>kl-arrival</div>
                <div className="text-right">12</div>
                <div className="text-right">13</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr,1fr] gap-2">
                <div>rates-down</div>
                <div className="text-right">11</div>
                <div className="text-right">12</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr,1fr] gap-2">
                <div>slow-sights</div>
                <div className="text-right">11</div>
                <div className="text-right">12</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr,1fr] gap-2">
                <div>weather-down</div>
                <div className="text-right">11</div>
                <div className="text-right">12</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr,1fr] gap-2 pt-2 border-t border-border font-semibold">
                <div>Total (keyless)</div>
                <div className="text-right">69</div>
                <div className="text-right">75</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <p className="text-sm text-muted-foreground mt-4">
          Private scenarios add another 44 JSON files across the same 6 scenarios. Each scenario folder includes a <code className="bg-muted px-1 rounded">RECORDING.md</code> file documenting the recording timestamp and any manual edits applied (forced weather codes, simulated 503 errors, artificial delays).
        </p>
      </section>

      <section id="mock-bootstrap">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Mock Bootstrap</h2>
        <p className="text-muted-foreground mb-4">
          Resfeber uses <code className="bg-muted px-1 rounded">@sgedda/mockifyer-fetch/web</code> (version 1.9.0) with the in-memory provider. The bootstrap module handles fixture loading, URL normalization, and fetch patching:
        </p>

        <CodeBlock
          language="typescript"
          code={`import { isMockMode } from '@/config/mock-mode';
import { getActiveScenario, setActiveScenario } from '@/lib/scenario-runtime';

export async function initializeMockifyer() {
  if (!isMockMode()) {
    return { status: 'not_activated' as const };
  }

  const scenario = getActiveScenario();
  if (scenario) setActiveScenario(scenario);

  if (typeof window === 'undefined') {
    return { status: 'not_activated' as const, reason: 'non-web' };
  }

  try {
    const [{ setupMockifyerForWeb }, { SCENARIO_FIXTURES }, { webFixtures }] =
      await Promise.all([
        import('@sgedda/mockifyer-fetch/web'),
        import('../../mock-data/scenarios'),
        import('../../mock-data/index.web'),
      ]);

    const shared = (webFixtures as ScenarioFixture[]).map(toMockData);
    const mocks: Record<string, ReturnType<typeof toMockData>[]> = {
      default: shared,
    };
    for (const [name, fixtures] of Object.entries(SCENARIO_FIXTURES)) {
      mocks[name] = [...shared, ...fixtures.map(toMockData)];
    }

    const result = await setupMockifyerForWeb({
      mocks: mocks as never,
      scenario: scenario || 'default',
      mode: 'on',
      useGlobalFetch: true,
      failOnMissingMock: true,
    });

    if (result.status !== 'active') {
      console.warn('[Resfeber] setupMockifyerForWeb returned not_activated');
      return { status: 'not_activated' as const };
    }

    wrapPatchedFetch(buildFixtureIndex(mocks[scenario || 'default'] ?? shared));
    console.log(
      \`[Resfeber] replay active · scenario=\${scenario || 'default'}\`
    );
    return {
      status: 'active' as const,
      scenario,
      instance: result.instance,
    };
  } catch (error) {
    console.error('[Resfeber] Failed to initialize replay:', error);
    return { status: 'failed' as const, error };
  }
}`}
        />

        <p className="text-sm text-muted-foreground mt-4">
          This module is reached only through a dynamic import in <code className="bg-muted px-1 rounded">app/_layout.tsx</code> behind an inline <code className="bg-muted px-1 rounded">EXPO_PUBLIC_SERVICE_MODE !== 'live'</code> check, so live bundles never contain it.
        </p>
      </section>

      <section id="build-time-gating">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Keeping Mockifyer Out of Production</h2>
        <p className="text-muted-foreground mb-4">
          Resfeber uses multiple layers to ensure Mockifyer never reaches production:
        </p>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>1. Environment Variable Inlining</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground mb-3">
                Expo inlines <code className="bg-muted px-1 rounded">process.env.EXPO_PUBLIC_*</code> at bundle time. Metro constant-folds the live ternary to <code className="bg-muted px-1 rounded">false</code>, eliminating replay code and fixtures:
              </p>
              <CodeBlock
                language="typescript"
                code={`export function isMockMode(): boolean {
  return process.env.EXPO_PUBLIC_SERVICE_MODE === 'live'
    ? false
    : config.serviceMode === 'mockifyer';
}`}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>2. devDependencies Only</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground mb-3">
                Mockifyer packages appear only under <code className="bg-muted px-1 rounded">devDependencies</code>, not <code className="bg-muted px-1 rounded">dependencies</code>:
              </p>
              <CodeBlock
                language="json"
                code={`"devDependencies": {
  "@sgedda/mockifyer-core": "^1.11.0",
  "@sgedda/mockifyer-fetch": "^1.9.0",
  // ... other dev dependencies
}`}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>3. Zero-Byte Verification</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground mb-3">
                On 7 Dec 2026, Sebastian verified the live <code className="bg-muted px-1 rounded">resfeber.app</code> bundle (3.5 MB of JS) by grepping for mockifyer strings:
              </p>
              <CodeBlock
                language="bash"
                code={`# Results from production bundle
COUNT 'mockifyer': 0
COUNT 'Mockifyer': 0
COUNT 'MOCKIFYER': 0
COUNT 'e2e-mock-key': 0
COUNT 'SCENARIO_FIXTURES': 0
COUNT 'recorded-assertions': 0
COUNT 'setupMockifyerForWeb': 0
COUNT 'failOnMissingMock': 0`}
              />
              <p className="text-sm text-muted-foreground mt-3">
                All hits: <strong>0</strong>. The build-time gating works.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      <section id="how-mocks-are-created">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Where These Mocks Came From</h2>
        <p className="text-muted-foreground mb-4">
          Before replaying mocks in tests, they were recorded from real API calls. Here's the record-then-replay workflow that powers Resfeber's E2E tests:
        </p>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="bg-primary text-primary-foreground rounded-full w-7 h-7 flex items-center justify-center text-sm font-bold">1</span>
                Record from Live APIs
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Run the app against real APIs with recording enabled. Each outbound request hits the live service and gets saved as a mock file. The dashboard Network view shows these calls with <strong>Source: Upstream</strong> (meaning live traffic), and Mockifyer writes them to disk.
              </p>
              <div className="bg-muted/50 p-3 rounded text-xs font-mono">
                <div className="text-muted-foreground mb-1"># Illustrative: dashboard during recording</div>
                <div className="text-green-600 dark:text-green-400">GET /api/weather → Source: Upstream, 200</div>
                <div className="text-green-600 dark:text-green-400">GET /v1/latest → Source: Upstream, 200</div>
                <div className="text-green-600 dark:text-green-400">GET /api/sights → Source: Upstream, 200</div>
                <div className="text-green-600 dark:text-green-400">GET /api/places → Source: Upstream, 200</div>
                <div className="text-green-600 dark:text-green-400">GET /discovery/v2/events.json → Source: Upstream, 200</div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="bg-primary text-primary-foreground rounded-full w-7 h-7 flex items-center justify-center text-sm font-bold">2</span>
                Saved as JSON Files
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Each recorded call is stored as a JSON file under the scenario folder. The file captures the full request (URL, method, headers) and response (status, headers, body), plus metadata like the timestamp when it was recorded. Mockifyer organizes files by hostname and path, appending a timestamp and request hash to each filename.
              </p>
              <div className="bg-muted/50 p-3 rounded">
                <p className="text-xs font-semibold mb-2 text-muted-foreground">Illustrative file tree for istanbul-rain scenario:</p>
                <div className="space-y-1 text-xs font-mono">
                  <div className="pl-2">📁 mock-data/scenarios/istanbul-rain/</div>
                  <div className="pl-6">📁 localhost/api/weather/</div>
                  <div className="pl-10 text-blue-600 dark:text-blue-400">📄 GET_2026-12-03_14-08-42_abc123def456.json</div>
                  <div className="pl-6">📁 api.frankfurter.dev/v1/latest/</div>
                  <div className="pl-10 text-blue-600 dark:text-blue-400">📄 GET_2026-12-03_14-09-15_def789abc123.json</div>
                  <div className="pl-6">📁 localhost/api/sights/</div>
                  <div className="pl-10 text-blue-600 dark:text-blue-400">📄 GET_2026-12-03_14-09-18_123abc456def.json</div>
                  <div className="pl-6">📁 app.ticketmaster.com/discovery/v2/events.json/</div>
                  <div className="pl-10 text-blue-600 dark:text-blue-400">📄 GET_2026-12-03_14-09-22_456def789abc.json</div>
                  <div className="pl-6 text-muted-foreground">... (additional endpoints)</div>
                </div>
                <p className="text-xs text-muted-foreground mt-2 italic">
                  Filename format: <code className="bg-muted px-1 rounded">{'{METHOD}'}_{'{dateStr}'}_{'{requestHash}'}.json</code> where dateStr is ISO timestamp with dashes/underscores and requestHash is a 12-character hex digest of the request key.
                </p>
              </div>
              <details className="mt-3">
                <summary className="text-xs font-semibold cursor-pointer text-primary hover:underline">
                  Example: Recorded mock file structure (click to expand)
                </summary>
                <CodeBlock
                  language="json"
                  code={`{
  "request": {
    "method": "GET",
    "url": "http://localhost:3000/api/weather?lat=41.0&lon=28.9",
    "headers": {
      "accept": "application/json"
    }
  },
  "response": {
    "status": 200,
    "headers": {
      "content-type": "application/json; charset=utf-8"
    },
    "body": {
      "temperature": "7°C",
      "condition": "Slight rain"
    }
  },
  "timestamp": "2026-12-03T14:08:42.123Z",
  "scenario": "istanbul-rain"
}`}
                />
                <p className="text-xs text-muted-foreground mt-2 italic">
                  This is an illustrative excerpt showing the top-level MockData shape. Real files include additional metadata (duration, sessionId, requestId, etc.) and may have request/response bodies as strings or objects depending on content type.
                </p>
              </details>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="bg-primary text-primary-foreground rounded-full w-7 h-7 flex items-center justify-center text-sm font-bold">3</span>
                Replay from Mocks
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Pick the scenario in the dashboard (or via URL parameter <code className="bg-muted px-1 rounded">?scenario=istanbul-rain</code>), and all matching requests return the saved response without hitting live APIs. The dashboard now shows <strong>Source: Mock</strong> for every intercepted call. The app renders the same data, offline and deterministically. Playwright tests assert against these known values.
              </p>
              <div className="bg-muted/50 p-3 rounded text-xs font-mono">
                <div className="text-muted-foreground mb-1"># Illustrative: dashboard during replay</div>
                <div className="text-sky-600 dark:text-sky-400">GET /api/weather → Source: Mock, 200</div>
                <div className="text-sky-600 dark:text-sky-400">GET /v1/latest → Source: Mock, 200</div>
                <div className="text-sky-600 dark:text-sky-400">GET /api/sights → Source: Mock, 200</div>
                <div className="text-sky-600 dark:text-sky-400">GET /api/places → Source: Mock, 200</div>
                <div className="text-sky-600 dark:text-sky-400">GET /discovery/v2/events.json → Source: Mock, 200</div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="mt-6 p-4 border border-primary/30 bg-primary/5 rounded-lg">
          <div className="flex items-start gap-3">
            <div className="bg-primary text-primary-foreground rounded-full w-8 h-8 flex items-center justify-center text-sm font-bold shrink-0 mt-0.5">
              ✓
            </div>
            <div>
              <p className="font-semibold text-sm mb-1">Record → Save → Replay</p>
              <p className="text-xs text-muted-foreground">
                This workflow means test fixtures are always grounded in real API responses, not hand-written JSON. When APIs change, re-record the scenario and tests start asserting the new shape.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section id="scenarios" className="mt-12">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">The 6 Scenarios</h2>
        <p className="text-muted-foreground mb-4">
          Each scenario represents a different app state or failure mode, recorded once and replayed in every test run. Screenshots show the Home, Money (converter), and Explore (Nearby) screens. Videos show the app alongside the Mockifyer dashboard Network tab, where each request row displays its <strong>Source</strong> (Mock = replayed from fixture):
        </p>
        
        <div className="p-4 border border-primary/20 bg-primary/5 rounded-md mb-6">
          <p className="text-sm text-muted-foreground">
            <strong>Note:</strong> Dashboard reporting from web builds requires <code className="bg-muted px-1 rounded">@sgedda/mockifyer-core</code> and <code className="bg-muted px-1 rounded">@sgedda/mockifyer-fetch</code> with the browser network-log fix (merged as PR #603, release pending), configured via <code className="bg-muted px-1 rounded">config.networkLog.dashboardBaseUrl</code>.
          </p>
        </div>

        <div className="space-y-8">
          <Card>
            <CardHeader>
              <CardTitle>istanbul-rain</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Istanbul on a rainy day: 7°C, Slight rain. Wikipedia sights include Hagia Sophia, Blue Mosque, and Basilica Cistern. Exchange rates show TRY→SEK from ECB, Dec 2, 2026.
              </p>
              <div className="grid md:grid-cols-3 gap-4">
                <ImageLightbox
                  src="/images/guides/resfeber/home-istanbul-rain.png"
                  alt="Istanbul scenario Home screen showing 7°C Slight rain weather and Wikipedia sights"
                  className="rounded border border-border"
                />
                <ImageLightbox
                  src="/images/guides/resfeber/money-istanbul-rain.png"
                  alt="Istanbul scenario Money converter showing TRY to SEK exchange rate"
                  className="rounded border border-border"
                />
                <ImageLightbox
                  src="/images/guides/resfeber/explore-istanbul-rain.png"
                  alt="Istanbul scenario Explore Nearby showing Karaköy Lokanta 220m away"
                  className="rounded border border-border"
                />
              </div>
              <div className="mt-4">
                <div className="mb-2 p-2 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 rounded text-xs">
                  <span className="font-semibold text-sky-900 dark:text-sky-100">📹 Two-part record-then-replay workflow</span>
                  <span className="text-sky-700 dark:text-sky-300 ml-2">— Watch the transition from live APIs to mocked responses</span>
                </div>
                <video
                  controls
                  muted
                  loop
                  playsInline
                  preload="none"
                  poster="/images/guides/resfeber/istanbul-record-replay_rr01-poster.png"
                  className="w-full rounded border border-border"
                >
                  <source src="/images/guides/resfeber/istanbul-record-replay_rr01.webm" type="video/webm" />
                  <source src="/images/guides/resfeber/istanbul-record-replay_rr01.mp4" type="video/mp4" />
                  Your browser does not support the video tag.
                </video>
                <p className="text-xs text-muted-foreground mt-2">
                  <strong>Part 1: Recording from live APIs (0–19.1s)</strong> — The app loads Istanbul while the dashboard Network view shows 5 requests arriving with <strong>Source: Upstream</strong> (live traffic): /api/weather, Frankfurter /v1/latest, /api/sights, Geoapify /v2/places, and Ticketmaster /discovery/v2/events.json.
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  <strong>Part 2: Replaying from mocks (19.1–41.3s)</strong> — The scenario switches to istanbul-rain and reloads. The same 5 requests now show <strong>Source: Mock</strong>, replaying from the saved fixtures. Note: live values (like temperature) differ slightly from the curated istanbul-rain fixtures, and this clip shows the record/replay sources in the dashboard, not the fixture files being written to disk.
                </p>
                <div className="mt-3 flex justify-center">
                  <ImageLightbox
                    src="/images/guides/resfeber/istanbul-record-replay_rr01-part2.png"
                    alt="Part 2: Dashboard showing Source: Mock for all 5 requests during replay"
                    className="rounded border border-border max-w-[600px]"
                  />
                </div>
                <p className="text-xs text-muted-foreground text-center mt-2 italic">
                  Part 2 snapshot: All rows now show Source: Mock 200 during replay
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>kl-arrival</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Kuala Lumpur arrival: 28°C, Overcast. Wikipedia sights include National Mosque of Malaysia, Independence Square, and Islamic Arts Museum Malaysia. MYR→SEK converter.
              </p>
              <div className="grid md:grid-cols-3 gap-4">
                <ImageLightbox
                  src="/images/guides/resfeber/home-kl-arrival.png"
                  alt="Kuala Lumpur scenario Home screen showing 28°C Overcast weather"
                  className="rounded border border-border"
                />
                <ImageLightbox
                  src="/images/guides/resfeber/money-kl-arrival.png"
                  alt="Kuala Lumpur scenario Money converter showing MYR to SEK exchange rate"
                  className="rounded border border-border"
                />
                <ImageLightbox
                  src="/images/guides/resfeber/explore-kl-arrival.png"
                  alt="Kuala Lumpur scenario Explore Nearby showing Jalan Alor Stall 180m away"
                  className="rounded border border-border"
                />
              </div>
              <div className="mt-4">
                <video
                  controls
                  preload="none"
                  playsInline
                  className="w-full rounded border border-border"
                >
                  <source src="/images/guides/resfeber/kl-arrival_b610.mp4" type="video/mp4" />
                  Your browser does not support the video tag.
                </video>
                <p className="text-xs text-muted-foreground text-center mt-2">
                  31-second side-by-side: app navigates Home → Money → Explore while dashboard shows each mock API request as it happens. All rows show <strong>Source: Mock</strong>.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>weather-down</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Simulates weather API failure: "Couldn't load weather." message on Home. Wikipedia sights still load (Hagia Sophia, Blue Mosque), and currency converter works (TRY→SEK). Explore Nearby shows "No places found" because this scenario has no Geoapify fixtures.
              </p>
              <div className="flex justify-center">
                <ImageLightbox
                  src="/images/guides/resfeber/home-weather-down.png"
                  alt="Weather-down scenario showing error message on Home screen"
                  className="rounded border border-border max-w-[390px]"
                />
              </div>
              <div className="mt-4">
                <video
                  controls
                  preload="none"
                  playsInline
                  className="w-full rounded border border-border"
                >
                  <source src="/images/guides/resfeber/weather-down_50ca.mp4" type="video/mp4" />
                  Your browser does not support the video tag.
                </video>
                <p className="text-xs text-muted-foreground text-center mt-2">
                  26-second side-by-side: weather API returns error while other requests succeed. Dashboard rows show <strong>Source: Mock</strong> for successful calls and error state for the weather failure (also replayed from the recorded fixture).
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>rates-down</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Simulates Frankfurter API (exchange rates) returning 503. Home shows currency error "Couldn't load today's rate." Money converter displays "Unable to load exchange rates." Wikipedia sights still work. Explore Nearby shows "No places found."
              </p>
              <div className="flex justify-center">
                <ImageLightbox
                  src="/images/guides/resfeber/home-rates-down.png"
                  alt="Rates-down scenario showing currency error on Home screen"
                  className="rounded border border-border max-w-[390px]"
                />
              </div>
              <div className="mt-4">
                <video
                  controls
                  preload="none"
                  playsInline
                  className="w-full rounded border border-border"
                >
                  <source src="/images/guides/resfeber/rates-down_a9f3.mp4" type="video/mp4" />
                  Your browser does not support the video tag.
                </video>
                <p className="text-xs text-muted-foreground text-center mt-2">
                  29-second side-by-side: Frankfurter row shows 503 error in dashboard (<strong>Source: Mock</strong>, with recorded error response) while weather and Wikipedia requests succeed with their mocks.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>slow-sights</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Wikipedia sights delayed by 20 seconds to test loading states. Home shows sights error "Couldn't load sights right now" after the timeout. Weather and currency data load normally (7°C, TRY→SEK). This scenario's Playwright test has a 180-second timeout instead of the standard 120 seconds, and takes about 19 seconds to complete.
              </p>
              <div className="mt-4">
                <video
                  controls
                  preload="none"
                  playsInline
                  className="w-full rounded border border-border"
                >
                  <source src="/images/guides/resfeber/slow-sights_87c2.mp4" type="video/mp4" />
                  Your browser does not support the video tag.
                </video>
                <p className="text-xs text-muted-foreground text-center mt-2">
                  40-second side-by-side: weather and currency rows appear immediately in dashboard (<strong>Source: Mock</strong>); Wikipedia row arrives ~20 seconds later after the forced delay (also <strong>Source: Mock</strong>, but with artificial latency applied to the saved fixture).
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>events-empty</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Lisbon scenario with normal weather (10°C, Partly cloudy) and Wikipedia sights (Ascensor da Glória, Avenida da Liberdade), but Ticketmaster returns no events. Explore Nearby shows "Time Out Market" at Cais do Sodré, plus the "No events nearby tonight" empty state. This tests the UI's handling of empty arrays from otherwise-healthy APIs.
              </p>
              <div className="mt-4">
                <video
                  controls
                  preload="none"
                  playsInline
                  className="w-full rounded border border-border"
                >
                  <source src="/images/guides/resfeber/events-empty_c7b3.mp4" type="video/mp4" />
                  Your browser does not support the video tag.
                </video>
                <p className="text-xs text-muted-foreground text-center mt-2">
                  31-second side-by-side: dashboard shows successful 200 responses for all requests (<strong>Source: Mock</strong>); app correctly displays empty events state from the recorded fixture.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      <section id="see-it-in-the-dashboard" className="mt-12">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">See it in the dashboard</h2>
        <p className="text-muted-foreground mb-4">
          Side-by-side clips of the Resfeber Expo web build (left) and Mockifyer dashboard (right).
          Upstream values shown here come from recorded fixtures and passthrough mocks — not live
          keyed APIs in these runs. These continue the record-then-replay workflow above.
        </p>

        <div className="space-y-8">
          <Card>
            <CardHeader>
              <CardTitle>Tracing and hops</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                With Cloudflare Pages middleware (<a href="https://github.com/sgedda/mockifyer/pull/615" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">PR #615</a>),
                the Pages Function&apos;s Open-Meteo call shows up as a <strong>child hop</strong> of the
                browser&apos;s <code className="bg-muted px-1 rounded">/api/weather</code> request. The function
                hop is mocked while <code className="bg-muted px-1 rounded">/api/weather</code> itself passes
                through (lower-hop mocking). The clip walks Trace, Waterfall, Gantt, Journey, and Hops.
              </p>
              <video
                controls
                muted
                loop
                playsInline
                preload="none"
                poster="/images/guides/resfeber/istanbul-trace-hops-615_8410-poster.png"
                className="w-full rounded border border-border"
              >
                <source src="/images/guides/resfeber/istanbul-trace-hops-615_8410.webm" type="video/webm" />
                <source src="/images/guides/resfeber/istanbul-trace-hops-615_8410.mp4" type="video/mp4" />
                Your browser does not support the video tag.
              </video>
              <p className="text-xs text-muted-foreground mt-2">
                Browser <code className="bg-muted px-1 rounded">/api/weather</code> is <strong>Upstream</strong> (hits the Pages Function);
                the function&apos;s open-meteo call is a linked child hop served as <strong>Mock</strong>. The Hops page
                stays empty here — it currently lists proxy-recorded chains, not SDK/worker event chains.
              </p>
              <div className="mt-3 flex justify-center">
                <ImageLightbox
                  src="/images/guides/resfeber/istanbul-trace-hops-615_8410-waterfall.png"
                  alt="Dashboard Waterfall view with browser /api/weather parent and mocked open-meteo child hop"
                  className="rounded border border-border max-w-[600px]"
                />
              </div>
              <p className="text-xs text-muted-foreground text-center mt-2 italic">
                Waterfall / Gantt: the parent browser bar may draw after its child when the browser emitter omits duration
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Flip and edit a mock</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Flip Frankfurter <code className="bg-muted px-1 rounded">/v1/latest</code> from Upstream to Replay,
                then edit <code className="bg-muted px-1 rounded">rates.TRY</code> so the converter shows{' '}
                <strong>100 TRY = 50.00 SEK</strong>. Also shows the Mocks tree and Form Editor.
              </p>
              <video
                controls
                muted
                loop
                playsInline
                preload="none"
                poster="/images/guides/resfeber/istanbul-flip-edit_ca49-poster.png"
                className="w-full rounded border border-border"
              >
                <source src="/images/guides/resfeber/istanbul-flip-edit_ca49.webm" type="video/webm" />
                <source src="/images/guides/resfeber/istanbul-flip-edit_ca49.mp4" type="video/mp4" />
                Your browser does not support the video tag.
              </video>
              <p className="text-xs text-muted-foreground mt-2">
                After the flip, the app still shows the recently recorded live rate until the edit — flipping to Mock
                replays the stored body, it does not invent a new value. Needs the dashboard proxy (sqlite/redis), not
                the filesystem provider alone.
              </p>
              <div className="mt-3 flex justify-center">
                <ImageLightbox
                  src="/images/guides/resfeber/istanbul-flip-edit_ca49-editor.png"
                  alt="Mocks Form Editor with rates.TRY edited to 2 so 100 TRY equals 50 SEK"
                  className="rounded border border-border max-w-[600px]"
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Override and debug a value</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Override one field on a passthrough weather response (<code className="bg-muted px-1 rounded">current.temperatureC</code> → 34)
                while the row stays <strong>Upstream</strong>, then walk through <code className="bg-muted px-1 rounded">explain-value</code>.
              </p>
              <video
                controls
                muted
                loop
                playsInline
                preload="none"
                poster="/images/guides/resfeber/istanbul-override-debug_284f-poster.png"
                className="w-full rounded border border-border"
              >
                <source src="/images/guides/resfeber/istanbul-override-debug_284f.webm" type="video/webm" />
                <source src="/images/guides/resfeber/istanbul-override-debug_284f.mp4" type="video/mp4" />
                Your browser does not support the video tag.
              </video>
              <p className="text-xs text-muted-foreground mt-2">
                The dashboard UI does not call <code className="bg-muted px-1 rounded">explain-value</code> itself — the
                JSON in the clip is the API response, pretty-printed in a tab for the walkthrough. Lookup by requestId
                can miss passthrough mocks (&quot;Mock file not found&quot;); lookup by path finds the{' '}
                <code className="bg-muted px-1 rounded">field_override</code> with <code className="bg-muted px-1 rounded">effectiveValue: 34</code>.
              </p>
              <div className="mt-3 flex justify-center">
                <ImageLightbox
                  src="/images/guides/resfeber/istanbul-override-debug_284f-override.png"
                  alt="Overrides page forcing temperatureC to 34 on a Live API / passthrough weather mock"
                  className="rounded border border-border max-w-[600px]"
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Scenarios</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Switch the header Scenario picker across showcase scenarios (with lane global fallback so the app
                lane follows the picker): rain, weather-down (503), and rates-down (503). Zero live upstream calls
                in these scenarios (<code className="bg-muted px-1 rounded">allowUpstream: false</code>).
              </p>
              <video
                controls
                muted
                loop
                playsInline
                preload="none"
                poster="/images/guides/resfeber/istanbul-scenarios_9a01-poster.png"
                className="w-full rounded border border-border"
              >
                <source src="/images/guides/resfeber/istanbul-scenarios_9a01.webm" type="video/webm" />
                <source src="/images/guides/resfeber/istanbul-scenarios_9a01.mp4" type="video/mp4" />
                Your browser does not support the video tag.
              </video>
              <p className="text-xs text-muted-foreground mt-2">
                The app pane is blank for the first few seconds while lane fallback is toggled. The weather-down
                segment is longer because the app waits on its own retry/timeout. Values are curated showcase fixtures,
                not a live Istanbul day.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Date control</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Date overrides shift forecast day labels relative to &quot;today&quot;, then Date Config pins a fixed
                dashboard date (<code className="bg-muted px-1 rounded">2027-01-01</code>) so the forecast week moves again.
              </p>
              <video
                controls
                muted
                loop
                playsInline
                preload="none"
                poster="/images/guides/resfeber/istanbul-date_94ae-poster.png"
                className="w-full rounded border border-border"
              >
                <source src="/images/guides/resfeber/istanbul-date_94ae.webm" type="video/webm" />
                <source src="/images/guides/resfeber/istanbul-date_94ae.mp4" type="video/mp4" />
                Your browser does not support the video tag.
              </video>
              <p className="text-xs text-muted-foreground mt-2">
                Date Config does not reach the browser&apos;s own <code className="bg-muted px-1 rounded">Date</code> —
                only date-overridden response fields move through the proxy. Local/home clock UI in the app still
                shows real time.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      <section id="recorded-assertions">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Recorded Assertions</h2>
        <p className="text-muted-foreground mb-4">
          Resfeber locks real recorded values in <code className="bg-muted px-1 rounded">mock-data/scenarios/recorded-assertions.json</code>. These assertions ensure tests fail if the APIs change:
        </p>

        <CodeBlock
          language="json"
          code={`{
  "recordedAt": "2026-12-03T11:08:10.423Z",
  "istanbul-rain": {
    "weatherTemp": "7°C",
    "weatherLabel": "Slight rain"
  },
  "kl-arrival": {
    "weatherTemp": "28°C",
    "weatherLabel": "Overcast"
  },
  "weather-down": {
    "weatherError": "Couldn't load weather."
  },
  "slow-sights": {
    "weatherTemp": "7°C",
    "sightsErrorOrEmpty": "Couldn't load sights right now"
  },
  "rates-down": {
    "weatherTemp": "7°C",
    "currencyError": "Couldn't load today's rate"
  },
  "events-empty": {
    "weatherTemp": "10°C",
    "eventsEmpty": "No events nearby tonight"
  }
}`}
        />

        <p className="text-sm text-muted-foreground mt-4">
          Playwright tests assert these exact strings. If Open-Meteo changes its temperature format or Ticketmaster's empty-state message changes, the tests fail and the team re-records.
        </p>
      </section>

      <section id="playwright-tests">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Playwright E2E Tests</h2>
        <p className="text-muted-foreground mb-4">
          Resfeber runs 12 Playwright tests (6 scenarios + 6 guide-clip walkthroughs) against the Expo web build. Each test opens the scenario via URL query parameter (<code className="bg-muted px-1 rounded">?scenario=istanbul-rain</code>) and asserts the recorded values:
        </p>

        <div className="mb-6">
          <div className="mb-2 p-2 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 rounded text-xs">
            <span className="font-semibold text-sky-900 dark:text-sky-100">📹 12/12 passed — replay only</span>
            <span className="text-sky-700 dark:text-sky-300 ml-2">— mock-mode web export, no keyed API hosts contacted</span>
          </div>
          <video
            controls
            muted
            loop
            playsInline
            preload="none"
            poster="/images/guides/resfeber/playwright-e2e-mocks_79c0-poster.png"
            className="w-full rounded border border-border"
          >
            <source src="/images/guides/resfeber/playwright-e2e-mocks_79c0.webm" type="video/webm" />
            <source src="/images/guides/resfeber/playwright-e2e-mocks_79c0.mp4" type="video/mp4" />
            Your browser does not support the video tag.
          </video>
          <p className="text-xs text-muted-foreground mt-2">
            Build + Playwright terminal segments are a real asciinema recording replayed at <strong>10× speed</strong> (labelled in the overlay);
            the HTML report pan is real time. Suite asserts on the app UI against Mockifyer fixtures — no dashboard in this clip.
            A deny-by-default proxy blocked Wikimedia image CDNs only; keyed API hosts contacted: none.
          </p>
        </div>

        <CodeBlock
          language="typescript"
          code={`for (const scenario of MOCKIFYER_SCENARIOS) {
  const asserts = SCENARIO_ASSERTIONS[scenario];

  test(\`scenario \${scenario}\`, async ({ page }) => {
    test.setTimeout(scenario === 'slow-sights' ? 180_000 : 120_000);
    await openScenario(page, scenario);

    // —— Home ——
    if (asserts.weatherError) {
      await expect(page.getByTestId('weather-error')).toContainText(
        /Couldn.?t load weather/i,
        { timeout: 30_000 }
      );
    } else if (asserts.weatherTemp) {
      await expect(page.getByTestId('weather-temp')).toHaveText(
        asserts.weatherTemp,
        { timeout: 30_000 }
      );
      if (asserts.weatherLabel) {
        await expect(page.getByTestId('weather-label')).toContainText(
          asserts.weatherLabel
        );
      }
    }

    if (asserts.currencyError) {
      await expect(page.getByTestId('home-currency-error')).toContainText(
        asserts.currencyError,
        { timeout: 30_000 }
      );
    } else if (asserts.currencyRateSnippet) {
      await expect(page.getByTestId('home-currency-rate')).toContainText(
        asserts.currencyRateSnippet,
        { timeout: 30_000 }
      );
    }

    await shot(page, scenario, 'home');

    // —— Money ——
    await goPath(page, '/money/converter', scenario);

    if (asserts.currencyError) {
      await expect(page.getByTestId('money-converter-error')).toBeVisible({
        timeout: 20_000,
      });
    } else {
      await expect(page.getByTestId('money-converter-input')).toBeVisible({
        timeout: 20_000,
      });
    }
    await shot(page, scenario, 'money');

    // —— Explore / Nearby ——
    await goPath(page, '/explore/nearby', scenario);
    await expect(page.getByTestId('nearby-screen')).toBeVisible({
      timeout: 30_000,
    });

    if (asserts.nearbyPlaceName) {
      await expect(page.getByText(asserts.nearbyPlaceName)).toBeVisible();
    }

    if (asserts.eventsEmpty) {
      await expect(page.getByTestId('events-empty')).toContainText(
        asserts.eventsEmpty,
        { timeout: 30_000 }
      );
    }

    await shot(page, scenario, 'explore');
  });
}`}
        />
      </section>

      <section id="nightly-runs">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Nightly Test Runs</h2>
        <p className="text-muted-foreground mb-4">
          Resfeber runs a nightly Playwright suite locally (not in GitHub Actions) at about 04:00 Stockholm time. The harness:
        </p>

        <div className="space-y-3 mb-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>Checks out the latest verified production main</div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>Builds a mock-mode Expo web export with <code className="bg-muted px-1 rounded">EXPO_PUBLIC_SERVICE_MODE=mockifyer</code></div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>Verifies the export contains "mockifyer" string hits (not a live build)</div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>Serves the export through a deny-by-default proxy to catch any live API calls</div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>Runs the 12 Playwright tests in about 160 seconds</div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>Logs blocked external requests (45 Wikimedia image requests are allowed, keyed APIs are not)</div>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TestTube className="h-5 w-5" />
              7 Dec 2026 Run Results
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 text-sm">
              <div className="grid grid-cols-[2fr,1fr] gap-2 pb-2 border-b border-border font-semibold">
                <div>Test</div>
                <div className="text-right">Duration</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr] gap-2 text-xs">
                <div>scenario istanbul-rain</div>
                <div className="text-right">3.95 s</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr] gap-2 text-xs">
                <div>scenario kl-arrival</div>
                <div className="text-right">4.41 s</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr] gap-2 text-xs">
                <div>scenario weather-down</div>
                <div className="text-right">5.24 s</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr] gap-2 text-xs">
                <div>scenario slow-sights</div>
                <div className="text-right">18.96 s</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr] gap-2 text-xs">
                <div>scenario rates-down</div>
                <div className="text-right">6.16 s</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr] gap-2 text-xs">
                <div>scenario events-empty</div>
                <div className="text-right">4.46 s</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr] gap-2 pt-2 border-t border-border font-semibold">
                <div>Total (12 tests)</div>
                <div className="text-right">160 s</div>
              </div>
              <div className="grid grid-cols-[2fr,1fr] gap-2 font-semibold text-primary">
                <div>Result</div>
                <div className="text-right">12/12 passed</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <p className="text-sm text-muted-foreground mt-4">
          The proxy logged 45 blocked requests to Wikimedia image CDNs (<code className="bg-muted px-1 rounded">thumb.wikimedia.org</code>, <code className="bg-muted px-1 rounded">upload.wikimedia.org</code>). These are non-keyed Wikipedia images loaded via <code className="bg-muted px-1 rounded">&lt;img&gt;</code> tags, not fetch calls, so they're not mocked. Zero keyed API hosts were contacted.
        </p>
      </section>

      <section id="maestro-flows">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Maestro Flows (Not Yet Verified)</h2>
        <p className="text-muted-foreground mb-4">
          Resfeber includes 6 Maestro flow files (one per scenario) in <code className="bg-muted px-1 rounded">maestro/flows/</code>.
          They are <strong>source-only for now</strong>: there is no recorded Maestro run on this guide because Resfeber
          has no Android build yet and no emulator runner wired up. Only the Expo web build has been verified with Playwright.
        </p>

        <ul className="list-disc list-inside space-y-2 text-muted-foreground mb-4">
          <li>istanbul-rain.yaml</li>
          <li>kl-arrival.yaml</li>
          <li>weather-down.yaml</li>
          <li>rates-down.yaml</li>
          <li>slow-sights.yaml</li>
          <li>events-empty.yaml</li>
        </ul>

        <div className="p-4 border border-amber-500/50 bg-amber-500/10 rounded-md">
          <p className="text-sm text-amber-900 dark:text-amber-200">
            <strong>Note:</strong> Do not treat these YAML files as a passing native suite. A Maestro clip will need a
            mockifyer-mode APK (or equivalent) plus a host that can run an Android emulator. Until then, the Playwright
            clip above is the E2E-with-mocks story.
          </p>
        </div>
      </section>

      <section id="package-gaps">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Package Gaps Found During Migration</h2>
        <p className="text-muted-foreground mb-4">
          Real-world migration of Resfeber revealed several gaps in Mockifyer's web support. These are being addressed in <a href="https://github.com/sgedda/mockifyer/pull/601" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">PR #601</a>:
        </p>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="h-5 w-5" />
              Known Limitations
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li className="flex items-start gap-2">
                <span className="text-primary">•</span>
                <div>
                  <code className="bg-muted px-1 rounded">ignoreQueryParams</code> option is typed but not implemented in the memory provider
                </div>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-primary">•</span>
                <div>
                  <code className="bg-muted px-1 rounded">AbortSignal</code> is ignored by the patched fetch (cancellation doesn't abort in-flight mock lookups)
                </div>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-primary">•</span>
                <div>
                  Similar matching (fuzzy fixture lookup ignoring query params) requires manual URL normalization in app code
                </div>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-primary">•</span>
                <div>
                  Origin-bound API keys: Resfeber's backend proxies (<code className="bg-muted px-1 rounded">/api/places</code>, <code className="bg-muted px-1 rounded">/api/events</code>) append keys server-side, but fixture URLs still vary by key presence
                </div>
              </li>
            </ul>
          </CardContent>
        </Card>

        <p className="text-sm text-muted-foreground mt-4">
          Resfeber works around these by normalizing URLs in <code className="bg-muted px-1 rounded">src/lib/mock-bootstrap.ts</code>. Future versions of Mockifyer will handle these cases natively.
        </p>
      </section>

      <section id="observed-atlas" className="space-y-4">
        <div className="inline-flex items-center gap-2 text-sm font-medium text-primary">
          <Map className="h-4 w-4" aria-hidden="true" />
          Mockifyer Atlas
        </div>
        <h2 className="text-3xl font-semibold tracking-tight">Observed architecture map</h2>
        <p className="text-muted-foreground">
          The hosted Resfeber Atlas at{' '}
          <a href={RESFEBER_ATLAS_HREF} className="text-primary hover:underline font-medium">
            /atlas/resfeber/
          </a>{' '}
          is built from {RESFEBER_ATLAS_SHOWCASE.totalRequests} observed network events across{' '}
          {RESFEBER_ATLAS_SHOWCASE.scenarios} scenarios ({RESFEBER_ATLAS_SHOWCASE.rootRequests} browser
          roots and {RESFEBER_ATLAS_SHOWCASE.hops} function-to-upstream hops). Every hop is linked via{' '}
          <code className="bg-muted px-1 rounded">parentRequestId</code> — none inferred. Upstream
          responses were replayed from scrubbed fixtures (mock hits), so durations are replay timings,
          not real latency. The weather-down 503 body is a synthetic edited fixture.
        </p>
        <a
          href={RESFEBER_ATLAS_HREF}
          className="block rounded-xl border border-border bg-card overflow-hidden shadow-sm hover:border-primary/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          aria-label="Open the interactive Resfeber Atlas"
        >
          <img
            src="/atlas/resfeber/preview.jpg"
            alt="Resfeber Atlas overview: 11 observed endpoints, 258 requests, and a system diagram of browser to /api to upstream hops"
            width={1600}
            height={617}
            loading="lazy"
            decoding="async"
            className="w-full h-auto"
          />
        </a>
        <a href={RESFEBER_ATLAS_HREF} className="inline-flex">
          <Button className="group">
            Open Resfeber Atlas
            <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-1" />
          </Button>
        </a>
      </section>

      <section id="takeaways">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Takeaways</h2>
        <p className="text-muted-foreground mb-4">
          Resfeber shows how Mockifyer is used to develop and test a real travel app against recorded third-party APIs:
        </p>

        <div className="space-y-3">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <strong>Record once, replay forever.</strong> Fixtures from 3 Dec 2026 still pass on 7 Dec 2026 because dates and values are locked.
            </div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <strong>Test failure modes.</strong> weather-down, rates-down, and slow-sights scenarios prove the app handles errors gracefully.
            </div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <strong>Build-time safety.</strong> Multiple layers (devDependencies, inlined env checks, Metro constant-folding) keep Mockifyer out of production.
            </div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <strong>Nightly verification.</strong> Automated Playwright runs catch regressions without manual intervention.
            </div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <strong>Works with Expo web.</strong> The same fixtures replay in the browser with <code className="bg-muted px-1 rounded">@sgedda/mockifyer-fetch/web</code>.
            </div>
          </div>
        </div>
      </section>

      <section className="border-t border-border pt-10">
        <p className="text-muted-foreground mb-4">Looking for more testing patterns?</p>
        <div className="flex flex-wrap gap-3">
          <Link to="/guides/mockifyer-vs-playwright">
            <Button variant="outline">Mockifyer vs Playwright only</Button>
          </Link>
          <Link to="/e2e-tutorial">
            <Button variant="outline">WanderWeird E2E Tutorial</Button>
          </Link>
          <Link to="/guides/stable-react-native-e2e">
            <Button variant="outline">Stable React Native E2E</Button>
          </Link>
          <Link to="/guides/mock-at-the-network-edge">
            <Button variant="outline">Mock at the Network Edge</Button>
          </Link>
        </div>
      </section>
    </div>
  )
}
