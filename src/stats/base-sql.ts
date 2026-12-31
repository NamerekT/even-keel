// Shared model families: Claude/OpenAI tiers and other providers, with gpt for OpenAI models without a tier.
export const familyOf = (column: string) => `coalesce(
  substring(${column} from '^claude-([a-z]+)'),
  substring(${column} from '^(?:openai/)?gpt-[0-9.]+-(sol|luna|astra|terra)(?:-|$)'),
  substring(${column} from '^(?:openai/)?(gpt)-'),
  substring(lower(${column}) from '^(?:[^/]+/)?(deepseek|qwen|gemini|kimi|glm|mistral|llama|minimax)(?:[-./0-9]|$)')
)`

// The scope and account of a read, and the steps after the project: shared by `BASE` and `ATTRIBUTED_BASE`.
const SCOPE = `where ($4::text = 'all' or s.launch_reason is not null) and ($5::text is null or c.account = $5::text)`
const TAIL = `), base as (
  select * from project_base
), seven as (
  select message_id, sum(share) as share from limit_shares_stored where span = '7d' group by message_id
)`

// $1 Even Keel project keys, $2 their repository paths without drive, $3 time zone, $4 scope, $5 account or null,
// $6 folders without drive and $7 their groups (folderGroups). A path in $2 and $6 begins with the id of its machine
// elsewhere, the hub's own has none (placeKey), so a folder is compared only with those of the session's machine; a
// project comes once for each machine that has a folder of it.
// A message belongs to the Even Keel project of its task key, a message without a task to the Even Keel project
// whose repository holds its folder, anything else to the group of its folder. The folder is the one the session
// started in, so a session that ran cd stays in one project. A session started in the temp folder of another
// session (<config>/jobs/<first 8 of its id>/tmp, a test the other one ran) takes that one's task and folder.
// Folders are resolved once each in places and joined: per message the lookups cost ~4 s on 60k messages. Each step
// is materialized so that a folder is normalized once: inlined, the regular expressions ran again for every session
// row and every folder group they were compared with, ~1.4 s of each query (BTN-2038).
export const BASE = `
with folders as materialized (
  select f.machine, f.project_dir, d.dir, substring(d.dir from '/jobs/([0-9a-f]{8})/tmp(?:/|$)') as job
  from (
    select distinct coalesce(ms.machine, '') as machine, m.project_dir
    from messages m
    left join sessions ms on ms.session_id = m.session_id
    where m.project_dir is not null
  ) f
  cross join lateral (
    select f.machine || lower(regexp_replace(replace(f.project_dir, '\\', '/'), '^[a-zA-Z]:', '')) as dir
  ) d
), started as materialized (
  select fo.machine, fo.project_dir, p.task,
    coalesce(fo.machine || lower(regexp_replace(replace(p.project_dir, '\\', '/'), '^[a-zA-Z]:', '')), fo.dir) as dir
  from folders fo
  left join lateral (
    select ps.project_dir, coalesce(ps.launch_task, (
      select m.task from messages m where m.session_id = ps.session_id and m.task is not null order by m.at limit 1
    )) as task
    from sessions ps
    where fo.job is not null and left(ps.session_id, 8) = fo.job and coalesce(ps.machine, '') = fo.machine
    limit 1
  ) p on true
), places as materialized (
  select e.machine, e.project_dir, e.task,
    (
      select b.key from unnest($1::text[], $2::text[]) as b(key, dir)
      where e.dir = b.dir or starts_with(e.dir, b.dir || '/')
      order by length(b.dir) desc
      limit 1
    ) as tracked,
    (select g.label from unnest($6::text[], $7::text[]) as g(dir, label) where g.dir = e.dir) as label
  from started e
), project_base as (
  select c.message_id, c.session_id, coalesce(c.agent_id, '') as agent_id, t.task, c.at, c.cost, c.model, c.entrypoint,
    s.launch_reason, coalesce(s.project_dir, c.project_dir) as session_dir,
    coalesce(
      case when split_part(t.task, '-', 1) = any($1::text[]) then split_part(t.task, '-', 1) end,
      case when t.task is null then pl.tracked end,
      pl.label,
      c.project,
      '?'
    ) as project
  from message_costs_stored c
  left join sessions s on s.session_id = c.session_id
  left join places pl on pl.machine = coalesce(s.machine, '') and pl.project_dir = coalesce(s.project_dir, c.project_dir)
  cross join lateral (select coalesce(pl.task, c.task) as task) t
  ${SCOPE}
${TAIL}`

/**
 * `BASE` over the stored attribution (BTN-2039, `message_projects`, `src/stats/attribution.ts`): the same columns, the
 * project and task read from the table, so a filter by project is estimated from its statistics. Right only while the
 * stored mark is the reader's own; the folder parameters stay, typed in `typed`, to keep every query's numbering.
 */
export const ATTRIBUTED_BASE = `
with typed as (
  select $1::text[] as keys, $2::text[] as dirs, $6::text[] as folders, $7::text[] as labels
), project_base as (
  select c.message_id, c.session_id, coalesce(c.agent_id, '') as agent_id, a.task, c.at, c.cost, c.model, c.entrypoint,
    s.launch_reason, coalesce(s.project_dir, c.project_dir) as session_dir, a.project
  from message_projects a
  join message_costs_stored c on c.message_id = a.message_id
  left join sessions s on s.session_id = c.session_id
  ${SCOPE}
${TAIL}`

/** A query over `BASE` taken over the stored attribution; one that does not start with it stays as it is. */
export function attributed(sql: string): string {
  return sql.startsWith(BASE) ? ATTRIBUTED_BASE + sql.slice(BASE.length) : sql
}

/**
 * Bind the machine (BTN-1280): `null` — every machine, `''` — the hub's own, whose sessions carry none, an id — the
 * sessions a machine elsewhere sent.
 */
export function onMachine(sql: string, parameter: number): string {
  const account = 'and ($5::text is null or c.account = $5::text)'
  return sql.replace(account, `${account} and ($${parameter}::text is null or coalesce(s.machine, '') = $${parameter}::text)`)
}

/** Bind the excluded keys after a query's existing parameters, once project attribution is complete. */
export function excludingProjects(sql: string, parameter: number): string {
  return sql.replace('select * from project_base', `select * from project_base where not (project = any($${parameter}::text[]))`)
}
