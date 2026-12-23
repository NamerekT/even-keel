import { NETWORK } from '../forgejo/transient.js'
import { TrackerRateLimited } from '../tracker/rate-limit.js'
import { JiraHttpError } from './api.js'

/**
 * A refusal of Jira that passes by itself (`ImportSource.transient`): its rate limit, a 5xx, a timeout, the network.
 * No access, a refused token or a project that is no more stops at once.
 */
export function jiraTransient(error: unknown): boolean {
  for (let each = error, depth = 0; each instanceof Error && depth < 10; each = each.cause, depth += 1) {
    if (each instanceof TrackerRateLimited || each.name === 'TimeoutError') return true
    if (each instanceof JiraHttpError) return each.status >= 500
    if (NETWORK.test(each.message)) return true
  }
  return false
}
