import { createHash } from 'node:crypto'
import type { AccountView } from '../account/model.js'
import { accountNameOf } from '../account/name.js'
import type { ChatRef } from '../chats/model.js'
import { exhaustedReset } from '../limits/model.js'
import type { ClassifyInput, SwitchAction } from './classify.js'
import { holdClosing, secretKey, type Hold, type Holds } from './holds.js'

/**
 * An event's notification hanging on a phone (BTN-2060, `docs/notify.md`): its tag lets a repeat replace it, and once
 * its question is closed, a channel that can replaces it (Web Push) or clears it (ntfy).
 */

/** RFC 8030's `Topic` takes at most 32 characters of base64url; ntfy's sequence id takes the same. */
const TAG_LENGTH = 32

/** The tag of an event's notifications: the event's key hashed, the same for the same key. */
export const eventTag = (key: string): string => createHash('sha256').update(key).digest('base64url').slice(0, TAG_LENGTH)

/**
 * What a channel replaces a closed event's notification with: the event's key, its title, the closing word.
 * `dismissed` — the devices whose notification is gone already (swiped away or tapped, BTN-2157): they get none.
 */
export interface ClosedMessage {
  key: string
  title: string
  body: string
  path: string
  dismissed?: string[]
}

/**
 * An event's notification sent to a channel that can close it, kept over a restart (`notify.pushed`). `ask` — the
 * session's task or project chat it asks in and the ask's id (`null` — not known when it was sent; `secret` — the
 * name of the secret it waits for instead of an ask, BTN-2156); `action` — the
 * id of the switch it offered; `hold` — the state an event with no question told of (BTN-2074), absent on a record of
 * an older version; `dismissed` — the devices that swiped its notification away or tapped it (BTN-2157).
 */
export interface PushedRecord {
  channel: string
  key: string
  title: string
  path: string
  at: string
  ask: { subject: string; ask: string | null; secret?: string } | null
  action: string | null
  hold?: Hold
  dismissed?: string[]
}

export const PUSHED_KEPT = 200

/**
 * Why an event's notification closed (BTN-2073), each with its own words (`closingText`): its question answered; its
 * session gone without an answer — the chat archived, continued in a new chat, or just ended; its switch done (here or
 * another way) to `name`; the spent limit reset; its action gone stale (a day old, or what made it moot is not known).
 * BTN-2074: the held chain going again, the project's main branch green again, the account signed in again.
 * BTN-981: the limit reset pressed, or expired.
 */
export type Closing =
  | { how: 'answered' }
  | { how: 'ended' }
  | { how: 'archived' }
  | { how: 'continued' }
  | { how: 'switched'; name: string }
  | { how: 'reset' }
  | { how: 'resumed' }
  | { how: 'green'; branch: string }
  | { how: 'signedIn' }
  | { how: 'resetUsed' }
  | { how: 'resetExpired' }
  | { how: 'stale' }

export const STALE: Closing = Object.freeze({ how: 'stale' })

/**
 * What the state has shown since the hub started: the tasks and chats with a session, the active chats, the projects
 * with a chain. One not seen yet says nothing of its question or its chain gone — the hub just started.
 */
export interface Seen {
  sessions: ReadonlySet<string>
  chats: ReadonlySet<string>
  projects: ReadonlySet<string>
  /** The secret requests (`secretKey`) the state has shown open since the hub started. */
  secrets: ReadonlySet<string>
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
 * How the notification of a secret request closed (BTN-2156): the session of a secret request is not asking, it is in
 * a call, so the request itself says. Open — it holds; gone after the state showed it open — given or declined; never
 * shown since the hub started (requests live in memory) — it waits for the session to call again or to leave.
 */
function secretClosing(subject: string, name: string, sessions: ClassifyInput['sessions'], chats: readonly ChatRef[], seen: Seen, open: ReadonlySet<string>): Closing | null {
  const key = secretKey(subject, name)
  if (open.has(key)) return null
  if (!sessions.some((session) => session.task === subject)) return askClosing(subject, null, sessions, chats, seen)
  return seen.secrets.has(key) ? { how: 'answered' } : null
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
 * more, `null` while it is still issued; `holds` — what the state says of the event's own state (`holdsOf`).
 */
export function closingOf(
  record: PushedRecord,
  sessions: ClassifyInput['sessions'],
  chats: readonly ChatRef[],
  seen: Seen,
  ending: (action: string) => Closing | null,
  holds: Holds,
  now: Date = new Date(),
): Closing | null {
  if (record.ask?.secret !== undefined) return secretClosing(record.ask.subject, record.ask.secret, sessions, chats, seen, holds.secrets)
  if (record.ask !== null) return askClosing(record.ask.subject, record.ask.ask, sessions, chats, seen)
  if (record.action !== null) return ending(record.action)
  if (record.hold !== undefined) return holdClosing(record.hold, holds, seen.projects, now)
  return null
}
