import type { Queryable } from '../../src/stats/tally-schema.js'

/**
 * The rows loaded before step 26 (BTN-2030) get the answer sizes, commands and hook texts from their raw lines here, a
 * batch of sessions at a time, so that one run never holds `tool_calls` for the whole archive.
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

/** Fills one batch of sessions after `after`; the last session id of the batch, or null when none is left. */
export async function backfillLeakInputs(client: Queryable, after: string, size = LEAK_INPUTS_BATCH): Promise<string | null> {
  const { rows } = await client.query<{ session_id: string }>(
    'select session_id from sessions where session_id > $1 order by session_id limit $2',
    [after, size],
  )
  if (rows.length === 0) return null
  const ids = rows.map((row) => row.session_id)
  for (const sql of [RESULT_CHARS, COMMANDS, HOOK_TEXTS]) await client.query(sql, [ids])
  return ids.at(-1)!
}
