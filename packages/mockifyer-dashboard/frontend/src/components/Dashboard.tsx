import { useState, useEffect, useCallback, useRef } from 'react'
import { Routes, Route, Navigate, Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useToast } from '@/components/ui/use-toast'
import MockList from './MockList'
import MockEditorPage from './MockEditorPage'
import StatsView from './StatsView'
import HopsView from './HopsView'
import Settings from './Settings'
import Network from './Network'
import DateConfig from './DateConfig'
import OverridesView from './OverridesView'
import ApiReference from './ApiReference'
import Memory from './Memory'
import Drift from './Drift'
import SidebarNav from './SidebarNav'
import ClientConnectionsPanel from './ClientConnectionsPanel'
import { getMocks, getScenarioConfig, getProxyConfig, searchMocks, setScenario, updateProxyConfig } from '@/lib/api'
import type { MockFile, SimilarBodyGroupSummary } from '@/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ChevronDown, Lock } from 'lucide-react'
import {
  formatScratchTtlHours,
  isScratchScenario,
  scenarioDisplayName,
} from '@/lib/scenario-display'
import {
  CLIENT_LANES_SECTION_ID,
  DASHBOARD_Q,
  mockEditorPath,
  planScenarioUrlSync,
  scenarioQueryForNavigation,
} from '@/lib/dashboard-urls'
import { FavoritesProvider } from '@/lib/favorites-context'
import { useDemoAdmin } from '@/lib/demo-admin'
import { applyCatalogReplayModeFlags } from '@/lib/mock-correlation-chains'
import AdminUnlockControl from './AdminUnlockControl'


interface DashboardProps {
  scenario: string
  /** False until GET /scenario-config has settled (success or error). */
  scenarioConfigReady: boolean
  onScenarioChange: (scenario: string) => void
}

/** Tabs that render the full mock catalog. Overrides uses GET /mocks/with-overrides instead. */
function tabNeedsMockCatalog(tab: string): boolean {
  return tab === 'mocks'
}

