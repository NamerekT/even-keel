import { fail } from '../notice/notice.js'
import { PRIORITIES, type Task, type TaskMilestone } from '../tracker/model.js'

const numeric = new Intl.Collator('en', { numeric: true })
export const byNumber = (a: string, b: string) => numeric.compare(a, b)

type Graph = Map<string, Set<string>>

export function chainOrder(tasks: Task[], preferred: string[] = []): string[] {
  const graph = new OrderGraph(tasks)
  const order = graph.run(preferred)
  if (order.length < graph.size) throw deadlock(tasks, new Set(order))
  return order
}

/**
 * What each task of a set waits for, prepared once. `run` orders them, and with `added` — them with that task too, which
 * only adds to what each waits for, so nothing is built anew (BTN-2825). An `added` already of the set only takes its
 * milestone.
 */
export class OrderGraph {
  private readonly ids: string[]
  private readonly index: Map<string, number>
  /** The tasks that wait for each one. */
  private readonly next: number[][]
  private readonly waits: Int32Array
  /** The tasks under each parent, and those each id blocks, whether it is of the set or not. */
  private readonly under = new Map<string, number[]>()
  private readonly blocks = new Map<string, number[]>()
  private readonly ranks = new Map<TaskMilestone, number>()
  private readonly rankCount: number
  private readonly rank: Int32Array
  private readonly priority: Int32Array
  private readonly numbers: Map<string, number>

  /** `extras` — the tasks `run` may be given as `added`; `mode` — the `milestoneMode` of the set with any of them. */
  constructor(tasks: readonly Task[], extras: readonly Task[] = [], mode = milestoneMode(milestonesOf(tasks))) {
    const own = [...new Map(tasks.map((task) => [task.id, task])).values()]
    this.ids = own.map((task) => task.id)
    this.index = new Map(this.ids.map((id, at) => [id, at]))
    this.numbers = new Map([...new Set([...this.ids, ...extras.map((task) => task.id)])].sort(byNumber).map((id, at) => [id, at]))

    // An extra whose milestone would change the comparator is never given to this graph.
    const milestones = milestonesOf([...tasks, ...extras]).filter((each) => mode === null || milestoneMode([each]) === mode)
    const compare = comparatorOf(mode)
    milestones.sort(compare)
    let last = 0
    for (const [at, milestone] of milestones.entries()) {
      if (at > 0 && compare(milestones[at - 1]!, milestone) !== 0) last++
      this.ranks.set(milestone, last)
    }
    this.rankCount = milestones.length === 0 ? 0 : last + 1

    this.rank = new Int32Array(own.map((task) => this.rankOf(task)))
    this.priority = new Int32Array(own.map((task) => PRIORITIES.indexOf(task.priority)))
    for (const [at, task] of own.entries()) {
      for (const parent of ancestorsOf(task)) addTo(this.under, parent, at)
      for (const blocker of task.blockedBy) addTo(this.blocks, blocker, at)
    }
    this.next = this.ids.map(() => [])
    this.waits = new Int32Array(own.length)
    const wait = (first: number, then: number) => {
      this.next[first]!.push(then)
      this.waits[then]!++
    }
    for (const [at, task] of own.entries()) {
      for (const blocker of task.blockedBy) {
        const first = this.index.get(blocker)
        // A parent closes only with its subtasks (BTN-1235): one outside the set that blocks a task stands for them.
        if (first !== undefined) wait(first, at)
        else for (const subtask of this.under.get(blocker) ?? []) wait(subtask, at)
      }
      for (const parent of ancestorsOf(task)) {
        const then = this.index.get(parent)
        if (then !== undefined) wait(at, then)
      }
    }
  }

  get size(): number {
    return this.ids.length
  }

  /**
   * The ids in the order; fewer than the tasks when what is left waits for itself. `preferred` goes before everything
   * else, as far as the blockers and milestones allow. With `after` the order ends at the task that follows it.
   */
  run(preferred: readonly string[] = [], added?: Task, after?: string): string[] {
    return this.walk(preferred, added, after)
  }

