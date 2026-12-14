import { useContext } from 'react'
import { DemoAdminContext, type DemoAdminState } from '@/lib/demo-admin-shared'

export type { DemoAdminState }

export function useDemoAdmin(): DemoAdminState {
  const ctx = useContext(DemoAdminContext)
  if (!ctx) {
    throw new Error('useDemoAdmin must be used within DemoAdminProvider')
  }
  return ctx
}

/** Optional access when a tree may render outside the provider (defaults to unlocked=false). */
export function useDemoAdminOptional(): DemoAdminState {
  const ctx = useContext(DemoAdminContext)
  if (ctx) return ctx
  return {
    demoMode: false,
    adminUnlockAvailable: false,
    adminUnlocked: false,
    demoWritesBlocked: false,
    loading: false,
    refresh: async () => undefined,
    unlock: async () => undefined,
    lock: async () => undefined,
  }
}
