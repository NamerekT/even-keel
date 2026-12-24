import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { SESSION_FOLDERS } from '../../tally/src/db.js'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { syncPrices } from '../../tally/src/stored.js'
import { parseConfig } from '../config.js'
import type { ProjectFolder, StatsAnswer } from './model.js'
import { StatsReader } from './reader.js'

// The project of a chat without a task on machines elsewhere (EKR-260): the hub on Linux, two machines on Windows.
const proxy = vi.hoisted(() => ({ query: null as null | ((sql: string, params?: unknown[]) => Promise<unknown>) }))
vi.mock('pg', () => ({ default: { Client: class {}, Pool: class {
  on() {}
  end() { return Promise.resolve() }
  query(sql: string, params?: unknown[]) { return proxy.query!(sql, params) }
} } }))

const DESK = '11111111-1111-4111-8111-111111111111'
const LAPTOP = '22222222-2222-4222-8222-222222222222'
const FOLDERS: ProjectFolder[] = [
  { key: 'ABC', machine: DESK, folder: 'D:\\Work\\example' },
  { key: 'ABC', machine: LAPTOP, folder: 'C:\\code\\abc-copy' },
  { key: 'XYZ', machine: LAPTOP, folder: 'D:\\Work\\example' },
]

type Session = [id: string, machine: string | null, folder: string, task?: string]
const SESSIONS: Session[] = [
  ['hub', null, '/srv/abc'],
  ['desk', DESK, 'D:\\Work\\example'],
  ['desk-spelled', DESK, 'd:/work/Example/web'],
  ['desk-task', DESK, 'D:\\Work\\example', 'ABC-7'],
  ['laptop', LAPTOP, 'c:\\Code\\abc-copy\\docs'],
  ['laptop-same-path', LAPTOP, 'D:\\Work\\example'],
  ['laptop-hub-path', LAPTOP, 'C:\\srv\\abc'],
  ['desk-other', DESK, 'D:\\Notes\\diary'],
  ['desk-moved', DESK, 'D:\\Old\\place'],
  ['cccccccc-parent', DESK, 'D:\\Work\\example\\server'],
  ['desk-child', DESK, 'C:\\Users\\John\\.claude\\jobs\\cccccccc\\tmp\\repo'],
]

let db: PGlite
let elsewhere: ProjectFolder[]
let moves: Record<string, string> = {}
const filter = { scope: 'all' as const, account: null, tz: 'UTC' }
const query = { ...filter, from: '2026-11-01', to: '2026-11-07' }
const data = <T,>(answer: StatsAnswer<T>): T => {
  if (answer.state !== 'ok') throw new Error(JSON.stringify(answer))
  return answer.data
}
let reader: StatsReader

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  proxy.query = (sql, params) => db.query(sql, params)
  for (const [id, machine, folder, task] of SESSIONS) {
    const account = machine === null ? 'global' : `global@${machine}`
    await db.query('insert into sessions (session_id, account, machine) values ($1, $2, $3)', [id, account, machine])
    await db.query(`insert into messages (message_id, session_id, account, project_dir, task, at, model, input, cache_write_5m, cache_write_1h, cache_read, output, machine)
      values ($1, $1, $2, $3, $4, '2026-11-03T12:00:00Z', 'claude-sonnet-4-5', 1000, 0, 0, 0, 100, $5)`, [id, account, folder, task ?? null, machine])
  }
  await db.exec(SESSION_FOLDERS)
  await syncPrices(db)
}, 30_000)

beforeEach(() => {
  elsewhere = FOLDERS
  moves = {}
  reader = new StatsReader({ host: 'localhost', port: 1, database: 'tally', user: 'reader', password: 'fake' },
    () => ({ ABC: '/srv/abc', XYZ: '/srv/xyz' }), () => ({ ...parseConfig({ projects: [] }).stats, moves }), undefined, undefined, undefined, () => 'hub-machine',
    undefined, undefined, () => elsewhere)
})

afterAll(async () => { await db?.close() })

const sessionsBy = async () => {
  const { projects, cells } = data(await reader.history(filter))
  return Object.fromEntries(projects.map((project, index) => [project, cells.filter((cell) => cell[1] === index).reduce((sum, cell) => sum + cell[3], 0)]))
}
const sessionsOf = async (project: string, machine?: string) =>
  data(await reader.period({ ...query, projects: [project], ...(machine === undefined ? {} : { machine }) })).current.sessions

it("counts a chat under the project whose folder holds it on the chat's own machine", async () => {
  expect(await sessionsBy()).toEqual({ ABC: 7, XYZ: 1, abc: 1, diary: 1, place: 1 })
})

it('filters by project the same way, the same path being another project on another machine', async () => {
  expect(await sessionsOf('ABC', DESK)).toBe(5)
  expect(await sessionsOf('ABC', LAPTOP)).toBe(1)
  expect(await sessionsOf('XYZ', DESK)).toBe(0)
  expect(await sessionsOf('XYZ', LAPTOP)).toBe(1)
})

it('takes a change of the folders at once, over all the history', async () => {
  elsewhere = []
  expect(await sessionsOf('ABC')).toBe(2)
  elsewhere = FOLDERS
  expect(await sessionsOf('ABC')).toBe(7)
})

it('moves a folder of a machine into the project there or, by its path on the hub, into the hub project', async () => {
  moves = { 'D:\\Old\\place': 'D:\\Work\\example' }
  expect(await sessionsBy()).toMatchObject({ ABC: 8 })
  moves = { 'D:\\Old\\place': '/srv/xyz' }
  expect(await sessionsBy()).toMatchObject({ ABC: 7, XYZ: 2 })
})
