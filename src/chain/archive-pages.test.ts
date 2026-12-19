import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES, type ChainRules } from './rules.js'
import type { Task } from '../tracker/model.js'
import type { ClosedPage, PageRequest, Tracker } from '../tracker/source.js'
import { archiveHas, archivePage, type ArchivePagesDeps } from './archive-pages.js'

const closed = (id: string, milestone: string | null = 'v1', subtasks = 0): Task => ({
  id,
  title: id,
  status: { name: 'Done', category: 'Won' },
  blockedBy: [],
  parent: null,
  subtasks,
  milestone: milestone === null ? null : { label: milestone, targetDate: null },
  priority: 'none',
  labels: [],
  estimate: null,
  question: false,
})

/** A tracker paging `tasks` by offset, `size` at most a page; `asked` records each request. */
function paged(tasks: Task[], asked: PageRequest[], size = Infinity) {
  return {
    run: async <T>(call: (tracker: Tracker) => Promise<T>) =>
      call({
        closedPage: async (_project: string, _rules: ChainRules, page: PageRequest): Promise<ClosedPage<Task>> => {
          asked.push(page)
          const from = page.after === null ? 0 : Number(page.after)
          const to = from + Math.min(page.limit, size)
          return { total: tasks.length - from, tasks: tasks.slice(from, to), next: to < tasks.length ? String(to) : null }
        },
      } as unknown as Tracker),
  }
}

function deps(links: Record<string, ReturnType<typeof paged> | undefined>, shown: string[] = [], rules: ChainRules = DEFAULT_RULES): ArchivePagesDeps {
  return { readers: () => Object.keys(links), linkOf: (reader) => links[reader], rulesOf: () => rules, shown: () => new Set(shown) }
}

describe('archivePage', () => {
  it('gives 64 tasks past the state\'s, whatever is left out on the way, through the readers, none lost or repeated (BTN-2111)', async () => {
    const own = Array.from({ length: 250 }, (_, index) => closed(`APP-${250 - index}`, 'v1', index % 5 === 0 ? 2 : 0))
    const feed = Array.from({ length: 10 }, (_, index) => closed(`FED-${10 - index}`))
    const shown = ['APP-249', 'APP-248', 'APP-100']
    const all = deps({ APP: paged(own, []), FED: paged(feed, []) }, shown)
    const pages: Task[][] = []
    let next: string | null = null
    do {
      const page = await archivePage(all, 'APP', next)
      pages.push(page.tasks)
      next = page.next
    } while (next !== null)
    const wanted = [...own.filter((task) => task.subtasks === 0 && !shown.includes(task.id)), ...feed]
    expect(pages.map((page) => page.length)).toEqual([64, 64, 64, wanted.length - 192])
    expect(pages.flat().map((task) => task.id)).toEqual(wanted.map((task) => task.id))
  })

  it('comes back short with a cursor once the requests are spent, and the next page goes on from there', async () => {
    const asked: PageRequest[] = []
    const tasks = Array.from({ length: 90 }, (_, index) => closed(`APP-${90 - index}`))
    const all = deps({ APP: paged(tasks, asked, 10) })
    const first = await archivePage(all, 'APP', null)
    expect(asked).toHaveLength(4)
    expect(first.tasks).toHaveLength(40)
    const second = await archivePage(all, 'APP', first.next)
    expect(second.tasks[0]!.id).toBe('APP-50')
  })

  it('leaves out parents and the milestones the rules leave out, and asks again when nothing is left, four times at most', async () => {
    const asked: PageRequest[] = []
    const tasks = [closed('APP-9', 'v1', 2), closed('APP-8', 'old'), ...Array.from({ length: 7 }, (_, index) => closed(`APP-${7 - index}`))]
    const rules = { ...DEFAULT_RULES, excludedMilestones: ['old'] }
    const page = await archivePage(deps({ APP: paged(tasks, asked, 2) }, [], rules), 'APP', null)
    expect(page.tasks.map((task) => task.id)).toEqual(['APP-7', 'APP-6', 'APP-5', 'APP-4', 'APP-3', 'APP-2'])
    const shownAll = await archivePage(deps({ APP: paged(tasks, asked, 1) }, tasks.map((task) => task.id)), 'APP', null)
    expect(shownAll.tasks).toEqual([])
    expect(shownAll.next).not.toBeNull()
    expect(asked.length).toBe(4 + 4)
  })

  it('pages on until the task a link opens is among them, and skips a reader without pages', async () => {
    const tasks = Array.from({ length: 60 }, (_, index) => closed(`APP-${60 - index}`))
    const page = await archivePage(deps({ OFF: undefined, APP: paged(tasks, [], 16) }), 'APP', null, 'APP-3')
    expect(page.tasks.at(-1)?.id).toBe('APP-1')
    expect(page.tasks.some((task) => task.id === 'APP-3')).toBe(true)
    expect(page.next).toBeNull()
  })

  it('pages on past a full page to the task a link opens, and stops right behind it', async () => {
    const tasks = Array.from({ length: 300 }, (_, index) => closed(`APP-${300 - index}`))
    const page = await archivePage(deps({ APP: paged(tasks, []) }), 'APP', null, 'APP-150')
    expect(page.tasks.map((task) => task.id)).toEqual(tasks.slice(0, 151).map((task) => task.id))
    expect((await archivePage(deps({ APP: paged(tasks, []) }), 'APP', page.next)).tasks[0]!.id).toBe('APP-149')
  })

  it('leaves out the canceled tasks and duplicates: the "Outside the chain" archive has them (BTN-1972)', async () => {
    const tasks = [closed('APP-3'), { ...closed('APP-2'), status: { name: 'Canceled', category: 'Lost' as const } }, closed('APP-1')]
    const page = await archivePage(deps({ APP: paged(tasks, []) }), 'APP', null)
    expect(page.tasks.map((task) => task.id)).toEqual(['APP-3', 'APP-1'])
  })

  it('leaves out the tasks an excluding label keeps out: the "Outside the chain" archive has them (BTN-2000)', async () => {
    const tasks = [closed('APP-3'), { ...closed('APP-2'), labels: ['Check'] }, closed('APP-1')]
    const page = await archivePage(deps({ APP: paged(tasks, []) }, [], { ...DEFAULT_RULES, excludedLabels: ['check'] }), 'APP', null)
    expect(page.tasks.map((task) => task.id)).toEqual(['APP-3', 'APP-1'])
  })

  it('reads a cursor it did not give as the end', async () => {
    expect(await archivePage(deps({ APP: paged([closed('APP-1')], []) }), 'APP', 'nonsense')).toEqual({ tasks: [], next: null })
  })
})

