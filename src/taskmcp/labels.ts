import { sameName } from '../chain/rules.js'
import { EditRefused, type TaskEditor } from '../tracker/editor.js'
import { MEANING_LIMIT } from '../tracker/labels.js'
import type { TrackerVocabulary } from '../tracker/source.js'
import type { Args } from './args.js'

// The labels of a tracker as an agent reads them, each with its meaning, and the new ones a call may bring (BTN-2279).

/** A label a session makes: `newLabels` of `tasks_create` and `task_update`. */
export interface NewLabel {
  name: string
  meaning: string
}

/** The labels past this many are counted, not named: a repository may keep hundreds. */
const LISTED = 40

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** `Bug — something is broken; Spike — …; no meaning given: agent, ui`: those with a meaning first; `none` — no labels. */
export function labelsText(known: TrackerVocabulary): string {
  if (known.labels.length === 0) return 'none'
  const meanings = new Map(Object.entries(known.labelMeanings ?? {}).map(([name, meaning]) => [name.toLocaleLowerCase(), oneLine(meaning)]))
  const cut = (text: string) => ([...text].length > MEANING_LIMIT ? `${[...text].slice(0, MEANING_LIMIT - 1).join('')}…` : text)
  const meant = known.labels.flatMap((name) => {
    const meaning = meanings.get(name.toLocaleLowerCase()) ?? ''
    return meaning === '' ? [] : [{ name, text: `${name} — ${cut(meaning)}` }]
  })
  const bare = known.labels.filter((name) => !meant.some((each) => each.name === name))
  const shown = meant.slice(0, LISTED)
  const names = bare.slice(0, LISTED - shown.length)
  const more = known.labels.length - shown.length - names.length
  const list = names.join(', ')
  return [
    ...shown.map((each) => each.text),
    ...(names.length === 0 ? [] : [meant.length === 0 ? list : `no meaning given: ${list}`]),
    ...(more === 0 ? [] : [`${more} more`]),
  ].join('; ')
}

/** The labels a call offers to make, each with its meaning; checked against the tracker by `labelsToMake`. */
export function newLabelsArg(args: Args): NewLabel[] {
  if (!args.has('newLabels')) return []
  return args.objects('newLabels').map((each) => ({ name: oneLine(each.required('name')), meaning: oneLine(each.text('meaning') ?? '') }))
}

/**
 * The labels of `offered` the tracker does not have, in the order given; one it has in any case stays as it is. Refused:
 * making labels where the user did not allow it, a label without a meaning or with a long one, and one no task of the
 * call takes (`used`).
 */
export function labelsToMake(offered: readonly NewLabel[], used: readonly string[], known: TrackerVocabulary, allowed: boolean): NewLabel[] {
  const fresh = offered.filter((label, index) => !known.labels.some((each) => sameName(each, label.name)) && offered.findIndex((each) => sameName(each.name, label.name)) === index)
  for (const { name, meaning } of fresh) {
    if (!allowed) throw new EditRefused(`the label "${name}" was not made: only the user makes a new one here. The labels are: ${labelsText(known)}. Pick one by its meaning, or send the task without a label`)
    if (meaning === '') throw new EditRefused(`the new label "${name}" needs a "meaning": one short phrase, when to put it`)
    if ([...meaning].length > MEANING_LIMIT) throw new EditRefused(`the meaning of the new label "${name}" is one short phrase, at most ${MEANING_LIMIT} characters`)
    if (!used.some((each) => sameName(each, name))) throw new EditRefused(`the new label "${name}" is on no task of this call: name it in "labels" too`)
  }
  return fresh
}

export async function makeLabels(editor: TaskEditor, project: string, labels: readonly NewLabel[]): Promise<void> {
  for (const { name, meaning } of labels) await editor.createLabel!(project, name, meaning)
}
