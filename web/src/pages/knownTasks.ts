/** How long a key found to name no task stays so before it is asked again: a task may be created meanwhile. */
export const MISSING_MS = 5 * 60_000

export interface KnownTasks {
  has(task: string): boolean
  /** Asks for the keys not known, not missing and not being asked yet: the calls until the next timer tick go as one batch. */
  want(tasks: Iterable<string>): void
  /** Called once an answer changed what `has` says. */
  subscribe(listener: () => void): () => void
}

/**
 * The keys of chats that name a task (BTN-2027), kept for the page's life. The service checks a batch with one request
 * to each tracker; the page sends it one batch a render, never a request a key.
 */
export function knownTasks(ask: (tasks: string[]) => Promise<string[]>, now: () => number = Date.now): KnownTasks {
  const known = new Set<string>()
  const missing = new Map<string, number>()
  const asking = new Set<string>()
  const listeners = new Set<() => void>()
  let queued: string[] = []
  let scheduled = false

  const flush = () => {
    const batch = queued
    queued = []
    scheduled = false
    const answered = (found: readonly string[]) => {
      const at = now()
      for (const task of found) known.add(task)
      for (const task of batch) {
        asking.delete(task)
        if (!known.has(task)) missing.set(task, at)
      }
      if (found.length > 0) for (const listener of listeners) listener()
    }
    ask(batch).then(answered, () => answered([]))
  }

  return {
    has: (task) => known.has(task),
    want(tasks) {
      const at = now()
      for (const task of tasks) {
        if (known.has(task) || asking.has(task)) continue
        const missed = missing.get(task)
        if (missed !== undefined && at - missed < MISSING_MS) continue
        asking.add(task)
        queued.push(task)
      }
      if (queued.length > 0 && !scheduled) {
        scheduled = true
        setTimeout(flush, 0)
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
