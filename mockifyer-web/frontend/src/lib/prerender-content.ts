/**
 * Build-time prerender body content for SEO-critical content routes.
 * Injected into #root at prerender time. Client uses createRoot (not hydrateRoot),
 * so React replaces this HTML on boot — no hydration mismatch risk.
 */

import { HOME_FAQ } from './faq'
import {
  ACTIVATION_MODE_DOCS,
  ENV_VAR_DOCS,
  GUIDE_ITEMS,
  KEY_FEATURES,
  MCP_TOOLS,
  PUBLISHED_PACKAGES,
  REPO_ONLY_PACKAGES,
} from './product-docs'
import { RN_GUIDE_FAQ } from './rn-guide-faq'
import {
  GENERATOR_FAQ,
  buildGeneratorJsonLdGraph,
} from './mock-data-generator/seo-content'
import {
  PAGE_SEO,
  RESFEBER_ATLAS_SHOWCASE,
  SITE_NAME,
  SITE_URL,
  type PageSeoConfig,
} from './seo-config'
import {
  AUTHOR_NAME,
  AUTHOR_PHOTO_DISPLAY_SIZE,
  AUTHOR_PHOTO_PATH,
  AUTHOR_PHOTO_WEBP_PATH,
  AUTHOR_SAME_AS,
  buildCreatorPersonJsonLd,
} from './seo'

export interface PrerenderLink {
  href: string
  label: string
}

export interface PrerenderSection {
  heading: string
  paragraphs: string[]
  bullets?: string[]
}

export interface PrerenderImage {
  src: string
  srcWebp?: string
  alt: string
  width: number
  height: number
}

export interface PrerenderBodyContent {
  h1: string
  summary: string
  sections: PrerenderSection[]
  links: PrerenderLink[]
  /** Optional above-the-fold portrait (included in static prerender HTML). */
  image?: PrerenderImage
}

/**
 * Sitemap SPA routes that get full article/hub body HTML in the static
 * prerender fallback (H1 + page text + internal links), not just meta description.
 * Atlas static assets and noIndex app routes stay out of this set.
 */
export const CONTENT_ROUTES_WITH_FULL_BODY = new Set([
  '/',
  '/features',
  '/packages',
  '/dashboard',
  '/config-reference',
  '/contact',
  '/about',
  '/guides',
  '/guides/mock-at-the-network-edge',
  '/guides/how-to-mock-api-calls-in-react-native',
  '/guides/reproduce-tester-bugs',
  '/guides/stable-react-native-e2e',
  '/guides/mock-drift',
  '/guides/react-native-without-msw',
  '/guides/mockifyer-vs-playwright',
  '/guides/browser-record-replay',
  '/guides/mockifyer-atlas',
  '/guides/atlas-from-playwright',
  '/guides/how-atlas-works',
  '/guides/streaming',
  '/guides/resfeber-e2e',
  '/comparisons',
  '/faq',
  '/getting-started',
  '/e2e-tutorial',
  '/tools/mock-data-generator',
])

/**
 * Genuinely short pages: lower word threshold for verify:prerender.
 * Keys must also be in CONTENT_ROUTES_WITH_FULL_BODY (still need internal links).
 */
export const SHORT_BODY_WORD_ALLOWLIST: Readonly<Record<string, number>> = {
  '/contact': 60,
}

const NAV_LINKS: PrerenderLink[] = [
  { href: '/', label: 'Home' },
  { href: '/getting-started', label: 'Getting Started' },
  { href: '/features', label: 'Features' },
  { href: '/guides', label: 'Guides' },
  { href: '/faq', label: 'FAQ' },
  { href: '/comparisons', label: 'Comparisons' },
  { href: '/packages', label: 'Packages' },
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/e2e-tutorial', label: 'E2E Tutorial' },
  { href: '/about', label: 'About' },
  { href: '/contact', label: 'Contact' },
  { href: '/tools/mock-data-generator', label: 'Mock Data Generator' },
]

function relatedGuideLinks(currentPath: string): PrerenderLink[] {
  return GUIDE_ITEMS.filter((guide) => guide.href !== currentPath).map((guide) => ({
    href: guide.href,
    label: guide.label,
  }))
}

function seoOrThrow(path: string): PageSeoConfig {
  const seo = PAGE_SEO[path]
  if (!seo) {
    throw new Error(`Missing PAGE_SEO for ${path}`)
  }
  return seo
}

