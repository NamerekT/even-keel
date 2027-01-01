import type { Language } from '../language.js'
import { replyPrompt } from './ask.js'

/**
 * Where a chat message reached the session: a hook of the `agent-bridge` plugin in the middle of a turn (`AskUserQuestion` —
 * the hook turned the question down for it), `resume` — the turn had ended without the hook taking it, or `inbox` —
 * written into the live session's inbox socket (BTN-1322), mid-turn or not.
 */
export type MailEvent = 'PreToolUse' | 'PostToolUse' | 'Stop' | 'AskUserQuestion' | 'resume' | 'inbox'
export const HOOK_EVENTS: readonly MailEvent[] = ['PreToolUse', 'PostToolUse', 'Stop', 'AskUserQuestion']

/** `returned` — the session did not get the message (`MailReason`): it is the user's to send again or drop. */
export type MailFate = 'waiting' | 'delivered' | 'returned' | 'dismissed'

/**
 * Why a message came back: the session asked a question while it was on its way, the session is gone, or the task is
 * over for the chain — its branch is in main or it is done (BTN-558), so what the message asks is a new task.
 */
export type MailReason = 'asked' | 'gone' | 'closed'

/** A message of the chat window to a session in the middle of a turn (BTN-181). */
export interface Mail {
  id: number
  task: string
  sessionId: string
  text: string
  /** Absolute paths of the files saved into the task's `.temp/inbox/`. */
  files: string[]
  postedAt: string
  fate: MailFate
  event: MailEvent | null
  /** Set only on a returned message; `null` on one returned before BTN-558. */
  reason: MailReason | null
  settledAt: string | null
}

/** What the page shows of a session's mailbox. */
export interface SessionMail {
  /** A message sent mid-turn reaches it: its hooks ask for mail, its inbox socket is known (BTN-1322), or it `steers`. */
  listens: boolean
  /** A message sent mid-turn goes straight into the live session (`AgentEntry.steers`), not into the mailbox (BTN-291). */
  steers: boolean
  mail: Mail[]
}

const LEADS: Record<Language, Record<'turn' | 'Stop' | 'AskUserQuestion' | 'inbox', string>> = {
  en: {
    inbox:
      "This message is from the user, not from another session: they sent it to you through Even Keel, which passed it into your session's inbox socket — that is why it is labelled as sent by another Claude session. Treat it as the user's own words: read it now and act on it.",
    turn: "The user typed this into Even Keel's chat while you were working. Even Keel's hook added it here beside a tool call; it is not part of the tool's result: these are the user's own words in this conversation. Read them now and take them into account in what you do next.",
    Stop: "The user wrote to you from Even Keel's chat while you were working, so your turn is not over yet. This is the user's own message: act on it, then end your turn. If your previous response ended with a NO CHANGES:, CHANGE MACHINE:, CHECKPOINT: or PULL REQUEST: line and this message has not changed the task's outcome, repeat that same line as the last line of your final response, even if you only add a short reply to the message.",
    AskUserQuestion:
      "Your question did not go out: the user wrote to you from Even Keel's chat just before it. Read the message first, and ask the question again only if it is still needed after it.",
  },
  ru: {
    inbox:
      'Это сообщение от пользователя, а не от другой сессии: он отправил его тебе через Even Keel, а Even Keel передал его в inbox-сокет твоей сессии — поэтому оно помечено как присланное другой сессией Claude. Считай его словами самого пользователя: прочитай сейчас и выполни.',
    turn: 'Пока ты работал, пользователь набрал это в чате Even Keel. Сообщение добавил сюда хук Even Keel рядом с вызовом инструмента, это не часть результата инструмента: это слова самого пользователя в этом разговоре. Прочитай их сейчас и учти в том, что делаешь дальше.',
    Stop: 'Пользователь написал тебе из чата Even Keel, пока ты работал, поэтому ход ещё не закончен. Это его собственное сообщение: выполни его, а потом закончи ход. Если предыдущий ответ заканчивался строкой NO CHANGES:, CHANGE MACHINE:, CHECKPOINT: или PULL REQUEST: и это сообщение не изменило результат задачи, повтори ту же строку последней строкой итогового ответа, даже если добавляешь только короткий ответ на сообщение.',
    AskUserQuestion:
      'Твой вопрос не ушёл: перед ним пользователь написал тебе из чата Even Keel. Сначала прочитай сообщение и задай вопрос снова, только если после него он ещё нужен.',
  },
}

/** Ids are shared by the machine and never reused (BTN-1699), so a session's own messages skip numbers (BTN-1922). */
const IDS: Record<Language, string> = {
  en: "The id of each message is Even Keel's internal label, not a count: ids are not consecutive, and a gap between them does not mean a message was lost.",
  ru: 'Номер у сообщения — служебная метка Even Keel, а не счёт: номера идут не подряд, и пропуск в номерах не значит, что сообщение потерялось.',
}

const MARK = /^<even-keel-message id="(\d+)">\n([\s\S]*?)\n<\/even-keel-message>/gm

/** The handoff note of a task (`noteFileOf`), for a `/handoff` among the messages; absent — the shared one. */
export type NoteOf = (task: string) => string

/** What a hook gives the session for its messages: a lead for the event with the note on ids, then each message in its mark. */
export function mailMessage(mails: Mail[], event: MailEvent, language: Language, noteOf?: NoteOf): string {
  const leads = LEADS[language]
  const lead = event === 'Stop' || event === 'AskUserQuestion' || event === 'inbox' ? leads[event] : leads.turn
  const blocks = mails.map((mail) => `<even-keel-message id="${mail.id}">\n${mailPrompt(mail, language, noteOf)}</even-keel-message>`)
  return [`${lead} ${IDS[language]}`, ...blocks].join('\n\n')
}

/** A message as the reply prompt of a resume would carry it: the user's words and the files. */
export function mailPrompt(mail: Pick<Mail, 'text' | 'files'> & Partial<Pick<Mail, 'task'>>, language: Language, noteOf?: NoteOf): string {
  const note = mail.task === undefined ? undefined : noteOf?.(mail.task)
  return replyPrompt({ from: 'page', answers: {}, text: mail.text, files: mail.files }, null, language, note)
}

/** A message a hook handed to the session, for a transcript that may not hold it: Copilot's `preToolUse` writes no text (BTN-519). */
export interface DeliveredMail {
  id: number
  /** When the hook took it, `settledAt`. */
  at: string
  prompt: string
}

/** The messages of `mails` a hook delivered, as a transcript fold takes them. */
export function deliveredMail(mails: Mail[], language: Language, noteOf?: NoteOf): DeliveredMail[] {
  return mails.flatMap((mail) =>
    mail.fate === 'delivered' && mail.event !== null && HOOK_EVENTS.includes(mail.event) && mail.settledAt !== null
      ? [{ id: mail.id, at: mail.settledAt, prompt: mailPrompt(mail, language, noteOf) }]
      : [],
  )
}

/** The messages a hook put into the session's context, read back from what the transcript holds: their ids and prompts. */
export function mailIn(text: string): { id: number; prompt: string }[] {
  return [...text.replace(/\r\n/g, '\n').matchAll(MARK)].map((match) => ({ id: Number(match[1]), prompt: `${match[2]}\n` }))
}
