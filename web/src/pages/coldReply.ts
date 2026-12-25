import type { SessionView } from '../../../src/state.js'
import { cacheFreshness, inTurn, sessionCache } from '../state.js'

/**
 * A reply that would resume a session whose prompt cache went cold (BTN-757): when the cache went cold and how much
 * context the next turn rereads. `null` — the reply goes as usual: the session works (its cache is warm), the cache is
 * warm or about to run out, or it is not known.
 */
export function coldReply(session: Pick<SessionView, 'lamp' | 'wake' | 'cache' | 'warm' | 'contextTokens'>, now: Date): { since: string; tokens: number } | null {
  const cache = sessionCache(session)
  if (inTurn(session) || cache === null) return null
  if (cacheFreshness(cache, now).level !== 'cold') return null
  return { since: cache.until, tokens: session.contextTokens }
}

/** How long a cache of unknown lifetime is taken for alive after the last activity: the chain's own rule (`WARM_CACHE_MS`). */
const UNKNOWN_CACHE_MS = 55 * 60_000

/**
 * What the chat's changed packages cost its next message (BTN-2320): the context it rereads, in tokens. `null` — nothing:
 * the session works with that very set already, its agent keeps the prompt cache through such a change, or the cache is
 * cold anyway.
 */
export function packagesPrice(
  session: Pick<SessionView, 'lamp' | 'wake' | 'cache' | 'warm' | 'contextTokens' | 'packages' | 'toolsBreakCache' | 'lastActivityAt'>,
  now: Date,
): number | null {
  if (session.toolsBreakCache !== true || session.packages?.wanted === undefined || session.contextTokens === 0) return null
  const cache = sessionCache(session)
  const alive =
    inTurn(session) ||
    (cache === null
      ? session.lastActivityAt !== null && now.getTime() - Date.parse(session.lastActivityAt) < UNKNOWN_CACHE_MS
      : cacheFreshness(cache, now).level !== 'cold')
  return alive ? session.contextTokens : null
}