const GUIDE_BODIES: Record<string, Omit<PrerenderBodyContent, 'links'>> = {
  '/guides/mock-at-the-network-edge': {
    h1: 'Mock at the Network Edge',
    summary:
      'Your tests pass but bugs ship when you mock hooks and components instead of HTTP. Mock at the network boundary so tests exercise real response shapes, survive refactors, and catch breaking API changes.',
    sections: [
      {
        heading: 'The Principle',
        paragraphs: [
          'Mock what leaves your process (HTTP requests), not what stays inside it (hooks, components, parsers). Record real axios or fetch responses once, store them as JSON in your repo, and replay them in CI.',
          'This keeps UI tests focused on what users see while the backend contract stays honest. When APIs rename fields or change shapes, re-record and git-diff the mocks instead of rewriting hand-written stubs.',
        ],
      },
      {
        heading: 'How Mockifyer Helps',
        paragraphs: [
          'Install @sgedda/mockifyer-axios or @sgedda/mockifyer-fetch, call setupMockifyer before your HTTP client imports, then record with MOCKIFYER_RECORD=true. Switch scenarios for empty, one, or many states without changing test code.',
        ],
      },
    ],
  },
  '/guides/reproduce-tester-bugs': {
    h1: 'Reproduce Tester Bugs Locally',
    summary:
      'Capture API calls from tester devices, correlate multi-service hops with x-mockifyer-request-id, export as curl, and replay the exact failure on your machine.',
    sections: [
      {
        heading: 'Capture Once, Replay Anywhere',
        paragraphs: [
          'When a tester hits a flaky flow, Mockifyer can record the outbound HTTP chain from the device or service under test. Request IDs stitch nested hops together so you can see which upstream response poisoned the UI.',
          'Export the failing request as curl, drop the recorded JSON into a local scenario, and reproduce without waiting for staging to re-enter the same state.',
        ],
      },
    ],
  },
  '/guides/stable-react-native-e2e': {
    h1: 'Stable React Native E2E Tests',
    summary:
      'Stop Detox, Appium, and Maestro flakes by locking Mockifyer scenarios with launch arguments, freezing dates, and making the backend deterministic.',
    sections: [
      {
        heading: 'Lock the Mock World',
        paragraphs: [
          'Pass scenario and client-lane launch arguments so every E2E run boots into the same recorded HTTP world. Combine with date freezing so “opens today” stay stable across timezones and CI clocks.',
          'Mockifyer works on device without a service worker: use @sgedda/mockifyer-fetch with Expo or bare React Native, optional Metro sync, and dashboard proxy lanes for physical devices.',
        ],
      },
    ],
  },
  '/guides/mock-drift': {
    h1: 'Catch API Drift Before Production',
    summary:
      'Hand-written mocks drift from real APIs. Record real responses, re-record when APIs change, and use the drift-check CLI so breaking changes surface in CI instead of production.',
    sections: [
      {
        heading: 'Why Hand-Written Mocks Rot',
        paragraphs: [
          'A common failure: staging renames name to title while tests still assert on name. Hand-written stubs stay green; production breaks. Recorded JSON mocks make contract changes visible in git diff.',
          'The mockifyer-drift-check CLI in @sgedda/mockifyer-core compares recorded mocks against live staging APIs. Run it nightly in GitHub Actions to catch breaking changes before they ship.',
        ],
      },
    ],
  },
  '/guides/how-to-mock-api-calls-in-react-native': {
    h1: 'How to mock API calls in React Native',
    summary:
      'How to mock API calls in React Native and Expo: compare stubs, MSW (msw/native), a React Native mock server, and Mockifyer record-replay for fetch and axios, including Redis/SQLite global storage for shared scenarios.',
    sections: [
      {
        heading: 'Why mock for offline development',
        paragraphs: [
          'Mock HTTP so you can develop offline, demo stable states, keep Detox/Maestro deterministic, and build UI before backends ship.',
        ],
      },
      {
        heading: 'Mock fetch and axios in React Native',
        paragraphs: [
          'Install @sgedda/mockifyer-fetch, configure Metro with configureMetroForMockifyer, and call setupMockifyerForReactNative. For axios use @sgedda/mockifyer-axios with useGlobalAxios: true. Record selectively into _scratch until you activate mocks.',
        ],
      },
      {
        heading: 'Global storage / shared mocks',
        paragraphs: [
          'Run the dashboard with --provider redis (or sqlite) so mocks and scenarios live in a shared store. Point the app with initMockifyerForReactNativeDashboard or proxyBaseUrl so teammates, CI, and demo devices load the same recordings without local mock-data files.',
        ],
      },
    ],
  },
  '/guides/react-native-without-msw': {
    h1: 'MSW vs Recording in React Native',
    summary:
      'Compare MSW and Mockifyer for React Native. Recording works on device with no service worker and supports Expo and bare React Native.',
    sections: [
      {
        heading: 'Why Recording Fits Mobile',
        paragraphs: [
          'MSW relies on service workers in the browser and Node interception on the server. React Native has neither. Mockifyer patches fetch at the app layer so the same record-replay workflow works on simulators and devices.',
          'Use launch_client mode for Maestro or Detox, Hybrid storage for Expo, and the dashboard proxy when physical devices need a shared mock lane.',
        ],
      },
    ],
  },
  '/guides/mockifyer-vs-playwright': {
    h1: 'Mockifyer vs Playwright only, for a React Native app',
    summary:
      'Where Mockifyer adds something over Playwright page.route, page.clock and geolocation for React Native/Expo apps, where Playwright alone is enough, and how the two complement each other.',
    sections: [
      {
        heading: 'Bottom line',
        paragraphs: [
          'Playwright alone covered date and location at startup, errors, delays, empty states and partial overrides in a side-by-side Resfeber run (13 of 17 tests). Mockifyer adds live scenario switching, native React Native and Maestro, server-side mocks, coherent date/location/data worlds, and reuse outside a single test run.',
          "They complement each other: Playwright or Maestro drives and asserts; Mockifyer supplies the world. Mockifyer's own e2e suite is a Playwright suite that switches scenarios through the dashboard.",
        ],
      },
      {
        heading: 'When to use which',
        paragraphs: [
          'Use Playwright alone for scripted browser checks, one-off page.route injections, and zero extra dependencies. Add Mockifyer when scenarios must change live, run natively, reach backend upstream calls, keep data aligned to a simulated date, or be shared with people who do not write tests.',
          'Recording is selective: request stubs keep calling the live API until a mock is activated. relativeUrlPassthrough same-origin is on main for hosted demos but not released on npm yet.',
        ],
      },
    ],
  },
  '/guides/browser-record-replay': {
    h1: 'Record and Replay HTTP in the Browser',
    summary:
      'Use Mockifyer to record and replay HTTP fetch calls in browser environments, Expo web builds, and Vite projects with the memory provider.',
    sections: [
      {
        heading: 'Browser-Friendly Setup',
        paragraphs: [
          'Point setupMockifyer at a memory or filesystem provider depending on your runtime. Record once against a real API, then replay offline in Storybook, Playwright, or local Vite apps.',
          'The interactive browser guide embeds a WebContainer demo so you can try record and replay without installing packages locally.',
        ],
      },
    ],
  },
  '/guides/mockifyer-atlas': {
    h1: 'Visualize Architecture with Mockifyer Atlas',
    summary:
      'Generate interactive traffic maps from recorded HTTP hops. See hosts, request chains, search payloads, and trace multi-service flows.',
    sections: [
      {
        heading: 'Atlas Traffic Maps',
        paragraphs: [
          'Atlas turns recorded hops into an interactive map of hosts and request chains. Search payloads, follow nested calls, and export HTML docs for architecture reviews.',
          'In Metro, press t to start live hop capture while you exercise the app. Combine with x-mockifyer-request-id to understand multi-service graphs end to end.',
        ],
      },
    ],
  },
  '/guides/atlas-from-playwright': {
    h1: 'Generate Atlas from Playwright E2E',
    summary:
      'Record traffic during Playwright tests with Mockifyer, build Atlas HTML in global teardown, and upload it as a CI artifact on every run.',
    sections: [
      {
        heading: 'Playwright teardown builds the map',
        paragraphs: [
          'Wire globalTeardown in playwright.config.ts. After the suite, fetch dashboard network events, scrub secrets, and call buildAtlasDocHtmlFiles to write e2e/atlas-report/.',
          'Upload e2e/atlas-report/ with actions/upload-artifact@v4 (name atlas-architecture), including the public /wanderweird/ package Pages publishes for mockifyer.dev.',
        ],
      },
    ],
  },
  '/guides/how-atlas-works': {
    h1: 'How Mockifyer Atlas Works',
    summary:
      'What Atlas shows, what Mockifyer captures versus what you set up, Playwright reporter steps with a running dashboard, HAR → Atlas without CI, and CI history/diffs vs drift check.',
    sections: [
      {
        heading: 'Playwright path and HAR path',
        paragraphs: [
          'Install Mockifyer in the app with recording on, keep the dashboard running during the suite, add the @sgedda/mockifyer-core/playwright reporter, then open ./atlas-report. Without the app + dashboard, Atlas HTML is empty.',
          'Or export a HAR from DevTools / Proxyman / Playwright recordHar and run mockifyer-atlas-har --har. Default API filter and secret redaction apply; use --no-redact only locally when needed.',
        ],
      },
      {
        heading: 'History, diffs, and drift',
        paragraphs: [
          'Scheduled CI can archive each Atlas run for history and visual diffs. That archive pipeline is example-repo GitHub Actions today, not an npm feature. Drift check (mockifyer-drift-check) compares mocks to the live API; Atlas diff compares traffic between runs.',
        ],
      },
    ],
  },
  '/guides/streaming': {
    h1: 'Mocking SSE and Streaming APIs with Mockifyer',
    summary:
      'Record chunk timelines for SSE and chunked HTTP bodies with fetch, keep concatenated response.data for compatibility, and replay a paced ReadableStream with original, accelerated, or immediate modes.',
    sections: [
      {
        heading: 'Record with a Tee, Replay with Timing',
        paragraphs: [
          'When a live response is text/event-stream or chunked without Content-Length, Mockifyer tees the body: your caller still gets the live ReadableStream while a background branch timestamps chunks until EOF or byte/duration caps. Caps set truncated; the mock file is saved after the stream ends or a cap is hit.',
          'Configure streamReplay (accelerated default), streamRecordMaxBytes, and streamRecordMaxDurationMs on setupMockifyer. Drift uses capped reads and compares concatenated data. The dashboard shows a chunk timeline; MCP summaries avoid dumping full bodies. Recording is direct-mode only — proxy can replay stream mocks but does not record them yet.',
        ],
      },
    ],
  },
  '/guides/resfeber-e2e': {
    h1: 'Testing a Real Travel App Against Recorded Third-Party APIs',
    summary:
      'How Resfeber uses Mockifyer to develop and test against 9 third-party APIs without keys in fixtures',
    sections: [
      {
        heading: 'Overview',
        paragraphs: [
          'Resfeber (resfeber.app) is a travel companion Expo app with a web build that depends on multiple third-party APIs for weather, exchange rates, points of interest, and events.',
          'APIs are recorded once with real keys, then stripped for public fixtures. Six scenarios replay different states: normal conditions (istanbul-rain, kl-arrival), failure modes (weather-down, rates-down, slow-sights), and edge cases (events-empty).',
          'Recorded assertions lock real values so tests fail when APIs change. Playwright runs against the Expo web build. Mockifyer stays out of production via devDependencies and build-time gating.',
        ],
      },
      {
        heading: 'The 9 Third-Party APIs',
        paragraphs: [
          'Resfeber integrates with api.open-meteo.com, api.frankfurter.dev, en.wikipedia.org, www.wikidata.org, api.geoapify.com, app.ticketmaster.com, places.googleapis.com, api.worldbank.org, and api.liteapi.travel.',
          'Keyless fixtures live in mock-data/scenarios/. Keyed recordings live in mock-data/private/ with API keys stripped.',
        ],
      },
      {
        heading: 'Atlas from observed traffic',
        paragraphs: [
          `The Resfeber Atlas showcase maps ${RESFEBER_ATLAS_SHOWCASE.totalRequests} observed requests across ${RESFEBER_ATLAS_SHOWCASE.scenarios} scenarios (${RESFEBER_ATLAS_SHOWCASE.observedEndpoints} endpoints, ${RESFEBER_ATLAS_SHOWCASE.hops} hops, run ${RESFEBER_ATLAS_SHOWCASE.runDate}).`,
          'Open the interactive Atlas map to inspect hosts, request chains, and mocked versus live flows from the E2E run.',
        ],
      },
    ],
  },
}

