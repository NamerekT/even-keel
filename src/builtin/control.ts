import { fail, noticeOf } from '../notice/notice.js'
import type { Db } from '../storage/database.js'
import type { TaskRef } from '../tracker/card.js'
import type { LabelChange } from '../tracker/labels.js'
import { parseTaskId, type TaskPriority } from '../tracker/model.js'
import type { TrackerPlace } from '../tracker/source.js'
import type { EvenKeelConfig } from '../config.js'
import { movedName, movedTasks, withMoved } from './export-store.js'
import { refuseWhileExporting } from './exporting.js'
import { BuiltinFiles, fileUrl, readLimited } from './files.js'
import { ATTACHMENT_LIMIT_MB, BUILTIN, type RelationKind } from './model.js'
import { BuiltinNames } from './source.js'
import type { BuiltinComponent, ComponentFields } from './components.js'

/** A component as the page lists it: the task a new one was made for by its key. */
export type ComponentView = Omit<BuiltinComponent, 'madeFor'> & { madeFor: string | null }
import type { BuiltinLabel, LabelFields } from './labels.js'
import type { BuiltinMilestoneRow, MilestoneFields } from './milestones.js'
import { BuiltinStore, type BuiltinTask, type FieldEdit, type TaskKey } from './store.js'

const SEARCH_LIMIT = 20

export const SEARCH_FIELDS = ['parent', 'blocks', 'blockedBy', 'relates'] as const
export type SearchField = (typeof SEARCH_FIELDS)[number]

/**
 * What a task search is for (BTN-1589): a link of `task` of this kind leaves out the task and what it already links so; a
 * parent leaves out the task, its parent and its subtasks at any depth. A loop of blockers stays the service's refusal.
 */
export interface SearchPurpose {
  task: string
  field: SearchField
}

/** A task as the page gets it: every task named by its `<KEY>-<N>`. */
export interface BuiltinView extends Omit<BuiltinTask, 'parent' | 'blockedBy' | 'blocks' | 'related'> {
  id: string
  parent: string | null
  blockedBy: string[]
  blocks: string[]
  related: string[]
}

export interface BuiltinDraft {
  title: string
  description?: string
  status?: string
  priority?: TaskPriority
  milestone?: string | null
  /** The parent's id. */
  parent?: string | null
  labels?: string[]
}

/** An edit of a short field as the page sends it: a parent by its id. */
export type BuiltinEdit =
  | Exclude<FieldEdit, { field: 'parent' }>
  | { field: 'parent'; from: string | null; to: string | null }

/**
 * The page's commands on the built-in tracker's tasks (BTN-767). A task is named by its id, a project by its GUID; a write
 * refreshes the chain's view of the task's project. The refusals are `builtin.*` notices.
 */
