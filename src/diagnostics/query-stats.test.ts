import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { databaseDirOf, openStateDatabase, readStateDatabase } from '../storage/owner.js'
import { messageSql, queryLabel, QueryStats, queryStats } from './query-stats.js'

const ticking = () => {
  let at = 0
  return () => (at += 1)
}

describe('query stats of a PGlite database', () => {
  let db: PGlite
  let enabled: boolean
  let stats: QueryStats

  beforeEach(async () => {
    db = await PGlite.create()
    await db.exec(`create table task (id integer primary key, body text)`)
    await db.query(`insert into task select n, repeat('x', 1000) from generate_series(1, 20) n`)
    enabled = true
    stats = new QueryStats(() => enabled, ticking())
    stats.watch(db)
  })
  afterEach(() => db.close())

  const lineOf = (lines: string[], text: string) => lines.find((line) => line.endsWith(`: ${text}`))

  it('counts calls, rows and the answer size per query text, ranks by time and starts a new window', async () => {
    for (let i = 0; i < 3; i++) await db.query(`select id, body from task`)
    await db.query(`select id   from task\n where id = $1`, [1])
    const lines = stats.report()
    expect(lines[0]).toMatch(/^query stats: 4 queries in the last \d+ s, \d+ ms inside PGlite; the most expensive:$/)
    expect(lineOf(lines, 'select id, body from task')).toMatch(/ \d+ ms, 3×, 60 rows, ≈59 KB: /)
    expect(lineOf(lines, 'select id from task where id = $1')).toMatch(/, 1×, 1 rows, ≈0\.0 KB: /)
    expect(lines[1]).toContain('select id, body from task')
    expect(stats.report()).toEqual([])
  })

  it('keeps concurrent queries apart through the database lock', async () => {
    await Promise.all([db.query(`select id from task`), db.query(`select body from task`), db.exec(`select 1`)])
    const lines = stats.report()
    for (const text of ['select id from task', 'select body from task', 'select 1']) expect(lineOf(lines, text)).toMatch(/ [1-9]\d* ms, 1×/)
    expect(lineOf(lines, '(outside a query)')).toBeUndefined()
  })

  it('counts the queries of a transaction by their text and its begin and commit apart', async () => {
    await db.transaction(async (tx) => {
      await tx.query(`update task set body = 'y' where id = $1`, [1])
      await tx.exec(`delete from task where id = 2`)
    })
    const lines = stats.report()
    expect(lineOf(lines, `update task set body = 'y' where id = $1`)).toMatch(/, 1×, 0 rows/)
    expect(lineOf(lines, 'delete from task where id = 2')).toMatch(/, 1×/)
    expect(lineOf(lines, '(begin, commit, rollback)')).toMatch(/ [1-9]\d* ms, 0×/)
  })

  it('counts nothing while off', async () => {
    enabled = false
    await db.query(`select id from task`)
    await db.transaction((tx) => tx.query(`select 1`))
    expect(stats.report()).toEqual([])
  })
})

it('counts the wait for a Postgres by the query text, with the rows of the answer', async () => {
  const stats = new QueryStats(() => true, ticking())
  const answer = { rows: [{ id: 1 }, { id: 2 }] }
  expect(await stats.waiting('select id\n from task', async () => answer)).toBe(answer)
  await expect(stats.waiting('select broken', () => Promise.reject(new Error('no')))).rejects.toThrow('no')
  const lines = stats.report()
  expect(lines[0]).toMatch(/^query stats: 2 queries in the last \d+ s, \d+ ms waiting for Postgres; the most expensive:$/)
  expect(lines.find((line) => line.endsWith(': select id from task'))).toMatch(/ [1-9]\d* ms, 1×, 2 rows, /)
  expect(lines.find((line) => line.endsWith(': select broken'))).toMatch(/ [1-9]\d* ms, 1×, 0 rows/)
})

describe('query texts', () => {
  const message = (type: string, ...parts: string[]) => {
    const body = new TextEncoder().encode(parts.map((part) => `${part}\0`).join(''))
    const bytes = new Uint8Array(5 + body.length)
    bytes[0] = type.charCodeAt(0)
    new DataView(bytes.buffer).setInt32(1, 4 + body.length)
    bytes.set(body, 5)
    return bytes
  }

  it('takes the SQL of a simple query and of a parse, nothing from the other messages', () => {
    expect(messageSql(message('Q', 'select 1'))).toBe('select 1')
    expect(messageSql(message('P', 'statement_1', 'select $1'))).toBe('select $1')
    expect(messageSql(message('P', '', 'select 2'))).toBe('select 2')
    expect(messageSql(message('S'))).toBeUndefined()
  })

  it('folds a text into one line and cuts it', () => {
    expect(queryLabel('  select a,\n\t b  from t ')).toBe('select a, b from t')
    expect(queryLabel(`select ${'x'.repeat(300)}`)).toHaveLength(160)
  })
})

describe('query stats of the state database', { timeout: 120_000 }, () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-query-stats-'))
    process.env.EVEN_KEEL_QUERY_STATS = '1'
  })
  afterEach(() => {
    delete process.env.EVEN_KEEL_QUERY_STATS
    rmSync(dir, { recursive: true, force: true })
  })

  it('counts a reader through the socket by the text it parsed and the bytes it got', async () => {
    const owner = await openStateDatabase(databaseDirOf(dir))
    try {
      const reader = await readStateDatabase(dir)
      try {
        queryStats.report()
        await reader!.db.query(`select version from schema_version where version > $1`, [0])
        await owner.db.query(`select 1 as one`)
      } finally {
        await reader!.close()
      }
      const lines = queryStats.report()
      expect(lines.find((line) => line.endsWith(': socket: select version from schema_version where version > $1'))).toMatch(/ ms, 1×, 0 rows, ≈0\.\d KB: /)
      expect(lines.find((line) => line.endsWith(': select 1 as one'))).toMatch(/, 1×, 1 rows/)
    } finally {
      await owner.close()
    }
  })
})
