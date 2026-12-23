/** Sessions and chats remembered at most: older ones are long gone. */
const KEEP = 500

/** What a live session works with. */
export interface Started {
  project: string
  /** The task, or the project chat's id. */
  task: string
  names: readonly string[]
  /** Packages of `names` whose servers did not connect when the set changed in the live session. */
  failed?: readonly string[]
}

/** As `machine_state` keeps it, the oldest first. */
export interface KeptSets {
  sessions: [string, Started][]
  chats: [string, Record<string, boolean>][]
}

/**
 * The packages each task session or project chat session works with, by its id: those of its last start or resume, then
 * those changed in it while it lives (BTN-2319), and each chat's own choice over its project's set. The task's pin is no
 * record of it: a keep-warm ping takes the current set too and moves the pin. Kept over a restart of the machine by `save`.
 */
export class StartedPackages {
  private readonly sets: Map<string, Started>
  private readonly chats: Map<string, Record<string, boolean>>

  constructor(
    kept?: KeptSets,
    private readonly save: (kept: KeptSets) => void = () => {},
  ) {
    this.sets = new Map(kept?.sessions)
    this.chats = new Map(kept?.chats)
  }

  record(sessionId: string, project: string, task: string, names: readonly string[], failed: readonly string[] = []): void {
    putLast(this.sets, sessionId, { project, task, names: [...names], ...(failed.length > 0 && { failed: [...failed] }) })
    this.keep()
  }

  /** The chat's own choice of packages. Before its session starts: the CLI asks for its servers while the launch still runs. */
  choose(chat: string, own: Record<string, boolean>): void {
    if (JSON.stringify(this.chats.get(chat)) === JSON.stringify(own)) return
    putLast(this.chats, chat, { ...own })
    this.keep()
  }

  of(sessionId: string): Started | undefined {
    return this.sets.get(sessionId)
  }

  /** `undefined` — a task, or a chat that no session was started for here. */
  ownOf(holder: string): Record<string, boolean> | undefined {
    return this.chats.get(holder)
  }

  private keep(): void {
    this.save({ sessions: [...this.sets], chats: [...this.chats] })
  }
}

function putLast<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key)
  map.set(key, value)
  if (map.size > KEEP) map.delete(map.keys().next().value!)
}
