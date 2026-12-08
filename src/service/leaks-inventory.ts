import { mergeInventory, type MachineAnswer } from '../leaks/merge.js'
import type { MachineLeaks } from '../machine/services.js'
import type { FileReads } from '../stats/leaks-reader.js'
import type { LeakNorms, LeakServer, LeaksInventory, LeaksQuery } from '../stats/leaks.js'
import { HISTORY_ASK_MS, within } from './task-history.js'

/** A machine of the project's pool; `leaks` `undefined` — off the link. */
export interface InventoryMachine {
  machine: string
  leaks: MachineLeaks | undefined
}

export interface LeaksInventoryDeps {
  /** The hub's own machine first, then the rest of the project's pool. */
  machines: (project: string) => InventoryMachine[]
  /** The norms the project ends up with; `null` — no such project. */
  norms: (project: string) => LeakNorms | null
  /** The period's reads of the files in Tally; `null` — Tally off or failing. */
  reads: (query: LeaksQuery, paths: string[]) => Promise<FileReads[] | null>
  log: (line: string) => void
  /** The project's MCP servers a package brings (BTN-2032); none by default. */
  servers?: (project: string) => Record<string, LeakServer>
  /** `HISTORY_ASK_MS` by default (tests). */
  waitMs?: number
  now?: () => Date
}

/**
 * The Leaks page's findings Even Keel counts itself (BTN-2031): every machine of the project's pool tells its files
 * (`leaks.here`), the hub merges them. One off the link, failing or late is named in `missing`; one without the
 * project's folder is left out. `null` — no such project.
 */
export async function leaksInventory(deps: LeaksInventoryDeps, query: LeaksQuery): Promise<LeaksInventory | null> {
  const norms = deps.norms(query.project)
  if (norms === null) return null
  const waitMs = deps.waitMs ?? HISTORY_ASK_MS
  const pool = deps.machines(query.project)
  const asked = await Promise.all(
    pool.map(async ({ machine, leaks }): Promise<MachineAnswer | 'missing' | null> => {
      if (leaks === undefined) return 'missing'
      try {
        const here = await within(leaks.here(query.project, norms.fileLines), waitMs)
        return here === null ? null : { machine, here }
      } catch (error) {
        deps.log(`leaks: machine ${machine} did not tell its files of ${query.project}: ${error instanceof Error ? error.message : String(error)}`)
        return 'missing'
      }
    }),
  )
  const answers = asked.filter((each): each is MachineAnswer => each !== null && each !== 'missing')
  const missing = pool.filter((_, at) => asked[at] === 'missing').map((each) => each.machine)
  const paths = [...new Set(answers.flatMap((answer) => answer.here.bigFiles.map((file) => file.path)))]
  const reads = await deps.reads(query, paths)
  const merged = mergeInventory({ at: (deps.now ?? (() => new Date()))().toISOString(), norms, answers, missing, reads })
  return { ...merged, servers: deps.servers?.(query.project) ?? {} }
}