export interface BuiltinControl {
  create(project: string, draft: BuiltinDraft): Promise<BuiltinView>
  edit(task: string, edit: BuiltinEdit): Promise<BuiltinView>
  /** Replaces the description whole; `rev` — the description revision the editor started from. */
  describe(task: string, text: string, rev: number): Promise<BuiltinView>
  patch(task: string, old: string, next: string): Promise<BuiltinView>
  /** An unknown label is refused unless `meaning` comes with it: it is then created with that meaning (BTN-2279). */
  relabel(task: string, change: LabelChange, meaning?: string): Promise<BuiltinView>
  /** Creates the milestone or sets the date of the one of this name. */
  milestone(project: string, name: string, date: number | null): Promise<{ id: string }>
  /** `blocks` — `task` blocks `other`; `on: false` removes the link. */
  relate(task: string, other: string, kind: RelationKind, on: boolean): Promise<BuiltinView>
  comment(task: string, body: string): Promise<{ id: string }>
  /** Deletes the person's own note; anyone else's comment is refused. */
  uncomment(task: string, comment: string): Promise<void>
  /**
   * Writes the person's answer from the page's chat into the journal of a task of the project, when the project is on
   * the built-in tracker and holds the task (BTN-774); `false` — it is not.
   */
  answered(project: string, task: string, body: string): Promise<boolean>
  /** Refused while the task is the chain's current one or a session of it is live. */
  remove(task: string): Promise<void>
  /**
   * Tasks to link or to make a parent: by id, a word of the title or a number; in `project` alone, or in every project of
   * the built-in tracker when it is `null`. With `purpose`, without the tasks the service would refuse for that field.
   */
  search(text: string, project: string | null, purpose?: SearchPurpose): Promise<TaskRef[]>
  /** The project has a task in the built-in tracker, whatever its status: its tracker is not swapped for another (BTN-769). */
  holds(project: string): Promise<boolean>
  /** Takes an upload as the task's attachment (BTN-773); refused past the attachment size limit. */
  attach(task: string, upload: BuiltinUpload): Promise<BuiltinAttached>
  /** Deletes the attachment record `file`; its bytes stay for a day, so an undone edit still shows the picture. */
  detach(task: string, file: string): Promise<void>
  /** Sets the task's estimate in minutes from the card (BTN-1288); `null` clears it. */
  estimate(task: string, minutes: number | null): Promise<BuiltinView>
  /** The project's components by name with their task counts (BTN-1288). */
  components(project: string): Promise<ComponentView[]>
  /** Creates the component (`id` `null`) or changes its name and description. */
  saveComponent(project: string, id: string | null, fields: ComponentFields): Promise<{ id: string }>
  /**
   * Deletes the component, its tasks, closed ones too, going to the component `to` or to none; refused while one of them
   * is the chain's current task or a session of it is live.
   */
  removeComponent(project: string, id: string, to: string | null): Promise<void>
  /** The project's labels with their meanings and task counts (BTN-2279). */
  labels(project: string): Promise<BuiltinLabel[]>
  /** Creates the label (`from` `null`) or changes the one of this name; a new name is renamed in the project's chain rules too. */
  saveLabel(project: string, from: string | null, fields: LabelFields): Promise<void>
  /** Deletes the label off every task, or with `to` puts that label in its place; the project's chain rules follow. */
  removeLabel(project: string, name: string, to: string | null): Promise<void>
  /** The project's milestones with every field, their open tasks by id (BTN-1287). */
  milestones(project: string): Promise<BuiltinMilestone[]>
  /** Creates the milestone (`id` `null`) or changes it; a new name is renamed in the project's chain rules and milestone order too. */
  saveMilestone(project: string, id: string | null, fields: MilestoneFields): Promise<{ id: string }>
  /**
   * Deletes the milestone, its tasks going to the milestone `to` or to none, and drops it from the project's chain rules
   * and milestone order; refused while it has a closed task, or an open one is the chain's current task or has a live session.
   */
  removeMilestone(project: string, id: string, to: string | null): Promise<void>
}

/** A milestone as the page gets it: its open tasks named by their `<KEY>-<N>`. */
export interface BuiltinMilestone extends Omit<BuiltinMilestoneRow, 'openTasks'> {
  openTasks: string[]
}

export interface BuiltinUpload {
  name: string
  type: string
  body: AsyncIterable<Uint8Array>
  /** The `content-length` the client declared; past the limit the body is refused unread. */
  size?: number
}

/** An attachment taken: `file` — its record, `url` — where the page and the description reach its bytes. */
export interface BuiltinAttached {
  file: string
  name: string
  type: string
  size: number
  url: string
}

/** The projects on the built-in tracker with their keys, as the adapter gets them. */
export function builtinPlaces(config: Pick<EvenKeelConfig, 'trackers' | 'keys'>): Record<string, TrackerPlace> {
  return Object.fromEntries(
    Object.entries(config.trackers).flatMap(([project, tracker]) => (tracker === BUILTIN ? [[project, { key: config.keys[project] ?? project }]] : [])),
  )
}

