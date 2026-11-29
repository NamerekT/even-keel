import { describe, expect, it, vi } from 'vitest'
import { noticeOf } from '../notice/notice.js'
import { fakeTask } from '../tracker/fixture.js'
import type { Task, TaskMilestone, TaskPriority } from '../tracker/model.js'
import { chainOrder, checkOrder, compareMilestones, nextTask, openBlockers, precedence, waitingBlockers, withFresh, withWaiting } from './order.js'

const task = (id: string, ...blockedBy: string[]): Task => fakeTask(id, { blockedBy })

const milestone = (label: string, targetDate = 0): TaskMilestone => ({ label, targetDate })
const v1 = milestone('v0.1 — first slice', 100)
const v2 = milestone('v0.2 — second slice', 200)
const inMilestone = (m: TaskMilestone, id: string, ...blockedBy: string[]): Task => ({ ...task(id, ...blockedBy), milestone: m })
const withPriority = (priority: TaskPriority, id: string, ...blockedBy: string[]): Task => ({ ...task(id, ...blockedBy), priority })

describe('chainOrder', () => {
  it('does not compare every remaining pair when ordering a large archive', () => {
    const tasks = Array.from({ length: 512 }, (_, index) => task(`ABC-${512 - index}`))
    const compare = vi.spyOn(Intl.Collator.prototype, 'compare', 'get')
    try {
      expect(chainOrder(tasks)).toEqual(tasks.map((each) => each.id).toReversed())
      expect(compare.mock.calls.length).toBeLessThan(512 * Math.ceil(Math.log2(512)) * 4)
    } finally {
      compare.mockRestore()
    }
  })

  it('orders independent tasks by number', () => {
    expect(chainOrder([task('ABC-10'), task('ABC-2'), task('ABC-1')])).toEqual(['ABC-1', 'ABC-2', 'ABC-10'])
  })

  it('puts a blocker before the task it blocks', () => {
    expect(chainOrder([task('ABC-1', 'ABC-3'), task('ABC-2'), task('ABC-3', 'ABC-2')])).toEqual([
      'ABC-2',
      'ABC-3',
      'ABC-1',
    ])
  })

  it('resolves a diamond', () => {
    const tasks = [task('ABC-4', 'ABC-2', 'ABC-3'), task('ABC-3', 'ABC-1'), task('ABC-2', 'ABC-1'), task('ABC-1')]
    expect(chainOrder(tasks)).toEqual(['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4'])
  })

  it('names exactly the tasks of a cycle', () => {
    const tasks = [task('ABC-1', 'ABC-2'), task('ABC-2', 'ABC-3'), task('ABC-3', 'ABC-1'), task('ABC-4', 'ABC-1'), task('ABC-5')]
    expect(() => chainOrder(tasks)).toThrow(/cycle: ABC-1 → ABC-2 → ABC-3 → ABC-1$/)
  })

  it('ignores blockers outside the list', () => {
    expect(chainOrder([task('ABC-2', 'XYZ-1'), task('ABC-1', 'ABC-9')])).toEqual(['ABC-1', 'ABC-2'])
  })

  it('follows the preferred order and places new tasks after it', () => {
    const tasks = [task('ABC-1'), task('ABC-2'), task('ABC-3'), task('ABC-4')]
    expect(chainOrder(tasks, ['ABC-3', 'ABC-9', 'ABC-1'])).toEqual(['ABC-3', 'ABC-1', 'ABC-2', 'ABC-4'])
  })

  it('lets a blocker override the preferred order', () => {
    const tasks = [task('ABC-1'), task('ABC-2', 'ABC-3'), task('ABC-3')]
    expect(chainOrder(tasks, ['ABC-2', 'ABC-1', 'ABC-3'])).toEqual(['ABC-1', 'ABC-3', 'ABC-2'])
  })
})

describe('newly ready tasks', () => {
  it('puts a newly unblocked task ahead of lower-ranked tasks already ready', () => {
    const tasks = [task('ABC-1'), task('ABC-2', 'ABC-4'), task('ABC-3'), task('ABC-4')]
    expect(chainOrder(tasks, ['ABC-2', 'ABC-4', 'ABC-3', 'ABC-1'])).toEqual(['ABC-4', 'ABC-2', 'ABC-3', 'ABC-1'])
  })
})

