-- v25 → v26 (BTN-2030). What the Leaks page needs and only the raw rows held: the size of a tool's answer, the command
-- of a call, and the text a hook adds to a message. The rows loaded before this step get them from `line_raws` in the
-- collector, a batch of sessions at a time (`backfillLeakInputs`), never in this transaction: a scan of every raw row
-- here would hold the lock on `tool_calls` for as long as it reads.
alter table tool_calls add column result_chars integer, add column command text;

create table hook_texts (
  uuid text primary key,
  session_id text,
  agent_id text,
  at timestamptz,
  event text,
  hook text,
  tool_use_id text,
  chars integer not null,
  text text not null
);
create index hook_texts_session on hook_texts (session_id, at);

-- A string's length before `compact` cut it: the kept part plus the count of its `…[+N]` tail.
create function full_length(s text) returns integer language sql immutable as $$
  select (length(s) - coalesce(length(substring(s from '…\[\+\d+\]$')), 0)
    + coalesce(substring(s from '…\[\+(\d+)\]$')::int, 0))::int
$$;

-- The text a `tool_result` block gives the model: a string, or the text blocks of a list; images do not count.
create function tool_result_chars(b jsonb) returns integer language sql immutable as $$
  select case jsonb_typeof(b->'content')
    when 'string' then full_length(b->>'content')
    when 'array' then (select coalesce(sum(full_length(c->>'text')), 0)::int
      from jsonb_array_elements(b->'content') c where c->>'type' = 'text')
    else 0 end
$$;

-- The first line of a command, as `commandOf` in `src/parse.ts` keeps it.
create function command_line(command text) returns text language sql immutable as $$
  select nullif(left(btrim(split_part(command, E'\n', 1), E' \t\r'), 300), '')
$$;

-- A hook's `additionalContext`, as the CLI records it: an attachment whose content is the list of the texts it adds.
create function hook_text(l lines, r line_raws) returns setof hook_texts language sql immutable as $$
  select l.uuid, l.session_id, l.agent_id, l.at, a->>'hookEvent', a->>'hookName', a->>'toolUseID',
    (select (coalesce(sum(full_length(e)), 0) + greatest(count(*) - 1, 0))::int from jsonb_array_elements_text(parts) e),
    (select left(coalesce(string_agg(e, E'\n' order by n), ''), 2000) from jsonb_array_elements_text(parts) with ordinality x(e, n))
  from (select r.raw->'attachment' as a) attachment
  cross join lateral (select case jsonb_typeof(a->'content')
    when 'array' then a->'content' when 'string' then jsonb_build_array(a->'content') end as parts) content
  where l.type = 'attachment' and a->>'type' = 'hook_additional_context' and parts is not null
$$;

create function record_hook_texts() returns trigger language plpgsql as $$
begin
  insert into hook_texts
  select h.* from inserted r join lines l on l.uuid = r.uuid cross join lateral hook_text(l, r) h
  where l.type = 'attachment'
  on conflict (uuid) do nothing;
  return null;
end $$;
create trigger record_hooks after insert on line_raws referencing new table as inserted
for each statement execute function record_hook_texts();
