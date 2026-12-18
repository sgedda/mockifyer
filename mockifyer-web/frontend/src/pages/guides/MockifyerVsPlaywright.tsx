import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  Info,
} from 'lucide-react'
import CodeBlock from '@/components/CodeBlock'

const TOC = [
  { href: '#run', label: 'The comparison run' },
  { href: '#overview', label: 'Overview' },
  { href: '#switching', label: '1. Live scenario switching' },
  { href: '#native', label: '2. Native React Native and Maestro' },
  { href: '#server', label: '3. Server-side and multi-service' },
  { href: '#world', label: '4. One coherent world' },
  { href: '#mixing', label: '5. Mixing real and mock data' },
  { href: '#debugging', label: '6. Debugging' },
  { href: '#reuse', label: '7. Reuse across dev, demos, e2e and QA' },
  { href: '#bugs', label: '8. Finding bugs' },
  { href: '#playwright', label: '9. Where Playwright alone is enough or better' },
  { href: '#which', label: '10. When to use which' },
] as const

const overviewRows: string[][] = [
  [
    'Switch scenarios live in the running app',
    'Yes. Pick a scenario on the dashboard lane or in the in-app dev menu; the running app follows without a reload.',
    'No. Setup is code in each test. In the run, a location change only took effect after a reload.',
  ],
  [
    'Native React Native and Maestro',
    'Patches global fetch inside the React Native app; Maestro can launch with a lane or scenario.',
    'Browser only. page.route, page.clock and geolocation exist only in a Playwright-controlled browser.',
  ],
  [
    'Server-side and multi-service calls',
    'Services and Cloudflare Pages Functions can run Mockifyer too, with hops linked by request ids.',
    'page.route only sees requests from the browser. A service worker can bypass it.',
  ],
  [
    'One world: date, time zone, location, data',
    'A scenario bundles its date config, location stub and data.',
    'page.clock moves only the browser clock; live APIs keep the real date.',
  ],
  [
    'Mix real and mock data',
    'Recording is selective: request stubs keep calling the live API until a mock is activated.',
    'Easy per endpoint with page.route; unrouted requests go to the network.',
  ],
  [
    'Debugging',
    'Dashboard Network view and Hops, traces across services, Atlas from traffic or HAR.',
    'Trace viewer, HTML report, HAR recording and UI mode. Strong for failed test runs.',
  ],
  [
    'Reuse across dev, demos, e2e and QA',
    'The same scenario files serve all of them; switching needs no code.',
    'Setup lives in test code and only runs inside Playwright.',
  ],
  [
    'Scripted assertions in CI',
    'Works alongside Playwright or Maestro.',
    'Built for this: assertions, retries, reports.',
  ],
  [
    'Extra setup',
    'A library in the app, scenario files, and usually a dashboard.',
    'None beyond Playwright itself.',
  ],
]

const runRows: string[][] = [
  [
    'nye-istanbul, kl-arrival, ramadan-kl, jetlag-lisbon',
    'Matched Mockifyer: greeting, season and local time follow page.clock and geolocation.',
  ],
  ['default, live-hero', 'Matched: one endpoint routed, the rest live.'],
  ['reordered-home', 'Worked, but needed a reload to pick up the new layout.'],
  [
    'weather-down, rates-down, slow-sights, istanbul-rain',
    'Worked with page.route (errors, 8 s delay then pass-through, fixture).',
  ],
  [
    'midsummer-stockholm',
    'Partly. The hero was right, but the live weather strip stayed on the real December dates, not 25 Jun 2027.',
  ],
  [
    'events-empty',
    'Partly. Emptying /api/events alone left nearby places; a variant that also emptied /api/places passed.',
  ],
  [
    'Date shift: four scenarios back to back, no reload',
    'Failed. The clock changed live, but the city stayed Istanbul.',
  ],
  [
    'Routed ip-location switch Lisbon to Istanbul, no reload',
    'Failed. The new city appeared only after page.reload().',
  ],
]

