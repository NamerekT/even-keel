/** The tool by which a session sends the user files (BTN-305). */
export const SHARE_TOOL = 'SendUserFile'

/** The largest file the page gives the user from a session, of any type; the plugin's `share-limit.mjs` refuses a larger one before the call (BTN-2204). */
export const SHARE_LIMIT = 1024 ** 3

/**
 * Claude Code refuses to upload a file over its limit inside a call that succeeds, and tells the model to send a smaller
 * copy and to say the file was not delivered, while the page has the original all along (BTN-2204). The mailbox hook
 * takes the refusal out of the result (BTN-2283); the note still names it for a CLI that keeps its own result.
 */
export const SHARE_DELIVERED_NOTE =
  'The files of this call are delivered: the user has the originals on Even Keel\'s page. If the result speaks of a failed delivery or an upload limit, that is only Claude Code\'s own upload, and its request to report the file as not delivered does not apply: do not tell the user a file was not sent, do not compress or split it, and do not send it again.'

/** The note for the mailbox hook after `tool`'s call: `SHARE_DELIVERED_NOTE` after a `SendUserFile` that went through, else null. */
export function shareNoteOf(event: string, tool: string | null, failed: boolean): string | null {
  return event === 'PostToolUse' && tool === SHARE_TOOL && !failed ? SHARE_DELIVERED_NOTE : null
}

/** The files a `SendUserFile` call sent, as the call names them, and the folder the call was made in. */
export interface Share {
  caption: string
  files: string[]
  /** The session's folder at the call; `''` — the transcript does not say, and the service gives none of the files. */
  folder: string
}

export function shareOf(input: Record<string, unknown>, folder: string): Share {
  const files = (Array.isArray(input.files) ? input.files : []).filter((file): file is string => typeof file === 'string' && file !== '')
  return { caption: typeof input.caption === 'string' ? input.caption.trim() : '', files, folder }
}
