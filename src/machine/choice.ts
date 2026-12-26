import type { TaskRun } from '../sessions/runs.js'

/**
 * Where a task may run (BTN-2512, `docs/machines/pins.md`): a list whose entries are machine
 * ids and systems (`os:windows`). A machine fits when any one entry takes it, so an entry of another kind can join them
 * later. An empty list is "any" said on purpose: a task's own one is stronger than its component's machines.
 */
export type MachineChoice = readonly string[]

export type System = 'windows' | 'linux' | 'macos'

export const SYSTEM_NAMES: Record<System, string> = { windows: 'Windows', linux: 'Linux', macos: 'macOS' }
export const SYSTEMS = Object.keys(SYSTEM_NAMES) as System[]

const PLATFORMS: Record<string, System> = { win32: 'windows', linux: 'linux', darwin: 'macos' }
const PREFIX = 'os:'

/** The system of a `process.platform`; `undefined` — not told, or none a task can ask for. */
export const systemOfPlatform = (platform: string | undefined): System | undefined => (platform === undefined ? undefined : PLATFORMS[platform])

export const systemEntry = (system: System): string => `${PREFIX}${system}`

export const isSystemEntry = (entry: string): boolean => entry.startsWith(PREFIX)

/** The system an entry asks for; `undefined` — the entry is a machine, or a system this version does not know. */
export const systemOfEntry = (entry: string): System | undefined => SYSTEMS.find((system) => systemEntry(system) === entry)

/** The system a person or an agent names, in any case: `Windows`, `macos`, `Mac`. */
export function systemNamed(name: string): System | undefined {
  const wanted = name.trim().toLowerCase()
  return wanted === 'mac' ? 'macos' : SYSTEMS.find((system) => system === wanted)
}

/** By machine, its system; one whose system the hub does not know yet has no key and fits by its id alone. */
export type MachineSystems = Readonly<Record<string, System>>

export function machineSystems(kinds: Readonly<Record<string, { platform?: string }>>): MachineSystems {
  return Object.fromEntries(Object.entries(kinds).flatMap(([machine, { platform }]) => {
    const system = systemOfPlatform(platform)
    return system === undefined ? [] : [[machine, system]]
  }))
}

export function fits(choice: MachineChoice, machine: string, systems: MachineSystems): boolean {
  if (choice.length === 0 || choice.includes(machine)) return true
  const system = systems[machine]
  return system !== undefined && choice.includes(systemEntry(system))
}

/** What a task's sessions may run on and where that comes from: its own choice, else its component's, else any machine. */
export interface PlacedTask {
  choice: MachineChoice
  /** The name of the component the choice is of; `null` — the task's own, or nobody's. */
  from: string | null
  own: boolean
}

export function placeOf(run: Pick<TaskRun, 'machines'> | undefined, task: { component?: string; componentMachines?: MachineChoice } | undefined): PlacedTask {
  if (run?.machines !== undefined) return { choice: run.machines, from: null, own: true }
  const inherited = task?.componentMachines ?? []
  return { choice: inherited, from: inherited.length === 0 ? null : (task?.component ?? null), own: false }
}

/**
 * The entries of a choice as they arrive from the page or the database, trimmed, each once; `null` — not a list of
 * machines, or it asks for a system there is not.
 */
export function choiceOf(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.some((each) => typeof each !== 'string')) return null
  const entries = [...new Set((raw as string[]).map((each) => each.trim()).filter((each) => each !== ''))]
  return entries.some((each) => isSystemEntry(each) && systemOfEntry(each) === undefined) ? null : entries
}

export const sameChoice = (one: MachineChoice, other: MachineChoice): boolean => one.length === other.length && one.every((each) => other.includes(each))
