import { EditRefused } from '../tracker/editor.js'
import { questionsOf, type AskQuestion } from '../sessions/ask.js'
import type { TasksScope } from './calls.js'
import { ASK_USER_TOOL, MAX_OPTIONS, MAX_QUESTIONS, MIN_OPTIONS } from './asks.js'

export const QUESTION_ASKED =
  'The user sees the question now. End your turn: call no other tool and do not repeat the question in text. The answer comes as the next message of this session.'
export const AWAY_ASK = `${QUESTION_ASKED} Even Keel's hub is unreachable right now, so the answer may take longer.`
const unattendedRefusal = (steps: string, kept: KeptQuestion, task: string | null) =>
  `Even Keel runs unattended: the user is away and nobody will answer. The question was not shown, so your turn is not over: only a question that was taken ends it. Do not repeat the call. Go on now by these rules; they outrank what you were told before about questions and task statuses. Do not end the turn until the task is either finished or put off by the numbered steps, all of them.\n${steps}${keptText(kept, task)}`

/** What of a refused question the server has put on its task itself; `label` — the tracker's spelling, `null` — none was put. */
export interface KeptQuestion {
  comment: boolean
  label: string | null
}

export const NOT_KEPT: KeptQuestion = { comment: false, label: null }

export interface Unattended {
  /** The steps the refusal gives (`TasksDeps.unattended`). */
  steps: string
  /** Puts the questions on the session's task; never throws. */
  keep(questions: AskQuestion[]): Promise<KeptQuestion>
}

/** The refusal's end: a model told only what is done took the task for put off and left it in progress (seen live, BTN-2408). */
function keptText({ comment, label }: KeptQuestion, task: string | null): string {
  if (!comment) return ''
  const labelled = label === null ? '' : `, and so is the label "${label}"`
  const off = label === null ? '' : ' If you finish the task after all, take that label off.'
  return `\n\nThe question with its options is already on the task as a comment${labelled}: do not write it again, your own comment says only what is done and what is left. The task itself is not put off yet, and only you can do that. If it cannot be finished without the answer, do the other steps, then call \`task_update\` with \`key: "${task}"\` and \`status: "Backlog"\`, and only after that end the turn.${off}`
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

/**
 * Refuses the questions the page's card cannot show. The answers are kept by the question's text and the option's label,
 * so both must differ. A missing header, description or `multiSelect` is let through: the card does without it.
 */
export function checkQuestions(args: Json): void {
  const { questions } = args
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > MAX_QUESTIONS) throw new EditRefused(`"questions" must be a list of 1 to ${MAX_QUESTIONS} questions`)
  const texts = questions.map((each, index) => checkQuestion(each, `questions #${index + 1}`))
  if (new Set(texts).size < texts.length) throw new EditRefused('two questions have the same text: ask each one once')
}

function checkQuestion(value: unknown, at: string): string {
  if (!isObject(value)) throw new EditRefused(`${at} must be an object`)
  const { question, options } = value
  if (!filled(question)) throw new EditRefused(`${at}: "question" is required`)
  if (!Array.isArray(options) || options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) throw new EditRefused(`${at}: "options" must be a list of ${MIN_OPTIONS} to ${MAX_OPTIONS} options`)
  const labels = new Set<string>()
  for (const [index, option] of options.entries()) {
    if (!isObject(option) || !filled(option.label)) throw new EditRefused(`${at}: option #${index + 1} has no "label"`)
    const label = option.label.trim()
    if (labels.has(label)) throw new EditRefused(`${at}: two options are labelled "${label}"`)
    labels.add(label)
  }
  return question.trim()
}

/**
 * `ask_user`: nothing is kept here. The session's transcript holds the call, and its fold opens the question from a call
 * that was not refused (`AskCalls`). `unattended` — nobody is there: the question is refused and put on the task (BTN-2408),
 * since a model may not follow the steps; `null` — the mode is off, or a project chat, which has its person at the page.
 */
export async function askUser(args: Json, scope: TasksScope, unattended: Unattended | null): Promise<string> {
  if (scope.asks !== true) throw new EditRefused(`there is no tool ${ASK_USER_TOOL}: ask with your own question tool`)
  checkQuestions(args)
  if (unattended !== null) throw new EditRefused(unattendedRefusal(unattended.steps, await unattended.keep(questionsOf(args)), scope.task))
  return QUESTION_ASKED
}
