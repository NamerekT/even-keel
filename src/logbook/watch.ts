import { isLaunch } from '../chain/launches.js'
import type { LaunchEntry } from '../chain/model.js'

/** How long a read without its machine waits for the machine; a session lives no longer on one task. */
export const WATCH_MS = 24 * 60 * 60_000
/** The most reads kept: a session that asks about many sessions keeps its newest. */
export const WATCH_MAX = 200

interface Watched {
  /** The session that made the read. */
  caller: string
  /** The session it read. */
  session: string
  machine: string
  name: string
  at: number
}

export interface LogbookWatchDeps {
  /** Whether the machine's transcript reads are on the link again. */
  online: (machine: string) => boolean
  /** Whether the caller's process lives on as the session that asked: not stopped, not handed over, its task not over. */
  live: (caller: string) => boolean
  now?: () => number
}

export function backText(name: string, session: string): string {
  return `Even Keel: machine ${name} is connected again, and session ${session}'s transcript reads whole now. Read it again only if you still need it.`
}

/**
 * The reads of the logbook that went without their machine (BTN-1782, `docs/sessions/logbook.md`, "A machine off the
 * link"): the session that made one is told once, on a call of its own, that the machine is back. In memory: a restart of
 * the hub forgets them.
 */
export class LogbookWatch {
  private watched: Watched[] = []

  constructor(private readonly deps: LogbookWatchDeps) {}

  watch(caller: string, session: string, machine: string, name: string): void {
    this.watched = this.watched.filter((each) => each.caller !== caller || each.session !== session)
    this.watched.push({ caller, session, machine, name, at: this.now() })
    if (this.watched.length > WATCH_MAX) this.watched = this.watched.slice(-WATCH_MAX)
  }

  /** The notices due to the session making a call now, each given once; the reads of sessions gone are dropped. */
  take(caller: string): string[] {
    if (this.watched.length === 0) return []
    const now = this.now()
    this.watched = this.watched.filter((each) => now - each.at < WATCH_MS && this.deps.live(each.caller))
    const due = this.watched.filter((each) => each.caller === caller && this.deps.online(each.machine))
    if (due.length === 0) return []
    this.watched = this.watched.filter((each) => !due.includes(each))
    return due.map((each) => backText(each.name, each.session))
  }

  /** For tests and the log: the reads still waiting. */
  get size(): number {
    return this.watched.length
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }
}

/** The task's newest session in the launch journal: the one a call with the task in its address comes from. */
export function taskSession(launches: readonly LaunchEntry[], project: string, task: string): string | undefined {
  for (let index = launches.length - 1; index >= 0; index--) {
    const entry = launches[index]!
    if (entry.project === project && entry.task.toUpperCase() === task.toUpperCase() && entry.sessionId !== '' && isLaunch(entry)) return entry.sessionId
  }
  return undefined
}
