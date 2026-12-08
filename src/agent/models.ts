import type { AccountHome } from '../account/homes.js'
import { notice, type Notice } from '../notice/notice.js'
import type { ModelList } from './contract.js'

/** How long a list read from the agent is kept: `opencode models` and Codex's app-server take seconds. */
const FRESH_MS = 10 * 60_000
/** How long an agent that did not answer is left alone. */
const RETRY_MS = 60_000

export interface ModelCatalogDeps {
  /** `Agent.models` of the account's agent; `null` — the agent has no list. */
  list: (home: AccountHome) => Promise<ModelList | null>
  /** The agent's title, for the refusal. */
  title: (home: AccountHome) => string
  /** The account as the page names it. */
  name: (home: AccountHome) => string
  now: () => number
  log: (line: string) => void
}

interface Kept {
  list: ModelList | null
  at: number
}

/**
 * The models of each account folder, read from its agent and kept for a while (BTN-336): the page offers them in the
 * model fields, and a launch is refused on a model a complete list does not have — OpenCode's first turn on one dies
 * with an "Unexpected server error" and nothing else.
 */
export class ModelCatalog {
  private readonly kept = new Map<string, Kept>()
  private readonly reading = new Map<string, Promise<ModelList | null>>()

  constructor(private readonly deps: ModelCatalogDeps) {}

  /** A provider refused a model after the list had allowed it; read that account again next time. */
  invalidate(account: string): void {
    this.kept.delete(account)
    this.reading.delete(account)
  }

  /** The account's list; `null` — its agent has none or did not answer. */
  async of(home: AccountHome): Promise<ModelList | null> {
    const kept = this.kept.get(home.key)
    if (kept !== undefined && this.deps.now() - kept.at < (kept.list === null ? RETRY_MS : FRESH_MS)) return kept.list
    return this.read(home)
  }

  /**
   * Why a session of `task` cannot start on `model` in the account; `undefined` — it can, or nothing says it cannot. A
   * kept list without the model is read anew first when it is over a minute old: the account may have signed in to
   * another provider since, and a chain paused on the model asks on every step (EKR-182).
   */
  async refusal(home: AccountHome, task: string, model: string | null): Promise<Notice | undefined> {
    if (model === null) return undefined
    const had = this.kept.get(home.key)
    let list = await this.of(home)
    const old = had !== undefined && this.kept.get(home.key) === had && this.deps.now() - had.at >= RETRY_MS
    if (old && lacks(list, model)) list = await this.read(home)
    if (list === null || !lacks(list, model)) return undefined
    return notice('chain.unknownModel', { task, model, agent: this.deps.title(home), account: this.deps.name(home), known: nearest(list.models, model) })
  }

  /**
   * The models nearest `model` (`nearest`) when the account's kept list, of any age, does not have it; `null` — it has,
   * or no complete list is kept (BTN-2042). Never reads one: a task's write and the page's state ask it on the spot.
   */
  missing(home: AccountHome, model: string): string[] | null {
    const list = this.kept.get(home.key)?.list ?? null
    return list !== null && lacks(list, model) ? nearest(list.models, model) : null
  }

  private read(home: AccountHome): Promise<ModelList | null> {
    const running = this.reading.get(home.key)
    if (running !== undefined) return running
    const read = this.deps.list(home).catch(
      (error: unknown) => {
        this.deps.log(`models: ${home.key} did not list its models: ${error instanceof Error ? error.message : String(error)}`)
        return null
      },
    )
    const kept = read.then((list) => {
      if (this.reading.get(home.key) === kept) {
        this.kept.set(home.key, { list, at: this.deps.now() })
        this.reading.delete(home.key)
      }
      return list
    })
    this.reading.set(home.key, kept)
    return kept
  }
}

/**
 * `models` with those of `wanted`'s provider (the part before `/`) first, the longest common name prefix ahead, then the
 * rest in the listed order (BTN-585): the refusal names only the first few, and a list opening with another provider's
 * models reads as if the account had none of the asked one. Names are compared with `.`, `-` and `_` alike, so that
 * Anthropic's `claude-sonnet-5-5` finds Copilot's `claude-sonnet-5.5` (BTN-2042).
 */
export function nearest(models: string[], wanted: string): string[] {
  const cut = wanted.indexOf('/')
  const provider = wanted.slice(0, cut + 1)
  const name = wanted.slice(cut + 1)
  const own = models.filter(model => model.startsWith(provider))
  // A name asked without a provider is compared with each listed one's name after its route.
  const nameOf = (model: string) => model.slice(provider.length > 0 ? provider.length : model.lastIndexOf('/') + 1)
  // The exact spelling only breaks a tie: `gpt-6-luna` is nearer `gpt-6-sol` than `gpt-6.1-sol`.
  const closer = (a: string, b: string) => common(loose(name), loose(nameOf(b))) - common(loose(name), loose(nameOf(a))) || common(name, nameOf(b)) - common(name, nameOf(a))
  return [...own.sort(closer), ...models.filter(model => !model.startsWith(provider))]
}

function common(one: string, other: string): number {
  let at = 0
  while (at < one.length && at < other.length && one[at] === other[at]) at++
  return at
}

const loose = (name: string): string => name.toLowerCase().replace(/[._]/g, '-')

function lacks(list: ModelList | null, model: string): boolean {
  return list !== null && list.complete && !list.models.includes(model) && !(list.unlisted ?? []).includes(model)
}
