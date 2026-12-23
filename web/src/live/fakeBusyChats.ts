import type { ChatCard } from '../../../src/chats/model.js'

/** How often something happens in `?chats=busy`. */
export const BUSY_MS = 2_000

/** The chats of `?chats=busy`: two that work from the start and a cold one near the foot of the list. */
export interface BusyChats {
  first: string
  second: string
  cold: string
}

type Event = [chat: keyof BusyChats, kind: 'line' | 'end' | 'user']

/** One round; the next goes on from it, both chats at work again. */
const ROUND: readonly Event[] = [
  ['second', 'line'],
  ['first', 'line'],
  ['second', 'line'],
  ['second', 'end'],
  ['first', 'line'],
  ['cold', 'user'],
  ['cold', 'line'],
  ['first', 'line'],
  ['first', 'end'],
  ['cold', 'end'],
  ['second', 'user'],
  ['first', 'user'],
]

const LINES = ['Reading the workflow of the job.', 'The first run is clean, looking at the second.', 'The port is taken before the step starts.', 'Checking the same on the main branch.']

/**
 * What happens to a chat at `step` of `?chats=busy` (BTN-2271), as the service tells it: a line of a working session
 * changes only the card's content, the turn's end and the user's message raise the chat too.
 */
export function busyEvent(step: number, chats: BusyChats, at: string): { id: string; patch: Partial<ChatCard> } {
  const [chat, kind] = ROUND[step % ROUND.length]!
  const id = chats[chat]
  if (kind === 'line') return { id, patch: { last: { from: 'agent', text: LINES[step % LINES.length]!, at }, lastAt: at, unread: true } }
  if (kind === 'end') return { id, patch: { state: 'answered', last: { from: 'agent', text: 'Here is what I found: the step waits on a port another run holds.', at }, lastAt: at, raisedAt: at, unread: true } }
  return { id, patch: { state: 'working', last: { from: 'user', text: 'And check the same on the phone, please.', at }, lastAt: at, raisedAt: at, unread: false } }
}
