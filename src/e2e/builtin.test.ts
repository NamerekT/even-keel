import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BuiltinFiles } from '../builtin/files.js'
import { BuiltinStore } from '../builtin/store.js'
import { commitAndMerge, ends } from './agent.fixture.js'
import { FEED_ID, FEED_KEY, Harness, PROJECT_ID } from './service.fixture.js'
import { ACTIVE, BOARD_TRACKER, DONE } from './tracker.fixture.js'
import { scaled } from '../../test/slow-runner.js'

describe('the built-in tracker end to end', { timeout: scaled(120_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
  })

  afterEach(async () => {
    await run.stop()
  })

  const statusOf = async (number: number) => (await new BuiltinStore(run.service.db).get({ project: PROJECT_ID, number }))?.status.name

  it('runs two tasks filed through the page, the second after the first that blocks it, each moved and closed by the chain', async () => {
    run.project.tracker = 'builtin'
    for (const task of ['ABC-1', 'ABC-2']) run.agent.script(task, commitAndMerge(`${task}.txt`))
    await run.start()
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Blocked' })
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Blocker' })
    await run.post('builtin/relate', { task: 'ABC-2', other: 'ABC-1', kind: 'blocks' })
    await run.startChain(PROJECT_ID)

    let last: string | undefined
    await run.until(() => {
      void statusOf(1).then((status) => (last = status))
      return last === 'Done'
    }, 'ABC-1 done')

    const launches = run.agent.calls.filter((call) => call.kind === 'launch').map((call) => call.task)
    expect(launches).toEqual(['ABC-2', 'ABC-1'])
    expect(await statusOf(2)).toBe('Done')
    expect(run.git('log', '--format=%s', 'main').split('\n')).toEqual(expect.arrayContaining(['[ABC-1] Work', '[ABC-2] Work']))
  })

  it('a task whose component runs on a system no machine has waits, the chain goes on, and the component on another system lets it start (BTN-2512)', async () => {
    run.project.tracker = 'builtin'
    for (const task of ['ABC-1', 'ABC-2']) run.agent.script(task, commitAndMerge(`${task}.txt`))
    await run.start()
    const [here, elsewhere] = process.platform === 'win32' ? ['os:windows', 'os:linux'] : process.platform === 'darwin' ? ['os:macos', 'os:windows'] : ['os:linux', 'os:windows']
    const { id } = await run.answer<{ id: string }>('builtin/component', { project: PROJECT_ID, name: 'App', description: '', machines: [elsewhere] })
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Placed' })
    await run.post('builtin/edit', { task: 'ABC-1', field: 'component', from: null, to: 'App' })
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Anywhere' })
    await run.startChain(PROJECT_ID)

    const launched = () => run.agent.calls.filter((call) => call.kind === 'launch').map((call) => call.task)
    const archived = (task: string) => run.service.archive.some((each) => each.task === task)
    await run.until(() => archived('ABC-2'), 'ABC-2 archived')
    expect(launched()).toEqual(['ABC-2'])
    expect(run.service.getState().pinWaits?.[PROJECT_ID]).toEqual({ 'ABC-1': 'none' })

    await run.post('builtin/component', { project: PROJECT_ID, id, name: 'App', description: '', machines: [here] })
    await run.until(() => archived('ABC-1'), 'ABC-1 archived')
    expect(launched()).toEqual(['ABC-2', 'ABC-1'])
  })

  it('the last task of a milestone, launched through a profile since removed, stays on the page under its milestone with its priority and labels (BTN-1588)', async () => {
    run.project.tracker = 'builtin'
    run.agent.script('ABC-1', commitAndMerge('ABC-1.txt'))
    await run.start()
    await run.post('builtin/milestone', { project: PROJECT_ID, name: 'v1', date: null })
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Last of v1', milestone: 'v1', priority: 'high', labels: ['Bug'] })
    await run.startChain(PROJECT_ID)

    const shown = () => run.service.getState().tasks.find((task) => task.id === 'ABC-1')
    await run.until(() => run.service.archive.some((each) => each.task === 'ABC-1'), 'ABC-1 archived')
    // As after a move off another tracker: the launch names a profile gone, so the read no longer asks for the task by
    // its key, and the milestone has no open task left for the read to give its closed ones.
    for (const entry of run.service.launches) if (entry.task === 'ABC-1') entry.profile = 'a-profile-removed'
    await run.service.refreshProject(PROJECT_ID)
    expect(run.service.tasksByProject.get(PROJECT_ID)?.map((task) => task.id)).toEqual([])
    expect(await statusOf(1)).toBe('Done')
    expect(shown()?.status.category).toBe('Won')
    expect(shown()).toMatchObject({ milestone: { label: 'v1' }, priority: 'high', labels: ['Bug'] })
  })

  it('a blocker closed in a milestone with nothing open left reaches the page as closed, so it draws no lock (EKR-276)', async () => {
    run.project.tracker = 'builtin'
    await run.start()
    await run.post('builtin/milestone', { project: PROJECT_ID, name: 'v1', date: null })
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Closed long ago', milestone: 'v1' })
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Blocked by it' })
    await run.post('builtin/relate', { task: 'ABC-1', other: 'ABC-2', kind: 'blocks' })
    await run.post('builtin/edit', { task: 'ABC-1', field: 'status', from: (await statusOf(1))!, to: 'Done' })
    await run.service.refreshProject(PROJECT_ID)

    const state = run.service.getState()
    expect(state.tasks.map((task) => task.id)).not.toContain('ABC-1')
    expect(state.tasks.find((task) => task.id === 'ABC-2')?.blockedBy).toEqual(['ABC-1'])
    expect(state.chain.projects[PROJECT_ID]?.blockers).toMatchObject([{ id: 'ABC-1', status: { category: 'Won' } }])
  })

  it('a session splits its task through the tasks server: the chain runs the blocker, then the subtask, then closes the parent (BTN-768)', async () => {
    run.project.tracker = 'builtin'
    let created = ''
    let read = ''
    run.agent.script('ABC-1', async ({ tool }) => {
      read = await tool('tasks', 'task_read', { key: 'ABC-1', comments: true })
      created = await tool('tasks', 'tasks_create', {
        tasks: [
          { title: 'Subtask', parent: 'ABC-1', status: 'Todo' },
          { title: 'Blocker', status: 'Todo', blocks: ['#1'] },
        ],
        retry: 'split-1',
      })
      return { say: 'split into ABC-2 and ABC-3' }
    })
    for (const task of ['ABC-2', 'ABC-3']) run.agent.script(task, commitAndMerge(`${task}.txt`))
    await run.start()
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Feature' })
    await run.post('packages/server', { name: 'tasks', server: { type: 'http', url: 'http://127.0.0.1:4748/tasks' }, project: PROJECT_ID })
    await run.until(() => run.service.packages.unready(PROJECT_ID).length === 0, 'the tasks package installed')
    await run.startChain(PROJECT_ID)

    let last: string | undefined
    await run.until(() => {
      void statusOf(2).then((status) => (last = status))
      return last === 'Done'
    }, 'ABC-2 done')

    expect(created).toBe('ABC-2 · Todo (in the chain) · Subtask\nABC-3 · Todo (in the chain) · Blocker')
    const launches = run.agent.calls.filter((call) => call.kind === 'launch').map((call) => call.task)
    expect(launches).toEqual(['ABC-1', 'ABC-3', 'ABC-2'])
    // The set brings the tasks server, so with `brief` on auto only the key is in the prompt (BTN-1680).
    const prompt = run.agent.calls.find((call) => call.task === 'ABC-1')!.prompt
    expect(prompt).not.toContain('Feature')
    expect(prompt).toContain('task_read("ABC-1", comments: true)')
    expect(read).toContain('ABC-1 Feature')
    expect(await statusOf(3)).toBe('Done')
    await run.until(() => {
      void statusOf(1).then((status) => (last = status))
      return last === 'Done'
    }, 'ABC-1 closed after its subtask')
  })

  it('a task its session split and closed itself is archived with its title and shown once, among the parents (BTN-1917)', async () => {
    run.project.tracker = 'builtin'
    run.agent.script('ABC-1', async ({ tool }) => {
      await tool('tasks', 'tasks_create', { tasks: [{ title: 'Later part', parent: 'ABC-1', status: 'Backlog' }], retry: 'split-1917' })
      await tool('tasks', 'task_update', { key: 'ABC-1', status: 'Done' })
      return { say: 'split off ABC-2 and closed ABC-1' }
    })
    await run.start()
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Feature' })
    await run.post('packages/server', { name: 'tasks', server: { type: 'http', url: 'http://127.0.0.1:4748/tasks' }, project: PROJECT_ID })
    await run.until(() => run.service.packages.unready(PROJECT_ID).length === 0, 'the tasks package installed')
    await run.startChain(PROJECT_ID)

    await run.until(() => run.service.archive.some((each) => each.task === 'ABC-1'), 'ABC-1 archived')
    expect(run.service.archive.find((each) => each.task === 'ABC-1')?.title).toBe('Feature')
    await run.service.refreshProject(PROJECT_ID)
    const state = run.service.getState()
    expect(state.tasks.filter((task) => task.id === 'ABC-1')).toEqual([])
    expect(state.parents?.[PROJECT_ID]?.map((task) => [task.id, task.title])).toEqual([['ABC-1', 'Feature']])
  })

  it("a session on a feed's task comments and files its blocker in the feed, lists both trackers and is refused a link across them (BTN-892)", async () => {
    run.project.tracker = 'builtin'
    run.project.feeds = [{ id: FEED_ID, tracker: 'builtin', key: FEED_KEY }]
    const said: Record<string, string> = {}
    run.agent.script('GHI-1', async (context) => {
      const { tool } = context
      said.comment = await tool('tasks', 'task_comment', { key: 'GHI-1', text: 'Feed work done' })
      said.blocker = await tool('tasks', 'tasks_create', { tasks: [{ title: 'Feed blocker', blocks: ['GHI-1'] }], retry: 'feed-1' })
      said.list = await tool('tasks', 'tasks_list', { status: ['all'] })
      said.cross = await tool('tasks', 'tasks_create', { tasks: [{ title: 'Across', blocks: ['ABC-1'] }] }).catch((error: unknown) => (error as Error).message)
      return commitAndMerge('GHI-1.txt')(context)
    })
    run.agent.script('ABC-1', commitAndMerge('ABC-1.txt'))
    await run.start()
    const store = new BuiltinStore(run.service.db)
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Main task' })
    await store.create({ project: FEED_ID, title: 'Feed task' })
    await run.post('packages/server', { name: 'tasks', server: { type: 'http', url: 'http://127.0.0.1:4748/tasks' }, project: PROJECT_ID })
    await run.until(() => run.service.packages.unready(PROJECT_ID).length === 0, 'the tasks package installed')
    await run.startChain(PROJECT_ID)

    let last: string | undefined
    await run.until(() => {
      void store.get({ project: FEED_ID, number: 1 }).then((task) => (last = task?.status.name))
      return last === 'Done'
    }, 'GHI-1 done')

    expect(said.comment).toBe('GHI-1: comment added')
    expect((await store.comments({ project: FEED_ID, number: 1 })).map((each) => each.body)).toContain('Feed work done')
    expect(said.blocker).toBe('GHI-2 · Todo (in the chain) · Feed blocker')
    const blocker = await store.get({ project: FEED_ID, number: 2 })
    expect(blocker?.title).toBe('Feed blocker')
    expect(await store.get({ project: PROJECT_ID, number: 2 })).toBeUndefined()
    expect(said.list.split('\n')).toEqual(expect.arrayContaining([expect.stringMatching(/^ABC-1 · .* · Main task$/), expect.stringMatching(/^GHI-1 · .* · Feed task$/), expect.stringMatching(/^GHI-2 · .* · Feed blocker$/)]))
    expect(said.cross).toMatch(/links don't cross trackers/)
    expect(await store.get({ project: FEED_ID, number: 3 })).toBeUndefined()
  })

  it('copies the tasks to another tracker, switches the project there and runs them in the order saved before (BTN-1074)', async () => {
    run.project.tracker = 'builtin'
    for (const task of ['BRD-1', 'BRD-2']) run.agent.script(task, commitAndMerge(`${task}.txt`))
    await run.start()
    await run.post('builtin/create', { project: PROJECT_ID, title: 'First' })
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Second' })
    await run.until(() => run.service.dispatcher.view(PROJECT_ID).tasks.length === 2, 'both tasks read')
    await run.post('chain/order', { project: PROJECT_ID, order: ['ABC-2', 'ABC-1'] })

    run.board.keys.set(PROJECT_ID, 'BRD')
    const profile = run.service.profiles.current().profiles.find((each) => each.kind === BOARD_TRACKER)!.id
    expect((await run.refused('builtin/export/start', { project: PROJECT_ID, profile, place: '', key: 'ABC' })).code).toBe('switch.samePrefix')
    expect((await run.refused('builtin/export/switch', { project: PROJECT_ID })).code).toBe('switch.noCopy')
    await run.post('builtin/export/start', { project: PROJECT_ID, profile, place: '', key: 'BRD' })
    let checked = false
    await run.until(() => {
      void run.service.db.query<{ checked: string | null }>('select checked from tracker_exports').then(({ rows }) => (checked = rows[0]?.checked != null))
      return checked
    }, 'the copy finished and checked (BTN-1291)')
    await run.post('builtin/export/switch', { project: PROJECT_ID })
    const { rows: reports } = await run.service.db.query<{ matched: boolean }>('select matched from tracker_transfers')
    expect(reports).toEqual([{ matched: true }])
    expect(run.service.configStore.current).toMatchObject({ trackers: { [PROJECT_ID]: BOARD_TRACKER }, keys: { [PROJECT_ID]: 'BRD' } })
    expect(run.service.dispatcher.state.orders[PROJECT_ID]).toEqual(['BRD-2', 'BRD-1'])

    await run.startChain(PROJECT_ID)
    await run.until(() => run.board.status('BRD-1') === 'Done', 'BRD-1 done')
    const launches = run.agent.calls.filter((call) => call.kind === 'launch').map((call) => call.task)
    expect(launches).toEqual(['BRD-2', 'BRD-1'])
    expect(run.board.status('BRD-2')).toBe('Done')
    expect((await statusOf(1)) === 'Done').toBe(false)
  })

  // The board's copy keeps neither priority nor status: its own rules would run the tasks by number, and the former
  // backlog, new to the chain there, would go first.
  it('keeps the order the chain built when nothing was saved, the former backlog ranked by it, through a switch to a tracker without priorities (BTN-1195, BTN-1199)', async () => {
    run.project.tracker = 'builtin'
    for (const task of ['BRD-1', 'BRD-2', 'BRD-3']) run.agent.script(task, commitAndMerge(`${task}.txt`))
    await run.start()
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Minor', priority: 'low' })
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Major', priority: 'urgent' })
    await run.post('builtin/create', { project: PROJECT_ID, title: 'Someday', priority: 'medium', status: 'Backlog' })
    await run.until(() => run.service.dispatcher.view(PROJECT_ID).tasks.length === 2, 'the chain tasks read')
    expect(run.service.dispatcher.state.orders[PROJECT_ID]).toBeUndefined()

    run.board.keys.set(PROJECT_ID, 'BRD')
    const profile = run.service.profiles.current().profiles.find((each) => each.kind === BOARD_TRACKER)!.id
    await run.post('builtin/export/start', { project: PROJECT_ID, profile, place: '', key: 'BRD' })
    let checked = false
    await run.until(() => {
      void run.service.db.query<{ checked: string | null }>('select checked from tracker_exports').then(({ rows }) => (checked = rows[0]?.checked != null))
      return checked
    }, 'the copy finished and checked')
    await run.post('builtin/export/switch', { project: PROJECT_ID })
    expect(run.board.status('BRD-3')).toBe('Todo')

    await run.startChain(PROJECT_ID)
    await run.until(() => ['BRD-1', 'BRD-2', 'BRD-3'].every((task) => run.board.status(task) === 'Done'), 'the three copies done')
    const launches = run.agent.calls.filter((call) => call.kind === 'launch').map((call) => call.task)
    expect(launches).toEqual(['BRD-2', 'BRD-3', 'BRD-1'])
  })

  it('imports the tasks of the board, switches the project to the built-in tracker and runs them there (BTN-1405)', async () => {
    run.board.add('ABC-1')
    run.board.add('ABC-2', 'ABC-1')
    run.board.reply('ABC-1', 'Note from the board')
    for (const task of ['ABC-1', 'ABC-2']) run.agent.script(task, commitAndMerge(`${task}.txt`))
    await run.start()

    expect((await run.refused('builtin/import/switch', { project: PROJECT_ID })).code).toBe('import.notFinished')
    const plan = await run.answer<{ counts: { tasks: number; comments: number; blocks: number } }>('builtin/import/plan', { project: PROJECT_ID })
    expect(plan.counts).toMatchObject({ tasks: 2, comments: 1, blocks: 1 })
    await run.post('builtin/import/start', { project: PROJECT_ID, authors: [{ kind: 'user', name: 'John Doe', as: 'user' }] })
    let checked = false
    await run.until(() => {
      void run.service.db.query<{ checked: string | null }>('select checked from tracker_imports').then(({ rows }) => (checked = rows[0]?.checked != null))
      return checked
    }, 'the import finished and checked')
    expect(await run.answer('builtin/import/switch', { project: PROJECT_ID })).toEqual({ key: 'ABC', renamed: 0 })
    const { rows: reports } = await run.service.db.query<{ direction: string; matched: boolean }>('select direction, matched from tracker_transfers')
    expect(reports).toEqual([{ direction: 'import', matched: true }])
    expect(run.service.configStore.current).toMatchObject({ trackers: { [PROJECT_ID]: 'builtin' }, keys: { [PROJECT_ID]: 'ABC' } })
    const store = new BuiltinStore(run.service.db)
    expect((await store.comments({ project: PROJECT_ID, number: 1 })).map((each) => each.body)).toEqual(['Note from the board'])
    expect(run.board.status('ABC-1')).toBe('Todo')

    await run.startChain(PROJECT_ID)
    let last: string | undefined
    await run.until(() => {
      void statusOf(2).then((status) => (last = status))
      return last === 'Done'
    }, 'ABC-2 done on the built-in tracker')
    const launches = run.agent.calls.filter((call) => call.kind === 'launch').map((call) => call.task)
    expect(launches).toEqual(['ABC-1', 'ABC-2'])
    expect(await statusOf(1)).toBe('Done')
    expect(run.board.status('ABC-1')).toBe('Todo')
  })

  it('goes to another tracker and back twice: old numbers return, new tasks get the next ones, nothing doubles, every former number opens (BTN-1294)', async () => {
    interface Back { key: string; returned: number; fresh: number; stay: number; gone: string[]; numbers: { from: string; to: string }[] }
    run.project.tracker = 'builtin'
    await run.start()
    const store = new BuiltinStore(run.service.db)
    const blockersOf = async (number: number) => (await store.get({ project: PROJECT_ID, number }))?.blockedBy.map((each) => each.number)
    const said = async (number: number) => (await store.comments({ project: PROJECT_ID, number })).map((each) => each.body)
    const through = async (table: 'tracker_exports' | 'tracker_imports') => {
      let checked = false
      await run.until(() => {
        void run.service.db.query<{ checked: string | null }>(`select checked from ${table}`).then(({ rows }) => (checked = rows[0]?.checked != null))
        return checked
      }, `${table} finished and checked`)
    }
    const leave = async () => {
      const target = { project: PROJECT_ID, profile: run.service.profiles.current().profiles.find((each) => each.kind === BOARD_TRACKER)!.id, place: '', key: 'BRD' }
      const { earlier } = await run.answer<{ earlier?: number }>('builtin/export/plan', target)
      await run.post('builtin/export/start', target)
      await through('tracker_exports')
      await run.post('builtin/export/switch', { project: PROJECT_ID })
      return earlier
    }
    const comeBack = async () => {
      const { back } = await run.answer<{ back: Back }>('builtin/import/plan', { project: PROJECT_ID })
      await run.post('builtin/import/start', { project: PROJECT_ID, authors: [] })
      await through('tracker_imports')
      expect(await run.answer('builtin/import/switch', { project: PROJECT_ID })).toMatchObject({ key: 'ABC' })
      expect(run.service.configStore.current).toMatchObject({ trackers: { [PROJECT_ID]: 'builtin' }, keys: { [PROJECT_ID]: 'ABC' } })
      return back
    }

    await run.post('builtin/create', { project: PROJECT_ID, title: 'Closed before', status: 'Done' })
    for (const title of ['Parser', 'Printer', 'Lexer']) await run.post('builtin/create', { project: PROJECT_ID, title })
    await run.post('builtin/relate', { task: 'ABC-2', other: 'ABC-4', kind: 'blocks' })
    await run.post('builtin/comment', { task: 'ABC-2', text: 'Written before' })
    run.board.keys.set(PROJECT_ID, 'BRD')

    expect(await leave()).toBeUndefined()
    run.board.reply('BRD-1', 'Said on the board')
    run.board.move('BRD-1', ACTIVE)
    run.board.add('BRD-4', 'BRD-1')
    run.board.remove('BRD-2')
    expect(await comeBack()).toEqual({ key: 'ABC', returned: 2, fresh: 1, stay: 1, gone: ['ABC-3'], numbers: [{ from: 'BRD-4', to: 'ABC-5' }] })
    expect((await store.list([PROJECT_ID])).map((each) => [each.number, each.status.name])).toEqual([[1, 'Done'], [2, 'In Progress'], [3, 'Canceled'], [4, 'Todo'], [5, 'Todo']])
    expect(await blockersOf(4)).toEqual([2])
    expect(await blockersOf(5)).toEqual([2])
    expect(await said(2)).toEqual(['Written before', 'Said on the board'])
    expect(await said(3)).toEqual([expect.stringMatching(/^Deleted in /)])

    // The board still has the three copies of the first round.
    expect(await leave()).toBe(3)
    expect([...run.board.tasks.keys()]).toEqual(['BRD-1', 'BRD-3', 'BRD-4', 'BRD-5', 'BRD-6', 'BRD-7'])
    run.board.reply('BRD-5', 'Said in the second round')
    run.board.move('BRD-6', DONE)
    run.board.add('BRD-8', 'BRD-7')
    expect(await comeBack()).toEqual({ key: 'ABC', returned: 3, fresh: 1, stay: 2, gone: [], numbers: [{ from: 'BRD-8', to: 'ABC-6' }] })
    expect((await store.list([PROJECT_ID])).map((each) => [each.number, each.status.name])).toEqual([[1, 'Done'], [2, 'In Progress'], [3, 'Canceled'], [4, 'Done'], [5, 'Todo'], [6, 'Todo']])
    expect(await blockersOf(5)).toEqual([2])
    expect(await blockersOf(6)).toEqual([5])
    expect(await said(2)).toEqual(['Written before', 'Said on the board', 'Said in the second round'])
    for (const number of [4, 5, 6]) expect(await said(number)).toEqual([])

    const names = { 'BRD-1': 'ABC-2', 'BRD-3': 'ABC-4', 'BRD-4': 'ABC-5', 'BRD-5': 'ABC-2', 'BRD-7': 'ABC-5', 'BRD-8': 'ABC-6' }
    for (const [former, now] of Object.entries(names)) expect((await run.read<{ id: string }>(`tasks/${former}`))?.id).toBe(now)
    let read = ''
    run.agent.script('ABC-2', async (context) => {
      read = await context.tool('tasks', 'task_read', { key: 'BRD-4' })
      return commitAndMerge('ABC-2.txt')(context)
    })
    run.agent.script('ABC-5', commitAndMerge('ABC-5.txt'))
    run.agent.script('ABC-6', commitAndMerge('ABC-6.txt'))
    await run.post('packages/server', { name: 'tasks', server: { type: 'http', url: 'http://127.0.0.1:4748/tasks' }, project: PROJECT_ID })
    await run.until(() => run.service.packages.unready(PROJECT_ID).length === 0, 'the tasks package installed')
    await run.startChain(PROJECT_ID)
    let last: string | undefined
    await run.until(() => {
      void statusOf(6).then((status) => (last = status))
      return last === 'Done'
    }, 'ABC-6 done')
    expect(read).toMatch(/^# ABC-5 .*\n\nTodo · blocked by ABC-2 · blocks ABC-6 /)
  })

  it('switches an import past a released task: it stays released, and its Done on the built-in tracker cleans up after it (BTN-1459)', async () => {
    const released = () => run.service.dispatcher.state.released[PROJECT_ID] ?? []
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ say: 'Half of it' }))
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.agent.sessionsOf('ABC-1')[0]?.state === 'done', 'the turn of ABC-1 ended')
    await run.post('chain/stop', { project: PROJECT_ID })
    await run.until(() => released().includes('ABC-1'), 'ABC-1 released')

    await run.post('builtin/import/plan', { project: PROJECT_ID })
    await run.post('builtin/import/start', { project: PROJECT_ID, authors: [] })
    let checked = false
    await run.until(() => {
      void run.service.db.query<{ checked: string | null }>('select checked from tracker_imports').then(({ rows }) => (checked = rows[0]?.checked != null))
      return checked
    }, 'the import finished and checked')
    expect(await run.answer('builtin/import/switch', { project: PROJECT_ID })).toEqual({ key: 'ABC', renamed: 0 })
    expect(run.service.configStore.current.trackers[PROJECT_ID]).toBe('builtin')
    expect(released()).toEqual(['ABC-1'])
    expect(run.git('worktree', 'list').split('\n')).toHaveLength(2)

    const store = new BuiltinStore(run.service.db)
    const key = { project: PROJECT_ID, number: 1 }
    await store.edit(key, { field: 'status', from: (await store.get(key))!.status.name, to: 'Done' })
    await run.until(() => !released().includes('ABC-1'), 'ABC-1 cleaned up after on the built-in tracker')
    expect(run.git('worktree', 'list').split('\n')).toHaveLength(1)
    expect(run.board.status('ABC-1')).not.toBe('Done')
  })

  it("gives a session its task's attachment as a copy in its own folder, never the store's path (BTN-1538)", async () => {
    run.project.tracker = 'builtin'
    let copy: string | null = null
    run.agent.script('ABC-1', async (step) => {
      copy = await readFile(join(step.cwd, '.temp', 'task-files', 'ABC-1', 'shot.png'), 'utf8').catch(() => null)
      return commitAndMerge('ABC-1.txt')(step)
    })
    await run.start()
    await run.post('builtin/create', { project: PROJECT_ID, title: 'With a picture' })
    const file = await new BuiltinFiles(new BuiltinStore(run.service.db), run.service.attachmentsDir).add({ project: PROJECT_ID, number: 1 }, { name: 'shot.png', type: 'image/png', bytes: Buffer.from('picture') })
    await run.startChain(PROJECT_ID)
    await run.until(() => copy !== null, 'ABC-1 read its copy')

    const prompt = run.agent.calls.find((call) => call.kind === 'launch' && call.task === 'ABC-1')!.prompt
    expect(copy).toBe('picture')
    expect(prompt).toMatch(/shot\.png — .*[\\/]\.temp[\\/]task-files[\\/]ABC-1[\\/]shot\.png/)
    expect(prompt).not.toContain(join(run.service.attachmentsDir, file.sha256))
  })
})
