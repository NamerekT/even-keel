import { noticeOf } from '../notice/notice.js'
import { PRIORITIES, type Task, type TaskMilestone } from '../tracker/model.js'
import type { ProjectOrder } from './model.js'
import { milestoneCandidate } from './milestones.js'
import { ancestorsOf, chainOrder, milestoneMode, milestonesOf, OrderGraph, withFresh, withWaiting } from './order.js'

/** Where each task "Into the chain" takes would stand: the task after it, the milestone it would get, or why it cannot. */
export type EntryPlaces = Pick<Required<ProjectOrder>, 'landing' | 'landingMilestones' | 'refused'>

export interface EntryLists {
  chain: Task[]
  /** The chain's open blockers still outside it that the tracker reads as the project's own. */
  blockers: Task[]
  /** The tasks "Into the chain" takes, each as the tracker lists it. */
  entering: Task[]
  /** Whose milestone a task without one gets; `undefined` — none is filled. */
  donor: Task | undefined
  /** The project's saved order. */
  stored: string[] | undefined
  running: string[]
}

/**
 * The places of a project's tasks, worked out anew only when something they come from changes: every state build asks,
 * and a project may have hundreds of them (BTN-2825).
 */
export class EntryPlacesKept {
  readonly last = new Map<string, { from: string; places: EntryPlaces }>()

  of(project: string, lists: EntryLists): EntryPlaces {
    // Only what `entryPlaces` reads: a changed field of a task read there belongs here too.
    const read = (task: Task) => [task.id, task.blockedBy, task.parent, task.ancestors, task.priority, task.milestone]
    const { chain, blockers, entering, donor, stored, running } = lists
    const from = JSON.stringify([chain.map(read), blockers.map(read), entering.map(read), donor?.milestone, stored, running])
    const kept = this.last.get(project)
    if (kept?.from === from) return kept.places
    const places = entryPlaces(lists)
    this.last.set(project, { from, places })
    return places
  }
}

export function entryPlaces({ chain, blockers, entering, donor, stored, running }: EntryLists): EntryPlaces {
  const result: EntryPlaces = { landing: {}, landingMilestones: {}, refused: {} }
  const planned = graphsOf([...chain, ...blockers], entering)
  const joined = graphsOf(chain, entering)
  const after = successorIn(chain, blockers, stored, running, (blocker) => planned(blocker).builds(blocker))
  for (const task of entering) {
    const candidate = milestoneCandidate(task, donor, (each) => planned(each).builds(each))
    const graph = joined(candidate)
    if (!graph.builds(candidate)) {
      result.refused[task.id] = noticeOf(graph.refusal([...chain, candidate], candidate))
      continue
    }
    result.landing[task.id] = after(graph, candidate)
    if (candidate !== task) result.landingMilestones[task.id] = candidate.milestone!
  }
  return result
}

/** The graph of `base` that takes the task: one for each comparator of milestones the tasks may bring with them. */
function graphsOf(base: Task[], extras: Task[]): (task: Task) => OrderGraph {
  const milestones = milestonesOf(base)
  const own = milestoneMode(milestones)
  const modeWith = (milestone: TaskMilestone | null) => {
    if (milestone === null) return own
    if (milestones.length === 0) return milestoneMode([milestone])
    return own === null ? null : milestoneMode([milestones[0]!, milestone])
  }
  const built = new Map<string | null, OrderGraph>()
  return (task) => {
    const mode = modeWith(task.milestone)
    let graph = built.get(mode)
    if (graph === undefined) built.set(mode, (graph = new OrderGraph(base, extras, mode)))
    return graph
  }
}

/**
 * The task after the entering one, in the order the chain would have with it; its graph builds. `straight` — whether the
 * chain and its blockers build an order, so nothing of theirs blocks in a circle.
 */
