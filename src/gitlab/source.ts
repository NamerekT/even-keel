import { Skipped } from '../github/trust.js'
import { subtaskRef } from '../tracker/card.js'
import { meaningsOf, resolveLabels, undescribed, type DescribedLabel } from '../tracker/labels.js'
import { entryMinutes, numberIn, parseTaskId, type TrackerTask } from '../tracker/model.js'
import { TrackerNotFound, type TaskSource, type TrackerPlace } from '../tracker/source.js'
import { GitlabApi, GitlabHttpError } from './api.js'
import { GitlabBatch, limitedMap } from './batch.js'
import { gitlabEditor } from './editor.js'
import { GitlabHierarchy } from './hierarchy.js'
import { gitlabImport } from './import.js'
import { GitlabUploads, uploadType } from './uploads.js'
import {
  GITLAB_STATUSES, gitlabPriority, gitlabStatus, gitlabTextEdit, ProjectMap, toCard, toTrackerTask,
  type GitlabDiscussion, type GitlabIssue, type GitlabLabelEvent, type GitlabLink, type GitlabMilestone, type GitlabNote,
} from './model.js'

interface GitlabLabel extends DescribedLabel {
  id?: number
  /** `false` — a label of a group above the project. */
  is_project_label?: boolean
}

export interface GitlabSettings {
  web: string
  token: string
  projects: Readonly<Record<string, TrackerPlace>>
}

class GitlabGraphqlError extends Error {
  constructor(messages: string) {
    super(`gitlab: ${messages}`)
  }
}

