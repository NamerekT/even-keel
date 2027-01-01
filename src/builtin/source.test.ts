import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { NoticeError } from '../notice/notice.js'
import { openDatabase } from '../storage/database.js'
import type { TaskSource } from '../tracker/source.js'
import { BuiltinFiles } from './files.js'
import { builtinSource } from './source.js'
import { BuiltinStore } from './store.js'

const ABC = '11111111-1111-4111-8111-111111111111'
const SECOND_ABC = '66666666-6666-4666-8666-666666666666'
const XYZ = '22222222-2222-4222-8222-222222222222'
const PLACES = { [ABC]: { key: 'ABC' }, [SECOND_ABC]: { key: 'ABC' }, [XYZ]: { key: 'XYZ' } }
const open = (status: { category: string }) => status.category !== 'Won' && status.category !== 'Lost'

let db: PGlite
let source: TaskSource
let store: BuiltinStore

const notice = async (work: Promise<unknown>) => {
  try {
    await work
  } catch (error) {
    return error instanceof NoticeError ? error.notice.code : error
  }
  throw new Error('no failure')
}

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 120_000)
afterAll(() => db.close())
beforeEach(async () => {
  await db.exec('truncate builtin_history, builtin_tasks, builtin_counters, builtin_labels, builtin_milestones, builtin_task_labels, builtin_relations, builtin_comments, builtin_files, builtin_components')
  source = builtinSource(db, PLACES)
  store = new BuiltinStore(db)
})

