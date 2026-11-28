import type { Notice } from '../../src/notice/notice.js'
import type { EvenKeelState } from '../../src/state.js'
import { isOpen } from '../../src/tracker/model.js'
import { needsReply } from '../../src/sessions/needs-reply.js'
import { mergingTasks } from '../../src/sessions/merging.js'

type CompletionNotice = Extract<Notice, { code: 'tracker.completeRefused' | 'statusMove.notDone' }>
type MoveNotice = Extract<Notice, { code: 'statusMove.refused' | 'statusMove.outside' }>

/** A tracker view's failures of open tasks of this project, its feeds' included; closed tasks hide stale polling results. */
function openFailures(state: EvenKeelState, project: string | undefined, pick: (tracker: EvenKeelState['trackers'][number]) => Record<string, Notice[]> | undefined): Notice[] {
  const readers = project === undefined ? null : new Set([project, ...(state.config.feeds[project] ?? []).map((feed) => feed.id)])
  const open = new Set(state.tasks.filter((task) => isOpen(task.status)).map((task) => task.id))
  return state.trackers.flatMap((tracker) =>
    Object.entries(pick(tracker) ?? {})
      .filter(([reader]) => readers === null || readers.has(reader))
      .flatMap(([, failures]) => failures)
      .filter((failure) => 'task' in failure.params && open.has(failure.params.task as string)),
  )
}

/** Refused closes belonging to this project, including its feeds: the tracker refused, or the rules do not take the status for done. */
export function completionNotices(state: EvenKeelState | null, project?: string): CompletionNotice[] {
  if (state === null) return []
  return openFailures(state, project, (tracker) => tracker.completionFailures).filter(
    (failure): failure is CompletionNotice => failure.code === 'tracker.completeRefused' || failure.code === 'statusMove.notDone',
  )
}

/** Moves on a task's start or pull request that did not go through (BTN-554); the chain went on regardless. */
export function moveNotices(state: EvenKeelState | null, project?: string): MoveNotice[] {
  if (state === null) return []
  return openFailures(state, project, (tracker) => tracker.moveFailures).filter(
    (failure): failure is MoveNotice => failure.code === 'statusMove.refused' || failure.code === 'statusMove.outside',
  )
}

export function completionTasks(state: EvenKeelState | null): ReadonlySet<string> {
  return new Set(completionNotices(state).map((failure) => failure.params.task))
}

/**
 * The tasks whose ended session is taken as merging into main, not as waiting for an answer: the dispatcher lands its
 * merge, landed it with the task not closed yet, or has not checked the turn yet (BTN-1779, BTN-1834, `mergingTasks`).
 */
export function landingTasks(state: Pick<EvenKeelState, 'chain' | 'sessions'> | null, now = new Date()): ReadonlySet<string> {
  return state === null ? new Set() : mergingTasks(state, now)
}

/** The tasks whose ended session asks nothing unless `needsReply`: a refused close of the merged task, or its landing. */
export function quietTasks(state: EvenKeelState | null, now = new Date()): ReadonlySet<string> {
  return new Set([...completionTasks(state), ...landingTasks(state, now)])
}

/** The ids of the ended sessions whose merge is being landed and which ask nothing: the lists that show a bare session lamp. */
export function landingSessions(state: EvenKeelState | null, now = new Date()): ReadonlySet<string> {
  const tasks = landingTasks(state, now)
  const ended = (state?.sessions ?? []).filter((each) => tasks.has(each.task) && (each.lamp === 'waiting' || each.lamp === 'finished') && !needsReply(each))
  return new Set(ended.map((each) => each.sessionId))
}

export { needsReply }
