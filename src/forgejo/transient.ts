import { TrackerRateLimited } from '../tracker/rate-limit.js'
import { ForgejoHttpError } from './api.js'

/** The words of a failure of the network itself. */
export const NETWORK = /fetch failed|socket hang up|terminated|\bECONN(RESET|REFUSED|ABORTED)\b|\bETIMEDOUT\b|\bEPIPE\b|\bEAI_AGAIN\b/i

/**
 * A refusal of Forgejo that passes by itself (`ImportSource.transient`): its rate limit, a 5xx, a timeout, the network.
 * No access, a wrong token or a repository that is no more stops at once.
 */
export function forgejoTransient(error: unknown): boolean {
  for (let each = error, depth = 0; each instanceof Error && depth < 10; each = each.cause, depth += 1) {
    if (each instanceof TrackerRateLimited || each.name === 'TimeoutError') return true
    if (each instanceof ForgejoHttpError) return each.status >= 500
    if (NETWORK.test(each.message)) return true
  }
  return false
}
