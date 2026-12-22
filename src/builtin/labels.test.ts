import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { noticeOf } from '../notice/notice.js'
import { openDatabase } from '../storage/database.js'
import { MEANING_LIMIT } from '../tracker/labels.js'
import { BuiltinStore, type TaskKey } from './store.js'

const ABC = '11111111-1111-4111-8111-111111111111'
const XYZ = '22222222-2222-4222-8222-222222222222'

let db: PGlite
let store: BuiltinStore
const abc = (number: number): TaskKey => ({ project: ABC, number })
const person = () => store.as({ by: 'person', model: null })
const codeOf = async (work: Promise<unknown>) => noticeOf(await work.then(() => null, (error: unknown) => error)).code
const own = async () => (await store.labelList(ABC)).filter((each) => !each.builtin)
const labelsOf = async (number: number) => (await store.get(abc(number)))!.labels
const task = (title: string, labels: string[], status = 'Todo') => store.create({ project: ABC, title, labels, status })

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 120_000)
afterAll(() => db.close())
beforeEach(async () => {
  await db.exec(
    'truncate builtin_history, builtin_tasks, builtin_counters, builtin_labels, builtin_milestones, builtin_components, builtin_task_labels, builtin_relations, builtin_comments, builtin_files',
  )
  store = new BuiltinStore(db, ({ number }) => `ABC-${number}`, () => new Date('2026-12-22T10:00:00.000Z'))
})