function buildGuidesHub(): PrerenderBodyContent {
  const seo = seoOrThrow('/guides')
  return {
    h1: 'Mockifyer Guides',
    summary: seo.description,
    sections: [
      {
        heading: 'Published Guides',
        paragraphs: [
          'Practical guides for record-replay API mocking: network-edge testing, how to mock API calls in React Native, E2E stability, mock drift detection, SSE/streaming, Atlas architecture maps, and browser record-replay.',
          'Each guide links to install steps, configuration tips, and related docs so you can go from concept to a working setup quickly.',
        ],
      },
    ],
    links: [
      ...NAV_LINKS.filter((link) => link.href !== '/guides'),
      ...GUIDE_ITEMS.map((guide) => ({ href: guide.href, label: guide.label })),
    ],
  }
}

function buildFaqBody(): PrerenderBodyContent {
  const seo = seoOrThrow('/faq')
  return {
    h1: 'Frequently Asked Questions',
    summary: seo.description,
    sections: HOME_FAQ.map((item) => ({
      heading: item.question,
      paragraphs: [item.answer],
    })),
    links: NAV_LINKS.filter((link) => link.href !== '/faq'),
  }
}

function buildGettingStartedBody(): PrerenderBodyContent {
  const seo = seoOrThrow('/getting-started')
  return {
    h1: 'Getting Started',
    summary: seo.description,
    sections: [
      {
        heading: 'Quick Start',
        paragraphs: [
          'Optional: run npx -p @sgedda/mockifyer-core mockifyer try for a self-contained record/replay in about 10 seconds (one local call, then offline replay; keeps ./mockifyer-try/ — use --clean for a temp dir).',
          'Install @sgedda/mockifyer-axios or @sgedda/mockifyer-fetch, then call setupMockifyer with selective defaults (recordNewMocksAsPassthrough: true, recordResponses: false). Or run npx -p @sgedda/mockifyer-core mockifyer init. Run your app with recording on. Requests land as request-only stubs in mock-data/_scratch/ and stay on the live API until you activate a mock in the dashboard (untick Always use live API) or via domain-path rules. Capture-all settings are an optional heavy shortcut for tiny demos.',
          'No API yet? Use the free Mock Data Generator to create fake JSON and types in your browser, then return here to record the real API when it exists.',
        ],
      },
      {
        heading: 'Install for Your Stack',
        paragraphs: [
          'Node services typically install @sgedda/mockifyer-core with @sgedda/mockifyer-axios. React Native and browser fetch apps use @sgedda/mockifyer-fetch. Optional @sgedda/mockifyer-dashboard adds a UI, Redis/SQLite lanes, and MCP tooling.',
          'Set MOCKIFYER_PATH, MOCKIFYER_RECORD, and scenario env vars, then call setupMockifyer before importing your HTTP client so interception is ready on the first request.',
        ],
      },
    ],
    links: [
      { href: '/tools/mock-data-generator', label: 'Free Mock Data Generator' },
      ...NAV_LINKS.filter((link) => link.href !== '/getting-started'),
      { href: '/config-reference', label: 'Configuration Reference' },
      ...GUIDE_ITEMS.slice(0, 4).map((guide) => ({ href: guide.href, label: guide.label })),
    ],
  }
}

