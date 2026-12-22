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
const READER = { id: ABC, project: ABC, prefix: 'ABC' }
const CHAIN: TasksScope = { project: ABC, task: 'ABC-1' }
const HAND: TasksScope = { project: null, task: null }

let db: PGlite
let store: BuiltinStore
let tracker: Tracker
let tools: TasksTools
/** The project's "Sessions may create labels". */
let allowed: boolean

const call = (name: string, args: Record<string, unknown>, scope = CHAIN) => tools.call(name, args, scope)
const refusal = (work: Promise<unknown>): Promise<string> => work.then(() => 'no refusal', (error: Error) => error.message)
const labels = async () => (await store.labelList(ABC)).filter((each) => !each.builtin).map((each) => [each.name, each.meaning, each.fresh, each.total])
const spike = { name: 'Spike', meaning: 'a question answered by trying it out' }

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 120_000)
afterAll(() => db.close())
beforeEach(async () => {
  await db.exec('truncate builtin_history, builtin_tasks, builtin_counters, builtin_labels, builtin_milestones, builtin_components, builtin_task_labels, builtin_relations, builtin_comments, builtin_files, task_retries')
  tracker = trackerOf(builtinSource(db, { [ABC]: { key: 'ABC' } }, mkdtempSync(join(tmpdir(), 'ek-new-labels-'))))
  store = new BuiltinStore(db)
  allowed = true
  tools = new TasksTools({
    db,
    run: async (_reader, work) => work(tracker),
    readers: () => [READER],
    readerOfPrefix: (prefix) => (prefix === 'ABC' ? READER : null),
    rulesOf: () => DEFAULT_RULES,
    sessionLabels: () => allowed,
    modelOf: () => 'Claude | opus',
    runOf: () => undefined,
    setRun: () => {},
    runSettings: () => plainRun('claude', 'main'),
    refresh: async () => {},
    attachmentLimit: () => 1024,
    editedOf: () => undefined,
  })
  await store.create({ project: ABC, title: 'First' })
  await store.saveLabel(ABC, null, { name: 'Docs', meaning: 'only the documents change' })
})

describe('a label a session makes (BTN-2279)', () => {
  it('refuses an unknown label with the meanings of the others and says how to make it', async () => {
    const text = await refusal(call('tasks_create', { tasks: [{ title: 'Try', labels: ['Spike'] }] }))
    expect(text).toMatch(/^there is no label "Spike"; the labels are: Question — .+; Bug — .+; Docs — only the documents change\. Pick one/)
    expect(text).toContain('repeat the call with newLabels: [{"name": "Spike", "meaning": "<one short phrase, when to put it>"}]')
    expect(await store.list([ABC])).toHaveLength(1)
  })

  it('makes the label with its meaning, new until a person saves it, for tasks of a batch and of an update', async () => {
    await call('tasks_create', { tasks: [{ title: 'Try', labels: ['spike', 'Docs'] }, { title: 'Again', labels: ['Spike'] }], newLabels: [spike] })
    expect(await labels()).toEqual([['Docs', 'only the documents change', false, 1], ['Spike', spike.meaning, true, 2]])
    expect(await call('task_update', { key: 'ABC-1', labels: { add: ['Check'] }, newLabels: [{ name: 'Check', meaning: 'look at it on a live bench' }] })).toBe('ABC-1: labels +Check')
    expect((await labels())[0]).toEqual(['Check', 'look at it on a live bench', true, 1])
    await store.saveLabel(ABC, 'Spike', spike)
    expect((await labels()).at(-1)).toEqual(['Spike', spike.meaning, false, 2])
  })

  it('takes a label there is, whatever its case, as it is', async () => {
    await call('tasks_create', { tasks: [{ title: 'Text', labels: ['DOCS', 'bug'] }], newLabels: [{ name: 'docs', meaning: 'another one' }, { name: 'BUG', meaning: 'another one' }] })
    expect(await labels()).toEqual([['Docs', 'only the documents change', false, 1]])
    expect((await store.get({ project: ABC, number: 2 }))!.labels).toEqual(['Bug', 'Docs'])
  })

  it.each([
    ['no meaning', [{ name: 'Spike', meaning: '  ' }], /the new label "Spike" needs a "meaning"/],
    ['a long meaning', [{ name: 'Spike', meaning: 'x'.repeat(121) }], /at most 120 characters/],
    ['no task takes it', [spike, { name: 'Other', meaning: 'something else' }], /the new label "Other" is on no task of this call/],
  ])('makes nothing when a new label is wrong: %s', async (_what, newLabels, message) => {
    expect(await refusal(call('tasks_create', { tasks: [{ title: 'Try', labels: ['Spike'] }], newLabels }))).toMatch(message)
    expect(await refusal(call('task_update', { key: 'ABC-1', labels: { add: ['Spike'] }, newLabels }))).toMatch(message)
    expect(await labels()).toEqual([['Docs', 'only the documents change', false, 0]])
    expect(await store.list([ABC])).toHaveLength(1)
  })

  it('a refused batch makes no label', async () => {
    expect(await refusal(call('tasks_create', { tasks: [{ title: 'Try', labels: ['Spike'], milestone: 'v9' }], newLabels: [spike] }))).toMatch(/no milestone "v9"/)
    expect(await labels()).toHaveLength(1)
  })

  it('with the switch off only the user makes a label; one there is already still goes', async () => {
    allowed = false
    expect(await refusal(call('tasks_create', { tasks: [{ title: 'Try', labels: ['Spike'] }] }))).toMatch(/Docs — only the documents change\. Only the user makes a new one/)
    expect(await refusal(call('tasks_create', { tasks: [{ title: 'Try', labels: ['Spike'] }], newLabels: [spike] }))).toMatch(/the label "Spike" was not made: only the user makes a new one here/)
    expect(await labels()).toHaveLength(1)
    await call('task_update', { key: 'ABC-1', labels: { add: ['Docs'] }, newLabels: [{ name: 'Docs', meaning: 'x' }] })
    expect((await labels())[0]).toEqual(['Docs', 'only the documents change', false, 1])
  })

  it('on a tracker whose labels only a person makes the switch gives nothing', async () => {
    delete tracker.editor!.createLabel
    expect(await refusal(call('task_update', { key: 'ABC-1', labels: { add: ['Spike'] } }))).toMatch(/Only the user makes a new one/)
    expect((await tools.fields(CHAIN)).newLabels).toBe(false)
  })

  it('shows the argument only where the switch is on', async () => {
    const shown = async (scope: TasksScope) => {
      const specs = toolSpecs(scope.project !== null, await tools.fields(scope))
      return specs.filter((tool) => 'newLabels' in (tool.inputSchema.properties as object)).map((tool) => tool.name)
    }
    expect(await shown(CHAIN)).toEqual(['tasks_create', 'task_update'])
    expect(await shown(HAND)).toEqual(['tasks_create', 'task_update'])
    allowed = false
    expect(await shown(CHAIN)).toEqual([])
    expect(await shown(HAND)).toEqual([])
  })

  it('a hand session reads the labels under its list, a chain session has them in its prompt', async () => {
    expect((await call('tasks_list', { project: 'ABC' }, HAND)).split('\n').at(-1)).toMatch(/^ABC labels, picked by their meaning \(.*\): Question — .*; Docs — only the documents change$/)
    expect(await call('tasks_list', {})).toBe('ABC-1 · Todo · First')
    tracker.vocabulary = async () => Promise.reject(new Error('down'))
    expect(await call('tasks_list', { project: 'ABC' }, HAND)).toBe('ABC-1 · Todo · First')
  })
})
