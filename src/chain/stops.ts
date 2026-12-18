import { randomUUID } from 'node:crypto'
import { fail, notice } from '../notice/notice.js'
import type { Task } from '../tracker/model.js'
import type { ChainState, DispatcherDeps } from './model.js'

/**
 * An action block of the chain (BTN-980): a line between its tasks that starts no agent. The chain takes nothing below
 * it; once the chain comes to it, it stops, and a timed one starts the chain again at `until`. It lives only in Even
 * Keel, never in the tracker (`docs/chain/stops.md`).
 */
export interface ChainStop {
  id: string
  /** The task right below it; `null` — it stands at the end of its milestone. */
  before: string | null
  /** The milestone of the group it stands in, `null` — the tasks without one. */
  milestone: string | null
  /** When the chain starts again, ISO; absent — a plain stop, gone once the chain comes to it. */
  until?: string
  /** When the chain came to this timed stop and stopped there, ISO; it stays until `until` or Start. */
  reached?: string
}

type MilestoneOf = (task: string) => string | null

/** Where the stop stands in `order`: the index of the task right below it, `order.length` — at the end. */
export function stopIndex(stop: ChainStop, order: readonly string[], milestoneOf: MilestoneOf): number {
  if (stop.before !== null) {
    const at = order.indexOf(stop.before)
    if (at >= 0) return at
  }
  let last = -1
  for (const [index, id] of order.entries()) if (milestoneOf(id) === stop.milestone) last = index
  return last + 1
}

interface PlacedStop {
  stop: ChainStop
  index: number
}

/** The stops with their indexes, highest first; the end of a milestone stands above a stop at the top of the next one. */
function ranked(stops: readonly ChainStop[], order: readonly string[], milestoneOf: MilestoneOf): PlacedStop[] {
  const anchored = ({ stop, index }: PlacedStop) => Number(stop.before !== null && order[index] === stop.before)
  return stops.map((stop) => ({ stop, index: stopIndex(stop, order, milestoneOf) })).sort((a, b) => a.index - b.index || anchored(a) - anchored(b))
}

/** The highest stop of the order; `undefined` — there is none. */
export function firstStop(stops: readonly ChainStop[], order: readonly string[], milestoneOf: MilestoneOf): PlacedStop | undefined {
  return ranked(stops, order, milestoneOf)[0]
}

/**
 * The stops after the chain's order went from `before` to `after`: one whose task left the chain stands on the next task
 * of `before` still there, of its own milestone, else at the end of its milestone. The same list when nothing moved.
 */
export function reanchored(stops: ChainStop[], before: readonly string[], after: readonly string[], milestoneOf: MilestoneOf): ChainStop[] {
  const kept = new Set(after)
  let moved = false
  const result = stops.map((stop) => {
    if (stop.before === null || kept.has(stop.before)) return stop
    const at = before.indexOf(stop.before)
    if (at < 0) return stop
    moved = true
    const next = before.slice(at + 1).find((id) => kept.has(id))
    return { ...stop, before: next !== undefined && milestoneOf(next) === stop.milestone ? next : null }
  })
  return moved ? result : stops
}

/** Where a person puts a stop: the task right below it, or the end of `milestone`; with `until` — a timed one. */
export interface StopPlace {
  before: string | null
  milestone: string | null
  until?: string
}

/** The stop blocks of every project's chain and what the dispatcher does at them (BTN-980, `docs/chain/stops.md`). */
export class ChainStops {
  constructor(
    private readonly state: ChainState,
    private readonly deps: Pick<DispatcherDeps, 'now' | 'log' | 'event'>,
    /** The tasks of the project's chain, as the dispatcher last sorted them. */
    private readonly tasksOf: (project: string) => Task[],
    /** Every lane's task: no stop goes above one. */
    private readonly runningOf: (project: string) => string[],
  ) {}

  of(project: string): ChainStop[] {
    return this.state.stops[project] ?? []
  }

  /** How many tasks of `order` stand above the project's first stop; the whole order without stops. */
  cut(project: string, order: readonly string[], tasks = this.tasksOf(project)): number {
    return firstStop(this.of(project), order, milestonesOf(tasks))?.index ?? order.length
  }

  /** The stops for the page: highest first, each with the task of `order` it stands right above now. */
  views(project: string, order: readonly string[]): ChainStop[] | undefined {
    const stops = this.of(project)
    if (stops.length === 0) return undefined
    return ranked(stops, order, milestonesOf(this.tasksOf(project))).map(({ stop, index }) => ({ ...stop, before: order[index] ?? null }))
  }

  add(project: string, place: StopPlace): string {
    this.check(project, place)
    const stop: ChainStop = { id: randomUUID(), before: place.before, milestone: place.milestone, ...(place.until !== undefined && { until: place.until }) }
    this.keep(project, [...this.of(project), stop])
    return stop.id
  }

  move(project: string, id: string, place: Omit<StopPlace, 'until'>): void {
    const stop = this.find(project, id)
    this.check(project, place)
    this.replace(project, { ...stop, before: place.before, milestone: place.milestone })
  }

