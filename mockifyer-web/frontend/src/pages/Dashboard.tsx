import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { ArrowLeft } from 'lucide-react'
import CodeBlock from '@/components/CodeBlock'
import { MCP_TOOLS } from '@/lib/product-docs'
import { ImageLightbox } from '@/components/ImageLightbox'

const MCP_DEMO_VIDEO = '/videos/mcp-demo/cursor-agent-discover-weather.mp4'
const MCP_DEMO_POSTER = '/videos/mcp-demo/prompt2-full-weather-body.png'

const MCP_DEMO_SHOTS = [
  {
    src: MCP_DEMO_POSTER,
    alt: 'Cursor agent chat on Grok 4.7 High printing the recorded Open-Meteo forecast JSON beside the Wanderweird Discover screen for Atlantis Boardwalk at 13 degrees and wind 18.6.',
    caption: 'Prompt 2. The chat prints the recorded forecast body. Discover shows 13° and wind 18.6.',
  },
  {
    src: '/videos/mcp-demo/prompt3-set-503.png',
    alt: 'Cursor agent chat after the prompt to make weather return a 503 after 2 seconds. The agent calls mockifyer_set_mock_behavior. Discover still shows 13 degrees before reload.',
    caption: 'Prompt 3. The model calls mockifyer_set_mock_behavior. The screen has not reloaded yet.',
  },
  {
    src: '/videos/mcp-demo/discover-degraded-18c.png',
    alt: 'Wanderweird Discover for Atlantis Boardwalk after reload, showing fallback weather of 18 degrees and wind 9.',
    caption: 'After reload. Wander-api treats the 503 as weather failure and shows 18° and wind 9.',
  },
  {
    src: '/videos/mcp-demo/dashboard-network-503.png',
    alt: 'Mockifyer dashboard Network list filtered to forecast. A mock hit of GET /v1/forecast returns HTTP 503 in 2003 milliseconds.',
    caption: 'Dashboard Network, filtered to forecast. The mock hit is 503 in about 2003 ms.',
  },
] as const

