import { describe, expect, it, vi } from 'vitest'
import { noticeOf } from '../notice/notice.js'
import { fakeTask } from '../tracker/fixture.js'
import type { Task, TaskPriority } from '../tracker/model.js'
import { backlog, setup, task, todo } from './dispatcher.fixture.js'
import { entryPlaces, placedOrder, underWayFirst, type EntryLists } from './into-chain.js'
import { chainOrder, milestoneMode, OrderGraph } from './order.js'

describe('the backlog\'s places between state builds (BTN-2825)', () => {
  const tasks = () => [task('ABC-1'), task('ABC-2'), task('ABC-3', backlog)]

  it('are kept while nothing they come from changes, a new read of the same tasks included', () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', tasks())
    const first = dispatcher.orders().ABC!
    expect(dispatcher.orders().ABC!.landing).toBe(first.landing)
    dispatcher.setTasks('ABC', tasks().map((each) => ({ ...each, title: 'renamed' })))
    expect(dispatcher.orders().ABC!.landing).toBe(first.landing)
  })

  it('are worked out again when a task, the order or an entry rule changes', () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', tasks())
    expect(dispatcher.orders().ABC!.landing).toEqual({ 'ABC-3': null })

    dispatcher.setTasks('ABC', tasks().map((each) => (each.id === 'ABC-3' ? { ...each, priority: 'urgent' as const } : each)))
    expect(dispatcher.orders().ABC!.landing).toEqual({ 'ABC-3': 'ABC-1' })

    dispatcher.reorder('ABC', ['ABC-2', 'ABC-1'])
    expect(dispatcher.orders().ABC!.landing).toEqual({ 'ABC-3': 'ABC-2' })
  })

  it('sorts the ids of a large project once, not for each task of the backlog', () => {
    const { dispatcher } = setup({ fillMilestone: true })
    const v1 = { label: 'v0.1', targetDate: null }
    const many = Array.from({ length: 300 }, (_, at) => ({ ...task(`ABC-${at + 1}`, at < 150 ? todo : backlog), milestone: at % 3 === 0 ? null : v1 }))
    dispatcher.setTasks('ABC', many)
    const compare = vi.spyOn(Intl.Collator.prototype, 'compare', 'get')
    try {
      expect(Object.keys(dispatcher.orders().ABC!.landing!)).toHaveLength(150)
      expect(compare.mock.calls.length).toBeLessThan(20_000)
    } finally {
      compare.mockRestore()
    }
  })
})

/** A seeded generator: the same tasks on every run. */
function random(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 2 ** 32) * below)
  }
}

const PRIORITY: TaskPriority[] = ['urgent', 'high', 'none']

/** Tasks with links between them, to parents in the set and outside it, and milestones with and without a tracker's place. */
function scattered(pick: (below: number) => number, count: number): Task[] {
  const milestones = [
    { label: 'v0.1', targetDate: null, trackerOrder: { source: 'one', value: 2 } },
    { label: 'v0.2', targetDate: null, trackerOrder: { source: 'one', value: 1 } },
    { label: 'v0.3', targetDate: null },
  ]
  const id = () => `ABC-${pick(count + 2) + 1}`
  return Array.from({ length: count }, (_, at) =>
    fakeTask(`ABC-${at + 1}`, {
      blockedBy: pick(3) === 0 ? [id()] : [],
      parent: pick(8) === 0 ? id() : null,
      milestone: pick(3) === 0 ? milestones[pick(pick(6) === 0 ? 3 : 2)]! : null,
      priority: PRIORITY[pick(3)]!,
    }),
  )
}

function outcome(build: () => string[]): unknown {
  try {
    return build()
  } catch (error) {
    return noticeOf(error)
  }
}

describe('OrderGraph', () => {
  it('orders an added task as the order built anew with it does', () => {
    let built = 0
    for (let seed = 1; seed <= 600; seed++) {
      const pick = random(seed)
      const tasks = scattered(pick, 2 + pick(9))
      const [added, ...base] = tasks
      const preferred = base.filter(() => pick(2) === 0).map((each) => each.id)
      const mode = milestoneMode(tasks.flatMap((each) => each.milestone ?? []))
      const order = new OrderGraph(base, [added!], mode).run(preferred, added)
      const anew = outcome(() => chainOrder([...base, added!], preferred))
      if (Array.isArray(anew)) built++
      expect({ seed, order: order.length === tasks.length ? order : 'stuck' }).toEqual({ seed, order: Array.isArray(anew) ? anew : 'stuck' })
    }
    expect(built).toBeGreaterThan(200)
  })
})

describe('entryPlaces', () => {
  it('finds for each task the place the order built anew gives it', () => {
    let placed = 0
    for (let seed = 1; seed <= 600; seed++) {
      const pick = random(seed)
      const tasks = scattered(pick, 3 + pick(9))
      const chain = tasks.filter(() => pick(2) === 0)
      const rest = tasks.filter((each) => !chain.includes(each))
      const blockers = rest.filter((each) => chain.some((other) => other.blockedBy.includes(each.id)))
      const all = chain.map((each) => each.id).sort(() => pick(3) - 1)
      const stored = pick(3) === 0 ? undefined : pick(4) === 0 ? all.slice(1) : all
      const running = pick(2) === 0 ? chain.slice(0, pick(3)).map((each) => each.id) : []
      const lists: EntryLists = { chain, blockers, entering: rest, donor: undefined, stored, running }

      const { landing, refused } = entryPlaces(lists)

      const expected: Record<string, unknown> = {}
      for (const entering of rest) {
        const joined = [...chain, entering]
        const order = outcome(() => {
          const ranked = stored === undefined ? undefined : placedOrder(stored, running, joined, blockers.filter((each) => each !== entering))
          return chainOrder(joined, underWayFirst(running, ranked ?? stored))
        })
        if (Array.isArray(order)) placed++
        expected[entering.id] = Array.isArray(order) ? (order[order.indexOf(entering.id) + 1] ?? null) : order
      }
      expect({ seed, places: { ...landing, ...refused } }).toEqual({ seed, places: expected })
    }
    expect(placed).toBeGreaterThan(500)
  })
})
