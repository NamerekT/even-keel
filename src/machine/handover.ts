import { isOwnName } from '../chain/fix.js'
import { noteFrom } from '../chain/handoff-note.js'
import type { ActiveChain, CurrentTask, Move, RelayCause, ReturnReason } from '../chain/model.js'
import { PROMPTS } from '../chain/prompts.js'
import { userMessageOf } from '../chain/user-message.js'
import {
  answered,
  failedOf,
  handoffPrompt,
  holdOf,
  relayStep,
  withReport,
  withReset,
  type FailedSession,
  type HandoffReason,
  type HandoffSession,
  type LimitedSession,
} from '../chain/relay.js'
import { LimitRetries } from '../limits/retry.js'
import { isSpendingLimit } from '../limits/spending.js'
import { englishOf, noticeOf, type Notice } from '../notice/notice.js'
import { CUT_OFF_REPLY } from '../sessions/cutoff.js'
import type { MoveDeps } from './host.js'
import type { ReplyFrom } from './port.js'

/** What the moves of a machine remember between them, in memory only: kept by the machine, shared by every move. */
export interface HandoverMemory {
  transientRetries: LimitRetries
  /** By task: the session its last handover started and the answered one it carried on from. */
  sources: Map<string, { sessionId: string; source: HandoffSession; failed: FailedSession[] }>
  /** By session: its broken-off turn (`HandoffSession.cutOff`) and when this process first saw it (Unix ms). */
  cutOffSeen: Map<string, { turn: string; at: number }>
  /** The sessions this process has continued after a broken-off turn: once each, so a turn that keeps dying is not chased. */
  cutOffContinued: Set<string>
}

export const handoverMemory = (): HandoverMemory => ({ transientRetries: new LimitRetries(), sources: new Map(), cutOffSeen: new Map(), cutOffContinued: new Set() })

/** How long a broken-off turn waits for its user before the chain continues it (`continueCutOff`, BTN-1970). */
export const CUT_OFF_WAIT_MS = 3 * 60_000

/** The chains a move checks its task is still current in: the hub's own, or the one the hub's command described. */
export interface MoveState {
  readonly active: readonly ActiveChain[]
}

function begin(current: CurrentTask, at: string, move: Move): void {
  current.starting = at
  current.move = move
  delete current.message
}

function settle(current: CurrentTask): void {
  delete current.starting
  delete current.move
  delete current.answering
  delete current.reply
  delete current.ask
}

// The session of a chain's current task that the dispatcher continues or replaces itself (invariant 1, exceptions
// 1–3, 6 and 9–10): after a limit, on a checkpoint, by "New session", with the user's answer (also once the chain stopped)
// and when a released task returns. It runs on the machine (`docs/machines/seam.md`, "Moves").
export class Handovers {
  private readonly transientRetries: LimitRetries
  private readonly sources: HandoverMemory['sources']
  private readonly memory: HandoverMemory

  constructor(
    private readonly state: MoveState,
    private readonly deps: MoveDeps,
    private readonly halt: (chain: ActiveChain, error: Notice) => void,
    memory: HandoverMemory = handoverMemory(),
  ) {
    this.transientRetries = memory.transientRetries
    this.sources = memory.sources
    this.memory = memory
  }

  /** The current task's session on each step: a move a service restart cut short, a limit, a checkpoint, a broken-off turn. */
  async follow(chain: ActiveChain, current: CurrentTask): Promise<void> {
    const refusal = current.sessionId === null ? undefined : this.deps.machine.modelRefusal?.(current.task, current.sessionId)
    if (refusal !== undefined && !this.deps.machine.midTurn(current.task)) {
      this.halt(chain, refusal)
      return
    }
    if (!(await this.recover(chain, current))) return
    if (await this.followLimit(chain, current)) return
    await this.followCheckpoint(chain, current)
    if (chain.current === current && current.starting === undefined) await this.followCutOff(chain, current)
  }

