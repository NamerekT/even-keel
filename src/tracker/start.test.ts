import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_RULES } from '../chain/rules.js'
import * as merged from '../git/merged.js'
import { fail } from '../notice/notice.js'
import type { TrackerView } from './health.js'
import { toTask, type TrackerTask } from './model.js'
import { TrackerNotFound, type TaskSource, type TrackerSetup } from './source.js'
import { startTracker, type TrackerHandle, type TrackerStartDeps } from './start.js'

const task = (id: string): TrackerTask => ({
  id,
  title: id,
  status: { name: 'Todo', category: 'ToDo' },
  blockedBy: [],
  parent: null,
  subtasks: 0,
  milestone: null,
  priority: 'none',
  labels: [],
  estimate: null,
})

/**
 * A Huly-like connection: `missing` projects are not in the tracker, and a call still under way when the connection
 * closes fails with "Connection closed", as the Huly client's do. A read of a present project waits until the read of
 * a missing one has failed, so it is under way at that moment.
 */
function hulyLike(missing: Set<string>) {
  let closed = false
  let failed!: () => void
  const missingFailed = new Promise<void>((resolve) => (failed = resolve))
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10))
  const source: TaskSource = {
    async chainTasks(project) {
      if (missing.has(project)) {
        failed()
        throw new TrackerNotFound(`huly: project ${project} not found`)
      }
      if (missing.size > 0) await missingFailed
      await settle()
      if (closed) throw new Error('Connection closed')
      return { tasks: [task(`${project}-1`)], statuses: ['Todo'] }
    },
    tasks: async () => [],
    close: async () => {
      closed = true
    },
  }
  return source
}

