import type { PackagesChange } from '../state.js'

/** Sessions remembered at most: older ones are long gone, and a restart forgets them all anyway. */
const KEEP = 500

interface Started {
  project: string
  task: string
  names: readonly string[]
}

/**
 * The packages each task session started or was resumed with (BTN-2041), by its id, in this process's memory. The task's
 * pin is no record of it: a keep-warm ping takes the current set too and moves the pin, while the live session keeps
 * the set it started with.
 */
export class StartedPackages {
  private readonly sets = new Map<string, Started>()

  record(sessionId: string, project: string, task: string, names: readonly string[]): void {
    this.sets.delete(sessionId)
    this.sets.set(sessionId, { project, task, names: [...names] })
    if (this.sets.size > KEEP) this.sets.delete(this.sets.keys().next().value!)
  }

  of(sessionId: string): Started | undefined {
    return this.sets.get(sessionId)
  }
}

export interface ChangedDeps {
  started: StartedPackages
  /** The task the launch journal names the session's, for a session started before this process. */
  runOf: (sessionId: string) => { project: string; task: string } | undefined
  /** The names of the packages a start of the task would get now. */
  current: (project: string, task: string) => readonly string[]
  /** The names of the packages the task's pin holds: the set its last start got. */
  pinned: (project: string, task: string) => readonly string[]
}

/**
 * How the project's packages differ from those the session started with; `undefined` — they do not, or the session is
 * none of a task's here. After a restart the task's pin stands in for the record, as for the mail (BTN-1506).
 */
export function changedPackages(deps: ChangedDeps, sessionId: string): PackagesChange | undefined {
  const known = deps.started.of(sessionId)
  if (known !== undefined) return packagesChange(known.names, deps.current(known.project, known.task))
  const run = deps.runOf(sessionId)
  return run === undefined ? undefined : packagesChange(deps.pinned(run.project, run.task), deps.current(run.project, run.task))
}

/** Only the names count: a new install of the same package is no change, the task keeps its pin. */
export function packagesChange(started: readonly string[], now: readonly string[]): PackagesChange | undefined {
  const added = now.filter((name) => !started.includes(name)).sort()
  const removed = started.filter((name) => !now.includes(name)).sort()
  return added.length + removed.length === 0 ? undefined : { added, removed }
}
