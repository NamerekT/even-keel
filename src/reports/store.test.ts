import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../storage/database.js'
import { coversDate } from './find.js'
import { projectOfReport, type ReportData, type ReportKind } from './model.js'
import { ReportStore } from './store.js'

const DAY = 24 * 60 * 60_000
const LAST = Date.parse('2026-12-24T08:00Z')
const data = (tasks: string[]): ReportData => ({
  done: tasks.map((task) => ({ task, title: 'Fix it', closedAt: '2026-12-24T07:00:00.000Z', workedMs: 60_000, lines: null })),
  waits: null,
  workedMs: 60_000,
  ranOut: { times: 0, waitedMs: 0 },
  accounts: [],
  red: [],
  cost: null,
  missing: [],
})

let db: PGlite
let store: ReportStore

beforeAll(async () => {
  db = await openDatabase(undefined)
  store = new ReportStore(db)
  const add = (kind: ReportKind, to: number, days: number, tasks: string[]) => store.add('abc', kind, { at: to, from: to - days * DAY, to }, 'UTC', to, data(tasks))
  for (let back = 0; back < 100; back++) await add('day', LAST - back * DAY, 1, [`ABC-${100 - back}`])
  await add('week', LAST - 3 * DAY, 7, ['ABC-97', 'ABC-96'])
  await store.add('ops', 'day', { at: LAST, from: LAST - DAY, to: LAST }, 'UTC', LAST, data([]))
})

afterAll(() => db.close())

describe('ReportStore', { timeout: 30_000 }, () => {
  it('lists the last seven and how many there are, a week above the day it ends with', async () => {
    const { rows, total } = await store.list('abc')
    expect(total).toBe(101)
    expect(new Set(rows.map(({ id }) => projectOfReport(id)))).toEqual(new Set(['abc']))
    expect(rows.map(({ kind, to, done, waits }) => [kind, to.slice(5, 10), done, waits])).toEqual([
      ['day', '12-24', 1, null],
      ['day', '12-23', 1, null],
      ['day', '12-22', 1, null],
      ['week', '12-21', 2, null],
      ['day', '12-21', 1, null],
      ['day', '12-20', 1, null],
      ['day', '12-19', 1, null],
    ])
  })

  it('pages through the archive to its end, each report once', async () => {
    const seen: string[] = []
    let after: string | null = null
    do {
      const page = await store.page({ project: 'abc', after })
      seen.push(...page.rows.map(({ id }) => id))
      after = page.next
    } while (after !== null)
    expect(seen).toHaveLength(101)
    expect(new Set(seen).size).toBe(101)
  })

  it('finds by a task’s key, whole and in any case, and by the kind', async () => {
    const found = async (find: string, kind: ReportKind | null = null) => (await store.page({ project: 'abc', find, kind })).rows.map((row) => `${row.kind} ${row.to.slice(5, 10)}`)
    expect(await found('abc-97')).toEqual(['week 12-21', 'day 12-21'])
    expect(await found('ABC-97', 'week')).toEqual(['week 12-21'])
    expect(await found('ABC-9')).toEqual(['day 09-24'])
    expect(await found('OPS-1')).toEqual([])
    expect(await found('16 dec', 'day')).toEqual(['day 12-17', 'day 12-16'])
  })

  it('keeps the last sample before what it prunes', async () => {
    const sample = (at: number, used: number) => store.sample({ account: 'claude:a@example.com', window: 'sevenDay', at, used, size: null, unit: '%', resetsAt: null })
    for (const [at, used] of [[1, 10], [2, 20], [5, 50]] as const) await sample(at, used)
    await store.prune(4)
    expect((await store.samples(5, 10)).map(({ used }) => used)).toEqual([20, 50])
    expect((await store.lastSamples()).map(({ used }) => used)).toEqual([50])
  })
})

describe('coversDate', () => {
  const week = { from: '2026-12-14T08:00:00.000Z', to: '2026-12-21T08:00:00.000Z', zone: 'UTC' }
  it.each(['14 dec', 'Dec 21', '20 декабря', 'дек', '16.12', '16.12.2026', '2026-12-18', 'December 2026', ''])('finds the week by %s', (find) => expect(coversDate(week, find)).toBe(true))
  it.each(['13 dec', '22', '16.11', 'november', '2025', '1', 'd'])('does not by %s', (find) => expect(coversDate(week, find)).toBe(false))
  it('goes by the zone the report was made in', () => {
    const day = { from: '2026-12-23T22:00:00.000Z', to: '2026-12-24T22:00:00.000Z', zone: 'Europe/Kyiv' }
    expect(coversDate(day, '24 dec')).toBe(true)
    expect(coversDate(day, '23 dec')).toBe(false)
  })
})
