import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SESSION_FOLDERS } from '../../tally/src/db.js'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { syncPrices } from '../../tally/src/stored.js'
import { ATTRIBUTION_MARK, attributionKey, refreshAttribution, type AttributionInputs } from './attribution.js'
import { ATTRIBUTED_BASE, BASE, attributed, excludingProjects, onMachine } from './base-sql.js'

// The stored attribution (BTN-2039) against BASE's own on the cases BASE resolves: a task key, a project folder, a
// folder group, a session that ran cd, a test run in another session's temp folder.
const PARENT = 'abcdef12-0000-4000-8000-000000000000'
const INPUTS: AttributionInputs = {
  keys: ['BTN'],
  dirs: ['/projects/even-keel'],
  folders: ['/work/app', '/work/relay', '/users/john/.claude/jobs/abcdef12/tmp/repo'],
  labels: ['App', 'Relay', 'repo'],
}
const READ = `select message_id, project, task, $3::text as zone from base order by message_id`
const params = (inputs: AttributionInputs = INPUTS) => [inputs.keys, inputs.dirs, 'UTC', 'all', null, inputs.folders, inputs.labels]

describe('stored attribution', () => {
  let db: PGlite
  const client = { query: (sql: string, values?: unknown[]) => db.query(sql, values) as never }
  const rows = async (sql: string, inputs?: AttributionInputs) => (await db.query(sql, params(inputs))).rows
  const message = (id: string, session: string, dir: string, task: string | null) =>
    db.query(
      `insert into messages (message_id, session_id, account, project_dir, task, at, input, cache_write_5m, cache_write_1h, cache_read, output)
       values ($1, $2, 'a', $3, $4, '2026-10-01T10:00:00Z', 0, 0, 0, 0, 0)`,
      [id, session, dir, task],
    )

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

  it("gives every message BASE's project and task and marks the inputs", async () => {
    expect(await refreshAttribution(client, INPUTS)).toEqual({ whole: true, changed: 6 })
    const live = await rows(`${BASE} ${READ}`)
    expect(live.map((row) => (row as { project: string }).project)).toEqual(['BTN', 'BTN', 'BTN', 'BTN', 'App', 'App'])
    expect(await rows(`${ATTRIBUTED_BASE} ${READ}`)).toEqual(live)
    const mark = await db.query('select value from tally_meta where name = $1', [ATTRIBUTION_MARK])
    expect(mark.rows).toEqual([{ value: attributionKey(INPUTS) }])
  })

  it('rewrites only what changed and drops the rows of responses gone', async () => {
    await refreshAttribution(client, INPUTS)
    expect((await refreshAttribution(client, INPUTS)).changed).toBe(0)
    // The session's task moves with its message, h1 with it: three rows.
    await db.exec(`update messages set task = 'GHT-3' where message_id = 'h2'; delete from messages where message_id = 'w2'`)
    await syncPrices(db)
    expect(await refreshAttribution(client, INPUTS)).toEqual({ whole: false, changed: 3 })
    expect(await rows(`${ATTRIBUTED_BASE} ${READ}`)).toEqual(await rows(`${BASE} ${READ}`))
    expect((await db.query(`select 1 from message_projects where message_id = 'w2'`)).rows).toEqual([])
  })

  it('follows other inputs and marks them instead', async () => {
    const other = { ...INPUTS, keys: ['BTN', 'GHT'], dirs: ['/projects/even-keel', '/nowhere'] }
    expect((await refreshAttribution(client, other)).changed).toBeGreaterThan(0)
    expect(await rows(`${ATTRIBUTED_BASE} ${READ}`, other)).toEqual(await rows(`${BASE} ${READ}`, other))
    expect(attributionKey(other)).not.toBe(attributionKey(INPUTS))
    const mark = await db.query('select value from tally_meta where name = $1', [ATTRIBUTION_MARK])
    expect(mark.rows).toEqual([{ value: attributionKey(other) }])
  })

  it('takes the excluded projects and the machine filter as BASE does', async () => {
    await refreshAttribution(client, INPUTS)
    const sql = onMachine(excludingProjects(attributed(`${BASE} ${READ}`), 8), 9)
    expect(sql.startsWith(ATTRIBUTED_BASE.slice(0, 40))).toBe(true)
    const shown = await db.query<{ project: string }>(sql, [...params(), ['BTN'], null])
    expect(shown.rows.map((row) => row.project)).toEqual(['?', '?', 'App'])
    expect((await db.query(sql, [...params(), [], 'machine-far'])).rows).toEqual([])
  })

  it('stores a response of a machine elsewhere by the folder on that machine (EKR-260)', async () => {
    const inputs = { ...INPUTS, keys: ['BTN', 'XYZ'], dirs: ['/projects/even-keel', 'far-machine/projects/even-keel'], folders: ['far-machine/work/app'], labels: ['Far app'] }
    await db.exec(`insert into sessions (session_id, account, machine) values ('far', 'a@far-machine', 'far-machine'), ('far-app', 'a@far-machine', 'far-machine')`)
    await message('f1', 'far', 'D:\\Projects\\even-keel', null)
    await message('f2', 'far-app', 'D:\\Work\\App', null)
    await db.exec(SESSION_FOLDERS)
    await syncPrices(db)
    await refreshAttribution(client, inputs)
    const stored = (await rows(`${ATTRIBUTED_BASE} ${READ}`, inputs)) as { message_id: string; project: string }[]
    expect(stored).toEqual(await rows(`${BASE} ${READ}`, inputs))
    const projects = Object.fromEntries(stored.map((row) => [row.message_id, row.project]))
    expect(projects).toMatchObject({ p1: 'BTN', f1: 'XYZ', f2: 'Far app' })
    expect(projects.w1).not.toBe('Far app')
  })

  it('leaves a query that does not start with BASE as it is', () => {
    expect(attributed('select 1')).toBe('select 1')
  })
})