export async function connectGitlab(settings: GitlabSettings, timeoutMs: number, fetchImpl: typeof fetch = fetch, log: (line: string) => void = console.log): Promise<TaskSource> {
  const api = new GitlabApi(settings.web, settings.token, timeoutMs, fetchImpl)
  const projects = new ProjectMap(settings.projects, settings.web)
  const hierarchy = new GitlabHierarchy(api)
  const skipped = new Skipped(log)
  const viewer = await api.rest<{ id: number; username: string }>('/user')

  const pathOf = (project: string): string => {
    const path = projects.pathOf(project)
    if (path === undefined) throw new Error(`gitlab: project ${project} has no GitLab path`)
    return path
  }
  const projectBase = (path: string) => `/projects/${encodeURIComponent(path)}`
  const addressOf = (id: string) => {
    const parsed = parseTaskId(id)
    const path = parsed === null ? undefined : projects.pathOfKey(parsed.project)
    if (parsed === null || path === undefined) throw new Error(`gitlab: unknown task ${id}`)
    return { path, iid: parsed.number, base: `${projectBase(path)}/issues/${parsed.number}` }
  }
  const rawIssue = (id: string) => api.rest<GitlabIssue>(addressOf(id).base)
  const linksOf = (path: string, iid: number) => api.collect<GitlabLink>(`${projectBase(path)}/issues/${iid}/links`)
  const batch = new GitlabBatch(api, hierarchy, linksOf)
  const notesOf = (id: string) => api.collect<GitlabNote>(`${addressOf(id).base}/notes?sort=asc&order_by=created_at`)
  const converted = async (issue: GitlabIssue, path: string): Promise<TrackerTask> => toTrackerTask(issue, await linksOf(path, issue.iid), projects, await hierarchy.read(path, issue.iid))
  const labelsOf = (path: string) => api.collect<GitlabLabel>(`${projectBase(path)}/labels?include_ancestor_groups=true`)
  const milestonesOf = (path: string) => api.collect<GitlabMilestone>(`${projectBase(path)}/milestones?state=active&include_ancestors=true`)

  async function convertedMany(issues: GitlabIssue[], path: string, enrich: (issue: GitlabIssue) => boolean = () => true): Promise<TrackerTask[]> {
    const relations = await batch.read(path, issues.filter(enrich).map((issue) => issue.iid))
    return issues.map((issue) => {
      const row = relations.get(issue.iid)
      return toTrackerTask(issue, row?.links ?? [], projects, row?.hierarchy)
    })
  }

  /** Whose notes and issues on the project count as its own people's: the token's owner and Reporter or above; each author is asked once. */
  function authorTrust(path: string): (author: { id: number } | null | undefined) => Promise<boolean> {
    const levels = new Map<number, boolean>()
    return async (author) => {
      if (author == null) return false
      if (author.id === viewer.id) return true
      if (!levels.has(author.id)) {
        let level = 0
        try {
          level = (await api.rest<{ access_level: number }>(`${projectBase(path)}/members/all/${author.id}`)).access_level
        } catch (error) {
          if (!(error instanceof TrackerNotFound) && !(error instanceof GitlabHttpError && error.status === 403)) throw error
        }
        levels.set(author.id, level >= 20)
      }
      return levels.get(author.id)!
    }
  }

  function noteTrust(path: string): (note: GitlabNote) => Promise<boolean> {
    const trusted = authorTrust(path)
    return (note) => trusted(note.author)
  }

  /** An open issue an outsider opened (BTN-1123); one read without its author is nobody's. */
  const outsiderIssue = async (issue: GitlabIssue, trusted: ReturnType<typeof authorTrust>) =>
    issue.state === 'opened' && issue.author !== undefined && !(await trusted(issue.author))

  /** An outsider's changes of the issue's text and its label puttings (BTN-1124), read only for an outsider's issue. */
  async function textEditOf(issue: GitlabIssue, path: string) {
    const base = `${projectBase(path)}/issues/${issue.iid}`
    const [notes, events] = await Promise.all([
      api.collect<GitlabNote>(`${base}/notes?sort=asc&order_by=created_at`),
      api.collect<GitlabLabelEvent>(`${base}/resource_label_events`),
    ])
    return gitlabTextEdit(issue, notes, events)
  }

  /**
   * `tasks` are `issues` converted, in order: marks those of outsiders, with their text changes unless `edits` is off
   * (the tasks tools' list, BTN-1125, needs only the mark).
   */
  async function markOutsiders(tasks: TrackerTask[], issues: GitlabIssue[], path: string, edits = true): Promise<TrackerTask[]> {
    const trusted = authorTrust(path)
    const marked: TrackerTask[] = []
    for (const [index, task] of tasks.entries()) {
      const issue = issues[index]!
      if (!(await outsiderIssue(issue, trusted))) {
        marked.push(task)
        continue
      }
      if (!edits) {
        marked.push({ ...task, outsider: true })
        continue
      }
      const edited = await textEditOf(issue, path)
      marked.push(edited === undefined ? { ...task, outsider: true } : { ...task, outsider: true, edited })
    }
    return marked
  }

  async function trustedNotes(id: string, notes: GitlabNote[]): Promise<GitlabNote[]> {
    const path = addressOf(id).path
    const trusted = noteTrust(path)
    const passed: GitlabNote[] = []
    for (const note of notes) {
      if (note.system) continue
      if (await trusted(note)) passed.push(note)
      else skipped.note(String(note.id), `gitlab: ${id}: comment ${note.id} skipped: its author is not a Reporter or above in ${path}`)
    }
    return passed
  }

  /** The ids of the human notes whose authors `trustedNotes` would skip. */
  async function outsiderNotes(path: string, notes: GitlabNote[]): Promise<Set<number>> {
    const trusted = noteTrust(path)
    const outsiders = new Set<number>()
    for (const note of notes) if (!note.system && !(await trusted(note))) outsiders.add(note.id)
    return outsiders
  }

  async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const answer = await (await api.request('/api/graphql', 'POST', { query, variables })).json() as { data?: T; errors?: { message: string }[] }
    if (answer.errors?.length) throw new GitlabGraphqlError(answer.errors.map((error) => error.message).join('; '))
    return answer.data as T
  }

  /** Whether the project has any time report; a server that does not tell counts as having some. */
  async function hasTimelogs(path: string): Promise<boolean> {
    try {
      const { project } = await graphql<{ project: { timelogs: { nodes: unknown[] } | null } | null }>('query($path: ID!) { project(fullPath: $path) { timelogs(first: 1) { nodes { spentAt } } } }', { path })
      return project?.timelogs == null || project.timelogs.nodes.length > 0
    } catch (error) {
      if (error instanceof GitlabGraphqlError || error instanceof TrackerNotFound) return true
      throw error
    }
  }

  const source: TaskSource = {
    async chainTasks(project, open) {
      const path = pathOf(project)
      const states = GITLAB_STATUSES.filter(open).map((status) => status.category === 'ToDo' ? 'opened' : 'closed')
      if (states.length === 0) return { tasks: [], statuses: GITLAB_STATUSES.map((status) => status.name) }
      const selected = await api.collect<GitlabIssue>(`${projectBase(path)}/issues?state=${states.length === 2 ? 'all' : states[0]}&scope=all`)
      const issues = selected.filter((issue) => open(gitlabStatus(issue.state)))
      const milestones = [...new Set(issues.flatMap((issue) => issue.milestone === null ? [] : [issue.milestone.title]))]
      if (states.length === 1) {
        for (const title of milestones) {
          const others = await api.collect<GitlabIssue>(`${projectBase(path)}/issues?state=${states[0] === 'opened' ? 'closed' : 'opened'}&milestone=${encodeURIComponent(title)}&scope=all`)
          issues.push(...others.filter((issue) => !open(gitlabStatus(issue.state))))
        }
      }
      const unique = [...new Map(issues.map((issue) => [issue.id, issue])).values()]
      const tasks = await markOutsiders(await convertedMany(unique, path, (issue) => open(gitlabStatus(issue.state))), unique, path)
      return { tasks, statuses: GITLAB_STATUSES.map((status) => status.name) }
    },

    async tasks(ids) {
      const issues = await limitedMap(ids, async (id) => {
        const parsed = parseTaskId(id)
        if (parsed === null || projects.pathOfKey(parsed.project) === undefined) return null
        try { return { issue: await rawIssue(id), path: addressOf(id).path } } catch (error) {
          if (error instanceof TrackerNotFound) return null
          throw error
        }
      })
      const groups = new Map<string, GitlabIssue[]>()
      for (const row of issues) {
        if (row === null) continue
        const group = groups.get(row.path) ?? []
        group.push(row.issue)
        groups.set(row.path, group)
      }
      const tasks: TrackerTask[] = []
      for (const [path, group] of groups) tasks.push(...await convertedMany(group, path, (issue) => issue.state === 'opened' || issue.milestone?.state === 'active'))
      const byId = new Map(tasks.map((task) => [task.id, task]))
      return ids.flatMap((id) => byId.has(id) ? [byId.get(id)!] : [])
    },

    // One page of `search`; a named number by its own request beside it, since `search` does not match a number. The
    // relations are not read: the search bar shows the title, the status and the milestone.
    async search(project, text, limit, descriptions = false, among) {
      const path = pathOf(project)
      const key = projects.keyOf(project)
      const number = numberIn(text, key)
      // Among given tasks: a full page of the open issues.
      const size = among ? 100 : limit
      const query = new URLSearchParams({ search: text.trim(), in: descriptions ? 'title,description' : 'title', scope: 'all', state: among ? 'opened' : 'all', order_by: 'updated_at', per_page: String(Math.min(100, Math.max(1, size))) })
      const [found, named] = await Promise.all([
        api.rest<GitlabIssue[]>(`${projectBase(path)}/issues?${query}`),
        number === null ? null : api.rest<GitlabIssue>(`${projectBase(path)}/issues/${number}`).catch((error: unknown) => {
          if (error instanceof TrackerNotFound) return null
          throw error
        }),
      ])
      const issues = [...(named === null ? [] : [named]), ...found.filter((issue) => issue.iid !== named?.iid)].slice(0, size)
      const tasks = await convertedMany(issues, path, () => false)
      return tasks.map((task, index) => (descriptions ? { ...task, description: issues[index]!.description ?? '' } : task))
    },

    async brief(id) {
      const issue = await rawIssue(id)
      const outsider = await outsiderIssue(issue, authorTrust(addressOf(id).path))
      return { title: issue.title, description: issue.description ?? '', ...(outsider ? { outsider: issue.author?.username ?? '' } : {}) }
    },

    async complete(id) {
      if ((await rawIssue(id)).state === 'closed') return false
      await api.rest(addressOf(id).base, 'PUT', { state_event: 'close' })
      return true
    },

    closingRef(id) {
      const parsed = parseTaskId(id)
      const path = parsed === null ? undefined : projects.pathOfKey(parsed.project)
      return path === undefined ? null : `${settings.web}/${path}/-/issues/${parsed!.number}`
    },

    async children(id) {
      const { path, iid } = addressOf(id)
      const { children } = await hierarchy.read(path, iid)
      const tasks: TrackerTask[] = []
      for (const child of children) {
        const childId = projects.idOf(child)
        if (parseTaskId(childId) === null) continue
        tasks.push(await converted(await rawIssue(childId), addressOf(childId).path))
      }
      return tasks
    },

    async card(id) {
      const issue = await rawIssue(id)
      const { path, iid } = addressOf(id)
      const links = await linksOf(path, iid)
      const notes = await notesOf(id)
      const tree = await hierarchy.read(path, iid)
      // A child's own issue only for its milestone: the links and hierarchy `children` reads are not shown here.
      const childIds = tree.children.map((child) => projects.idOf(child)).filter((childId) => parseTaskId(childId) !== null)
      const subtasks = (await limitedMap(childIds, async (childId) => toTrackerTask(await rawIssue(childId), [], projects))).map(subtaskRef)
      const card = { ...toCard(issue, links, notes, projects, tree, await outsiderNotes(path, notes)), subtasks }
      return (await outsiderIssue(issue, authorTrust(path))) ? { ...card, outsider: true, author: issue.author?.username ?? null } : card
    },

    async file(id, file) {
      const issue = await rawIssue(id)
      const card = toCard(issue, [], await notesOf(id), projects)
      if (!card.attachments.some((attachment) => attachment.file === file)) return null
      let response: Response
      try {
        response = await api.request(`/api/v4${projectBase(addressOf(id).path)}/uploads/${file}`)
      } catch (error) {
        if (error instanceof TrackerNotFound) return null
        throw error
      }
      if (response.body === null) return null
      const size = Number.parseInt(response.headers.get('content-length') ?? '', 10)
      return { type: uploadType(file, response.headers.get('content-type') ?? ''), size: Number.isNaN(size) ? null : size, body: response.body }
    },

    async comment(id, body) {
      return String((await api.rest<{ id: number }>(`${addressOf(id).base}/notes`, 'POST', { body })).id)
    },

    async commentsAfter(id, after) {
      const notes = await notesOf(id)
      const anchor = notes.findIndex((note) => String(note.id) === after)
      if (anchor < 0) return []
      const trusted = await trustedNotes(id, notes.slice(anchor + 1))
      const issue = trusted.some((note) => note.body.includes('/uploads/')) ? await rawIssue(id) : null
      const uploads = new GitlabUploads(settings.web, `${settings.web}/${addressOf(id).path}`, issue?.project_id)
      return trusted.map((note) => ({ id: String(note.id), body: note.body, files: uploads.files(note.body).map(({ file, name }) => ({ file, name })) }))
    },

    async create(task) {
      const path = pathOf(task.project)
      const labels = await labelsOf(path)
      const priority = task.priority === 'none' ? undefined : labels.find((label) => gitlabPriority([label.name]) === task.priority)?.name
      const like = task.milestoneOf === null ? null : parseTaskId(task.milestoneOf)
      const milestone = like !== null && projects.pathOfKey(like.project) === path ? (await rawIssue(task.milestoneOf!)).milestone : null
      const issue = await api.rest<GitlabIssue>(`${projectBase(path)}/issues`, 'POST', {
        title: task.title, description: task.description,
        ...(priority === undefined ? {} : { labels: [priority] }), ...(milestone === null ? {} : { milestone_id: milestone.id }),
      })
      return `${projects.keyOf(task.project)}-${issue.iid}`
    },

    async setMilestone(id, milestoneOf) {
      if (parseTaskId(id)?.project !== parseTaskId(milestoneOf)?.project) return false
      if ((await rawIssue(id)).milestone !== null) return false
      const milestone = (await rawIssue(milestoneOf)).milestone
      if (milestone === null) return false
      await api.rest(addressOf(id).base, 'PUT', { milestone_id: milestone.id })
      return true
    },

    async milestones(id) {
      const own = (await rawIssue(id)).milestone
      const active = await milestonesOf(addressOf(id).path)
      const choices = [...new Map([...active, ...(own === null ? [] : [own])].map((milestone) => [milestone.id, milestone])).values()]
      return { current: own === null ? null : String(own.id), choices: choices.map((milestone) => ({ id: String(milestone.id), label: milestone.title, targetDate: milestone.due_date === null ? null : Date.parse(milestone.due_date) })) }
    },

    async moveMilestone(id, milestone) {
      if (milestone !== null && !/^[1-9]\d*$/.test(milestone)) throw new Error('gitlab: invalid milestone id')
      await api.rest(addressOf(id).base, 'PUT', { milestone_id: milestone === null ? 0 : Number(milestone) })
    },

    async milestoneTasks(project, milestone) {
      const path = pathOf(project)
      const found = (await api.collect<GitlabMilestone>(`${projectBase(path)}/milestones?include_ancestors=true&search=${encodeURIComponent(milestone)}`)).find((each) => each.title === milestone)
      if (found === undefined) return []
      const issues = await api.collect<GitlabIssue>(`${projectBase(path)}/issues?state=all&milestone=${encodeURIComponent(found.title)}&scope=all`)
      const tasks = []
      for (const task of await convertedMany(issues, path)) {
        const notes = await trustedNotes(task.id, await notesOf(task.id))
        tasks.push({ ...task, lastComment: notes.at(-1)?.body ?? null })
      }
      return tasks
    },

    async vocabulary(project) {
      const path = pathOf(project)
      const labels = await labelsOf(path)
      return { statuses: [...GITLAB_STATUSES], labels: labels.map((label) => label.name), ...meaningsOf(labels), milestones: (await milestonesOf(path)).map((milestone) => milestone.title) }
    },

    async relabel(id, change) {
      const { path, base } = addressOf(id)
      const issue = await rawIssue(id)
      const selected = await resolveLabels(issue.labels.map((name) => ({ name })), change, await labelsOf(path),
        (name) => api.rest<{ name: string }>(`${projectBase(path)}/labels`, 'POST', { name, color: '#808080' }))
      const saved = await api.rest<GitlabIssue>(base, 'PUT', { labels: selected.map((label) => label.name).join(',') })
      return saved.labels
    },

    async isPublic(project) {
      return (await api.rest<{ visibility: string }>(projectBase(pathOf(project)))).visibility === 'public'
    },

    // A 403: the token's user may not log time in the project (below Reporter, or time tracking off by its features).
    async logTime(id, entry) {
      try {
        await api.rest(`${addressOf(id).base}/add_spent_time`, 'POST', { duration: `${entryMinutes(entry.hours)}m`, summary: entry.summary })
        return true
      } catch (error) {
        if (error instanceof GitlabHttpError && error.status === 403) return false
        throw error
      }
    },

    async importSource(project) {
      const base = projectBase(pathOf(project))
      const [found, timeReports] = await Promise.all([
        api.rest<{ id: number; path_with_namespace: string; namespace: { kind: string; path: string; full_path: string } }>(base),
        hasTimelogs(pathOf(project)),
      ])
      const path = found.path_with_namespace
      return gitlabImport({
        projects,
        project: { id: found.id, path, namespace: found.namespace.full_path },
        viewer: viewer.username,
        user: found.namespace.kind === 'user' ? found.namespace.path : null,
        timeReports,
        issues: () => api.collect<GitlabIssue>(`${base}/issues?state=all&scope=all&order_by=created_at&sort=asc`),
        relations: (iids) => batch.read(path, iids),
        milestones: () => api.collect<GitlabMilestone>(`${base}/milestones`),
        discussions: (iid) => api.collect<GitlabDiscussion>(`${base}/issues/${iid}/discussions`),
        events: <T>(iid: number, kind: string) => api.collect<T>(`${base}/issues/${iid}/resource_${kind}_events`),
        download: (file) => api.download(`${base}/uploads/${file}`),
      })
    },

    close: async () => {},
  }
  source.editor = gitlabEditor({
    rest: (path, method, body) => api.rest(path, method, body),
    graphql,
    projects,
    list: async (project) => {
      const path = pathOf(project)
      const issues = await api.collect<GitlabIssue>(`${projectBase(path)}/issues?state=all&scope=all`)
      return markOutsiders(await convertedMany(issues, path), issues, path, false)
    },
    parentOf: async (path, iid) => (await hierarchy.read(path, iid)).parent,
    labelsOf,
    milestonesOf,
    linksOf,
    relabel: (id, change) => source.relabel!(id, change),
    comment: (id, body) => source.comment!(id, body),
    async upload(path, file) {
      const form = new FormData()
      form.append('file', new Blob([Buffer.from(file.bytes)], { type: file.type }), file.name)
      return api.rest<{ markdown: string }>(`${projectBase(path)}/uploads`, 'POST', form)
    },
  })
  source.editor.describeLabels = async (project, meanings) => {
    const path = pathOf(project)
    // A label of a group is changed in the group, for every project of it: it stays as it is.
    const own = (await labelsOf(path)).filter((label) => label.is_project_label === true)
    for (const { label, description } of undescribed(own, meanings)) await api.rest(`${projectBase(path)}/labels/${label.id}`, 'PUT', { description })
  }
  return source
}
