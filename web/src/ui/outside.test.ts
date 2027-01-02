import { describe, expect, it } from 'vitest'
import type { OutsideTask } from '../../../src/state.js'
import type { Task, TaskMilestone, TaskStatus } from '../../../src/tracker/model.js'
import { compareTasks } from '../pages/backlogOrder.js'
import { chainHolders, freshArchive, heldInChain, outsideArchiveWindow, outsideGroups, outsidePage, outsideShown, parseOpen, openText, type OutsideSection } from './outside.js'

const milestone = (label: string, targetDate: number | null = null): TaskMilestone => ({ label, targetDate })
const task = (id: string, at: TaskMilestone | null = null): Task => ({
  id,
  title: id,
  status: { name: 'Todo', category: 'ToDo' },
  blockedBy: [],
  parent: null,
  subtasks: 0,
  milestone: at,
  priority: 'none',
  labels: [],
  estimate: null,
  question: false,
})
const out = (id: string, reason: OutsideTask['reason'], at: TaskMilestone | null = null, label?: string): OutsideTask => ({
  task: task(id, at),
  reason,
  ...(label !== undefined && { label }),
})

const newest = compareTasks('new')
const ids = (section: OutsideSection) => section.statuses.map((each) => [each.status.name, each.tasks.map((one) => one.task.id)])

describe('outsideGroups', () => {
  it('files the groups by reason in a fixed order, the milestones in the chain order, no milestone last', () => {
    const groups = outsideGroups(
      [
        out('A-10', 'status', milestone('v0.4')),
        out('A-2', 'label', milestone('v0.4'), 'Manual'),
        out('A-9', 'label', null, 'Manual'),
        out('A-1', 'label', milestone('v0.3'), 'Manual'),
        out('A-12', 'label', milestone('v0.3'), 'Manual'),
        out('A-5', 'milestone', milestone('v0.10')),
      ],
      new Set(),
      newest,
    )
    expect(groups.map((group) => [group.reason, group.count])).toEqual([
      ['label', 4],
      ['milestone', 1],
      ['status', 1],
    ])
    expect(groups[0]!.milestones.map((each) => [each.milestone?.label ?? null, ...ids(each)])).toEqual([
      ['v0.3', ['Todo', ['A-12', 'A-1']]],
      ['v0.4', ['Todo', ['A-2']]],
      [null, ['Todo', ['A-9']]],
    ])
  })

  it('leaves out what the chain or the backlog shows, and a group with nothing left', () => {
    const groups = outsideGroups([out('A-1', 'label', null, 'Manual'), out('A-2', 'status')], new Set(['A-2']), newest)
    expect(groups.map((group) => group.reason)).toEqual(['label'])
  })

  it('splits a milestone by status, In Review, In Progress, Todo, Backlog, an unknown one by its category (BTN-1673)', () => {
    const at = (id: string, name: string, category: TaskStatus['category']) => ({ ...out(id, 'label', null, 'Manual'), task: { ...task(id), status: { name, category } } })
    const [group] = outsideGroups(
      [
        at('A-1', 'Backlog', 'UnStarted'),
        at('A-2', 'Todo', 'ToDo'),
        at('A-3', 'In Progress', 'Active'),
        at('A-4', 'Blocked', 'Active'),
        at('A-5', 'In Review', 'Active'),
        at('A-6', 'todo', 'ToDo'),
        at('A-7', 'Icebox', 'UnStarted'),
      ],
      new Set(),
      newest,
    )
    expect(ids(group!.milestones[0]!)).toEqual([
      ['In Review', ['A-5']],
      ['In Progress', ['A-3']],
      ['Blocked', ['A-4']],
      ['Todo', ['A-6', 'A-2']],
      ['Backlog', ['A-1']],
      ['Icebox', ['A-7']],
    ])
  })

  it('orders each status\'s tasks the newest first, the oldest first or by priority', () => {
    const at = (id: string, priority: Task['priority']) => ({ ...out(id, 'label', null, 'Manual'), task: { ...task(id), priority } })
    const tasks = [at('A-2', 'low'), at('A-10', 'none'), at('A-1', 'urgent'), at('A-3', 'urgent')]
    const order = (compare: Parameters<typeof outsideGroups>[2]) => outsideGroups(tasks, new Set(), compare)[0]!.milestones[0]!.statuses[0]!.tasks.map((each) => each.task.id)
    expect(order(compareTasks('new'))).toEqual(['A-10', 'A-3', 'A-2', 'A-1'])
    expect(order(compareTasks('old'))).toEqual(['A-1', 'A-2', 'A-3', 'A-10'])
    expect(order(compareTasks('priority'))).toEqual(['A-3', 'A-1', 'A-2', 'A-10'])
  })
})

