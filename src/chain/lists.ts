import { notice, noticeOf, type Notice } from '../notice/notice.js'
import { isOpen, type Task } from '../tracker/model.js'
import type { BlockerRef, ChainState, DispatcherDeps, ProjectOrder } from './model.js'
import { milestoneSequence, withMilestoneOrder, type SequencedMilestone } from './milestone-sequence.js'
import { activeMilestone, milestoneCandidate, type ChainView } from './milestones.js'
import { ancestorsOf, chainOrder, waitingBlockers, withFresh, withWaiting } from './order.js'
import type { Reviews } from './reviews.js'
import { admits, changedAfterEntry, isActive, isTerminal, missingLabel, requiredOn, type ChainRules } from './rules.js'

/** The task as "Into the chain" leaves it: with the label on, put on after any change of its text. */
function labelledAnew(task: Task, label: string): Task {
  const { edited: _, ...rest } = task
  return { ...rest, labels: task.labels.some((each) => each === label) ? task.labels : [...task.labels, label] }
}

/** Each project's tasks as the dispatcher last sorted them, and the order and views the page gets from them. */
export class TaskLists {
  /** The project's open tasks as the tracker last gave them, before the chain's filter. */
  readonly listed = new Map<string, Task[]>()
  readonly tasks = new Map<string, Task[]>()
  readonly waiting = new Map<string, Task[]>()
  readonly outside = new Map<string, Task[]>()
  readonly backlog = new Map<string, Task[]>()
  readonly done = new Map<string, Set<string>>()
  private readonly changed = new Set<string>()

  constructor(
    private readonly state: ChainState,
    private readonly deps: DispatcherDeps,
    private readonly reviews: Reviews,
    /** The task the project's chain leads, as `Dispatcher.currentOf` gives it. */
    private readonly currentOf: (project: string) => string | undefined,
    /** Every lane's task, the head lane's first: they lead the order as one group (BTN-1611). */
    private readonly runningOf: (project: string) => string[],
  ) {}

  maps(): Map<string, unknown>[] {
    return [this.listed, this.tasks, this.waiting, this.outside, this.backlog, this.done]
  }

  /** The tasks of the list the chain would take, and their open blockers outside it. */
  sorted(project: string, tasks: Task[]): { chain: Task[]; waiting: Task[] } {
    const rules = (task: Task) => this.deps.rules(project, task.id)
    const chain = tasks.filter((task) => admits(rules(task), task) && this.enters(project, task, rules(task)))
    for (const task of tasks) if (changedAfterEntry(rules(task), task)) this.noteChanged(task)
    const outside = (this.outside.get(project) ?? []).filter((task) => isOpen(task.status))
    const waiting = waitingBlockers(chain, [...tasks, ...outside].filter((task) => !isTerminal(rules(task), task.status) && !chain.includes(task)))
    return { chain, waiting }
  }

  /** The log's line for each change of an outsider's text after its label, once: the tracker is polled again and again. */
  private noteChanged(task: Task): void {
    const key = `${task.id}@${task.edited!.at}`
    if (this.changed.has(key)) return
    this.changed.add(key)
    this.deps.log(`chain: ${task.id} is kept out: its author, not a member of the repository, changed its text at ${new Date(task.edited!.at).toISOString()}, after its entry label; "Into the chain" puts the label on again`)
  }

  private enters(project: string, task: Task, rules: ChainRules): boolean {
    const current = this.currentOf(project) === task.id
    if (this.reviews.holds(project, task.id) && !current) return false
    if (isActive(rules, task.status)) return true
    return current && this.deps.machine.busy(task.id)
  }

  orders(): Record<string, ProjectOrder> {
    const result: Record<string, ProjectOrder> = {}
    for (const [project, tasks] of this.tasks) {
      const waiting = this.waitingIds(project)
      const backlog = (this.backlog.get(project) ?? []).map((task) => task.id)
      const listed = this.outside.get(project) ?? []
      const outside = (this.waiting.get(project) ?? []).filter((task) => listed.includes(task))
      const reviews = this.reviews.views(project)
      const milestones = this.milestones(project)
      const changed = (this.backlog.get(project) ?? []).filter((task) => changedAfterEntry(this.deps.rules(project, task.id), task)).map((task) => task.id)
      const blockers = this.unlistedBlockers(project)
      const extra = {
        ...(outside.length > 0 && { outside }),
        ...(blockers.length > 0 && { blockers }),
        ...(reviews.length > 0 && { reviews }),
        ...(milestones.length > 0 && { milestones }),
        ...(changed.length > 0 && { changed }),
      }
      try {
        const order = chainOrder(tasks, this.preferred(project))
        const { landing, landingMilestones, refused } = this.landing(project)
        result[project] = {
          order,
          waiting,
          ...extra,
          backlog,
          ...(Object.keys(landing).length > 0 ? { landing } : {}),
          ...(Object.keys(landingMilestones).length > 0 ? { landingMilestones } : {}),
          ...(Object.keys(refused).length > 0 ? { refused } : {}),
          ...this.requiredLabels(project),
          error: null,
        }
      } catch (error) {
        result[project] = { order: [], waiting, ...extra, backlog, ...this.requiredLabels(project), error: noticeOf(error) }
      }
    }
    return result
  }