describe('archiveHas', () => {
  it('names the tasks that left the state and are the chain\'s archive\'s, each judged by its own reader (BTN-2111)', async () => {
    const known = [
      closed('APP-1'),
      { ...closed('APP-2'), labels: ['Check'] },
      { ...closed('APP-3'), status: { name: 'Canceled', category: 'Lost' as const } },
      { ...closed('APP-4'), status: { name: 'Todo', category: 'ToDo' as const } },
      closed('APP-5', 'v1', 2),
      { ...closed('FED-1'), labels: ['Check'] },
      closed('OFF-1'),
    ]
    const tracker = (pages: boolean) => ({
      run: async <T>(call: (tracker: Tracker) => Promise<T>) =>
        call({ ...(pages && { closedPage: async () => ({ total: 0, tasks: [], next: null }) }), tasks: async (ids: string[]) => known.filter((task) => ids.includes(task.id)) } as unknown as Tracker),
    })
    const has = await archiveHas(
      {
        readers: () => ['APP', 'FED', 'OFF'],
        linkOf: (reader) => tracker(reader !== 'OFF'),
        rulesOf: (reader) => (reader === 'APP' ? { ...DEFAULT_RULES, excludedLabels: ['check'] } : DEFAULT_RULES),
        readerFor: (_project, task) => task.split('-')[0]!,
      },
      'APP',
      [...known.map((task) => task.id), 'APP-99'],
    )
    expect(has).toEqual([known[0], known[5]])
  })

  it('leaves out a task the tracker gives under another key: it moved to another project (BTN-2189)', async () => {
    const link = { run: async <T>(call: (tracker: Tracker) => Promise<T>) => call({ closedPage: async () => ({ total: 0, tasks: [], next: null }), tasks: async () => [closed('NEW-1')] } as unknown as Tracker) }
    const has = await archiveHas({ readers: () => ['APP'], linkOf: () => link, rulesOf: () => DEFAULT_RULES, readerFor: () => 'APP' }, 'APP', ['APP-1'])
    expect(has).toEqual([])
  })
})