function buildComparisonsBody(): PrerenderBodyContent {
  const seo = seoOrThrow('/comparisons')
  return {
    h1: 'Mockifyer vs MSW, Polly.js, and Nock',
    summary: seo.description,
    sections: [
      {
        heading: 'When Record-Replay Fits',
        paragraphs: [
          'MSW shines with in-code handlers and Service Workers. Polly.js offers framework-agnostic recording. Nock is excellent for Node unit tests with expectations in code. Mockifyer focuses on committed JSON recordings, scenario switching, React Native, and a local dashboard.',
          'Choose Mockifyer when you want searchable mocks in git, multi-service request tracing, date freezing, and the same recordings across Node, Expo, and CI without rewriting handlers for every shape change.',
        ],
      },
      {
        heading: 'Feature Highlights',
        paragraphs: [
          'Record from real APIs into repo JSON, switch scenario worlds at runtime, isolate client lanes, freeze dates, match GraphQL by normalized query plus variables, and inspect hops in the dashboard or Atlas maps.',
        ],
      },
    ],
    links: [
      ...NAV_LINKS.filter((link) => link.href !== '/comparisons'),
      { href: '/guides/how-to-mock-api-calls-in-react-native', label: 'How to Mock API Calls in React Native' },
      { href: '/guides/react-native-without-msw', label: 'MSW vs Recording in React Native' },
      { href: '/guides/mockifyer-vs-playwright', label: 'Mockifyer vs Playwright only' },
      { href: '/guides/mock-drift', label: 'Stop Mock Drift' },
    ],
  }
}

