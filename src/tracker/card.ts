import { milestoneComparator } from '../chain/order.js'
import { entryLabels, excludes, missingLabel, requiredOn, sameName, type ChainRules } from '../chain/rules.js'
import type { TaskChange } from './history.js'
import { isQuestionLabel, type MilestonePick, type TaskMilestone, type TaskPriority, type TaskStatus, type TrackerTask } from './model.js'
import type { Tracker } from './source.js'

/** A task in full for its card on the page (`TaskSource.card`). `description` and comment texts are Markdown. */
export interface TrackerCard {
  id: string
  title: string
  description: string
  status: TaskStatus
  priority: TaskPriority
  labels: string[]
  milestone: TaskMilestone | null
  parent: TaskRef | null
  blockedBy: TaskRef[]
  blocks: TaskRef[]
  related: TaskRef[]
  comments: TaskComment[]
  attachments: TaskAttachment[]
  /** Minutes of the agent's active work, where the tracker keeps an estimate (BTN-893); absent or `null` — none. */
  estimate?: number | null
  /** The name of the task's component, in a tracker that keeps them (Huly, Jira, the built-in one); absent or `null` — none. */
  component?: string | null
  /** Opened by an outsider, as `TrackerTask.outsider` (BTN-1123). */
  outsider?: true
  /** Who opened it, given with `outsider` (BTN-1124): `task_read` says whose the text is; `null` — a deleted account. */
  author?: string | null
  /** The direct subtasks, whatever their status (BTN-1152); absent — the tracker has none (Forgejo). */
  subtasks?: SubtaskRef[]
  /**
   * Every subtask at any depth, whatever its status, with its estimate in minutes (BTN-1438): the parent's time and
   * estimate with its subtasks. Only a tracker that keeps the whole tree (the built-in one), and only when there is one.
   */
  descendants?: { id: string; estimate: number | null }[]
  /** Only the tracker kept in Even Keel itself (the built-in one) gives it: the card is where its tasks are edited. */
  edit?: CardEdit
  /** The task's changes, oldest first (BTN-1112); only a tracker that keeps its own history gives them. */
  history?: TaskChange[]
}

/** A subtask as its parent's card lists it. */
export interface SubtaskRef extends TaskRef {
  milestone: string | null
}

export const subtaskRef = (task: TrackerTask): SubtaskRef => ({ id: task.id, title: task.title, status: task.status, milestone: task.milestone?.label ?? null })

/** What the card of a task Even Keel keeps itself offers to edit it with (BTN-771). */
export interface CardEdit {
  statuses: TaskStatus[]
  /** The project's labels and the built-in ones (`builtin`: Even Keel gives them a meaning). */
  labels: { name: string; builtin: boolean; meaning?: string }[]
  /** The root first, the direct parent last. */
  ancestors: TaskRef[]
  /** The project's components by name (BTN-1288). */
  components: string[]
}

/** A file attached to the task or to one of its comments. */
export interface TaskAttachment {
  /** Unique within the task: the page asks the service for the file by it. */
  file: string
  name: string
  /** MIME type; empty when the tracker does not say. */
  type: string
  /** bytes; 0 when the tracker does not say */
  size: number
  /** A picture's own size, pixels: the page holds its place in a text before it loads. Only the built-in tracker gives it (BTN-2255). */
  width?: number
  height?: number
  /** A link the browser opens itself; `null` — the file goes through the service (`TaskSource.file`). */
  url: string | null
  /** The file's absolute path on this machine: only the built-in tracker gives it, for sessions to read (BTN-773). */
  path?: string
  /** The record outlived its file: the card says so instead of a picture. */
  missing?: true
  /** The attachment's record, by which the card deletes it; only the built-in tracker gives it. */
  id?: string
  /** Only comments of outsiders (`TaskComment.outsider`) carry the file: the page shows it, `task_read` neither lists nor downloads it. */
  outsider?: true
}

export interface TaskRef {
  id: string
  title: string
  status: TaskStatus
  /** A built-in task copied into another tracker (BTN-1073): its new task there; `url` — `null` where the tracker gives none. */
  moved?: TaskMoved
}

export interface TaskMoved {
  key: string
  url: string | null
}

export interface TaskComment {
  /** `null` — the tracker does not say who wrote it. */
  author: string | null
  /** ms */
  at: number
  text: string
  /** The replies in the comment's thread, oldest first; only a tracker with threads under comments gives them (Huly). */
  replies?: TaskComment[]
  /**
   * A public tracker's comment by someone the adapter does not trust, by the rule of its `commentsAfter` (BTN-1122):
   * the page shows it, `task_read` hides its text from the session. Huly, Linear and Jira never set it: a guest there is invited.
   */
  outsider?: true
  /** Only the built-in tracker's journal (BTN-774) gives the rest. */
  journal?: JournalEntry
}

/** Who wrote a comment of the built-in tracker's journal, and what the card may do with it. */
export interface JournalEntry {
  id: string
  by: 'person' | 'agent' | 'service'
  /** `<Provider> | <model>` of an agent's session; `null` — not an agent, or not known. */
  model: string | null
}

/** What a label means to Even Keel: picks the model, marks a question, keeps the task out of the chain or lets it in. */
export type LabelRole = 'question' | 'excluded' | 'required'

export interface CardLabel {
  name: string
  role: LabelRole | null
}

