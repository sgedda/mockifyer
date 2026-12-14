import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  getDashboardHealth,
  lockDemoAdmin,
  unlockDemoAdmin,
} from '@/lib/api'
import { DemoAdminContext, type DemoAdminState } from '@/lib/demo-admin-shared'

export function DemoAdminProvider({ children }: { children: ReactNode }) {
  const [demoMode, setDemoMode] = useState(false)
  const [adminUnlockAvailable, setAdminUnlockAvailable] = useState(false)
  const [adminUnlocked, setAdminUnlocked] = useState(false)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      const health = await getDashboardHealth()
      setDemoMode(health.demoMode === true)
      setAdminUnlockAvailable(health.adminUnlockAvailable === true)
      setAdminUnlocked(health.adminUnlocked === true)
    } catch {
      setDemoMode(false)
      setAdminUnlockAvailable(false)
      setAdminUnlocked(false)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const unlock = useCallback(
    async (token: string) => {
      await unlockDemoAdmin(token)
      await refresh()
    },
    [refresh]
  )

  const lock = useCallback(async () => {
    await lockDemoAdmin()
    await refresh()
  }, [refresh])

  const value = useMemo<DemoAdminState>(
    () => ({
      demoMode,
      adminUnlockAvailable,
      adminUnlocked,
      demoWritesBlocked: demoMode && !adminUnlocked,
      loading,
      refresh,
      unlock,
      lock,
    }),
    [demoMode, adminUnlockAvailable, adminUnlocked, loading, refresh, unlock, lock]
  )

  return <DemoAdminContext.Provider value={value}>{children}</DemoAdminContext.Provider>
}