function buildE2ETutorialBody(): PrerenderBodyContent {
  const seo = seoOrThrow('/e2e-tutorial')
  return {
    h1: 'Controlling a Nested Multi-Service Stack with Mockifyer',
    summary: seo.description,
    sections: [
      {
        heading: 'WanderWeird Walkthrough',
        paragraphs: [
          'This tutorial runs Playwright against the WanderWeird demo: an Expo app plus multiple Node services with scenarios, dashboard control, and nested request tracing.',
          'Each GUI test drives the real Mockifyer dashboard and shows the change land in a running app. Use it to learn scenario switching, lane isolation, and end-to-end hop inspection.',
        ],
      },
      {
        heading: 'What You Will Learn',
        paragraphs: [
          'How to lock a multi-service graph into a known mock world, inspect nested outbound calls, and keep E2E runs deterministic when upstream APIs would otherwise flake.',
          'Follow the on-page clips and Atlas maps to see request chains across services, then apply the same pattern in your own stack.',
        ],
      },
    ],
    links: [
      ...NAV_LINKS.filter((link) => link.href !== '/e2e-tutorial'),
      { href: '/guides/reproduce-tester-bugs', label: 'Reproduce Tester Bugs' },
      { href: '/guides/stable-react-native-e2e', label: 'Stable React Native E2E' },
      { href: '/guides/mockifyer-atlas', label: 'Mockifyer Atlas' },
    ],
  }
}

function navLinksExcluding(currentPath: string): PrerenderLink[] {
  return NAV_LINKS.filter((link) => link.href !== currentPath)
}

/** Homepage copy aligned with Introduction.tsx hero and section text. */
function buildHomeBody(): PrerenderBodyContent {
  return {
    h1: 'Record real APIs. Replay them anywhere.',
    summary:
      'Record real traffic from fetch, axios and React Native, then manage it: switch scenarios in a dashboard, catch API drift, and run stable offline E2E. No account, no cloud—mocks are JSON in your repo.',
    sections: [
      {
        heading: 'Problems Mockifyer solves',
        paragraphs: [
          'Build and test against real API shapes without waiting on backends, flakes, or fragile live data.',
          'API is not ready yet: record a sample once, then develop against stable mocks while the backend is still being built.',
          'Hard-to-reproduce states: errors, empty lists, slowness, or a fixed date you cannot force in a live API—switch scenarios in the dashboard.',
          'Deterministic offline E2E: lock a mock world for Maestro and Playwright so the same state runs every time—no flakes, no network.',
          'React Native and Expo: record and replay on device or simulator, switch scenarios from your dev menu, and keep mocks as JSON in the repo.',
        ],
      },
      {
        heading: 'How it works',
        paragraphs: [
          '1. Initialize: run npx mockifyer init. Detects axios/fetch/React Native and writes selective recording defaults. Requests land as stubs in _scratch/ and keep hitting the live API.',
          '2. Activate mocks: launch npx mockifyer-dashboard. Browse recorded requests, activate the ones you want to mock, edit responses, and create scenarios.',
          '3. Replay in tests: lock the scenario with launch arguments (React Native), MOCKIFYER_SCENARIO, or a client-id header—same state every run.',
        ],
      },
      {
        heading: 'How is this different from HAR or MSW?',
        paragraphs: [
          'Playwright HAR replays recorded traffic, but only inside Playwright browser tests. MSW is great interception, but you write every handler by hand.',
          'Mockifyer records from your real app and replays everywhere it runs: dev mode, React Native on a device, demos and E2E. Manage it in a dashboard, with drift checks.',
        ],
      },
      {
        heading: 'Ready to get started?',
        paragraphs: [
          'Install Mockifyer and start building deterministic tests in minutes. No account required, no cloud service—everything runs locally. Or try npx -p @sgedda/mockifyer-core mockifyer try for a self-contained record/replay demo that keeps ./mockifyer-try/ (~10 seconds).',
        ],
      },
    ],
    links: [
      ...navLinksExcluding('/'),
      { href: '/guides/how-to-mock-api-calls-in-react-native', label: 'How to Mock API Calls in React Native' },
      { href: '/config-reference', label: 'Configuration Reference' },
    ],
  }
}

function buildFeaturesBody(): PrerenderBodyContent {
  return {
    h1: 'All Features',
    summary:
      "Complete list of Mockifyer's capabilities for deterministic API mocking and testing",
    sections: [
      {
        heading: 'Capabilities',
        paragraphs: KEY_FEATURES.map(
          (feature) => `${feature.title}: ${feature.description}`
        ),
      },
      {
        heading: 'Learn More',
        paragraphs: [
          'Explore Getting Started for installation, the E2E Tutorial for multi-service walks, and the Dashboard page for MCP tooling and Network view.',
        ],
      },
    ],
    links: [
      ...navLinksExcluding('/features'),
      { href: '/config-reference', label: 'Configuration Reference' },
      ...GUIDE_ITEMS.slice(0, 4).map((guide) => ({ href: guide.href, label: guide.label })),
    ],
  }
}

function buildPackagesBody(): PrerenderBodyContent {
  return {
    h1: 'Packages',
    summary: 'npm packages and repo-only tools',
    sections: [
      {
        heading: 'Published packages',
        paragraphs: [
          'Install the core library plus axios or fetch for your stack. Optional dashboard and MCP packages add UI and AI tooling.',
          ...PUBLISHED_PACKAGES.map((pkg) => {
            const install = pkg.install ? ` Install: ${pkg.install}.` : ''
            return `${pkg.name} (v${pkg.version}): ${pkg.role}.${install}`
          }),
        ],
      },
      {
        heading: 'Not Published to npm',
        paragraphs: [
          'These packages are only available by building from source in the monorepo.',
          ...REPO_ONLY_PACKAGES.map(
            (pkg) =>
              `${pkg.name} (v${pkg.version}): ${pkg.role}. Build from source: cd ${pkg.buildPath} && npm install && npm run build.`
          ),
        ],
      },
    ],
    links: [
      ...navLinksExcluding('/packages'),
      { href: '/config-reference', label: 'Configuration Reference' },
      { href: '/getting-started', label: 'Getting Started' },
    ],
  }
}

