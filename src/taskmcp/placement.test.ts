import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { builtinSource } from '../builtin/source.js'
import { BuiltinStore } from '../builtin/store.js'
import { DEFAULT_RULES, type ChainRules } from '../chain/rules.js'
import { poolMachines } from '../service/task-place.js'
import { plainRun } from '../sessions/launch.js'
import type { TaskRun } from '../sessions/runs.js'
import { openDatabase } from '../storage/database.js'
import { trackerOf, type Tracker } from '../tracker/source.js'
import { TasksTools, type TasksScope } from './calls.js'
import type { PoolMachine } from './run-machines.js'

const ABC = '11111111-1111-4111-8111-111111111111'
const READER = { id: ABC, project: ABC, prefix: 'ABC' }
const CHAIN: TasksScope = { project: ABC, task: 'ABC-1' }
const WINDOWS: PoolMachine = { id: 'm1', name: 'Workstation', system: 'windows' }
const LINUX: PoolMachine = { id: 'm2', name: 'home-server', system: 'linux' }
const NO_MAC = "no macOS machine in the project's pool"

let db: PGlite
let store: BuiltinStore
let tracker: Tracker
let tools: TasksTools
let pool: PoolMachine[]
let rules: ChainRules
let runs: Map<string, TaskRun>

const call = (name: string, args: Record<string, unknown>) => tools.call(name, args, CHAIN)
const create = (...tasks: Record<string, unknown>[]) => call('tasks_create', { tasks })
const statusOf = async (id: string) => (await tracker.tasks([id]))[0]!.status.name

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 120_000)
afterAll(() => db.close())
beforeEach(async () => {
  await db.exec('truncate builtin_history, builtin_tasks, builtin_counters, builtin_labels, builtin_milestones, builtin_components, builtin_task_labels, builtin_relations, builtin_comments, builtin_files, task_retries')
  tracker = trackerOf(builtinSource(db, { [ABC]: { key: 'ABC' } }, mkdtempSync(join(tmpdir(), 'ek-placement-'))))
  store = new BuiltinStore(db)
  pool = [WINDOWS, LINUX]
  rules = DEFAULT_RULES
  runs = new Map()
  tools = new TasksTools({
    db,
    run: async (_reader, work) => work(tracker),
    readers: () => [READER],
    readerOfPrefix: (prefix) => (prefix === 'ABC' ? READER : null),
    rulesOf: () => rules,
    sessionComponents: () => true,
    poolMachines: () => pool,
    modelOf: () => 'Claude | opus',
    runOf: (_project, task) => runs.get(task),
    setRun: (_project, task, run) => void (run === null ? runs.delete(task) : runs.set(task, run)),
    runSettings: () => plainRun('claude', 'main'),
    refresh: async () => {},
    attachmentLimit: () => 1024,
    editedOf: () => undefined,
  })
  await store.create({ project: ABC, title: 'First' })
  await store.saveComponent(ABC, null, { name: 'Desktop macOS', description: 'The app for a Mac', machines: ['os:macos'] })
  await store.saveComponent(ABC, null, { name: 'Server Linux', description: 'The service on Linux', machines: ['os:linux'] })
  await store.saveComponent(ABC, null, { name: 'Server', description: 'The service' })
})

describe('a component much like an existing one (BTN-2608)', () => {
  it.each(['Linux Server', 'Server (Linux)', 'server-linux'])('is not made: %s', async (name) => {
    await expect(call('tasks_create', { tasks: [{ title: 'A', component: name }], newComponent: { name, description: 'x' } })).rejects.toThrow(
      `the project has the component "Server Linux" already: name it in "component" instead of "${name}"`,
    )
    expect((await store.components(ABC)).map((each) => each.name)).toEqual(['Desktop macOS', 'Server', 'Server Linux'])
  })
})