  /**
   * Invariant 1, exception 15 (BTN-1970): a turn a restart broke off, where the project continues one by itself, gets
   * `CUT_OFF_REPLY` once nobody wrote to the session for `CUT_OFF_WAIT_MS` since this process saw it — once per turn
   * (`CurrentTask.cutOff`), and once per session in a process: a turn that dies again without a restart is left to the user.
   */
  private async followCutOff(chain: ActiveChain, current: CurrentTask): Promise<void> {
    const session = this.deps.machine.handoff(current.task)
    const turn = session?.cutOff
    if (session === undefined || turn === undefined || session.sessionId !== current.sessionId || current.cutOff === turn) return
    if (this.deps.continueCutOff?.(current.task) !== true) return
    if (this.memory.cutOffContinued.has(session.sessionId)) {
      current.cutOff = turn
      this.deps.save()
      this.deps.log(`chain: ${current.task}: the turn of session ${session.sessionId} broke off again; left to the user`)
      return
    }
    const now = this.deps.now()
    const seen = this.memory.cutOffSeen.get(session.sessionId)
    if (seen?.turn !== turn) {
      this.memory.cutOffSeen.set(session.sessionId, { turn, at: now.getTime() })
      return
    }
    if (now.getTime() - seen.at < CUT_OFF_WAIT_MS) return
    if (this.deps.machine.busy(current.task) || !this.deps.machine.account(chain.project, current.task).ready || this.deps.blocked(chain.project, current.task) !== undefined) return
    current.cutOff = turn
    begin(current, now.toISOString(), 'resume')
    this.deps.save()
    this.memory.cutOffContinued.add(session.sessionId)
    this.memory.cutOffSeen.delete(session.sessionId)
    try {
      const sessionId = await this.deps.machine.reply(current.task, session, CUT_OFF_REPLY)
      this.moved(chain, current, 'resume', sessionId, session.sessionId, current.starting, 'cutOff')
      this.deps.log(`chain: ${current.task}: continued the turn a restart broke off in session ${sessionId}`)
    } catch (error) {
      this.halt(chain, noticeOf(error))
    }
  }

  async followLimit(chain: ActiveChain, current: CurrentTask): Promise<boolean> {
    const retained = current.limit?.acted === null ? current.limit.overage : undefined
    const overage = retained === undefined ? undefined : { ...retained.session, ...(retained.stopped && { stopped: true as const }) }
    const session = overage ?? this.deps.machine.limited(current.task)
    if (session?.transient === true) return this.followTransient(chain, current, session)
    if (session === undefined) {
      const recovered = this.deps.machine.handoff(current.task)
      const hit = recovered === undefined ? null : this.transientRetries.lastAt(recovered.sessionId)
      if (recovered?.lastReplyAt != null && hit !== null && Date.parse(recovered.lastReplyAt) > Date.parse(hit)) {
        this.transientRetries.reset(recovered.sessionId)
      }
      if (current.limit !== undefined && current.limit.acted === null) {
        delete current.limit
        this.deps.save()
      }
      return false
    }
    if (current.limit?.at !== session.limit.at) {
      if (this.deps.machine.account(chain.project, current.task).id === null) return true
      const reset = this.deps.machine.limitResetAfter(session.account, session.limit.at, session.limit.text)
      current.limit = holdOf(session, this.deps.machine.accountAt(session.account, session.limit.at), reset)
      this.deps.save()
      const when = current.limit.resetsAt === null ? 'reset unknown' : `resets at ${current.limit.resetsAt}`
      const next = current.limit.then === 'resume' ? 'resume' : 'new session with handoff'
      this.deps.log(`chain: ${current.task}: limit reached on account ${session.account}; ${when}; next: ${next}`)
    } else if (current.limit.resetsAt === null || isSpendingLimit(session.limit.text)) {
      const reset = this.deps.machine.limitResetAfter(session.account, current.limit.at, session.limit.text)
      if (reset !== null && (current.limit.resetsAt === null || Date.parse(reset) < Date.parse(current.limit.resetsAt))) {
        current.limit = withReset(current.limit, reset, session.warmMs)
        this.deps.save()
        const next = current.limit.then === 'resume' ? 'resume' : 'new session with handoff'
        this.deps.log(`chain: ${current.task}: limit reset updated to ${current.limit.resetsAt}; next: ${next}`)
      }
    }
    const now = this.deps.now()
    this.reopenEarly(chain.project, current, session, now)
    const hold = current.limit
    const spentUntil = overage === undefined ? null : this.deps.machine.limitReset(chain.project, current.task)
    if (spentUntil !== null && Date.parse(spentUntil) > now.getTime()) return true
    const step = relayStep(hold, now, this.deps.machine.account(chain.project, current.task), session.warmMs)
    if (step === 'wait') return true

    hold.acted = step
    begin(current, now.toISOString(), step)
    this.deps.save()
    try {
      const sessionId = step === 'resume' ? await this.deps.machine.resume(current.task, session) : await this.handOver(current.task, session, 'limit')
      this.moved(chain, current, step, sessionId, session.sessionId)
      const how = step === 'resume' ? `resume in session ${sessionId}` : `handoff to new session ${sessionId} from ${session.sessionId}`
      this.deps.log(`chain: ${current.task}: continued after the limit by ${how}`)
    } catch (error) {
      this.halt(chain, noticeOf(error))
    }
    return true
  }

