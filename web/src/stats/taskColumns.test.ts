import { describe, expect, it } from 'vitest'
import type { StatsTaskRow } from '../../../src/stats/model.js'
import { detailColumns, shownColumns, sortValue } from './taskColumns.js'

function task(id: string, fields: Partial<StatsTaskRow> = {}): StatsTaskRow {
  return {
    task: id,
    project: id.split('-')[0]!,
    title: null,
    status: 'Done',
    url: null,
    cost: 1,
    priceEstimate: null,
    warmCost: null,
    warmPings: 0,
    agentMisses: 0,
    agentMissCost: null,
    limit: null,
    limit5h: null,
    sessions: 1,
    relays: 0,
    checkpoints: 0,
    restarts: 0,
    compactsAuto: 0,
    compactsManual: 0,
    spans: 0,
    estimateH: null,
    activeS: null,
    waitS: null,
    totalS: null,
    done: true,
    component: null,
    model: null,
    ...fields,
  }
}

const keys = (rows: StatsTaskRow[]) => shownColumns(rows).map((column) => column.key)

describe('shownColumns', () => {
  it('leaves out the columns no task has a value for and the project of a single project', () => {
    expect(keys([task('ABC-1'), task('ABC-2')])).toEqual(['task', 'status', 'cost', 'sessions'])
  })

  it('shows the project once the tasks come from several', () => {
    expect(keys([task('ABC-1'), task('OPS-2')])).toContain('project')
  })

  it('shows a column as soon as one task fills it', () => {
    const rows = [
      task('ABC-1'),
      task('ABC-2', { limit: 3, estimateH: 1, activeS: 600, waitS: 60, checkpoints: 1, compactsManual: 1, spans: 2 }),
    ]
    expect(keys(rows)).toEqual(['task', 'status', 'cost', 'limit', 'estimate', 'active', 'wait', 'sessions', 'handoffs', 'compacts', 'spans'])
  })

  it('counts automatic and manual compactions together', () => {
    expect(keys([task('ABC-1', { compactsAuto: 2 })])).toContain('compacts')
  })

  it('shows the limit by either window (BTN-2791)', () => {
    expect(keys([task('ABC-1', { limit5h: 40 })])).toContain('limit')
    expect(keys([task('ABC-1', { limit: 3 })])).toContain('limit')
  })

  it('does not count a zero wait or an empty status as a value', () => {
    expect(keys([task('ABC-1', { waitS: 0, status: null })])).toEqual(['task', 'cost', 'sessions'])
  })
})

describe('sortValue (BTN-2790)', () => {
  it('has no value where the cell is empty, so that the row stands last either way', () => {
    const row = task('ABC-1', { status: '', waitS: 0 })
    const empty = ['status', 'limit', 'estimate', 'active', 'wait', 'handoffs', 'compacts', 'spans'] as const
    expect(empty.map((column) => sortValue(row, column))).toEqual(empty.map(() => null))
  })

  it('sorts a filled cell by its figure, the parts of a count together', () => {
    const row = task('ABC-1', { cost: 0, relays: 1, checkpoints: 2, compactsManual: 1 })
    expect([sortValue(row, 'cost'), sortValue(row, 'handoffs'), sortValue(row, 'compacts'), sortValue(row, 'task')]).toEqual([0, 3, 1, 'ABC-1'])
  })
})

describe('detailColumns', () => {
  const detail = (row: StatsTaskRow) => detailColumns(row).map((column) => column.key)

  it('names what the two lines of a narrow row leave out', () => {
    const row = task('ABC-1', { limit: 3, estimateH: 1, activeS: 600, waitS: 60, checkpoints: 1, compactsManual: 1, spans: 2 })
    expect(detail(row)).toEqual(['estimate', 'wait', 'sessions', 'handoffs', 'compacts', 'spans'])
  })

  it('leaves out what this very task has no value for', () => {
    expect(detail(task('ABC-1', { waitS: 0 }))).toEqual(['sessions'])
  })
})
