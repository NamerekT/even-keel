import type { LeakFile, LeakFileAsk, LeakGrowth } from '../leaks/file-model.js'
import type { MachineLeaks } from '../machine/services.js'
import { fail } from '../notice/notice.js'
import type { LeakNorms } from '../stats/leaks.js'
import type { InventoryMachine } from './leaks-inventory.js'
import { HISTORY_ASK_MS, within } from './task-history.js'

/** A month of a file's commits is read slower than the file. */
export const GROWTH_ASK_MS = 20_000
/** The titles are a nicety: the commits' own subjects stand in for them. */
const TITLES_MS = 3_000

export interface LeaksFileDeps {
  /** The hub's own machine first, then the rest of the project's pool. */
  machines: (project: string) => InventoryMachine[]
  /** `null` — no such project. */
  norms: (project: string) => LeakNorms | null
  machineName: (machine: string) => Promise<string>
  /** The prefixes of the tasks Even Keel knows: a commit's message names a task by one of them. */
  prefixes: () => string[]
  titles: (tasks: string[]) => Promise<Map<string, string | null>>
  log: (line: string) => void
  /** Tests. */
  waitMs?: number
}

export interface LeaksFileQuery {
  project: string
  /** The machine the finding names the file on; `null` — any that has the project. */
  machine: string | null
  ask: LeakFileAsk
}

/** A file of a finding (BTN-2523, `leaks.file`), from the machine that has it. `null` — no such project. */
export async function leaksFile(deps: LeaksFileDeps, query: LeaksFileQuery, line: number): Promise<LeakFile | null> {
  const norms = deps.norms(query.project)
  if (norms === null) return null
  return asked(deps, query, HISTORY_ASK_MS, (leaks) => leaks.file(query.project, query.ask, line, norms.fileLines))
}

/** How a file of a finding grew (`leaks.growth`), its tasks by their titles in the tracker. `null` — no such project. */
export async function leaksGrowth(deps: LeaksFileDeps, query: LeaksFileQuery): Promise<LeakGrowth | null> {
  if (deps.norms(query.project) === null) return null
  const growth = await asked(deps, query, GROWTH_ASK_MS, (leaks) => leaks.growth(query.project, query.ask, deps.prefixes()))
  if (growth.state !== 'ok') return growth
  const keys = growth.by.flatMap((each) => (each.task === null ? [] : [each.task]))
  if (keys.length === 0) return growth
  const titles = await within(deps.titles(keys), deps.waitMs ?? TITLES_MS).catch(() => new Map<string, string | null>())
  return { ...growth, by: growth.by.map((each) => ({ ...each, title: (each.task === null ? null : titles.get(each.task)) ?? each.title })) }
}

/**
 * The first machine's answer that has the file: the machine named, else each of the pool in turn. One without the
 * project's folder or the file is passed by; none left with it, a machine that did not answer is the failure.
 */
async function asked<T extends { state: string }>(deps: LeaksFileDeps, { project, machine, ask }: LeaksFileQuery, waitMs: number, call: (leaks: MachineLeaks) => Promise<T | null>): Promise<T | { state: 'gone' }> {
  const pool = deps.machines(project).filter((each) => machine === null || each.machine === machine)
  let silent: string | null = null
  for (const each of pool) {
    if (each.leaks === undefined) {
      silent ??= each.machine
      continue
    }
    try {
      const answer = await within(call(each.leaks), deps.waitMs ?? waitMs)
      if (answer !== null && answer.state !== 'gone') return answer
    } catch (error) {
      deps.log(`leaks: machine ${each.machine} did not give the file ${JSON.stringify(ask)} of ${project}: ${error instanceof Error ? error.message : String(error)}`)
      silent ??= each.machine
    }
  }
  if (silent !== null) throw fail('leaks.fileSilent', { machine: await deps.machineName(silent) })
  return { state: 'gone' }
}
