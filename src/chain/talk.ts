import { englishOf, fail, noticeOf } from '../notice/notice.js'
import type { SilentRestart } from '../sessions/silence.js'
import { acceptable, answerable, type Answerable } from './answers.js'
import { holdAnswer, restoreHeld, takeHeld, withHeld, type AnswerWords } from './held.js'
import type { TaskMoves as Handovers } from '../machine/tasks.js'
import type { ReplyFrom } from '../machine/port.js'
import { PROMPTS } from './prompts.js'
import { answeredLanding } from './landings.js'
import { requireLimit } from './limitNotice.js'
import type { ActiveChain, ChainState, CurrentTask, DispatcherDeps } from './model.js'
import type { LaunchPauses } from './pauses.js'
import { guardRestart } from './restartGuard.js'
import type { Unchanged } from './unchanged.js'

/**
 * The pauses that wait on the user about a landing of the task: a pull request not opened (BTN-715), an outsider's
 * branch held (BTN-1207) or a landing out of rounds (BTN-1581). An answer to the session or a Done of the task ends them.
 */
export const USER_HOLDS: ReadonlySet<string> = new Set(['review.notOpened', 'review.outsiderFiles', 'landing.exhausted'])

export interface TalkHost {
  /** The project's head lane; with `task` — the lane holding it, else the head. */
  chainOf: (project: string, task?: string) => ActiveChain | undefined
  requireProject: (project: string) => void
  /** The task is done by the tracker's last read. */
  done: (project: string, task: string) => boolean
  /** The task is over for the chain (`Dispatcher.closed`). Never rejects. */
  closed: (project: string, task: string) => Promise<boolean>
  /** The dispatcher's work in turn: what the user asks for runs after the step under way. */
  work: () => Promise<void>
  setWork: (next: Promise<void>) => void
  /** Takes the skip off the task, saves the state and steps the chains. */
  unskip: (project: string, task: string) => void
}

/** What the user does to the session of a chain's task from the page: a new session, an answer, "Accept as answer". */
export class Talks {
  constructor(
    private readonly state: ChainState,
    private readonly deps: DispatcherDeps,
    private readonly handovers: Handovers,
    private readonly unchanged: Unchanged,
    private readonly pauses: LaunchPauses,
    private readonly host: TalkHost,
  ) {}

  restart(project: string, task: string, confirmed?: SilentRestart): void {
    this.host.requireProject(project)
    const chain = this.host.chainOf(project, task)
    const current = chain?.current?.task === task ? chain.current : null
    if (chain === undefined || current === null) throw fail('chain.notCurrent', { task })
    if (current.sessionId === null) throw fail('chain.launching', { task })
    guardRestart(this.deps, task, current.sessionId, confirmed)
    this.pauses.require(project, task)
    requireLimit(this.deps, project, task)
    const session = this.deps.machine.handoff(task)
    if (session === undefined) throw fail('chain.noSession', { task })
    const replaced = current.sessionId
    this.host.setWork(this.host.work().then(() => {
      try {
        guardRestart(this.deps, task, replaced, confirmed)
      } catch (error) {
        console.warn(englishOf(noticeOf(error)))
        return
      }
      this.unhold(chain)
      return this.handovers.replace(chain, current, replaced, session)
    }))
  }

  /**
   * Throws unless the user may answer the session now: it is the current one of the task — of its chain or, once
   * the chain stopped, the one that lives on — waits rather than works, and still waits on the question `ask`
   * (`null` — on none, the turn ended in plain text). With `takes` — the session takes a message mid-turn, by its
   * mailbox (BTN-181) or straight in (BTN-291) — a plain message to a working session passes as `midTurn`: nothing is
   * launched. `fresh` — the answer goes to a new session: the account selected for the task must take it, not the
   * session's own (BTN-1396). A skipped task whose chain runs another one passes as `held` (BTN-2187).
   */
  answerable(
    project: string,
    task: string,
    sessionId: string,
    ask: string | null,
    takes = false,
    fresh = false,
  ): Answerable {
    return answerable(this.state, this.deps, project, task, sessionId, ask, takes, fresh)
  }

  /**
   * Invariant 1, exception 6: queues the user's answer and resolves to whether it reached the session. With `words` the
   * answer to a skipped task whose chain runs another one is kept for the task's turn (BTN-2187), `true` at once.
   */
  answer(project: string, task: string, sessionId: string, ask: string | null, prompt: string, words?: AnswerWords): Promise<boolean> {
    const { held, session } = this.answerable(project, task, sessionId, ask)
    if (held && words !== undefined) {
      const question = ask === null ? (session.lastMessage?.trim() ?? null) : null
      holdAnswer(this.state, project, task, { sessionId, ask, prompt, text: words.text, files: words.files, question, at: this.deps.now().toISOString() })
      this.deps.log(`chain: ${task}: the user's answer is kept until the chain is back at the task`)
      this.host.unskip(project, task)
      return Promise.resolve(true)
    }
    return this.reply(project, task, sessionId, ask, prompt, true)
  }

