import type { AgentEntry } from './agents.js'
import type { TranscriptSummary } from './feed.js'

/** How long past its time an alarm is still waited for: later the session waits for a person like any other. */
export const WAKE_GRACE_MS = 2 * 60_000

/** The turn a session at rest starts by itself (BTN-2462). */
export interface Wake {
  at: string
  /** Of a recurring alarm: the last reply of a turn no alarm began, which the chain counts the wait from; `null` — none yet. */
  loopSince?: string | null
}

type Rest = Pick<TranscriptSummary, 'alarms' | 'ownReplyAt' | 'ask' | 'apiError' | 'checkpoint' | 'pullRequest' | 'noChanges' | 'changeMachine'>

/**
 * The nearest alarm of a session whose turn is over; `null` — it sleeps till none. A question, a limit and a mark that
 * ends the work go before it, and so does a process that is gone, or came after the alarm it does not know of.
 */
export function wakeOf(agent: AgentEntry, summary: Rest, now: number): Wake | null {
  if (agent.pid === undefined || agent.state === 'stopped' || agent.state === 'failed') return null
  if (agent.status !== 'idle' && agent.status !== 'shell') return null
  if (agent.ask !== undefined || agent.startupDialog !== undefined || agent.cutOff === true || agent.hungSince !== undefined) return null
  if (summary.ask !== null || summary.apiError !== null) return null
  if (summary.checkpoint !== null || summary.pullRequest !== null || summary.noChanges !== null || summary.changeMachine !== undefined) return null
  const born = agent.processStartedAt ?? 0
  const alarm = (summary.alarms ?? []).find(({ tool, setAt, at, recurring }) =>
    Date.parse(at) + WAKE_GRACE_MS > now && (tool === 'wakeup' ? Date.parse(setAt) >= born : recurring === true || Date.parse(at) >= born))
  if (alarm === undefined) return null
  return { at: alarm.at, ...(alarm.recurring === true && { loopSince: summary.ownReplyAt ?? null }) }
}
