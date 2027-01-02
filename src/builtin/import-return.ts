import { sameName } from '../chain/rules.js'
import { fail } from '../notice/notice.js'
import { inTransaction, type Db } from '../storage/database.js'
import type { ExportLossKind, ExportPlan } from '../tracker/export.js'
import type { ChangeField } from '../tracker/history.js'
import { withBefore, type ImportLink, type ImportSource, type ImportTask, type ReturnBase, type ReturnedTask } from '../tracker/import.js'
import type { CountedTask, ImportBack } from '../tracker/import-plan.js'
import { importedStatus } from '../tracker/import-plan.js'
import { withoutMarker } from '../tracker/markers.js'
import { isOpen, parseTaskId } from '../tracker/model.js'
import { ExportRecords } from './export-store.js'
import type { OpenedImportSource } from '../tracker/import-source.js'
import { formerAt, placeName, saveFormerNames, type FormerName, type FormerPlace } from './former-names.js'
import type { ImportRow } from './import-run.js'
import { builtinStatus, CANCELED } from './model.js'
import { BuiltinStore, type BuiltinTask } from './store.js'
import { TransferReports } from './transfer-store.js'

/**
 * The way back to the built-in tracker of a project that left it by a copy (BTN-1294). The import runs as any other
 * (`runImport`) over a source seen through `returningSource`: a task the copy made comes under the number it had here,
 * without what the copy itself wrote into it, and one made there since gets the next free number.
 */

/** What the last copy left of the project here: which task of the source is which old one. */
export interface ReturnFacts {
  /** The key the project had here. */
  sourceKey: string
  /** The key its tasks are named by after the switch: the old one, else the source's. */
  key: string
  /** When the copy ended, ms: the source's changes up to then are the copy's own. */
  copiedAt: number
  /** By the number of a copy in the source: its id there and the built-in task it was made of. */
  copies: Map<number, { number: number; id: string; name: string }>
  /** By its number in the source, a task of an earlier move there: an old copy, passed over; the built-in task's row id. */
  stale: Map<number, string>
  /** The copy's plan: what the source keeps no field for. */
  plan: ExportPlan | null
}

/**
 * The facts of the way back from the tracker at `from`; `null` — the built-in tracker has no task of the project, so
 * its import is an ordinary one. Refuses old tasks the last copy did not take to that very place (`import.hadBuiltin`):
 * nothing says which of them is which there.
 */
export async function returnFacts(db: Db, project: string, from: FormerPlace, key?: string): Promise<ReturnFacts | null> {
  if (!(await hadBuiltin(db, project))) return null
  const records = new ExportRecords(db)
  const header = await records.header(project)
  if (header === null || header.finishedAt === null || header.sourceKey === null || placeName(header) !== from.place) throw fail('import.hadBuiltin', {})
  const left = (await new TransferReports(db).list(project)).find((each) => each.direction === 'export')
  if (left !== undefined && left.tracker !== from.tracker) throw fail('import.hadBuiltin', {})
  const copies: ReturnFacts['copies'] = new Map()
  for (const row of await records.rows(project)) {
    const there = row.key === null ? null : parseTaskId(row.key.toUpperCase())
    if (there !== null && row.stage === 'marked') copies.set(there.number, { number: row.number, id: row.ref, name: row.key! })
  }
  const stale = new Map((await formerAt(db, project, from)).flatMap((each) => (copies.has(each.number) ? [] : [[each.number, each.task] as const])))
  return { sourceKey: header.sourceKey, key: key ?? header.sourceKey, copiedAt: Date.parse(header.finishedAt), copies, stale, plan: header.plan }
}

/** Whether the built-in tracker has a task of the project. */
export async function hadBuiltin(db: Db, project: string): Promise<boolean> {
  return (await db.query('select 1 from builtin_tasks where project_id = $1 limit 1', [project])).rows.length > 0
}

/** The source as `builtin_former_names` names it. */
export const formerPlaceOf = (opened: Pick<OpenedImportSource, 'tracker' | 'place' | 'key'>): FormerPlace => ({ tracker: opened.tracker, place: placeName(opened) })

/** A project's import source; `returning` — the project was here before, and the source is seen through `returningSource`. */
export interface OpenedReturn extends OpenedImportSource {
  returning?: ReturnFacts
}

