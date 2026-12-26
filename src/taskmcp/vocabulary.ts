import { isActive, sameName, type ChainRules } from '../chain/rules.js'
import { EditRefused, type TaskEditor } from '../tracker/editor.js'
import { BUG_LABELS, QUESTION_LABELS } from '../tracker/model.js'
import type { Tracker, TrackerVocabulary } from '../tracker/source.js'
import { componentRows } from './components.js'
import { labelsText } from './labels.js'
import type { PoolMachine } from './run-machines.js'

/**
 * What an agent needs to know of a tracker before it picks a name (BTN-893): its vocabulary, the chain rules its tasks
 * are judged by and the fields it keeps. `known` is `null` for a tracker that gives no vocabulary.
 */
export interface TrackerTerms {
  known: TrackerVocabulary | null
  rules: ChainRules
  priority: boolean
  estimate: boolean
  /** The tracker's components (BTN-895); `null` — it keeps none. */
  components: string[] | null
  /** The tracker takes files. */
  attachments: boolean
  /** The tracker keeps blocking links (BTN-927): GitLab Free does not. */
  blocking: boolean
  /** A session may make a label here (BTN-2279): the project allows it and the tracker can. */
  newLabels: boolean
  /** A session may make a component here or describe one without a description (BTN-2514): the project's switch and the tracker. */
  newComponents: boolean
  /** The project's machines, for the names of a component's choice; empty — none told. */
  pool: readonly PoolMachine[]
}

/** The tracker's terms for the reader; a failed vocabulary read throws. `session…` — the project's switches of those names. */
export async function termsOf(tracker: Tracker, reader: string, rules: ChainRules, sessionLabels: boolean, sessionComponents = false, pool: readonly PoolMachine[] = []): Promise<TrackerTerms> {
  const [known, blocking] = await Promise.all([
    tracker.vocabulary === undefined ? null : tracker.vocabulary(reader),
    tracker.editor?.blockingLinks === undefined ? true : tracker.editor.blockingLinks(),
  ])
  return {
    known,
    rules,
    blocking,
    newLabels: sessionLabels && tracker.editor?.createLabel !== undefined,
    newComponents: sessionComponents && tracker.editor?.saveSessionComponent !== undefined,
    pool,
    ...fieldsOf(tracker.editor, known),
  }
}

type Fields = Pick<TrackerTerms, 'priority' | 'estimate' | 'components' | 'attachments'>

function fieldsOf(editor: TaskEditor | undefined, known: TrackerVocabulary | null): Fields {
  const labels = known?.labels ?? []
  return {
    priority: editor?.priorities?.(labels) ?? true,
    estimate: editor?.estimate !== undefined && known?.estimate !== false,
    components: editor?.components === true ? (known?.components ?? []) : null,
    attachments: editor?.files !== undefined,
  }
}

const list = (names: string[]) => (names.length === 0 ? 'none' : names.join(', '))

/** The tracker's own spelling of each name it has, in the order given. */
const spelled = (names: string[], labels: string[]) => names.flatMap((name) => labels.find((each) => sameName(each, name)) ?? [])

/** The label the tracker marks a question with, in its own spelling; `null` — it has none or gives no vocabulary. */
export const questionLabel = ({ known }: TrackerTerms): string | null => spelled(QUESTION_LABELS, known?.labels ?? [])[0] ?? null

/**
 * The line of the chain's roles, e.g. `chain: into it — Todo; skip — Manual; question — Question; bug — Bug; milestones
 * v0.3; priority: yes; estimate: no`, then `blocking links: no` where the tracker keeps none, `components: none` where it
 * keeps them and has none (those it has go in `componentsLine`) and `attachments: no` where it takes no files. `full: false` leaves the milestones out: the line of another tracker than the task's.
 */