export interface TaskCard extends Omit<TrackerCard, 'labels' | 'attachments' | 'edit'> {
  labels: CardLabel[]
  /** `null` — the card only shows the task; its tracker is where it is edited. */
  edit: (CardEdit & { milestoneRules: Pick<ChainRules, 'requiredMilestones' | 'excludedMilestones'> }) | null
  attachments: (TaskAttachment & { url: string })[]
  /** "Into the chain" has something to do: move the `UnStarted` task to `ToDo`, or put the missing required label on. */
  ready: boolean
  /** "To the backlog" has something to do: move the `ToDo` or `Active` task back, or take the required labels off. */
  unready: boolean
  /** The task stands outside the chain under a question, and "Answer, into the chain" brings it back (BTN-2431). */
  answerable: boolean
  /** The labels the chain requires when the task has none of them; empty otherwise. */
  requires: string[]
  /** What the card's milestone can be changed to, in the chain's order; `null` — the tracker cannot move a task. */
  milestones: MilestonePick | null
  /** The tracker can write the task's labels. */
  relabel: boolean
  /** The agent's active seconds on the task from Tally, added by the service (BTN-1097); absent or `null` — not known. */
  activeS?: number | null
  /** The task with every subtask at any depth, added by the service when the tracker gives `descendants` (BTN-1438). */
  subtree?: CardSubtree
}

/** A parent's estimate and time together with its subtasks'; `null` — none of them has one. */
export interface CardSubtree {
  /** Minutes: the estimates of the task and its subtasks; one without an estimate adds nothing. */
  estimate: number | null
  /** The agent's active seconds on the task and its subtasks from Tally. */
  activeS: number | null
}

/** The subtree's sums for the card; `times` — Tally's active seconds by task, `null` when Tally gave none. */
export function cardSubtree(card: Pick<TrackerCard, 'id' | 'estimate' | 'descendants'>, times: Readonly<Record<string, number>> | null): CardSubtree | undefined {
  if (card.descendants === undefined) return undefined
  const sum = (values: (number | null | undefined)[]) => {
    const known = values.filter((value): value is number => value != null)
    return known.length === 0 ? null : known.reduce((total, value) => total + value, 0)
  }
  const ids = [card.id, ...card.descendants.map((each) => each.id)]
  return {
    estimate: sum([card.estimate, ...card.descendants.map((each) => each.estimate)]),
    activeS: times === null ? null : sum(ids.map((id) => times[id])),
  }
}

/** What the task's connected tracker can do to move a task between the backlog and the chain. */
export interface TrackerMoves {
  ready: boolean
  unready: boolean
  relabel: boolean
  /** The tracker takes a comment, so an answer can be written from the card. */
  comment: boolean
}

export const movesOf = (tracker: Pick<Tracker, 'ready' | 'unready' | 'relabel' | 'comment'>): TrackerMoves => ({
  ready: tracker.ready !== undefined,
  unready: tracker.unready !== undefined,
  relabel: tracker.relabel !== undefined,
  comment: tracker.comment !== undefined,
})

type Entry = Pick<TrackerCard, 'status' | 'labels' | 'outsider'>

const readyOf = (raw: Entry, rules: ChainRules, can: TrackerMoves): boolean =>
  (can.ready && raw.status.category === 'UnStarted') || (can.relabel && missingLabel(rules, raw) !== null)

/** The words alone: Huly and Jira keep a comment as their own markup and give its Markdown back spelled another way. */
const wordsOf = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, '') || text.trim()

/**
 * The answer is on the task already, its last comment: a repeat after a failure must not write it twice (BTN-2431).
 * Only the last one counts, since a later question may get the same words.
 */
export function isAnswered(card: Pick<TrackerCard, 'comments'>, text: string): boolean {
  const last = card.comments.reduce<TaskComment | undefined>((newest, each) => (newest === undefined || each.at >= newest.at ? each : newest), undefined)
  return last !== undefined && wordsOf(last.text) === wordsOf(text)
}

/** Without its question the task must have nothing else that keeps it out: the answer would promise a chain it does not enter. */
function answerableOf(raw: Entry, rules: ChainRules, can: TrackerMoves): boolean {
  const { category } = raw.status
  if (!can.comment || !can.relabel || category === 'Won' || category === 'Lost' || !raw.labels.some(isQuestionLabel)) return false
  const answered = { ...raw, labels: raw.labels.filter((label) => !isQuestionLabel(label)) }
  return !excludes(rules, answered) && (excludes(rules, raw) || readyOf(raw, rules, can))
}

export function cardOf(raw: TrackerCard, rules: ChainRules, can: TrackerMoves, milestones: MilestonePick | null = null): TaskCard {
  const entry = entryLabels(rules, raw)
  const labels = raw.labels.map((name) => ({ name, role: roleOf(name, rules, entry) }))
  const required = entry.length > 0 && !labels.some((label) => label.role === 'required')
  const { category } = raw.status
  const open = category !== 'Won' && category !== 'Lost'
  const { edit, ...rest } = raw
  return {
    ...rest,
    labels,
    edit: edit === undefined ? null : { ...edit, milestoneRules: { requiredMilestones: rules.requiredMilestones, excludedMilestones: rules.excludedMilestones } },
    attachments: raw.attachments.map((each) => ({
      ...each,
      url: each.url ?? `/api/tasks/${encodeURIComponent(raw.id)}/files/${encodeURIComponent(each.file)}`,
    })),
    ready: readyOf(raw, rules, can),
    answerable: answerableOf(raw, rules, can),
    unready: (can.unready && (category === 'ToDo' || category === 'Active')) || (can.relabel && open && requiredOn(rules, raw).length > 0),
    requires: required ? entry : [],
    milestones: milestones === null ? null : { ...milestones, choices: [...milestones.choices].sort(milestoneComparator(milestones.choices)) },
    relabel: can.relabel,
  }
}

function roleOf(label: string, rules: ChainRules, entry: string[]): LabelRole | null {
  const listed = (names: string[]) => names.some((name) => sameName(name, label))
  if (listed(rules.excludedLabels)) return 'excluded'
  if (listed(entry)) return 'required'
  if (isQuestionLabel(label)) return 'question'
  return null
}
