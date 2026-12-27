import { isActive } from '../chain/rules.js'
import { isSystemEntry, SYSTEM_NAMES, SYSTEMS, type MachineChoice, type System } from '../machine/choice.js'
import { componentMachinesOf, type ComponentPlan } from './components.js'
import type { PlannedTask } from './fields.js'
import { missingSystem, pinnedPatch, type PoolMachine } from './run-machines.js'
import type { TrackerTerms } from './vocabulary.js'

// Where the tasks a session files or changes may run, against the machines of the project (BTN-2608).

const waits = (missing: string) => `warning: ${missing}: the task waits for one`

/** The warning of a choice no machine of the pool fits; `null` — some does, or the pool is not known. */
export function waitsLine(choice: MachineChoice, pool: readonly PoolMachine[]): string | null {
  const missing = missingSystem(choice, pool)
  return missing === null ? null : waits(missing)
}

/**
 * The status of a new task no machine of the project fits: one before the chain, unless the call named one (`named`).
 * A machine turned off or out of the link is in the pool and counts; while the system of some machine is not known, a
 * task that asks for a system stays.
 */
function placedStatus(choice: MachineChoice, named: string | null, terms: TrackerTerms, pool: readonly PoolMachine[]): { status: string | null; note: string | null } {
  const missing = missingSystem(choice, pool)
  if (missing === null) return { status: named, note: null }
  const unsure = choice.some(isSystemEntry) && pool.some(({ system }) => system === undefined)
  if (named !== null || unsure) return { status: named, note: waits(missing) }
  const before = terms.known?.statuses.find((status) => status.category === 'UnStarted' && !isActive(terms.rules, status))
  if (before === undefined) return { status: null, note: `${waits(missing)} (no status before the chain here: it has the default one)` }
  return { status: before.name, note: `${missing}: put in ${before.name}, a person moves it on once there is one` }
}

export interface Place {
  /** Neither the task nor its component names machines. */
  free: boolean
  note: string | null
}

/** Places each new task of a batch by its own machines, else its component's, and writes the status into its draft. */
export function placeNew(planned: readonly PlannedTask[], terms: TrackerTerms, pool: readonly PoolMachine[], made: ComponentPlan | null): Place[] {
  return planned.map(({ run, draft }) => {
    const given = run?.machines
    const own = given === undefined ? undefined : (pinnedPatch({ machines: given }, pool).machines ?? undefined)
    const choice = own ?? componentMachinesOf(terms, draft.component, made)
    const { status, note } = placedStatus(choice, draft.status, terms, pool)
    draft.status = status
    return { free: own === undefined && choice.length === 0, note }
  })
}

const word = (name: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${name}(?![\\p{L}\\p{N}_])`, flags)

// "windows" in lower case is mostly the panes of an interface.
const IN_TITLE: Record<System, RegExp> = { windows: word('Windows', 'u'), linux: word('Linux', 'iu'), macos: word('macOS', 'iu') }

/**
 * The line of the new tasks without machines whose title names a system while the project has a machine of another one;
 * `null` — none. Titles only: descriptions mention systems too often.
 */
export function anywhereLine(tasks: readonly { id: string; title: string }[], pool: readonly PoolMachine[]): string | null {
  const named = tasks.flatMap(({ id, title }) => {
    const systems = SYSTEMS.filter((system) => IN_TITLE[system].test(title))
    const elsewhere = systems.length > 0 && pool.some(({ system }) => system !== undefined && !systems.includes(system))
    return elsewhere ? [`${id} (${systems.map((system) => SYSTEM_NAMES[system]).join(', ')})`] : []
  })
  if (named.length === 0) return null
  return `may go to any machine though the title names a system: ${named.join(', ')}. To keep it there: task_update(<key>, run: {machines: ["<system>"]})`
}
