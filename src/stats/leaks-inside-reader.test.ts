import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { SESSION_FOLDERS } from '../../tally/src/db.js'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { syncPrices } from '../../tally/src/stored.js'
import { parseConfig } from '../config.js'
import { DEFAULT_LEAK_NORMS, type LeakInside, type LeakInsideOf } from './leaks.js'
import { StatsReader } from './reader.js'

// What is inside a row of a finding (BTN-2524): the calls before the first edit, the sessions that reread a file and
// the calls of a heavy command.

const proxy = vi.hoisted(() => ({ query: null as null | ((sql: string, params?: unknown[]) => Promise<unknown>) }))
vi.mock('pg', () => ({ default: { Client: class {}, Pool: class {
  on() {}
  end() { return Promise.resolve() }
  query(sql: string, params?: unknown[]) { return proxy.query!(sql, params) }
} } }))

let db: PGlite
let reader: StatsReader

interface Call {
  id: string
  session: string
  message: string
  at: string
  name: string
  brief: string
  hash?: string
  chars?: number
  command?: string
  /** The arguments in the raw row; none — the row is not kept. */
  input?: Record<string, unknown>
}

const calls: Call[] = [
  // s1: two reads, a search and a command, then the edit that ends the ramp.
  { id: 'r1', session: 's1', message: 'm1a', at: '10:00:10', name: 'Read', brief: 'Read src/big.ts', hash: 'h1', chars: 120_000, input: { file_path: 'C:/abc/src/big.ts' } },
  { id: 'r2', session: 's1', message: 'm1a', at: '10:00:20', name: 'Read', brief: 'Read src/part.ts', hash: 'h2', chars: 8_000, input: { file_path: 'C:/abc/src/part.ts', offset: 101, limit: 300 } },
  { id: 'g1', session: 's1', message: 'm1a', at: '10:00:30', name: 'Grep', brief: 'Grep discount', chars: 40_000 },
  { id: 'c1', session: 's1', message: 'm1a', at: '10:00:40', name: 'Bash', brief: 'Bash Run the tests', command: 'npm test', chars: 100_000 },
  { id: 'x1', session: 's1', message: 'm1x', at: '10:00:45', name: 'Read', brief: 'Read src/of-a-subagent.ts', chars: 400_000 },
  { id: 'e1', session: 's1', message: 'm1b', at: '10:01:00', name: 'Edit', brief: 'Edit src/big.ts' },
  { id: 'c2', session: 's1', message: 'm1c', at: '10:02:00', name: 'Bash', brief: 'Bash Again', command: 'cd C:/abc && npm test', chars: 240_000 },
  // s2: compacted before its first edit; it reads one file three times and a part of it twice.
  { id: 'r3', session: 's2', message: 'm2a', at: '11:00:10', name: 'Read', brief: 'Read src/big.ts', hash: 'h1', chars: 120_000, input: { file_path: 'C:/abc/src/big.ts' } },
  { id: 'r4', session: 's2', message: 'm2b', at: '11:01:10', name: 'Read', brief: 'Read src/big.ts', hash: 'h1', chars: 120_000, input: { file_path: 'C:/abc/src/big.ts' } },
  { id: 'r5', session: 's2', message: 'm2b', at: '11:01:20', name: 'Read', brief: 'Read src/big.ts', hash: 'h1', chars: 120_000, input: { file_path: 'C:/abc/src/big.ts' } },
  { id: 'r6', session: 's2', message: 'm2b', at: '11:01:30', name: 'Read', brief: 'Read src/big.ts', hash: 'h1', chars: 120_000, input: { file_path: 'C:/abc/src/big.ts' } },
  { id: 'p1', session: 's2', message: 'm2b', at: '11:01:40', name: 'Read', brief: 'Read src/big.ts', hash: 'hp', chars: 4_000, input: { file_path: 'C:/abc/src/big.ts', offset: 5 } },
  { id: 'p2', session: 's2', message: 'm2b', at: '11:01:50', name: 'Read', brief: 'Read src/big.ts', hash: 'hp', chars: 4_000 },
  { id: 'e2', session: 's2', message: 'm2c', at: '11:02:00', name: 'Write', brief: 'Write src/new.ts' },
  // s3: another file only.
  { id: 'o1', session: 's3', message: 'm3a', at: '12:00:10', name: 'Read', brief: 'Read src/other.ts', hash: 'ho', chars: 100 },
  { id: 'o2', session: 's3', message: 'm3a', at: '12:00:20', name: 'Read', brief: 'Read src/other.ts', hash: 'ho', chars: 100 },
]

