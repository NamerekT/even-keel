import { CLAUDE } from '../claude/name.js'
import { englishOf, noticeOf } from '../notice/notice.js'
import { lateAnswerText, secretNames, type SecretHeard } from './outcome.js'
import type { SecretAnswer } from './requests.js'

/** After a turn seen at work, how long its end stands before the session is told: its transcript is read by then. */
export const SETTLE_MS = 2_000
/** After a refused or failed delivery, how long until the next try. */
export const RETRY_MS = 10_000
const MAX_FAILURES = 3

/** What the waits read of the session of a task or a chat (`SessionView`). */
export interface LateSession {
  sessionId: string
  agent: string
  asking: boolean
  secretsHeard?: SecretHeard[]
}

export interface LateAnswersDeps {
  /** The live session of the task or the chat. */
  session: (owner: string) => LateSession | undefined
  midTurn: (owner: string) => boolean
  /** Reads the sessions anew before a delivery. */
  catchUp: () => Promise<void>
  /** The answer still waits for a call of the session (`SecretRequests.unclaimed`). */
  unclaimed: (id: string) => boolean
  /** The session was told: no later call is to get the same answer. */
  taken: (id: string) => void
  /** Goes on with the session; throws when it is refused for now, `false` — it did not reach the session. */
  goOn: (answer: SecretAnswer, sessionId: string, prompt: string) => Promise<boolean>
  log: (line: string) => void
  now?: () => number
}

interface Wait {
  answer: SecretAnswer
  owner: string
  sessionId: string
  /** When the session last heard of each name before this answer. */
  before: Map<string, string>
  /** Not before this time. */
  next: number
  failures: number
  sending: boolean
  /** The last refusal logged. */
  refused?: string
}

/** A Claude session's held call goes on in the background and brings its answer by itself. */
const tellsItself = (agent: string): boolean => agent === CLAUDE

/**
 * The answers to secret requests given after the session's turn ended (BTN-2401, invariant 1, exception 6): Codex polls
 * the held call and its model may give up, so nobody hears the answer. The end of the turn decides, not the call, which
 * the hub sees held all the same. A turn at work is followed to its end: the session is told only of an answer it has
 * not heard. In the hub's memory: a restart forgets the waits.
 */
export class LateAnswers {
  private readonly waits = new Set<Wait>()

  constructor(private readonly deps: LateAnswersDeps) {}

  /** The person gave or declined the secrets of a request. */
  async answered(answer: SecretAnswer): Promise<void> {
    const owner = answer.caller.chat ?? answer.caller.task
    const session = owner === null ? undefined : this.deps.session(owner)
    if (owner === null || session === undefined || tellsItself(session.agent)) return
    if (answer.held && session.secretsHeard === undefined && this.deps.midTurn(owner)) return
    const before = new Map((session.secretsHeard ?? []).map(({ name, at }) => [name, at]))
    this.waits.add({ answer, owner, sessionId: session.sessionId, before, next: 0, failures: 0, sending: false })
    await this.check()
  }

  /** Moves each wait on by what its session shows now; cheap with none. */
  async check(): Promise<void> {
    await Promise.all([...this.waits].map((wait) => (this.ready(wait) ? this.send(wait) : undefined)))
  }

  /** Whether the session is to be told now; a wait with nothing left to tell is dropped. */
  private ready(wait: Wait): boolean {
    if (wait.sending) return false
    const session = this.deps.session(wait.owner)
    if (session === undefined || session.sessionId !== wait.sessionId || this.heard(wait, session)) {
      this.waits.delete(wait)
      return false
    }
    if (this.deps.midTurn(wait.owner)) {
      wait.next = Math.max(wait.next, this.now() + SETTLE_MS)
      return false
    }
    return !session.asking && this.now() >= wait.next
  }

  private heard({ answer, before }: Wait, session: LateSession): boolean {
    if (session.secretsHeard === undefined) return !answer.held && !this.deps.unclaimed(answer.id)
    return session.secretsHeard.some(({ name, at }) => answer.results.some((each) => each.name === name) && before.get(name) !== at)
  }

  private async send(wait: Wait): Promise<void> {
    const { answer, owner, sessionId } = wait
    const what = `the answer about ${secretNames(answer.results)}`
    wait.sending = true
    try {
      await this.deps.catchUp()
      wait.sending = false
      if (!this.ready(wait)) return
      wait.sending = true
      if (await this.deps.goOn(answer, sessionId, lateAnswerText(answer.results, answer.forPackage))) {
        this.waits.delete(wait)
        this.deps.taken(answer.id)
        this.deps.log(`secrets: ${owner}: the session ${sessionId} goes on with ${what}, which came after its turn`)
        return
      }
      wait.next = this.now() + RETRY_MS
      if (++wait.failures < MAX_FAILURES) return
      this.waits.delete(wait)
      this.deps.log(`secrets: ${owner}: ${what} did not reach the session ${sessionId}; left to its next call`)
    } catch (error) {
      wait.next = this.now() + RETRY_MS
      const reason = englishOf(noticeOf(error))
      if (reason !== wait.refused) this.deps.log(`secrets: ${owner}: ${what} waits for the session ${sessionId}: ${reason}`)
      wait.refused = reason
    } finally {
      wait.sending = false
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}
