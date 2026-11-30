import { describe, expect, it } from 'vitest'
import { fakeTask } from '../tracker/fixture.js'
import { archivedShown, closedFields } from './archive.js'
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
