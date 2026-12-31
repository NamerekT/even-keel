import type { TaskMoves } from '../machine/tasks.js'
import { notice, noticeOf, type Notice } from '../notice/notice.js'
import type { Task } from '../tracker/model.js'
import type { MainCarry } from './carry.js'
import { isCarryName, isFixName } from './fix.js'
import { givesWay } from './give-way.js'
import { doubledLane, laneOff, lanesOf, leaveLane, unbindIdle } from './lanes.js'
import { moveOffLimit } from './limit-moves.js'
import type { TaskLists } from './lists.js'
import type { MachineChange } from './machine-change.js'
import type { MainCheck } from './maincheck.js'
import type { MainFix } from './mainfix.js'
import type { MainWait } from './mainwait.js'
import type { ActiveChain, ChainState, CurrentTask, DispatcherDeps, ReleaseReason } from './model.js'
import { openBlockers } from './order.js'
import { answerForNew, followHeld, heldAnswer, takeHeld } from './held.js'
import { resolvingLanding } from './landing-hold.js'
import { dropLanding, type Landings } from './landings.js'
import type { LaunchPauses } from './pauses.js'
import type { LanePlacement } from './placement.js'
import { unanswered } from './quiet.js'
import { followRelaunch } from './relaunch.js'
import type { Reviews } from './reviews.js'
import { returned as returnedSession, shelve } from './shelved.js'
import { wasSkipped } from './skippedown.js'
import { inTurn, startTask } from './start.js'
import type { ChainStops } from './stops.js'
import type { Unchanged } from './unchanged.js'

const SLOT_RETRY_MS = 30_000

/** The task each lane was last logged waiting on for its machine to read the task's run, so the wait is logged once. */
const runsWaits = new WeakMap<ActiveChain, string>()

/** What a part of `Dispatcher.step` needs of the dispatcher: its parts and the moves of a lane. */
export interface StepHost {
  readonly state: ChainState
  readonly deps: DispatcherDeps
  readonly lists: TaskLists
  readonly main: MainCheck | null
  readonly fixes: MainFix | null
  readonly carries: MainCarry
  readonly handovers: TaskMoves
  readonly reviews: Reviews
  readonly landings: Landings
  readonly unchanged: Unchanged
  readonly machineChange: MachineChange
  readonly waits: MainWait
  readonly pauses: LaunchPauses
  readonly placement: LanePlacement
  readonly stops: ChainStops
  halt(chain: ActiveChain, error: Notice, keep?: boolean, refused?: string): void
  release(chain: ActiveChain, reason: ReleaseReason, blockers: string[], unanswered?: boolean): void
  letGo(chain: ActiveChain): void
  take(chain: ActiveChain, current: CurrentTask): void
  drop(chain: ActiveChain): void
  stop(project: string): void
  stopLane(chain: ActiveChain): void
  changed(): void
}

/** `again` — the step starts over; `end` — it is over for this pass; `on` — the lane goes on to its next task. */
export type StepOutcome = 'again' | 'end' | 'on'

/** Asked to stop, the chain only waits out the session's turn: no Done, handoff or relay is followed meanwhile. */
export async function stopAfterTurn(host: StepHost, chain: ActiveChain, tasks: Task[]): Promise<'again' | 'end'> {
  const { state, deps, lists, unchanged, landings } = host
  const current = chain.current
  if (current !== null && inTurn(deps, current)) return 'end'
  // The session merged in its last turn: its landing goes first, and one sent back to the session holds the stop (BTN-1581).
  if (current !== null && current.sessionId !== null && (await landings.follow(chain, current, host.carries.commitOf(chain.project, current.task)))) {
    if (chain.paused || chain.current !== current || inTurn(deps, current)) return 'end'
  }
  // Only the dispatcher closes a task of a project without git, so the mark the turn ended with is still followed (BTN-1044).
  const closes = current !== null && current.sessionId !== null && unchanged.closesByMark(current.task) && tasks.some((open) => open.id === current.task)
  if (closes && (await unchanged.follow(chain, current))) {
    if (chain.paused) return 'end'
    if (lists.done.get(chain.project)?.has(current.task)) {
      chain.current = null
      chain.closing = current.task
      deps.save(state)
      return 'again'
    }
  }
  deps.log(`chain: ${chain.project} stopped after its session's turn, as asked`)
  if (lanesOf(state, chain.project).length > 1) {
    host.stopLane(chain)
    host.changed()
  } else host.stop(chain.project)
  return 'end'
}

