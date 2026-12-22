/**
 * Route-change scroll helpers for SPA navigation.
 * Uses instant scrolling so CSS `scroll-behavior: smooth` cannot animate
 * from the previous page's scroll position to the new page.
 */

/** Sticky header height when aligning hash targets under the nav. */
export const HASH_SCROLL_HEADER_OFFSET_PX = 64

/** Max retries while waiting for lazy-loaded route content to mount. */
export const HASH_SCROLL_MAX_ATTEMPTS = 20

/** Delay between lazy-hash scroll retries (ms). */
export const HASH_SCROLL_RETRY_MS = 50

/**
 * Playground / mock-data-generator share state lives in the hash (`#mdg1.…`)
 * and is not a document element id.
 */
export function isShareStateHash(hashId: string): boolean {
  return hashId.startsWith('mdg1.')
}

/**
 * Returns a scrollable element id from `location.hash`, or `null` when
 * there is no hash / the hash is share-state (not an anchor).
 */
export function parseLocationHash(hash: string): string | null {
  if (!hash) {
    return null
  }

  const id = hash.startsWith('#') ? hash.slice(1) : hash
  if (!id || isShareStateHash(id)) {
    return null
  }

  return id
}

export interface ScrollWindowToTopOptions {
  scrollTo?: (options: ScrollToOptions) => void
  documentElement?: Pick<HTMLElement, 'scrollTop' | 'scrollLeft'> | null
  body?: Pick<HTMLElement, 'scrollTop' | 'scrollLeft'> | null
  /** Optional in-app scroll container (when the app scrolls inside a wrapper). */
  scrollContainer?: Pick<HTMLElement, 'scrollTop' | 'scrollLeft'> | null
}

/**
 * Instantly reset window (and optional container) scroll to the top-left.
 */
export function scrollWindowToTop(options: ScrollWindowToTopOptions = {}): void {
  const scrollTo =
    options.scrollTo ??
    ((scrollOptions: ScrollToOptions) => {
      window.scrollTo(scrollOptions)
    })

  scrollTo({ top: 0, left: 0, behavior: 'instant' })

  const documentElement = options.documentElement ?? document.documentElement
  const body = options.body ?? document.body

  if (documentElement) {
    documentElement.scrollTop = 0
    documentElement.scrollLeft = 0
  }

  if (body) {
    body.scrollTop = 0
    body.scrollLeft = 0
  }

  if (options.scrollContainer) {
    options.scrollContainer.scrollTop = 0
    options.scrollContainer.scrollLeft = 0
  }
}

export interface ScrollToHashTargetOptions {
  getElementById?: (id: string) => HTMLElement | null
  scrollTo?: (options: ScrollToOptions) => void
  pageYOffset?: number
  headerOffset?: number
}

/**
 * Instantly scroll so `hashId` sits below the sticky header.
 * @returns true when the element existed and scroll was applied
 */
export function scrollToHashTarget(
  hashId: string,
  options: ScrollToHashTargetOptions = {}
): boolean {
  const getElementById =
    options.getElementById ?? ((id: string) => document.getElementById(id))
  const element = getElementById(hashId)
  if (!element) {
    return false
  }

  const headerOffset = options.headerOffset ?? HASH_SCROLL_HEADER_OFFSET_PX
  const pageYOffset = options.pageYOffset ?? window.pageYOffset
  const elementPosition = element.getBoundingClientRect().top
  const offsetPosition = elementPosition + pageYOffset - headerOffset

  const scrollTo =
    options.scrollTo ??
    ((scrollOptions: ScrollToOptions) => {
      window.scrollTo(scrollOptions)
    })

  scrollTo({
    top: Math.max(0, offsetPosition),
    left: 0,
    behavior: 'instant',
  })

  return true
}

export interface HandleRouteScrollOptions {
  hash: string
  scrollToTop?: () => void
  scrollToHash?: (hashId: string) => boolean
  scheduleRetry?: (fn: () => void, delayMs: number) => ReturnType<typeof setTimeout>
  clearRetry?: (id: ReturnType<typeof setTimeout>) => void
  maxAttempts?: number
  retryMs?: number
}

/**
 * On pathname / hash change: scroll to top when there is no element hash,
 * otherwise scroll to the target (retrying for lazy routes; fall back to top).
 *
 * @returns cleanup that cancels pending retries
 */
export function handleRouteScroll(options: HandleRouteScrollOptions): () => void {
  const scrollToTop = options.scrollToTop ?? (() => scrollWindowToTop())
  const scrollToHash = options.scrollToHash ?? ((id: string) => scrollToHashTarget(id))
  const scheduleRetry =
    options.scheduleRetry ?? ((fn, delayMs) => setTimeout(fn, delayMs))
  const clearRetry = options.clearRetry ?? ((id) => clearTimeout(id))
  const maxAttempts = options.maxAttempts ?? HASH_SCROLL_MAX_ATTEMPTS
  const retryMs = options.retryMs ?? HASH_SCROLL_RETRY_MS

  const hashId = parseLocationHash(options.hash)

  // Share-state hashes (`#mdg1.…`) are intentionally ignored.
  if (options.hash && !hashId && isShareStateHash(options.hash.replace(/^#/, ''))) {
    return () => {}
  }

  if (!hashId) {
    scrollToTop()
    return () => {}
  }

  let cancelled = false
  let attempts = 0
  let timeoutId: ReturnType<typeof setTimeout> | undefined

  const tryScroll = () => {
    if (cancelled) {
      return
    }

    if (scrollToHash(hashId)) {
      return
    }

    attempts += 1
    if (attempts >= maxAttempts) {
      scrollToTop()
      return
    }

    timeoutId = scheduleRetry(tryScroll, retryMs)
  }

  tryScroll()

  return () => {
    cancelled = true
    if (timeoutId !== undefined) {
      clearRetry(timeoutId)
    }
  }
}
