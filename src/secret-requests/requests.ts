import { randomUUID } from 'node:crypto'
import { errorReason } from '../error-reason.js'
import { fail } from '../notice/notice.js'
import { sameService } from './kept.js'
import { secretNames, type SecretOutcome, type SecretResult } from './outcome.js'
import type { KeptSecretView, SecretScope } from './store.js'

/** How long one `secret_request` call holds before it answers "still waiting": under the link's 10 minutes for MCP. */
export const SECRET_WAIT_MS = 10 * 60_000
/** A request nobody answered, or an answer no call took, is dropped after this. */
const FORGET_MS = 24 * 3600_000
/** How long the answer about a package's key waits for the session's machine to learn of it (`reach`). */
const REACH_WAIT_MS = 15_000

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

/**
 * A `secret_request` call. `again` — why the session asks although secrets are kept (BTN-2190): `new` — none of the
 * service's kept ones will do, `replace` — the kept one no longer works.
 */
export interface SecretCall extends SecretAsk {
  again?: 'new' | 'replace'
}

/** An open request as the page shows it over the chat's field; its fields are those not kept yet. */
export interface SecretRequestCard extends SecretAsk {
  id: string
  project: string
  task: string | null
  chat: string | null
  since: string
  /** It replaces a secret kept for the project: "Keep for the project" starts on, so the new value lives as long. */
  forProject?: true
}

/** A request the person answered, for a session whose turn may have ended (`LateAnswers`, BTN-2401). */
export interface SecretAnswer {
  id: string
  caller: SecretCaller
  /** Every name the session asked for, those kept already too. */
  results: SecretResult[]
  forPackage: boolean
  /** A call was held for it: the hub does not see one its agent has given up on. */
  held: boolean
}

export interface SecretRequestsDeps {
  /** The chain runs unattended: a task's session has nobody to ask. */
  unattended: () => boolean
  /** The kept secrets within the caller's reach (`KeptSecrets.available`). */
  available: (caller: SecretCaller) => KeptSecretView[]
  /** `card` — the request given: its caller and package, if any; `field` — the secret kept, with its package key. */
  keep: (card: SecretRequestCard, field: SecretField, value: string, scope: SecretScope) => Promise<void>
  /** Resolves once the gateway the card's session calls takes the package's key just kept (BTN-2860). */
  reach?: (card: SecretRequestCard) => Promise<void>
  changed: () => void
  log: (line: string) => void
  now?: () => number
  waitMs?: number
  reachMs?: number
}

interface Request {
  card: SecretRequestCard
  /** The names the session asked for, with those kept already. */
  names: string[]
  /** The rows of the names kept already, which the card leaves out. */
  kept: SecretResult[]
  /** The person gave a package's key, and its answer waits for `reach`. */
  given?: true
  /** The answer: each field of the card given or declined. */
  outcomes?: Map<string, SecretResult>
  at: number
  wake: Set<() => void>
}

const sameCaller = (card: SecretRequestCard, caller: SecretCaller) => card.project === caller.project && card.task === caller.task && card.chat === caller.chat
const namesOf = (ask: SecretAsk): string[] => ask.fields.map((field) => field.name)
const sameNames = (a: string[], b: string[]) => a.length === b.length && b.every((name) => a.includes(name))

/** The kept secret that is what the field asks for: a package's key by its package and key, any other by its name. */
const keptAs = (available: KeptSecretView[], ask: SecretAsk, field: SecretField): KeptSecretView | undefined =>
  available.find((each) => (ask.package === undefined ? each.package === undefined && each.name === field.name : each.package === ask.package && each.key === field.key))

/**
 * The secrets sessions wait for (BTN-2075, `docs/sessions/secrets.md`): the `secret_request` tool's call holds here
 * until the person gives or declines it on the page, at most `SECRET_WAIT_MS`, then answers "still waiting" and the
 * session calls again with the same names, which waits on the same request. An answer given between two calls is the
 * next call's. In memory: after a restart a call that comes again opens its request anew.
 */
export class SecretRequests {
  private readonly requests = new Map<string, Request>()
  /** Told of each answer as it is given; set once the sessions can be reached (`wireLateAnswers`). */
  onAnswer?: (answer: SecretAnswer) => void

  constructor(private readonly deps: SecretRequestsDeps) {}

