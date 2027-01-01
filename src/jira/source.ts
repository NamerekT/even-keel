import { sameName } from '../chain/rules.js'
import { changedLabels } from '../tracker/labels.js'
import { fail } from '../notice/notice.js'
import { commentsAfterId } from '../tracker/comments.js'
import { subtaskRef } from '../tracker/card.js'
import { fileGone, type ImportGone } from '../tracker/import.js'
import { entryMinutes, numberIn, parseTaskId, uniqueStatuses, type StatusCategory, type TaskStatus, type TrackerTask } from '../tracker/model.js'
import { TrackerNotFound, type TaskSource, type TrackerPlace } from '../tracker/source.js'
import { adfToMarkdown, markdownToAdf, type AdfNode } from './adf.js'
import { JiraApi, JiraHttpError, siteUrl } from './api.js'
import { jiraEditor, type JiraIssueType } from './editor.js'
import { jiraImport, type JiraLinkType } from './import.js'
import {
  BLOCKS,
  CARD_FIELDS,
  earliestVersion,
  hasChildIssues,
  IMPORT_FIELDS,
  jiraStatus,
  milestoneOf,
  priorityFor,
  TASK_FIELDS,
  toCard,
  toTrackerTask,
  type JiraAttachment,
  type JiraAuthor,
  type JiraComment,
  type JiraHistory,
  type JiraIssue,
  type JiraRef,
  type JiraStatus,
  type JiraVersion,
} from './model.js'

export interface JiraSettings {
  /** The profile's values: `JIRA_URL`, `JIRA_EMAIL`, `JIRA_TOKEN`. */
  values: Readonly<Record<string, string | undefined>>
  /** The place of each project by its id: the key is the Jira project's key. */
  projects: Readonly<Record<string, TrackerPlace>>
}

interface Transition {
  id: string
  name: string
  to: JiraStatus
}

interface Priority {
  id: string
  name: string
}

const PAGE = 100
/** Keys per `parent in (…)` query: a long JQL is refused. */
const PARENTS_CHUNK = 50

