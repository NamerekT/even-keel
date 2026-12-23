import { Skipped } from '../github/trust.js'
import { RepoMap, type Repo } from '../github/model.js'
import { limitedMap } from '../gitlab/batch.js'
import { uploadType } from '../gitlab/uploads.js'
import { meaningsOf, resolveLabels, undescribed } from '../tracker/labels.js'
import { numberIn, parseTaskId, type TrackerTask } from '../tracker/model.js'
import { TrackerNotFound, type TaskSource, type TrackerPlace } from '../tracker/source.js'
import { ForgejoApi, ForgejoHttpError, ForgejoScopeError } from './api.js'
import { forgejoEditor } from './editor.js'
import { forgejoImport } from './import.js'
import {
  FORGEJO_STATUSES, attachmentsOf, forgejoPriority, forgejoStatus, forgejoTextEdit, labelNames, toCard, toTrackerTask,
  type ForgejoComment, type ForgejoIssue, type ForgejoLabel, type ForgejoMilestone, type ForgejoTimelineEvent,
} from './model.js'
import { forgejoTrust } from './trust.js'

export interface ForgejoSettings {
  web: string
  token: string
  projects: Readonly<Record<string, TrackerPlace>>
}

/**
 * Forgejo Issues over the Gitea API (BTN-476), so Gitea and Codeberg too. An open issue is `ToDo`, a closed one `Won`;
 * blockers are the native dependencies, which a repository may turn off: the blocked-by route then answers 404 and the chain
 * goes by milestones and priority alone. No subtasks, no estimate, no backlog status: entry is by label.
 */
