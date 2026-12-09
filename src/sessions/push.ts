/**
 * A session's `PushNotification` call (BTN-2053, `docs/notify.md`): Claude Code pushes it to a terminal and, with
 * Remote Control on, to a phone; a chain session has neither, so Even Keel carries it to its own channels. Pure: the
 * page imports it through the transcript's fold.
 */

export const PUSH_TOOL = 'PushNotification'
/** The most of the text a notification and a toast show; the tool itself asks the model for under 200. */
export const PUSH_TEXT_LIMIT = 200

/** The last `PushNotification` call of a transcript: its tool use id, when it was made and its text, cut. */
export interface SessionPush {
  id: string
  at: string
  text: string
}

/** The text flattened to one line and cut at a word boundary to `PUSH_TEXT_LIMIT` with an ellipsis. */
export function pushTextOf(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= PUSH_TEXT_LIMIT) return flat
  const head = flat.slice(0, PUSH_TEXT_LIMIT - 1)
  const space = head.lastIndexOf(' ')
  return `${(space > 0 ? head.slice(0, space) : head).trimEnd()}…`
}

/** The push of a tool call; `null` — not a `PushNotification`, or one with no text or id. */
export function pushOf(name: string, input: Record<string, unknown>, id: string | undefined, at: string): SessionPush | null {
  if (name !== PUSH_TOOL || typeof id !== 'string' || typeof input.message !== 'string') return null
  const text = pushTextOf(input.message)
  return text === '' ? null : { id, at, text }
}
