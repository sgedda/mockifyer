import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import CodeBlock from '@/components/CodeBlock'
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  FlaskConical,
  FileCode2,
  GitCompare,
  Globe2,
  History,
  Map,
  Server,
  ShieldAlert,
  Upload,
} from 'lucide-react'
import { WANDERWEIRD_ATLAS_HREF } from '@/lib/seo-config'

const ATLAS_IN_5_MINUTES_URL =
  'https://github.com/sgedda/mockifyer/blob/main/docs/ATLAS_IN_5_MINUTES.md'

const E2E_WORKFLOW_URL =
  'https://github.com/sgedda/mockifyer/blob/main/.github/workflows/e2e.yml'

const WANDERWEIRD_ATLAS_HISTORY_HREF = '/atlas/wanderweird/history.html'

const DRIFT_CHECK_DOCS_URL =
  'https://github.com/sgedda/mockifyer/blob/main/docs/DRIFT_CHECK.md'

const FETCH_SETUP = `import { setupMockifyer } from '@sgedda/mockifyer-fetch';

setupMockifyer({
  mockDataPath: './mock-data',
  recordMode: true,
  useGlobalFetch: true, // required for fetch
});`

const DASHBOARD_CMD = `npx -p @sgedda/mockifyer-dashboard mockifyer-dashboard
# default http://127.0.0.1:3002
# or set MOCKIFYER_DASHBOARD_URL`

const PLAYWRIGHT_REPORTER = `// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  reporter: [
    ['list'],
    ['@sgedda/mockifyer-core/playwright'],
  ],
});`

const ATLAS_CONFIG = `// mockifyer.atlas.config.js (optional, next to playwright.config.ts)
module.exports = {
  title: 'My App E2E',
  outputDir: './atlas-report',
  scenario: 'default',
  // dashboardUrl: process.env.MOCKIFYER_DASHBOARD_URL,
};`

const HAR_CLI = `npx -p @sgedda/mockifyer-core mockifyer-atlas-har \\
  --har ./my.har \\
  --atlas-dir ./atlas-out \\
  --title "My App"`

