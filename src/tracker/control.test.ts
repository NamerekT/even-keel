import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_RULES, type ChainRules } from '../chain/rules.js'
import { fail, notice } from '../notice/notice.js'
import { plainRun } from '../sessions/launch.js'
import { NO_PROFILE } from '../sessions/profiles.js'
import { taskRun, type TaskRun } from '../sessions/runs.js'
import { taskControl, type TaskControlDeps } from './control.js'
import { TrackerLink } from './link.js'
import { toTask, type TaskStatus, type TrackerTask } from './model.js'
import { trackerOf, type TaskSource } from './source.js'

afterEach(() => {
  vi.useRealTimers()
})

function fixture(relabel?: TaskSource['relabel'], connectionError?: Error, refresh?: () => Promise<void>, own: Partial<TaskControlDeps> = {}) {
  const raw = { id: 'APP-1', title: 'Example', status: { name: 'Todo', category: 'ToDo' as const }, blockedBy: [], parent: null, subtasks: 0, milestone: null, priority: 'none' as const, estimate: null, labels: ['Old'] }
  let listed = [toTask(raw)]
  const set = vi.fn((_reader, tasks) => { listed = tasks })
  const setTasks = vi.fn()
  const broadcast = vi.fn()
  const setRun = vi.fn()
  const source: TaskSource = { chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {}, ...(relabel === undefined ? {} : { relabel }) }
  const link = new TrackerLink({ name: 'example', connect: async () => {
    if (connectionError !== undefined) throw connectionError
    return trackerOf(source)
  }, timeoutMs: 1000 })
  const control = taskControl({
    configuredProject: (task) => task.startsWith('APP-') ? 'owner' : undefined, live: () => false,
    linkFor: () => link, readerFor: () => 'feed', rulesOf: () => DEFAULT_RULES,
    refreshers: new Map(refresh === undefined ? [] : [['feed', refresh]]), readerTasks: { get: () => listed, set, setTasks },
    refreshProject: async () => true, pollReviews: async () => {}, setRun, broadcast,
    runSettings: () => ({ ...plainRun('claude', 'main'), accounts: { claude: 'main', codex: 'codex-1' }, profiles: [{ id: 'p1', name: 'Fast', ...NO_PROFILE, provider: 'claude', model: 'haiku' }] }),
    ...own,
  })
  return { control, listed: () => listed, set, setTasks, setRun, broadcast }
}

it('reads a card and a file by the name the task had in a tracker its project left (BTN-1294)', async () => {
  const asked: string[] = []
  const source: TaskSource = {
    chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {},
    card: async (id) => {
      asked.push(id)
      throw new Error('enough')
    },
    file: async (id) => {
      asked.push(id)
      return null
    },
  }
  const link = new TrackerLink({ name: 'example', connect: async () => trackerOf(source), timeoutMs: 1000 })
  const { control } = fixture(undefined, undefined, undefined, { linkFor: () => link, nowOf: async (task) => (task === 'OLD-42' ? 'APP-7' : null) })
  await control.card('OLD-42').catch(() => {})
  await control.file!('OLD-42', 'one')
  expect(asked).toEqual(['APP-7', 'APP-7'])
  expect(await control.card('OLD-43')).toBeUndefined()
})

