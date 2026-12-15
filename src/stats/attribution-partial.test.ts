import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SESSION_FOLDERS } from '../../tally/src/db.js'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { syncPrices } from '../../tally/src/stored.js'
import { refreshAttribution, type AttributionInputs } from './attribution.js'
import { BASE } from './base-sql.js'

// The refresh of only the queued responses (BTN-2152) against a whole one: after each change the stored rows equal
// BASE's attribution of every response, row by row, and the refresh did not go over all of them.
const PARENT = 'abcdef12-0000-4000-8000-000000000000'
const INPUTS: AttributionInputs = {
  keys: ['BTN'],
  dirs: ['/projects/even-keel'],
  folders: ['/work/app', '/work/relay', '/users/john/.claude/jobs/abcdef12/tmp/repo'],
  labels: ['App', 'Relay', 'repo'],
}
const params = (inputs: AttributionInputs) => [inputs.keys, inputs.dirs, 'UTC', 'all', null, inputs.folders, inputs.labels]

describe('stored attribution, refreshed in part', () => {
  let db: PGlite
  const client = { query: (sql: string, values?: unknown[]) => db.query(sql, values) as never }
  const message = (id: string, session: string, dir: string, task: string | null, at = '2026-10-01T10:00:00Z') =>
    db.query(
      `insert into messages (message_id, session_id, account, project_dir, task, at, input, cache_write_5m, cache_write_1h, cache_read, output)
       values ($1, $2, 'a', $3, $4, $5, 0, 0, 0, 0, 0)`,
      [id, session, dir, task, at],
    )
  const stored = async () => (await db.query('select message_id, task, project from message_projects order by message_id')).rows
  const live = async (inputs: AttributionInputs) =>
    (await db.query(`${BASE} select message_id, task, project, $3::text as zone from base order by message_id`, params(inputs))).rows.map(
      (row) => {
        const { zone: _zone, ...rest } = row as { zone: string }
        return rest
      },
    )
  const queued = async () =>
    Number((await db.query<{ n: number }>('select (select count(*) from stale_project_messages) + (select count(*) from stale_project_sessions) as n')).rows[0]!.n)
  /** The change, the prices after it as the collector and a machine's post store them, then the refresh. */
  const after = async (change: string, inputs = INPUTS) => {
    await db.exec(change)
    await db.exec(SESSION_FOLDERS)
    await syncPrices(db)
    const refreshed = await refreshAttribution(client, inputs)
    expect(await stored()).toEqual(await live(inputs))
    expect(await queued()).toBe(0)
    return refreshed
  }

  beforeAll(async () => {
    db = await PGlite.create()
    await db.exec(`set timezone = 'UTC'`)
    await migrate(pgliteDb(db))
    await db.exec(`insert into sessions (session_id, account, launch_task) values
      ('wander', 'a', null), ('${PARENT}', 'a', 'BTN-65'), ('child', 'a', null), ('hand', 'a', null)`)
    await message('w1', 'wander', 'D:\\Work\\App', null)
    await message('w2', 'wander', 'D:\\Work\\Relay', null)
    await message('p1', PARENT, 'D:\\Projects\\even-keel', null)
    await message('k1', 'child', 'C:\\Users\\John\\.claude\\jobs\\abcdef12\\tmp\\repo', 'GHT-17')
    await message('h1', 'hand', 'D:\\Projects\\even-keel\\web', null)
    await message('h2', 'hand', 'D:\\Projects\\even-keel\\web', 'BTN-7')
    await db.exec(SESSION_FOLDERS)
    await syncPrices(db)
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  it('goes over every response while the stored mark is not of these inputs', async () => {
    expect(await refreshAttribution(client, INPUTS)).toEqual({ whole: true, changed: 6 })
    expect(await stored()).toEqual(await live(INPUTS))
    expect(await queued()).toBe(0)
    expect(await refreshAttribution(client, INPUTS)).toEqual({ whole: false, changed: 0 })
  })

  it('takes a new response, in a session known and in a new one', async () => {
    const refreshed = await after(`
      insert into sessions (session_id, account) values ('fresh', 'a');
      insert into messages (message_id, session_id, account, project_dir, task, at, input, cache_write_5m, cache_write_1h, cache_read, output) values
        ('w3', 'wander', 'a', 'D:\\Work\\Relay', null, '2026-10-01T11:00:00Z', 0, 0, 0, 0, 0),
        ('f1', 'fresh', 'a', 'D:\\Work\\Relay', null, '2026-10-01T11:00:00Z', 0, 0, 0, 0, 0)`)
    expect(refreshed).toEqual({ whole: false, changed: 2 })
  })

  it("follows a session's new task to every response of it", async () => {
    expect(await after(`update messages set task = 'GHT-3' where message_id = 'h2'`)).toEqual({ whole: false, changed: 2 })
  })

  it("follows a session's launch task and its folder", async () => {
    expect((await after(`update sessions set launch_task = 'BTN-80' where session_id = 'wander'`)).changed).toBe(3)
    expect((await after(`update sessions set project_dir = 'D:\\Work\\App' where session_id = 'fresh'`)).changed).toBe(1)
  })

  it("moves the responses run in a session's temp folder with that session's task and folder", async () => {
    // Neither child nor its response is written: only the parent.
    expect((await after(`update sessions set launch_task = 'BTN-99' where session_id = '${PARENT}'`)).changed).toBe(2)
    expect(await stored()).toContainEqual({ message_id: 'k1', task: 'BTN-99', project: 'BTN' })
    expect((await after(`update sessions set launch_task = null, project_dir = 'D:\\Work\\App' where session_id = '${PARENT}'`)).changed).toBe(2)
    expect(await stored()).toContainEqual({ message_id: 'k1', task: 'GHT-17', project: 'App' })
  })

  it('drops the rows of responses gone, with or without their prices stored again', async () => {
    await db.exec(`delete from messages where message_id = 'w2'`)
    // Before the price refresh: the stored price is still there, the response is not.
    expect(await refreshAttribution(client, INPUTS)).toEqual({ whole: false, changed: 1 })
    expect(await stored()).toEqual(await live(INPUTS))
    expect(await after(`delete from messages where message_id = 'f1'`)).toEqual({ whole: false, changed: 1 })
    expect(await stored()).not.toContainEqual(expect.objectContaining({ message_id: 'f1' }))
  })

  it('queues nothing for a new price that leaves the task', async () => {
    await db.exec(`update message_prices set cost = 1 where message_id = 'w1'`)
    expect(await queued()).toBe(0)
  })

  it('goes over every response again for other inputs', async () => {
    const other = { ...INPUTS, keys: ['BTN', 'GHT'], dirs: ['/projects/even-keel', '/nowhere'] }
    const refreshed = await after(`update messages set task = 'GHT-4' where message_id = 'w1'`, other)
    expect(refreshed.whole).toBe(true)
    expect(refreshed.changed).toBeGreaterThan(0)
  })
})
