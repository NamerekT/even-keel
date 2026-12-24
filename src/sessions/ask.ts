import type { Language } from '../language.js'
import { fail } from '../notice/notice.js'
import { commandPrompt } from './commandPrompt.js'
import { promptText } from './promptText.js'

export interface AskOption {
  label: string
  description: string
  /** What the CLI shows next to the option in a monospace box. */
  preview?: string
}

export interface AskQuestion {
  question: string
  header: string
  multiSelect: boolean
  options: AskOption[]
}

/** An `AskUserQuestion` call, or an `ask_user` one of the tasks server (`ask-call.ts`): its tool use id and its questions. */
export interface Ask {
  id: string
  questions: AskQuestion[]
  /**
   * The call is known from the session's job file only: the CLI writes the message with a pending call into the
   * transcript once it is answered, and stopping the session before that loses the message.
   */
  unsaved?: true
  /**
   * A tool call the CLI waits to have approved (`permissionAsk`, BTN-1769): one question, "Allow" its first option and
   * the call both options' preview. The page shows it as Allow / Deny over the chat's field, not as a question.
   */
  permission?: { tool: string; several: boolean }
}

/** Answers by question text: the chosen labels joined with ", ", or the user's own text. */
export type AskAnswers = Record<string, string>

export type ReplySource = 'page' | 'tracker'

export interface Reply {
  from: ReplySource
  /** Answers to the session's open question; empty for a reply to a question asked in plain text. */
  answers: AskAnswers
  text: string
  /** Absolute paths of the files the user sent along. */
  files: string[]
}

const LABEL_SEPARATOR = ', '

interface AskTexts {
  lost: string
  files: string
  question: (count: number) => string
  how: (several: boolean) => string
  /** A journal's question (BTN-774): no comment answers it. */
  chat: string
  answer: string
  expired: string
  /** A question refused in unattended mode (BTN-2408): the session went on, no comment reaches it by itself. */
  refused: string
  later: string
}

const TEXTS: Record<Language, AskTexts> = {
  ru: {
    lost: 'Вопрос, который ты задал через AskUserQuestion, потерялся при перезапуске сессии:',
    files: 'Файлы от пользователя:',
    question: (count) => (count > 1 ? '**Сессия ждёт ответа на вопросы**' : '**Сессия ждёт ответа**'),
    how: (several) =>
      several
        ? 'Ответьте комментарием: по строке на вопрос, по порядку — номер варианта, несколько номеров через запятую или свой текст. Комментарий другого вида уйдёт сессии целиком.'
        : 'Ответьте комментарием: номер варианта (`2`), несколько через запятую (`1, 3`) или свой текст.',
    chat: 'Ответ — в чате сессии на странице: заметка здесь сессии не дойдёт.',
    answer: '**Ответ сессии**',
    refused: '**Вопрос сессии без ответа**: включён режим без присмотра, поэтому сессия продолжила без него.',
    later: 'Комментарий здесь сам до сессии не дойдёт. Ответьте в чате сессии на странице. Если задача отложена, можно ответить комментарием и вернуть её в работу.',
    expired: '**Вопрос истёк**: CLI перестал ждать ответа и сам отказал, вызов не выполнен. Сессия продолжает без него; ответ на вопрос выше ей уже не дойдёт.',
  },
  en: {
    lost: 'The question you asked through AskUserQuestion was lost when the session restarted:',
    files: 'Files from the user:',
    question: (count) => (count > 1 ? '**The session waits for answers**' : '**The session waits for an answer**'),
    how: (several) =>
      several
        ? 'Reply with a comment: a line per question, in order — the option number, several numbers separated by commas, or your own text. A comment of another shape goes to the session as a whole.'
        : 'Reply with a comment: the option number (`2`), several separated by commas (`1, 3`), or your own text.',
    chat: 'Answer in the session’s chat on the page: a note here does not reach the session.',
    answer: '**Answer to the session**',
    refused: '**A question of the session, unanswered**: unattended mode is on, so the session went on without the answer.',
    later: 'A comment here does not reach the session by itself. Answer in the session’s chat on the page. If the task was put off, you can answer with a comment and move it back into work.',
    expired: '**The question expired**: the CLI stopped waiting for an answer and refused the call itself, it did not run. The session goes on without it; an answer to the question above no longer reaches it.',
  },
}