const bugRows: string[][] = [
  [
    'Slow sights',
    "A slow sights response; the scenario delay was set to 8 s to fit the app's intended 12 s fetch timeout and 15 s spinner cap.",
  ],
  ['Jetlag clock', 'The local-time card drifted off the simulated clock.'],
  ['"Real data" badge', 'The badge did not reliably show when the app was on real data.'],
  [
    'Stale time-zone badge',
    'After switching scenarios, the badge could keep the previous time zone.',
  ],
]

const guideRows: string[][] = [
  [
    'Scripted checks of a web app in CI',
    'Playwright alone',
    'Assertions, retries, traces and reports are built in, with no extra dependency.',
  ],
  [
    'One-off error, delay or empty-state injection in a browser test',
    'Playwright alone',
    'page.route with fulfill or continue is short and explicit.',
  ],
  [
    'Date or location set once at startup in a browser test',
    'Playwright alone',
    'page.clock and geolocation matched Mockifyer for these cases in the run.',
  ],
  [
    'Native React Native app on a simulator or device',
    'Mockifyer + Maestro',
    'Playwright does not drive native apps.',
  ],
  [
    'Switching scenarios live, back and forth, while watching the app',
    'Mockifyer',
    'Playwright could not change location mid-session without a reload.',
  ],
  [
    'Backend or gateway calls to upstream APIs',
    'Mockifyer',
    'page.route does not see server-side traffic.',
  ],
  [
    'Data that must match a simulated date',
    'Mockifyer',
    'Live APIs return data for the real date.',
  ],
  [
    "Demos, manual exploration, QA by people who don't write tests",
    'Mockifyer',
    'Scenarios are data picked from a dashboard or dev menu.',
  ],
  [
    'Seeing how requests flow across services',
    'Mockifyer (Atlas, Network view)',
    "Playwright's trace shows browser-side activity of one test run.",
  ],
  [
    'Full e2e suite with realistic worlds',
    'Both',
    'Playwright or Maestro drives and asserts; Mockifyer sets the scenario.',
  ],
]

const PLAYWRIGHT_STARTUP = `// Playwright only: nye-istanbul at startup
test.use({ ...PLACES.istanbul, ...GPS });
await page.clock.setFixedTime(new Date('2026-12-31T18:30:00Z'));
await openApp(page);
await expect(tid(page, 'home-hero-season'))
  .toHaveText("Winter · New Year's Eve");`

const PLAYWRIGHT_MID_SESSION = `// Playwright only: mid-session switch
await page.clock.setFixedTime(new Date(iso));
await page.context().setGeolocation(PLACES[place].geolocation);
// Result: time changed, city stayed Istanbul
// until the page was reloaded.`

