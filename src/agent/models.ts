import type { AccountHome } from '../account/homes.js'
import { notice, type Notice } from '../notice/notice.js'
import type { ModelList } from './contract.js'
import { isLatest } from './models-dev.js'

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
  /** Each read of an account's list from its agent: `error` — it did not answer. */
  answered?: (home: AccountHome, error?: Error) => void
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
  private readonly lists = new Map<string, Kept>()
  private readonly reading = new Map<string, Promise<ModelList | null>>()

  constructor(private readonly deps: ModelCatalogDeps) {}

  /** A provider refused a model after the list had allowed it; read that account again next time. */
  invalidate(account: string): void {
    this.lists.delete(account)
    this.reading.delete(account)
  }

  /** The account's list; `null` — its agent has none or did not answer. */
  async of(home: AccountHome): Promise<ModelList | null> {
    const kept = this.lists.get(home.key)
    if (kept !== undefined && this.deps.now() - kept.at < (kept.list === null ? RETRY_MS : FRESH_MS)) return kept.list
    return this.read(home)
  }

  /** The account's list of any age, on the spot; `null` — none is kept. */
  kept(home: AccountHome): ModelList | null {
    return this.lists.get(home.key)?.list ?? null
  }

  /** Reads the account's list in the background when none is kept or it is old; an agent that did not answer is left alone as long. */
  readLater(home: AccountHome): Promise<unknown> | undefined {
    const kept = this.lists.get(home.key)
    return this.reading.has(home.key) || (kept !== undefined && this.deps.now() - kept.at < FRESH_MS) ? undefined : this.read(home)
  }

  /**
   * Why a session of `task` cannot start on `model` in the account; `undefined` — it can, or nothing says it cannot. A
   * kept list without the model is read anew first when it is over a minute old: the account may have signed in to
   * another provider since, and a chain paused on the model asks on every step (EKR-182).
   */
  async refusal(home: AccountHome, task: string, model: string | null): Promise<Notice | undefined> {
    if (model === null) return undefined
    const had = this.lists.get(home.key)
    let list = await this.of(home)
    const old = had !== undefined && this.lists.get(home.key) === had && this.deps.now() - had.at >= RETRY_MS
    if (old && lacks(list, model)) list = await this.read(home)
    if (!lacks(list, model)) return undefined
    return notice('chain.unknownModel', { task, model, agent: this.deps.title(home), account: this.deps.name(home), known: nearest(list?.models ?? [], model) })
  }

  /**
   * The models nearest `model` (`nearest`) when the account's kept list, of any age, does not have it; `null` — it has,
   * or no complete list is kept (BTN-2042). Never reads one: a task's write and the page's state ask it on the spot.
   */
  missing(home: AccountHome, model: string): string[] | null {
    const list = this.kept(home)
    return lacks(list, model) ? nearest(list?.models ?? [], model) : null
  }

  private read(home: AccountHome): Promise<ModelList | null> {
    const running = this.reading.get(home.key)
    if (running !== undefined) return running
    const read = this.listed(home, this.kept(home)).then(
      (list) => {
        this.deps.answered?.(home)
        return list
      },
      (error: unknown) => {
        const failure = error instanceof Error ? error : new Error(String(error))
        this.deps.log(`models: ${home.key} did not list its models: ${failure.message}`)
        this.deps.answered?.(home, failure)
        return null
      },
    )
    const kept = read.then((list) => {
      if (this.reading.get(home.key) === kept) {
        this.lists.set(home.key, { list, at: this.deps.now() })
        this.reading.delete(home.key)
      }
      return list
    })
    this.reading.set(home.key, kept)
    return kept
  }

  /** The agent's answer; a complete one with under half of `last`'s models is read once more, and that one is taken as it is (BTN-2107). */
  private async listed(home: AccountHome, last: ModelList | null): Promise<ModelList | null> {
    const list = await this.deps.list(home)
    if (list === null || last === null || !list.complete || !last.complete || list.models.length * 2 >= last.models.length) return list
    this.deps.log(`models: ${home.key} listed ${list.models.length} models after ${last.models.length}, read once more`)
    return this.deps.list(home)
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

/** A latest model still under its family's name is one the launch found no version of (`ModelNames`). */
function lacks(list: ModelList | null, model: string): boolean {
  return isLatest(model) || (list !== null && list.complete && !list.models.includes(model) && !(list.unlisted ?? []).includes(model))
}