describe('chainOrder with milestones', () => {
  it('finishes an earlier milestone before starting a later one', () => {
    const tasks = [inMilestone(v2, 'ABC-1'), inMilestone(v1, 'ABC-2'), inMilestone(v2, 'ABC-3'), inMilestone(v1, 'ABC-4')]
    expect(chainOrder(tasks)).toEqual(['ABC-2', 'ABC-4', 'ABC-1', 'ABC-3'])
  })

  it('keeps the milestone order against the preferred order', () => {
    const tasks = [inMilestone(v1, 'ABC-1'), inMilestone(v2, 'ABC-2'), inMilestone(v1, 'ABC-3')]
    expect(chainOrder(tasks, ['ABC-2', 'ABC-3', 'ABC-1'])).toEqual(['ABC-3', 'ABC-1', 'ABC-2'])
  })

  it('puts tasks without a milestone last by default but lets the preferred order move them', () => {
    const tasks = [task('ABC-1'), inMilestone(v2, 'ABC-2'), inMilestone(v1, 'ABC-3')]
    expect(chainOrder(tasks)).toEqual(['ABC-3', 'ABC-2', 'ABC-1'])
    expect(chainOrder(tasks, ['ABC-1', 'ABC-3', 'ABC-2'])).toEqual(['ABC-1', 'ABC-3', 'ABC-2'])
  })

  it('lets a blocker without a milestone go first', () => {
    const tasks = [inMilestone(v1, 'ABC-1', 'ABC-2'), task('ABC-2')]
    expect(chainOrder(tasks)).toEqual(['ABC-2', 'ABC-1'])
  })

  it('names a blocker from a later milestone', () => {
    const tasks = [inMilestone(v1, 'ABC-1', 'ABC-2'), inMilestone(v2, 'ABC-2')]
    expect(() => chainOrder(tasks)).toThrow('ABC-1 in v0.1 — first slice is blocked by ABC-2 in the later v0.2 — second slice')
  })

  it('names blockers that go against the milestone order through a task without one', () => {
    const tasks = [inMilestone(v1, 'ABC-1', 'ABC-3'), inMilestone(v2, 'ABC-2'), task('ABC-3', 'ABC-2')]
    expect(() => chainOrder(tasks)).toThrow(/blockers go against the milestone order: ABC-1 → ABC-3 → ABC-2 → ABC-1;/)
  })

  it('still names a plain blocker cycle as a cycle', () => {
    const tasks = [inMilestone(v1, 'ABC-1', 'ABC-2'), inMilestone(v1, 'ABC-2', 'ABC-1'), inMilestone(v2, 'ABC-3')]
    expect(() => chainOrder(tasks)).toThrow(/cycle: ABC-1 → ABC-2 → ABC-1$/)
  })

  it('gives the page codes, not text, for an order that does not build', () => {
    const orderNotice = (tasks: Task[]) => {
      try {
        chainOrder(tasks)
      } catch (error) {
        return noticeOf(error)
      }
    }
    expect(orderNotice([task('ABC-1', 'ABC-2'), task('ABC-2', 'ABC-1')])).toEqual({ code: 'order.cycle', params: { path: 'ABC-1 → ABC-2 → ABC-1' } })
    expect(orderNotice([inMilestone(v1, 'ABC-1', 'ABC-2'), inMilestone(v2, 'ABC-2')])).toEqual({
      code: 'order.later',
      params: { task: 'ABC-1', milestone: v1.label, blocker: 'ABC-2', blockerMilestone: v2.label },
    })
    expect(orderNotice([inMilestone(v1, 'ABC-1', 'ABC-3'), inMilestone(v2, 'ABC-2'), task('ABC-3', 'ABC-2')])).toEqual({
      code: 'order.against',
      params: { path: 'ABC-1 → ABC-3 → ABC-2 → ABC-1' },
    })
  })
})

