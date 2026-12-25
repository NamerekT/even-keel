import type { ConsentCard } from '../browser/consents.js'
import type { ConsentTold } from '../notice/en-values.js'
import { notice } from '../notice/notice.js'
import type { EventDraft, EventPlace } from './model.js'

type ChatName = (chat: string) => string | null

/** A task is named by its key, a chat by its project, id and name; `null` — a card of neither. */
function callerOf(card: ConsentCard, chatName: ChatName): { params: { task?: string; project?: string; chat?: string; chatName?: string }; place: EventPlace } | null {
  if (card.chat !== null) {
    const name = chatName(card.chat)
    return { params: { project: card.project, chat: card.chat, ...(name !== null && { chatName: name }) }, place: { view: 'chat', project: card.project, chat: card.chat } }
  }
  return card.task === null ? null : { params: { task: card.task }, place: { view: 'ask', project: card.project, task: card.task } }
}

/** A secret's yes is for its whole origin: the event names the scheme and the port too. */
const actOf = (card: ConsentCard) => ({ kind: card.kind, site: card.origin ?? card.site, ...(card.label !== undefined && { label: card.label }), ...(card.secret !== undefined && { secret: card.secret }), ...(card.files !== undefined && { files: card.files }) })

/** A session's browser waits for a person's yes (BTN-2209). */
export function consentDraft(card: ConsentCard, chatName: ChatName): EventDraft | null {
  const caller = callerOf(card, chatName)
  return caller && { level: 'warning', notice: notice('eventLog.consent', { ...caller.params, id: card.id, ...actOf(card) }), place: caller.place }
}

/** What the person decided. */
export function consentAnswerDraft(card: ConsentCard, answer: ConsentTold, chatName: ChatName): EventDraft | null {
  const caller = callerOf(card, chatName)
  return caller && { level: 'info', notice: notice('eventLog.consentAnswered', { ...caller.params, ...actOf(card), answer }), place: caller.place }
}
