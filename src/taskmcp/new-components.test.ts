import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { builtinSource } from '../builtin/source.js'
import { BuiltinStore } from '../builtin/store.js'
import { DEFAULT_RULES } from '../chain/rules.js'
import { plainRun } from '../sessions/launch.js'
import { openDatabase } from '../storage/database.js'
import { trackerOf, type Tracker } from '../tracker/source.js'
import { TasksTools, type TasksScope } from './calls.js'
import { toolSpecs } from './tools.js'
import { componentsLine, rolesLine, termsOf } from './vocabulary.js'

const ABC = '11111111-1111-4111-8111-111111111111'
const READER = { id: ABC, project: ABC, prefix: 'ABC' }
const CHAIN: TasksScope = { project: ABC, task: 'ABC-1' }
const HAND: TasksScope = { project: null, task: null }
const POOL = [
  { id: 'm1', name: 'Workstation', system: 'windows' as const },
  { id: 'm2', name: 'home-server', system: 'linux' as const },
]

let db: PGlite
let store: BuiltinStore
let tracker: Tracker
let tools: TasksTools
/** The project's "Sessions may create components". */
let allowed: boolean

const call = (name: string, args: Record<string, unknown>, scope = CHAIN) => tools.call(name, args, scope)
const refusal = (work: Promise<unknown>): Promise<string> => work.then(() => 'no refusal', (error: Error) => error.message)
const components = async () => (await store.components(ABC)).map((each) => [each.name, each.description, each.machines, each.fresh, each.total])
const tray = { name: 'Desktop app', description: 'The app for Windows: window, tray', machines: ['Windows'] }
const terms = async () => termsOf(tracker, ABC, DEFAULT_RULES, false, allowed, POOL)

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 120_000)
afterAll(() => db.close())
beforeEach(async () => {
  await db.exec('truncate builtin_history, builtin_tasks, builtin_counters, builtin_labels, builtin_milestones, builtin_components, builtin_task_labels, builtin_relations, builtin_comments, builtin_files, task_retries')
  tracker = trackerOf(builtinSource(db, { [ABC]: { key: 'ABC' } }, mkdtempSync(join(tmpdir(), 'ek-new-components-'))))
  store = new BuiltinStore(db)
  allowed = true
  tools = new TasksTools({
    db,
    run: async (_reader, work) => work(tracker),
    readers: () => [READER],
    readerOfPrefix: (prefix) => (prefix === 'ABC' ? READER : null),
    rulesOf: () => DEFAULT_RULES,
    sessionComponents: () => allowed,
    poolMachines: () => POOL,
    modelOf: () => 'Claude | opus',
    runOf: () => undefined,
    setRun: () => {},
    runSettings: () => plainRun('claude', 'main'),
    refresh: async () => {},
    attachmentLimit: () => 1024,
    editedOf: () => undefined,
  })
  await store.create({ project: ABC, title: 'First' })
  await store.saveComponent(ABC, null, { name: 'Server', description: '# The service\nroutes' })
})

