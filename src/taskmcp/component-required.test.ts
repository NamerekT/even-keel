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

const ABC = '11111111-1111-4111-8111-111111111111'
const DEF = '22222222-2222-4222-8222-222222222222'
/** The second tracker of the project `ABC`, one that keeps no components. */
const FEED = { id: DEF, project: ABC, prefix: 'DEF' }
const READER = { id: ABC, project: ABC, prefix: 'ABC' }
const CHAIN: TasksScope = { project: ABC, task: 'ABC-1' }
const HAND: TasksScope = { project: null, task: null }

let db: PGlite
let store: BuiltinStore
let tracker: Tracker
let tools: TasksTools
/** The project's "Sessions must choose a component". */
let required: boolean
let readers: (typeof READER)[]
/** What the second tracker reads as; `null` — the project has none. */
let second: Tracker

const noComponents = (): Tracker => ({ ...tracker, editor: { ...tracker.editor!, components: undefined } })
const unread = (): Tracker => ({ ...tracker, vocabulary: async () => Promise.reject(new Error('the tracker did not answer')) })

const call = (name: string, args: Record<string, unknown>, scope = CHAIN) => tools.call(name, args, scope)

/** The `component` of a task in the schema of `tasks_create`, and whether it is required. */
async function schema(scope = CHAIN) {
  const spec = toolSpecs(scope.project !== null, await tools.fields(scope)).find((tool) => tool.name === 'tasks_create')!
  const item = (spec.inputSchema as { properties: { tasks: { items: { required: string[]; properties: { component?: { type: unknown; description: string } } } } } }).properties.tasks.items
  return { required: item.required.includes('component'), component: item.properties.component }
}

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 120_000)
afterAll(() => db.close())
beforeEach(async () => {
  await db.exec('truncate builtin_history, builtin_tasks, builtin_counters, builtin_labels, builtin_milestones, builtin_components, builtin_task_labels, builtin_relations, builtin_comments, builtin_files, task_retries')
  tracker = trackerOf(builtinSource(db, { [ABC]: { key: 'ABC' }, [DEF]: { key: 'DEF' } }, mkdtempSync(join(tmpdir(), 'ek-component-required-'))))
  store = new BuiltinStore(db)
  required = true
  readers = [READER]
  second = noComponents()
  tools = new TasksTools({
    db,
    run: async (reader, work) => work(reader === DEF ? second : tracker),
    readers: () => readers,
    readerOfPrefix: (prefix) => (prefix === 'ABC' ? READER : prefix === 'DEF' ? FEED : null),
    rulesOf: () => DEFAULT_RULES,
    componentRequiredIn: () => (required ? [ABC] : []),
    modelOf: () => 'Claude | opus',
    runOf: () => undefined,
    setRun: () => {},
    runSettings: () => plainRun('claude', 'main'),
    refresh: async () => {},
    attachmentLimit: () => 1024,
    editedOf: () => undefined,
  })
  await store.create({ project: ABC, title: 'First' })
  await store.saveComponent(ABC, null, { name: 'Server', description: 'The service' })
})

describe('"Sessions must choose a component" (BTN-2615)', () => {
  it('asks for the component of every task of tasks_create, null among its values', async () => {
    for (const scope of [CHAIN, HAND]) {
      const { required: asked, component } = await schema(scope)
      expect(asked).toBe(true)
      expect(component!.type).toEqual(['string', 'null'])
      expect(component!.description).toContain('null — none fits')
    }
  })

  it('leaves the field optional with the switch off', async () => {
    required = false
    for (const scope of [CHAIN, HAND]) {
      const { required: asked, component } = await schema(scope)
      expect(asked).toBe(false)
      expect(component!.type).toBe('string')
    }
  })

  it.each([
    ['the list is empty', async () => void (await db.exec('delete from builtin_components'))],
    ['the tracker keeps none', async () => void (tracker = noComponents())],
    ['its vocabulary did not read', async () => void (tracker = unread())],
  ])('leaves the field optional where %s', async (_what, arrange) => {
    await arrange()
    expect((await schema()).required).toBe(false)
  })

  it('keeps the field itself when the vocabulary did not read', async () => {
    tracker = unread()
    expect((await schema()).component).toBeDefined()
  })

  it('asks where one tracker of two has components, and takes null for the other', async () => {
    readers = [READER, FEED]
    expect((await schema()).required).toBe(true)
    const answer = await call('tasks_create', { tracker: 'DEF', tasks: [{ title: 'Elsewhere', component: null }] })
    expect(answer).not.toContain('no component')
    expect((await store.list([DEF])).map((task) => task.title)).toEqual(['Elsewhere'])
  })

  it('takes null as a choice: no reminder about that task', async () => {
    const answer = await call('tasks_create', { tasks: [{ title: 'A', component: null }, { title: 'B' }, { title: 'C', component: 'Server' }] })
    expect(answer.split('\n').at(-1)).toBe('no component: ABC-3 — set the one that fits with task_update; if none fits, say so explicitly')
  })

  it('does not refuse a call without the field', async () => {
    expect(await call('tasks_create', { tasks: [{ title: 'A' }] })).toContain('no component: ABC-2')
  })
})
