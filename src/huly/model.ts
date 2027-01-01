import { subtaskRef, type TaskComment, type TaskRef, type TrackerCard } from '../tracker/card.js'
import { meaningsOf } from '../tracker/labels.js'
import { uniqueStatuses, updatedAtOf, type StatusCategory, type TaskPriority, type TaskStatus, type TrackerTask } from '../tracker/model.js'
import type { TrackerVocabulary } from '../tracker/source.js'
import { tracker } from './ids.js'

export const HULY_PRIORITIES: readonly TaskPriority[] = ['none', 'urgent', 'high', 'medium', 'low']

export interface HulyStatusDoc {
  _id: string
  name: string
  category?: string
}

export interface HulyMilestoneDoc {
  _id: string
  label: string
  targetDate: number
}

export interface HulyIssueDoc {
  _id: string
  identifier: string
  title: string
  status: string
  blockedBy?: { _id: string }[]
  parents?: { identifier: string }[]
  milestone?: string | null
  priority?: number
  subIssues?: number
  labels?: number
  estimation?: number
  /** The `_id` of the issue's component; absent or `null` — none. */
  component?: string | null
  /** When it last changed, ms; absent — not asked. */
  modifiedOn?: number
}

export interface HulyLabelDoc {
  attachedTo: string
  title: string
}

export interface HulyComponentDoc {
  _id: string
  label: string
}

export interface HulyCardIssue extends HulyIssueDoc {
  attachedTo?: string
  relations?: { _id: string; _class: string }[]
}

/** A comment or a reply in a comment's thread, with its text already in Markdown. */
export interface HulyCommentDoc {
  _id: string
  /** A reply's comment. */
  attachedTo?: string
  createdBy?: string
  createdOn: number
  text: string
}

export interface HulyCardDocs {
  issue: HulyCardIssue
  description: string
  statuses: HulyStatusDoc[]
  /** The issues the card links to (`cardLinks`) and the ones in `blocks`. */
  linked: HulyIssueDoc[]
  /** The ids of the issues blocked by this one. */
  blocks: string[]
  milestones: HulyMilestoneDoc[]
  components: HulyComponentDoc[]
  labels: HulyLabelDoc[]
  comments: HulyCommentDoc[]
  /** The replies in the threads of `comments` (`chunter:class:ThreadMessage`). */
  replies: HulyCommentDoc[]
  /** A person's name as Huly keeps it, by social id. */
  people: ReadonlyMap<string, string>
  /** The files of the issue, of its comments and of their replies. */
  attachments: HulyAttachmentDoc[]
  /** Its sub-issues, resolved as the list's tasks are. */
  subIssues: TrackerTask[]
}

/** `file` is the blob id in the workspace storage. */
export interface HulyAttachmentDoc {
  /** The issue or the comment the file belongs to. */
  attachedTo?: string
  file: string
  name: string
  type?: string
  size?: number
  modifiedOn: number
  createdOn?: number
}

export const ISSUE_CLASS = tracker.class.Issue
const NO_PARENT = 'tracker:ids:NoParent'

const CATEGORY_PREFIX = 'task:statusCategory:'
const CATEGORIES: ReadonlySet<string> = new Set<StatusCategory>(['UnStarted', 'ToDo', 'Active', 'Won', 'Lost'])

export function toStatus(doc: HulyStatusDoc): TaskStatus {
  const category = doc.category?.startsWith(CATEGORY_PREFIX) ? doc.category.slice(CATEGORY_PREFIX.length) : undefined
  if (category === undefined || !CATEGORIES.has(category)) {
    throw new Error(`huly: status "${doc.name}" has unknown category ${String(doc.category)}`)
  }
  return { name: doc.name, category: category as StatusCategory }
}

