import { randomUUID } from 'node:crypto'
import { inTransaction, type Db, type Tx } from '../storage/database.js'
import { fail } from '../notice/notice.js'
import { taskCeiling } from '../tracker/attach-refusal.js'
import type { LabelChange } from '../tracker/labels.js'
import { compareBuiltinMilestones, labelColor, uniqueNames, TODO, type BuiltinMilestone, type CommentAuthor, type RelationKind } from './model.js'
import { closesLoop, laterBlocker } from './links.js'
import type { PictureSize } from './picture-size.js'
import { runFields, type TaskRun } from '../sessions/runs.js'
import type { ChangeAuthor, ChangeField, TaskChange } from '../tracker/history.js'
import { lineDiff } from './diff.js'
import {
  componentHistory, logMilestone, logTask, milestoneHistory, SERVICE_AUTHOR, taskHistory, writerOf, type ComponentChange, type HistoryRow,
  type MilestoneChange,
} from './history-log.js'
import {
  componentIdOf, componentName, listComponents, markMadeFor, removeComponent, saveComponent, saveSessionComponent, type BuiltinComponent, type ComponentFields, type Stamp,
} from './components.js'
import { fillMeanings, listLabels, makeLabel, mergeLabel, refuseUnknownLabels, removeLabel, saveLabel, type BuiltinLabel, type LabelFields, type LabelRenamed } from './labels.js'
import {
  listMilestones, milestoneIdOf, removeMilestone, saveMilestone as saveMilestoneFields, type BuiltinMilestoneRow, type MilestoneFields, type MilestoneRenamed,
} from './milestones.js'

import {
  estimateOf, FILE_COLUMNS, fileOf, normal, priorityOf, readClosed, readProjectHeads, readTaskHeads, readTasks, shown, statusOf, TASK_COLUMNS, titleOf,
  type BuiltinComment, type ClosedRows, type BuiltinFile, type BuiltinTask, type BuiltinTaskHead, type FieldEdit, type FileRow, type NewBuiltinTask, type TaskKey, type TaskRow,
} from './task-rows.js'

export type { BuiltinComment, BuiltinFile, BuiltinTask, BuiltinTaskHead, FieldEdit, NewBuiltinTask, TaskKey } from './task-rows.js'

type NewFileRow = Omit<BuiltinFile, 'id' | 'at'>

/** `width` and `height` as `FileRow` keeps them. */
const sidesOf = (picture: PictureSize | null | undefined): [number | null, number | null] =>
  picture === undefined ? [null, null] : [picture?.width ?? 0, picture?.height ?? 0]

/** Bytes the task has already, whoever attached them, take no more room; neither does the same file named twice. */
async function refuseOverCeiling(db: Db | Tx, task: string | null, files: readonly NewFileRow[], ceiling: number): Promise<void> {
  const { rows } = await db.query<{ sha256: string; size: number; by_session: boolean }>('select sha256, size::float8 as size, by_session from builtin_files where task_id = $1', [task])
  const has = new Set(rows.map((each) => each.sha256))
  const fresh = new Map(files.filter((each) => !has.has(each.sha256)).map((each) => [each.sha256, each.size]))
  const added = [...fresh.values()].reduce((sum, size) => sum + size, 0)
  const held = rows.reduce((sum, each) => (each.by_session ? sum + Number(each.size) : sum), 0)
  if (added > 0 && held + added > ceiling) throw taskCeiling(added, held, ceiling)
}

/** How `BuiltinStore.search` matches and how many it gives. */
export interface SearchOptions {
  limit?: number
  /** Leaves a task out before the count. */
  skip?: (task: TaskKey) => boolean
  /** The description is matched too (BTN-2096). */
  descriptions?: boolean
}

/**
 * The built-in tracker's tasks in the state database (BTN-767, step 30). A task is named by its project's id and number;
 * `nameOf` gives the `<KEY>-<N>` the messages show. Every write runs in one transaction; nothing is deleted but by `remove`.
 * Every change of a field is recorded in the task's history (BTN-1112) in the same transaction, as made by `author`.
 */
export class BuiltinStore {
  constructor(
    private readonly db: Db,
    private readonly nameOf: (key: TaskKey) => string = ({ project, number }) => `${project}-${number}`,
    private readonly now: () => Date = () => new Date(),
    private readonly author: ChangeAuthor = SERVICE_AUTHOR,
  ) {}

  /** The same store, its writes recorded as made by `author`. */
  as(author: ChangeAuthor): BuiltinStore {
    return new BuiltinStore(this.db, this.nameOf, this.now, author)
  }