describe('task label controls', () => {
  it('refreshes through the normal entry path when available, so new admissions get their milestone first', async () => {
    const relabel = vi.fn(async () => ['Ready'])
    const refresh = vi.fn(async () => {})
    const { control, set, setTasks } = fixture(relabel, undefined, refresh)
    await control.relabel('APP-1', { add: ['Ready'], remove: [] })
    expect(relabel).toHaveBeenCalledOnce()
    expect(refresh).toHaveBeenCalledOnce()
    expect(set).not.toHaveBeenCalled()
    expect(setTasks).not.toHaveBeenCalled()
  })

  it('immediately updates the feed, chain and derived question field with the tracker result', async () => {
    const relabel = vi.fn(async () => ['Question', 'Codex | gpt-example'])
    const { control, listed, setTasks, broadcast } = fixture(relabel)
    await control.relabel('APP-1', { add: ['Question', 'Codex | gpt-example'], remove: ['Old'] })
    expect(listed()[0]).toMatchObject({ labels: ['Question', 'Codex | gpt-example'], question: true })
    expect(setTasks).toHaveBeenCalledWith('feed', listed())
    expect(broadcast).toHaveBeenCalledOnce()
  })

  it('keeps the run of a task in Even Keel without a call to the tracker, and refuses a task of no project', async () => {
    const relabel = vi.fn(async () => [])
    const { control, setRun } = fixture(relabel)
    const run = { task: 'APP-1', provider: 'Codex', model: ' gpt-example ', effort: 'high' }
    await control.setRun('APP-1', run)
    await control.setRun('APP-1', { profile: 'p1' })
    await control.setRun('APP-1', { provider: null, model: '', effort: null })
    expect(setRun.mock.calls).toEqual([
      // The agent's account of the settings goes with a model of another agent (BTN-2104).
      ['owner', 'APP-1', taskRun({ provider: 'codex', model: 'gpt-example', effort: 'high', account: { provider: 'codex', key: 'codex-1' } })],
      ['owner', 'APP-1', taskRun({ profile: 'p1' })],
      ['owner', 'APP-1', null],
    ])
    expect(relabel).not.toHaveBeenCalled()
    await expect(control.setRun('ZZZ-1', run)).rejects.toMatchObject({ notice: { code: 'task.noTracker' } })
  })

  it('moves no account on a pick of machines, though the card sends the run whole (BTN-2597)', async () => {
    // The project's account is Claude's and its profile Codex's, a model Claude runs by a name of its own.
    const runSettings = () => ({ ...plainRun('claude', 'main', { provider: 'codex', model: 'gpt-example' }), accounts: { claude: 'main', codex: 'codex-1' } })
    const modelNames = { nameOn: () => 'example', takes: () => true }
    const fields = taskRun({ provider: 'codex', model: 'gpt-other' })
    let saved: TaskRun | undefined
    const { control, setRun } = fixture(undefined, undefined, undefined, { runSettings, modelNames, runOf: () => saved })
    const kept = async (raw: Record<string, unknown>) => {
      await control.setRun('APP-1', raw)
      return setRun.mock.lastCall?.[2]
    }
    expect(await kept({ machines: ['pc'] })).toEqual(taskRun({ machines: ['pc'] }))
    saved = taskRun({ account: { provider: 'codex', key: 'codex-1' }, machines: ['pc'] })
    expect(await kept({ account: null, machines: ['pc'] })).toEqual(taskRun({ machines: ['pc'] }))
    saved = fields
    expect(await kept({ ...fields, machines: ['pc'] })).toEqual({ ...fields, machines: ['pc'] })
    saved = undefined
    expect(await kept({ ...fields })).toEqual({ ...fields, account: { provider: 'codex', key: 'codex-1' } })
  })

  it.each([
    [{ provider: 'gemini' }, 'run.unknownProvider'],
    [{ model: 'opus' }, 'run.modelWithoutProvider'],
    [{ provider: 'claude', effort: 'minimal' }, 'run.unknownEffort'],
    [{ provider: 'codex', effort: 'max' }, 'run.unknownEffort'],
    [{ profile: 'gone' }, 'profile.unknown'],
  ])('refuses the run %j with %s and keeps nothing', async (run, code) => {
    const { control, setRun } = fixture()
    await expect(control.setRun('APP-1', run)).rejects.toMatchObject({ notice: { code } })
    expect(setRun).not.toHaveBeenCalled()
  })

  it("asks the accounts about the fields a task keeps for itself, with what it runs on now, not about a named profile (BTN-2104)", async () => {
    const checkRun = vi.fn(async () => {})
    const { control, setRun } = fixture(undefined, undefined, undefined, { checkRun, runOf: () => taskRun({ profile: 'p1' }) })
    await control.setRun('APP-1', { profile: 'p1' })
    expect(checkRun).not.toHaveBeenCalled()
    await control.setRun('APP-1', { provider: 'claude', model: 'opus' })
    expect(checkRun.mock.calls).toEqual([[taskRun({ provider: 'claude', model: 'opus' }), expect.objectContaining({ provider: 'claude', model: 'haiku' })]])
    checkRun.mockRejectedValueOnce(fail('profile.windowOver', { window: 9, context: 5, model: 'opus' }))
    setRun.mockClear()
    await expect(control.setRun('APP-1', { provider: 'claude', model: 'opus', window: 9 })).rejects.toMatchObject({ notice: { code: 'profile.windowOver' } })
    expect(setRun).not.toHaveBeenCalled()
  })

  it('keeps the run of a task on a turned-off tracker profile and logs that its history has no record of it (BTN-2114)', async () => {
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { control, setRun } = fixture(undefined, undefined, undefined, { disabled: () => notice('profiles.disabled', { profile: 'Example', id: 'p1' }) })
    await control.setRun('APP-1', { profile: 'p1' })
    expect(setRun.mock.calls).toEqual([['owner', 'APP-1', taskRun({ profile: 'p1' })]])
    expect(logged.mock.calls[0]?.[0]).toContain('task run history of APP-1 not recorded')
    logged.mockRestore()
  })

  it('returns a notice code on refusal, keeps the current labels and logs the cause', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { control, listed, set, broadcast } = fixture(async () => { throw new Error('HTTP 403 private detail') })
    await expect(control.relabel('APP-1', { add: ['New'], remove: [] })).rejects.toMatchObject({ notice: { code: 'task.relabelFailed', params: { task: 'APP-1' } } })
    expect(listed()[0]!.labels).toEqual(['Old'])
    expect(set).not.toHaveBeenCalled()
    expect(broadcast).not.toHaveBeenCalled()
    expect(logged).toHaveBeenCalledWith('relabel: the labels of APP-1 in example are not changed; cause: HTTP 403 private detail')
    logged.mockRestore()
  })

  it('passes a refusal the tracker named itself through, and logs it too', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { control } = fixture(async () => { throw fail('task.labelGroup', { task: 'APP-1', label: 'Area' }) })
    await expect(control.relabel('APP-1', { add: ['Area'], remove: [] })).rejects.toMatchObject({ notice: { code: 'task.labelGroup', params: { task: 'APP-1', label: 'Area' } } })
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/^relabel: the labels of APP-1 in example are not changed; cause: "Area" is a label group/))
    logged.mockRestore()
  })

  it('distinguishes an unsupported operation from a task with no tracker', async () => {
    const { control } = fixture()
    await expect(control.relabel('APP-1', { add: [], remove: [] })).rejects.toMatchObject({ notice: { code: 'task.cannotRelabel' } })
    await expect(control.relabel('OTHER-1', { add: [], remove: [] })).rejects.toMatchObject({ notice: { code: 'task.noTracker' } })
  })

  it('also returns a notice code when connecting to the tracker fails', async () => {
    const { control, set } = fixture(undefined, new Error('HTTP 401 private detail'))
    await expect(control.relabel('APP-1', { add: [], remove: [] })).rejects.toMatchObject({ notice: { code: 'task.relabelFailed' } })
    expect(set).not.toHaveBeenCalled()
  })
})