describe('outsidePage', () => {
  const many = (count: number, label: string) => Array.from({ length: count }, (_, index) => out(`A-${label}${index + 1}`, 'milestone', milestone(label)))
  const shape = (page: ReturnType<typeof outsidePage>) => page.sections.map((section) => [section.milestone?.label, section.count, section.statuses[0]!.tasks.length])

  it('shows a group whole while it fits one portion', () => {
    const [group] = outsideGroups(many(3, 'v1'), new Set(), newest)
    const page = outsidePage(group!, 0, 16)
    expect(shape(page)).toEqual([['v1', 3, 3]])
    expect([page.hidden, page.collapsible]).toEqual([0, false])
  })

  it('cuts the group at the portion across its milestones, the rest under the same milestone heading after a press', () => {
    const [group] = outsideGroups([...many(10, 'v1'), ...many(40, 'v2')], new Set(), newest)
    const first = outsidePage(group!, 0, 16)
    expect(shape(first)).toEqual([
      ['v1', 10, 10],
      ['v2', 40, 6],
    ])
    expect(first.sections[1]!.statuses[0]!.count).toBe(40)
    expect([first.hidden, first.next, first.collapsible]).toEqual([34, 16, false])
    const second = outsidePage(group!, 1, 16)
    expect(second.sections.map((section) => section.statuses[0]!.tasks.length)).toEqual([10, 22])
    expect([second.hidden, second.collapsible]).toEqual([18, true])
  })
})

describe('outsideArchiveWindow', () => {
  const window = (loaded: number, pending: number, more: boolean, size = 16) => outsideArchiveWindow(loaded, more, pending, size)

  it('shows one portion of what is read, and reads on until it holds a whole one', () => {
    expect(window(16, 0, true, 32)).toEqual({ shown: 16, next: null, collapsible: false, short: true })
    expect(window(32, 0, true, 32)).toEqual({ shown: 32, next: null, collapsible: false, short: false })
  })

  it('has nothing under a list of one portion with no older pages', () => {
    expect(window(12, 0, false)).toEqual({ shown: 12, next: 0, collapsible: false, short: false })
  })

  it('keeps the portions shown until the next one is read whole', () => {
    expect(window(16, 1, true)).toEqual({ shown: 16, next: null, collapsible: false, short: true })
    expect(window(32, 1, true)).toEqual({ shown: 32, next: null, collapsible: true, short: false })
    // The trackers ran out: what there is shows.
    expect(window(20, 1, false)).toEqual({ shown: 20, next: 0, collapsible: true, short: false })
  })

  it('counts what is left where the number is known', () => {
    expect(window(40, 0, false)).toEqual({ shown: 16, next: 16, collapsible: false, short: false })
    expect(window(40, 1, false)).toEqual({ shown: 32, next: 8, collapsible: true, short: false })
  })
})

describe('open groups', () => {
  it('opens the label and status groups by default and keeps a saved choice, an empty one too', () => {
    expect(parseOpen(null)).toEqual(['label', 'status'])
    expect(parseOpen('')).toEqual([])
    expect(parseOpen('milestone,bogus')).toEqual(['milestone'])
    expect(openText(['status', 'milestone'])).toBe('status,milestone')
  })
})

