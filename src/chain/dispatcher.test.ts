import { describe, expect, it } from 'vitest'
import { englishOf, notice, textNotice } from '../notice/notice.js'
import type { Task } from '../tracker/model.js'
import { active, backlog, canceled, done, pause, review, setup, task, todo, type SetupOptions } from './dispatcher.fixture.js'
import { emptyChainState, type ChainState, type Dispatcher } from './dispatcher.js'
import type { LimitsWait, ModelWeekHold } from './model.js'
import { APPROVAL_LABEL, DEFAULT_RULES } from './rules.js'

describe('Dispatcher', () => {
  it('launches the first task in order when the chain starts', async () => {
    const { dispatcher, launched, journal } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1', todo, 'ABC-2'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    expect(launched).toEqual(['ABC/ABC-2'])
    expect(dispatcher.state.active[0]?.current).toEqual({ task: 'ABC-2', sessionId: 'session-1', since: '2026-09-26T12:00:00.000Z' })
    expect(journal).toEqual([{ at: '2026-09-26T12:00:00.000Z', project: 'ABC', task: 'ABC-2', sessionId: 'session-1' }])
  })

  it('moves the started task to its start status, and a move that fails neither halts the chain nor undoes the start', async () => {
    const { dispatcher, launched, journal, moves, log } = setup({ failMove: true })
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    await new Promise((resolve) => setImmediate(resolve))

    expect(moves).toEqual(['start/ABC-1'])
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(journal).toHaveLength(1)
    expect(dispatcher.state.active[0]).toMatchObject({ current: { task: 'ABC-1', sessionId: 'session-1' }, error: null, paused: false })
    expect(log.at(-1)).toContain('ABC-1 was not moved on its start')
  })

  it('leaves a task labelled for a manual run out of the chain', async () => {
    const { dispatcher, launched } = setup({ rules: { ABC: { ...DEFAULT_RULES, excludedLabels: ['Manual'] } } })
    dispatcher.setTasks('ABC', [{ ...task('ABC-1'), labels: ['Manual'] }, task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    expect(launched).toEqual(['ABC/ABC-2'])
    expect(dispatcher.orders()['ABC']?.order).toEqual(['ABC-2'])
  })

  it('takes only the tasks carrying a label the project requires', async () => {
    const { dispatcher, launched } = setup({ rules: { ABC: { ...DEFAULT_RULES, requiredLabels: ['Auto'] } } })
    dispatcher.setTasks('ABC', [task('ABC-1'), { ...task('ABC-2'), labels: ['auto'] }])
    dispatcher.start('ABC')
    await dispatcher.idle()

    expect(dispatcher.orders()['ABC']?.order).toEqual(['ABC-2'])
    expect(launched).toEqual(['ABC/ABC-2'])
  })

  it('takes only the statuses the project names active and lets the rest hold their dependents', async () => {
    const { dispatcher, launched } = setup({ rules: { ABC: { ...DEFAULT_RULES, active: ['Todo', 'In Progress'] } } })
    dispatcher.setTasks('ABC', [task('ABC-1', review), task('ABC-2', todo, 'ABC-1'), task('ABC-3', active)])
    dispatcher.start('ABC')
    await dispatcher.idle()

    expect(dispatcher.orders()['ABC']).toEqual({ order: ['ABC-3', 'ABC-2'], waiting: ['ABC-1'], backlog: [], landing: { 'ABC-1': 'ABC-2' }, error: null })
    expect(launched).toEqual(['ABC/ABC-3'])
  })

  it('moves on without clean-up when the current task reaches a terminal status outside Won', async () => {
    const { dispatcher, launched, finished } = setup({ rules: { ABC: { ...DEFAULT_RULES, terminal: ['In Review', 'Done'] } } })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1', review), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual([])
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
  })

  it("judges a feed's tasks by its own rules in one chain with the project's (BTN-66)", async () => {
    const { dispatcher, launched } = setup({ rules: { ABCGH: { ...DEFAULT_RULES, active: ['open'], terminal: ['closed'] } } })
    const open = { name: 'open', category: 'UnStarted' } as const
    const closed = { name: 'closed', category: 'UnStarted' } as const
    dispatcher.setTasks('ABC', [task('ABC-1', backlog), task('ABC-2', todo, 'ABCGH-4'), task('ABCGH-3', open), task('ABCGH-4', closed)])
    dispatcher.start('ABC')
    await dispatcher.idle()

    expect(dispatcher.orders()['ABC']?.order).toEqual(['ABC-2', 'ABCGH-3'])
    expect(dispatcher.orders()['ABC']?.waiting).toEqual([])
    expect(launched).toEqual(['ABC/ABC-2'])
  })

  it('applies changed rules with the next task list', async () => {
    const rules = { ABC: DEFAULT_RULES }
    const { dispatcher } = setup({ rules })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    expect(dispatcher.orders()['ABC']?.order).toEqual(['ABC-1', 'ABC-2'])

    rules.ABC = { ...DEFAULT_RULES, excludedLabels: ['Bug'] }
    dispatcher.setTasks('ABC', [{ ...task('ABC-1'), labels: ['Bug'] }, task('ABC-2')])
    expect(dispatcher.orders()['ABC']?.order).toEqual(['ABC-2'])
  })

  it('leaves backlog tasks out of the chain', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1', backlog), task('ABC-2', todo), task('ABC-3', review)])
    dispatcher.start('ABC')
    await dispatcher.idle()

    expect(dispatcher.orders()['ABC']).toEqual({
      order: ['ABC-2', 'ABC-3'],
      waiting: [],
      backlog: ['ABC-1'],
      landing: { 'ABC-1': 'ABC-3' },
      error: null,
    })
    expect(launched).toEqual(['ABC/ABC-2'])
  })

  it('tells before which task a backlog task would stand once the chain takes it', () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [
      task('ABC-1'),
      task('ABC-2'),
      task('ABC-3', backlog),
      { ...task('ABC-4', backlog), priority: 'urgent' },
      task('ABC-5', backlog, 'ABC-1'),
    ])
    expect(dispatcher.orders()['ABC']?.landing).toEqual({ 'ABC-3': null, 'ABC-4': 'ABC-1', 'ABC-5': null })
    expect(dispatcher.orders()['ABC']?.order).toEqual(['ABC-1', 'ABC-2'])
  })

  it('places a backlog task in a manual order the way a new task is placed', async () => {
    const { dispatcher, saved } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3', backlog)])
    dispatcher.reorder('ABC', ['ABC-2', 'ABC-1'])
    const writes = saved.length
    expect(dispatcher.orders()['ABC']?.landing).toEqual({ 'ABC-3': 'ABC-2' })
    expect(saved).toHaveLength(writes)

    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(dispatcher.orders()['ABC']?.landing).toEqual({ 'ABC-3': 'ABC-1' })

    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2', active), task('ABC-3')])
    expect(dispatcher.orders()['ABC']?.order).toEqual(['ABC-2', 'ABC-3', 'ABC-1'])
  })

  it('tells no place for a backlog task the chain would still not take', () => {
    const { dispatcher } = setup({ rules: { ABC: { ...DEFAULT_RULES, requiredLabels: ['ready'], excludedLabels: ['Manual'] } } })
    dispatcher.setTasks('ABC', [{ ...task('ABC-1'), labels: ['ready'] }, { ...task('ABC-2', backlog), labels: ['ready', 'Manual'] }, { ...task('ABC-3', backlog), labels: ['ready'] }])
    expect(dispatcher.orders()['ABC']?.landing).toEqual({ 'ABC-3': null })
  })

  it('places a task without the required label as "Into the chain" would let it in, with the label on', () => {
    const { dispatcher } = setup({ rules: { ABC: { ...DEFAULT_RULES, requiredLabels: ['ready'] } } })
    dispatcher.setTasks('ABC', [{ ...task('ABC-1'), labels: ['ready'] }, { ...task('ABC-2'), priority: 'urgent' }, task('ABC-3', backlog)])
    expect(dispatcher.orders()['ABC']).toMatchObject({
      order: ['ABC-1'],
      backlog: ['ABC-2', 'ABC-3'],
      landing: { 'ABC-2': 'ABC-1', 'ABC-3': null },
      requiredLabel: { 'ABC-1': true, 'ABC-2': false, 'ABC-3': false },
    })
  })

  it('names the backlog tasks an outsider changed after their entry label, for the page to say why they wait', () => {
    const { dispatcher } = setup()
    const approved = (id: string, edited: number) => ({ ...task(id), labels: [APPROVAL_LABEL], outsider: true as const, edited: { at: edited, labeled: [{ label: APPROVAL_LABEL, at: 2 }] } })
    dispatcher.setTasks('ABC', [task('ABC-1'), approved('ABC-2', 3), approved('ABC-3', 1), { ...task('ABC-4'), outsider: true as const }])
    expect(dispatcher.orders()['ABC']).toMatchObject({ order: ['ABC-1', 'ABC-3'], backlog: ['ABC-2', 'ABC-4'], changed: ['ABC-2'] })
  })

  it('names no changed task where none is', () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2', backlog)])
    expect(dispatcher.orders()['ABC']).not.toHaveProperty('changed')
  })

  it('tells the place of a waiting blocker the chain would take, but not of one it would not', () => {
    const { dispatcher } = setup({ rules: { ABC: { ...DEFAULT_RULES, excludedLabels: ['Manual'] } } })
    dispatcher.setOutside('ABC', [task('XYZ-1', backlog)])
    dispatcher.setTasks('ABC', [
      task('ABC-1'),
      task('ABC-2', todo, 'ABC-3', 'ABC-4', 'XYZ-1'),
      task('ABC-3', backlog),
      { ...task('ABC-4', backlog), labels: ['Manual'] },
    ])
    expect(dispatcher.orders()['ABC']).toMatchObject({ waiting: ['ABC-3', 'ABC-4', 'XYZ-1'], landing: { 'ABC-3': 'ABC-2' } })
    expect(dispatcher.orders()['ABC']?.refused).toBeUndefined()
  })

  it('names why a task would stop the chain once taken: a blocker from a later milestone', () => {
    const v1 = { label: 'v0.1', targetDate: null }
    const v2 = { label: 'v0.2', targetDate: null }
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [{ ...task('ABC-1', todo, 'ABC-2'), milestone: v1 }, { ...task('ABC-2', backlog), milestone: v2 }, task('ABC-3', backlog)])
    expect(dispatcher.orders()['ABC']).toMatchObject({
      order: ['ABC-1'],
      landing: { 'ABC-3': null },
      refused: { 'ABC-2': notice('order.later', { task: 'ABC-1', milestone: 'v0.1', blocker: 'ABC-2', blockerMilestone: 'v0.2' }) },
      error: null,
    })
  })

  it('lists the backlog by number without the tasks the labels keep out or the chain waits on', () => {
    const { dispatcher } = setup({ rules: { ABC: { ...DEFAULT_RULES, excludedLabels: ['Manual'] } } })
    dispatcher.setTasks('ABC', [
      task('ABC-12', backlog),
      task('ABC-3', backlog),
      { ...task('ABC-4', backlog), labels: ['Manual'] },
      task('ABC-5', backlog),
      task('ABC-6', todo, 'ABC-5'),
      task('ABC-7', done),
    ])
    expect(dispatcher.orders()['ABC']?.backlog).toEqual(['ABC-3', 'ABC-12'])
  })

  it('lists in the backlog the tasks still without a required label', () => {
    const { dispatcher } = setup({ rules: { ABC: { ...DEFAULT_RULES, requiredLabels: ['ready'] } } })
    dispatcher.setTasks('ABC', [task('ABC-1'), { ...task('ABC-2'), labels: ['ready'] }])
    expect(dispatcher.orders()['ABC']).toEqual({
      order: ['ABC-2'],
      waiting: [],
      backlog: ['ABC-1'],
      landing: { 'ABC-1': 'ABC-2' },
      requiredLabel: { 'ABC-1': false, 'ABC-2': true },
      error: null,
    })
  })

  it('stops waiting for a current task returned to backlog once its session is not mid-turn', async () => {
    const busy = new Set(['ABC-1'])
    const { dispatcher, launched } = setup({ busy })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1', backlog), task('ABC-2')])
    await dispatcher.idle()
    expect(dispatcher.state.active[0]?.current?.task).toBe('ABC-1')

    busy.clear()
    dispatcher.setTasks('ABC', [task('ABC-1', backlog), task('ABC-2')])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
  })

  it('reads the tracker before starting a chain whose task list is not read yet', async () => {
    const { dispatcher, launched, tracker, refreshed } = setup()
    tracker.ABC = [task('ABC-1')]
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(refreshed).toEqual(['ABC'])
    expect(launched).toEqual(['ABC/ABC-1'])
  })

  it('reads the tracker anew when a chain starts with nothing to run, so a task created a moment ago is taken', async () => {
    const { dispatcher, launched, tracker, refreshed, log } = setup()
    dispatcher.setTasks('ABC', [])
    tracker.ABC = [task('ABC-1')]
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(refreshed).toEqual(['ABC'])
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(log).toEqual([])
  })

  it('does not read the tracker when the task list already has a task to run', async () => {
    const { dispatcher, refreshed } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.start('ABC')
    expect(refreshed).toEqual([])
  })

  it('refuses to start, saying why, when the tracker still has nothing to run', async () => {
    const { dispatcher, tracker, saved, log } = setup()
    tracker.ABC = [task('ABC-1', backlog)]
    await expect(dispatcher.start('ABC')).rejects.toMatchObject({
      notice: notice('chain.empty', { project: 'ABC' }, { cause: notice('chain.emptyStatus', {}) }),
    })
    expect(dispatcher.state.active).toEqual([])
    expect(saved).toEqual([])
    expect(log).toEqual(['chain: ABC has no task to run, not started: none of its open tasks is in a status the chain takes'])
  })

  it('refuses to start while the tracker has not answered with the task list', async () => {
    const { dispatcher } = setup()
    await expect(dispatcher.start('ABC')).rejects.toMatchObject({ notice: notice('chain.notRead', { project: 'ABC' }) })
    expect(dispatcher.state.active).toEqual([])
  })

  it.each([
    ['no open task', [] as Task[], {}, notice('chain.emptyNone', {})],
    ['ready tasks without the required label', [task('ABC-1')], { requiredLabels: ['Auto'] }, notice('chain.emptyLabels', { labels: ['Auto'] })],
    ['only outsiders\' ready tasks, none let in', [{ ...task('ABC-1'), outsider: true as const }], {}, notice('chain.emptyOutsiders', {})],
    [
      'an outsider\'s text changed after its label',
      [{ ...task('ABC-1'), labels: [APPROVAL_LABEL], outsider: true as const, edited: { at: 2, labeled: [{ label: APPROVAL_LABEL, at: 1 }] } }],
      {},
      notice('chain.emptyChanged', {}),
    ],
    ['only skipped tasks', [task('ABC-1')], {}, notice('chain.emptySkipped', {})],
    ['a ready task held by a blocker outside the chain', [task('ABC-1', todo, 'ABC-2'), task('ABC-2', review)], { active: ['Todo'] }, notice('chain.emptyBlocked', {})],
  ])('names the reason of an empty chain: %s', async (_name, tasks, rules, why) => {
    const { dispatcher, tracker } = setup({ rules: { ABC: { ...DEFAULT_RULES, ...rules } } })
    if (why.code === 'chain.emptySkipped') dispatcher.state.skipped.ABC = ['ABC-1']
    tracker.ABC = tasks
    await expect(dispatcher.start('ABC')).rejects.toMatchObject({ notice: notice('chain.empty', { project: 'ABC' }, { cause: why }) })
  })

  it('logs a chain that ends with no task left', async () => {
    const { dispatcher, log } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(dispatcher.state.active).toEqual([])
    expect(log).toContain('chain: ABC ended, no task left to run')
  })

  it('launches the next task when the current one is done', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
    expect(dispatcher.state.active[0]?.current?.task).toBe('ABC-2')
  })

  it('treats a canceled or vanished current task as closed', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1', canceled), task('ABC-2'), task('ABC-3')])
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-3')])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2', 'ABC/ABC-3'])
  })

  it('does nothing while the current task is open, whatever its status', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1', active), task('ABC-2')])
    dispatcher.setTasks('ABC', [task('ABC-1', { name: 'In Review', category: 'Active' }), task('ABC-2')])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
  })

  it('adopts a live session instead of launching a second one', async () => {
    const { dispatcher, launched, journal } = setup({ live: { 'ABC-1': 'manual-session' } })
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    expect(launched).toEqual([])
    expect(journal).toEqual([])
    expect(dispatcher.state.active[0]?.current?.sessionId).toBe('manual-session')
  })

  it('finishes the chain when no open task is left', async () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [])
    await dispatcher.idle()
    expect(dispatcher.state.active).toEqual([])
  })

  it('does not launch the next task while paused, and resumes', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    pause(dispatcher, 'ABC')
    dispatcher.setTasks('ABC', [task('ABC-2')])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])

    dispatcher.resume('ABC')
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
  })

  it('pauses with the error when a launch fails, and retries on resume', async () => {
    const options = { failLaunch: 'ABC-1' as string | undefined }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, error: textNotice('claude: could not start ABC-1'), current: null })

    options.failLaunch = undefined
    dispatcher.resume('ABC')
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: false, error: null })
  })

  it('refuses to start or resume a chain while launches are blocked', async () => {
    const options: { blocked?: string } = { blocked: 'claude: not signed in' }
    const { dispatcher, launched, saved } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await expect(dispatcher.start('ABC')).rejects.toThrow('claude: not signed in')
    expect(saved).toEqual([])

    options.blocked = undefined
    dispatcher.start('ABC')
    pause(dispatcher, 'ABC')
    options.blocked = 'claude: sign-in is in progress'
    expect(() => dispatcher.resume('ABC')).toThrow('claude: sign-in is in progress')
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true })
    await dispatcher.idle()
    expect(launched).toEqual([])
  })

  it('checks launches on Start and Resume for the task that goes first, whose label may pick another account (BTN-521)', async () => {
    const expired = notice('account.loginExpired', { account: 'john.doe@example.com' })
    const options: SetupOptions = { blocked: (_project, id) => (id === 'ABC-1' ? undefined : expired) }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-2', todo, 'ABC-1'), task('ABC-1')])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])

    pause(dispatcher, 'ABC')
    dispatcher.resume('ABC')
    expect(dispatcher.state.active[0]).toMatchObject({ paused: false, error: null })
  })

  it('holds Start paused by the account when the task that goes first runs on it (BTN-2560)', async () => {
    const expired = notice('account.loginExpired', { account: 'john.doe@example.com' })
    const { dispatcher, launched } = setup({ blocked: (_project, id) => (id === 'ABC-1' ? undefined : expired) })
    dispatcher.setTasks('ABC', [task('ABC-2'), task('ABC-1', todo, 'ABC-2')])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, error: { code: 'account.loginExpired' } })
    expect(launched).toEqual([])
  })

  it.each(['account.signedOut', 'account.loginExpired', 'account.copilotOff', 'machines.accountSignedOut', 'machines.accountAbsent'] as const)(
    'goes on by itself once the sign-in of a pause on %s works (BTN-2560)', async (code) => {
      const options: SetupOptions = { blocked: notice(code, { account: 'john.doe@example.com', machine: 'm-1', name: 'Example box' }) }
      const { dispatcher, launched } = setup(options)
      dispatcher.setTasks('ABC', [task('ABC-1')])
      await dispatcher.start('ABC')
      await dispatcher.idle()
      expect(dispatcher.state.active[0]).toMatchObject({ paused: true })

      options.blocked = undefined
      dispatcher.check()
      await dispatcher.idle()
      expect(launched).toEqual(['ABC/ABC-1'])
    })

  it('still queues a project behind a running chain while launches are blocked', () => {
    const options: { blocked?: string } = {}
    const { dispatcher } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.setTasks('XYZ', [task('XYZ-1')])
    dispatcher.start('ABC')
    options.blocked = 'claude: not signed in'
    dispatcher.start('XYZ')
    expect(dispatcher.state.queue).toEqual(['XYZ'])
  })

  it('pauses with the reason instead of launching the next task while launches are blocked', async () => {
    const options: { blocked?: string } = {}
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    options.blocked = 'claude: not signed in'
    dispatcher.setTasks('ABC', [task('ABC-2')])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, error: textNotice('claude: not signed in'), current: null })

    options.blocked = undefined
    dispatcher.resume('ABC')
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
  })

  it('goes on by itself once PR mode has a target again, but not after any other pause', async () => {
    const notReady = notice('review.notReady', { project: 'ABC' }, { cause: notice('review.noRemote', { project: 'ABC' }) })
    const options: SetupOptions = { blocked: notReady }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, error: notReady })

    dispatcher.check()
    await dispatcher.idle()
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true })

    options.blocked = undefined
    dispatcher.check()
    await dispatcher.idle()
    expect(dispatcher.state.active[0]).toMatchObject({ paused: false, error: null })
    expect(launched).toEqual(['ABC/ABC-1'])

    pause(dispatcher, 'ABC')
    dispatcher.state.active[0]!.error = textNotice('claude: not signed in')
    dispatcher.check()
    await dispatcher.idle()
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true })
  })

  it('waits for an explicitly requested CLI copy and goes on when it is ready', async () => {
    const options: SetupOptions = { blocked: notice('agent.copyMissing', { title: 'Codex' }) }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    options.blocked = undefined
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
  })

  it('waits while OpenCode is moved and goes on when the move ends', async () => {
    const options: SetupOptions = { blocked: notice('agent.opencodeMoving', {}) }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    options.blocked = undefined
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
  })

  it('resumes into the PR mode pause rather than refusing, and goes on once PR mode has a target', async () => {
    const notReady = notice('review.notReady', { project: 'ABC' }, { cause: notice('review.noRemote', { project: 'ABC' }) })
    const options: SetupOptions = {}
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.start('ABC')
    pause(dispatcher, 'ABC')
    options.blocked = notReady
    dispatcher.resume('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, error: notReady })

    options.blocked = undefined
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
  })

  it('holds the next launch while the limit is used up and launches it after the reset', async () => {
    const options: { limitReset?: string | null } = { limitReset: '2026-09-26T17:00:00.000Z' }
    const { dispatcher, launched, saved } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toEqual({ project: 'ABC', current: null, paused: false, error: null, limitUntil: '2026-09-26T17:00:00.000Z' })
    expect(saved.at(-1)?.active[0]?.limitUntil).toBe('2026-09-26T17:00:00.000Z')

    const savedWhileHeld = saved.length
    dispatcher.check()
    await dispatcher.idle()
    expect(saved).toHaveLength(savedWhileHeld)

    options.limitReset = null
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]?.limitUntil).toBeUndefined()
  })

  it('holds the next launch while the model of the task has its own week used up, and launches it once the week opens', async () => {
    const options: { modelWeek?: ModelWeekHold | null } = { modelWeek: { model: 'Fable', until: '2026-09-26T17:00:00.000Z' } }
    const { dispatcher, launched, saved } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toEqual({
      project: 'ABC', current: null, paused: false, error: null,
      modelWeek: { model: 'Fable', until: '2026-09-26T17:00:00.000Z' },
    })
    expect(saved.at(-1)?.active[0]?.modelWeek).toEqual({ model: 'Fable', until: '2026-09-26T17:00:00.000Z' })

    options.modelWeek = null
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]?.modelWeek).toBeUndefined()
  })

  it('holds the launch while the week of the model is used up and its reset is unknown', async () => {
    const options: { modelWeek?: ModelWeekHold | null } = { modelWeek: { model: 'Fable', until: null } }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]?.modelWeek).toEqual({ model: 'Fable', until: null })
  })

  it('holds the launch until the account answers its first limits poll since the start', async () => {
    const wait = { account: 'work', next: '2026-09-26T12:05:00.000Z' }
    const options: { limitsUnread?: LimitsWait; limitReset?: string | null } = { limitsUnread: wait }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toEqual({ project: 'ABC', current: null, paused: false, error: null, limitsWait: wait })

    options.limitsUnread = { account: 'work', next: '2026-09-26T12:10:00.000Z' }
    dispatcher.check()
    await dispatcher.idle()
    expect(dispatcher.state.active[0]?.limitsWait).toEqual(options.limitsUnread)

    options.limitsUnread = undefined
    options.limitReset = '2026-09-26T17:00:00.000Z'
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]?.limitUntil).toBe('2026-09-26T17:00:00.000Z')
    expect(dispatcher.state.active[0]?.limitsWait).toBeUndefined()
  })

  it('drops the wait for the first limits poll once the task starts', async () => {
    const options: { limitsUnread?: LimitsWait } = { limitsUnread: { account: 'work', next: null } }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(dispatcher.state.active[0]?.limitsWait).toEqual({ account: 'work', next: null })

    options.limitsUnread = undefined
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]?.limitsWait).toBeUndefined()
  })

  it('holds the launch while the project set of packages has a problem and launches it once the problem is gone', async () => {
    const options: { packagesBlocked?: Set<string> } = { packagesBlocked: new Set(['ABC']) }
    const { dispatcher, launched, saved } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toEqual({ project: 'ABC', current: null, paused: false, error: null })

    const savedWhileHeld = saved.length
    dispatcher.check()
    await dispatcher.idle()
    expect(saved).toHaveLength(savedWhileHeld)

    options.packagesBlocked = new Set()
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
  })

  it("writes what holds the launch on another machine into the chain, and drops it once the packages answer (BTN-1524)", async () => {
    const remote = { machine: 'srv', packages: [{ name: 'docs', problems: [{ kind: 'noResponse' as const, servers: ['docs'] }] }] }
    const options: SetupOptions = { packagesBlocked: new Set(['ABC']), packagesHeld: remote }
    const { dispatcher, launched, saved } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ current: null, paused: false, packagesWait: remote })

    const savedWhileHeld = saved.length
    dispatcher.check()
    await dispatcher.idle()
    expect(saved).toHaveLength(savedWhileHeld)

    // The own machine's set: the page reads it from the state's packages, not from the chain.
    options.packagesHeld = { packages: remote.packages }
    dispatcher.check()
    await dispatcher.idle()
    expect(dispatcher.state.active[0]!.packagesWait).toBeUndefined()

    options.packagesHeld = remote
    dispatcher.check()
    await dispatcher.idle()
    options.packagesBlocked = new Set()
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]!.packagesWait).toBeUndefined()
  })

  it('goes in paused with the reason when brief is off and no package brings the tracker server, and goes on once one does', async () => {
    const missing = notice('chain.noTrackerMcp', { project: 'ABC', server: 'huly' })
    const options: SetupOptions = { trackerBlock: missing }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, error: missing })

    options.trackerBlock = undefined
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: false, error: null })
  })

  it.each([
    notice('chain.profileAgent', { task: 'ABC-1', agent: 'Codex', account: 'main', accountAgent: 'Claude' }),
    notice('chain.noAccount', { task: 'ABC-1', agent: 'Codex', account: 'codex' }),
  ])('waits paused on $code and goes on by itself once the profile and the account go together (BTN-2104)', async (reason) => {
    const options: SetupOptions = { trackerBlock: reason }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, error: reason })

    options.trackerBlock = undefined
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: false, error: null })
  })

  it('pauses before the next task when the tracker server stops reaching a running chain', async () => {
    const missing = notice('chain.noTrackerMcp', { project: 'ABC', server: 'huly' })
    const options: SetupOptions = {}
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    await dispatcher.start('ABC')
    await dispatcher.idle()

    options.trackerBlock = missing
    dispatcher.setTasks('ABC', [task('ABC-2')])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, error: missing, current: null })

    options.trackerBlock = undefined
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
  })

  it('waits for the first read of the account folders after a start instead of pausing on an account not read yet', async () => {
    const state: ChainState = { ...emptyChainState(), active: [{ project: 'ABC', current: null, paused: false, error: null }] }
    const options: SetupOptions = { state, accountsRead: false, blocked: 'claude: the active account folder john is gone' }
    const { dispatcher, launched } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toEqual({ project: 'ABC', current: null, paused: false, error: null })

    options.accountsRead = true
    delete options.blocked
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
  })

  it('takes over a live session of the next task even while the limit is used up', async () => {
    const { dispatcher, launched } = setup({ limitReset: '2026-09-26T17:00:00.000Z', live: { 'ABC-1': 'session-9' } })
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ current: { task: 'ABC-1', sessionId: 'session-9' } })
    expect(dispatcher.state.active[0]?.limitUntil).toBeUndefined()
  })

  it('pauses with the cycle when the order cannot be built', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1', todo, 'ABC-2'), task('ABC-2', todo, 'ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(englishOf(dispatcher.state.active[0]!.error!)).toMatch(/cycle: ABC-1 → ABC-2 → ABC-1/)
  })

  it('queues a second project and starts it when the first chain ends', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.setTasks('XYZ', [task('XYZ-1')])
    dispatcher.start('ABC')
    dispatcher.start('XYZ')
    dispatcher.start('XYZ')
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.queue).toEqual(['XYZ'])

    dispatcher.setTasks('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'XYZ/XYZ-1'])
    expect(dispatcher.state.queue).toEqual([])
    expect(dispatcher.state.active[0]?.project).toBe('XYZ')
  })

  it('stops the chain without waiting for its task and moves on to the queue', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.setTasks('XYZ', [task('XYZ-1')])
    dispatcher.start('ABC')
    dispatcher.start('XYZ')
    await dispatcher.idle()

    dispatcher.stop('ABC')
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'XYZ/XYZ-1'])
  })

  it('removes a project from the queue', async () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.setTasks('XYZ', [task('XYZ-1')])
    dispatcher.start('ABC')
    dispatcher.start('XYZ')
    expect(dispatcher.state.queue).toEqual(['XYZ'])
    dispatcher.dequeue('XYZ')
    expect(dispatcher.state.queue).toEqual([])
  })

  it('reorders the queue and starts the project moved to its head first', async () => {
    const { dispatcher, launched, projectOrder } = setup({ projects: ['ABC', 'XYZ', 'OPS'] })
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.setTasks('XYZ', [task('XYZ-1')])
    dispatcher.setTasks('OPS', [task('OPS-1')])
    dispatcher.start('ABC')
    dispatcher.start('XYZ')
    dispatcher.start('OPS')
    await dispatcher.idle()
    dispatcher.requeue(['OPS', 'XYZ'])
    expect(dispatcher.state.queue).toEqual(['OPS', 'XYZ'])
    expect(projectOrder()).toEqual(['ABC', 'OPS', 'XYZ'])

    dispatcher.setTasks('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'OPS/OPS-1'])
    expect(dispatcher.state.queue).toEqual(['XYZ'])
  })

  it('queues a project where the projects’ order has it, not behind the ones started before', () => {
    const { dispatcher } = setup({ projects: ['ABC', 'XYZ', 'OPS'] })
    for (const project of ['ABC', 'OPS', 'XYZ']) {
      dispatcher.setTasks(project, [task(`${project}-1`)])
      dispatcher.start(project)
    }
    expect(dispatcher.state.queue).toEqual(['XYZ', 'OPS'])
  })

  it('takes an order of projects outside the queue, which keeps to it from then on', () => {
    const { dispatcher, projectOrder } = setup({ projects: ['ABC', 'XYZ', 'OPS'] })
    dispatcher.requeue(['OPS', 'ABC', 'XYZ'])
    expect(projectOrder()).toEqual(['OPS', 'ABC', 'XYZ'])
    for (const project of ['ABC', 'XYZ', 'OPS']) {
      dispatcher.setTasks(project, [task(`${project}-1`)])
      dispatcher.start(project)
    }
    expect(dispatcher.state.queue).toEqual(['OPS', 'XYZ'])
  })

  it('keeps a folder’s projects together in the order and the queue', () => {
    const { dispatcher, projectOrder, projectFolders } = setup({ projects: ['ABC', 'XYZ', 'OPS'] })
    for (const project of ['ABC', 'XYZ', 'OPS']) {
      dispatcher.setTasks(project, [task(`${project}-1`)])
      dispatcher.start(project)
    }
    const folder = { id: 'f', name: 'Shop', projects: ['ABC', 'OPS'] }
    dispatcher.requeue([], [folder])
    expect(projectOrder()).toEqual(['ABC', 'OPS', 'XYZ'])
    expect(projectFolders()).toEqual([folder])
    expect(dispatcher.state.queue).toEqual(['OPS', 'XYZ'])

    // An order that says nothing of folders, as the queue panel's, leaves them.
    dispatcher.requeue(['XYZ', 'OPS'])
    expect(projectOrder()).toEqual(['ABC', 'OPS', 'XYZ'])
    expect(projectFolders()).toEqual([folder])
  })

  it('refuses a folder of an unknown project and keeps none of one', () => {
    const { dispatcher, projectOrder, projectFolders } = setup({ projects: ['ABC', 'XYZ'] })
    expect(() => dispatcher.requeue([], [{ id: 'f', name: null, projects: ['ABC', 'QQQ'] }])).toThrow('QQQ is not a configured project')
    dispatcher.requeue([], [{ id: 'f', name: null, projects: ['ABC'] }])
    expect(projectFolders()).toEqual([])
    expect(projectOrder()).toEqual(['ABC', 'XYZ'])
  })

  it('refuses an order with a project twice or an unknown one', () => {
    const { dispatcher, saved, projectOrder } = setup({ projects: ['ABC', 'XYZ', 'OPS'] })
    for (const project of ['ABC', 'XYZ', 'OPS']) {
      dispatcher.setTasks(project, [task(`${project}-1`)])
      dispatcher.start(project)
    }
    const before = saved.length
    expect(() => dispatcher.requeue(['XYZ', 'XYZ'])).toThrow('list of projects')
    expect(() => dispatcher.requeue(['XYZ', 'QQQ'])).toThrow('QQQ is not a configured project')
    expect(projectOrder()).toEqual(['ABC', 'XYZ', 'OPS'])
    expect(dispatcher.state.queue).toEqual(['XYZ', 'OPS'])
    expect(saved.length).toBe(before)
  })

  it('rejects an unknown project', async () => {
    const { dispatcher } = setup()
    await expect(dispatcher.start('QQQ')).rejects.toThrow('QQQ is not a configured project')
  })

  it('keeps a manual order and refuses one that breaks a blocker', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3', todo, 'ABC-2')])
    expect(() => dispatcher.reorder('ABC', ['ABC-3', 'ABC-2', 'ABC-1'])).toThrow(/ABC-3 cannot go before ABC-2/)

    dispatcher.reorder('ABC', ['ABC-2', 'ABC-3', 'ABC-1'])
    expect(dispatcher.orders().ABC).toEqual({ order: ['ABC-2', 'ABC-3', 'ABC-1'], waiting: [], backlog: [], error: null })
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-2'])
  })

  it('saves every change and picks up where it left off after a restart', async () => {
    const first = setup()
    first.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    first.dispatcher.setTasks('XYZ', [task('XYZ-1')])
    first.dispatcher.start('ABC')
    first.dispatcher.start('XYZ')
    await first.dispatcher.idle()
    pause(first.dispatcher, 'ABC')
    await first.dispatcher.idle()
    const persisted = first.saved.at(-1)
    expect(persisted).toEqual(first.dispatcher.state)

    const second = setup({ state: persisted })
    second.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    second.dispatcher.resume('ABC')
    await second.dispatcher.idle()
    expect(first.launched).toEqual(['ABC/ABC-1'])
    expect(second.launched).toEqual([])

    second.dispatcher.setTasks('ABC', [task('ABC-2')])
    await second.dispatcher.idle()
    expect(second.launched).toEqual(['ABC/ABC-2'])
    expect(second.dispatcher.state.queue).toEqual(['XYZ'])
  })

  it('pauses a launch that a restart interrupted', async () => {
    const state: ChainState = {
      ...emptyChainState(),
      active: [{ project: 'ABC', current: { task: 'ABC-1', sessionId: null, since: 'x' }, paused: false, error: null }],
    }
    const { dispatcher, launched } = setup({ state })
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.idle()
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: true, current: null })
    expect(dispatcher.state.active[0]?.error).toEqual(notice('chain.interrupted', { task: 'ABC-1' }))
  })

  it('puts a new task at the head of a manual order and keeps it there', () => {
    const { dispatcher, saved } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.reorder('ABC', ['ABC-2', 'ABC-1'])
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-4'), task('ABC-3')])
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-3', 'ABC-4', 'ABC-2', 'ABC-1'])
    expect(saved.at(-1)?.orders.ABC).toEqual(['ABC-3', 'ABC-4', 'ABC-2', 'ABC-1'])
  })

  it('keeps the manual order and the skips across new task ids once its tasks are renamed (BTN-1074)', () => {
    const { dispatcher, saved } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3'), task('ABC-4')])
    dispatcher.reorder('ABC', ['ABC-3', 'ABC-1', 'ABC-4', 'ABC-2'])
    dispatcher.skip('ABC', 'ABC-4')
    const before = dispatcher.orders().ABC?.order

    dispatcher.rename('ABC', new Map([['ABC-1', 'GH-11'], ['ABC-2', 'GH-12'], ['ABC-3', 'GH-13'], ['ABC-4', 'GH-14']]))
    expect(saved.at(-1)).toMatchObject({ orders: { ABC: ['GH-13', 'GH-11', 'GH-14', 'GH-12'] }, skipped: { ABC: ['GH-14'] } })
    dispatcher.setTasks('ABC', [task('GH-12'), task('GH-11'), task('GH-14'), task('GH-13')])
    expect(before).toEqual(['ABC-3', 'ABC-1', 'ABC-4', 'ABC-2'])
    expect(dispatcher.orders().ABC?.order).toEqual(['GH-13', 'GH-11', 'GH-14', 'GH-12'])
    expect(dispatcher.state.skipped.ABC).toEqual(['GH-14'])
  })

  it('keeps the computed order across new task ids that lose the priority and the numbers behind it (BTN-1195)', () => {
    const { dispatcher, saved } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), { ...task('ABC-2'), priority: 'high' }, task('ABC-3')])
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-2', 'ABC-1', 'ABC-3'])

    dispatcher.rename('ABC', new Map([['ABC-1', 'GH-12'], ['ABC-2', 'GH-13'], ['ABC-3', 'GH-11']]))
    expect(saved.at(-1)?.orders.ABC).toEqual(['GH-13', 'GH-12', 'GH-11'])
    dispatcher.setTasks('ABC', [task('GH-11'), task('GH-12'), task('GH-13')])
    expect(dispatcher.orders().ABC?.order).toEqual(['GH-13', 'GH-12', 'GH-11'])
  })

  it('ranks the backlog with the chain on a rename: a backlog task the new tracker puts into the chain is not new (BTN-1199)', () => {
    const { dispatcher, saved } = setup()
    const v1 = { label: 'v1', targetDate: null }
    const parked = task('ABC-1', backlog)
    dispatcher.setTasks('ABC', [parked, { ...task('ABC-2'), milestone: v1 }, task('ABC-3')])
    expect(dispatcher.orders().ABC?.backlog).toEqual(['ABC-1'])

    dispatcher.rename('ABC', new Map([['ABC-1', 'GH-1'], ['ABC-2', 'GH-2'], ['ABC-3', 'GH-3']]))
    expect(saved.at(-1)?.orders.ABC).toEqual(['GH-2', 'GH-1', 'GH-3'])
    dispatcher.setTasks('ABC', [task('GH-1'), { ...task('GH-2'), milestone: v1 }, task('GH-3')])
    expect(dispatcher.orders().ABC?.order).toEqual(['GH-2', 'GH-1', 'GH-3'])
  })

  it('puts the backlog after a manual order on a rename, not at its head (BTN-1199)', () => {
    const { dispatcher, saved } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1', backlog), task('ABC-2'), task('ABC-3')])
    dispatcher.reorder('ABC', ['ABC-3', 'ABC-2'])

    dispatcher.rename('ABC', new Map([['ABC-1', 'GH-1'], ['ABC-2', 'GH-2'], ['ABC-3', 'GH-3']]))
    expect(saved.at(-1)?.orders.ABC).toEqual(['GH-3', 'GH-2', 'GH-1'])
    dispatcher.setTasks('ABC', [task('GH-1'), task('GH-2'), task('GH-3')])
    expect(dispatcher.orders().ABC?.order).toEqual(['GH-3', 'GH-2', 'GH-1'])
  })

  it('drops a backlog task from the saved order once the new tracker keeps it out of the chain (BTN-1199)', () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1', backlog), task('ABC-2'), task('ABC-3')])
    dispatcher.rename('ABC', new Map([['ABC-1', 'GH-1'], ['ABC-2', 'GH-2'], ['ABC-3', 'GH-3']]))
    dispatcher.setTasks('ABC', [task('GH-1', backlog), task('GH-2'), task('GH-3')])
    expect(dispatcher.orders().ABC?.order).toEqual(['GH-2', 'GH-3'])
    expect(dispatcher.state.orders.ABC).toEqual(['GH-2', 'GH-3'])
  })

  it('saves no order on a rename when the chain has none to keep', () => {
    const { dispatcher } = setup()
    dispatcher.rename('ABC', new Map([['ABC-1', 'GH-11']]))
    expect(dispatcher.state.orders.ABC).toBeUndefined()
  })

  it('puts a new task right after the running one', async () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.reorder('ABC', ['ABC-2', 'ABC-1'])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2', active), task('ABC-3')])
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-2', 'ABC-3', 'ABC-1'])
  })

  it('puts a new task behind the more urgent ones of a manual order', () => {
    const { dispatcher } = setup()
    const urgent = (id: string): Task =>({ ...task(id), priority: 'urgent' })
    dispatcher.setTasks('ABC', [urgent('ABC-1'), task('ABC-2'), urgent('ABC-3')])
    dispatcher.reorder('ABC', ['ABC-3', 'ABC-1', 'ABC-2'])
    dispatcher.setTasks('ABC', [urgent('ABC-1'), task('ABC-2'), urgent('ABC-3'), { ...task('ABC-4'), priority: 'high' }])
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-3', 'ABC-1', 'ABC-4', 'ABC-2'])
  })

  it('puts a new blocked task right after its last blocker', () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
    dispatcher.reorder('ABC', ['ABC-3', 'ABC-1', 'ABC-2'])
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3'), task('ABC-4', todo, 'ABC-3', 'ABC-1')])
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-3', 'ABC-1', 'ABC-4', 'ABC-2'])
  })

  it('treats a reopened task as new', () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
    dispatcher.reorder('ABC', ['ABC-1', 'ABC-2', 'ABC-3'])
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3', done)])
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-3', 'ABC-1', 'ABC-2'])
  })

  it('keeps ordering by number until the order is changed by hand', () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [task('ABC-2'), task('ABC-3')])
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-1', 'ABC-2', 'ABC-3'])
    expect(dispatcher.state.orders.ABC).toBeUndefined()
  })

  it('keeps the running task first and refuses to move anything above it', async () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.state.orders.ABC = ['ABC-3', 'ABC-1', 'ABC-2']
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-1', 'ABC-3', 'ABC-2'])
    expect(() => dispatcher.reorder('ABC', ['ABC-2', 'ABC-1', 'ABC-3'])).toThrow('ABC-1 is running and stays first')
    dispatcher.reorder('ABC', ['ABC-1', 'ABC-2', 'ABC-3'])
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-1', 'ABC-2', 'ABC-3'])
  })

  it('puts a task postponed on a backlog blocker below the running one and takes a new order after it', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-1', todo, 'ABC-9'), task('ABC-2'), task('ABC-3'), task('ABC-9', backlog)])
    await dispatcher.idle()

    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-2', 'ABC-1', 'ABC-3'])
    dispatcher.reorder('ABC', ['ABC-2', 'ABC-3', 'ABC-1'])
    expect(dispatcher.orders().ABC?.order).toEqual(['ABC-2', 'ABC-3', 'ABC-1'])
  })

  it('takes an order with only held tasks above the running one', async () => {
    const { dispatcher } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1', todo, 'ABC-9'), task('ABC-2'), task('ABC-3'), task('ABC-9', backlog)])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.reorder('ABC', ['ABC-1', 'ABC-2', 'ABC-3'])
    expect(dispatcher.state.orders.ABC).toEqual(['ABC-1', 'ABC-2', 'ABC-3'])
    expect(() => dispatcher.reorder('ABC', ['ABC-1', 'ABC-3', 'ABC-2'])).toThrow('ABC-2 is running and stays first')
    expect(() => dispatcher.reorder('ABC', ['ABC-1', 'ABC-3'])).toThrow('ABC-2 is running and stays first')
  })
})
