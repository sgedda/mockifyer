import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { useToast } from '@/components/ui/use-toast'
import { CopyableText, CopyPageLinkButton } from '@/components/CopyableText'
import { useLocationQuery } from '@/lib/use-location-query'
import { DASHBOARD_Q } from '@/lib/dashboard-urls'
import {
  clearNetworkEvents,
  getNetworkEvents,
  updateNetworkLogConfig,
} from '@/lib/api'
import type { NetworkEvent, NetworkEventSource } from '@/types'
import {
  RefreshCw,
  Trash2,
  Radio,
  GitBranch,
  ChevronRight,
  List,
  Network as NetworkIcon,
  GanttChart,
  Route,
  Copy,
  Check,
} from 'lucide-react'
import {
  buildJourneySteps,
  buildNetworkEventChainMaps,
  buildTraceForest,
  chainDepth,
  flattenTraceForest,
  formatNetworkHopLabel,
  getNetworkEventChain,
  hasChainChildren,
  isChainRoot,
} from '@/lib/network-event-chains'
import { formatUsage, usageList } from '@/lib/network-usage'
import { NetworkTraceView } from '@/components/network/NetworkTraceView'
import {
  NetworkGanttView,
  NetworkJourneyView,
  NetworkWaterfallView,
} from '@/components/network/NetworkJourneyViews'

const SOURCE_LABELS: Record<NetworkEventSource, string> = {
  'mock-hit': 'Mock',
  'mock-miss': 'Miss',
  upstream: 'Upstream',
  blocked: 'Blocked',
  error: 'Error',
}

const SOURCE_VARIANT: Record<
  NetworkEventSource,
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  'mock-hit': 'secondary',
  'mock-miss': 'outline',
  upstream: 'default',
  blocked: 'destructive',
  error: 'destructive',
}

const POLL_MS = 3000

type NetworkViewMode = 'list' | 'trace' | 'waterfall' | 'gantt' | 'journey'

const VIEW_MODES: Array<{ id: NetworkViewMode; label: string; icon: typeof List }> = [
  { id: 'list', label: 'List', icon: List },
  { id: 'trace', label: 'Trace', icon: GitBranch },
  { id: 'waterfall', label: 'Waterfall', icon: NetworkIcon },
  { id: 'gantt', label: 'Gantt', icon: GanttChart },
  { id: 'journey', label: 'Journey', icon: Route },
]

interface NetworkProps {
  scenario: string
}

