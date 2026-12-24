import { EditRefused } from '../tracker/editor.js'
import type { TasksScope } from './calls.js'
import { ASK_USER_TOOL, MAX_OPTIONS, MAX_QUESTIONS, MIN_OPTIONS } from './asks.js'

export const QUESTION_ASKED =
  'The user sees the question now. End your turn: call no other tool and do not repeat the question in text. The answer comes as the next message of this session.'
export const AWAY_ASK = `${QUESTION_ASKED} Even Keel's hub is unreachable right now, so the answer may take longer.`
const unattendedRefusal = (steps: string) =>
  `Even Keel runs unattended: the user is away and nobody will answer. The question was not shown, so your turn is not over: only a question that was taken ends it. Do not repeat the call. Go on now by these rules; they outrank what you were told before about questions and task statuses. Do not end the turn until the task is either finished or put off by the numbered steps, all of them.\n${steps}`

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
 * that was not refused (`AskCalls`), so a refusal is all this decides. `unattended` — the steps the refusal gives while
 * nobody is there (`TasksDeps.unattendedSteps`); `null` — the mode is off.
 */
export function askUser(args: Json, scope: TasksScope, unattended: string | null): string {
  if (scope.asks !== true) throw new EditRefused(`there is no tool ${ASK_USER_TOOL}: ask with your own question tool`)
  checkQuestions(args)
  // The unattended rule is the chain's: a project chat has its person at the page.
  if (unattended !== null && scope.task !== null) throw new EditRefused(unattendedRefusal(unattended))
  return QUESTION_ASKED
}
