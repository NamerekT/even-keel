import { RepoMap } from '../github/model.js'
import type { TaskAttachment, TaskRef, TrackerCard } from '../tracker/card.js'
import { closedAtOf, PRIORITIES, updatedAtOf, type TaskMilestone, type TaskPriority, type TaskStatus, type TextEdit, type TrackerTask } from '../tracker/model.js'

export interface ForgejoMilestone {
  id: number
  title: string
  due_on: string | null
  state: 'open' | 'closed'
  description?: string | null
  closed_at?: string | null
}

export interface ForgejoLabel {
  id: number
  name: string
  description?: string | null
}

export interface ForgejoAsset {
  uuid: string
  name: string
  size: number
}

/** An issue as the API gives it, also inside `/dependencies` and `/blocks`. */
export interface ForgejoIssue {
  number: number
  title: string
  body: string | null
  state: 'open' | 'closed'
  labels: ForgejoLabel[] | null
  milestone: ForgejoMilestone | null
  repository: { owner: string; name: string; full_name: string }
  /** Set on a pull request: the issues endpoints list them too unless asked for `type=issues`. */
  pull_request?: unknown
  assets?: ForgejoAsset[] | null
  /** Who opened it: an outsider's issue enters the chain only with an entry label (BTN-1123). */
  user?: { login: string } | null
  created_at?: string
  closed_at?: string | null
  updated_at?: string | null
  /** The author's name on the server a migrated issue came from; empty — the issue is this server's own. */
  original_author?: string
}

export interface ForgejoComment {
  id: number
  body: string
  created_at: string
  user: { login: string } | null
  assets?: ForgejoAsset[] | null
}

const OPEN: TaskStatus = { name: 'Open', category: 'ToDo' }
const CLOSED: TaskStatus = { name: 'Closed', category: 'Won' }

/** Forgejo keeps no reason for a close, so a closed issue is done: there is no `Lost`. */
export const FORGEJO_STATUSES: readonly TaskStatus[] = [OPEN, CLOSED]
export const forgejoStatus = (state: ForgejoIssue['state']): TaskStatus => (state === 'closed' ? CLOSED : OPEN)

/** `priority: high`, `priority/high` or the exclusive scoped `priority::high`; the highest wins. */
const PRIORITY_LABEL = /^priority\s*(?:::|[:/])\s*(\w+)$/i

export function forgejoPriority(labels: string[]): TaskPriority {
  const levels = labels.flatMap((label) => {
    const level = PRIORITY_LABEL.exec(label.trim())?.[1]?.toLowerCase()
    const index = (PRIORITIES as readonly string[]).indexOf(level ?? 'none')
    return index >= 0 && level !== 'none' ? [index] : []
  })
  return levels.length === 0 ? 'none' : PRIORITIES[Math.min(...levels)]!
}

export const labelNames = (issue: Pick<ForgejoIssue, 'labels'>): string[] => (issue.labels ?? []).map((label) => label.name)

export const milestoneOf = (milestone: ForgejoMilestone | null): TaskMilestone | null =>
  milestone === null ? null : { label: milestone.title, targetDate: milestone.due_on === null ? null : Date.parse(milestone.due_on) }

/** The id of an issue: `<KEY>-<number>` in a project's repository, `owner/name#number` elsewhere. */
export const idOf = (repos: RepoMap, issue: Pick<ForgejoIssue, 'number' | 'repository'>): string =>
  repos.idOf({ number: issue.number, repository: { nameWithOwner: issue.repository.full_name } })

export function toTrackerTask(issue: ForgejoIssue, blockedBy: ForgejoIssue[], repos: RepoMap): TrackerTask {
  const labels = labelNames(issue)
  const status = forgejoStatus(issue.state)
  return {
    id: idOf(repos, issue),
    title: issue.title,
    status,
    ...closedAtOf(status, issue.closed_at),
    ...updatedAtOf(issue.updated_at),
    blockedBy: blockedBy.map((each) => idOf(repos, each)),
    parent: null,
    subtasks: 0,
    milestone: milestoneOf(issue.milestone),
    priority: forgejoPriority(labels),
    labels,
    estimate: 0,
  }
}

