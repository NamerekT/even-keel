import { fail } from '../notice/notice.js'
import type { Db } from '../storage/database.js'
import { PRIORITIES, type TaskPriority, type TaskStatus } from '../tracker/model.js'
import { BUILTIN_STATUSES, builtinStatus, type BuiltinMilestone, type CommentAuthor, type RelationKind } from './model.js'
import type { PictureSize } from './picture-size.js'

/** A task of the built-in tracker: its project's id and its number there. */
export interface TaskKey {
  project: string
  number: number
}

export interface BuiltinTask extends TaskKey {
  title: string
  /** Markdown. */
  description: string
  /** Grows only when the description changes: a whole replacement names the one it started from. */
  descriptionRev: number
  status: TaskStatus
  priority: TaskPriority
  milestone: BuiltinMilestone | null
  /** The component's name (BTN-1288); `null` — none. */
  component: string | null
  /** Where the component's tasks run (BTN-2512, `MachineChoice`): Even Keel's own, not the task's data; absent — anywhere. */
  componentMachines?: string[]
  /** The parent's number in the same project. */
  parent: number | null
  subtasks: number
  labels: string[]
  blockedBy: TaskKey[]
  blocks: TaskKey[]
  related: TaskKey[]
  /** Grows on every change of the task: a poll compares it, nothing is refused by it. */
  version: number
  createdAt: string
  updatedAt: string
  /** The last change of its status (BTN-1973); one never changed — its last change: when a closed task closed. */
  statusAt: string
  /** Minutes of the agent's work (BTN-911); `null` — none. */
  estimate: number | null
}

export interface BuiltinComment {
  id: string
  author: CommentAuthor
  body: string
  at: string
  /** `<Provider> | <model>` of the session an agent's comment came from; `null` — not an agent's, or not known. */
  model: string | null
  /** The name of another person of the tracker an imported comment came from (BTN-1405); absent — the user's own. */
  name?: string
}

/** An attachment of a task (BTN-773): its bytes are `files/<sha256>` of the state database's folder. */
export interface BuiltinFile {
  id: string
  name: string
  /** What the browser declared; shown only, never served as. */
  type: string
  size: number
  sha256: string
  at: string
  /** `null` — the file has no size to show it at; absent — not read yet (BTN-2255). */
  picture?: PictureSize | null
}

/** `width` and `height` are null until read and 0 when the file has none. */
export type FileRow = Omit<BuiltinFile, 'picture'> & { width: number | null; height: number | null }

export interface NewBuiltinTask {
  project: string
  title: string
  description?: string
  /** Todo by default, so the chain takes it. */
  status?: string
  priority?: TaskPriority
  /** Created when the project has none of this name. */
  milestone?: string | null
  /** One of the project's components by name; an unknown one is refused, never created. */
  component?: string | null
  parent?: number | null
  labels?: string[]
  /** Minutes of the agent's work; none by default. */
  estimate?: number | null
  /** The row's id, chosen by the caller (a tasks_create marker, BTN-905); a new UUID by default. */
  id?: string
  /** The number the import keeps from the source tracker (BTN-1405); one past the last by default. */
  number?: number
}

/**
 * An edit of a short field: what the editor saw and what it sets. Refused only when the field holds neither by now, so
 * another edit of another field, or of this one to the same value, is no conflict.
 */
export type FieldEdit =
  | { field: 'title'; from: string; to: string }
  | { field: 'status'; from: string; to: string }
  | { field: 'priority'; from: TaskPriority; to: TaskPriority }
  /** By name; a new name creates the milestone. */
  | { field: 'milestone'; from: string | null; to: string | null }
  /** By name; an unknown name is refused, or made a new component with `create` (the card's "Create"). */
  | { field: 'component'; from: string | null; to: string | null; create?: boolean }
  | { field: 'parent'; from: number | null; to: number | null }
  /** The whole text, as typed: the card's editor (BTN-772). An agent's edits go by revision or by patch. */
  | { field: 'description'; from: string; to: string }

export interface TaskRow {
  id: string
  project_id: string
  number: number
  title: string
  description: string
  description_rev: number
  status: string
  priority: string
  milestone_id: string | null
  parent_id: string | null
  version: number
  created_at: string
  updated_at: string
}

export const TASK_COLUMNS = 'id, project_id, number, title, description, description_rev, status, priority, milestone_id, parent_id, version, created_at, updated_at'
export const FILE_COLUMNS = 'id, name, type, size::float8 as size, sha256, at, width, height'

export const fileOf = ({ width, height, ...row }: FileRow): BuiltinFile => ({
  ...row,
  size: Number(row.size),
  ...(width === null || height === null ? {} : { picture: width > 0 && height > 0 ? { width, height } : null }),
})

/** A task without its description: what a list of tasks shows. */
export type BuiltinTaskHead = Omit<BuiltinTask, 'description'>

type HeadRow = Omit<TaskRow, 'description' | 'milestone_id' | 'parent_id'> & {
  estimate: number | null; milestone: string | null; milestone_date: number | null; component: string | null; component_machines: string | null; parent: number | null; subtasks: number
  status_at: string
}

