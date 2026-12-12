import { useEffect, useMemo, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/use-toast'
import {
  deleteClientLane,
  getClientLanes,
  listOverrideGroups,
  putOverrideGroup,
  setClientLaneFixedDate,
  setClientLaneNote,
  setClientLaneOverrideGroup,
  setClientLaneScenario,
  setLaneGlobalFallback,
  type ClientLane,
  type OverrideGroupSummary,
} from '@/lib/api'
import { datetimeLocalValueToIso, isoToDatetimeLocalValue } from '@/lib/datetime-local'
import { CLIENT_LANES_SECTION_ID, DASHBOARD_Q } from '@/lib/dashboard-urls'
import { Calendar, Trash2 } from 'lucide-react'

function LaneCurrentDateField({
  clientId,
  fixedDate,
  onSaved,
}: {
  clientId: string
  fixedDate: string | null | undefined
  onSaved: () => Promise<void>
}) {
  const { toast } = useToast()
  const [value, setValue] = useState(fixedDate ? isoToDatetimeLocalValue(fixedDate) : '')

  useEffect(() => {
    setValue(fixedDate ? isoToDatetimeLocalValue(fixedDate) : '')
  }, [fixedDate])

  async function persist(nextIso: string | null) {
    try {
      await setClientLaneFixedDate(clientId, nextIso)
      await onSaved()
      toast({
        title: 'Saved',
        description: nextIso
          ? `Lane "${clientId}" current date overrides scenario Date Config.`
          : `Cleared lane date for "${clientId}" — scenario Date Config applies.`,
      })
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'Failed to update lane date'
      toast({
        title: 'Error',
        description: message,
        variant: 'destructive',
      })
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Calendar className="h-3.5 w-3.5" />
        <span>Current date (optional)</span>
        {fixedDate ? (
          <span className="rounded-full border border-primary/30 bg-primary/10 px-1.5 py-0 text-[10px] font-medium text-primary">
            Overrides scenario
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="datetime-local"
          className="h-9 max-w-[16rem]"
          value={value}
          onChange={(e) => {
            const next = e.target.value
            setValue(next)
            const previousLocal = fixedDate ? isoToDatetimeLocalValue(fixedDate) : ''
            if (next === previousLocal) return
            if (!next) {
              void persist(null)
              return
            }
            if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(next)) return
            try {
              void persist(datetimeLocalValueToIso(next))
            } catch {
              setValue(previousLocal)
            }
          }}
          aria-label={`Current date for ${clientId}`}
        />
        {value ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setValue('')
              void persist(null)
            }}
          >
            Clear
          </Button>
        ) : null}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {fixedDate
          ? 'This lane uses this date instead of the scenario date from Date Config. Ignored while the lane resolves to no scenario (temporary / unscoped).'
          : 'Leave empty to use the scenario date from Date Config.'}
      </p>
    </div>
  )
}

