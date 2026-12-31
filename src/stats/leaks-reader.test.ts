import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { SESSION_FOLDERS } from '../../tally/src/db.js'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { syncPrices } from '../../tally/src/stored.js'
import { parseConfig } from '../config.js'
import { DEFAULT_LEAK_NORMS, type LeakChoice, type LeakNorms, type StatsLeaks } from './leaks.js'
import type { StatsAnswer } from './model.js'
import { StatsReader } from './reader.js'
import { cutsOf, mapBigModel, mapHooks, mapOverEstimate, mapUnused } from './leaks-reader.js'

// The Leaks page's findings from what Tally keeps (BTN-2029, BTN-2030, BTN-2032).

const proxy = vi.hoisted(() => ({ query: null as null | ((sql: string, params?: unknown[]) => Promise<unknown>) }))
vi.mock('pg', () => ({ default: { Client: class {}, Pool: class {
  on() {}
  end() { return Promise.resolve() }
  query(sql: string, params?: unknown[]) { return proxy.query!(sql, params) }
} } }))

/** A hook's text comes whole, longer than any line of the page. */
const LONG_NOTE = `Short note ${'and more '.repeat(40)}`

let db: PGlite
let norms: LeakNorms = DEFAULT_LEAK_NORMS
let choices: LeakChoice[] = []
let reader: StatsReader
let leaks: StatsLeaks
const query = { scope: 'all' as const, account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-07', project: 'id-abc' }
const data = <T,>(answer: StatsAnswer<T>): T => {
  if (answer.state !== 'ok') throw new Error(JSON.stringify(answer))
  return answer.data
}

const message = (id: string, session: string, task: string, at: string, input: number, extra: { agent?: string; model?: string; effort?: string; dir?: string } = {}) =>
  `('${id}', '${session}', ${extra.agent === undefined ? 'null' : `'${extra.agent}'`}, 'a', '${extra.dir ?? 'C:/abc'}', '${task}', '2026-11-02T${at}Z', '${extra.model ?? 'claude-opus-5-5'}', ${extra.effort === undefined ? 'null' : `'${extra.effort}'`}, ${input}, 0, 0, 0, 0)`

const call = (id: string, session: string, messageId: string, at: string, name: string, hash: string, brief: string, error: 'error' | 'denied' | null = null, text = '') =>
  `('${id}', '${session}', '${messageId}', '${name}', '${hash}', '${brief}', '2026-11-02T${at}Z', ${error !== null}, ${error === null ? 'null' : `'${error}'`}, ${error === null ? 'null' : `'${text}'`})`

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  proxy.query = (sql, params) => db.query(sql, params)
  await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values
    ('claude-opus-5-5', 1, 1, 0.1, 1, 2), ('claude-sonnet-5-5', 1, 1, 0.1, 1, 2)`)
  await db.exec(`insert into sessions (session_id, account, launch_task, launch_reason) values
    ('s1', 'a', 'ABC-1', 'launch'), ('s2', 'a', 'ABC-2', 'launch'), ('s3', 'a', 'ABC-3', 'launch'), ('s4', 'a', 'ABC-4', 'launch'),
    ('chat', 'a', null, null), ('xyz', 'a', 'XYZ-1', 'launch')`)
  await db.exec(`insert into chat_sessions (session_id, chat) values ('chat', 'c1')`)
  await db.exec(`insert into messages (message_id, session_id, agent_id, account, project_dir, task, at, model, effort, input, cache_write_5m, cache_write_1h, cache_read, output) values
    ${[
      message('m1a', 's1', 'ABC-1', '10:00:00', 50_000, { effort: 'high' }),
      message('m1b', 's1', 'ABC-1', '10:01:00', 100_000, { effort: 'high' }),
      message('m1x', 's1', 'ABC-1', '10:10:00', 10_000, { agent: 'x', effort: 'high' }),
      message('m2a', 's2', 'ABC-2', '11:00:00', 30_000, { effort: 'high' }),
      message('m2b', 's2', 'ABC-2', '11:01:00', 40_000, { effort: 'high' }),
      message('m3a', 's3', 'ABC-3', '12:00:00', 60_000, { model: 'claude-sonnet-5-5', effort: 'high' }),
      message('m4a', 's4', 'ABC-4', '13:00:00', 45_000, { effort: 'medium' }),
      message('mc', 'chat', 'ABC-9', '14:00:00', 200_000),
      message('mx', 'xyz', 'XYZ-1', '15:00:00', 300_000, { dir: 'C:/xyz' }),
    ].join(',\n')}`)
  await db.exec(`insert into tool_calls (tool_use_id, session_id, message_id, name, input_hash, brief, at, is_error, error_kind, error_text) values
    ${[
      call('r1', 's1', 'm1b', '10:01:01', 'Read', 'h1', 'Read src/a.ts'),
      call('r2', 's1', 'm1b', '10:01:02', 'Read', 'h1', 'Read src/a.ts'),
      // A part of the same file: another input.
      call('r3', 's1', 'm1b', '10:01:03', 'Read', 'h2', 'Read src/a.ts'),
      call('e1', 's1', 'm1b', '10:01:04', 'Edit', 'he', 'Edit src/a.ts'),
      call('r4', 's1', 'm1b', '10:01:05', 'Read', 'h1', 'Read src/a.ts'),
      call('r5', 's1', 'm1b', '10:01:07', 'Read', 'h1', 'Read src/a.ts'),
      call('r6', 's1', 'm1b', '10:01:08', 'Read', 'h3', 'Read src/b.ts'),
      call('r7', 's1', 'm1b', '10:01:09', 'Read', 'h3', 'Read src/b.ts'),
      call('sk', 's1', 'm1b', '10:01:10', 'Skill', 'hs', 'Skill tasks:split'),
      // A subagent's read of the file is its own context.
      call('r8', 's1', 'm1x', '10:10:01', 'Read', 'h3', 'Read src/b.ts'),
      // A loop of three, then a success.
      call('b1', 's2', 'm2b', '11:01:01', 'Bash', 'hb', 'Bash build', 'error', 'boom'),
      call('b2', 's2', 'm2b', '11:01:02', 'Bash', 'hb', 'Bash build', 'error', 'boom'),
      call('b3', 's2', 'm2b', '11:01:03', 'Bash', 'hb', 'Bash build', 'error', 'boom'),
      call('b4', 's2', 'm2b', '11:01:04', 'Bash', 'hb', 'Bash build'),
      // Two failures, a success between, two more: no loop.
      call('t1', 's2', 'm2b', '11:01:05', 'Bash', 'ht', 'Bash test', 'error', 'red'),
      call('t2', 's2', 'm2b', '11:01:06', 'Bash', 'ht', 'Bash test', 'error', 'red'),
      call('t3', 's2', 'm2b', '11:01:07', 'Bash', 'ht', 'Bash test'),
      call('t4', 's2', 'm2b', '11:01:08', 'Bash', 'ht', 'Bash test', 'error', 'red'),
      call('t5', 's2', 'm2b', '11:01:09', 'Bash', 'ht', 'Bash test', 'error', 'red'),
      // Refused by the user three times: no loop of the agent's.
      call('d1', 's2', 'm2b', '11:01:10', 'Bash', 'hd', 'Bash push', 'denied', 'no'),
      call('d2', 's2', 'm2b', '11:01:11', 'Bash', 'hd', 'Bash push', 'denied', 'no'),
      call('d3', 's2', 'm2b', '11:01:12', 'Bash', 'hd', 'Bash push', 'denied', 'no'),
      call('e2', 's2', 'm2b', '11:01:13', 'Write', 'hw', 'Write src/c.ts'),
    ].join(',\n')}`)
  await db.exec(`insert into compaction_nodes (uuid, kind, parent, session_id, agent_id, at, meta) values
    ('cp1', 'system', null, 's1', null, '2026-11-02T10:01:06Z', '{}')`)
  await db.exec(`insert into tasks (task, title, status, estimate_h, done) values
    ('ABC-1', 'Small one', 'Done', 0.1, true), ('ABC-2', 'Big one', 'Done', 1, true),
    ('ABC-3', 'Open one', 'In Progress', 0.05, false), ('ABC-4', 'Calm one', 'Done', 0.1, true)`)
  await db.exec(`insert into turns (session_id, start_uuid, start, started_at, ended_at, replies, ask_s, limited) values
    ('s1', 'u1', 'prompt', '2026-11-02T10:00:00Z', '2026-11-02T10:30:00Z', 1, 0, false),
    ('s2', 'u2', 'prompt', '2026-11-02T11:00:00Z', '2026-11-02T11:20:00Z', 1, 0, false),
    ('s4', 'u4', 'prompt', '2026-11-02T13:00:00Z', '2026-11-02T13:05:00Z', 1, 0, false)`)
  await db.exec(SESSION_FOLDERS)
  // BTN-2030: the answer sizes and commands, and the texts hooks added.
  await db.exec(`update sessions set machine = 'pc' where session_id = 's2'`)
  await db.exec(`update tool_calls set result_chars = 400 where tool_use_id = 'r1'`)
  await db.exec(`update tool_calls set result_chars = 100000, command = 'cd "C:/abc" && npm run build' where tool_use_id in ('b1', 'b2', 'b3')`)
  await db.exec(`update tool_calls set result_chars = 90000, command = 'npm run build' where tool_use_id = 'b4'`)
  await db.exec(`insert into hook_texts (uuid, session_id, at, event, hook, chars, text) values
    ('h1', 's1', '2026-11-02T10:00:30Z', 'PostToolUse', 'PostToolUse:Bash', 2400, 'Context is now ~151k tokens'),
    ('h2', 's2', '2026-11-02T11:00:30Z', 'PostToolUse', 'PostToolUse:Bash', 2800, 'Context is now ~98k tokens'),
    ('h3', 's2', '2026-11-02T11:00:40Z', 'PreToolUse', 'PreToolUse:Bash', 400, '${LONG_NOTE}'),
    ('h4', 'chat', '2026-11-02T14:00:30Z', 'PreToolUse', 'PreToolUse:Bash', 90000, 'A chat'),
    ('h5', 's1', '2026-11-10T10:00:30Z', 'PreToolUse', 'PreToolUse:Bash', 90000, 'Later')`)
  // BTN-2032: what the sessions loaded, and the MCP calls; the skill tasks:split is called in s1 above.
  const loads = ['s1', 's2', 's3', 's4', 'chat'].flatMap((session) =>
    [['mcp', 'docs'], ['mcp', 'plugin_tasks_tasks'], ['skill', 'tasks:split'], ['skill', 'video']].map(([kind, name]) => `('${session}', '${kind}', '${name}')`))
  await db.exec(`insert into session_loads (session_id, kind, name) values ${loads.join(', ')}`)
  await db.exec(`insert into tool_calls (tool_use_id, session_id, message_id, name, input_hash, brief, at, is_error, error_kind, error_text) values
    ${[
      call('mc3', 's3', 'm3a', '12:00:01', 'mcp__plugin_tasks_tasks__task_read', 'hm', 'mcp__plugin_tasks_tasks__task_read'),
      call('mc4', 's4', 'm4a', '13:00:01', 'mcp__plugin_tasks_tasks__task_read', 'hm', 'mcp__plugin_tasks_tasks__task_read'),
      call('mcc', 'chat', 'mc', '14:00:01', 'mcp__docs__search', 'hd', 'mcp__docs__search'),
    ].join(',\n')}`)
  // BTN-2725: runs of `claude` from temp folders, past Even Keel. No figure below may count them.
  const probes = [
    ['p1', 'C:\\abc\\.temp\\probe'],
    ['p2', 'C:/Users/John Doe/.claude/jobs/0a1b2c3d/tmp'],
    ['p3', '/srv/even-keel/state/cli-check/work'],
  ] as const
  for (const [session, dir] of probes) {
    const id = `m-${session}`
    await db.query(`insert into sessions (session_id, account, project_dir) values ($1, 'a', $2)`, [session, dir])
    await db.exec(`insert into messages (message_id, session_id, agent_id, account, project_dir, task, at, model, effort, input, cache_write_5m, cache_write_1h, cache_read, output) values
      ${message(id, session, 'ABC-1', '16:00:00', 500_000, { effort: 'high' })}`)
    const read = (n: number) => call(`${session}-r${n}`, session, id, `16:00:0${n}`, 'Read', 'hp', 'Read src/a.ts')
    const fail = (n: number) => call(`${session}-b${n}`, session, id, `16:00:1${n}`, 'Bash', 'hf', 'Bash probe', 'error', 'no')
    await db.exec(`insert into tool_calls (tool_use_id, session_id, message_id, name, input_hash, brief, at, is_error, error_kind, error_text) values
      ${[read(1), read(2), fail(1), fail(2), fail(3), call(`${session}-e`, session, id, '16:00:20', 'Edit', 'he', 'Edit src/a.ts')].join(', ')}`)
    await db.exec(`update tool_calls set result_chars = 100000 where session_id = '${session}'`)
    await db.exec(`insert into hook_texts (uuid, session_id, at, event, hook, chars, text) values
      ('hook-${session}', '${session}', '2026-11-02T16:00:30Z', 'Stop', 'Stop', 90000, 'A personal hook')`)
    await db.exec(`insert into session_loads (session_id, kind, name) values ('${session}', 'mcp', 'mail'), ('${session}', 'mcp', 'docs')`)
  }
  // A session Even Keel started counts wherever its folder is.
  await db.exec(`update sessions set project_dir = 'C:/abc/.temp/repo' where session_id = 's4'`)
  await syncPrices(db)
  reader = new StatsReader({ host: 'localhost', port: 1, database: 'tally', user: 'reader', password: 'fake' },
    () => ({ ABC: 'C:/abc', XYZ: 'C:/xyz' }), () => parseConfig({ projects: [] }).stats,
    undefined, undefined, undefined, () => 'hub',
    (project) => (project === 'id-abc' ? { key: 'ABC', norms, choices } : null))
  leaks = data(await reader.leaks(query))
}, 30_000)

afterAll(async () => { await db?.close() })

it("takes the median context of the sessions' first requests, without chats and other projects", () => {
  expect(leaks.key).toBe('ABC')
  expect(leaks.start).toEqual({ over: true, sessions: 4, median: 47_500 })
})

it('counts a read again only of the same input in the same stretch, not after an edit or a compaction', () => {
  expect(leaks.reread).toMatchObject({ over: true, reads: 8, repeats: 2, share: 25 })
  expect(leaks.reread.files).toEqual([
    { path: 'src/a.ts', repeats: 1 },
    { path: 'src/b.ts', repeats: 1 },
  ])
})

it('finds a loop of the same failing call, broken by a success and not made of refusals', () => {
  expect(leaks.loops).toEqual({ over: true, count: 1, rows: [{ sessionId: 's2', task: 'ABC-2', title: 'Big one', brief: 'Bash build', error: 'boom', times: 3, callId: 'b1' }] })
})

it("measures the context before the main thread's first edit, sessions without one left out", () => {
  expect(leaks.ramp).toEqual({
    over: true,
    sessions: 2,
    count: 1,
    median: 70_000,
    rows: [{ sessionId: 's1', task: 'ABC-1', title: 'Small one', tokens: 100_000 }],
  })
})

it('names closed tasks far over their own estimate and whether a split was offered', () => {
  expect(leaks.overEstimate.closed).toBe(3)
  expect(leaks.overEstimate.rows).toEqual([{ task: 'ABC-1', title: 'Small one', estimateMin: 6, workMin: 30, waitMin: 0, ratio: 5, splitOffered: true, commands: [] }])
  expect(leaks.overEstimate.over).toBe(true)
  expect(leaks.overEstimate.count).toBe(1)
})

it('counts every finding of a list, not only the rows it names', () => {
  const many = Array.from({ length: 57 }, (_, index) => ({ task: `ABC-${index}`, title: null, estimate_h: 0.1, active_min: 60, wait_min: 0, commands: null, closed: 90, split: false, cost: 1, model: 'claude-opus-5-5', effort: 'high', limit_share: null }))
  expect(mapOverEstimate(many, DEFAULT_LEAK_NORMS)).toMatchObject({ count: 57, closed: 90 })
  expect(mapOverEstimate(many, DEFAULT_LEAK_NORMS).rows).toHaveLength(50)
  expect(mapBigModel(many)).toMatchObject({ count: 57, cost: 57 })
  expect(mapBigModel(many).rows).toHaveLength(50)
})

it("counts a small task's main thread on the top model with high effort, not a lower model or effort", () => {
  expect(leaks.bigModel.rows.map((row) => row.task)).toEqual(['ABC-1'])
  expect(leaks.bigModel.cost).toBeCloseTo(0.15)
  expect(leaks.bigModel.rows[0]).toMatchObject({ estimateMin: 6, model: 'claude-opus-5-5', effort: 'high' })
})

it("counts the period's reads of the files asked, with their answers' size, and skips a file nobody read", async () => {
  const reads = data(await reader.fileReads(query, ['src/a.ts', 'src/c.ts']))
  expect(reads).toEqual([{ path: 'src/a.ts', reads: 5, chars: 400 }])
  expect(data(await reader.fileReads(query, []))).toEqual([])
})

it('groups heavy answers by command, a leading cd dropped, and counts every call with a known size', () => {
  expect(leaks.heavy).toEqual({
    over: true,
    calls: 5,
    count: 4,
    tokens: 97_500,
    rows: [{ name: 'Bash', what: 'npm run build', calls: 4, avgTokens: 24_375, maxTokens: 25_000, tokens: 97_500 }],
  })
})

it('groups the texts a hook adds by their words, and names its machines only when they are fewer than the period ran on', () => {
  expect(leaks.hooks).toEqual({
    over: true,
    tokens: 650,
    rows: [
      { event: 'PostToolUse', text: 'Context is now ~151k tokens', firings: 2, sessions: 2, tokens: 650, machines: null },
      { event: 'PreToolUse', text: LONG_NOTE, firings: 1, sessions: 1, tokens: 100, machines: ['pc'] },
    ],
  })
})

it('names the hub by its id when a hook fired only there', () => {
  const rows = [{ event: 'Stop', text: 'x', firings: 1, sessions: 1, avg_chars: 40, machines: [''], all_machines: ['', 'pc'] }]
  expect(mapHooks(rows, DEFAULT_LEAK_NORMS, 'hub').rows[0]!.machines).toEqual(['hub'])
  expect(mapHooks([], DEFAULT_LEAK_NORMS, 'hub')).toEqual({ over: false, tokens: null, rows: [] })
})

it("reads with the project's own norms", async () => {
  norms = { ...DEFAULT_LEAK_NORMS, startTokens: 50_000, rampTokens: 120_000, rereadShare: 30, loopRepeats: 4, overEstimate: 6, smallTaskMinutes: 5, hookTokens: 1_000, heavyTokens: 30_000 }
  const own = data(await reader.leaks({ ...query, to: '2026-11-08' }))
  expect([own.start, own.reread, own.loops, own.ramp, own.overEstimate, own.bigModel, own.hooks, own.heavy].map((each) => each.over)).toEqual([false, false, false, false, false, false, false, false])
  expect(own.norms).toEqual(norms)
  norms = DEFAULT_LEAK_NORMS
})

it('answers an error for a project it does not know', async () => {
  expect((await reader.leaks({ ...query, project: 'id-none' })).state).toBe('error')
})

it('names what every session loads and few call, by sessions with a call, without chats', () => {
  expect(leaks.unused).toEqual({
    over: true,
    sessions: 4,
    count: 2,
    rows: [
      { kind: 'mcp', name: 'docs', sessions: 4, called: 0, recountFrom: null },
      { kind: 'skill', name: 'video', sessions: 4, called: 0, recountFrom: null },
    ],
    postponed: [],
    kept: [],
  })
})

it('judges against the project norm: a share called under it is a finding', () => {
  const rows = [
    { kind: 'mcp', name: 'a', sessions: 100, called: 4, recount_from: null, all_sessions: 100 },
    { kind: 'skill', name: 'b', sessions: 100, called: 5, recount_from: null, all_sessions: 100 },
  ]
  expect(mapUnused(rows, DEFAULT_LEAK_NORMS, [], Date.parse('2026-11-08T00:00:00Z')).rows.map((row) => row.name)).toEqual(['a'])
  expect(mapUnused(rows, { ...DEFAULT_LEAK_NORMS, unusedShare: 10 }, [], 0)).toMatchObject({ over: true, count: 2, sessions: 100 })
  expect(mapUnused([], DEFAULT_LEAK_NORMS, [], 0)).toEqual({ over: false, sessions: 0, count: 0, rows: [], postponed: [], kept: [] })
})

it('leaves out what is kept and what is postponed for a week, and lists them apart', () => {
  const now = Date.parse('2026-11-08T12:00:00Z')
  const rows = [
    { kind: 'mcp', name: 'docs', sessions: 4, called: 0, recount_from: null, all_sessions: 4 },
    { kind: 'skill', name: 'video', sessions: 4, called: 0, recount_from: null, all_sessions: 4 },
  ]
  const chosen: LeakChoice[] = [
    { kind: 'mcp', name: 'docs', choice: 'postpone', at: '2026-11-05T10:00:00.000Z' },
    { kind: 'skill', name: 'video', choice: 'keep', at: '2026-11-01T10:00:00.000Z' },
  ]
  expect(mapUnused(rows, DEFAULT_LEAK_NORMS, chosen, now)).toEqual({
    over: false,
    sessions: 4,
    count: 0,
    rows: [],
    postponed: [{ kind: 'mcp', name: 'docs', at: '2026-11-05T10:00:00.000Z', until: '2026-11-12T10:00:00.000Z' }],
    kept: [{ kind: 'skill', name: 'video', at: '2026-11-01T10:00:00.000Z' }],
  })
  expect(cutsOf(chosen, now)).toEqual([])
  expect(cutsOf(chosen, Date.parse('2026-11-12T10:00:00Z'))).toEqual([{ kind: 'mcp', name: 'docs', since: '2026-11-05T10:00:00.000Z' }])
  // An item turned off counts from the next day at once, and is neither postponed nor kept.
  const off = [{ kind: 'mcp' as const, name: 'browser', choice: 'off' as const, at: '2026-11-06T10:00:00.000Z' }]
  expect(cutsOf(off, now)).toEqual([{ kind: 'mcp', name: 'browser', since: '2026-11-06T10:00:00.000Z' }])
  expect(mapUnused([], DEFAULT_LEAK_NORMS, off, now)).toMatchObject({ postponed: [], kept: [] })
})

it('counts a postponement run out again only by the sessions from the day after it was postponed', async () => {
  choices = [{ kind: 'mcp', name: 'docs', choice: 'postpone', at: '2026-11-01T09:00:00.000Z' }, { kind: 'skill', name: 'video', choice: 'postpone', at: '2026-11-02T09:00:00.000Z' }]
  const again = data(await reader.leaks({ ...query, to: '2026-11-09' }))
  // video was postponed on the day of every session: none is left to judge it by.
  expect(again.unused.rows).toEqual([{ kind: 'mcp', name: 'docs', sessions: 4, called: 0, recountFrom: '2026-11-02T00:00:00.000Z' }])
  choices = []
})

// Adds rows, so it stays the last one.
it('counts a shell call that changed files as an edit, a refused one as nothing', async () => {
  await db.exec(`insert into tool_calls (tool_use_id, session_id, message_id, name, input_hash, brief, at, is_error, error_kind, error_text) values
    ${[
      call('w1', 's4', 'm4a', '13:00:10', 'Read', 'hd', 'Read src/d.ts'),
      call('w2', 's4', 'm4a', '13:00:11', 'Bash', 'hx', 'Bash refused', 'denied', 'no'),
      call('w3', 's4', 'm4a', '13:00:12', 'Read', 'hd', 'Read src/d.ts'),
      // A command whose test failed after its edit.
      call('w4', 's4', 'm4a', '13:00:13', 'Bash', 'hy', 'Bash rewrite', 'error', 'red'),
      call('w5', 's4', 'm4a', '13:00:14', 'Read', 'hd', 'Read src/d.ts'),
    ].join(',\n')}`)
  await db.exec(`update tool_calls set changed_files = '{src/e.ts,src/d.ts}' where tool_use_id in ('w2', 'w4')`)
  const now = data(await reader.leaks({ ...query, to: '2026-11-08' }))
  // w3 repeats w1: the refused command changed nothing. w5 is new: w4 did.
  expect(now.reread.files).toContainEqual({ path: 'src/d.ts', repeats: 1 })
  expect(now.ramp).toMatchObject({ sessions: 3 })
})
