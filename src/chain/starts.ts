import { englishOf, notice, NoticeError, type Notice } from '../notice/notice.js'
import { byProjectOrder } from '../projects/order.js'
import type { MainCarry } from './carry.js'
import type { TaskLists } from './lists.js'
import { lanesOf } from './lanes.js'
import type { MainCheck } from './maincheck.js'
import { newChain, type ActiveChain, type CarrySession, type ChainState, type DispatcherDeps } from './model.js'
import type { LaunchPauses } from './pauses.js'
import { priorityOf, type LanePlacement } from './placement.js'
import type { Reviews } from './reviews.js'
import { inTurn } from './start.js'
import type { ChainStops } from './stops.js'
import type { Unchanged } from './unchanged.js'

/** The parts of the dispatcher that starting and stopping chains go by. */
export interface StartsParts {
  readonly state: ChainState
  readonly deps: DispatcherDeps
  readonly lists: TaskLists
  readonly main: MainCheck | null
  readonly carries: MainCarry
  readonly reviews: Reviews
  readonly unchanged: Unchanged
  readonly pauses: LaunchPauses
  readonly placement: LanePlacement
  readonly stops: ChainStops
}

export interface StartsHost {
  requireProject(project: string): void
  chainOf(project: string): ActiveChain | undefined
  firstOf(project: string): string | undefined
  letGo(chain: ActiveChain): void
  remember(project: string, task: string): void
  drop(chain: ActiveChain): void
  changed(): void
}

/** How a chain starts, waits in the queue and stops: the user's Start and Stop, and what starts a chain by itself. */
export class ChainStarts {
  /** The projects seen waiting for new tasks since the service's start: one of them whose setting is turned off ends. */
  private readonly awaited = new Set<string>()

  constructor(
    private readonly parts: StartsParts,
    private readonly host: StartsHost,
  ) {}

  /**
   * Feedback came on a pull request of a chain that ended by itself: the chain starts again as with Start (BTN-375).
   * One the user stopped stays stopped, a paused one paused; one whose launches are blocked waits for the user too.
   */
  wake(project: string): void {
    const { deps, pauses } = this.parts
    if (!deps.projects().includes(project) || this.going(project)) return
    const reason = pauses.block(project, this.host.firstOf(project))
    if (reason !== undefined && !pauses.selfClearing(reason.code)) {
      deps.log(`chain: ${project} does not start again on feedback: ${englishOf(reason)}`)
      return
    }
    deps.log(`chain: ${project} starts again: feedback came on a pull request of its tasks`)
    this.enqueue(project)
  }

  /**
   * Starts or queues the project's chain. With nothing to run by the last task list, it reads the tracker anew
   * first — a task created a moment ago is not in the list yet — and refuses if there is still nothing. So it does with
   * a list `listBlock` calls stale, and refuses while it stays so (BTN-830).
   */
  async start(project: string): Promise<void> {
    const { deps, lists, placement, stops, state } = this.parts
    this.host.requireProject(project)
    const chain = this.host.chainOf(project)
    if (chain?.paused && chain.error?.code === 'review.notOpened') return this.resume(project)
    if (this.going(project)) return
    const tasks = lists.tasks.get(project) ?? []
    const blocks = () => placement.nextOf(project, tasks) === undefined && placement.nextOf(project, tasks, undefined, undefined, true) !== undefined
    if (stops.passOnStart(project, placement.orderOf(project, tasks), blocks)) deps.save(state)
    if (!this.hasWork(project) || deps.listBlock?.(project) !== undefined) {
      await deps.refresh(project)
      if (this.going(project)) return
      const stale = deps.listBlock?.(project)
      if (stale !== undefined) {
        deps.log(englishOf(stale))
        throw new NoticeError(stale)
      }
      // A chain that waits for new tasks starts with none (BTN-2666), once its list is read.
      const empty = deps.waitsForTasks?.(project) === true && lists.tasks.has(project) ? undefined : this.emptyReason(project)
      if (empty !== undefined) {
        deps.log(englishOf(empty))
        throw new NoticeError(empty)
      }
    }
    this.enqueue(project)
  }

  enqueue(project: string): void {
    const { state, deps, pauses, placement } = this.parts
    const { active, queue } = state
    const machines = deps.machines
    const machine = machines === undefined ? undefined : placement.placeFor(project)
    if (machines === undefined ? active.length < deps.parallel() && !placement.idle(project) : machine !== undefined) {
      const chain: ActiveChain = machine === undefined ? newChain(project) : { ...newChain(project), machine }
      pauses.admit(chain)
      active.push(chain)
    } else {
      state.queue = byProjectOrder([...queue, project], deps.projects(), priorityOf(deps))
      if (placement.idle(project)) deps.log(`chain: ${project} waits for new tasks`)
    }
    this.host.changed()
  }

  /** The queued projects that wait for new tasks (BTN-2666). */
  awaiting(): string[] {
    return this.parts.state.queue.filter((project) => this.parts.placement.idle(project))
  }