/** The questions of an `AskUserQuestion` or `ask_user` input; malformed questions and options are left out. */
export function questionsOf(input: unknown): AskQuestion[] {
  const questions = (input as { questions?: unknown } | null)?.questions
  if (!Array.isArray(questions)) return []
  return questions.flatMap((value): AskQuestion[] => {
    if (typeof value !== 'object' || value === null) return []
    const { question, header, multiSelect, options } = value as Record<string, unknown>
    if (typeof question !== 'string') return []
    return [
      {
        question,
        header: typeof header === 'string' ? header : '',
        multiSelect: multiSelect === true,
        options: Array.isArray(options) ? options.flatMap(optionOf) : [],
      },
    ]
  })
}

function optionOf(value: unknown): AskOption[] {
  if (typeof value !== 'object' || value === null) return []
  const { label, description, preview } = value as Record<string, unknown>
  if (typeof label !== 'string') return []
  return [{ label, description: typeof description === 'string' ? description : '', ...(typeof preview === 'string' && preview !== '' ? { preview } : {}) }]
}

/** The answers of an `AskUserQuestion` tool result (`toolUseResult.answers`); `null` when it carries none. */
export function toolAnswers(result: unknown): AskAnswers | null {
  const answers = (result as { answers?: unknown } | null)?.answers
  if (typeof answers !== 'object' || answers === null || Array.isArray(answers)) return null
  const entries = Object.entries(answers).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  return entries.length === 0 ? null : Object.fromEntries(entries)
}

/** The labels of the options an answer chose, by the CLI's way of joining them. */
export function chosenLabels(question: AskQuestion, answer: string | undefined): string[] {
  if (answer === undefined) return []
  if (question.options.some((option) => option.label === answer)) return [answer]
  const parts = answer.split(LABEL_SEPARATOR)
  return question.options.filter((option) => parts.includes(option.label)).map((option) => option.label)
}

/** The "Other" text of an answer: what is left once the option labels it names are taken out. */
export function otherAnswer(question: AskQuestion, answer: string | undefined): string {
  if (answer === undefined || question.options.some((option) => option.label === answer)) return ''
  const chosen = chosenLabels(question, answer)
  return joinLabels(answer.split(LABEL_SEPARATOR).filter((part) => !chosen.includes(part))).trim()
}

export function joinLabels(labels: string[]): string {
  return labels.join(LABEL_SEPARATOR)
}

/**
 * The prompt that resumes a stopped session with the user's reply: the `- "question" → answer` lines (a bare
 * `- "question"` for one left unanswered), the user's own words and the files. A question the CLI never saved is repeated, since the session no longer sees it. A chat command
 * from the page goes in expanded (`commandPrompt`), `note` — its task's handoff note. Throws on an empty reply.
 */
export function replyPrompt(reply: Reply, ask: Ask | null, language: Language, note?: string): string {
  const text = TEXTS[language]
  const answerOf = (question: AskQuestion) => (reply.answers[question.question] ?? '').trim()
  const answered = ask === null ? [] : ask.questions.filter((question) => answerOf(question) !== '')
  const comment = reply.from === 'page' ? commandPrompt(reply.text.trim(), language, note) : reply.text.trim()
  if (answered.length === 0 && comment === '' && reply.files.length === 0) throw fail('answer.empty', {})
  const blocks: string[] = []
  if (ask?.unsaved) blocks.push([text.lost, ...ask.questions.flatMap((question) => lostLines(question, answerOf(question)))].join('\n'))
  // A question left unanswered stays as its bare line, so the session knows it was skipped, not lost (BTN-1778).
  else if (answered.length > 0) blocks.push(ask!.questions.map((question) => givenLine(question, answerOf(question))).join('\n'))
  if (comment !== '') blocks.push(comment)
  if (reply.files.length > 0) blocks.push([text.files, ...reply.files.map((file) => `- ${file}`)].join('\n'))
  return blocks.join('\n\n') + '\n'
}

/** A lost question: its answer line and the descriptions of the options it chose, or the question alone when unanswered. */
function lostLines(question: AskQuestion, answer: string): string[] {
  if (answer === '') return [givenLine(question, answer)]
  const chosen = question.options.filter((option) => option.description !== '' && chosenLabels(question, answer).includes(option.label))
  return [answerLine(question.question, answer), ...chosen.map((option) => `  ${option.label} — ${oneLine(option.description)}`)]
}

/** The question's answer line, or the question alone when it has no answer. */
function givenLine(question: AskQuestion, answer: string): string {
  return answer === '' ? `- "${oneLine(question.question)}"` : answerLine(question.question, answer)
}

