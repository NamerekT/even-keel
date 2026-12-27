import { englishOf, NoticeError } from '../notice/notice.js'
import { EditRefused, type TaskDraft, type TaskEditor, type TaskFiles, type TaskLink } from '../tracker/editor.js'
import { parseTaskId } from '../tracker/model.js'
import { sameName } from '../chain/rules.js'
import type { Args } from './args.js'
import type { RunAsk } from './run-change.js'
import { labelsText, type NewLabel } from './labels.js'
import { unknownComponent, type ComponentPlan } from './components.js'
import { rolesLine, vocabularyFor, type TrackerTerms } from './vocabulary.js'

// A write's fields checked against the tracker's terms before anything is written: names, references, estimate, files.

export const LINKS: readonly TaskLink[] = ['blocks', 'blockedBy', 'relates']

/** A key of another tracker than the one of `prefix`: links and parents never cross trackers. */
export function crossesTrackers(key: string, prefix: string): boolean {
  const parsed = parseTaskId(key)
  return parsed !== null && parsed.project !== prefix
}

export const crossRefusal = (key: string) => `${key} is in another tracker; links don't cross trackers; name the key in the description`

export interface PlannedTask {
  draft: TaskDraft
  links: Record<TaskLink, string[]>
  /** The paths of the files to attach once the task is created. */
  attach: string[]
  /** The run the task gets once it is created, as the call names it; `null` — none. */
  run: RunAsk | null
}

/** Checks every name and reference of a batch's task before anything is created; its run is `RunChange`'s. */
export function plannedTask(item: Args, index: number, count: number, terms: TrackerTerms, prefix: string, fresh: readonly NewLabel[] = [], made: ComponentPlan | null = null): PlannedTask {
  const ref = (value: string, earlier: boolean): string => {
    const trimmed = value.trim()
    if (!trimmed.startsWith('#')) {
      if (parseTaskId(trimmed.toUpperCase()) === null) throw new EditRefused(`task ${index + 1}: "${trimmed}" is neither a task key nor #N`)
      if (crossesTrackers(trimmed.toUpperCase(), prefix)) throw new EditRefused(`task ${index + 1}: ${crossRefusal(trimmed.toUpperCase())}`)
      return trimmed
    }
    const number = Number(trimmed.slice(1))
    if (!Number.isSafeInteger(number) || number < 1 || number > count) throw new EditRefused(`task ${index + 1}: ${trimmed} is not a task of this call (1…${count})`)
    if (number === index + 1) throw new EditRefused(`task ${index + 1}: ${trimmed} is the task itself`)
    if (earlier && number > index) throw new EditRefused(`task ${index + 1}: the parent ${trimmed} must come earlier in the call`)
    return trimmed
  }
  const status = item.text('status')
  const milestone = item.text('milestone')
  const parent = item.text('parent')
  const estimate = estimateArg(item)
  if (estimate !== null && !terms.estimate) throw new EditRefused(`task ${index + 1}: ${NO_ESTIMATE}`)
  if (!terms.blocking && BLOCKING.some((link) => item.texts(link).length > 0)) throw new EditRefused(`task ${index + 1}: ${NO_BLOCKING}`)
  const component = item.nullable('component')?.trim()
  const attach = item.texts('attach')
  const task = (refuse: () => unknown) => {
    try {
      return refuse()
    } catch (error) {
      throw new EditRefused(`task ${index + 1}: ${refusalText(error)}`)
    }
  }
  if (attach.length > 0) task(() => filesCheck(terms, prefix))
  return {
    attach,
    run: item.run('run') ?? null,
    draft: {
      title: item.required('title').trim(),
      description: item.text('description') ?? '',
      status: status === undefined ? null : statusName(status, terms),
      priority: item.priority('priority') ?? null,
      milestone: milestone === undefined || milestone.trim() === '' ? null : milestoneName(milestone, terms),
      labels: item.texts('labels').map((each) => labelName(each, terms, fresh)),
      parent: parent === undefined || parent.trim() === '' ? null : ref(parent, true),
      estimate,
      ...(component === undefined || component === '' ? {} : { component: task(() => componentName(component, terms, prefix, made)) as string }),
    },
    links: Object.fromEntries(LINKS.map((link) => [link, item.texts(link).map((each) => ref(each, false))])) as Record<TaskLink, string[]>,
  }
}

