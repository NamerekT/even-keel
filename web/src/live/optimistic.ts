/** How long a control keeps a value the service took and the state has not shown yet, from the command's answer. */
export const OPTIMISTIC_LIMIT_MS = 15_000

export interface OptimisticDeps<T> {
  /** The command for one key; false when the service refused it (the caller shows why). */
  send: (key: string, value: T) => Promise<boolean>
  same: (a: T, b: T) => boolean
  limitMs: number
  /** Something shown changed: the hook renders anew. */
  changed: () => void
}

interface Entry<T> {
  /** What the person chose last: shown until the state confirms it. */
  want: T
  /** The value of the command in flight, or null between commands. */
  flight: { value: T } | null
  /** The state changed since the last command went: only such a state may confirm `want`. */
  fresh: boolean
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * The page's rule for a control that writes at once (BTN-2061, `docs/web/response.md`): a change shows at the press
 * and stays until the state brings it, one command in flight per key, quick changes folded into the last value, a
 * refusal puts the state's value back. Keys are independent: a press locks nothing else.
 */
export class OptimisticValues<T> {
  private readonly entries = new Map<string, Entry<T>>()
  private readonly saved = new Map<string, T>()

  constructor(private readonly deps: OptimisticDeps<T>) {}

  shown(key: string, saved: T): T {
    const entry = this.entries.get(key)
    return entry === undefined ? saved : entry.want
  }

  /** A command in flight or a value the state has not shown yet. */
  busy(key: string): boolean {
    return this.entries.has(key)
  }

  set(key: string, value: T): void {
    const entry = this.entries.get(key) ?? { want: value, flight: null, fresh: false, timer: null }
    entry.want = value
    this.entries.set(key, entry)
    this.stopTimer(entry)
    if (entry.flight === null) this.fire(key, entry)
    this.deps.changed()
  }

  /** The state's value of the key, on every state the page gets. */
  seen(key: string, saved: T): void {
    const before = this.saved.get(key)
    this.saved.set(key, saved)
    const entry = this.entries.get(key)
    if (entry === undefined) return
    if (before === undefined || !this.deps.same(before, saved)) entry.fresh = true
    if (this.confirmed(key, entry)) this.drop(key, entry)
  }

  private fire(key: string, entry: Entry<T>): void {
    const value = entry.want
    entry.flight = { value }
    entry.fresh = false
    void this.deps.send(key, value).then((ok) => {
      if (this.entries.get(key) !== entry) return
      entry.flight = null
      if (!ok) return this.drop(key, entry)
      if (!this.deps.same(entry.want, value)) return this.fire(key, entry)
      if (this.confirmed(key, entry)) return this.drop(key, entry)
      entry.timer = setTimeout(() => {
        if (this.entries.get(key) === entry) this.drop(key, entry)
      }, this.deps.limitMs)
    })
  }

  private confirmed(key: string, entry: Entry<T>): boolean {
    return entry.flight === null && entry.fresh && this.saved.has(key) && this.deps.same(this.saved.get(key) as T, entry.want)
  }

  private drop(key: string, entry: Entry<T>): void {
    this.stopTimer(entry)
    this.entries.delete(key)
    this.deps.changed()
  }

  private stopTimer(entry: Entry<T>): void {
    if (entry.timer !== null) clearTimeout(entry.timer)
    entry.timer = null
  }
}
