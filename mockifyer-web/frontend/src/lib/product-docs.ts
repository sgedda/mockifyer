/** Canonical product copy aligned with packages/mockifyer-* (source of truth for the public site). */

export const SITE_GITHUB = 'https://github.com/sgedda/mockifyer'
export const SITE_NPM_SCOPE = 'https://www.npmjs.com/~sgedda'

export interface PublishedPackage {
  name: string
  version: string
  role: string
  install?: string
  npmUrl: string
}

// Package versions below — update when bumping releases in packages/mockifyer-*.
export const PUBLISHED_PACKAGES: PublishedPackage[] = [
  {
    name: '@sgedda/mockifyer-core',
    version: '1.10.190',
    role: 'Mocks, scenarios, client lanes, date control, activation modes, providers',
    npmUrl: 'https://www.npmjs.com/package/@sgedda/mockifyer-core',
  },
  {
    name: '@sgedda/mockifyer-axios',
    version: '1.10.35',
    role: 'Axios integration for Node and backend services',
    install: 'npm install @sgedda/mockifyer-core @sgedda/mockifyer-axios axios',
    npmUrl: 'https://www.npmjs.com/package/@sgedda/mockifyer-axios',
  },
  {
    name: '@sgedda/mockifyer-fetch',
    version: '1.8.106',
    role: 'fetch, React Native, Metro sync, Atlas tracing (t key in Metro)',
    install: 'npm install @sgedda/mockifyer-core @sgedda/mockifyer-fetch',
    npmUrl: 'https://www.npmjs.com/package/@sgedda/mockifyer-fetch',
  },
  {
    name: '@sgedda/mockifyer-dashboard',
    version: '1.5.93',
    role: 'Web UI, Redis/SQLite, Network view, scenario/lane management, Date Config',
    install: 'npx @sgedda/mockifyer-dashboard --path ./mock-data',
    npmUrl: 'https://www.npmjs.com/package/@sgedda/mockifyer-dashboard',
  },
  {
    name: '@sgedda/mockifyer-mcp',
    version: '0.1.5',
    role: '42 MCP tools for Cursor/Claude (search, AI context, field overrides, explain_value)',
    install: 'npx @sgedda/mockifyer-mcp',
    npmUrl: 'https://www.npmjs.com/package/@sgedda/mockifyer-mcp',
  },
]

// Not on npm — build from source
export const REPO_ONLY_PACKAGES = [
  {
    name: '@sgedda/mockifyer-test-helper',
    version: '1.8.9',
    role: 'Test utilities and auto-setup for realistic mock data in tests',
    buildPath: 'packages/mockifyer-test-helper',
  },
]

export interface EnvVarDoc {
  name: string
  description: string
  values?: string
}

export const ENV_VAR_DOCS: EnvVarDoc[] = [
  {
    name: 'MOCKIFYER_RECORD',
    description: 'Record real API responses to JSON files when true.',
    values: 'true | false',
  },
  {
    name: 'MOCKIFYER_PATH',
    description: 'Mock data root directory (same as mockDataPath in config).',
  },
  {
    name: 'MOCKIFYER_SCENARIO',
    description: 'Active scenario folder under mock-data/.',
  },
  {
    name: 'MOCKIFYER_MODE',
    description:
      'React Native / Expo: when setupMockifyerForReactNative patches fetch at startup.',
    values: 'on (default) | launch_client | off',
  },
  {
    name: 'MOCKIFYER_ACTIVATION_MODE',
    description:
      'When each outbound request uses Mockifyer (Node axios/fetch). Overrides activationMode in config.',
    values: 'always (default) | client_id_header | off',
  },
  {
    name: 'MOCKIFYER_CLIENT_ID',
    description:
      'Logical client lane for scenario isolation (multi-service / dashboard Redis proxy).',
  },
  {
    name: 'MOCKIFYER_DATE',
    description: 'Fixed ISO date for getCurrentDate() and response date overrides.',
  },
  {
    name: 'MOCKIFYER_DATE_OFFSET',
    description: 'Millisecond offset from current time.',
  },
  {
    name: 'MOCKIFYER_TIMEZONE',
    description: 'IANA timezone for date operations.',
  },
  {
    name: 'MOCKIFYER_USE_SIMILAR_MATCH',
    description: 'Fallback matching on path + method when exact mock key misses.',
    values: 'true | false',
  },
  {
    name: 'MOCKIFYER_USE_SIMILAR_MATCH_CHECK_RESPONSE',
    description: 'When similar matching, also compare response shape.',
    values: 'true | false',
  },
  {
    name: 'MOCKIFYER_RECORD_NEW_AS_PASSTHROUGH',
    description:
      'New recordings stay on the live API until activated in the dashboard (alwaysUseRealApi).',
    values: 'true | false',
  },
  {
    name: 'MOCKIFYER_REFRESH_PASSTHROUGH_RECORDINGS',
    description: 'Update passthrough mock files on each live API response.',
    values: 'true | false',
  },
  {
    name: 'MOCKIFYER_STRICT_SCENARIO',
    description:
      'Dashboard proxy: bypass Mockifyer until clientId or proxy.scenario is set.',
    values: 'true | false',
  },
  {
    name: 'MOCKIFYER_STRICT_LANE_SCENARIO',
    description:
      'Dashboard proxy: no global scenario fallback when clientId is set (lane-only). Default true with proxy.',
    values: 'true | false',
  },
  {
    name: 'MOCKIFYER_DASHBOARD_URL',
    description: 'Dashboard origin for optional SDK network log POSTs (/api/network-events).',
  },
]