function buildDashboardBody(): PrerenderBodyContent {
  return {
    h1: 'Dashboard & Tooling',
    summary:
      'Optional tooling on top of the core libraries: Dashboard UI, Atlas tracing, and MCP integration',
    sections: [
      {
        heading: 'Dashboard UI',
        paragraphs: [
          '@sgedda/mockifyer-dashboard runs locally to manage scenarios, client lanes, network hops, and Date Config. With Redis or SQLite, it proxies traffic so each device/app has its own isolated mock world.',
          'Active scenario and client lane management. Browse and edit JSON mocks for each world. Network view: live hops filtered by lane. Date Config: per-scenario date overrides. Domain-path rules: control which endpoints to record/mock.',
          'Start with: npx @sgedda/mockifyer-dashboard --path ./mock-data',
        ],
      },
      {
        heading: 'Network View',
        paragraphs: [
          "The dashboard's Network page shows every HTTP request in real-time, with filtering by client ID and scenario. View the status, duration, and whether each request was a hit (served from mock) or miss (called the real API).",
          'Filter by client ID to see one device traffic. Filter by scenario to isolate a test world. Click any request to view full request/response details. Export requests as curl commands from the mock editor.',
        ],
      },
      {
        heading: 'Atlas: Live Tracing with the t Key',
        paragraphs: [
          'When running React Native with Metro, press t to start Atlas capture. A browser opens showing a live stream of correlated, nested HTTP calls as an expandable tree: app → BFF → downstream services.',
          "View request/response payloads with inline search. Trace error chains across multiple hops. Press t again to stop and render searchable HTML docs. Atlas maps an entire captured session; the Network tab shows live traffic hop-by-hop.",
        ],
      },
      {
        heading: 'MCP Integration',
        paragraphs: [
          '@sgedda/mockifyer-mcp exposes dashboard APIs to Cursor and Claude Desktop via Model Context Protocol. Tell your AI: set my lane to trips-empty or override booking status to CONFIRMED.',
          ...MCP_TOOLS.map((tool) => tool),
        ],
      },
    ],
    links: [
      ...navLinksExcluding('/dashboard'),
      { href: '/config-reference', label: 'Configuration Reference' },
      { href: '/guides/mockifyer-atlas', label: 'Mockifyer Atlas' },
      { href: '/guides/how-atlas-works', label: 'How Atlas Works' },
    ],
  }
}

function buildConfigReferenceBody(): PrerenderBodyContent {
  return {
    h1: 'Configuration Reference',
    summary:
      'setupMockifyer options, environment variables, activation modes, and optional tooling',
    sections: [
      {
        heading: 'Packages',
        paragraphs: [
          'Published @sgedda libraries — versions match the current monorepo release.',
          ...PUBLISHED_PACKAGES.map((pkg) => `${pkg.name}: ${pkg.role}`),
        ],
      },
      {
        heading: 'Setup options',
        paragraphs: [
          'Pass these to setupMockifyer() from @sgedda/mockifyer-axios or @sgedda/mockifyer-fetch. React Native uses setupMockifyerForReactNative plus MOCKIFYER_MODE for startup gating.',
          'Key options include mockDataPath, recordMode, activationMode, clientId, useGlobalAxios/useGlobalFetch, recordNewMocksAsPassthrough, useSimilarMatch, defaultScenario, dateManipulation, and proxy settings for the dashboard Redis proxy.',
        ],
      },
      {
        heading: 'Environment variables',
        paragraphs: ENV_VAR_DOCS.map((env) => {
          const values = env.values ? ` Values: ${env.values}.` : ''
          return `${env.name}: ${env.description}${values}`
        }),
      },
      {
        heading: 'Activation modes',
        paragraphs: [
          'Control whether each outbound HTTP call is intercepted. Env MOCKIFYER_ACTIVATION_MODE overrides activationMode in config. Header name: X-Mockifyer-Client-Id.',
          ...ACTIVATION_MODE_DOCS.map((item) => `${item.mode} — ${item.description}`),
        ],
      },
      {
        heading: 'Dates and tooling',
        paragraphs: [
          'Use getCurrentDate() from @sgedda/mockifyer-core instead of new Date(). Priority: env vars → setupMockifyer dateManipulation → system time.',
          'Dashboard: npx @sgedda/mockifyer-dashboard --path ./mock-data. MCP server (@sgedda/mockifyer-mcp) connects from Cursor or Claude Desktop while the dashboard is running.',
        ],
      },
    ],
    links: [
      ...navLinksExcluding('/config-reference'),
      { href: '/getting-started', label: 'Getting Started' },
      { href: '/guides/how-to-mock-api-calls-in-react-native', label: 'React Native Guide' },
    ],
  }
}

function buildContactBody(): PrerenderBodyContent {
  return {
    h1: 'Contact Us',
    summary:
      "Have a question or feedback? We'd love to hear from you! Whether you're looking to collaborate, have questions about Mockifyer, or are interested in partnering, we're here to help.",
    sections: [
      {
        heading: 'Reach out for',
        paragraphs: [
          'Collaboration opportunities — Working together on projects, integrations, or open-source contributions.',
          'Questions & Support — Technical questions, feature requests, or help getting started.',
          'Partnership inquiries — Business partnerships, integrations, or strategic alliances.',
          'Feedback & Suggestions — Ideas for improvements, bug reports, or general feedback.',
          'General inquiries — Anything else you would like to discuss.',
        ],
      },
    ],
    links: navLinksExcluding('/contact'),
  }
}

