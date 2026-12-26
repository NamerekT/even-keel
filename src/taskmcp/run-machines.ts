import { fits, SYSTEM_NAMES, systemEntry, systemNamed, systemOfEntry, type System } from '../machine/choice.js'
import { EditRefused } from '../tracker/editor.js'
import { profileText, type RunPatch, type TaskRun } from '../sessions/runs.js'

/** A machine of a project's pool as the tasks tools name it (BTN-1623). */
export interface PoolMachine {
  id: string
  name: string
  /** Absent — the hub does not know it yet. */
  system?: System
}

/**
 * The patch with its `machines` as a choice (`docs/machines/pins.md`): each given name or id is
 * a machine of the pool, the name in any case, or a system (BTN-2512), a machine called so going first; another is
 * refused with what it may be. The word `any` is the task's own "any machine", kept as an empty list; an empty list given,
 * as `null`, leaves the task to its component: the schema has no null for a list (EKR-162).
 */
export function pinnedPatch(patch: RunPatch, pool: readonly PoolMachine[]): RunPatch {
  if (patch.machines === undefined || patch.machines === null) return patch
  if (patch.machines.length === 0) return { ...patch, machines: null }
  const isAny = (given: string) => given.trim().toLowerCase() === 'any' && !pool.some((each) => each.name.toLowerCase() === 'any')
  if (patch.machines.every(isAny)) return { ...patch, machines: [] }
  const entries = patch.machines.map((given) => {
    const entry = entryNamed(given, pool)
    if (entry !== undefined) return entry
    const names = pool.map((each) => each.name).join(', ')
    throw new EditRefused(`"${given.trim()}" is no machine of the project's pool${names === '' ? '' : ` (${names})`} and no system (${Object.values(SYSTEM_NAMES).join(', ')})`)
  })
  return { ...patch, machines: [...new Set(entries)] }
}

/** The entry of a choice an agent names: a machine by its id or its name in any case, else a system; `undefined` — neither. */
export function entryNamed(given: string, pool: readonly PoolMachine[]): string | undefined {
  const wanted = given.trim()
  const found = pool.find((each) => each.id === wanted) ?? pool.find((each) => each.name.toLowerCase() === wanted.toLowerCase())
  if (found !== undefined) return found.id
  const system = systemNamed(wanted)
  return system === undefined ? undefined : systemEntry(system)
}

/** An entry of a choice in words: a system as `any Windows`, a machine by its name in the pool. */
export function entryText(entry: string, pool: readonly PoolMachine[]): string {
  const system = systemOfEntry(entry)
  return system === undefined ? (pool.find((each) => each.id === entry)?.name ?? entry) : `any ${SYSTEM_NAMES[system]}`
}

const machineText = ({ name, system }: PoolMachine): string => (system === undefined ? name : `${name} (${SYSTEM_NAMES[system]})`)

/** The session's machine and the others that take the project's tasks, for `withMachine`; no others — the machine is not of them. */
export function machinesAround(here: string, pool: readonly PoolMachine[]): { here: string; others: string[] } {
  const own = pool.find(({ id }) => id === here)
  return own === undefined ? { here, others: [] } : { here: machineText(own), others: pool.filter((each) => each !== own).map(machineText) }
}

/** The warning of a run no machine of the pool fits: the task waits for one; `null` — some fits, or the pool is not known. */
export function noMachineLine(run: TaskRun | null, pool: readonly PoolMachine[]): string | null {
  const choice = run?.machines ?? []
  const systems = Object.fromEntries(pool.flatMap(({ id, system }) => (system === undefined ? [] : [[id, system]])))
  if (pool.length === 0 || pool.some(({ id }) => fits(choice, id, systems))) return null
  const wanted = choice.flatMap((entry) => systemOfEntry(entry) ?? []).map((system) => SYSTEM_NAMES[system])
  return `warning: no ${wanted.length === 0 ? 'such' : wanted.join(' or ')} machine in the project's pool: the task waits for one`
}

/**
 * The line of the project's machines with their systems, for a session that files tasks (BTN-2512); `null` — they are
 * all of one system, and there is nothing to choose.
 */
export function machinesLine(pool: readonly PoolMachine[]): string | null {
  if (new Set(pool.flatMap(({ system }) => system ?? [])).size < 2) return null
  return `machines: ${pool.map(machineText).join(', ')}`
}

/** How many of the nearest models a warning names. */
const NEAREST_SHOWN = 5

/**
 * The warning of a write whose run model, its own or its profile's, the provider's account does not have (BTN-2042): the
 * task is kept as written, and the agent fixes the model with one short call instead of resending the whole batch.
 */
export function missingModelLine(key: string, { provider, model }: Pick<TaskRun, 'provider' | 'model'>, nearest: readonly string[], named = false): string {
  const agent = profileText({ provider, model: null, effort: null })
  // A named profile is other tasks' too: the fix gives this one its own fields.
  const fix = nearest.length === 0 ? '' : `; fix: task_update("${key}", run: {${named ? `provider: "${provider}", ` : ''}model: "${nearest[0]}"})`
  return `warning: the ${agent} account of the project has no model ${model}, nearest: ${nearest.slice(0, NEAREST_SHOWN).join(', ') || 'none listed'}${fix}`
}

/** The names a run's line shows in place of the ids; one the hub no longer has stays an id. */
export interface RunNames {
  machine(id: string): string
  profile(id: string): string
}

/** The run in a line of the card's head: its profile or its own fields, its account and the machines it is pinned to. */
export function runLine(run: TaskRun, names: RunNames): string {
  // A change kept before BTN-2104 has only a provider, a model, an effort and the machines.
  const { profile = null, account = null, window = null, prompt = null, machines } = run as Partial<TaskRun>
  const entryName = (entry: string) => {
    const system = systemOfEntry(entry)
    return system === undefined ? names.machine(entry) : `any ${SYSTEM_NAMES[system]}`
  }
  const own = [profileText(run), ...(window === null ? [] : [`window ${window}`]), ...(prompt === null ? [] : ['own prompt'])]
  const parts = [
    ...(profile === null ? own : [`profile "${names.profile(profile)}"`]),
    ...(account === null ? [] : [`account ${account.key}`]),
    ...(machines === undefined ? [] : [`machines ${machines.length === 0 ? 'any' : machines.map(entryName).join(', ')}`]),
  ]
  return parts.filter((part) => part !== '').join(' · ')
}
