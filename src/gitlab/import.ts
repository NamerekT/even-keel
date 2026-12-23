import type { ImportAuthor, ImportComment, ImportFile, ImportGone, ImportImage, ImportLink, ImportMilestone, ImportSource, ImportTask } from '../tracker/import.js'
import { gitlabTransient } from './api.js'
import { gitlabChanges, isPriority, type GitlabLabelChange, type GitlabMilestoneEvent, type GitlabStateEvent } from './changes.js'
import {
  gitlabEstimate, gitlabPriority, gitlabStatus,
  type GitlabDiscussion, type GitlabIssue, type GitlabLink, type GitlabMilestone, type GitlabRef, type Hierarchy, type ProjectMap,
} from './model.js'
import { GitlabUploads, uploadType, type GitlabUpload } from './uploads.js'

export interface GitlabImportDeps {
  projects: ProjectMap
  project: {
    id: number
    /** The path as GitLab spells it. */
    path: string
    /** The full path of the group or the person it stands under. */
    namespace: string
  }
  /** The username of the token's account: what it wrote is the agent's. */
  viewer: string
  /** The project's owner when it is a person's; `null` — a group's. */
  user: string | null
  timeReports: boolean
  /** Every issue of the project, closed ones too. */
  issues(): Promise<GitlabIssue[]>
  relations(iids: number[]): Promise<Map<number, { hierarchy: Hierarchy; links: GitlabLink[] }>>
  /** The project's own milestones, closed ones too, without its groups'. */
  milestones(): Promise<GitlabMilestone[]>
  /** The threads of an issue, a single comment and a system note being one each. */
  discussions(iid: number): Promise<GitlabDiscussion[]>
  events<T>(iid: number, kind: 'state' | 'label' | 'milestone'): Promise<T[]>
  /** An upload's bytes and type; on the contract of `ImportFile.read`. */
  download(file: string): Promise<{ type: string; bytes: Uint8Array } | ImportGone>
}

/**
 * The import's read of a GitLab project (BTN-1410): every issue, closed ones too, its threads, the files uploaded into
 * its texts and the change log of its resource events and system notes. GitLab keeps no component. The issues are read
 * once, on the first call; the threads a task at a time, the last task's kept for its files and its log.
 */