export function toTasks(
  issues: HulyIssueDoc[],
  statuses: HulyStatusDoc[],
  otherIdentifiers: ReadonlyMap<string, string>,
  milestones: HulyMilestoneDoc[],
  labels: HulyLabelDoc[] = [],
  components: HulyComponentDoc[] = [],
): TrackerTask[] {
  const statusById = new Map(statuses.map((doc) => [doc._id, doc]))
  const componentById = new Map(components.map((doc) => [doc._id, doc.label]))
  const labelsById = new Map<string, string[]>()
  for (const doc of labels) labelsById.set(doc.attachedTo, [...(labelsById.get(doc.attachedTo) ?? []), doc.title])
  const milestoneById = new Map(milestones.map((doc) => [doc._id, { label: doc.label, targetDate: doc.targetDate }]))
  const identifierById = new Map(otherIdentifiers)
  for (const issue of issues) identifierById.set(issue._id, issue.identifier)

  return issues.map((issue) => {
    const status = statusById.get(issue.status)
    if (status === undefined) throw new Error(`huly: ${issue.identifier} has unknown status ${issue.status}`)
    const component = issue.component ? componentById.get(issue.component) : undefined
    return {
      ...(component === undefined ? {} : { component }),
      id: issue.identifier,
      title: issue.title,
      status: toStatus(status),
      ...updatedAtOf(issue.modifiedOn),
      blockedBy: (issue.blockedBy ?? []).flatMap((ref) => identifierById.get(ref._id) ?? []),
      // `parents` runs from the nearest parent to the root.
      parent: issue.parents?.[0]?.identifier ?? null,
      subtasks: issue.subIssues ?? 0,
      milestone: issue.milestone ? (milestoneById.get(issue.milestone) ?? null) : null,
      priority: HULY_PRIORITIES[issue.priority ?? 0] ?? 'none',
      labels: labelsById.get(issue._id) ?? [],
      estimate: issue.estimation ? issue.estimation : null,
    }
  })
}

// `allowed` — the statuses of the project's type in their order; `null` when the type is unknown. `name` — the done
// status picked (BTN-554): only that one, never another.
export function closingStatus(current: string, statuses: HulyStatusDoc[], allowed: string[] | null, name?: string): string | null {
  const byId = new Map(statuses.map((doc) => [doc._id, doc]))
  const now = byId.get(current)
  if (now !== undefined && ['Won', 'Lost'].includes(toStatus(now).category)) return null
  if (name !== undefined) {
    const named = namedStatus(name, statuses, allowed)
    if (named === null) throw new Error(`huly: the project has no status "${name}"`)
    const { category } = toStatus(named)
    if (category !== 'Won') throw new Error(`huly: "${name}" is not a done status, it is ${category}`)
    return named._id
  }
  const candidates = allowed === null ? statuses : allowed.flatMap((id) => byId.get(id) ?? [])
  const won = candidates.find((doc) => toStatus(doc).category === 'Won')
  if (won === undefined) throw new Error('huly: the project has no done status')
  return won._id
}

/** The project's status of this name, ignoring case (BTN-554); `null` — it has none. `allowed` as in `closingStatus`. */
export function namedStatus(name: string, statuses: HulyStatusDoc[], allowed: string[] | null): HulyStatusDoc | null {
  const wanted = name.trim().toLocaleLowerCase()
  const candidates = allowed === null ? statuses : statuses.filter((doc) => allowed.includes(doc._id))
  return candidates.find((doc) => doc.name.trim().toLocaleLowerCase() === wanted) ?? null
}

/** Every issue status of the workspace, a name once; one of a category Even Keel does not know is left out. */
export function hulyStatuses(statuses: HulyStatusDoc[]): TaskStatus[] {
  return uniqueStatuses(
    statuses.flatMap((doc) => {
      try {
        return [toStatus(doc)]
      } catch {
        return []
      }
    }),
  )
}

// `allowed` as in `closingStatus`. `null` — the issue is past the backlog.
export function readyStatus(current: string, statuses: HulyStatusDoc[], allowed: string[] | null): HulyStatusDoc | null {
  const byId = new Map(statuses.map((doc) => [doc._id, doc]))
  const now = byId.get(current)
  if (now === undefined || toStatus(now).category !== 'UnStarted') return null
  return todoStatus(statuses, allowed)
}