/** Follows the lane's current task: a fix of main, a carry or a task of the chain. */
export async function followCurrent(host: StepHost, chain: ActiveChain, current: CurrentTask, tasks: Task[]): Promise<StepOutcome> {
  const { state, deps, lists, fixes, carries, handovers, reviews, landings, unchanged } = host
  const { task, sessionId } = current
  // A skip or a release from the page may end the task while the step awaits (BTN-1330): the step starts over.
  const moved = () => chain.current !== current
  if (sessionId === null) {
    host.halt(chain, notice('chain.interrupted', { task }))
    return 'end'
  }
  // A fix session and a carry land as a task does (BTN-1581): a landing that holds them ends the step.
  if ((isFixName(task) || isCarryName(task)) && (await landings.follow(chain, current, carries.commitOf(chain.project, task)))) return moved() ? 'again' : 'end'
  if (isFixName(task)) {
    if (fixes === null) chain.current = null
    else if (!(await fixes.follow(chain, current)) && !moved()) {
      // A fix session that found nothing to fix (EKR-88) is over once the red commit turns green, as after a rerun,
      // or main is green past it (BTN-1328); one that ended its turn otherwise is let go once main is green past it.
      const mark = await unchanged.check(chain, current)
      if (moved()) return 'again'
      if (mark === 'acted') return 'end'
      const over = mark === null ? await fixes.outrun(chain, current) : await fixes.unneeded(chain, current)
      if (!over) {
        if (moved()) return 'again'
        await followSession(host, chain, current)
        return 'end'
      }
    }
    return 'again'
  }
  // A fix session is not let go by unattended mode: that would launch tasks on a red main (BTN-693).
  if (isCarryName(task)) {
    if ((await carries.follow(chain, current)) || moved()) return 'again'
    if (!unanswered(state, deps, chain.project, current)) {
      await followSession(host, chain, current)
      return 'end'
    }
    carries.letGo(chain, 'is let go after its quiet minutes in unattended mode')
    deps.save(state)
    return 'again'
  }
  if (!tasks.some((open) => open.id === task)) {
    // Done, cancelled or back in the backlog: its landing is over, main was rolled back at its last return (BTN-1581).
    dropLanding(state, chain.project, task)
    if (lists.done.get(chain.project)?.has(task)) {
      chain.current = null
      chain.closing = task
      deps.save(state)
      return 'again'
    }
    shelve(state, deps, chain.project, current)
    host.letGo(chain)
    deps.save(state)
    return 'on'
  }
  const blockers = openBlockers([...tasks, ...(lists.waiting.get(chain.project) ?? [])], task)
  if (current.leaving !== undefined) {
    await host.machineChange.follow(chain, current)
    return chain.current === null ? 'again' : 'end'
  }
  if (blockers.length > 0 && !deps.machine.busy(task)) {
    host.release(chain, 'postpone', blockers)
  } else if (await followHeld(state, deps, handovers, chain, current)) {
    return moved() ? 'again' : 'end'
  } else if (
    (await landings.follow(chain, current)) ||
    moved() ||
    (await reviews.follow(chain, current)) ||
    moved() ||
    (await host.machineChange.follow(chain, current)) ||
    moved() ||
    (await unchanged.follow(chain, current)) ||
    moved()
  ) {
    // A landing, feedback or a hint holds the task or went to the session, which leads the chain on; a released or done
    // task left the task list.
    if (chain.current !== null) return 'end'
    return 'again'
  } else if (unanswered(state, deps, chain.project, current)) {
    const skipped = (state.skipped[chain.project] ??= [])
    if (!skipped.includes(task)) skipped.push(task)
    host.release(chain, 'skip', [], true)
  } else if (fixes === null || !(await fixes.yields(chain, current))) {
    if (moved()) return 'again'
    await followSession(host, chain, current)
    return 'end'
  }
  deps.save(state)
  if (chain.paused) return 'end'
  return 'on'
}

/** The moves of the current session: a new one in place of a failed launch, else what its machine follows. */
async function followSession(host: StepHost, chain: ActiveChain, current: CurrentTask): Promise<void> {
  if (!(await followRelaunch(host, chain, current))) await host.handovers.follow(chain, current)
}

/**
 * The lane has no current task: it takes the fix of main, a carry or the next task by the chain's order — a session
 * that lives on or came back, or a launch once nothing holds it.
 */
