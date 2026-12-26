import { machineSystems, placeOf, type MachineSystems, type PlacedTask } from '../machine/choice.js'
import { projectMachines } from '../machine/pins.js'
import type { ServiceContext } from '../service.js'
import type { PoolMachine } from '../taskmcp/run-machines.js'
import type { Task } from '../tracker/model.js'
import type { MachineNetwork } from './machine-network.js'

/** By the list of a project's tasks, those with their component's machines: the chain asks for each task and machine at every step. */
const placed = new WeakMap<readonly Task[], ReadonlyMap<string, Task>>()

function placedTasks(tasks: readonly Task[]): ReadonlyMap<string, Task> {
  const known = placed.get(tasks)
  if (known !== undefined) return known
  const found = new Map(tasks.filter((task) => task.componentMachines !== undefined).map((task) => [task.id, task]))
  placed.set(tasks, found)
  return found
}

/** Where the project's task may run by its own choice, else its component's (BTN-2512, `placeOf`). */
export function taskPlace(ctx: Pick<ServiceContext, 'runOfTask' | 'tasksByProject'>, project: string, task: string): PlacedTask {
  const tasks = ctx.tasksByProject.get(project)
  return placeOf(ctx.runOfTask(project, task), tasks === undefined ? undefined : placedTasks(tasks).get(task))
}

/** The machines a task of the project may be kept to, as the tasks tools and a session's prompt name them. */
export function poolMachines({ machineLink }: Pick<ServiceContext, 'machineLink'>, project: string): PoolMachine[] {
  const { network } = machineLink
  const own = machineLink.own()
  const names = network.names()
  const systems = hubSystems(network, own)
  return projectMachines(network.listedOf(project), network.poolOf(project), network.live(), own).map((id) => {
    const system = systems[id]
    return { id, name: names[id] ?? id, ...(system !== undefined && { system }) }
  })
}

/** The systems of the hub's machines, its own one by the process itself. */
export const hubSystems = (network: Pick<MachineNetwork, 'kinds'>, own: string): MachineSystems => machineSystems({ ...network.kinds(), [own]: { platform: process.platform } })
