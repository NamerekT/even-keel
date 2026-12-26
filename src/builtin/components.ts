import { randomUUID } from 'node:crypto'
import { fail } from '../notice/notice.js'
import type { Db, Tx } from '../storage/database.js'
import { isOpen } from '../tracker/model.js'
import { lineDiff } from './diff.js'
import { logComponent, logTask, type Writer } from './history-log.js'
import { builtinStatus } from './model.js'

/** A component of a built-in project (BTN-1288): what part of it a task is about. The chain reads only its machines. */
export interface BuiltinComponent {
  id: string
  name: string
  /** Markdown; empty — none. */
  description: string
  /** Where its tasks run (BTN-2512, `MachineChoice`): Even Keel's own setting, neither copied to another tracker nor in the history; empty — anywhere. */
  machines: string[]
  createdAt: string
  /** A session made it and no person has saved it since. */
  fresh: boolean
  /** The number of the task a `fresh` one was made for; `null` — none, or it was deleted. */
  madeFor: number | null
  /** Its tasks not closed yet, and all of them. */
  open: number
  total: number
}

export interface ComponentFields {
  name: string
  description: string
  /** Absent — they stay as they are. */
  machines?: string[]
}

/** When and by whom a write is made: every change of it goes into the history so. */
export interface Stamp {
  at: string
  writer: Writer
}

/** The project's components by name, ignoring case. */
export async function listComponents(db: Db, project: string): Promise<BuiltinComponent[]> {
  const { rows } = await db.query<{ id: string; name: string; description: string; machines: string | null; created_at: string; by_session: boolean; made_for: number | null }>(
    `select c.id, c.name, c.description, c.machines, c.created_at, c.by_session, t.number as made_for
       from builtin_components c left join builtin_tasks t on t.id = c.made_for where c.project_id = $1 order by lower(c.name), c.id`,
    [project],
  )
  const { rows: tasks } = await db.query<{ component_id: string; status: string; count: number }>(
    `select component_id, status, count(*)::int as count from builtin_tasks
      where project_id = $1 and component_id is not null group by component_id, status`,
    [project],
  )
  return rows.map((row) => {
    const mine = tasks.filter((each) => each.component_id === row.id)
    const sum = (list: typeof mine) => list.reduce((total, each) => total + each.count, 0)
    const open = mine.filter((each) => isOpen(builtinStatus(each.status) ?? { name: each.status, category: 'UnStarted' }))
    const machines = row.machines === null ? [] : (JSON.parse(row.machines) as string[])
    return { id: row.id, name: row.name, description: row.description, machines, createdAt: row.created_at, fresh: row.by_session, madeFor: row.by_session ? row.made_for : null, open: sum(open), total: sum(mine) }
  })
}

/**
 * Creates the component (`id` `null`) or changes its name, description and machines; returns its id. A change is a
 * person's save, so the component is no longer new; `bySession` — a session makes it.
 */
export async function saveComponent(tx: Tx, stamp: Stamp, project: string, id: string | null, fields: ComponentFields, bySession = false): Promise<string> {
  const name = nameOf(fields.name)
  const { rows: same } = await tx.query<{ id: string }>('select id from builtin_components where project_id = $1 and lower(name) = lower($2)', [project, name])
  if (same.some((each) => each.id !== id)) throw fail('builtin.componentTaken', { name })
  const machines = fields.machines === undefined || fields.machines.length === 0 ? null : JSON.stringify(fields.machines)
  if (id === null) {
    const made = randomUUID()
    await tx.query('insert into builtin_components (id, project_id, name, description, machines, created_at, by_session) values ($1, $2, $3, $4, $5, $6, $7)', [made, project, name, fields.description, machines, stamp.at, bySession])
    await logComponent(tx, stamp.at, stamp.writer, project, made, { field: 'created', from: null, to: name })
    return made
  }
  const was = await rowOf(tx, project, id)
  await tx.query('update builtin_components set name = $2, description = $3, by_session = false where id = $1', [id, name, fields.description])
  if (fields.machines !== undefined) await tx.query('update builtin_components set machines = $2 where id = $1', [id, machines])
  if (was.name !== name) await logComponent(tx, stamp.at, stamp.writer, project, id, { field: 'name', from: was.name, to: name })
  if (was.description !== fields.description) {
    await logComponent(tx, stamp.at, stamp.writer, project, id, { field: 'description', from: null, to: JSON.stringify(lineDiff(was.description, fields.description)) })
  }
  return id
}

