import { fits, isSystemEntry, machineSystems, placeOf, SYSTEM_NAMES, SYSTEMS, systemEntry, systemOfEntry, type MachineChoice, type MachineSystems, type PlacedTask, type System } from '../../src/machine/choice.js'
import type { EvenKeelState, PinWait, ProjectTask } from '../../src/state.js'
import { isOpen } from '../../src/tracker/model.js'
import { t } from './i18n/index.js'

/** How many machines a picker shows before "N more"; the ticked ones stand there always. */
export const MACHINES_SHOWN = 5

type Placing = Partial<Pick<EvenKeelState, 'runs' | 'tasks'>>

/** By the state's list of tasks, those with their component's machines: a chain asks for each of its tasks. */
const placed = new WeakMap<readonly ProjectTask[], ReadonlyMap<string, ProjectTask>>()

function placedTasks(tasks: readonly ProjectTask[]): ReadonlyMap<string, ProjectTask> {
  const known = placed.get(tasks)
  if (known !== undefined) return known
  const found = new Map(tasks.filter((task) => task.componentMachines !== undefined).map((task) => [task.id, task]))
  placed.set(tasks, found)
  return found
}

/** Where the task may run by its own choice, else its component's (BTN-2512, `placeOf`). */
export function taskPlace(state: Placing, project: string, task: string): PlacedTask {
  return placeOf(state.runs?.[project]?.[task], state.tasks === undefined ? undefined : placedTasks(state.tasks).get(task))
}

export const systemsOf = (state: Partial<Pick<EvenKeelState, 'machineKinds'>>): MachineSystems => machineSystems(state.machineKinds ?? {})

/** An entry of a choice as a person reads it: a machine's name, or "any Windows". */
export function entryName(state: Pick<EvenKeelState, 'machineNames'>, entry: string): string {
  const system = systemOfEntry(entry)
  return system === undefined ? (state.machineNames?.[entry] ?? entry) : t.machines.choice.anySystem(SYSTEM_NAMES[system])
}

/** What a task waits for by name (`ChainBlock.pinWait`): its machines, or the systems alone where the project has none of them. */
export const waitNames = (state: Pick<EvenKeelState, 'machineNames'>, why: PinWait, choice: MachineChoice): string[] =>
  why === 'none' ? SYSTEMS.filter((system) => choice.includes(systemEntry(system))).map((system) => SYSTEM_NAMES[system]) : choice.map((entry) => entryName(state, entry))

/**
 * Whether the machine may take the task by where it runs (BTN-1623). A started one goes on where it is, whatever its
 * component says since: its sessions tell the machine.
 */
export function placedOn(state: Placing & Partial<Pick<EvenKeelState, 'machineKinds' | 'taskSessions'>>, project: string, task: string, machine: string): boolean {
  const { choice, own } = taskPlace(state, project, task)
  if (!own && (state.taskSessions?.[task]?.length ?? 0) > 0) return true
  return choice.length === 0 || fits(choice, machine, systemsOf(state))
}

/** The machines of the project, turned on or off. */
export const listedMachines = (state: Pick<EvenKeelState, 'projectMachines' | 'pools'>, project: string): string[] => state.projectMachines?.[project] ?? state.pools?.[project] ?? []

/**
 * What a change of a component's machines does to its open tasks: how many follow it and how many keep a choice of
 * their own. A started one stays where it is and is in neither.
 */
export function followers(state: Pick<EvenKeelState, 'tasks' | 'runs' | 'taskSessions'>, project: string, component: string): { follow: number; keep: number } {
  const open = state.tasks.filter((task) => task.project === project && task.component === component && isOpen(task.status))
  const keep = open.filter((task) => state.runs[project]?.[task.id]?.machines !== undefined)
  return { follow: open.filter((task) => !keep.includes(task) && (state.taskSessions[task.id]?.length ?? 0) === 0).length, keep: keep.length }
}

export interface PickerRow {
  id: string
  ticked: boolean
}

export interface Picker {
  /** The systems of the project's machines, and those asked for. */
  systems: System[]
  machines: PickerRow[]
  /** The systems asked for in words, where no machine of the project fits. */
  missing: string | null
}

/** What a picker shows for a choice: `listed` — the machines of the project, `extra` — those of the choice it began with. */
export function pickerOf(choice: MachineChoice, listed: readonly string[], systems: MachineSystems, extra: MachineChoice = []): Picker {
  const machines = [...new Set([...listed, ...[...extra, ...choice].filter((entry) => !isSystemEntry(entry))])]
  const asked = SYSTEMS.filter((system) => choice.includes(systemEntry(system)))
  return {
    systems: SYSTEMS.filter((system) => asked.includes(system) || listed.some((id) => systems[id] === system)),
    machines: machines.map((id) => ({ id, ticked: choice.length > 0 && fits(choice, id, systems) })),
    missing: missingSystems(choice, listed, systems),
  }
}

/** "Windows or Linux" where a choice asks for a system and no machine of the project fits it; `null` — one does, or it asks for none. */
export function missingSystems(choice: MachineChoice, listed: readonly string[], systems: MachineSystems): string | null {
  const asked = SYSTEMS.filter((system) => choice.includes(systemEntry(system)))
  return asked.length === 0 || listed.some((id) => fits(choice, id, systems)) ? null : systemWords(asked)
}

export const systemWords = (systems: readonly System[]): string => systems.map((system) => SYSTEM_NAMES[system]).join(t.machines.choice.or)

/** A choice of all the systems is "any", the machines named beside them too (BTN-2610). */
export const anyForAll = (choice: MachineChoice): MachineChoice => (SYSTEMS.every((system) => choice.includes(systemEntry(system))) ? [] : choice)

/** The choice after a system is pressed: it takes over its machines ticked by name. */
export function withSystem(choice: MachineChoice, system: System, systems: MachineSystems): string[] {
  const entry = systemEntry(system)
  return [...anyForAll(choice.includes(entry) ? choice.filter((each) => each !== entry) : [...choice.filter((each) => systems[each] !== system), entry])]
}

/** The choice after a machine is ticked or unticked: unticked under its system, the system gives way to its other machines by name. */
export function withMachine(choice: MachineChoice, machine: string, machines: readonly string[], systems: MachineSystems): string[] {
  const rest = choice.filter((each) => each !== machine)
  const system = systems[machine]
  if (system === undefined || !choice.includes(systemEntry(system))) return rest.length < choice.length ? rest : [...rest, machine]
  return [...rest.filter((each) => each !== systemEntry(system)), ...machines.filter((id) => id !== machine && systems[id] === system && !rest.includes(id))]
}
