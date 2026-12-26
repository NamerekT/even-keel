import type { PlacingDeps } from '../chain/model.js'
import { machineSystems, placeOf, SYSTEM_NAMES, systemOfEntry, type MachineSystems, type PlacedTask } from '../machine/choice.js'
import { pinnable, projectMachines } from '../machine/pins.js'
import { notice } from '../notice/notice.js'
import type { ServiceContext } from '../service.js'
import { patchedRun } from '../sessions/runs.js'
import { entryNamed, machinesAround, type PoolMachine } from '../taskmcp/run-machines.js'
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

/** The machine the task is on and the project's others that take tasks now, as a session's prompt names them (BTN-2513). */
export function placeAround(ctx: Pick<ServiceContext, 'machineLink'>, project: string, task: string): { here: string; others: string[] } {
  const { assignments, network, own } = ctx.machineLink
  const taking = pinnable(network.poolOf(project), network.live(), own())
  return machinesAround(assignments.machineOf(project, task) ?? own(), poolMachines(ctx, project).filter(({ id }) => taking.includes(id)))
}

/** What the chain follows a `CHANGE MACHINE:` line by (BTN-2513, `src/chain/machine-change.ts`). */
export function placing(ctx: Pick<ServiceContext, 'configStore' | 'eventLog' | 'launches' | 'machineLink' | 'runOfTask' | 'setTaskRun'>): PlacingDeps {
  return {
    entryOf: (project, name) => entryNamed(name, poolMachines(ctx, project)),
    choice: (project, task) => ctx.runOfTask(project, task)?.machines,
    choose: (project, task, machines) => ctx.setTaskRun(project, task, patchedRun(ctx.runOfTask(project, task), { machines }, ctx.configStore.current.profiles)),
    systems: () => hubSystems(ctx.machineLink.network, ctx.machineLink.own()),
    moved: (project, task) => ctx.launches.some((entry) => entry.reason === 'changeMachine' && entry.project === project && entry.task === task),
    told: (project, task, from, to, why) => {
      const names = ctx.machineLink.network.names()
      const nameOf = (entry: string) => {
        const system = systemOfEntry(entry)
        return system === undefined ? (names[entry] ?? entry) : SYSTEM_NAMES[system]
      }
      ctx.eventLog.add({ level: 'info', notice: notice('eventLog.machineChanged', { task, from: nameOf(from), to: to.map(nameOf).join(', '), why }), place: { view: 'task', project, task } })
    },
  }
}

/** The systems of the hub's machines, its own one by the process itself. */
export const hubSystems = (network: Pick<MachineNetwork, 'kinds'>, own: string): MachineSystems => machineSystems({ ...network.kinds(), [own]: { platform: process.platform } })
