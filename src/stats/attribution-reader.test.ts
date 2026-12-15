import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { syncPrices } from '../../tally/src/stored.js'
import { parseConfig } from '../config.js'
import type { PeriodQuery } from './model.js'
import { StatsReader } from './reader.js'

// The reader takes the stored attribution only while its mark is the reader's own inputs (BTN-2039).
const proxy = vi.hoisted(() => ({ query: null as null | ((sql: string, params?: unknown[]) => Promise<unknown>), sent: [] as string[] }))
vi.mock('pg', () => {
  const query = (sql: string, params?: unknown[]) => {
    proxy.sent.push(sql)
    return proxy.query!(sql, params)
  }
  return { default: {
    Client: class { connect() { return Promise.resolve() } end() { return Promise.resolve() } query(sql: string, params?: unknown[]) { return query(sql, params) } },
    Pool: class { on() {} end() { return Promise.resolve() } query(sql: string, params?: unknown[]) { return query(sql, params) } },
  } }
})

const SETTINGS = { host: 'localhost', port: 1, database: 'tally', user: 'writer', password: 'fake' }
let db: PGlite
let projects: Record<string, string> = { ABC: 'C:/abc' }
let reader: StatsReader
let day = 1

/** A period read the answer cache has not seen: a day of its own each time. */
async function read(): Promise<{ stored: boolean; messages: number }> {
  const date = `2026-11-${String(day++).padStart(2, '0')}`
  const query: PeriodQuery = { scope: 'all', account: null, tz: 'UTC', from: date, to: '2026-11-20', projects: ['ABC'] }
  proxy.sent = []
  const answer = await reader.period(query)
  if (answer.state !== 'ok') throw new Error(JSON.stringify(answer))
  return { stored: proxy.sent.some((sql) => sql.includes('from message_projects a')), messages: answer.data.current.messages }
}

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  proxy.query = (sql, params) => db.query(sql, params)
  await db.exec(`insert into sessions (session_id, account) values ('s1', 'global'), ('s2', 'global')`)
  for (const [id, dir] of [['s1', 'C:/abc'], ['s2', 'C:/other']]) {
    await db.query(`insert into messages (message_id, session_id, account, project_dir, at, model, input, cache_write_5m, cache_write_1h, cache_read, output)
      values ($1, $1, 'global', $2, '2026-11-15T12:00:00Z', 'claude-sonnet-4-5', 100000, 0, 0, 0, 1000)`, [id, dir])
  }
  await syncPrices(db)
  reader = new StatsReader(SETTINGS, () => projects, () => parseConfig({ projects: [] }).stats,
    undefined, undefined, undefined, undefined, undefined, { writer: async () => SETTINGS, log: (line) => { throw new Error(line) } })
}, 30_000)

afterAll(async () => { await db?.close() })

it('reads the project live until the stored attribution is of its inputs, then the table, with the same numbers', async () => {
  const live = await read()
  expect(live.stored).toBe(false)
  expect(live.messages).toBe(1)
  await reader.attributed()
  vi.useFakeTimers({ now: Date.now() + 11_000, toFake: ['Date'] })
  try {
    expect(await read()).toEqual({ stored: true, messages: 1 })
  } finally {
    vi.useRealTimers()
  }
})

it('goes back to the live attribution when the projects change and asks for a refresh', async () => {
  projects = { ABC: 'C:/abc', XYZ: 'C:/other' }
  vi.useFakeTimers({ now: Date.now() + 22_000, toFake: ['Date'] })
  try {
    expect((await read()).stored).toBe(false)
    await reader.attributed()
    expect((await read()).stored).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

it('takes the groups of new folders after a run, and the reads with them', async () => {
  await db.query(`insert into messages (message_id, session_id, account, project_dir, at, model, input, cache_write_5m, cache_write_1h, cache_read, output)
    values ('s3', 's3', 'global', 'C:/fresh', '2026-11-15T12:00:00Z', 'claude-sonnet-4-5', 100, 0, 0, 0, 10)`)
  // The run prices its rows before it ends (BTN-2150).
  await syncPrices(db)
  reader.attributeAfterRun()
  await reader.attributed()
  const { rows } = await db.query(`select project from message_projects where message_id = 's3'`)
  expect(rows).toEqual([{ project: 'fresh' }])
  expect((await read()).stored).toBe(true)
})