  /** Whether the order of the tasks, `added` among them, has them all: asked without putting them in order. */
  builds(added: Task): boolean {
    return this.walk(undefined, added).length === this.ids.length + (this.index.has(added.id) ? 0 : 1)
  }

  /** What `chainOrder` of `tasks` throws, these being the graph's with `added` and not building. */
  refusal(tasks: Task[], added: Task): Error {
    return deadlock(tasks, new Set(this.walk(undefined, added)))
  }

  /** `preferred` left out — the tasks are taken in any order that keeps the blockers and milestones. */
  private walk(preferred: readonly string[] | undefined, added?: Task, after?: string): string[] {
    const own = this.ids.length
    const known = added === undefined ? undefined : this.index.get(added.id)
    const fresh = added !== undefined && known === undefined ? added : undefined
    const size = fresh === undefined ? own : own + 1
    const waits = new Int32Array(size)
    waits.set(this.waits)
    const rank = new Int32Array(size)
    rank.set(this.rank)
    const priority = new Int32Array(size)
    priority.set(this.priority)
    if (known !== undefined) rank[known] = this.rankOf(added!)

    // The edges of the added task: `into` — how many of each task's finishing it waits for, `out` — who waits for it.
    const into = new Int32Array(fresh === undefined ? 0 : size)
    const out: number[] = []
    if (fresh !== undefined) {
      rank[own] = this.rankOf(fresh)
      priority[own] = PRIORITIES.indexOf(fresh.priority)
      const parents = ancestorsOf(fresh)
      const waitFor = (first: number) => {
        into[first]!++
        waits[own]!++
      }
      const holds = (then: number) => {
        out.push(then)
        waits[then]!++
      }
      for (const blocker of fresh.blockedBy) {
        const first = blocker === fresh.id ? own : this.index.get(blocker)
        if (first !== undefined) waitFor(first)
        else {
          for (const subtask of this.under.get(blocker) ?? []) waitFor(subtask)
          if (parents.includes(blocker)) waitFor(own)
        }
      }
      for (const subtask of this.under.get(fresh.id) ?? []) waitFor(subtask)
      for (const then of this.blocks.get(fresh.id) ?? []) holds(then)
      for (const parent of parents) {
        const then = this.index.get(parent)
        if (parent === fresh.id) waitFor(own)
        else if (then !== undefined) holds(then)
        else for (const blocked of this.blocks.get(parent) ?? []) holds(blocked)
      }
    }

    const idAt = (at: number) => (at === own ? fresh!.id : this.ids[at]!)
    // A milestone starts only when the earlier ones have no task left: its ready tasks stay aside till then.
    const left = new Int32Array(this.rankCount)
    for (let at = 0; at < size; at++) if (rank[at]! >= 0) left[rank[at]!]!++
    let open = 0
    while (open < this.rankCount && left[open] === 0) open++
    const aside: number[][] = []
    const ready: Queue = preferred === undefined ? [] : new Heap(this.keys(preferred, rank, priority, idAt))
    const release = (task: number) => {
      const milestone = rank[task]!
      if (milestone > open) (aside[milestone] ??= []).push(task)
      else ready.push(task)
    }
    for (let at = 0; at < size; at++) if (waits[at] === 0) release(at)

    const order: string[] = []
    let last = false
    const done = (then: number) => {
      if (--waits[then]! === 0) release(then)
    }
    for (let task = ready.pop(); task !== undefined; task = ready.pop()) {
      const id = idAt(task)
      order.push(id)
      if (last) break
      last = id === after
      const milestone = rank[task]!
      if (milestone >= 0 && --left[milestone]! === 0 && milestone === open) {
        do open++
        while (open < this.rankCount && left[open] === 0)
        for (const held of aside[open] ?? []) ready.push(held)
      }
      if (task === own) for (const then of out) done(then)
      else {
        for (const then of this.next[task]!) done(then)
        for (let edges = into[task] ?? 0; edges > 0; edges--) done(own)
      }
    }
    return order
  }