export async function connectJira(settings: JiraSettings, timeoutMs: number, fetchImpl: typeof fetch = fetch, log: (line: string) => void = console.log): Promise<TaskSource> {
  const { api, user: viewer } = await JiraApi.open(settings.values, timeoutMs, fetchImpl)

  const { issueLinkTypes } = await api.rest<{ issueLinkTypes: JiraLinkType[] }>('/issueLinkType')
  if (!issueLinkTypes.some((type) => sameName(type.name, BLOCKS))) throw fail('jira.blocksType', { types: issueLinkTypes.map((type) => type.name).join(', ') })

  let priorities: Promise<Priority[]> | null = null
  const prioritiesOf = () => {
    priorities ??= api.rest<{ values: Priority[] }>(`/priority/search?maxResults=${PAGE}`).then((page) => page.values).catch((error: unknown) => {
      priorities = null
      throw error
    })
    return priorities
  }
  const order = async () => (await prioritiesOf()).map((each) => each.name)

  const keyOf = (project: string): string => {
    const place = Object.hasOwn(settings.projects, project) ? settings.projects[project] : undefined
    if (place === undefined) throw new Error(`jira: project ${project} is not on this profile`)
    return place.key
  }
  const issuePath = (id: string): string => {
    if (parseTaskId(id) === null) throw new Error(`jira: ${id} is not a task id`)
    return `/issue/${id}`
  }

  async function search(jql: string, fields: readonly string[] = TASK_FIELDS): Promise<JiraIssue[]> {
    const issues: JiraIssue[] = []
    let nextPageToken: string | undefined
    do {
      const page: { issues: JiraIssue[]; nextPageToken?: string } = await api.rest('/search/jql', 'POST', { jql, fields, maxResults: PAGE, ...(nextPageToken === undefined ? {} : { nextPageToken }) })
      issues.push(...page.issues)
      nextPageToken = page.nextPageToken
    } while (nextPageToken !== undefined)
    return issues
  }

  /** Jira lists only sub-tasks on an issue: the children of an epic are the issues with it as their `parent`. */
  async function converted(issues: JiraIssue[], catalogs?: Map<string, Promise<JiraStatus[]>>): Promise<TrackerTask[]> {
    const names = await order()
    await resolveStatuses(issues, catalogs)
    const epics = issues.filter(hasChildIssues).map((issue) => issue.key)
    const children = new Map<string, number>()
    for (let at = 0; at < epics.length; at += PARENTS_CHUNK) {
      for (const child of await search(`parent in (${epics.slice(at, at + PARENTS_CHUNK).join(', ')})`, ['parent'])) {
        const parent = child.fields.parent?.key
        if (parent !== undefined) children.set(parent, (children.get(parent) ?? 0) + 1)
      }
    }
    return issues.map((issue) => toTrackerTask(issue, names, hasChildIssues(issue) ? (children.get(issue.key) ?? 0) : undefined))
  }

  async function statusesOf(key: string): Promise<JiraStatus[]> {
    const types = await api.rest<{ statuses: JiraStatus[] }[]>(`/project/${encodeURIComponent(key)}/statuses`)
    return [...new Map(types.flatMap((type) => type.statuses).map((status) => [status.id, status])).values()]
  }

  /** Issue responses omit untranslatedName; keep the display name and resolve the original by status id. */
  async function resolveStatuses(refs: readonly JiraRef[], catalogs = new Map<string, Promise<JiraStatus[]>>()): Promise<void> {
    for (const ref of refs) {
      const status = ref.fields.status
      if (status.untranslatedName != null) continue
      const key = parseTaskId(ref.key)!.project
      let catalog = catalogs.get(key)
      if (catalog === undefined) {
        catalog = statusesOf(key)
        catalogs.set(key, catalog)
      }
      const original = (await catalog).find((each) => each.id === status.id)
      status.untranslatedName = original?.untranslatedName ?? original?.name
    }
  }

  const versionsOf = (key: string) => api.rest<JiraVersion[]>(`/project/${encodeURIComponent(key)}/versions`)
  const componentsOf = (key: string) => api.rest<{ id: string; name: string }[]>(`/project/${encodeURIComponent(key)}/components`)
  const fixVersionOf = async (id: string) => earliestVersion((await issueOf(id, ['fixVersions'])).fields.fixVersions)
  const openVersions = (versions: JiraVersion[]) => versions.filter((version) => version.released !== true && version.archived !== true)
  const issueOf = (id: string, fields: readonly string[]) => api.rest<JiraIssue>(`${issuePath(id)}?fields=${fields.join(',')}`)
  const transitionsOf = async (id: string) => (await api.rest<{ transitions: Transition[] }>(`${issuePath(id)}/transitions`)).transitions
  const transition = (id: string, to: Transition) => api.rest(`${issuePath(id)}/transitions`, 'POST', { transition: { id: to.id } })
  const setVersions = (id: string, versions: string[]) => api.rest(issuePath(id), 'PUT', { fields: { fixVersions: versions.map((version) => ({ id: version })) } })

  async function commentsOf(id: string, newestFirst = false, limit = Number.POSITIVE_INFINITY): Promise<JiraComment[]> {
    const comments: JiraComment[] = []
    for (let startAt = 0; comments.length < limit; ) {
      const page = await api.rest<{ comments: JiraComment[]; total: number }>(`${issuePath(id)}/comment?orderBy=${newestFirst ? '-created' : 'created'}&startAt=${startAt}&maxResults=${Math.min(PAGE, limit)}`)
      comments.push(...page.comments)
      startAt += page.comments.length
      if (page.comments.length === 0 || startAt >= page.total) break
    }
    return comments
  }

  async function historyOf(id: string): Promise<JiraHistory[]> {
    const history: JiraHistory[] = []
    for (;;) {
      const page = await api.rest<{ values: JiraHistory[]; total: number }>(`${issuePath(id)}/changelog?startAt=${history.length}&maxResults=${PAGE}`)
      history.push(...page.values)
      if (page.values.length === 0 || history.length >= page.total) return history
    }
  }

  /** On the contract of `ImportFile.read`. */
  async function download(id: string): Promise<{ type: string; bytes: Uint8Array } | ImportGone> {
    try {
      const response = await api.request(`/rest/api/3/attachment/content/${encodeURIComponent(id)}?redirect=false`)
      return { type: response.headers.get('content-type') ?? '', bytes: new Uint8Array(await response.arrayBuffer()) }
    } catch (error) {
      if (error instanceof TrackerNotFound || (error instanceof JiraHttpError && fileGone(error.status))) return { gone: error.message }
      throw error
    }
  }

  /** Whether anyone logged work in the project; with time tracking off JQL refuses the field with a 400. */
  async function hasWorklogs(key: string): Promise<boolean> {
    try {
      return (await api.rest<{ issues: unknown[] }>('/search/jql', 'POST', { jql: `project = "${key}" AND timespent > 0`, fields: ['summary'], maxResults: 1 })).issues.length > 0
    } catch (error) {
      if (error instanceof JiraHttpError && error.status === 400) return false
      throw error
    }
  }

  /**
   * Through the workflow's first transition from one of `from` into `to`; `null` — the issue is in none of `from`, or, with
   * `wanted` null, its workflow has no such transition.
   */
  async function move(id: string, from: StatusCategory[], to: StatusCategory, wanted: string | null): Promise<TaskStatus | null> {
    const { fields } = await issueOf(id, ['status'])
    const catalogs = new Map<string, Promise<JiraStatus[]>>()
    await resolveStatuses([{ key: id, fields }], catalogs)
    if (!from.includes(jiraStatus(fields.status).category)) return null
    const transitions = await transitionsOf(id)
    await resolveStatuses(transitions.map((each) => ({ key: id, fields: { summary: '', status: each.to } })), catalogs)
    const found = transitions.find((each) => jiraStatus(each.to).category === to)
    if (found === undefined && wanted === null) return null
    if (found === undefined) throw new Error(`jira: ${id} has no transition from ${fields.status.name} to a ${wanted} status`)
    await transition(id, found)
    return jiraStatus(found.to)
  }

  const ready = (id: string) => move(id, ['UnStarted'], 'ToDo', 'ready')

  async function issueTypes(key: string): Promise<JiraIssueType[]> {
    const { issueTypes, values } = await api.rest<{ issueTypes?: JiraIssueType[]; values?: JiraIssueType[] }>(`/issue/createmeta/${encodeURIComponent(key)}/issuetypes`)
    return issueTypes ?? values ?? []
  }

  const source: TaskSource = {
    async chainTasks(project, open) {
      const key = keyOf(project)
      const statuses = await statusesOf(key)
      const where = (wanted: boolean) => statuses.filter((status) => open(jiraStatus(status)) === wanted).map((status) => status.id)
      const opened = where(true)
      const issues = opened.length === 0 ? [] : await search(`project = "${key}" AND status in (${opened.join(', ')}) ORDER BY key`)
      const versions = [...new Set(issues.flatMap((issue) => (issue.fields.fixVersions ?? []).map((version) => version.id)))]
      const closed = where(false)
      const others = versions.length === 0 || closed.length === 0 ? [] : await search(`project = "${key}" AND status in (${closed.join(', ')}) AND fixVersion in (${versions.join(', ')}) ORDER BY key`)
      return { tasks: await converted([...issues, ...others], new Map([[key, Promise.resolve(statuses)]])), statuses: [...new Set(statuses.map((status) => status.name))] }
    },

    async tasks(ids) {
      const keys = [...new Set(ids.filter((id) => parseTaskId(id) !== null))]
      const issues: JiraIssue[] = []
      for (let at = 0; at < keys.length; at += PAGE) {
        // An id Jira does not have is left out of `issues`, not a failure of the call (live: `issueErrors` stayed empty).
        const page = await api.rest<{ issues: JiraIssue[] }>('/issue/bulkfetch', 'POST', { issueIdsOrKeys: keys.slice(at, at + PAGE), fields: TASK_FIELDS })
        issues.push(...page.issues)
      }
      return converted(issues)
    },

    // `summary ~`, and `description ~` with the flag, not `text ~`: that one matches the comments too. A key goes by
    // bulkfetch beside it: JQL fails the whole query on a key Jira does not have.
    async search(project, text, limit, descriptions = false, among) {
      const key = keyOf(project)
      const number = numberIn(text, key)
      const words = JSON.stringify(text.replace(/["\\]/g, ' ').trim())
      const matched = descriptions ? `(summary ~ ${words} OR description ~ ${words})` : `summary ~ ${words}`
      // Not `key in (…)`: one key Jira no longer has would fail the whole query.
      const where = among ? `${matched} AND statusCategory != Done` : matched
      const size = among ? PAGE : limit
      const fields = descriptions ? [...TASK_FIELDS, 'description'] : TASK_FIELDS
      const [page, named] = await Promise.all([
        api.rest<{ issues: JiraIssue[] }>('/search/jql', 'POST', { jql: `project = "${key}" AND ${where} ORDER BY updated DESC`, fields, maxResults: Math.min(PAGE, Math.max(1, size)) }),
        number === null ? { issues: [] } : api.rest<{ issues: JiraIssue[] }>('/issue/bulkfetch', 'POST', { issueIdsOrKeys: [`${key}-${number}`], fields }),
      ])
      const issues = [...named.issues, ...page.issues.filter((issue) => !named.issues.some((each) => each.key === issue.key))].slice(0, size)
      const tasks = await converted(issues)
      return tasks.map((task, index) => (descriptions ? { ...task, description: adfToMarkdown(issues[index]!.fields.description) } : task))
    },

    async brief(id) {
      const { fields } = await issueOf(id, ['summary', 'description'])
      return { title: fields.summary, description: adfToMarkdown(fields.description) }
    },

    async complete(id, name) {
      const { fields } = await issueOf(id, ['status'])
      if (jiraStatus(fields.status).category === 'Won') return false
      const to = (await transitionsOf(id)).find((each) => each.to.statusCategory.key === 'done' && (name === undefined || sameName(each.to.name, name)))
      if (to === undefined && name !== undefined) throw new Error(`jira: ${id} has no transition from ${fields.status.name} to "${name}" of the Done category`)
      if (to === undefined) {
        log(`jira: ${id} is not closed: its workflow has no transition from ${fields.status.name} to a status of the Done category`)
        return false
      }
      await transition(id, to)
      return true
    },

    async moveTo(id, name) {
      const { fields } = await issueOf(id, ['status'])
      const catalogs = new Map<string, Promise<JiraStatus[]>>()
      await resolveStatuses([{ key: id, fields }], catalogs)
      if (sameName(fields.status.name, name)) return jiraStatus(fields.status)
      const to = (await transitionsOf(id)).find((each) => sameName(each.to.name, name))
      if (to === undefined) {
        log(`jira: ${id} stays in ${fields.status.name}: its workflow has no transition from it to "${name}"`)
        return null
      }
      await resolveStatuses([{ key: id, fields: { summary: '', status: to.to } }], catalogs)
      await transition(id, to)
      return jiraStatus(to.to)
    },

    async statuses() {
      return uniqueStatuses((await api.rest<JiraStatus[]>('/status')).map(jiraStatus))
    },

    async children(id) {
      issuePath(id)
      return converted(await search(`parent = ${id} ORDER BY key`))
    },

    async card(id) {
      const [issue, comments] = await Promise.all([issueOf(id, CARD_FIELDS), commentsOf(id)])
      const links = issue.fields.issuelinks ?? []
      await resolveStatuses([issue, ...[issue.fields.parent, ...links.flatMap((link) => [link.inwardIssue, link.outwardIssue])].filter((ref): ref is JiraRef => ref != null)])
      // An issue lists its sub-tasks; an epic's children are found only by a search.
      const parent = hasChildIssues(issue) || (issue.fields.subtasks?.length ?? 0) > 0
      const children = parent ? await source.children!(id) : []
      return { ...toCard(issue, comments, await order()), subtasks: children.map(subtaskRef) }
    },

    async file(id, file) {
      if (!/^\d+$/.test(file)) return null
      const { fields } = await issueOf(id, ['attachment'])
      const attachment = (fields.attachment ?? []).find((each) => each.id === file)
      if (attachment === undefined) return null
      let response: Response
      try {
        response = await api.request(`/rest/api/3/attachment/content/${file}?redirect=false`)
      } catch (error) {
        if (error instanceof TrackerNotFound) return null
        throw error
      }
      if (response.body === null) return null
      return { type: attachment.mimeType ?? response.headers.get('content-type') ?? '', size: attachment.size ?? null, body: response.body }
    },

    ready,
    // A board's backlog is often a view, not a status: without one only the required label goes.
    unready: (id) => move(id, ['ToDo', 'Active'], 'UnStarted', null),

    async relabel(id, change) {
      const issue = await issueOf(id, ['labels'])
      const labels = changedLabels(issue.fields.labels ?? [], change)
      await api.rest(issuePath(id), 'PUT', { fields: { labels } })
      return (await issueOf(id, ['labels'])).fields.labels ?? []
    },

    async comment(id, body) {
      const post = async (adf: AdfNode) => (await api.rest<{ id: string }>(`${issuePath(id)}/comment`, 'POST', { body: adf })).id
      const adf = markdownToAdf(body)
      try {
        return await post(adf)
      } catch (error) {
        // Jira's length limit may count a table's JSON: the same text with the table as lines is far smaller.
        if (!(error instanceof JiraHttpError && error.status === 400 && adf.content!.some((node) => node.type === 'table'))) throw error
        return post(markdownToAdf(body, { tables: false }))
      }
    },

    async commentsAfter(id, after) {
      const comments = await commentsOf(id)
      const later = commentsAfterId(comments, after)
      const hasMedia = later.some((comment) => JSON.stringify(comment.body ?? {}).includes('"media'))
      const attachments: JiraAttachment[] = hasMedia ? ((await issueOf(id, ['attachment'])).fields.attachment ?? []) : []
      // A session gets a comment's files downloaded, so its text names them and links nowhere.
      return later.map((comment) => {
        const files = new Map<string, string>()
        const body = adfToMarkdown(comment.body, ({ alt }) => {
          const found = attachments.find((each) => each.filename === alt)
          if (found !== undefined) files.set(found.id, found.filename)
          return null
        })
        return { id: comment.id, body, files: [...files].map(([file, name]) => ({ name, file })) }
      })
    },

    // A new issue goes in at the workflow's first status; one that starts in the backlog is moved to the first ready one.
    async create(task) {
      const key = keyOf(task.project)
      const types = (await issueTypes(key)).filter((type) => type.subtask !== true && type.hierarchyLevel === 0)
      const type = types.find((each) => sameName(each.untranslatedName ?? each.name, 'Task')) ?? types[0]
      if (type === undefined) throw new Error(`jira: project ${key} has no issue type to create a task with`)
      const priority = priorityFor(task.priority, await prioritiesOf())
      const like = task.milestoneOf !== null && parseTaskId(task.milestoneOf)?.project === key ? await fixVersionOf(task.milestoneOf) : null
      const fields = {
        project: { key },
        issuetype: { id: type.id },
        summary: task.title,
        description: markdownToAdf(task.description),
        ...(priority === undefined ? {} : { priority: { id: priority.id } }),
        ...(like === null ? {} : { fixVersions: [{ id: like.id }] }),
      }
      const created = await api.rest<{ key: string }>('/issue', 'POST', { fields })
      await ready(created.key)
      return created.key
    },

    // A version belongs to a project: a task of another project is left alone.
    async setMilestone(id, milestoneOf) {
      if (parseTaskId(id)?.project !== parseTaskId(milestoneOf)?.project) return false
      if ((await issueOf(id, ['fixVersions'])).fields.fixVersions?.length) return false
      const version = await fixVersionOf(milestoneOf)
      if (version === null) return false
      await setVersions(id, [version.id])
      return true
    },

    async milestones(id) {
      const own = await fixVersionOf(id)
      const choices = openVersions(await versionsOf(parseTaskId(id)!.project))
      if (own !== null && !choices.some((each) => each.id === own.id)) choices.push(own)
      return {
        current: own?.id ?? null,
        choices: choices.map((version) => ({ id: version.id, ...milestoneOf(version)! })),
      }
    },

    // Jira lets an issue be in several versions; a pick on the card leaves it in the one picked.
    async moveMilestone(id, milestone) {
      if (milestone !== null && !/^\d+$/.test(milestone)) throw new Error('jira: invalid version id')
      await setVersions(id, milestone === null ? [] : [milestone])
    },

    async milestoneTasks(project, milestone) {
      const key = keyOf(project)
      const version = (await versionsOf(key)).find((each) => each.name === milestone)
      if (version === undefined) return []
      const tasks = await converted(await search(`project = "${key}" AND fixVersion = ${version.id} ORDER BY key`))
      const result = []
      for (const task of tasks) {
        const [last] = await commentsOf(task.id, true, 1)
        result.push({ ...task, lastComment: last === undefined ? null : adfToMarkdown(last.body) })
      }
      return result
    },

    async vocabulary(project) {
      const key = keyOf(project)
      const statuses = await statusesOf(key)
      const labels: string[] = []
      for (let startAt = 0; ; ) {
        const page = await api.rest<{ values: string[]; isLast?: boolean }>(`/label?startAt=${startAt}&maxResults=1000`)
        labels.push(...page.values)
        startAt += page.values.length
        if (page.isLast !== false || page.values.length === 0) break
      }
      return {
        statuses: [...new Map(statuses.map((status) => [status.name, jiraStatus(status)])).values()],
        labels,
        milestones: openVersions(await versionsOf(key)).map((version) => version.name),
        components: (await componentsOf(key)).map((component) => component.name),
      }
    },

    // A refusal of the project — no "Work on issues", tracking off on the site — is a 403, or a 400 naming no field of
    // the request: Jira words it in the account's language (EKR-91), so the text is never matched. A 400 naming a
    // field (`started`, `timeSpentSeconds`) is our own request's fault and throws.
    async logTime(id, entry) {
      const seconds = entryMinutes(entry.hours) * 60
      const started = jiraTime(Date.parse(entry.at) - seconds * 1000)
      try {
        await api.rest(`${issuePath(id)}/worklog?notifyUsers=false`, 'POST', { timeSpentSeconds: seconds, started, comment: markdownToAdf(entry.summary) })
        return true
      } catch (error) {
        if (error instanceof JiraHttpError && (error.status === 403 || (error.status === 400 && error.fields.length === 0))) return false
        throw error
      }
    },

    async importSource(project) {
      const key = keyOf(project)
      const [{ lead }, timeReports] = await Promise.all([api.rest<{ lead?: JiraAuthor | null }>(`/project/${encodeURIComponent(key)}`), hasWorklogs(key)])
      return jiraImport({
        site: siteUrl(settings.values),
        key,
        viewer: viewer.accountId,
        user: lead?.accountId ?? null,
        timeReports,
        linkTypes: issueLinkTypes,
        async issues() {
          const issues = await search(`project = "${key}" ORDER BY key`, IMPORT_FIELDS)
          await resolveStatuses(issues)
          return issues
        },
        priorities: order,
        versions: () => versionsOf(key),
        comments: (id) => commentsOf(id),
        history: historyOf,
        download,
      })
    },

    close: async () => {},
  }
  source.editor = jiraEditor({
    rest: (path, method, body) => api.rest(path, method, body),
    keyOf,
    list: async (project) => converted(await search(`project = "${keyOf(project)}" ORDER BY key`)),
    priorities: prioritiesOf,
    versionsOf,
    issueTypes,
    linkTypes: issueLinkTypes.map((type) => type.name),
    relabel: (id, change) => source.relabel!(id, change),
    comment: (id, body) => source.comment!(id, body),
    componentsOf,
    // One file per call: a failed upload leaves the ones before it attached and names the file it stopped at.
    async upload(id, files) {
      for (const file of files) {
        const form = new FormData()
        form.append('file', new Blob([Buffer.from(file.bytes)], { type: file.type }), file.name)
        await api.upload(`${issuePath(id)}/attachments`, form)
      }
    },
  })
  return source
}

/** A worklog's `started`: Jira takes `2026-11-01T10:13:00.000+0000`, not the `Z` of ISO. */
const jiraTime = (ms: number): string => new Date(ms).toISOString().replace(/Z$/, '+0000')
