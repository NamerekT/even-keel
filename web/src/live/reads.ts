import { answerFailure, noAnswer, reach } from './answer.js'

/** How long a read of a session waits for its answer to begin: over the hub's own wait for the machine (`src/machine/read-limits.ts`), whose notice says more. */
export const SESSION_WAIT_MS = 75_000

interface ReadOptions {
  /** The reader's own cancel: the request is closed, and the hub lets go of the machine. */
  signal?: AbortSignal | undefined
  waitMs?: number
  cache?: RequestCache
}

/**
 * A GET whose answer must begin within `waitMs`, if given; the body then takes as long as it takes (EKR-237). An answer
 * that never began or broke off is `request.noAnswer`; the reader's own cancel goes on as it is.
 */
async function answered<T>(path: string, { signal, waitMs, cache = 'no-store' }: ReadOptions, read: (response: Response) => Promise<T>, send?: typeof fetch): Promise<T> {
  const stop = new AbortController()
  const cancel = () => stop.abort(signal?.reason)
  if (signal?.aborted === true) cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = waitMs === undefined ? undefined : setTimeout(() => stop.abort(), waitMs)
  try {
    const response = await reach(path, { cache, signal: stop.signal }, send)
    clearTimeout(timer)
    return await read(response)
  } catch (error) {
    if (signal?.aborted !== true && (stop.signal.aborted || error instanceof TypeError)) throw noAnswer(error)
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

const failureOf = async (path: string, response: Response) =>
  answerFailure(path, response.status, (await response.json().catch(() => null)) as { error?: string; notice?: unknown } | null)

/** A JSON answer; `null` — 404. */
export function fetchOrNull<T>(path: string, options: ReadOptions = {}, send?: typeof fetch): Promise<T | null> {
  return answered(path, options, async (response) => {
    if (response.status === 404) return null
    if (!response.ok) throw await failureOf(path, response)
    return (await response.json()) as T
  }, send)
}

/** A file's text; `null` — 404, the file is gone. The hub puts the deadline on it, as on every file. */
export function fetchText(path: string, signal: AbortSignal, send?: typeof fetch): Promise<string | null> {
  return answered(path, { signal, cache: 'default' }, async (response) => {
    if (response.status === 404) return null
    if (!response.ok) throw await failureOf(path, response)
    return response.text()
  }, send)
}
