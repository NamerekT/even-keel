import { CHARS_PER_TOKEN, type HeavyInside, type LeakInside, type LeakInsideQuery, type LeakNorms, type RampInside, type RampPart, type RampPartKind, type ReadLines, type RereadInside } from './leaks.js'
import { COMMAND, ctx, EDITS, isoOf, num, rereads, SCOPED, shellEdit, text, tokensOf, TOP_ROWS, type LeaksDb, type Row } from './leaks-reader.js'
import { placeOf } from '../sessions/entry.js'

// What is inside one row of a finding (BTN-2524), read when a person opens it: the page's own read stays as it was.

export interface LeakInsideDb extends LeaksDb {
  plain(sql: string, params: unknown[]): Promise<Row[]>
}

/**
 * The arguments of call `alias`, from its raw row, `null` — not found. A call's `at` is its row's own time, so the row
 * comes by the index of `lines`, never by a scan of the session's JSON.
 */
const inputOf = (alias: string) => `left join lateral (
  select b->'input' as input
  from lines l join line_raws r on r.uuid = l.uuid
  cross join lateral jsonb_array_elements(case jsonb_typeof(r.raw->'message'->'content') when 'array' then r.raw->'message'->'content' else '[]'::jsonb end) b
  where l.session_id = ${alias}.session_id and l.at = ${alias}.at and b->>'type' = 'tool_use' and b->>'id' = ${alias}.tool_use_id
  limit 1
) raw on true`

// The main thread of session $1 up to the request of its first edit (`RAMP`): that request's context holds the answers
// of the calls before it, and after a compaction only of those since. One row a call, the totals on each.
export const RAMP_INSIDE = `with main as materialized (
  select tc.tool_use_id, tc.session_id, tc.message_id, tc.name, tc.brief, tc.command, tc.at, tc.result_chars, tc.changed_files,
    tc.error_kind, ${ctx('m')} as ctx
  from tool_calls tc join messages m on m.message_id = tc.message_id
  where tc.session_id = $1::text and coalesce(m.agent_id, '') = ''
), edit as (
  select message_id, at, ctx from main where name in ${EDITS} or ${shellEdit('main')} order by at, tool_use_id limit 1
), cut as (
  select max(c.at) as at from compactions c, edit where c.session_id = $1::text and coalesce(c.agent_id, '') = '' and c.at < edit.at
), start as (
  select ${ctx('m')} as ctx
  from messages m cross join cut
  where m.session_id = $1::text and coalesce(m.agent_id, '') = '' and (cut.at is null or m.at >= cut.at)
  order by m.at, m.message_id limit 1
), held as (
  select main.* from main cross join edit cross join cut
  where main.at < edit.at and main.message_id <> edit.message_id and (cut.at is null or main.at >= cut.at)
)
select edit.ctx, start.ctx as start_ctx, cut.at is not null as compacted, h.tool_use_id, h.name, h.brief, h.command, h.result_chars, raw.input
from edit cross join start cross join cut left join held h on true ${inputOf('h')}
order by h.result_chars desc nulls last, h.at, h.tool_use_id`

const REREAD_INSIDE = `${SCOPED}, ${rereads(` and substr(tc.brief, 6) = $11::text`)}, again as (
  select session_id, input_hash, count(*) as times,
    (array_agg(tool_use_id order by at desc, tool_use_id desc))[1] as tool_use_id, max(at) as at
  from marked where again
  group by session_id, input_hash
), top as (
  select a.*, (select count(distinct session_id) from again) as sessions
  from again a order by a.times desc, a.at desc, a.tool_use_id limit ${TOP_ROWS}
)
select top.*, b.task, t.title, raw.input
from top join tool_calls tc on tc.tool_use_id = top.tool_use_id join scoped b on b.message_id = tc.message_id
left join tasks t on t.task = b.task ${inputOf('top')}
order by top.times desc, top.at desc, top.tool_use_id`

const HEAVY_INSIDE = `${SCOPED}, heavy as (
  select tc.tool_use_id, tc.session_id, b.task, tc.at, tc.result_chars as chars
  from tool_calls tc join scoped b on b.message_id = tc.message_id
  where tc.result_chars > $11::numeric * ${CHARS_PER_TOKEN} and tc.name = $12::text and coalesce(${COMMAND}, tc.brief, '') = $13::text
)
select h.*, t.title, (select count(distinct session_id) from heavy) as sessions
from heavy h left join tasks t on t.task = h.task
order by h.chars desc, h.at, h.tool_use_id limit ${TOP_ROWS}`

const SEARCHES = ['Grep', 'Glob']

function linesOf(input: unknown): ReadLines {
  if (input === null || typeof input !== 'object') return null
  const { range } = placeOf('Read', input as Record<string, unknown>)
  return range === undefined ? 'whole' : { from: range.from, to: range.to ?? null }
}

function partOf(row: Row): RampPart {
  const name = String(row.name ?? '')
  const brief = String(row.brief ?? name)
  const kind: RampPartKind = row.command != null ? 'command' : name === 'Read' ? 'file' : SEARCHES.includes(name) ? 'search' : 'other'
  return {
    kind,
    name: kind === 'command' ? String(row.command) : kind === 'file' ? brief.slice('Read '.length) : brief,
    lines: kind === 'file' ? linesOf(row.input) : null,
    tokens: tokensOf(row.result_chars),
    callId: String(row.tool_use_id),
  }
}

export function mapRampInside(rows: Row[]): RampInside {
  const parts = rows.filter((row) => row.tool_use_id != null).map(partOf)
  const start = num(rows[0]?.start_ctx)
  const rest = num(rows[0]?.ctx) - start - parts.reduce((sum, part) => sum + part.tokens, 0)
  const own = (kind: RampPartKind, tokens: number): RampPart => ({ kind, name: '', lines: null, tokens, callId: null })
  return {
    finding: 'ramp',
    files: new Set(parts.filter((part) => part.kind === 'file').map((part) => part.name)).size,
    commands: parts.filter((part) => part.kind === 'command').length,
    compacted: rows[0]?.compacted === true,
    parts: [own('start', start), ...parts, own('rest', rest)].filter((part) => part.tokens > 0).sort((a, b) => b.tokens - a.tokens),
  }
}

export function mapRereadInside(rows: Row[]): RereadInside {
  return {
    finding: 'reread',
    sessions: num(rows[0]?.sessions),
    rows: rows.map((row) => ({ sessionId: String(row.session_id), task: text(row.task), title: text(row.title), lines: linesOf(row.input), times: num(row.times), callId: String(row.tool_use_id) })),
  }
}

export function mapHeavyInside(rows: Row[]): HeavyInside {
  return {
    finding: 'heavy',
    sessions: num(rows[0]?.sessions),
    calls: rows.map((row) => ({ sessionId: String(row.session_id), task: text(row.task), title: text(row.title), callId: String(row.tool_use_id), at: isoOf(row.at) ?? '', tokens: tokensOf(row.chars) })),
  }
}

export async function readLeakInside(db: LeakInsideDb, query: LeakInsideQuery, key: string, norms: LeakNorms): Promise<LeakInside> {
  const { of } = query
  const period = [query.from, query.to, key]
  switch (of.finding) {
    case 'ramp':
      return mapRampInside(await db.plain(RAMP_INSIDE, [of.session]))
    case 'reread':
      return mapRereadInside(await db.base(REREAD_INSIDE, query, [...period, of.path]))
    case 'heavy':
      return mapHeavyInside(await db.base(HEAVY_INSIDE, query, [...period, norms.heavyTokens, of.name, of.what]))
  }
}
