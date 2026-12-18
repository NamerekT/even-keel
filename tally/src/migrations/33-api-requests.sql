-- v32 → v33 (BTN-2168). The parameters of each request the CLI sent the API (`api-request`, a service row without a
-- uuid, written before the request), narrow: no raw row, no `tail`, `keep` or `requestDigest`. The betas list repeats
-- on every request, so it is kept once by its hash (`request_betas`). No foreign keys: a machine's rows and the
-- backfill come in any order.
create table if not exists request_betas (
  hash text primary key,
  betas text[] not null
);

create table if not exists api_requests (
  id text primary key,
  session_id text not null,
  agent_id text not null default '',
  at timestamptz,
  version text,
  query_source text,
  shape_hash text,
  model text,
  max_tokens integer,
  thinking text,
  thinking_display text,
  effort text,
  betas_hash text,
  context_edits text[] not null default '{}',
  cache_places text[] not null default '{}',
  thread text,
  base text,
  previous_message_id text
);

create index if not exists api_requests_session_at on api_requests (session_id, at);
create index if not exists api_requests_base on api_requests (base);

-- The response of each request. Exact where the thread names it: the next request of the thread has `base` = this
-- request and `previous_message_id` = its response. Otherwise (the session's last request, one before a new thread) by
-- time: the session's first response at or after the request and before its next request. The order of rows in the
-- file is no guide: a response's rows are sometimes written after the next request.
create or replace view request_messages as
with ordered as (
  select r.id, r.session_id, r.agent_id, r.at,
    lead(r.at) over (partition by r.session_id, r.agent_id order by r.at, r.id) as next_at
  from api_requests r
)
select o.id as request_id, o.session_id, o.agent_id, o.at,
  coalesce(f.message_id, t.message_id) as message_id,
  case when f.message_id is not null then 'thread' when t.message_id is not null then 'time' end as linked_by
from ordered o
left join lateral (
  select n.previous_message_id as message_id
  from api_requests n
  where n.base = o.id and n.previous_message_id is not null
  order by n.at
  limit 1
) f on true
left join lateral (
  select m.message_id
  from messages m
  where f.message_id is null and m.session_id = o.session_id and coalesce(m.agent_id, '') = o.agent_id
    and m.at >= o.at and (o.next_at is null or m.at < o.next_at)
  order by m.at, m.message_id
  limit 1
) t on true;
