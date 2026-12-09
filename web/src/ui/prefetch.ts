/** What `prefetchOnIdle` needs of the window; Safari has no `requestIdleCallback`, so it falls back to a timer. */
export interface IdleHost {
  requestIdleCallback?: (run: () => void, options?: { timeout: number }) => unknown
  setTimeout: (run: () => void, ms: number) => unknown
}

// The latest an idle prefetch waits on a busy page, and the timer of a browser without idle callbacks.
const IDLE_TIMEOUT_MS = 5000
const NO_IDLE_DELAY_MS = 1500

/**
 * Fetches the chunks of the heavy windows once the page is idle after its first render, so their first opening does
 * not wait for the network. A failed fetch is dropped: `lazy` fetches the chunk again when the window opens.
 */
export function prefetchOnIdle(loaders: readonly (() => Promise<unknown>)[], host: IdleHost = window): void {
  const run = () => {
    for (const load of loaders) load().catch(() => undefined)
  }
  if (host.requestIdleCallback !== undefined) host.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
  else host.setTimeout(run, NO_IDLE_DELAY_MS)
}