export default function Dashboard() {
  return (
    <div className="mx-auto max-w-[1200px] px-5 py-16 space-y-16">
      <header>
        <Link to="/">
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Home
          </Button>
        </Link>
        <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight">
          Dashboard & Tooling
        </h1>
        <p className="text-muted-foreground mt-4 text-lg max-w-3xl">
          Optional tooling on top of the core libraries: Dashboard UI, Atlas tracing, and MCP integration
        </p>
      </header>

      {/* Dashboard */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Dashboard UI</CardTitle>
            <CardDescription className="text-base">
              Web interface for managing scenarios, client lanes, and network traffic
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div>
              <p className="text-muted-foreground leading-relaxed mb-4">
                <strong className="text-foreground">@sgedda/mockifyer-dashboard</strong> runs locally to manage scenarios, client lanes, 
                network hops, and Date Config. With Redis or SQLite, it proxies traffic so each device/app 
                has its own isolated mock world.
              </p>
              <ul className="space-y-2 text-sm text-muted-foreground">
                {['Active scenario and client lane management', 'Browse and edit JSON mocks for each world', 'Network view: live hops filtered by lane', 'Date Config: per-scenario date overrides', 'Domain-path rules: control which endpoints to record/mock'].map((item) => (
                  <li key={item} className="flex gap-2">
                    <span className="text-primary">•</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <CodeBlock
              language="bash"
              code={`npx @sgedda/mockifyer-dashboard --path ./mock-data`}
            />
            <Link to="/config-reference">
              <Button variant="outline" size="sm">
                Configuration Reference
              </Button>
            </Link>
          </CardContent>
        </Card>
      </section>

      {/* Network */}
      <section id="network">
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Network View</CardTitle>
            <CardDescription className="text-base">
              Live HTTP traffic filtered by client lane and scenario
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <p className="text-muted-foreground leading-relaxed">
              The dashboard's <strong className="text-foreground">Network</strong> page shows every HTTP request in real-time,
              with filtering by client ID and scenario. View the status, duration, and whether each request was a hit (served from mock) or miss (called the real API).
            </p>
            <ul className="space-y-2 text-sm text-muted-foreground">
              {['Filter by client ID to see one device\'s traffic', 'Filter by scenario to isolate a test world', 'Click any request to view full request/response details', 'Export requests as curl commands from the mock editor'].map((item) => (
                <li key={item} className="flex gap-2">
                  <span className="text-primary">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <CodeBlock
              language="bash"
              code={`# Start the dashboard and navigate to http://localhost:3002/network
npx @sgedda/mockifyer-dashboard --path ./mock-data`}
            />
          </CardContent>
        </Card>
      </section>

      {/* Atlas */}
      <section id="atlas">
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Atlas: Live Tracing with the <code className="text-sm">t</code> Key</CardTitle>
            <CardDescription className="text-base">
              Press <code className="text-sm">t</code> in the Metro terminal to capture and visualize nested HTTP calls
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <p className="text-muted-foreground leading-relaxed">
              When running React Native with Metro, press <code className="text-xs bg-muted px-1 py-0.5 rounded border border-border">t</code> to 
              start <strong className="text-foreground">Atlas capture</strong>. A browser opens showing a live stream of correlated, nested 
              HTTP calls as an expandable/collapsible tree: app → BFF → downstream services.
            </p>
            <ul className="space-y-2 text-sm text-muted-foreground">
              {['View request/response payloads with inline search', 'Find booking data the UI doesn\'t display yet', 'Trace error chains across multiple hops', 'Verify what actually went over the wire', 'Press t again to stop and render searchable HTML docs'].map((item) => (
                <li key={item} className="flex gap-2">
                  <span className="text-primary">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="p-4 rounded-lg bg-muted/50 border border-border">
              <p className="text-sm text-foreground">
                <strong>Atlas vs Network view:</strong> <span className="text-muted-foreground">The dashboard's Network tab shows live traffic hop-by-hop. 
                Atlas maps and searches across an entire captured session, generating AI-ready documentation.</span>
              </p>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* MCP */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">MCP Integration</CardTitle>
            <CardDescription className="text-base">
              AI tools for Cursor and Claude Desktop
              <span className="inline-flex items-center bg-amber-100 dark:bg-amber-900/30 text-amber-900 dark:text-amber-200 text-xs px-2 py-0.5 rounded ml-2">
                Experimental
              </span>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <p className="text-muted-foreground leading-relaxed">
              <strong className="text-foreground">@sgedda/mockifyer-mcp</strong> exposes dashboard APIs to Cursor and Claude Desktop 
              via Model Context Protocol. Tell your AI: "set my lane to trips-empty" or "override booking status to CONFIRMED".
            </p>
            <div>
              <h3 className="font-semibold mb-3">Available MCP Tools</h3>
              <ul className="space-y-2 text-sm text-muted-foreground">
                {MCP_TOOLS.map((tool) => (
                  <li key={tool} className="flex gap-2">
                    <span className="text-primary">•</span>
                    <span className="font-mono text-xs">{tool}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-6 p-4 rounded-lg bg-muted/50 border border-border">
              <h3 className="font-semibold mb-2">MCP Explain Tools</h3>
              <p className="text-sm text-muted-foreground mb-2">
                Two specialized tools help trace response values and diagnose crashes:
              </p>
              <ul className="space-y-2 text-sm text-muted-foreground">
                <li className="flex gap-2">
                  <span className="text-primary">•</span>
                  <span><code className="text-xs bg-muted px-1 py-0.5 rounded border">mockifyer_explain_value</code> — Explains where a response value comes from: which mock file, what overrides modified it (field/date/lane), original vs effective value, and hop chain.</span>
                </li>
                <li className="flex gap-2">
                  <span className="text-primary">•</span>
                  <span><code className="text-xs bg-muted px-1 py-0.5 rounded border">mockifyer_explain_incident</code> — Analyzes crashes with preceding network hops and heuristic suspects (weird 200s, GraphQL errors, mock misses).</span>
                </li>
              </ul>
            </div>
            <p className="text-sm text-muted-foreground">
              <a href="#mcp-demo" className="text-primary hover:underline">See it in action</a> is a Cursor agent chat driving these tools against the Wanderweird demo.
            </p>
          </CardContent>
        </Card>
      </section>

      <section id="mcp-demo">
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">See it in action</CardTitle>
            <CardDescription className="text-base">
              A Cursor agent chat (Grok 4.7 High, agent mode) choosing the Mockifyer tools itself
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <p className="text-muted-foreground leading-relaxed">
              The prompts below were typed in plain language. The model picked the tools, including{' '}
              <code className="text-xs bg-muted px-1 py-0.5 rounded border">mockifyer_set_mock_behavior</code> for the 503 and the delay.
              The app is Wanderweird on the web, Discover, Atlantis Boardwalk. The dashboard is the local sqlite dashboard.
              Chat needs an editor with MCP support and a model that can call tools. The dashboard and the mocks work without one.
            </p>

            <figure>
              <video
                controls
                preload="none"
                playsInline
                poster={MCP_DEMO_POSTER}
                width={1280}
                height={800}
                className="w-full rounded border"
                aria-label="Cursor agent chat driving Mockifyer through Discover calls, the full weather body, and a 503 after 2 seconds. Playback is sped up 4 times."
              >
                <source src={MCP_DEMO_VIDEO} type="video/mp4" />
                Your browser does not support the video tag.{' '}
                <a href={MCP_DEMO_VIDEO} className="text-primary underline">
                  Download the video
                </a>
              </video>
              <figcaption className="text-xs text-muted-foreground mt-1 italic">
                2:27. This is the raw 9:49 recording sped up 4×. The model spends about two minutes on each prompt, mostly thinking and reading files.
              </figcaption>
            </figure>

            <div>
              <h4 className="font-semibold mb-2">Prompts</h4>
              <ol className="space-y-3 text-sm text-muted-foreground list-decimal pl-5">
                <li>
                  <span className="text-foreground">&quot;What API calls did the Discover screen just make, and what did each return?&quot;</span>
                  <span className="block mt-1">The agent lists the Discover hops and what each one returned: the Open-Meteo forecast, the country lookup, the advice slip, and the activity.</span>
                </li>
                <li>
                  <span className="text-foreground">&quot;Show me the full weather response and which fields the app actually uses.&quot;</span>
                  <span className="block mt-1">
                    The chat prints the recorded Open-Meteo body. <code className="text-xs bg-muted px-1 py-0.5 rounded border">mockifyer_get_mock</code> returns that full recording, and so does <code className="text-xs bg-muted px-1 py-0.5 rounded border">mockifyer_get_mock_ai_context</code> with <code className="text-xs bg-muted px-1 py-0.5 rounded border">mode: &quot;full&quot;</code>. Discover only renders <code className="text-xs bg-muted px-1 py-0.5 rounded border">temperature_2m</code> and <code className="text-xs bg-muted px-1 py-0.5 rounded border">wind_speed_10m</code> (13° and 18.6 in this take).
                  </span>
                </li>
                <li>
                  <span className="text-foreground">&quot;Make that weather call return a 503 after 2 seconds.&quot;</span>
                  <span className="block mt-1">
                    The model calls <code className="text-xs bg-muted px-1 py-0.5 rounded border">mockifyer_set_mock_behavior</code> with status 503 and a 2000 ms delay. Reloading Discover shows the degraded fallback, 18° and wind 9. The dashboard Network view shows the forecast mock hit as 503 in about 2003 ms.
                  </span>
                </li>
                <li>
                  <span className="text-foreground">&quot;Clear that again.&quot;</span>
                  <span className="block mt-1">Optional. The same tool clears both overrides, and a reload serves the saved forecast again.</span>
                </li>
              </ol>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              {MCP_DEMO_SHOTS.map((shot) => (
                <figure key={shot.src} className="space-y-2">
                  <ImageLightbox
                    src={shot.src}
                    alt={shot.alt}
                    caption={shot.caption}
                    thumbnailClassName="block w-full"
                  >
                    <img
                      src={shot.src}
                      alt={shot.alt}
                      width={1280}
                      height={800}
                      loading="lazy"
                      decoding="async"
                      className="w-full rounded border"
                    />
                  </ImageLightbox>
                  <figcaption className="text-xs text-muted-foreground">{shot.caption}</figcaption>
                </figure>
              ))}
            </div>

            <div>
              <h4 className="font-semibold mb-2">Setup</h4>
              <p className="text-sm text-muted-foreground mb-3">
                Start the dashboard, point the MCP server at it, and run the services in replay. Recording is an environment variable on the services. The MCP server has no start or stop recording tool.
              </p>
              <CodeBlock
                language="bash"
                code={`npx @sgedda/mockifyer-dashboard --provider sqlite --path ./mock-data --port 3002 --host 127.0.0.1`}
              />
              <p className="text-sm text-muted-foreground mt-3 mb-2">
                Cursor (<code className="text-xs bg-muted px-1 py-0.5 rounded border">.cursor/mcp.json</code>) and VS Code use the same server block:
              </p>
              <CodeBlock
                language="json"
                code={`{
  "mcpServers": {
    "mockifyer": {
      "command": "npx",
      "args": ["@sgedda/mockifyer-mcp"],
      "env": { "MOCKIFYER_DASHBOARD_URL": "http://127.0.0.1:3002" }
    }
  }
}`}
              />
              <p className="text-sm text-muted-foreground mt-3 mb-2">
                Replay the Wanderweird services through that dashboard. After the mocks exist, set <code className="text-xs bg-muted px-1 py-0.5 rounded border">MOCKIFYER_RECORD=false</code> so a miss is not recorded again:
              </p>
              <CodeBlock
                language="bash"
                code={`MOCKIFYER_RUNTIME=proxy \\
MOCKIFYER_PROXY_URL=http://127.0.0.1:3002 \\
MOCKIFYER_ACTIVATION_MODE=always \\
MOCKIFYER_RECORD=false \\
npm run dev`}
              />
              <p className="text-sm text-muted-foreground mt-3">
                The page in the video is <code className="text-xs bg-muted px-1 py-0.5 rounded border">npm run web:demo</code> from <code className="text-xs bg-muted px-1 py-0.5 rounded border">example-projects/wanderweird-travel/apps/mobile</code>.
              </p>
            </div>

            <div className="p-4 rounded-lg bg-muted/50 border border-border space-y-2">
              <h4 className="font-semibold">Before you record</h4>
              <ul className="space-y-2 text-sm text-muted-foreground">
                <li className="flex gap-2">
                  <span className="text-primary">•</span>
                  <span>Record once with <code className="text-xs bg-muted px-1 py-0.5 rounded border">MOCKIFYER_RECORD=true</code> and <code className="text-xs bg-muted px-1 py-0.5 rounded border">MOCKIFYER_RECORD_RESPONSES=true</code>, then restart in replay. Do not start the dashboard with <code className="text-xs bg-muted px-1 py-0.5 rounded border">MOCKIFYER_RECORD_RESPONSES=false</code>. The Wanderweird <code className="text-xs bg-muted px-1 py-0.5 rounded border">dashboard:sqlite</code> script sets that variable, and it forces request-only stubs, so the weather body is empty.</span>
                </li>
                <li className="flex gap-2">
                  <span className="text-primary">•</span>
                  <span>Plain <code className="text-xs bg-muted px-1 py-0.5 rounded border">npm run dev</code> is filesystem runtime. Those files and the sqlite dashboard are different stores, and filesystem replay does not apply a status or delay saved in the dashboard. <code className="text-xs bg-muted px-1 py-0.5 rounded border">MOCKIFYER_RUNTIME=proxy</code> sends the calls through the dashboard, which does.</span>
                </li>
                <li className="flex gap-2">
                  <span className="text-primary">•</span>
                  <span>Proxy activation defaults to <code className="text-xs bg-muted px-1 py-0.5 rounded border">client_id_header</code>. The web demo does not send a client id, so set <code className="text-xs bg-muted px-1 py-0.5 rounded border">MOCKIFYER_ACTIVATION_MODE=always</code>. <code className="text-xs bg-muted px-1 py-0.5 rounded border">dev:proxy</code> leaves the default and also sets <code className="text-xs bg-muted px-1 py-0.5 rounded border">MOCKIFYER_RECORD_RESPONSES=false</code>.</span>
                </li>
                <li className="flex gap-2">
                  <span className="text-primary">•</span>
                  <span>The forecast mock has to be <strong className="text-foreground">Use saved mock</strong>. A passthrough mock ignores <code className="text-xs bg-muted px-1 py-0.5 rounded border">statusOverride</code> and <code className="text-xs bg-muted px-1 py-0.5 rounded border">responseDelayMs</code>. The app's own Discover hop should stay passthrough, so wander-api still runs and can fall back when weather returns 503.</span>
                </li>
              </ul>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Advanced Features */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Response Manipulation</CardTitle>
            <CardDescription className="text-base">
              Override status codes, add delays, and modify field values at replay time
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div>
              <h3 className="font-semibold mb-2">Status Override & Response Delay</h3>
              <p className="text-sm text-muted-foreground mb-2">
                Simulate errors and latency without re-recording. Set <code className="text-xs bg-muted px-1 py-0.5 rounded border">statusOverride</code> (e.g., 500, 429, 404) and <code className="text-xs bg-muted px-1 py-0.5 rounded border">responseDelayMs</code> on any mock via the dashboard or <code className="text-xs bg-muted px-1 py-0.5 rounded border">mockifyer_set_mock_behavior</code> MCP tool.
              </p>
            </div>
            <div>
              <h3 className="font-semibold mb-2">Field Overrides</h3>
              <p className="text-sm text-muted-foreground mb-2">
                Modify specific response fields without editing the full JSON. Set dot-path overrides (e.g., <code className="text-xs bg-muted px-1 py-0.5 rounded border">trips.0.status = "CONFIRMED"</code>) per mock. Supports replace, extend (merge/append), and remove modes.
              </p>
            </div>
            <div>
              <h3 className="font-semibold mb-2">Override Groups</h3>
              <p className="text-sm text-muted-foreground mb-2">
                Bundle field overrides across multiple mocks into named groups, then apply the entire group per client lane. Ideal for testing different UI states without duplicating scenarios.
              </p>
            </div>
            <div>
              <h3 className="font-semibold mb-2">Response Date Overrides</h3>
              <p className="text-sm text-muted-foreground mb-2">
                Automatically shift date fields in responses (e.g., <code className="text-xs bg-muted px-1 py-0.5 rounded border">checkInDate</code>) relative to the per-scenario date config. Keeps test data fresh without re-recording.
              </p>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Fixture Pool */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Fixture Pool</CardTitle>
            <CardDescription className="text-base">
              Reusable promoted responses with <code className="text-sm">$pool</code> refs
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Promote recordings into a shared fixture pool, then reference them from scenario mocks with <code className="text-xs bg-muted px-1 py-0.5 rounded border">$pool</code> refs. 
              Filter arrays by field equality or indices, and apply scenario-specific overrides on top.
            </p>
            <CodeBlock
              language="json"
              code={`{
  "$pool": {
    "id": "trips-list-alice",
    "mode": "document",
    "path": "trips",
    "select": {
      "field": "id",
      "values": ["trip-nyc-checkin"]
    }
  }
}`}
            />
            <p className="text-sm text-muted-foreground">
              See <code className="text-xs bg-muted px-1 py-0.5 rounded border">packages/mockifyer-core/docs/POOL_REFS.md</code> for full syntax.
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Hops & Service Chains */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Hops & Service Chains</CardTitle>
            <CardDescription className="text-base">
              Multi-hop request tracing with <code className="text-sm">x-mockifyer-request-id</code>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Mockifyer traces requests across services via <code className="text-xs bg-muted px-1 py-0.5 rounded border">x-mockifyer-request-id</code> headers. 
              View correlated hop chains in Atlas and the dashboard Network view to debug BFF → downstream calls.
            </p>
            <p className="text-sm text-muted-foreground">
              When service B calls service C during a request from A → B, the same request ID propagates, letting you see the full tree.
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Scenario Management */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Scenario Management</CardTitle>
            <CardDescription className="text-base">
              Export, import, and backup full scenarios
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Back up or share entire scenarios (all mocks + date/proxy/domain-path rules) as a single JSON file. 
              Restore on other machines, CI, or after disasters. Use <strong>Settings → Import / export scenario</strong> in the dashboard or the <code className="text-xs bg-muted px-1 py-0.5 rounded border">/api/scenario-config/export</code> endpoint.
            </p>
            <p className="text-sm text-muted-foreground">
              See <code className="text-xs bg-muted px-1 py-0.5 rounded border">packages/mockifyer-dashboard/SCENARIO_IMPORT_EXPORT.md</code> for full API docs.
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Recording & Security */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Recording Filters & Redaction</CardTitle>
            <CardDescription className="text-base">
              Exclude endpoints and redact sensitive headers/query params
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Control which requests are recorded and strip sensitive data before saving. Configure <code className="text-xs bg-muted px-1 py-0.5 rounded border">recordingExclusions</code> to skip endpoints, 
              and <code className="text-xs bg-muted px-1 py-0.5 rounded border">redactHeaders</code> / <code className="text-xs bg-muted px-1 py-0.5 rounded border">redactQueryParams</code> to remove API keys, tokens, or PII from recorded mocks.
            </p>
            <p className="text-sm text-muted-foreground">
              See <Link to="/config-reference" className="text-primary hover:underline">Configuration Reference</Link> for full setup details.
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Dashboard Auth */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Dashboard Basic Auth</CardTitle>
            <CardDescription className="text-base">
              Password-protect your dashboard with HTTP Basic Authentication
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Secure the dashboard UI with basic auth. Set <code className="text-xs bg-muted px-1 py-0.5 rounded border">MOCKIFYER_DASHBOARD_AUTH_USER</code> and <code className="text-xs bg-muted px-1 py-0.5 rounded border">MOCKIFYER_DASHBOARD_AUTH_PASSWORD</code> environment variables 
              when launching the dashboard. All web requests will require these credentials.
            </p>
            <CodeBlock
              language="bash"
              code={`MOCKIFYER_DASHBOARD_AUTH_USER=admin MOCKIFYER_DASHBOARD_AUTH_PASSWORD=secret123 \\
  npx @sgedda/mockifyer-dashboard --path ./mock-data`}
            />
          </CardContent>
        </Card>
      </section>

      {/* Redis & Storage */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Redis & Disk Mirror</CardTitle>
            <CardDescription className="text-base">
              Optional Redis provider with filesystem fallback
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Use <code className="text-xs bg-muted px-1 py-0.5 rounded border">--provider redis</code> for multi-device lane isolation with shared state. 
              Mocks are stored by content hash in Redis. The disk mirror option writes mocks to the filesystem as a backup while Redis remains the source of truth.
            </p>
            <CodeBlock
              language="bash"
              code={`npx @sgedda/mockifyer-dashboard --provider redis --redis-url redis://localhost:6379`}
            />
          </CardContent>
        </Card>
      </section>

      {/* React Native Error Boundary */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">MockifyerErrorBoundary</CardTitle>
            <CardDescription className="text-base">
              Crash forensics with network context
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Wrap your React Native app with <code className="text-xs bg-muted px-1 py-0.5 rounded border">MockifyerErrorBoundary</code> to capture crashes alongside recent HTTP traffic. 
              View the error stack plus network hops in the dashboard to diagnose why the app crashed after a bad response.
            </p>
            <CodeBlock
              language="tsx"
              code={`import { MockifyerErrorBoundary } from '@sgedda/mockifyer-core/react';

<MockifyerErrorBoundary>
  <App />
</MockifyerErrorBoundary>`}
            />
          </CardContent>
        </Card>
      </section>

      {/* Android Support */}
      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Android Emulator & E2E CI</CardTitle>
            <CardDescription className="text-base">
              Full support for Android emulators with automated CI tests
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Mockifyer works on Android emulators with automatic <code className="text-xs bg-muted px-1 py-0.5 rounded border">10.0.2.2</code> loopback rewriting for localhost APIs. 
              The repo includes a full Android E2E CI workflow (<code className="text-xs bg-muted px-1 py-0.5 rounded border">.github/workflows/e2e-android.yml</code>) 
              that drives the WanderWeird debug APK with Maestro and validates dashboard interactions.
            </p>
            <p className="text-sm text-muted-foreground">
              See <a href="https://github.com/sgedda/mockifyer/pull/492" className="text-primary hover:underline" target="_blank" rel="noopener noreferrer">PR #492</a> for the full Android E2E implementation.
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Next Steps */}
      <section className="border-t border-border pt-12">
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Get Started</CardTitle>
            <CardDescription className="text-base">
              Install and configure dashboard tooling
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid sm:grid-cols-2 gap-4">
              <Link to="/getting-started" className="p-4 rounded-lg border border-border hover:border-primary/40 hover:shadow-lg hover:shadow-primary/5 transition-all">
                <h3 className="font-semibold mb-2">Installation Guide</h3>
                <p className="text-sm text-muted-foreground">Step-by-step setup instructions</p>
              </Link>
              <Link to="/config-reference" className="p-4 rounded-lg border border-border hover:border-primary/40 hover:shadow-lg hover:shadow-primary/5 transition-all">
                <h3 className="font-semibold mb-2">Configuration</h3>
                <p className="text-sm text-muted-foreground">Dashboard settings and options</p>
              </Link>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  )
}