/** The first line of a journal entry the copy wrote (`journalEntry`): who wrote the original and when. */
const COPIED_ENTRY = /^\s*(?:Person|Even Keel|Agent(?: \(.+\))?), \d{4}-\d\d-\d\d \d\d:\d\d UTC:\s*(?:\n|$)/

export const copiedEntry = (body: string): boolean => COPIED_ENTRY.test(body)

/** The changes that name another task by its id. */
const NAMING: ReadonlySet<ChangeField> = new Set(['parent', 'blocks', 'blockedBy', 'relates', 'subtask'])

export interface ReturningDeps {
  db: Db
  project: string
  facts: ReturnFacts
  /** The import's progress: the numbers it gave and what each returned task was before. */
  rows(): Promise<ImportRow[]>
}

/** The source with the project's tasks as the built-in tracker is to have them: see the head of the file. */
export function returningSource(source: ImportSource, { db, project, facts, rows }: ReturningDeps): ImportSource {
  const store = new BuiltinStore(db)
  let read: Promise<Map<string, ImportTask>> | undefined
  const seen = async (): Promise<Map<string, ImportTask>> => read ?? (await tasks(), read!)
  const returned = async (ref: string) => (await seen()).get(ref)?.returned
  /** The id of each old copy of an earlier move with the ref of the newest one: the change log names old copies too. */
  let replaced: [string, string][] = []

  async function settled(): Promise<ImportTask[]> {
    const given = new Map((await rows()).map((row) => [row.ref, row]))
    const list = await source.tasks()
    const old = new Map((await store.list([project])).map((task) => [task.number, task]))
    const { rows: counters } = await db.query<{ last: number }>('select last from builtin_counters where project_id = $1', [project])
    let last = Math.max(0, counters[0]?.last ?? 0, ...old.keys(), ...[...given.values()].map((row) => row.number))
    const out: ImportTask[] = []
    const passed = facts.stale.size === 0 ? null : newerCopies(list, facts)
    replaced = list.flatMap((task) => {
      const now = passed?.get(task.ref)
      return now === undefined ? [] : [[task.id, now.ref]]
    })
    for (const task of [...list].sort((a, b) => a.number - b.number)) {
      const row = given.get(task.ref)
      const copy = facts.copies.get(task.number)
      const was = copy === undefined ? undefined : old.get(copy.number)
      const own = passed === null ? { ...task, description: withoutMarker(task.description) } : relinked({ ...task, description: withoutMarker(task.description) }, passed)
      if (was !== undefined) out.push(cameBack(own, facts, row?.base ?? (await baseOf(store, was))))
      // Of an earlier move, or a copy whose old task was deleted here.
      else if (row === undefined && (copy !== undefined || facts.stale.has(task.number))) continue
      else out.push({ ...own, number: row?.number ?? (last += 1) })
    }
    return out.sort((a, b) => a.number - b.number)
  }

  async function tasks(): Promise<ImportTask[]> {
    const list = settled()
    read = list.then((each) => new Map(each.map((task) => [task.ref, task])))
    read.catch(() => (read = undefined))
    return list
  }

  return {
    ...source,
    tasks,
    comments: async (ref) => {
      const comments = await source.comments(ref)
      return (await returned(ref)) === undefined ? comments : comments.filter((each) => !copiedEntry(each.body))
    },
    files: async (ref) => {
      const [files, task] = await Promise.all([source.files(ref), seen().then((all) => all.get(ref))])
      if (task?.returned === undefined) return files
      const here = (await store.files({ project, number: task.number })).map((file) => `${file.size} ${file.name}`)
      return files.map((file) => {
        const index = here.indexOf(`${file.size} ${file.name}`)
        if (index < 0) return file
        here.splice(index, 1)
        return { ...file, here: true as const }
      })
    },
    ...(source.changes === undefined
      ? {}
      : {
          changes: async (ref: string) => {
            const [changes, all] = await Promise.all([source.changes!(ref), seen()])
            const names = new Map([...all.values()].map((task) => [task.id, `${facts.key}-${task.number}`]))
            for (const [old, ref] of replaced) {
              const now = all.get(ref)
              if (now !== undefined) names.set(old, `${facts.key}-${now.number}`)
            }
            const named = (value: string | null) => (value === null ? null : (names.get(value) ?? value))
            const own = all.get(ref)?.returned === undefined ? changes : withBefore(changes).filter((change) => change.at > facts.copiedAt)
            return own.map((change) => (NAMING.has(change.field) ? { ...change, from: named(change.from), to: named(change.to) } : change))
          },
        }),
  }
}

