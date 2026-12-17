import { randomUUID } from 'node:crypto'
import type { HookAnswer, HookRequest } from '../link/protocol.js'

const RETRY_MS = 2_000
const RETRY_MAX_MS = 30_000
/** The hub frees such mail by itself sooner (`HOLD_MS` in `src/sessions/mailHandouts.ts`). */
const LOST_KEPT_MS = 2 * 60_000

interface Got {
  event: string
  ids: number[]
}

interface Lost {
  ask: string
  at: number
}

/** What the hub does not know yet of one session's mail. */
interface Untold {
  got: Got[]
  lost: Lost[]
  sending: boolean
  pause: number
  timer: NodeJS.Timeout | undefined
}

export interface MailAnswer {
  /** The hub's answer as the hook gets it; `undefined` — the hub is not reachable now. */
  answer: HookAnswer | undefined
  /** Called once: whether the answer went to the hook. */
  finish(delivered: boolean): void
}

/**
 * The machine's word on the chat's mail the hub hands its sessions' hooks (EKR-216, `docs/machines/link-hooks.md`,
 * "The chat's mail"). Each mail request carries a name (`ask`); the hub's answer lists the messages in it (`mail`). What
 * became of them — got by the hook, or the request given up on — goes to the hub at once, again until it answers, and
 * with the session's next mail request, so that one finds the lost mail free and the delivered mail settled.
 */
export class MailReceipts {
  private readonly untold = new Map<string, Untold>()
  private closed = false

  constructor(
    private readonly forward: (request: HookRequest) => Promise<HookAnswer | undefined>,
    private readonly retryMs: number = RETRY_MS,
  ) {}

  close(): void {
    this.closed = true
    for (const { timer } of this.untold.values()) clearTimeout(timer)
    this.untold.clear()
  }

  async ask(path: string, body: string): Promise<MailAnswer> {
    const fields = objectOf(body)
    const event = fields?.event
    if (typeof event !== 'string') return { answer: await this.forward({ method: 'POST', path, body }), finish: () => {} }
    const ask = randomUUID()
    const told = this.toldNow(path)
    const answer = await this.forward({ method: 'POST', path, body: JSON.stringify({ ...fields, ask, ...told.wire }) })
    const lost = () => this.note(path, { lost: { ask, at: Date.now() } })
    if (answer === undefined || answer.status >= 500) {
      lost()
      return { answer, finish: () => {} }
    }
    this.forget(path, told)
    if (answer.status !== 200) return { answer, finish: () => {} }
    const reply = objectOf(answer.body)
    if (reply === undefined) {
      lost()
      return { answer, finish: () => {} }
    }
    const { mail, ...rest } = reply
    const ids = Array.isArray(mail) ? (mail as number[]) : []
    return {
      answer: { status: 200, body: JSON.stringify(rest) },
      finish: (delivered) => {
        if (ids.length === 0) return
        if (delivered) this.note(path, { got: { event, ids } })
        else lost()
      },
    }
  }

  private note(path: string, news: { got?: Got; lost?: Lost }): void {
    if (this.closed) return
    const untold = this.untold.get(path) ?? { got: [], lost: [], sending: false, pause: this.retryMs, timer: undefined }
    this.untold.set(path, untold)
    if (news.got !== undefined) untold.got.push(news.got)
    if (news.lost !== undefined) untold.lost.push(news.lost)
    void this.tell(path)
  }

  private toldNow(path: string): { got: Got[]; lost: Lost[]; wire: { got?: Got[]; lost?: string[] } } {
    const untold = this.untold.get(path)
    if (untold !== undefined) untold.lost = untold.lost.filter(({ at }) => Date.now() - at < LOST_KEPT_MS)
    const got = [...(untold?.got ?? [])]
    const lost = [...(untold?.lost ?? [])]
    return { got, lost, wire: { ...(got.length > 0 && { got }), ...(lost.length > 0 && { lost: lost.map(({ ask }) => ask) }) } }
  }

  private forget(path: string, told: { got: Got[]; lost: Lost[] }): void {
    const untold = this.untold.get(path)
    if (untold === undefined) return
    untold.got = untold.got.filter((each) => !told.got.includes(each))
    untold.lost = untold.lost.filter((each) => !told.lost.includes(each))
  }

  private async tell(path: string): Promise<void> {
    const untold = this.untold.get(path)
    if (untold === undefined || untold.sending) return
    clearTimeout(untold.timer)
    const told = this.toldNow(path)
    if (told.got.length === 0 && told.lost.length === 0) return void this.untold.delete(path)
    untold.sending = true
    const answer = await this.forward({ method: 'POST', path, body: JSON.stringify(told.wire) }).catch(() => undefined)
    untold.sending = false
    if (this.closed) return
    if (answer !== undefined && answer.status < 500) {
      // A refusal is an answer too: the hub knows no such session, or is older than these receipts.
      this.forget(path, told)
      untold.pause = this.retryMs
      return this.tell(path)
    }
    untold.timer = setTimeout(() => void this.tell(path), untold.pause)
    untold.timer.unref()
    untold.pause = Math.min(untold.pause * 2, RETRY_MAX_MS)
  }
}

function objectOf(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text) as unknown
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