  /** A poll after the refusal found the spent window open before the named reset: the wait ends as if it had come. */
  private reopenEarly(project: string, current: CurrentTask, session: LimitedSession, now: Date): void {
    const hold = current.limit!
    if (hold.acted !== null || hold.credit === true || hold.resetsAt === null || isSpendingLimit(session.limit.text)) return
    if (Date.parse(hold.resetsAt) <= now.getTime()) return
    const named = hold.resetsAt
    const open = this.deps.machine.limitReopenedAt(session.account, hold.at, named, project, current.task)
    if (open === null || Date.parse(open) >= Date.parse(named)) return
    current.limit = withReset(hold, open, session.warmMs)
    this.deps.save()
    const next = current.limit.then === 'resume' ? 'resume' : 'new session with handoff'
    this.deps.log(`chain: ${current.task}: limit on account ${session.account} open again at ${open}, before the named reset at ${named}; next: ${next}`)
  }

  private async followTransient(chain: ActiveChain, current: CurrentTask, session: LimitedSession): Promise<boolean> {
    if (session.sessionId !== current.sessionId) return true
    if (current.resumedAt !== undefined && Date.parse(session.limit.at) <= Date.parse(current.resumedAt)) return true
    if (session.lastReplyAt !== null && Date.parse(session.lastReplyAt) > Date.parse(this.transientRetries.lastAt(session.sessionId) ?? session.limit.at)) {
      this.transientRetries.reset(session.sessionId)
    }
    if (current.limit?.at !== session.limit.at) {
      const resetsAt = this.transientRetries.retryAfter(session.sessionId, session.limit.at)
      current.limit = { at: session.limit.at, account: session.account, resetsAt, lastReplyAt: session.lastReplyAt, then: 'resume', acted: null, transient: true }
      this.deps.save()
      this.deps.log(`chain: ${current.task}: temporary model error; retry at ${resetsAt} in session ${session.sessionId}`)
    }
    const hold = current.limit
    if (hold.acted !== null || hold.resetsAt === null || this.deps.now().getTime() < Date.parse(hold.resetsAt)) return true
    if (this.deps.machine.midTurn(current.task) || !this.deps.machine.account(chain.project, current.task).ready || this.deps.blocked(chain.project, current.task) !== undefined) return true
    hold.acted = 'resume'
    begin(current, this.deps.now().toISOString(), 'resume')
    this.deps.save()
    try {
      const prompt = this.deps.promptLanguage(current.task) === 'ru'
        ? 'Продолжай: предыдущий запрос завершился временной ошибкой модели.'
        : 'Continue: the previous request failed with a temporary model error.'
      const sessionId = await this.deps.machine.reply(current.task, session, prompt)
      this.moved(chain, current, 'resume', sessionId, session.sessionId)
      this.deps.log(`chain: ${current.task}: continued after a temporary model error in session ${sessionId}`)
    } catch (error) {
      this.halt(chain, noticeOf(error))
    }
    return true
  }