  /** A chain that stands at the stop goes on at the new time; made plain, the stop only waits for Start. */
  time(project: string, id: string, until: string | null): void {
    const stop = this.find(project, id)
    if (until !== null) {
      this.checkTime(until)
      this.replace(project, { ...stop, until })
      return
    }
    const { until: _, reached: __, ...plain } = stop
    this.replace(project, plain)
  }

  /** Takes the stop away; a chain stopped at it stays stopped. */
  remove(project: string, id: string): void {
    this.keep(project, this.of(project).filter((stop) => stop.id !== id))
  }

  /** The project's tasks got new ids (BTN-1074): each stop follows its task. */
  rename(project: string, names: ReadonlyMap<string, string>): void {
    if (this.of(project).length === 0) return
    this.keep(project, this.of(project).map((stop) => (stop.before === null ? stop : { ...stop, before: names.get(stop.before) ?? stop.before })))
  }

  /** The chain's order went from `before` to `after`: whether a stop moved off a task that left (`reanchored`). */
  follow(project: string, before: readonly string[], after: readonly string[]): boolean {
    const stops = this.of(project)
    const moved = reanchored(stops, before, after, milestonesOf(this.tasksOf(project)))
    if (moved === stops) return false
    this.keep(project, moved)
    return true
  }

  /** The lane finds nothing to take: a timed stop at the head whose time has passed is passed without stopping. */
  passDue(project: string, order: readonly string[]): boolean {
    const first = firstStop(this.of(project), order, milestonesOf(this.tasksOf(project)))
    if (first === undefined || first.stop.until === undefined || first.stop.reached !== undefined) return false
    if (Date.parse(first.stop.until) > this.deps.now().getTime()) return false
    this.deps.log(`chain: ${project} passes its stop: its time ${first.stop.until} is over`)
    this.remove(project, first.stop.id)
    return true
  }

  /**
   * The chain's last lane found nothing above its first stop: the chain stops there. A plain stop is gone, a timed one
   * stays with the time it was reached; whether the project has a stop.
   */
  reach(project: string, order: readonly string[]): boolean {
    const first = firstStop(this.of(project), order, milestonesOf(this.tasksOf(project)))
    if (first === undefined) return false
    const { stop } = first
    if (stop.reached !== undefined) return true
    if (stop.until === undefined) this.remove(project, stop.id)
    else this.replace(project, { ...stop, reached: this.deps.now().toISOString() })
    this.deps.log(`chain: ${project} stopped at its stop block${stop.until === undefined ? '' : ` until ${stop.until}`}`)
    this.deps.event?.({ level: 'info', notice: notice('eventLog.chainAtStop', { project }), place: { view: 'project', project } })
    return true
  }

  /** Start: the chain goes past the stops it stands at, and past the first one when nothing can be taken above it. */
  passOnStart(project: string, order: readonly string[], blocks: () => boolean): boolean {
    let passed = false
    for (const stop of this.of(project)) {
      if (stop.reached === undefined) continue
      this.remove(project, stop.id)
      passed = true
    }
    while (this.of(project).length > 0 && blocks()) {
      const first = firstStop(this.of(project), order, milestonesOf(this.tasksOf(project)))!
      this.remove(project, first.stop.id)
      passed = true
    }
    if (passed) this.deps.log(`chain: ${project} starts past its stop block`)
    return passed
  }

  /** The projects whose chain stands at a timed stop that is due: the stop is gone, the chain is to start. */
  due(): string[] {
    const now = this.deps.now().getTime()
    const projects: string[] = []
    for (const [project, stops] of Object.entries(this.state.stops)) {
      const due = stops.filter((stop) => stop.reached !== undefined && stop.until !== undefined && Date.parse(stop.until) <= now)
      if (due.length === 0) continue
      this.keep(project, stops.filter((stop) => !due.includes(stop)))
      this.deps.log(`chain: ${project} starts again: the time of its stop block has come`)
      projects.push(project)
    }
    return projects
  }

  private check(project: string, place: Omit<StopPlace, 'until'> & { until?: string }): void {
    if (place.until !== undefined) this.checkTime(place.until)
    if (place.before === null) return
    if (!this.tasksOf(project).some((task) => task.id === place.before)) throw fail('chain.notOpen', { task: place.before, project })
    if (this.runningOf(project).includes(place.before)) throw fail('chain.stopAboveRunning', { task: place.before })
  }

  private checkTime(until: string): void {
    const at = Date.parse(until)
    if (!Number.isFinite(at) || at <= this.deps.now().getTime()) throw fail('chain.stopPast', {})
  }

  private find(project: string, id: string): ChainStop {
    const stop = this.of(project).find((each) => each.id === id)
    if (stop === undefined) throw fail('chain.stopGone', {})
    return stop
  }

  private replace(project: string, stop: ChainStop): void {
    this.keep(project, this.of(project).map((each) => (each.id === stop.id ? stop : each)))
  }

  private keep(project: string, stops: ChainStop[]): void {
    if (stops.length === 0) delete this.state.stops[project]
    else this.state.stops[project] = stops
  }
}

function milestonesOf(tasks: readonly Task[]): MilestoneOf {
  const byId = new Map(tasks.map((task) => [task.id, task.milestone?.label ?? null]))
  return (id) => byId.get(id) ?? null
}
