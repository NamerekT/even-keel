import type { ContextScale } from '../../../src/state.js'
import type { SessionCheckpoint } from '../../../src/stats/checkpoint.js'
import { contextFill, type ContextLevel } from '../state.js'

/** What the chat's context ring and its popover show. */
export interface RingFacts {
  tokens: number
  /** The window reported for the session. */
  window: number | null
  /** How full the window is; `null` while the window is unknown. */
  percent: number | null
  level: ContextLevel
  /** Where the checkpoint threshold stands on the bar, in percent; `null` — none, or past the window. */
  mark: number | null
}

export function ringFacts(tokens: number, window: number | null, scale: ContextScale | null, checkpoint: number | null): RingFacts {
  const { percent, level } = contextFill(tokens, scale, window)
  const mark = percent !== null && window !== null && checkpoint !== null && checkpoint < window ? (checkpoint / window) * 100 : null
  return { tokens, window, percent, level, mark }
}

/** When the agent-bridge hook first asks the session for a handoff. */
export interface HandoffAsk {
  /** At this context size, whatever the session has spent. */
  context: number
  /** Before it, once the session has read `limit` tokens in all; `null` — by the context alone. */
  spent: { now: number; limit: number } | null
}

/** `null` — it asks at no size: the project's handoffs are off, or the chain did not start the session. */
export function handoffAsk(found: SessionCheckpoint | null): HandoffAsk | null {
  if (found === null || found.source === 'off') return null
  const { first, spent, spentLimit } = found
  return { context: first, spent: spent === null || spentLimit === null ? null : { now: spent, limit: spentLimit } }
}
