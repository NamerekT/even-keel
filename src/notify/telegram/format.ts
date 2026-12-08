import type { NotifyMessage } from '../texts.js'
import type { TelegramTexts } from './texts.js'

/** A message is at most 4096 characters after its markup is parsed; the question is cut well before that. */
export const TEXT_MOST = 4096
const SPARE = 200
const TITLE_MOST = 256
const OPTION_MOST = 300
/** `input_field_placeholder` of a ForceReply: 1–64 characters. */
export const PLACEHOLDER_MOST = 64
const NUMBERS_IN_ROW = 5

export interface InlineButton {
  text: string
  callback_data?: string
  url?: string
}

/** A message ready for `sendMessage`: its HTML and its buttons, `null` — none. */
export interface TelegramPost {
  html: string
  keyboard: InlineButton[][] | null
}

/**
 * What a button sends back, at most 64 bytes, so only short ids: `a:<action>:<choice>` — a choice of an action,
 * `t:<action>` — "Answer in text", `k` — the button of the connection's test message.
 */
export type ButtonData = { kind: 'act'; id: string; choice: string } | { kind: 'text'; id: string } | { kind: 'try' }

export const actData = (id: string, choice: string) => `a:${id}:${choice}`
export const textData = (id: string) => `t:${id}`
export const TRY_DATA = 'k'

export function buttonDataOf(data: string | undefined): ButtonData | null {
  if (data === TRY_DATA) return { kind: 'try' }
  const [kind, id, choice, ...rest] = (data ?? '').split(':')
  if (id === undefined || id === '' || rest.length > 0) return null
  if (kind === 'a' && choice !== undefined && choice !== '') return { kind: 'act', id, choice }
  if (kind === 't' && choice === undefined) return { kind: 'text', id }
  return null
}

export const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttribute = (text: string) => escapeHtml(text).replace(/"/g, '&quot;')

export const clip = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1)}…`)

/**
 * A notification as a Telegram message (BTN-2034): the title in bold, the text cut with a link to the page, the
 * options of a question numbered in the text and only their numbers on the buttons (a button's text is short), a
 * single choice on its own button, then "Answer in text" and the page's button. `origin` — the page's outside address;
 * `null` — none known: no link and no page button.
 */
export function postOf(message: NotifyMessage, origin: string | null, texts: TelegramTexts): TelegramPost {
  const page = origin === null ? null : `${origin}${message.path}`
  const action = message.action
  const choices = action?.choices ?? []
  const numbered = choices.length > 1
  const options = numbered ? choices.map((choice) => clip(choice.label, OPTION_MOST)) : []
  const title = clip(message.title, TITLE_MOST)
  const room = TEXT_MOST - SPARE - title.length - texts.full.length - options.reduce((sum, label) => sum + label.length + 6, 0)
  const body = clip(message.body, room)
  let html = `<b>${escapeHtml(title)}</b>\n\n${escapeHtml(body)}`
  if (body !== message.body) html += page === null ? `\n${escapeHtml(texts.full)}` : `\n<a href="${escapeAttribute(page)}">${escapeHtml(texts.full)}</a>`
  if (numbered) html += `\n\n${options.map((label, index) => `<b>${index + 1}.</b> ${escapeHtml(label)}`).join('\n')}`
  const rows: InlineButton[][] = []
  if (action !== null && numbered) {
    for (let start = 0; start < choices.length; start += NUMBERS_IN_ROW)
      rows.push(choices.slice(start, start + NUMBERS_IN_ROW).map((choice, index) => ({ text: String(start + index + 1), callback_data: actData(action.id, choice.id) })))
  } else if (action !== null && choices.length === 1) rows.push([{ text: clip(choices[0]!.label, 60), callback_data: actData(action.id, choices[0]!.id) }])
  if (action?.text === true) rows.push([{ text: texts.answerByText, callback_data: textData(action.id) }])
  if (page !== null && message.path !== '/') rows.push([{ text: action?.text === true ? texts.openChat : texts.openPage, url: page }])
  return { html, keyboard: rows.length === 0 ? null : rows }
}

/** The message after its question closed: its text with the closing line, and no buttons. */
export const closedHtml = (html: string, line: string) => `${html}\n\n<i>${escapeHtml(line)}</i>`
