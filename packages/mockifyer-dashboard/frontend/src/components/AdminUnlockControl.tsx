import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/use-toast'
import { useDemoAdmin } from '@/lib/demo-admin'

/**
 * Compact header control: shown only in demo mode when an admin token is configured.
 * Token is typed as password and never stored in the URL or localStorage.
 */
export default function AdminUnlockControl() {
  const { adminUnlockAvailable, adminUnlocked, unlock, lock } = useDemoAdmin()
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()

  if (!adminUnlockAvailable) return null

  async function handleUnlock() {
    if (!token.trim()) {
      toast({
        title: 'Token required',
        description: 'Enter the admin unlock token.',
        variant: 'destructive',
      })
      return
    }
    try {
      setBusy(true)
      await unlock(token)
      setToken('')
      toast({ title: 'Admin unlocked', description: 'You can edit mocks and global scenarios.' })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unlock failed'
      toast({ title: 'Unlock failed', description: message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  async function handleLock() {
    try {
      setBusy(true)
      await lock()
      setToken('')
      toast({ title: 'Admin locked', description: 'Demo mode edits are read-only again.' })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Lock failed'
      toast({ title: 'Lock failed', description: message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="hidden sm:flex items-center gap-2 mr-1"
      data-testid="admin-unlock-control"
    >
      {adminUnlocked ? (
        <>
          <Badge variant="default" data-testid="admin-unlocked-badge">
            Admin
          </Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            disabled={busy}
            onClick={() => void handleLock()}
          >
            {busy ? '…' : 'Lock'}
          </Button>
        </>
      ) : (
        <>
          <Input
            type="password"
            autoComplete="off"
            name="mockifyer-admin-token"
            placeholder="Admin unlock"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleUnlock()
            }}
            className="h-9 w-[9.5rem]"
            disabled={busy}
            aria-label="Admin unlock token"
            data-testid="admin-unlock-token"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            disabled={busy}
            onClick={() => void handleUnlock()}
            data-testid="admin-unlock-submit"
          >
            {busy ? '…' : 'Unlock'}
          </Button>
        </>
      )}
    </div>
  )
}