  async followCheckpoint(chain: ActiveChain, current: CurrentTask): Promise<void> {
    if (this.deps.machine.busy(current.task)) return
    const session = this.deps.machine.handoff(current.task)
    if (session === undefined || session.checkpoint === null || session.sessionId !== current.sessionId) return
    if (this.deps.blocked(chain.project, current.task) !== undefined || this.deps.machine.limitReset(chain.project, current.task) !== null) return
    // The model's own week is used up: the new session of the task would be refused too (BTN-816).
    if (this.deps.machine.modelWeek?.(chain.project, current.task) != null) return
    await this.handOverCurrent(chain, current, session, 'checkpoint')
  }

  async replace(chain: ActiveChain, current: CurrentTask, replaced: string, session: HandoffSession): Promise<void> {
    if (!this.state.active.includes(chain) || chain.current !== current || current.sessionId !== replaced) return
    await this.handOverCurrent(chain, current, session, 'restart')
  }

  /** "New session with this message" (BTN-757): the user's reply to a session whose cache went cold goes to a new one. */
  async renew(chain: ActiveChain, current: CurrentTask, session: HandoffSession, prompt: string): Promise<void> {
    if (!this.state.active.includes(chain) || chain.current !== current || current.sessionId !== session.sessionId) {
      this.undelivered(current.task, session, 'the current session changed before the new session started')
      return
    }
    const head = PROMPTS[this.deps.promptLanguage(current.task)].userMessage
    await this.handOverCurrent(chain, current, session, 'message', `${head}\n\n${prompt.trimEnd()}`)
  }

  /**
   * The user's answer, or with `review` the feedback on the task's pull request, resumes the waiting session. `user` —
   * the prompt is the user's own words (`MachinePort.reply`): a live session may take it through its inbox (BTN-1322);
   * `typed` — only typed in by its daemon (BTN-2024); `reconnect` — the chat's "Reconnect" (BTN-2041), a resume with
   * the current packages, logged as a resume with the cause `packages`.
   */
  async deliver(
    chain: ActiveChain,
    current: CurrentTask,
    session: HandoffSession,
    prompt: string,
    ask: string | null,
    move: 'answer' | 'review' = 'answer',
    user: ReplyFrom = false,
  ): Promise<boolean> {
    if (!this.state.active.includes(chain)) {
      return move === 'answer' ? this.deliverLoose(chain.project, current.task, session, prompt, user) : false
    }
    if (chain.current !== current || current.sessionId !== session.sessionId || this.deps.machine.handoff(current.task)?.sessionId !== session.sessionId) {
      return this.undelivered(current.task, session, 'the current session changed before delivery')
    }
    begin(current, this.deps.now().toISOString(), move)
    current.answering = true
    current.reply = prompt
    if (ask !== null) current.ask = ask
    // The answer carries the session on: the turn a restart broke off is dealt with before the transcript shows it.
    if (session.cutOff !== undefined) current.cutOff = session.cutOff
    this.deps.save()
    const approval = this.approves(current.task, user)
    try {
      const sessionId = await this.deps.machine.reply(current.task, session, prompt, user)
      if (user === 'reconnect') this.moved(chain, current, 'resume', sessionId, session.sessionId, current.starting, 'packages')
      else this.moved(chain, current, move, sessionId, session.sessionId, current.starting, undefined, approval)
      return true
    } catch (error) {
      if (move === 'answer') {
        settle(current)
        this.deps.save()
      } else this.halt(chain, noticeOf(error))
      return this.undelivered(current.task, session, englishOf(noticeOf(error)))
    }
  }

