import { TrackerRateLimited } from './rate-limit.js'

const NETWORK = /fetch failed|socket hang up|terminated|\bECONN(RESET|REFUSED|ABORTED)\b|\bETIMEDOUT\b|\bEPIPE\b|\bEAI_AGAIN\b/i

/**
 * A refusal of a tracker read over HTTP that passes by itself (`ImportSource.transient`): its rate limit, a 5xx, a
 * timeout, the network. No access, a wrong token or a project that is no more stops at once. `statusOf` — the HTTP
 * status of the adapter's own error; `undefined` — it is not one.
 */
export function httpTransient(error: unknown, statusOf: (error: Error) => number | undefined): boolean {
  for (let each = error, depth = 0; each instanceof Error && depth < 10; each = each.cause, depth += 1) {
    if (each instanceof TrackerRateLimited || each.name === 'TimeoutError') return true
    const status = statusOf(each)
    if (status !== undefined) return status >= 500
    if (NETWORK.test(each.message)) return true
  }
  return false
}
