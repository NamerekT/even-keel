import type { ArchivePage } from '../../../src/state.js'
import type { Task } from '../../../src/tracker/model.js'
import type { OlderRows } from './archive.js'

/** Which button waits for rows on their way: the archive line or its "K more". */
export type ArchiveBusy = 'open' | 'more' | null

export interface ArchiveReads {
  /** `archive/page` past a cursor; with `focus` the service pages on to that task. */
  page: (after: string | null, focus?: string) => Promise<ArchivePage>
  /** `archive/has`: those of the tasks that left the state that are the chain's archive's, as the tracker has them now. */
  has: (ids: string[]) => Promise<Task[]>
}

/** The most pages one press, one link or one background load asks for. */
const MAX_REQUESTS = 8

/**
 * A project's archive beyond the state's tasks (BTN-1445, BTN-2111): the pages the server gave, the last closed first.
 * Nothing but a change of the project, a new feed, resets them. A press, a link and the background load go one after
 * another, so two requests never ask for one page; the background one spins no button, and after a failure it waits for
 * a press.
 */
export class ArchiveFeed {
  tasks: Task[] = []
  /** How many tasks at the old end no press asked for. */
  spare = 0
  /** The cursor of the next page; `null` — none left; `undefined` — nothing asked yet. */
  next: string | null | undefined = undefined
  busy: ArchiveBusy = null
  /** The page left the project: what is on its way is the last it asks for. */
  closed = false
  /** How many tasks the pages brought, those that departed into the feed apart. */
  private brought = 0
  /** The background load failed or came to nothing: it starts again after a press. */
  private halted = false
  private queue: Promise<void> = Promise.resolve()
  private running = 0
  private presses = 0
  private readonly sought = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private changes = 0

  constructor(private readonly reads: ArchiveReads) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly version = (): number => this.changes

  /** Brings `missing` more rows than the page had at the press, or as many as there are. */
  async press(missing: number, which: Exclude<ArchiveBusy, null>): Promise<void> {
    this.halted = false
    this.spare = 0
    const press = ++this.presses
    if (missing <= 0) return this.changed()
    const target = this.brought + missing
    this.busy = which
    this.changed()
    await this.inTurn(async () => {
      await this.load(() => this.brought >= target)
      this.halted = this.brought < target
      this.spare = 0
      if (press === this.presses) this.busy = null
    })
  }

  /** The next page before it is asked for. */
  ahead(): void {
    if (this.running > 0 || this.halted || this.next === null) return
    void this.inTurn(async () => {
      const before = this.brought
      await this.load(() => this.brought > before)
      this.halted = this.brought === before
      this.spare += this.brought - before
    })
  }

  /** Pages on to the task an address names, once for each. */
  seek(focus: string): void {
    if (this.sought.has(focus)) return
    this.sought.add(focus)
    void this.inTurn(async () => {
      const before = this.brought
      const found = () => this.tasks.some((task) => task.id === focus)
      await this.load(found, focus)
      this.spare = found() ? 0 : this.spare + this.brought - before
    })
  }

  /**
   * Tasks that left the state: the cursor is past their place, so no page brings them. The `closed` ones take it at once,
   * and the ones the server says belong elsewhere go again. Those the state last had `open` (BTN-2189), by id, may as well
   * be canceled or deleted, and how they closed only the server knows: they show once it gives them.
   */
  depart(closed: readonly Task[], open: readonly string[] = []): void {
    const ids = [...closed.map((task) => task.id), ...open]
    if (ids.length === 0 || (this.next === undefined && this.running === 0)) return
    for (const id of ids) this.remove(id)
    for (const task of closed) this.insert(task)
    this.changed()
    this.reads.has(ids).then(
      (kept) => {
        for (const id of ids) {
          const task = kept.find((each) => each.id === id)
          if (task === undefined) this.remove(id)
          else if (!this.tasks.some((each) => each.id === id)) this.insert(task)
        }
        this.changed()
      },
      (error: unknown) => console.warn(`archive/has: ${error instanceof Error ? error.message : String(error)}`),
    )
  }

  /** The rows past the tasks the state holds itself, `more` — how many closed tasks the trackers have beyond those. */
  rows(held: ReadonlySet<string>, more: number): Required<OlderRows<Task>> {
    const beyond = (tasks: Task[]) => tasks.filter((task) => !held.has(task.id))
    const rows = beyond(this.tasks).reverse()
    return {
      rows,
      left: this.next === null ? 0 : Math.max(0, more - rows.length),
      spare: beyond(this.tasks.slice(this.tasks.length - this.spare)).length,
    }
  }

  private async load(enough: () => boolean, focus?: string): Promise<void> {
    try {
      for (let requests = 0; !this.closed && this.next !== null && requests < MAX_REQUESTS && !enough(); requests++) {
        const page = await this.reads.page(this.next ?? null, focus)
        const ids = new Set(this.tasks.map((task) => task.id))
        const fresh = page.tasks.filter((task) => !ids.has(task.id))
        this.tasks = [...this.tasks, ...fresh]
        this.brought += fresh.length
        this.next = page.next
      }
    } catch (error) {
      console.warn(`archive/page: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private inTurn(run: () => Promise<void>): Promise<void> {
    this.running += 1
    this.queue = this.queue.then(run).then(() => {
      this.running -= 1
      this.changed()
    })
    return this.queue
  }

  private insert(task: Task): void {
    const at = this.placeOf(task)
    if (at > this.tasks.length - this.spare) this.spare += 1
    this.tasks = this.tasks.toSpliced(at, 0, task)
  }

  private placeOf({ closedAt }: Task): number {
    if (closedAt === undefined || !this.tasks.some((each) => each.closedAt !== undefined)) return 0
    const older = this.tasks.findIndex((each) => each.closedAt !== undefined && each.closedAt < closedAt)
    return older < 0 ? this.tasks.length : older
  }

  private remove(id: string): void {
    const at = this.tasks.findIndex((task) => task.id === id)
    if (at < 0) return
    if (at >= this.tasks.length - this.spare) this.spare -= 1
    this.tasks = this.tasks.toSpliced(at, 1)
  }

  private changed(): void {
    this.changes += 1
    for (const listener of this.listeners) listener()
  }
}