/**
 * A session's component (BTN-2514): made new, or, when the project has the name in any case with no description, described.
 * A written description and the machines of an existing one stay.
 */
export async function saveSessionComponent(tx: Tx, stamp: Stamp, project: string, fields: Required<ComponentFields>): Promise<void> {
  const name = nameOf(fields.name)
  const { rows } = await tx.query<{ id: string; description: string }>('select id, description from builtin_components where project_id = $1 and lower(name) = lower($2)', [project, name])
  const had = rows[0]
  if (had === undefined) {
    await saveComponent(tx, stamp, project, null, { ...fields, name }, true)
  } else if (had.description.trim() === '' && fields.description !== '') {
    await tx.query('update builtin_components set description = $2 where id = $1', [had.id, fields.description])
    await logComponent(tx, stamp.at, stamp.writer, project, had.id, { field: 'description', from: null, to: JSON.stringify(lineDiff(had.description, fields.description)) })
  }
}

/** Keeps the first task a session's new component is put on, for the line of its window. */
export async function markMadeFor(tx: Tx, component: string | null, task: string): Promise<void> {
  if (component !== null) await tx.query('update builtin_components set made_for = $2 where id = $1 and by_session and made_for is null', [component, task])
}

/** The id of the project's component of this name, ignoring case; `create` makes a new one, otherwise it is refused. */
export async function componentIdOf(tx: Tx, stamp: Stamp, project: string, name: string, create = false): Promise<string> {
  const trimmed = nameOf(name)
  const { rows } = await tx.query<{ id: string }>('select id from builtin_components where project_id = $1 and lower(name) = lower($2)', [project, trimmed])
  if (rows[0] !== undefined) return rows[0].id
  if (!create) throw fail('builtin.noComponent', {})
  return saveComponent(tx, stamp, project, null, { name: trimmed, description: '' })
}

/** The name of the component of this id; `null` — none. */
export async function componentName(tx: Tx, id: string | null): Promise<string | null> {
  if (id === null) return null
  const { rows } = await tx.query<{ name: string }>('select name from builtin_components where id = $1', [id])
  return rows[0]?.name ?? null
}

/**
 * Deletes the component; its tasks, closed ones too, go to the component `to` or to none, each recording the move. The
 * component's own history stays, its deletion last. Returns the moved tasks' row ids.
 */
export async function removeComponent(tx: Tx, stamp: Stamp, project: string, id: string, to: string | null): Promise<string[]> {
  const was = await rowOf(tx, project, id)
  const target = to === null ? null : to === id ? null : await rowOf(tx, project, to).catch(() => null)
  if (to !== null && target === null) throw fail('builtin.noComponent', {})
  const { rows: tasks } = await tx.query<{ id: string }>('select id from builtin_tasks where component_id = $1', [id])
  const moved = tasks.map((each) => each.id)
  await tx.query('update builtin_tasks set component_id = $2, version = version + 1, updated_at = $3 where component_id = $1', [id, to, stamp.at])
  for (const task of moved) await logTask(tx, stamp.at, stamp.writer, { id: task, project_id: project }, [{ field: 'component', before: was.name, after: target?.name ?? null }])
  await tx.query('delete from builtin_components where id = $1', [id])
  await logComponent(tx, stamp.at, stamp.writer, project, id, { field: 'removed', from: was.name, to: null })
  return moved
}

async function rowOf(tx: Tx, project: string, id: string): Promise<{ name: string; description: string }> {
  const { rows } = await tx.query<{ name: string; description: string }>('select name, description from builtin_components where id = $1 and project_id = $2', [id, project])
  if (rows[0] === undefined) throw fail('builtin.noComponent', {})
  return rows[0]
}

function nameOf(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '') throw fail('builtin.emptyName', {})
  return trimmed
}