// The mirror of `readyStatus` (BTN-509). `null` — the issue is in the backlog or closed.
export function backlogStatus(current: string, statuses: HulyStatusDoc[], allowed: string[] | null): HulyStatusDoc | null {
  const byId = new Map(statuses.map((doc) => [doc._id, doc]))
  const now = byId.get(current)
  if (now === undefined || !['ToDo', 'Active'].includes(toStatus(now).category)) return null
  const candidates = allowed === null ? statuses : allowed.flatMap((id) => byId.get(id) ?? [])
  const backlog = candidates.find((doc) => toStatus(doc).category === 'UnStarted')
  if (backlog === undefined) throw new Error('huly: the project has no backlog status')
  return backlog
}

/** The project's first `ToDo` status: the one a task the chain should take goes into. */
export function todoStatus(statuses: HulyStatusDoc[], allowed: string[] | null): HulyStatusDoc {
  const byId = new Map(statuses.map((doc) => [doc._id, doc]))
  const candidates = allowed === null ? statuses : allowed.flatMap((id) => byId.get(id) ?? [])
  const ready = candidates.find((doc) => toStatus(doc).category === 'ToDo')
  if (ready === undefined) throw new Error('huly: the project has no ToDo status')
  return ready
}

/** `allowed` as in `closingStatus`; `tags` — the workspace's labels of issues. */
export function vocabularyOf(statuses: HulyStatusDoc[], allowed: string[] | null, tags: { title: string; description?: string }[]): TrackerVocabulary {
  const byId = new Map(statuses.map((doc) => [doc._id, doc]))
  const named = allowed === null ? statuses : allowed.flatMap((id) => byId.get(id) ?? [])
  const meanings = meaningsOf(tags.map((tag) => ({ name: tag.title, description: tag.description })))
  return { statuses: named.map(toStatus), labels: [...new Set(tags.map((tag) => tag.title))], ...meanings }
}

/** Huly keeps the priority as an index: 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
export function hulyPriority(priority: TaskPriority): number {
  return Math.max(0, HULY_PRIORITIES.indexOf(priority))
}

// Huly keeps a person's name as "Last,First".
export function personName(name: string): string {
  const [last = '', first = ''] = name.split(',')
  return `${first.trim()} ${last.trim()}`.trim()
}

/** The ids of the issues a card links to by the issue itself: its parent, blockers and related issues. */
export function cardLinks(issue: HulyCardIssue): string[] {
  const parent = issue.attachedTo !== undefined && issue.attachedTo !== NO_PARENT ? [issue.attachedTo] : []
  const related = (issue.relations ?? []).filter((ref) => ref._class === ISSUE_CLASS).map((ref) => ref._id)
  return [...new Set([...parent, ...(issue.blockedBy ?? []).map((ref) => ref._id), ...related])]
}