const handles: TrackerHandle[] = []
afterEach(() => {
  for (const handle of handles.splice(0)) handle.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function start(projects: string[], connect: () => Promise<TaskSource>, overrides: Partial<TrackerStartDeps> = {}) {
  const view: TrackerView = { name: 'huly', kind: 'huly', title: 'Huly', projects, ready: false, health: { state: 'connecting', lastOkAt: null, error: null }, readAt: {} }
  const setup: TrackerSetup = { connect, issueUrl: () => null } as unknown as TrackerSetup
  const dispatcher = { setTasks: vi.fn(), setOutside: vi.fn(), released: () => [], setReleased: vi.fn(), held: () => [], preview: vi.fn() }
  const refreshers = new Map<string, () => Promise<void>>()
  const deps: TrackerStartDeps = {
    repoOf: () => '/repo',
    rulesOf: () => DEFAULT_RULES,
    links: new Map(),
    tasksByProject: new Map(),
    ranSince: () => [],
    dispatcher: dispatcher as unknown as TrackerStartDeps['dispatcher'],
    fillsMilestone: () => false,
    mainBranch: () => 'main',
    readKey: (project) => project,
    broadcast: () => {},
    refreshers,
    ...overrides,
  }
  handles.push(startTracker(view, setup, deps))
  return { view, dispatcher, refreshers, deps }
}

describe('startTracker', () => {
  it('rechecks on every read whether anyone may open a task the chain takes (BTN-1134)', async () => {
    let open = true
    let rules = DEFAULT_RULES
    const { view, refreshers } = start(['APP', 'OWN'], async () => ({
      chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {},
      isPublic: async (project: string) => open && project === 'APP',
    }), { rulesOf: () => rules })
    await vi.waitFor(() => expect(view.openToAll).toEqual({ APP: true, OWN: false }))
    rules = { ...DEFAULT_RULES, requiredLabels: ['ready'] }
    await refreshers.get('APP')!()
    expect(view.openToAll?.APP).toBe(false)
    rules = DEFAULT_RULES
    open = false
    await refreshers.get('APP')!()
    expect(view.openToAll?.APP).toBe(false)
  })

  it('keeps the statuses the chain rules name that the tracker no longer lists, by reader, a failed read keeping them (BTN-1771)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let statuses = ['Todo', 'Done']
    let fails = false
    const { view, refreshers } = start(['APP'], async () => ({
      chainTasks: async () => {
        if (fails) throw new Error('huly: HTTP 502')
        return { tasks: [], statuses }
      },
      tasks: async () => [], close: async () => {},
    }), { rulesOf: () => ({ ...DEFAULT_RULES, active: ['Todo'], terminal: ['Done'] }) })
    await vi.waitFor(() => expect(view.readAt.APP).toBeDefined())
    expect(view.missingStatuses).toEqual({})
    statuses = ['To do', 'Done']
    await refreshers.get('APP')!()
    expect(view.missingStatuses).toEqual({ APP: ['Todo'] })
    fails = true
    await refreshers.get('APP')!()
    expect(view.missingStatuses).toEqual({ APP: ['Todo'] })
    fails = false
    statuses = ['Todo', 'Done']
    await refreshers.get('APP')!()
    expect(view.missingStatuses).toEqual({})
  })

  it('keeps the last answer on visibility when its check fails, and says nothing of a tracker without it (BTN-1134)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let fails = false
    const { view, refreshers } = start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {},
      isPublic: async () => {
        if (fails) throw new Error('github: HTTP 502')
        return true
      },
    }))
    await vi.waitFor(() => expect(view.openToAll?.APP).toBe(true))
    fails = true
    await refreshers.get('APP')!()
    expect(view.openToAll?.APP).toBe(true)
    const plain = start(['HUL'], async () => ({ chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {} }))
    await vi.waitFor(() => expect(plain.view.readAt.HUL).toBeDefined())
    expect(plain.view.openToAll).toBeUndefined()
  })

  it('counts the closed tasks of a tracker with pages of them only when the live read\'s closed ones change, a failure keeping the count (BTN-1445)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const done = (id: string): TrackerTask => ({ ...task(id), status: { name: 'Done', category: 'Won' } })
    let live = [task('APP-1'), done('APP-2')]
    let total = 40
    let fails = false
    const asked: unknown[] = []
    const { view, refreshers } = start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: live, statuses: [] }), tasks: async () => [], close: async () => {},
      closedPage: async (_project: string, _open: unknown, page: unknown) => {
        asked.push(page)
        if (fails) throw new Error('huly: timeout')
        return { total, tasks: [], next: null }
      },
    }))
    await vi.waitFor(() => expect(view.closedTotal).toEqual({ APP: 40 }))
    expect(asked).toEqual([{ after: null, limit: 1 }])
    total = 41
    live = [task('APP-1'), done('APP-2')]
    await refreshers.get('APP')!()
    expect(asked).toHaveLength(1)
    live = [done('APP-1'), done('APP-2')]
    await refreshers.get('APP')!()
    expect(view.closedTotal).toEqual({ APP: 41 })
    fails = true
    live = [done('APP-1')]
    await refreshers.get('APP')!()
    expect(asked).toHaveLength(3)
    expect(view.closedTotal).toEqual({ APP: 41 })
    const plain = start(['HUL'], async () => ({ chainTasks: async () => ({ tasks: [done('HUL-1')], statuses: [] }), tasks: async () => [], close: async () => {} }))
    await vi.waitFor(() => expect(plain.view.readAt.HUL).toBeDefined())
    expect(plain.view.closedTotal).toBeUndefined()
  })

  it('asks the count of closed tasks without those the excluding labels keep out (BTN-2000)', async () => {
    const asked: unknown[] = []
    const { view } = start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {},
      closedPage: async (_project: string, _open: unknown, page: unknown) => {
        asked.push(page)
        return { total: 7, tasks: [], next: null }
      },
    }), { rulesOf: () => ({ ...DEFAULT_RULES, excludedLabels: ['Check'] }) })
    await vi.waitFor(() => expect(view.closedTotal).toEqual({ APP: 7 }))
    expect(asked).toEqual([{ after: null, limit: 1, uncounted: ['Check'] }])
  })

  it('reads each reader\'s vocabulary once the link is live and keeps a refusal for the page, the tracker staying live (EKR-106)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    let refused = true
    const vocabulary = vi.fn(async (project: string) => {
      if (refused && project === 'ORG') throw fail('forgejo.scope', { scope: 'read:organization' })
      return { statuses: [], labels: [], milestones: [] }
    })
    const { view, refreshers } = start(['ORG', 'OWN'], async () => ({
      chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {}, vocabulary,
    }), { labelOf: (project) => `FED feed ${project}` })
    await vi.waitFor(() => expect(view.termsRefused).toEqual({ ORG: { code: 'forgejo.scope', params: { scope: 'read:organization' } } }))
    expect(view.health.state).toBe('live')
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('FED feed ORG: vocabulary:'))
    await refreshers.get('ORG')!()
    expect(vocabulary).toHaveBeenCalledTimes(2)

    refused = false
    view.liveSince = new Date(Date.now() + 1000).toISOString()
    await refreshers.get('ORG')!()
    expect(view.termsRefused).toEqual({})
    expect(vocabulary).toHaveBeenCalledTimes(3)
  })

  it('rechecks on every read which required labels an issue template puts on (BTN-1130)', async () => {
    let rules = { ...DEFAULT_RULES, requiredLabels: ['Bug', 'ready'] }
    let templates: { path: string; labels: string[] }[] | null = [{ path: '.github/ISSUE_TEMPLATE/bug.yml', labels: ['bug', 'triage'] }]
    const { view, refreshers } = start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {},
      isPublic: async () => false,
    }), { rulesOf: () => rules, issueTemplates: async () => templates })
    await vi.waitFor(() => expect(view.templateHits).toEqual({ APP: [{ label: 'Bug', template: '.github/ISSUE_TEMPLATE/bug.yml' }] }))
    rules = { ...DEFAULT_RULES, requiredLabels: ['ready'] }
    await refreshers.get('APP')!()
    expect(view.templateHits).toEqual({})
    rules = { ...DEFAULT_RULES, requiredLabels: ['bug'] }
    templates = null
    await refreshers.get('APP')!()
    expect(view.templateHits).toEqual({})
  })

  it('asks no templates of a tracker without visibility, and keeps the last answer when their read fails (BTN-1130)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const asked = vi.fn(async () => [{ path: '.github/ISSUE_TEMPLATE/bug.yml', labels: ['bug'] }])
    const rules = { ...DEFAULT_RULES, requiredLabels: ['bug'] }
    const plain = start(['HUL'], async () => ({ chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {} }), {
      rulesOf: () => rules, issueTemplates: asked,
    })
    await vi.waitFor(() => expect(plain.view.readAt.HUL).toBeDefined())
    expect(asked).not.toHaveBeenCalled()
    let fails = false
    const { view, refreshers } = start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {},
      isPublic: async () => false,
    }), {
      rulesOf: () => rules,
      issueTemplates: async () => {
        if (fails) throw new Error('git: bad object')
        return [{ path: '.github/ISSUE_TEMPLATE/bug.yml', labels: ['bug'] }]
      },
    })
    await vi.waitFor(() => expect(view.templateHits?.APP).toHaveLength(1))
    fails = true
    await refreshers.get('APP')!()
    expect(view.templateHits?.APP).toHaveLength(1)
  })

  it.each([false, true])('publishes label-write support after connecting (supported: %s)', async (supported) => {
    const { view } = start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {},
      ...(supported ? { relabel: async () => [] } : {}),
    }))
    await vi.waitFor(() => expect(view.health.state).toBe('live'))
    expect(view.relabel).toBe(supported)
  })

  it.each([false, true])('publishes a refused merged-task close and clears it after recovery (manual: %s)', async (manual) => {
    vi.spyOn(merged, 'landedCommits').mockResolvedValue(['c1'])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    let refused = true
    let closed = false
    const current = () => ({ ...task('APP-1'), status: closed ? { name: 'Done', category: 'Won' as const } : task('APP-1').status })
    const complete = vi.fn(async () => {
      if (refused) throw new Error('jira: HTTP 400: Due date required')
      const moved = !closed
      closed = true
      return moved
    })
    const { view, refreshers } = start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: [current()], statuses: ['Todo', 'Done'] }),
      tasks: async () => [current()], complete, close: async () => {},
    }), { dispatcher: { setTasks: vi.fn(), setOutside: vi.fn(), released: () => [], setReleased: vi.fn(), held: () => ['APP-1'], preview: (_project: string, tasks: TrackerTask[]) => ({ tasks, blockers: [], current: undefined }) } as unknown as TrackerStartDeps['dispatcher'] })
    await vi.waitFor(() => expect(view.completionFailures?.APP).toHaveLength(1))
    expect(view.completionFailures?.APP?.[0]).toEqual({ code: 'tracker.completeRefused', params: { task: 'APP-1' }, detail: 'jira: HTTP 400: Due date required' })
    refused = false
    closed = manual
    await refreshers.get('APP')!()
    expect(view.completionFailures?.APP).toEqual([])
    expect(closed).toBe(true)
  })

  it('closes a task merged on a machine elsewhere by that machine\'s main, never the hub\'s checkout (BTN-1313)', async () => {
    const own = vi.spyOn(merged, 'landedCommits').mockResolvedValue([])
    vi.spyOn(console, 'log').mockImplementation(() => {})
    let closed = false
    const current = (id: string) => ({ ...task(id), status: closed && id === 'APP-2' ? { name: 'Done', category: 'Won' as const } : task(id).status })
    const complete = vi.fn(async () => (closed = true))
    const elsewhere = vi.fn((_project: string, id: string) => (id === 'APP-2' ? Promise.resolve(['c2']) : undefined))
    start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: [current('APP-1'), current('APP-2')], statuses: ['Todo', 'Done'] }),
      tasks: async () => [], complete, close: async () => {},
    }), {
      elsewhere,
      dispatcher: { setTasks: vi.fn(), setOutside: vi.fn(), released: () => [], setReleased: vi.fn(), held: () => ['APP-1', 'APP-2'], preview: (_project: string, tasks: TrackerTask[]) => ({ tasks, blockers: [], current: undefined }) } as unknown as TrackerStartDeps['dispatcher'],
    })
    await vi.waitFor(() => expect(complete).toHaveBeenCalledWith('APP-2'))
    expect(complete).toHaveBeenCalledTimes(1)
    expect(own.mock.calls.map((call) => call[2])).toEqual(['APP-1'])
  })

  it('hands the page the parents, open, closed and those the chain ran, and keeps a ran parent out of the chain (BTN-1041)', async () => {
    const done = { name: 'Done', category: 'Won' as const }
    const setParents = vi.fn()
    const { deps } = start(['APP'], async () => ({
      chainTasks: async () => ({
        tasks: [{ ...task('APP-1'), subtasks: 2 }, { ...task('APP-2'), parent: 'APP-1' }, { ...task('APP-3'), subtasks: 1, status: done }],
        statuses: ['Todo', 'Done'],
      }),
      tasks: async () => [{ ...task('APP-4'), subtasks: 1, status: done }, { ...task('APP-5'), status: done }],
      close: async () => {},
    }), { ranSince: () => ['APP-4', 'APP-5'], parents: { setParents } })
    await vi.waitFor(() => expect(setParents).toHaveBeenCalled())
    expect(setParents.mock.calls[0]![1].map((row: { id: string; closedSubtasks: number }) => [row.id, row.closedSubtasks])).toEqual([
      ['APP-1', 1],
      ['APP-3', 1],
      ['APP-4', 1],
    ])
    expect((deps.tasksByProject.get('APP') ?? []).map((each) => each.id)).toEqual(['APP-2', 'APP-5'])
  })

  it('leaves out the closed tasks an excluding label keeps out, read or ran, but for one the chain holds (BTN-2000)', async () => {
    const done = { name: 'Done', category: 'Won' as const }
    const check = (id: string): TrackerTask => ({ ...task(id), status: done, labels: ['Check'] })
    const { deps } = start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: [task('APP-1'), { ...task('APP-2'), labels: ['Check'] }, check('APP-3'), check('APP-4'), { ...task('APP-5'), status: done }], statuses: ['Todo', 'Done'] }),
      tasks: async (ids: string[]) => ids.map(check),
      close: async () => {},
    }), {
      rulesOf: () => ({ ...DEFAULT_RULES, excludedLabels: ['check'] }),
      ranSince: () => ['APP-6'],
      dispatcher: { setTasks: vi.fn(), setOutside: vi.fn(), released: () => [], setReleased: vi.fn(), held: () => ['APP-4'], preview: vi.fn() } as unknown as TrackerStartDeps['dispatcher'],
    })
    await vi.waitFor(() => expect(deps.tasksByProject.get('APP')).toBeDefined())
    expect(deps.tasksByProject.get('APP')!.map((each) => each.id)).toEqual(['APP-1', 'APP-2', 'APP-4', 'APP-5'])
    expect(vi.mocked(deps.dispatcher.setTasks).mock.calls.at(-1)![1].map((each) => each.id)).toEqual(['APP-1', 'APP-2', 'APP-4', 'APP-5'])
  })

  it('tells the chain which released tasks it read, not those released while the read was on its way', async () => {
    const released = ['APP-2']
    const setReleased = vi.fn()
    start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: [task('APP-1')], statuses: ['Todo'] }),
      tasks: async () => {
        released.push('APP-3')
        return [task('APP-2')]
      },
      close: async () => {},
    }), { dispatcher: { setTasks: vi.fn(), setOutside: vi.fn(), released: () => [...released], setReleased, held: () => [], preview: (_project: string, tasks: TrackerTask[]) => ({ tasks, blockers: [], current: undefined }) } as unknown as TrackerStartDeps['dispatcher'] })
    await vi.waitFor(() => expect(setReleased).toHaveBeenCalled())
    expect(setReleased.mock.calls[0]).toEqual(['APP', [expect.objectContaining({ id: 'APP-2' })], ['APP-2']])
  })

  it('logs repeated status poll failures once and logs recovery once', async () => {
    vi.useFakeTimers()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {})
    let failing = true
    const tasks = vi.fn(async () => {
      if (failing) throw new Error('tracker unavailable')
      return [task('APP-1')]
    })
    start(['APP'], async () => ({
      chainTasks: async () => ({ tasks: [task('APP-1')], statuses: ['Todo'] }),
      tasks,
      close: async () => {},
    }))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(tasks).toHaveBeenCalledTimes(3)
    expect(errors).toHaveBeenCalledExactlyOnceWith('Huly: tracker unavailable')
    expect(logs).not.toHaveBeenCalled()

    failing = false
    await vi.advanceTimersByTimeAsync(10_000)
    expect(logs).toHaveBeenCalledExactlyOnceWith('Huly: reads again')
  })

  it("names a reader whose read fails by its label, not its id (BTN-1210)", async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {})
    let failing = true
    const { refreshers } = start(['f-1'], async () => ({
      chainTasks: async () => {
        if (failing) throw new Error('no scope')
        return { tasks: [], statuses: [] }
      },
      tasks: async () => [],
      close: async () => {},
    }), { labelOf: (reader) => (reader === 'f-1' ? 'ABC/FSC' : reader) })
    await vi.waitFor(() => expect(errors).toHaveBeenCalledWith('Huly: ABC/FSC: no scope'))
    failing = false
    await refreshers.get('f-1')!()
    expect(logs).toHaveBeenCalledWith('Huly: ABC/FSC reads again')
  })

  it.each([true, false])('publishes the milestone in the same read only after a successful assignment (%s)', async (assigned) => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const milestone = { label: 'v0.2', targetDate: 1_800_000_000_000 }
    const tasks = [{ ...task('ABC-1'), milestone }, task('ABC-2')]
    const chainTasks = vi.fn(async () => ({ tasks, statuses: ['Todo'] }))
    const setMilestone = vi.fn(async () => assigned)
    const broadcast = vi.fn()
    const { dispatcher, deps } = start(['ABC'], async () => ({ chainTasks, setMilestone, tasks: async () => [], close: async () => {} }), {
      fillsMilestone: () => true,
      broadcast,
    })
    dispatcher.preview.mockImplementation((_project: string, listed: TrackerTask[]) => ({ tasks: listed.map(toTask), blockers: [], current: 'ABC-1' }))
    await vi.waitFor(() => expect(setMilestone).toHaveBeenCalledWith('ABC-2', 'ABC-1'))
    await vi.waitFor(() => expect(broadcast).toHaveBeenCalled())
    const expected = assigned ? milestone : null
    expect(deps.tasksByProject.get('ABC')?.find((each) => each.id === 'ABC-2')?.milestone).toEqual(expected)
    // The list reaches the chain only with the assignment's outcome: never first without the milestone, then with it.
    for (const [, listed] of dispatcher.setTasks.mock.calls) {
      expect(listed.find((each: TrackerTask) => each.id === 'ABC-2')?.milestone).toEqual(expected)
    }
    expect(chainTasks).toHaveBeenCalledTimes(1)
  })

  it('gives a task the status poll brings into the chain its milestone before the chain gets it', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const milestone = { label: 'v0.2', targetDate: 1_800_000_000_000 }
    let readied = false
    const current = () => [
      { ...task('ABC-1'), milestone },
      { ...task('ABC-2'), status: readied ? task('ABC-2').status : { name: 'Backlog', category: 'UnStarted' as const } },
    ]
    const chainTasks = vi.fn(async () => ({ tasks: current(), statuses: ['Backlog', 'Todo'] }))
    const setMilestone = vi.fn(async () => true)
    const { dispatcher } = start(['ABC'], async () => ({ chainTasks, setMilestone, tasks: async () => current(), close: async () => {} }), {
      fillsMilestone: () => true,
    })
    dispatcher.preview.mockImplementation((_project: string, listed: TrackerTask[]) => ({
      tasks: listed.filter((each) => each.status.name === 'Todo').map(toTask),
      blockers: [],
      current: 'ABC-1',
    }))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(setMilestone).not.toHaveBeenCalled()

    readied = true
    await vi.advanceTimersByTimeAsync(5_000)
    expect(setMilestone).toHaveBeenCalledExactlyOnceWith('ABC-2', 'ABC-1')
    const entered = dispatcher.setTasks.mock.calls.map(([, listed]) => listed.find((each: TrackerTask) => each.id === 'ABC-2')).filter((each) => each.status.name === 'Todo')
    expect(entered.map((each) => each.milestone)).toEqual([milestone])
    expect(chainTasks).toHaveBeenCalledTimes(1)
  })

  it('reads the other projects of the profile when one of them is not in the tracker', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { view, dispatcher } = start(['APP', 'TSK'], async () => hulyLike(new Set(['APP'])))
    await vi.waitFor(() => expect(view.readAt.TSK).toBeDefined())
    expect(dispatcher.setTasks).toHaveBeenCalledWith('TSK', [expect.objectContaining({ id: 'TSK-1' })])
    expect(dispatcher.setTasks).not.toHaveBeenCalledWith('APP', expect.anything())
    expect(view.health.state).toBe('live')
  })

  it('logs a read that keeps failing the same way once, and once more when it reads again', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {})
    const missing = new Set(['APP'])
    const { view, refreshers } = start(['APP'], async () => hulyLike(missing))
    await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(1))
    await refreshers.get('APP')!()
    await refreshers.get('APP')!()
    expect(errors).toHaveBeenCalledTimes(1)
    expect(errors).toHaveBeenCalledWith('Huly: APP: huly: project APP not found')

    missing.clear()
    await refreshers.get('APP')!()
    expect(view.readAt.APP).toBeDefined()
    expect(logs).toHaveBeenCalledWith('Huly: APP reads again')
    await refreshers.get('APP')!()
    expect(logs).toHaveBeenCalledTimes(1)
  })

  it('says so each time the link turns live, so the profile is checked again (BTN-678)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let down = false
    const recovered = vi.fn()
    const { view, refreshers } = start(['APP'], async () => ({
      chainTasks: async () => {
        if (down) throw new Error('fetch failed')
        return { tasks: [], statuses: [] }
      },
      tasks: async () => [], close: async () => {},
    }), { recovered })
    await vi.waitFor(() => expect(recovered).toHaveBeenCalledTimes(1))
    expect(recovered).toHaveBeenCalledWith('huly')
    down = true
    await refreshers.get('APP')!()
    expect(view.health.state).toBe('down')
    await refreshers.get('APP')!()
    down = false
    await refreshers.get('APP')!()
    await refreshers.get('APP')!()
    expect(recovered).toHaveBeenCalledTimes(2)
  })
})
