import { randomUUID } from 'node:crypto'
import { fail } from '../notice/notice.js'
import { secretNames, type SecretOutcome, type SecretResult } from './outcome.js'
import type { SecretScope } from './store.js'

/** How long one `secret_request` call holds before it answers "still waiting": under the link's 10 minutes for MCP. */
export const SECRET_WAIT_MS = 10 * 60_000
/** A request nobody answered, or an answer no call took, is dropped after this. */
const FORGET_MS = 24 * 3600_000

/** Who asks: a chain session by its task, a project chat's by its chat (`?task=` / `?chat=` of its address). */
export interface SecretCaller {
  project: string
  task: string | null
  chat: string | null
}

/**
 * One secret of a request: its name, the person's label for its field and whether the field hides what is typed
 * (BTN-2155; the model sets it: a password, a key or a code hides, an e-mail or a login need not). `key` names the
 * package's key the secret is for (BTN-2076): the pool's variable, as `packageKeyOf` checked it before the card.
 */
export interface SecretField {
  name: string
  label?: string
  mask: boolean
  key?: string
}

/**
 * What the session asks for: one or more fields (a login with its password) with a `why` and a `service` they share.
 * `package` is the catalog's name of the package whose keys the fields are; every field then has its own `key`.
 */
export interface SecretAsk {
  why: string
  service: string
  fields: SecretField[]
  package?: string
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
  /** `card` — the request given: its caller and package, if any; `field` — the secret kept, with its package key. */
  keep: (card: SecretRequestCard, field: SecretField, value: string, scope: SecretScope) => Promise<void>
  changed: () => void
  log: (line: string) => void
  now?: () => number
  waitMs?: number
}

interface Request {
  card: SecretRequestCard
  /** The answer: each field given or declined. */
  outcomes?: Map<string, 'given' | 'declined'>
  at: number
  wake: Set<() => void>
}

const sameCaller = (card: SecretRequestCard, caller: SecretCaller) => card.project === caller.project && card.task === caller.task && card.chat === caller.chat
const sameFields = (card: SecretRequestCard, ask: SecretAsk) => card.fields.length === ask.fields.length && ask.fields.every((field) => card.fields.some((each) => each.name === field.name))

/**
 * The secrets sessions wait for (BTN-2075, `docs/sessions/secrets.md`): the `secret_request` tool's call holds here
 * until the person gives or declines it on the page, at most `SECRET_WAIT_MS`, then answers "still waiting" and the
 * session calls again with the same names, which waits on the same request. An answer given between two calls is the
 * next call's. In memory: after a restart a call that comes again opens its request anew.
 */
export class SecretRequests {
  private readonly requests = new Map<string, Request>()

  constructor(private readonly deps: SecretRequestsDeps) {}

  async ask(caller: SecretCaller, ask: SecretAsk, signal?: AbortSignal): Promise<SecretResult[]> {
    this.prune()
    const all = (outcome: SecretOutcome): SecretResult[] => ask.fields.map(({ name }) => ({ name, outcome }))
    if (caller.task !== null && this.deps.unattended()) {
      this.deps.log(`secrets: ${whoOf(caller)} asked for ${secretNames(ask.fields)} while the chain runs unattended: declined`)
      return all('unattended')
    }
    let request = [...this.requests.values()].find((each) => sameCaller(each.card, caller) && sameFields(each.card, ask))
    if (request === undefined) {
      const card: SecretRequestCard = { id: randomUUID(), project: caller.project, task: caller.task, chat: caller.chat, ...ask, since: new Date(this.now()).toISOString() }
      request = { card, at: this.now(), wake: new Set() }
      this.requests.set(card.id, request)
      this.deps.log(`secrets: ${whoOf(caller)} asks for ${secretNames(ask.fields)}`)
      this.deps.changed()
    }
    if (request.outcomes === undefined) await this.until(request, signal)
    const { outcomes } = request
    if (outcomes === undefined) return all('waiting')
    this.requests.delete(request.card.id)
    return ask.fields.map(({ name }) => ({ name, outcome: outcomes.get(name) ?? 'declined' }))
  }

  /** The requests not answered yet, oldest first. */
  cards(): SecretRequestCard[] {
    return [...this.requests.values()].filter((each) => each.outcomes === undefined).map((each) => each.card)
  }

  /**
   * "Give" of the chat's banner: each field with a value is kept for the chat or the task, or for the project with
   * `forProject`; a field left empty is declined. At least one value is needed.
   */
  async give(id: string, values: Record<string, string>, forProject: boolean): Promise<void> {
    const request = this.open(id)
    const { card } = request
    const given = card.fields.filter((field) => (values[field.name] ?? '') !== '')
    if (given.length === 0) throw fail('request.required', { field: 'value' })
    const scope: SecretScope = forProject ? 'project' : card.chat !== null ? 'chat' : 'task'
    for (const field of given) await this.deps.keep(card, field, values[field.name]!, scope)
    this.answer(request, new Map(card.fields.map((field) => [field.name, given.includes(field) ? 'given' : 'declined'])))
  }

  decline(id: string): void {
    const request = this.open(id)
    this.answer(request, new Map(request.card.fields.map((field) => [field.name, 'declined'])))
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
    if (request === undefined || request.outcomes !== undefined) throw fail('askedSecret.requestGone', {})
    return request
  }

  private answer(request: Request, outcomes: Map<string, 'given' | 'declined'>): void {
    request.outcomes = outcomes
    request.at = this.now()
    for (const [name, outcome] of outcomes) this.deps.log(`secrets: ${name} for ${whoOf(request.card)} ${outcome}`)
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
