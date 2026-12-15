-- v29 → v30 (BTN-2152). The stored attribution (message_projects, step 28) is refreshed only for the responses whose
-- project can have changed: the hub's service rewrote all 314 thousand rows after every collector run and every
-- machine's post, 5–8 s of the database each time. Triggers queue what `BASE`'s attribution reads (the root's
-- src/stats/base-sql.ts), apart from step 29's queues, which the price refresh empties:
-- - a response written or gone: its row, its folder and its stored task (message_prices);
-- - a session written: the folder of its responses (`whole`);
-- - either of them: the responses run in the session's temp folder (<config>/jobs/<first 8 of its id>/tmp) take its
--   folder and its first task.
create table if not exists stale_project_messages (message_id text primary key);
create table if not exists stale_project_sessions (session_id text primary key, whole boolean not null);

create or replace function stale_project_messages_mark() returns trigger language plpgsql as $$
begin
  insert into stale_project_messages (message_id) select distinct message_id from changed on conflict do nothing;
  insert into stale_project_sessions (session_id, whole)
  select distinct session_id, false from changed where session_id is not null on conflict do nothing;
  return null;
end $$;

create trigger messages_projects_insert after insert on messages referencing new table as changed
for each statement execute function stale_project_messages_mark();
create trigger messages_projects_update_new after update on messages referencing new table as changed
for each statement execute function stale_project_messages_mark();
create trigger messages_projects_update_old after update on messages referencing old table as changed
for each statement execute function stale_project_messages_mark();
create trigger messages_projects_delete after delete on messages referencing old table as changed
for each statement execute function stale_project_messages_mark();

-- The attribution reads only the stored task: a new price alone (a catalogue change rewrites thousands) queues nothing.
create or replace function stale_project_prices_mark() returns trigger language plpgsql as $$
begin
  insert into stale_project_messages (message_id) select distinct message_id from changed on conflict do nothing;
  return null;
end $$;

create or replace function stale_project_tasks_mark() returns trigger language plpgsql as $$
begin
  insert into stale_project_messages (message_id)
  select distinct n.message_id from new_rows n join old_rows o on o.message_id = n.message_id
  where n.task is distinct from o.task
  on conflict do nothing;
  return null;
end $$;

create trigger message_prices_projects_insert after insert on message_prices referencing new table as changed
for each statement execute function stale_project_prices_mark();
create trigger message_prices_projects_update after update on message_prices
referencing old table as old_rows new table as new_rows
for each statement execute function stale_project_tasks_mark();
create trigger message_prices_projects_delete after delete on message_prices referencing old table as changed
for each statement execute function stale_project_prices_mark();

create or replace function stale_project_sessions_mark() returns trigger language plpgsql as $$
begin
  insert into stale_project_sessions (session_id, whole) select distinct session_id, true from changed
  on conflict (session_id) do update set whole = true;
  return null;
end $$;

create trigger sessions_projects_insert after insert on sessions referencing new table as changed
for each statement execute function stale_project_sessions_mark();
create trigger sessions_projects_update after update on sessions referencing new table as changed
for each statement execute function stale_project_sessions_mark();
create trigger sessions_projects_delete after delete on sessions referencing old table as changed
for each statement execute function stale_project_sessions_mark();

-- Nothing was queued before this step: the next refresh is a whole one.
delete from tally_meta where name = 'attribution';
