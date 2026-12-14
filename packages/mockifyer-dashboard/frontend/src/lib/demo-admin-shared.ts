import { createContext } from 'react'

export interface DemoAdminState {
  /** Hosted demo mode is on. */
  demoMode: boolean
  /** Admin unlock is possible (token configured server-side). */
  adminUnlockAvailable: boolean
  /** This browser session is unlocked. */
  adminUnlocked: boolean
  /** Global scenario / mock writes blocked for visitors. */
  demoWritesBlocked: boolean
  loading: boolean
  refresh: () => Promise<void>
  unlock: (token: string) => Promise<void>
  lock: () => Promise<void>
}

export const DemoAdminContext = createContext<DemoAdminState | null>(null)
