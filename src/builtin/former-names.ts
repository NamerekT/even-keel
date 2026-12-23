import type { Queryable, Tx } from '../storage/database.js'
import type { TaskMoved } from '../tracker/card.js'
import { parseTaskId } from '../tracker/model.js'
import type { FoundTask } from '../tracker/search.js'
import { BUILTIN, builtinStatus } from './model.js'

/**
 * The names a built-in task had in the trackers its project was moved to and came back from (BTN-1294, step 102): a
 * number written in a text there — a description, a commit, a branch — still leads to the task. A name points at the
 * task's row, so it holds over any number of moves.
 */

/** A place of another tracker: the adapter's kind and the project there (`placeName`). */
export interface FormerPlace {
  tracker: string
  place: string
}

/** The project of a tracker, by its place, or by its key where the key is the place (Huly). */
export const placeName = ({ place, key }: { place: string; key: string }): string => (place === '' ? key : place).toLowerCase()

export interface FormerName {
  /** The task's number there. */
  number: number
  name: string
  /** The built-in task's row id. */
  task: string
  /** It was still there when the project came back. */
  present: boolean
}

/** Keeps the names the project's tasks had at the place; a number there names one task, the last kept. */
export async function saveFormerNames(tx: Tx, project: string, at: string, { tracker, place }: FormerPlace, names: readonly FormerName[]): Promise<void> {
  for (const each of names) {
    await tx.query(
      `insert into builtin_former_names (project_id, tracker, place, number, name, task_id, present, at) values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (project_id, tracker, place, number) do update set name = excluded.name, task_id = excluded.task_id, present = excluded.present, at = excluded.at`,
      [project, tracker, place, each.number, each.name.toUpperCase(), each.task, each.present, at],
    )
  }
}

/** The project's tasks of its earlier moves to the place, by their numbers there. */
export async function formerAt(db: Queryable, project: string, { tracker, place }: FormerPlace): Promise<FormerName[]> {
  const { rows } = await db.query<{ number: number; name: string; task_id: string; present: boolean }>(
    'select number, name, task_id, present from builtin_former_names where project_id = $1 and tracker = $2 and place = $3 order by number',
    [project, tracker, place],
  )
  return rows.map((row) => ({ number: row.number, name: row.name, task: row.task_id, present: row.present }))
}

/** How many tasks of the project's earlier moves to the place were there when it came back: a new copy goes beside them. */
export async function copiesLeft(db: Queryable, project: string, { tracker, place }: FormerPlace): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    'select count(*)::int as count from builtin_former_names where project_id = $1 and tracker = $2 and place = $3 and present',
    [project, tracker, place],
  )
  return rows[0]?.count ?? 0
}

/** The prefixes of every former name and of the projects copied away: the page makes links of the keys that carry them. */
export async function formerPrefixes(db: Queryable): Promise<string[]> {
  const { rows } = await db.query<{ prefix: string }>(
    `select regexp_replace(name, '-[0-9]+$', '') as prefix from builtin_former_names
     union select upper(source_key) from tracker_exports where source_key is not null and finished_at is not null order by 1`,
  )
  return rows.map((row) => row.prefix)
}

/** How the projects name their tasks now. */
export interface CurrentNames {
  /** By project: its key. */
  keys: Readonly<Record<string, string>>
  trackers: Readonly<Record<string, string>>
}

/** The task a former name leads to: found by that name, `moved` — its key now and, in another tracker, its address. */
export interface CurrentTask extends FoundTask {
  moved: TaskMoved
}

/**
 * The task `id` was before: by a name of an earlier move, else by the key and number the project's tasks had on the
 * built-in tracker it left. The task goes by its id here for a project on the built-in tracker, else by its last copy's.
 * `null` — no such name, or a task that was not copied when its project left. The caller asks only for an id no tracker
 * gives now: a live id goes to its own tracker.
 */
export async function currentTask(db: Queryable, id: string, { keys, trackers }: CurrentNames): Promise<CurrentTask | null> {
  const name = id.trim().toUpperCase()
  const parsed = parseTaskId(name)
  if (parsed === null) return null
  const { rows } = await db.query<{ project_id: string; number: number; title: string; status: string; milestone: string | null; new_key: string | null; url: string | null }>(
    `with named as (
       select task_id, at from builtin_former_names where name = $1
       union all
       select t.task_id, coalesce(e.finished_at, e.started_at) from tracker_exports e join tracker_export_tasks t on t.project_id = e.project_id
        where upper(e.source_key) = $2 and t.number = $3 and t.stage = 'marked'
     )
     select b.project_id, b.number, b.title, b.status, m.name as milestone, c.new_key, c.url
       from named n join builtin_tasks b on b.id = n.task_id
       left join builtin_milestones m on m.id = b.milestone_id
       left join tracker_export_tasks c on c.project_id = b.project_id and c.task_id = b.id and c.stage = 'marked'
      order by n.at desc, b.project_id`,
    [name, parsed.project, parsed.number],
  )
  for (const row of rows) {
    const tracker = trackers[row.project_id]
    if (tracker === undefined) continue
    const here = tracker === BUILTIN
    const now = here ? `${keys[row.project_id] ?? row.project_id}-${row.number}` : row.new_key
    if (now === null || now.toUpperCase() === name) continue
    return {
      project: row.project_id,
      id: name,
      title: row.title,
      status: builtinStatus(row.status) ?? { name: row.status, category: 'ToDo' },
      milestone: row.milestone,
      moved: { key: now, url: here ? null : row.url },
    }
  }
  return null
}

/**
 * The former names for the service: which prefixes the page looks up, held in memory (`load` at the start and after a
 * project's import), and the task behind a name.
 */
export class FormerNames {
  private list: string[] = []

  constructor(
    private readonly db: Queryable,
    private readonly names: () => CurrentNames,
  ) {}

  async load(): Promise<void> {
    this.list = await formerPrefixes(this.db)
  }

  prefixes(): readonly string[] {
    return this.list
  }

  /** `null` — no task had this name. */
  async find(id: string): Promise<CurrentTask | null> {
    const parsed = parseTaskId(id.trim().toUpperCase())
    if (parsed === null || !this.list.includes(parsed.project)) return null
    return currentTask(this.db, id, this.names())
  }

  /** The key now of the task that had this one; `null` — none had. */
  async nowOf(id: string): Promise<string | null> {
    return (await this.find(id))?.moved.key ?? null
  }
}