  /**
   * The session's own request of these names goes first, open or answered, whatever its mark: a repeat after "still
   * waiting" never opens a second card. Then the kept secrets (BTN-2190), before the refusal of an unattended chain.
   */
  async ask(caller: SecretCaller, { again, ...ask }: SecretCall, signal?: AbortSignal): Promise<SecretResult[]> {
    this.prune()
    const names = namesOf(ask)
    let request = [...this.requests.values()].find((each) => sameCaller(each.card, caller) && (sameNames(each.names, names) || sameNames(namesOf(each.card), names)))
    const available = request === undefined ? this.deps.available(caller) : []
    const kept = request?.kept ?? (again === 'replace' ? [] : this.keptOf(available, ask))
    const rows = (rest: (name: string) => SecretResult): SecretResult[] => names.map((name) => kept.find((each) => each.name === name) ?? rest(name))
    const all = (outcome: SecretOutcome): SecretResult[] => rows((name) => ({ name, outcome }))
    const missing = ask.fields.filter((field) => !kept.some((each) => each.name === field.name))
    if (missing.length === 0) {
      this.deps.log(`secrets: ${whoOf(caller)} asked for ${secretNames(ask.fields)}, kept already`)
      return all('kept')
    }
    if (request === undefined && again === undefined && ask.package === undefined) {
      const similar = available.filter((each) => each.package === undefined && !names.includes(each.name) && sameService(each.service, ask.service))
      if (similar.length > 0) {
        this.deps.log(`secrets: ${whoOf(caller)} asked for ${secretNames(missing)}, told of ${secretNames(similar)} of the same service`)
        return rows((name) => ({ name, outcome: 'similar', similar }))
      }
    }
    if (request?.outcomes === undefined && caller.task !== null && this.deps.unattended()) {
      this.deps.log(`secrets: ${whoOf(caller)} asked for ${secretNames(missing)} while the chain runs unattended: declined`)
      return all('unattended')
    }
    if (request === undefined) {
      const longLived = again === 'replace' && ask.fields.some((field) => keptAs(available, ask, field)?.scope === 'project')
      const card: SecretRequestCard = {
        id: randomUUID(),
        project: caller.project,
        task: caller.task,
        chat: caller.chat,
        ...ask,
        fields: missing,
        since: new Date(this.now()).toISOString(),
        ...(longLived ? { forProject: true } : {}),
      }
      request = { card, names, kept, at: this.now(), wake: new Set() }
      this.requests.set(card.id, request)
      this.deps.log(`secrets: ${whoOf(caller)} asks for ${secretNames(missing)}${again === 'replace' ? ' again, to replace it' : ''}`)
      this.deps.changed()
    }
    if (request.outcomes === undefined) await this.until(request, signal)
    const { outcomes } = request
    if (outcomes === undefined) return all('waiting')
    this.requests.delete(request.card.id)
    return rows((name) => outcomes.get(name) ?? { name, outcome: 'declined' })
  }

  private keptOf(available: KeptSecretView[], ask: SecretAsk): SecretResult[] {
    return ask.fields.flatMap((field): SecretResult[] => {
      const known = keptAs(available, ask, field)
      return known === undefined ? [] : [{ name: field.name, outcome: 'kept', scope: known.scope, ...(known.name === field.name ? {} : { as: known.name }) }]
    })
  }

  /** The requests not answered yet, oldest first. */
  cards(): SecretRequestCard[] {
    return [...this.requests.values()].filter((each) => each.outcomes === undefined && !each.given).map((each) => each.card)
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
    const results: SecretResult[] = card.fields.map((field) => (given.includes(field) ? { name: field.name, outcome: 'given', scope } : { name: field.name, outcome: 'declined' }))
    if (card.package === undefined || this.deps.reach === undefined) return this.answer(request, results)
    // The card goes now: the page does not wait for the machine, only the session does.
    request.given = true
    this.deps.changed()
    void this.reached(card, this.deps.reach).then(() => {
      if (this.requests.get(card.id) === request) this.answer(request, results)
    })
  }

  /** `reach`, at most its limit: a machine that does not take the key must not leave the session unanswered. */
  private reached(card: SecretRequestCard, reach: NonNullable<SecretRequestsDeps['reach']>): Promise<void> {
    return new Promise((resolve) => {
      const late = (why: string) => this.deps.log(`secrets: the machine of ${whoOf(card)} has not taken the key of ${card.package}: ${why}; answered all the same`)
      const ms = this.deps.reachMs ?? REACH_WAIT_MS
      const timer = setTimeout(() => {
        late(`${ms / 1000} s passed`)
        resolve()
      }, ms)
      void reach(card)
        .catch((error: unknown) => late(errorReason(error)))
        .finally(() => {
          clearTimeout(timer)
          resolve()
        })
    })
  }

  decline(id: string): void {
    const request = this.open(id)
    this.answer(request, request.card.fields.map(({ name }) => ({ name, outcome: 'declined' })))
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
    if (request === undefined || request.outcomes !== undefined || request.given) throw fail('askedSecret.requestGone', {})
    return request
  }

  private answer(request: Request, results: SecretResult[]): void {
    request.outcomes = new Map(results.map((each) => [each.name, each]))
    request.at = this.now()
    for (const { name, outcome } of results) this.deps.log(`secrets: ${name} for ${whoOf(request.card)} ${outcome}`)
    const { card, names, kept, wake } = request
    this.onAnswer?.({
      id: card.id,
      caller: { project: card.project, task: card.task, chat: card.chat },
      results: names.map((name) => kept.find((each) => each.name === name) ?? request.outcomes!.get(name) ?? { name, outcome: 'declined' }),
      forPackage: card.package !== undefined,
      held: wake.size > 0,
    })
    for (const each of wake) each()
    this.deps.changed()
  }

  /** Whether the request's answer still waits for a call to take it. */
  unclaimed(id: string): boolean {
    return this.requests.get(id)?.outcomes !== undefined
  }

  /** The session got the answer another way: no later call is to take it. */
  taken(id: string): void {
    if (this.unclaimed(id)) this.requests.delete(id)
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
