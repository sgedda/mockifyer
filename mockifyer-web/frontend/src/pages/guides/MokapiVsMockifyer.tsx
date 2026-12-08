import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Link } from 'react-router-dom'
import { ArrowLeft, ExternalLink, CheckCircle2 } from 'lucide-react'
import CodeBlock from '@/components/CodeBlock'

export default function MokapiVsMockifyer() {
  return (
    <div className="mx-auto max-w-[900px] px-5 py-16 space-y-12">
      <header>
        <Link to="/">
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Home
          </Button>
        </Link>
        <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight" id="mokapi-vs-mockifyer">
          Mokapi or Mockifyer? Two Ways to Record and Replay API Traffic
        </h1>
        <p className="text-muted-foreground mt-4 text-lg">
          Mokapi records at the proxy layer with OpenAPI validation. Mockifyer records inside your app without specs. 
          Both solve record-and-replay — choose based on your stack and workflow.
        </p>
      </header>

      <section id="overview">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">What They Do</h2>
        
        <div className="grid md:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-xl flex items-center gap-2">
                Mokapi
                <a 
                  href="https://github.com/marle3003/mokapi" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="text-muted-foreground hover:text-foreground transition-colors"
                  aria-label="View Mokapi on GitHub"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                <strong className="text-foreground">Approach:</strong> Standalone Go server that acts as a mock or proxy. 
                Driven by OpenAPI and AsyncAPI specs. Record real traffic by forwarding requests to backends and saving 
                responses, then replay from recordings.json.
              </p>
              <p className="text-sm text-muted-foreground">
                <strong className="text-foreground">Protocols:</strong> HTTP/REST, Kafka, MQTT, WebSocket, LDAP, SMTP/IMAP
              </p>
              <p className="text-sm text-muted-foreground">
                <strong className="text-foreground">When to choose:</strong> Backend/QA teams, spec-first APIs, 
                non-JavaScript clients, or when you need Kafka/MQTT mocking.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-xl flex items-center gap-2">
                Mockifyer
                <a 
                  href="https://github.com/sgedda/mockifyer" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="text-muted-foreground hover:text-foreground transition-colors"
                  aria-label="View Mockifyer on GitHub"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                <strong className="text-foreground">Approach:</strong> Records inside the JavaScript application 
                (axios/fetch). No separate server or proxy. One JSON file per request under mock-data/, organized 
                by scenario. Works in Node.js, React Native, and browsers.
              </p>
              <p className="text-sm text-muted-foreground">
                <strong className="text-foreground">Protocols:</strong> HTTP only (fetch and axios)
              </p>
              <p className="text-sm text-muted-foreground">
                <strong className="text-foreground">When to choose:</strong> JavaScript apps (Node, React Native, Expo), 
                per-endpoint live vs mock control, dashboard UI, or when OpenAPI specs are unavailable.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      <section id="recording">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">How Recording Works</h2>

        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Mokapi: Proxy-Based Recording</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Mokapi sits between your app and the real backend. A JavaScript handler forwards requests and 
              appends responses to recordings.json. The{' '}
              <a 
                href="https://mokapi.io/resources/blogs/record-and-replay-api-interactions" 
                target="_blank" 
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                official Mokapi record-and-replay guide
              </a>
              {' '}recommends a forwarding handler plus a recording handler with <code className="bg-muted px-1 rounded text-xs">priority: -1</code> so 
              recording happens after the response is populated.
            </p>

            <CodeBlock 
              language="javascript" 
              code={`import { on } from 'mokapi'
import { fetch } from 'mokapi/http'
import { read, writeString } from 'mokapi'

export default async function() {
  // Forward requests (default priority)
  on('http', async (request, response) => {
    const url = getForwardUrl(request)
    const res = await fetch(url, {
      method: request.method,
      body: request.body,
      headers: request.header,
    })
    response.statusCode = res.statusCode
    response.headers = res.headers
    response.data = res.json() // or response.body for non-JSON
  })

  // Record after forwarding (priority: -1)
  on('http', (request, response) => {
    let data = []
    try {
      data = JSON.parse(read('./recordings.json'))
    } catch {}
    data.push({ request, response })
    writeString('./recordings.json', JSON.stringify(data, null, 2))
  }, { priority: -1 })
}`} 
            />

            <div className="bg-blue-50 dark:bg-blue-950/30 p-4 rounded-md border border-blue-200 dark:border-blue-800">
              <p className="text-sm text-blue-900 dark:text-blue-200">
                <strong>OpenAPI Validation:</strong> When an OpenAPI spec is loaded, Mokapi validates traffic 
                against it while recording. The{' '}
                <a 
                  href="https://mokapi.io/resources/blogs/record-and-replay-api-interactions" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="underline"
                >
                  Mokapi guide
                </a>
                {' '}recommends sanitizing tokens before committing recordings.json.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Mockifyer: In-App Recording</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Mockifyer patches axios or fetch inside your application. When recording is on, 
              outbound requests are saved as individual JSON files under mock-data/&lt;scenario&gt;/. 
              Selective recording (default) saves request-only stubs to _scratch and keeps calls on the live API 
              until you activate them in the dashboard.
            </p>

            <CodeBlock 
              language="typescript" 
              code={`// Node.js with axios
import { setupMockifyer } from '@sgedda/mockifyer-axios'

setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: process.env.MOCKIFYER_RECORD === 'true',
  recordNewMocksAsPassthrough: true, // selective recording
})

// React Native with fetch
import { setupMockifyerForReactNative } from '@sgedda/mockifyer-fetch'

setupMockifyerForReactNative({
  mockDataPath: './mock-data',
  recordMode: __DEV__ && process.env.EXPO_PUBLIC_MOCKIFYER_RECORD === 'true',
  useGlobalFetch: true,
})`} 
            />

            <p className="text-sm text-muted-foreground">
              Run with <code className="bg-muted px-1 rounded text-xs">MOCKIFYER_RECORD=true</code> to capture traffic. 
              Each request gets its own file (e.g. <code className="bg-muted px-1 rounded text-xs">GET_api_users_12345.json</code>).
            </p>

            <div className="bg-amber-50 dark:bg-amber-950/30 p-4 rounded-md border border-amber-200 dark:border-amber-800">
              <p className="text-sm text-amber-900 dark:text-amber-200">
                <strong>No automatic header redaction during recording:</strong> Mockifyer saves request and response 
                headers as-is to the JSON files. Authorization headers, API keys, and other credentials are written 
                unredacted. Review and sanitize sensitive headers manually before committing recordings. The dashboard's 
                Network view and Atlas maps do redact auth headers for display, but the stored mock files do not.
              </p>
            </div>
          </CardContent>
        </Card>
      </section>

      <section id="replay">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">How Replay Works</h2>

        <div className="grid md:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Mokapi Replay</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Swap the forwarding script for a replay script. Load recordings.json and match incoming requests 
                by method, path, and query. Copy the recorded status, headers, and body into the response. The 
                backend doesn't need to be reachable.
              </p>
              <CodeBlock 
                language="javascript" 
                code={`import { on } from 'mokapi'
import { read } from 'mokapi'

export default function() {
  const data = JSON.parse(read('./recordings.json'))
  
  on('http', (request, response) => {
    const rec = data.find(r => 
      r.request.method === request.method &&
      r.request.path === request.path
    )
    if (rec) {
      response.statusCode = rec.response.statusCode
      response.headers = rec.response.headers
      response.data = rec.response.data
    } else {
      response.statusCode = 404
    }
  })
}`} 
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Mockifyer Replay</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Turn recording off. Mockifyer intercepts axios/fetch and matches requests against the JSON files 
                in mock-data/&lt;scenario&gt;/. If a match is found, the recorded response is returned. 
                If not found and <code className="bg-muted px-1 rounded text-xs">alwaysUseRealApi: false</code>, 
                an error is thrown. If <code className="bg-muted px-1 rounded text-xs">alwaysUseRealApi: true</code>, 
                the request goes to the real API.
              </p>
              <CodeBlock 
                language="bash" 
                code="# Recording off, replay from mocks
npm start" 
              />
              <p className="text-sm text-muted-foreground">
                Switch scenarios with <code className="bg-muted px-1 rounded text-xs">MOCKIFYER_SCENARIO=trips-empty</code> or 
                via the dashboard. Each scenario is a folder with its own set of mocks.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      <section id="comparison">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Feature Comparison</h2>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b">
                <th className="text-left p-3 font-semibold">Feature</th>
                <th className="text-left p-3 font-semibold">Mokapi</th>
                <th className="text-left p-3 font-semibold">Mockifyer</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Architecture</td>
                <td className="p-3">Standalone server/proxy</td>
                <td className="p-3">In-app interceptor</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Language</td>
                <td className="p-3">Go + JavaScript scripting</td>
                <td className="p-3">JavaScript/TypeScript</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Spec-driven</td>
                <td className="p-3">Yes (OpenAPI, AsyncAPI)</td>
                <td className="p-3">No</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Record from real APIs</td>
                <td className="p-3">✓ (via proxy + forwarding script)</td>
                <td className="p-3">✓ (in-app)</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Protocols</td>
                <td className="p-3">HTTP, Kafka, MQTT, WebSocket, LDAP, SMTP</td>
                <td className="p-3">HTTP only</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">React Native</td>
                <td className="p-3">Requires network proxy config</td>
                <td className="p-3">✓ Native support (fetch on device)</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Recording storage</td>
                <td className="p-3">Single recordings.json (or custom script)</td>
                <td className="p-3">One JSON file per request</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Scenarios</td>
                <td className="p-3">Custom scripting</td>
                <td className="p-3">✓ Folder-based scenarios</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Per-endpoint live vs mock</td>
                <td className="p-3">Custom scripting</td>
                <td className="p-3">✓ Domain-path rules + dashboard</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Date freezing</td>
                <td className="p-3">Custom scripting</td>
                <td className="p-3">✓ getCurrentDate()</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Dashboard UI</td>
                <td className="p-3">✓ Built-in (request/response viewer)</td>
                <td className="p-3">✓ Optional package</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Request tracing</td>
                <td className="p-3">Request logs</td>
                <td className="p-3">✓ Atlas (nested hop maps, t key)</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Multi-client isolation</td>
                <td className="p-3">Custom scripting</td>
                <td className="p-3">✓ Client lanes (Redis/SQLite)</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">GraphQL matching</td>
                <td className="p-3">Basic (via spec)</td>
                <td className="p-3">✓ Normalized query + variables</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Drift detection</td>
                <td className="p-3">Schema validation during recording</td>
                <td className="p-3">✓ CLI (re-record + git diff)</td>
              </tr>
              <tr className="border-b hover:bg-accent/50">
                <td className="p-3 font-medium">Header redaction during recording</td>
                <td className="p-3">Manual (guide recommends sanitizing)</td>
                <td className="p-3">No (manual review required)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="when-to-pick">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">When to Pick Which</h2>

        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Choose Mokapi When...</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>You have OpenAPI or AsyncAPI specs and want validation at runtime</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>Your team prefers a spec-first approach (design API, generate mocks)</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>You need to mock protocols beyond HTTP: Kafka, MQTT, LDAP, or SMTP</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>Clients are non-JavaScript (Python, Go, Java) and can point to a proxy</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>Backend/QA teams want a standalone mock server separate from application code</span>
              </li>
            </ul>
          </CardContent>
        </Card>

        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Choose Mockifyer When...</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>Your app is JavaScript/TypeScript (Node.js, React Native, Expo, or browser)</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>You want to record on-device in React Native without network proxy configuration</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>OpenAPI specs don't exist or are out of date, but you need mocks now</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>You need scenario switching, date freezing, and per-endpoint live vs mock control</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>Multi-service request tracing (Atlas) matters for understanding nested API calls</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                <span>Deterministic Maestro/Detox E2E tests with launch arguments are part of your workflow</span>
              </li>
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Can They Work Together?</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              <strong className="text-foreground">Yes.</strong> Mokapi and Mockifyer solve overlapping problems but 
              operate at different layers. You could use Mokapi for backend service mocking (Kafka, OpenAPI validation) 
              and Mockifyer for frontend/mobile record-replay. They don't conflict.
            </p>
            <p className="text-sm text-muted-foreground">
              For example: a React Native app uses Mockifyer for HTTP mocking while backend services use 
              Mokapi for Kafka and AsyncAPI validation. The app doesn't know Mokapi exists, and Mokapi 
              doesn't interfere with Mockifyer's fetch interception.
            </p>
          </CardContent>
        </Card>
      </section>

      <section id="links">
        <h2 className="text-3xl font-semibold tracking-tight mb-4">Learn More</h2>

        <div className="grid md:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Mokapi Resources</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <a 
                href="https://mokapi.io/" 
                target="_blank" 
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-sm text-primary hover:underline"
              >
                <ExternalLink className="h-3 w-3" />
                Mokapi Official Site
              </a>
              <a 
                href="https://github.com/marle3003/mokapi" 
                target="_blank" 
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-sm text-primary hover:underline"
              >
                <ExternalLink className="h-3 w-3" />
                Mokapi GitHub
              </a>
              <a 
                href="https://mokapi.io/resources/blogs/record-and-replay-api-interactions" 
                target="_blank" 
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-sm text-primary hover:underline"
              >
                <ExternalLink className="h-3 w-3" />
                Record and Replay Real API Traffic (Official Guide)
              </a>
              <a 
                href="https://mokapi.io/docs/kafka/overview" 
                target="_blank" 
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-sm text-primary hover:underline"
              >
                <ExternalLink className="h-3 w-3" />
                Kafka Mocking Documentation
              </a>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Mockifyer Resources</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <Link to="/getting-started" className="flex items-center gap-2 text-sm text-primary hover:underline">
                Getting Started
              </Link>
              <Link to="/guides/how-to-mock-api-calls-in-react-native" className="flex items-center gap-2 text-sm text-primary hover:underline">
                How to Mock API Calls in React Native
              </Link>
              <Link to="/guides/react-native-without-msw" className="flex items-center gap-2 text-sm text-primary hover:underline">
                MSW vs Recording in React Native
              </Link>
              <Link to="/guides/mock-drift" className="flex items-center gap-2 text-sm text-primary hover:underline">
                Stop Mock Drift
              </Link>
              <Link to="/guides/mockifyer-atlas" className="flex items-center gap-2 text-sm text-primary hover:underline">
                Mockifyer Atlas: Visualize Architecture
              </Link>
            </CardContent>
          </Card>
        </div>
      </section>

      <section id="next-steps" className="border-t border-border pt-10">
        <p className="text-muted-foreground mb-4">Ready to try record-and-replay mocking?</p>
        <div className="flex flex-wrap gap-3">
          <Link to="/getting-started">
            <Button>Get Started with Mockifyer</Button>
          </Link>
          <a 
            href="https://mokapi.io/" 
            target="_blank" 
            rel="noopener noreferrer"
          >
            <Button variant="outline">
              Visit Mokapi
              <ExternalLink className="ml-2 h-4 w-4" />
            </Button>
          </a>
          <Link to="/comparisons">
            <Button variant="outline">Compare with MSW, Nock, Polly</Button>
          </Link>
        </div>
      </section>
    </div>
  )
}