function ComparisonTable({
  columns,
  rows,
}: {
  columns: string[]
  rows: string[][]
}) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b bg-muted/40">
            {columns.map((column) => (
              <th key={column} className="text-left p-3 font-semibold align-top">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.join('|')} className="border-b last:border-0 hover:bg-accent/40">
              {row.map((cell, index) => (
                <td
                  key={`${cell}-${index}`}
                  className={`p-3 align-top text-muted-foreground ${
                    index === 0 ? 'font-medium text-foreground' : ''
                  } ${index === 1 && columns.length === 3 ? 'bg-primary/5' : ''}`}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ScenarioResultDiagram() {
  return (
    <div className="grid gap-4 md:grid-cols-2" aria-label="Comparison run outcome sketches">
      <Card className="border-amber-500/40 bg-amber-500/5">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Playwright-only date shift (no reload)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <div className="rounded-md border border-border bg-background p-4 font-mono text-xs leading-relaxed">
            <div className="text-foreground font-semibold">Istanbul, TR</div>
            <div>Clock: moved with page.clock</div>
            <div>City: still Istanbul after 3 switches</div>
            <div className="text-amber-700 dark:text-amber-300 mt-2">
              Summer + &quot;İyi günler&quot; (city and greeting out of sync)
            </div>
          </div>
          <p>
            After three scenario switches without a reload, the clock moved on, but the city stayed
            Istanbul.
          </p>
        </CardContent>
      </Card>
      <Card className="border-primary/30 bg-primary/5">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Playwright-only nye-istanbul at startup</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <div className="rounded-md border border-border bg-background p-4 font-mono text-xs leading-relaxed">
            <div className="text-foreground font-semibold">Istanbul · New Year&apos;s Eve</div>
            <div>geolocation + page.clock at open</div>
            <div className="text-primary mt-2">Matched Mockifyer hero / season / greeting</div>
          </div>
          <p>
            Geolocation plus page.clock at startup gave the same result as Mockifyer for this
            scenario.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

export default function MockifyerVsPlaywright() {
  return (
    <div className="mx-auto max-w-[900px] px-5 py-16 space-y-12">
      <header>
        <Link to="/guides">
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Guides
          </Button>
        </Link>
        <div className="inline-flex items-center gap-2 text-sm font-medium text-primary mb-3">
          <FlaskConical className="h-4 w-4" aria-hidden="true" />
          Comparison
        </div>
        <h1
          className="text-4xl sm:text-5xl font-semibold tracking-tight"
          id="mockifyer-vs-playwright"
        >
          Mockifyer vs Playwright only, for a React Native app
        </h1>
        <p className="text-muted-foreground mt-4 text-lg">
          Where Mockifyer adds something over Playwright&apos;s page.route, page.clock and geolocation
          when testing and developing a React Native/Expo app, where Playwright alone is enough, and
          how the two fit together. Based on a side-by-side run against the Resfeber travel app and on
          the Mockifyer docs.
        </p>
      </header>

      <section id="bottom-line" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">Bottom line</h2>
        <p className="text-muted-foreground">
          Playwright alone covers a lot. In the comparison run it reproduced date and location time
          travel at startup, errors, delays, empty states, fixtures and partial overrides: 13 of 17
          tests passed. Mockifyer adds what happens outside a single test run: switching scenarios
          live in the running app, reaching the native React Native app, mocking the server&apos;s own
          upstream calls, keeping date, location and data consistent, and letting people who don&apos;t
          write tests pick a scenario.
        </p>
        <p className="text-muted-foreground">
          They complement each other. Playwright (or Maestro) drives the app and asserts; Mockifyer
          supplies the world the app runs in. Mockifyer&apos;s own e2e suite is a Playwright suite that
          switches scenarios through the dashboard.
        </p>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-lg">On this page</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="grid gap-2 sm:grid-cols-2 text-sm list-decimal list-inside">
              {TOC.map((item) => (
                <li key={item.href}>
                  <a href={item.href} className="text-primary hover:underline">
                    {item.label}
                  </a>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </section>

      <section id="run" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">The comparison run</h2>
        <p className="text-sm text-muted-foreground">
          Plain Playwright 1.66 against the production web build of{' '}
          <a
            href="https://resfeber.app"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline"
          >
            Resfeber
          </a>
          , one worker, each test once. Mockifyer reference: the 16-test demo suite, 16 of 16
          passed.
        </p>
        <ComparisonTable columns={['Scenario', 'Plain Playwright result']} rows={runRows} />
        <p className="text-muted-foreground">
          Two setup details mattered. The site registers a service worker (
          <code className="bg-muted px-1 rounded text-sm">/app/sw.js</code>) whose requests bypass{' '}
          <code className="bg-muted px-1 rounded text-sm">page.route</code>, so the run set{' '}
          <code className="bg-muted px-1 rounded text-sm">serviceWorkers: &apos;block&apos;</code>. And the
          app takes its time zone from the location, not the browser, so{' '}
          <code className="bg-muted px-1 rounded text-sm">timezoneId</code> had little effect.
        </p>
        <ScenarioResultDiagram />
      </section>

      <section id="overview" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">Overview</h2>
        <ComparisonTable
          columns={['Topic', 'Mockifyer', 'Playwright only']}
          rows={overviewRows}
        />
      </section>

      <section id="switching" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">1. Live scenario switching</h2>
        <ComparisonTable
          columns={['Question', 'Mockifyer', 'Playwright only']}
          rows={[
            [
              'Change scenario while the app is open',
              'Yes. The dashboard lane or the in-app dev menu switches it.',
              'Partly. page.clock can change the time live; location could not be changed live.',
            ],
            [
              'Switch back and forth without a reload',
              'Yes. The demo suite switched four dates back to back with no reload.',
              'No in this run. setGeolocation and a changed ip-location route took effect only after a reload.',
            ],
            [
              'Where the setup lives',
              'Scenario data, chosen at runtime.',
              'Code in each test, fixed before the test starts.',
            ],
            [
              'Watch it happen by hand',
              'Yes, in a normal browser or on a device with the demo build.',
              'Only inside a Playwright-controlled browser.',
            ],
          ]}
        />
        <p className="text-muted-foreground">
          In the date-shift test, page.clock moved the time live, but the city stayed Istanbul. After
          switching to midsummer-stockholm the screen showed &quot;Summer&quot; with the Turkish greeting
          &quot;İyi günler&quot;; after ramadan-kl it showed &quot;Winter · Ramadan&quot;, still in Istanbul. A
          separate test that changed a routed{' '}
          <code className="bg-muted px-1 rounded text-sm">/api/ip-location</code> from Lisbon to
          Istanbul also stayed on Lisbon until{' '}
          <code className="bg-muted px-1 rounded text-sm">page.reload()</code>.
        </p>
        <p className="text-muted-foreground">
          With Mockifyer, the same four-date sequence passed, and the suite checked every 100 ms that
          city, season and greeting changed together. Note that the scenario badge and dev menu
          exist only in the demo build; production has no scenario UI.
        </p>
      </section>

      <section id="native" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">
          2. Native React Native and Maestro
        </h2>
        <ComparisonTable
          columns={['Question', 'Mockifyer', 'Playwright only']}
          rows={[
            [
              'Runs inside the native app',
              'Yes. @sgedda/mockifyer-fetch patches global fetch in React Native and Expo.',
              'No. Playwright drives browsers.',
            ],
            [
              'Maestro flows',
              'Maestro can launch the app with a client lane (mockifyerClientId) or a scenario via launch arguments.',
              'Not applicable to native apps.',
            ],
            [
              'Expo web',
              'Supported through the browser entry, with in-memory fixtures or the dashboard proxy.',
              'Supported, as any web app.',
            ],
            [
              'Turn mocking off at runtime',
              'enableMockifyer() / disableMockifyer() bypass mocks, dashboard and proxy while disabled.',
              'Routes can be removed with page.unroute inside the test.',
            ],
          ]}
        />
        <p className="text-muted-foreground">
          The docs note that Mockifyer&apos;s own Playwright e2e suite drives the Expo web build and
          does not exercise native React Native code paths; native coverage is described as belonging
          in Maestro flows. So the native claim rests on the React Native docs and the Maestro
          example, not on that Playwright suite.
        </p>
      </section>

      <section id="server" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">3. Server-side and multi-service</h2>
        <ComparisonTable
          columns={['Question', 'Mockifyer', 'Playwright only']}
          rows={[
            [
              'Mock calls made by a backend or gateway',
              'Yes. Node services and Cloudflare Workers or Pages Functions can run Mockifyer.',
              'No. page.route sees only requests the browser makes.',
            ],
            [
              'Several services share one scenario',
              'Yes. Services use the same scenario or client lane; the lane id is propagated in X-Mockifyer-Client-Id.',
              'Not applicable.',
            ],
            [
              'Follow one request across services',
              'Yes. Hops are linked by request id and parent request id and shown as a trace.',
              'Browser requests only.',
            ],
            [
              'Service workers',
              "Not affected in the same way: interception happens in the app's fetch.",
              "The run needed serviceWorkers: 'block'.",
            ],
          ]}
        />
        <p className="text-muted-foreground">
          Resfeber&apos;s Pages Functions call upstream APIs such as Open-Meteo, Ticketmaster, Geoapify
          and Frankfurter. The Mockifyer Resfeber Atlas recorded those function-to-upstream calls as
          real hops, reported by a dev-only middleware. The multi-service example chains a Next.js
          app, a gateway, a relay and a catalog service, each with Mockifyer.
        </p>
        <p className="text-muted-foreground">
          The events-empty scenario shows the difference: emptying the browser-visible{' '}
          <code className="bg-muted px-1 rounded text-sm">/api/events</code> alone left nearby places
          on screen. A server-side scenario can stub the upstream lookups behind the endpoints as
          well.
        </p>
      </section>

      <section id="world" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">4. One coherent world</h2>
        <ComparisonTable
          columns={['Part of the world', 'Mockifyer', 'Playwright only']}
          rows={[
            [
              'Date and time',
              'Scenario date config, read through getCurrentDate().',
              'page.clock moves the browser clock.',
            ],
            [
              'Time zone',
              "Follows the scenario's location and date setup.",
              "Comes from the app's location logic; timezoneId had little effect here.",
            ],
            [
              'Location',
              'Scenario stub for the location endpoint, applied on switch.',
              'geolocation or a routed endpoint, applied at startup.',
            ],
            [
              'Data for that date',
              'Scenario mocks can serve data for the simulated date.',
              'Live APIs return data for the real date unless each one is routed to a fixture.',
            ],
            [
              'Server agrees with the app',
              'Services can follow the same scenario.',
              'The server keeps real time and real data.',
            ],
          ]}
        />
        <p className="text-muted-foreground">
          In midsummer-stockholm, Playwright set 25 Jun 2027 and the hero was right
          (&quot;God eftermiddag&quot;, &quot;Summer · Midsummer Eve&quot;), but the live weather strip stayed on
          the real dates in December 2026. The Mockifyer scenario serves a forecast for the
          simulated date.
        </p>
        <div className="p-4 border border-blue-500/50 bg-blue-500/10 rounded-md">
          <div className="flex gap-2">
            <Info className="h-5 w-5 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-0.5" />
            <div className="text-blue-900 dark:text-blue-200 text-sm space-y-2">
              <p>
                <strong>Caveat for both tools.</strong> Mockifyer never patches the global{' '}
                <code className="bg-muted px-1 rounded">Date</code>. App code must read the simulated
                time through <code className="bg-muted px-1 rounded">getCurrentDate()</code>, so the
                app needs one shared clock path whichever tool sets the date. In production, Resfeber
                reads the browser clock, which is why page.clock worked there without app changes.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section id="mixing" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">5. Mixing real and mock data</h2>
        <ComparisonTable
          columns={['Question', 'Mockifyer', 'Playwright only']}
          rows={[
            [
              'Mock some endpoints, keep others live',
              'Yes. Only activated mocks replay; everything else goes to the live API.',
              'Yes. Only routed URLs are intercepted.',
            ],
            [
              'How recordings start',
              'Selectively. By default recording saves request-only stubs, and the live API keeps being called until a mock is activated in the dashboard.',
              'No recording of mocks; fixtures are written or captured by hand.',
            ],
            [
              'Record full responses for chosen hosts or paths',
              'recordResponses patterns, or per-path domain rules (recordResponses, autoMock).',
              'recordHar captures traffic for inspection, not for replay.',
            ],
            [
              'Delay then return the live response',
              'Possible with a delayed mock, but the mock serves stored data.',
              'Simple: delay, then route.continue() to the live response, as in slow-sights.',
            ],
            [
              'Block live calls for a path',
              'allowUpstream: false makes proxy misses return 412.',
              'route.abort().',
            ],
          ]}
        />
        <p className="text-muted-foreground">
          Mockifyer does not record every response automatically. The default is request-only stubs
          (<code className="bg-muted px-1 rounded text-sm mx-1">responsePending</code> and{' '}
          <code className="bg-muted px-1 rounded text-sm">alwaysUseRealApi</code>), so a recorded
          session can end up with some endpoints mocked and others still live. In the Resfeber suite,
          the default scenario mocked the location to Lisbon while the weather stayed live, and
          live-hero mocked only{' '}
          <code className="bg-muted px-1 rounded text-sm">/api/home-layout</code>.
        </p>
        <p className="text-muted-foreground">
          <code className="bg-muted px-1 rounded text-sm">
            relativeUrlPassthrough: &apos;same-origin&apos;
          </code>{' '}
          keeps unmatched relative requests on the page&apos;s own origin in hosted web demos. It is
          merged on main but not released on npm yet.
        </p>
      </section>

      <section id="debugging" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">6. Debugging</h2>
        <ComparisonTable
          columns={['Need', 'Mockifyer', 'Playwright only']}
          rows={[
            [
              'See each request and response',
              'Dashboard Network view: source, status, duration, lane, headers, and bodies when Bodies is on.',
              'Trace viewer network panel and DevTools; HAR files.',
            ],
            [
              'Tell mocked from live calls',
              'Each hop records its source: mock hit, upstream or mock miss.',
              'The test code shows which routes were set; the trace shows responses.',
            ],
            [
              'Trace across services',
              'Trace by request id across gateway, services and upstream APIs; Hops view.',
              'Not visible from the browser.',
            ],
            [
              'Architecture overview',
              'Atlas: trace log and architecture map built from captured traffic or a HAR, or from the Playwright reporter.',
              'No equivalent built in.',
            ],
            [
              'Reproduce a bug state',
              'Switch to the scenario that shows it, by hand or in a test.',
              'Rerun the test with that setup.',
            ],
            [
              'Understand a failed test',
              'Scenario and hop data give context.',
              'Strong: trace viewer with actions, DOM snapshots, console and network, plus the HTML report and UI mode.',
            ],
            [
              'Crashes',
              'Error boundary and crash hooks collect the recent hops around an incident.',
              'Trace and console output of the run.',
            ],
          ]}
        />
        <p className="text-muted-foreground">
          Playwright&apos;s debugging tools deserve credit: for a failing browser test, the trace
          viewer ties each action to a DOM snapshot, console lines and network calls, and it needs no
          extra service. Mockifyer&apos;s tools are aimed at a different question: which calls
          happened, which were mocked, and what the services behind them did, including during
          manual use.
        </p>
        <p className="text-muted-foreground">
          Atlas caveats from the docs: test-to-request links in its Tests tab are approximate, and
          HAR files can contain secrets, so the importer redacts them by default.
        </p>
      </section>

      <section id="reuse" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">
          7. Reuse across dev, demos, e2e and QA
        </h2>
        <ComparisonTable
          columns={['Use', 'Mockifyer', 'Playwright only']}
          rows={[
            [
              'Local development',
              'Same scenario files, switched from the dashboard.',
              'Not available outside a test run.',
            ],
            [
              'Demos',
              'Scenarios picked from the dashboard or the in-app dev menu.',
              'Not available outside a test run.',
            ],
            [
              'Playwright e2e',
              'Tests select a scenario or lane, then assert.',
              'Setup is written in each test.',
            ],
            [
              'Maestro e2e',
              'Lane or scenario passed as launch arguments.',
              'Not applicable to native apps.',
            ],
            [
              'QA and manual testing',
              "People who don't write code can switch scenarios.",
              'Needs a developer to write or change the test.',
            ],
            [
              'Storage',
              'JSON files in the repo, searchable and reviewable in git.',
              'Fixtures and setup code next to the tests.',
            ],
          ]}
        />
        <p className="text-muted-foreground">
          Playwright setup is explicit and sits next to the assertions, which is an advantage when
          reading one test. The trade-off is that it cannot be reused by hand, on a phone, or in a
          simulator.
        </p>
      </section>

      <section id="bugs" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">8. Finding bugs</h2>
        <ComparisonTable
          columns={['App bug surfaced in the Resfeber work', 'What it was']}
          rows={bugRows}
        />
        <p className="text-muted-foreground">
          Playing through scenarios in the running demo surfaced these four app bugs. Playwright can
          catch the same bugs if a test sets up the same state and asserts on it; the difference is
          that scenarios can be explored by hand, switched back and forth, and watched as they
          change.
        </p>
      </section>

      <section id="playwright" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">
          9. Where Playwright alone is enough or better
        </h2>
        <ul className="space-y-3 text-muted-foreground">
          {[
            'Scripted assertions in CI: retries, reporters, traces and screenshots on failure are built in.',
            'Web-only apps where each test sets its state once at startup.',
            'Zero extra dependencies: no library in the app, no dashboard, no scenario files.',
            'Runs against production as-is, with no demo build.',
            'One-off error injection and delays with pass-through are short and explicit.',
            'The setup is in the test, so the test reads top to bottom.',
          ].map((item) => (
            <li key={item} className="flex items-start gap-2">
              <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          Honest limits on the Mockifyer side: it is an extra dependency and usually a dashboard; the
          app needs a shared clock path for simulated dates; and its Playwright e2e suite covers the
          web build, not native code paths.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <CodeBlock code={PLAYWRIGHT_STARTUP} language="typescript" small />
          <CodeBlock code={PLAYWRIGHT_MID_SESSION} language="typescript" small />
        </div>
      </section>

      <section id="which" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">10. When to use which</h2>
        <ComparisonTable columns={['Situation', 'Use', 'Why']} rows={guideRows} />
        <p className="text-muted-foreground">
          In short: Playwright drives and asserts, and Mockifyer supplies the world. Use Playwright
          alone for scripted browser checks; add Mockifyer when the world has to change live, run
          natively, reach the server, or be shared with people who don&apos;t write tests.
        </p>
      </section>

      <section id="sources" className="space-y-4">
        <h2 className="text-3xl font-semibold tracking-tight">Sources</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            {
              title: 'Mockifyer repository',
              href: 'https://github.com/sgedda/mockifyer',
              site: 'GitHub',
            },
            {
              title: 'Mockifyer documentation',
              href: 'https://mockifyer.dev/',
              site: 'mockifyer.dev',
            },
            {
              title: 'Playwright network mocking',
              href: 'https://playwright.dev/docs/mock',
              site: 'playwright.dev',
            },
            {
              title: 'Playwright clock',
              href: 'https://playwright.dev/docs/clock',
              site: 'playwright.dev',
            },
            {
              title: 'Playwright Trace viewer',
              href: 'https://playwright.dev/docs/trace-viewer',
              site: 'playwright.dev',
            },
            {
              title: 'Resfeber travel app (public site)',
              href: 'https://resfeber.app',
              site: 'resfeber.app',
            },
            {
              title: 'Resfeber E2E guide on this site',
              href: '/guides/resfeber-e2e',
              site: 'mockifyer.dev',
              internal: true,
            },
            {
              title: 'MSW vs Recording in React Native',
              href: '/guides/react-native-without-msw',
              site: 'mockifyer.dev',
              internal: true,
            },
          ].map((link) => (
            <Card key={link.href}>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">
                  {link.internal ? (
                    <Link to={link.href} className="hover:text-primary transition-colors">
                      {link.title}
                    </Link>
                  ) : (
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 hover:text-primary transition-colors"
                    >
                      {link.title}
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">{link.site}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </div>
  )
}
