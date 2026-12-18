-- v31 → v32 (BTN-2167). The system prompt and tool definitions the CLI sent the API (`api-request-shape`, a service
-- row without a uuid). Every system text and tool definition is kept once by its hash (`prompt_blocks`); a shape is
-- the ordered list of its blocks' hashes under the CLI's own `shapeHash` (`prompt_shapes`); `session_shapes` says which
-- shapes a session sent and when. No foreign keys: a machine's rows and the backfill come in any order.
create table if not exists prompt_blocks (
  hash text primary key,
  kind text not null,
  name text,
  deferred boolean not null default false,
  chars integer not null,
  text text not null
);

create table if not exists prompt_shapes (
  shape_hash text primary key,
  version text,
  blocks text[] not null,
  first_seen timestamptz
);

create table if not exists session_shapes (
  session_id text not null,
  agent_id text not null default '',
  shape_hash text not null,
  first_seen timestamptz,
  last_seen timestamptz,
  primary key (session_id, agent_id, shape_hash)
);

create index if not exists session_shapes_shape on session_shapes (shape_hash);

-- Every block of a shape in its place. Tokens are estimated as Leaks estimates them: 4 characters a token. A deferred
-- tool reaches the model only after a tool search, so the weights below leave it out of the tokens.
create or replace view prompt_shape_parts as
select s.shape_hash, p.position::integer as position, b.hash, b.kind, b.name,
  case when b.kind = 'tool' and starts_with(b.name, 'mcp__') then split_part(substr(b.name, 6), '__', 1) end as mcp_server,
  b.deferred, b.chars, round(b.chars / 4.0)::bigint as tokens
from prompt_shapes s
cross join lateral unnest(s.blocks) with ordinality as p(hash, position)
join prompt_blocks b on b.hash = p.hash;

create or replace view prompt_shape_weights as
select s.shape_hash, s.version, s.first_seen,
  coalesce(sum(p.tokens) filter (where p.kind = 'system'), 0)::bigint as system_tokens,
  coalesce(sum(p.tokens) filter (where p.kind = 'tool' and not p.deferred), 0)::bigint as tool_tokens,
  coalesce(sum(p.tokens) filter (where p.mcp_server is not null and not p.deferred), 0)::bigint as mcp_tokens,
  count(p.hash) filter (where p.kind = 'system') as system_blocks,
  count(p.hash) filter (where p.kind = 'tool' and not p.deferred) as tools,
  count(p.hash) filter (where p.kind = 'tool' and p.deferred) as deferred_tools
from prompt_shapes s
left join prompt_shape_parts p using (shape_hash)
group by s.shape_hash, s.version, s.first_seen;

create or replace view session_prompt_weights as
select ss.session_id, ss.agent_id, ss.shape_hash, ss.first_seen, ss.last_seen, w.version,
  w.system_tokens, w.tool_tokens, w.mcp_tokens, w.system_blocks, w.tools, w.deferred_tools
from session_shapes ss
join prompt_shape_weights w using (shape_hash);

create or replace view session_mcp_weights as
select ss.session_id, ss.agent_id, ss.shape_hash, ss.first_seen, ss.last_seen, p.mcp_server,
  count(*) filter (where not p.deferred) as tools,
  count(*) filter (where p.deferred) as deferred_tools,
  coalesce(sum(p.tokens) filter (where not p.deferred), 0)::bigint as tokens
from session_shapes ss
join prompt_shape_parts p using (shape_hash)
where p.mcp_server is not null
group by ss.session_id, ss.agent_id, ss.shape_hash, ss.first_seen, ss.last_seen, p.mcp_server;