describe('chainOrder with priorities', () => {
  it('orders by priority before the number', () => {
    const tasks = [
      task('ABC-1'),
      withPriority('low', 'ABC-2'),
      withPriority('urgent', 'ABC-3'),
      withPriority('high', 'ABC-4'),
      withPriority('medium', 'ABC-5'),
      withPriority('urgent', 'ABC-6'),
    ]
    expect(chainOrder(tasks)).toEqual(['ABC-3', 'ABC-6', 'ABC-4', 'ABC-5', 'ABC-2', 'ABC-1'])
  })

  it('lets a blocker of low priority go first', () => {
    const tasks = [withPriority('urgent', 'ABC-1', 'ABC-2'), withPriority('low', 'ABC-2'), withPriority('high', 'ABC-3')]
    expect(chainOrder(tasks)).toEqual(['ABC-3', 'ABC-2', 'ABC-1'])
  })

  it('keeps the milestone order above the priority', () => {
    const tasks = [{ ...inMilestone(v2, 'ABC-1'), priority: 'urgent' as const }, { ...inMilestone(v1, 'ABC-2'), priority: 'low' as const }]
    expect(chainOrder(tasks)).toEqual(['ABC-2', 'ABC-1'])
  })

  it('keeps the preferred order above the priority', () => {
    const tasks = [withPriority('low', 'ABC-1'), withPriority('urgent', 'ABC-2')]
    expect(chainOrder(tasks, ['ABC-1', 'ABC-2'])).toEqual(['ABC-1', 'ABC-2'])
  })
})

describe('withFresh', () => {
  it('puts new tasks of one priority at the head, by number', () => {
    const tasks = ['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4'].map((id) => task(id))
    expect(withFresh(tasks, ['ABC-2', 'ABC-1'], ['ABC-4', 'ABC-3'], 0)).toEqual(['ABC-3', 'ABC-4', 'ABC-2', 'ABC-1'])
  })

  it('puts a new task ahead of its own and lower priorities only', () => {
    const tasks = [
      withPriority('urgent', 'ABC-1'),
      withPriority('high', 'ABC-2'),
      withPriority('medium', 'ABC-3'),
      withPriority('low', 'ABC-4'),
      task('ABC-5'),
      withPriority('high', 'ABC-6'),
      withPriority('medium', 'ABC-8'),
      withPriority('medium', 'ABC-7'),
      task('ABC-9'),
    ]
    const kept = ['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4', 'ABC-5']
    expect(withFresh(tasks, kept, ['ABC-9', 'ABC-8', 'ABC-7', 'ABC-6'], 0)).toEqual([
      'ABC-1',
      'ABC-6',
      'ABC-2',
      'ABC-7',
      'ABC-8',
      'ABC-3',
      'ABC-4',
      'ABC-9',
      'ABC-5',
    ])
  })

  it('goes past a lower priority task that a manual order put higher', () => {
    const tasks = [withPriority('low', 'ABC-1'), withPriority('urgent', 'ABC-2'), withPriority('high', 'ABC-3')]
    expect(withFresh(tasks, ['ABC-1', 'ABC-2'], ['ABC-3'], 0)).toEqual(['ABC-3', 'ABC-1', 'ABC-2'])
  })

  it('never goes ahead of the pinned head', () => {
    const tasks = [withPriority('low', 'ABC-1'), withPriority('low', 'ABC-2'), withPriority('urgent', 'ABC-3')]
    expect(withFresh(tasks, ['ABC-1', 'ABC-2'], ['ABC-3'], 1)).toEqual(['ABC-1', 'ABC-3', 'ABC-2'])
  })

  it('puts a new task last when everything kept is more urgent', () => {
    const tasks = [withPriority('urgent', 'ABC-1'), task('ABC-2')]
    expect(withFresh(tasks, ['ABC-1'], ['ABC-2'], 0)).toEqual(['ABC-1', 'ABC-2'])
  })
})

