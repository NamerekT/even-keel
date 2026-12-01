import { describe, expect, it } from 'vitest'
import { fakeTask } from '../tracker/fixture.js'
import { archivedShown, closedFields, withClosedAt } from './archive.js'
import type { ClosedTask } from './store.js'

const closed = (task: string, closedAt: string, fields: Partial<ClosedTask> = {}): ClosedTask => ({
  project: 'abc',
  task,
  tracker: 'github',
  title: `Title of ${task}`,
  url: null,
  closedAt,
  profile: null,
  status: 'closed',
  milestone: null,
  priority: null,
  labels: null,
  ...fields,
})

describe('archivedShown', () => {
  const since = new Date('2026-10-15T00:00:00.000Z')

  it("gives the project's archived tasks closed since then that its trackers no longer list, as closed", () => {
    const archive = [
      closed('ABCGH-1', '2026-10-20T00:00:00.000Z'),
      closed('ABC-2', '2026-10-20T00:00:00.000Z'),
      closed('ABCGH-3', '2026-10-01T00:00:00.000Z'),
      closed('XYZ-4', '2026-10-20T00:00:00.000Z', { project: 'xyz' }),
      closed('ABCGH-5', '2026-10-21T00:00:00.000Z', { status: null }),
    ]
    const shown = archivedShown(archive, 'abc', [fakeTask('ABC-2')], since)
    expect(shown.map((task) => [task.id, task.title, task.status])).toEqual([
      ['ABCGH-1', 'Title of ABCGH-1', { name: 'closed', category: 'Won' }],
      ['ABCGH-5', 'Title of ABCGH-5', { name: 'Done', category: 'Won' }],
    ])
  })

  it('gives the milestone, priority and labels the archive kept; a row archived before them has none (BTN-1588)', () => {
    const milestone = { label: 'v0.3', targetDate: Date.parse('2026-11-30T00:00:00.000Z') }
    const archive = [
      closed('ABC-1', '2026-10-20T00:00:00.000Z', { milestone, priority: 'medium', labels: ['Bug'] }),
      closed('ABC-2', '2026-10-20T00:00:00.000Z'),
    ]
    const shown = archivedShown(archive, 'abc', [], since)
    expect(shown.map((task) => [task.id, task.milestone, task.priority, task.labels])).toEqual([
      ['ABC-1', milestone, 'medium', ['Bug']],
      ['ABC-2', null, 'none', []],
    ])
  })

  it('gives no row the archive kept without a title (BTN-1917)', () => {
    const archive = [closed('ABC-1', '2026-10-20T00:00:00.000Z', { title: '' }), closed('ABC-2', '2026-10-20T00:00:00.000Z')]
    expect(archivedShown(archive, 'abc', [], since).map((task) => task.id)).toEqual(['ABC-2'])
  })
})

describe('withClosedAt', () => {
  const done = { status: { name: 'Done', category: 'Won' as const } }
  const merged: Record<string, string> = { 'ABC-2': '2026-10-02T00:00:00Z', 'ABC-3': '2026-10-03T00:00:00.000Z' }
  const archive = [
    closed('ABC-3', '2026-10-13T00:00:00.000Z'),
    closed('ABC-4', '2026-10-14T00:00:00.000Z'),
    closed('ABC-5', '2026-10-15T00:00:00.000Z', { project: 'xyz' }),
  ]

  it('keeps a tracker\'s own close time, else takes the merge closer\'s, else the archive\'s row of the project (BTN-1973)', () => {
    const tasks = [
      { ...fakeTask('ABC-1', done), closedAt: '2026-10-01T00:00:00.000Z' },
      fakeTask('ABC-2', done),
      fakeTask('ABC-3', done),
      fakeTask('ABC-4', done),
      fakeTask('ABC-5', done),
      fakeTask('ABC-6', done),
    ]
    const dated = withClosedAt(tasks, 'abc', archive, (task) => merged[task])
    expect(dated.map((task) => [task.id, task.closedAt ?? null])).toEqual([
      ['ABC-1', '2026-10-01T00:00:00.000Z'],
      ['ABC-2', '2026-10-02T00:00:00.000Z'],
      ['ABC-3', '2026-10-03T00:00:00.000Z'],
      ['ABC-4', '2026-10-14T00:00:00.000Z'],
      ['ABC-5', null],
      ['ABC-6', null],
    ])
  })

  it('dates no open task, whatever closed it before', () => {
    expect(withClosedAt([fakeTask('ABC-3')], 'abc', archive, (task) => merged[task])[0]).not.toHaveProperty('closedAt')
  })
})

describe('closedFields', () => {
  const done = { name: 'Done', category: 'Won' as const }

  it("takes the title and fields of the chain's read of the task", () => {
    const tasks = [fakeTask('ABC-1', { title: 'Split the panel', status: done, priority: 'low', labels: ['Bug'] })]
    expect(closedFields('ABC-1', [tasks, []], undefined)).toEqual({ title: 'Split the panel', status: 'Done', milestone: null, priority: 'low', labels: ['Bug'] })
  })

  it('takes them from the parents when the task got subtasks and left the chain (BTN-1917)', () => {
    const parents = [{ ...fakeTask('ABC-1', { title: 'Split the panel', status: done, subtasks: 2 }), closedSubtasks: 0 }]
    expect(closedFields('ABC-1', [[fakeTask('ABC-2')], parents], undefined)?.title).toBe('Split the panel')
  })

  it("falls back on the archive's earlier row, and gives nothing when no title is known", () => {
    const previous = closed('ABC-1', '2026-10-20T00:00:00.000Z', { status: 'Done', priority: 'high' })
    expect(closedFields('ABC-1', [[], []], previous)).toEqual({ title: 'Title of ABC-1', status: 'Done', milestone: null, priority: 'high', labels: null })
    expect(closedFields('ABC-1', [[], []], { ...previous, title: '' })).toBeNull()
    expect(closedFields('ABC-1', [[fakeTask('ABC-1', { title: '' })], []], undefined)).toBeNull()
  })
})
