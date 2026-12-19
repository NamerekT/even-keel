import { fail, NoticeError } from '../notice/notice.js'
import { isOwnName } from './fix.js'
import type { ActiveChain, ChainState, CurrentTask, DispatcherDeps } from './model.js'
import { holdsAnswers } from './held.js'
import type { HandoffSession } from './relay.js'
import { chainFor } from './lanes.js'
import { requireLimit } from './limitNotice.js'

/** `held` — the chain runs another task and the answer to this skipped one is kept for its turn (BTN-2187). */
export interface Answerable {
  chain: ActiveChain | null
  current: CurrentTask | null
  session: HandoffSession
  midTurn: boolean
  held: boolean
}

export function answerable(
  state: ChainState,
  deps: DispatcherDeps,
  project: string,
  task: string,
  sessionId: string,
  ask: string | null,
  takes = false,
  fresh = false,
): Answerable {
  if (!deps.projects().includes(project)) throw fail('chain.unknownProject', { project })
  const chain = chainFor(state, project, task) ?? null
  const current = chain?.current?.task === task ? chain.current : null
  const held = chain !== null && current === null
  if (held && (fresh || !holdsAnswers(state, project, task))) throw fail('chain.notCurrent', { task })
  if (current !== null && (current.sessionId === null || current.starting !== undefined)) throw fail('chain.launching', { task })
  const session = deps.machine.handoff(task)
  if ((current !== null && current.sessionId !== sessionId) || session?.sessionId !== sessionId || deps.machine.asked(task) !== ask) {
    throw fail('answer.moved', { task })
  }
  if (deps.machine.midTurn(task)) {
    if (!takes || ask !== null) throw fail('answer.busy', { task })
    return { chain, current, session, midTurn: true, held }
  }
  // Nothing is launched for a kept answer now: the account is checked when the chain is back at the task.
  if (held) return { chain, current, session, midTurn: false, held }
  // An answer resumes the session on its own account; only a new session (`fresh`) starts on the one selected for the task (BTN-1396).
  const reason = fresh ? deps.blocked(project, task) : (deps.blocked(project) ?? deps.machine.sessionBlock(task))
  if (reason !== undefined) throw new NoticeError(reason)
  if (fresh) requireLimit(deps, project, task)
  return { chain, current, session, midTurn: false, held }
}

/**
 * Throws unless the user may take the last message of the task's session for its answer ("Accept as answer",
 * BTN-885): the task is a tracker task current in its chain, its session is the one the user saw, its turn has ended
 * and it asks nothing. The message to comment is returned.
 */
export function acceptable(
  state: ChainState,
  deps: DispatcherDeps,
  project: string,
  task: string,
  sessionId: string,
): { chain: ActiveChain; current: CurrentTask; session: HandoffSession; message: string } {
  if (!deps.projects().includes(project)) throw fail('chain.unknownProject', { project })
  const chain = chainFor(state, project, task)
  const current = chain?.current?.task === task ? chain.current : null
  if (chain === undefined || current === null || isOwnName(task)) throw fail('chain.notCurrent', { task })
  if (current.sessionId === null || current.starting !== undefined) throw fail('chain.launching', { task })
  const session = deps.machine.handoff(task)
  if (current.sessionId !== sessionId || session?.sessionId !== sessionId) throw fail('answer.moved', { task })
  if (deps.machine.busy(task)) throw fail('chain.midTurn', { task })
  if (deps.machine.asked(task) !== null) throw fail('accept.asking', { task })
  const message = session.lastMessage?.trim() ?? ''
  if (message === '') throw fail('accept.noMessage', { task })
  return { chain, current, session, message }
}
