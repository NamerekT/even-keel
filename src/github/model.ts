import type { TaskAttachment, TaskRef, TrackerCard } from '../tracker/card.js'
import { closedAtOf, PRIORITIES, updatedAtOf, type TaskPriority, type TaskStatus, type TrackerTask } from '../tracker/model.js'
import type { TrackerPlace } from '../tracker/source.js'
import { uploadsIn } from './uploads.js'

export type IssueState = 'OPEN' | 'CLOSED'
export type IssueStateReason = 'COMPLETED' | 'NOT_PLANNED' | 'DUPLICATE' | 'REOPENED'

export interface IssueRef {
  number: number
  repository: { nameWithOwner: string }
}

export interface GithubIssue extends IssueRef {
  id: string
  title: string
  state: IssueState
  stateReason: IssueStateReason | null
  parent: IssueRef | null
  subIssuesSummary: { total: number }
  blockedBy: { nodes: IssueRef[] }
  labels: { nodes: { name: string }[] }
  milestone: { number: number; title: string; dueOn: string | null } | null
  /** When it last closed; absent — not asked. */
  closedAt?: string | null
  /** When it last changed; absent — not asked. */
  updatedAt?: string | null
  /** The issue's author, which the chain's reads ask for (BTN-1123): absent — not asked, taken as trusted. */
  author?: { login: string } | null
  authorAssociation?: string
}

/** Whose text an issue or a comment is: `trustedAuthor` judges it. */
export interface GithubAuthored {
  author?: { login: string } | null
  authorAssociation?: string
}

/** An issue a card links to: enough to show its title and status. */
export interface CardRef extends IssueRef {
  title: string
  state: IssueState
  stateReason: IssueStateReason | null
}

export interface GithubCardIssue extends Omit<GithubIssue, 'parent' | 'blockedBy'> {
  body: string | null
  parent: CardRef | null
  blockedBy: { nodes: CardRef[] }
  blocking: { nodes: CardRef[] }
  comments: { nodes: GithubCardComment[] }
}

export interface GithubCardComment {
  author: { login: string } | null
  authorAssociation: string
  createdAt: string
  body: string
}

export interface Repo {
  owner: string
  name: string
}

const OPEN: TaskStatus = { name: 'Open', category: 'ToDo' }
const COMPLETED: TaskStatus = { name: 'Completed', category: 'Won' }
const NOT_PLANNED: TaskStatus = { name: 'Not planned', category: 'Lost' }
const DUPLICATE: TaskStatus = { name: 'Duplicate', category: 'Lost' }

export const GITHUB_STATUSES: readonly TaskStatus[] = [OPEN, COMPLETED, NOT_PLANNED, DUPLICATE]

/** A label that carries a priority, `priority: <level>` or `priority/<level>`; the level is group 1. */
export const PRIORITY_LABEL = /^priority\s*[:/]\s*(\w+)$/i

export function githubStatus(state: IssueState, reason: IssueStateReason | null): TaskStatus {
  if (state === 'OPEN') return OPEN
  if (reason === 'NOT_PLANNED') return NOT_PLANNED
  if (reason === 'DUPLICATE') return DUPLICATE
  return COMPLETED
}

export function githubPriority(labels: string[]): TaskPriority {
  const levels = labels.flatMap((label) => {
    const level = PRIORITY_LABEL.exec(label.trim())?.[1]?.toLowerCase()
    const index = (PRIORITIES as readonly string[]).indexOf(level ?? 'none')
    return index >= 0 && level !== 'none' ? [index] : []
  })
  return levels.length === 0 ? 'none' : PRIORITIES[Math.min(...levels)]!
}

/**
 * The repositories of the projects, by the project's id and by its key: a task id is made of the key, and projects with
 * one key name one repository (`TrackerProjectKey.placeOf`), so two projects on a repository share their task ids.
 */
export class RepoMap {
  private readonly keys = new Map<string, string>()
  private readonly repos = new Map<string, Repo>()
  private readonly byKey = new Map<string, Repo>()
  private readonly projectKeys = new Map<string, string>()

  constructor(projects: Readonly<Record<string, TrackerPlace>>) {
    for (const [project, { key, value: slug }] of Object.entries(projects)) {
      if (slug === undefined) continue
      const [owner, name] = slug.split('/') as [string, string]
      this.repos.set(project, { owner, name })
      this.projectKeys.set(project, key)
      if (!this.byKey.has(key)) this.byKey.set(key, { owner, name })
      if (!this.keys.has(slug.toLowerCase())) this.keys.set(slug.toLowerCase(), key)
    }
  }

