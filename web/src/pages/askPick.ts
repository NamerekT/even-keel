import { joinLabels, type Ask, type AskAnswers, type AskOption, type AskQuestion } from '../../../src/sessions/ask.js'

/** What the user has picked for one question: option labels, whether "Other" is on, and its text (kept while it is off). */
export interface Pick {
  labels: string[]
  otherOn: boolean
  other: string
}

export const NO_PICK: Pick = { labels: [], otherOn: false, other: '' }

/** The answer the CLI would record for a pick: one label, the "Other" text, or the labels joined for a multi-select. */
export function pickAnswer(question: AskQuestion, pick: Pick): string {
  const other = pick.otherOn ? pick.other.trim() : ''
  if (!question.multiSelect) return other !== '' ? other : (pick.labels[0] ?? '')
  return joinLabels(other === '' ? pick.labels : [...pick.labels, other])
}

export function askAnswers(ask: Ask, picks: Pick[]): AskAnswers {
  return Object.fromEntries(ask.questions.map((question, index) => [question.question, pickAnswer(question, picks[index] ?? NO_PICK)]))
}

/**
 * The picks for the session's question `next` after `shown`: the same question text keeps its pick. A restart may bring
 * the open call back under another id, from the transcript instead of the job file, or drop it for a moment; resetting
 * then sent a partial answer from the panel left on a later question (BTN-1778).
 */
export function carriedPicks(shown: Ask | null, picks: Pick[], next: Ask): Pick[] {
  return next.questions.map((question) => {
    const at = shown?.questions.findIndex((each) => each.question === question.question) ?? -1
    return at < 0 ? NO_PICK : (picks[at] ?? NO_PICK)
  })
}

/** The panel's identity: the texts of its questions, which a new id of the same call keeps. */
export function questionsKey(ask: Ask): string {
  return JSON.stringify(ask.questions.map((question) => question.question))
}

/** A permission ask answered by one of its buttons: its only question gets the option's label. */
export function permissionAnswer(ask: Ask, label: string): AskAnswers {
  return { [ask.questions[0]!.question]: label }
}

export type Decision = 'allow' | 'deny'

/** What `answers` decide about the tool call `ask` puts to the user, as `permissionMove` reads them; `undefined` — `ask` is no such call. */
export function decisionOf(ask: Ask | null, answers: AskAnswers): Decision | undefined {
  if (ask?.permission === undefined) return undefined
  const question = ask.questions[0]!
  return answers[question.question] === question.options[0]!.label ? 'allow' : 'deny'
}

/** The preview an option shows under its description: its own, and only while it is chosen (BTN-1962). */
export function shownPreview(option: AskOption, pick: Pick): string | undefined {
  return pick.labels.includes(option.label) ? option.preview : undefined
}

/**
 * Whether a tap on an option answers the question at once on a phone, as in the Claude app: a single choice whose
 * options show no preview. With previews the tap only chooses, so the preview opens under the option first.
 */
export function answersOnTap(question: AskQuestion): boolean {
  return !question.multiSelect && question.options.every((option) => option.preview === undefined)
}

/**
 * A tap on an option of question `index` of `count` on a phone: the new pick, and where an answering tap goes — the
 * next question, or the form's submission on the last; `null` when the tap only chooses.
 */
export function tapOption(question: AskQuestion, pick: Pick, label: string, index: number, count: number): { pick: Pick; step: 'next' | 'submit' | null } {
  const next = chooseLabel(question, pick, label, !pick.labels.includes(label) || !question.multiSelect)
  return { pick: next, step: !answersOnTap(question) ? null : index === count - 1 ? 'submit' : 'next' }
}

/** The phone's "Other" field of a single choice, always open: what is typed is the answer, in place of a chosen option. */
export function typeFreeOther(pick: Pick, other: string): Pick {
  const typed = other.trim() !== ''
  return { labels: typed ? [] : pick.labels, otherOn: typed, other }
}

/** How many answers a multi-select's pick holds: its options and a non-empty "Other". */
export function pickedCount(pick: Pick): number {
  return pick.labels.length + (pick.otherOn && pick.other.trim() !== '' ? 1 : 0)
}

export function chooseLabel(question: AskQuestion, pick: Pick, label: string, on: boolean): Pick {
  if (!question.multiSelect) return { ...pick, labels: [label], otherOn: false }
  return { ...pick, labels: on ? [...pick.labels, label] : pick.labels.filter((each) => each !== label) }
}

export function toggleOther(question: AskQuestion, pick: Pick, on: boolean): Pick {
  return { ...pick, labels: question.multiSelect ? pick.labels : [], otherOn: on }
}

export function typeOther(pick: Pick, other: string): Pick {
  return { ...pick, other }
}
