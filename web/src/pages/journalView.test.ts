import { describe, expect, it } from 'vitest'
import { taskRun } from '../../../src/sessions/runs.js'
import type { TaskComment } from '../../../src/tracker/card.js'
import type { TaskChange } from '../../../src/tracker/history.js'
import { changeRows, changeRun, journalAuthor, journalItems, journalModel, journalWindow, repliesOf } from './journalView.js'

const note = (at: number, journal?: TaskComment['journal']): TaskComment => ({ author: 'John Doe', at, text: `note ${at}`, journal })

const texts = { you: 'You', agent: 'Agent', service: 'Even Keel', noAuthor: 'no author' }

describe('journalWindow', () => {
  const entries = (count: number) => Array.from({ length: count }, (_, index) => note(index))

  it('puts the newest entry first whatever order the tracker gave (BTN-1451)', () => {
    const { shown, next } = journalWindow([note(1), note(3), note(2)], 0, 16)
    expect(shown.map((each) => each.at)).toEqual([3, 2, 1])
    expect(next).toBe(0)
  })

  it('shows only the newest portion of a long journal and counts the next one', () => {
    const { shown, next, collapsible } = journalWindow(entries(21), 0, 16)
    expect(shown).toHaveLength(16)
    expect(shown[0]!.at).toBe(20)
    expect(shown.at(-1)!.at).toBe(5)
    expect([next, collapsible]).toEqual([5, false])
  })

  it('adds a portion a press, the oldest last', () => {
    const { shown, next, collapsible } = journalWindow(entries(21), 1, 16)
    expect(shown).toHaveLength(21)
    expect(shown.at(-1)!.at).toBe(0)
    expect([next, collapsible]).toEqual([0, true])
  })
})

describe('journalAuthor', () => {
  it('names the person by "You", not by their tracker name', () => {
    expect(journalAuthor(note(1, { id: 'c1', by: 'person', model: null }), texts)).toBe('You')
  })

  it('names an agent alone: its model is a tag of its own', () => {
    expect(journalAuthor(note(1, { id: 'c1', by: 'agent', model: 'Claude | opus' }), texts)).toBe('Agent')
    expect(journalModel('Claude | opus')).toEqual({ provider: 'claude', model: 'opus', effort: null })
    expect(journalModel('OpenCode | openrouter/vendor/model-x')).toEqual({ provider: 'opencode', model: 'openrouter/vendor/model-x', effort: null })
    expect(journalModel(null)).toBeNull()
    expect(journalModel('opus')).toBeNull()
  })

  it('names Even Keel for its own entries', () => {
    expect(journalAuthor(note(1, { id: 'c1', by: 'service', model: null }), texts)).toBe('Even Keel')
  })

  it('keeps the tracker author of a comment outside a journal', () => {
    expect(journalAuthor(note(1), texts)).toBe('John Doe')
    expect(journalAuthor({ author: null, at: 1, text: '' }, texts)).toBe('no author')
  })
})

describe('journalItems (BTN-1112)', () => {
  const change = (at: number, field: TaskChange['field'], from: string | null, to: string | null, by: TaskChange['by'] = 'person'): TaskChange => ({ at, by, model: null, field, from, to })
  const history = [change(1_000, 'status', 'Todo', 'In Progress'), change(2_000, 'label', null, 'bug'), change(400_000, 'priority', 'none', 'high', 'agent')]

  it('mixes the comments and the grouped changes by time', () => {
    const items = journalItems([note(3_000), note(500_000)], history, 'all')
    expect(items.map((each) => [each.kind, each.at])).toEqual([['changes', 1_000], ['comment', 3_000], ['changes', 400_000], ['comment', 500_000]])
  })

  it('keeps one kind under a filter, and the window counts only what it keeps', () => {
    expect(journalItems([note(3_000)], history, 'comments').map((each) => each.kind)).toEqual(['comment'])
    expect(journalItems([note(3_000)], history, 'changes').map((each) => each.kind)).toEqual(['changes', 'changes'])
  })

  it('gathers the labels of one entry in one row, each other field a row of its own', () => {
    const [group] = journalItems([], [change(1, 'label', null, 'bug'), change(2, 'status', 'Todo', 'Done'), change(3, 'label', 'ui', null)], 'all')
    expect(group?.kind === 'changes' && changeRows(group.group).map((row) => [row.field, row.changes.length])).toEqual([['label', 2], ['status', 1]])
  })

  it('reads a run change back, and none for no run', () => {
    // An entry written before the profiles (BTN-2104) has the three fields alone.
    expect(changeRun('{"provider":"codex","model":"gpt-example","effort":"high"}')).toEqual(taskRun({ provider: 'codex', model: 'gpt-example', effort: 'high' }))
    const run = taskRun({ profile: 'deep', account: { provider: 'claude', key: 'work' } })
    expect(changeRun(JSON.stringify(run))).toEqual(run)
    expect(changeRun(null)).toBeNull()
    expect(changeRun('not json')).toBeNull()
  })
})

describe('repliesOf', () => {
  it('gives the thread oldest first whatever order the tracker gave', () => {
    expect(repliesOf({ ...note(1), replies: [note(4), note(2), note(3)] }).map((each) => each.at)).toEqual([2, 3, 4])
  })

  it('gives nothing for a comment without a thread', () => {
    expect(repliesOf(note(1))).toEqual([])
  })
})