  private unlistedBlockers(project: string): BlockerRef[] {
    const listed = this.listed.get(project) ?? []
    const wanted = new Set(listed.filter((task) => isOpen(task.status)).flatMap((task) => task.blockedBy))
    for (const task of listed) wanted.delete(task.id)
    // Two readers of a project may both have read one blocker.
    const known = new Map((this.outside.get(project) ?? []).map((task) => [task.id, task]))
    return [...known.values()].filter((task) => wanted.has(task.id)).map(({ id, title, status }) => ({ id, title, status }))
  }

  view(project: string): ChainView {
    const listed = this.outside.get(project) ?? []
    return {
      tasks: this.tasks.get(project) ?? [],
      blockers: (this.waiting.get(project) ?? []).filter((task) => !listed.includes(task)),
      current: this.currentOf(project),
    }
  }

  whyEmpty(project: string, tasks: Task[]): Notice {
    const skipped = this.state.skipped[project] ?? []
    if (tasks.length > 0) return tasks.every((task) => skipped.includes(task.id)) ? notice('chain.emptySkipped', {}) : notice('chain.emptyBlocked', {})
    const backlog = this.backlog.get(project) ?? []
    const active = backlog.find((task) => isActive(this.deps.rules(project, task.id), task.status))
    if (backlog.some((task) => changedAfterEntry(this.deps.rules(project, task.id), task))) return notice('chain.emptyChanged', {})
    if (active !== undefined) {
      const { requiredLabels } = this.deps.rules(project, active.id)
      return requiredLabels.length === 0 ? notice('chain.emptyOutsiders', {}) : notice('chain.emptyLabels', { labels: requiredLabels })
    }
    return backlog.length > 0 ? notice('chain.emptyStatus', {}) : notice('chain.emptyNone', {})
  }

  /** The status before the chain the task waits in with the question label on; `undefined` — it is not parked so. */
  parkedIn(project: string, id: string): string | undefined {
    const task = this.listed.get(project)?.find((each) => each.id === id)
    if (task === undefined || !task.question) return undefined
    const rules = this.deps.rules(project, id)
    return isActive(rules, task.status) || isTerminal(rules, task.status) ? undefined : task.status.name
  }

  waitingIds(project: string): string[] {
    return (this.waiting.get(project) ?? []).map((task) => task.id)
  }

  /** Whether the task is open in the tracker, in the chain or out of it. */
  readonly listedOpen = (project: string, task: string): boolean =>
    [...(this.tasks.get(project) ?? []), ...(this.waiting.get(project) ?? []), ...(this.backlog.get(project) ?? [])].some((each) => each.id === task)

  /** The saved order with the backlog and the own waiting blockers ranked too; the stored one where the tasks give none. */
  kept(project: string): string[] | undefined {
    const stored = this.state.orders[project]
    const chain = this.tasks.get(project) ?? []
    if (stored === undefined && chain.length === 0) return undefined
    const outside = this.outside.get(project) ?? []
    const waiting = (this.waiting.get(project) ?? []).filter((task) => !outside.includes(task))
    const tasks = [...chain, ...waiting, ...(this.backlog.get(project) ?? [])]
    try {
      return chainOrder(tasks, this.preferred(project, stored))
    } catch {
      return stored
    }
  }

  /** The view `Dispatcher.setTasks(project, tasks)` would give, the lists left as they are. */
  preview(project: string, read: Task[]): ChainView {
    const { chain, waiting } = this.sorted(project, withMilestoneOrder(read, this.deps.milestoneOrder?.(project) ?? []))
    const outside = this.outside.get(project) ?? []
    return { tasks: chain, blockers: waiting.filter((task) => !outside.includes(task)), current: this.currentOf(project) }
  }

  /** The stored order with every running lane's task ahead of it, so nothing lands between or above them. */
  private preferred(project: string, stored = this.state.orders[project]): string[] | undefined {
    const running = this.runningOf(project)
    if (running.length === 0) return stored
    return [...running, ...(stored ?? []).filter((id) => !running.includes(id))]
  }

  placeNew(project: string): boolean {
    const placed = this.placed(project, this.tasks.get(project) ?? [])
    if (placed === undefined) return false
    this.state.orders[project] = placed
    return true
  }