/** The refs of the old copies of earlier moves, each with the newest copy of the same task: a link to it goes there. */
function newerCopies(list: readonly ImportTask[], facts: ReturnFacts): Map<string, ImportTask> {
  const newest = new Map(list.flatMap((task) => (facts.copies.has(task.number) ? [[facts.copies.get(task.number)!.id, task] as const] : [])))
  return new Map(list.flatMap((task) => {
    const now = newest.get(facts.stale.get(task.number) ?? '')
    return now === undefined ? [] : [[task.ref, now] as const]
  }))
}

function relinked(task: ImportTask, newer: ReadonlyMap<string, ImportTask>): ImportTask {
  const to = (link: ImportLink): ImportLink => {
    const now = newer.get(link.ref)
    return now === undefined ? link : { ref: now.ref, id: now.id, foreign: false }
  }
  return { ...task, parent: task.parent === null ? null : to(task.parent), blocks: task.blocks.map(to), blockedBy: task.blockedBy.map(to), related: task.related.map(to) }
}

/** The task as it was here before its way back began. */
async function baseOf(store: BuiltinStore, task: BuiltinTask): Promise<ReturnBase> {
  const [comments, history] = await Promise.all([store.comments(task), store.history(task)])
  return {
    comments: comments.length,
    changes: history.filter((each) => each.field !== 'created').length,
    status: task.status.name,
    priority: task.priority,
    milestone: task.milestone?.name ?? null,
    component: task.component,
    labels: task.labels,
    estimate: task.estimate,
    parent: task.parent,
  }
}

/**
 * The copy as its old task takes it: everything as it stands there, but what the other tracker has no field for, by the
 * losses of the copy's plan, stays as it was here. A task filed after the plan was made is not in it: any field of it
 * the source has empty stays.
 */
function cameBack(task: ImportTask, facts: ReturnFacts, base: ReturnBase): ImportTask {
  const number = facts.copies.get(task.number)!.number
  const id = `${facts.sourceKey}-${number}`
  const planned = facts.plan?.tasks.find((each) => each.id === id)
  const loss = (kind: ExportLossKind) => facts.plan?.losses.find((each) => each.kind === kind)
  const lost = (kind: ExportLossKind) => planned === undefined || loss(kind)?.tasks.includes(id) === true
  const lostNames = new Set(loss('labels')?.names.map((name) => name.toLowerCase()) ?? [])
  const has = new Set(task.labels.map((name) => name.toLowerCase()))
  const keptLabels = base.labels.filter((name) => !has.has(name.toLowerCase()) && (planned === undefined || lostNames.has(name.toLowerCase())))
  const returned: ReturnedTask = {
    status: statusBack(task, base, planned?.status),
    parent: task.parent === null && lost('parent') ? base.parent : null,
    // The loss names the blocking side alone, so any task's holds for all.
    keeps: { blocks: planned === undefined || loss('blocks') !== undefined, relates: planned === undefined || loss('relates') !== undefined },
    base,
  }
  return {
    ...task,
    number,
    createdBy: null,
    closedAt: task.closedAt !== null && task.closedAt > facts.copiedAt ? task.closedAt : null,
    priority: task.priority === 'none' && lost('priority') ? base.priority : task.priority,
    estimate: task.estimate === null && lost('estimate') ? base.estimate : task.estimate,
    milestone: task.milestone === null && lost('milestones') ? base.milestone : task.milestone,
    component: task.component === null && lost('components') ? base.component : task.component,
    labels: [...task.labels, ...keptLabels],
    returned,
  }
}

/**
 * The status here while the copy stands where the copy put it: "In Review" copied as "In Progress" is still in review.
 * `planned` — the status the plan gave it there, `null` — the tracker's default, which says nothing but open; no tracker
 * begins a task as work under way, so that one was moved there.
 */
