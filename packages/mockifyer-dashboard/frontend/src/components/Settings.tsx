import { useState, useEffect, useRef } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/use-toast'
import { getScenarioConfig, setScenario, createScenario, setScenarioLock, exportScenarioBundle, importScenarioBundle, clearScenarioMocks, deleteScenario, renameScenario } from '@/lib/api'
import type { ScenarioExportBundle } from '@/types'
import { Save, Download, Upload, Trash2, Star, Pencil } from 'lucide-react'
import ClientLanes from './ClientLanes'
import { favoriteListLabel, useMockFavorites } from '@/lib/favorites-context'
import { useDemoAdmin } from '@/lib/demo-admin'
import { CLIENT_LANES_SECTION_ID } from '@/lib/dashboard-urls'
import { DEFAULT_SCENARIO, isProtectedScenario, scenarioDisplayName } from '@/lib/scenario-display'
import { Link } from 'react-router-dom'

interface SettingsProps {
  scenario: string
  onScenarioChange: (scenario: string) => void
  scenarioLocks: Record<string, boolean>
  /** Header already loaded this; render immediately instead of blocking on scenario-config. */
  availableScenarios?: string[]
  onScenarioConfigRefresh?: () => void | Promise<void>
  /** Reload mock list after clearing or other mock-store changes. */
  onMocksChanged?: () => void | Promise<void>
  /** Redis proxy: whether unmatched requests may call the live API. Null when not using Redis. */
  proxyRecordOnMiss?: boolean | null
  proxyAllowUpstream?: boolean | null
  proxySaving?: boolean
  onSaveProxyConfig?: (next: { recordOnMiss: boolean; allowUpstream: boolean }) => void | Promise<void>
}