export function toCard(docs: HulyCardDocs): TrackerCard {
  const { issue, statuses } = docs
  const statusById = new Map(statuses.map((doc) => [doc._id, doc]))
  const statusOf = (doc: HulyIssueDoc): TaskStatus => {
    const status = statusById.get(doc.status)
    if (status === undefined) throw new Error(`huly: ${doc.identifier} has unknown status ${doc.status}`)
    return toStatus(status)
  }
  const linked = new Map(docs.linked.map((doc) => [doc._id, { id: doc.identifier, title: doc.title, status: statusOf(doc) }]))
  const refs = (ids: string[]): TaskRef[] => ids.flatMap((id) => linked.get(id) ?? [])
  const milestone = issue.milestone ? docs.milestones.find((doc) => doc._id === issue.milestone) : undefined
  const component = issue.component ? docs.components.find((doc) => doc._id === issue.component) : undefined
  const byTime = (list: HulyCommentDoc[]) => [...list].sort((a, b) => a.createdOn - b.createdOn)
  const commentOf = (doc: HulyCommentDoc): TaskComment => {
    const name = doc.createdBy === undefined ? undefined : docs.people.get(doc.createdBy)
    return { author: name === undefined ? null : personName(name), at: doc.createdOn, text: doc.text }
  }

  return {
    id: issue.identifier,
    title: issue.title,
    description: docs.description,
    status: statusOf(issue),
    priority: HULY_PRIORITIES[issue.priority ?? 0] ?? 'none',
    labels: docs.labels.filter((doc) => doc.attachedTo === issue._id).map((doc) => doc.title),
    milestone: milestone === undefined ? null : { label: milestone.label, targetDate: milestone.targetDate },
    ...(component === undefined ? {} : { component: component.label }),
    parent: issue.attachedTo === undefined ? null : (linked.get(issue.attachedTo) ?? null),
    blockedBy: refs((issue.blockedBy ?? []).map((ref) => ref._id)),
    blocks: refs(docs.blocks),
    related: refs((issue.relations ?? []).filter((ref) => ref._class === ISSUE_CLASS).map((ref) => ref._id)),
    // Huly keeps hours; the tools speak minutes of the agent's work.
    ...(issue.estimation ? { estimate: Math.round(issue.estimation * 60) } : {}),
    comments: byTime(docs.comments).map((doc) => {
      const replies = byTime(docs.replies.filter((reply) => reply.attachedTo === doc._id)).map(commentOf)
      return replies.length === 0 ? commentOf(doc) : { ...commentOf(doc), replies }
    }),
    attachments: [...docs.attachments]
      .sort((a, b) => (a.createdOn ?? a.modifiedOn) - (b.createdOn ?? b.modifiedOn))
      .map((doc) => ({ file: doc.file, name: doc.name, type: doc.type ?? '', size: doc.size ?? 0, url: null })),
    subtasks: docs.subIssues.map(subtaskRef),
  }
}

interface HulyMessage {
  _id: string
  attachedTo?: string
  createdOn: number
}

/**
 * What came after a session's question, oldest first: the issue's later comments, the replies in the question's own
 * thread and the replies in the threads of those later comments.
 */
export function answersAfter<T extends HulyMessage>(question: HulyMessage, comments: T[], replies: T[]): T[] {
  const later = comments.filter((doc) => doc.createdOn > question.createdOn)
  const threads = new Set([question._id, ...later.map((doc) => doc._id)])
  const answers = replies.filter((doc) => doc.attachedTo !== undefined && threads.has(doc.attachedTo))
  return [...later, ...answers].sort((a, b) => a.createdOn - b.createdOn)
}

export function missingBlockers(issues: HulyIssueDoc[]): string[] {
  const fetched = new Set(issues.map((issue) => issue._id))
  const missing = new Set<string>()
  for (const issue of issues) {
    for (const ref of issue.blockedBy ?? []) if (!fetched.has(ref._id)) missing.add(ref._id)
  }
  return [...missing]
}

export function milestonesOf(issues: HulyIssueDoc[]): string[] {
  return [...new Set(issues.flatMap((issue) => issue.milestone ?? []))]
}

export function componentsOf(issues: HulyIssueDoc[]): string[] {
  return [...new Set(issues.flatMap((issue) => issue.component || []))]
}

export function labeled(issues: HulyIssueDoc[]): string[] {
  return issues.filter((issue) => (issue.labels ?? 0) > 0).map((issue) => issue._id)
}

/** The markup of each issue's newest comment, by the issue's `_id`. */
export function latestMessages(messages: { attachedTo: string; createdOn: number; message: string }[]): Map<string, string> {
  const newest = new Map<string, { createdOn: number; message: string }>()
  for (const doc of messages) {
    const kept = newest.get(doc.attachedTo)
    if (kept === undefined || doc.createdOn > kept.createdOn) newest.set(doc.attachedTo, doc)
  }
  return new Map([...newest].map(([issue, doc]) => [issue, doc.message]))
}