function statusBack(task: ImportTask, base: ReturnBase, planned: string | null | undefined): string {
  const now = importedStatus(task.status)
  if (planned === undefined) return now.name
  const before = builtinStatus(base.status)
  const unmoved = planned === null ? before !== undefined && isOpen(before) && isOpen(task.status) && task.status.category !== 'Active' : sameName(planned, task.status.name)
  return unmoved ? base.status : now.name
}

/** The numbers here of the old tasks whose copy the source has no more. */
export function goneOf(facts: ReturnFacts, tasks: readonly ImportTask[]): number[] {
  const back = new Set(tasks.flatMap((task) => (task.returned === undefined ? [] : [task.number])))
  return [...facts.copies.values()].map((each) => each.number).filter((number) => !back.has(number)).sort((a, b) => a - b)
}

/** What the plan says of the way back; `key` — the one the tasks get. */
export async function backOf(db: Db, project: string, facts: ReturnFacts, counted: readonly Pick<CountedTask, 'task'>[], key: string): Promise<ImportBack> {
  const tasks = counted.map((each) => each.task)
  const old = new Set((await new BuiltinStore(db).rowIds(project)).keys())
  const gone = goneOf(facts, tasks).filter((number) => old.has(number))
  const touched = new Set([...gone, ...tasks.map((task) => task.number)])
  const returned = tasks.filter((task) => task.returned !== undefined).length
  const fresh = tasks.filter((task) => task.returned === undefined).sort((a, b) => a.number - b.number)
  return {
    key,
    returned,
    fresh: fresh.length,
    stay: [...old].filter((number) => !touched.has(number)).length,
    gone: gone.map((number) => `${key}-${number}`),
    numbers: fresh.map((task) => ({ from: task.id, to: `${key}-${task.number}` })),
  }
}

/**
 * Notes in each old task whose copy is gone that it was deleted there, and cancels the open ones; a task noted since the
 * copy is left. A task moved to another place of the tracker is gone from the project's too.
 */
export async function cancelGone(store: BuiltinStore, project: string, facts: ReturnFacts, tasks: readonly ImportTask[], tracker: string): Promise<void> {
  const body = `Deleted in ${tracker}.`
  for (const number of goneOf(facts, tasks)) {
    const key = { project, number }
    const task = await store.get(key)
    if (task === undefined) continue
    if (isOpen(task.status)) await store.edit(key, { field: 'status', from: task.status.name, to: CANCELED.name })
    if ((await store.comments(key)).some((each) => each.author === 'service' && each.body === body && Date.parse(each.at) >= facts.copiedAt)) continue
    await store.comment(key, 'service', body)
  }
}

/**
 * The end of the way back, once the project is on the built-in tracker: every task keeps its name there as a former
 * one, the old tasks lose their "Moved to" note, and the copy's records go, so a later copy starts anew.
 */
export async function settleReturn(db: Db, project: string, from: FormerPlace, tasks: readonly ImportTask[], at: string): Promise<void> {
  const ids = await new BuiltinStore(db).rowIds(project)
  const names = new Map<number, FormerName>()
  const { rows: copied } = await db.query<{ new_key: string; task_id: string }>("select new_key, task_id from tracker_export_tasks where project_id = $1 and stage = 'marked' and new_key is not null", [project])
  for (const row of copied) {
    const there = parseTaskId(row.new_key.toUpperCase())
    if (there !== null) names.set(there.number, { number: there.number, name: row.new_key, task: row.task_id, present: false })
  }
  for (const task of tasks) {
    const there = parseTaskId(task.id.toUpperCase())
    const id = ids.get(task.number)
    if (there !== null && id !== undefined) names.set(there.number, { number: there.number, name: task.id, task: id, present: true })
  }
  await inTransaction(db, async (tx) => {
    await saveFormerNames(tx, project, at, from, [...names.values()])
    await tx.query(
      `delete from builtin_comments where author = 'service' and body like 'Moved to %'
        and task_id in (select task_id from tracker_export_tasks where project_id = $1)`,
      [project],
    )
    await tx.query('delete from tracker_export_tasks where project_id = $1', [project])
    await tx.query('delete from tracker_exports where project_id = $1', [project])
  })
}