export default function Dashboard({
  scenario,
  scenarioConfigReady,
  onScenarioChange,
}: DashboardProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [availableScenarios, setAvailableScenarios] = useState<string[]>([])
  const [scenarioLocks, setScenarioLocks] = useState<Record<string, boolean>>({})
  const [scratchTtlSec, setScratchTtlSec] = useState<number | undefined>(undefined)
  const [switchingScenario, setSwitchingScenario] = useState(false)
  const [scenarioFilter, setScenarioFilter] = useState('')
  const [proxyRecordOnMiss, setProxyRecordOnMiss] = useState<boolean | null>(null)
  const [proxyAllowUpstream, setProxyAllowUpstream] = useState<boolean | null>(null)
  const [proxySaving, setProxySaving] = useState(false)
  
  // Get active tab from URL path (basename-relative or full embed path)
  const getActiveTabFromPath = () => {
    const path = (location.pathname || '/').replace(/\/+$/, '') || '/'
    if (path === '/mocks' || path === '/mock' || path.endsWith('/mocks') || path.endsWith('/mock')) {
      return 'mocks'
    }
    if (path === '/hops' || path.endsWith('/hops')) return 'hops'
    if (path === '/overrides' || path.endsWith('/overrides')) return 'overrides'
    if (path === '/network' || path.endsWith('/network')) return 'network'
    if (path === '/drift' || path.endsWith('/drift')) return 'drift'
    if (path === '/date-config' || path.endsWith('/date-config')) return 'date-config'
    if (path === '/memory' || path.endsWith('/memory')) return 'memory'
    if (path === '/api-reference' || path.endsWith('/api-reference')) return 'api'
    if (path === '/settings' || path.endsWith('/settings')) return 'settings'
    return 'stats'
  }
  
  const [activeTab, setActiveTab] = useState(getActiveTabFromPath())
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [mocks, setMocks] = useState<MockFile[]>([])
  const [allMocks, setAllMocks] = useState<MockFile[]>([])
  const [loading, setLoading] = useState(false)
  const searchQuery = searchParams.get(DASHBOARD_Q.q) ?? searchParams.get(DASHBOARD_Q.endpoint) ?? ''
  const [similarBodyGroups, setSimilarBodyGroups] = useState<SimilarBodyGroupSummary[]>([])
  const mocksLoadAbortRef = useRef<AbortController | null>(null)
  const rejectedUrlScenarioRef = useRef<string | null>(null)
  const searchQueryRef = useRef(searchQuery)
  const { toast } = useToast()

  const applyCatalogReplayFlags = useCallback((stored: string[], passthrough: string[]) => {
    const patch = (list: MockFile[]) => applyCatalogReplayModeFlags(list, stored, passthrough)
    setAllMocks(patch)
    setMocks(patch)
  }, [])

  useEffect(() => {
    searchQueryRef.current = searchQuery
  }, [searchQuery])

  function isAbortError(error: unknown): boolean {
    return (
      (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof Error && error.name === 'AbortError')
    )
  }

  const refreshScenarioConfig = useCallback(async () => {
    try {
      const cfg = await getScenarioConfig()
      const next = cfg.availableScenarios?.length ? cfg.availableScenarios : ['default', '_scratch']
      setAvailableScenarios(next)
      setScenarioLocks(cfg.scenarioLocks ?? {})
      setScratchTtlSec(cfg.scratchTtlSec)
    } catch {
      setAvailableScenarios(['default', '_scratch'])
      setScenarioLocks({})
      setScratchTtlSec(undefined)
    }
  }, [])

  useEffect(() => {
    void refreshScenarioConfig()
  }, [scenario, refreshScenarioConfig])

  useEffect(() => {
    void (async () => {
      try {
        const cfg = await getProxyConfig(scenario)
        setProxyRecordOnMiss(cfg.recordOnMiss)
        setProxyAllowUpstream(cfg.allowUpstream)
      } catch {
        // Provider might not be redis; keep null (hide)
        setProxyRecordOnMiss(null)
        setProxyAllowUpstream(null)
      }
    })()
  }, [scenario])

  async function saveProxyConfig(next: { recordOnMiss: boolean; allowUpstream: boolean }) {
    try {
      setProxySaving(true)
      await updateProxyConfig({ scenario, ...next })
      setProxyRecordOnMiss(next.recordOnMiss)
      setProxyAllowUpstream(next.allowUpstream)
      toast({
        title: 'Saved',
        description: `Proxy settings updated for "${scenario}"`,
      })
    } catch (error: any) {
      toast({
        title: 'Error',
        description: error?.message || 'Failed to update proxy settings',
        variant: 'destructive',
      })
    } finally {
      setProxySaving(false)
    }
  }

  async function handleHeaderScenarioChange(nextScenario: string, options?: { silent?: boolean }) {
    if (!nextScenario || nextScenario === scenario) return
    try {
      setSwitchingScenario(true)
      await setScenario(nextScenario)
      rejectedUrlScenarioRef.current = null
      onScenarioChange(nextScenario)
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.set(DASHBOARD_Q.scenario, nextScenario)
          return next
        },
        { replace: true }
      )
      if (!options?.silent) {
        toast({
          title: 'Scenario changed',
          description: `Switched to "${nextScenario}"`,
        })
      }
    } catch (error: unknown) {
      rejectedUrlScenarioRef.current = nextScenario
      setSearchParams(
        (prev) => {
          if (prev.get(DASHBOARD_Q.scenario) === scenario) return prev
          const next = new URLSearchParams(prev)
          next.set(DASHBOARD_Q.scenario, scenario)
          return next
        },
        { replace: true }
      )
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to change scenario',
        variant: 'destructive',
      })
    } finally {
      setSwitchingScenario(false)
    }
  }

  // Sync activeTab with URL path
  useEffect(() => {
    const tabFromPath = getActiveTabFromPath()
    if (tabFromPath !== activeTab) {
      setActiveTab(tabFromPath)
    }
  }, [location.pathname])

  const scopedClientId = (searchParams.get(DASHBOARD_Q.clientId) ?? '').trim()

  // Deep-link: ?clientId=… opens Settings → Client lanes (keeps the query for Network filters too).
  useEffect(() => {
    if (!scopedClientId) return
    if (location.hash === `#${CLIENT_LANES_SECTION_ID}` && activeTab === 'settings') return
    if (activeTab === 'network') return // Network already scopes by the same query param
    if (activeTab === 'settings' && location.hash === `#${CLIENT_LANES_SECTION_ID}`) return
    // Only auto-redirect from the default landing / stats so Network/Mocks deep-links still work.
    if (activeTab !== 'stats' && activeTab !== 'settings') return
    if (activeTab === 'settings') {
      if (location.hash !== `#${CLIENT_LANES_SECTION_ID}`) {
        navigate(
          { pathname: '/settings', search: location.search, hash: `#${CLIENT_LANES_SECTION_ID}` },
          { replace: true }
        )
      }
      return
    }
    navigate(
      {
        pathname: '/settings',
        search: location.search,
        hash: `#${CLIENT_LANES_SECTION_ID}`,
      },
      { replace: true }
    )
  }, [scopedClientId, activeTab, location.hash, location.search, navigate])

  const urlScenario = searchParams.get(DASHBOARD_Q.scenario)

  useEffect(() => {
    const plan = planScenarioUrlSync({
      scenarioConfigReady,
      urlScenario,
      scenario,
      switchingScenario,
      rejectedUrlScenario: rejectedUrlScenarioRef.current,
    })
    if (plan.action === 'none') {
      if (scenarioConfigReady && urlScenario && urlScenario === scenario) {
        rejectedUrlScenarioRef.current = null
      }
      return
    }
    if (plan.action === 'stamp-url') {
      rejectedUrlScenarioRef.current = null
      setSearchParams(
        (prev) => {
          if (prev.get(DASHBOARD_Q.scenario) === plan.scenario) return prev
          const next = new URLSearchParams(prev)
          next.set(DASHBOARD_Q.scenario, plan.scenario)
          return next
        },
        { replace: true }
      )
      return
    }
    void handleHeaderScenarioChange(plan.urlScenario, { silent: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlScenario, scenario, switchingScenario, scenarioConfigReady])

  useEffect(() => {
    if (!scenarioConfigReady) return
    if (!tabNeedsMockCatalog(activeTab)) {
      mocksLoadAbortRef.current?.abort()
      return
    }
    loadMocks()
    return () => {
      mocksLoadAbortRef.current?.abort()
    }
  }, [scenario, scenarioConfigReady, activeTab, location.pathname])

  function setSearchQuery(nextQuery: string) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (nextQuery.trim()) next.set(DASHBOARD_Q.q, nextQuery)
        else next.delete(DASHBOARD_Q.q)
        next.delete(DASHBOARD_Q.endpoint)
        return next
      },
      { replace: true }
    )
  }

  // Handle tab change - update URL
  const handleTabChange = (tab: string) => {
    setActiveTab(tab)
    setSidebarOpen(false) // Close sidebar on mobile when navigating
    const pathMap: Record<string, string> = {
      'mocks': '/mocks',
      'hops': '/hops',
      'overrides': '/overrides',
      'network': '/network',
      'drift': '/drift',
      'stats': '/',
      'date-config': '/date-config',
      'memory': '/memory',
      'api': '/api-reference',
      'settings': '/settings',
    }
    navigate({
      pathname: pathMap[tab] || '/',
      search: scenarioQueryForNavigation({
        scenarioConfigReady,
        scenario,
        urlScenario,
      }),
    })
  }

  async function loadMocks() {
    mocksLoadAbortRef.current?.abort()
    const ac = new AbortController()
    mocksLoadAbortRef.current = ac
    const { signal } = ac
    const requestedSearchQuery = searchQuery.trim()
    const hasCatalog = allMocks.length > 0
    try {
      if (!hasCatalog) setLoading(true)
      setSimilarBodyGroups([])
      const data = await getMocks(scenario, {
        signal,
        compact: true,
        similarGroups: true,
      })
      if (signal.aborted) return
      if (searchQueryRef.current.trim() !== requestedSearchQuery) return
      if (!requestedSearchQuery) {
        setMocks(data.files)
      }
      setAllMocks(data.files)
      setSimilarBodyGroups(data.similarBodyGroups ?? [])
    } catch (error) {
      if (isAbortError(error)) return
      toast({
        title: 'Error',
        description: 'Failed to load mocks',
        variant: 'destructive',
      })
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    if (activeTab !== 'mocks' || location.pathname !== '/mocks') return

    const q = searchQuery.trim()
    if (!q) {
      // Restore full list when clearing search.
      if (allMocks.length > 0) {
        setMocks(allMocks)
        setLoading(false)
        return
      }
      loadMocks()
      return
    }

    let cancelled = false
    void (async () => {
      try {
        setLoading(true)
        const result = await searchMocks({ q, scenario, limit: 200 })
        if (cancelled) return
        setMocks(result.files)
      } catch (error) {
        if (cancelled) return
        toast({
          title: 'Error',
          description: 'Failed to search mocks',
          variant: 'destructive',
        })
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeTab, scenario, searchQuery, location.pathname])

  function handleSelectMock(file: MockFile) {
    navigate(
      mockEditorPath(file.filename, {
        scenario,
        q: searchQuery.trim() || undefined,
      })
    )
  }

  // Mocks come from GET /mocks or /mocks/search (full JSON); extra client filtering hid response-body hits.

  const filteredScenarioOptions = availableScenarios
    .filter((s) => s && s.trim())
    .filter((s) => {
      const f = scenarioFilter.trim().toLowerCase()
      if (!f) return true
      return s.toLowerCase().includes(f)
    })
    .sort((a, b) => {
      if (a === scenario) return -1
      if (b === scenario) return 1
      return a.localeCompare(b)
    })

  const scenarioLocked = scenarioLocks[scenario] === true
  const viewingScratch = isScratchScenario(scenario)
  const scratchTtlLabel = formatScratchTtlHours(scratchTtlSec)
  const { demoWritesBlocked } = useDemoAdmin()

  return (
    <FavoritesProvider scenario={scenario}>
    <div className="flex h-screen overflow-hidden">
      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      
      {/* Sidebar - hidden on mobile, shown via hamburger */}
      <div
        className={`
          fixed lg:static inset-y-0 left-0 z-50
          transform transition-transform duration-300 ease-in-out
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
        `}
      >
        <SidebarNav 
          activeTab={activeTab} 
          onTabChange={handleTabChange}
          onNavigate={() => setSidebarOpen(false)}
          search={scenarioQueryForNavigation({
            scenarioConfigReady,
            scenario,
            urlScenario,
          })}
        />
      </div>
      
      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="h-16 border-b border-border bg-card flex items-center justify-between px-6">
          <div className="flex items-center gap-4">
            {/* Hamburger menu button - visible on mobile */}
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="lg:hidden p-2 rounded-md hover:bg-accent transition-colors"
              aria-label="Toggle menu"
            >
              <svg
                className="h-6 w-6"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                {sidebarOpen ? (
                  <path d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
            <div>
              <h1 className="text-xl font-semibold">Mockifyer Dashboard</h1>
              <p className="text-sm text-muted-foreground">Manage and view your API mock data</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <AdminUnlockControl />
            {proxyRecordOnMiss !== null && proxyAllowUpstream !== null && (
              <div className="hidden md:flex items-center gap-2 mr-2">
                <Button
                  type="button"
                  variant={proxyRecordOnMiss ? 'default' : 'outline'}
                  size="sm"
                  className="h-9"
                  disabled={proxySaving || demoWritesBlocked}
                  title={
                    demoWritesBlocked
                      ? 'Proxy recording stays off in demo mode'
                      : 'When enabled, proxy writes a mock to Redis on upstream miss.'
                  }
                  onClick={() =>
                    saveProxyConfig({
                      recordOnMiss: !proxyRecordOnMiss,
                      allowUpstream: proxyAllowUpstream,
                    })
                  }
                >
                  Record: {proxyRecordOnMiss ? 'On' : 'Off'}
                </Button>
              </div>
            )}
            <span className="hidden sm:inline text-xs text-muted-foreground">Scenario</span>
            <DropdownMenu
              onOpenChange={(open) => {
                if (!open) setScenarioFilter('')
              }}
            >
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 gap-2"
                  disabled={switchingScenario || demoWritesBlocked}
                  title={
                    demoWritesBlocked
                      ? 'Global scenario is read-only in demo mode — switch scenarios per client lane'
                      : viewingScratch
                        ? `Temporary unscoped traffic (expires in ~${scratchTtlLabel}). Select a named scenario to keep mocks.`
                        : scenarioLocked
                          ? 'Scenario is locked (read-only mocks)'
                          : 'Change the global scenario (clients without a lane)'
                  }
                >
                  {scenarioLocked ? (
                    <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                  ) : null}
                  {viewingScratch ? (
                    <Badge variant="secondary">Temporary</Badge>
                  ) : null}
                  <Badge variant="outline" className="font-mono" title={scenario}>
                    {scenarioDisplayName(scenario)}
                  </Badge>
                  <ChevronDown className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-[min(24rem,92vw)] p-2">
                <div className="p-1">
                  <Input
                    value={scenarioFilter}
                    onChange={(e) => setScenarioFilter(e.target.value)}
                    placeholder="Filter scenarios…"
                    className="h-9"
                    autoFocus
                  />
                </div>
                <div className="mt-1 max-h-[18rem] overflow-auto">
                  {filteredScenarioOptions.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-muted-foreground">No scenarios match.</div>
                  ) : (
                    filteredScenarioOptions.map((s) => (
                      <DropdownMenuItem
                        key={s}
                        onClick={() => handleHeaderScenarioChange(s)}
                        disabled={s === scenario || switchingScenario}
                        className={`${s === scenario ? 'bg-primary/10' : ''}`}
                        title={s}
                      >
                        <span className={isScratchScenario(s) ? '' : 'font-mono'}>
                          {scenarioDisplayName(s)}
                        </span>
                        {isScratchScenario(s) ? (
                          <Badge variant="secondary" className="ml-2 text-[10px]">
                            expires
                          </Badge>
                        ) : null}
                        {s === scenario ? ' ✓' : ''}
                      </DropdownMenuItem>
                    ))
                  )}
                </div>
                <DropdownMenuSeparator />
                <p className="px-2 py-1.5 text-xs text-muted-foreground" data-testid="scenario-picker-scope-note">
                  Sets the <strong>global</strong> scenario. It applies to clients without a client lane. A client
                  that sends a <span className="font-mono">clientId</span> follows its lane; with no lane it gets
                  live API traffic in strict lane mode, unless <strong>Lane global fallback</strong> is on.
                </p>
                <DropdownMenuItem
                  className="text-xs"
                  onClick={() =>
                    navigate({ pathname: '/settings', search: location.search, hash: `#${CLIENT_LANES_SECTION_ID}` })
                  }
                >
                  Client lanes and lane global fallback…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        {demoWritesBlocked ? (
          <div
            className="border-b border-border bg-muted/40 px-6 py-2 text-sm text-muted-foreground"
            data-testid="demo-mode-locked-hint"
          >
            Demo mode: global scenario and mock edits are read-only. Switch scenarios per client lane in{' '}
            <Link
              className="underline underline-offset-2 text-foreground"
              to={{ pathname: '/settings', search: location.search, hash: `#${CLIENT_LANES_SECTION_ID}` }}
            >
              Settings → Client lanes
            </Link>
            .
          </div>
        ) : null}
        {scopedClientId ? (
          <div
            className="border-b border-sky-500/40 bg-sky-500/10 px-6 py-2.5 text-sm text-sky-950 dark:text-sky-100 flex flex-wrap items-center justify-between gap-2"
            data-testid="client-scope-banner"
          >
            <p>
              Scoped to client lane{' '}
              <span className="font-mono font-medium">{scopedClientId}</span>. Switch this lane&apos;s
              scenario in Client lanes — the global scenario picker does not affect it (strict lane mode).
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="shrink-0 border-sky-600/50 bg-background/80"
              onClick={() =>
                navigate({
                  pathname: '/settings',
                  search: location.search,
                  hash: `#${CLIENT_LANES_SECTION_ID}`,
                })
              }
            >
              Open client lane
            </Button>
          </div>
        ) : null}
        {viewingScratch ? (
          <div className="border-b border-amber-500/40 bg-amber-500/10 px-6 py-2.5 text-sm text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2">
            <p>
              Unscoped traffic is stored temporarily (~{scratchTtlLabel}) and expires automatically.
              Select a named scenario (for example <span className="font-mono">default</span>) to keep
              mocks long-term.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="shrink-0 border-amber-600/50 bg-background/80"
              disabled={switchingScenario || scenario === 'default' || demoWritesBlocked}
              onClick={() => handleHeaderScenarioChange('default')}
            >
              Switch to default
            </Button>
          </div>
        ) : null}
        <ClientConnectionsPanel />
        <main className="flex-1 overflow-auto p-6">
          <Routes>
            <Route
              path="/"
              element={
                <StatsView
                  scenario={scenario}
                  onScenarioChange={(newScenario) => {
                    onScenarioChange(newScenario)
                    setSearchParams(
                      (prev) => {
                        const next = new URLSearchParams(prev)
                        next.set(DASHBOARD_Q.scenario, newScenario)
                        return next
                      },
                      { replace: true }
                    )
                  }}
                />
              }
            />
            <Route
              path="/mocks"
              element={
                <MockList
                  mocks={mocks}
                  allMocks={allMocks}
                  similarBodyGroups={similarBodyGroups}
                  scenario={scenario}
                  scenarioLocked={scenarioLocked}
                  loading={loading}
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  onSelectMock={handleSelectMock}
                  onRefresh={loadMocks}
                  onCatalogReplayApplied={applyCatalogReplayFlags}
                />
              }
            />
            <Route
              path="/mock"
              element={
                <MockEditorPage
                  scenario={scenario}
                  scenarioLocked={scenarioLocked}
                  scenarioReady={
                    scenarioConfigReady && (!urlScenario || urlScenario === scenario)
                  }
                />
              }
            />
            <Route path="/hops" element={<HopsView scenario={scenario} />} />
            <Route
              path="/timeline"
              element={<Navigate to={{ pathname: '/network', search: location.search }} replace />}
            />
            <Route
              path="/overrides"
              element={
                <OverridesView
                  scenario={scenario}
                  scenarioConfigReady={scenarioConfigReady}
                  mocks={allMocks}
                />
              }
            />
            <Route
              path="/:mountPrefix/overrides"
              element={
                <OverridesView
                  scenario={scenario}
                  scenarioConfigReady={scenarioConfigReady}
                  mocks={allMocks}
                />
              }
            />
            <Route path="/atlas" element={<Navigate to={{ pathname: '/network', search: location.search }} replace />} />
            <Route path="/network" element={<Network scenario={scenario} />} />
            <Route path="/drift" element={<Drift scenario={scenario} />} />
            <Route
              path="/fixture-pool"
              element={<Navigate to={{ pathname: '/mocks', search: location.search }} replace />}
            />
            <Route path="/date-config" element={<DateConfig />} />
            <Route path="/memory" element={<Memory scenario={scenario} />} />
            <Route path="/api-reference" element={<ApiReference />} />
            <Route
              path="/settings"
              element={
                <Settings
                  scenario={scenario}
                  availableScenarios={availableScenarios}
                  scenarioLocks={scenarioLocks}
                  proxyRecordOnMiss={proxyRecordOnMiss}
                  proxyAllowUpstream={proxyAllowUpstream}
                  proxySaving={proxySaving}
                  onSaveProxyConfig={saveProxyConfig}
                  onScenarioChange={(newScenario) => {
                    onScenarioChange(newScenario)
                    setSearchParams(
                      (prev) => {
                        const next = new URLSearchParams(prev)
                        next.set(DASHBOARD_Q.scenario, newScenario)
                        return next
                      },
                      { replace: true }
                    )
                  }}
                  onScenarioConfigRefresh={refreshScenarioConfig}
                  onMocksChanged={async () => {
                    await loadMocks()
                  }}
                />
              }
            />
          </Routes>
        </main>
      </div>
    </div>
    </FavoritesProvider>
  )
}
