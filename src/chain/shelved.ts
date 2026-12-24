import { heldAnswer } from './held.js'
import type { ChainState, CurrentTask, DispatcherDeps, ReleaseReason, ReturnReason } from './model.js'
import type { HandoffSession } from './relay.js'
import { PROMPTS } from './prompts.js'

type ShelfDeps = Pick<DispatcherDeps, 'machine' | 'now' | 'promptLanguage'>

/**
 * Remember a resting session on release: after an inactive status, a blocker or a skip it may need a handover.
 */
export function shelve(state: ChainState, deps: ShelfDeps, project: string, current: Pick<CurrentTask, 'task' | 'sessionId'>, reason?: ReleaseReason, blockers: string[] = []): void {
  const { task, sessionId } = current
  if (sessionId === null || deps.machine.asked(task) !== null) return
  const answer = heldAnswer(state, project, task)
  const shelved = (state.shelved[project] ?? []).filter((each) => each.task !== task)
  state.shelved[project] = [...shelved, { task, sessionId, at: deps.now().toISOString(),
    ...(reason === undefined ? {} : { reason }), ...(blockers.length === 0 ? {} : { blockers: [...blockers] }), ...(answer === undefined ? {} : { answer }),
  }]
}

/** The session's last turn is older than its task's leave for an inactive status: a mark it ended with closes nothing any more (BTN-2409). */
export function outdated(state: ChainState, project: string, task: string, session: HandoffSession): boolean {
  const shelved = state.shelved[project]?.find((each) => each.task === task)
  if (shelved?.sessionId !== session.sessionId || shelved.reason !== undefined) return false
  return session.lastReplyAt === null || Date.parse(session.lastReplyAt) <= Date.parse(shelved.at)
}

interface Returned {
  session: HandoffSession
  reason: ReturnReason
  extra?: string
}

/**
 * The session a shelved task left behind, to be replaced now the task is back (invariant 1, exceptions 9–10): only while
 * it is not mid-turn, waits on no question of its own and got no prompt or answer since — then someone talked to it.
 */
export function returned(state: ChainState, deps: ShelfDeps, project: string, task: string, live: string): Returned | undefined {
  const shelved = state.shelved[project]?.find((each) => each.task === task)
  if (shelved?.sessionId !== live || deps.machine.midTurn(task) || deps.machine.asked(task) !== null) return undefined
  const session = deps.machine.handoff(task)
  if (session?.sessionId !== live) return undefined
  const since = Date.parse(shelved.at)
  const talked = session.recent.some((line) => (line.kind === 'prompt' || line.kind === 'answer') && Date.parse(line.at) > since)
  if (talked) return undefined
  const reason = shelved.reason === 'postpone' ? 'unblocked' : shelved.reason === 'skip' ? 'unskipped' : 'returned'
  const blockers = shelved.blockers ?? []
  const extra = reason === 'unblocked' && blockers.length > 0 ? { extra: PROMPTS[deps.promptLanguage(task)].blockersClosed(blockers) } : {}
  return { session, reason, ...extra }
}
