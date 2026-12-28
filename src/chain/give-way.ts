import { byPriority } from '../projects/order.js'
import type { Task } from '../tracker/model.js'
import { leaveLane, unbindIdle } from './lanes.js'
import { priorityOf } from './placement.js'
import type { ActiveChain } from './model.js'
import type { StepHost } from './step.js'

/**
 * The lane is about to start `task`: when a project of a higher priority would start on its machine at once, the lane
 * ends and the place goes to that one (BTN-2665, `docs/chain/projects.md`, "Priority"). `true` — it did.
 */
export function givesWay(host: StepHost, chain: ActiveChain, task: string, tasks: Task[]): boolean {
  const { state, deps, placement, unchanged } = host
  // A session at work or a finished task to close is no start of a task.
  if (deps.machine.liveSession(task) !== undefined || unchanged.left(chain.project, task) !== undefined) return false
  if (keepsForMain(host, chain.project, task, tasks)) return false
  const rank = priorityOf(deps)
  const mine = rank(chain.project)
  const candidates = [...new Set([...state.active.map((each) => each.project), ...state.queue])]
  const higher = byPriority(candidates, rank).find((project) => rank(project) > mine && startsNow(host, project, chain))
  if (higher === undefined) return false

  const machine = placement.machineOf(chain)
  leaveLane(state, chain)
  deps.log(`chain: ${chain.project} gives its place${machine === undefined ? '' : ` on machine ${machine}`} up to ${higher}, whose priority is higher`)
  // A task the lane waited to launch and never did must not stay with its machine.
  if (machine !== undefined) unbindIdle(state, deps.machines!, chain.project, tasks, (id) => id === machine)
  deps.save(state)
  return true
}

/**
 * The project's own main is not settled: its verdict, its check or its fix is this lane's work, and in the queue it
 * would wait for another place.
 */
function keepsForMain(host: StepHost, project: string, task: string, tasks: Task[]): boolean {
  const { main, lists } = host
  if (main === null) return false
  const hold = main.holds(project, listedOf(tasks), lists.listedOpen)
  // Another project's fix (`by`) is nothing this lane does: the place is better used meanwhile.
  const own = hold !== null && (hold === 'fix' || !('by' in hold))
  return own || main.fixOf(project, [task]) !== undefined || main.afterGreenRun(project) !== undefined || main.due(project) !== undefined
}

/** A new lane of the project, in the place `leaving` frees, would start a task now rather than wait or pause. */
function startsNow(host: StepHost, project: string, leaving: ActiveChain): boolean {
  const { state, deps, lists, main, pauses, placement } = host
  const machine = placement.machineOf(leaving)
  if (machine === undefined) {
    if (!state.queue.includes(project) || state.active.length > deps.parallel()) return false
  } else if (placement.placeFor(project, machine, leaving) === undefined) return false

  const tasks = lists.tasks.get(project)
  if (tasks === undefined) return false
  let task: string | undefined
  try {
    task = placement.nextOf(project, tasks, machine)
  } catch {
    return false
  }
  if (task === undefined || pauses.block(project, task, machine) !== undefined) return false
  const hold = main?.holds(project, listedOf(tasks), lists.listedOpen) ?? null
  // A push awaiting its verdict is minutes; a red main another project fixes, or a fix task not listed yet, is not.
  if (hold === 'fix' || (hold !== null && 'by' in hold)) return false
  const limited =
    machine !== undefined && deps.machines!.hasLimit !== undefined
      ? !deps.machines!.hasLimit(project, task, machine)
      : deps.machine.limitReset(project, task) !== null || (deps.machine.modelWeek?.(project, task) ?? null) !== null
  return !limited
}

const listedOf = (tasks: Task[]): string[] => tasks.map((task) => task.id)