export default function Settings({
  scenario,
  onScenarioChange,
  scenarioLocks,
  availableScenarios: availableScenariosFromParent,
  onScenarioConfigRefresh,
  onMocksChanged,
  proxyRecordOnMiss = null,
  proxyAllowUpstream = null,
  proxySaving = false,
  onSaveProxyConfig,
}: SettingsProps) {
  const [availableScenarios, setAvailableScenarios] = useState<string[]>(
    availableScenariosFromParent?.length ? availableScenariosFromParent : ['default']
  )
  const [newScenario, setNewScenario] = useState('')
  const [deriveFromScenario, setDeriveFromScenario] = useState<string>('')
  const [loading, setLoading] = useState(!(availableScenariosFromParent && availableScenariosFromParent.length > 0))
  const [saving, setSaving] = useState(false)
  const [lockSaving, setLockSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [clearingMocks, setClearingMocks] = useState(false)
  const [deletingScenario, setDeletingScenario] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(scenario)
  const [renamingScenario, setRenamingScenario] = useState(false)
  const [renameTarget, setRenameTarget] = useState(scenario)
  const [renameTo, setRenameTo] = useState('')
  const [exportScenarioName, setExportScenarioName] = useState(scenario)
  const [importTarget, setImportTarget] = useState('')
  const [importReplace, setImportReplace] = useState(false)
  const [importApplyDate, setImportApplyDate] = useState(true)
  const [importApplyProxy, setImportApplyProxy] = useState(true)
  const [parsedBundle, setParsedBundle] = useState<ScenarioExportBundle | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { toast } = useToast()
  const { favorites, unfavorite, loading: favoritesLoading } = useMockFavorites()
  const [removingFavoriteId, setRemovingFavoriteId] = useState<string | null>(null)
  const { demoWritesBlocked } = useDemoAdmin()

  async function handleToggleScenarioLock(nextLocked: boolean) {
    try {
      setLockSaving(true)
      await setScenarioLock(scenario, nextLocked)
      await onScenarioConfigRefresh?.()
      toast({
        title: 'Success',
        description: nextLocked
          ? `Scenario "${scenario}" is locked (mocks and date settings are read-only).`
          : `Scenario "${scenario}" is unlocked.`,
      })
    } catch (error: any) {
      toast({
        title: 'Error',
        description: error.message || 'Failed to update lock',
        variant: 'destructive',
      })
    } finally {
      setLockSaving(false)
    }
  }

  useEffect(() => {
    setExportScenarioName(scenario)
  }, [scenario])

  useEffect(() => {
    if (availableScenarios.includes(deleteTarget)) return
    setDeleteTarget(availableScenarios.includes(scenario) ? scenario : availableScenarios[0] || DEFAULT_SCENARIO)
  }, [availableScenarios, deleteTarget, scenario])

  useEffect(() => {
    if (availableScenarios.includes(renameTarget)) return
    setRenameTarget(availableScenarios.includes(scenario) ? scenario : availableScenarios[0] || DEFAULT_SCENARIO)
  }, [availableScenarios, renameTarget, scenario])

  useEffect(() => {
    if (availableScenariosFromParent?.length) {
      setAvailableScenarios(availableScenariosFromParent)
      setLoading(false)
    }
  }, [availableScenariosFromParent])

  useEffect(() => {
    loadScenarios()
  }, [])

  async function loadScenarios() {
    try {
      setError(null)
      const config = await getScenarioConfig()
      // The API returns 'scenarios' array, map it to availableScenarios
      const scenarios = (config as any).scenarios || config.availableScenarios || ['default']
      setAvailableScenarios(scenarios)
    } catch (error: any) {
      console.error('Failed to load scenarios:', error)
      setError(error.message || 'Failed to load scenarios')
      if (!availableScenariosFromParent?.length) {
        setAvailableScenarios(['default'])
      }
      toast({
        title: 'Warning',
        description: 'Could not load scenarios from server. Using default.',
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }

  async function handleSetScenario(newScenario: string) {
    try {
      setSaving(true)
      // Check if scenario exists, if not create it first
      const scenarioExists = availableScenarios.includes(newScenario)
      if (!scenarioExists) {
        // Create the scenario first - this returns the updated scenario list
        const createResult = await createScenario(newScenario, deriveFromScenario || null)
        // Update the available scenarios from the API response
        setAvailableScenarios(createResult.availableScenarios || [])
        await onScenarioConfigRefresh?.()
        toast({
          title: 'Success',
          description: deriveFromScenario
            ? `Scenario "${newScenario}" created from "${deriveFromScenario}"`
            : `Scenario "${newScenario}" created`,
        })
      }
      // Then switch to it
      await setScenario(newScenario)
      onScenarioChange(newScenario)
      // Reload scenarios to ensure we have the latest list
      await loadScenarios()
      setDeriveFromScenario('')
      toast({
        title: 'Success',
        description: `Scenario changed to ${newScenario}`,
      })
    } catch (error: any) {
      toast({
        title: 'Error',
        description: error.message || 'Failed to set scenario',
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  function downloadJson(data: unknown, filename: string) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    URL.revokeObjectURL(url)
  }

  async function handleExportScenario() {
    const name = exportScenarioName.trim() || scenario
    try {
      setExporting(true)
      const bundle = await exportScenarioBundle(name)
      const safe = name.replace(/[^a-zA-Z0-9_-]/g, '_')
      const day = new Date().toISOString().slice(0, 10)
      downloadJson(bundle, `mockifyer-scenario-${safe}-${day}.json`)
      toast({
        title: 'Exported',
        description: `Scenario "${name}" downloaded as JSON (${bundle.mocks.length} mock(s)).`,
      })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Export failed'
      toast({ title: 'Export failed', description: message, variant: 'destructive' })
    } finally {
      setExporting(false)
    }
  }

  async function onImportFileChosen(fileList: FileList | null) {
    const file = fileList?.[0]
    if (!file) return
    try {
      const text = await file.text()
      const data = JSON.parse(text) as unknown
      if (!data || typeof data !== 'object') {
        throw new Error('File must contain a JSON object')
      }
      const o = data as Record<string, unknown>
      if (o.formatVersion !== 1) {
        throw new Error('Unsupported file: expected formatVersion 1')
      }
      if (!Array.isArray(o.mocks)) {
        throw new Error('Invalid bundle: missing mocks array')
      }
      setParsedBundle(data as ScenarioExportBundle)
      const src = typeof o.sourceScenario === 'string' && o.sourceScenario.trim() ? o.sourceScenario.trim() : ''
      setImportTarget(src || scenario)
      toast({
        title: 'Bundle loaded',
        description: `Ready to import ${o.mocks.length} mock(s). Confirm target scenario and options, then click Import.`,
      })
    } catch (err: unknown) {
      setParsedBundle(null)
      const message = err instanceof Error ? err.message : 'Invalid JSON file'
      toast({ title: 'Could not read file', description: message, variant: 'destructive' })
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleImportScenario() {
    if (!parsedBundle) {
      toast({
        title: 'No bundle',
        description: 'Choose a valid export JSON file first.',
        variant: 'destructive',
      })
      return
    }
    const target = importTarget.trim()
    if (!target) {
      toast({
        title: 'Target scenario required',
        description: 'Enter the scenario name to import into.',
        variant: 'destructive',
      })
      return
    }
    try {
      setImporting(true)
      const result = await importScenarioBundle({
        bundle: parsedBundle,
        targetScenario: target,
        replaceExistingMocks: importReplace,
        applyDateConfig: importApplyDate,
        applyProxyConfig: importApplyProxy,
      })
      setAvailableScenarios(result.scenarios)
      setParsedBundle(null)
      setImportTarget('')
      toast({
        title: 'Import complete',
        description: result.message,
      })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Import failed'
      toast({ title: 'Import failed', description: message, variant: 'destructive' })
    } finally {
      setImporting(false)
    }
  }

  async function handleClearScenarioMocks() {
    const locked = scenarioLocks[scenario] === true
    if (locked) {
      toast({
        title: 'Scenario locked',
        description: `Unlock "${scenario}" before clearing mocks.`,
        variant: 'destructive',
      })
      return
    }
    const confirmed = window.confirm(
      `Clear mocks in "${scenario}"? The scenario stays. Date settings, lock, and domain rules are kept. This cannot be undone.`
    )
    if (!confirmed) return
    try {
      setClearingMocks(true)
      const result = await clearScenarioMocks(scenario)
      await onScenarioConfigRefresh?.()
      await onMocksChanged?.()
      toast({
        title: 'Mocks cleared',
        description: result.message,
      })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to clear mocks'
      toast({ title: 'Clear failed', description: message, variant: 'destructive' })
    } finally {
      setClearingMocks(false)
    }
  }

  function scenarioDeleteDisabledReason(name: string): string | null {
    if (isProtectedScenario(name)) {
      return name === DEFAULT_SCENARIO
        ? 'Cannot delete the default scenario'
        : 'Cannot delete the temporary unscoped scenario. Use Clear mocks to empty it.'
    }
    if (scenarioLocks[name] === true) return `Unlock "${name}" before deleting it.`
    return null
  }

  function scenarioRenameDisabledReason(from: string, to: string): string | null {
    if (isProtectedScenario(from)) {
      return from === DEFAULT_SCENARIO
        ? 'Cannot rename the default scenario'
        : 'Cannot rename the temporary unscoped scenario.'
    }
    if (scenarioLocks[from] === true) return `Unlock "${from}" before renaming it.`
    const trimmed = to.trim()
    if (!trimmed) return 'Enter a new scenario name'
    if (trimmed === from) return 'New name must be different'
    if (isProtectedScenario(trimmed)) {
      return trimmed === DEFAULT_SCENARIO
        ? 'Cannot rename to the default scenario'
        : 'Cannot rename to the temporary unscoped scenario.'
    }
    const conflict = availableScenarios.find((s) => s.toLowerCase() === trimmed.toLowerCase() && s !== from)
    if (conflict) return `Scenario "${conflict}" already exists`
    return null
  }

  async function handleRenameScenario() {
    const from = renameTarget.trim() || scenario
    const to = renameTo.trim()
    const blocked = scenarioRenameDisabledReason(from, to)
    if (blocked) {
      toast({
        title: 'Cannot rename',
        description: blocked,
        variant: 'destructive',
      })
      return
    }
    const confirmed = window.confirm(
      `Rename scenario "${from}" to "${to}"? Mocks, date settings, lock, domain rules, and lanes move with it.`
    )
    if (!confirmed) return
    try {
      setRenamingScenario(true)
      const result = await renameScenario(from, to)
      setAvailableScenarios(result.scenarios)
      setRenameTarget(to)
      setDeleteTarget((current) => (current === from ? to : current))
      setRenameTo('')
      if (result.currentScenario && result.currentScenario !== scenario) {
        onScenarioChange(result.currentScenario)
      } else if (from === scenario) {
        onScenarioChange(to)
      }
      await onScenarioConfigRefresh?.()
      await onMocksChanged?.()
      toast({
        title: 'Scenario renamed',
        description: result.message,
      })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to rename scenario'
      toast({ title: 'Rename failed', description: message, variant: 'destructive' })
    } finally {
      setRenamingScenario(false)
    }
  }

  async function handleDeleteScenario() {
    const name = deleteTarget.trim() || scenario
    const blocked = scenarioDeleteDisabledReason(name)
    if (blocked) {
      toast({
        title: 'Cannot delete',
        description: blocked,
        variant: 'destructive',
      })
      return
    }
    const isCurrent = name === scenario
    const confirmed = window.confirm(
      isCurrent
        ? `Delete scenario "${name}"? This removes the scenario and all mocks, date settings, lock, domain rules, and proxy settings. The dashboard will switch to "${DEFAULT_SCENARIO}". This cannot be undone.`
        : `Delete scenario "${name}"? This removes the scenario and all mocks, date settings, lock, domain rules, and proxy settings. This cannot be undone.`
    )
    if (!confirmed) return
    try {
      setDeletingScenario(true)
      const result = await deleteScenario(name)
      setAvailableScenarios(result.scenarios)
      if (result.currentScenario && result.currentScenario !== scenario) {
        onScenarioChange(result.currentScenario)
      }
      await onScenarioConfigRefresh?.()
      await onMocksChanged?.()
      toast({
        title: 'Scenario deleted',
        description: result.message,
      })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to delete scenario'
      toast({ title: 'Delete failed', description: message, variant: 'destructive' })
    } finally {
      setDeletingScenario(false)
    }
  }

  async function handleRemoveFavorite(id: string) {
    try {
      setRemovingFavoriteId(id)
      await unfavorite(id)
      toast({
        title: 'Favorite removed',
        description: 'The request is no longer starred globally.',
      })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to remove favorite'
      toast({ title: 'Could not remove favorite', description: message, variant: 'destructive' })
    } finally {
      setRemovingFavoriteId(null)
    }
  }

  const proxyConfigAvailable =
    proxyRecordOnMiss !== null && proxyAllowUpstream !== null && Boolean(onSaveProxyConfig)
  const globalEditsDisabled = demoWritesBlocked

  return (
    <div className="space-y-6">
      {demoWritesBlocked ? (
        <p
          className="text-sm rounded-md border border-border bg-muted/40 px-3 py-2 text-muted-foreground"
          data-testid="settings-demo-locked-hint"
        >
          Demo mode: global scenario and mock-editing controls are disabled. Switch scenarios per client
          lane in{' '}
          <Link className="underline underline-offset-2 text-foreground" to={`#${CLIENT_LANES_SECTION_ID}`}>
            Client lanes
          </Link>{' '}
          below.
        </p>
      ) : null}
      {proxyConfigAvailable ? (
        <Card>
          <CardHeader>
            <CardTitle>Real API (upstream)</CardTitle>
            <CardDescription>
              Controls whether the dashboard proxy may call the live backend for this scenario.
              Recorded mocks still replay either way.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              When a request already has a saved mock, Mockifyer returns that mock. This setting only
              applies when there is no mock, or the mock is set to use the live API.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={proxyAllowUpstream ? 'default' : 'outline'}
                disabled={proxySaving || globalEditsDisabled}
                onClick={() => {
                  if (!proxyAllowUpstream) {
                    void onSaveProxyConfig?.({
                      recordOnMiss: proxyRecordOnMiss,
                      allowUpstream: true,
                    })
                  }
                }}
              >
                Allow real API
              </Button>
              <Button
                type="button"
                variant={proxyAllowUpstream ? 'outline' : 'destructive'}
                disabled={proxySaving || globalEditsDisabled}
                onClick={() => {
                  if (proxyAllowUpstream) {
                    void onSaveProxyConfig?.({
                      recordOnMiss: proxyRecordOnMiss,
                      allowUpstream: false,
                    })
                  }
                }}
              >
                Block real API
              </Button>
            </div>
            {proxyAllowUpstream ? (
              <p className="text-xs text-muted-foreground">
                Unmatched requests are forwarded to the real server. Use this while recording new
                mocks, or when some endpoints should stay live.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Offline mode: saved mocks still replay, but the real API is never called. Missing
                mocks return HTTP 412 and show as blocked in the Network tab. Use this for CI,
                demos, offline work, or to avoid hitting production, paid, or write APIs.
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Scenarios</CardTitle>
          <CardDescription>
            Organize mock data into separate folders. Switch between scenarios to test different API response sets.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {loading ? (
            <div className="text-center py-8 text-muted-foreground">Loading scenarios...</div>
          ) : (
            <>
              {error && (
                <div className="p-4 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-sm">
                  {error}
                </div>
              )}

              <div className="space-y-2">
                <label className="text-sm font-medium">Scenario lock</label>
                <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted/20 px-3 py-3">
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-input"
                      checked={scenarioLocks[scenario] === true}
                      disabled={lockSaving || loading || globalEditsDisabled}
                      onChange={(e) => handleToggleScenarioLock(e.target.checked)}
                    />
                    Lock current scenario (read-only mocks &amp; date config)
                  </label>
                  <p className="text-xs text-muted-foreground basis-full">
                    While locked, the dashboard cannot save mock bodies, delete mocks, clear all mocks, rename or delete
                    the scenario, duplicate files, or change date manipulation; Redis proxy recording is also skipped
                    for this scenario.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Current Scenario</label>
                <div className="flex items-center gap-2">
                  <Input 
                    value={scenario} 
                    readOnly 
                    className="font-mono" 
                  />
                  <Button
                    variant="outline"
                    onClick={() => handleSetScenario('default')}
                    disabled={scenario === 'default' || saving || globalEditsDisabled}
                  >
                    Reset to Default
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Clear mocks</label>
                <div className="space-y-2 rounded-md border border-border bg-muted/20 px-3 py-3">
                  <p className="text-xs text-muted-foreground">
                    Remove recorded mocks from the current scenario. The scenario name stays in the list (empty). Date
                    settings, lock, domain-path rules, and proxy settings are kept.
                  </p>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => void handleClearScenarioMocks()}
                    disabled={
                      loading ||
                      saving ||
                      clearingMocks ||
                      deletingScenario ||
                      renamingScenario ||
                      scenarioLocks[scenario] === true ||
                      globalEditsDisabled
                    }
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    {clearingMocks ? 'Clearing…' : 'Clear mocks'}
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Rename scenario</label>
                <div className="space-y-2 rounded-md border border-border bg-muted/20 px-3 py-3">
                  <p className="text-xs text-muted-foreground">
                    Change a scenario name. Mocks, date settings, lock, domain-path rules, override groups, proxy
                    settings, and lane assignments move with it. Default and the temporary unscoped scenario cannot be
                    renamed.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      className="flex h-10 min-w-[10rem] rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background"
                      value={renameTarget}
                      onChange={(e) => setRenameTarget(e.target.value)}
                      disabled={loading || saving || renamingScenario || globalEditsDisabled}
                    >
                      {availableScenarios.map((s) => (
                        <option key={s} value={s}>
                          {scenarioDisplayName(s)}
                          {s === scenario ? ' (current)' : ''}
                          {isProtectedScenario(s) ? ' — cannot rename' : ''}
                          {scenarioLocks[s] === true ? ' — locked' : ''}
                        </option>
                      ))}
                    </select>
                    <Input
                      className="font-mono min-w-[10rem] max-w-[16rem]"
                      placeholder="New name"
                      value={renameTo}
                      onChange={(e) => setRenameTo(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !scenarioRenameDisabledReason(renameTarget, renameTo)) {
                          void handleRenameScenario()
                        }
                      }}
                      disabled={loading || saving || renamingScenario || globalEditsDisabled}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handleRenameScenario()}
                      disabled={
                        loading ||
                        saving ||
                        clearingMocks ||
                        deletingScenario ||
                        renamingScenario ||
                        globalEditsDisabled ||
                        Boolean(scenarioRenameDisabledReason(renameTarget, renameTo))
                      }
                    >
                      <Pencil className="h-4 w-4 mr-2" />
                      {renamingScenario ? 'Renaming…' : 'Rename'}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Delete scenario</label>
                <div className="space-y-2 rounded-md border border-border bg-muted/20 px-3 py-3">
                  <p className="text-xs text-muted-foreground">
                    Remove a scenario entirely — mocks, date settings, lock, domain-path rules, override groups, and
                    proxy settings. Default and the temporary unscoped scenario cannot be deleted. Deleting the current
                    scenario switches to {DEFAULT_SCENARIO}.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      className="flex h-10 min-w-[10rem] rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background"
                      value={deleteTarget}
                      onChange={(e) => setDeleteTarget(e.target.value)}
                      disabled={loading || saving || deletingScenario || renamingScenario || globalEditsDisabled}
                    >
                      {availableScenarios.map((s) => (
                        <option key={s} value={s}>
                          {scenarioDisplayName(s)}
                          {s === scenario ? ' (current)' : ''}
                          {isProtectedScenario(s) ? ' — cannot delete' : ''}
                          {scenarioLocks[s] === true ? ' — locked' : ''}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => void handleDeleteScenario()}
                      disabled={
                        loading ||
                        saving ||
                        clearingMocks ||
                        deletingScenario ||
                        renamingScenario ||
                        globalEditsDisabled ||
                        Boolean(scenarioDeleteDisabledReason(deleteTarget))
                      }
                    >
                      <Trash2 className="h-4 w-4 mr-2" />
                      {deletingScenario ? 'Deleting…' : 'Delete scenario'}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Available Scenarios</label>
                {availableScenarios.length === 0 ? (
                  <div className="text-sm text-muted-foreground py-2">
                    No scenarios found. Create one below.
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {availableScenarios.map((s) => (
                      <Button
                        key={s}
                        variant={s === scenario ? 'default' : 'outline'}
                        onClick={() => handleSetScenario(s)}
                        disabled={saving || globalEditsDisabled}
                      >
                        {s}
                      </Button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Create New Scenario</label>
                <div className="space-y-2">
                  <label className="text-xs text-muted-foreground">Derive from existing scenario (optional)</label>
                  <select
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background"
                    value={deriveFromScenario}
                    onChange={(e) => setDeriveFromScenario(e.target.value)}
                    disabled={saving || loading || globalEditsDisabled}
                  >
                    <option value="">None (empty scenario)</option>
                    {availableScenarios
                      .filter((s) => s !== newScenario.trim())
                      .map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <Input
                    placeholder="Enter scenario name (e.g., api-error, no-data)"
                    value={newScenario}
                    onChange={(e) => setNewScenario(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newScenario.trim() && !globalEditsDisabled) {
                        handleSetScenario(newScenario.trim())
                        setNewScenario('')
                      }
                    }}
                    disabled={globalEditsDisabled}
                  />
                  <Button
                    onClick={() => {
                      if (newScenario.trim()) {
                        handleSetScenario(newScenario.trim())
                        setNewScenario('')
                      }
                    }}
                    disabled={!newScenario.trim() || saving || globalEditsDisabled}
                  >
                    <Save className="h-4 w-4 mr-2" />
                    {saving ? 'Creating...' : 'Create & Switch'}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Scenarios keep separate mock bodies and replay modes. Deriving copies recordings from another
                  scenario but does not copy Live / Refresh / Use saved mock — set those in the new scenario
                  (favorites are global request pins, not a shared replay setting).
                </p>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Import / export scenario</CardTitle>
          <CardDescription>
            Download a JSON backup of mocks (and optional date and proxy settings), or restore from a file. Format
            and API details are documented in the dashboard package as SCENARIO_IMPORT_EXPORT.md.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <label className="text-sm font-medium">Export scenario</label>
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="flex h-10 min-w-[10rem] rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background"
                value={exportScenarioName}
                onChange={(e) => setExportScenarioName(e.target.value)}
                disabled={loading || exporting}
              >
                {availableScenarios.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <Button type="button" variant="outline" onClick={handleExportScenario} disabled={loading || exporting}>
                <Download className="h-4 w-4 mr-2" />
                {exporting ? 'Exporting…' : 'Download JSON'}
              </Button>
            </div>
          </div>

          <div className="space-y-3 border-t pt-4">
            <label className="text-sm font-medium">Import from JSON</label>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void onImportFileChosen(e.target.files)}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                disabled={loading || importing || globalEditsDisabled}
              >
                <Upload className="h-4 w-4 mr-2" />
                Choose file…
              </Button>
              {parsedBundle ? (
                <span className="text-sm text-muted-foreground self-center">
                  Loaded: {parsedBundle.mocks.length} mock(s), exported {parsedBundle.exportedAt || '—'}
                </span>
              ) : null}
            </div>
            <div className="space-y-2">
              <label className="text-xs text-muted-foreground">Target scenario name</label>
              <Input
                placeholder="e.g. staging-errors"
                value={importTarget}
                onChange={(e) => setImportTarget(e.target.value)}
                disabled={importing || globalEditsDisabled}
              />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importReplace}
                  onChange={(e) => setImportReplace(e.target.checked)}
                  disabled={importing || globalEditsDisabled}
                />
                Replace existing mocks in target (clear mocks first; date/proxy handled separately below)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importApplyDate}
                  onChange={(e) => setImportApplyDate(e.target.checked)}
                  disabled={importing || globalEditsDisabled}
                />
                Apply date settings from file (if the file includes them)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importApplyProxy}
                  onChange={(e) => setImportApplyProxy(e.target.checked)}
                  disabled={importing || globalEditsDisabled}
                />
                Apply proxy settings from file (Redis-backed dashboards only)
              </label>
            </div>
            <Button
              type="button"
              onClick={() => void handleImportScenario()}
              disabled={!parsedBundle || importing || globalEditsDisabled}
            >
              {importing ? 'Importing…' : 'Import into scenario'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Favorite requests</CardTitle>
          <CardDescription>
            Stars are global across scenarios. A starred request only appears on the Mocks tab when that scenario has a
            matching recording.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {favoritesLoading ? (
            <div className="text-sm text-muted-foreground">Loading favorites…</div>
          ) : favorites.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No favorites yet. Star a request on the Mocks tab to pin it.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {favorites.map((favorite) => (
                <li key={favorite.id} className="flex items-start justify-between gap-3 px-3 py-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" aria-hidden />
                      <span className="truncate">{favoriteListLabel(favorite)}</span>
                    </div>
                    {favorite.endpoint ? (
                      <div className="truncate font-mono text-xs text-muted-foreground" title={favorite.endpoint}>
                        {favorite.endpoint}
                      </div>
                    ) : null}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="shrink-0"
                    disabled={removingFavoriteId === favorite.id || globalEditsDisabled}
                    onClick={() => void handleRemoveFavorite(favorite.id)}
                    title="Remove favorite"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <ClientLanes availableScenarios={availableScenarios} />
    </div>
  )
}

