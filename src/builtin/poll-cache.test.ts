import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type Database, type Tx } from '../storage/database.js'
import type { TaskSource } from '../tracker/source.js'
import { builtinSource } from './source.js'
import { BuiltinStore } from './store.js'

const ABC = '11111111-1111-4111-8111-111111111111'
const XYZ = '22222222-2222-4222-8222-222222222222'
const PLACES = { [ABC]: { key: 'ABC' }, [XYZ]: { key: 'XYZ' } }
const one = { project: ABC, number: 1 }
const two = { project: ABC, number: 2 }

let db: PGlite
let store: BuiltinStore
let source: TaskSource
let fullReads: number

/** The database with the reads of task rows counted. */
function counted(inner: PGlite): Database {
  return {
    query: <R>(sql: string, params?: unknown[]) => {
      if (/from unnest\(/.test(sql)) fullReads++
      return inner.query<R>(sql, params)
    },
    exec: (sql: string) => inner.exec(sql),
    transaction: <T>(body: (tx: Tx) => Promise<T>) => inner.transaction((tx) => body(tx)),
    close: () => inner.close(),
    get closed() {
      return inner.closed
    },
  }
}

const poll = (ids = ['ABC-1', 'ABC-2']) => source.tasks(ids)
const first = async () => (await poll())[0]!

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 120_000)
afterAll(() => db.close())
beforeEach(async () => {
  await db.exec('truncate builtin_history, builtin_tasks, builtin_counters, builtin_labels, builtin_milestones, builtin_task_labels, builtin_relations, builtin_comments, builtin_files, builtin_components')
  store = new BuiltinStore(db)
  await store.create({ project: ABC, title: 'First', milestone: 'v0.3', labels: ['Spike'] })
  await store.create({ project: ABC, title: 'Second' })
  source = builtinSource(counted(db), PLACES)
  fullReads = 0
})

describe('the status poll of the built-in tracker (BTN-2808)', () => {
  it('reads the tasks once while nothing changes', async () => {
    const before = await poll()
    expect(await poll()).toEqual(before)
    expect(await poll()).toEqual(before)
    expect(fullReads).toBe(1)
  })

  it('reads only what it has not read yet', async () => {
    await poll(['ABC-1'])
    expect((await poll()).map((task) => task.id)).toEqual(['ABC-1', 'ABC-2'])
    expect((await poll(['ABC-2'])).map((task) => task.id)).toEqual(['ABC-2'])
    expect(fullReads).toBe(2)
  })

  it('does not ask again for an id of no task until something changes', async () => {
    expect(await poll(['ABC-9'])).toEqual([])
    expect(await poll(['ABC-9'])).toEqual([])
    expect(fullReads).toBe(1)
  })

  const changes: [string, () => Promise<unknown>, () => Promise<unknown>, unknown][] = [
    ['the title', () => store.edit(one, { field: 'title', from: 'First', to: 'Renamed' }), async () => (await first()).title, 'Renamed'],
    ['the status', () => store.edit(one, { field: 'status', from: 'Todo', to: 'Done' }), async () => (await first()).status.name, 'Done'],
    ['a label put on', () => store.relabel(one, { add: ['Question'], remove: [] }), async () => (await first()).labels, ['Question', 'Spike']],
    ['a label renamed', () => store.saveLabel(ABC, 'Spike', { name: 'Probe', meaning: '' }), async () => (await first()).labels, ['Probe']],
    ['a blocker', () => store.relate(two, one, 'blocks'), async () => (await first()).blockedBy, ['ABC-2']],
    ['the milestone', () => store.edit(one, { field: 'milestone', from: 'v0.3', to: null }), async () => (await first()).milestone, null],
    ['the milestone’s date', () => store.saveMilestone(ABC, 'v0.3', 1_800_000_000_000), async () => (await first()).milestone?.targetDate, 1_800_000_000_000],
    ['the component', () => store.edit(one, { field: 'component', from: null, to: 'Parser', create: true }), async () => (await first()).component, 'Parser'],
    ['the parent', () => store.edit(one, { field: 'parent', from: null, to: 2 }), async () => (await first()).parent, 'ABC-2'],
    ['a new subtask', () => store.create({ project: ABC, title: 'Child', parent: 1 }), async () => (await first()).subtasks, 1],
    ['a write past the store', () => db.query("update builtin_tasks set title = 'Imported' where number = 1"), async () => (await first()).title, 'Imported'],
    ['a deleted task', () => store.remove(two), async () => (await poll()).map((task) => task.id), ['ABC-1']],
    ['emptied tables', () => db.exec('truncate builtin_history, builtin_tasks, builtin_task_labels, builtin_relations, builtin_comments, builtin_files'), () => poll(), []],
  ]

  it.each(changes)('shows %s at the next poll', async (_name, change, read, expected) => {
    await poll()
    await change()
    expect(await read()).toEqual(expected)
  })

  it('shows a task that appears under an id it was asked for', async () => {
    expect(await poll(['XYZ-1'])).toEqual([])
    await store.create({ project: XYZ, title: 'Elsewhere' })
    expect((await poll(['XYZ-1'])).map((task) => task.title)).toEqual(['Elsewhere'])
  })
})