/** The last change of the task `t`'s status, else its last change: `readClosed` orders the archive by the same. */
const STATUS_AT = `coalesce((select max(h.at) from builtin_history h where h.task_id = t.id and h.field = 'status'), t.updated_at)`
type LinkRow = { from_id: string; to_id: string; kind: RelationKind; from_project: string; from_number: number; to_project: string; to_number: number }

const HEAD_SELECT = `select t.id, t.project_id, t.number, t.title, t.description_rev, t.status, t.priority, t.version,
            t.created_at, t.updated_at, t.estimate, m.name as milestone, m.date::float8 as milestone_date, k.name as component,
            k.machines as component_machines, p.number as parent, (select count(*)::int from builtin_tasks c where c.parent_id = t.id) as subtasks, ${STATUS_AT} as status_at`
const HEAD_JOINS = `left join builtin_milestones m on m.id = t.milestone_id
       left join builtin_components k on k.id = t.component_id
       left join builtin_tasks p on p.id = t.parent_id`

/** The tasks of the projects, or the one of `number`, by project and number. */
export async function readTasks(db: Db, projects: readonly string[], number?: number): Promise<BuiltinTask[]> {
  if (projects.length === 0) return []
  const { rows } = await db.query<HeadRow & { description: string }>(
    `${HEAD_SELECT}, t.description
       from builtin_tasks t
       ${HEAD_JOINS}
      where t.project_id = any($1) and ($2::int is null or t.number = $2)
      order by t.project_id, t.number`,
    [projects, number ?? null],
  )
  const heads = await withRelations(db, rows)
  return heads.map((head, index) => ({ ...head, description: rows[index]!.description }))
}

/** The tasks of the projects without descriptions, by project and number (BTN-2153). */
export async function readProjectHeads(db: Db, projects: readonly string[]): Promise<BuiltinTaskHead[]> {
  if (projects.length === 0) return []
  const { rows } = await db.query<HeadRow>(
    `${HEAD_SELECT}
       from builtin_tasks t
       ${HEAD_JOINS}
      where t.project_id = any($1)
      order by t.project_id, t.number`,
    [projects],
  )
  return withRelations(db, rows)
}

/**
 * The tasks of these keys, without descriptions, by project and number: three queries for the whole list (BTN-1473), as
 * the tracker's poll reads a thousand tasks at a time. A key of no task is left out.
 */
export async function readTaskHeads(db: Db, keys: readonly TaskKey[]): Promise<BuiltinTaskHead[]> {
  if (keys.length === 0) return []
  const { rows } = await db.query<HeadRow>(
    `${HEAD_SELECT}
       from unnest($1::text[], $2::int[]) as w(project_id, number)
       join builtin_tasks t on t.project_id = w.project_id and t.number = w.number
       ${HEAD_JOINS}
      order by t.project_id, t.number`,
    [keys.map((key) => key.project), keys.map((key) => key.number)],
  )
  return withRelations(db, rows)
}

const grouped = <T>(rows: readonly T[], keysOf: (row: T) => string[]): Map<string, T[]> => {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    for (const key of new Set(keysOf(row))) {
      const group = groups.get(key)
      if (group === undefined) groups.set(key, [row])
      else group.push(row)
    }
  }
  return groups
}

/** The rows' tasks with their labels and links: two queries for all of them. */
async function withRelations(db: Db, rows: readonly HeadRow[]): Promise<BuiltinTaskHead[]> {
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)
  const [labels, links] = await Promise.all([
    db.query<{ task_id: string; name: string }>(
      `select tl.task_id, l.name from builtin_task_labels tl join builtin_labels l on l.id = tl.label_id
        where tl.task_id = any($1) order by lower(l.name)`,
      [ids],
    ),
    db.query<LinkRow>(
      `select r.from_id, r.to_id, r.kind, a.project_id as from_project, a.number as from_number, b.project_id as to_project, b.number as to_number
         from builtin_relations r join builtin_tasks a on a.id = r.from_id join builtin_tasks b on b.id = r.to_id
        where r.from_id = any($1) or r.to_id = any($1)
        order by b.project_id, b.number, a.project_id, a.number`,
      [ids],
    ),
  ])
  const labelsOf = grouped(labels.rows, (label) => [label.task_id])
  const linksOf = grouped(links.rows, (link) => [link.from_id, link.to_id])
  return rows.map((row) => {
    const mine = linksOf.get(row.id) ?? []
    const other = (link: LinkRow): TaskKey =>
      link.from_id === row.id ? { project: link.to_project, number: link.to_number } : { project: link.from_project, number: link.from_number }
    return {
      project: row.project_id,
      number: row.number,
      title: row.title,
      descriptionRev: row.description_rev,
      status: builtinStatus(row.status) ?? { name: row.status, category: 'UnStarted' },
      priority: priorityOf(row.priority),
      milestone: row.milestone === null ? null : { name: row.milestone, date: row.milestone_date },
      component: row.component,
      ...(row.component_machines === null ? {} : { componentMachines: JSON.parse(row.component_machines) as string[] }),
      parent: row.parent,
      subtasks: row.subtasks,
      labels: (labelsOf.get(row.id) ?? []).map((label) => label.name),
      blockedBy: mine.filter((link) => link.kind === 'blocks' && link.to_id === row.id).map(other),
      blocks: mine.filter((link) => link.kind === 'blocks' && link.from_id === row.id).map(other),
      related: mine.filter((link) => link.kind === 'relates').map(other),
      version: row.version,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      statusAt: row.status_at,
      estimate: row.estimate,
    }
  })
}