describe('the built-in tracker as a task source', () => {
  it('gives the open tasks and the closed ones of an open milestone, with blockers from another project', async () => {
    const first = await source.create!({ project: ABC, title: 'First', description: '', priority: 'high', milestoneOf: null })
    await store.edit({ project: ABC, number: 1 }, { field: 'milestone', from: null, to: 'v0.3' })
    await store.create({ project: ABC, title: 'Second', milestone: 'v0.3' })
    await store.create({ project: ABC, title: 'Old', status: 'Done', milestone: 'v0.2' })
    await store.create({ project: XYZ, title: 'Elsewhere' })
    await store.relate({ project: XYZ, number: 1 }, { project: ABC, number: 2 }, 'blocks')
    await source.complete(first)
    const { tasks, statuses } = await source.chainTasks(ABC, open)
    expect(tasks.map((task) => [task.id, task.status.name, task.blockedBy])).toEqual([
      ['ABC-2', 'Todo', ['XYZ-1']],
      ['ABC-1', 'Done', []],
    ])
    expect(statuses).toContain('In Review')
  })

  it('signs a comment of the page as the person and one of its own as Even Keel (BTN-2431)', async () => {
    const id = await source.create!({ project: ABC, title: 'First', description: '', priority: 'none', milestoneOf: null })
    await source.comment!(id, 'Asked')
    await source.asPerson!().comment!(id, 'Answered')
    expect((await source.card!(id)).comments.map((each) => [each.text, each.journal?.by])).toEqual([['Asked', 'service'], ['Answered', 'person']])
  })

  it('searches among the given tasks before it counts its limit (BTN-2348)', async () => {
    for (let number = 1; number <= 25; number++) await store.create({ project: ABC, title: `Login ${number}` })
    await store.create({ project: ABC, title: 'Spinner', description: 'the login form' })
    const found = await source.search!(ABC, 'login', 20, true, ['ABC-24', 'ABC-26', 'XYZ-1'])
    expect(found.map((task) => [task.id, task.description])).toEqual([['ABC-24', ''], ['ABC-26', 'the login form']])
  })

  it('numbers a task past the other projects of its key and finds it by its id', async () => {
    expect(await source.create!({ project: ABC, title: 'One', description: '', priority: 'none', milestoneOf: null })).toBe('ABC-1')
    expect(await source.create!({ project: SECOND_ABC, title: 'Two', description: 'text', priority: 'none', milestoneOf: null })).toBe('ABC-2')
    expect(await source.brief('ABC-2')).toEqual({ title: 'Two', description: 'text' })
    expect((await source.tasks(['ABC-1', 'ABC-2', 'ABC-9'])).map((task) => task.title)).toEqual(['One', 'Two'])
    expect(await notice(source.brief('ABC-9'))).toBe('builtin.noTask')
    expect(await notice(source.create!({ project: 'unknown', title: 'x', description: '', priority: 'none', milestoneOf: null }))).toBe('builtin.noProject')
  })

  it('reads a list of tasks at once in the list\'s order, the first project of a shared key first, as each read alone (BTN-1473)', async () => {
    await store.create({ project: ABC, title: 'One', labels: ['b', 'A'], milestone: 'v1', estimate: 90 })
    await store.create({ project: SECOND_ABC, title: 'Shadow', number: 1 })
    await store.create({ project: SECOND_ABC, title: 'Parent', number: 4 })
    await store.create({ project: SECOND_ABC, title: 'Five', number: 5, parent: 4, labels: ['x'] })
    await store.create({ project: XYZ, title: 'Elsewhere' })
    await store.relate({ project: XYZ, number: 1 }, { project: ABC, number: 1 }, 'blocks')
    await store.relate({ project: SECOND_ABC, number: 5 }, { project: ABC, number: 1 }, 'blocks')
    await store.relate({ project: XYZ, number: 1 }, { project: SECOND_ABC, number: 5 }, 'relates')
    const all = [...(await source.chainTasks(ABC, () => true)).tasks, ...(await source.chainTasks(SECOND_ABC, () => true)).tasks, ...(await source.chainTasks(XYZ, () => true)).tasks]
    const alone = (id: string) => all.find((task) => task.id === id)
    const list = ['XYZ-1', 'ABC-5', 'ABC-9', 'nonsense', 'ABC-1', 'ABC-4', 'ABC-5']
    const found = await source.tasks(list)
    expect(found).toEqual(['XYZ-1', 'ABC-5', 'ABC-1', 'ABC-4', 'ABC-5'].map(alone))
    expect(found.map((task) => task.title)).toEqual(['Elsewhere', 'Five', 'One', 'Parent', 'Five'])
    expect(found[2]).toMatchObject({ labels: ['A', 'b'], blockedBy: ['XYZ-1', 'ABC-5'], milestone: { label: 'v1' }, estimate: 1.5 })
    expect(found[1]).toMatchObject({ parent: 'ABC-4', labels: ['x'] })
    expect(found[3]?.subtasks).toBe(1)
    expect(await source.tasks([])).toEqual([])
    let queries = 0
    const counted = new Proxy(db, {
      get: (target, prop) => (prop === 'query' ? (...args: Parameters<PGlite['query']>) => (queries++, target.query(...args)) : Reflect.get(target, prop, target)),
    })
    expect(await builtinSource(counted, PLACES).tasks(list)).toEqual(found)
    // The change mark, then the tasks, their labels and their links.
    expect(queries).toBe(4)
  })

  it('gives the chain a task\'s component by name, none for a task without one (BTN-1288)', async () => {
    await store.saveComponent(ABC, null, { name: 'Server', description: '' })
    await store.create({ project: ABC, title: 'With', component: 'server' })
    await store.create({ project: ABC, title: 'Without' })
    const { tasks } = await source.chainTasks(ABC, open)
    expect(tasks.map((task) => [task.id, task.component])).toEqual([
      ['ABC-1', 'Server'],
      ['ABC-2', undefined],
    ])
    expect('component' in tasks[1]!).toBe(false)
  })

  it('puts a new task into the milestone of another task', async () => {
    await store.create({ project: XYZ, title: 'Source', milestone: 'v1' })
    const id = await source.create!({ project: ABC, title: 'Follow-up', description: '', priority: 'none', milestoneOf: 'XYZ-1' })
    expect((await source.tasks([id]))[0]?.milestone?.label).toBe('v1')
    expect(await source.setMilestone!(id, 'XYZ-1')).toBe(false)
  })

  it('moves a task to Todo and back only from the statuses each takes, and completes it only once', async () => {
    await store.create({ project: ABC, title: 'Idea', status: 'Backlog' })
    expect(await source.unready!('ABC-1')).toBeNull()
    expect((await source.ready!('ABC-1'))?.name).toBe('Todo')
    expect(await source.ready!('ABC-1')).toBeNull()
    expect((await source.moveTo!('ABC-1', 'in progress'))?.name).toBe('In Progress')
    expect((await source.unready!('ABC-1'))?.name).toBe('Backlog')
    expect(await notice(source.complete('ABC-1', 'Canceled'))).toBe('tracker.completeRefused')
    expect(await source.complete('ABC-1')).toBe(true)
    expect(await source.complete('ABC-1')).toBe(false)
  })

  it('keeps the comments as the task\'s journal: who wrote each, the agent\'s model, no reply read from it', async () => {
    await store.create({ project: ABC, title: 'Asked' })
    const asked = await source.comment!('ABC-1', 'QUESTION: which one?')
    await store.comment({ project: ABC, number: 1 }, 'person', 'The second.', 'Claude | opus')
    await store.comment({ project: ABC, number: 1 }, 'agent', 'Taken.', 'Claude | opus')
    expect(source.journal).toBe(true)
    expect(source.commentsAfter).toBeUndefined()
    const card = await source.card!('ABC-1')
    expect(card.comments.map((each) => [each.author, each.text, each.journal])).toEqual([
      ['Even Keel', 'QUESTION: which one?', { id: asked, by: 'service', model: null }],
      [null, 'The second.', { id: expect.any(String), by: 'person', model: null }],
      ['Agent', 'Taken.', { id: expect.any(String), by: 'agent', model: 'Claude | opus' }],
    ])
  })

  it('gives a parent its children and a milestone its tasks with their last comment', async () => {
    await store.create({ project: ABC, title: 'Parent', milestone: 'v0.3' })
    await store.create({ project: ABC, title: 'Child', parent: 1, milestone: 'v0.3' })
    await store.comment({ project: ABC, number: 2 }, 'agent', 'Done: child.')
    expect((await source.children!('ABC-1')).map((task) => [task.id, task.parent])).toEqual([['ABC-2', 'ABC-1']])
    expect((await source.milestoneTasks!(ABC, 'V0.3')).map((task) => [task.id, task.lastComment])).toEqual([
      ['ABC-1', null],
      ['ABC-2', 'Done: child.'],
    ])
    const { labels } = await source.vocabulary!(ABC)
    expect(labels).toEqual(['Question', 'Bug'])
    await store.relabel({ project: ABC, number: 1 }, { add: ['Manual'], remove: [] })
    expect((await source.vocabulary!(ABC)).labels).toEqual(['Question', 'Bug', 'Manual'])
    expect((await source.card!('ABC-1'))?.edit?.labels.find((label) => label.name === 'Manual')).toEqual({ name: 'Manual', builtin: false })
  })

  it('keeps Rework as a label of the project where its tasks already carry it (BTN-2278)', async () => {
    await store.create({ project: ABC, title: 'Redo the parser', labels: ['Rework'] })
    const old = { project: ABC, number: 1 }
    expect((await source.vocabulary!(ABC)).labels).toEqual(['Question', 'Bug', 'Rework'])
    const card = await source.card!('ABC-1')
    expect(card?.labels).toEqual(['Rework'])
    expect(card?.edit?.labels).toContainEqual({ name: 'Rework', builtin: false })
    expect(await store.relabel(old, { add: ['Bug'], remove: [] })).toEqual(['Bug', 'Rework'])
    expect(await store.relabel(old, { add: [], remove: ['rework'] })).toEqual(['Bug'])
    expect((await source.vocabulary!(ABC)).labels).toEqual(['Question', 'Bug', 'Rework'])
  })

  it("gives a parent's card every subtask at any depth with its estimate, none to a task without subtasks (BTN-1438)", async () => {
    await store.create({ project: ABC, title: 'Parent', estimate: 10 })
    await store.create({ project: ABC, title: 'Child', parent: 1, estimate: 30 })
    await store.create({ project: ABC, title: 'Grandchild', parent: 2 })
    const card = await source.card!('ABC-1')
    expect(card.descendants?.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: 'ABC-2', estimate: 30 },
      { id: 'ABC-3', estimate: null },
    ])
    expect('descendants' in (await source.card!('ABC-3'))).toBe(false)
  })

  it('gives the closed tasks of any milestone by pages, the last closed first, with their count', async () => {
    const at = (iso: string) => new BuiltinStore(db, undefined, () => new Date(iso))
    await at('2026-01-01T00:00:00Z').create({ project: ABC, title: 'Closed late', milestone: 'v0.1' })
    await at('2026-01-02T00:00:00Z').create({ project: ABC, title: 'Born done', status: 'Done', milestone: 'v0.1' })
    await at('2026-01-03T00:00:00Z').create({ project: ABC, title: 'Canceled' })
    await at('2026-01-04T00:00:00Z').edit({ project: ABC, number: 3 }, { field: 'status', from: 'Todo', to: 'Canceled' })
    await at('2026-01-05T00:00:00Z').edit({ project: ABC, number: 1 }, { field: 'status', from: 'Todo', to: 'Done' })
    await store.create({ project: ABC, title: 'Open' })
    await store.create({ project: SECOND_ABC, title: 'Same key', status: 'Done' })
    const first = await source.closedPage!(ABC, open, { after: null, limit: 2 })
    expect(first.tasks.map((task) => [task.id, task.status.name, task.milestone?.label ?? null])).toEqual([
      ['ABC-1', 'Done', 'v0.1'],
      ['ABC-3', 'Canceled', null],
    ])
    expect(first.total).toBe(3)
    const second = await source.closedPage!(ABC, open, { after: first.next, limit: 2 })
    expect([second.tasks.map((task) => task.id), second.total, second.next]).toEqual([['ABC-2'], 1, null])
    expect(await source.closedPage!(XYZ, open, { after: null, limit: 2 })).toEqual({ total: 0, tasks: [], next: null })
  })

  it('dates a closed task by its last status change in the chain\'s read and the archive\'s pages alike, an open one not (BTN-1973)', async () => {
    const at = (iso: string) => new BuiltinStore(db, undefined, () => new Date(iso))
    await at('2026-01-01T00:00:00Z').create({ project: ABC, title: 'Closed late', milestone: 'v0.1' })
    await at('2026-01-02T00:00:00Z').create({ project: ABC, title: 'Born done', status: 'Done', milestone: 'v0.1' })
    await at('2026-01-03T00:00:00Z').create({ project: ABC, title: 'Open', milestone: 'v0.1' })
    await at('2026-01-05T00:00:00Z').edit({ project: ABC, number: 1 }, { field: 'status', from: 'Todo', to: 'Done' })
    await at('2026-01-06T00:00:00Z').edit({ project: ABC, number: 1 }, { field: 'title', from: 'Closed late', to: 'Renamed later' })
    const dates = (tasks: { id: string; closedAt?: string }[]) => Object.fromEntries(tasks.map((task) => [task.id, task.closedAt ?? null]))
    const expected = { 'ABC-1': '2026-01-05T00:00:00.000Z', 'ABC-2': '2026-01-02T00:00:00.000Z' }
    expect(dates((await source.chainTasks(ABC, open)).tasks)).toEqual({ ...expected, 'ABC-3': null })
    expect(dates((await source.closedPage!(ABC, open, { after: null, limit: 5 })).tasks)).toEqual(expected)
    expect(dates(await source.tasks!(['ABC-1']))).toEqual({ 'ABC-1': expected['ABC-1'] })
  })

  it("dates a task's last change by its own row (BTN-2103)", async () => {
    const at = (iso: string) => new BuiltinStore(db, undefined, () => new Date(iso))
    await at('2026-01-01T00:00:00Z').create({ project: ABC, title: 'Made' })
    await at('2026-01-04T00:00:00Z').edit({ project: ABC, number: 1 }, { field: 'title', from: 'Made', to: 'Renamed' })
    const [task] = (await source.chainTasks(ABC, open)).tasks
    expect(task!.updatedAt).toBe('2026-01-04T00:00:00.000Z')
  })

  it('gives a closed task with its labels: the "Outside the chain" archive keeps the excluded ones (BTN-1673)', async () => {
    await store.create({ project: ABC, title: 'Hand work', status: 'Done' })
    await store.relabel({ project: ABC, number: 1 }, { add: ['Manual', 'Bug'], remove: [] })
    await store.create({ project: ABC, title: 'Plain', status: 'Done' })
    const page = await source.closedPage!(ABC, open, { after: null, limit: 5 })
    expect(page.tasks.map((task) => [task.id, task.labels])).toEqual([
      ['ABC-2', []],
      ['ABC-1', ['Bug', 'Manual']],
    ])
  })

  it('leaves the tasks with an uncounted label out of the total, ignoring case, the rows keeping them (BTN-2000)', async () => {
    await store.create({ project: ABC, title: 'Hand work', status: 'Done' })
    await store.relabel({ project: ABC, number: 1 }, { add: ['Manual', 'Bug'], remove: [] })
    await store.create({ project: ABC, title: 'Plain', status: 'Done' })
    await store.create({ project: ABC, title: 'Bug only', status: 'Done' })
    await store.relabel({ project: ABC, number: 3 }, { add: ['Bug'], remove: [] })
    const page = await source.closedPage!(ABC, open, { after: null, limit: 5, uncounted: ['manual'] })
    expect([page.total, page.tasks.map((task) => task.id)]).toEqual([2, ['ABC-3', 'ABC-2', 'ABC-1']])
  })

  it('gives the attachments on the card with their paths, in the brief while their files are there, and serves them', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ek-source-')), 'files')
    const withFiles = builtinSource(db, PLACES, dir)
    await store.create({ project: ABC, title: 'With a picture' })
    const files = new BuiltinFiles(new BuiltinStore(db), dir, () => {})
    const picture = await files.add({ project: ABC, number: 1 }, { name: 'screen.png', type: 'image/png', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10]) })
    const path = join(dir, picture.sha256)
    expect((await withFiles.card!('ABC-1')).attachments).toEqual([
      { file: picture.sha256, id: picture.id, name: 'screen.png', type: 'image/png', size: 6, url: null, path },
    ])
    expect(await withFiles.brief('ABC-1')).toEqual({ title: 'With a picture', description: '', files: [{ name: 'screen.png', path }] })
    expect(await withFiles.file!('ABC-1', picture.sha256)).toMatchObject({ type: 'image/png', name: 'screen.png' })
    expect(await withFiles.file!('ABC-9', picture.sha256)).toBeNull()
    rmSync(path)
    expect((await withFiles.card!('ABC-1')).attachments[0]?.missing).toBe(true)
    expect(await withFiles.brief('ABC-1')).toEqual({ title: 'With a picture', description: '' })
    expect((await source.card!('ABC-1')).attachments).toEqual([])
  })

  it('gives a picture on the card with its size, so the page holds its place (BTN-2255)', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ek-source-')), 'files')
    await store.create({ project: ABC, title: 'With a picture' })
    const files = new BuiltinFiles(new BuiltinStore(db), dir, () => {})
    await files.add({ project: ABC, number: 1 }, { name: 'a.svg', type: 'image/svg+xml', bytes: Buffer.from('<svg width="1600" height="900"/>') })
    expect((await builtinSource(db, PLACES, dir).card!('ABC-1')).attachments).toMatchObject([{ name: 'a.svg', width: 1600, height: 900 }])
  })
})
