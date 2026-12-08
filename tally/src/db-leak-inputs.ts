import type { Queryable } from '../../src/stats/tally-schema.js'

/**
 * The rows loaded before step 26 (BTN-2030) get the answer sizes, commands and hook texts from their raw lines here, and
 * those before step 27 (BTN-2032) what their sessions had loaded, a batch of sessions at a time, so that one run never
 * holds `tool_calls` for the whole archive.
 */
export const LEAK_INPUTS_BATCH = 200

const BLOCKS = `jsonb_array_elements(case jsonb_typeof(r.raw->'message'->'content')
  when 'array' then r.raw->'message'->'content' else '[]'::jsonb end) b`

const RESULT_CHARS = `
update tool_calls tc set result_chars = x.chars
from (
  select b->>'tool_use_id' as id, max(tool_result_chars(b)) as chars
  from lines l join line_raws r on r.uuid = l.uuid cross join lateral ${BLOCKS}
  where l.session_id = any($1::text[]) and l.type = 'user' and b->>'type' = 'tool_result'
  group by 1
) x
where tc.tool_use_id = x.id and tc.result_chars is null`

const COMMANDS = `
update tool_calls tc set command = x.command
from (
  select distinct on (b->>'id') b->>'id' as id, command_line(b->'input'->>'command') as command
  from lines l join line_raws r on r.uuid = l.uuid cross join lateral ${BLOCKS}
  where l.session_id = any($1::text[]) and l.type = 'assistant' and b->>'type' = 'tool_use'
    and jsonb_typeof(b->'input'->'command') = 'string'
) x
where tc.tool_use_id = x.id and tc.command is null and x.command is not null`

const HOOK_TEXTS = `
insert into hook_texts
select h.* from lines l join line_raws r on r.uuid = l.uuid cross join lateral hook_text(l, r) h
where l.session_id = any($1::text[]) and l.type = 'attachment'
on conflict (uuid) do nothing`

// Step 27 (BTN-2032): what each session had loaded.
const SESSION_LOADS = `
insert into session_loads
select s.* from lines l join line_raws r on r.uuid = l.uuid cross join lateral session_load(l, r) s
where l.session_id = any($1::text[]) and l.type = 'attachment'
on conflict do nothing`

/** A backfill of one batch of sessions after a cursor: the last session id of the batch, or null when none is left. */
export type SessionBackfill = (client: Queryable, after: string, size?: number) => Promise<string | null>

const bySessions = (statements: readonly string[]): SessionBackfill => async (client, after, size = LEAK_INPUTS_BATCH) => {
  const { rows } = await client.query<{ session_id: string }>(
    'select session_id from sessions where session_id > $1 order by session_id limit $2',
    [after, size],
  )
  if (rows.length === 0) return null
  const ids = rows.map((row) => row.session_id)
  for (const sql of statements) await client.query(sql, [ids])
  return ids.at(-1)!
}

/** Step 26's answer sizes, commands and hook texts. */
export const backfillLeakInputs = bySessions([RESULT_CHARS, COMMANDS, HOOK_TEXTS])
/** Step 27's loaded MCP servers and skills. */
export const backfillSessionLoads = bySessions([SESSION_LOADS])