export function gitlabImport(deps: GitlabImportDeps): ImportSource {
  const { projects, project } = deps
  const uploads = new GitlabUploads(projects.web, `${projects.web}/${project.path}`, project.id)
  const author = (username: string | undefined): ImportAuthor | null =>
    username === undefined ? null : { kind: username === deps.viewer ? 'agent' : username === deps.user ? 'user' : 'person', name: username }

  function linkOf(to: GitlabRef): ImportLink {
    const path = to.web_url.slice(projects.web.length + 1).replace(/\/(?:-\/)?(?:issues|work_items|epics)\/.*$/, '')
    // An epic is a group's: GitLab writes it `group&5`.
    if (path.startsWith('groups/')) {
      const epic = `${path.slice('groups/'.length)}&${to.iid}`
      return { ref: epic, id: epic, foreign: true }
    }
    const foreign = path.toLowerCase() !== project.path.toLowerCase()
    return { ref: foreign ? `${path}#${to.iid}` : String(to.iid), id: projects.idOf(to), foreign }
  }

  /** A reference of a system note: `#5`, `app#5` of the same group, `group/app#5`, an epic's `group&5`. */
  function idOfReference(reference: string): string {
    const [, path, sign, iid] = /^\/?(.*)([#&])(\d+)$/.exec(reference)!
    if (sign === '&') return `${path}&${iid}`
    const full = path === '' ? project.path : path!.includes('/') ? path! : `${project.namespace}/${path}`
    return projects.idOf({ iid: Number(iid), web_url: `${projects.web}/${full}/-/issues/${iid}` })
  }

  let loading: Promise<{ tasks: ImportTask[]; milestones: GitlabMilestone[] }> | null = null
  const loaded = () =>
    (loading ??= load().catch((error: unknown) => {
      loading = null
      throw error
    }))

  async function load() {
    // A deleted issue moves the pages under the read: a number may come twice.
    const issues = [...new Map((await deps.issues()).map((issue) => [issue.iid, issue])).values()].sort((a, b) => a.iid - b.iid)
    const relations = await deps.relations(issues.map((issue) => issue.iid))
    const tasks = issues.map((issue): ImportTask => {
      const { hierarchy, links } = relations.get(issue.iid)!
      const description = issue.description ?? ''
      const linked = (type: GitlabLink['link_type']) => links.filter((link) => link.link_type === type).map(linkOf)
      return {
        ref: String(issue.iid),
        number: issue.iid,
        id: projects.idOf(issue),
        title: issue.title,
        description,
        images: uploads.links(description).map(imageOf),
        status: gitlabStatus(issue.state),
        priority: gitlabPriority(issue.labels),
        milestone: issue.milestone?.title ?? null,
        component: null,
        labels: issue.labels.filter((label) => !isPriority(label)),
        estimate: gitlabEstimate(issue),
        parent: hierarchy.parent === null ? null : linkOf(hierarchy.parent),
        blocks: linked('blocks'),
        blockedBy: linked('is_blocked_by'),
        related: linked('relates_to'),
        createdAt: Date.parse(issue.created_at ?? ''),
        createdBy: author(issue.author?.username),
        closedAt: issue.state === 'closed' && issue.closed_at != null ? Date.parse(issue.closed_at) : null,
        // GitLab does not move `updated_at` twice within a minute, nor for a link: the last pass reads every task.
        modifiedAt: null,
      }
    })
    return { tasks, milestones: issues.flatMap((issue) => (issue.milestone === null ? [] : [issue.milestone])) }
  }

  let thread: { ref: string; discussions: Promise<GitlabDiscussion[]> } | null = null
  function discussionsOf(ref: string): Promise<GitlabDiscussion[]> {
    if (thread?.ref === ref) return thread.discussions
    const discussions = deps.discussions(Number(ref))
    thread = { ref, discussions }
    discussions.catch(() => {
      if (thread?.discussions === discussions) thread = null
    })
    return discussions
  }

  return {
    tasks: async () => (await loaded()).tasks,

    // A group's milestone serves its other projects too: it moves only with an issue that has it. One name is taken once.
    async milestones() {
      const [own, { milestones: used }] = await Promise.all([deps.milestones(), loaded()])
      const out = new Map<string, ImportMilestone>()
      for (const each of [...own, ...used]) {
        const key = each.title.toLocaleLowerCase()
        if (out.has(key)) continue
        out.set(key, {
          name: each.title,
          date: each.due_date === null ? null : Date.parse(each.due_date),
          status: each.state === 'closed' ? 'completed' : 'planned',
          description: each.description ?? '',
          closedAt: null,
        })
      }
      return [...out.values()]
    },
    milestoneGaps: ['closedAt'],

    async comments(ref) {
      return (await discussionsOf(ref))
        .flatMap(({ notes }) => notes.map((note) => ({ note, first: notes[0]! })))
        .filter(({ note }) => !note.system)
        .sort((a, b) => Date.parse(a.note.created_at) - Date.parse(b.note.created_at) || a.note.id - b.note.id)
        .map(({ note, first }): ImportComment => {
          const links = uploads.links(note.body)
          return {
            ref: String(note.id),
            author: author(note.author?.username),
            at: Date.parse(note.created_at),
            body: note.body,
            images: links.map(imageOf),
            files: [...new Set(links.map((link) => link.file))],
            replyTo: note.id === first.id ? null : String(first.id),
          }
        })
    },

    async files(ref) {
      const [{ tasks }, discussions] = await Promise.all([loaded(), discussionsOf(ref)])
      const task = tasks.find((each) => each.ref === ref)
      if (task === undefined) throw new Error(`gitlab: issue ${ref} is not one of ${project.path}`)
      const texts = [task.description, ...discussions.flatMap(({ notes }) => notes.filter((note) => !note.system).map((note) => note.body))]
      const files = new Map<string, ImportFile>()
      for (const { file: key, name } of texts.flatMap((text) => uploads.files(text))) {
        if (files.has(key)) continue
        const file: ImportFile = {
          key,
          name,
          type: uploadType(key, ''),
          size: null,
          async read() {
            const got = await deps.download(key)
            if ('gone' in got) return got
            file.type = uploadType(key, got.type)
            file.size = got.bytes.byteLength
            return got.bytes
          },
        }
        files.set(key, file)
      }
      return [...files.values()]
    },

    async changes(ref) {
      const iid = Number(ref)
      const [discussions, states, labels, milestones] = await Promise.all([
        discussionsOf(ref),
        deps.events<GitlabStateEvent>(iid, 'state'),
        deps.events<GitlabLabelChange>(iid, 'label'),
        deps.events<GitlabMilestoneEvent>(iid, 'milestone'),
      ])
      return gitlabChanges({ states, labels, milestones, notes: discussions.flatMap(({ notes }) => notes) }, idOfReference)
        .map((change) => ({ ...change, author: author(change.author) }))
    },

    timeReports: deps.timeReports,
    transient: gitlabTransient,
  }
}

// Every link of an upload stands at its own address: the import points it at the attachment.
const imageOf = (upload: GitlabUpload): ImportImage => ({ ref: upload.link, file: upload.file })