const day = (at: string) => `2026-11-02T${at}Z`
const quoted = (value: string | number | null | undefined) => (value == null ? 'null' : typeof value === 'number' ? String(value) : `'${value.replaceAll("'", "''")}'`)
const values = (rows: (string | number | null | undefined)[][]) => rows.map((row) => `(${row.map(quoted).join(', ')})`).join(',\n')

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  proxy.query = (sql, params) => db.query(sql, params)
  await db.exec(`insert into sessions (session_id, account, launch_task, launch_reason) values ('s1', 'a', 'ABC-1', 'launch'), ('s2', 'a', 'ABC-2', 'launch'), ('s3', 'a', 'ABC-3', 'launch')`)
  await db.exec(`insert into messages (message_id, session_id, agent_id, account, project_dir, task, at, model, input, cache_write_5m, cache_write_1h, cache_read, output) values
    ${values(([
      ['m1a', 's1', null, 'ABC-1', '10:00:00', 30_000],
      ['m1x', 's1', 'x', 'ABC-1', '10:00:42', 5_000],
      ['m1b', 's1', null, 'ABC-1', '10:00:59', 100_000],
      ['m1c', 's1', null, 'ABC-1', '10:01:59', 101_000],
      ['m2a', 's2', null, 'ABC-2', '11:00:00', 30_000],
      ['m2b', 's2', null, 'ABC-2', '11:01:00', 20_000],
      ['m2c', 's2', null, 'ABC-2', '11:01:59', 115_000],
      ['m3a', 's3', null, 'ABC-3', '12:00:00', 30_000],
    ] as const).map(([id, session, agent, task, at, input]) => [id, session, agent, 'a', 'C:/abc', task, day(at), 'claude-opus-5-5', input, 0, 0, 0, 0]))}`)
  await db.exec(`insert into tool_calls (tool_use_id, session_id, message_id, name, input_hash, brief, command, result_chars, at, is_error) values
    ${values(calls.map((each) => [each.id, each.session, each.message, each.name, each.hash ?? each.id, each.brief, each.command, each.chars, day(each.at)])).replaceAll(/\)(,?\n|$)/g, ', false)$1')}`)
  for (const each of calls.filter((call) => call.input !== undefined)) {
    await db.query('insert into lines (uuid, session_id, type, at) values ($1, $2, $3, $4)', [`l-${each.id}`, each.session, 'assistant', day(each.at)])
    await db.query('insert into line_raws (uuid, raw) values ($1, $2)', [`l-${each.id}`, { message: { content: [{ type: 'text', text: 'Reading' }, { type: 'tool_use', id: each.id, name: each.name, input: each.input }] } }])
  }
  await db.exec(`insert into compaction_nodes (uuid, kind, parent, session_id, agent_id, at, meta) values ('cp', 'system', null, 's2', null, '2026-11-02T11:00:30Z', '{}')`)
  await db.exec(`insert into tasks (task, title, status, done) values ('ABC-1', 'Discount codes', 'Done', true), ('ABC-2', 'Prices', 'Done', true)`)
  await db.exec(SESSION_FOLDERS)
  await syncPrices(db)
  reader = new StatsReader({ host: 'localhost', port: 1, database: 'tally', user: 'reader', password: 'fake' },
    () => ({ ABC: 'C:/abc' }), () => parseConfig({ projects: [] }).stats,
    undefined, undefined, undefined, () => 'hub',
    (project) => (project === 'id-abc' ? { key: 'ABC', norms: DEFAULT_LEAK_NORMS, choices: [] } : null))
}, 30_000)