  /** The answer to a session that lives on after its chain stopped: no chain to follow it or to pause on a failure. */
  async deliverLoose(project: string, task: string, session: HandoffSession, prompt: string, user: ReplyFrom = false): Promise<boolean> {
    if (this.deps.machine.handoff(task)?.sessionId !== session.sessionId) return this.undelivered(task, session, 'the session changed before delivery')
    if (this.state.active.some((chain) => chain.project === project)) return this.undelivered(task, session, 'a chain started before delivery')
    const at = this.deps.now().toISOString()
    const approval = this.approves(task, user)
    try {
      const sessionId = await this.deps.machine.reply(task, session, prompt, user)
      const how = user === 'reconnect' ? { reason: 'resume' as const, cause: 'packages' as const } : { reason: 'answer' as const, ...(approval && { approval }) }
      this.deps.journal({ at, project, task, sessionId, ...how, previous: session.sessionId })
      return true
    } catch (error) {
      return this.undelivered(task, session, englishOf(noticeOf(error)))
    }
  }

  /** Whether a reply decides a tool call the session waits to have approved: read before it, since the call is gone after. */
  private approves(task: string, user: ReplyFrom): boolean {
    return user !== 'reconnect' && this.deps.machine.approving?.(task) === true
  }

  private undelivered(task: string, session: HandoffSession, reason: string): false {
    this.deps.log(`chain: ${task}: the answer did not reach the session ${session.sessionId}: ${reason}`)
    return false
  }

  /** `extra` is kept in `reply` so a service restart can repeat the handover with the same context. */
  async handOverCurrent(
    chain: ActiveChain,
    current: CurrentTask,
    session: HandoffSession,
    reason: 'restart' | 'message' | 'checkpoint' | 'review' | ReturnReason,
    extra?: string,
  ): Promise<void> {
    delete current.limit
    begin(current, this.deps.now().toISOString(), reason)
    if (extra !== undefined) current.reply = extra
    this.deps.save()
    try {
      const sessionId = await this.handOver(current.task, session, reason, extra)
      this.moved(chain, current, reason, sessionId, session.sessionId)
    } catch (error) {
      this.halt(chain, noticeOf(error))
    }
  }

  /**
   * A move of the current session that a service restart cut short (its marks outlived the process): the task has
   * another session — it is taken; the session works, replied after the move began or waits on another question —
   * the move went through; otherwise the move is made again. Returns whether the chain may go on following the task.
   */
  async recover(chain: ActiveChain, current: CurrentTask): Promise<boolean> {
    const { starting, move, reply, ask, answering } = current
    if (starting === undefined || move === undefined) return true
    const session = this.deps.machine.handoff(current.task) ?? current.limit?.overage?.session
    if (session === undefined) return false
    if (session.sessionId !== current.sessionId) {
      this.deps.log(`chain: ${current.task}: took ${session.sessionId}, started by a ${move} the service did not live to record`)
      this.moved(chain, current, move, session.sessionId, current.sessionId!, starting)
      return true
    }
    const asked = this.deps.machine.asked(current.task)
    const through =
      this.deps.machine.midTurn(current.task) ||
      (session.lastReplyAt !== null && Date.parse(session.lastReplyAt) > Date.parse(starting)) ||
      (asked !== null && asked !== ask)
    if (through) {
      if (move === 'answer' || move === 'resume' || (move === 'review' && answering)) this.moved(chain, current, move, session.sessionId, session.sessionId, starting)
      else settle(current)
      this.deps.save()
      return true
    }
    this.deps.log(`chain: ${current.task}: a ${move} cut short by a service restart is made again`)
    settle(current)
    if (move === 'answer' && reply !== undefined) {
      await this.deliver(chain, current, session, reply, ask ?? null)
      return false
    }
    if (move === 'review' && reply !== undefined) {
      if (answering) await this.deliver(chain, current, session, reply, null, 'review')
      else await this.handOverCurrent(chain, current, session, 'review', reply)
      return false
    }
    if (move === 'restart' || move === 'message' || move === 'returned' || move === 'unblocked' || move === 'unskipped') {
      await this.handOverCurrent(chain, current, session, move, reply)
      return false
    }
    if (current.limit !== undefined) current.limit.acted = null
    this.deps.save()
    return true
  }

