import type { EvenKeelState, SessionView } from '../state.js'
import type { MergeFact } from '../chain/model.js'

/** How long after a turn's end a merge not checked yet passes for one: past it the session waits for a person (BTN-1834). */
export const MERGE_CHECK_MS = 2 * 60_000

/**
 * The tasks whose session, its turn over, asks nobody anything unless `needsReply` holds (BTN-1834): the dispatcher lands
 * its merge or landed it and the tracker has not closed the task, or the turn is not checked yet. A turn the landing found
 * without a merge, one left unchecked for `MERGE_CHECK_MS`, or one a restart broke off and no check found merged, waits
 * for a person. Everybody who counts the sessions
 * waiting for an answer reads it — the page and the README badge alike.
 */
export function mergingTasks(state: Pick<EvenKeelState, 'sessions'> & { chain: Pick<EvenKeelState['chain'], 'active' | 'landings'> }, now: Date): ReadonlySet<string> {
  const tasks = new Set<string>()
  for (const landing of Object.values(state.chain.landings ?? {}).flat()) if (landing.underway === true) tasks.add(landing.task)
  for (const { current } of state.chain.active) {
    if (current == null || current.sessionId === null || tasks.has(current.task)) continue
    const session = state.sessions.find((each) => each.sessionId === current.sessionId)
    if (session !== undefined && merging(session, current.merge, now)) tasks.add(current.task)
  }
  return tasks
}

function merging(session: Pick<SessionView, 'sessionId' | 'lastActivityAt' | 'startedAt' | 'cutOff'>, merge: MergeFact | undefined, now: Date): boolean {
  const ended = Date.parse(session.lastActivityAt ?? session.startedAt)
  const checked = merge !== undefined && merge.session === session.sessionId && Date.parse(merge.at) >= ended ? merge.state : undefined
  if (checked !== undefined) return checked === 'merged'
  // A turn a restart broke off gets no such benefit of the doubt: only a check may find it merged (BTN-2829).
  return session.cutOff !== true && now.getTime() - ended < MERGE_CHECK_MS
}
