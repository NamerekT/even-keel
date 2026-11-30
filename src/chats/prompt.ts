import { splitUserMessage, USER_MESSAGE_HEAD } from '../chain/user-message.js'
import type { Language } from '../language.js'
import { fill } from '../sessions/prompt.js'
import type { FeedLine } from '../sessions/transcript.js'
import { cut } from './model.js'

/** What the machine knows of a chat's session (`MachineChats.past`): its id, transcript and recent lines. */
export interface ChatPast {
  sessionId: string
  transcript: string | null
  recent: FeedLine[]
}

/** How many of the old chat's last turns a new session gets, and how long each may be. */
export const RENEW_TURNS = 10
const TURN_CHARS = 600

export interface ChatTurn {
  from: 'user' | 'agent'
  text: string
}

/**
 * The old chat's last turns from its transcript, never from a model: the user's words and the agent's text, without the
 * tools. A message that itself carried an earlier chat on keeps only the user's words.
 */
export function turnsOf(recent: FeedLine[]): ChatTurn[] {
  const turns = recent.flatMap((line): ChatTurn[] => {
    if (line.kind === 'text') return line.text.trim() === '' ? [] : [{ from: 'agent', text: line.text }]
    if (line.kind !== 'prompt' && line.kind !== 'answer') return []
    const text = splitUserMessage(line.text)?.message ?? line.text
    return text.trim() === '' ? [] : [{ from: 'user', text }]
  })
  return turns.slice(-RENEW_TURNS).map((turn) => ({ ...turn, text: cut(turn.text.replace(/\s+/g, ' '), TURN_CHARS) }))
}

const TEXTS = {
  en: {
    lead: 'This chat goes on from an earlier chat of the project, whose session was stopped.',
    turns: "Its last turns, from its transcript (the user's words and your answers):",
    user: 'User',
    agent: 'You',
    transcript: (path: string) => fill`Its transcript: ${path} — do not read it whole; grep it if something is missing.`,
    stayed: (machine: string) =>
      fill`Its transcript stayed on the machine "${machine}": there is no copy of it here. Do not look for it in this machine's folders: the earlier chat is not recorded on this machine, and any transcript you find here belongs to another session. For anything of the earlier chat beyond what this message gives, ask the user.`,
    logbook: (sessionId: string, machine: string) =>
      fill`Its session: \`${sessionId}\` on the machine "${machine}"; search it with session_find, read it in pieces with session_read, do not open its transcript file.`,
  },
  ru: {
    lead: 'Этот чат продолжает прежний чат проекта, его сессия остановлена.',
    turns: 'Его последние реплики из транскрипта (слова пользователя и твои ответы):',
    user: 'Пользователь',
    agent: 'Ты',
    transcript: (path: string) => fill`Его транскрипт: ${path} — целиком не читай, ищи в нём grep, если чего-то не хватает.`,
    stayed: (machine: string) =>
      fill`Его транскрипт остался на машине «${machine}»: копии здесь нет. Не ищи его в папках этой машины: прежний чат здесь не записан, и любой транскрипт, который ты здесь найдёшь, принадлежит другой сессии. Обо всём из прежнего чата сверх этого сообщения спроси пользователя.`,
    logbook: (sessionId: string, machine: string) =>
      fill`Его сессия: \`${sessionId}\` на машине «${machine}»; ищи в ней через session_find, читай кусками через session_read, файл транскрипта не открывай.`,
  },
} satisfies Record<Language, unknown>

/**
 * The first prompt of a chat that goes on from another in a new session (BTN-1232): the old chat's last turns and its
 * transcript, then the user's message under `USER_MESSAGE_HEAD`, last, so the page shows it apart (BTN-1281).
 */
export function renewPrompt(message: string, past: ChatPast | null, language: Language, where: PastWhere = {}): string {
  return withHandover(handoverOf(past, language, where), message, language)
}

/**
 * Where the old chat's transcript is for the new session. `stayedOn` — the name of the old chat's machine, whose
 * transcript the new one could not get a copy of (BTN-1711); `logbook` — the old session's machine when the new chat
 * brings the logbook package (BTN-1781): the session is named for its tools, no path and no copy.
 */
export interface PastWhere {
  stayedOn?: string
  logbook?: string
}

/** The head of `renewPrompt` without the message: what a chat continued early keeps until its first message (BTN-1776). */
export function handoverOf(past: ChatPast | null, language: Language, where: PastWhere = {}): string {
  const text = TEXTS[language]
  const lines = [text.lead]
  const turns = past === null ? [] : turnsOf(past.recent)
  if (turns.length > 0) lines.push('', text.turns, ...turns.map((turn) => fill`- ${turn.from === 'user' ? text.user : text.agent}: ${turn.text}`))
  if (past !== null && where.logbook !== undefined) lines.push('', text.logbook(past.sessionId, where.logbook))
  else if (past?.transcript != null) lines.push('', text.transcript(past.transcript))
  else if (where.stayedOn !== undefined) lines.push('', text.stayed(where.stayedOn))
  return lines.join('\n')
}

/** A hand-over followed by the user's message under `USER_MESSAGE_HEAD`. */
export function withHandover(handover: string, message: string, language: Language): string {
  return `${handover}\n\n${USER_MESSAGE_HEAD[language]}\n\n${message.trimEnd()}\n`
}
