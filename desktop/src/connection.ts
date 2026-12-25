/** npm's own registry; `/-/ping` is its answer to "are you there". */
export const REGISTRY_PING = 'https://registry.npmjs.org/-/ping'

const EVERY_MS = 10_000
/** A minute of silence in a row. */
const MISSES = 6

export interface ConnectionDeps {
  online(): Promise<boolean>
  sleep(ms: number): Promise<void>
}

/**
 * Whether the connection went away before `done`. npm says nothing of a download that stands still and waits 5 minutes
 * for each try, so a person would only see the step turn. A registry that never answered counts for nothing: npm may
 * have a mirror or a proxy the app does not know.
 */
export async function connectionLost({ online, sleep }: ConnectionDeps, done: AbortSignal): Promise<boolean> {
  let seen = false
  let misses = 0
  while (!done.aborted) {
    if (await online()) {
      seen = true
      misses = 0
    } else if (seen) {
      misses += 1
      if (misses === MISSES) return true
    }
    await sleep(EVERY_MS)
  }
  return false
}
