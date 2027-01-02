import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { CHAT_SESSIONS } from '../../tally/src/chat-sessions.js'
import { SESSION_FOLDERS } from '../../tally/src/db.js'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { syncPrices } from '../../tally/src/stored.js'
import { parseConfig } from '../config.js'
import type { ProjectSpent, StatsAnswer } from './model.js'
import { StatsReader } from './reader.js'

// What a report's "Cost" block is made of (BTN-2793): a row a task and a chat, the rest in one, by the rule of /stats.

const proxy = vi.hoisted(() => ({ query: null as null | ((sql: string, params?: unknown[]) => Promise<unknown>) }))
vi.mock('pg', () => ({ default: { Client: class {}, Pool: class {
  on() {}
  end() { return Promise.resolve() }
  query(sql: string, params?: unknown[]) { return proxy.query!(sql, params) }
} } }))

let db: PGlite
let reader: StatsReader
let spent: ProjectSpent
const FROM = Date.parse('2026-11-03T00:00:00Z')
const TO = Date.parse('2026-11-05T00:00:00Z')
const data = <T,>(answer: StatsAnswer<T>): T => {
  if (answer.state !== 'ok') throw new Error(JSON.stringify(answer))
  return answer.data
}
const row = (id: string) => spent.rows.find((each) => each.id === id)!

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  proxy.query = (sql, params) => db.query(sql, params)
  await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values ('qwen-9', 1, 2, 0.5, 3, 4)`)
  await db.exec(`insert into sessions (session_id, account, launch_task, launch_reason) values
    ('task', 'a', 'ABC-1', 'launch'), ('relay', 'a', 'ABC-1', 'relay'), ('fresh', 'a', 'ABC-2', 'launch'),
    ('talk', 'a', null, null), ('title', 'a', null, null)`)
  const messages: [id: string, session: string, task: string | null, at: string, input: number, write5m: number, write1h: number, read: number, output: number][] = [
    // Before the period: only in what ABC-1 took in all.
    ['old', 'task', 'ABC-1', '2026-11-01T12:00:00Z', 2_000_000, 0, 0, 0, 0],
    ['m1', 'task', 'ABC-1', '2026-11-03T12:00:00Z', 1_000_000, 1_000_000, 1_000_000, 2_000_000, 1_000_000],
    ['m2', 'relay', 'ABC-1', '2026-11-03T14:00:00Z', 1_000_000, 0, 0, 0, 0],
    ['n1', 'fresh', 'ABC-2', '2026-11-03T15:00:00Z', 1_000_000, 0, 0, 0, 0],
    // A chat's session in a checkout left on a task branch is still a chat's.
    ['c1', 'talk', 'ABC-1', '2026-11-04T12:00:00Z', 20_000_000, 0, 0, 0, 0],
    ['x1', 'title', null, '2026-11-04T13:00:00Z', 500_000, 0, 0, 0, 0],
    ['end', 'fresh', 'ABC-2', '2026-11-05T00:00:00Z', 9_000_000, 0, 0, 0, 0],
  ]
  for (const [id, session, task, at, input, write5m, write1h, read, output] of messages) {
    await db.query(`insert into messages (message_id, session_id, account, project_dir, task, at, model, input, cache_write_5m, cache_write_1h, cache_read, output)
      values ($1, $2, 'a', 'C:/abc', $3, $4, 'qwen-9', $5, $6, $7, $8, $9)`, [id, session, task, at, input, write5m, write1h, read, output])
  }
  await db.query(CHAT_SESSIONS, [JSON.stringify([{ session: 'talk', chat: 'chat-000000000001' }])])
  await db.exec(`insert into tasks (task, title, done) values ('ABC-1', 'Order lines', true), ('ABC-2', 'Refund button', false)`)
  await db.exec(`insert into limit_shares_stored (account, span, since, till, message_id, session_id, task, share) values
    ('a', '5h', '2026-11-03', '2026-11-04', 'm1', 'task', 'ABC-1', 40), ('a', '7d', '2026-11-03', '2026-11-04', 'm1', 'task', 'ABC-1', 4)`)
  await db.exec(`insert into warm_pings (session_id, at, account, task, model, input, cache_write_5m, cache_write_1h, cache_read, output)
    values ('talk', '2026-11-04T12:50:00Z', 'a', 'chat-000000000001', 'qwen-9', 0, 0, 0, 2000000, 0)`)
  await db.exec(SESSION_FOLDERS)
  await syncPrices(db)
  reader = new StatsReader({ host: 'localhost', port: 1, database: 'tally', user: 'reader', password: 'fake' },
    () => ({ ABC: 'C:/abc' }), () => parseConfig({ projects: [] }).stats)
  reader.chatFaces = async () => ({ 'chat-000000000001': { projectId: 'guid-abc', title: 'Sketch the export' } })
  spent = data(await reader.spent('ABC', FROM, TO))
}, 30_000)

afterAll(async () => { await db?.close() })

it('gives a row to each task and chat and one to the rest, the dearest first', () => {
  expect(spent.rows.map(({ what, id, usd }) => [what, id, usd])).toEqual([
    ['chat', 'chat-000000000001', 21],
    ['task', 'ABC-1', 12],
    ['task', 'ABC-2', 1],
    ['other', '', 0.5],
  ])
  expect(spent.usd).toBeCloseTo(34.5)
  expect(spent.tokens).toBe(30_500_000)
})

it('splits a row by the kinds of tokens: cache writes, cache reads, output, input', () => {
  expect(row('ABC-1').kinds).toEqual([7, 1, 2, 2].map((value) => expect.closeTo(value)))
  expect(row('chat-000000000001').kinds).toEqual([0, 1, 0, 20].map((value) => expect.closeTo(value)))
})

it('counts the sessions, the limit shares and the total of a task that began before the period', () => {
  expect(row('ABC-1')).toMatchObject({ sessions: 2, limit5h: 40, limit: 4, all: 14 })
  expect(row('ABC-2')).toMatchObject({ sessions: 1, limit5h: null, limit: null, all: null })
})

it('names a task by Tally and says whether it is done, a chat as Even Keel does', () => {
  expect(row('ABC-1')).toMatchObject({ title: 'Order lines', done: true, project: null })
  expect(row('ABC-2')).toMatchObject({ title: 'Refund button', done: false })
  expect(row('chat-000000000001')).toMatchObject({ title: 'Sketch the export', project: 'guid-abc' })
})

it('is empty for a project that spent nothing', async () => {
  expect(data(await reader.spent('XYZ', FROM, TO))).toEqual({ usd: 0, tokens: 0, rows: [] })
})