  /**
   * Invariant 1, exception 16 (BTN-2024): the continue after a sign-in the user started from the chat's card goes the way
   * of their answer — typed in by its daemon, else a resume; `restart` — a resume in a new process, never typed in.
   */
  signedIn(project: string, task: string, sessionId: string, prompt: string, restart: boolean): Promise<boolean> {
    return this.reply(project, task, sessionId, null, prompt, restart ? false : 'typed')
  }

  /**
   * Invariant 1, exception 17 (BTN-2041): the chat's "Reconnect" stops the session and resumes it with the project's
   * current packages. Never mid-turn; a turn that ended on its own background command counts as ended.
   */
  reconnect(project: string, task: string, sessionId: string): Promise<boolean> {
    if (this.deps.machine.asked(task) !== null) throw fail('reconnect.asking', { task })
    const { midTurn } = this.answerable(project, task, sessionId, null, true)
    if (midTurn && !this.deps.machine.shell(task)) throw fail('chain.midTurn', { task })
    return this.reply(project, task, sessionId, null, PROMPTS[this.deps.promptLanguage(task)].reconnect, 'reconnect', midTurn)
  }

  private reply(project: string, task: string, sessionId: string, ask: string | null, prompt: string, user: ReplyFrom, shell = false): Promise<boolean> {
    const { chain, current, session, held } = this.answerable(project, task, sessionId, ask, shell)
    if (held) throw fail('chain.notCurrent', { task })
    const delivery = this.host.work().then(async () => {
      // The step it waited behind may have closed the task, whose cleanup takes the folder the session resumes in (BTN-1331).
      if (await this.host.closed(project, task)) {
        this.deps.log(`chain: ${task}: the answer did not reach the session ${sessionId}: the task is over for the chain`)
        return false
      }
      const kept = user === true ? takeHeld(this.state, project, task) : undefined
      const whole = withHeld(kept, prompt)
      const reached = await (() => {
        if (chain === null || current === null) return this.handovers.deliverLoose(project, task, session, whole, user)
        answeredLanding(this.state, project, task)
        this.unhold(chain)
        return this.handovers.deliver(chain, current, session, whole, ask, 'answer', user)
      })()
      if (kept !== undefined) {
        if (!reached) restoreHeld(this.state, project, task, kept)
        this.deps.save(this.state)
      }
      return reached
    })
    this.host.setWork(delivery.then(() => {}))
    return delivery
  }

  /**
   * Invariant 1, exceptions 2 and 6 (BTN-757): the user's answer to a waiting session whose cache went cold starts a new
   * session with the handoff and the answer instead of resuming the old one. Only for the current task of a running chain.
   */
  renew(project: string, task: string, sessionId: string, ask: string | null, prompt: string): void {
    const { chain, current, session } = this.answerable(project, task, sessionId, ask, false, true)
    if (chain === null || current === null) throw fail('chain.notCurrent', { task })
    this.pauses.require(project, task)
    this.host.setWork(this.host.work().then(() => {
      answeredLanding(this.state, project, task)
      this.unhold(chain)
      return this.handovers.renew(chain, current, session, prompt)
    }))
  }

  /** "Accept as answer" (BTN-885): resolves once the task is done in the tracker, rejects with why it was not. */
  async accept(project: string, task: string, sessionId: string): Promise<void> {
    const check = () => {
      // A second press while the first one's Done waits for its cleanup would comment the answer twice.
      if (this.host.done(project, task)) throw fail('accept.closed', { task })
      return acceptable(this.state, this.deps, project, task, sessionId)
    }
    check()
    // Checked again in turn: a step before it may have moved the session on.
    const accepted = this.host.work().then(() => {
      const { chain, current, session, message } = check()
      return this.unchanged.accept(chain, current, session, message)
    })
    this.host.setWork(accepted.catch(() => undefined))
    return accepted
  }

  /**
   * A pause for the user to tell the session of a mark refused, or of an outsider's branch held (BTN-1207), what to do
   * ends once they do: its next mark opens at once, and the hold is checked again on it.
   */
  unhold(chain: ActiveChain): void {
    if (!chain.paused || !USER_HOLDS.has(chain.error?.code ?? '')) return
    chain.paused = false
    chain.error = null
  }
}