  /** One number a task to compare by: the preferred place, then the milestone (none — after all), the priority, the id. */
  private keys(preferred: readonly string[], rank: Int32Array, priority: Int32Array, idAt: (at: number) => string): Float64Array {
    const place = new Map(preferred.map((id, at) => [id, at]))
    const keys = new Float64Array(rank.length)
    for (let at = 0; at < keys.length; at++) {
      const id = idAt(at)
      const milestone = rank[at]! < 0 ? this.rankCount : rank[at]!
      keys[at] = (((place.get(id) ?? preferred.length) * (this.rankCount + 1) + milestone) * PRIORITIES.length + priority[at]!) * this.numbers.size + this.numbers.get(id)!
    }
    return keys
  }

  private rankOf(task: Task): number {
    return task.milestone === null ? -1 : this.ranks.get(task.milestone)!
  }
}

/** The tasks ready to be taken; a plain array takes the last one put. */
interface Queue {
  push(task: number): unknown
  pop(): number | undefined
}

function addTo(lists: Map<string, number[]>, key: string, value: number): void {
  const list = lists.get(key)
  if (list === undefined) lists.set(key, [value])
  else list.push(value)
}

/** A binary heap of the indices of `keys`, the least key on top. */
class Heap {
  private readonly items: number[] = []

  constructor(private readonly keys: Float64Array) {}

  push(item: number): void {
    const { items, keys } = this
    let at = items.length
    while (at > 0) {
      const up = (at - 1) >> 1
      if (keys[items[up]!]! <= keys[item]!) break
      items[at] = items[up]!
      at = up
    }
    items[at] = item
  }

  pop(): number | undefined {
    const { items, keys } = this
    const top = items[0]
    const item = items.pop()
    if (item === undefined || items.length === 0) return top
    let at = 0
    for (let child = 1; child < items.length; child = at * 2 + 1) {
      if (child + 1 < items.length && keys[items[child + 1]!]! < keys[items[child]!]!) child++
      if (keys[item]! <= keys[items[child]!]!) break
      items[at] = items[child]!
      at = child
    }
    items[at] = item
    return top
  }
}

export function withFresh(tasks: Task[], order: string[], fresh: string[], pinned: number): string[] {
  const priority = priorityOf(tasks)
  const result = [...order]
  const lastFirst = [...fresh].sort((a, b) => priority(b) - priority(a) || byNumber(b, a))
  for (const id of lastFirst) {
    const at = result.findIndex((other, index) => index >= pinned && priority(other) >= priority(id))
    result.splice(at === -1 ? result.length : at, 0, id)
  }
  return result
}

export function checkOrder(tasks: Task[], order: string[]): void {
  const plan = planOf(tasks)
  const milestones = milestonesById(tasks)
  const position = new Map<string, number>()
  for (const [index, id] of order.entries()) {
    if (!plan.blockers.has(id)) throw fail('order.notOpen', { task: id })
    if (position.has(id)) throw fail('order.twice', { task: id })
    position.set(id, index)
  }
  const later = (other: string, index: number) => (position.get(other) ?? -1) > index
  for (const [id, index] of position) {
    const blocker = plan.blockers.get(id)!.find((other) => later(other, index))
    if (blocker !== undefined) throw fail('order.blocked', { task: id, blocker })
    const earlier = plan.earlier(id).find((other) => later(other, index))
    if (earlier !== undefined) {
      throw fail('order.milestone', { task: id, milestone: String(milestones.get(id)), earlier, earlierMilestone: String(milestones.get(earlier)) })
    }
  }
}

export function nextTask(tasks: Task[], order: string[], holding: string[]): string | undefined {
  const blockers = new Map(tasks.map((task) => [task.id, task.blockedBy]))
  const held = new Set(holding)
  for (const id of order) {
    if (!held.has(id) && !(blockers.get(id) ?? []).some((other) => held.has(other))) return id
    held.add(id)
  }
  return undefined
}

/** Whether the order puts a task the chain could start above `current`, or leaves `current` out; held tasks may stand above it. */
export function startsAhead(tasks: Task[], order: string[], current: string, holding: string[]): boolean {
  const at = order.indexOf(current)
  return at < 0 || nextTask(tasks, order.slice(0, at), holding) !== undefined
}

