import { randomUUID } from 'node:crypto'
import { fail } from '../notice/notice.js'
import { EditRefused, fileLinks, patchText, withFileLinks, type TaskEditor, type TaskFiles } from '../tracker/editor.js'
import type { TrackerTask } from '../tracker/model.js'
import { refuseWhileExporting } from './exporting.js'
import { fileUrl, type BuiltinFiles } from './files.js'
import type { BuiltinNames } from './source.js'
import type { BuiltinStore, BuiltinTask } from './store.js'

export interface BuiltinEditorDeps {
  store: BuiltinStore
  names: BuiltinNames
  /** The task of this id; throws `builtin.noTask` when there is none. */
  must: (id: string) => Promise<BuiltinTask>
  trackerTask: (task: BuiltinTask) => TrackerTask
  /** The attachments' store; absent — the tracker takes no files through the tools. */
  files?: BuiltinFiles
}

/**
 * The built-in tracker's writes for the tasks MCP server (BTN-768). A short field is set against the value it holds
 * now, so another field changed meanwhile never refuses it; the description goes by its revision or by patches.
 */
export function builtinEditor({ store, names, must: find, trackerTask, files }: BuiltinEditorDeps): TaskEditor {
  // Every write goes through it: a task of a project being copied to another tracker refuses changes (BTN-1073).
  const must = async (id: string): Promise<BuiltinTask> => {
    const task = await find(id)
    refuseWhileExporting(task.project)
    return task
  }
  // A parent is of the task's own project.
  const parentOf = async (project: string, id: string): Promise<number> => {
    const parent = await must(id)
    if (parent.project !== project) throw fail('builtin.noTask', { task: id })
    return parent.number
  }
  const changed = (before: BuiltinTask, after: BuiltinTask) => after.version !== before.version

  return {
    list: async (project) => (await store.list([project])).map(trackerTask),
    async create(project, draft, _notes, marker) {
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      const parent = draft.parent === null ? null : await parentOf(project, draft.parent)
      const number = await store.create(
        {
          project,
          title: draft.title,
          description: draft.description,
          ...(draft.status === null ? {} : { status: draft.status }),
          ...(draft.priority === null ? {} : { priority: draft.priority }),
          milestone: draft.milestone,
          component: draft.component ?? null,
          parent,
          labels: draft.labels,
          estimate: draft.estimate ?? null,
          ...(marker === undefined ? {} : { id: marker }),
        },
        names.sharing(project),
      )
      return names.name({ project, number })
    },
    // The marker is the task's row id.
    markers: {
      make: () => randomUUID(),
      async find(project, marker) {
        const number = await store.numberOf(project, marker)
        return number === null ? null : names.name({ project, number })
      },
    },
    async set(id, field) {
      const task = await must(id)
      switch (field.field) {
        case 'title':
          return changed(task, await store.edit(task, { field: 'title', from: task.title, to: field.to }))
        case 'status':
          return changed(task, await store.edit(task, { field: 'status', from: task.status.name, to: field.to }))
        case 'priority':
          return changed(task, await store.edit(task, { field: 'priority', from: task.priority, to: field.to }))
        case 'milestone':
          return changed(task, await store.edit(task, { field: 'milestone', from: task.milestone?.name ?? null, to: field.to }))
        case 'parent': {
          const to = field.to === null ? null : await parentOf(task.project, field.to)
          return changed(task, await store.edit(task, { field: 'parent', from: task.parent, to }))
        }
        // A session only picks one of the project's components (BTN-1288); the person makes them on the page.
        case 'component':
          return changed(task, await store.edit(task, { field: 'component', from: task.component, to: field.to }))
      }
    },
    components: true,
    async estimate(id, minutes) {
      const task = await must(id)
      return changed(task, await store.setEstimate(task, minutes))
    },
    revision: async (id) => (await find(id)).descriptionRev,
    async describe(id, text, rev) {
      const task = await must(id)
      return changed(task, await store.setDescription(task, text, rev))
    },
    async patch(id, patches, append) {
      const task = await must(id)
      return changed(task, await store.rewriteDescription(task, (text) => patchText(text, patches, append)))
    },
    async link(id, other, link, on) {
      const [task, to] = [await must(id), await must(other)]
      const [from, onto] = link === 'blockedBy' ? [to, task] : [task, to]
      const kind = link === 'relates' ? 'relates' : 'blocks'
      await (on ? store.relate(from, onto, kind) : store.unrelate(from, onto, kind))
    },
    relabel: async (id, change) => store.relabel(await must(id), change),
    async saveSessionComponent(project, fields) {
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      await store.saveSessionComponent(project, fields)
    },
    async createLabel(project, name, meaning) {
      if (!names.knows(project)) throw fail('builtin.noProject', { project })
      refuseWhileExporting(project)
      return store.makeLabel(project, { name, meaning })
    },
    comment: async (id, body, model) => store.comment(await must(id), 'agent', body, model),
    noteRun: async (id, from, to) => store.noteRun(await find(id), from, to),
    ...(files === undefined ? {} : { files: builtinTaskFiles(files, store, names, must) }),
  }
}

// A comment's files are the task's attachments, linked from the comment's body.
function builtinTaskFiles(files: BuiltinFiles, store: BuiltinStore, names: BuiltinNames, must: (id: string) => Promise<BuiltinTask>): TaskFiles {
  return {
    async check(id, uploads) {
      await files.checkSession(id === null ? null : await must(id), uploads)
    },
    async attach(id, uploads) {
      await files.addBySession(await must(id), uploads)
    },
    async comment(id, body, uploads, model) {
      const task = await must(id)
      const added = await files.addBySession(task, uploads)
      const links = fileLinks(added.map((file) => ({ name: file.name, type: file.type, url: fileUrl(names.name(task), file.sha256) })))
      return store.comment(task, 'agent', withFileLinks(body, links), model)
    },
  }
}
