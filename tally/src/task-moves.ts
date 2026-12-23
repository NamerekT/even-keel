import { BUILTIN } from '../../src/builtin/model.js'
import type { Queryable } from '../../src/storage/database.js'

/** An old id of a built-in task and the id of its copy in the tracker the project switched to (BTN-1076). */
export interface TaskMove {
  old: string
  task: string
}

// Only a project that left the built-in tracker: before the switch the old task is the one the chain works.
const MOVES = `
select e.source_key || '-' || t.number as old, t.new_key as task
from tracker_export_tasks t
join tracker_exports e on e.project_id = t.project_id
where t.stage = 'marked' and t.new_key is not null and e.source_key is not null
  and not exists (
    select 1 from setting_values v where v.key = 'tracker' and v.project_id = t.project_id and v.qualifier = '' and v.value = $1
  )
order by e.source_key, t.number`

// The names of the tasks in trackers their project came back from (step 102): to the built-in id, or, once the project
// left again, to the last copy's. A name under the key the built-in project has now is a live task's own id.
const FORMER = `
with former as (
  select f.name as old, f.at, p.key, b.number, c.new_key,
    exists (select 1 from setting_values v where v.key = 'tracker' and v.project_id = f.project_id and v.qualifier = '' and v.value = $1) as here
  from builtin_former_names f
  join projects p on p.id = f.project_id
  join builtin_tasks b on b.id = f.task_id
  left join tracker_export_tasks c on c.project_id = f.project_id and c.task_id = f.task_id and c.stage = 'marked'
),
now as (select old, at, key, here, case when here then key || '-' || number else new_key end as task from former)
select distinct on (old) old, task from now
where task is not null and task <> old and not (here and regexp_replace(old, '-[0-9]+$', '') = upper(key))
order by old, at desc`

/**
 * The moved tasks of the projects switched off the built-in tracker and back, from Even Keel's state database
 * (`source_key` of step 50, `tracker_export_tasks` of BTN-1073, `builtin_former_names` of BTN-1294), an old id once: the
 * last copy's says over an earlier name. A database before those steps has none.
 */
export async function taskMoves(db: Queryable): Promise<TaskMove[]> {
  const read = async (sql: string) => (await db.query<TaskMove>(sql, [JSON.stringify(BUILTIN)]).catch(() => ({ rows: [] }))).rows
  const former = await read(FORMER)
  const moves = new Map([...former, ...(await read(MOVES))].map((row) => [row.old, row.task]))
  return [...moves].map(([old, task]) => ({ old, task }))
}

/**
 * $1 — `TaskMove[]`. Each link is kept (a project forgotten by Even Keel keeps its tasks' links) until its old id is a
 * task's id again: a project that came back has its first ids. The new task's row, while no tracker gave it a title,
 * takes the old task's.
 */
export const TASK_MOVES = `
with x as (select old, task from jsonb_to_recordset($1::jsonb) as x(old text, task text)),
again as (delete from task_moves where old_task in (select task from x) and old_task not in (select old from x)),
moved as (
  insert into task_moves (old_task, task) select old, task from x
  on conflict (old_task) do update set task = excluded.task where task_moves.task is distinct from excluded.task
)
insert into tasks (task, title, fetched_at)
select x.task, t.title, 'epoch' from x join tasks t on t.task = x.old where coalesce(t.title, '') <> ''
on conflict (task) do update set title = excluded.title where coalesce(tasks.title, '') = ''`
