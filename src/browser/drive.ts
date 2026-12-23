import type { Guard } from './gate.js'
import { Held, takesOver, type TabCursor, type TabInput } from './live.js'

/** A person's tab goes back to the agent once it has been quiet for this long. */
export const QUIET_MS = 2_500
/** A tab is still shown as the agent's this long after its call: the next one usually follows. */
export const AGENT_MS = 3_000
/** A list open in the page keeps the tab with the person, but no longer than this: they may have left it so. */
export const LIST_MS = 60_000

/**
 * Who drives a tab (BTN-2221, `docs/browser/live.md`): a person takes it with a press, a key or a wheel, and the agent's
 * steps wait until they are done. The wait is told to the tab's guard, so that the clocks of the steps stop and
 * `Patience` gives it its ceiling.
 */
export class Drive {
  private readonly held = new Held()
  private readonly listeners = new Set<() => void>()
  private readonly waiting = new Set<() => void>()
  private person = false
  private quiet: NodeJS.Timeout | undefined
  private works = 0
  private worked: NodeJS.Timeout | undefined
  private at: TabCursor | null = null
  private listSince: number | undefined
  private closed = false

  constructor(private readonly guard: Pick<Guard, 'hold' | 'release'>) {}

  get driver(): 'agent' | 'person' | null {
    return this.person ? 'person' : this.works > 0 || this.worked !== undefined ? 'agent' : null
  }

  /** A step of the agent waits for the person. */
  get waits(): boolean {
    return this.waiting.size > 0
  }

  get cursor(): TabCursor | null {
    return this.at
  }

  /** Tells every change of the above; the returned function ends it. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  input(batch: readonly TabInput[]): void {
    for (const input of batch) this.held.note(input)
    if (batch.some(takesOver)) this.took()
    else if (this.person && this.held.any) this.wait()
  }

  /** The person did something to the tab beside the input. */
  took(): void {
    if (this.closed) return
    const before = this.person
    this.person = true
    this.wait()
    if (!before) this.changed()
  }

  /** A list of the page opened under the person's hand, or closed. */
  choosing(open: boolean): void {
    this.listSince = open ? (this.listSince ?? Date.now()) : undefined
    if (this.person && !this.closed) this.wait()
  }

  /** Nobody watches the tab any more: what was held down is let go. */
  left(): void {
    this.held.release()
    this.listSince = undefined
    if (this.person) this.wait()
  }

  /** Resolves when the tab is the agent's to act in. */
  async free(): Promise<void> {
    while (this.person && !this.closed) {
      this.guard.hold()
      await new Promise<void>((resolve) => {
        this.waiting.add(resolve)
        this.changed()
      })
      this.guard.release()
    }
  }

  /** A call of the agent that acts in the tab. */
  async working<T>(work: () => Promise<T>): Promise<T> {
    clearTimeout(this.worked)
    this.worked = undefined
    if (++this.works === 1) this.changed()
    try {
      return await work()
    } finally {
      if (--this.works === 0 && !this.closed) {
        this.worked = setTimeout(() => {
          this.worked = undefined
          this.changed()
        }, AGENT_MS).unref()
      }
    }
  }

  point(cursor: Omit<TabCursor, 'n'>, pressed = false): void {
    this.at = { ...cursor, n: (this.at?.n ?? 0) + (pressed ? 1 : 0) }
    this.changed()
  }

  close(): void {
    this.closed = true
    clearTimeout(this.quiet)
    clearTimeout(this.worked)
    this.wake()
  }

  private wait(): void {
    clearTimeout(this.quiet)
    this.quiet = setTimeout(() => {
      if (this.held.any || (this.listSince !== undefined && Date.now() - this.listSince < LIST_MS)) return this.wait()
      this.person = false
      this.wake()
      this.changed()
    }, QUIET_MS).unref()
  }

  private wake(): void {
    const all = [...this.waiting]
    this.waiting.clear()
    for (const each of all) each()
  }

  private changed(): void {
    for (const each of [...this.listeners]) each()
  }
}
