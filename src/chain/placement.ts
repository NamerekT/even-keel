import { byPriority, byProjectOrder, DEFAULT_PRIORITY } from '../projects/order.js'
import type { Task } from '../tracker/model.js'
import type { MainCarry } from './carry.js'
import { heldFrom, laneMachine, lanesOf, projectOn, widens } from './lanes.js'
import type { TaskLists } from './lists.js'
import type { MainCheck } from './maincheck.js'
import { newChain, type ActiveChain, type ChainMachines, type ChainState, type DispatcherDeps } from './model.js'
import { chainOrder, nextTask } from './order.js'
import type { Reviews } from './reviews.js'
import type { ChainStops } from './stops.js'

/** Each project's priority for a free place (BTN-2665). */
export function priorityOf(deps: DispatcherDeps): (project: string) => number {
  return (project) => deps.priority?.(project) ?? DEFAULT_PRIORITY
}

// Which task a lane takes next and on which machine a new lane goes (BTN-993): the dispatcher's fill of the queue.
export class LanePlacement {
  constructor(
    private readonly state: ChainState,
    private readonly deps: DispatcherDeps,
    private readonly lists: TaskLists,
    private readonly main: MainCheck | null,
    private readonly reviews: Reviews,
    private readonly stops: ChainStops,
    private readonly carries: MainCarry,
  ) {}

  /** The project's order by its saved one, the one `nextOf` goes by; empty when it does not build. */
  orderOf(project: string, tasks: Task[]): string[] {
    try {
      return chainOrder(tasks, this.state.orders[project])
    } catch {
      return []
    }
  }

  /**
   * The task the chain takes next by its list, the fix of a red main first; `undefined` — none. Throws on a broken order.
   * With `machine` — what a lane on it may take (BTN-993): no task another lane or machine holds, none it cannot run,
   * and the fix of main only in the project's head lane.
   */
  nextOf(project: string, tasks: Task[], machine?: string, lane?: ActiveChain, pastStops = false): string | undefined {
    const order = chainOrder(tasks, this.state.orders[project])
    // Nothing below a stop block is taken (BTN-980); the fix of main and a pull request's feedback are work under way.
    const above = pastStops ? order : order.slice(0, this.stops.cut(project, order, tasks))
    const skipped = this.state.skipped[project] ?? []
    const machines = this.deps.machines
    const listed = tasks.map((task) => task.id)
    const held = machines === undefined || machine === undefined ? [] : heldFrom(this.state, machines, project, machine, tasks, lane)
    const open = listed.filter((id) => !skipped.includes(id) && !held.includes(id))
    const lanes = lanesOf(this.state, project)
    const head = machine === undefined || lanes.length === 0 || lanes[0] === lane
    return (head ? this.main?.fixOf(project, open) : undefined) ?? this.reviews.next(project, open) ?? nextTask(tasks, above, [...skipped, ...this.lists.waitingIds(project), ...held])
  }

  /**
   * The project waits for new tasks (BTN-2666): set to, with nothing in its list the chain may take, its stop blocks
   * aside — a list not read yet counts as that. Queued, it takes no lane.
   */
  idle(project: string): boolean {
    if (this.deps.waitsForTasks?.(project) !== true) return false
    const tasks = this.lists.tasks.get(project)
    if (tasks === undefined) return true
    try {
      return this.nextOf(project, tasks, undefined, undefined, true) === undefined
    } catch {
      // A broken order halts the chain, which shows why.
      return false
    }
  }

  /** The machine whose capacity the lane takes; `undefined` — no machines, only `parallel` counts. */
  machineOf(chain: ActiveChain): string | undefined {
    return this.deps.machines === undefined ? undefined : laneMachine(chain, this.deps.machines)
  }

