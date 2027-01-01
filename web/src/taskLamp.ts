import type { ActiveChainView, SessionView } from '../../src/state.js'
import type { Task } from '../../src/tracker/model.js'
import type { BlockLamp } from './state.js'
import { needsReply } from './completion.js'

/**
 * Whether a lane waits out a spent limit for the task (BTN-1702): a wait not acted on yet, and not a temporary model
 * error, as the README badge reads it (`src/badge/collect.ts`).
 */
export function limitHeld(lanes: readonly Pick<ActiveChainView, 'current'>[], task: string): boolean {
  return lanes.some(({ current }) => current?.task === task && current.limit !== undefined && current.limit.acted === null && current.limit.transient !== true)
}

/**
 * The tracker's status first: a finished session lights a task done only when the task is done. A session ended on a
 * limit the chain waits out (`held`) lights the limit, not a stopped session. A session whose merge the dispatcher lands
 * (`landing`, BTN-1779) is at work until the task is done, unless it asks something.
 */
export function taskLamp(task: Pick<Task, 'status'> | undefined, session: SessionView | null, refused = false, held = false, landing = false): BlockLamp {
  if (task?.status.category === 'Won') return 'done'
  if (task?.status.category === 'Lost') return 'canceled'
  if (refused && (session === null || !needsReply(session))) return 'error'
  if (held && (session === null || !needsReply(session))) return 'limit'
  if (session === null) return task?.status.category === 'UnStarted' ? 'backlog' : 'ahead'
  if (landing && (session.lamp === 'waiting' || session.lamp === 'finished') && !needsReply(session)) return 'working'
  // A new session is to take its place (BTN-2734): nothing for the person to mend any more.
  if (session.relaunch === true) return 'stopped'
  if (session.checkpoint && (session.lamp === 'waiting' || session.lamp === 'finished')) return 'handoff'
  return session.lamp === 'finished' ? 'stopped' : session.lamp
}