  keyOf(slug: string): string | undefined {
    return this.keys.get(slug.toLowerCase())
  }

  /** The repository of the project by its id. */
  repoOf(project: string): Repo | undefined {
    return this.repos.get(project)
  }

  /** The repository of the tasks whose ids start with `key`. */
  repoOfKey(key: string): Repo | undefined {
    return this.byKey.get(key)
  }

  /** The key the project's task ids are made of. */
  projectKey(project: string): string | undefined {
    return this.projectKeys.get(project)
  }

  idOf(ref: IssueRef): string {
    const key = this.keyOf(ref.repository.nameWithOwner)
    return key === undefined ? `${ref.repository.nameWithOwner}#${ref.number}` : `${key}-${ref.number}`
  }
}

/** `trusted` — the rule of `commentsAfter` (`trustedAuthor`); a comment it refuses is marked `outsider` (BTN-1122). */
export function toCard(issue: GithubCardIssue, repos: RepoMap, trusted: (who: GithubAuthored) => boolean = () => true): TrackerCard {
  const labels = issue.labels.nodes.map((label) => label.name)
  const { milestone } = issue
  const refOf = (ref: CardRef): TaskRef => ({ id: repos.idOf(ref), title: ref.title, status: githubStatus(ref.state, ref.stateReason) })
  return {
    id: repos.idOf(issue),
    title: issue.title,
    description: issue.body ?? '',
    status: githubStatus(issue.state, issue.stateReason),
    priority: githubPriority(labels),
    labels,
    milestone: milestone === null ? null : { label: milestone.title, targetDate: milestone.dueOn === null ? null : Date.parse(milestone.dueOn) },
    parent: issue.parent === null ? null : refOf(issue.parent),
    blockedBy: issue.blockedBy.nodes.map(refOf),
    blocks: issue.blocking.nodes.map(refOf),
    related: [],
    comments: [...issue.comments.nodes]
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .map((node) => ({ author: node.author?.login ?? null, at: Date.parse(node.createdAt), text: node.body, ...(trusted(node) ? {} : { outsider: true as const }) })),
    attachments: uploadsOf(issue, trusted),
    ...(outsider(issue, trusted) ? { outsider: true as const, author: issue.author?.login ?? null } : {}),
  }
}

/**
 * The uploads linked in the description and the comments (BTN-1950), served by `file` through the service: a private
 * repository's upload opens to no one without the token. A file only outsiders' comments link is marked (BTN-1122).
 */
function uploadsOf(issue: GithubCardIssue, trusted: (who: GithubAuthored) => boolean): TaskAttachment[] {
  const sources = [{ text: issue.body ?? '', outsider: false }, ...issue.comments.nodes.map((node) => ({ text: node.body, outsider: !trusted(node) }))]
  const files = new Map<string, TaskAttachment>()
  for (const source of sources) {
    for (const { file, name } of uploadsIn(source.text)) {
      const known = files.get(file)
      if (known === undefined) files.set(file, { file, name, type: '', size: 0, url: null, ...(source.outsider ? { outsider: true as const } : {}) })
      else if (!source.outsider) delete known.outsider
    }
  }
  return [...files.values()]
}

const outsider = (issue: GithubAuthored, trusted: (who: GithubAuthored) => boolean) => issue.authorAssociation !== undefined && !trusted(issue)

/** `trusted` judges the issue's author when the read asked for it (BTN-1123). */
export function toTrackerTask(issue: GithubIssue, repos: RepoMap, trusted: (who: GithubAuthored) => boolean = () => true): TrackerTask {
  const labels = issue.labels.nodes.map((label) => label.name)
  const { milestone } = issue
  const status = githubStatus(issue.state, issue.stateReason)
  return {
    id: repos.idOf(issue),
    title: issue.title,
    status,
    ...closedAtOf(status, issue.closedAt),
    ...updatedAtOf(issue.updatedAt),
    blockedBy: issue.blockedBy.nodes.map((ref) => repos.idOf(ref)),
    parent: issue.parent === null ? null : repos.idOf(issue.parent),
    subtasks: issue.subIssuesSummary.total,
    milestone: milestone === null ? null : { label: milestone.title, targetDate: milestone.dueOn === null ? null : Date.parse(milestone.dueOn) },
    priority: githubPriority(labels),
    labels,
    estimate: 0,
    ...(outsider(issue, trusted) ? { outsider: true as const } : {}),
  }
}