  /** The manual order with the chain's new tasks put in and the gone ones dropped; `undefined` — there is none or nothing changes. */
  private placed(project: string, tasks: Task[], waiting: Task[] = this.waiting.get(project) ?? []): string[] | undefined {
    const stored = this.state.orders[project]
    if (stored === undefined) return undefined
    const open = new Set(tasks.map((task) => task.id))
    const kept = stored.filter((id) => open.has(id))
    const fresh = [...open].filter((id) => !stored.includes(id))
    if (fresh.length === 0 && kept.length === stored.length) return undefined

    const preferred = this.preferred(project, kept)!.filter((id) => open.has(id))
    const running = new Set(this.runningOf(project))
    const pinned = preferred.findIndex((id) => !running.has(id))
    // A new task that holds another, even through a blocker still locked — a locked blocker put "Into the chain" — keeps
    // the place it stood at locked, as `withWaiting` shows it (BTN-1642).
    const locked = waiting.filter((task) => !open.has(task.id))
    const all = [...tasks, ...locked]
    const holding = new Set(all.flatMap((task) => [...task.blockedBy, ...ancestorsOf(task)]))
    const holds = fresh.filter((id) => holding.has(id))
    const ranked = withFresh(tasks, preferred, fresh.filter((id) => !holding.has(id)), pinned < 0 ? preferred.length : pinned)
    const blockers = new Map(all.map((task) => [task.id, task.blockedBy]))
    const ancestors = new Map(all.map((task) => [task.id, ancestorsOf(task)]))
    const shown = new Set(locked.map((task) => task.id))
    const base = withWaiting(ranked, [...holds, ...shown], blockers, ancestors).filter((id) => !shown.has(id))
    try {
      return chainOrder(tasks, base)
    } catch {
      return base
    }
  }

  /** The milestones of the tasks of the chain, its own waiting blockers and the backlog, already ranked by `setTasks`. */
  private milestones(project: string): SequencedMilestone[] {
    const outside = this.outside.get(project) ?? []
    const waiting = (this.waiting.get(project) ?? []).filter((task) => !outside.includes(task))
    const live = [...(this.tasks.get(project) ?? []), ...waiting, ...(this.backlog.get(project) ?? [])].flatMap((task) => (task.milestone === null ? [] : [task.milestone]))
    return milestoneSequence(live, this.deps.milestoneOrder?.(project) ?? [])
  }

  private requiredLabels(project: string): Pick<ProjectOrder, 'requiredLabel'> {
    const requiredLabel: Record<string, boolean> = {}
    for (const task of [...(this.tasks.get(project) ?? []), ...(this.backlog.get(project) ?? []), ...(this.waiting.get(project) ?? [])]) {
      const rules = this.deps.rules(project, task.id)
      if (missingLabel(rules, task) !== null) requiredLabel[task.id] = false
      else if (requiredOn(rules, task).length > 0) requiredLabel[task.id] = true
    }
    return Object.keys(requiredLabel).length > 0 ? { requiredLabel } : {}
  }

  /** Called only once the chain's own order builds, so a refusal is the task's doing. */
  private landing(project: string): Pick<Required<ProjectOrder>, 'landing' | 'landingMilestones' | 'refused'> {
    const chain = this.tasks.get(project) ?? []
    const outside = this.outside.get(project) ?? []
    const blockers = (this.waiting.get(project) ?? []).filter((task) => !outside.some((each) => each.id === task.id))
    const landing: Record<string, string | null> = {}
    const landingMilestones: NonNullable<ProjectOrder['landingMilestones']> = {}
    const refused: Record<string, Notice> = {}
    const donor = this.deps.fillsMilestone?.(project) ? activeMilestone(chain, this.currentOf(project)) : undefined
    for (const listed of [...(this.backlog.get(project) ?? []), ...blockers]) {
      const rules = this.deps.rules(project, listed.id)
      // "Into the chain" puts the missing required label on, or on again over a changed text: the place is the labelled task's.
      const label = missingLabel(rules, listed)
      const task = label === null ? listed : labelledAnew(listed, label)
      if (!admits(rules, task)) continue
      const planned = [...chain, task, ...blockers.filter((each) => each.id !== task.id)]
      const candidate = milestoneCandidate(task, donor, planned)
      const tasks = [...chain, candidate]
      try {
        const rest = blockers.filter((each) => each.id !== task.id)
        const order = chainOrder(tasks, this.preferred(project, this.placed(project, tasks, rest) ?? this.state.orders[project]))
        landing[task.id] = order[order.indexOf(task.id) + 1] ?? null
        if (candidate !== task) landingMilestones[task.id] = candidate.milestone!
      } catch (error) {
        refused[task.id] = noticeOf(error)
      }
    }
    return { landing, landingMilestones, refused }
  }
}