describe('chainHolders', () => {
  const block = (id: string, lamp: 'working' | 'ahead' | 'done' | 'canceled' = 'ahead', locked = false) => ({ id, lamp, locked })
  const chain = [block('ABC-1', 'working'), block('ABC-2'), block('ABC-3', 'done'), block('ABC-4', 'canceled'), block('ABC-5', 'ahead', true), block('ABC-6')]

  it('gives the open chain tasks among the blockers, in the chain order', () => {
    expect(chainHolders(['ABC-6', 'ABC-1', 'ABC-9'], chain).map((each) => each.id)).toEqual(['ABC-1', 'ABC-6'])
  })

  it('leaves out a closed blocker and a locked row, which is no chain task', () => {
    expect(chainHolders(['ABC-3', 'ABC-4', 'ABC-5', 'ABC-2'], chain).map((each) => each.id)).toEqual(['ABC-2'])
  })

  it('gives none for a task without blockers', () => {
    expect(chainHolders([], chain)).toEqual([])
  })
})

describe('outsideShown', () => {
  it('takes the chain order and the backlog, not the waiting blockers, which the view shows too (BTN-1768)', () => {
    const order = { order: ['A-1'], waiting: ['A-2'], backlog: ['A-3'] }
    const shown = outsideShown(order)
    expect([...shown].sort()).toEqual(['A-1', 'A-3'])
    const groups = outsideGroups([out('A-1', 'label', null, 'Manual'), out('A-2', 'label', null, 'Manual'), out('A-3', 'status')], shown, newest)
    expect(groups.map((group) => [group.reason, group.milestones.flatMap((section) => section.statuses.flatMap((status) => status.tasks.map((each) => each.task.id)))])).toEqual([['label', ['A-2']]])
  })

  it('leaves nothing out of a project the chain has not ordered', () => {
    expect(outsideShown(undefined).size).toBe(0)
  })
})

describe('heldInChain', () => {
  const block = (id: string, blockedBy: string[], locked = false, lamp: 'ahead' | 'done' = 'ahead') => ({ id, blockedBy, locked, lamp })

  it("gives the chain's tasks a waiting blocker holds, in the chain order", () => {
    const chain = [block('A-1', []), block('A-9', [], true), block('A-17', ['A-9']), block('A-13', ['A-9', 'A-5'])]
    expect(heldInChain('A-9', chain).map((each) => each.id)).toEqual(['A-17', 'A-13'])
  })

  it('goes through a waiting blocker it holds to the chain task behind it', () => {
    const chain = [block('A-8', [], true), block('A-9', ['A-8'], true), block('A-17', ['A-9'])]
    expect(heldInChain('A-8', chain).map((each) => each.id)).toEqual(['A-17'])
  })

  it('gives none for a task that holds no open chain task, a loop of blockers included', () => {
    const chain = [block('A-8', ['A-9'], true), block('A-9', ['A-8'], true), block('A-17', ['A-7'], false, 'done'), block('A-18', [])]
    expect(heldInChain('A-7', chain)).toEqual([])
    expect(heldInChain('A-8', chain)).toEqual([])
  })
})

describe('freshArchive', () => {
  const tasks = (...numbers: number[]) => numbers.map((number) => task(`A-${number}`))
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index)
  const page = (numbers: number[], next: string | null) => ({ tasks: tasks(...numbers), next })
  const numbers = (archive: { tasks: Task[] }) => archive.tasks.map((each) => Number(each.id.slice(2)))

  it('takes the first page when nothing or no more than it was loaded', () => {
    const first = page(range(1, 4), 'c4')
    expect(freshArchive(null, first)).toBe(first)
    expect(freshArchive(page(range(2, 5), 'c5'), first)).toBe(first)
  })

  it('keeps the older pages and their cursor, a newly closed task on top (BTN-2000)', () => {
    const loaded = page(range(1, 8), 'c8')
    const fresh = freshArchive(loaded, page([0, ...range(1, 3)], 'c3'))
    expect([numbers(fresh), fresh.next]).toEqual([range(0, 8), 'c8'])
  })

  it('drops a task of the first page that left the archive, keeping the rest', () => {
    const fresh = freshArchive(page(range(1, 8), null), page([1, 2, 4, 5], 'c5'))
    expect([numbers(fresh), fresh.next]).toEqual([[1, 2, 4, 5, 6, 7, 8], null])
  })

  it('takes the first page alone when it is the whole archive', () => {
    const first = page([1, 2], null)
    expect(freshArchive(page(range(1, 8), null), first)).toBe(first)
  })
})
