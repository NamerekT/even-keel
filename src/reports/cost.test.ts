import { describe, expect, it } from 'vitest'
import type { SpentRow } from '../stats/model.js'
import { costOf, type KnownTask } from './cost.js'

const spent = (id: string, patch: Partial<SpentRow> = {}): SpentRow => ({
  what: 'task',
  id,
  title: null,
  project: null,
  done: null,
  usd: 2,
  kinds: [1, 1, 0, 0],
  limit: null,
  limit5h: null,
  sessions: 1,
  all: null,
  ...patch,
})
const costs = (rows: SpentRow[], known: Record<string, KnownTask> = {}) =>
  costOf({ usd: 4, tokens: 10, rows }, (id) => known[id] ?? { title: null, done: null }).rows!

describe('costOf', () => {
  it('keeps the totals and leaves out what only makes the rows', () => {
    const cost = costOf({ usd: 4, tokens: 10, rows: [spent('ABC-1')] }, () => ({ title: null, done: null }))
    expect(cost).toMatchObject({ usd: 4, tokens: 10 })
    expect(cost.rows![0]).not.toHaveProperty('done')
  })

  it('marks a task open by what Even Keel knows, and by the tracker where it knows nothing', () => {
    const rows = costs([spent('A', { done: true }), spent('B', { done: false }), spent('C'), spent('D', { done: false })], {
      A: { title: null, done: false },
      D: { title: null, done: true },
    })
    expect(rows.map((row) => row.open)).toEqual([true, true, false, false])
  })

  it('never marks a chat or the rest as open', () => {
    const rows = costs([spent('chat-1', { what: 'chat' }), spent('', { what: 'other' })])
    expect(rows.map((row) => row.open)).toEqual([false, false])
  })

  it('names a task by Even Keel where the stats have no title', () => {
    const rows = costs([spent('A', { title: 'Of Tally' }), spent('B')], { A: { title: 'Of Even Keel', done: null }, B: { title: 'Of Even Keel', done: null } })
    expect(rows.map((row) => row.title)).toEqual(['Of Tally', 'Of Even Keel'])
  })
})
