import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { expect, it } from 'vitest'
import type { LaunchEntry } from '../../src/chain/dispatcher.js'
import { TallyDb } from './db.js'
import { openLocalTally } from './local.js'
import { launchMap } from './parse.js'

const journal = [
  { at: '2026-10-03T10:00:00.000Z', project: 'p1', task: 'BTN-FIX', sessionId: 'f1', commit: 'aaa' },
  { at: '2026-10-03T10:10:00.000Z', project: 'p1', task: 'BTN-FIX', sessionId: 'f1', reason: 'landed', commit: 'bbb' },
  { at: '2026-10-03T11:00:00.000Z', project: 'p1', task: 'BTN-FIX', sessionId: 'f2', commit: 'ccc' },
  { at: '2026-10-03T12:00:00.000Z', project: 'p1', task: 'BTN-46', sessionId: 's1' },
] as LaunchEntry[]

// Rows a collector wrote before fixes were numbered (BTN-1955): every fix session under the one name.
const OLD_ROWS = `
insert into sessions (session_id, account, launch_task, launch_reason) values
  ('f1', 'global', 'BTN-FIX', 'launch'), ('f2', 'global', 'BTN-FIX', 'launch'), ('s1', 'global', 'BTN-46', 'launch');
insert into messages (message_id, session_id, account, task, at, input, cache_write_5m, cache_write_1h, cache_read, output) values
  ('m1', 'f1', 'global', 'BTN-FIX', '2026-10-03T10:01:00Z', 1, 0, 0, 0, 1),
  ('m2', 'f2', 'global', 'BTN-FIX', '2026-10-03T11:01:00Z', 1, 0, 0, 0, 1),
  ('m3', 's1', 'global', 'BTN-46', '2026-10-03T12:01:00Z', 1, 0, 0, 0, 1);
insert into tool_calls (tool_use_id, session_id, message_id, task) values ('t1', 'f2', 'm2', 'BTN-FIX'), ('t2', 's1', 'm3', 'BTN-46');
insert into warm_pings (session_id, at, account, task, input, cache_write_5m, cache_write_1h, cache_read, output) values
  ('f1', '2026-10-03T10:05:00Z', 'global', 'BTN-FIX', 1, 0, 0, 0, 1);
insert into handoffs (session_id, previous, task, reason, source, prompt) values ('f2', 'f1', 'BTN-FIX', 'checkpoint', 'even-keel', 'x');`

it('moves the rows of old fix sessions onto their episodes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-fix-episodes-'))
  const local = await openLocalTally(join(dir, 'db'), () => {})
  const db = await TallyDb.connect(local.settings)
  const client = new pg.Client(local.settings)
  try {
    await db.migrate()
    await client.connect()
    await client.query(OLD_ROWS)
    expect(await db.syncLaunches(launchMap(journal))).toBe(2)
    const tasks = async (sql: string) => (await client.query<{ id: string; task: string }>(sql)).rows.map((row) => [row.id, row.task])
    expect(await tasks('select session_id as id, launch_task as task from sessions order by 1')).toEqual([['f1', 'BTN-FIX.1'], ['f2', 'BTN-FIX.2'], ['s1', 'BTN-46']])
    expect(await tasks('select message_id as id, task from messages order by 1')).toEqual([['m1', 'BTN-FIX.1'], ['m2', 'BTN-FIX.2'], ['m3', 'BTN-46']])
    expect(await tasks('select tool_use_id as id, task from tool_calls order by 1')).toEqual([['t1', 'BTN-FIX.2'], ['t2', 'BTN-46']])
    expect(await tasks('select session_id as id, task from warm_pings')).toEqual([['f1', 'BTN-FIX.1']])
    expect(await tasks('select session_id as id, task from handoffs')).toEqual([['f2', 'BTN-FIX.2']])
    expect(await db.syncLaunches(launchMap(journal))).toBe(0)
  } finally {
    await client.end()
    await db.close()
    await local.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