afterAll(async () => { await db?.close() })

async function inside<F extends LeakInsideOf['finding']>(of: LeakInsideOf & { finding: F }): Promise<LeakInside & { finding: F }> {
  const answer = await reader.leakInside({ scope: 'all', account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-07', project: 'id-abc', of })
  if (answer.state !== 'ok') throw new Error(JSON.stringify(answer))
  return answer.data as LeakInside & { finding: F }
}

it("tells what the main thread's context held at the first edit, the biggest first, and what no call explains", async () => {
  const ramp = await inside({ finding: 'ramp', session: 's1' })
  expect([ramp.files, ramp.commands, ramp.compacted]).toEqual([2, 1, false])
  expect(ramp.parts).toEqual([
    { kind: 'start', name: '', lines: null, tokens: 30_000, callId: null },
    { kind: 'file', name: 'src/big.ts', lines: 'whole', tokens: 30_000, callId: 'r1' },
    { kind: 'command', name: 'npm test', lines: null, tokens: 25_000, callId: 'c1' },
    { kind: 'search', name: 'Grep discount', lines: null, tokens: 10_000, callId: 'g1' },
    { kind: 'rest', name: '', lines: null, tokens: 3_000, callId: null },
    { kind: 'file', name: 'src/part.ts', lines: { from: 101, to: 400 }, tokens: 2_000, callId: 'r2' },
  ])
})

it('counts from the last compaction before the edit, and leaves out a rest below zero', async () => {
  const ramp = await inside({ finding: 'ramp', session: 's2' })
  expect(ramp.compacted).toBe(true)
  expect(ramp.parts.map((part) => [part.kind, part.tokens, part.callId])).toEqual([
    ['file', 30_000, 'r4'], ['file', 30_000, 'r5'], ['file', 30_000, 'r6'], ['start', 20_000, null], ['rest', 3_000, null], ['file', 1_000, 'p1'], ['file', 1_000, 'p2'],
  ])
})

it('is empty for a session without an edit', async () => {
  expect((await inside({ finding: 'ramp', session: 's3' })).parts).toEqual([])
})

it('ends the ramp at a shell call that changed files', async () => {
  await db.query(`update tool_calls set changed_files = '{src/other.ts}' where tool_use_id = 'o2'`)
  try {
    // Another period: the reader keeps the answer of the test above.
    const answer = await reader.leakInside({ scope: 'all', account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-08', project: 'id-abc', of: { finding: 'ramp', session: 's3' } })
    expect(answer).toMatchObject({ state: 'ok', data: { parts: [{ kind: 'start', tokens: 30_000 }] } })
  } finally {
    await db.query(`update tool_calls set changed_files = null where tool_use_id = 'o2'`)
  }
})

it('names the sessions that read a file again, each piece apart, by the last of the reads', async () => {
  const reread = await inside({ finding: 'reread', path: 'src/big.ts' })
  expect(reread).toEqual({
    finding: 'reread',
    sessions: 1,
    rows: [
      // The read before the compaction is in another stretch.
      { sessionId: 's2', task: 'ABC-2', title: 'Prices', lines: 'whole', times: 2, callId: 'r6' },
      { sessionId: 's2', task: 'ABC-2', title: 'Prices', lines: null, times: 1, callId: 'p2' },
    ],
  })
})

it("gives a heavy command's calls over the norm from any folder, the heaviest first", async () => {
  const heavy = await inside({ finding: 'heavy', name: 'Bash', what: 'npm test' })
  expect(heavy.sessions).toBe(1)
  expect(heavy.calls).toEqual([
    { sessionId: 's1', task: 'ABC-1', title: 'Discount codes', callId: 'c2', at: '2026-11-02T10:02:00.000Z', tokens: 60_000 },
    { sessionId: 's1', task: 'ABC-1', title: 'Discount codes', callId: 'c1', at: '2026-11-02T10:00:40.000Z', tokens: 25_000 },
  ])
  const read = await inside({ finding: 'heavy', name: 'Read', what: 'Read src/big.ts' })
  expect([read.sessions, read.calls.length]).toEqual([2, 5])
})