function successorIn(
  chain: Task[],
  blockers: Task[],
  stored: string[] | undefined,
  running: string[],
  straight: (blocker: Task) => boolean,
): (graph: OrderGraph, task: Task) => string | null {
  const next = (order: string[], task: Task) => order[order.indexOf(task.id) + 1] ?? null
  if (stored === undefined) return (graph, task) => next(graph.run(running, task, task.id), task)

  const inChain = new Set(chain.map((task) => task.id))
  const saved = new Set(stored)
  const covered = chain.every((task) => saved.has(task.id))
  // The saved order of the chain as a new task finds it: the same for each one, so it is put together once.
  const kept = underWayFirst(running, stored.filter((id) => inChain.has(id)))!.filter((id) => inChain.has(id))
  const pinned = running.filter((id) => inChain.has(id)).length
  const priority = new Map(chain.map((task) => [task.id, PRIORITIES.indexOf(task.priority)]))
  const waits = new Map([...chain, ...blockers].map((task) => [task.id, task.blockedBy]))
  const parents = new Map([...chain, ...blockers].map((task) => [task.id, ancestorsOf(task)]))
  const holding = new Set([...chain, ...blockers].flatMap((task) => [...task.blockedBy, ...ancestorsOf(task)]))
  const locked = new Set(blockers.map((task) => task.id))

  // The chain with every locked blocker where it holds: one for whichever of them enters, unless they block in a circle,
  // where `withWaiting` places them by the order it meets them in (`null`).
  let shown: string[] | null | undefined

  /** `placedOrder` of the chain with the one new task. */
  const ranked = (task: Task): string[] => {
    const { id } = task
    if (holding.has(id) || task.blockedBy.includes(id) || ancestorsOf(task).includes(id)) {
      if (shown === undefined && locked.has(id)) shown = straight(task) ? withWaiting(kept, [...locked], waits, parents) : null
      let all = locked.has(id) ? shown : null
      if (all == null) {
        waits.set(id, task.blockedBy)
        parents.set(id, ancestorsOf(task))
        all = withWaiting(kept, [id, ...[...locked].filter((each) => each !== id)], waits, parents)
      }
      return all.filter((each) => each === id || !locked.has(each))
    }
    const own = PRIORITIES.indexOf(task.priority)
    const at = kept.findIndex((other, index) => index >= pinned && priority.get(other)! >= own)
    return kept.toSpliced(at < 0 ? kept.length : at, 0, id)
  }

  return (graph, task) => {
    if (!covered || saved.has(task.id) || running.includes(task.id)) {
      const rest = blockers.filter((each) => each.id !== task.id)
      const placed = placedOrder(stored, running, [...chain, task], rest, (_, preferred) => graph.run(preferred, task))
      return next(graph.run(underWayFirst(running, placed ?? stored), task, task.id), task)
    }
    const preferred = ranked(task)
    let order = graph.run(preferred, task, task.id)
    // The order is built twice, the second time with the running tasks put back ahead: the same unless they moved.
    if (kept.slice(0, pinned).some((id, index) => order[index] !== id)) {
      order = graph.run(underWayFirst(running, graph.run(preferred, task)), task, task.id)
    }
    return next(order, task)
  }
}

/** The order to prefer: every running lane's task ahead of the saved one, so nothing lands between or above them. */
export function underWayFirst(running: string[], stored: string[] | undefined): string[] | undefined {
  if (running.length === 0) return stored
  return [...running, ...(stored ?? []).filter((id) => !running.includes(id))]
}

/** The manual order with the chain's new tasks put in and the gone ones dropped; `undefined` — nothing changes. */
export function placedOrder(
  stored: string[],
  running: string[],
  tasks: Task[],
  waiting: Task[],
  order: (tasks: Task[], preferred: string[]) => string[] = chainOrder,
): string[] | undefined {
  const open = new Set(tasks.map((task) => task.id))
  const saved = new Set(stored)
  const kept = stored.filter((id) => open.has(id))
  const fresh = [...open].filter((id) => !saved.has(id))
  if (fresh.length === 0 && kept.length === stored.length) return undefined

  const preferred = underWayFirst(running, kept)!.filter((id) => open.has(id))
  const underWay = new Set(running)
  const pinned = preferred.findIndex((id) => !underWay.has(id))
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
    return order(tasks, base)
  } catch {
    return base
  }
}
