import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { refreshStored } from '../../tally/src/stored.js'
import { excludingProjects, onMachine } from './base-sql.js'
import { DEFAULT_LEAK_NORMS } from './leaks.js'
import { BIG_MODEL, REREAD, SCOPED, readLeaks, type LeaksDb } from './leaks-reader.js'

// REREAD and BIG_MODEL rewritten as windows and sums by task (BTN-2037) against their first bodies: the same rows
// over the same messages. The first bodies stay here, word for word, as the reference.

const EDITS = `('Edit', 'Write', 'MultiEdit', 'NotebookEdit')`

const OLD_REREAD = `${SCOPED}, reads as (
  select tc.tool_use_id, tc.session_id, b.agent_id, tc.at, tc.input_hash, substr(tc.brief, 6) as path
  from tool_calls tc join scoped b on b.message_id = tc.message_id
  where tc.name = 'Read'
), cuts as materialized (
  select c.session_id, coalesce(c.agent_id, '') as agent_id, c.at
  from compactions c where c.session_id in (select session_id from reads)
), edits as materialized (
  select tc.session_id, tc.at, substr(tc.brief, strpos(tc.brief, ' ') + 1) as path
  from tool_calls tc where tc.name in ${EDITS} and tc.session_id in (select session_id from reads)
), staged as (
  select r.*, (select count(*) from cuts c where c.session_id = r.session_id and c.agent_id = r.agent_id and c.at < r.at) as stretch
  from reads r
), marked as (
  select s.path, exists (
    select 1 from staged p
    where p.session_id = s.session_id and p.agent_id = s.agent_id and p.stretch = s.stretch and p.input_hash = s.input_hash
      and (p.at, p.tool_use_id) < (s.at, s.tool_use_id)
      and not exists (select 1 from edits e where e.session_id = s.session_id and e.path = s.path and e.at > p.at and e.at < s.at)
  ) as again
  from staged s
), files as (
  select path, count(*) as reads, count(*) filter (where again) as repeats from marked group by path
)
select path, repeats, sum(reads) over () as all_reads, sum(repeats) over () as all_repeats
from files
order by repeats desc, path
limit 5`

const OLD_BIG_MODEL = `${SCOPED}
select b.task, t.title, t.estimate_h, sum(b.cost) as cost, sum(sv.share) as limit_share,
  mode() within group (order by b.model) as model, mode() within group (order by m.effort) as effort
from scoped b
join messages m on m.message_id = b.message_id
join tasks t on t.task = b.task
left join seven sv on sv.message_id = b.message_id
where b.agent_id = '' and t.estimate_h > 0 and t.estimate_h * 60 <= $11::numeric
  and m.effort in ('high', 'xhigh', 'max') and coalesce(
  substring(b.model from '^claude-([a-z]+)'),
  substring(b.model from '^(?:openai/)?gpt-[0-9.]+-(sol|luna|astra|terra)(?:-|$)'),
  substring(b.model from '^(?:openai/)?(gpt)-'),
  substring(lower(b.model) from '^(?:[^/]+/)?(deepseek|qwen|gemini|kimi|glm|mistral|llama|minimax)(?:[-./0-9]|$)')
) in ('fable', 'opus', 'sol')
group by b.task, t.title, t.estimate_h
order by cost desc nulls last, b.task`

let db: PGlite
const query = { scope: 'all' as const, account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-07', project: 'id-abc' }
const leaksDb: LeaksDb = {
  base: async (sql, filter, extra) => {
    const params = [['ABC'], ['/abc'], filter.tz, filter.scope, filter.account, [], [], ...extra]
    const bound = onMachine(excludingProjects(sql, params.length + 1), params.length + 2)
    return (await db.query<Record<string, unknown>>(bound, [...params, [], null])).rows
  },
}
const period = (norm?: number) => [query.from, query.to, 'ABC', ...(norm === undefined ? [] : [norm])]
const plain = (rows: Record<string, unknown>[]) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'number' ? Number(value.toFixed(9)) : value])))

const message = (id: string, session: string, task: string | null, at: string, extra: { agent?: string; model?: string; effort?: string } = {}) =>
  `('${id}', '${session}', ${extra.agent === undefined ? 'null' : `'${extra.agent}'`}, 'a', 'C:/abc', ${task === null ? 'null' : `'${task}'`}, '2026-11-02T${at}Z', '${extra.model ?? 'claude-opus-5-5'}', ${extra.effort === undefined ? `'high'` : `'${extra.effort}'`}, 1000, 0, 0, 0, 0)`

