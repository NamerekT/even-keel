import { createHash } from 'node:crypto'
import type { AccountView } from '../account/model.js'
import { accountNameOf } from '../account/name.js'
import type { ChatRef } from '../chats/model.js'
import { exhaustedReset } from '../limits/model.js'
import type { ClassifyInput, SwitchAction } from './classify.js'

/**
 * An event's notification hanging on a phone (BTN-2060, `docs/notify.md`): its tag lets a repeat replace it, and once
 * its question is closed, a channel that can replaces it (Web Push) or clears it (ntfy).
 */

/** RFC 8030's `Topic` takes at most 32 characters of base64url; ntfy's sequence id takes the same. */
const TAG_LENGTH = 32

/** The tag of an event's notifications: the event's key hashed, the same for the same key. */
export const eventTag = (key: string): string => createHash('sha256').update(key).digest('base64url').slice(0, TAG_LENGTH)

/** What a channel replaces a closed event's notification with: the event's key, its title, the closing word. */
export interface ClosedMessage {
  key: string
  title: string
  body: string
  path: string
}

/**
 * An event's notification sent to a channel that can close it, kept over a restart (`notify.pushed`). `ask` — the
 * session's task or project chat it asks in and the ask's id (`null` — not known when it was sent); `action` — the
 * id of the switch it offered.
 */
export interface PushedRecord {
  channel: string
  key: string
  title: string
  path: string
  at: string
  ask: { subject: string; ask: string | null } | null
  action: string | null
}

export const PUSHED_KEPT = 200

/**
 * Why an event's notification closed (BTN-2073), each with its own words (`closingText`): its question answered; its
 * session gone without an answer — the chat archived, continued in a new chat, or just ended; its switch done (here or
 * another way) to `name`; the spent limit reset; its action gone stale (a day old, or what made it moot is not known).
 */
export type Closing =
  | { how: 'answered' }
  | { how: 'ended' }
  | { how: 'archived' }
  | { how: 'continued' }
  | { how: 'switched'; name: string }
  | { how: 'reset' }
  | { how: 'stale' }

export const STALE: Closing = Object.freeze({ how: 'stale' })

/**
 * What the state has shown since the hub started: the tasks and chats with a session, and the active chats. One not
 * seen yet says nothing of its question — the hub just started.
 */
export interface Seen {
  sessions: ReadonlySet<string>
  chats: ReadonlySet<string>
}

/** How the question `ask` of `subject` (a task or a chat) closed; `null` — still open, or it cannot be told yet. */
export function askClosing(subject: string, ask: string | null, sessions: ClassifyInput['sessions'], chats: readonly ChatRef[], seen: Seen): Closing | null {
  const own = sessions.filter((session) => session.task === subject)
  if (own.some((session) => session.asking && session.ask !== null && (ask === null || session.ask.id === ask))) return null
  if (own.length > 0) return { how: 'answered' }
  if (!seen.sessions.has(subject)) return null
  if (chats.some((chat) => chat.previous === subject)) return { how: 'continued' }
  if (seen.chats.has(subject) && !chats.some((chat) => chat.id === subject)) return { how: 'archived' }
  return { how: 'ended' }
}

/**
 * How a switch offered after a limit became moot (BTN-2073); `null` — it still holds, or the state cannot tell yet (the
 * accounts not read). The active account changed — switched, to the one active now; the spent account's limit is no
 * longer spent — reset.
 */
export function switchClosing(action: SwitchAction, view: AccountView): Closing | null {
  const active = view.accounts.find((entry) => entry.key === view.active)
  if (active !== undefined && (active.key === action.account || (action.from !== undefined && active.key !== action.from))) {
    return { how: 'switched', name: accountNameOf(active, view.accounts) }
  }
  const spent = action.spent === undefined ? undefined : view.accounts.find((entry) => entry.key === action.spent)
  if (spent?.limits != null && exhaustedReset(spent.limits) === null) return { how: 'reset' }
  return null
}

/**
 * How the record's event closed; `null` — it still holds or it cannot be told yet. `ending` — why an action is no
 * more, `null` while it is still issued.
 */
export function closingOf(record: PushedRecord, sessions: ClassifyInput['sessions'], chats: readonly ChatRef[], seen: Seen, ending: (action: string) => Closing | null): Closing | null {
  if (record.ask !== null) return askClosing(record.ask.subject, record.ask.ask, sessions, chats, seen)
  if (record.action !== null) return ending(record.action)
  return null
}