  /** Remembers who waits at the end of a pass, for `followAwaiting` to see the setting turned off. */
  noteAwaiting(): void {
    for (const project of this.awaiting()) this.awaited.add(project)
  }

  /**
   * A waiting project takes no place, yet the fix of its red main and a carry into it do not wait for a task: it gets a
   * lane for them, as a project without a chain does. One whose setting was turned off with nothing to run leaves the
   * queue.
   */
  followAwaiting(): void {
    const { state, deps, lists, main, carries, placement } = this.parts
    for (const project of [...state.queue]) {
      const idle = placement.idle(project)
      const off = !idle && this.awaited.has(project) && deps.waitsForTasks?.(project) !== true && lists.tasks.has(project) && !this.hasWork(project)
      const own = idle && (main?.sessionFix(project) !== undefined || carries.due(project) !== undefined)
      if (!off && !own) continue
      state.queue.splice(state.queue.indexOf(project), 1)
      if (own) state.active.push({ ...newChain(project), fixOnly: true, awaits: true })
      else {
        this.awaited.delete(project)
        deps.log(`chain: ${project} no longer waits for new tasks`)
      }
      deps.save(state)
    }
  }

  resume(project: string): void {
    const { state, pauses, reviews } = this.parts
    const lanes = lanesOf(state, project)
    if (lanes.length === 0) return
    for (const chain of lanes) {
      const retry = chain.paused && chain.error?.code === 'review.notOpened' ? chain.current?.task : undefined
      pauses.admit(chain)
      if (retry !== undefined) reviews.retry(retry)
    }
    this.host.changed()
  }

  /** Stops every lane of the project; one that waits for new tasks stops waiting. */
  stop(project: string): void {
    this.parts.reviews.stopped(project)
    const lanes = lanesOf(this.parts.state, project)
    if (lanes.length === 0) {
      if (this.parts.placement.idle(project)) this.dequeue(project)
      return
    }
    for (const chain of lanes) this.stopLane(chain)
    this.host.changed()
  }

  stopLane(chain: ActiveChain): void {
    this.host.letGo(chain)
    if (chain.interrupted !== undefined) this.host.remember(chain.project, chain.interrupted.task)
    this.host.drop(chain)
  }

  /** Every lane of the project sees its task through and stops. */
  stopAfter(project: string, on: boolean): void {
    const { state, deps, unchanged, reviews } = this.parts
    let touched = false
    for (const chain of lanesOf(state, project)) {
      if ((chain.stopAfter === true) === on) continue
      touched = true
      const { current } = chain
      // A mark the ended turn may carry is the step's to follow first.
      const waits = current !== null && (inTurn(deps, current) || (current.sessionId !== null && unchanged.closesByMark(current.task)))
      if (on && chain.closing === undefined && !waits) {
        // Nothing to wait out: stop now instead of flashing "stops after the turn" until the next step.
        deps.log(`chain: ${chain.project} stopped after its session's turn, as asked`)
        reviews.stopped(project)
        this.stopLane(chain)
        continue
      }
      if (on) chain.stopAfter = true
      else delete chain.stopAfter
    }
    if (touched) this.host.changed()
  }

  dequeue(project: string): void {
    const { state, reviews } = this.parts
    const index = state.queue.indexOf(project)
    if (index < 0) return
    reviews.stopped(project)
    state.queue.splice(index, 1)
    this.host.changed()
  }

  /**
   * "Resolve with the agent" (BTN-369): a session resolves the release project's held carry after the current task of
   * the project it merges into; a project without a chain gets one for the carry alone. A carry asked already stays.
   */
  carry(from: string, carry: CarrySession): void {
    const { state, carries } = this.parts
    this.host.requireProject(carry.into)
    if (!carries.ask(from, carry)) return
    if (this.host.chainOf(carry.into) === undefined && !state.queue.includes(carry.into)) state.active.push({ ...newChain(carry.into), fixOnly: true })
    this.host.changed()
  }

  /** The project's chain runs or is queued already; a chain started only for the fix of a red main now goes on with the tasks. */
  going(project: string): boolean {
    const chain = this.host.chainOf(project)
    if (chain === undefined && !this.parts.state.queue.includes(project)) return false
    if (chain?.fixOnly) {
      delete chain.fixOnly
      this.host.changed()
    }
    return true
  }

  private hasWork(project: string): boolean {
    const { lists, main, carries, placement } = this.parts
    const tasks = lists.tasks.get(project)
    if (tasks === undefined) return false
    if (main?.sessionFix(project) !== undefined || carries.due(project) !== undefined) return true
    try {
      return placement.nextOf(project, tasks) !== undefined
    } catch {
      // A broken order halts the chain, which shows why.
      return true
    }
  }

  /** Why the project's chain has nothing to run; `undefined` — it has. */
  private emptyReason(project: string): Notice | undefined {
    if (this.hasWork(project)) return undefined
    const tasks = this.parts.lists.tasks.get(project)
    if (tasks === undefined) return notice('chain.notRead', { project })
    return notice('chain.empty', { project }, { cause: this.parts.lists.whyEmpty(project, tasks) })
  }
}