function buildAboutBody(): PrerenderBodyContent {
  return {
    h1: 'About Mockifyer and its creator',
    image: {
      src: AUTHOR_PHOTO_PATH,
      srcWebp: AUTHOR_PHOTO_WEBP_PATH,
      alt: AUTHOR_NAME,
      width: AUTHOR_PHOTO_DISPLAY_SIZE,
      height: AUTHOR_PHOTO_DISPLAY_SIZE,
    },
    summary:
      'Sebastian Gedda is a full-stack software engineer based in Stockholm, Sweden. Mockifyer is built and maintained by Sebastian Gedda. He builds mobile apps with React Native and Expo, and backends with Node.js and .NET. As a consultant he has also built identity and login integrations with OIDC and passkeys. Mockifyer is his open-source project for recording and replaying HTTP API mocks. Focus areas include React Native & Expo, Node.js, .NET, and OIDC & passkeys.',
    sections: [
      {
        heading: 'Outside of work',
        paragraphs: [
          'Outside of work he loves coding, sports and tech, follows investing and startups, and is always curious to try new things.',
        ],
      },
      {
        heading: 'About the project',
        paragraphs: [
          'Mockifyer is primarily for React Native and Expo, and also works for web and Node.',
        ],
        bullets: [
          'It intercepts fetch and axios in the JavaScript runtime, so it runs on simulators and real devices without a service worker or native proxy setup.',
          'The local dashboard can switch scenarios on a running device or simulator.',
          'Date control helps keep Maestro E2E runs stable.',
        ],
      },
      {
        heading: 'Explore and connect',
        paragraphs: [
          'Explore the source on GitHub, browse the npm packages page, follow Getting Started, or reach out through Contact with questions and feedback. The project is open source under the MIT license. Use it locally with no account, no cloud, and no telemetry — mocks stay in your repository so scenarios and drift checks travel with your code.',
          'Find Sebastian Gedda on GitHub at https://github.com/sgedda, on LinkedIn at https://www.linkedin.com/in/sgedda/, on dev.to at https://dev.to/sgedda, and on Medium at https://medium.com/@sgedda.',
        ],
      },
    ],
    links: [
      { href: '/packages', label: 'npm packages' },
      { href: '/getting-started', label: 'Getting Started' },
      { href: '/contact', label: 'Contact' },
      ...navLinksExcluding('/about').filter(
        (link) =>
          link.href !== '/packages' &&
          link.href !== '/getting-started' &&
          link.href !== '/contact'
      ),
    ],
  }
}

function buildMockDataGeneratorBody(): PrerenderBodyContent {
  const seo = seoOrThrow('/tools/mock-data-generator')
  return {
    h1: 'Free Mock Data Generator',
    summary: seo.description,
    sections: [
      {
        heading: 'What is a mock data generator?',
        paragraphs: [
          'A mock data generator creates realistic fake JSON for development and testing when a live API is missing, slow, or hard to reproduce. This free tool generates seeded records in your browser — a random JSON generator with stable shapes you can copy into fixtures, demos, and tests.',
        ],
      },
      {
        heading: 'Generate fake JSON for API testing',
        paragraphs: [
          'Pick a type (users, orders, products, posts, payments, bookings), choose how many objects, and Randomize for fresh values. Or use your own JSON: paste a sample and generate more records with the same shape.',
        ],
      },
      {
        heading: 'Generate types from JSON',
        paragraphs: [
          'Use the Types tab beside the JSON on desktop (Types view on mobile) — nested objects, arrays, and optional fields. Choose TypeScript by default, or Zod, JSON Schema, C#, Kotlin, Swift, Python, or Go, then copy the shown language.',
        ],
      },
      {
        heading: 'From generated data to recorded mocks with Mockifyer',
        paragraphs: [
          'Generated JSON is a starting point. When a real backend exists, Getting Started shows how to record live HTTP with Mockifyer, store mocks as JSON in your repo, and replay them in CI or on device.',
        ],
      },
      {
        heading: 'Nothing leaves your browser',
        paragraphs: [
          'The playground uses the same @sgedda/mockifyer-generator engine as the local CLI. Generation runs offline after the page loads — no account and no upload of your sample JSON.',
        ],
      },
      {
        heading: 'Frequently asked questions',
        paragraphs: GENERATOR_FAQ.map(
          (item) => `${item.question} ${item.answer}`
        ),
      },
    ],
    links: [
      { href: '/getting-started', label: 'Getting Started' },
      ...NAV_LINKS.filter(
        (link) =>
          link.href !== '/tools/mock-data-generator' && link.href !== '/getting-started'
      ),
    ],
  }
}

/**
 * Return full prerender body content for a route, or null for lighter pages.
 */