describe('a new task no machine of the project fits (BTN-2608)', () => {
  const moved = `${NO_MAC}: put in Backlog, a person moves it on once there is one`

  it.each([
    ['its own machines', { run: { machines: ['macOS'] } }],
    ["its component's", { component: 'Desktop macOS' }],
  ])('goes to the backlog by %s, and the answer names the system', async (_by, fields) => {
    const answer = await create({ title: 'A', ...fields })
    expect(answer).toContain('ABC-2 · Backlog · ')
    expect(answer).toContain(moved)
    expect(await statusOf('ABC-2')).toBe('Backlog')
  })

  it('goes there by the machines of the component the call makes', async () => {
    const newComponent = { name: 'Menu bar', description: 'x', machines: ['macOS'] }
    expect(await call('tasks_create', { tasks: [{ title: 'A', component: 'Menu bar' }], newComponent })).toContain(moved)
    expect(await statusOf('ABC-2')).toBe('Backlog')
  })

  it('keeps a status that was named, with a warning', async () => {
    const answer = await create({ title: 'A', component: 'Desktop macOS', status: 'Todo' })
    expect(answer).toContain(`warning: ${NO_MAC}: the task waits for one`)
    expect(await statusOf('ABC-2')).toBe('Todo')
  })

  it('stays where the task itself says any machine over its component', async () => {
    const answer = await create({ title: 'A', component: 'Desktop macOS', run: { machines: ['any'] } })
    expect(answer).not.toContain(NO_MAC)
    expect(await statusOf('ABC-2')).toBe('Todo')
  })

  it('keeps the default where the chain takes every status before it', async () => {
    rules = { ...DEFAULT_RULES, active: ['Backlog', 'Todo', 'In Progress'] }
    const answer = await create({ title: 'A', component: 'Desktop macOS' })
    expect(answer).toContain(`warning: ${NO_MAC}: the task waits for one (no status before the chain here: it has the default one)`)
    expect(await statusOf('ABC-2')).toBe('Todo')
  })

  it('a machine turned off or out of the link is still one of the project', async () => {
    const network = {
      listedOf: () => ['own', 'mac'],
      poolOf: () => [],
      live: () => ['own', 'mac'],
      names: () => ({ own: 'Workstation', mac: 'Laptop' }),
      kinds: () => ({ mac: { platform: 'darwin' } }),
    }
    pool = poolMachines({ machineLink: { network, own: () => 'own' } } as never, ABC)
    const answer = await create({ title: 'A', component: 'Desktop macOS' })
    expect(answer).not.toContain(NO_MAC)
    expect(await statusOf('ABC-2')).toBe('Todo')
  })

  it('does nothing while the pool is not known', async () => {
    pool = []
    expect(await create({ title: 'A', component: 'Desktop macOS' })).not.toContain('machine')
    expect(await statusOf('ABC-2')).toBe('Todo')
  })

  it('only warns while the system of some machine is not known', async () => {
    pool = [WINDOWS, { id: 'm3', name: 'Laptop' }]
    expect(await create({ title: 'A', component: 'Desktop macOS' })).toContain(`warning: ${NO_MAC}: the task waits for one`)
    expect(await statusOf('ABC-2')).toBe('Todo')
  })
})

describe('an update of a task no machine of the project fits (BTN-2608)', () => {
  const warning = `warning: ${NO_MAC}: the task waits for one`

  it("warns of the component's machines and leaves the status", async () => {
    expect(await call('task_update', { key: 'ABC-1', component: 'Desktop macOS' })).toBe(`ABC-1: component → Desktop macOS; ${warning}`)
    expect(await statusOf('ABC-1')).toBe('Todo')
    expect(await call('task_update', { key: 'ABC-1', component: 'Desktop macOS' })).toBe('ABC-1: already so')
  })

  it("warns when the task is left to its component's machines", async () => {
    await call('task_update', { key: 'ABC-1', component: 'Desktop macOS', run: { machines: ['Linux'] } })
    expect(await call('task_update', { key: 'ABC-1', run: { machines: null } })).toBe(`ABC-1: run → as the project says; ${warning}`)
  })

  it("says nothing of a component's machines under the task's own", async () => {
    await call('task_update', { key: 'ABC-1', run: { machines: ['Linux'] } })
    expect(await call('task_update', { key: 'ABC-1', component: 'Desktop macOS' })).toBe('ABC-1: component → Desktop macOS')
  })
})

describe('a title that names a system (BTN-2608)', () => {
  const hint = (tasks: string) => `may go to any machine though the title names a system: ${tasks}. To keep it there: task_update(<key>, run: {machines: ["<system>"]})`

  it('ends the answer with one line of the tasks that may go anywhere', async () => {
    const answer = await create({ title: 'Tray on Linux' }, { title: 'Sign for macOS and Windows' }, { title: 'Docs' })
    expect(answer.split('\n').at(-1)).toBe(hint('ABC-2 (Linux), ABC-3 (Windows, macOS)'))
  })

  it.each([
    ['has machines of its own', { title: 'Tray on Linux', run: { machines: ['Linux'] } }],
    ['was told any machine', { title: 'Tray on Linux', run: { machines: ['any'] } }],
    ["has its component's", { title: 'Tray on Linux', component: 'Server Linux' }],
    ['names windows as a common word', { title: 'Close both windows' }],
    ['names no whole word', { title: 'A linuxbrew formula' }],
  ])('says nothing when the task %s', async (_what, task) => {
    expect(await create(task)).not.toContain('may go to any machine')
  })

  it('says nothing when every machine is of that system', async () => {
    pool = [LINUX]
    expect(await create({ title: 'Tray on Linux' })).not.toContain('may go to any machine')
  })
})

describe('the machines line (BTN-2608)', () => {
  it('names the machines of a project where they are of one system', async () => {
    pool = [LINUX]
    const answer = await tools.call('tasks_list', {}, { project: ABC, task: null })
    expect(answer.split('\n').at(-1)).toBe('machines: home-server (Linux)')
  })
})
