import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { SESSION_FOLDERS } from '../../tally/src/db.js'
import { REFRESH_LIMIT_SHARES } from '../../tally/src/limit-shares-stored.js'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { parseConfig } from '../config.js'
import { StatsReader } from './reader.js'
import type { StatsAnswer } from './model.js'

// The summary's "Fixes and carries" tile (BTN-1955): the money of the chain's own sessions and how many there were.

const proxy = vi.hoisted(() => ({ query: null as null | ((sql: string, params?: unknown[]) => Promise<unknown>) }))
vi.mock('pg', () => ({ default: { Client: class {}, Pool: class {
  on() {}
  end() { return Promise.resolve() }
  query(sql: string, params?: unknown[]) { return proxy.query!(sql, params) }
} } }))

let db: PGlite
const query = { scope: 'all' as const, account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-07', projects: null }
const data = <T,>(answer: StatsAnswer<T>): T => {
  if (answer.state !== 'ok') throw new Error(JSON.stringify(answer))
  return answer.data
}

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  proxy.query = (sql, params) => db.query(sql, params)
  await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values ('example', 1, 0, 0, 0, 0)`)
  const tasks = ['ABC-1', 'ABC-FIX.1', 'ABC-FIX.2', 'ABC-FIX', 'ABC-CARRY.1', 'ABC-FIXER']
  for (const [index, task] of tasks.entries()) {
    await db.query(`insert into sessions (session_id, account, launch_task, launch_reason) values ($1, 'a', $2, 'launch')`, [`s${index}`, task])
    await db.query(`insert into messages (message_id, session_id, account, project_dir, task, at, model, input, cache_write_5m, cache_write_1h, cache_read, output)
      values ($1, $1, 'a', 'C:/abc', $2, '2026-11-03T12:00:00Z', 'example', $3, 0, 0, 0, 0)`, [`s${index}`, task, (index + 1) * 1_000_000])
  }
  await db.exec(SESSION_FOLDERS)
  await db.exec(REFRESH_LIMIT_SHARES)
}, 30_000)

afterAll(async () => { await db?.close() })

it('sums the fixes and carries of the period and counts each episode once', async () => {
  const reader = new StatsReader({ host: 'localhost', port: 1, database: 'tally', user: 'reader', password: 'fake' },
    () => ({ ABC: 'C:/abc' }), () => parseConfig({ projects: [] }).stats)
  const { current, previous } = data(await reader.period(query))
  expect(current.cost).toBe(21)
  expect(current).toMatchObject({ ownCost: 2 + 3 + 4 + 5, fixes: 3, carries: 1 })
  expect(previous).toMatchObject({ ownCost: 0, fixes: 0, carries: 0 })
})