  /**
   * The machine a new lane of the project goes to (BTN-993): the first listed one with a free place that serves the
   * project, runs no lane of it yet (BTN-1569: a machine holds one task of a project) and has a task of it to run — a
   * project with lanes already only while they all go plainly and fewer than its width. A project whose tasks no
   * machine can take now goes to none; `undefined` — no machine takes it now. `leaving` — a lane about to end, whose
   * place counts as free.
   */
  placeFor(project: string, only?: string, leaving?: ActiveChain): string | undefined {
    const machines = this.deps.machines!
    const lanes = lanesOf(this.state, project)
    if (lanes.length > 0 && (lanes.length >= machines.width(project) || !widens(lanes))) return undefined
    for (const { id, capacity } of machines.list()) {
      if (only !== undefined && id !== only) continue
      if (projectOn(this.state, machines, project, id)) continue
      if (this.state.active.filter((chain) => chain !== leaving && this.machineOf(chain) === id).length >= capacity || !machines.serves(project, id)) continue
      if (this.readyOn(project, id, lanes.length === 0)) return id
    }
    return undefined
  }

  /**
   * The project has a task, or a session of the chain's own, a new lane on the machine may take; a first lane goes also
   * when no machine has a task, to end or halt as before. A project that waits for new tasks gets a lane for a task only:
   * `ChainStarts.followAwaiting` opens the one for its own session.
   */
  private readyOn(project: string, machine: string, first: boolean): boolean {
    if (first && !this.idle(project) && this.ownSessionOn(project, machine)) return true
    const tasks = this.lists.tasks.get(project)
    if (tasks === undefined) return first && !this.idle(project)
    try {
      if (this.nextOf(project, tasks, machine) !== undefined) return true
      return first && !this.idle(project) && this.nextOf(project, tasks) === undefined && this.main?.sessionFix(project) === undefined
    } catch {
      return first
    }
  }

  /**
   * The project's fix session or carry may start in a lane on the machine. No task list holds either, so a queued
   * project gets the lane whatever its tasks are (EKR-272). Only where the lane will take it: otherwise it ends at once,
   * and the next pass opens it again.
   */
  private ownSessionOn(project: string, machine: string): boolean {
    const machines = this.deps.machines!
    const fix = this.main?.sessionFix(project)
    if (fix !== undefined) {
      // As `MainFix.fixer` chooses: the machine the fix is bound to, unbound one that may run it.
      const bound = machines.holder(project, fix.task)
      if (bound === undefined ? machines.runs(project, fix.task, machine) : bound === machine) return true
    }
    // A carry's session starts on the hub (`MachinePort.launchCarry`): it waits for a place there, if the hub serves the project.
    const own = machines.own()
    return this.carries.due(project) !== undefined && (machine === own || !machines.serves(project, own))
  }

  /**
   * Takes queued projects, by priority and then in the projects' order (BTN-2528, BTN-2665), while fewer chains than
   * `parallel` are active; a lowered `parallel` stops nothing that runs. With machines (BTN-993) each machine with a free
   * place pulls: the first project that `placeFor` gives it — by priority, equal ones by the chain's order, the active
   * ones and then the queue — gets a lane there.
   */
  fill(): void {
    this.state.queue = byProjectOrder(this.state.queue, this.deps.projects(), priorityOf(this.deps))
    if (this.deps.machines !== undefined) {
      this.pull(this.deps.machines)
      return
    }
    let taken = false
    while (this.state.active.length < this.deps.parallel()) {
      const at = this.state.queue.findIndex((project) => !this.idle(project))
      if (at < 0) break
      this.state.active.push(newChain(this.state.queue.splice(at, 1)[0]!))
      taken = true
    }
    if (taken) this.deps.save(this.state)
  }

  private pull(machines: ChainMachines): void {
    let taken = false
    for (const { id } of machines.list()) {
      for (;;) {
        const projects = byPriority([...new Set([...this.state.active.map((chain) => chain.project), ...this.state.queue])], priorityOf(this.deps))
        const project = projects.find((each) => this.placeFor(each, id) === id)
        if (project === undefined) break
        const queued = this.state.queue.indexOf(project)
        if (queued >= 0) this.state.queue.splice(queued, 1)
        if (lanesOf(this.state, project).length > 0) this.deps.log(`chain: ${project} takes another lane, on machine ${id}`)
        this.state.active.push({ ...newChain(project), machine: id })
        taken = true
      }
    }
    if (taken) this.deps.save(this.state)
  }
}
