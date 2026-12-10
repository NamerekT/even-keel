import { randomUUID } from 'node:crypto'
import { fail } from '../notice/notice.js'
import type { SecretOutcome } from './outcome.js'
import type { SecretScope } from './store.js'

/** How long one `secret_request` call holds before it answers "still waiting": under the link's 10 minutes for MCP. */
export const SECRET_WAIT_MS = 5 * 60_000
/** A request nobody answered, or an answer no call took, is dropped after this. */
const FORGET_MS = 24 * 3600_000

/** Who asks: a chain session by its task, a project chat's by its chat (`?task=` / `?chat=` of its address). */
export interface SecretCaller {
  project: string
  task: string | null
  chat: string | null
}

/**
 * What the session asks for. `package` and `key` name a package's key the secret is for (BTN-2076): the catalog's name
 * and the pool's variable, as `packageKeyOf` checked them before the card.
 */
export interface SecretAsk {
  name: string
  why: string
  service: string
  package?: string
  key?: string
}

/** An open request as the page shows it over the chat's field. */
export interface SecretRequestCard extends SecretAsk {
  id: string
  project: string
  task: string | null
  chat: string | null
  since: string
}


export interface SecretRequestsDeps {
  /** The chain runs unattended: a task's session has nobody to ask. */
  unattended: () => boolean
  /** `card` — the request given: its caller, and the package key it is for, if any. */
  keep: (card: SecretRequestCard, name: string, value: string, scope: SecretScope) => Promise<void>
  changed: () => void
  log: (line: string) => void
  now?: () => number
  waitMs?: number
}

interface Request {
  card: SecretRequestCard
  outcome?: 'given' | 'declined'
  at: number
  wake: Set<() => void>
}

const sameCaller = (card: SecretRequestCard, caller: SecretCaller) => card.project === caller.project && card.task === caller.task && card.chat === caller.chat

/**
 * The secrets sessions wait for (BTN-2075, `docs/sessions/secrets.md`): the `secret_request` tool's call holds here
 * until the person gives or declines it on the page, at most `SECRET_WAIT_MS`, then answers "still waiting" and the
 * session calls again with the same name, which waits on the same request. An answer given between two calls is the
 * next call's. In memory: after a restart a call that comes again opens its request anew.
 */
export class SecretRequests {
  private readonly requests = new Map<string, Request>()

  constructor(private readonly deps: SecretRequestsDeps) {}

  async ask(caller: SecretCaller, ask: SecretAsk, signal?: AbortSignal): Promise<SecretOutcome> {
    this.prune()
    if (caller.task !== null && this.deps.unattended()) {
      this.deps.log(`secrets: ${whoOf(caller)} asked for ${ask.name} while the chain runs unattended: declined`)
      return 'unattended'
    }
    let request = [...this.requests.values()].find((each) => sameCaller(each.card, caller) && each.card.name === ask.name)
    if (request === undefined) {
      const card: SecretRequestCard = { id: randomUUID(), project: caller.project, task: caller.task, chat: caller.chat, ...ask, since: new Date(this.now()).toISOString() }
      request = { card, at: this.now(), wake: new Set() }
      this.requests.set(card.id, request)
      this.deps.log(`secrets: ${whoOf(caller)} asks for ${ask.name}`)
      this.deps.changed()
    }
    if (request.outcome === undefined) await this.until(request, signal)
    if (request.outcome === undefined) return 'waiting'
    this.requests.delete(request.card.id)
    return request.outcome
  }

  /** The requests not answered yet, oldest first. */
  cards(): SecretRequestCard[] {
    return [...this.requests.values()].filter((each) => each.outcome === undefined).map((each) => each.card)
  }

  /** "Give" of the chat's banner: the value is kept for the chat or the task, or for the project with `forProject`. */
  async give(id: string, value: string, forProject: boolean): Promise<void> {
    const request = this.open(id)
    if (value === '') throw fail('request.required', { field: 'value' })
    const { card } = request
    const scope: SecretScope = forProject ? 'project' : card.chat !== null ? 'chat' : 'task'
    await this.deps.keep(card, card.name, value, scope)
    this.answer(request, 'given')
  }

  decline(id: string): void {
    this.answer(this.open(id), 'declined')
  }

  /** The requests of a chat archived or a task done: nobody will call for them again. */
  drop(scope: 'chat' | 'task', owner: string, project?: string): void {
    let dropped = false
    for (const [id, request] of this.requests) {
      if ((scope === 'chat' ? request.card.chat : request.card.task) !== owner || (project !== undefined && request.card.project !== project)) continue
      this.requests.delete(id)
      for (const wake of request.wake) wake()
      dropped = true
    }
    if (dropped) this.deps.changed()
  }

  private open(id: string): Request {
    const request = this.requests.get(id)
    if (request === undefined || request.outcome !== undefined) throw fail('askedSecret.requestGone', {})
    return request
  }

  private answer(request: Request, outcome: 'given' | 'declined'): void {
    request.outcome = outcome
    request.at = this.now()
    this.deps.log(`secrets: ${request.card.name} for ${whoOf(request.card)} ${outcome}`)
    for (const wake of request.wake) wake()
    this.deps.changed()
  }

  private until(request: Request, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        request.wake.delete(done)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, this.deps.waitMs ?? SECRET_WAIT_MS)
      request.wake.add(done)
      signal?.addEventListener('abort', done)
    })
  }

  private prune(): void {
    const now = this.now()
    for (const [id, request] of this.requests) if (request.wake.size === 0 && now - request.at >= FORGET_MS) this.requests.delete(id)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}

function whoOf(caller: SecretCaller): string {
  return caller.chat !== null ? `chat ${caller.chat}` : `task ${caller.task}`
}