function optionLine(option: AskOption): string {
  return option.description === '' ? option.label : `${option.label} — ${option.description}`
}

function answerLine(question: string, answer: string): string {
  return `- "${oneLine(question)}" → ${oneLine(answer)}`
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** The answers a reply prompt carries for the questions of `ask`, read back from its `- "question" → answer` lines. */
export function answersIn(prompt: string, ask: Ask): AskAnswers {
  const lines = prompt.split('\n')
  const answers: AskAnswers = {}
  for (const question of ask.questions) {
    const head = `- "${oneLine(question.question)}" → `
    const line = lines.find((each) => each.startsWith(head))
    if (line !== undefined) answers[question.question] = line.slice(head.length).trim()
  }
  return answers
}

/** What a reply prompt carries from the user, without the lines Even Keel puts around it. */
export interface ReplyParts {
  answers: AskAnswers
  text: string
  files: string[]
}

/** The lines reply prompts carried before they were cut down to the answers (BTN-182): read back from old transcripts. */
const LEGACY = {
  intros: [
    'Ответ пользователя со страницы Even Keel.',
    'Ответ пользователя комментарием в трекере.',
    "The user's reply from the Even Keel page.",
    "The user's reply as a comment in the tracker.",
  ],
  asked: [
    'Твой вызов AskUserQuestion выше остался без ответа в самом инструменте: сессию остановили и продолжили, чтобы передать ответ. Если вызов завершился ошибкой или прерыванием — это из-за остановки, ответ ниже.',
    'Your AskUserQuestion call above got no answer in the tool itself: the session was stopped and resumed to pass the answer on. If the call ended in an error or an interruption, that is the stop; the answer is below.',
  ],
  /** Followed by the questions with numbered options, up to a blank line. */
  lost: [
    'Ты задал пользователю вопрос через AskUserQuestion. Чтобы передать ответ, сессию остановили и продолжили, а сообщение с вызовом CLI записать не успел: выше нет ни вызова, ни текста, который ты написал перед ним. Вот что ты спросил, ответ ниже.',
    'You asked the user a question through AskUserQuestion. To pass the answer on, the session was stopped and resumed, and the CLI had not saved the message with the call: neither the call nor the text you wrote before it is in the conversation. Here is what you asked, the answer is below.',
  ],
  comments: ['Комментарий пользователя:', "The user's comment:"],
}
const SERVICE_LINES = new Set([...LEGACY.intros, ...LEGACY.asked, ...LEGACY.comments, ...Object.values(TEXTS).map((text) => text.lost)])
const LEGACY_LOST = new Set(LEGACY.lost)
const FILES_HEADS = new Set(Object.values(TEXTS).map((text) => text.files))
const ANSWER_LINE = /^- "(.+)"(?: → (.*))?$/
/** A file a Claude session got attached by the CLI (BTN-2102): `@"path"` in place of the bare path. */
const MENTION = /^@"(.+)"$/

/** `prompt` with each line of its files block given by `line(path)`; every other line as it is. */
export function mapReplyFiles(prompt: string, line: (file: string) => string): string {
  let inFiles = false
  return prompt
    .split('\n')
    .map((each) => {
      const bare = each.trim()
      if (inFiles && bare.startsWith('- ')) return each.replace(bare, () => `- ${line(bare.slice(2))}`)
      inFiles = FILES_HEADS.has(bare)
      return each
    })
    .join('\n')
}

/**
 * The parts of a reply prompt, old or new: the answers to `ask` (to a lost question, which the transcript lacks, by
 * any answer line), the files and the rest as the user's own words. Answer lines count only once a question is known.
 */
export function replyParts(prompt: string, ask: Ask | null): ReplyParts {
  const lines = prompt.replace(/\r\n/g, '\n').split('\n')
  const marked = lines.some((line) => SERVICE_LINES.has(line.trim()) || LEGACY_LOST.has(line.trim()))
  const heads = ask?.questions.map((question) => `- "${oneLine(question.question)}"`) ?? []
  const isAnswer = (line: string) => (ask === null ? marked && ANSWER_LINE.test(line) : heads.some((head) => line === head || line.startsWith(`${head} → `)))
  const answers: AskAnswers = ask === null ? {} : answersIn(prompt, ask)
  const files: string[] = []
  const kept: string[] = []
  let skipping: 'files' | 'answer' | 'asked' | 'asked-gap' | null = null
  for (const line of lines) {
    const bare = line.trim()
    if (skipping === 'files' && bare.startsWith('- ')) {
      const file = bare.slice(2)
      files.push(MENTION.exec(file)?.[1] ?? file)
      continue
    }
    if (skipping === 'answer' && line.startsWith('  ') && bare !== '') continue
    if (skipping === 'asked-gap' && bare === '') continue
    if ((skipping === 'asked-gap' || skipping === 'asked') && bare !== '') {
      skipping = 'asked'
      continue
    }
    skipping = null
    if (LEGACY_LOST.has(bare)) skipping = 'asked-gap'
    else if (FILES_HEADS.has(bare)) skipping = 'files'
    else if (isAnswer(bare)) {
      skipping = 'answer'
      const [, question, answer] = ANSWER_LINE.exec(bare)!
      if (ask === null && answer !== undefined) answers[question!] = answer.trim()
    } else if (!SERVICE_LINES.has(bare)) kept.push(line)
  }
  return { answers, text: promptText(kept.join('\n')), files }
}

/**
 * The answer given from the page's chat as a journal comment (BTN-774): each question with its answer, then the text.
 * `null` — nothing to record.
 */
export function answerComment(answers: AskAnswers, text: string, language: Language): string | null {
  const lines = Object.entries(answers).map(([question, answer]) => `- ${question} — **${answer}**`)
  const blocks = [lines.join('\n'), text.trim()].filter((block) => block !== '')
  return blocks.length === 0 ? null : [TEXTS[language].answer, ...blocks].join('\n\n')
}

/**
 * The tracker comment that puts the session's question to the user, with numbered options. In a `journal` it only
 * records the question and points to the page's chat, where the answer is given.
 */
export function questionComment(ask: Ask, language: Language, journal = false): string {
  const text = TEXTS[language]
  const several = ask.questions.length > 1
  return [text.question(ask.questions.length), ...questionBlocks(ask.questions), journal ? text.chat : text.how(several)].join('\n\n')
}

/** The tracker comment that keeps a question refused in unattended mode (BTN-2408): nobody waits on it. */
export function refusedComment(questions: readonly AskQuestion[], language: Language): string {
  const text = TEXTS[language]
  return [text.refused, ...questionBlocks(questions), text.later].join('\n\n')
}

/** Each question with its numbered options and their previews. */
function questionBlocks(questions: readonly AskQuestion[]): string[] {
  const several = questions.length > 1
  const blocks: string[] = []
  questions.forEach((question, index) => {
    const title = several ? `${index + 1}. ${question.question}` : question.question
    blocks.push(question.header === '' ? title : `${title} _(${question.header})_`)
    if (question.options.length > 0) {
      blocks.push(question.options.map((option, number) => `${number + 1}. ${optionLine(option)}`).join('\n'))
    }
    // A permission's call is its preview: the tracker shows it as the page does (BTN-1128).
    for (const option of question.options) if (option.preview !== undefined) blocks.push(`**${option.label}**`, fenced(option.preview))
  })
  return blocks
}

/** The tracker comment after a question the CLI stopped waiting on (EKR-140): it is closed, no reply reaches the session. */
export function expiredComment(language: Language): string {
  return TEXTS[language].expired
}

/** `text` as a Markdown code block whose fence is longer than any backtick run inside it. */
function fenced(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}\n${text}\n${fence}`
}

/**
 * A comment answering `ask`: a number, numbers or text for one question; a line per question, in order, for several.
 * Numbers name options; text is the user's own answer. `null` — the comment does not fit, it goes to the session as text.
 */
export function trackerAnswers(comment: string, ask: Ask): AskAnswers | null {
  const text = comment.trim()
  if (text === '' || ask.questions.length === 0) return null
  if (ask.questions.length === 1) return { [ask.questions[0]!.question]: answerOf(ask.questions[0]!, text) }
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  if (lines.length !== ask.questions.length) return null
  return Object.fromEntries(ask.questions.map((question, index) => [question.question, answerOf(question, lines[index]!)]))
}

function answerOf(question: AskQuestion, text: string): string {
  if (!/^\d+(?:(?:\s*[,;]\s*|\s+)\d+)*$/.test(text)) return text
  const numbers = [...new Set(text.match(/\d+/g)!.map(Number))]
  if (!question.multiSelect && numbers.length > 1) return text
  if (numbers.some((number) => number < 1 || number > question.options.length)) return text
  return joinLabels(numbers.map((number) => question.options[number - 1]!.label))
}