export function rolesLine(terms: TrackerTerms, full = true): string {
  const { known, rules } = terms
  if (known === null) return 'chain: this tracker gives no vocabulary; set no status, label or milestone through these tools'
  const active = known.statuses.filter((status) => isActive(rules, status))
  const waiting = active.filter((status) => status.category === 'ToDo')
  const into = (waiting.length > 0 ? waiting : active).map((status) => status.name)
  const required = spelled(rules.requiredLabels, known.labels)
  const intoText = into.length === 0 ? 'none' : `${into.join(' or ')}${required.length === 0 ? '' : ` with the label ${required.join(' or ')}`}`
  const parts = [
    `chain: into it — ${intoText}`,
    `skip — ${list(spelled(rules.excludedLabels, known.labels))}`,
    `question — ${list(spelled(QUESTION_LABELS, known.labels))}`,
    `bug — ${list(spelled(BUG_LABELS, known.labels))}`,
  ]
  if (full) {
    const milestones = known.milestones ?? []
    parts.push(milestones.length === 0 ? 'no milestones' : `milestones ${milestones.join(', ')}`)
  }
  parts.push(`priority: ${terms.priority ? 'yes' : 'no'}`, `estimate: ${terms.estimate ? 'yes' : 'no'}`)
  if (!terms.blocking) parts.push('blocking links: no')
  if (terms.components !== null && terms.components.length === 0) parts.push('components: none')
  if (!terms.attachments) parts.push('attachments: no')
  return parts.join('; ')
}

/**
 * The line of a tracker's labels with their meanings (BTN-2279). A session gets it once, in its first prompt or with its
 * first `tasks_list`; `null` — the tracker has no labels or gives no vocabulary.
 */
export function labelsLine({ known, newLabels }: TrackerTerms): string | null {
  if (known === null || known.labels.length === 0) return null
  const none = newLabels ? 'none fits — no label, or a new one through newLabels when more tasks will need it' : 'none fits — no label'
  return `labels, picked by their meaning (${none}): ${labelsText(known)}`
}

/**
 * The lines of a tracker's components with the first lines of their descriptions (BTN-2514), told once like the labels;
 * `null` — it keeps none, or has none and a session may not make one.
 */
export function componentsLine(terms: TrackerTerms): string | null {
  if (terms.components === null || (terms.components.length === 0 && !terms.newComponents)) return null
  if (terms.components.length === 0) return 'components: none yet — make one through newComponent when more tasks will come to that part of the project'
  const none = terms.newComponents ? 'none fits — no component, or a new one through newComponent when more tasks will come to that part' : 'none fits — no component'
  return [`components, picked by what belongs there (${none}):`, ...componentRows(terms)].join('\n')
}

/** The tracker's vocabulary for a name the agent gives: a tracker without one refuses it honestly. */
export function vocabularyFor(terms: TrackerTerms): TrackerVocabulary {
  if (terms.known === null) throw new EditRefused('this tracker gives no vocabulary: these tools cannot set a status, a label or a milestone on it')
  return terms.known
}

/** A tracker of a project as a session's prompt names it. */
export interface PromptTracker {
  prefix: string
  title: string
  /** `null` — its terms were not read (the tracker is off or did not answer): it gets no roles line. */
  terms: TrackerTerms | null
}

/**
 * The lines of a session's prompt about its project's trackers: the roles line, the labels and the components of the task's tracker, and,
 * with feeds, the list of the trackers and the same of each other one, its roles line short; `machines` (`machinesLine`)
 * goes last. Empty — nothing was read.
 */
export function promptLines(trackers: PromptTracker[], own: string, machines: string | null = null): string[] {
  const lines = trackerLines(trackers, own)
  return lines.length === 0 || machines === null ? lines : [...lines, machines]
}

function trackerLines(trackers: PromptTracker[], own: string): string[] {
  const mine = trackers.find((each) => each.prefix === own)
  const labels = (terms: TrackerTerms, prefix = '') => [labelsLine(terms), componentsLine(terms)].flatMap((line) => (line === null ? [] : [`${prefix}${line}`]))
  if (trackers.length <= 1) return mine?.terms == null ? [] : [rolesLine(mine.terms), ...labels(mine.terms)]
  const lines = [`trackers: ${trackers.map((each) => `${each.prefix} — ${each.title}${each.prefix === own ? ' (this task)' : ''}`).join(', ')}`]
  for (const each of trackers) if (each.terms !== null) lines.push(`${each.prefix} ${rolesLine(each.terms, each.prefix === own)}`, ...labels(each.terms, `${each.prefix} `))
  return lines
}
