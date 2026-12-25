// $1 project keys. Requests are those of the main thread, numbered within the session; a successor is a
// session started from a checkpoint note. The note is whatever a session spent from writing it to its end,
// the recovery is what a successor spent before its first edit. A note is a write of the note file or a call of the
// tasks server's handoff_write under any agent name of it (BTN-1240), as `isKept` in src/sessions/note.ts, or a text
// that is a note (BTN-2124): `note` of its block in `session_activity`, set by the collector through `messageNoteOf`, or,
// in a row kept before it did (BTN-2180), the head at the start of the text, which is flattened to one line there.
export const CHECKPOINT = `
with own as (
  select s.session_id, coalesce(s.launch_reason = 'checkpoint', false) as handed, split_part(st.task, '-', 1) as key
  from sessions s
  join session_tasks st on st.session_id = s.session_id
  where split_part(st.task, '-', 1) = any($1::text[])
), reqs as (
  select c.session_id, c.message_id, c.cost, c.price_model,
    c.input + c.cache_write_5m + c.cache_write_1h + c.cache_read as ctx,
    row_number() over (partition by c.session_id order by c.at, c.message_id) as n
  from message_costs_stored c
  join own o on o.session_id = c.session_id
  where c.agent_id is null and c.entrypoint is distinct from 'tally-classify'
), marks as (
  select r.session_id,
    min(r.n) filter (where not t.kept and t.brief not like '%.temp/handoff%.md') as edit_n,
    min(r.n) filter (where t.kept or t.brief like '%.temp/handoff%.md') as note_n
  from (
    select message_id, name, brief, name ~'(^|[_.])handoff_write$' as kept from tool_calls
  ) t
  join reqs r on r.message_id = t.message_id
  where t.kept or t.name in ('Edit', 'Write', 'MultiEdit', 'NotebookEdit')
  group by r.session_id
), notes as materialized (
  -- Found before the join with the requests: joined in one step, each request was compared with every note (BTN-2432).
  select a.session_id, a.event->'message'->>'id' as message_id
  from session_activity a
  where a.event->>'type' = 'assistant' and jsonb_typeof(a.event->'message'->'content') = 'array'
    and exists (
      select 1 from jsonb_array_elements(a.event->'message'->'content') b
      where b->>'type' = 'text'
        and (b->>'note' = 'true' or b->>'text' ~* '^(status:.*?)?(#{1,6} ?|[*_]{1,3})Handoff note([^a-z]|$)')
    )
), said as (
  select r.session_id, min(r.n) as note_n
  from notes a
  join reqs r on r.session_id = a.session_id and r.message_id = a.message_id
  group by r.session_id
), per as (
  select o.session_id, o.key, o.handed,
    max(r.ctx) as peak,
    max(r.ctx) filter (where r.n = 15) as ctx15,
    sum(r.cost) filter (where r.n < m.edit_n) as recovery,
    sum(r.cost) filter (where r.n >= least(m.note_n, s.note_n)) as note,
    (array_agg(r.price_model order by r.n))[1] as price_model
  from own o
  join reqs r on r.session_id = o.session_id
  left join marks m on m.session_id = o.session_id
  left join said s on s.session_id = o.session_id
  group by o.session_id, o.key, o.handed
), total as (
  select key,
    count(*) filter (where handed) as handoffs,
    count(*) filter (where peak > 150000) as sessions,
    percentile_cont(0.5) within group (order by ctx15) filter (where handed) as base,
    percentile_cont(0.5) within group (order by recovery) filter (where handed) as recovery,
    percentile_cont(0.5) within group (order by note) as note,
    mode() within group (order by price_model) filter (where handed) as price_model
  from per
  group by key
)
-- The row the model was priced by. One key may be in two sources, the order is Tally's price_rank (BTN-2228); inline,
-- so a database before step 36 reads too.
select t.key, t.handoffs, t.sessions, t.base, t.recovery, t.note, (
  select p.cache_read from model_prices p
  where p.model = t.price_model
  order by case p.source when 'config' then 1 when 'fixed' then 2 when 'catalogue' then 3 else 4 end limit 1
) as cache_read
from total t`