/**
 * Whether a new order puts above `current` a task the chain could start that `before` did not have above it (BTN-1643):
 * what already stands above a running task — one the chain passed over, one that got ready since — stays allowed there,
 * so a move far from the running tasks is never refused.
 */
export function jumpsAhead(tasks: Task[], before: string[], order: string[], current: string, holding: string[]): boolean {
  const at = before.indexOf(current)
  return startsAhead(tasks, order, current, at < 0 ? holding : [...holding, ...before.slice(0, at)])
}

export function openBlockers(tasks: Task[], id: string): string[] {
  const ids = new Set(tasks.map((task) => task.id))
  return tasks.find((task) => task.id === id)?.blockedBy.filter((other) => ids.has(other)) ?? []
}

export function waitingBlockers(chain: Task[], outside: Task[]): Task[] {
  const byId = new Map(outside.map((task) => [task.id, task]))
  const found = new Map<string, Task>()
  const visit = (blockers: string[]) => {
    for (const id of blockers) {
      const blocker = byId.get(id)
      if (blocker === undefined || found.has(id)) continue
      found.set(id, blocker)
      visit(blocker.blockedBy)
    }
  }
  for (const task of chain) visit(task.blockedBy)
  return [...found.values()].sort((a, b) => byNumber(a.id, b.id))
}

/**
 * The order with each waiting blocker in front of the first task it holds; a waiting parent right after its last
 * subtask of the order when that comes earlier (BTN-1235). `ancestors` — a task's parents, as `ancestorsOf` gives them.
 */
export function withWaiting(
  order: string[],
  waiting: string[],
  blockers: ReadonlyMap<string, readonly string[]>,
  ancestors: ReadonlyMap<string, readonly string[]> = new Map(),
): string[] {
  if (waiting.length === 0) return order
  const kept = new Set(waiting)
  const holds = new Map(waiting.map((id) => [id, [] as string[]]))
  for (const id of [...order, ...waiting]) {
    for (const blocker of blockers.get(id) ?? []) if (kept.has(blocker)) holds.get(blocker)!.push(id)
  }
  const position = new Map(order.map((id, index) => [id, index]))
  const afterSubtasks = new Map<string, number>()
  for (const [index, id] of order.entries()) {
    for (const parent of ancestors.get(id) ?? []) if (kept.has(parent)) afterSubtasks.set(parent, index + 1 < order.length ? index + 1 : Infinity)
  }
  const first = new Map<string, number>()
  const firstHeld = (id: string): number => {
    if (position.has(id)) return position.get(id)!
    if (first.has(id)) return first.get(id)!
    first.set(id, Infinity)
    const index = Math.min(afterSubtasks.get(id) ?? Infinity, ...holds.get(id)!.map(firstHeld))
    first.set(id, index)
    return index
  }
  const before = new Map<number, string[]>()
  for (const id of [...waiting].sort(byNumber)) {
    const index = firstHeld(id)
    const group = before.get(index)
    if (group === undefined) before.set(index, [id])
    else group.push(id)
  }
  const placed = (group: string[] | undefined) => (group === undefined ? [] : blockersFirst(group, blockers))
  return [...order.flatMap((id, index) => [...placed(before.get(index)), id]), ...placed(before.get(Infinity))]
}

function blockersFirst(group: string[], blockers: ReadonlyMap<string, readonly string[]>): string[] {
  const rest = [...group]
  const result: string[] = []
  while (rest.length > 0) {
    const free = rest.findIndex((id) => !(blockers.get(id) ?? []).some((other) => rest.includes(other)))
    result.push(...rest.splice(free < 0 ? 0 : free, 1))
  }
  return result
}

export function precedence(tasks: Task[]): Map<string, string[]> {
  const plan = planOf(tasks)
  return new Map([...plan.blockers].map(([id, deps]) => [id, [...deps, ...plan.earlier(id)]]))
}

