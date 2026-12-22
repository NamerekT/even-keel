import { stateOf, type ChatCard, type ChatState } from '../../../src/chats/model.js'
import { noticeOf } from '../../../src/notice/notice.js'
import type { LiveActions } from '../live/actions.js'
import { shortModel } from '../ui/modelLabel.js'

/** The colour of a chat's agent icon (BTN-1231): blue at work, amber waiting for the user, green answered, grey cold, red stopped. */
export type ChatTone = 'working' | 'waiting' | 'answered' | 'idle' | 'error'

const TONES: Record<ChatState, ChatTone> = {
  new: 'idle',
  starting: 'working',
  working: 'working',
  waiting: 'waiting',
  answered: 'answered',
  cold: 'idle',
  error: 'error',
  archived: 'idle',
}

export function chatTone(state: ChatState): ChatTone {
  return TONES[state]
}

/**
 * The chat window's account tag is quiet by the rule of a chat card's (BTN-1952): the session's state as `stateOf` tells
 * it is grey. `view` `null` — the state lists no such session; `starting` — the window waits for its first answer.
 */
export function accountQuiet(view: Parameters<typeof stateOf>[1] | null, starting: boolean, now: Date): boolean {
  return chatTone(stateOf({ sessionId: '', archivedAt: null, last: null }, view ?? undefined, starting, now)) === 'idle'
}

/** The Chats tab's badge: the chats waiting for the user in amber, else the unread answers in blue; `null` — none. */
export function chatsBadge(cards: readonly ChatCard[]): { count: number; tone: 'waiting' | 'unread' } | null {
  const waiting = cards.filter((card) => card.state === 'waiting').length
  if (waiting > 0) return { count: waiting, tone: 'waiting' }
  const unread = cards.filter((card) => card.unread).length
  return unread > 0 ? { count: unread, tone: 'unread' } : null
}

export type ChatChip = 'question' | 'cutOff' | 'working'

/**
 * The chip at the right of a chat's title; `null` — the colour of its icon says enough, and a cold card fades whole
 * (BTN-2069). `cutOff` — `ChatCard.cutOff`.
 */
export function chatChip(state: ChatState, cutOff?: true): ChatChip | null {
  if (state === 'waiting') return cutOff === true ? 'cutOff' : 'question'
  return state === 'working' || state === 'starting' ? 'working' : null
}

/** The share of the context from which a chat card's ring takes the warning colour (BTN-2069). */
const CONTEXT_WARN_PERCENT = 70

export function contextWarns(percent: number): boolean {
  return percent >= CONTEXT_WARN_PERCENT
}

/** How a chat card's last word reads (BTN-2069): the user's own after the sent arrow, the agent's plain, none a quiet line. */
export function lastLook(last: ChatCard['last']): 'mine' | 'theirs' | 'none' {
  return last === null ? 'none' : last.from === 'user' ? 'mine' : 'theirs'
}

/** "Sonnet 5.5": the model's short name (`shortModel`), its effort a bar scale after it on the tag; `fallback` names the agent's default model. */
export function modelText(model: string | null, fallback: string, title?: string): string {
  return model === null ? fallback : shortModel(model, title).name
}

/**
 * What the ⋯ menu of a chat does: archive one with a session, delete one without (BTN-1775), continue one with a
 * session in a new session early (BTN-1776).
 */
export type ChatAction = 'continue' | 'archive' | 'delete'

/**
 * The ⋯ menu's actions on a chat, one list for its card and its window's head: a chat with a session goes on in a
 * new one or is archived; an empty chat — no session, none starting and not continued from another — is deleted, any
 * other archived; an archived chat has none.
 */
export function chatActions(chat: ChatCard): ChatAction[] {
  if (chat.archivedAt !== null) return []
  if (chat.sessionId !== null) return ['continue', 'archive']
  return [chat.state !== 'starting' && chat.previous === null ? 'delete' : 'archive']
}

/** How full the chat's context is, in whole percent; `null` — no session, no window or nothing read yet. */
export function contextPercent(context: ChatCard['context']): number | null {
  if (context === null || context.window === null || context.window <= 0 || context.tokens <= 0) return null
  return Math.round((context.tokens / context.window) * 100)
}

/**
 * Whether the service says there is no chat `id` to write in: it knows none (a task's id is no chat either) or the chat
 * is in the archive. A service that did not answer has not said so.
 */
export async function chatGone(read: LiveActions['read'], id: string): Promise<boolean> {
  try {
    const card = await read<ChatCard | null>('chats/chat', { id })
    return card === null || card.archivedAt !== null
  } catch (error) {
    return noticeOf(error).code === 'chats.unknown'
  }
}