const call = (id: string, session: string, messageId: string, at: string, name: string, hash: string | null, brief: string) =>
  `('${id}', '${session}', '${messageId}', '${name}', ${hash === null ? 'null' : `'${hash}'`}, '${brief}', '2026-11-02T10:01:${at}Z', false, null, null)`

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values
    ('claude-opus-5-5', 1, 1, 0.1, 1, 2), ('claude-sonnet-5-5', 1, 1, 0.1, 1, 2)`)
  await db.exec(`insert into sessions (session_id, account) values ('r1', 'a'), ('r2', 'a'), ('s2', 'a'), ('s3', 'a'), ('s4', 'a'), ('s5', 'a'), ('s6', 'a')`)
  await db.exec(`insert into messages (message_id, session_id, agent_id, account, project_dir, task, at, model, effort, input, cache_write_5m, cache_write_1h, cache_read, output) values
    ${[
      message('mr', 'r1', 'ABC-1', '10:01:00'),
      message('mr2', 'r1', 'ABC-1', '10:30:00', { effort: 'xhigh' }),
      message('mr3', 'r1', 'ABC-1', '10:40:00', { effort: 'xhigh' }),
      message('ma', 'r1', 'ABC-1', '10:01:00', { agent: 'x' }),
      message('ms', 'r1', 'ABC-1', '10:50:00', { model: 'claude-sonnet-5-5' }),
      message('mm', 'r1', 'ABC-1', '10:55:00', { effort: 'medium' }),
      message('mo', 'r2', 'ABC-1', '10:00:00', { effort: 'medium' }),
      // No estimate, a zero one, a big one, a small one with no share, and one the tracker never told.
      message('m2', 's2', 'ABC-2', '11:00:00'),
      message('m3', 's3', 'ABC-3', '11:10:00'),
      message('m4', 's4', 'ABC-4', '11:20:00'),
      message('m5', 's5', 'ABC-5', '13:00:00', { effort: 'max' }),
      message('m6', 's6', 'ABC-6', '11:30:00'),
    ].join(',\n')}`)
  await db.exec(`insert into tool_calls (tool_use_id, session_id, message_id, name, input_hash, brief, at, is_error, error_kind, error_text) values
    ${[
      call('a01', 'r1', 'mr', '01', 'Read', 'ha', 'Read src/a.ts'),
      call('a02', 'r1', 'mr', '02', 'Read', 'ha', 'Read src/a.ts'),
      call('ea', 'r1', 'mr', '03', 'Edit', 'he', 'Edit src/a.ts'),
      call('a04', 'r1', 'mr', '04', 'Read', 'ha', 'Read src/a.ts'),
      call('a05', 'r1', 'mr', '05', 'Read', 'ha', 'Read src/a.ts'),
      // An edit at the very moment of a read lies neither before it nor after the one before.
      call('eb', 'r1', 'mr', '06', 'Edit', 'he', 'Edit src/a.ts'),
      call('a06', 'r1', 'mr', '06', 'Read', 'ha', 'Read src/a.ts'),
      call('a07', 'r1', 'mr', '07', 'Read', 'ha', 'Read src/a.ts'),
      // The main thread's compaction at 08: a read at that moment is still of the stretch before.
      call('a08', 'r1', 'mr', '08', 'Read', 'ha', 'Read src/a.ts'),
      call('a09', 'r1', 'mr', '09', 'Read', 'ha', 'Read src/a.ts'),
      call('a10', 'r1', 'mr', '10', 'Read', 'ha', 'Read src/a.ts'),
      // A subagent's reads are its own context; its compaction at 13 is its own.
      call('x11', 'r1', 'ma', '11', 'Read', 'ha', 'Read src/a.ts'),
      call('x12', 'r1', 'ma', '12', 'Read', 'ha', 'Read src/a.ts'),
      call('a14', 'r1', 'mr', '14', 'Read', 'ha', 'Read src/a.ts'),
      call('x14', 'r1', 'ma', '14', 'Read', 'ha', 'Read src/a.ts'),
      // A subagent's edit is the session's: the main thread's next read is new.
      call('xe', 'r1', 'ma', '15', 'Edit', 'he', 'Edit src/a.ts'),
      call('a16', 'r1', 'mr', '16', 'Read', 'ha', 'Read src/a.ts'),
      // Reads without an input are never the same.
      call('n17', 'r1', 'mr', '17', 'Read', null, 'Read src/n.ts'),
      call('n18', 'r1', 'mr', '18', 'Read', null, 'Read src/n.ts'),
      // An edit in another session changes nothing here.
      call('b20', 'r1', 'mr', '20', 'Read', 'hb', 'Read src/b.ts'),
      call('ob', 'r2', 'mo', '21', 'Edit', 'he', 'Edit src/b.ts'),
      call('b22', 'r1', 'mr', '22', 'Read', 'hb', 'Read src/b.ts'),
      // Two reads at one moment go by their ids; another part of a file is another input.
      call('t1', 'r1', 'mr', '23', 'Read', 'ht', 'Read src/t.ts'),
      call('t2', 'r1', 'mr', '23', 'Read', 'ht', 'Read src/t.ts'),
      call('c1', 'r1', 'mr', '24', 'Read', 'hc1', 'Read src/c.ts'),
      call('c2', 'r1', 'mr', '25', 'Read', 'hc2', 'Read src/c.ts'),
    ].join(',\n')}`)
  await db.exec(`insert into compaction_nodes (uuid, kind, parent, session_id, agent_id, at, meta) values
    ('cp1', 'system', null, 'r1', null, '2026-11-02T10:01:08Z', '{}'),
    ('cp2', 'system', null, 'r1', 'x', '2026-11-02T10:01:13Z', '{}')`)
  await db.exec(`insert into tasks (task, title, status, estimate_h, done) values
    ('ABC-1', 'Small one', 'Done', 0.1, true), ('ABC-2', 'No estimate', 'Done', null, true), ('ABC-3', 'Zero', 'Done', 0, true),
    ('ABC-4', 'Big one', 'Done', 10, true), ('ABC-5', 'Small, no share', 'Done', 0.15, true)`)
  // The weekly limit grows by 2 between 10:00 and 12:00, the five hours' by 4: only the week's counts.
  await db.exec(`insert into limit_snapshots (account, span, observed_at, used_percentage, resets_at, source) values
    ('a', '7d', '2026-11-02T10:00:00Z', 1, '2026-11-05T10:00:00Z', 'statusline'),
    ('a', '7d', '2026-11-02T12:00:00Z', 3, '2026-11-05T10:00:00Z', 'statusline'),
    ('a', '5h', '2026-11-02T10:00:00Z', 1, '2026-11-02T14:00:00Z', 'statusline'),
    ('a', '5h', '2026-11-02T12:00:00Z', 5, '2026-11-02T14:00:00Z', 'statusline')`)
  await refreshStored(db)
}, 30_000)

afterAll(async () => { await db?.close() })

it('counts the same rereads as the first body: after an edit, across a compaction, in a subagent', async () => {
  const rows = await leaksDb.base(REREAD, query, period())
  expect(plain(rows)).toEqual(plain(await leaksDb.base(OLD_REREAD, query, period())))
  // a02, a05, a06, a07, a08, a10, x12, a14, b22, t2.
  expect(rows[0]).toMatchObject({ path: 'src/a.ts', repeats: 8 })
  expect(rows.map((row) => [row.path, Number(row.repeats)])).toEqual([['src/a.ts', 8], ['src/b.ts', 1], ['src/t.ts', 1], ['src/c.ts', 0], ['src/n.ts', 0]])
  expect(Number(rows[0]!.all_reads)).toBe(22)
})

it("sums the same small tasks as the first body, the week's shares only, without a task with no estimate", async () => {
  const rows = await leaksDb.base(BIG_MODEL, query, period(DEFAULT_LEAK_NORMS.smallTaskMinutes))
  expect(plain(rows)).toEqual(plain(await leaksDb.base(OLD_BIG_MODEL, query, period(DEFAULT_LEAK_NORMS.smallTaskMinutes))))
  expect(rows.map((row) => [row.task, row.model, row.effort])).toEqual([['ABC-1', 'claude-opus-5-5', 'xhigh'], ['ABC-5', 'claude-opus-5-5', 'max']])
  expect(Number(rows[0]!.limit_share)).toBeGreaterThan(0)
  expect(rows[1]!.limit_share).toBeNull()
})

it('shows the findings that were read when another one fails, and names the failed one', async () => {
  const failing: LeaksDb = { base: (sql, filter, extra) => (sql === BIG_MODEL ? Promise.reject(new Error('canceling statement due to statement timeout')) : leaksDb.base(sql, filter, extra)) }
  const leaks = await readLeaks(failing, query, 'ABC', DEFAULT_LEAK_NORMS)
  expect(leaks.failed).toEqual({ bigModel: { code: 'leaks.unread', params: { timeout: true } } })
  expect(leaks.bigModel).toMatchObject({ over: false, count: 0, rows: [] })
  expect(leaks.reread.repeats).toBe(10)
})

it('fails whole when no finding was read', async () => {
  const down: LeaksDb = { base: () => Promise.reject(new Error('connect ECONNREFUSED')) }
  await expect(readLeaks(down, query, 'ABC', DEFAULT_LEAK_NORMS)).rejects.toThrow('ECONNREFUSED')
})