/** The `trackerOrder` source of a project's saved milestone order (`withMilestoneOrder`): one rank per label, no fallback. */
export const MANUAL_ORDER = 'even-keel:manual'

/** Choose one ordering policy for the complete set, so missing or foreign positions cannot introduce cycles. */
export function milestoneComparator(milestones: readonly TaskMilestone[]): typeof compareMilestones {
  return comparatorOf(milestoneMode(milestones))
}

/** The tracker whose own positions order the milestones; `null` — not all have one of its, and the fallback order does. */
export function milestoneMode(milestones: readonly TaskMilestone[]): string | null {
  const source = milestones[0]?.trackerOrder?.source
  const native = source !== undefined && milestones.every((each) => each.trackerOrder?.source === source && Number.isFinite(each.trackerOrder.value))
  return native ? source : null
}

function comparatorOf(mode: string | null): typeof compareMilestones {
  if (mode === null) return compareMilestones
  if (mode === MANUAL_ORDER) return (a, b) => a.trackerOrder!.value - b.trackerOrder!.value
  return (a, b) => a.trackerOrder!.value - b.trackerOrder!.value || compareMilestones(a, b)
}

export function milestonesOf(tasks: readonly Task[]): TaskMilestone[] {
  return tasks.flatMap((task) => (task.milestone === null ? [] : [task.milestone]))
}

/** The total fallback order, also used when native positions tie. */
export function compareMilestones(a: TaskMilestone, b: TaskMilestone): number {
  const left = versionOf(a.label)
  const right = versionOf(b.label)
  const byVersion = left === null || right === null ? Number(left === null) - Number(right === null) : compareVersions(left, right)
  return byDate(a.targetDate, b.targetDate) || byVersion || byNumber(a.label, b.label)
}

function byDate(a: number | null, b: number | null): number {
  a = Number.isFinite(a) ? a : null
  b = Number.isFinite(b) ? b : null
  if (a === null || b === null) return Number(a === null) - Number(b === null)
  return a - b
}

interface Plan {
  blockers: Map<string, string[]>
  /** `task → blocker → parent`: the blocker stands for the parent of the task's `blockedBy`, which is outside the list. */
  via: Map<string, Map<string, string>>
  /** The tasks of the earlier milestones; asked per task, as all at once they are a square of the set. */
  earlier: (id: string) => string[]
  ranks: Map<string, number>
}

/** The task's open parents as far as the read knows them, nearest first. */
export function ancestorsOf(task: Pick<Task, 'parent' | 'ancestors'>): readonly string[] {
  return task.ancestors ?? (task.parent === null ? [] : [task.parent])
}

function planOf(tasks: Task[]): Plan {
  const ids = new Set(tasks.map((task) => task.id))
  // A parent closes only with its subtasks (BTN-1235): it waits for those in the list, and one outside the list that
  // blocks a task stands for them.
  const under = new Map<string, string[]>()
  for (const task of tasks) {
    for (const parent of ancestorsOf(task)) under.set(parent, [...(under.get(parent) ?? []), task.id])
  }
  const via = new Map<string, Map<string, string>>()
  const blockers = new Map(
    tasks.map((task) => {
      const own = new Set(task.blockedBy.filter((id) => ids.has(id)))
      const through = new Map<string, string>()
      for (const parent of task.blockedBy.filter((id) => !ids.has(id))) {
        for (const id of under.get(parent) ?? []) if (!own.has(id) && !through.has(id)) through.set(id, parent)
      }
      if (through.size > 0) via.set(task.id, through)
      const subtasks = (under.get(task.id) ?? []).filter((id) => !own.has(id) && !through.has(id))
      return [task.id, [...own, ...through.keys(), ...subtasks]]
    }),
  )
  const ranks = milestoneRanks(tasks)
  const earlier = (id: string) => {
    const own = ranks.get(id)
    return own === undefined ? [] : tasks.filter((other) => (ranks.get(other.id) ?? Infinity) < own).map((other) => other.id)
  }
  return { blockers, via, earlier, ranks }
}