  /** Returned tasks are relays with their own cause, like a handover after a cold limit. */
  private moved(chain: ActiveChain, current: CurrentTask, move: Move, sessionId: string, previous: string, at = current.starting!, given?: RelayCause, approval = false): void {
    const returned = move === 'returned' || move === 'unblocked' || move === 'unskipped'
    const reason = returned ? 'relay' : move === 'message' ? 'restart' : move
    const cause = given ??
      (move === 'relay' ? (current.limit?.credit ? 'credit' : 'limit')
        : move === 'resume' ? (current.limit?.transient ? 'transient' : current.limit?.credit ? 'credit' : 'limit')
          : returned || move === 'message' ? move
            : move === 'review' && sessionId !== previous ? 'review'
              : undefined)
    this.deps.journal({ at, project: chain.project, task: current.task, sessionId, reason, ...(cause === undefined ? {} : { cause }), ...(approval && { approval }), previous })
    current.sessionId = sessionId
    current.resumedAt = at
    if (move === 'answer' || move === 'review') {
      delete current.limit
      this.transientRetries.reset(previous)
    }
    if (sessionId !== previous) this.transientRetries.reset(previous)
    const message = move === 'message' ? userMessageOf(current.reply) : null
    settle(current)
    if (message !== null) current.message = message
    this.deps.save()
  }

  /**
   * A session that never answered hands over what the session before it left (BTN-650): its steps, last message, note
   * and transcript, as the handover that started the failed one kept them; the folder and the stop stay the failed one's.
   */
  async handOver(task: string, session: HandoffSession, reason: HandoffReason, extra?: string): Promise<string> {
    const report = isOwnName(task) ? withReport(task, '', this.deps.report(task)) : ''
    // A project without git: its folder may sit inside another repository, whose worktree is not the session's.
    const located = this.deps.plain?.(task) === true ? session : await this.deps.machine.locate(session)
    const { source, failed } = this.sourceOf(task, located)
    const { transcript, recent, lastMessage, checkpoint, note } = source
    const from = source === located ? located : { ...located, transcript, recent, lastMessage, checkpoint, note }
    // The note of the turn's last message is the session's latest; a `handoff_write` after it has cleared it (BTN-2124).
    const kept = note ?? noteFrom(this.deps.note?.(task), source.sessionId)
    const machine = this.deps.logbook?.(task, source.sessionId)
    const logbook = machine === undefined ? null : { sessionId: source.sessionId, machine }
    const prompt = handoffPrompt(task, from, reason, this.deps.promptLanguage(task), this.deps.mainBranch(task), this.deps.pullRequests?.(task) ?? false, failed, this.deps.plain?.(task) !== true, kept, logbook)
    // The extra goes last: the page splits a user's message off the end of the prompt (BTN-1281).
    const told = extra === undefined ? prompt + report : `${prompt + report}\n${extra}\n`
    const sessionId = await this.deps.machine.relay(task, from, told, reason)
    this.sources.set(task, { sessionId, source, failed })
    return sessionId
  }

  private sourceOf(task: string, session: HandoffSession): { source: HandoffSession; failed: FailedSession[] } {
    const earlier = this.sources.get(task)
    if (answered(session) || earlier?.sessionId !== session.sessionId) return { source: session, failed: [] }
    return { source: earlier.source, failed: [...earlier.failed, failedOf(session)] }
  }
}
