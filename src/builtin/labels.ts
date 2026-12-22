import { randomUUID } from 'node:crypto'
import { fail } from '../notice/notice.js'
import type { Db, Tx } from '../storage/database.js'
import { MEANING_LIMIT } from '../tracker/labels.js'
import { isOpen } from '../tracker/model.js'
import type { Stamp } from './components.js'
import { logLabel, logTask } from './history-log.js'
import { BUILTIN_LABELS, builtinStatus, isBuiltinLabel, labelColor } from './model.js'

/** A label of a built-in project as the tracker window lists it (BTN-2279); its name is its address, unique ignoring case. */
export interface BuiltinLabel {
  name: string
  /** When to put it, one phrase; empty — nobody said. Even Keel's own labels have theirs from the page's texts. */
  meaning: string
  /** `Question` and `Bug`: neither renamed nor deleted, their meaning is Even Keel's. */
  builtin: boolean
  /** A session made it and no person has saved it since. */
  fresh: boolean
  /** Its tasks not closed yet, and all of them. */
  open: number
  total: number
}

export interface LabelFields {
  name: string
  meaning: string
}

/** As `MilestoneRenamed`: a throw undoes the write; `to` `null` — the label is deleted. */
export type LabelRenamed = (from: string, to: string | null) => void

interface LabelRow {
  id: string
  name: string
  meaning: string
  by_session: boolean
}

const COLUMNS = 'id, name, meaning, by_session'

/** The project's labels by name, Even Keel's own first, whether or not a task has them. */
export async function listLabels(db: Db, project: string): Promise<BuiltinLabel[]> {
  const { rows } = await db.query<LabelRow>(`select ${COLUMNS} from builtin_labels where project_id = $1 order by lower(name)`, [project])
  const { rows: tasks } = await db.query<{ label_id: string; status: string; count: number }>(
    `select tl.label_id, t.status, count(*)::int as count from builtin_task_labels tl join builtin_tasks t on t.id = tl.task_id
      where t.project_id = $1 group by tl.label_id, t.status`,
    [project],
  )
  const sum = (list: typeof tasks) => list.reduce((total, each) => total + each.count, 0)
  const listed = rows.map((row): BuiltinLabel => {
    const mine = tasks.filter((each) => each.label_id === row.id)
    const open = mine.filter((each) => isOpen(builtinStatus(each.status) ?? { name: each.status, category: 'UnStarted' }))
    const builtin = isBuiltinLabel(row.name)
    return { name: row.name, meaning: builtin ? '' : row.meaning, builtin, fresh: !builtin && row.by_session, open: sum(open), total: sum(mine) }
  })
  const own = BUILTIN_LABELS.map((name) => listed.find((each) => sameKey(each.name, name)) ?? { name, meaning: '', builtin: true, fresh: false, open: 0, total: 0 })
  return [...own, ...listed.filter((each) => !each.builtin)]
}

/**
 * Creates the label (`from` `null`), which needs a meaning, or changes the one called `from`; a person's save, so the
 * label is no longer new. A new name goes to `renamed` inside the write.
 */
export async function saveLabel(tx: Tx, stamp: Stamp, project: string, from: string | null, fields: LabelFields, renamed?: LabelRenamed): Promise<void> {
  const name = nameOf(fields.name)
  const meaning = meaningOf(fields.meaning)
  if (from === null) {
    if (isBuiltinLabel(name) || (await found(tx, project, name)) !== undefined) throw fail('builtin.labelTaken', { name })
    if (meaning === '') throw fail('builtin.labelMeaning', { label: name })
    await insert(tx, stamp, project, name, meaning, false)
    return
  }
  const was = await own(tx, project, from)
  const same = await found(tx, project, name)
  if (isBuiltinLabel(name) || (same !== undefined && same.id !== was.id)) throw fail('builtin.labelTaken', { name })
  await tx.query('update builtin_labels set name = $2, meaning = $3, by_session = false where id = $1', [was.id, name, meaning])
  if (was.name !== name) {
    await logLabel(tx, stamp.at, stamp.writer, project, was.id, { field: 'name', from: was.name, to: name })
    renamed?.(was.name, name)
  }
  if (was.meaning !== meaning) await logLabel(tx, stamp.at, stamp.writer, project, was.id, { field: 'meaning', from: was.meaning || null, to: meaning || null })
}

/** Makes a session's label; one of this name, ignoring case, stays as it is and only gives its own spelling. */
export async function makeLabel(tx: Tx, stamp: Stamp, project: string, fields: LabelFields): Promise<string> {
  const name = nameOf(fields.name)
  const own = BUILTIN_LABELS.find((each) => sameKey(each, name))
  const had = (await found(tx, project, name))?.name ?? own
  if (had !== undefined) return had
  const meaning = meaningOf(fields.meaning)
  if (meaning === '') throw fail('builtin.labelMeaning', { label: name })
  await insert(tx, stamp, project, name, meaning, true)
  return name
}