  /**
   * Creates the task and returns its number: one past the project's last, and past the last of `sharing` — the projects of
   * the same key, so that `<KEY>-<N>` stays one task. A `number` the caller gives (the import's) is kept, and the counter
   * goes on from the greatest.
   */
  create(task: NewBuiltinTask, sharing: readonly string[] = []): Promise<number> {
    return inTransaction(this.db, async (tx) => {
      const title = titleOf(task.title)
      const status = statusOf(task.status ?? TODO.name)
      const priority = priorityOf(task.priority ?? 'none')
      const { rows } = await tx.query<{ last: number }>(
        'select coalesce(max(last), 0)::int as last from builtin_counters where project_id = any($1)',
        [[task.project, ...sharing]],
      )
      const number = task.number ?? rows[0]!.last + 1
      await tx.query(
        `insert into builtin_counters (project_id, last) values ($1, $2) on conflict (project_id) do update set last = greatest(builtin_counters.last, excluded.last)`,
        [task.project, number],
      )
      const at = this.stamp()
      const id = task.id ?? randomUUID()
      const milestone = task.milestone == null ? null : await this.milestoneId(tx, task.project, task.milestone)
      const component = task.component == null ? null : await componentIdOf(tx, this.stamped(), task.project, task.component)
      await tx.query(
        `insert into builtin_tasks (${TASK_COLUMNS}, estimate, component_id) values ($1, $2, $3, $4, $5, 0, $6, $7, $8, null, 1, $9, $9, $10, $11)`,
        [id, task.project, number, title, task.description ?? '', status.name, priority, milestone, at, estimateOf(task.estimate ?? null), component],
      )
      await markMadeFor(tx, component, id)
      const row = { id, project_id: task.project, number }
      await this.log(tx, row, [{ field: 'created', before: null, after: null }])
      if (task.parent != null) await this.setParent(tx, row, task.parent, false)
      for (const name of uniqueNames(task.labels ?? [])) await this.attach(tx, id, task.project, name, false)
      return number
    })
  }

  async get(key: TaskKey): Promise<BuiltinTask | undefined> {
    return (await this.read([key.project], key.number))[0]
  }

  /** Differs after every write of what `heads` gives, by this store or past it: triggers of the database move it. */
  async changeMark(): Promise<string> {
    const { rows } = await this.db.query<{ mark: string }>('select last_value::text as mark from builtin_changes')
    return rows[0]!.mark
  }

  /** The tasks of these keys without descriptions, in one pass over the database (BTN-1473); a key of no task is left out. */
  heads(keys: readonly TaskKey[]): Promise<BuiltinTaskHead[]> {
    return readTaskHeads(this.db, keys)
  }

  /** The number of the project's task with this row id; `null` — none. */
  async numberOf(project: string, id: string): Promise<number | null> {
    const { rows } = await this.db.query<{ number: number }>('select number from builtin_tasks where project_id = $1 and id = $2', [project, id])
    return rows[0]?.number ?? null
  }

  /** The row id of each task of the project by its number: what outlives a change of the project's key. */
  async rowIds(project: string): Promise<Map<number, string>> {
    const { rows } = await this.db.query<{ id: string; number: number }>('select id, number from builtin_tasks where project_id = $1', [project])
    return new Map(rows.map((row) => [row.number, row.id]))
  }

  /** A page of the project's tasks in `statuses`, the last closed first (BTN-1445). */
  closed(project: string, statuses: readonly string[], offset: number, limit: number, uncounted: readonly string[] = []): Promise<ClosedRows> {
    return readClosed(this.db, project, statuses, offset, limit, uncounted)
  }

  /** Every task of the projects, by project and number. */
  list(projects: readonly string[]): Promise<BuiltinTask[]> {
    return this.read(projects)
  }

  /**
   * Every task of the projects without its description, by project and number: the chain's poll reads the whole project,
   * and decoding a thousand descriptions each time held the hub's main thread (BTN-2153).
   */
  listHeads(projects: readonly string[]): Promise<BuiltinTaskHead[]> {
    return readProjectHeads(this.db, projects)
  }

  /** The direct subtasks of the task. */
  async children(key: TaskKey): Promise<BuiltinTask[]> {
    const parent = await this.row(this.db, key)
    return parent === undefined ? [] : (await this.read([key.project])).filter((task) => task.parent === key.number)
  }

  /** The numbers of the task's ancestors, the root first and the direct parent last. */
  async ancestors(key: TaskKey): Promise<number[]> {
    const { rows } = await this.db.query<{ number: number; depth: number }>(
      `with recursive up(id, parent_id, number, depth) as (
         select id, parent_id, number, 0 from builtin_tasks where project_id = $1 and number = $2
         union all select t.id, t.parent_id, t.number, up.depth + 1 from builtin_tasks t join up on t.id = up.parent_id
       ) select number, depth from up where depth > 0 order by depth desc`,
      [key.project, key.number],
    )
    return rows.map((row) => row.number)
  }

  /**
   * Every subtask of the task at any depth, whatever its status, with its estimate in minutes (BTN-1438). `union`
   * keeps a loop of parents an imported tracker may leave from going round: a task met again adds no row.
   */
  async descendants(key: TaskKey): Promise<(TaskKey & { estimate: number | null })[]> {
    const { rows } = await this.db.query<{ project_id: string; number: number; estimate: number | null }>(
      `with recursive top as (select id from builtin_tasks where project_id = $1 and number = $2),
       down(id, project_id, number, estimate) as (
         select t.id, t.project_id, t.number, t.estimate from builtin_tasks t join top on t.parent_id = top.id
         union select t.id, t.project_id, t.number, t.estimate from builtin_tasks t join down on t.parent_id = down.id
       ) select project_id, number, estimate from down where id <> (select id from top)`,
      [key.project, key.number],
    )
    return rows.map((row) => ({ project: row.project_id, number: row.number, estimate: row.estimate }))
  }

