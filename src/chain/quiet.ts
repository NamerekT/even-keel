import { WAKE_GRACE_MS } from '../sessions/wake.js'
import type { ChainState, CurrentTask, DispatcherDeps } from './model.js'

const MINUTE_MS = 60_000
/** How long the chain waits for a quiet session of a done task: no setting, unlike the wait for an unanswered one. */
const DONE_QUIET_MS = 10 * MINUTE_MS

/** Unattended mode's waits for the current task's session, in minutes (BTN-2462). */
export interface QuietWaits {
  /** How long it is quiet before its task is skipped (`quietMinutes`). */
  quiet: number
  /** How far ahead a turn it starts by itself may be for the chain to wait for it (`wakeMinutes`); 0 — never waited for. */
  wake: number
}

export const DEFAULT_QUIET: Readonly<QuietWaits> = { quiet: 10, wake: 60 }

type QuietDeps = Pick<DispatcherDeps, 'machine' | 'now'>

/**
 * Unattended, the session of the current task has been quiet for the project's `quiet` minutes without a limit, a
 * checkpoint, a question of the model's own or a turn of its own ahead: the chain skips the task
 * (`docs/chain/unattended.md`). The hub's decision, read from the mirror.
 */
export function unanswered(state: ChainState, deps: QuietDeps & Pick<DispatcherDeps, 'quiet' | 'failedLaunch'>, project: string, current: CurrentTask): boolean {
  if (current.sessionId !== null && deps.machine.modelRefusal?.(current.task, current.sessionId) !== undefined) return false
  // A failed launch waits for another launch or its account, not for an answer (BTN-2734).
  if (current.sessionId !== null && deps.failedLaunch?.(project, current.task, current.sessionId) !== undefined) return false
  const paidWait = current.limit?.acted === null && current.limit.overage !== undefined
  if (!state.unattended || paidWait || deps.machine.midTurn(current.task) || deps.machine.limited(current.task) !== undefined) return false
  const session = deps.machine.handoff(current.task)
  if (session === undefined || session.sessionId !== current.sessionId || session.checkpoint !== null) return false
  const waits = deps.quiet?.(project) ?? DEFAULT_QUIET
  const now = deps.now().getTime()
  const wake = session.wake !== undefined && Date.parse(session.wake.at) + WAKE_GRACE_MS > now ? session.wake : undefined
  // The turns of a loop do not start the count anew: it would hold the chain for as long as it runs.
  const replyAt = wake?.loopSince === undefined ? session.lastReplyAt : wake.loopSince
  const moments = [current.since, current.resumedAt, replyAt].filter((at) => at != null)
  const quietSince = Math.max(...moments.map((at) => Date.parse(at)))
  // The CLI rounds an alarm up to the next minute: one set for the whole wait is a little past it.
  if (wake !== undefined && waits.wake > 0 && Date.parse(wake.at) - quietSince <= waits.wake * MINUTE_MS + WAKE_GRACE_MS) return false
  return now - quietSince >= waits.quiet * MINUTE_MS
}

/** Unattended, the chain does not wait past ten quiet minutes for a session of a done task; the sweep cleans up after it. */
export function quietTooLong(state: ChainState, deps: QuietDeps, task: string): boolean {
  const lastReplyAt = deps.machine.handoff(task)?.lastReplyAt
  if (!state.unattended || lastReplyAt == null) return false
  return deps.now().getTime() - Date.parse(lastReplyAt) >= DONE_QUIET_MS
}
