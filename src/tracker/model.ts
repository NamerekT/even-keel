import { isProvider } from '../agent/providers.js'

export type StatusCategory = 'UnStarted' | 'ToDo' | 'Active' | 'Won' | 'Lost'

export interface TaskStatus {
  name: string
  category: StatusCategory
}

export interface TaskMilestone {
  label: string
  targetDate: number | null
  /** A position within one tracker project's ordered catalog; never comparable across sources. */
  trackerOrder?: { source: string; value: number }
}

/** A milestone a task can be put into from its card; `id` is the tracker's own. */
export interface MilestoneChoice extends TaskMilestone {
  id: string
}

/** The milestones a task can be put into, and the one it is in (`TaskSource.milestones`). */
export interface MilestonePick {
  /** The id of the task's milestone; `null` — it has none. */
  current: string | null
  choices: MilestoneChoice[]
}

export const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const
export type TaskPriority = (typeof PRIORITIES)[number]

export interface TrackerTask {
  id: string
  title: string
  status: TaskStatus
  blockedBy: string[]
  parent: string | null
  subtasks: number
  milestone: TaskMilestone | null
  priority: TaskPriority
  labels: string[]
  estimate: number | null
  /** The name of the task's component in a tracker that keeps them (Huly, Jira, the built-in one; BTN-1273); absent — none. */
  component?: string
  /**
   * Where the tasks of that component run (BTN-2512, `MachineChoice`), a task's own choice over it (`placeOf`): kept by
   * Even Keel for the built-in tracker's components, no other tracker's have it. Absent — anywhere; never empty.
   */
  componentMachines?: string[]
  /**
   * When a closed task closed, ISO (BTN-1973): the tracker's own time, else the chain's (`withClosedAt`); absent — an
   * open task or one no source dates. Huly keeps none. The archive orders closed tasks by it.
   */
  closedAt?: string
  /**
   * When the task last changed, ISO, as its tracker dates it (BTN-2103): the search bar's "changed lately". Absent — a
   * tracker that gives none; never Even Keel's own copy.
   */
  updatedAt?: string
  /**
   * Opened by someone who is not one of the repository's own people, by the comments' trust rule (BTN-1123: GitHub,
   * GitLab, Forgejo, in `chainTasks` and `editor.list`). Such a task enters the chain only with an entry label
   * (`entryLabels`), and without one the tasks tools give none of its text (BTN-1125).
   */
  outsider?: true
  /** Set on an outsider's task whose author changed its title or description (BTN-1124); absent — never changed. */
  edited?: TextEdit
}

/**
 * When an outsider last changed a task's title or description and when its labels were put on (BTN-1124): a label is a
 * person's word on the text it was put on, so a later change keeps the task out until the label goes on again.
 */
export interface TextEdit {
  /** ms of the last change by the task's author (or a deleted account). */
  at: number
  /** Each putting of a label the tracker gave, as it spells the label; ms. */
  labeled: { label: string; at: number }[]
}

export interface Task extends TrackerTask {
  question: boolean
  /**
   * The open parents above the task, `parent` first, as far as the read's open parents reach (`trackerOf`, BTN-1235);
   * absent — only `parent` is known. A parent outside the chain that blocks a task stands for its subtasks in the order.
   */
  ancestors?: string[]
}

/** A task with subtasks as the page's "Parents" view shows it (BTN-1041). */
export interface ParentTask extends Task {
  /** Its direct subtasks that are closed: all of them less the open ones the read gave. */
  closedSubtasks: number
}

/**
 * A label `<provider> | <model>`, or a bare `<provider>` that leaves the model to the config. The chain read such
 * labels until BTN-983; now they are only moved once into the tasks' runs (`TaskRuns.importLabels`).
 */
export interface RunLabel {
  provider: string
  /** As written, for the CLI: a typo is the session's error on its first turn. */
  model: string | null
}

const RUN_LABEL = /^([^|]+?)\s*(?:\|\s*(.*?))?$/

/** The run label a task's label is, or `null` for a label of no known provider. */
export function runLabelOf(label: string): RunLabel | null {
  const match = RUN_LABEL.exec(label.trim())
  if (match === null) return null
  const provider = match[1]!.toLowerCase()
  const model = match[2]
  if (!isProvider(provider) || model === '') return null
  return { provider, model: model ?? null }
}

/** A provider whose short name is not its key capitalised (BTN-1924). */
const RUN_NAMES: Readonly<Record<string, string>> = { opencode: 'OpenCode' }

/** The label as the user would write it and the page names it: `Claude | opus`, `Codex`, `OpenCode`. */
export function runLabelText({ provider, model }: RunLabel): string {
  const name = RUN_NAMES[provider] ?? `${provider.charAt(0).toUpperCase()}${provider.slice(1)}`
  return model === null ? name : `${name} | ${model}`
}

export const QUESTION_LABELS = ['Question', 'Вопрос']

