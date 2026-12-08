-- v26 → v27 (BTN-2032). What each session had loaded, for the Leaks page's "Connected but barely used": the MCP servers
-- whose tools the CLI listed and the skills of its skill listing, by name. The sizes are not kept here: the raw rows
-- hold a listing cut to 2000 characters, and the page takes them from a whole transcript on the machine. The rows
-- loaded before this step get theirs from `line_raws` in the collector, a batch of sessions at a time
-- (`backfillSessionLoads`), never in this transaction.
create table session_loads (
  session_id text not null,
  kind text not null check (kind in ('mcp', 'skill')),
  name text not null,
  primary key (session_id, kind, name)
);
create index session_loads_name on session_loads (kind, name);

-- An MCP server is the `<server>` of a tool `mcp__<server>__<tool>`: of the tools a prompt snapshot lists, or of the
-- lines of a deferred tools delta. A skill is a name of the skill listing's `names`.
create function session_load(l lines, r line_raws) returns table (session_id text, kind text, name text) language sql immutable as $$
  select distinct l.session_id, x.kind, x.name
  from (select r.raw->'attachment' as a) attachment
  cross join lateral (
    select 'mcp' as kind, substring(e from '^mcp__(.+?)__') as name
    from jsonb_array_elements_text(case when a->>'type' = 'deferred_tools_delta' and jsonb_typeof(a->'addedLines') = 'array'
      then a->'addedLines' else '[]'::jsonb end) e
    union all
    select 'mcp', substring(t->>'name' from '^mcp__(.+?)__')
    from jsonb_array_elements(case when a->>'type' = 'prompt_snapshot' and jsonb_typeof(a->'tools') = 'array'
      then a->'tools' else '[]'::jsonb end) t
    union all
    select 'skill', n
    from jsonb_array_elements_text(case when a->>'type' = 'skill_listing' and jsonb_typeof(a->'names') = 'array'
      then a->'names' else '[]'::jsonb end) n
  ) x
  where l.type = 'attachment' and l.session_id is not null and x.name is not null and x.name <> ''
$$;

create function record_session_loads() returns trigger language plpgsql as $$
begin
  insert into session_loads
  select s.* from inserted r join lines l on l.uuid = r.uuid cross join lateral session_load(l, r) s
  where l.type = 'attachment'
  on conflict do nothing;
  return null;
end $$;
create trigger record_loads after insert on line_raws referencing new table as inserted
for each statement execute function record_session_loads();