function milestoneRanks(tasks: Task[]): Map<string, number> {
  const planned = tasks.flatMap((task) => (task.milestone === null ? [] : [{ id: task.id, milestone: task.milestone }]))
  const compare = milestoneComparator(planned.map((each) => each.milestone))
  planned.sort((a, b) => compare(a.milestone, b.milestone))
  const ranks = new Map<string, number>()
  let rank = 0
  for (const [index, { id, milestone }] of planned.entries()) {
    if (index > 0 && compare(planned[index - 1]!.milestone, milestone) !== 0) rank++
    ranks.set(id, rank)
  }
  return ranks
}

function priorityOf(tasks: Task[]): (id: string) => number {
  const ranks = new Map(tasks.map((task) => [task.id, PRIORITIES.indexOf(task.priority)]))
  return (id) => ranks.get(id) ?? PRIORITIES.length
}

function milestonesById(tasks: Task[]): Map<string, string> {
  return new Map(tasks.flatMap((task) => (task.milestone === null ? [] : [[task.id, task.milestone.label] as const])))
}

function versionOf(label: string): number[] | null {
  const match = /\d+(?:\.\d+)*/.exec(label)
  return match === null ? null : match[0].split('.').map(Number)
}

function compareVersions(a: number[], b: number[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? -1) - (b[index] ?? -1)
    if (difference !== 0) return difference
  }
  return 0
}

/** Why no order builds: `ordered` — the tasks one reached, what is left waits for itself. */
function deadlock(tasks: Task[], ordered: ReadonlySet<string>): Error {
  const plan = planOf(tasks)
  const pending = new Set(tasks.map((task) => task.id).filter((id) => !ordered.has(id)))
  const blockerKnot = knot(new Map([...pending].map((id) => [id, new Set(plan.blockers.get(id)!.filter((other) => pending.has(other)))])))
  if (blockerKnot.size > 0) return fail('order.cycle', { path: pathOf(findCycle(blockerKnot), plan) })

  const milestones = milestonesById(tasks)
  for (const id of [...pending.keys()].sort(byNumber)) {
    const own = plan.ranks.get(id)
    if (own === undefined) continue
    const blocker = plan.blockers.get(id)!.find((other) => (plan.ranks.get(other) ?? -1) > own)
    if (blocker !== undefined) {
      return fail('order.later', { task: id, milestone: String(milestones.get(id)), blocker, blockerMilestone: String(milestones.get(blocker)) })
    }
  }
  const waits = new Map([...pending].map((id) => [id, new Set([...plan.blockers.get(id)!, ...plan.earlier(id)].filter((other) => pending.has(other)))]))
  return fail('order.against', { path: pathOf(findCycle(waits), plan) })
}

/** The cycle as the tracker's links make it: a parent outside the list stands between a task and its subtask. */
function pathOf(cycle: string[], plan: Plan): string {
  const path = cycle.flatMap((id, index) => {
    const parent = plan.via.get(id)?.get(cycle[index + 1] ?? '')
    return parent === undefined ? [id] : [id, parent]
  })
  return path.join(' → ')
}

function knot(graph: Graph): Graph {
  const rest: Graph = new Map([...graph].map(([id, deps]) => [id, new Set(deps)]))
  for (;;) {
    const free = [...rest].filter(([, deps]) => deps.size === 0).map(([id]) => id)
    if (free.length === 0) return rest
    for (const id of free) rest.delete(id)
    for (const deps of rest.values()) for (const id of free) deps.delete(id)
  }
}

function findCycle(pending: Graph): string[] {
  const start = [...pending.keys()].sort(byNumber)[0]!
  const path: string[] = []
  const seen = new Map<string, number>()
  let node = start
  while (!seen.has(node)) {
    seen.set(node, path.length)
    path.push(node)
    node = [...pending.get(node)!].sort(byNumber)[0]!
  }
  const cycle = path.slice(seen.get(node))
  const first = cycle.indexOf([...cycle].sort(byNumber)[0]!)
  const rotated = [...cycle.slice(first), ...cycle.slice(0, first)]
  return [...rotated, rotated[0]!]
}
