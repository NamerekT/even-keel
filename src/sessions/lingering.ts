import { isLive, type AgentEntry } from './agents.js'

/** A kept session whose stop timed out in its folder's queue (EKR-99): tried again until `until`, then a warning of the project. */
export interface StopRetry {
  project: string
  until: number
}

/** A worktree folder git unregistered and left while a process still held it: a kept session (EKR-99), a stopped one's (BTN-870). */
export interface LeftFolder {
  project: string
  task: string
  repo: string
  path: string
  until: number
}

/** Where the left folders outlive a restart (BTN-925): the state database's `left_folders`, written behind. */
export interface LeftFolderStore {
  save(folder: LeftFolder): void
  drop(path: string): void
}

interface Kept {
  task: string
  project?: string
  retry?: StopRetry
  /** A session the monitor has not listed yet (BTN-1880): waited for until this time, then forgotten (`lapsed`). */
  unlisted?: number
}

/**
 * The sessions a cleanup after Done left running (BTN-616): found mid-turn, whose stop timed out (EKR-99), or not listed
 * by the monitor yet (BTN-1880). Nothing
 * else stops them once their task has left the chain, and a Codex session would rest as `waiting` for good. Each is
 * stopped once its turn ends (exception 4 of invariant 1), and the worktree folder it held is removed after it. The
 * sessions are in memory: a restart loses them, as it loses the cleanup that kept them. The left folders are saved
 * (BTN-925) and come back after a restart once the monitor has read the sessions (`wake`).
 */
export class Lingering {
  /** By session id. */
  private readonly sessions = new Map<string, Kept>()
  private readonly folders = new Map<string, LeftFolder>()
  /** The folders a previous run left, held back until the first read of the sessions (BTN-646). */
  private asleep: LeftFolder[] = []
  private store: LeftFolderStore | undefined
  private running = false

  restore(folders: LeftFolder[], store: LeftFolderStore): void {
    this.asleep = folders
    this.store = store
  }

  wake(): void {
    for (const folder of this.asleep) if (!this.folders.has(folder.path)) this.folders.set(folder.path, folder)
    this.asleep = []
  }

  keep(task: string, sessionId: string, retry?: StopRetry, project?: string): void {
    this.sessions.set(sessionId, { task, ...(retry === undefined ? {} : { retry }), ...(project === undefined ? {} : { project }) })
  }

  /**
   * A session the launch log gives the task but the monitor has not listed yet (BTN-1880): stopped as a kept one once
   * listed and not mid-turn; never listed by `until`, it is given by `lapsed`. A session kept already stays as it is.
   */
  expect(task: string, sessionId: string, project: string, until: number): void {
    if (!this.sessions.has(sessionId)) this.sessions.set(sessionId, { task, project, unlisted: until })
  }

  /** The sessions `expect` waited for that the monitor still has not listed by their time, forgotten as they are given. */
  lapsed(agents: AgentEntry[], now: number): { task: string; sessionId: string; project: string }[] {
    const lapsed: { task: string; sessionId: string; project: string }[] = []
    for (const [sessionId, kept] of this.sessions) {
      if (kept.unlisted === undefined || now < kept.unlisted || agents.some((each) => each.sessionId === sessionId)) continue
      this.sessions.delete(sessionId)
      lapsed.push({ task: kept.task, sessionId, project: kept.project! })
    }
    return lapsed
  }

  leave(folder: LeftFolder): void {
    this.folders.set(folder.path, folder)
    this.store?.save(folder)
  }

  /** A folder given by `dueFolders` and still held within its wait: tried again, its saved row as it is. */
  again(folder: LeftFolder): void {
    this.folders.set(folder.path, folder)
  }

  /** A folder given by `dueFolders` is removed or warned about: its saved row goes. */
  settle(folder: LeftFolder): void {
    this.store?.drop(folder.path)
  }

  /**
   * The kept sessions whose turn has ended, to stop now, forgotten as they are given; a session gone meanwhile is
   * forgotten too. One still waited for by `expect` and not listed yet is left to wait.
   */
  due(agents: AgentEntry[], busy: (agent: AgentEntry) => boolean): (Kept & { agent: AgentEntry })[] {
    const due: (Kept & { agent: AgentEntry })[] = []
    for (const [sessionId, kept] of this.sessions) {
      const agent = agents.find((each) => each.sessionId === sessionId)
      if (agent === undefined && kept.unlisted !== undefined) continue
      delete kept.unlisted
      if (agent !== undefined && isLive(agent) && busy(agent)) continue
      this.sessions.delete(sessionId)
      if (agent !== undefined && isLive(agent)) due.push({ ...kept, agent })
    }
    return due
  }

  /** Whether a session of the project's task is still kept, to be stopped later. */
  holds(project: string, task: string): boolean {
    return [...this.sessions.values()].some((kept) => kept.task === task && (kept.project ?? kept.retry?.project) === project)
  }

  /** The left folders to try now, forgotten as they are given (a still held one is left again): no session of their task is kept any more, or their wait is over. */
  dueFolders(now: number): LeftFolder[] {
    const held = new Set([...this.sessions.values()].map((kept) => kept.task))
    const due = [...this.folders.values()].filter((folder) => !held.has(folder.task) || now >= folder.until)
    for (const folder of due) this.folders.delete(folder.path)
    return due
  }

  /** Runs `work` unless the previous run is under way: otherwise a tick would remove a folder while the previous one still stops its session. */
  async alone(work: () => Promise<void>): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      await work()
    } finally {
      this.running = false
    }
  }
}