export async function launchNext(host: StepHost, chain: ActiveChain, tasks: Task[]): Promise<'again' | 'end'> {
  const { state, deps, main, fixes, carries, handovers, reviews, unchanged, waits, pauses, placement } = host
  // Only the project's head lane carries a release project in (BTN-993); the lane `fixer` chose fixes main (BTN-995).
  const head = lanesOf(state, chain.project)[0] === chain
  const fix = fixes?.fixer(chain.project) === chain ? main?.sessionFix(chain.project) : undefined
  // A carry goes after the current task and the one a fix interrupted, before the next by the chain's order (BTN-369).
  const carry = head && fix === undefined && chain.interrupted === undefined ? carries.due(chain.project) : undefined
  const own = fix ?? carry
  if (own === undefined && chain.fixOnly) {
    host.drop(chain)
    keepWaiting(host, chain)
    deps.save(state)
    return 'end'
  }
  if (fix === undefined && chain.interrupted !== undefined) {
    if (await fixes!.resume(chain, tasks)) return 'again'
    return 'end'
  }

  const machine = placement.machineOf(chain)
  if (own === undefined && machine !== undefined && doubledLane(state, deps.machines!, chain)) {
    host.drop(chain)
    deps.log(`chain: a second lane of ${chain.project} on machine ${machine} ends: a machine runs one task of a project at a time`)
    deps.save(state)
    return 'end'
  }
  // A lane whose machine left the project or the link takes nothing more (BTN-1625): the project goes on where it is served.
  const off = own === undefined && machine !== undefined ? laneOff(deps.machines!, chain) : undefined
  if (off !== undefined) {
    leaveLane(state, chain)
    deps.log(`chain: a lane of ${chain.project} on machine ${machine} ends: ${off === 'pool' ? 'the machine no longer serves the project' : 'the machine is not connected to the hub'}`)
    deps.save(state)
    return 'end'
  }

  let next: string | undefined
  try {
    next = placement.nextOf(chain.project, tasks, machine, chain)
  } catch (error) {
    host.halt(chain, noticeOf(error))
    return 'end'
  }

  const listed = tasks.map((open) => open.id)
  const task = own?.task ?? next
  if (task === undefined) {
    if (host.stops.passDue(chain.project, placement.orderOf(chain.project, tasks))) {
      deps.save(state)
      return 'again'
    }
    endLane(host, chain, tasks)
    return 'end'
  }
  // A fix and a carry are work under way: their lane gives its place to no one.
  if (own === undefined && givesWay(host, chain, task, tasks)) return 'end'
  // `nextOf` gave no task another machine holds: from here on its facts and launch are the lane's machine's. One the lane
  // took before and never launched goes (BTN-1974): a machine holds one task of a project.
  if (machine !== undefined && own === undefined) {
    const passed = tasks.filter(({ id }) => id !== task)
    for (const { task: left } of unbindIdle(state, deps.machines!, chain.project, passed, (id) => id === machine)) {
      deps.log(`chain: ${left} leaves machine ${machine}: it never launched there, and the lane there takes ${task} instead`)
    }
    deps.machines!.bind(chain.project, task, machine)
  }

  const since = deps.now().toISOString()
  const found = deps.machine.liveSession(task)
  // A fix or carry session the user skipped lives on under the name of the next one, which starts a session of its own.
  const live = own !== undefined && found !== undefined && wasSkipped(state, chain.project, task, found) ? undefined : found
  const answer = own === undefined ? heldAnswer(state, chain.project, task) : undefined
  const returned = own === undefined && live !== undefined && answer === undefined ? returnedSession(state, deps, chain.project, task, live) : undefined
  // The answer kept for the session resumes it (BTN-2187): as a handover, only once its account may work.
  const resumes = answer !== undefined && live !== undefined && !deps.machine.midTurn(task)
  const adopt = () => {
    delete chain.limitUntil
    delete chain.modelWeek
    delete chain.slotWait
    delete chain.packagesWait
    delete chain.ciWait
    delete chain.limitsWait
    host.take(chain, { task, sessionId: live!, since })
    deps.save(state)
  }
  if (live !== undefined && returned === undefined && !resumes) {
    adopt()
    // The feedback on the task's pull request goes to the session at once, and a failed launch is replaced at once.
    if (own === undefined && reviews.feedbackOf(chain.project, task) !== undefined) return 'again'
    if (deps.failedLaunch?.(chain.project, task, live)?.why !== undefined) return 'again'
    return 'end'
  }

  const left = own === undefined && live === undefined && answer === undefined ? unchanged.left(chain.project, task) : undefined
  if (left !== undefined) {
    deps.log(`chain: ${task} is not started again: its session ${left} is over and its last turn ended with the mark`)
    host.take(chain, { task, sessionId: left, since })
    deps.save(state)
    return 'again'
  }

  // A handover keeps the task's place and branch: like a relay after a limit, it does not wait for main.
  if (fix === undefined && returned === undefined && !resumes && waits.heldByMain(chain, task, listed)) return 'end'

  const blocked = pauses.block(chain.project, task, machine)
  if (blocked !== undefined) {
    host.halt(chain, blocked, false, carry === undefined ? task : undefined)
    return 'end'
  }

  // A run set a moment ago may not have reached the machine: its account and blocks are still the older run's (BTN-1914).
  if (deps.machine.runsUnread?.(chain.project, task) === true) {
    if (runsWaits.get(chain) !== task) deps.log(`chain: ${task} waits for its machine to read the task's run`)
    runsWaits.set(chain, task)
    return 'end'
  }
  runsWaits.delete(chain)

  if (own === undefined && returned === undefined && !resumes && moveOffLimit(state, deps, chain, task)) return 'again'
  if (pauses.waits(chain, task, fix !== undefined)) return 'end'

  if (resumes) {
    adopt()
    return 'again'
  }

  if (returned !== undefined) {
    delete chain.limitUntil
    delete chain.modelWeek
    delete chain.slotWait
    delete chain.ciWait
    const current: CurrentTask = { task, sessionId: returned.session.sessionId, since }
    host.take(chain, current)
    deps.save(state)
    await handovers.handOverCurrent(chain, current, returned.session, returned.reason, returned.extra)
    return 'end'
  }

  if (own === undefined && heldByLanding(host, chain)) return 'end'

  const lastTry = chain.slotWait === undefined ? undefined : Date.parse(chain.slotWait.at)
  if (lastTry !== undefined && deps.now().getTime() - lastTry < SLOT_RETRY_MS) return 'end'

  const unjudged = fix === undefined ? main?.due(chain.project) : undefined
  if (unjudged !== undefined) {
    if (!(await waits.checkMain(chain, task, unjudged))) return 'end'
    return 'again'
  }

  delete chain.limitUntil
  delete chain.modelWeek
  const starting: CurrentTask = { task, sessionId: null, since, starting: since }
  host.take(chain, starting)
  deps.save(state)
  const feedback = own === undefined ? (reviews.feedbackOf(chain.project, task) ?? reviews.closedNoteOf(chain.project, task)) : undefined
  const told = answer === undefined ? undefined : answerForNew(deps, task, answer)
  await startTask(state, deps, chain, starting, { fix, carry, feedback, answer: told }, (failure) => host.halt(chain, failure), () => {
    if (feedback !== undefined) reviews.delivered(chain.project, task)
    if (told !== undefined) takeHeld(state, chain.project, task)
  })
  return 'end'
}