/** `outsiders` — the ids of comments by untrusted authors: a file only they carry is marked (BTN-1122). */
export function attachmentsOf(issue: ForgejoIssue, comments: ForgejoComment[], outsiders: ReadonlySet<number> = new Set()): TaskAttachment[] {
  const files = new Map<string, TaskAttachment>()
  const sources = [{ assets: issue.assets, outsider: false }, ...comments.map((each) => ({ assets: each.assets, outsider: outsiders.has(each.id) }))]
  for (const source of sources) {
    for (const asset of source.assets ?? []) {
      const known = files.get(asset.uuid)
      if (known === undefined) files.set(asset.uuid, { file: asset.uuid, name: asset.name, size: asset.size, type: '', url: null, ...(source.outsider ? { outsider: true as const } : {}) })
      else if (!source.outsider) delete known.outsider
    }
  }
  return [...files.values()]
}

/** No subtasks in Forgejo, no "related" links. `outsiders` — the ids of comments by untrusted authors (BTN-1122). */
export function toCard(issue: ForgejoIssue, blockedBy: ForgejoIssue[], blocks: ForgejoIssue[], comments: ForgejoComment[], repos: RepoMap, outsiders: ReadonlySet<number> = new Set()): TrackerCard {
  const task = toTrackerTask(issue, blockedBy, repos)
  const refOf = (ref: ForgejoIssue): TaskRef => ({ id: idOf(repos, ref), title: ref.title, status: forgejoStatus(ref.state) })
  return {
    id: task.id,
    title: task.title,
    description: issue.body ?? '',
    status: task.status,
    priority: task.priority,
    labels: task.labels,
    milestone: task.milestone,
    parent: null,
    blockedBy: blockedBy.map(refOf),
    blocks: blocks.map(refOf),
    related: [],
    comments: [...comments]
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id)
      .map((comment) => ({
        author: comment.user?.login ?? null, at: Date.parse(comment.created_at), text: comment.body,
        ...(outsiders.has(comment.id) ? { outsider: true as const } : {}),
      })),
    attachments: attachmentsOf(issue, comments, outsiders),
  }
}

/** An event of an issue's timeline: `label` with the body `1` puts a label on, `change_title` renames the issue. */
export interface ForgejoTimelineEvent {
  id?: number
  type: string
  created_at: string
  user: { login: string } | null
  label?: { name: string } | null
  body?: string
  old_title?: string
  new_title?: string
  /** `null` — none, or a milestone deleted since. */
  old_milestone?: { title: string } | null
  milestone?: { title: string } | null
  /** The other issue of `add_dependency` and `remove_dependency`; which of the two waits is not said. */
  dependent_issue?: Pick<ForgejoIssue, 'number' | 'repository'> | null
}

/**
 * The renames of the issue by its author or a deleted account, and the label puttings (BTN-1124); anyone else who edits
 * an issue has a role in the repository. The timeline has no event for a changed description, and an event the server
 * failed to put together is `null`. `undefined` — none.
 */
export function forgejoTextEdit(issue: Pick<ForgejoIssue, 'user'>, events: (ForgejoTimelineEvent | null)[]): TextEdit | undefined {
  const author = issue.user?.login.toLowerCase()
  const known = events.filter((event) => event !== null)
  const times = known
    .filter((event) => event.type === 'change_title' && (event.user === null || event.user.login.toLowerCase() === author))
    .map((event) => Date.parse(event.created_at))
    .filter((time) => !Number.isNaN(time))
  if (times.length === 0) return undefined
  const labeled = known.flatMap((event) =>
    event.type === 'label' && event.body === '1' && event.label != null ? [{ label: event.label.name, at: Date.parse(event.created_at) }] : [],
  )
  return { at: Math.max(...times), labeled }
}