/** Gives the project's labels without a meaning the ones of `meanings` by name, cut to the limit: what an import brings. */
export async function fillMeanings(tx: Tx, project: string, meanings: Readonly<Record<string, string>>): Promise<void> {
  for (const [name, text] of Object.entries(meanings)) {
    const meaning = [...oneLine(text)].slice(0, MEANING_LIMIT).join('')
    if (meaning === '' || isBuiltinLabel(name)) continue
    await tx.query("update builtin_labels set meaning = $3 where project_id = $1 and lower(name) = lower($2) and meaning = ''", [project, name.trim(), meaning])
  }
}

/** Takes the label off every task, closed ones too, and deletes it. Its own history stays, the deletion last. */
export async function removeLabel(tx: Tx, stamp: Stamp, project: string, name: string, renamed?: LabelRenamed): Promise<void> {
  await drop(tx, stamp, project, await own(tx, project, name), null)
  renamed?.(name, null)
}

/** Puts the label `to` on every task of the label `name`, once on a task that had both, and deletes `name`. */
export async function mergeLabel(tx: Tx, stamp: Stamp, project: string, name: string, to: string, renamed?: LabelRenamed): Promise<void> {
  const was = await own(tx, project, name)
  if (sameKey(name, to)) throw fail('builtin.noLabel', { label: to })
  const builtin = BUILTIN_LABELS.find((each) => sameKey(each, to))
  let target = await found(tx, project, to)
  if (target === undefined && builtin !== undefined) {
    await insert(tx, stamp, project, builtin, '', false)
    target = await found(tx, project, builtin)
  }
  if (target === undefined) throw fail('builtin.noLabel', { label: to })
  await drop(tx, stamp, project, was, target)
  renamed?.(was.name, target.name)
}

/** Refuses a name the project has no label of: the page asks for its meaning first. */
export async function refuseUnknownLabels(db: Db, project: string, names: readonly string[]): Promise<void> {
  for (const name of names) {
    if (isBuiltinLabel(name) || (await found(db, project, name.trim())) !== undefined) continue
    throw fail('builtin.labelMeaning', { label: name.trim() })
  }
}

async function drop(tx: Tx, stamp: Stamp, project: string, was: LabelRow, target: LabelRow | null): Promise<void> {
  const { rows: tasks } = await tx.query<{ task_id: string; had: boolean }>(
    `select tl.task_id, exists (select 1 from builtin_task_labels other where other.task_id = tl.task_id and other.label_id = $2) as had
       from builtin_task_labels tl where tl.label_id = $1`,
    [was.id, target?.id ?? null],
  )
  if (target !== null) {
    await tx.query('insert into builtin_task_labels (task_id, label_id) select task_id, $2 from builtin_task_labels where label_id = $1 on conflict do nothing', [was.id, target.id])
  }
  for (const { task_id: id, had } of tasks) {
    await logTask(tx, stamp.at, stamp.writer, { id, project_id: project }, [
      { field: 'label', before: was.name, after: null },
      ...(target === null || had ? [] : [{ field: 'label' as const, before: null, after: target.name }]),
    ])
  }
  await tx.query('update builtin_tasks set version = version + 1, updated_at = $2 where id = any($1)', [tasks.map((each) => each.task_id), stamp.at])
  await tx.query('delete from builtin_task_labels where label_id = $1', [was.id])
  await tx.query('delete from builtin_labels where id = $1', [was.id])
  await logLabel(tx, stamp.at, stamp.writer, project, was.id, { field: target === null ? 'removed' : 'merged', from: was.name, to: target?.name ?? null })
}

async function insert(tx: Tx, stamp: Stamp, project: string, name: string, meaning: string, bySession: boolean): Promise<void> {
  const id = randomUUID()
  await tx.query('insert into builtin_labels (id, project_id, name, color, meaning, by_session) values ($1, $2, $3, $4, $5, $6)', [id, project, name, labelColor(name), meaning, bySession])
  await logLabel(tx, stamp.at, stamp.writer, project, id, { field: 'created', from: null, to: name })
}

async function found(db: Db | Tx, project: string, name: string): Promise<LabelRow | undefined> {
  const { rows } = await db.query<LabelRow>(`select ${COLUMNS} from builtin_labels where project_id = $1 and lower(name) = lower($2)`, [project, name.trim()])
  return rows[0]
}

/** The project's own label of this name: Even Keel's are not changed. */
async function own(tx: Tx, project: string, name: string): Promise<LabelRow> {
  if (isBuiltinLabel(name)) throw fail('builtin.labelFixed', { label: name.trim() })
  const row = await found(tx, project, name)
  if (row === undefined) throw fail('builtin.noLabel', { label: name.trim() })
  return row
}

const sameKey = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

function nameOf(name: string): string {
  const trimmed = oneLine(name)
  if (trimmed === '') throw fail('builtin.emptyName', {})
  return trimmed
}

function meaningOf(text: string): string {
  const meaning = oneLine(text)
  if ([...meaning].length > MEANING_LIMIT) throw fail('builtin.meaningLong', { limit: MEANING_LIMIT })
  return meaning
}
