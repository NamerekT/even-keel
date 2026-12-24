import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { syncPrices } from '../../tally/src/stored.js'
import { parseConfig } from '../config.js'
import { StatsReader } from './reader.js'

// "Usually" of a command in the session feed (BTN-1303): the median of its past runs in the project.

const proxy = vi.hoisted(() => ({ query: null as null | ((sql: string, params?: unknown[]) => Promise<unknown>) }))
vi.mock('pg', () => ({ default: { Client: class {}, Pool: class {
  on() {}
  end() { return Promise.resolve() }
  query(sql: string, params?: unknown[]) { return proxy.query!(sql, params) }
} } }))

let db: PGlite
let runs = 0

const reader = () => new StatsReader({ host: 'localhost', port: 1, database: 'tally', user: 'reader', password: 'fake' },
  () => ({ ABC: 'C:/abc', XYZ: 'C:/xyz' }), () => parseConfig({ projects: [] }).stats)

const session = async (id: string, dir: string) => {
  await db.query(`insert into sessions (session_id, account, project_dir) values ($1, 'acc', $2)`, [id, dir])
  await db.query(`insert into messages (message_id, session_id, account, project_dir, at, model, input, cache_write_5m, cache_write_1h, cache_read, output)
    values ($1, $2, 'acc', $3, '2026-11-03T12:00:00Z', 'qwen-9', 1, 0, 0, 0, 0)`, [`${id}-m`, id, dir])
}

const run = async (sessionId: string, command: string, seconds: number, extra: { mode?: string; endBy?: string; outcome?: string | null } = {}) => {
  const id = `run-${++runs}`
  await db.query(`insert into tool_calls (tool_use_id, session_id, message_id, name, at) values ($1, $2, $3, 'Bash', '2026-11-03T12:00:00Z')`, [id, sessionId, `${sessionId}-m`])
  await db.query(`insert into step_runs (tool_use_id, session_id, agent_id, step, signature, command, started_at, ended_at, seconds, mode, end_by, outcome, place, polls)
    values ($1, $2, '', null, 'sig', $3, '2026-11-03T12:00:00Z', '2026-11-03T12:01:00Z', $4, $5, $7, $6, 'p', 0)`,
  [id, sessionId, command, seconds, extra.mode ?? 'foreground', extra.outcome === undefined ? 'ok' : extra.outcome, extra.endBy ?? 'result'])
}

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  proxy.query = (sql, params) => db.query(sql, params)
  await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values ('qwen-9', 1, 1, 0.1, 0, 0)`)
  await session('one', 'C:/abc')
  await session('two', 'C:/abc')
  await session('now', 'C:/abc')
  await session('other', 'C:/xyz')
  for (const seconds of [30, 40, 50]) await run('one', 'npm test', seconds)
  await run('two', 'npm test', 1000, { outcome: 'killed' })
  for (const endBy of ['open', 'poll']) await run('two', 'npm test', 1000, { mode: 'background', endBy, outcome: null })
  await run('two', 'npm test', 1000, { mode: 'background', endBy: 'notification', outcome: 'killed' })
  for (const seconds of [300, 360, 420]) await run('two', 'npm run e2e', seconds, { mode: 'background', endBy: 'notification' })
  await run('now', 'npm test', 1000)
  for (const seconds of [1, 2]) await run('one', 'npm run typecheck', seconds)
  await run('other', 'npm run typecheck', 3)
  for (const seconds of [10, 12, 14]) await run('two', `npm run lint ${'x'.repeat(400)}`.slice(0, 300), seconds)
  await syncPrices(db)
}, 30_000)

afterAll(async () => { await db?.close() })

it("takes the median of a command's runs in the project's other sessions, from three runs on, a background one by its notice alone", async () => {
  const long = `npm run lint ${'x'.repeat(400)}`
  const answer = await reader().usual('ABC', 'now', ['npm test', 'npm run typecheck', 'npm run e2e', long, 'git status'])
  expect(answer).toEqual({ state: 'ok', data: { 'npm test': 40, 'npm run e2e': 360, [long]: 12 } })
})

it('takes in the runs of the session asked for only from another one', async () => {
  const answer = await reader().usual('ABC', 'one', ['npm test'])
  expect(answer).toEqual({ state: 'ok', data: {} })
})