export const NO_ESTIMATE = 'this tracker keeps no estimate; send the task without one'
// A "relates" link in their place is never made silently: the chain does not read it as an order (BTN-927).
export const NO_BLOCKING = 'this tracker keeps no blocking links; name the order in the description, or link the tasks as "relates", which the chain does not read as an order'
export const BLOCKING: readonly TaskLink[] = ['blocks', 'blockedBy']

/** Minutes of the agent's active work: a whole positive number; `null` — none given. */
export function estimateArg(args: Args): number | null {
  const minutes = args.integer('estimate')
  if (minutes === undefined) return null
  if (minutes < 1) throw new EditRefused('"estimate" is minutes of your active work, a whole number from 1')
  return minutes
}

export function estimateOf(editor: TaskEditor, terms: TrackerTerms): (id: string, minutes: number) => Promise<boolean> {
  const set = editor.estimate
  if (set === undefined || !terms.estimate) throw new EditRefused(NO_ESTIMATE)
  return (id, minutes) => set.call(editor, id, minutes)
}

/** A refused name: what was wrong with the tracker's list, then its roles line, so the retry picks by role. */
const nameRefusal = (text: string, terms: TrackerTerms) => new EditRefused(`${text}\n${rolesLine(terms)}`)

export function statusName(name: string, terms: TrackerTerms): string {
  const known = vocabularyFor(terms)
  const found = known.statuses.find((each) => each.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase())
  if (found === undefined) throw nameRefusal(`there is no status "${name}"; the statuses are ${known.statuses.map((each) => each.name).join(', ')}`, terms)
  return found.name
}

export function milestoneName(name: string, terms: TrackerTerms): string {
  const list = vocabularyFor(terms).milestones ?? []
  const found = list.find((each) => each.toLocaleLowerCase() === name.trim().toLocaleLowerCase())
  if (found === undefined) {
    throw nameRefusal(`there is no milestone "${name}"; ${list.length === 0 ? 'the project has none' : `the milestones are ${list.join(', ')}`}. Only the user makes a new one`, terms)
  }
  return found
}

/** The tracker's spelling of the label, or that of one the call makes (`fresh`). */
export function labelName(name: string, terms: TrackerTerms, fresh: readonly NewLabel[] = []): string {
  const known = vocabularyFor(terms)
  const found = [...known.labels, ...fresh.map((each) => each.name)].find((each) => sameName(each, name))
  if (found !== undefined) return found
  const how = terms.newLabels
    ? `Pick one by its meaning, or none; when none fits and more tasks will need it, repeat the call with newLabels: [{"name": ${JSON.stringify(name.trim())}, "meaning": "<one short phrase, when to put it>"}] beside the same labels`
    : 'Only the user makes a new one'
  throw nameRefusal(`there is no label "${name}"; the labels are: ${labelsText(known)}. ${how}`, terms)
}

/** The tracker's spelling of the component, or that of the one the call makes (`made`). */
export function componentName(name: string, terms: TrackerTerms, prefix: string, made: ComponentPlan | null = null): string {
  const list = terms.components
  if (list === null) throw new EditRefused(`${prefix} has no components; send the task without one, or name the area with a label`)
  const found = [...list, ...(made === null ? [] : [made.name])].find((each) => sameName(each, name))
  if (found === undefined) throw unknownComponent(name.trim(), terms)
  return found
}

export function filesCheck(terms: TrackerTerms, prefix: string): void {
  if (!terms.attachments) throw new EditRefused(`${prefix} takes no attachments through these tools; name the file in the text instead`)
}

/** The editor's files, refused for a tracker that takes none. */
export function filesOf(editor: TaskEditor, terms: TrackerTerms, prefix: string): TaskFiles {
  filesCheck(terms, prefix)
  return editor.files!
}

/** The reason of a failed write in a line for the agent. */
export function refusalText(error: unknown): string {
  if (error instanceof EditRefused) return error.message
  if (error instanceof NoticeError) return englishOf(error.notice)
  return error instanceof Error ? error.message : String(error)
}