describe('the moves between the backlog and the chain', () => {
  const RULES = { ...DEFAULT_RULES, requiredLabels: ['Ready', 'Go'] }

  function moves(extra: Partial<TaskSource>, options: { status?: TaskStatus; labels?: string[]; live?: boolean; rules?: ChainRules; outsider?: Pick<TrackerTask, 'outsider' | 'edited'> } = {}) {
    const raw = { id: 'APP-1', title: 'Example', status: options.status ?? { name: 'Todo', category: 'ToDo' as const }, blockedBy: [], parent: null, subtasks: 0, milestone: null, priority: 'none' as const, estimate: null, labels: options.labels ?? ['Old'], ...options.outsider }
    let listed = [toTask(raw)]
    const source: TaskSource = { chainTasks: async () => ({ tasks: [], statuses: [] }), tasks: async () => [], close: async () => {}, ...extra }
    const link = new TrackerLink({ name: 'example', connect: async () => trackerOf(source), timeoutMs: 1000 })
    const control = taskControl({
      configuredProject: () => 'owner', live: () => options.live ?? false,
      linkFor: () => link, readerFor: () => 'feed', rulesOf: () => options.rules ?? RULES,
      refreshers: new Map(), readerTasks: { get: () => listed, set: (_reader, tasks) => { listed = tasks }, setTasks: () => {} },
      refreshProject: async () => true, pollReviews: async () => {}, broadcast: () => {},
    })
    return { control, task: () => listed[0]! }
  }

  it('puts the first required label on a task without one where the tracker has no backlog status', async () => {
    const relabel = vi.fn(async () => ['Old', 'Ready'])
    const { control, task } = moves({ relabel })
    await control.ready('APP-1')
    expect(relabel).toHaveBeenCalledWith('APP-1', { add: ['Ready'], remove: [] })
    expect(task().labels).toEqual(['Old', 'Ready'])
  })

  it('takes the label off and puts it on again over an outsider\'s text changed after it (BTN-1124)', async () => {
    const relabel = vi.fn(async (_id: string, change: { add: string[] }) => (change.add.length === 0 ? ['Old'] : ['Old', 'Go']))
    const edited = { at: 200, labeled: [{ label: 'Go', at: 100 }] }
    const { control } = moves({ relabel }, { labels: ['Old', 'Go'], outsider: { outsider: true, edited } })
    await control.ready('APP-1')
    expect(relabel.mock.calls).toEqual([['APP-1', { add: [], remove: ['Go'] }], ['APP-1', { add: ['Go'], remove: [] }]])
  })

  it('also moves the task out of the backlog status, and only that for a task already labelled', async () => {
    const todo: TaskStatus = { name: 'Todo', category: 'ToDo' }
    const relabel = vi.fn(async () => ['Go'])
    const { control, task } = moves({ relabel, ready: async () => todo }, { status: { name: 'Backlog', category: 'UnStarted' }, labels: ['Go'] })
    await control.ready('APP-1')
    expect(relabel).not.toHaveBeenCalled()
    expect(task().status).toEqual(todo)
  })

  it('refuses "Into the chain" when the tracker can do nothing the task needs', async () => {
    await expect(moves({}).control.ready('APP-1')).rejects.toMatchObject({ notice: { code: 'task.cannotReady' } })
    await expect(moves({ ready: async () => null }, { labels: ['Ready'] }).control.ready('APP-1')).rejects.toMatchObject({ notice: { code: 'task.pastBacklog' } })
  })

  it('logs a refused label write of "Into the chain" and "To the backlog"', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const relabel = async (): Promise<string[]> => { throw new Error('HTTP 403') }
    await expect(moves({ relabel }).control.ready('APP-1')).rejects.toMatchObject({ notice: { code: 'task.relabelFailed' } })
    await expect(moves({ relabel }, { labels: ['Ready'] }).control.unready('APP-1')).rejects.toMatchObject({ notice: { code: 'task.relabelFailed' } })
    expect(logged.mock.calls.map(([line]) => line)).toEqual([
      'relabel: the labels of APP-1 in example are not changed; cause: HTTP 403',
      'relabel: the labels of APP-1 in example are not changed; cause: HTTP 403',
    ])
    logged.mockRestore()
  })

  it('takes the required labels off and moves the task back to the backlog status', async () => {
    const backlog: TaskStatus = { name: 'Backlog', category: 'UnStarted' }
    const relabel = vi.fn(async () => ['Old'])
    const { control, task } = moves({ relabel, unready: async () => backlog }, { labels: ['Old', 'ready', 'Go'] })
    await control.unready('APP-1')
    expect(relabel).toHaveBeenCalledWith('APP-1', { add: [], remove: ['ready', 'Go'] })
    expect(task()).toMatchObject({ labels: ['Old'], status: backlog })
  })

  it('refuses "To the backlog" for a task with a live session, a tracker that cannot, or a task there already', async () => {
    const relabel = vi.fn(async () => [])
    await expect(moves({ relabel }, { labels: ['Ready'], live: true }).control.unready('APP-1')).rejects.toMatchObject({ notice: { code: 'task.unreadyLive' } })
    expect(relabel).not.toHaveBeenCalled()
    await expect(moves({}, { labels: ['Ready'] }).control.unready('APP-1')).rejects.toMatchObject({ notice: { code: 'task.cannotUnready' } })
    await expect(moves({ unready: async () => null }).control.unready('APP-1')).rejects.toMatchObject({ notice: { code: 'task.inBacklog' } })
  })

  it('does not call a ready task without a required label "in the backlog" when its tracker has no backlog status to move it to', async () => {
    const control = moves({ unready: async () => null }, { rules: DEFAULT_RULES }).control
    await expect(control.unready('APP-1')).rejects.toMatchObject({ notice: { code: 'task.cannotUnready' } })
  })
})

