import { createHash } from 'node:crypto'
import type { ClassifyInput } from './classify.js'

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

/** How an event closed: its question is answered, or it is gone (its session left, its action is no more). */
export type Closing = 'answered' | 'closed'

/**
 * Whether the record's event is closed; `null` — it still holds or it cannot be told yet. `present` — the tasks and
 * chats whose sessions the state has shown since the hub started: one not seen yet says nothing of its question.
 */
export function closingOf(record: PushedRecord, sessions: ClassifyInput['sessions'], present: ReadonlySet<string>, issued: (action: string) => boolean): Closing | null {
  if (record.ask !== null) {
    const { subject, ask } = record.ask
    const own = sessions.filter((session) => session.task === subject)
    if (own.some((session) => session.asking && session.ask !== null && (ask === null || session.ask.id === ask))) return null
    if (own.length > 0) return 'answered'
    return present.has(subject) ? 'closed' : null
  }
  if (record.action !== null) return issued(record.action) ? null : 'closed'
  return null
}