export default function Network({ scenario }: NetworkProps) {
  const { toast } = useToast()
  const { searchParams, patch } = useLocationQuery()
  const [events, setEvents] = useState<NetworkEvent[]>([])
  const [ephemeral, setEphemeral] = useState(false)
  const [loading, setLoading] = useState(true)
  const [logEnabled, setLogEnabled] = useState(true)
  const [captureBodies, setCaptureBodies] = useState(false)
  const [savingConfig, setSavingConfig] = useState(false)
  const search = searchParams.get(DASHBOARD_Q.q) ?? ''
  const methodFilter = searchParams.get(DASHBOARD_Q.method) ?? ''
  const sourceFilter = (searchParams.get(DASHBOARD_Q.source) ?? '') as NetworkEventSource | ''
  const laneFilter = searchParams.get(DASHBOARD_Q.clientId) ?? ''
  const chainOnly = searchParams.get(DASHBOARD_Q.chains) === '1'
  const viewParam = searchParams.get(DASHBOARD_Q.view)
  const viewMode: NetworkViewMode =
    viewParam && VIEW_MODES.some((m) => m.id === viewParam) ? (viewParam as NetworkViewMode) : 'trace'
  const urlEventId = searchParams.get(DASHBOARD_Q.eventId)
  const urlRequestId = searchParams.get(DASHBOARD_Q.requestId)
  const urlIncidentId = searchParams.get(DASHBOARD_Q.incidentId)
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set())
  const sinceRef = useRef<string | undefined>(undefined)
  const [live, setLive] = useState(true)

  const load = useCallback(
    async (opts?: { reset?: boolean }) => {
      try {
        if (opts?.reset) sinceRef.current = undefined
        const since = sinceRef.current
        const data = await getNetworkEvents({
          scenario,
          clientId: laneFilter.trim() || undefined,
          limit: 500,
          since,
        })
        setEphemeral(data.ephemeral)
        setLogEnabled(data.networkLogConfig.enabled)
        setCaptureBodies(data.networkLogConfig.captureBodies)
        if (since) {
          if (data.events.length > 0) {
            setEvents((prev) => {
              const ids = new Set(prev.map((e) => e.id))
              const merged = [...data.events.filter((e) => !ids.has(e.id)), ...prev]
              return merged.slice(0, 500)
            })
            const newest = data.events[0]?.timestamp
            if (newest) sinceRef.current = newest
          }
        } else {
          setEvents(data.events)
          const newest = data.events[0]?.timestamp
          if (newest) sinceRef.current = newest
        }
      } catch (error: unknown) {
        toast({
          title: 'Error',
          description: error instanceof Error ? error.message : 'Failed to load network events',
          variant: 'destructive',
        })
      } finally {
        setLoading(false)
      }
    },
    [scenario, laneFilter, toast]
  )

  useEffect(() => {
    setLoading(true)
    void load({ reset: true })
  }, [scenario, laneFilter, load])

  useEffect(() => {
    if (!live) return
    const t = window.setInterval(() => {
      void load()
    }, POLL_MS)
    return () => window.clearInterval(t)
  }, [live, load])

  const chainMaps = useMemo(() => buildNetworkEventChainMaps(events), [events])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return events.filter((e) => {
      if (methodFilter && e.method !== methodFilter) return false
      if (sourceFilter && e.source !== sourceFilter) return false
      if (chainOnly) {
        const inChain =
          Boolean(e.parentRequestId) ||
          (e.requestId ? hasChainChildren(e, chainMaps.childrenByParent) : false)
        if (!inChain) return false
      }
      if (!q) return true
      const hay = `${e.method} ${e.url} ${e.path ?? ''} ${e.host ?? ''} ${e.clientId ?? ''} ${e.requestId ?? ''} ${e.parentRequestId ?? ''} ${usageList(e.usage)
        .map(formatUsage)
        .join(' ')}`.toLowerCase()
      return hay.includes(q)
    })
  }, [events, search, methodFilter, sourceFilter, chainOnly, chainMaps.childrenByParent])

  const forest = useMemo(() => buildTraceForest(filtered, chainMaps), [filtered, chainMaps])
  const traceRows = useMemo(
    () => flattenTraceForest(forest, collapsedIds),
    [forest, collapsedIds]
  )
  const depthById = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of flattenTraceForest(forest, new Set())) {
      map.set(row.event.id, row.depth)
    }
    return map
  }, [forest])
  const journeySteps = useMemo(() => buildJourneySteps(filtered), [filtered])

  const selected =
    filtered.find((e) => urlEventId && e.id === urlEventId) ??
    filtered.find((e) => urlIncidentId && e.id === urlIncidentId) ??
    filtered.find((e) => urlRequestId && e.requestId === urlRequestId) ??
    (viewMode === 'trace' ? traceRows[0]?.event : filtered[0]) ??
    null
  const selectedChain = selected
    ? getNetworkEventChain(selected, chainMaps.byRequestId, chainMaps.childrenByParent)
    : []

  function selectEvent(eventId: string) {
    patch(
      {
        [DASHBOARD_Q.eventId]: eventId,
        [DASHBOARD_Q.incidentId]: null,
        [DASHBOARD_Q.requestId]: null,
      },
      { replace: false }
    )
  }

  function toggleCollapse(eventId: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(eventId)) next.delete(eventId)
      else next.add(eventId)
      return next
    })
  }

  async function handleToggleEnabled() {
    try {
      setSavingConfig(true)
      const next = !logEnabled
      await updateNetworkLogConfig(scenario, { enabled: next })
      setLogEnabled(next)
      toast({ title: 'Saved', description: next ? 'Network logging enabled' : 'Network logging disabled' })
    } catch (error: unknown) {
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to save',
        variant: 'destructive',
      })
    } finally {
      setSavingConfig(false)
    }
  }

  async function handleToggleBodies() {
    try {
      setSavingConfig(true)
      const next = !captureBodies
      await updateNetworkLogConfig(scenario, { captureBodies: next })
      setCaptureBodies(next)
      toast({
        title: 'Saved',
        description: next ? 'Body capture enabled (privacy caution)' : 'Body capture disabled',
      })
    } catch (error: unknown) {
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to save',
        variant: 'destructive',
      })
    } finally {
      setSavingConfig(false)
    }
  }

  async function handleClear() {
    try {
      await clearNetworkEvents(scenario, laneFilter.trim() || undefined)
      setEvents([])
      sinceRef.current = undefined
      toast({ title: 'Cleared', description: 'Network log cleared for this scope' })
    } catch (error: unknown) {
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to clear',
        variant: 'destructive',
      })
    }
  }

  const methods = useMemo(() => {
    const set = new Set(events.map((e) => e.method))
    return [...set].sort()
  }, [events])

  const viewDescription: Record<NetworkViewMode, string> = {
    list: 'Flat chronological list (indent hints chain depth).',
    trace: 'Collapse / expand correlated request trees. Spine for drill-down.',
    waterfall: 'Absolute time bars — see parallel vs sequential hops.',
    gantt: 'Same timeline, grouped by screen / prefetch (usage).',
    journey: 'Screen steps in order; hops that fired or were consumed under each.',
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Radio className="h-5 w-5" />
                Network
              </CardTitle>
              <CardDescription className="mt-1">
                Live traffic through the dashboard proxy and SDKs. Response bodies are off by default.
                {ephemeral ? ' Ephemeral in-memory buffer (filesystem provider).' : ' Stored in Redis with TTL.'}
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant={live ? 'default' : 'outline'}
                size="sm"
                onClick={() => setLive((v) => !v)}
              >
                {live ? 'Live' : 'Paused'}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void load({ reset: true })}>
                <RefreshCw className="h-4 w-4 mr-1" />
                Refresh
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleClear()}>
                <Trash2 className="h-4 w-4 mr-1" />
                Clear
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={logEnabled ? 'default' : 'outline'}
            disabled={savingConfig}
            onClick={() => void handleToggleEnabled()}
          >
            Logging {logEnabled ? 'on' : 'off'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={captureBodies ? 'destructive' : 'outline'}
            disabled={savingConfig || !logEnabled}
            onClick={() => void handleToggleBodies()}
          >
            Bodies {captureBodies ? 'on' : 'off'}
          </Button>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Input
          placeholder="Filter URL, path, lane, used by…"
          value={search}
          onChange={(e) => patch({ [DASHBOARD_Q.q]: e.target.value || null })}
          className="max-w-md h-9"
        />
        <Input
          placeholder="Client lane (clientId)"
          value={laneFilter}
          onChange={(e) => patch({ [DASHBOARD_Q.clientId]: e.target.value || null })}
          className="max-w-xs h-9 font-mono text-sm"
        />
        <select
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          value={methodFilter}
          onChange={(e) => patch({ [DASHBOARD_Q.method]: e.target.value || null })}
        >
          <option value="">All methods</option>
          {methods.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          value={sourceFilter}
          onChange={(e) => patch({ [DASHBOARD_Q.source]: e.target.value || null })}
        >
          <option value="">All sources</option>
          {(Object.keys(SOURCE_LABELS) as NetworkEventSource[]).map((s) => (
            <option key={s} value={s}>
              {SOURCE_LABELS[s]}
            </option>
          ))}
        </select>
        <Button
          type="button"
          size="sm"
          variant={chainOnly ? 'default' : 'outline'}
          onClick={() => patch({ [DASHBOARD_Q.chains]: chainOnly ? null : '1' })}
        >
          <GitBranch className="h-4 w-4 mr-1" />
          Chains only
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {VIEW_MODES.map(({ id, label, icon: Icon }) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant={viewMode === id ? 'default' : 'outline'}
            onClick={() => patch({ [DASHBOARD_Q.view]: id === 'trace' ? null : id })}
          >
            <Icon className="h-4 w-4 mr-1" />
            {label}
          </Button>
        ))}
        {viewMode === 'trace' && (
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setCollapsedIds(new Set())}
            >
              Expand all
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                const ids = new Set<string>()
                for (const row of flattenTraceForest(forest, new Set())) {
                  if (row.hasChildren) ids.add(row.event.id)
                }
                setCollapsedIds(ids)
              }}
            >
              Collapse all
            </Button>
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground -mt-2">{viewDescription[viewMode]}</p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-[24rem]">
        <Card className="overflow-hidden">
          <CardHeader className="py-3">
            <CardTitle className="text-sm font-medium">
              {viewMode === 'list' && (
                <>
                  Requests ({filtered.length}
                  {filtered.length !== events.length ? ` / ${events.length}` : ''})
                </>
              )}
              {viewMode === 'trace' && <>Trace ({traceRows.length} visible)</>}
              {viewMode === 'waterfall' && <>Waterfall ({filtered.length} hops)</>}
              {viewMode === 'gantt' && <>Gantt ({journeySteps.length} groups)</>}
              {viewMode === 'journey' && <>Journey ({journeySteps.length} steps)</>}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading && events.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">Loading…</p>
            ) : filtered.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                {events.length > 0 && chainOnly
                  ? 'No chained requests match “Chains only”. Turn off the filter or run a multi-service flow so hops carry correlation ids.'
                  : 'No events yet. Send traffic through the dashboard proxy or an SDK with network logging.'}
              </p>
            ) : viewMode === 'list' ? (
              <div className="max-h-[36rem] overflow-auto divide-y divide-border">
                {filtered.map((ev) => {
                  const isIncident = ev.kind === 'incident'
                  const depth = chainDepth(ev, chainMaps.byRequestId)
                  const isRoot = isChainRoot(ev)
                  const hasChildren = hasChainChildren(ev, chainMaps.childrenByParent)
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      className={`w-full text-left px-3 py-2 hover:bg-accent/50 transition-colors ${
                        selected?.id === ev.id ? 'bg-accent' : ''
                      } ${isIncident ? 'border-l-2 border-destructive' : ''}`}
                      style={{ paddingLeft: `${12 + Math.min(depth, 4) * 12}px` }}
                      onClick={() => selectEvent(ev.id)}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold w-12">
                          {isIncident ? 'ERR' : ev.method}
                        </span>
                        {isIncident ? (
                          <Badge variant="destructive" className="text-[10px]">
                            incident
                          </Badge>
                        ) : (
                          <Badge variant={SOURCE_VARIANT[ev.source]} className="text-[10px]">
                            {SOURCE_LABELS[ev.source]}
                          </Badge>
                        )}
                        {isRoot && hasChildren && (
                          <Badge variant="outline" className="text-[10px]">
                            chain root
                          </Badge>
                        )}
                        {!isRoot && (
                          <Badge variant="outline" className="text-[10px]">
                            hop {depth + 1}
                          </Badge>
                        )}
                        {ev.status != null && (
                          <span className="text-xs text-muted-foreground">{ev.status}</span>
                        )}
                        {ev.durationMs != null && (
                          <span className="text-xs text-muted-foreground">{ev.durationMs}ms</span>
                        )}
                        <span className="text-[10px] text-muted-foreground ml-auto">{ev.transport}</span>
                      </div>
                      <div className="font-mono text-xs truncate text-muted-foreground mt-0.5">
                        {isIncident ? ev.errorMessage || ev.url : ev.path || ev.url}
                      </div>
                      {ev.anomalyFlags?.length ? (
                        <div className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5">
                          ⚠ {ev.anomalyFlags.join(', ')}
                        </div>
                      ) : null}
                      {(ev.scenario || ev.clientId) && (
                        <div className="text-[10px] text-muted-foreground mt-0.5 flex flex-wrap gap-x-2">
                          {ev.scenario ? <span>scenario: {ev.scenario}</span> : null}
                          {ev.clientId ? <span>lane: {ev.clientId}</span> : null}
                        </div>
                      )}
                      {usageList(ev.usage).length > 0 && (
                        <div className="text-[10px] text-sky-700 dark:text-sky-400 mt-0.5">
                          used by: {usageList(ev.usage).map(formatUsage).join(', ')}
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
            ) : viewMode === 'trace' ? (
              <NetworkTraceView
                rows={traceRows}
                selectedId={selected?.id ?? null}
                collapsedIds={collapsedIds}
                onToggleCollapse={toggleCollapse}
                onSelect={selectEvent}
              />
            ) : viewMode === 'waterfall' ? (
              <NetworkWaterfallView
                events={filtered}
                depthById={depthById}
                selectedId={selected?.id ?? null}
                onSelect={selectEvent}
              />
            ) : viewMode === 'gantt' ? (
              <NetworkGanttView
                steps={journeySteps}
                selectedId={selected?.id ?? null}
                onSelect={selectEvent}
              />
            ) : (
              <NetworkJourneyView
                steps={journeySteps}
                selectedId={selected?.id ?? null}
                onSelect={selectEvent}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-medium">Details</CardTitle>
              {selected ? <CopyPageLinkButton className="h-7 text-xs" /> : null}
            </div>
          </CardHeader>
          <CardContent className="text-sm space-y-3 max-h-[36rem] overflow-auto">
            {!selected ? (
              <p className="text-muted-foreground">Select a request</p>
            ) : (
              <>
                {selectedChain.length > 1 && (
                  <CallChainPanel
                    chain={selectedChain}
                    selectedId={selected.id}
                    onSelectHop={selectEvent}
                  />
                )}
                <DetailRow label="Time" value={new Date(selected.timestamp).toLocaleString()} />
                <DetailRow label="URL" value={selected.url} mono />
                <DetailRow label="Method" value={selected.method} />
                <DetailRow label="Source" value={SOURCE_LABELS[selected.source]} />
                <DetailRow label="Transport" value={selected.transport} />
                {selected.requestId && <DetailRow label="Request id" value={selected.requestId} mono />}
                {usageList(selected.usage).length > 0 && (
                  <div>
                    <div className="text-xs text-muted-foreground mb-1">Used by (app)</div>
                    <ul className="space-y-1">
                      {usageList(selected.usage).map((u, i) => (
                        <li key={i} className="rounded border px-2 py-1.5 text-sm">
                          <div className="font-medium">{formatUsage(u)}</div>
                          {(u.datasourceId || u.dataRoot || u.cms?.path) && (
                            <div className="text-xs text-muted-foreground">
                              {[u.datasourceId, u.dataRoot, u.cms?.path].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {selected.parentRequestId && (
                  <div>
                    <div className="text-xs text-muted-foreground">Triggered by</div>
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0 text-sm font-mono"
                      onClick={() => {
                        const parent = chainMaps.byRequestId.get(selected.parentRequestId!)
                        if (parent) selectEvent(parent.id)
                      }}
                    >
                      {selected.parentRequestId}
                    </Button>
                  </div>
                )}
                {selected.status != null && <DetailRow label="Status" value={String(selected.status)} />}
                {selected.durationMs != null && (
                  <DetailRow label="Duration" value={`${selected.durationMs} ms`} />
                )}
                {selected.clientId && <DetailRow label="Lane" value={selected.clientId} mono />}
                {selected.deviceId && <DetailRow label="Device" value={selected.deviceId} mono />}
                {selected.requestHash && (
                  <DetailRow label="Request hash" value={selected.requestHash} mono />
                )}
                {selected.errorMessage && (
                  <DetailRow label="Error" value={selected.errorMessage} />
                )}
                {selected.kind === 'incident' && selected.incidentType && (
                  <DetailRow label="Incident type" value={selected.incidentType} />
                )}
                {selected.stackPreview && (
                  <PreviewBlock title="Stack" text={selected.stackPreview} />
                )}
                {selected.componentStackPreview && (
                  <PreviewBlock title="Component stack" text={selected.componentStackPreview} />
                )}
                {selected.anomalyFlags?.length ? (
                  <DetailRow label="Anomaly flags" value={selected.anomalyFlags.join(', ')} />
                ) : null}
                {selected.responseShape && (
                  <DetailRow label="Response shape" value={selected.responseShape} mono />
                )}
                {selected.requestHeaders && Object.keys(selected.requestHeaders).length > 0 && (
                  <HeaderBlock title="Request headers" headers={selected.requestHeaders} />
                )}
                {selected.responseHeaders && Object.keys(selected.responseHeaders).length > 0 && (
                  <HeaderBlock title="Response headers" headers={selected.responseHeaders} />
                )}
                {selected.requestBodyPreview && (
                  <PreviewBlock title="Request body" text={selected.requestBodyPreview} />
                )}
                {selected.responseBodyPreview && (
                  <PreviewBlock title="Response body" text={selected.responseBodyPreview} />
                )}
                {captureBodies &&
                  !selected.requestBodyPreview &&
                  !selected.responseBodyPreview && (
                    <p className="text-[11px] text-muted-foreground">
                      No body on this event. Run new traffic through the proxy after enabling Bodies (older log rows
                      were recorded without previews).
                    </p>
                  )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function DetailRow({
  label,
  value,
  mono,
}: {
  label: string
  value: string
  mono?: boolean
}) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      {mono ? (
        <CopyableText value={value} copyLabel={`Copy ${label}`} textClassName="text-sm font-mono" />
      ) : (
        <div className="text-sm break-all select-text">{value}</div>
      )}
    </div>
  )
}

function HeaderBlock({ title, headers }: { title: string; headers: Record<string, string> }) {
  return (
    <div>
      <div className="text-xs font-medium mb-1">{title}</div>
      <pre className="text-[11px] bg-muted p-2 rounded overflow-auto max-h-40 font-mono">
        {Object.entries(headers)
          .map(([k, v]) => `${k}: ${v}`)
          .join('\n')}
      </pre>
    </div>
  )
}

function PreviewBlock({ title, text }: { title: string; text: string }) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      /* ignore */
    }
  }

  return (
    <div>
      <div className="text-xs font-medium mb-1 flex items-center justify-between gap-2">
        <span>{title}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-[10px] text-muted-foreground"
          onClick={() => void handleCopy()}
          title="Copy to clipboard"
        >
          {copied ? <Check className="h-3 w-3 mr-1" /> : <Copy className="h-3 w-3 mr-1" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <pre className="text-[11px] bg-muted p-2 rounded overflow-auto max-h-96 font-mono whitespace-pre-wrap">
        {text}
      </pre>
    </div>
  )
}

function CallChainPanel({
  chain,
  selectedId,
  onSelectHop,
}: {
  chain: NetworkEvent[]
  selectedId: string
  onSelectHop: (id: string) => void
}) {
  return (
    <div className="rounded-md border border-border bg-muted/30 p-3 space-y-2">
      <div className="text-xs font-medium flex items-center gap-1.5">
        <GitBranch className="h-3.5 w-3.5" />
        Call chain ({chain.length} hops)
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {chain.map((hop, index) => (
          <span key={hop.id} className="flex items-center gap-1">
            {index > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />}
            <button
              type="button"
              className={`text-left rounded px-2 py-1 text-[11px] font-mono border transition-colors ${
                hop.id === selectedId
                  ? 'border-primary bg-primary/10'
                  : 'border-transparent hover:border-border hover:bg-background'
              }`}
              onClick={() => onSelectHop(hop.id)}
            >
              {formatNetworkHopLabel(hop)}
            </button>
          </span>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Each service hop gets its own id. Downstream calls inherit the caller as parent — useful for multi-service chains.
      </p>
    </div>
  )
}