describe('the card of a task whose tracker did not answer', () => {
  it('fails at once instead of waiting the whole timeout again (BTN-825)', async () => {
    vi.useFakeTimers()
    const card = vi.fn(() => new Promise<never>(() => {}))
    const source: TaskSource = {
      chainTasks: async () => ({ tasks: [], statuses: [] }),
      tasks: async () => [],
      card: card as TaskSource['card'],
      close: async () => {},
    }
    const link = new TrackerLink({ name: 'example', connect: async () => trackerOf(source), timeoutMs: 1000 })
    const control = taskControl({
      configuredProject: () => 'owner', live: () => false,
      linkFor: () => link, readerFor: () => 'feed', rulesOf: () => DEFAULT_RULES,
      refreshers: new Map(), readerTasks: { get: () => [], set: () => {}, setTasks: () => {} },
      refreshProject: async () => true, pollReviews: async () => {}, broadcast: () => {},
    })

    const pending = control.card('APP-1')
    const rejected = expect(pending).rejects.toThrow('call timed out')
    await vi.advanceTimersByTimeAsync(1000)
    await rejected

    const started = Date.now()
    await expect(control.card('APP-1')).rejects.toThrow('call timed out')
    expect(Date.now() - started).toBe(0)
    expect(card).toHaveBeenCalledTimes(1)
  })
})

describe('a task on a turned-off profile (BTN-830)', () => {
  it('gets the notice at once, the tracker is not asked', async () => {
    const off = notice('profiles.disabled', { profile: 'Example', id: 'p1' })
    const linkFor = vi.fn(() => undefined)
    const asked: string[] = []
    const control = taskControl({
      configuredProject: () => 'owner', live: () => false, linkFor, readerFor: () => 'feed', rulesOf: () => DEFAULT_RULES,
      disabled: (reader) => { asked.push(reader); return off },
      refreshers: new Map(), readerTasks: { get: () => [], set: () => {}, setTasks: () => {} },
      refreshProject: async () => true, pollReviews: async () => {}, broadcast: () => {},
    })
    await expect(control.card('APP-1')).rejects.toMatchObject({ notice: off })
    await expect(control.relabel('APP-1', { add: ['New'], remove: [] })).rejects.toMatchObject({ notice: off })
    expect(asked).toEqual(['feed', 'feed'])
    expect(linkFor).not.toHaveBeenCalled()
  })
})
