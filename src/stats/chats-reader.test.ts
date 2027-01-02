import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { CHAT_SESSIONS } from '../../tally/src/chat-sessions.js'
import { SESSION_FOLDERS } from '../../tally/src/db.js'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { syncPrices } from '../../tally/src/stored.js'
import { parseConfig } from '../config.js'
import { StatsReader } from './reader.js'
import type { StatsAnswer } from './model.js'

// Project chats on /stats (BTN-1233, BTN-2791): a row a chat next to the tasks, never in a task's row.

const proxy = vi.hoisted(() => ({ query: null as null | ((sql: string, params?: unknown[]) => Promise<unknown>) }))
vi.mock('pg', () => ({ default: { Client: class {}, Pool: class {
  on() {}
  end() { return Promise.resolve() }
  query(sql: string, params?: unknown[]) { return proxy.query!(sql, params) }
} } }))

let db: PGlite
let reader: StatsReader
const query = { scope: 'all' as const, account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-07', projects: null }
const data = <T,>(answer: StatsAnswer<T>): T => {
  if (answer.state !== 'ok') throw new Error(JSON.stringify(answer))
  return answer.data
}

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  proxy.query = (sql, params) => db.query(sql, params)
  await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values ('qwen-9', 1, 1, 0, 0, 0)`)
  await db.exec(`insert into sessions (session_id, account, launch_task, launch_reason) values
    ('task', 'a', 'ABC-1', 'launch'), ('talk', 'a', null, null), ('again', 'a', null, null), ('other', 'a', null, null), ('older', 'a', null, null)`)
  // The checkout of the chat `talk` was left on a task branch: its messages carry that task, and it is still a chat's.
  const messages: [id: string, session: string, dir: string, task: string | null, at: string, input: number][] = [
    ['m1', 'task', 'C:/abc/.claude/worktrees/abc-1', 'ABC-1', '2026-11-03T12:00:00Z', 4_000_000],
    ['c1', 'talk', 'C:/abc', 'ABC-1', '2026-11-03T13:00:00Z', 1_000_000],
    ['c2', 'again', 'C:/abc', null, '2026-11-04T13:00:00Z', 2_000_000],
    ['c3', 'other', 'C:/def', null, '2026-11-04T14:00:00Z', 1_000_000],
    ['c4', 'older', 'C:/abc', null, '2026-10-20T14:00:00Z', 5_000_000],
  ]
  for (const [id, session, dir, task, at, input] of messages) {
    await db.query(`insert into messages (message_id, session_id, account, project_dir, task, at, model, input, cache_write_5m, cache_write_1h, cache_read, output)
      values ($1, $2, 'a', $3, $4, $5, 'qwen-9', $6, 0, 0, 0, 0)`, [id, session, dir, task, at, input])
  }
  await db.query(CHAT_SESSIONS, [JSON.stringify([
    { session: 'talk', chat: 'chat-000000000001' },
    { session: 'again', chat: 'chat-000000000001' },
    { session: 'other', chat: 'chat-000000000002' },
    { session: 'older', chat: 'chat-000000000003' },
  ])])
  await db.exec(`update sessions set custom_title = 'Export format' where session_id = 'again'`)
  await db.exec(`update sessions set prompt = 'Why does the sign-in expire?' where session_id = 'other'`)
  await db.exec(`insert into limit_shares_stored (account, span, since, till, message_id, session_id, task, share) values
    ('a', '5h', '2026-11-03', '2026-11-04', 'm1', 'task', 'ABC-1', 40), ('a', '7d', '2026-11-03', '2026-11-04', 'm1', 'task', 'ABC-1', 4),
    ('a', '5h', '2026-11-03', '2026-11-04', 'c1', 'talk', null, 30), ('a', '7d', '2026-11-03', '2026-11-04', 'c1', 'talk', null, 3),
    ('a', '5h', '2026-11-04', '2026-11-05', 'c2', 'again', null, 210), ('a', '7d', '2026-11-04', '2026-11-05', 'c2', 'again', null, 0.5)`)
  // A main thread's compaction of each of the chat's sessions, and an agent's, which is not counted.
  await db.exec(`insert into compaction_nodes (uuid, kind, parent, session_id, agent_id, at, meta) values
    ('k1', 'system', null, 'talk', null, '2026-11-03T13:30:00Z', '{"trigger":"auto"}'),
    ('k2', 'system', null, 'again', null, '2026-11-04T13:30:00Z', '{"trigger":"manual"}'),
    ('k3', 'system', null, 'again', 'agent-1', '2026-11-04T13:40:00Z', '{"trigger":"auto"}')`)
  await db.exec(`insert into warm_pings (session_id, at, account, task, model, input, cache_write_5m, cache_write_1h, cache_read, output)
    values ('again', '2026-11-04T13:50:00Z', 'a', 'chat-000000000001', 'qwen-9', 1000000, 0, 0, 0, 0)`)
  await db.exec(SESSION_FOLDERS)
  await syncPrices(db)
  reader = new StatsReader({ host: 'localhost', port: 1, database: 'tally', user: 'reader', password: 'fake' },
    () => ({ ABC: 'C:/abc', DEF: 'C:/def' }), () => parseConfig({ projects: [] }).stats)
  // The state database knows the first chat; the second is gone with its record.
  reader.chatFaces = async () => ({ 'chat-000000000001': { projectId: 'guid-abc', title: 'Named by the user' } })
}, 30_000)

afterAll(async () => { await db?.close() })

it('gives every chat of the period its own row, and its money to no task', async () => {
  const period = data(await reader.period(query))
  expect(period.chats.map((row) => [row.chat, row.project, row.cost, row.sessions])).toEqual([
    ['chat-000000000001', 'ABC', 4, 2],
    ['chat-000000000002', 'DEF', 1, 1],
  ])
  expect(period.tasks.map((row) => [row.task, row.cost, row.sessions])).toEqual([['ABC-1', 4, 1]])
  expect(period.current.cost).toBeCloseTo(8)
})

it("takes the 5-hour and the weekly share of each chat's and task's answers", async () => {
  const period = data(await reader.period(query))
  expect(period.tasks.map((row) => [row.limit5h, row.limit])).toEqual([[40, 4]])
  expect(period.chats.map((row) => [row.limit5h, row.limit])).toEqual([[240, 3.5], [null, null]])
})

it("counts a chat's compactions and keep-warm pings, and names its last answer", async () => {
  const [chat] = data(await reader.period(query)).chats
  expect(chat).toMatchObject({ compactsAuto: 1, compactsManual: 1, warmPings: 1, warmCost: 1, lastAt: '2026-11-04T13:00:00.000Z' })
})

it("names a chat as Even Keel does, and one it has no record of by its session", async () => {
  const period = data(await reader.period(query))
  expect(period.chats.map((row) => [row.title, row.projectId])).toEqual([
    ['Named by the user', 'guid-abc'],
    ['Why does the sign-in expire?', null],
  ])
})

it("opens a chat's sessions as a task's", async () => {
  const chat = data(await reader.task('chat-000000000001'))
  expect(chat.sessions.map((each) => [each.sessionId, each.title, each.cost])).toEqual([
    ['talk', null, 1],
    ['again', 'Export format', 3],
  ])
  expect(chat.compactions.map((each) => each.sessionId)).toEqual(['talk', 'again'])
})

it('keeps to the projects asked for', async () => {
  expect(data(await reader.period({ ...query, projects: ['DEF'] })).chats.map((row) => row.project)).toEqual(['DEF'])
})
