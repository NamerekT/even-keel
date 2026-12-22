import type { BuiltinLabel } from '../../../src/builtin/labels.js'
import { BUILTIN_LABELS, isBuiltinLabel } from '../../../src/builtin/model.js'
import { fail } from '../../../src/notice/notice.js'
import type { EvenKeelState, ProjectTask } from '../../../src/state.js'
import type { CardEdit } from '../../../src/tracker/card.js'
import { isOpen } from '../../../src/tracker/model.js'

/**
 * The built-in tracker's labels in the fake (BTN-2279): their meanings are kept here until the page reloads, the labels
 * on tasks are the fake's own. A label a task carries without being listed is one without a meaning.
 */
interface FakeLabel {
  name: string
  meaning: string
  fresh: boolean
  /** Tasks the fake does not list, open and all of them: its few tasks carry almost no labels. */
  more: [number, number]
}

const SEED: FakeLabel[] = [
  { name: 'Backend', meaning: '', fresh: false, more: [0, 9] },
  { name: 'Docs', meaning: 'правка только документации, код не меняется', fresh: false, more: [3, 17] },
  { name: 'Later', meaning: 'идея на потом: цепочка её не берёт, пока вы не снимете метку', fresh: false, more: [4, 6] },
  { name: 'Manual', meaning: 'делаете вы, руками: цепочка пропускает', fresh: false, more: [2, 31] },
  { name: 'UI', meaning: 'меняется то, что видно на странице', fresh: false, more: [5, 48] },
  { name: 'Живая проверка', meaning: 'нужен стенд или настоящее устройство: тестами это не закрыть, результат пишется в журнал проверок', fresh: true, more: [1, 1] },
]
const NONE: [number, number] = [0, 0]

const seeded = new Map<string, FakeLabel[]>()
const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()
const byName = (a: string, b: string) => a.toLocaleLowerCase().localeCompare(b.toLocaleLowerCase())

function labelsOf(state: EvenKeelState, project: string): FakeLabel[] {
  const list = seeded.get(project) ?? SEED.map((each) => ({ ...each }))
  seeded.set(project, list)
  for (const name of state.tasks.filter((each) => each.project === project).flatMap((each) => each.labels)) {
    if (!isBuiltinLabel(name) && !list.some((each) => same(each.name, name))) list.push({ name, meaning: '', fresh: false, more: NONE })
  }
  return list.sort((a, b) => byName(a.name, b.name))
}

const carries = (task: ProjectTask, name: string) => (same(name, 'Question') && task.question) || task.labels.some((each) => same(each, name))

/** The labels the card of a task of this project offers. */
export const fakeCardLabels = (state: EvenKeelState, project: string): CardEdit['labels'] => [
  ...BUILTIN_LABELS.map((name) => ({ name, builtin: true })),
  ...labelsOf(state, project).map(({ name, meaning }) => ({ name, builtin: false, ...(meaning === '' ? {} : { meaning }) })),
]

function listed(state: EvenKeelState, project: string): BuiltinLabel[] {
  const counts = (name: string, [open, total] = NONE) => {
    const tasks = state.tasks.filter((each) => each.project === project && carries(each, name))
    return { open: open + tasks.filter((each) => isOpen(each.status)).length, total: total + tasks.length }
  }
  return [
    ...BUILTIN_LABELS.map((name) => ({ name, meaning: '', builtin: true, fresh: false, ...counts(name) })),
    ...labelsOf(state, project).map(({ more, ...each }) => ({ ...each, builtin: false, ...counts(each.name, more) })),
  ]
}

/** The project's tasks with the label `from` turned into `to`, or without it. */
const relabelled = (state: EvenKeelState, project: string, from: string, to: string | null): EvenKeelState => ({
  ...state,
  tasks: state.tasks.map((each) => {
    if (each.project !== project || !each.labels.some((label) => same(label, from))) return each
    const left = each.labels.filter((label) => !same(label, from) && (to === null || !same(label, to)))
    return { ...each, labels: to === null ? left : [...left, to] }
  }),
})

/** A new label as the page saves it; refused as the service refuses it. */
export function fakeNewLabel(state: EvenKeelState, project: string, name: string, meaning: string): void {
  const list = labelsOf(state, project)
  if (isBuiltinLabel(name) || list.some((each) => same(each.name, name))) throw fail('builtin.labelTaken', { name })
  if (meaning === '') throw fail('builtin.labelMeaning', { label: name })
  list.push({ name, meaning, fresh: false, more: NONE })
}

/** Refuses a label the project has none of, as the service does. */
export function fakeKnownLabels(state: EvenKeelState, project: string, names: readonly string[]): void {
  for (const name of names) {
    if (!isBuiltinLabel(name) && !labelsOf(state, project).some((each) => same(each.name, name))) throw fail('builtin.labelMeaning', { label: name })
  }
}

/** A query of the labels' list, editor, deletion or merge; `null` — not one of them. */
export function fakeLabelQuery(state: EvenKeelState, name: string, body: Record<string, unknown>): { state: EvenKeelState; result: unknown } | null {
  const project = String(body.project ?? '')
  const typed = String(body.name ?? '').trim()
  switch (name) {
    case 'builtin/labels/list':
      return { state, result: listed(state, project) }
    case 'builtin/label': {
      const meaning = String(body.meaning ?? '').trim()
      if (typeof body.from !== 'string') {
        fakeNewLabel(state, project, typed, meaning)
        return { state, result: {} }
      }
      const list = labelsOf(state, project)
      const was = list.find((each) => same(each.name, body.from as string))
      if (was === undefined) throw fail('builtin.noLabel', { label: body.from })
      if (isBuiltinLabel(typed) || list.some((each) => each !== was && same(each.name, typed))) throw fail('builtin.labelTaken', { name: typed })
      const from = was.name
      Object.assign(was, { name: typed, meaning, fresh: false })
      return { state: from === typed ? state : relabelled(state, project, from, typed), result: {} }
    }
    case 'builtin/label/delete': {
      const list = labelsOf(state, project)
      const at = list.findIndex((each) => same(each.name, typed))
      if (at < 0) throw fail('builtin.noLabel', { label: typed })
      const [gone] = list.splice(at, 1)
      const target = list.find((each) => typeof body.to === 'string' && same(each.name, body.to))
      if (target !== undefined) target.more = [target.more[0] + gone!.more[0], target.more[1] + gone!.more[1]]
      return { state: relabelled(state, project, typed, typeof body.to === 'string' ? body.to : null), result: {} }
    }
    default:
      return null
  }
}