export const SETUP_MOCKIFYER_OPTIONS = `{
  mockDataPath: string;              // Required: ./mock-data
  recordMode?: boolean;
  failOnMissingMock?: boolean;
  activationMode?: 'always' | 'client_id_header' | 'off';
  clientId?: string;                 // Lane id (or MOCKIFYER_CLIENT_ID)
  useGlobalAxios?: boolean;          // axios package
  useGlobalFetch?: boolean;          // fetch package
  runtimeMode?: 'on' | 'launch_client' | 'manual' | 'off';  // React Native startup (manual aliases: e2e/maestro/gui/toggle)
  recordNewMocksAsPassthrough?: boolean;
  refreshPassthroughRecordings?: boolean;
  useSimilarMatch?: boolean;
  useSimilarMatchCheckResponse?: boolean;
  defaultScenario?: string;
  dateManipulation?: {
    fixedDate?: string | Date;
    offset?: number;
    timezone?: string;
  };
  generateTests?: {
    enabled?: boolean;
    framework?: 'jest' | 'vitest' | 'mocha';
    outputPath?: string;
  };
  proxy?: {                          // fetch: dashboard Redis proxy
    baseUrl?: string;
    strictLaneScenario?: boolean;
  };
}`

export const KEY_FEATURES = [
  {
    icon: '🎭',
    title: 'Switchable scenario worlds',
    description: 'trips-empty, trips-one, trips-many — flip between complete mock datasets at runtime from your dev menu',
  },
  {
    icon: '🛤️',
    title: 'Client lanes',
    description: 'Per-device isolation via Redis/SQLite; your phone tests trips-empty while a colleague tests trips-many',
  },
  {
    icon: '📡',
    title: 'Atlas: Press t to trace',
    description: 'Metro terminal t key starts live hop capture with nested call trees, payload search, and HTML docs',
  },
  {
    icon: '📅',
    title: 'Deterministic dates',
    description: 'Fix dates per scenario so "check-in opens today" stays stable; eliminates time-dependent flakes',
  },
  {
    icon: '🎬',
    title: 'Maestro E2E',
    description: 'Launch arguments lock the mock world on every test run — no API flakes, same state guaranteed',
  },
  {
    icon: '🔒',
    title: 'Record & replay',
    description: 'Capture live axios/fetch responses as JSON; replay offline in dev and CI',
  },
  {
    icon: '📊',
    title: 'Dashboard with Date Config',
    description: 'Manage scenarios, client lanes, network hops, and per-scenario date overrides in one UI',
  },
  {
    icon: '🎚️',
    title: 'Runtime toggle (opt-in)',
    description: 'Start disabled, enableMockifyer() from a dev switch; zero overhead when off',
  },
  {
    icon: '🤖',
    title: 'MCP for AI (experimental)',
    description: 'Cursor/Claude: "set my lane to trips-empty" or "override booking status to CONFIRMED"',
  },
  {
    icon: '📱',
    title: 'React Native + Expo',
    description: 'Hybrid storage, Metro sync, device-to-repo two-way sync, launch_client mode',
  },
  {
    icon: '🔍',
    title: 'GraphQL matching',
    description: 'Normalized query + sorted variables — reliable replay for GraphQL APIs',
  },
  {
    icon: '🔗',
    title: 'Request correlation',
    description: 'x-mockifyer-request-id headers to trace multi-hop outbound chains',
  },
] as const

export const ACTIVATION_MODE_DOCS = [
  {
    mode: 'always',
    description: 'Default. Every outbound request uses Mockifyer (subject to excludedUrls).',
  },
  {
    mode: 'client_id_header',
    description:
      'Only when X-Mockifyer-Client-Id is set on the request. Ideal for multi-service graphs and opt-in test lanes.',
  },
  {
    mode: 'off',
    description: 'Plain HTTP — no mock lookup or recording.',
  },
] as const

export const MCP_TOOLS = [
  'mockifyer_get_mock_ai_context — lightweight fields/schema for AI',
  'mockifyer_search_mocks / mockifyer_list_mocks',
  'mockifyer_set_field_overrides / mockifyer_copy_array_item',
  'mockifyer_list_scenarios / mockifyer_set_scenario / mockifyer_create_scenario',
  'mockifyer_list_client_lanes / mockifyer_set_client_lane_scenario',
  'mockifyer_get_endpoint_stats',
] as const

export interface GuideItem {
  href: string
  label: string
}

export const GUIDE_ITEMS: GuideItem[] = [
  { href: '/guides/mock-at-the-network-edge', label: 'Mock at the Network Edge' },
  { href: '/guides/how-to-mock-api-calls-in-react-native', label: 'How to Mock API Calls in React Native' },
  { href: '/guides/reproduce-tester-bugs', label: 'Reproduce Tester Bugs' },
  { href: '/guides/stable-react-native-e2e', label: 'Stable React Native E2E' },
  { href: '/guides/mock-drift', label: 'Stop Mock Drift' },
  { href: '/guides/mockifyer-atlas', label: 'Mockifyer Atlas: Architecture Visualization' },
  { href: '/guides/how-atlas-works', label: 'How Atlas Works' },
  { href: '/guides/atlas-from-playwright', label: 'Generate Atlas from Playwright E2E' },
  { href: '/guides/react-native-without-msw', label: 'React Native: Handlers vs Recording' },
  { href: '/guides/mockifyer-vs-playwright', label: 'Mockifyer vs Playwright only' },
  { href: '/guides/browser-record-replay', label: 'Record and Replay HTTP in the Browser' },
  { href: '/guides/streaming', label: 'Mocking SSE and Streaming APIs' },
  { href: '/guides/resfeber-e2e', label: 'Testing a Real Travel App Against Third-Party APIs' },
]