export default function ClientLanes({ availableScenarios }: { availableScenarios: string[] }) {
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const scopedClientId = (searchParams.get(DASHBOARD_Q.clientId) ?? '').trim()
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [enabled, setEnabled] = useState(true)
  const [disabledReason, setDisabledReason] = useState<string | null>(null)
  const [lanes, setLanes] = useState<ClientLane[]>([])
  const [discoveredLanes, setDiscoveredLanes] = useState<string[]>([])
  const [globalScenario, setGlobalScenario] = useState<string>('default')
  const [laneGlobalFallback, setLaneGlobalFallbackState] = useState(false)
  const [savingFallback, setSavingFallback] = useState(false)
  const [newLaneId, setNewLaneId] = useState('')
  const [expandedDevices, setExpandedDevices] = useState<Record<string, boolean>>({})
  const [overrideGroupsByScenario, setOverrideGroupsByScenario] = useState<
    Record<string, OverrideGroupSummary[]>
  >({})
  const [newOverrideGroupId, setNewOverrideGroupId] = useState('')

  useEffect(() => {
    if (scopedClientId) {
      setNewLaneId(scopedClientId)
    }
  }, [scopedClientId])

  const addLaneSuggestions = useMemo(() => {
    const existing = new Set(lanes.map((l) => l.clientId))
    return (discoveredLanes || [])
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((id) => !existing.has(id))
      .sort((a, b) => a.localeCompare(b))
  }, [discoveredLanes, lanes])

  const scenarioOptions = useMemo(() => {
    const unique = Array.from(new Set(availableScenarios)).filter(Boolean)
    return unique
  }, [availableScenarios])

  async function load() {
    const hadLanes = lanes.length > 0
    try {
      setLoading(true)
      const data = await getClientLanes()
      setEnabled(data.enabled !== false)
      setDisabledReason((data as any).reason ?? null)
      setLanes(data.lanes || [])
      setDiscoveredLanes((data as any).discoveredLanes || [])
      setGlobalScenario(data.globalScenario || 'default')
      setLaneGlobalFallbackState(data.laneGlobalFallback === true)
      const scenarios = Array.from(
        new Set([
          ...(data.lanes || []).map((l: ClientLane) => l.scenario),
          data.globalScenario || 'default',
        ])
      ).filter(Boolean)
      const groupMap: Record<string, OverrideGroupSummary[]> = {}
      await Promise.all(
        scenarios.map(async (scenario) => {
          try {
            const res = await listOverrideGroups(scenario)
            groupMap[scenario] = res.groups
          } catch {
            groupMap[scenario] = []
          }
        })
      )
      setOverrideGroupsByScenario(groupMap)
    } catch (e: any) {
      toast({
        title: 'Error',
        description: hadLanes
          ? `${e?.message ?? 'Failed to load client lanes'} — showing last known lanes.`
          : e?.message ?? 'Failed to load client lanes',
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleAddLane() {
    const id = newLaneId.trim()
    if (!id) return
    if (lanes.some((l) => l.clientId === id)) {
      toast({ title: 'Already exists', description: `Lane "${id}" is already listed.` })
      return
    }
    try {
      // Persist immediately: lanes are keyed by scenario override.
      // Newly created lanes default to the current global scenario.
      await setClientLaneScenario(id, globalScenario)
      setNewLaneId('')
      await load()
      toast({ title: 'Saved', description: `Lane "${id}" created.` })
    } catch (e: any) {
      toast({
        title: 'Error',
        description: e?.message ?? 'Failed to create lane',
        variant: 'destructive',
      })
    }
  }

  async function handleLaneGlobalFallbackChange(next: boolean) {
    try {
      setSavingFallback(true)
      setLaneGlobalFallbackState(await setLaneGlobalFallback(next))
      toast({
        title: 'Saved',
        description: next
          ? 'Clients with a clientId but no lane now follow the global scenario.'
          : 'Clients with a clientId but no lane get live API traffic (strict lane mode).',
      })
    } catch (e: unknown) {
      toast({
        title: 'Error',
        description: e instanceof Error ? e.message : 'Failed to update lane global fallback',
        variant: 'destructive',
      })
    } finally {
      setSavingFallback(false)
    }
  }

  async function handleOverrideGroupChange(clientId: string, value: string) {
    try {
      await setClientLaneOverrideGroup(clientId, value.trim() ? value.trim() : null)
      await load()
      toast({
        title: 'Saved',
        description: value.trim()
          ? `Lane "${clientId}" → group ${value.trim()}`
          : `Cleared override group for lane "${clientId}"`,
      })
    } catch (e: any) {
      toast({
        title: 'Error',
        description: e?.message ?? 'Failed to update lane override group',
        variant: 'destructive',
      })
    }
  }

  async function handleCreateOverrideGroup(scenario: string) {
    const id = newOverrideGroupId.trim()
    if (!id) return
    try {
      await putOverrideGroup(
        { id, label: id, updatedAt: new Date().toISOString(), entries: [] },
        scenario
      )
      setNewOverrideGroupId('')
      await load()
      toast({ title: 'Created', description: `Override group "${id}" created for ${scenario}.` })
    } catch (e: any) {
      toast({
        title: 'Error',
        description: e?.message ?? 'Failed to create override group',
        variant: 'destructive',
      })
    }
  }

  async function handleScenarioChange(clientId: string, value: string) {
    try {
      await setClientLaneScenario(clientId, value)
      await load()
      toast({ title: 'Saved', description: `Lane "${clientId}" updated.` })
    } catch (e: any) {
      toast({
        title: 'Error',
        description: e?.message ?? 'Failed to update lane scenario',
        variant: 'destructive',
      })
    }
  }

  async function handleNoteChange(clientId: string, value: string) {
    try {
      await setClientLaneNote(clientId, value.trim() ? value : null)
      await load()
    } catch (e: any) {
      toast({
        title: 'Error',
        description: e?.message ?? 'Failed to update lane note',
        variant: 'destructive',
      })
    }
  }

  async function handleRemoveLane(clientId: string) {
    if (
      !confirm(
        `Remove lane "${clientId}"?\n\nThis clears the scenario assignment and lane metadata. Mock data is not deleted. The lane may reappear if the app sends traffic again.`
      )
    ) {
      return
    }
    try {
      await deleteClientLane(clientId)
      await load()
      toast({ title: 'Removed', description: `Lane "${clientId}" was removed.` })
    } catch (e: any) {
      toast({
        title: 'Error',
        description: e?.message ?? 'Failed to remove lane',
        variant: 'destructive',
      })
    }
  }

  useEffect(() => {
    if (location.hash !== `#${CLIENT_LANES_SECTION_ID}` && !scopedClientId) return
    let cancelled = false
    const scroll = () => {
      if (cancelled) return
      const target =
        (scopedClientId && document.getElementById(`client-lane-${scopedClientId}`)) ||
        document.getElementById(CLIENT_LANES_SECTION_ID)
      target?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      })
    }
    const frame = window.requestAnimationFrame(scroll)
    const retry = window.setTimeout(scroll, 200)
    return () => {
      cancelled = true
      window.cancelAnimationFrame(frame)
      window.clearTimeout(retry)
    }
  }, [location.hash, location.pathname, loading, scopedClientId])

  return (
    <Card id={CLIENT_LANES_SECTION_ID} className="scroll-mt-4">
      <CardHeader>
        <CardTitle>Client lanes</CardTitle>
        <CardDescription>
          Use this to <strong>separate mocks by build</strong>. Each app build sends a{' '}
          <span className="font-mono">clientId</span> (lane id) to the dashboard (for example: market + version). If you
          set a scenario and override group here, that lane will read mocks under the selected scenario with the chosen override group <em>without affecting other
          builds</em>. Optionally set a current date per lane — it overrides the scenario date from Date Config for that lane only, and only while the lane resolves to a scenario (unscoped traffic always uses real time). The lane id must match what the app uses when initializing Mockifyer (
          typically <span className="font-mono">MOCKIFYER_CLIENT_ID</span> or{' '}
          <span className="font-mono">MockifyerConfig.clientId</span>
          ).
          Last seen resolved is derived from proxied requests (approximate telemetry, not heartbeat-based).
          Removing a lane clears its assignment and metadata only — mocks are kept.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!loading && enabled ? (
          <label className="flex items-start gap-3 rounded-md border p-3 text-sm" data-testid="lane-global-fallback">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={laneGlobalFallback}
              disabled={savingFallback}
              onChange={(e) => void handleLaneGlobalFallbackChange(e.target.checked)}
            />
            <span className="space-y-1">
              <span className="block font-medium">Lane global fallback</span>
              <span className="block text-muted-foreground">
                Off (default): in strict lane mode a client that sends a <span className="font-mono">clientId</span>{' '}
                but has no lane gets live API traffic, so the header Scenario picker does not move it. On: such
                clients follow the global scenario (<span className="font-mono">{globalScenario}</span>). Lanes
                still win.
              </span>
            </span>
          </label>
        ) : null}
        {loading ? (
          <div className="text-center py-6 text-muted-foreground">Loading client lanes…</div>
        ) : !enabled ? (
          <div className="space-y-2 text-sm text-muted-foreground">
            <div className="font-medium text-foreground">Unavailable</div>
            <div>
              {disabledReason ??
                "Client lanes require running the dashboard with provider 'redis' or 'sqlite' (shared store)."}
            </div>
          </div>
        ) : lanes.length === 0 ? (
          <div className="text-sm text-muted-foreground">
            No lanes configured yet. Add one below (the lane id must match what your app uses as{' '}
            <span className="font-mono">clientId</span>, typically via <span className="font-mono">MOCKIFYER_CLIENT_ID</span>).
          </div>
        ) : (
          <div className="space-y-3">
            {lanes.map((lane) => (
              <div
                key={lane.clientId}
                id={`client-lane-${lane.clientId}`}
                data-scoped={scopedClientId === lane.clientId ? 'true' : undefined}
                className={`rounded-md border p-3 space-y-2 ${
                  scopedClientId === lane.clientId
                    ? 'border-sky-500/60 bg-sky-500/5 ring-1 ring-sky-500/30'
                    : 'border-border'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="font-mono text-sm break-all">{lane.clientId}</div>
                    {scopedClientId === lane.clientId ? (
                      <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-1.5 py-0 text-[10px] font-medium text-sky-800 dark:text-sky-100">
                        URL scope
                      </span>
                    ) : null}
                    {typeof lane.devices?.count === 'number' ? (
                      <div className="text-xs text-muted-foreground">
                        {lane.devices.count} device{lane.devices.count === 1 ? '' : 's'} seen
                      </div>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      className="flex h-9 min-w-[12rem] rounded-md border border-input bg-background px-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={availableScenarios.includes(lane.scenario) ? lane.scenario : globalScenario}
                      onChange={(e) => handleScenarioChange(lane.clientId, e.target.value)}
                      title="Scenario"
                      aria-label={`Scenario for ${lane.clientId}`}
                    >
                      {scenarioOptions.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <select
                      className="flex h-9 min-w-[10rem] rounded-md border border-input bg-background px-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={lane.overrideGroupId || ''}
                      onChange={(e) => handleOverrideGroupChange(lane.clientId, e.target.value)}
                      title="Override group"
                      aria-label={`Override group for ${lane.clientId}`}
                    >
                      <option value="">(none)</option>
                      {(overrideGroupsByScenario[lane.scenario] || []).map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.label || g.id}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
                      title="Remove lane"
                      aria-label={`Remove lane ${lane.clientId}`}
                      onClick={() => void handleRemoveLane(lane.clientId)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="space-y-1 text-xs">
                  <div className="text-muted-foreground font-medium text-[11px] uppercase tracking-wide">
                    Last seen resolved
                  </div>
                  <div className="font-mono break-all">{lane.lastSeenResolved?.scenario ?? '—'}</div>
                  {lane.lastSeenResolved?.lastSeenAt ? (
                    <div className="text-muted-foreground">
                      {new Date(lane.lastSeenResolved.lastSeenAt).toLocaleString()}
                    </div>
                  ) : (
                    <div className="text-muted-foreground">No proxied requests recorded yet.</div>
                  )}
                  {lane.lastSeenResolved?.clientBodyScenarioOverride ? (
                    <div className="text-amber-600 dark:text-amber-400">Client override</div>
                  ) : null}
                </div>
                <div className="space-y-1">
                  <div className="text-xs text-muted-foreground">Note (optional)</div>
                  <Input
                    placeholder="e.g. EU retail 1.4.2"
                    defaultValue={lane.note ?? ''}
                    onBlur={(e) => handleNoteChange(lane.clientId, e.target.value)}
                  />
                </div>
                <LaneCurrentDateField
                  clientId={lane.clientId}
                  fixedDate={lane.fixedDate}
                  onSaved={load}
                />

                {lane.devices?.recent && lane.devices.recent.length > 0 ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs text-muted-foreground">Recent devices</div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setExpandedDevices((prev) => ({
                            ...prev,
                            [lane.clientId]: !prev[lane.clientId],
                          }))
                        }
                      >
                        {expandedDevices[lane.clientId] ? 'Hide' : 'Show'}
                      </Button>
                    </div>
                    {expandedDevices[lane.clientId] ? (
                      <div className="space-y-1">
                        {lane.devices.recent.map((d) => (
                          <div
                            key={d.deviceId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 px-2 py-1"
                          >
                            <div className="flex min-w-[10rem] flex-col gap-0.5">
                              <div className="font-mono text-xs break-all">{d.deviceId}</div>
                              {d.lastSeenResolved?.scenario ? (
                                <div className="text-[11px] text-muted-foreground">
                                  Resolved:{' '}
                                  <span className="font-mono text-foreground/90">{d.lastSeenResolved.scenario}</span>
                                  {d.lastSeenResolved.clientBodyScenarioOverride ? (
                                    <span className="text-amber-600 dark:text-amber-400"> · Client override</span>
                                  ) : null}
                                </div>
                              ) : (
                                <div className="text-[11px] text-muted-foreground">Last resolved: —</div>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground whitespace-nowrap">
                              {new Date(d.lastSeenAt).toLocaleString()}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder="Add lane id (clientId) — must match app’s Mockifyer clientId…"
            value={newLaneId}
            onChange={(e) => setNewLaneId(e.target.value)}
            className="min-w-[16rem] flex-1 font-mono"
            disabled={!enabled}
            list="mockifyer-client-lanes-datalist"
          />
          {enabled && addLaneSuggestions.length > 0 ? (
            <datalist id="mockifyer-client-lanes-datalist">
              {addLaneSuggestions.map((id) => (
                <option key={id} value={id} />
              ))}
            </datalist>
          ) : null}
          <Button type="button" variant="outline" onClick={handleAddLane} disabled={!enabled || !newLaneId.trim()}>
            Add lane
          </Button>
          <Button type="button" variant="ghost" onClick={load}>
            Refresh
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Input
            placeholder="New override group id (e.g. check-in-open)…"
            value={newOverrideGroupId}
            onChange={(e) => setNewOverrideGroupId(e.target.value)}
            className="min-w-[16rem] flex-1 font-mono"
            disabled={!enabled}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleCreateOverrideGroup(globalScenario)}
            disabled={!enabled || !newOverrideGroupId.trim()}
          >
            Create override group
          </Button>
          <div className="text-xs text-muted-foreground w-full">
            Creates the group under the global scenario (<span className="font-mono">{globalScenario}</span>).
            Assign it per lane with the override-group dropdown, next to scenario — same per-clientId scope.
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