  /**
   * Tasks of the projects whose title holds `text`, ignoring case, or whose number it is, by project and number; with no
   * text, the newest first. `descriptions` — or whose description holds it (BTN-2096). At most `limit`, counted after
   * `skip` has left its tasks out. The database matches, not a pass over every task (`ILIKE`, no index).
   */
  async search(projects: readonly string[], text: string, { limit = 20, skip, descriptions = false }: SearchOptions = {}): Promise<BuiltinTask[]> {
    if (projects.length === 0) return []
    const needle = text.trim()
    const number = /^\d+$/.test(needle) ? Number(needle) : null
    const pattern = `%${needle.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
    const { rows } = await this.db.query<{ project_id: string; number: number; description: string }>(
      `select project_id, number, description from builtin_tasks
        where project_id = any($1)
          and ($2 = '' or number = $3 or title ilike $4 or ($5 and description ilike $4))
        order by case when $2 = '' then created_at end desc, case when $2 = '' then number end desc, project_id, number
        limit $6`,
      [projects, needle, number, pattern, descriptions, skip === undefined ? limit : null],
    )
    const keys = rows.map((row) => ({ project: row.project_id, number: row.number })).filter((key) => skip?.(key) !== true).slice(0, limit)
    const heads = new Map((await readTaskHeads(this.db, keys)).map((head) => [`${head.project} ${head.number}`, head]))
    const texts = new Map(rows.map((row) => [`${row.project_id} ${row.number}`, row.description]))
    return keys.flatMap((key) => {
      const head = heads.get(`${key.project} ${key.number}`)
      return head === undefined ? [] : [{ ...head, description: texts.get(`${key.project} ${key.number}`)! }]
    })
  }

  /** The edited task. */
  edit(key: TaskKey, edit: FieldEdit): Promise<BuiltinTask> {
    return this.change(key, async (tx, row) => {
      const held = await this.fieldOf(tx, row, edit.field)
      const current = normal(edit.field, held)
      if (current === normal(edit.field, edit.to)) return false
      if (current !== normal(edit.field, edit.from)) throw fail('builtin.conflict', { task: this.nameOf(key), field: edit.field, current: shown(held) })
      const changed = (after: string | null) => this.log(tx, row, [{ field: edit.field, before: shown(held), after }])
      switch (edit.field) {
        case 'title':
          await tx.query('update builtin_tasks set title = $2 where id = $1', [row.id, titleOf(edit.to)])
          await changed(titleOf(edit.to))
          break
        case 'status':
          await tx.query('update builtin_tasks set status = $2 where id = $1', [row.id, statusOf(edit.to).name])
          await changed(statusOf(edit.to).name)
          break
        case 'priority':
          await tx.query('update builtin_tasks set priority = $2 where id = $1', [row.id, priorityOf(edit.to)])
          await changed(priorityOf(edit.to))
          break
        case 'milestone': {
          const id = edit.to === null ? null : await this.milestoneId(tx, row.project_id, edit.to)
          await tx.query('update builtin_tasks set milestone_id = $2 where id = $1', [row.id, id])
          const { rows } = await tx.query<{ name: string }>('select name from builtin_milestones where id = $1', [id])
          await changed(rows[0]?.name ?? null)
          break
        }
        case 'component': {
          const id = edit.to === null ? null : await componentIdOf(tx, this.stamped(), row.project_id, edit.to, edit.create === true)
          await tx.query('update builtin_tasks set component_id = $2 where id = $1', [row.id, id])
          await markMadeFor(tx, id, row.id)
          await changed(await componentName(tx, id))
          break
        }
        case 'parent':
          await this.setParent(tx, row, edit.to, true)
          break
        case 'description':
          await this.describeAs(tx, row, edit.to)
          break
      }
      return true
    })
  }

  /** Sets the estimate in minutes of the agent's work; `null` removes it. */
  setEstimate(key: TaskKey, minutes: number | null): Promise<BuiltinTask> {
    return this.change(key, async (tx, row) => {
      const minutesNow = estimateOf(minutes)
      const { rows } = await tx.query<{ estimate: number | null }>('select estimate from builtin_tasks where id = $1', [row.id])
      const before = rows[0]?.estimate ?? null
      if (before === minutesNow) return false
      await tx.query('update builtin_tasks set estimate = $2 where id = $1', [row.id, minutesNow])
      await this.log(tx, row, [{ field: 'estimate', before: shown(before), after: shown(minutesNow) }])
      return true
    })
  }

  /** Replaces the description whole; refused when it changed since the revision `from` the editor started from. */
  setDescription(key: TaskKey, text: string, from: number): Promise<BuiltinTask> {
    return this.change(key, async (tx, row) => {
      if (row.description_rev !== from) throw fail('builtin.descriptionConflict', { task: this.nameOf(key), rev: row.description_rev })
      if (row.description === text) return false
      await this.describeAs(tx, row, text)
      return true
    })
  }

  /** Replaces `old` with `next` in the description; `old` must be there exactly once. Needs no revision. */
  patchDescription(key: TaskKey, old: string, next: string): Promise<BuiltinTask> {
    return this.change(key, async (tx, row) => {
      const count = old === '' ? 0 : row.description.split(old).length - 1
      if (count !== 1) throw fail('builtin.patchMissing', { task: this.nameOf(key), count })
      if (old === next) return false
      const at = row.description.indexOf(old)
      const text = row.description.slice(0, at) + next + row.description.slice(at + old.length)
      await this.describeAs(tx, row, text)
      return true
    })
  }

  /**
   * Rewrites the description by `change` of the text as it is inside the transaction; `null` — nothing changes. A throw
   * of `change` leaves it as it was. Needs no revision.
   */
  rewriteDescription(key: TaskKey, change: (text: string) => string | null): Promise<BuiltinTask> {
    return this.change(key, async (tx, row) => {
      const text = change(row.description)
      if (text === null || text === row.description) return false
      await this.describeAs(tx, row, text)
      return true
    })
  }

  /** Removes, then adds labels, ignoring case; a missing label is created. The import supplies its own history. */
  async relabel(key: TaskKey, change: LabelChange, logged = true): Promise<string[]> {
    const task = await this.change(key, async (tx, row) => {
      let changed = false
      for (const name of uniqueNames(change.remove)) {
        const { rows } = await tx.query<{ name: string }>(
          `delete from builtin_task_labels tl using builtin_labels l
            where tl.task_id = $1 and tl.label_id = l.id and lower(l.name) = lower($2) returning l.name`,
          [row.id, name],
        )
        if (logged && rows[0] !== undefined) await this.log(tx, row, [{ field: 'label', before: rows[0].name, after: null }])
        changed ||= rows.length > 0
      }
      for (const name of uniqueNames(change.add)) changed = (await this.attach(tx, row.id, row.project_id, name, logged)) || changed
      return changed
    })
    return task.labels
  }

  /** Links two tasks of any projects of the built-in tracker; `blocks` — `from` blocks `to`. Linking twice is nothing. */
  relate(from: TaskKey, to: TaskKey, kind: RelationKind): Promise<void> {
    return this.link(from, to, kind, true)
  }

  unrelate(from: TaskKey, to: TaskKey, kind: RelationKind): Promise<void> {
    return this.link(from, to, kind, false)
  }

  /**
   * Posts a comment and returns its id; `model` — of the session an agent's comment came from; `name` — of another person
   * of the tracker an imported comment came from (BTN-1405).
   */
  async comment(key: TaskKey, author: CommentAuthor, body: string, model: string | null = null, name: string | null = null): Promise<string> {
    let id = ''
    await this.change(key, async (tx, row) => {
      const { rows } = await tx.query<{ id: number }>(
        'insert into builtin_comments (task_id, author, body, at, model, author_name) values ($1, $2, $3, $4, $5, $6) returning id',
        [row.id, author, body, this.stamp(), author === 'agent' ? model : null, author === 'person' ? name : null],
      )
      id = String(rows[0]!.id)
      return true
    })
    return id
  }

  /** Deletes a person's own comment; anyone else's stays. `false` — the task has no such comment of a person. */
  async uncomment(key: TaskKey, id: string): Promise<boolean> {
    let removed = false
    await this.change(key, async (tx, row) => {
      const { rows } = await tx.query<{ id: number }>(
        "delete from builtin_comments where task_id = $1 and id = $2 and author = 'person' and author_name is null returning id",
        [row.id, Number.isSafeInteger(Number(id)) ? Number(id) : -1],
      )
      removed = rows.length > 0
      return removed
    })
    return removed
  }

  /** The task's comments, oldest first; with `after`, those posted after it — `[]` when it is not the task's. */
  async comments(key: TaskKey, after?: string): Promise<BuiltinComment[]> {
    const row = await this.row(this.db, key)
    if (row === undefined) return []
    const { rows } = await this.db.query<{ id: number; author: CommentAuthor; body: string; at: string; model: string | null; author_name: string | null }>(
      'select id, author, body, at, model, author_name from builtin_comments where task_id = $1 order by id',
      [row.id],
    )
    const list: BuiltinComment[] = rows.map(({ author_name, ...each }) => ({ ...each, id: String(each.id), ...(author_name === null ? {} : { name: author_name }) }))
    if (after === undefined) return list
    const index = list.findIndex((each) => each.id === after)
    return index < 0 ? [] : list.slice(index + 1)
  }

  /**
   * Records an attachment whose bytes are already on disk; the same bytes in the same task give the record it has.
   * Moves the task's version only for a new record.
   */
  async addFile(key: TaskKey, file: NewFileRow): Promise<BuiltinFile> {
    return (await this.addFiles(key, [file]))[0]!
  }

  /** `addFile` for several, all or none; with `ceiling` they are a session's and counted toward it, bytes (BTN-2205). */
  async addFiles(key: TaskKey, files: readonly NewFileRow[], ceiling?: number): Promise<BuiltinFile[]> {
    const made: BuiltinFile[] = []
    await this.change(key, async (tx, row) => {
      if (ceiling !== undefined) await refuseOverCeiling(tx, row.id, files, ceiling)
      let fresh = false
      for (const file of files) {
        const { rows } = await tx.query<FileRow>(
          `insert into builtin_files (id, task_id, name, type, size, sha256, at, by_session, width, height) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            on conflict (task_id, sha256) do nothing returning ${FILE_COLUMNS}`,
          [randomUUID(), row.id, file.name, file.type, file.size, file.sha256, this.stamp(), ceiling !== undefined, ...sidesOf(file.picture)],
        )
        if (rows[0] !== undefined) {
          made.push(fileOf(rows[0]))
          fresh = true
          continue
        }
        const { rows: had } = await tx.query<FileRow>(`select ${FILE_COLUMNS} from builtin_files where task_id = $1 and sha256 = $2`, [row.id, file.sha256])
        made.push(fileOf(had[0]!))
      }
      return fresh
    })
    return made
  }

  /** Refuses a session's files the task has no room for under `ceiling`; `null` — a task not created yet. */
  async checkSessionFiles(key: TaskKey | null, files: readonly NewFileRow[], ceiling: number): Promise<void> {
    const row = key === null ? undefined : await this.row(this.db, key)
    await refuseOverCeiling(this.db, row?.id ?? null, files, ceiling)
  }

  /** Deletes the task's attachment record; the bytes stay for the sweep. `false` — the task has no such attachment. */
  async removeFile(key: TaskKey, id: string): Promise<boolean> {
    let removed = false
    await this.change(key, async (tx, row) => {
      const { rows } = await tx.query('delete from builtin_files where task_id = $1 and id = $2 returning id', [row.id, id])
      removed = rows.length > 0
      return removed
    })
    return removed
  }

  /** The task's attachments, oldest first. */
  async files(key: TaskKey): Promise<BuiltinFile[]> {
    const row = await this.row(this.db, key)
    if (row === undefined) return []
    const { rows } = await this.db.query<FileRow>(`select ${FILE_COLUMNS} from builtin_files where task_id = $1 order by at, id`, [row.id])
    return rows.map(fileOf)
  }

  /** Keeps the size read from the bytes on every record of them without one; no change of a task, so no version moves. */
  async sizeFiles(sha256: string, picture: PictureSize | null): Promise<void> {
    await this.db.query('update builtin_files set width = $2, height = $3 where sha256 = $1 and width is null', [sha256, ...sidesOf(picture)])
  }

  /** The name an attachment of these bytes has in the task, if any. */
  async fileName(key: TaskKey, sha256: string): Promise<string | undefined> {
    const row = await this.row(this.db, key)
    if (row === undefined) return undefined
    const { rows } = await this.db.query<{ name: string }>('select name from builtin_files where task_id = $1 and sha256 = $2', [row.id, sha256])
    return rows[0]?.name
  }

  /** The hashes some record still points at: what the sweep keeps. */
  async fileHashes(): Promise<Set<string>> {
    const { rows } = await this.db.query<{ sha256: string }>('select distinct sha256 from builtin_files')
    return new Set(rows.map((each) => each.sha256))
  }

  /**
   * Deletes the task with its labels, links, comments, history and attachment records; its subtasks lose the parent. The
   * tasks it was linked with record the lost link. `false` — no such task.
   */
  remove(key: TaskKey): Promise<boolean> {
    return inTransaction(this.db, async (tx) => {
      const row = await this.row(tx, key)
      if (row === undefined) return false
      const name = this.nameOf(key)
      const { rows: linked } = await tx.query<{ id: string; project_id: string; field: ChangeField }>(
        `select t.id, t.project_id, case when r.kind = 'relates' then 'relates' when r.from_id = $1 then 'blockedBy' else 'blocks' end as field
           from builtin_relations r join builtin_tasks t on t.id = case when r.from_id = $1 then r.to_id else r.from_id end
          where r.from_id = $1 or r.to_id = $1
         union all select id, project_id, 'parent' from builtin_tasks where parent_id = $1
         union all select id, project_id, 'subtask' from builtin_tasks where id = $2`,
        [row.id, row.parent_id],
      )
      for (const other of linked) await this.log(tx, other, [{ field: other.field, before: name, after: null }])
      await tx.query('delete from builtin_history where task_id = $1', [row.id])
      const at = this.stamp()
      await tx.query(
        `update builtin_tasks set version = version + 1, updated_at = $2
          where id in (select to_id from builtin_relations where from_id = $1 union select from_id from builtin_relations where to_id = $1)
             or parent_id = $1`,
        [row.id, at],
      )
      await tx.query('update builtin_tasks set parent_id = null where parent_id = $1', [row.id])
      await tx.query('delete from builtin_relations where from_id = $1 or to_id = $1', [row.id])
      await tx.query('delete from builtin_task_labels where task_id = $1', [row.id])
      await tx.query('delete from builtin_comments where task_id = $1', [row.id])
      await tx.query('delete from builtin_files where task_id = $1', [row.id])
      await tx.query('delete from builtin_tasks where id = $1', [row.id])
      return true
    })
  }

  /** Deletes every task of the project, its counter, labels and milestones: nothing of it is left (the demo's removal, BTN-776). */
  forget(project: string): Promise<void> {
    return inTransaction(this.db, async (tx) => {
      const tasks = 'select id from builtin_tasks where project_id = $1'
      await tx.query(`delete from builtin_history where project_id = $1 or task_id in (${tasks})`, [project])
      await tx.query(`delete from builtin_relations where from_id in (${tasks}) or to_id in (${tasks})`, [project])
      for (const table of ['builtin_task_labels', 'builtin_comments', 'builtin_files']) await tx.query(`delete from ${table} where task_id in (${tasks})`, [project])
      await tx.query('update builtin_tasks set parent_id = null where project_id = $1', [project])
      for (const table of ['builtin_tasks', 'builtin_counters', 'builtin_labels', 'builtin_milestones', 'builtin_components']) {
        await tx.query(`delete from ${table} where project_id = $1`, [project])
      }
    })
  }

  /** The project's components by name, with how many tasks each has (BTN-1288). */
  components(project: string): Promise<BuiltinComponent[]> {
    return listComponents(this.db, project)
  }

  /** What a session's `newComponent` writes (`saveSessionComponent`). */
  saveSessionComponent(project: string, fields: Required<ComponentFields>): Promise<void> {
    return inTransaction(this.db, (tx) => saveSessionComponent(tx, this.stamped(), project, fields))
  }

  /** Creates the component (`id` `null`) or changes its name and description; returns its id. */
  saveComponent(project: string, id: string | null, fields: ComponentFields): Promise<string> {
    return inTransaction(this.db, (tx) => saveComponent(tx, this.stamped(), project, id, fields))
  }

  /** Deletes the component, its tasks going to the component `to` or to none. */
  async removeComponent(project: string, id: string, to: string | null): Promise<void> {
    await inTransaction(this.db, (tx) => removeComponent(tx, this.stamped(), project, id, to))
  }

  /** The component's changes, oldest first. */
  componentHistory(component: string): Promise<ComponentChange[]> {
    return componentHistory(this.db, component)
  }

  /** The project's milestones in their order. */
  async milestones(project: string): Promise<(BuiltinMilestone & { id: string })[]> {
    const { rows } = await this.db.query<{ id: string; name: string; date: number | null }>(
      'select id, name, date::float8 as date from builtin_milestones where project_id = $1',
      [project],
    )
    return rows.sort(compareBuiltinMilestones)
  }

  /** Creates the milestone, or sets the date of the one of this name; returns its id. */
  saveMilestone(project: string, name: string, date: number | null): Promise<string> {
    return inTransaction(this.db, async (tx) => {
      const id = await this.milestoneId(tx, project, name)
      const { rows } = await tx.query<{ date: number | null }>('select date::float8 as date from builtin_milestones where id = $1', [id])
      const before = rows[0]?.date ?? null
      if (before === date) return id
      await tx.query('update builtin_milestones set date = $2 where id = $1', [id, date])
      await this.logMilestone(tx, project, id, 'date', shown(before), shown(date))
      return id
    })
  }

  /** The project's milestones with every field and their task counts, as the tracker window lists them (BTN-1287). */
  milestoneList(project: string): Promise<BuiltinMilestoneRow[]> {
    return listMilestones(this.db, project)
  }

  /** Creates the milestone (`id` `null`) or changes it; a rename goes to `renamed` inside the write. Returns its id. */
  editMilestone(project: string, id: string | null, fields: MilestoneFields, renamed?: MilestoneRenamed): Promise<string> {
    return inTransaction(this.db, (tx) => saveMilestoneFields(tx, this.stamped(), project, id, fields, renamed))
  }

  /** Deletes the milestone, its tasks going to the milestone `to` or to none; refused while it has a closed task. */
  async removeMilestone(project: string, id: string, to: string | null, renamed?: MilestoneRenamed): Promise<void> {
    await inTransaction(this.db, (tx) => removeMilestone(tx, this.stamped(), project, id, to, renamed))
  }

  /** The milestone's changes, oldest first. */
  milestoneHistory(milestone: string): Promise<MilestoneChange[]> {
    return milestoneHistory(this.db, milestone)
  }

  /** The task's changes, oldest first (BTN-1112); `[]` — no such task. */
  async history(key: TaskKey): Promise<TaskChange[]> {
    const row = await this.row(this.db, key)
    return row === undefined ? [] : taskHistory(this.db, row.id)
  }

  /**
   * Records a change of the task's run (BTN-983): Even Keel keeps the run, not the tracker, so the store only writes the
   * history. Neither the task's version nor its time move.
   */
  async noteRun(key: TaskKey, from: TaskRun | null, to: TaskRun | null): Promise<void> {
    await inTransaction(this.db, async (tx) => {
      const row = await this.row(tx, key)
      if (row === undefined) return
      const text = (run: TaskRun | null) => (run === null ? null : JSON.stringify(runFields(run)))
      await this.log(tx, row, [{ field: 'run', before: text(from), after: text(to) }])
    })
  }

  /** The project's labels with their meanings and task counts, Even Keel's own first (BTN-2279). */
  labelList(project: string): Promise<BuiltinLabel[]> {
    return listLabels(this.db, project)
  }

  /** Creates the label (`from` `null`) or changes the one of this name; a rename goes to `renamed` inside the write. */
  saveLabel(project: string, from: string | null, fields: LabelFields, renamed?: LabelRenamed): Promise<void> {
    return inTransaction(this.db, (tx) => saveLabel(tx, this.stamped(), project, from, fields, renamed))
  }

  /** Makes a session's label unless there is one of this name; returns the name the project has. */
  makeLabel(project: string, fields: LabelFields): Promise<string> {
    return inTransaction(this.db, (tx) => makeLabel(tx, this.stamped(), project, fields))
  }

  removeLabel(project: string, name: string, renamed?: LabelRenamed): Promise<void> {
    return inTransaction(this.db, (tx) => removeLabel(tx, this.stamped(), project, name, renamed))
  }

  /** Moves the label's tasks to the label `to` and deletes it. */
  mergeLabel(project: string, name: string, to: string, renamed?: LabelRenamed): Promise<void> {
    return inTransaction(this.db, (tx) => mergeLabel(tx, this.stamped(), project, name, to, renamed))
  }

  fillMeanings(project: string, meanings: Readonly<Record<string, string>>): Promise<void> {
    return inTransaction(this.db, (tx) => fillMeanings(tx, project, meanings))
  }

  refuseUnknownLabels(project: string, names: readonly string[]): Promise<void> {
    return refuseUnknownLabels(this.db, project, names)
  }

  /** The project's labels, by name. */
  async labels(project: string): Promise<{ name: string; color: number }[]> {
    const { rows } = await this.db.query<{ name: string; color: number }>(
      'select name, color from builtin_labels where project_id = $1 order by lower(name)',
      [project],
    )
    return rows
  }

  private stamp(): string {
    return this.now().toISOString()
  }

  private stamped(): Stamp {
    return { at: this.stamp(), writer: writerOf(this.author) }
  }

  private log(tx: Tx, row: Pick<TaskRow, 'id' | 'project_id'>, changes: HistoryRow[]): Promise<void> {
    return logTask(tx, this.stamp(), writerOf(this.author), row, changes)
  }

  private logMilestone(tx: Tx, project: string, milestone: string, field: MilestoneChange['field'], before: string | null, after: string | null): Promise<void> {
    return logMilestone(tx, this.stamp(), writerOf(this.author), project, milestone, field, before, after)
  }

  /** Sets the description and records its difference, never the two texts. */
  private async describeAs(tx: Tx, row: TaskRow, text: string): Promise<void> {
    await tx.query('update builtin_tasks set description = $2, description_rev = description_rev + 1 where id = $1', [row.id, text])
    await this.log(tx, row, [{ field: 'description', before: null, after: JSON.stringify(lineDiff(row.description, text)) }])
  }

  /** Runs `body` on the task's row; when it says it changed something, the task's version and time move. */
  private async change(key: TaskKey, body: (tx: Tx, row: TaskRow) => Promise<boolean>): Promise<BuiltinTask> {
    await inTransaction(this.db, async (tx) => {
      const row = await this.row(tx, key)
      if (row === undefined) throw fail('builtin.noTask', { task: this.nameOf(key) })
      if (await body(tx, row)) await this.touch(tx, [row.id])
    })
    return (await this.get(key))!
  }

  private async touch(tx: Tx, ids: string[]): Promise<void> {
    await tx.query('update builtin_tasks set version = version + 1, updated_at = $2 where id = any($1)', [ids, this.stamp()])
  }

  private async row(db: Db, key: TaskKey): Promise<TaskRow | undefined> {
    const { rows } = await db.query<TaskRow>(`select ${TASK_COLUMNS} from builtin_tasks where project_id = $1 and number = $2`, [key.project, key.number])
    return rows[0]
  }

  private async fieldOf(tx: Tx, row: TaskRow, field: FieldEdit['field']): Promise<string | number | null> {
    switch (field) {
      case 'title':
        return row.title
      case 'description':
        return row.description
      case 'status':
        return row.status
      case 'priority':
        return row.priority
      case 'milestone': {
        if (row.milestone_id === null) return null
        const { rows } = await tx.query<{ name: string }>('select name from builtin_milestones where id = $1', [row.milestone_id])
        return rows[0]?.name ?? null
      }
      case 'component': {
        const { rows } = await tx.query<{ component_id: string | null }>('select component_id from builtin_tasks where id = $1', [row.id])
        return componentName(tx, rows[0]?.component_id ?? null)
      }
      case 'parent': {
        if (row.parent_id === null) return null
        const { rows } = await tx.query<{ number: number }>('select number from builtin_tasks where id = $1', [row.parent_id])
        return rows[0]?.number ?? null
      }
    }
  }

  private milestoneId(tx: Tx, project: string, name: string): Promise<string> {
    return milestoneIdOf(tx, this.stamped(), project, name)
  }

  /** `true` — the task had no such label; `logged` — the history records it. */
  private async attach(tx: Tx, task: string, project: string, name: string, logged = true): Promise<boolean> {
    const trimmed = name.trim()
    const found = await tx.query<{ id: string }>('select id from builtin_labels where project_id = $1 and lower(name) = lower($2)', [project, trimmed])
    let label = found.rows[0]?.id
    if (label === undefined) {
      label = randomUUID()
      await tx.query('insert into builtin_labels (id, project_id, name, color) values ($1, $2, $3, $4)', [label, project, trimmed, labelColor(trimmed)])
    }
    const { affectedRows } = await tx.query('insert into builtin_task_labels (task_id, label_id) values ($1, $2) on conflict do nothing', [task, label])
    const added = (affectedRows ?? 0) > 0
    if (added && logged) {
      const { rows } = await tx.query<{ name: string }>('select name from builtin_labels where id = $1', [label])
      await this.log(tx, { id: task, project_id: project }, [{ field: 'label', before: null, after: rows[0]!.name }])
    }
    return added
  }

  /**
   * Sets the parent; the old and the new parent record the subtask they lost or got, and the task records its new parent
   * when `logged` (a new task records only its creation).
   */
  private async setParent(tx: Tx, row: Pick<TaskRow, 'id' | 'project_id' | 'number'>, parent: number | null, logged: boolean): Promise<void> {
    const task = this.nameOf({ project: row.project_id, number: row.number })
    const { rows: was } = await tx.query<{ id: string; number: number }>(
      'select p.id, p.number from builtin_tasks t join builtin_tasks p on p.id = t.parent_id where t.id = $1',
      [row.id],
    )
    const old = was[0]
    const history = async (target: { id: string; number: number } | undefined) => {
      if (old?.id === target?.id) return
      const name = (each: { number: number } | undefined) => (each === undefined ? null : this.nameOf({ project: row.project_id, number: each.number }))
      if (logged) await this.log(tx, row, [{ field: 'parent', before: name(old), after: name(target) }])
      if (old !== undefined) await this.log(tx, { id: old.id, project_id: row.project_id }, [{ field: 'subtask', before: task, after: null }])
      if (target !== undefined) await this.log(tx, { id: target.id, project_id: row.project_id }, [{ field: 'subtask', before: null, after: task }])
    }
    if (parent === null) {
      await tx.query('update builtin_tasks set parent_id = null where id = $1', [row.id])
      await history(undefined)
      return
    }
    if (parent === row.number) throw fail('builtin.selfParent', { task })
    const target = await this.row(tx, { project: row.project_id, number: parent })
    if (target === undefined) throw fail('builtin.noTask', { task: this.nameOf({ project: row.project_id, number: parent }) })
    const { rows } = await tx.query<{ id: string }>(
      `with recursive up(id, parent_id) as (
         select id, parent_id from builtin_tasks where id = $1
         union select t.id, t.parent_id from builtin_tasks t join up on t.id = up.parent_id
       ) select id from up where id = $2`,
      [target.id, row.id],
    )
    if (rows.length > 0) throw fail('builtin.parentCycle', { task, parent: this.nameOf({ project: row.project_id, number: parent }) })
    await tx.query('update builtin_tasks set parent_id = $2 where id = $1', [row.id, target.id])
    await history(target)
  }

  /** Refuses `left` blocking `right` when the chain could not order it: a loop, or a blocker of a later milestone. */
  private async checkBlock(tx: Tx, left: TaskRow, right: TaskRow): Promise<void> {
    const names = { task: this.nameOf({ project: left.project_id, number: left.number }), other: this.nameOf({ project: right.project_id, number: right.number }) }
    const { rows } = await tx.query<{ from_id: string; to_id: string }>(`select from_id, to_id from builtin_relations where kind = 'blocks'`)
    if (closesLoop(rows.map((row) => ({ from: row.from_id, to: row.to_id })), left.id, right.id)) throw fail('builtin.blockLoop', names)
    if (left.project_id !== right.project_id || left.milestone_id === null || right.milestone_id === null) return
    const milestones = await tx.query<{ id: string; name: string; date: number | null }>(
      'select id, name, date::float8 as date from builtin_milestones where id = any($1)',
      [[left.milestone_id, right.milestone_id]],
    )
    const of = (id: string) => milestones.rows.find((each) => each.id === id)!
    const [blocker, held] = [of(left.milestone_id), of(right.milestone_id)]
    if (laterBlocker({ label: blocker.name, targetDate: blocker.date }, { label: held.name, targetDate: held.date })) {
      throw fail('builtin.blockerLater', { ...names, milestone: blocker.name })
    }
  }

  private async link(from: TaskKey, to: TaskKey, kind: RelationKind, on: boolean): Promise<void> {
    await inTransaction(this.db, async (tx) => {
      const left = await this.row(tx, from)
      const right = await this.row(tx, to)
      if (left === undefined) throw fail('builtin.noTask', { task: this.nameOf(from) })
      if (right === undefined) throw fail('builtin.noTask', { task: this.nameOf(to) })
      if (left.id === right.id) throw fail('builtin.selfLink', { task: this.nameOf(from) })
      if (on && kind === 'blocks') await this.checkBlock(tx, left, right)
      // `relates` has no direction: one row, whichever way it was made.
      const [a, b] = kind === 'relates' && right.id < left.id ? [right.id, left.id] : [left.id, right.id]
      const { affectedRows } = on
        ? await tx.query('insert into builtin_relations (from_id, to_id, kind) values ($1, $2, $3) on conflict do nothing', [a, b, kind])
        : await tx.query('delete from builtin_relations where from_id = $1 and to_id = $2 and kind = $3', [a, b, kind])
      if ((affectedRows ?? 0) === 0) return
      await this.touch(tx, [left.id, right.id])
      // Each side records the link under its own name for it: `from` blocks, `to` is blocked by.
      const [leftName, rightName] = [this.nameOf(from), this.nameOf(to)]
      const side = (field: ChangeField, other: string): HistoryRow[] => [{ field, before: on ? null : other, after: on ? other : null }]
      await this.log(tx, left, side(kind === 'blocks' ? 'blocks' : 'relates', rightName))
      await this.log(tx, right, side(kind === 'blocks' ? 'blockedBy' : 'relates', leftName))
    })
  }

  private read(projects: readonly string[], number?: number): Promise<BuiltinTask[]> {
    return readTasks(this.db, projects, number)
  }
}
