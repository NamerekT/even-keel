import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { compact } from './compact.js'
import { backfillSessionLoads } from './db-leak-inputs.js'
import { migrate, pgliteDb, STEPS } from './migrations.js'

// Schema step 27 (BTN-2032): the MCP servers and skills each session had loaded, for "Connected but barely used".

const at = '2026-12-01T10:00:00.000Z'
const attachment = (uuid: string, session: string, body: Record<string, unknown>) =>
  ({ type: 'attachment', uuid, sessionId: session, timestamp: at, attachment: body })

const delta = attachment('d1', 's1', {
  type: 'deferred_tools_delta',
  addedLines: ['CronCreate', 'mcp__plugin_tasks_tasks__task_read', 'mcp__plugin_tasks_tasks__task_update', 'mcp__docs-search__find'],
})
const snapshot = attachment('p1', 's1', { type: 'prompt_snapshot', tools: [{ name: 'Read' }, { name: 'mcp__browser__click', description: 'x' }] })
const skills = attachment('k1', 's1', { type: 'skill_listing', content: `- coding: ${'x'.repeat(3000)}`, names: ['coding', 'tasks:task'] })
const other = attachment('o1', 's2', { type: 'skill_listing', content: '- coding: x', names: ['coding'] })
const noise = attachment('n1', 's2', { type: 'hook_additional_context', content: ['mcp__fake__tool'] })

const LOADS = 'select session_id, kind, name from session_loads order by session_id, kind, name'
const expected = [
  { session_id: 's1', kind: 'mcp', name: 'browser' },
  { session_id: 's1', kind: 'mcp', name: 'docs-search' },
  { session_id: 's1', kind: 'mcp', name: 'plugin_tasks_tasks' },
  { session_id: 's1', kind: 'skill', name: 'coding' },
  { session_id: 's1', kind: 'skill', name: 'tasks:task' },
  { session_id: 's2', kind: 'skill', name: 'coding' },
]

async function insert(db: PGlite, raws: Record<string, unknown>[]): Promise<void> {
  for (const raw of raws) await db.query('insert into lines (uuid, session_id, type, at) values ($1, $2, $3, $4)', [raw.uuid, raw.sessionId, raw.type, at])
  // One statement for every raw row, as a batch writes them: the trigger sees them all at once.
  await db.query('insert into line_raws (uuid, raw) select x.uuid, x.raw from jsonb_to_recordset($1::jsonb) as x(uuid text, raw jsonb)',
    [JSON.stringify(raws.map((raw) => ({ uuid: raw.uuid, raw: compact(raw) })))])
}

it('records what a session had loaded as its raw rows come in', async () => {
  const db = await PGlite.create()
  try {
    await migrate(pgliteDb(db))
    await insert(db, [delta, snapshot, skills, other, noise])
    expect((await db.query(LOADS)).rows).toEqual(expected)
  } finally {
    await db.close()
  }
}, 60_000)

it('fills the sessions of a v26 database from their raw rows, a batch of sessions at a time', async () => {
  const db = await PGlite.create()
  try {
    await migrate(pgliteDb(db), STEPS.slice(0, 26))
    await insert(db, [delta, snapshot, skills, other, noise])
    await db.query(`insert into sessions (session_id, account) values ('s1', 'global'), ('s2', 'global')`)
    await migrate(pgliteDb(db))
    expect((await db.query(LOADS)).rows).toEqual([])

    const queryable = pgliteDb(db)
    expect(await backfillSessionLoads(queryable, '', 1)).toBe('s1')
    expect(await backfillSessionLoads(queryable, 's1', 1)).toBe('s2')
    expect(await backfillSessionLoads(queryable, 's2', 1)).toBeNull()
    expect((await db.query(LOADS)).rows).toEqual(expected)
  } finally {
    await db.close()
  }
}, 60_000)