describe('the labels of the built-in tracker (BTN-2279)', () => {
  it('lists Even Keel’s own labels first, then the project’s by name, with their open and all tasks', async () => {
    await person().saveLabel(ABC, null, { name: ' Spike ', meaning: ' try it\n out ' })
    await person().saveLabel(XYZ, null, { name: 'Other', meaning: 'of another project' })
    await task('One', ['spike', 'Bug'])
    await task('Two', ['Spike'], 'Done')
    expect(await store.labelList(ABC)).toEqual([
      { name: 'Question', meaning: '', builtin: true, fresh: false, open: 0, total: 0 },
      { name: 'Bug', meaning: '', builtin: true, fresh: false, open: 1, total: 1 },
      { name: 'Spike', meaning: 'try it out', builtin: false, fresh: false, open: 1, total: 2 },
    ])
  })

  it('refuses a blank or taken name, a new label without a meaning and a meaning past the limit', async () => {
    await store.saveLabel(ABC, null, { name: 'Spike', meaning: 'try it out' })
    await store.saveLabel(ABC, null, { name: 'Docs', meaning: 'only the documents' })
    expect(await codeOf(store.saveLabel(ABC, null, { name: ' ', meaning: 'x' }))).toBe('builtin.emptyName')
    expect(await codeOf(store.saveLabel(ABC, null, { name: 'SPIKE', meaning: 'x' }))).toBe('builtin.labelTaken')
    expect(await codeOf(store.saveLabel(ABC, null, { name: 'bug', meaning: 'x' }))).toBe('builtin.labelTaken')
    expect(await codeOf(store.saveLabel(ABC, 'Docs', { name: 'spike', meaning: 'x' }))).toBe('builtin.labelTaken')
    expect(await codeOf(store.saveLabel(ABC, null, { name: 'Check', meaning: ' ' }))).toBe('builtin.labelMeaning')
    expect(await codeOf(store.saveLabel(ABC, null, { name: 'Check', meaning: 'x'.repeat(MEANING_LIMIT + 1) }))).toBe('builtin.meaningLong')
    expect(await codeOf(store.saveLabel(ABC, 'Missing', { name: 'Check', meaning: 'x' }))).toBe('builtin.noLabel')
    expect(await codeOf(store.saveLabel(XYZ, 'Docs', { name: 'Check', meaning: 'x' }))).toBe('builtin.noLabel')
  })

  it('renames a label on its tasks, telling the rules inside the write: their refusal undoes it', async () => {
    await store.saveLabel(ABC, null, { name: 'Manual', meaning: 'done by a person' })
    await task('One', ['Manual'])
    await codeOf(store.saveLabel(ABC, 'Manual', { name: 'By hand', meaning: '' }, () => { throw new Error('the config was not written') }))
    expect(await labelsOf(1)).toEqual(['Manual'])
    const renamed = vi.fn()
    await store.saveLabel(ABC, 'manual', { name: 'By hand', meaning: 'done by a person' }, renamed)
    expect(renamed.mock.calls).toEqual([['Manual', 'By hand']])
    expect(await labelsOf(1)).toEqual(['By hand'])
    await store.saveLabel(ABC, 'By hand', { name: 'By hand', meaning: '' }, renamed)
    expect(renamed).toHaveBeenCalledTimes(1)
  })

  it('merges a label into another: a task with both keeps one, a closed task moves too', async () => {
    for (const name of ['Вручную', 'Manual']) await store.saveLabel(ABC, null, { name, meaning: 'done by a person' })
    await task('Both', ['Вручную', 'Manual'])
    await task('Old', ['Вручную'], 'Done')
    await task('Other', ['Manual'])
    const renamed = vi.fn()
    await person().mergeLabel(ABC, 'вручную', 'manual', renamed)
    expect(renamed.mock.calls).toEqual([['Вручную', 'Manual']])
    expect([await labelsOf(1), await labelsOf(2), await labelsOf(3)]).toEqual([['Manual'], ['Manual'], ['Manual']])
    expect((await own()).map((each) => [each.name, each.open, each.total])).toEqual([['Manual', 2, 3]])
    const changes = async (number: number) => (await store.history(abc(number))).filter((each) => each.field === 'label').map((each) => [each.from, each.to])
    expect(await changes(1)).toEqual([['Вручную', null]])
    expect(await changes(2)).toEqual([['Вручную', null], [null, 'Manual']])
  })

  it('merges into Even Keel’s own label even before any task has it, and never the other way', async () => {
    await store.saveLabel(ABC, null, { name: 'Вопрос', meaning: 'ask the user' })
    await task('One', ['Вопрос'])
    await store.mergeLabel(ABC, 'Вопрос', 'question')
    expect(await labelsOf(1)).toEqual(['Question'])
    expect(await own()).toEqual([])
    await store.saveLabel(ABC, null, { name: 'Ask', meaning: 'ask the user' })
    expect(await codeOf(store.mergeLabel(ABC, 'Question', 'Ask'))).toBe('builtin.labelFixed')
    expect(await codeOf(store.removeLabel(ABC, 'Bug'))).toBe('builtin.labelFixed')
    expect(await codeOf(store.saveLabel(ABC, 'Bug', { name: 'Defect', meaning: 'x' }))).toBe('builtin.labelFixed')
    expect(await codeOf(store.mergeLabel(ABC, 'Ask', 'ask'))).toBe('builtin.noLabel')
    expect(await codeOf(store.mergeLabel(ABC, 'Ask', 'Missing'))).toBe('builtin.noLabel')
  })

  it('deletes a label off every task', async () => {
    await store.saveLabel(ABC, null, { name: 'Spike', meaning: 'try it out' })
    await task('One', ['Spike', 'Bug'])
    const renamed = vi.fn()
    await store.removeLabel(ABC, 'Spike', renamed)
    expect(renamed.mock.calls).toEqual([['Spike', null]])
    expect(await labelsOf(1)).toEqual(['Bug'])
    expect(await own()).toEqual([])
  })

  it('an import fills only the empty meanings, cut to the limit', async () => {
    await task('One', ['Spike', 'Docs', 'Bug'])
    await store.saveLabel(ABC, 'Docs', { name: 'Docs', meaning: 'kept' })
    await store.fillMeanings(ABC, { spike: `${'y'.repeat(200)}`, Docs: 'other', Bug: 'other', Missing: 'other' })
    expect((await own()).map((each) => [each.name, each.meaning])).toEqual([['Docs', 'kept'], ['Spike', 'y'.repeat(MEANING_LIMIT)]])
  })
})
