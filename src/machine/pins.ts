import { laneMachine, laneOf, projectOn } from '../chain/lanes.js'
import type { ChainMachines, ChainState } from '../chain/model.js'
import type { PinWait } from '../state.js'
import { fits, isSystemEntry, type MachineChoice, type MachineSystems } from './choice.js'

/** The machines that take the project's tasks: the pool's turned on and not revoked, the own one of a project with none. */
export function pinnable(pool: readonly string[], live: readonly string[], own: string): string[] {
  const pinned = pool.filter((id) => live.includes(id))
  return pinned.length > 0 ? pinned : [own]
}

/**
 * The machines a task of the project may be pinned to and a chat started on (BTN-2424): every one of its list, turned on
 * or off, not revoked; the own one too while it runs the tasks because none is turned on.
 */
export function projectMachines(listed: readonly string[], pool: readonly string[], live: readonly string[], own: string): string[] {
  const all = listed.filter((id) => live.includes(id))
  return [...pinnable(pool, live, own).filter((id) => !all.includes(id)), ...all]
}

/** Where a pinned task may run; `inherited` — its component says so, not the task (BTN-2512). */
export interface Pin {
  choice: MachineChoice
  inherited: boolean
}

/**
 * What each pinned task of the project waits for, by task (`docs/machines/pins.md`); a task that
 * waits for no machine of its choice is not there. A machine off the choice holding it is told even while it runs there,
 * unless the choice is the component's: a task started before it stays where it is, and nobody has to act on that.
 */
export function pinWaits(project: string, pins: Record<string, Pin>, state: ChainState, machines: ChainMachines, systems: MachineSystems = {}): Record<string, PinWait> {
  const online = new Map(machines.list().map(({ id, capacity }) => [id, capacity]))
  const busy = (id: string) => projectOn(state, machines, project, id) || state.active.filter((chain) => laneMachine(chain, machines) === id).length >= online.get(id)!
  const listed = (id: string) => (machines.gone?.(id) === true ? undefined : machines.listed === undefined ? (machines.serves(project, id) ? 'on' : undefined) : machines.listed(project, id))
  const waits: Record<string, PinWait> = {}
  for (const [task, { choice, inherited }] of Object.entries(pins)) {
    if (choice.length === 0) continue
    const held = machines.holder(project, task)
    const off = held !== undefined && !fits(choice, held, systems)
    if (off && !inherited) {
      waits[task] = 'elsewhere'
      continue
    }
    if (laneOf(state, project, task) !== undefined || (off && machines.launched?.(project, task, held) !== false)) continue
    // The chain lets it go from a machine it never launched on (BTN-2120).
    const holder = off ? undefined : held
    const list = [...new Set([...choice.filter((entry) => !isSystemEntry(entry)), ...Object.keys(systems).filter((id) => fits(choice, id, systems))])]
    // A task stays with the machine holding it while that one is away (BTN-1270).
    const left = holder === undefined ? list : [holder]
    const candidates = left.filter((id) => listed(id) === 'on')
    if (candidates.length === 0) waits[task] = left.some((id) => listed(id) === 'off') ? 'off' : holder !== undefined ? 'offline' : choice.some(isSystemEntry) ? 'none' : 'gone'
    else if (!candidates.some((id) => online.has(id))) waits[task] = 'offline'
    else if (candidates.every((id) => !online.has(id) || busy(id))) waits[task] = 'busy'
  }
  return waits
}