export default function HowAtlasWorks() {
  return (
    <div className="mx-auto max-w-[900px] px-5 py-16 space-y-14">
      <header>
        <Link to="/">
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Home
          </Button>
        </Link>
        <div className="inline-flex items-center gap-2 text-sm font-medium text-primary mb-3">
          <Map className="h-4 w-4" aria-hidden="true" />
          Mockifyer Atlas
        </div>
        <h1 id="how-atlas-works" className="text-4xl sm:text-5xl font-semibold tracking-tight">
          How Atlas works
        </h1>
        <p className="text-muted-foreground mt-4 text-lg leading-relaxed">
          Atlas is an interactive map of what your app called during a run — endpoints, hosts,
          multi-hop flows, mocked vs live traffic, and request/response bodies. Explore a live
          example:{' '}
          <a
            href={WANDERWEIRD_ATLAS_HREF}
            className="text-primary hover:underline font-medium inline-flex items-center gap-1"
          >
            WanderWeird Atlas
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          .
        </p>
        <p className="text-xs text-muted-foreground mt-3">
          Requires the next mockifyer-core release
        </p>
      </header>

      <section className="space-y-4" aria-labelledby="who-does-what">
        <h2 id="who-does-what" className="text-2xl font-semibold tracking-tight">
          What Mockifyer does vs what you set up
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-2">
            <div className="text-sm font-semibold text-primary">Mockifyer</div>
            <ul className="text-sm text-muted-foreground space-y-1.5 list-disc pl-4">
              <li>Captures requests into the dashboard network log while the app runs</li>
              <li>Playwright reporter builds Atlas HTML after the suite</li>
              <li>HAR import/export CLI (`mockifyer-atlas-har`)</li>
              <li>Secret redaction for public Atlas / HAR import</li>
            </ul>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-2">
            <div className="text-sm font-semibold text-primary">You</div>
            <ul className="text-sm text-muted-foreground space-y-1.5 list-disc pl-4">
              <li>Install Mockifyer in the app with recording on</li>
              <li>Run the Mockifyer dashboard during the test run</li>
              <li>Add the Playwright reporter (or use HAR import)</li>
              <li>Optionally publish the HTML (CI artifact or Pages)</li>
            </ul>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          The reporter alone does not capture traffic. Without Mockifyer in the app and a running
          dashboard, Atlas HTML is empty.
        </p>
      </section>

      <section className="space-y-6" aria-labelledby="path-a">
        <h2 id="path-a" className="text-2xl font-semibold tracking-tight flex items-center gap-2">
          <FlaskConical className="h-6 w-6 text-primary" aria-hidden="true" />
          Path A — Playwright tests
        </h2>

        <ol className="grid gap-4" aria-label="Playwright Atlas setup steps">
          <li className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <Server className="h-5 w-5 text-primary mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-2 min-w-0 flex-1">
                <div className="text-sm font-semibold text-primary">1. Put Mockifyer in the app</div>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Enable recording so hops land in the dashboard. For fetch, set{' '}
                  <code className="bg-muted px-1 rounded">useGlobalFetch: true</code>.
                </p>
                <CodeBlock language="typescript" code={FETCH_SETUP} small />
              </div>
            </div>
          </li>

          <li className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <Globe2 className="h-5 w-5 text-primary mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-2 min-w-0 flex-1">
                <div className="text-sm font-semibold text-primary">
                  2. Run the Mockifyer dashboard during the suite
                </div>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Default <code className="bg-muted px-1 rounded">http://127.0.0.1:3002</code>. Override
                  with <code className="bg-muted px-1 rounded">MOCKIFYER_DASHBOARD_URL</code> if needed.
                </p>
                <CodeBlock language="bash" code={DASHBOARD_CMD} small />
              </div>
            </div>
          </li>

          <li className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <FileCode2 className="h-5 w-5 text-primary mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-2 min-w-0 flex-1">
                <div className="text-sm font-semibold text-primary">
                  3. Add the Playwright reporter
                </div>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  After the run, the reporter reads the dashboard network log and writes Atlas HTML
                  (default <code className="bg-muted px-1 rounded">./atlas-report</code>).
                </p>
                <CodeBlock language="typescript" code={PLAYWRIGHT_REPORTER} small />
              </div>
            </div>
          </li>

          <li className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <Upload className="h-5 w-5 text-primary mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-2 min-w-0 flex-1">
                <div className="text-sm font-semibold text-primary">
                  4. Optional config + publish
                </div>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Tune title/output with{' '}
                  <code className="bg-muted px-1 rounded">mockifyer.atlas.config.js</code>. Upload{' '}
                  <code className="bg-muted px-1 rounded">./atlas-report</code> as a CI artifact or
                  deploy it to Pages.
                </p>
                <CodeBlock language="javascript" code={ATLAS_CONFIG} small />
              </div>
            </div>
          </li>
        </ol>
      </section>

      <section className="space-y-5" aria-labelledby="path-b">
        <h2 id="path-b" className="text-2xl font-semibold tracking-tight">
          Path B — No tests yet (from a HAR)
        </h2>
        <p className="text-muted-foreground leading-relaxed">
          Export a HAR from a browser or proxy, then turn it into Atlas HTML. HAR files can contain
          cookies and tokens — treat them as sensitive.
        </p>

        <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
          <div className="text-sm font-semibold text-primary">Export a HAR</div>
          <ul className="text-sm text-muted-foreground space-y-2 list-disc pl-4">
            <li>
              <strong className="text-foreground font-medium">Chrome / Edge:</strong> DevTools →
              Network → reproduce the flow → right-click the request list →{' '}
              <em>Save all as HAR (with content)</em>.
            </li>
            <li>
              <strong className="text-foreground font-medium">Firefox:</strong> DevTools → Network →
              Save All As HAR.
            </li>
            <li>
              <strong className="text-foreground font-medium">Safari:</strong> enable the Develop
              menu, then Web Inspector → Network → Export / HAR.
            </li>
            <li>
              <strong className="text-foreground font-medium">Proxies:</strong> export HAR from
              Charles or Proxyman.
            </li>
            <li>
              <strong className="text-foreground font-medium">Playwright:</strong>{' '}
              <code className="bg-muted px-1 rounded">recordHar: {'{ path: \'./my.har\' }'}</code> on
              the browser context.
            </li>
          </ul>
        </div>

        <div className="space-y-2">
          <div className="text-sm font-semibold text-primary">Turn the HAR into Atlas HTML</div>
          <CodeBlock language="bash" code={HAR_CLI} small />
          <p className="text-sm text-muted-foreground leading-relaxed">
            By default only fetch/XHR/API-like calls are kept (
            <code className="bg-muted px-1 rounded">--include-all</code> for everything). Secrets in
            headers and query params are redacted unless you pass{' '}
            <code className="bg-muted px-1 rounded">--no-redact</code>.
          </p>
        </div>
      </section>

      <section className="space-y-4" aria-labelledby="automate-history">
        <h2
          id="automate-history"
          className="text-2xl font-semibold tracking-tight flex items-center gap-2"
        >
          <History className="h-6 w-6 text-primary" aria-hidden="true" />
          Automate it: history and diffs
        </h2>
        <p className="text-muted-foreground leading-relaxed">
          Run Atlas on a schedule or on every CI run, keep each run, and you get history plus diffs
          between runs — architecture (endpoints, hosts, flows) and the requests/responses your app
          actually exchanged.
        </p>
        <p className="text-sm text-muted-foreground leading-relaxed">
          This archive/history pipeline is <strong className="font-medium text-foreground">not</strong>{' '}
          built into the npm packages today. In this repo it lives in GitHub Actions:{' '}
          <a
            href={E2E_WORKFLOW_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline font-medium inline-flex items-center gap-1"
          >
            .github/workflows/e2e.yml
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>{' '}
          (scheduled run, <code className="bg-muted px-1 rounded">archive-atlas-history</code> job
          writing static runs to the <code className="bg-muted px-1 rounded">atlas-history</code>{' '}
          branch, <code className="bg-muted px-1 rounded">deploy-pages</code> publishing to GitHub
          Pages). Copy that workflow as a template.
        </p>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Live example:{' '}
          <a
            href={WANDERWEIRD_ATLAS_HISTORY_HREF}
            className="text-primary hover:underline font-medium inline-flex items-center gap-1"
          >
            WanderWeird Atlas history / diffs
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          . Each archived WanderWeird run is about 170–200 KB of static HTML/JSON — if you run often,
          keep only the last N runs.
        </p>
      </section>

      <section className="space-y-3" aria-labelledby="atlas-vs-drift">
        <h2
          id="atlas-vs-drift"
          className="text-2xl font-semibold tracking-tight flex items-center gap-2"
        >
          <GitCompare className="h-6 w-6 text-primary" aria-hidden="true" />
          Atlas diff vs drift check
        </h2>
        <p className="text-muted-foreground leading-relaxed">
          <strong className="font-medium text-foreground">Drift check</strong> (
          <code className="bg-muted px-1 rounded">mockifyer-drift-check</code>) compares your saved
          mocks with the live API now — structure only, values hidden — and can fail CI. See{' '}
          <a
            href={DRIFT_CHECK_DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline font-medium inline-flex items-center gap-1"
          >
            docs/DRIFT_CHECK.md
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>{' '}
          and the{' '}
          <Link to="/guides/mock-drift" className="text-primary hover:underline font-medium">
            Stop Mock Drift
          </Link>{' '}
          guide.
        </p>
        <p className="text-muted-foreground leading-relaxed">
          <strong className="font-medium text-foreground">Atlas diff</strong> compares what your app
          actually sent and received between two test runs — a visual history of traffic change.
          They&apos;re complementary: drift tells you your mocks are stale; Atlas shows how traffic
          changed.
        </p>
      </section>

      <section className="space-y-3" aria-labelledby="limits">
        <h2 id="limits" className="text-2xl font-semibold tracking-tight flex items-center gap-2">
          <ShieldAlert className="h-6 w-6 text-primary" aria-hidden="true" />
          Honest limits
        </h2>
        <ul className="text-sm text-muted-foreground space-y-2 list-disc pl-5">
          <li>
            Test-to-request links in Atlas are <strong className="font-medium text-foreground">time-window approximate</strong>
            — Playwright results do not carry per-hop test ids.
          </li>
          <li>
            A HAR covers one manual browser/proxy session and is web-oriented — not a full device or
            multi-client CI run.
          </li>
          <li>
            Recording is <strong className="font-medium text-foreground">selective</strong>: request
            stubs are saved by default; the live API keeps being called until you activate a mock.
            Mockifyer does not auto-record full responses for every call.
          </li>
          <li>Mockifyer is for local and test traffic paths — not production.</li>
        </ul>
      </section>

      <section className="border-t border-border pt-8 space-y-4">
        <p className="text-sm text-muted-foreground">
          Full reference:{' '}
          <a
            href={ATLAS_IN_5_MINUTES_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline font-medium inline-flex items-center gap-1"
          >
            Atlas in 5 minutes
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>{' '}
          on GitHub. Related:{' '}
          <Link to="/guides/mockifyer-atlas" className="text-primary hover:underline font-medium">
            Mockifyer Atlas
          </Link>
          ,{' '}
          <Link
            to="/guides/atlas-from-playwright"
            className="text-primary hover:underline font-medium"
          >
            Atlas from Playwright (CI teardown)
          </Link>
          .
        </p>
        <div className="flex flex-wrap gap-3">
          <a href={WANDERWEIRD_ATLAS_HREF}>
            <Button className="group">
              Open WanderWeird Atlas
              <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-1" />
            </Button>
          </a>
          <Link to="/guides">
            <Button variant="outline">All guides</Button>
          </Link>
        </div>
      </section>
    </div>
  )
}