export interface BuiltinControlDeps {
  db: Db
  /** The projects on the built-in tracker with their keys, read per call: the config is live. */
  places: () => Readonly<Record<string, TrackerPlace>>
  refresh: (project: string) => Promise<unknown>
  /** Why the task cannot be deleted now: the chain's current task, or one a live session works on. */
  busy?: (task: string) => 'current' | 'live' | null
  /** The folder of the attachments' bytes; without it an upload is refused as the tracker being off. */
  filesDir?: string
  /** The attachment size limit in bytes, read per upload: the setting is live. */
  limit?: () => number
  /** Renames a milestone, or drops it (`to` null), where the project's settings name it; a throw undoes the write. */
  renamed?: (project: string, from: string, to: string | null) => void
  /** The same for a label in the project's chain rules (BTN-2279). */
  relabelled?: (project: string, from: string, to: string | null) => void
}

export function builtinControl({
  db, places, refresh, busy = () => null, filesDir, limit = () => ATTACHMENT_LIMIT_MB * 1024 * 1024, renamed = () => {}, relabelled = () => {},
}: BuiltinControlDeps): BuiltinControl {
  // Every write here is the person's on the page: the history names them (BTN-1112).
  const open = () => {
    const names = new BuiltinNames(places())
    return { names, store: new BuiltinStore(db, (key) => names.name(key)).as({ by: 'person', model: null }) }
  }
  const filesOf = (store: BuiltinStore) => {
    if (filesDir === undefined) throw fail('builtin.off', {})
    return new BuiltinFiles(store, filesDir)
  }
  const find = async (names: BuiltinNames, store: BuiltinStore, id: string): Promise<BuiltinTask> => {
    for (const key of names.candidates(id)) {
      const task = await store.get(key)
      if (task !== undefined) return task
    }
    throw fail('builtin.noTask', { task: id })
  }
  const view = (names: BuiltinNames, task: BuiltinTask): BuiltinView => {
    const ids = (keys: TaskKey[]) => keys.filter((key) => names.knows(key.project)).map((key) => names.name(key))
    return {
      ...task,
      id: names.name(task),
      parent: task.parent === null ? null : names.name({ project: task.project, number: task.parent }),
      blockedBy: ids(task.blockedBy),
      blocks: ids(task.blocks),
      related: ids(task.related),
    }
  }
  // A parent is of the task's own project: its number under the project's key.
  const parentNumber = (names: BuiltinNames, task: BuiltinTask, id: string | null): number | null => {
    if (id === null) return null
    const parsed = parseTaskId(id)
    if (parsed === null || `${parsed.project}-${parsed.number}` !== names.name({ project: task.project, number: parsed.number })) {
      throw fail('builtin.noTask', { task: id })
    }
    return parsed.number
  }
  // A task of a project being copied to another tracker refuses changes (BTN-1073).
  const writable = async (names: BuiltinNames, store: BuiltinStore, id: string): Promise<BuiltinTask> => {
    const task = await find(names, store, id)
    refuseWhileExporting(task.project)
    return task
  }
  const write = async (id: string, work: (store: BuiltinStore, task: BuiltinTask, names: BuiltinNames) => Promise<unknown>): Promise<BuiltinView> => {
    const { names, store } = open()
    const task = await writable(names, store, id)
    await work(store, task, names)
    await refresh(task.project)
    return view(names, (await store.get(task))!)
  }

  return {
    async create(project, draft) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      const parent = draft.parent == null ? null : (await find(names, store, draft.parent))
      if (parent !== null && parent.project !== project) throw fail('builtin.noTask', { task: draft.parent! })
      await store.refuseUnknownLabels(project, draft.labels ?? [])
      const number = await store.create({ ...draft, project, parent: parent?.number ?? null }, names.sharing(project))
      await refresh(project)
      return view(names, (await store.get({ project, number }))!)
    },
    edit: (id, edit) =>
      write(id, (store, task, names) =>
        edit.field === 'parent'
          ? store.edit(task, { field: 'parent', from: parentNumber(names, task, edit.from), to: parentNumber(names, task, edit.to) }).catch((error: unknown) => {
              // The store names the parent held by its number; the page knows it by its id.
              const notice = noticeOf(error)
              if (notice.code !== 'builtin.conflict' || notice.params.current === null) throw error
              throw fail('builtin.conflict', { ...notice.params, current: names.name({ project: task.project, number: Number(notice.params.current) }) })
            })
          : store.edit(task, edit),
      ),
    describe: (id, text, rev) => write(id, (store, task) => store.setDescription(task, text, rev)),
    patch: (id, old, next) => write(id, (store, task) => store.patchDescription(task, old, next)),
    relabel: (id, change, meaning) =>
      write(id, async (store, task) => {
        if (meaning === undefined) await store.refuseUnknownLabels(task.project, change.add)
        else for (const name of change.add) await store.saveLabel(task.project, null, { name, meaning })
        return store.relabel(task, change)
      }),
    async milestone(project, name, date) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      const id = await store.saveMilestone(project, name, date)
      await refresh(project)
      return { id }
    },
    relate: (id, other, kind, on) =>
      write(id, async (store, task, names) => {
        const to = await find(names, store, other)
        refuseWhileExporting(to.project)
        await (on ? store.relate(task, to, kind) : store.unrelate(task, to, kind))
        if (to.project !== task.project) await refresh(to.project)
      }),
    async comment(id, body) {
      const { names, store } = open()
      const task = await writable(names, store, id)
      const comment = await store.comment(task, 'person', body)
      await refresh(task.project)
      return { id: comment }
    },
    async uncomment(id, comment) {
      const { names, store } = open()
      const task = await writable(names, store, id)
      if (!(await store.uncomment(task, comment))) throw fail('builtin.noNote', { task: names.name(task) })
      await refresh(task.project)
    },
    async answered(project, id, body) {
      const { names, store } = open()
      if (!names.knows(project)) return false
      const key = names.candidates(id).find((each) => each.project === project)
      const task = key === undefined ? undefined : await store.get(key)
      if (task === undefined) return false
      refuseWhileExporting(project)
      await store.comment(task, 'person', body)
      await refresh(project)
      return true
    },
    async remove(id) {
      const { names, store } = open()
      const task = await writable(names, store, id)
      const why = busy(names.name(task))
      if (why !== null) throw fail('builtin.removeBusy', { task: names.name(task), why })
      await store.remove(task)
      await refresh(task.project)
    },
    async search(text, project, purpose) {
      const { names, store } = open()
      const projects = project === null ? Object.keys(places()) : [project]
      const left = purpose === undefined ? new Set<string>() : await leftOut(store, await find(names, store, purpose.task), purpose.field)
      const skip = (task: TaskKey) => left.has(keyOf(task))
      const exact: BuiltinTask[] = []
      for (const key of [...names.candidates(text.trim()), ...names.candidates(text.trim().toUpperCase())]) {
        if (skip(key) || exact.some((each) => each.project === key.project && each.number === key.number)) continue
        const task = projects.includes(key.project) ? await store.get(key) : undefined
        if (task !== undefined) exact.push(task)
      }
      const found = [
        ...exact,
        ...(await store.search(projects, text, { limit: SEARCH_LIMIT, skip })).filter((task) => !exact.some((each) => each.project === task.project && each.number === task.number)),
      ]
      const listed = found.slice(0, SEARCH_LIMIT)
      const moved = await movedTasks(db, [...new Set(listed.map((task) => task.project))])
      return listed.map((task) => withMoved({ id: names.name(task), title: task.title, status: task.status }, moved.get(movedName(task.project, task.number))))
    },
    async holds(project) {
      return (await open().store.list([project])).length > 0
    },
    async attach(id, upload) {
      const { names, store } = open()
      const files = filesOf(store)
      const task = await writable(names, store, id)
      const bytes = await readLimited(upload.body, limit(), upload.name, upload.size)
      const file = await files.add(task, { name: upload.name, type: upload.type, bytes })
      await refresh(task.project)
      return { file: file.id, name: file.name, type: file.type, size: file.size, url: fileUrl(names.name(task), file.sha256) }
    },
    async detach(id, file) {
      const { names, store } = open()
      const task = await writable(names, store, id)
      if (!(await filesOf(store).remove(task, file))) throw fail('builtin.noFile', { task: names.name(task) })
      await refresh(task.project)
    },
    estimate: (id, minutes) => write(id, (store, task) => store.setEstimate(task, minutes)),
    async components(project) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      const list = await store.components(project)
      return list.map(({ madeFor, ...each }) => ({ ...each, madeFor: madeFor === null ? null : names.name({ project, number: madeFor }) }))
    },
    async saveComponent(project, id, fields) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      const saved = await store.saveComponent(project, id, fields)
      await refresh(project)
      return { id: saved }
    },
    async removeComponent(project, id, to) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      const component = (await store.components(project)).find((each) => each.id === id)
      if (component === undefined) throw fail('builtin.noComponent', {})
      for (const task of await store.list([project])) {
        if (task.component !== component.name) continue
        const why = busy(names.name(task))
        if (why !== null) throw fail('builtin.componentBusy', { component: component.name, task: names.name(task), why })
      }
      await store.removeComponent(project, id, to)
      await refresh(project)
    },
    async labels(project) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      return store.labelList(project)
    },
    async saveLabel(project, from, fields) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      await store.saveLabel(project, from, fields, (was, to) => relabelled(project, was, to))
      await refresh(project)
    },
    async removeLabel(project, name, to) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      const moved = (was: string, next: string | null) => relabelled(project, was, next)
      await (to === null ? store.removeLabel(project, name, moved) : store.mergeLabel(project, name, to, moved))
      await refresh(project)
    },
    async milestones(project) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      const rows = await store.milestoneList(project)
      return rows.map((row) => ({ ...row, openTasks: row.openTasks.map((number) => names.name({ project, number })) }))
    },
    async saveMilestone(project, id, fields) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      const saved = await store.editMilestone(project, id, fields, (from, to) => renamed(project, from, to))
      await refresh(project)
      return { id: saved }
    },
    async removeMilestone(project, id, to) {
      const { names, store } = open()
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      const milestone = (await store.milestoneList(project)).find((each) => each.id === id)
      if (milestone === undefined) throw fail('builtin.noMilestone', {})
      for (const number of milestone.openTasks) {
        const task = names.name({ project, number })
        const why = busy(task)
        if (why !== null) throw fail('builtin.milestoneBusy', { milestone: milestone.name, task, why })
      }
      await store.removeMilestone(project, id, to, (from, next) => renamed(project, from, next))
      await refresh(project)
    },
  }
}

const keyOf = (task: TaskKey): string => `${task.project}:${task.number}`

/** The tasks the service would refuse as `task`'s `field` (BTN-1589), as `keyOf` names them. */
async function leftOut(store: BuiltinStore, task: BuiltinTask, field: SearchField): Promise<Set<string>> {
  const left = new Set([keyOf(task)])
  if (field !== 'parent') {
    for (const other of field === 'blocks' ? task.blocks : field === 'blockedBy' ? task.blockedBy : task.related) left.add(keyOf(other))
    return left
  }
  if (task.parent !== null) left.add(keyOf({ project: task.project, number: task.parent }))
  const tasks = await store.list([task.project])
  for (let level = [task.number]; level.length > 0; ) {
    const next = tasks.filter((each) => each.parent !== null && level.includes(each.parent) && !left.has(keyOf(each)))
    for (const each of next) left.add(keyOf(each))
    level = next.map((each) => each.number)
  }
  return left
}
