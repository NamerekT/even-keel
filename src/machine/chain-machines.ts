import type { ChainMachines } from '../chain/model.js'
import { fits, type MachineChoice, type MachineSystems } from './choice.js'

export interface ChainMachineDeps {
  own: () => string
  /** The own machine's capacity: the `parallel` setting. */
  parallel: () => number
  /** The machines elsewhere that take tasks now — online, their sessions read — with their capacity. */
  peers: () => Array<{ id: string; capacity: number }>
  /** The machines of the project's pool, turned on; empty — the project has none named, so the own one runs it. */
  pool: (project: string) => readonly string[]
  /** Every machine of the project's list, turned on or off, not revoked (`MachineNetwork.listedOf`). */
  listed?: (project: string) => readonly string[]
  /** The project's `width`. */
  width: (project: string) => number
  componentLanes?: ChainMachines['componentLanes']
  machineOf: (project: string, task: string) => string | undefined
  /** The task launched on the machine (BTN-1974): only then a pin set later leaves it there (BTN-2120); absent — every held one did. */
  launched?: (project: string, task: string, machine: string) => boolean
  revoked: (machine: string) => boolean
  /** The machine elsewhere is on the link now. */
  connected?: (machine: string) => boolean
  /** The machine elsewhere moves to the hub's build (`MachineUpdates.updating`, BTN-1925). */
  updating?: (machine: string) => boolean
  /** The agent the task's sessions run on there: its run's, else by the machine's two levels and the project (`runSettings`). */
  agentOf: (project: string, task: string, machine: string) => string
  /** The agents the machine has an account folder of; `undefined` — not known yet. */
  agents: (machine: string) => readonly string[] | undefined
  /**
   * The machine said it cannot run the task's choice (`cannotRun`): no folder of its account (BTN-1311), or a profile and
   * an account of different agents (BTN-2106); absent — every machine can.
   */
  lacks?: (project: string, task: string, machine: string) => boolean
  /** The machines and systems the task's run or its component keeps it to (BTN-1623, BTN-2512, `placeOf`); `undefined` or empty — any machine of the pool. */
  pinned?: (project: string, task: string) => MachineChoice | undefined
  /** The systems of the hub's machines; absent — none is known. */
  systems?: () => MachineSystems
  /** The machine the task was moved off by hand (BTN-1270); `undefined` — it was not moved. */
  movedFrom?: (project: string, task: string) => string | undefined
  bind: (project: string, task: string, machine: string) => void
  unbind?: ChainMachines['unbind']
  switchOnLimit?: ChainMachines['switchOnLimit']
  hasLimit?: ChainMachines['hasLimit']
  limitMoved?: ChainMachines['limitMoved']
  /** The machine's folder of the project stands off its main branch (BTN-1567): it takes none of the project's tasks. */
  held?: (project: string, machine: string) => boolean
}

/**
 * The hub's machines as the chain's lanes see them (BTN-993, `docs/machines/pool.md`, "The pool"): the own machine first,
 * with `parallel` places, then each machine elsewhere online with its capacity. A machine runs a task when it has an
 * account of the task's agent and can run the choice its own levels give the task (BTN-1311, BTN-2106), or when no
 * machine of the project's pool can: the chain then takes the task and pauses with the reason, on no other account. A task stays with
 * its machine while that one is away or revoked (BTN-1270), and a task moved off a machine by hand never goes back to it.
 * A task pinned to machines (BTN-1623) runs on none off its list, which it waits for while they are away or busy;
 * the machine it launched on keeps it, one that only holds it does not (BTN-2120).
 * A machine whose folder of the project stands off the project's main branch does not serve it until it is back (BTN-1567).
 */
export function chainMachines(deps: ChainMachineDeps): ChainMachines {
  const turnedOn = (project: string, machine: string): boolean => {
    const pool = deps.pool(project)
    return pool.length === 0 ? machine === deps.own() : pool.includes(machine)
  }
  const serves = (project: string, machine: string): boolean =>
    turnedOn(project, machine) && (deps.pool(project).length === 0 || deps.held?.(project, machine) !== true)
  const list = () => [{ id: deps.own(), capacity: deps.parallel() }, ...deps.peers()]
  return {
    own: deps.own,
    list,
    serves,
    ...(deps.listed === undefined ? {} : { listed: (project: string, machine: string) => (turnedOn(project, machine) ? 'on' : deps.listed!(project).includes(machine) ? 'off' : undefined) }),
    width: (project) => Math.max(1, deps.width(project)),
    holder: deps.machineOf,
    ...(deps.launched === undefined ? {} : { launched: deps.launched }),
    gone: deps.revoked,
    ...(deps.connected === undefined ? {} : { online: (machine: string) => machine === deps.own() || deps.connected!(machine) }),
    ...(deps.updating === undefined ? {} : { updating: (machine: string) => machine !== deps.own() && deps.updating!(machine) }),
    runs: (project, task, machine) => {
      if (deps.movedFrom?.(project, task) === machine) return false
      // A pin takes a machine off the list out as if it could not run the task; the one it launched on keeps it (BTN-1623).
      const pins = deps.pinned?.(project, task) ?? []
      const pinnedTo = (id: string) => fits(pins, id, deps.systems?.() ?? {}) || (deps.machineOf(project, task) === id && deps.launched?.(project, task, id) !== false)
      if (!pinnedTo(machine)) return false
      const has = (id: string) => deps.agents(id)?.includes(deps.agentOf(project, task, id))
      const lacks = (id: string) => deps.lacks?.(project, task, id) === true
      if (has(machine) !== false && !lacks(machine)) return true
      return !list().some(({ id }) => id !== machine && serves(project, id) && pinnedTo(id) && has(id) === true && !lacks(id))
    },
    bind: deps.bind,
    ...(deps.unbind === undefined ? {} : { unbind: deps.unbind }),
    ...(deps.componentLanes === undefined ? {} : { componentLanes: deps.componentLanes }),
    ...(deps.switchOnLimit === undefined ? {} : { switchOnLimit: deps.switchOnLimit }),
    ...(deps.hasLimit === undefined ? {} : { hasLimit: deps.hasLimit }),
    ...(deps.limitMoved === undefined ? {} : { limitMoved: deps.limitMoved }),
  }
}