describe('compareMilestones', () => {
  const sorted = (...labels: [string, number | null][]) =>
    labels.map(([label, targetDate]) => ({ label, targetDate })).sort(compareMilestones).map((m) => m.label)

  it('puts a milestone without a date after dated ones of the same version', () => {
    expect(sorted(['Undated', null], ['Later', 100], ['Sooner', 50])).toEqual(['Sooner', 'Later', 'Undated'])
  })

  it('orders by the version in the label, not by text', () => {
    expect(sorted(['v0.10', 0], ['v0.2', 0], ['v1', 0], ['0.1 beta', 0])).toEqual(['0.1 beta', 'v0.2', 'v0.10', 'v1'])
  })

  it('compares dates before numbers in the name', () => {
    expect(sorted(['Later', 100], ['Sooner', 50], ['v0.3', 900])).toEqual(['Sooner', 'Later', 'v0.3'])
  })

  it('breaks a version tie by target date', () => {
    expect(sorted(['v0.1 b', 20], ['v0.1 a', 10])).toEqual(['v0.1 a', 'v0.1 b'])
  })
})

describe('precedence', () => {
  it('lists blockers and the tasks of earlier milestones', () => {
    const tasks = [inMilestone(v1, 'ABC-1'), inMilestone(v2, 'ABC-2', 'ABC-4'), inMilestone(v1, 'ABC-3'), task('ABC-4', 'XYZ-1')]
    expect(precedence(tasks)).toEqual(
      new Map([
        ['ABC-1', []],
        ['ABC-2', ['ABC-4', 'ABC-1', 'ABC-3']],
        ['ABC-3', []],
        ['ABC-4', []],
      ]),
    )
  })
})

describe('checkOrder', () => {
  const tasks = [task('ABC-1'), task('ABC-2', 'ABC-1'), task('ABC-3')]

  it('accepts an order that keeps every blocker first', () => {
    expect(() => checkOrder(tasks, ['ABC-3', 'ABC-1', 'ABC-2'])).not.toThrow()
  })

  it('rejects a task placed before its blocker', () => {
    expect(() => checkOrder(tasks, ['ABC-2', 'ABC-3', 'ABC-1'])).toThrow('ABC-2 cannot go before ABC-1, which blocks it')
  })

  it('rejects unknown and repeated tasks', () => {
    expect(() => checkOrder(tasks, ['ABC-1', 'ABC-7'])).toThrow('ABC-7 is not an open task of this chain')
    expect(() => checkOrder(tasks, ['ABC-1', 'ABC-1'])).toThrow('ABC-1 appears twice')
  })

  it('rejects a task placed before a task of an earlier milestone', () => {
    const planned = [inMilestone(v1, 'ABC-1'), inMilestone(v2, 'ABC-2'), task('ABC-3')]
    expect(() => checkOrder(planned, ['ABC-3', 'ABC-1', 'ABC-2'])).not.toThrow()
    expect(() => checkOrder(planned, ['ABC-2', 'ABC-3', 'ABC-1'])).toThrow(
      'ABC-2 in v0.2 — second slice cannot go before ABC-1 in the earlier v0.1 — first slice',
    )
  })
})

describe('nextTask', () => {
  const tasks = [task('ABC-1'), task('ABC-2', 'ABC-1'), task('ABC-3', 'ABC-2'), task('ABC-4')]
  const order = ['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4']

  it('takes the first task in order when nothing is skipped', () => {
    expect(nextTask(tasks, order, [])).toBe('ABC-1')
  })

  it('passes over a skipped task and everything waiting on it', () => {
    expect(nextTask(tasks, order, ['ABC-1'])).toBe('ABC-4')
    expect(nextTask(tasks, order, ['ABC-2'])).toBe('ABC-1')
  })

  it('finds nothing when every open task is skipped or waits on one', () => {
    expect(nextTask(tasks, order, ['ABC-1', 'ABC-4'])).toBeUndefined()
    expect(nextTask([], [], [])).toBeUndefined()
  })
})