/**
 * A closed task of the archive's page (BTN-1445): what its row shows and its labels, which the "Outside the chain"
 * archive judges it by (BTN-1673); no links.
 */
export interface ClosedRow extends TaskKey {
  title: string
  status: TaskStatus
  priority: TaskPriority
  milestone: BuiltinMilestone | null
  parent: number | null
  subtasks: number
  labels: string[]
  /** The last change of its status; one never changed — its last change. */
  closedAt: string
}

export interface ClosedRows {
  /** How many tasks are in `statuses`. */
  total: number
  /** How many of them carry none of the uncounted labels (BTN-2000). */
  counted: number
  rows: ClosedRow[]
}

/**
 * The project's tasks in `statuses`, the last closed first, `limit` from `offset` on, and how many there are, with and
 * without those carrying an `uncounted` label, its case ignored: one query.
 */
export async function readClosed(db: Db, project: string, statuses: readonly string[], offset: number, limit: number, uncounted: readonly string[] = []): Promise<ClosedRows> {
  const { rows } = await db.query<{
    number: number; title: string; status: string; priority: string; milestone: string | null; milestone_date: number | null
    parent: number | null; subtasks: number; labels: string[] | null; closed_at: string; total: number; counted: number
  }>(
    `with closed as (
       select t.id, t.number, t.title, t.status, t.priority, t.milestone_id, t.parent_id, ${STATUS_AT} as closed_at
         from builtin_tasks t where t.project_id = $1 and t.status = any($2)
     )
     select n.total, n.counted, c.number, c.title, c.status, c.priority, c.closed_at, m.name as milestone, m.date::float8 as milestone_date,
            p.number as parent, (select count(*)::int from builtin_tasks s where s.parent_id = c.id) as subtasks,
            (select array_agg(l.name order by lower(l.name)) from builtin_task_labels tl join builtin_labels l on l.id = tl.label_id
              where tl.task_id = c.id) as labels
       from (select count(*)::int as total,
                    (count(*) filter (where not exists (
                      select 1 from builtin_task_labels tl join builtin_labels l on l.id = tl.label_id
                       where tl.task_id = closed.id and lower(trim(l.name)) = any($5::text[]))))::int as counted
               from closed) n
       left join lateral (select * from closed order by closed_at desc, number desc offset $3 limit $4) c on true
       left join builtin_milestones m on m.id = c.milestone_id
       left join builtin_tasks p on p.id = c.parent_id
      order by c.closed_at desc, c.number desc`,
    [project, statuses, offset, limit, uncounted.map((label) => label.trim().toLocaleLowerCase())],
  )
  return {
    total: rows[0]?.total ?? 0,
    counted: rows[0]?.counted ?? 0,
    rows: rows.flatMap((row) =>
      row.number === null
        ? []
        : [{
            project,
            number: row.number,
            title: row.title,
            status: builtinStatus(row.status) ?? { name: row.status, category: 'Won' },
            priority: priorityOf(row.priority),
            milestone: row.milestone === null ? null : { name: row.milestone, date: row.milestone_date },
            parent: row.parent,
            subtasks: row.subtasks,
            labels: row.labels ?? [],
            closedAt: row.closed_at,
          }],
    ),
  }
}

/** Whole minutes; the tasks server already refuses anything below one. */
export function estimateOf(minutes: number | null): number | null {
  return minutes === null ? null : Math.round(minutes)
}

export function titleOf(title: string): string {
  const trimmed = title.trim()
  if (trimmed === '') throw fail('builtin.emptyName', {})
  return trimmed
}

export function statusOf(name: string): TaskStatus {
  const status = builtinStatus(name)
  if (status === undefined) throw fail('builtin.badStatus', { status: name, statuses: BUILTIN_STATUSES.map((each) => each.name) })
  return status
}

export function priorityOf(priority: string): TaskPriority {
  if (!(PRIORITIES as readonly string[]).includes(priority)) throw fail('builtin.badPriority', { priority })
  return priority as TaskPriority
}

/**
 * A field's value as compared: a status, a milestone and a component by name ignoring case, a title as trimmed, a
 * description as is.
 */
export function normal(field: FieldEdit['field'], value: string | number | null): string | number | null {
  if (value === null || typeof value === 'number') return value
  if (field === 'status') return builtinStatus(value)?.name ?? value.trim()
  if (field === 'milestone' || field === 'component') return value.trim().toLocaleLowerCase()
  return field === 'title' ? value.trim() : value
}

export function shown(value: string | number | null): string | null {
  return value === null ? null : String(value)
}