export async function connectForgejo(settings: ForgejoSettings, timeoutMs: number, fetchImpl: typeof fetch = fetch, log: (line: string) => void = console.log): Promise<TaskSource> {
  const api = new ForgejoApi(settings.web, settings.token, timeoutMs, fetchImpl)
  const repos = new RepoMap(settings.projects)
  const skipped = new Skipped(log)
  const viewer = (await api.rest<{ login: string }>('/user')).login

  const repoOf = (project: string): Repo => {
    const repo = repos.repoOf(project)
    if (repo === undefined) throw new Error(`forgejo: project ${project} has no Forgejo repository`)
    return repo
  }
  const repoBase = (repo: Repo) => `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`
  const addressOf = (id: string) => {
    const parsed = parseTaskId(id)
    const repo = parsed === null ? undefined : repos.repoOfKey(parsed.project)
    if (parsed === null || repo === undefined) throw new Error(`forgejo: unknown task ${id}`)
    return { repo, number: parsed.number, base: `${repoBase(repo)}/issues/${parsed.number}` }
  }
  const rawIssue = async (id: string): Promise<ForgejoIssue> => {
    const issue = await api.rest<ForgejoIssue>(addressOf(id).base)
    if (issue.pull_request != null) throw new TrackerNotFound(`forgejo: ${id} is a pull request, not an issue`)
    return issue
  }
  const issuesOf = async (repo: Repo, query: string) =>
    (await api.collect<ForgejoIssue>(`${repoBase(repo)}/issues?type=issues&${query}`)).filter((issue) => issue.pull_request == null)
  const commentsOf = (id: string) => api.rest<ForgejoComment[] | null>(`${addressOf(id).base}/comments`).then((rows) => rows ?? [])
  const labelsOf = async (repo: Repo): Promise<ForgejoLabel[]> => {
    const own = await api.collect<ForgejoLabel>(`${repoBase(repo)}/labels`)
    // An organization's labels go on its repositories' issues too; a user's repository has none such (404).
    const org = await api.collect<ForgejoLabel>(`/orgs/${encodeURIComponent(repo.owner)}/labels`).catch(async (error: unknown) => {
      if (error instanceof TrackerNotFound) return []
      if (error instanceof ForgejoScopeError && !(await ownedByOrganization(repo))) return []
      throw error
    })
    return [...own, ...org]
  }
  /**
   * Forgejo refuses a token without `read:organization` on `/orgs/…` before it looks whether the owner is an
   * organization (BTN-820). A repository's `/teams` needs only the repository's scope and answers 405 for a user's one.
   */
  const ownedByOrganization = async (repo: Repo): Promise<boolean> => {
    try {
      await (await api.request(`${repoBase(repo)}/teams`)).body?.cancel()
      return true
    } catch (error) {
      if (error instanceof ForgejoHttpError && error.status === 405) return false
      return true
    }
  }
  /** Whether anyone tracked time in the repository; time tracking off answers 400. */
  const hasTimes = async (repo: Repo): Promise<boolean> => {
    try {
      return ((await api.rest<unknown[] | null>(`${repoBase(repo)}/times?limit=1&page=1`)) ?? []).length > 0
    } catch (error) {
      if (error instanceof TrackerNotFound || (error instanceof ForgejoHttpError && error.status < 500)) return false
      throw error
    }
  }
  const openMilestones = (repo: Repo) => api.collect<ForgejoMilestone>(`${repoBase(repo)}/milestones?state=open`)
  const trustIn = (repo: Repo) => forgejoTrust(api, repo.owner, repo.name, viewer)

  /** The issues that block one; `null` — the repository has dependencies turned off. */
  const dependenciesOf = async (base: string, which: 'dependencies' | 'blocks'): Promise<ForgejoIssue[] | null> => {
    try {
      return await api.collect<ForgejoIssue>(`${base}/${which}`)
    } catch (error) {
      if (error instanceof TrackerNotFound) return null
      throw error
    }
  }

  /** An open issue an outsider opened (BTN-1123); one read without its author is nobody's. */
  const outsiderIssue = async (issue: ForgejoIssue, trust: ReturnType<typeof trustIn>) =>
    issue.state === 'open' && issue.user !== undefined && !(await trust(issue.user?.login))

  /**
   * Open issues with their blockers, closed ones without: a closed task orders nothing. With `trust`, outsiders' issues
   * are marked, with their renames after the timeline (BTN-1124) unless `edits` is off (the tasks tools' list, BTN-1125).
   */
  async function converted(repo: Repo, issues: ForgejoIssue[], trust?: ReturnType<typeof trustIn>, edits = true): Promise<TrackerTask[]> {
    let off = false
    return limitedMap(issues, async (issue) => {
      const base = `${repoBase(repo)}/issues/${issue.number}`
      const blockers = issue.state === 'open' && !off ? await dependenciesOf(base, 'dependencies') : []
      if (blockers === null) off = true
      const task = toTrackerTask(issue, blockers ?? [], repos)
      if (trust === undefined || !(await outsiderIssue(issue, trust))) return task
      if (!edits) return { ...task, outsider: true as const }
      const edited = forgejoTextEdit(issue, await api.timeline<ForgejoTimelineEvent>(`${base}/timeline`))
      return edited === undefined ? { ...task, outsider: true as const } : { ...task, outsider: true as const, edited }
    })
  }

  async function trusted(id: string, comments: ForgejoComment[]): Promise<ForgejoComment[]> {
    const { repo } = addressOf(id)
    const trust = trustIn(repo)
    const passed: ForgejoComment[] = []
    for (const comment of comments) {
      if (await trust(comment.user?.login)) {
        passed.push(comment)
        continue
      }
      const author = comment.user?.login ?? 'a deleted account'
      skipped.note(String(comment.id), `forgejo: ${id}: the comment ${comment.id} of ${author} is skipped: its author is not a collaborator of ${repo.owner}/${repo.name}`)
    }
    return passed
  }

  const source: TaskSource = {
    async chainTasks(project, open) {
      const repo = repoOf(project)
      const statuses = FORGEJO_STATUSES.map((status) => status.name)
      const states = FORGEJO_STATUSES.filter(open).map((status) => (status.category === 'ToDo' ? 'open' : 'closed'))
      if (states.length === 0) return { tasks: [], statuses }
      const issues = (await issuesOf(repo, `state=${states.length === 2 ? 'all' : states[0]}`)).filter((issue) => open(forgejoStatus(issue.state)))
      if (states.length === 1) {
        const milestones = [...new Set(issues.flatMap((issue) => (issue.milestone === null ? [] : [issue.milestone.id])))]
        for (const milestone of milestones) {
          const others = await issuesOf(repo, `state=${states[0] === 'open' ? 'closed' : 'open'}&milestones=${milestone}`)
          issues.push(...others.filter((issue) => !open(forgejoStatus(issue.state))))
        }
      }
      return { tasks: await converted(repo, [...new Map(issues.map((issue) => [issue.number, issue])).values()], trustIn(repo)), statuses }
    },

    async tasks(ids) {
      const found = await limitedMap(ids, async (id) => {
        const parsed = parseTaskId(id)
        if (parsed === null || repos.repoOfKey(parsed.project) === undefined) return null
        try {
          const issue = await rawIssue(id)
          const blockers = issue.state === 'open' ? await dependenciesOf(addressOf(id).base, 'dependencies') : []
          return toTrackerTask(issue, blockers ?? [], repos)
        } catch (error) {
          if (error instanceof TrackerNotFound) return null
          throw error
        }
      })
      return found.flatMap((task) => (task === null ? [] : [task]))
    },

    // `q` matches the title, the body and the comments at once: without `descriptions` the answer is kept to the titles
    // here. A named number goes by its own request beside it. No blockers: the search bar shows none.
    async search(project, text, limit, descriptions = false, among) {
      const repo = repoOf(project)
      const needle = text.trim()
      const number = numberIn(needle, repos.projectKey(project))
      // Among given tasks: the whole page of the open issues.
      const size = among ? 50 : limit
      const [found, named] = await Promise.all([
        api.rest<ForgejoIssue[] | null>(`${repoBase(repo)}/issues?type=issues&state=${among ? 'open' : 'all'}&q=${encodeURIComponent(needle)}&limit=50&page=1`),
        number === null ? null : rawIssue(`${repos.projectKey(project)}-${number}`).catch((error: unknown) => {
          if (error instanceof TrackerNotFound) return null
          throw error
        }),
      ])
      const lower = needle.toLocaleLowerCase()
      const matched = (found ?? []).filter((issue) => issue.pull_request == null && issue.number !== named?.number && (descriptions || issue.title.toLocaleLowerCase().includes(lower)))
      return [...(named === null ? [] : [named]), ...matched].slice(0, size).map((issue) => ({
        ...toTrackerTask(issue, [], repos),
        ...(descriptions && { description: issue.body ?? '' }),
      }))
    },

    async brief(id) {
      const issue = await rawIssue(id)
      const outsider = await outsiderIssue(issue, trustIn(addressOf(id).repo))
      return { title: issue.title, description: issue.body ?? '', ...(outsider ? { outsider: issue.user?.login ?? '' } : {}) }
    },

    async complete(id) {
      if ((await rawIssue(id)).state === 'closed') return false
      await api.rest(addressOf(id).base, 'PATCH', { state: 'closed' })
      return true
    },

    async card(id) {
      const issue = await rawIssue(id)
      const { base } = addressOf(id)
      const [blockedBy, comments] = await Promise.all([dependenciesOf(base, 'dependencies'), commentsOf(id)])
      const blocks = blockedBy === null ? [] : await dependenciesOf(base, 'blocks')
      const trust = trustIn(addressOf(id).repo)
      const outsiders = new Set<number>()
      for (const comment of comments) if (!(await trust(comment.user?.login))) outsiders.add(comment.id)
      const card = toCard(issue, blockedBy ?? [], blocks ?? [], comments, repos, outsiders)
      return (await outsiderIssue(issue, trust)) ? { ...card, outsider: true, author: issue.user?.login ?? null } : card
    },

    async file(id, file) {
      const [issue, comments] = await Promise.all([rawIssue(id), commentsOf(id)])
      const asset = attachmentsOf(issue, comments).find((each) => each.file === file)
      if (asset === undefined) return null
      const response = await api.attachment(asset.file)
      if (response === null) return null
      return { type: uploadType(asset.name, response.headers.get('content-type') ?? ''), size: asset.size, body: response.body! }
    },

    async comment(id, body) {
      return String((await api.rest<{ id: number }>(`${addressOf(id).base}/comments`, 'POST', { body })).id)
    },

    async commentsAfter(id, after) {
      const comments = await commentsOf(id)
      const anchor = comments.findIndex((comment) => String(comment.id) === after)
      if (anchor < 0) return []
      return (await trusted(id, comments.slice(anchor + 1))).map((comment) => ({ id: String(comment.id), body: comment.body, files: [] }))
    },

    // An open issue is the ready status; the priority goes on as a label only when the repository has one of that level.
    async create(task) {
      const repo = repoOf(task.project)
      const key = repos.projectKey(task.project)!
      const labels = task.priority === 'none' ? [] : await labelsOf(repo)
      const priority = labels.find((label) => forgejoPriority([label.name]) === task.priority)
      const like = task.milestoneOf === null ? null : parseTaskId(task.milestoneOf)
      const milestone = like !== null && like.project === key ? (await rawIssue(task.milestoneOf!)).milestone : null
      const issue = await api.rest<ForgejoIssue>(`${repoBase(repo)}/issues`, 'POST', {
        title: task.title,
        body: task.description,
        ...(priority === undefined ? {} : { labels: [priority.id] }),
        ...(milestone === null ? {} : { milestone: milestone.id }),
      })
      return `${key}-${issue.number}`
    },

    // A milestone belongs to a repository: a task of another project gives none.
    async setMilestone(id, milestoneOf) {
      if (parseTaskId(id)?.project !== parseTaskId(milestoneOf)?.project) return false
      if ((await rawIssue(id)).milestone !== null) return false
      const milestone = (await rawIssue(milestoneOf)).milestone
      if (milestone === null) return false
      await api.rest(addressOf(id).base, 'PATCH', { milestone: milestone.id })
      return true
    },

    async milestones(id) {
      const own = (await rawIssue(id)).milestone
      const open = await openMilestones(addressOf(id).repo)
      const choices = [...new Map([...open, ...(own === null ? [] : [own])].map((milestone) => [milestone.id, milestone])).values()]
      return {
        current: own === null ? null : String(own.id),
        choices: choices.map((milestone) => ({ id: String(milestone.id), label: milestone.title, targetDate: milestone.due_on === null ? null : Date.parse(milestone.due_on) })),
      }
    },

    // Forgejo takes milestone 0 for none.
    async moveMilestone(id, milestone) {
      if (milestone !== null && !/^[1-9]\d*$/.test(milestone)) throw new Error('forgejo: invalid milestone id')
      await api.rest(addressOf(id).base, 'PATCH', { milestone: milestone === null ? 0 : Number(milestone) })
    },

    async milestoneTasks(project, milestone) {
      const repo = repoOf(project)
      const found = (await api.collect<ForgejoMilestone>(`${repoBase(repo)}/milestones?state=all&name=${encodeURIComponent(milestone)}`)).find((each) => each.title === milestone)
      if (found === undefined) return []
      const issues = await issuesOf(repo, `state=all&milestones=${found.id}`)
      const tasks = []
      for (const task of await converted(repo, issues)) {
        const comments = await trusted(task.id, await commentsOf(task.id))
        tasks.push({ ...task, lastComment: comments.at(-1)?.body ?? null })
      }
      return tasks
    },

    async vocabulary(project) {
      const repo = repoOf(project)
      const [labels, milestones] = await Promise.all([labelsOf(repo), openMilestones(repo)])
      return { statuses: [...FORGEJO_STATUSES], labels: [...new Set(labels.map((label) => label.name))], ...meaningsOf(labels), milestones: milestones.map((each) => each.title) }
    },

    async relabel(id, change) {
      const { repo, base } = addressOf(id)
      const issue = await rawIssue(id)
      const selected = await resolveLabels(issue.labels ?? [], change, await labelsOf(repo), (name) =>
        api.rest<ForgejoLabel>(`${repoBase(repo)}/labels`, 'POST', { name, color: '#808080' }),
      )
      const saved = await api.rest<ForgejoLabel[] | null>(`${base}/labels`, 'PUT', { labels: selected.map((label) => label.id) })
      return labelNames({ labels: saved })
    },

    // An internal repository is open to every account of the server, and anyone may sign up on Codeberg: only a private one is closed.
    async isPublic(project) {
      return !(await api.rest<{ private: boolean }>(repoBase(repoOf(project)))).private
    },

    async importSource(project) {
      const repo = repoOf(project)
      const base = repoBase(repo)
      const [organization, timeReports] = await Promise.all([ownedByOrganization(repo), hasTimes(repo)])
      return forgejoImport({
        web: api.base.slice(0, -'/api/v1'.length),
        repo,
        repos,
        viewer,
        user: organization ? null : repo.owner,
        timeReports,
        issues: () => issuesOf(repo, 'state=all'),
        links: (number, which) => dependenciesOf(`${base}/issues/${number}`, which),
        comments: (number) => api.rest<ForgejoComment[] | null>(`${base}/issues/${number}/comments`).then((rows) => rows ?? []),
        timeline: (of, number) => api.timeline<ForgejoTimelineEvent>(`${repoBase(of)}/issues/${number}/timeline`),
        milestones: () => api.collect<ForgejoMilestone>(`${base}/milestones?state=all`),
        download: (uuid) => api.download(uuid),
      })
    },

    close: async () => {},
  }
  source.editor = forgejoEditor({
    rest: (path, method, body) => api.rest(path, method, body),
    repos,
    list: async (project) => {
      const repo = repoOf(project)
      return converted(repo, await issuesOf(repo, 'state=all'), trustIn(repo), false)
    },
    labelsOf,
    milestonesOf: openMilestones,
    blockersOf: (repo, number) => dependenciesOf(`${repoBase(repo)}/issues/${number}`, 'dependencies'),
    relabel: (id, change) => source.relabel!(id, change),
    comment: (id, body) => source.comment!(id, body),
    async upload(path, file) {
      const form = new FormData()
      form.append('attachment', new Blob([Buffer.from(file.bytes)], { type: file.type }), file.name)
      await api.rest(`${path}?name=${encodeURIComponent(file.name)}`, 'POST', form)
    },
  })
  source.editor.describeLabels = async (project, meanings) => {
    const base = repoBase(repoOf(project))
    // A label of the organization serves every repository of it: it stays as it is.
    const own = await api.collect<ForgejoLabel>(`${base}/labels`)
    for (const { label, description } of undescribed(own, meanings)) await api.rest(`${base}/labels/${label.id}`, 'PATCH', { description })
  }
  return source
}