describe('chainOrder on a long chain', () => {
  it('orders three hundred tasks of two milestones quickly', () => {
    const tasks = Array.from({ length: 300 }, (_, index) =>
      inMilestone(index < 150 ? v1 : v2, `ABC-${index + 1}`, ...(index % 3 === 0 && index > 0 ? [`ABC-${index}`] : [])),
    )
    // CPU time, not the wall clock: a full parallel run deschedules the worker. ~8 ms a run, the quadratic order took ~475 ms.
    // The thread's own, not the process's: on the threads pool the process is every worker at once (BTN-1856).
    const runs = 5
    const before = process.threadCpuUsage()
    let order: string[] = []
    for (let run = 0; run < runs; run++) order = chainOrder(tasks)
    expect(process.threadCpuUsage(before).user / 1000 / runs).toBeLessThan(60)
    expect(order).toHaveLength(300)
    expect(order.indexOf('ABC-150')).toBeLessThan(order.indexOf('ABC-151'))
  })
})

describe('openBlockers', () => {
  it('lists the blockers that are open tasks of the chain', () => {
    const tasks = [task('ABC-1'), task('ABC-2', 'ABC-1', 'ABC-9', 'XYZ-1')]
    expect(openBlockers(tasks, 'ABC-2')).toEqual(['ABC-1'])
    expect(openBlockers(tasks, 'ABC-1')).toEqual([])
    expect(openBlockers(tasks, 'ABC-7')).toEqual([])
  })
})

describe('waitingBlockers', () => {
  it('picks the open tasks outside the chain that block a task of the chain', () => {
    const chain = [task('ABC-1', 'ABC-7'), task('ABC-2'), task('ABC-3', 'ABC-1', 'ABC-5', 'XYZ-1')]
    const outside = [task('ABC-5'), task('ABC-6'), task('ABC-7')]
    expect(waitingBlockers(chain, outside).map((each) => each.id)).toEqual(['ABC-5', 'ABC-7'])
  })

  it('follows a blocker outside the chain to its own blockers outside the chain', () => {
    const chain = [task('ABC-1', 'ABC-10')]
    const outside = [task('ABC-10', 'ABC-9'), task('ABC-9', 'ABC-8', 'ABC-1'), task('ABC-8', 'ABC-9'), task('ABC-4')]
    expect(waitingBlockers(chain, outside).map((each) => each.id)).toEqual(['ABC-8', 'ABC-9', 'ABC-10'])
  })

  it('finds nothing when the chain has no blockers outside it', () => {
    expect(waitingBlockers([task('ABC-1'), task('ABC-2', 'ABC-1')], [task('ABC-3')])).toEqual([])
  })
})

describe('withWaiting', () => {
  const blockers = (...tasks: Task[]) => new Map(tasks.map((each) => [each.id, each.blockedBy]))

  it('puts a waiting blocker right before the first task it holds', () => {
    const graph = blockers(task('ABC-1'), task('ABC-2', 'ABC-9'), task('ABC-3', 'ABC-9'), task('ABC-9'))
    expect(withWaiting(['ABC-1', 'ABC-2', 'ABC-3'], ['ABC-9'], graph)).toEqual(['ABC-1', 'ABC-9', 'ABC-2', 'ABC-3'])
  })

  it('puts a waiting blocker of a waiting blocker before it', () => {
    const graph = blockers(task('ABC-1'), task('ABC-2', 'ABC-9'), task('ABC-9', 'ABC-10'), task('ABC-10'), task('ABC-8'))
    expect(withWaiting(['ABC-1', 'ABC-2'], ['ABC-8', 'ABC-9', 'ABC-10'], graph)).toEqual(['ABC-1', 'ABC-10', 'ABC-9', 'ABC-2', 'ABC-8'])
  })

  it('places the blocker by the earliest task it holds, also through another waiting one', () => {
    const graph = blockers(task('ABC-1', 'ABC-9'), task('ABC-2', 'ABC-8'), task('ABC-9'), task('ABC-8', 'ABC-9'))
    expect(withWaiting(['ABC-2', 'ABC-1'], ['ABC-8', 'ABC-9'], graph)).toEqual(['ABC-9', 'ABC-8', 'ABC-2', 'ABC-1'])
  })

  it('leaves the order alone with nothing waiting', () => {
    expect(withWaiting(['ABC-1', 'ABC-2'], [], new Map())).toEqual(['ABC-1', 'ABC-2'])
  })
})