export function getPrerenderBodyContent(routePath: string): PrerenderBodyContent | null {
  if (!CONTENT_ROUTES_WITH_FULL_BODY.has(routePath)) {
    return null
  }

  if (routePath === '/') {
    return buildHomeBody()
  }
  if (routePath === '/features') {
    return buildFeaturesBody()
  }
  if (routePath === '/packages') {
    return buildPackagesBody()
  }
  if (routePath === '/dashboard') {
    return buildDashboardBody()
  }
  if (routePath === '/config-reference') {
    return buildConfigReferenceBody()
  }
  if (routePath === '/contact') {
    return buildContactBody()
  }
  if (routePath === '/about') {
    return buildAboutBody()
  }
  if (routePath === '/guides') {
    return buildGuidesHub()
  }
  if (routePath === '/faq') {
    return buildFaqBody()
  }
  if (routePath === '/getting-started') {
    return buildGettingStartedBody()
  }
  if (routePath === '/comparisons') {
    return buildComparisonsBody()
  }
  if (routePath === '/e2e-tutorial') {
    return buildE2ETutorialBody()
  }
  if (routePath === '/tools/mock-data-generator') {
    return buildMockDataGeneratorBody()
  }

  const guide = GUIDE_BODIES[routePath]
  if (!guide) {
    return null
  }

  return {
    ...guide,
    links: [
      { href: '/guides', label: 'All Guides' },
      ...NAV_LINKS.filter((link) => !link.href.startsWith('/guides')),
      ...relatedGuideLinks(routePath),
    ],
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/"/g, '&quot;')
}

/**
 * Render semantic article/hub HTML for #root (crawler-visible before JS boots).
 */
function renderPrerenderImageHtml(image: PrerenderImage): string {
  const imgAttrs = [
    `src="${escapeAttr(image.src)}"`,
    `alt="${escapeAttr(image.alt)}"`,
    `width="${image.width}"`,
    `height="${image.height}"`,
    'loading="eager"',
    'decoding="async"',
    'style="width:112px;height:112px;border-radius:9999px;object-fit:cover;border:1px solid hsl(var(--border));box-shadow:0 0 0 2px hsl(var(--ring) / 0.3)"',
  ].join(' ')

  const img = `<img ${imgAttrs} />`
  if (!image.srcWebp) {
    return `<figure style="margin:1rem 0">${img}</figure>`
  }

  return [
    '<figure style="margin:1rem 0">',
    '<picture>',
    `<source srcset="${escapeAttr(image.srcWebp)}" type="image/webp" />`,
    img,
    '</picture>',
    '</figure>',
  ].join('')
}

export function renderPrerenderBodyHtml(content: PrerenderBodyContent): string {
  const sectionsHtml = content.sections
    .map((section) => {
      const paragraphs = section.paragraphs
        .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
        .join('')
      const bullets =
        section.bullets && section.bullets.length > 0
          ? `<ul>${section.bullets
              .map((bullet) => `<li>${escapeHtml(bullet)}</li>`)
              .join('')}</ul>`
          : ''
      return `<section><h2>${escapeHtml(section.heading)}</h2>${paragraphs}${bullets}</section>`
    })
    .join('')

  const linksHtml = content.links
    .map((link) => `<li><a href="${escapeAttr(link.href)}">${escapeHtml(link.label)}</a></li>`)
    .join('')

  const imageHtml = content.image ? renderPrerenderImageHtml(content.image) : ''

  return [
    '<article style="max-width:1200px;margin:0 auto;padding:2rem">',
    `<h1>${escapeHtml(content.h1)}</h1>`,
    imageHtml,
    `<p>${escapeHtml(content.summary)}</p>`,
    sectionsHtml,
    '<nav aria-label="Related pages"><h2>Related pages</h2>',
    `<ul>${linksHtml}</ul>`,
    '</nav>',
    '<noscript><p>This site requires JavaScript for the full interactive experience. The content above is available without JavaScript.</p></noscript>',
    '</article>',
  ].join('')
}

export function buildFaqPageJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: HOME_FAQ.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  }
}

export function buildTechArticleJsonLd(seo: PageSeoConfig): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: seo.title,
    description: seo.description,
    url: `${SITE_URL}${seo.path}`,
    author: {
      '@type': 'Person',
      name: 'Sebastian Gedda',
      url: 'https://github.com/sgedda',
      sameAs: [...AUTHOR_SAME_AS],
    },
    publisher: {
      '@type': 'Organization',
      name: SITE_NAME,
      url: SITE_URL,
    },
    mainEntityOfPage: `${SITE_URL}${seo.path}`,
  }
}

/**
 * Route-specific JSON-LD for raw HTML (homepage SoftwareApplication stays in the shell).
 */
export function buildGuideFaqPageJsonLd(
  items: ReadonlyArray<{ question: string; answer: string }>,
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  }
}

export function getRouteJsonLd(routePath: string): Record<string, unknown> | null {
  if (routePath === '/about') {
    return buildCreatorPersonJsonLd()
  }
  if (routePath === '/faq') {
    return buildFaqPageJsonLd()
  }
  if (routePath === '/guides/how-to-mock-api-calls-in-react-native' && PAGE_SEO[routePath]) {
    const article = buildTechArticleJsonLd(PAGE_SEO[routePath])
    const faq = buildGuideFaqPageJsonLd(RN_GUIDE_FAQ)
    const { '@context': _a, ...articleNode } = article
    const { '@context': _f, ...faqNode } = faq
    return {
      '@context': 'https://schema.org',
      '@graph': [articleNode, faqNode],
    }
  }
  if (routePath === '/tools/mock-data-generator') {
    const seo = PAGE_SEO[routePath]
    if (!seo) return null
    return buildGeneratorJsonLdGraph({
      siteUrl: SITE_URL,
      title: seo.title,
      description: seo.description,
      path: seo.path,
    })
  }
  if (routePath.startsWith('/guides/') && PAGE_SEO[routePath]) {
    return buildTechArticleJsonLd(PAGE_SEO[routePath])
  }
  return null
}