export const isQuestionLabel = (label: string): boolean => QUESTION_LABELS.some((each) => each.toLocaleLowerCase() === label.trim().toLocaleLowerCase())

/**
 * The label of a task about a defect (EKR-205, any defect since BTN-2279). Tally counts such a task as a follow-up of the task it
 * relates to — keep in step with the label test of its `task_followups` (`tally/src/migrations/10-rework-label.sql`),
 * which also takes the rework labels of tasks filed before BTN-2278.
 */
export const BUG_LABELS = ['Bug']

export interface StatusChange {
  id: string
  from: TaskStatus | null
  to: TaskStatus | null
}

export function toTask(raw: TrackerTask): Task {
  const labels = new Map<string, string>()
  for (const label of raw.labels) {
    const key = label.trim().toLocaleLowerCase()
    if (key !== '' && !labels.has(key)) labels.set(key, label.trim())
  }
  return {
    ...raw,
    labels: [...labels.values()],
    question: QUESTION_LABELS.some((label) => labels.has(label.toLocaleLowerCase())),
  }
}

export function parseTaskId(id: string): { project: string; number: number } | null {
  const match = /^([A-Z][A-Z0-9_]*)-([1-9]\d*)$/.exec(id)
  return match === null ? null : { project: match[1]!, number: Number(match[2]) }
}

/** The task number a search text names in a project of `key`: `300`, `#300` or `KEY-300` in any case; `null` — none. */
export function numberIn(text: string, key: string | undefined): number | null {
  const trimmed = text.trim().replace(/^#/, '')
  if (/^[1-9]\d*$/.test(trimmed)) return Number(trimmed)
  const parsed = parseTaskId(trimmed.toUpperCase())
  return parsed !== null && parsed.project === key ? parsed.number : null
}

/** A time entry's hours in whole minutes, at least one: what a tracker's time tracking takes (`TaskSource.logTime`). */
export function entryMinutes(hours: number): number {
  return Math.max(1, Math.round(hours * 60))
}

/** The task's link by its project's template (`TrackerSetup.issueUrl`), as the page fills it. */
export function issueLink(template: string | null, task: string): string | null {
  const parsed = parseTaskId(task)
  return template === null || parsed === null ? null : template.replaceAll('{id}', task).replaceAll('{number}', String(parsed.number))
}

export function isLeaf(task: TrackerTask): boolean {
  return task.subtasks === 0
}

/** Each task with a parent gets its `ancestors`: the line of the read's `open` parents above it, a closed one ends it. */
export function withAncestors(tasks: Task[], open: (task: Task) => boolean): Task[] {
  const parents = new Map(tasks.filter(open).map((task) => [task.id, task.parent]))
  return tasks.map((task) => {
    if (task.parent === null) return task
    const ancestors: string[] = []
    for (let above: string | null | undefined = task.parent; above != null && parents.has(above) && !ancestors.includes(above); above = parents.get(above)) {
      ancestors.push(above)
    }
    return { ...task, ancestors }
  })
}

export function isOpen(status: TaskStatus): boolean {
  return status.category !== 'Won' && status.category !== 'Lost'
}

/**
 * `closedAt` of a task in `status` that a tracker dates `at` (any form `Date.parse` reads), as ISO: nothing for an open
 * task, a missing or an unreadable time — a reopened issue may keep its old one.
 */
export function closedAtOf(status: TaskStatus, at: string | null | undefined): Pick<TrackerTask, 'closedAt'> {
  if (isOpen(status) || at == null) return {}
  const ms = Date.parse(at)
  return Number.isNaN(ms) ? {} : { closedAt: new Date(ms).toISOString() }
}

/** `updatedAt` of a task a tracker dates `at` (any form `Date.parse` reads, or ms), as ISO; nothing for a missing or an unreadable time. */
export function updatedAtOf(at: string | number | null | undefined): Pick<TrackerTask, 'updatedAt'> {
  if (at == null) return {}
  const ms = typeof at === 'number' ? at : Date.parse(at)
  return Number.isNaN(ms) ? {} : { updatedAt: new Date(ms).toISOString() }
}

/** The statuses in their order, a name once whatever its case: the first one of a name stays (`TaskSource.statuses`). */
export function uniqueStatuses(statuses: readonly TaskStatus[]): TaskStatus[] {
  const seen = new Map<string, TaskStatus>()
  for (const status of statuses) {
    const key = status.name.trim().toLocaleLowerCase()
    if (!seen.has(key)) seen.set(key, status)
  }
  return [...seen.values()]
}

export function diffStatuses(
  known: ReadonlyMap<string, TaskStatus>,
  current: Task[],
  watched: string[],
): StatusChange[] {
  const now = new Map(current.map((task) => [task.id, task.status]))
  const changes: StatusChange[] = []
  for (const id of watched) {
    const from = known.get(id) ?? null
    const to = now.get(id) ?? null
    if (from?.name === to?.name && from?.category === to?.category) continue
    changes.push({ id, from, to })
  }
  return changes
}
