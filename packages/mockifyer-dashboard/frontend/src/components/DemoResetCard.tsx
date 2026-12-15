import { useEffect, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/use-toast'
import { getDashboardHealth, resetDemoData } from '@/lib/api'
import { RotateCcw } from 'lucide-react'

interface DemoResetCardProps {
  /** Called after a successful reset so the parent can reload scenarios/mocks. */
  onReset?: (scenario: string) => void | Promise<void>
}

/**
 * Shown only when the dashboard is running with demo mode on.
 * Manual restore of the process-start mock-data snapshot — never automatic.
 */
export default function DemoResetCard({ onReset }: DemoResetCardProps) {
  const [demoMode, setDemoMode] = useState(false)
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()

  useEffect(() => {
    void (async () => {
      try {
        const health = await getDashboardHealth()
        setDemoMode(health.demoMode === true)
      } catch {
        setDemoMode(false)
      }
    })()
  }, [])

  if (!demoMode) return null

  async function handleReset() {
    const confirmed = window.confirm(
      'Reset demo data? This restores mocks and the global scenario to the values from when the dashboard started. Unsaved visitor edits will be lost.'
    )
    if (!confirmed) return

    try {
      setBusy(true)
      const result = await resetDemoData()
      const scenario = result.scenario || 'default'
      await onReset?.(scenario)
      toast({
        title: 'Demo data reset',
        description: result.message || `Restored baseline. Scenario is "${scenario}".`,
      })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Reset failed'
      toast({ title: 'Reset failed', description: message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card data-testid="demo-reset-card">
      <CardHeader>
        <CardTitle>Reset demo data</CardTitle>
        <CardDescription>
          Demo mode lets anyone edit mocks and scenarios. Use this to restore the original seeded
          data from when the dashboard process started. Proxy recording stays off in demo mode.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void handleReset()}
          data-testid="demo-reset-button"
        >
          <RotateCcw className="h-4 w-4 mr-2" />
          {busy ? 'Resetting…' : 'Reset demo data'}
        </Button>
      </CardContent>
    </Card>
  )
}