/** The task each held lane was last logged waiting on, so a wait is logged once. */
const loggedHolds = new WeakMap<ActiveChain, string>()

/**
 * With `landingHold` on, a fresh start waits while a session of the project resolves its landing (BTN-1582); a live or
 * returned session, a fix of main and a carry do not.
 */
function heldByLanding(host: StepHost, chain: ActiveChain): boolean {
  const { state, deps } = host
  if (deps.landingHold?.(chain.project) === false) return false
  const resolving = resolvingLanding(state.landings[chain.project], lanesOf(state, chain.project))
  if (resolving === undefined) {
    loggedHolds.delete(chain)
    return false
  }
  if (loggedHolds.get(chain) !== resolving) {
    loggedHolds.set(chain, resolving)
    deps.log(`chain: ${chain.project}: the next task waits while ${resolving} resolves its landing`)
  }
  return true
}

/**
 * A lane opened over a waiting project (BTN-2666) ends: the project waits again. Another lane of it, as the one the fix
 * of main took on its machine, carries that on.
 */
function keepWaiting({ state, deps }: StepHost, chain: ActiveChain): void {
  if (!chain.awaits || deps.waitsForTasks?.(chain.project) !== true) return
  const other = lanesOf(state, chain.project)[0]
  if (other !== undefined) other.awaits = true
  else if (!state.queue.includes(chain.project)) state.queue.push(chain.project)
}

/**
 * The lane has no task to take. Another lane of the project goes on: only this one ends. The last one ends the chain,
 * unless a task is left that no machine of the lanes may take now — then the project waits in the queue for one. A
 * project set to wait for new tasks (BTN-2666) goes to the queue too, taking no place there until one comes.
 */
function endLane(host: StepHost, chain: ActiveChain, tasks: Task[]): void {
  const { state, deps, placement } = host
  const machine = placement.machineOf(chain)
  host.drop(chain)
  if (lanesOf(state, chain.project).length > 0) {
    deps.log(`chain: a lane of ${chain.project} on machine ${machine} ends, no task left for it`)
  } else if (host.stops.reach(chain.project, placement.orderOf(chain.project, tasks))) {
    // A stop block is the person's Stop put ahead: feedback on a pull request waits for Start.
    host.reviews.stopped(chain.project)
  } else if (machine !== undefined && placement.nextOf(chain.project, tasks) !== undefined) {
    deps.log(`chain: ${chain.project} waits for a machine that may take its next task`)
    state.queue.unshift(chain.project)
  } else {
    const waits = deps.waitsForTasks?.(chain.project) === true
    if (waits && !state.queue.includes(chain.project)) state.queue.push(chain.project)
    deps.log(waits ? `chain: ${chain.project} waits for new tasks` : `chain: ${chain.project} ended, no task left to run`)
    deps.event?.({ level: 'info', notice: notice('eventLog.chainEnded', { project: chain.project }), place: { view: 'project', project: chain.project } })
    host.reviews.ended(chain.project)
  }
  deps.save(state)
}
