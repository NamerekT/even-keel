import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { parseConfig } from '../config.js'
import { StatsReader } from './reader.js'

// The logbook's copy of a session whose machine is off the link (BTN-1782): the records Tally keeps, by time.

const proxy = vi.hoisted(() => ({ query: null as null | ((sql: string, params?: unknown[]) => Promise<unknown>) }))
vi.mock('pg', () => ({ default: { Client: class {}, Pool: class {
  on() {}
  end() { return Promise.resolve() }
  query(sql: string, params?: unknown[]) { return proxy.query!(sql, params) }
} } }))

let db: PGlite
let reader: StatsReader

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  proxy.query = (sql, params) => db.query(sql, params)
  await db.exec(`insert into lines (uuid, session_id, type, at) values
    ('b', 's1', 'assistant', '2026-11-20T14:32:00Z'), ('a', 's1', 'user', '2026-11-20T14:31:00Z'), ('x', 's2', 'user', '2026-11-20T14:31:00Z')`)
  await db.exec(`insert into line_raws (uuid, raw) values
    ('a', '{"uuid":"a","type":"user"}'), ('b', '{"uuid":"b","type":"assistant","parentUuid":"a"}'), ('x', '{"uuid":"x"}')`)
  reader = new StatsReader({ host: 'localhost', port: 1, database: 'tally', user: 'reader', password: 'fake' }, () => ({}), () => parseConfig({ projects: [] }).stats)
}, 30_000)

afterAll(async () => { await db?.close() })

it("gives the session's raw records with their times, oldest first", async () => {
  const answer = await reader.archived('s1')
  expect(answer).toEqual({ state: 'ok', data: [
    { at: '2026-11-20T14:31:00.000Z', raw: { uuid: 'a', type: 'user' } },
    { at: '2026-11-20T14:32:00.000Z', raw: { uuid: 'b', type: 'assistant', parentUuid: 'a' } },
  ] })
  expect(await reader.archived('none')).toEqual({ state: 'ok', data: [] })
})
