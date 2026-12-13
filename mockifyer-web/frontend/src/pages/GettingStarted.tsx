import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Link } from 'react-router-dom'
import { CheckCircle2, Code, Zap, BookOpen, Play, Shield, Terminal, Monitor, TestTube, Clock, AlertCircle } from 'lucide-react'
import CodeBlock from '@/components/CodeBlock'
import PackagesOverview from '@/components/PackagesOverview'
import { MCP_TOOLS } from '@/lib/product-docs'

const STACKBLITZ_QUICKSTART_URL =
  'https://stackblitz.com/github/sgedda/mockifyer/tree/main/examples/stackblitz-quickstart'
const STACKBLITZ_RECORD_GENERATE_URL =
  'https://stackblitz.com/github/sgedda/mockifyer/tree/main/examples/stackblitz-record-generate'

export default function GettingStarted() {
  return (
    <div className="mx-auto max-w-[1200px] px-5 py-16 space-y-16">
      <header>
        <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight flex items-center gap-3">
          <Zap className="h-10 w-10 text-primary" />
          Getting Started
        </h1>
        <p className="text-muted-foreground mt-4 text-lg max-w-3xl">
          Install, configure selective recording, run your app, activate a mock, and see it replay — about five steps to your first mock.
        </p>
        <div className="mt-6 flex flex-col sm:flex-row flex-wrap items-start gap-4">
          <div>
            <a
              href={STACKBLITZ_RECORD_GENERATE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block"
            >
              <img
                alt="Open in StackBlitz"
                src="https://developer.stackblitz.com/img/open_in_stackblitz.svg"
                width={146}
                height={28}
                className="h-7 w-auto"
              />
            </a>
            <p className="text-xs text-muted-foreground mt-2">
              Selective record → replay → generate in the browser (Node WebContainer). Dashboard is not available in StackBlitz.
            </p>
          </div>
          <div>
            <Link to="/tools/mock-data-generator">
              <Button variant="outline" className="font-medium">
                Free mock data generator
              </Button>
            </Link>
            <p className="text-xs text-muted-foreground mt-2 max-w-xs">
              No API yet? Generate fake JSON and types in your browser, then come back here to record the real one.
            </p>
          </div>
        </div>
      </header>

      <Card className="border-border">
        <CardHeader>
          <CardTitle className="text-xl flex items-center gap-2">
            <BookOpen className="h-5 w-5" />
            Add Mockifyer to this repo
          </CardTitle>
          <CardDescription>
            Drop AI-oriented docs into your app repo (editor-agnostic). Copy-paste:
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CodeBlock code="npx mockifyer-init-ai" language="bash" />
          <p className="text-xs text-muted-foreground mt-2">
            Installs <code className="bg-muted px-1 rounded">docs/mockifyer-ai/</code> from{' '}
            <code className="bg-muted px-1 rounded">@sgedda/mockifyer-core</code>. Online reference:{' '}
            <a href="https://mockifyer.dev/llms.txt" className="text-primary hover:underline">
              llms.txt
            </a>
            .
          </p>
        </CardContent>
      </Card>

      {/* Quick Start — selective recording first */}
      <Card className="border-primary/20 bg-primary/5">
        <CardHeader>
          <CardTitle className="text-2xl flex items-center gap-2">
            <Zap className="h-6 w-6 text-primary" />
            Quick Start
          </CardTitle>
          <CardDescription className="text-base">
            Selective recording by default: stubs land in <code className="bg-muted px-1 rounded">_scratch/</code> and stay live until you activate a mock
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-6">
            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 w-10 h-10 rounded-full border-2 border-primary/40 bg-background text-primary flex items-center justify-center font-bold text-lg">
                0
              </div>
              <div className="flex-1">
                <h3 className="font-semibold text-lg mb-2 flex items-center gap-2">
                  <Terminal className="h-5 w-5" />
                  Try the demo
                  <Badge variant="outline" className="font-normal text-xs">Optional</Badge>
                </h3>
                <p className="text-sm text-muted-foreground mb-3">
                  Self-contained record/replay in ~10 seconds: records one call, replays offline, and keeps a visible ./mockifyer-try/ folder (edit the JSON and run node mockifyer-try/replay.mjs). Use --clean for a temporary dir.
                </p>
                <CodeBlock code="npx -p @sgedda/mockifyer-core mockifyer try" language="bash" />
              </div>
            </div>

            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-lg">
                1
              </div>
              <div className="flex-1">
                <h3 className="font-semibold text-lg mb-2 flex items-center gap-2">
                  <Terminal className="h-5 w-5" />
                  Install
                </h3>
                <p className="text-sm text-muted-foreground mb-3">
                  Pick the package for your HTTP client (axios or fetch). React Native uses the fetch package.
                </p>
                <Tabs defaultValue="axios-install" className="w-full">
                  <TabsList>
                    <TabsTrigger value="axios-install">Axios</TabsTrigger>
                    <TabsTrigger value="fetch-install">Fetch</TabsTrigger>
                  </TabsList>
                  <TabsContent value="axios-install" className="mt-3">
                    <CodeBlock code="npm install @sgedda/mockifyer-core @sgedda/mockifyer-axios axios" language="bash" />
                  </TabsContent>
                  <TabsContent value="fetch-install" className="mt-3">
                    <CodeBlock code="npm install @sgedda/mockifyer-core @sgedda/mockifyer-fetch" language="bash" />
                  </TabsContent>
                </Tabs>
              </div>
            </div>

            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-lg">
                2
              </div>
              <div className="flex-1">
                <h3 className="font-semibold text-lg mb-2 flex items-center gap-2">
                  <Code className="h-5 w-5" />
                  Configure
                </h3>
                <p className="text-sm text-muted-foreground mb-3">
                  Or run <code className="bg-muted px-1 rounded">npx -p @sgedda/mockifyer-core mockifyer init</code> to detect your client and print the same selective defaults.
                </p>
                <Tabs defaultValue="axios-setup" className="w-full">
                  <TabsList>
                    <TabsTrigger value="axios-setup">Axios</TabsTrigger>
                    <TabsTrigger value="fetch-setup">Fetch</TabsTrigger>
                  </TabsList>
                  <TabsContent value="axios-setup" className="mt-3 space-y-2">
                    <CodeBlock code={`import { setupMockifyer } from '@sgedda/mockifyer-axios';

setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: true,
  recordNewMocksAsPassthrough: true,  // Selective: activate in dashboard
  recordResponses: false,             // Request-only stubs initially
  useGlobalAxios: true
});

import axios from 'axios';`} language="typescript" />
                  </TabsContent>
                  <TabsContent value="fetch-setup" className="mt-3 space-y-2">
                    <CodeBlock code={`import { setupMockifyer } from '@sgedda/mockifyer-fetch';

setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: true,
  recordNewMocksAsPassthrough: true,  // Selective: activate in dashboard
  recordResponses: false,             // Request-only stubs initially
  useGlobalFetch: true
});`} language="typescript" />
                  </TabsContent>
                </Tabs>
                <p className="text-xs text-muted-foreground mt-2">
                  These match what <code className="bg-muted px-1 rounded">mockifyer init</code> writes. Requests stay on the live API until activated.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-lg">
                3
              </div>
              <div className="flex-1">
                <h3 className="font-semibold text-lg mb-2 flex items-center gap-2">
                  <Play className="h-5 w-5" />
                  Run your app
                </h3>
                <p className="text-sm text-muted-foreground mb-3">
                  Start your app the way you normally do. Call <code className="bg-muted px-1 rounded">setupMockifyer</code> before your first HTTP request (and before importing axios when using the axios package).
                </p>
                <CodeBlock code={`# Example — keep MOCKIFYER_RECORD enabled while capturing
MOCKIFYER_RECORD=true npm start`} language="bash" />
              </div>
            </div>

            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-lg">
                4
              </div>
              <div className="flex-1">
                <h3 className="font-semibold text-lg mb-2 flex items-center gap-2">
                  <Terminal className="h-5 w-5" />
                  Record (selective)
                </h3>
                <p className="text-sm text-muted-foreground">
                  Click through your app. Each request is stored as a <strong>request-only</strong> stub under{' '}
                  <code className="bg-muted px-1 rounded">mock-data/_scratch/</code> and keeps hitting the live API.
                  Nothing is replayed yet — you choose what to activate next.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-lg">
                5
              </div>
              <div className="flex-1">
                <h3 className="font-semibold text-lg mb-2 flex items-center gap-2">
                  <Monitor className="h-5 w-5" />
                  Activate a mock → see it replay
                </h3>
                <p className="text-sm text-muted-foreground mb-3">
                  Open the dashboard, find the stub in <code className="bg-muted px-1 rounded">_scratch</code>, and untick{' '}
                  <strong>Always use live API</strong> (or add a domain-path rule). The next matching request captures/serves the mock instead of the live API.
                </p>
                <CodeBlock code="npx -p @sgedda/mockifyer-dashboard mockifyer-dashboard" language="bash" />
              </div>
            </div>
          </div>

          <div className="border-t border-border pt-6 space-y-3">
            <div className="flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
                  Try it quickly (capture-all) — heavy
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Records full bodies for every URL and replays immediately. Fine for a tiny demo; prefer selective recording above for real apps.
                </p>
              </div>
            </div>
            <CodeBlock
              language="typescript"
              code={`// Capture-all — not the default. Same three knobs as demos/record-replay-basics.
process.env.MOCKIFYER_RECORD_RESPONSES = 'true';
process.env.MOCKIFYER_RECORD_DEFAULT_ALWAYS_USE_REAL_API = 'false';

setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: true,
  useGlobalFetch: true, // or useGlobalAxios: true
  domainPathRulesMode: 'record_all',
});`}
            />
            <p className="text-xs text-muted-foreground">
              Or open the ready-made starter:{' '}
              <a
                href={STACKBLITZ_QUICKSTART_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                examples/stackblitz-quickstart
              </a>
              .
            </p>
          </div>
        </CardContent>
      </Card>

      <section>
        <PackagesOverview />
      </section>

      <section>
        <Card className="border-border">
          <CardHeader>
            <CardTitle className="text-2xl">Setup Your App</CardTitle>
            <CardDescription className="text-base">
              Add Mockifyer to your existing application
            </CardDescription>
          </CardHeader>
        <CardContent className="space-y-6">
          <div className="p-4 bg-blue-500/10 border border-blue-500/20 rounded-md">
            <p className="text-sm text-muted-foreground">
              <strong>Already ran <code className="bg-muted px-1 rounded">npx mockifyer init</code>?</strong> The setup code it printed is shown below. Copy it to your app's entry file and skip to <a href="#production-safety" className="text-primary hover:underline">Production Safety</a>.
            </p>
          </div>

          <Tabs defaultValue="axios" className="w-full">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="axios">Axios</TabsTrigger>
              <TabsTrigger value="fetch">Fetch</TabsTrigger>
            </TabsList>

            <TabsContent value="axios" className="space-y-4 mt-4">
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold mb-2 flex items-center gap-2">
                    <Code className="h-5 w-5" />
                    1. Installation
                  </h3>
                  <CodeBlock code={`npm install @sgedda/mockifyer-core @sgedda/mockifyer-axios axios`} language="bash" />
                </div>

                <div>
                  <h3 className="text-lg font-semibold mb-2 flex items-center gap-2">
                    <Code className="h-5 w-5" />
                    2. Setup (from <code className="bg-muted px-1 rounded text-sm">npx mockifyer init</code>)
                  </h3>
                  <p className="text-muted-foreground mb-2 text-sm">
                    Initialize Mockifyer at the very beginning of your application, before importing axios. This is what <code className="bg-muted px-1 rounded">init</code> prints:
                  </p>
                  <CodeBlock code={`// Initialize Mockifyer FIRST
import { setupMockifyer } from '@sgedda/mockifyer-axios';

setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: true,
  recordNewMocksAsPassthrough: true,  // Selective: activate in dashboard
  recordResponses: false,             // Request-only stubs initially
  useGlobalAxios: true
});

// Then import axios
import axios from 'axios';`} language="typescript" />
                  <p className="text-xs text-muted-foreground mt-2">
                    <strong>Selective recording:</strong> Requests land in <code className="bg-muted px-1 rounded">_scratch/</code> as request-only stubs and keep hitting the live API. Activate mocks in the dashboard.
                  </p>
                </div>

                <div>
                  <h3 className="text-lg font-semibold mb-2 flex items-center gap-2">
                    <Code className="h-5 w-5" />
                    3. Use Your Code Normally
                  </h3>
                  <p className="text-muted-foreground mb-2 text-sm">
                    Your existing code doesn't need to change! Mockifyer automatically intercepts requests:
                  </p>
                  <CodeBlock code={`// This will be automatically mocked or recorded
const response = await axios.get('https://api.example.com/data', {
  params: { id: 123 }
});

console.log(response.data);`} language="typescript" />
                </div>
              </div>
            </TabsContent>

            <TabsContent value="fetch" className="space-y-4 mt-4">
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold mb-2 flex items-center gap-2">
                    <Code className="h-5 w-5" />
                    1. Installation
                  </h3>
                  <CodeBlock code={`npm install @sgedda/mockifyer-core @sgedda/mockifyer-fetch`} language="bash" />
                </div>

                <div>
                  <h3 className="text-lg font-semibold mb-2 flex items-center gap-2">
                    <Code className="h-5 w-5" />
                    2. Setup (from <code className="bg-muted px-1 rounded text-sm">npx mockifyer init</code>)
                  </h3>
                  <p className="text-muted-foreground mb-2 text-sm">
                    Initialize Mockifyer at the very beginning of your application. This is what <code className="bg-muted px-1 rounded">init</code> prints:
                  </p>
                  <CodeBlock code={`// Initialize Mockifyer
import { setupMockifyer } from '@sgedda/mockifyer-fetch';

setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: true,
  recordNewMocksAsPassthrough: true,  // Selective: activate in dashboard
  recordResponses: false,             // Request-only stubs initially
  useGlobalFetch: true
});

// Now fetch() calls are automatically intercepted`} language="typescript" />
                  <p className="text-xs text-muted-foreground mt-2">
                    <strong>Selective recording:</strong> Requests land in <code className="bg-muted px-1 rounded">_scratch/</code> as request-only stubs and keep hitting the live API. Activate mocks in the dashboard.
                  </p>
                </div>

                <div>
                  <h3 className="text-lg font-semibold mb-2 flex items-center gap-2">
                    <Code className="h-5 w-5" />
                    3. Use Your Code Normally
                  </h3>
                  <p className="text-muted-foreground mb-2 text-sm">
                    Your existing code doesn't need to change! Mockifyer automatically intercepts requests:
                  </p>
                  <CodeBlock code={`// This will be automatically mocked or recorded
const response = await fetch('https://api.example.com/data?id=123');
const data = await response.json();

console.log(data);`} language="typescript" />
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      <Card id="production-safety">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5" />
            Production Safety & Environment Separation
          </CardTitle>
          <CardDescription>
            Keep mocks out of production — patterns differ for Node.js vs React Native
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-4">
            <div>
              <h4 className="font-semibold mb-2 flex items-center gap-2">
                <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold">1</span>
                Node.js / Express
              </h4>
              <p className="text-sm text-muted-foreground mb-2">
                Only call <code className="bg-muted px-1 rounded">setupMockifyer()</code> in non-production, or use{' '}
                <code className="bg-muted px-1 rounded">activationMode: &apos;off&apos;</code> in production builds.
                <code className="bg-muted px-1 rounded">MOCKIFYER_MODE</code> is for React Native startup — not required on Node.
              </p>
              <CodeBlock code={`// src/lib/mockifyer.ts
import { setupMockifyer } from '@sgedda/mockifyer-axios';

export function initializeMockifyer(): void {
  if (process.env.NODE_ENV === 'production') {
    return;
  }

  setupMockifyer({
    mockDataPath: './mock-data',
    recordMode: process.env.MOCKIFYER_RECORD === 'true',
    useGlobalAxios: true,
  });
}`} language="typescript" />
            </div>

            <div>
              <h4 className="font-semibold mb-2 flex items-center gap-2">
                <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold">2</span>
                React Native / Expo
              </h4>
              <p className="text-sm text-muted-foreground mb-2">
                Use <code className="bg-muted px-1 rounded">MOCKIFYER_MODE</code> to gate whether fetch is patched at startup:
              </p>
              <CodeBlock code={`# Production store build — Mockifyer code present but inactive
MOCKIFYER_MODE=off

# Dev / CI with mocks
MOCKIFYER_MODE=on
MOCKIFYER_RECORD=false

# Maestro / E2E — only when launch arg mockifyerClientId is set
MOCKIFYER_MODE=launch_client`} language="bash" />
            </div>

            <div>
              <h4 className="font-semibold mb-2 flex items-center gap-2">
                <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold">3</span>
                Environment-Specific Configuration
              </h4>
              <p className="text-sm text-muted-foreground mb-2">
                Use different configurations per environment with <code className="bg-muted px-1 rounded">.env</code> files:
              </p>
              <CodeBlock code={`# .env.development
MOCKIFYER_RECORD=false
MOCKIFYER_PATH=./mock-data
MOCKIFYER_CLIENT_ID=web-dev

# .env.test
MOCKIFYER_RECORD=false
MOCKIFYER_PATH=./mock-data
MOCKIFYER_CLIENT_ID=web-test

# .env.production
# Do not call setupMockifyer — or NODE_ENV=production guard`} language="bash" />
            </div>

            <div>
              <h4 className="font-semibold mb-2 flex items-center gap-2">
                <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold">4</span>
                Multi-service: activationMode
              </h4>
              <p className="text-sm text-muted-foreground mb-2">
                In shared dev environments, only intercept requests that opt in via header:
              </p>
              <CodeBlock code={`setupMockifyer({
  mockDataPath: './mock-data',
  activationMode: 'client_id_header',
});

await axios.get('/health'); // real API

await axios.get('/orders', {
  headers: { 'X-Mockifyer-Client-Id': 'team-checkout' },
});`} language="typescript" />
            </div>

            <div>
              <h4 className="font-semibold mb-2 flex items-center gap-2">
                <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold">5</span>
                Package.json Scripts
              </h4>
              <p className="text-sm text-muted-foreground mb-2">
                Create separate scripts for different environments:
              </p>
              <CodeBlock code={`{
  "scripts": {
    "dev": "NODE_ENV=development node src/index.ts",
    "dev:mock": "MOCKIFYER_RECORD=false npm run dev",
    "dev:record": "MOCKIFYER_RECORD=true npm run dev",
    "start": "NODE_ENV=production node src/index.ts",
    "test": "MOCKIFYER_RECORD=false jest"
  }
}`} language="json" />
            </div>
          </div>

          <div className="p-4 bg-green-500/10 border border-green-500/20 rounded-md">
            <h4 className="font-semibold mb-2 text-green-600 dark:text-green-400 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" />
              Production safety
            </h4>
            <ul className="text-sm text-muted-foreground space-y-1">
              <li>• <strong>Node:</strong> Skip setupMockifyer when NODE_ENV is production</li>
              <li>• <strong>React Native:</strong> Ship with MOCKIFYER_MODE=off in store builds</li>
              <li>• <strong>Header gating:</strong> activationMode client_id_header limits which hops are mocked</li>
              <li>• <strong>No patching until init:</strong> axios/fetch are untouched until setupMockifyer runs</li>
            </ul>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BookOpen className="h-5 w-5" />
            Dashboard & MCP
          </CardTitle>
          <CardDescription>
            Browse mocks locally and wire IDE assistants to the dashboard API
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <CodeBlock
            language="bash"
            code={`npx @sgedda/mockifyer-dashboard --path ./mock-data
npx @sgedda/mockifyer-mcp`}
          />
          <p className="text-sm text-muted-foreground">
            With Redis (<code className="bg-muted px-1 rounded">--provider redis</code>), the dashboard can proxy
            outbound traffic per <code className="bg-muted px-1 rounded">MOCKIFYER_CLIENT_ID</code> lane. Point Cursor
            or Claude Desktop at <code className="bg-muted px-1 rounded">npx @sgedda/mockifyer-mcp</code> while the
            dashboard is running (package goes live once published).
          </p>
          <ul className="text-sm text-muted-foreground space-y-1 list-disc pl-5">
            {MCP_TOOLS.map((tool) => (
              <li key={tool}>{tool}</li>
            ))}
          </ul>
          <Link to="/config-reference">
            <Button variant="outline" size="sm">
              Full configuration reference
            </Button>
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Monitor className="h-5 w-5" />
            Platform Guides
          </CardTitle>
          <CardDescription>
            Detailed setup instructions for different platforms
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="node" className="w-full">
            <TabsList>
              <TabsTrigger value="node">Node Service</TabsTrigger>
              <TabsTrigger value="react-native">React Native</TabsTrigger>
            </TabsList>

            <TabsContent value="node" className="space-y-4 mt-4">
              <p className="text-sm text-muted-foreground">
                Perfect for Node.js services, Express APIs, and backend applications. Mockifyer integrates seamlessly 
                with Axios, Fetch, and other HTTP clients.
              </p>

              <div className="space-y-4">
                <div>
                  <h4 className="font-semibold mb-2">Complete Node.js example</h4>
                  <CodeBlock code={`// src/lib/mockifyer.ts
import { setupMockifyer } from '@sgedda/mockifyer-axios';
import path from 'path';

export function initializeMockifyer() {
  if (process.env.NODE_ENV === 'production') {
    return null;
  }

  return setupMockifyer({
    recordMode: process.env.MOCKIFYER_RECORD === 'true',
    mockDataPath: process.env.MOCKIFYER_PATH || path.join(__dirname, 'mock-data'),
    useGlobalAxios: true,
  });
}

// src/index.ts — call before importing axios
import dotenv from 'dotenv';
dotenv.config();
require('./lib/mockifyer').initializeMockifyer();

import axios from 'axios';

async function main() {
  const response1 = await axios.get('https://jsonplaceholder.typicode.com/posts/1');
  const response2 = await axios.get('https://jsonplaceholder.typicode.com/posts/1');
}

main();`} language="typescript" />
                </div>

                <div>
                  <h4 className="font-semibold mb-2">Usage</h4>
                  <CodeBlock code={`# Record mode (saves API responses)
MOCKIFYER_RECORD=true npm start

# Replay mode (uses saved mocks)
MOCKIFYER_RECORD=false npm start

# Production — setupMockifyer not called (NODE_ENV=production)
npm start`} language="bash" />
                </div>
              </div>
            </TabsContent>

            <TabsContent value="react-native" className="space-y-4 mt-4">
              <p className="text-sm text-muted-foreground">
                Mockifyer works seamlessly with React Native and Expo applications. It supports both development 
                (with recording) and production (with bundled mocks) modes. Full how-to:{' '}
                <Link to="/guides/how-to-mock-api-calls-in-react-native" className="text-primary hover:underline">
                  How to mock API calls in React Native
                </Link>
                .
              </p>

              <div className="space-y-4">
                <div>
                  <h4 className="font-semibold mb-2">1. Install Dependencies</h4>
                  <CodeBlock code={`npm install @sgedda/mockifyer-core @sgedda/mockifyer-fetch expo-file-system`} language="bash" />
                </div>

                <div>
                  <h4 className="font-semibold mb-2">2. Configure Metro Bundler</h4>
                  <p className="text-sm text-muted-foreground mb-2">
                    Mockifyer uses Node.js built-in modules that don't exist in React Native. Configure Metro to stub them:
                  </p>
                  <CodeBlock code={`// metro.config.js
const { getDefaultConfig } = require('expo/metro-config');
const { configureMetroForMockifyer } = require('@sgedda/mockifyer-fetch/metro-config');

const config = getDefaultConfig(__dirname);
module.exports = configureMetroForMockifyer(config);`} language="javascript" />
                </div>

                <div>
                  <h4 className="font-semibold mb-2">3. Initialize Mockifyer</h4>
                  <CodeBlock code={`// mockifyer-setup.ts
import { setupMockifyerForReactNative } from '@sgedda/mockifyer-fetch/react-native';

export async function initializeMockifyer() {
  const result = await setupMockifyerForReactNative({
    isDev: __DEV__,
    mockDataPath: 'mock-data',
    bundledDataPath: './assets/mock-data',
    recordMode: __DEV__ && process.env.MOCKIFYER_RECORD === 'true',
  });
  // result.status: 'not_activated' | 'active' | 'failed_no_bundled_mocks'
  // 'not_activated' — set MOCKIFYER_MODE=on or pass Maestro mockifyerClientId (launch_client mode) on a later launch unless mode is off
  return result;
}

// App.tsx
import { useEffect } from 'react';
import { initializeMockifyer } from './mockifyer-setup';

export default function App() {
  useEffect(() => {
    initializeMockifyer().then((r) => {
      if (r.status === 'active') {
        // r.instance — reloadMockData, clearAllMocks, etc.
      }
    });
  }, []);

  // Your app code...
}`} language="typescript" />
                </div>

                <div className="p-4 bg-yellow-500/10 border border-yellow-500/20 rounded-md">
                  <h4 className="font-semibold mb-2 text-yellow-400">⚠️ React Native Bundle Size</h4>
                  <p className="text-sm text-muted-foreground">
                    <strong>Important:</strong> If Mockifyer is imported in your React Native code, Metro bundler will 
                    include it in <strong>all builds</strong> (development and production), regardless of <code className="bg-muted px-1 rounded">__DEV__</code> checks. 
                    Conditional execution prevents code from running but doesn't prevent bundling.
                  </p>
                  <ul className="text-sm text-muted-foreground mt-2 space-y-1">
                    <li>• <strong>Bundle Impact:</strong> ~50-200KB+ (gzipped) in all builds if Mockifyer is imported</li>
                    <li>• <strong>devDependencies:</strong> Won't work if you need Mockifyer in any deployed environment</li>
                    <li>• <strong>All Builds:</strong> Both development and production bundles include Mockifyer if imported</li>
                  </ul>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Environment Configuration</CardTitle>
          <CardDescription>
            Configure Mockifyer using environment variables
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-500 mt-0.5" />
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <code className="bg-muted px-2 py-1 rounded text-sm font-mono">MOCKIFYER_MODE</code>
                  <Badge variant="outline">Required</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  Enable or disable Mockifyer. Set to <code className="bg-muted px-1 rounded">true</code> to activate.
                </p>
                <CodeBlock code={`MOCKIFYER_MODE=on`} language="bash" className="mt-2" small />
              </div>
            </div>

            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-500 mt-0.5" />
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <code className="bg-muted px-2 py-1 rounded text-sm font-mono">MOCKIFYER_PATH</code>
                  <Badge variant="outline">Optional</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  Path to the directory where mock files are stored and loaded from.
                </p>
                <CodeBlock code={`MOCKIFYER_PATH=./mock-data`} language="bash" className="mt-2" small />
              </div>
            </div>

            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-500 mt-0.5" />
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <code className="bg-muted px-2 py-1 rounded text-sm font-mono">MOCKIFYER_RECORD</code>
                  <Badge variant="outline">Optional</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  Enable recording mode. When <code className="bg-muted px-1 rounded">true</code>, real API responses are saved as mock files.
                </p>
                <CodeBlock code={`MOCKIFYER_RECORD=true`} language="bash" className="mt-2" small />
              </div>
            </div>

            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-500 mt-0.5" />
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <code className="bg-muted px-2 py-1 rounded text-sm font-mono">MOCKIFYER_MAX_SCENARIOS</code>
                  <Badge variant="outline">Optional</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  Maximum number of scenarios allowed. If not set, there is no limit.
                </p>
                <CodeBlock code={`MOCKIFYER_MAX_SCENARIOS=3`} language="bash" className="mt-2" small />
              </div>
            </div>

            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-500 mt-0.5" />
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <code className="bg-muted px-2 py-1 rounded text-sm font-mono">MOCKIFYER_MAX_REQUESTS_PER_SCENARIO</code>
                  <Badge variant="outline">Optional</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  Maximum number of requests (mock files) allowed per scenario. If not set, there is no limit.
                </p>
                <CodeBlock code={`MOCKIFYER_MAX_REQUESTS_PER_SCENARIO=20`} language="bash" className="mt-2" small />
              </div>
            </div>

            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-500 mt-0.5" />
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <code className="bg-muted px-2 py-1 rounded text-sm font-mono">MOCKIFYER_DATE</code>
                  <Badge variant="outline">Optional</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  Set a fixed date for testing time-dependent functionality. Use ISO format.
                </p>
                <CodeBlock code={`MOCKIFYER_DATE=2024-03-16T12:00:00Z`} language="bash" className="mt-2" small />
              </div>
            </div>
          </div>

          <div className="p-4 bg-muted rounded-md">
            <p className="text-sm font-semibold mb-2">Example .env file</p>
            <CodeBlock code={`# Mockifyer Configuration
MOCKIFYER_MODE=on
MOCKIFYER_PATH=./mock-data
MOCKIFYER_RECORD=true

# Optional: Scenario Limits
MOCKIFYER_MAX_SCENARIOS=3
MOCKIFYER_MAX_REQUESTS_PER_SCENARIO=20

# Your API Keys (if needed)
WEATHER_API_KEY=your_key_here
FOOTBALL_API_KEY=your_key_here`} language="bash" />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>How It Works</CardTitle>
          <CardDescription>
            Understanding Mockifyer's workflow
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold">
                1
              </div>
              <div>
                <h4 className="font-semibold mb-1">Record Mode (Development)</h4>
                <p className="text-sm text-muted-foreground">
                  When <code className="bg-muted px-1 rounded">MOCKIFYER_RECORD=true</code>, Mockifyer intercepts your HTTP requests,
                  makes real API calls, and saves the responses as mock files in your <code className="bg-muted px-1 rounded">mock-data</code> directory.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold">
                2
              </div>
              <div>
                <h4 className="font-semibold mb-1">Replay Mode (Testing)</h4>
                <p className="text-sm text-muted-foreground">
                  When <code className="bg-muted px-1 rounded">MOCKIFYER_RECORD=false</code>, Mockifyer intercepts requests and returns
                  saved mock responses instead of making real API calls. Perfect for fast, reliable tests!
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4">
              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold">
                3
              </div>
              <div>
                <h4 className="font-semibold mb-1">No Code Changes Required</h4>
                <p className="text-sm text-muted-foreground">
                  Your existing HTTP client code works exactly as before. Mockifyer handles everything transparently,
                  so you can switch between real APIs and mocks without changing your application code.
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Terminal className="h-5 w-5" />
            CLI Commands
          </CardTitle>
          <CardDescription>
            Useful command-line tools for managing mocks
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Tabs defaultValue="generate-bundle" className="w-full">
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="generate-bundle">Generate Bundle</TabsTrigger>
              <TabsTrigger value="dashboard">Dashboard</TabsTrigger>
              <TabsTrigger value="sync">Sync Commands</TabsTrigger>
            </TabsList>

            <TabsContent value="generate-bundle" className="space-y-3 mt-4">
              <p className="text-sm text-muted-foreground">
                Generates a TypeScript/JavaScript/JSON bundle from recorded mock data files. Especially useful for 
                React Native production builds where filesystem access is limited.
              </p>
              <CodeBlock code={`# Via npx (no installation needed)
npx @sgedda/mockifyer-core generate-bundle \\
  --input ./mock-data \\
  --output ./assets/mock-data.ts \\
  --format typescript

# Options:
# -i, --input <path>     Path to mock data directory
# -o, --output <path>    Output file path
# -f, --format <format>  Output format: json, typescript, javascript`} language="bash" />
            </TabsContent>

            <TabsContent value="dashboard" className="space-y-3 mt-4">
              <p className="text-sm text-muted-foreground">
                The Mockifyer Dashboard is a web interface for viewing, editing, and managing your mock data files.
              </p>
              <CodeBlock code={`# Start the dashboard
npx @sgedda/mockifyer-dashboard

# Or specify path and port
npx @sgedda/mockifyer-dashboard --path ./mock-data --port 8080`} language="bash" />
              <p className="text-sm text-muted-foreground">
                The dashboard provides:
              </p>
              <ul className="text-sm text-muted-foreground list-disc list-inside space-y-1">
                <li>Browse and search all mock files</li>
                <li>Edit mock responses with JSON editor</li>
                <li>View request details (URL, headers, params, body)</li>
                <li>Delete unwanted mocks</li>
                <li>View statistics and usage patterns</li>
              </ul>
            </TabsContent>

            <TabsContent value="sync" className="space-y-3 mt-4">
              <div>
                <h4 className="font-semibold mb-2">Sync FROM Device → Project</h4>
                <p className="text-sm text-muted-foreground mb-2">
                  Copy mock files from your device/simulator to your project folder:
                </p>
                <CodeBlock code={`# Auto-detect device
npx mockifyer-sync-from-device

# Explicit platform
npx mockifyer-sync-from-device --ios
npx mockifyer-sync-from-device --android`} language="bash" />
              </div>
              <div>
                <h4 className="font-semibold mb-2">Sync TO Device ← Project</h4>
                <p className="text-sm text-muted-foreground mb-2">
                  Copy mock files from your project folder to your device/simulator:
                </p>
                <CodeBlock code={`# Auto-detect device
npx mockifyer-sync-to-device

# Explicit platform
npx mockifyer-sync-to-device --ios
npx mockifyer-sync-to-device --android`} language="bash" />
              </div>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="h-5 w-5" />
            Deterministic Dates with Sinon Fake Timers
          </CardTitle>
          <CardDescription>
            Using Sinon fake timers alongside Mockifyer for deterministic dates
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Mockifyer provides <code className="bg-muted px-1 rounded">getCurrentDate()</code> for getting manipulated dates, 
            but for <strong>deterministic dates</strong> where <code className="bg-muted px-1 rounded">new Date()</code> and 
            <code className="bg-muted px-1 rounded">Date.now()</code> return fake time globally, you can use Sinon fake timers 
            alongside Mockifyer in Node.js environments.
          </p>

          <div>
            <h4 className="font-semibold mb-2">When to Use Fake Timers</h4>
            <ul className="text-sm text-muted-foreground list-disc list-inside space-y-1">
              <li>Your code calls <code className="bg-muted px-1 rounded">new Date()</code> or <code className="bg-muted px-1 rounded">Date.now()</code> directly</li>
              <li>You need <code className="bg-muted px-1 rounded">setTimeout</code>/<code className="bg-muted px-1 rounded">setInterval</code> to work with fake time</li>
              <li>You want deterministic dates across your entire application</li>
              <li>You're testing time-dependent logic</li>
            </ul>
          </div>

          <div>
            <h4 className="font-semibold mb-2">Setting Up Sinon Fake Timers</h4>
            <CodeBlock code={`import sinon from 'sinon';
import { useFakeTimers } from 'sinon';
import { setupMockifyer } from '@sgedda/mockifyer-fetch';
import { getCurrentDate } from '@sgedda/mockifyer-core';

// Initialize Mockifyer with date manipulation
const mockifyer = setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: false,
});

// Setup Sinon fake timers for global Date manipulation
const fixedDate = '2024-12-25T00:00:00.000Z';
const clock = useFakeTimers({
  now: new Date(fixedDate), // Same date as Mockifyer
  toFake: ['Date', 'setTimeout', 'setInterval'],
});

// Now both new Date() and getCurrentDate() return the same fake date
const globalDate = new Date(); // Returns 2024-12-25 (from Sinon)
const mockifyerDate = getCurrentDate(); // Returns 2024-12-25 (from Mockifyer)`} language="typescript" />
          </div>

          <div className="p-4 bg-blue-500/10 border border-blue-500/20 rounded-md">
            <h4 className="font-semibold mb-2 text-blue-400">Best Practices</h4>
            <ul className="text-sm text-muted-foreground space-y-1">
              <li>• Use Mockifyer's <code className="bg-muted px-1 rounded">getCurrentDate()</code> when you can - it's simpler and works everywhere</li>
              <li>• Use Sinon fake timers when your code uses <code className="bg-muted px-1 rounded">new Date()</code> or <code className="bg-muted px-1 rounded">Date.now()</code> directly in Node.js</li>
              <li>• Keep dates in sync: Use the same date for Mockifyer config and fake timers</li>
              <li>• Clean up: Always restore fake timers when done (<code className="bg-muted px-1 rounded">clock.restore()</code>)</li>
            </ul>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TestTube className="h-5 w-5" />
            Automatic Test Generation
          </CardTitle>
          <CardDescription>
            Automatically generate unit tests when recording mocks
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Mockifyer can automatically generate unit tests when recording mocks. This feature creates test files 
            that use your recorded mock data, ensuring tests are always in sync with your mocks.
          </p>

          <div>
            <h4 className="font-semibold mb-2">Features</h4>
            <ul className="text-sm text-muted-foreground list-disc list-inside space-y-1">
              <li>✅ Automatic test generation - Tests created when mocks are saved</li>
              <li>✅ Multiple frameworks - Supports Jest, Vitest, and Mocha</li>
              <li>✅ Realistic data - Uses recorded real API responses</li>
              <li>✅ Zero setup - Generated tests include all setup code</li>
              <li>✅ Smart grouping - Organize tests by endpoint, scenario, or file</li>
              <li>✅ GraphQL support - Automatically detects and handles GraphQL requests</li>
            </ul>
          </div>

          <div>
            <h4 className="font-semibold mb-2">Enable Test Generation</h4>
            <CodeBlock code={`import { setupMockifyer } from '@sgedda/mockifyer-axios';

setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: true,
  useGlobalAxios: true,
  
  // Enable test generation
  generateTests: {
    enabled: true,
    framework: 'jest', // 'jest' | 'vitest' | 'mocha'
    outputPath: './tests/generated',
    testPattern: '{endpoint}.test.ts',
    includeSetup: true,
    groupBy: 'endpoint' // 'endpoint' | 'scenario' | 'file'
  }
});`} language="typescript" />
          </div>

          <div>
            <h4 className="font-semibold mb-2">Complete Workflow</h4>
            <CodeBlock code={`# 1. Record mocks with test generation enabled
MOCKIFYER_MODE=on MOCKIFYER_RECORD=true npm start

# 2. Make API calls in your app
# → Mocks saved
# → Tests generated automatically

# 3. Run generated tests
npm test tests/generated

# 4. Tests pass with realistic data!`} language="bash" />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Example Project</CardTitle>
          <CardDescription>
            This Express API Mock project demonstrates Mockifyer in action
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <h4 className="font-semibold mb-2">WanderWeird Travel Demo</h4>
            <p className="text-sm text-muted-foreground mb-3">
              A comprehensive full-stack Expo + multi-service example with 7 Node services, Umbraco CMS, 
              scenarios, request tracing across services, and all Mockifyer features in one app.
            </p>
            <div className="flex gap-2">
              <a 
                href="https://github.com/sgedda/mockifyer/tree/main/example-projects/wanderweird-travel"
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button variant="outline" size="sm">
                  <Code className="mr-2 h-4 w-4" />
                  View Source
                </Button>
              </a>
              <Link to="/e2e-tutorial">
                <Button variant="outline" size="sm">
                  <BookOpen className="mr-2 h-4 w-4" />
                  E2E Tutorial
                </Button>
              </Link>
            </div>
          </div>

          <div className="border-t border-border pt-4">
            <h4 className="font-semibold mb-2">Express API Mock</h4>
            <p className="text-sm text-muted-foreground mb-3">
              A simpler example showing Mockifyer with Express.js, TypeScript, and both Axios and Fetch.
            </p>
            <a 
              href="https://github.com/sgedda/mockifyer/tree/main/example-projects/simple-examples"
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button variant="outline" size="sm">
                <Code className="mr-2 h-4 w-4" />
                View Source
              </Button>
            </a>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Next Steps</CardTitle>
          <CardDescription>
            Explore more features and documentation
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Link to="/e2e-tutorial" className="p-4 border rounded-md hover:bg-accent transition-colors">
              <div className="flex items-center gap-2 mb-2">
                <Play className="h-5 w-5 text-primary" />
                <h4 className="font-semibold">E2E Tutorial</h4>
              </div>
              <p className="text-sm text-muted-foreground">
                Walk through the WanderWeird demo with Playwright tests
              </p>
            </Link>

            <Link to="/dashboard" className="p-4 border rounded-md hover:bg-accent transition-colors">
              <div className="flex items-center gap-2 mb-2">
                <Monitor className="h-5 w-5 text-primary" />
                <h4 className="font-semibold">Dashboard</h4>
              </div>
              <p className="text-sm text-muted-foreground">
                Browse, edit, and manage your mock data with a local UI
              </p>
            </Link>

            <Link to="/date-config" className="p-4 border rounded-md hover:bg-accent transition-colors">
              <div className="flex items-center gap-2 mb-2">
                <Clock className="h-5 w-5 text-primary" />
                <h4 className="font-semibold">Date Manipulation</h4>
              </div>
              <p className="text-sm text-muted-foreground">
                Freeze or shift dates for time-dependent test scenarios
              </p>
            </Link>
          </div>
        </CardContent>
      </Card>
      </section>
    </div>
  )
}