describe('a component a session makes (BTN-2514)', () => {
  it('makes it with its description and machines, new until a person saves it, and remembers the task', async () => {
    const answer = await call('tasks_create', { tasks: [{ title: 'Tray', component: 'desktop app' }], newComponent: tray })
    expect(answer).toContain('component "Desktop app" made')
    expect(await components()).toEqual([
      ['Desktop app', tray.description, ['os:windows'], true, 1],
      ['Server', '# The service\nroutes', [], false, 0],
    ])
    const made = (await store.components(ABC))[0]!
    expect(made.madeFor).toBe(2)
    await store.saveComponent(ABC, made.id, { name: made.name, description: made.description })
    expect((await store.components(ABC))[0]!.fresh).toBe(false)
  })

  it('makes it for an update, and a repeat of the same call makes nothing new', async () => {
    const update = () => call('task_update', { key: 'ABC-1', component: 'Desktop app', newComponent: tray })
    expect(await update()).toBe('ABC-1: component "Desktop app" made; component → Desktop app')
    expect(await update()).toBe('ABC-1: already so')
    expect((await components())[0]).toEqual(['Desktop app', tray.description, ['os:windows'], true, 1])
  })

  it('refuses an unknown name with the list and a ready repeat of the call', async () => {
    expect(await refusal(call('tasks_create', { tasks: [{ title: 'A', component: 'Tray' }] }))).toBe(
      'task 1: there is no component "Tray". The components are:\n  Server — The service\nPick one. None fits and more tasks will come to this part of the project — repeat the call with\nnewComponent: {"name": "Tray", "description": "<one line: what belongs here>"} beside the same component',
    )
  })

  it.each([
    ['no description', { name: 'Tray', description: ' ' }, 'Tray', /the new component "Tray" needs a "description"/],
    ['no task takes it', { name: 'Tray', description: 'x' }, undefined, /the new component "Tray" is on no task of this call/],
    ['a written description is changed', { name: 'server', description: 'other' }, 'Server', /the component "Server" has a description already; only the user changes it/],
    ['machines of an existing one', { name: 'Server', description: '# The service\nroutes', machines: ['Linux'] }, 'Server', /the machines of the component "Server" are the user's/],
    ['a machine there is not', { name: 'Tray', description: 'x', machines: ['Atari'] }, 'Tray', /"Atari" is no machine of the project's pool/],
  ])('makes nothing: %s', async (_what, newComponent, component, message) => {
    const task = { title: 'A', ...(component === undefined ? {} : { component }) }
    expect(await refusal(call('tasks_create', { tasks: [task], newComponent }))).toMatch(message)
    expect(await components()).toEqual([['Server', '# The service\nroutes', [], false, 0]])
    expect(await store.list([ABC])).toHaveLength(1)
  })

  it('writes the description of a component that has none, without calling it new', async () => {
    await store.saveComponent(ABC, null, { name: 'UI', description: '' })
    const answer = await call('tasks_create', { tasks: [{ title: 'A', component: 'ui' }], newComponent: { name: 'ui', description: 'The page' } })
    expect(answer).toContain('component "UI" got its description')
    expect((await components())[1]).toEqual(['UI', 'The page', [], false, 1])
  })

  it('with the switch off only the user makes one', async () => {
    allowed = false
    expect(await refusal(call('tasks_create', { tasks: [{ title: 'A', component: 'Tray' }] }))).toBe(
      'task 1: there is no component "Tray", only the user makes one here. The components are:\n  Server — The service\nPick one of them, or send the task without one',
    )
    expect(await refusal(call('tasks_create', { tasks: [{ title: 'A', component: 'Tray' }], newComponent: { name: 'Tray', description: 'x' } }))).toMatch(/the component "Tray" was not made: only the user makes a new one here/)
    expect(await components()).toHaveLength(1)
  })

  it('says which tasks of a call got no component', async () => {
    const answer = await call('tasks_create', { tasks: [{ title: 'A' }, { title: 'B', component: 'Server' }, { title: 'C' }] })
    expect(answer.split('\n').at(-1)).toBe('no component: ABC-2, ABC-4 — set the one that fits with task_update; if none fits, say so explicitly')
  })

  it('says nothing of a missing component in a project without components', async () => {
    await db.exec('delete from builtin_components')
    expect(await call('tasks_create', { tasks: [{ title: 'A' }] })).not.toContain('no component')
  })

  it('tells the components once, apart from the chain line', async () => {
    await store.saveComponent(ABC, null, { name: 'Desktop', description: `${'x'.repeat(130)}\nmore`, machines: ['os:windows', 'm2'] })
    const line = componentsLine(await terms())!
    expect(line).toBe(
      `components, picked by what belongs there (none fits — no component, or a new one through newComponent when more tasks will come to that part):\n  Desktop — ${'x'.repeat(119)}… (machines: any Windows, home-server)\n  Server — The service`,
    )
    expect(rolesLine(await terms())).not.toContain('components:')
    expect(await call('tasks_list', { project: 'ABC' }, HAND)).toContain('ABC components, picked')
    expect(await call('tasks_list', {})).not.toContain('components, picked')
  })

  it('counts the components past 40', async () => {
    for (let number = 0; number < 41; number += 1) await store.saveComponent(ABC, null, { name: `C${String(number).padStart(2, '0')}`, description: 'x' })
    expect(componentsLine(await terms())!.split('\n').at(-1)).toBe('  2 more')
  })

  it('shows the argument only where the switch is on', async () => {
    const shown = async (scope: TasksScope) => {
      const specs = toolSpecs(scope.project !== null, await tools.fields(scope))
      return specs.filter((tool) => 'newComponent' in (tool.inputSchema.properties as object)).map((tool) => tool.name)
    }
    expect(await shown(CHAIN)).toEqual(['tasks_create', 'task_update'])
    expect(await shown(HAND)).toEqual(['tasks_create', 'task_update'])
    allowed = false
    expect(await shown(CHAIN)).toEqual([])
  })
})
